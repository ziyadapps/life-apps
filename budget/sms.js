/*
 * Bank SMS: reading them, and deciding what each one means for the books.
 * No screens here, so it can be tested on real messages.
 *
 * A message arrives in the "sms" table (text, sender, and the hub's ts as
 * the time it arrived). read() turns its text into facts; decide() says what
 * to do with it, given the accounts, envelopes, what the app has learned
 * about merchants, the subscriptions list, payments and Household trips.
 *
 * Accounts are found by the numbers in the message: each account lists, in
 * its "sms" field, the last 4 digits of its account and cards, and for a
 * wallet whose messages carry no number, the wallet's name (barq).
 */
(function (root) {
  "use strict";

  var Calc = root.Calc || (typeof require === "function" ? require("./calc.js") : null);

  /* ---------------------------------------------------------------- */
  /*  text                                                             */
  /* ---------------------------------------------------------------- */

  var MARKS = new RegExp("[" + [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x061c].map(function (c) { return String.fromCharCode(c); }).join("") + "]", "g");

  /** Arabic digits to Latin, direction marks out, spaces tidied, line breaks kept. */
  function clean(text) {
    return String(text || "")
      .replace(MARKS, "")
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
      .replace(/٫/g, ".")
      .replace(/\r/g, "")
      .replace(/[ \t ]+/g, " ")
      .split("\n")
      .map(function (l) { return l.trim(); })
      .filter(String)
      .join("\n");
  }

  /** Lower case, Arabic letter forms unified, only letters and digits. */
  function bare(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[ً-ْـ]/g, "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  var BANKS = [
    ["rajhi", /rajhi|الراجحي/i],
    ["snb", /snb|ahli|الاهلي|الأهلي/i],
    ["alinma", /alinma|الانماء|الإنماء/i],
    ["sab", /^sab$|sabb|saudi awwal|الاول|الأول/i],
    ["stc", /stc/i],
    ["urpay", /urpay/i],
    ["barq", /barq|برق/i],
    ["anb", /anb|العربي/i],
  ];

  function bankOf(sender) {
    var s = String(sender || "").trim();
    for (var i = 0; i < BANKS.length; i++) if (BANKS[i][1].test(s)) return BANKS[i][0];
    return "";
  }

  /** When the sender did not come through, the way a message is written says which bank it is. */
  function guessBank(t) {
    if (/بـ:\s*SAR|الحساب:\s*\d{4}|^شراء-POS/m.test(t)) return "anb";
    if (/حوالة بين حساباتك|سداد فاتورة|بطاقة فيزا\s*:\s*سداد|عبر:\d{4};مدى/.test(t)) return "rajhi";
    if (/إلى:\s*urpay|عبر:\d{4};\s*(فيزا|مدى);|بطاقة:\d{4};Apple Pay;/.test(t)) return "urpay";
    if (/mada\(Apple Pay\)|\(سريع\)|للأول/.test(t)) return "sab";
    if (/من\d{4};(مدى|فيزا)|لحسابك/.test(t)) return "stc";
    if (/البطاقة:\s*\*\*\d{4}\s*,|لدى[^\n]*\n?\s*\d{4}-\d{2}-\d{2}|رصيد[\d.]+\n?لدى/.test(t)) return "barq";
    if (/مدى-\s*ApplePay|حوالة واردة محلية/.test(t)) return "alinma";
    if (/رواتب|حوالة صادرة محلية|حساب\s*\*\d{4}|مدى-ابل \*\d{4}/.test(t)) return "snb";
    return "";
  }

  /* ---------------------------------------------------------------- */
  /*  reading one message                                              */
  /* ---------------------------------------------------------------- */

  var NUM = "([0-9][0-9,]*(?:\\.[0-9]+)?)";
  var CUR = "(?:SAR|SR|ر\\.?\\s?س(?![ء-ي])|ريال)";

  function toNumber(s) {
    return Math.round(Number(String(s).replace(/,/g, "")) * 100) / 100;
  }

  /** The amount: the first sum of money in the message that is not the balance. */
  function amountOf(t, abroad) {
    /* an international charge: what is due includes the fees, so it beats the converted amount */
    var due = t.match(new RegExp("(?:ال)?[اأإ]جمالي(?:\\s+(?:ال)?مبلغ(?:\\s+(?:ال)?مستحق)?|\\s+(?:ال)?مستحق)\\s*:?\\s*(?:" + CUR + "\\s*:?\\s*)?" + NUM + "(?![0-9])(?!\\s*(?:" + FOREIGN + "))"));
    if (due && toNumber(due[1]) > 0) return toNumber(due[1]);
    var found = [];
    var re1 = new RegExp(CUR + "\\s*:?\\s*" + NUM, "g");
    var re2 = new RegExp(NUM + "\\s*" + CUR, "g");
    var m;
    /* abroad, with the fee lines skipped, a currency at the end of one line never takes the next line's number */
    while ((m = re1.exec(t))) if (!(abroad && m[0].indexOf("\n") >= 0)) found.push({ at: m.index, len: m[0].length, v: m[1] });
    while ((m = re2.exec(t))) if (!(abroad && m[0].indexOf("\n") >= 0)) found.push({ at: m.index, len: m[0].length, v: m[1] });
    found.sort(function (a, b) { return a.at - b.at; });
    for (var i = 0; i < found.length; i++) {
      var before = t.slice(Math.max(0, found[i].at - 10), found[i].at);
      if (/رصيد|balance|bal\b|avail/i.test(before)) continue;
      /* a charge in another currency: a fee on its own is not what was paid, and neither is what is left */
      var onLine = t.slice(t.lastIndexOf("\n", found[i].at) + 1, found[i].at);
      if (abroad && /رصيد[^0-9]*$/.test(onLine)) continue;
      if (abroad && /(رسوم|الرسوم|ضريبة|الضريبة|\bfees?\b|\bVAT\b|\btax\b)[^\n0-9]{0,20}$/i.test(before)) continue;
      /* the same fee written the other way round: "SAR 0.95 :رسوم" */
      if (abroad && /^\s*:\s*(رسوم|الرسوم|ضريبة|الضريبة|fees?\b|VAT\b|tax\b)/i.test(t.slice(found[i].at + found[i].len))) continue;
      /* "Card 1234 SAR 45.00": the 4 digits after a card word are the card, not the amount */
      if (/(card|acct|account|بطاقة|البطاقة|حساب|الحساب|ending|\*)\s*:?\s*\**$/i.test(before) && /^\d{4}$/.test(found[i].v)) continue;
      return toNumber(found[i].v);
    }
    return null;
  }

  var FOREIGN = "USD|EUR|GBP|AED|KWD|BHD|QAR|OMR|EGP|JOD|TRY|INR|PKR|CAD|AUD|CHF|JPY|CNY|SEK|NOK|DKK|MYR|SGD|THB|دولار|يورو|جنيه استرليني|درهم|دينار";

  function cur(w) {
    var map = { "دولار": "USD", "يورو": "EUR", "درهم": "AED", "دينار": "KWD" };
    return map[w] || String(w).toUpperCase();
  }

  /** An amount in another currency: { amount, currency }, or null. A "$" counts as USD. */
  function foreignOf(t) {
    var m = t.match(new RegExp("(?:^|[^A-Za-z])(" + FOREIGN + ")\\s*:?\\s*" + NUM, "i")) || null;
    if (m) return { currency: cur(m[1]), amount: toNumber(m[2]) };
    m = t.match(new RegExp(NUM + "\\s*(" + FOREIGN + ")(?![A-Za-z])", "i"));
    if (m) return { currency: cur(m[2]), amount: toNumber(m[1]) };
    m = t.match(new RegExp("\\$\\s*" + NUM));
    if (m) return { currency: "USD", amount: toNumber(m[1]) };
    return null;
  }

  /* the fee the message itself shows, 0 when it shows none */
  function feeOf(t) {
    var m = t.match(new RegExp("(?:رسوم|\\bfees?\\b)[^\\n0-9]{0,20}?" + NUM, "i"));
    return m ? toNumber(m[1]) : 0;
  }

  function balanceOf(t) {
    var m = t.match(new RegExp("رصيد\\s*:?\\s*" + CUR + "?\\s*" + NUM));
    return m ? toNumber(m[1]) : null;
  }

  /*
   * Numbers: the last 4 digits right after a word that says what they are.
   * "to" words: ل*1234, لـ1234, الى:1234, إلى: 1234. Everything else is
   * where the money came from: بطاقة *1234, عبر:1234, من1234, حساب*1234 ...
   */
  function numbersOf(t) {
    var out = { from: [], to: [] };
    /* a label only counts as a whole word: the ل at the end of ابل is not "to" */
    var re = /(^|[^\p{L}])(بطاقة|البطاقة|عبر|من|حساب|الحساب|آيبان|ايبان|mada|Mada|مدى|ابل|باي|الى|إلى|لـ|ل|card|Card|CARD|acct|Acct|account|Account|ending|Ending|card ending|Card ending)[ \t]*[:\-،,]?[ \t]*ـ?[ \t]*\**[ \t]*(\d{4})(?!\d)/gu;
    var m;
    while ((m = re.exec(t))) {
      var to = /^(الى|إلى|لـ|ل)$/.test(m[2]);
      var list = to ? out.to : out.from;
      if (list.indexOf(m[3]) < 0) list.push(m[3]);
    }
    return out;
  }

  /* where the money went: the line that starts with لدى, لـ, ل or من followed by a name */
  function merchantOf(t) {
    var lines = t.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^(?:لدى|لـ|ل|من)\s*:?\s*\**\s*\.*\s*(.+)$/);
      if (!m) continue;
      var v = m[1].trim();
      /* "Apple Pay" is how it was paid; a shop whose name starts with apple is a shop */
      if (/^\d/.test(v) || /^(مدى|فيزا|(apple|ابل|أبل)\s*(pay|باي))/i.test(v)) continue;
      v = v.replace(/\s*(مدى|فيزا)[\s\S]*$/, "").replace(/^\.+/, "").trim();
      if (/[A-Za-z؀-ۿ]/.test(v)) return v;
    }
    /* all on one line: "... لدى durat 2026-10-24" */
    var one = t.replace(/\n/g, " ").match(/(?:لدى|لـ|من)\s*:?\s*\**\.*\s*([A-Za-z][A-Za-z0-9 .&'-]*?)\s*(?=\d{1,4}[-\/:]|في\s|$)/);
    if (one) return one[1].trim();
    /* English: "... at JARIR on 2026-12-05", "... at Starbucks" */
    var en = t.replace(/\n/g, " ").match(/\b(?:at|merchant:?)\s+([A-Za-z][A-Za-z0-9 .&'-]*?)(?=\s+(?:on|at|from|using|via|ref|card|avail|balance|online)\b|\s+\d{1,4}[-\/:]|[.,;](?=\s|$)|$)/i);
    return en ? en[1].trim() : "";
  }

  function billerOf(t) {
    var m = t.match(/الخدمة\s*:?\s*([^\n]+)/);
    return m ? m[1].replace(/الفاتورة.*$/, "").trim() : "";
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function validDate(y, m, d) {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2020 || y > 2099) return null;
    var dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return y + "-" + pad(m) + "-" + pad(d);
  }

  /*
   * The date. Banks write it many ways (2026-10-24, 24-10-2026, 30-09-26,
   * 25/10/26, and Al Rajhi also 26/10/25 for 25 Oct 2026), so every
   * reading that makes sense is tried and the one closest to the day the
   * message arrived wins.
   */
  function dateOf(t, arrived) {
    var re = /(\d{1,4})[-\/](\d{1,2})[-\/](\d{1,4})/g;
    var m;
    var options = [];
    while ((m = re.exec(t))) {
      var a = Number(m[1]);
      var b = Number(m[2]);
      var c = Number(m[3]);
      if (m[1].length === 4) options.push(validDate(a, b, c));
      else if (m[3].length === 4) options.push(validDate(c, b, a));
      else {
        options.push(validDate(c, b, a));
        options.push(validDate(a, b, c));
      }
    }
    options = options.filter(Boolean);
    if (!options.length) return arrived || "";
    if (!arrived) return options[0];
    options.sort(function (x, y) {
      return Math.abs(Calc.daysBetween(x, arrived)) - Math.abs(Calc.daysBetween(y, arrived));
    });
    return options[0];
  }

  function typeOf(t) {
    if (/رمز\s*(مؤقت|التفعيل|التحقق|الدخول)?\s*:?\s*\d{4,6}(?!\d)|\b\d{4,6}\b[^\n]*\b(verification|login) code\b/i.test(t)) return "code";
    /* "code: 123456" alone is a one time code; inside a purchase it is its approval number */
    var bought = /^(شراء|(pos |online |international )?purchase\b)/i.test(t) && !/otp|verification|do not share|one.?time|لا تشارك/i.test(t);
    if (!bought && /\bcode\s*:\s*\d{4,6}(?!\d)/i.test(t)) return "code";
    if (/تم دخولك|رمز التحقق|رمز الدخول لمرة|كلمة المرور|تمت (ا|إ)ضافة المستفيد|OTP/i.test(t)) return "ignore";
    /* a failed attempt moved no money; a reversal gives money back */
    if (/رفض|مرفوض|رصيد(ك)? غير كاف|غير ناجح|لم تتم|فشل|تعذر|لم يتم (تنفيذ|[اإ]تمام)|لم تنفذ|لم تكتمل|declined|rejected|not approved|insufficient|\bfailed\b|unsuccessful|(could|was) ?n[o']t (be )?(completed|processed)|unable to (complete|process)/i.test(t)) return "declined";
    /* a bill that was issued is not a bill that was paid */
    if (/صدور فاتور|فاتورة جديدة|new (bill|invoice)|(bill|invoice) (has been |is )?(issued|ready)/i.test(t)) return "notice";
    if (/عكس|reversal|reversed/i.test(t)) return "reversal";
    if (/رواتب|راتب|\bsalary\b/i.test(t)) return "salary";
    if (/حوالة بين حساباتك|بطاقة[^\n:]*:\s*تحويل/.test(t)) return "own_transfer";
    if (/سداد فاتورة/.test(t)) return "bill";
    if (/بطاقة\s*(فيزا|ائتمانية|ماستركارد)?\s*:?\s*سداد/.test(t)) return "card_payment";
    if (/حوالة\s*(داخلية|محلية|دولية)?\s*صادرة/.test(t)) return "transfer_out";
    if (/حوالة\s*(داخلية|محلية)?\s*واردة|(ا|إ)يداع حوالة/.test(t)) return "transfer_in";
    if (/(ا|إ)ضافة\s*(ال)?(ا|أ)موال/.test(t)) return "topup";
    if (/استرداد|مرتجع|refund/i.test(t)) return "refund";
    if (/سحب/.test(t)) return "withdrawal";
    if (/withdrawal|atm cash/i.test(t)) return "withdrawal";
    if (/شراء|دفع|\bpurchase\b|\bpos\b|\bspent\b|\bpaid\b/i.test(t)) return /انترنت|إنترنت|internet|online|e-?commerce/i.test(t) ? "online" : "purchase";
    return "unknown";
  }

  /** The facts in one message. `arrived` is the day it reached the hub (YYYY-MM-DD). */
  function read(text, sender, arrived) {
    var t = clean(text);
    var bank = bankOf(sender) || guessBank(t);
    var type = typeOf(t);
    var nums = numbersOf(t);
    var time = (t.match(/(\d{1,2}):(\d{2})/) || [])[0] || "";
    var foreign = foreignOf(t);
    var out = {
      bank: bank,
      type: type,
      foreign: foreign,
      amount: amountOf(t, !!foreign),
      balance: balanceOf(t),
      fee: feeOf(t),
      date: dateOf(t, arrived),
      time: time,
      from: nums.from,
      to: nums.to,
      merchant: type === "bill" ? "" : merchantOf(t),
      biller: type === "bill" ? billerOf(t) : "",
      text: t,
    };
    /* an incoming transfer's "account" is the one it arrived in; a card repayment's card is where it went */
    if (type === "transfer_in" && !out.to.length && out.from.length) {
      var acctNum = (t.match(/حساب\s*\**\s*(\d{4})/) || [])[1];
      if (acctNum) {
        out.to = [acctNum];
        out.from = out.from.filter(function (n) { return n !== acctNum; });
      }
    }
    /* money taken off a card into an account: the card is where it came from */
    var cardOut = t.match(/من\s*بطاقة\s*:?\s*\**(\d{4})[\s\S]*الى\s*حساب\s*:?\s*\**(\d{4})/);
    if (type === "own_transfer" && cardOut) {
      out.from = [cardOut[1]];
      out.to = [cardOut[2]];
    }
    if (type === "card_payment" && !out.to.length) {
      out.to = out.from;
      out.from = [];
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  accounts                                                         */
  /* ---------------------------------------------------------------- */

  function tokens(a) {
    return bare(a.sms || "").split(" ").filter(String);
  }

  function accountByNumber(accounts, n) {
    return accounts.filter(function (a) { return tokens(a).indexOf(n) >= 0; })[0] || null;
  }

  /* a wallet whose messages have no number: the account that lists the wallet's name */
  function accountByName(accounts, name) {
    var b = bare(name);
    if (!b) return null;
    var hits = accounts.filter(function (a) {
      return tokens(a).some(function (tk) { return !/^\d+$/.test(tk) && (b === tk || b.indexOf(tk + " ") === 0 || b.split(" ")[0] === tk); });
    });
    return hits.length === 1 ? hits[0] : null;
  }

  var WALLETS = /^(barq|urpay|stc ?bank|stc ?pay|برق)\b/i;

  /* ---------------------------------------------------------------- */
  /*  deciding                                                         */
  /* ---------------------------------------------------------------- */

  function near(a, b, days) {
    return a && b && Math.abs(Calc.daysBetween(String(a).slice(0, 10), String(b).slice(0, 10))) <= days;
  }

  function same(a, b) {
    return Math.abs(Number(a) - Number(b)) < 0.01;
  }

  function isPayday(date) {
    return Calc.range(Calc.monthOf(date)).start === date;
  }


  /* only a shop that sells fuel: by its name, or one he has put in the fill's envelope before */
  function stationLike(ctx, shop, envId) {
    if (!shop) return false;
    if (/station|petrol|fuel|gas\b|محطة|وقود|بنزين|المحروقات/i.test(shop)) return true;
    var memory = ctx.memory || {};
    return Object.keys(memory).some(function (k) { return memory[k] === envId && k === memoryKey("merchant", k.split("|")[0], shop); }) ||
      (ctx.payments || []).some(function (x) { return !x.del && x.env === envId && x.source === "sms" && x.note === shop; });
  }

  var BILLERS = [
    [/مياه|water/i, "water"],
    [/كهرباء|electric/i, "electricity"],
    [/الاتصالات|stc/i, "stc"],
    [/موبايلي|mobily/i, "mobily"],
    [/زين|zain/i, "zain"],
    [/جوي|jawwy|jawway/i, "jawway"],
  ];

  function billerEnv(biller, envs) {
    for (var i = 0; i < BILLERS.length; i++) {
      if (!BILLERS[i][0].test(biller)) continue;
      var word = BILLERS[i][1];
      var e = envs.filter(function (x) { return bare(x.name).indexOf(word) >= 0 || bare(x.id) === word; })[0];
      if (e) return e;
    }
    return null;
  }

  /** What the app has learned: a merchant on an account, a biller, or a transfer number, to an envelope. */
  function memoryKey(kind, acct, name) {
    if (kind === "biller") return "biller|" + bare(name);
    if (kind === "to") return "to|" + name;
    return (acct || "") + "|" + bare(name);
  }

  /**
   * What one message means.
   * ctx: { accounts, envs, ignore (numbers not tracked), memory ({ key: env or "sub:<id>" }),
   *        subs, payments, trips, others (other messages already read), closed(month), now (ISO) }
   * Returns { status, ... } where status is one of:
   *   ignored   nothing to do (logins, salary, a card outside the books)
   *   move      between your own accounts; on payday nothing to log
   *   post      a new payment: { payment }
   *   match     already in the books: { ref }, maybe with { postTrip }
   *   update    a bill or subscription posted by itself, now with the real amount: { ref, amount }
   *   waiting   held a while for a Household trip to match it
   *   review    needs you: { reason, ... }
   *   unread    could not read it
   */
  function decide(sms, p, ctx) {
    var accounts = ctx.accounts || [];
    var envs = ctx.envs || [];
    var ignore = ctx.ignore || [];
    var memory = ctx.memory || {};
    var amount = p.amount;
    var date = p.date;
    var month = date ? Calc.monthOf(date) : "";

    if (p.type === "ignore") return { status: "ignored", why: "notice" };
    if (p.type === "code") return { status: "ignored", why: "code" };
    if (p.type === "salary") return { status: "ignored", why: "salary" };
    /* a failed payment or a bill notice never posts, and is not dropped either: it waits for him */
    if (p.type === "declined" || p.type === "notice") {
      var on = p.from[0] ? accountByNumber(accounts, p.from[0]) : accountByName(accounts, p.bank);
      return { status: "review", reason: p.type === "declined" ? "failed" : "notice", acct: on ? on.id : "", what: p.merchant || p.biller || "" };
    }
    /* money in another currency: the riyal amount is not in the message, so it waits for a look */
    if (p.foreign && !(amount > 0) && p.type !== "unknown" && date) {
      var fsrc = p.from[0] ? accountByNumber(accounts, p.from[0]) : null;
      return { status: "review", reason: "foreign", currency: p.foreign.currency, foreign: p.foreign.amount, what: p.merchant || "", acct: fsrc ? fsrc.id : "", key: memoryKey("merchant", fsrc ? fsrc.id : "", p.merchant) };
    }
    if (p.type === "unknown" || !(amount > 0) || !date) return { status: "unread" };

    var fromNum = p.from[0] || "";
    var toNum = p.to[0] || "";
    var srcIgnored = fromNum && ignore.indexOf(fromNum) >= 0;
    var dstIgnored = toNum && ignore.indexOf(toNum) >= 0;
    var src = fromNum ? accountByNumber(accounts, fromNum) : null;
    var dst = toNum ? accountByNumber(accounts, toNum) : null;
    /* messages from a wallet with no number belong to that wallet */
    var refundLike = p.type === "refund" || p.type === "reversal";
    var walletAcct = accountByName(accounts, p.bank);
    if (!src && !fromNum && (p.type === "purchase" || p.type === "online" || refundLike || p.type === "withdrawal")) src = walletAcct;
    if (!dst && !toNum && (p.type === "topup" || p.type === "transfer_in")) dst = walletAcct;
    if (!dst && p.type === "transfer_out" && !toNum && walletAcct) dst = null;
    /* SNB's own account is not in its transfer messages: one account at the sending bank */
    if (!src && !fromNum && p.type === "transfer_out") src = walletAcct;

    function link(num) {
      return { status: "review", reason: "link", number: num };
    }

    function moveOrReview(from, to) {
      return { status: "move", from: from ? from.id : "", to: to ? to.id : "", payday: isPayday(date) };
    }

    if (ctx.closed && ctx.closed(month)) return { status: "review", reason: "closed" };

    switch (p.type) {
      case "own_transfer":
        if (fromNum && !src && !srcIgnored) return link(fromNum);
        if (toNum && !dst && !dstIgnored) return link(toNum);
        return moveOrReview(src, dst);

      case "card_payment":
        if (dstIgnored) return { status: "ignored", why: "untracked" };
        if (!dst) return link(toNum);
        return moveOrReview(null, dst);

      case "topup": {
        if (fromNum && !src && !srcIgnored) return link(fromNum);
        if (src || srcIgnored) return moveOrReview(src, dst);
        /* no number for where it came from: a matching payment out of another of your accounts the same day */
        var pair = (ctx.others || []).filter(function (o) {
          return o.date === date && (o.status === "move" || o.status === "move-ok") && (same(o.amount, amount) || (o.amount > amount && o.amount - amount <= 1));
        })[0];
        if (pair) return moveOrReview(null, dst);
        return { status: "review", reason: "money-in", acct: dst ? dst.id : "" };
      }

      case "transfer_in": {
        if (toNum && !dst && !dstIgnored) return link(toNum);
        if (src) return moveOrReview(src, dst);
        var twin = (ctx.others || []).filter(function (o) {
          return o.date === date && (o.status === "move" || o.status === "move-ok") && o.amount >= amount && o.amount - amount <= 1;
        })[0];
        if (twin) return moveOrReview(null, dst);
        return { status: "review", reason: "money-in", acct: dst ? dst.id : "" };
      }

      case "transfer_out": {
        if (!src && fromNum && !srcIgnored) return link(fromNum);
        if (dst) return moveOrReview(src, dst);
        var known = memory[memoryKey("to", "", toNum)];
        if (known && !envs.some(function (e) { return e.id === known; })) known = "";
        var what = "Transfer to " + toNum;
        var sent = lookFor(ctx, sms, p, src, { how: "transfer", env: known || "" });
        if (sent.yes) return settle(ctx, sms, src, sent.yes, sent, amount, date, what, { what: what });
        var maybe = sent.ask[0];
        if (known) {
          if (maybe && maybe.type !== "due") return asked(src, maybe, what, sent);
          if (envs.some(function (e) { return e.id === known && e.kind === "bill"; }) && taken(ctx, known, date)) {
            return { status: "review", reason: "again", acct: src ? src.id : "", what: what, env: known };
          }
          return { status: "post", payment: payment(sms, src, known, amount, date, what, "spend") };
        }
        /* a bill still expected is offered on the card; anything already recorded is asked about */
        if (maybe && (!maybe.bill || maybe.type !== "due")) return asked(src, maybe, what, sent);
        return { status: "review", reason: "spend", acct: src ? src.id : "", key: memoryKey("to", "", toNum), what: what, bill: maybe ? maybe.id : "" };
      }

      case "bill": {
        if (fromNum && !src && !srcIgnored) return link(fromNum);
        var onCard = src && src.id === ctx.card && ctx.visaOn && ctx.visaOn(month);
        var noGuess = fromCardCycle(ctx, src, month);
        var be = memory[memoryKey("biller", "", p.biller)];
        var e = be ? envs.filter(function (x) { return x.id === be; })[0] : billerEnv(p.biller, envs);
        var hit = lookFor(ctx, sms, p, src, { how: "bill", env: e ? e.id : "" });
        if (hit.yes) return settle(ctx, sms, src, hit.yes, hit, amount, date, p.biller, { what: p.biller });
        var close = hit.ask[0];
        if (close && close.type !== "due" && (e || !close.bill)) return asked(src, close, p.biller, hit);
        if (e && e.kind === "bill" && taken(ctx, e.id, date)) return { status: "review", reason: "again", acct: src ? src.id : "", what: p.biller, env: e.id };
        if (onCard) return { status: "post", payment: payment(sms, src, ctx.cardEnv, amount, date, p.biller, "spend") };
        /* from the first Visa cycle no card charge is placed by who billed it */
        if (noGuess) return { status: "post", payment: payment(sms, src, ctx.cardEnv, amount, date, p.biller, "spend") };
        if (!e) return { status: "review", reason: "spend", acct: src ? src.id : "", key: memoryKey("biller", "", p.biller), what: p.biller, bill: close ? close.id : "" };
        if (e.kind === "bill") return { status: "post", payment: Object.assign(payment(sms, src, e.id, amount, date, p.biller, "bill"), { id: free(ctx, Calc.billId(month, e.id), sms) }) };
        return { status: "post", payment: payment(sms, src, e.id, amount, date, p.biller, "spend") };
      }

      case "purchase":
      case "online":
      case "withdrawal":
      case "reversal":
      case "refund": {
        if (srcIgnored) return { status: "ignored", why: "untracked" };
        if (!src) return fromNum ? link(fromNum) : { status: "review", reason: "link-bank", bank: p.bank };
        /* paying a wallet of yours with a card is a move, not spending */
        if (!refundLike && WALLETS.test(p.merchant)) {
          return moveOrReview(src, accountByName(accounts, p.merchant.split(" ")[0]));
        }
        var dir = refundLike ? "income" : "spend";
        var held = envs.filter(function (x) { return x.home_acct === src.id && x.kind !== "remaining" && x.active !== "no"; });
        var heldIds = held.map(function (x) { return x.id; });

        /* card: a charge once shares run. noGuess: from the first Visa cycle on, shares or not, its shop never places it */
        var card = src.id === ctx.card && ctx.visaOn && ctx.visaOn(month);
        var noGuess = fromCardCycle(ctx, src, month);

        /* a subscription on the list. It is only taken for it by itself when the price is about
           the listed one and the card or account is the one that pays it; otherwise it asks */
        var sub = dir === "spend" ? matchSub(p.merchant, ctx.subs || [], memory, amount) : null;
        var near5 = !!sub && Math.abs(amount - Number(sub.amount)) <= Math.max(1, Number(sub.amount) * 0.05);
        var flag = sub && !same(sub.amount, amount) ? "price" : "";
        /* the whole envelope was paid in one go this month, before the list existed */
        if (near5) {
          var bulk = Calc.billId(month, sub.env);
          if ((ctx.payments || []).some(function (x) { return x.id === bulk && !x.del; })) return { status: "match", ref: bulk, sub: sub.id };
        }

        var seen = lookFor(ctx, sms, p, src, { how: "shop", out: dir === "spend", env: dir === "spend" ? shopEnv(ctx, src, p.merchant) : "", sub: sub ? sub.id : "" });
        if (seen.yes) return settle(ctx, sms, src, seen.yes, seen, amount, date, sub ? sub.name : p.merchant, seen.yes.sub ? { sub: seen.yes.sub, flag: flag, what: p.merchant } : { what: p.merchant });

        /* a Household trip paid with this account's card */
        var trip = dir === "spend" && (ctx.trips || []).filter(function (tr) {
          var ref = tr.budget === "posted" ? tr.budget_ref : "trip-" + tr.id;
          return tr.status === "done" && tr.budget !== "skipped" && !(ctx.linked || {})[ref] && same(tr.total, amount) && near(tr.date, date, 1) && (card || heldIds.indexOf(tr.env) >= 0 || !tr.env);
        })[0];
        if (trip) {
          if (trip.budget === "posted") return { status: "match", ref: trip.budget_ref, fix: card ? { acct: src.id } : undefined };
          var tenv = trip.env && (card || heldIds.indexOf(trip.env) >= 0) ? trip.env : heldIds.length === 1 ? heldIds[0] : "";
          if (tenv) return { status: "match", ref: "trip-" + trip.id, postTrip: { trip: trip.id, env: tenv, acct: src.id } };
        }

        /* might be money already in the books: asked, never counted twice by itself. A listed
           subscription asks below; a card charge asks in Not sorted, which offers what posted */
        var doubt = seen.ask.filter(function (r) {
          return r.type !== "due" && !((r.type === "self" || r.type === "tap") && (r.sub || noGuess));
        })[0];
        if (doubt) return asked(src, doubt, p.merchant || "", seen);

        var asks = null;
        if (sub) {
          var sid = "sub-" + month + "-" + sub.id;
          var there = (ctx.payments || []).filter(function (x) { return x.id === sid && !x.del; })[0];
          var usual = there ? there.acct : ctx.subAcct ? ctx.subAcct(sub, month) : sub.acct || (envs.filter(function (x) { return x.id === sub.env; })[0] || {}).home_acct;
          /* already confirmed this month: this one is another charge */
          if (!there || !(ctx.linked || {})[sid]) {
            if (!near5 || (usual && usual !== src.id)) asks = sub;
            else if (!there) return { status: "post", payment: Object.assign(payment(sms, src, sub.env, amount, date, sub.name, "spend"), { id: sid, sub: sub.id }), sub: sub.id, flag: flag };
          }
        }

        /* might be a listed subscription, but not surely: ask. A Visa charge from the first Visa cycle asks in Not sorted */
        if (asks && !noGuess) return { status: "review", reason: "spend", acct: src.id, sub: asks.id, what: p.merchant || asks.name, key: "" };

        /* a subscription row already tapped or posted that the price and account do not set apart */
        var again = !noGuess && seen.ask.filter(function (r) { return r.sub && (r.type === "self" || r.type === "tap"); })[0];
        if (again) return asked(src, again, p.merchant || "", seen);

        /* learned before */
        var mem = noGuess ? null : memory[memoryKey("merchant", src.id, p.merchant)];
        if (mem && envs.some(function (x) { return x.id === mem; })) {
          return { status: "post", payment: payment(sms, src, mem, dir === "income" ? -amount : amount, date, p.merchant, dir) };
        }

        /* the envelopes shared with Household wait a while for her trip */
        var household = held.filter(function (x) { return x.household === "yes"; });
        if (household.length && dir === "spend" && !sms.force && ctx.now && hoursSince(sms.ts, ctx.now) < 12) return { status: "waiting" };

        if (held.length === 1 && p.type !== "withdrawal") {
          return { status: "post", payment: payment(sms, src, held[0].id, dir === "income" ? -amount : amount, date, p.merchant, dir) };
        }
        return { status: "review", reason: dir === "income" ? "money-in" : "spend", acct: src.id, key: memoryKey("merchant", src.id, p.merchant), what: p.merchant || (p.type === "withdrawal" ? "Cash" : "") };
      }
    }
    return { status: "unread" };
  }

  /* every row the message's money could be, settled by the one rule in calc.js */
  function lookFor(ctx, sms, p, src, more) {
    var n = Object.assign({ out: true, amount: p.amount, acct: src ? src.id : "", date: p.date, fee: p.fee, env: "", sub: "" }, more);
    var not = {};
    String(sms.notsame || "").split(",").forEach(function (x) { if (x) not[x] = 1; });
    var month = Calc.monthOf(p.date);
    var rows = Calc.moneyRows({ payments: ctx.payments, envs: ctx.envs, linked: ctx.linked, not: not, acct: n.acct,
      expected: (ctx.expected || []).filter(function (x) { return x.month <= month; }) });
    /* a trip or a Car entry paid with the card may name another account */
    var card = src && src.id === ctx.card && ctx.visaOn && ctx.visaOn(month);
    rows.forEach(function (r) {
      if (r.type === "typed" && ctx.card && r.acct === ctx.card) r.onCard = true;
      if (r.type === "trip") r.anyAcct = card || !r.env;
      if (r.type === "fill") {
        r.anyAcct = true;
        r.station = stationLike(ctx, p.merchant, r.env);
      }
    });
    var hit = Calc.pickSame(n, rows);
    hit.how = n.how;
    hit.due = rows.filter(function (r) { return r.type === "due"; });
    return hit;
  }

  /* the message is this row: what to write */
  function settle(ctx, sms, src, r, hit, amount, date, note, more) {
    if (r.type === "due") {
      var item = r.item;
      var pay = paidBill(ctx, sms, src, item, amount, date, item.sub ? item.note : note);
      if (item.sub) Object.assign(pay, { kind: "spend", sub: item.sub });
      return Object.assign({ status: "post", payment: pay }, more || {});
    }
    var row = r.x;
    var fix = {};
    var late = null;
    var closed = !!(ctx.closed && ctx.closed(Calc.monthOf(r.date)));
    var other = src && row.acct !== src.id;
    if (r.type === "tap" || r.type === "self") {
      if (closed) {
        return Math.abs(r.amount - amount) < 0.01 ? { status: "match", ref: r.id } : asked(src, r, more && more.what, hit);
      }
      var card = src && src.id === ctx.card && ctx.visaOn && ctx.visaOn(Calc.monthOf(date));
      var move = other && (r.type === "tap" || card) ? { acct: src.id } : paidElsewhere(ctx, row, src, Calc.monthOf(date));
      /* a transfer of the very amount adds nothing to what posted */
      if (hit.how === "transfer" && Math.abs(r.amount - amount) < 0.01) return { status: "match", ref: r.id, fix: move };
      return Object.assign({ status: "update", ref: r.id, amount: amount, was: Number(row.amount), env: r.env, fix: move }, more || {});
    }
    if (r.type === "typed" && r.bill) {
      if (other) fix.acct = src.id;
      if (row.kind !== "bill") fix.kind = "bill";
      if (r.claims) {
        fix.bill = r.claims.id;
        late = r.claims;
      }
    } else if (other && r.type === "fill" && src.id === ctx.card && ctx.visaOn && ctx.visaOn(Calc.monthOf(date))) fix.acct = src.id;
    if (closed) fix = {};
    return { status: "match", ref: r.id, fix: Object.keys(fix).length ? fix : undefined, late: late };
  }

  /* not enough to go by: he is asked "same payment?" */
  function asked(src, r, what, hit) {
    var open = r.type === "typed" && r.bill ? ((hit && hit.due) || []).filter(function (x) { return x.env === r.env && !x.sub; })[0] : null;
    var due = r.claims ? r.claims.id : open ? open.id : "";
    /* a yes about a fill-up teaches the station, so the next one needs no question */
    var key = r.type === "fill" && src && what ? memoryKey("merchant", src.id, what) : "";
    /* the one asked about first, then any other it could be: a no moves on to the next */
    var rest = ((hit && hit.ask) || []).filter(function (x) { return x.type !== "due" && x.id !== r.id; }).map(function (x) { return x.id; });
    return { status: "review", reason: "same", acct: src ? src.id : "", what: what || "", env: r.env, same: [r.id].concat(rest).join(","), bill: due, key: key };
  }

  /* a new row never writes over one that is there */
  function free(ctx, id, sms) {
    return (ctx.payments || []).some(function (x) { return x.id === id && !x.del; }) ? "sms-" + sms.id : id;
  }

  function fromCardCycle(ctx, src, month) {
    return !!(src && ctx.card && src.id === ctx.card && ctx.visaFrom && month >= ctx.visaFrom);
  }

  /* something posted on the card that the bank says was paid from another account */
  function paidElsewhere(ctx, row, src, month) {
    if (!src || !ctx.card || row.acct !== ctx.card || src.id === ctx.card || !(ctx.visaOn && ctx.visaOn(month))) return undefined;
    return { acct: src.id };
  }

  function hoursSince(ts, now) {
    if (!ts) return 0;
    return (Date.parse(now) - Date.parse(ts)) / 3600000;
  }

  /* the bill envelope a shop's name points to: a biller's name, or one he has put there before */
  function shopEnv(ctx, src, merchant) {
    if (!merchant) return "";
    var bills = (ctx.envs || []).filter(function (e) { return e.kind === "bill"; });
    var learned = (ctx.memory || {})[memoryKey("merchant", src.id, merchant)];
    var e = bills.filter(function (x) { return x.id === learned; })[0] || billerEnv(merchant, bills);
    return e ? e.id : "";
  }

  /* this cycle's bill already settled by a message: another payment is asked about */
  function taken(ctx, envId, date) {
    var id = Calc.billId(Calc.monthOf(date), envId);
    return !!(ctx.linked || {})[id] && (ctx.payments || []).some(function (x) { return x.id === id && !x.del; });
  }

  function matchSub(merchant, subs, memory, amount) {
    var b = bare(merchant);
    if (!b) return null;
    var viaMemory = memory["sub|" + b];
    var list = subs.filter(function (s) { return s.active !== "no" && !s.del; });
    if (viaMemory) {
      var m = list.filter(function (s) { return s.id === viaMemory; })[0];
      if (m) return m;
    }
    /* one shop can bill several (Apple): the nearest price is the one meant */
    function off(s) { return Math.abs(Number(s.amount) - amount); }
    return list.filter(function (s) {
      var words = bare(s.merchant || s.name);
      return words && (b.indexOf(words) >= 0 || words.indexOf(b) >= 0);
    }).sort(function (x, y) { return off(x) - off(y); })[0] || null;
  }

  function payment(sms, acct, env, amount, date, note, kind) {
    return {
      id: "sms-" + sms.id,
      date: date,
      env: env,
      acct: acct ? acct.id : "",
      amount: amount,
      label: "",
      note: note || "",
      kind: kind === "income" ? "income" : kind === "bill" ? "bill" : "spend",
      source: "sms",
    };
  }

  /* the row that records an expected bill as paid by this message; a closed month is never written to */
  function paidBill(ctx, sms, src, item, amount, date, note) {
    var own = Calc.monthOf(item.date);
    var at = Calc.monthOf(date) === own || (ctx.closed && ctx.closed(own)) ? date : item.date;
    return Object.assign(payment(sms, src, item.env, amount, at, note || "", "bill"), { id: item.id });
  }

  /** "out" money left an account, "in" it arrived, "" not one half of a transfer. */
  function sideOf(p) {
    if (p.type === "transfer_out") return "out";
    if (p.type === "transfer_in" || p.type === "topup") return "in";
    if (p.type === "own_transfer") return /صادرة/.test(p.text) ? "out" : /واردة/.test(p.text) ? "in" : "";
    if ((p.type === "purchase" || p.type === "online") && WALLETS.test(p.merchant)) return "out";
    return "";
  }

  /** The accounts a message names, for one that was never decided (a closed month). */
  function sidesOf(p, accounts) {
    function by(n) { var a = n ? accountByNumber(accounts, n) : null; return a ? a.id : ""; }
    var from = by(p.from[0]);
    var to = by(p.to[0]);
    var wallet = accountByName(accounts, p.bank);
    var w = wallet ? wallet.id : "";
    if (!from && !p.from.length && /^(purchase|online|withdrawal|refund|reversal|transfer_out|declined|notice)$/.test(p.type)) from = w;
    if (!to && !p.to.length && /^(topup|transfer_in)$/.test(p.type)) to = w;
    if (!to && /^(purchase|online)$/.test(p.type) && WALLETS.test(p.merchant)) {
      var mine = accountByName(accounts, p.merchant.split(" ")[0]);
      to = mine ? mine.id : "";
    }
    return { from: from, to: to };
  }

  /** A row id for a memory key (row ids are letters, digits, - and _ only). */
  function memoryId(key) {
    var h = 0x811c9dc5;
    var str = String(key);
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return "m" + h.toString(36) + "-" + str.length;
  }

  var Sms = {
    memoryId: memoryId,
    clean: clean,
    bare: bare,
    bankOf: bankOf,
    guessBank: guessBank,
    read: read,
    decide: decide,
    memoryKey: memoryKey,
    accountByNumber: accountByNumber,
    accountByName: accountByName,
    stationLike: stationLike,
    sideOf: sideOf,
    sidesOf: sidesOf,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Sms;
  else root.Sms = Sms;
})(typeof window !== "undefined" ? window : this);
