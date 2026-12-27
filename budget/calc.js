/*
 * Budget v2: the arithmetic. No screens, no storage, so it can be tested on
 * its own and every screen shows the same numbers.
 *
 * Months run from payday to the day before the next payday. A month is
 * named after the month it ends in: 25 Oct to 25 Nov 2026 is "2026-11".
 * Payday is the day in PAYDAYS below, moved a day earlier when it falls on
 * a Friday and a day later when it falls on a Saturday.
 *
 * Every amount moves as a line with two sides: an envelope (what the money
 * is for) and an account (where it sits). Envelope balances and account
 * balances are two ways of adding up the same lines, so the two totals must
 * always agree. That agreement is the books-balance check.
 */
(function (root) {
  "use strict";

  var KINDS = ["spending", "bill", "fund", "remaining"];

  /* ---------------------------------------------------------------- */
  /*  dates and months                                                 */
  /* ---------------------------------------------------------------- */

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function ymd(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function noon(s) {
    var p = String(s).split("-").map(Number);
    return new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
  }

  /*
   * The pay day of the month, from the payday in a given calendar month on.
   * Add a line here when an employer changes; months before it keep the old
   * day, so history never moves.
   */
  var PAYDAYS = [
    { from: "2000-01", day: 25 },
    { from: "2026-11", day: 25 }, // new employer: first paid on 26 Nov 2026 (the 27th is a Friday)
  ];

  function paydayOf(y, m) {
    var key = y + "-" + pad(m);
    var day = 25;
    PAYDAYS.forEach(function (r) {
      if (key >= r.from) day = r.day;
    });
    var w = new Date(y, m - 1, day, 12).getDay();
    return w === 5 ? day - 1 : w === 6 ? day + 1 : day;
  }

  function paydate(y, m) {
    return ymd(new Date(y, m - 1, paydayOf(y, m), 12));
  }

  /** The month a date falls in: "2026-10-25" -> "2026-11". */
  function monthOf(date) {
    var d = noon(date);
    var y = d.getFullYear();
    var m = d.getMonth() + 1;
    if (d.getDate() >= paydayOf(y, m)) {
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return y + "-" + pad(m);
  }

  function addMonths(month, n) {
    var p = month.split("-").map(Number);
    var y = p[0];
    var m = p[1] + n;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    while (m < 1) {
      m += 12;
      y -= 1;
    }
    return y + "-" + pad(m);
  }

  /** First and last day of a month: "2026-11" -> 2026-10-25 to 2026-11-24. */
  function range(month) {
    var p = month.split("-").map(Number);
    var py = p[0];
    var pm = p[1] - 1;
    if (pm < 1) {
      pm = 12;
      py -= 1;
    }
    var end = noon(paydate(p[0], p[1]));
    end.setDate(end.getDate() - 1);
    return { start: paydate(py, pm), end: ymd(end) };
  }

  /** When a bill falls due in a month: on payday, or on its day of the month. */
  function billDate(month, env) {
    if (env.on_payday === "yes") return range(month).start;
    return num(env.due_day) ? dueDate(month, env.due_day) : null;
  }

  /** The date a bill with this due day falls on inside a month. */
  function dueDate(month, day) {
    var r = range(month);
    var startDay = Number(r.start.slice(8));
    var y = Number(r.start.slice(0, 4));
    var m = Number(r.start.slice(5, 7));
    if (Number(day) < startDay) {
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    var last = new Date(y, m, 0).getDate();
    var s = y + "-" + pad(m) + "-" + pad(Math.min(Number(day), last));
    return s < r.start ? r.start : s > r.end ? r.end : s;
  }

  var FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /** "2026-11" -> "November 2026" style label, short: "Nov 2026" */
  function monthLabel(month) {
    var p = month.split("-").map(Number);
    return MONTHS[p[1] - 1] + " " + p[0];
  }

  function dayLabel(date) {
    var p = String(date).split("-").map(Number);
    return p[2] + " " + MONTHS[p[1] - 1];
  }

  function daysBetween(a, b) {
    return Math.round((noon(b) - noon(a)) / 86400000);
  }

  /* ---------------------------------------------------------------- */
  /*  money                                                            */
  /* ---------------------------------------------------------------- */

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  /** Rounds to the halala, so sums of floats do not show 0.0000001 gaps. */
  function r2(n) {
    var v = Math.round(n * 100) / 100;
    return v === 0 ? 0 : v; // never show -0
  }

  function money(n, opts) {
    var v = r2(num(n));
    var s = Math.abs(v).toLocaleString("en-US", {
      minimumFractionDigits: opts && opts.whole ? 0 : 2,
      maximumFractionDigits: opts && opts.whole ? 0 : 2,
    });
    return (v < 0 ? "-" : "") + s;
  }

  /* ---------------------------------------------------------------- */
  /*  reading the tables                                               */
  /* ---------------------------------------------------------------- */

  function byOrder(a, b) {
    return num(a.order) - num(b.order) || String(a.name || a.id).localeCompare(String(b.name || b.id));
  }

  function settingsOf(rows) {
    var s = {};
    (rows || []).forEach(function (r) {
      s[r.id] = r.value;
    });
    return s;
  }

  /**
   * Builds lookups once: envelopes by id and by name, each envelope's home
   * account and fixed splits, accounts by id.
   */
  function index(data) {
    var envs = (data.envelopes || []).slice().sort(byOrder);
    var accts = (data.accounts || []).slice().sort(byOrder);
    var env = {};
    var envByName = {};
    envs.forEach(function (e) {
      env[e.id] = e;
      envByName[String(e.name || "").trim().toLowerCase()] = e;
    });
    var acct = {};
    accts.forEach(function (a) {
      acct[a.id] = a;
    });
    var remaining = envs.filter(function (e) {
      return e.kind === "remaining";
    })[0];
    var splits = {};
    (data.splits || []).forEach(function (s) {
      if (!s.env || !s.acct || !num(s.amount)) return;
      (splits[s.env] = splits[s.env] || []).push(s);
    });
    return {
      envs: envs,
      accts: accts,
      env: env,
      acct: acct,
      envByName: envByName,
      remaining: remaining ? remaining.id : null,
      splits: splits,
      settings: settingsOf(data.settings),
    };
  }

  /** An envelope by id or, for shortcuts that send words, by name. */
  function findEnv(ix, ref) {
    if (!ref) return null;
    if (ix.env[ref]) return ix.env[ref];
    return ix.envByName[String(ref).trim().toLowerCase()] || null;
  }

  function homeOf(ix, envId) {
    var e = ix.env[envId];
    return e && e.home_acct && ix.acct[e.home_acct] ? e.home_acct : null;
  }

  /** The date of a payment: its own date, or the day the hub received it. */
  function dateOf(row) {
    if (row.date) return String(row.date).slice(0, 10);
    if (row.ts) return ymd(new Date(row.ts));
    return ymd(new Date());
  }

  /** How one envelope's month budget is spread over accounts. */
  function spread(ix, envId, amount) {
    var out = [];
    var home = homeOf(ix, envId);
    var fixed = 0;
    (ix.splits[envId] || []).forEach(function (s) {
      if (s.acct === home || !ix.acct[s.acct]) return;
      out.push({ acct: s.acct, amount: num(s.amount) });
      fixed += num(s.amount);
    });
    out.push({ acct: home, amount: num(amount) - fixed });
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  Visa shares                                                      */
  /*                                                                   */
  /*  A share is the part of an envelope spent on the card. The books   */
  /*  do not change shape: a card charge stays on the Visa envelope    */
  /*  and account, and which envelope it was for is kept beside it     */
  /*  (payments.vis). Per envelope this works out "left on the Visa"   */
  /*  (a spending budget, never cash) and the cash still reserved for  */
  /*  the card. Nothing happens before VISA_FROM or until a share is   */
  /*  set.                                                             */
  /* ---------------------------------------------------------------- */

  var VISA_FROM = "2027-01";

  function visaCard(ix) {
    var a = ix.accts.filter(function (x) { return x.type === "credit" && x.active !== "no"; })[0] || ix.acct.visa;
    if (!a) return null;
    var e = ix.envs.filter(function (x) { return x.home_acct === a.id && x.kind === "fund"; })[0];
    if (!e) return null;
    return { acct: a.id, env: e.id, limit: num(a.limit) || num(e.target), day: num(a.statement_day) || num(ix.settings.card_statement_day) || 25 };
  }

  function shareable(e) {
    return !!e && (e.kind === "spending" || e.kind === "bill");
  }

  function visaOn(data, month) {
    if (month < VISA_FROM) return false;
    return (data.vshares || []).some(function (r) {
      return !r.del && r.month <= month && (r.all === "yes" || num(r.amount) > 0);
    });
  }

  /* the row that decides an envelope's share in a month: that month's own, else the latest "from now on" */
  function shareRow(data, month, envId) {
    var own = null;
    var from = null;
    (data.vshares || []).forEach(function (r) {
      if (r.del || r.env !== envId) return;
      if (r.mode === "month") {
        if (r.month === month) own = r;
      } else if (r.month <= month && (!from || r.month > from.month)) from = r;
    });
    return own || from;
  }

  /* never more than the envelope's budget */
  function shareOf(data, month, envId, budget) {
    var r = month < VISA_FROM ? null : shareRow(data, month, envId);
    if (!r) return 0;
    var b = Math.max(0, num(budget));
    return r2(r.all === "yes" ? b : Math.min(b, Math.max(0, num(r.amount))));
  }

  /* ---- the room: next payday's money, spendable now on the card only ---- */

  /* what was given from the room to one envelope in a cycle (table advances) */
  function advanceOf(data, month, envId) {
    return Math.max(0, (data.advances || []).reduce(function (s, a) {
      return !a.del && a.env === envId && a.month === month ? r2(s + num(a.amount)) : s;
    }, 0));
  }

  /*
   * The room of a cycle. typed: what he typed (null: not set, never 0). given:
   * handed to envelopes. outside: card charges marked "Not from an envelope".
   * left: what can still be given (below zero: the charges outgrew the room).
   * spent and paid: the parts of given and outside the next payday pays.
   */
  function room(data, built, month) {
    var ix = built.index;
    var said = ix.settings["room_" + month];
    var typed = said === undefined || said === null || said === "" ? null : num(said);
    var mo = built.byMonth[month];
    var given = 0;
    var spent = 0;
    var unused = 0;
    var outside = 0;
    if (built.card && month >= VISA_FROM) {
      ix.envs.forEach(function (e) {
        if (!shareable(e)) return;
        given = r2(given + advanceOf(data, month, e.id));
        var v = mo && mo.env[e.id] && mo.env[e.id].visa;
        if (!v) return;
        spent = r2(spent + v.advUsed);
        unused = r2(unused + v.adv - v.advUsed);
      });
      (data.payments || []).forEach(function (p) {
        if (p.vis === "no" && monthOf(dateOf(p)) === month && cardCharge(ix, built.card, p)) outside = r2(outside + num(p.amount));
      });
      outside = Math.max(0, outside);
    }
    var paid = typed === null ? 0 : Math.max(0, r2(Math.min(outside, typed - given)));
    return { typed: typed, given: given, outside: outside, left: typed === null ? null : r2(typed - given - outside), spent: spent, unused: unused, paid: paid, due: r2(spent + paid) };
  }

  /*
   * Gives room to an envelope (add above 0) or takes it back (below 0).
   * { amount: the envelope's new total } or { error: why not }.
   */
  function advanceCheck(data, built, month, envId, add) {
    var ix = built.index;
    var mo = built.byMonth[month];
    var row = (data.months || []).filter(function (m) { return m.id === month; })[0];
    function said(n) { return money(Math.max(0, n)); }
    if (!row || row.status !== "open") return { error: monthLabel(month) + (row && row.status === "closed" ? " is closed." : " is not open yet.") };
    if (!built.card || !visaOn(data, month) || !shareable(ix.env[envId])) return { error: "This envelope cannot spend on the Visa." };
    if (!(add > 0.004 || add < -0.004)) return { error: "Type an amount above 0." };
    var had = advanceOf(data, month, envId);
    var next = r2(had + add);
    var r = room(data, built, month);
    if (add > 0) {
      if (r.typed === null) return { error: "Room is not set. Type it on the Visa screen first." };
      if (add > r.left + 0.004) return { error: "Only " + said(r.left) + " of room is left." };
      var free = r2(built.card.limit - visaOwed(built, month));
      if (add + r.unused > free + 0.004) return { error: "The card has only " + said(free) + " of credit free" + (r.unused > 0.004 ? ", and " + said(r.unused) + " of room is already waiting to be spent." : ".") };
    } else {
      var v = mo && mo.env[envId] && mo.env[envId].visa;
      var used = v ? v.advUsed : 0;
      if (next < -0.004) return { error: "Only " + said(had) + " was given." };
      if (next < used - 0.004) return { error: said(used) + " of it is already spent. It cannot go below that." };
    }
    return { amount: Math.max(0, next) };
  }

  /* room that was used and has not been paid to the card yet: every earlier cycle's, until it is paid */
  function roomOwing(data, built, month) {
    var card = built.card;
    if (!card || month <= VISA_FROM) return 0;
    var owing = 0;
    for (var m = VISA_FROM; m <= month; m = addMonths(m, 1)) {
      var paid = (data.moves || []).reduce(function (s, x) {
        return !x.del && x.vshare === "room" && x.to_env === card.env && monthOf(dateOf(x)) === m ? r2(s + num(x.amount)) : s;
      }, 0);
      owing = Math.max(0, r2(owing - paid));
      if (m < month) owing = r2(owing + room(data, built, m).due);
    }
    return owing;
  }

  /* this cycle's rent not yet sent to the card by hand */
  function rentUnsent(data, built, month, rentEnv) {
    var b = (data.budgets || []).filter(function (x) { return x.month === month && x.env === rentEnv && !x.del; })[0];
    var sent = (data.moves || []).reduce(function (s, m) {
      return !m.del && m.from_env === rentEnv && m.to_env === built.card.env && String(m.id).indexOf("vp") !== 0 && monthOf(dateOf(m)) === month ? r2(s + num(m.amount)) : s;
    }, 0);
    return Math.max(0, r2((b ? num(b.amount) : 0) - sent));
  }

  /* where the room is paid from: the rent share first, the rest from Remaining. Never an envelope's new share */
  function roomSources(data, built, month, amount, rentEnv) {
    var ix = built.index;
    var out = [];
    var fromRent = ix.env[rentEnv] ? r2(Math.min(amount, rentUnsent(data, built, month, rentEnv))) : 0;
    if (fromRent >= 0.005) out.push({ env: rentEnv, acct: homeOf(ix, rentEnv), amount: fromRent });
    var rest = r2(amount - fromRent);
    if (rest >= 0.005) out.push({ env: ix.remaining, acct: homeOf(ix, ix.remaining), amount: rest });
    return out;
  }

  /*
   * The same, once money has moved: what Rent still has, then Remaining, from
   * accounts that hold something. short: what neither holds, which would take
   * the account or the envelope below zero.
   */
  function roomLeftSources(data, built, month, amount, rentEnv) {
    var ix = built.index;
    var mo = built.byMonth[month];
    var out = [];
    var taken = {};
    var need = amount;
    function take(env, upTo) {
      var want = Math.min(need, Math.max(0, upTo));
      var home = homeOf(ix, env);
      var ids = ix.accts.map(function (a) { return a.id; }).filter(function (id) { return id !== home && (!built.card || id !== built.card.acct); });
      ids.sort(function (a, b) { return (mo.held[env + "|" + b] || 0) - (mo.held[env + "|" + a] || 0); });
      (home ? [home] : []).concat(ids).forEach(function (id) {
        var there = Math.max(0, r2((mo.acct[id] ? mo.acct[id].left : 0) - (taken[id] || 0)));
        /* another account only for what this envelope keeps there */
        if (id !== home) there = Math.min(there, Math.max(0, mo.held[env + "|" + id] || 0));
        var t = r2(Math.min(want, there));
        if (t < 0.005) return;
        taken[id] = r2((taken[id] || 0) + t);
        want = r2(want - t);
        need = r2(need - t);
        out.push({ env: env, acct: id, amount: t });
      });
    }
    var rent = ix.env[rentEnv] && mo.env[rentEnv];
    if (rent) take(rentEnv, Math.min(leftOf(rent), rentUnsent(data, built, month, rentEnv)));
    var rem = mo.env[ix.remaining];
    if (rem) take(ix.remaining, leftOf(rem));
    var short = r2(need);
    if (short >= 0.005) {
      var x = out.filter(function (y) { return y.env === ix.remaining && y.acct === homeOf(ix, ix.remaining); })[0];
      if (x) x.amount = r2(x.amount + short);
      else out.push({ env: ix.remaining, acct: homeOf(ix, ix.remaining), amount: short });
    }
    return { from: out, short: Math.max(0, short) };
  }

  /* "no", "envId", or "envId:12.50|other:3": which envelopes a charge is for, and how much each */
  function visParts(vis, total) {
    var left = Math.abs(total);
    var out = [];
    String(vis || "").split("|").forEach(function (bit) {
      if (!bit || bit === "no") return;
      var p = bit.split(":");
      var amt = r2(p.length > 1 ? Math.min(left, num(p[1])) : left);
      left = r2(left - amt);
      if (amt > 0) out.push({ env: p[0], amount: total < 0 ? -amt : amt });
    });
    return out;
  }

  /* what a payment is on the card: null if it is not a card charge or refund */
  function cardCharge(ix, card, p) {
    if (!card || p.del || p.kind === "opening" || p.kind === "adjust") return null;
    var e = findEnv(ix, p.env);
    if (!e || (e.id !== card.env && !shareable(e))) return null;
    if ((p.acct && ix.acct[p.acct] ? p.acct : homeOf(ix, e.id)) !== card.acct) return null;
    var amt = num(p.amount);
    /* money put on the card by hand (the limit, a correction) is not a refund */
    if (e.id === card.env && amt < 0 && p.source !== "sms") return null;
    var parts = p.vis ? visParts(p.vis, amt) : e.id === card.env ? [] : [{ env: e.id, amount: amt }];
    var rest = p.vis === "no" ? 0 : r2(amt - parts.reduce(function (s, x) { return s + x.amount; }, 0));
    return { parts: parts, unsorted: rest };
  }

  /* ---------------------------------------------------------------- */
  /*  the ledger                                                       */
  /* ---------------------------------------------------------------- */

  /**
   * Works out every month from the first month of the books up to today's
   * month (or the latest dated row, if later).
   *
   * data: { envelopes, accounts, splits, months, budgets, payments, moves,
   *         reserves, reserve_moves, settings, vshares, advances }   (rows as the hub gives them)
   * today: "YYYY-MM-DD"
   */
  function build(data, today) {
    var ix = index(data);
    today = today || ymd(new Date());
    var issues = [];
    var monthRows = {};
    (data.months || []).forEach(function (m) {
      monthRows[m.id] = m;
    });
    var budgets = {};
    (data.budgets || []).forEach(function (b) {
      (budgets[b.month] = budgets[b.month] || {})[b.env] = num(b.amount);
    });

    var start = ix.settings.start_month;
    if (!start) {
      var firstOpen = Object.keys(monthRows)
        .filter(function (k) {
          return monthRows[k].status === "open" || monthRows[k].status === "closed";
        })
        .sort()[0];
      start = firstOpen || monthOf(today);
    }
    var last = monthOf(today);
    var card = visaCard(ix);
    var charged = {}; /* month -> env -> sorted card charges */
    var sent = {}; /* month -> env -> share money moved to the card */
    var unsorted = [];
    function tally(map, month, env, amt) {
      var m = (map[month] = map[month] || {});
      m[env] = r2((m[env] || 0) + amt);
    }
    var cardParts = [];

    /* every row that counts, tagged with its month */
    var lines = [];
    function line(month, date, env, acct, amount, kind, ref) {
      if (!amount) return;
      lines.push({ month: month, date: date, env: env, acct: acct, amount: amount, kind: kind, ref: ref });
    }

    (data.payments || []).forEach(function (p) {
      var date = dateOf(p);
      var month = monthOf(date);
      if (month < start) return;
      if (month > last) last = month;
      var amt = num(p.amount);
      /* a brought-forward line sets one side only: an envelope or an account */
      if (p.kind === "opening") {
        line(month, date, p.env && ix.env[p.env] ? p.env : null, p.acct && ix.acct[p.acct] ? p.acct : null, -amt, "opening", p);
        return;
      }
      var e = findEnv(ix, p.env);
      if (!e) {
        issues.push({ kind: "unknown-envelope", id: p.id, env: p.env });
        e = ix.env[ix.remaining] || null;
      }
      var envId = e ? e.id : null;
      var acct = p.acct && ix.acct[p.acct] ? p.acct : homeOf(ix, envId);
      var cc = card && visaOn(data, month) ? cardCharge(ix, card, p) : null;
      if (cc) {
        envId = card.env;
        cc.parts.forEach(function (x) {
          tally(charged, month, x.env, x.amount);
          cardParts.push({ env: x.env, date: date, amount: x.amount });
        });
        if (cc.unsorted) unsorted.push({ month: month, date: date, amount: cc.unsorted, payment: p });
      }
      if (p.acct && !ix.acct[p.acct]) issues.push({ kind: "unknown-account", id: p.id, acct: p.acct });
      line(month, date, envId, acct, -amt, "payment", p);
    });

    (data.moves || []).forEach(function (mv) {
      var date = dateOf(mv);
      var month = monthOf(date);
      if (month < start) return;
      if (month > last) last = month;
      var a = num(mv.amount);
      var fromAcct = mv.from_acct || (mv.from_env ? homeOf(ix, mv.from_env) : null);
      var toAcct = mv.to_acct || (mv.to_env ? homeOf(ix, mv.to_env) : null);
      line(month, date, mv.from_env || null, fromAcct || null, -a, "move", mv);
      line(month, date, mv.to_env || null, toAcct || null, a, "move", mv);
      if (card && mv.vshare === "yes" && visaOn(data, month)) {
        if (mv.to_env === card.env && mv.from_env) tally(sent, month, mv.from_env, a);
        else if (mv.from_env === card.env && mv.to_env) tally(sent, month, mv.to_env, -a);
      }
    });

    (data.reserve_moves || []).forEach(function (rm) {
      if (!rm.acct) return;
      var date = dateOf(rm);
      var month = monthOf(date);
      if (month < start) return;
      var a = num(rm.amount);
      line(month, date, ix.remaining, rm.acct, rm.dir === "out" ? a : -a, "reserve", rm);
    });

    var months = [];
    for (var m = start; m <= last; m = addMonths(m, 1)) months.push(m);

    /* net spending by day, per envelope and per account (refunds count back) */
    var spentBy = { env: {}, acct: {} };
    lines.forEach(function (l) {
      if (l.kind !== "payment") return;
      if (l.env) {
        var te = (spentBy.env[l.env] = spentBy.env[l.env] || {});
        te[l.date] = r2((te[l.date] || 0) - l.amount);
      }
      if (l.acct) {
        var ta = (spentBy.acct[l.acct] = spentBy.acct[l.acct] || {});
        ta[l.date] = r2((ta[l.date] || 0) - l.amount);
      }
    });

    cardParts.forEach(function (x) {
      var te = (spentBy.env[x.env] = spentBy.env[x.env] || {});
      te[x.date] = r2((te[x.date] || 0) + x.amount);
    });

    var byMonth = {};
    var holds = {}; /* "env|acct" -> what that envelope has in that account so far */
    function hold(env, acct, amt) {
      if (env && acct) holds[env + "|" + acct] = r2((holds[env + "|" + acct] || 0) + amt);
    }
    var visaLeft = {};
    var visaHeld = {};
    var visaKept = {};
    var envCarry = {};
    var acctCarry = {};
    months.forEach(function (month) {
      var row = monthRows[month] || {};
      var funded = row.status === "open" || row.status === "closed";
      var b = budgets[month] || {};
      var salary = funded ? num(row.salary) : 0;

      var envOut = {};
      ix.envs.forEach(function (e) {
        envOut[e.id] = { carry: r2(envCarry[e.id] || 0), budget: 0, moved: 0, spent: 0, received: 0, opening: 0 };
      });
      var acctOut = {};
      ix.accts.forEach(function (a) {
        acctOut[a.id] = { carry: r2(acctCarry[a.id] || 0), funding: 0, moved: 0, spent: 0, received: 0, opening: 0 };
      });

      var heldBefore = Object.assign({}, holds);

      /* payday: each envelope's budget lands in its accounts */
      var others = 0;
      if (funded) {
        ix.envs.forEach(function (e) {
          if (e.kind === "remaining") return;
          var amt = num(b[e.id]);
          others += amt;
          envOut[e.id].budget = amt;
          spread(ix, e.id, amt).forEach(function (s) {
            if (s.acct && acctOut[s.acct]) acctOut[s.acct].funding += s.amount;
            hold(e.id, s.acct, s.amount);
          });
        });
        if (ix.remaining) {
          var rem = salary - others;
          envOut[ix.remaining].budget = rem;
          spread(ix, ix.remaining, rem).forEach(function (s) {
            if (s.acct && acctOut[s.acct]) acctOut[s.acct].funding += s.amount;
            hold(ix.remaining, s.acct, s.amount);
          });
        }
      }

      lines
        .filter(function (l) {
          return l.month === month;
        })
        .forEach(function (l) {
          hold(l.env, l.acct, l.amount);
          if (l.env && envOut[l.env]) {
            var eo = envOut[l.env];
            if (l.kind === "opening") eo.opening += l.amount;
            else if (l.kind === "move") eo.moved += l.amount;
            else if (l.amount < 0) eo.spent -= l.amount;
            else eo.received += l.amount;
          }
          if (l.acct && acctOut[l.acct]) {
            var ao = acctOut[l.acct];
            if (l.kind === "opening") ao.opening += l.amount;
            else if (l.kind === "move" || l.kind === "reserve") ao.moved += l.amount;
            else if (l.amount < 0) ao.spent -= l.amount;
            else ao.received += l.amount;
          }
          if (l.env && !envOut[l.env]) issues.push({ kind: "unknown-envelope", env: l.env });
          if (!l.acct && l.kind !== "opening") issues.push({ kind: "no-account", env: l.env, ref: l.ref && l.ref.id });
        });

      var totalEnv = 0;
      var totalAcct = 0;
      Object.keys(envOut).forEach(function (id) {
        var o = envOut[id];
        o.left = r2(o.carry + o.opening + o.budget + o.moved + o.received - o.spent);
        totalEnv += o.left;
      });
      Object.keys(acctOut).forEach(function (id) {
        var o = acctOut[id];
        o.funding = r2(o.funding);
        o.left = r2(o.carry + o.opening + o.funding + o.moved + o.received - o.spent);
        totalAcct += o.left;
      });

      if (card && visaOn(data, month)) {
        ix.envs.forEach(function (e) {
          if (!shareable(e)) return;
          var o = envOut[e.id];
          var share = funded ? shareOf(data, month, e.id, o.budget) : 0;
          var carry = visaLeft[e.id] || 0;
          var held = visaHeld[e.id] || 0;
          var used = (charged[month] || {})[e.id] || 0;
          var moved = (sent[month] || {})[e.id] || 0;
          /* when a share stops, what was not sent to the card goes back to cash; a bill keeps nothing back */
          if (funded && carry > 0 && held > 0 && (e.kind === "bill" || !share)) {
            var back = Math.min(carry, held);
            held = r2(held - back);
            carry = r2(carry - back);
          }
          held = r2(held + share - moved);
          /* more moved than was reserved pays off what was overspent before */
          if (carry < 0 && held < 0) {
            var pay = Math.min(-carry, -held);
            carry = r2(carry + pay);
            held = r2(held + pay);
          }
          /* reserved last month and not moved: a kept bill was never on a list, so it does not count */
          var unsent = Math.max(0, r2((visaHeld[e.id] || 0) - (visaKept[e.id] || 0)));
          /* room given from next payday's money: card only, the share is used first */
          var adv = advanceOf(data, month, e.id);
          var left = r2(carry + share + adv - used);
          /* a bill paid by card beyond its share: its own account money stays for the card, listed next payday */
          var kept = 0;
          if (e.kind === "bill" && left < 0) kept = r2(Math.max(0, Math.min(-left, o.left - Math.max(0, held))));
          left = r2(left + kept);
          /* what is left of the advance expires with the cycle: it is never carried */
          var spare = r2(Math.max(0, Math.min(adv, left)));
          visaLeft[e.id] = r2(left - spare);
          visaHeld[e.id] = r2(held + kept);
          visaKept[e.id] = kept;
          if (!share && !adv && !carry && !used && !moved && !held) return;
          o.visa = { adv: adv, advUsed: r2(adv - spare), share: share, carry: carry, charged: used, moved: moved, unsent: unsent, left: left, held: Math.max(0, held), kept: kept, early: Math.max(0, -held), cash: r2(o.left - Math.max(0, held) - kept) };
          o.total = r2(o.left - held - kept + left);
        });
      }

      /* into next month: bills hand what is left to Remaining; the rest keep theirs */
      envCarry = {};
      var toRemaining = 0;
      ix.envs.forEach(function (e) {
        if (e.kind === "bill") {
          var bl = envOut[e.id].left;
          /* a bill that ends over its budget is not hidden inside Remaining: it is reported */
          if (bl < -0.005 && funded) {
            envOut[e.id].billOver = r2(-bl);
            issues.push({ kind: "bill-over", month: month, env: e.id, over: r2(-bl) });
          }
          /* money reserved for the card stays in the bill's account */
          var keep = envOut[e.id].visa ? r2(envOut[e.id].visa.held + envOut[e.id].visa.kept) : 0;
          if (keep) envCarry[e.id] = keep;
          toRemaining += bl - keep;
        } else envCarry[e.id] = envOut[e.id].left;
      });
      if (ix.remaining) envCarry[ix.remaining] = (envCarry[ix.remaining] || 0) + toRemaining;
      acctCarry = {};
      Object.keys(acctOut).forEach(function (id) {
        acctCarry[id] = acctOut[id].left;
      });

      byMonth[month] = {
        month: month,
        range: range(month),
        status: row.status || "none",
        funded: funded,
        salary: salary,
        env: envOut,
        acct: acctOut,
        totals: { envelopes: r2(totalEnv), accounts: r2(totalAcct), gap: r2(totalAcct - totalEnv) },
      };
      /* used by the payday plan only, so not part of the month's figures */
      Object.defineProperty(byMonth[month], "holds", { value: heldBefore });
      /* where each envelope's money is at the end of it, for the transfers Tidy up names */
      Object.defineProperty(byMonth[month], "held", { value: Object.assign({}, holds) });
    });

    var built = {
      start: start,
      today: today,
      current: monthOf(today),
      months: months,
      byMonth: byMonth,
      index: ix,
      issues: issues,
      spentBy: spentBy,
      card: card,
      unsorted: unsorted,
      reserves: reserveBalances(data),
    };
    /* December and earlier are left as they were */
    built.cardLine = visaOn(data, built.current) ? cardLine(data, built, built.current) : 0;
    return built;
  }

  function reserveBalances(data) {
    return (data.reserves || [])
      .slice()
      .sort(byOrder)
      .map(function (r) {
        var bal = num(r.opening);
        (data.reserve_moves || []).forEach(function (m) {
          if (m.reserve !== r.id) return;
          bal += m.dir === "in" ? num(m.amount) : -num(m.amount);
        });
        return { id: r.id, name: r.name, balance: r2(bal) };
      });
  }

  /* ---------------------------------------------------------------- */
  /*  what a month's budget should be                                  */
  /* ---------------------------------------------------------------- */

  /**
   * The budget a new month starts from: its draft if one was prepared,
   * otherwise the standard month. Bills past their end month get nothing.
   */
  function planFor(data, month) {
    var ix = index(data);
    var draft = {};
    var hasDraft = false;
    (data.budgets || []).forEach(function (b) {
      if (b.month === month) {
        draft[b.env] = num(b.amount);
        hasDraft = true;
      }
    });
    var row = (data.months || []).filter(function (m) {
      return m.id === month;
    })[0];
    var out = {};
    ix.envs.forEach(function (e) {
      if (e.kind === "remaining" || e.active === "no") return;
      if (hasDraft && draft[e.id] !== undefined) out[e.id] = draft[e.id];
      else out[e.id] = e.ends_on && month > e.ends_on ? 0 : num(e.standard);
    });
    var salary = row && row.salary !== null && row.salary !== "" && row.salary !== undefined
      ? num(row.salary)
      : num(ix.settings.standard_salary);
    return { budgets: out, salary: salary, fromDraft: hasDraft };
  }

  /* ---------------------------------------------------------------- */
  /*  bills that should post themselves                                */
  /* ---------------------------------------------------------------- */

  /** The id every device uses for one bill's automatic payment, so it can never post twice. */
  function billId(month, envId) {
    return "bill-" + month + "-" + envId;
  }

  /**
   * Bills whose due day has come, in months that have been opened, with
   * nothing paid from them yet. A bill payment you deleted is not posted again.
   *
   * existing: function(id) -> row or null, deleted rows included
   */
  /*
   * The day a subscription charges inside a month: its day of the month,
   * and for a yearly one only in the calendar month it renews.
   */
  function subDate(month, sub) {
    if (!num(sub.day)) return null;
    var date = dueDate(month, sub.day);
    if (sub.every === "year" && Number(date.slice(5, 7)) !== Number(sub.month)) return null;
    return date;
  }

  /* the account a subscription is expected to be paid from in a month */
  function subAcct(data, month, sub) {
    if (month >= VISA_FROM && sub.acct) return sub.acct;
    var ix = index(data);
    var card = visaCard(ix);
    if (card && visaOn(data, month)) {
      var list = subsByEnv(data)[sub.env] || [];
      var budget = (data.budgets || []).filter(function (x) { return !x.del && x.month === month && x.env === sub.env; })[0];
      var monthly = subsMonthly(list).monthly;
      if (monthly > 0 && shareOf(data, month, sub.env, budget ? num(budget.amount) : 0) >= monthly) return card.acct;
    }
    return homeOf(ix, sub.env) || "";
  }

  function subId(month, subIdValue) {
    return "sub-" + month + "-" + subIdValue;
  }

  /** Active subscriptions by envelope. */
  function subsByEnv(data) {
    var out = {};
    (data.subs || []).forEach(function (s) {
      if (s.del || s.active === "no" || !(num(s.amount) > 0)) return;
      (out[s.env] = out[s.env] || []).push(s);
    });
    return out;
  }

  /** What a list costs a month: monthly ones, plus a twelfth of the yearly ones. */
  function subsMonthly(subs) {
    var monthly = 0;
    var yearly = 0;
    subs.forEach(function (s) {
      if (s.every === "year") yearly += num(s.amount);
      else monthly += num(s.amount);
    });
    return { monthly: r2(monthly), yearly: r2(yearly), perMonth: r2(monthly + yearly / 12) };
  }

  /*
   * From the first cycle of 2027, some charges are only expected on their
   * day: they count as paid after a bank message or a tap. The rest still
   * post by themselves. Set per envelope (posts: "self" or "bank"); without
   * a setting a bill taken on payday posts itself and everything else waits.
   */
  var CONFIRM_FROM = "2027-01";

  function postsItself(env) {
    if (env.posts === "self") return true;
    if (env.posts === "bank") return false;
    return env.kind === "bill" && env.on_payday === "yes";
  }

  function waitsForProof(month, env) {
    return month >= CONFIRM_FROM && !postsItself(env);
  }

  /*
   * Is this bill or subscription dealt with? A live row is; so is one he
   * skipped. A deleted one: for a bill that posts by itself he said no to it
   * for good; for one that waits for proof the app logged it too early, so it
   * is expected again. A tap that was undone leaves no trace.
   */
  function seen(row, waits) {
    if (!row) return false;
    if (!row.del || row.skipped === "yes") return true;
    if (waits) return false;
    return row.undone !== "yes" && !/^undo/.test(String(row.del));
  }

  /* this cycle's skipped bills and subscriptions. rows: every stored payment, deleted ones included */
  function skippedList(rows, month) {
    return (rows || []).filter(function (p) {
      return p.del && p.skipped === "yes" && /^(bill|sub)-/.test(p.id) && (p.skipin ? p.skipin === month : String(p.id).indexOf("-" + month + "-") > 0);
    });
  }

  /*
   * IS THIS MONEY I ALREADY HAVE? One rule (isSameMoney), used by every path.
   * Settlers: bank message, typed entry, tapped Paid, transfer half, payday tick,
   * fuel entry, planned instalment. Each can only settle money of its own direction:
   * money out never matches money in, so a refund never settles a payment.
   * A row one message has settled is never settled by another.
   * Evidence, by what the row is:
   *  bill or subscription: the biller, shop or remembered number names it (a bill
   *    invoice at any amount; a subscription near its price, from its account).
   *    Without the name, a close amount within 10 days is only ever asked.
   *  typed entry or trip: same amount, its account, within 2 days (trip 1).
   *  fill-up: same amount within 2 days at a fuel shop; up to 5 and 3 days, asked.
   *  move or tick: same accounts and amount (or plus the shown fee) within 3 days.
   *  what he records by hand after it is already in the books: asked.
   *  two messages of one transfer: sameTransfer. Instalment: its envelope, close amount.
   * An earlier cycle's open bill comes before this cycle's bill of the same biller.
   * A closed month is never written to.
   * Not enough evidence: log it as its own payment, or ask. Never swallow, never double.
   */
  var FUEL_GAP = 5;

  /*
   * n: the new money { how: bill|transfer|shop|typed|tap|car|move, out, amount,
   * acct, date, fee, env and sub it names, station }.
   * r: a row it may be (see moneyRows). Answers "yes", "ask" or "no".
   */
  function isSameMoney(n, r) {
    if (r.held || !!n.out !== !!r.out) return "no";
    var gap = Math.abs(r2(n.amount - r.amount));
    var exact = gap < 0.005;
    var days = n.date && r.date ? Math.abs(daysBetween(r.date, n.date)) : 0;
    var close = closeAmount(n.amount, r.amount);
    if (r.type === "move") return days > 3 ? "no" : exactMoney(n.amount, r.amount, n.fee) ? "yes" : gap <= BANK_FEE ? "ask" : "no";
    if (r.type === "plan") return close ? "yes" : "no";
    var sameAcct = !n.acct || !r.acct || n.acct === r.acct;
    if (n.how === "typed" || n.how === "tap") {
      if (r.bill && n.env && r.env !== n.env) return "no";
      return (r.bill || n.how === "tap" ? close : exact) && days <= 3 && (sameAcct || r.holds) ? "ask" : "no";
    }
    if (n.how === "car" || r.type === "fill") {
      var sure = exact && days <= (n.how === "car" ? 1 : 2);
      if (!(n.station || r.station)) return sure ? "ask" : "no";
      return sure ? "yes" : gap <= FUEL_GAP && days <= 3 ? "ask" : "no";
    }
    if (!r.bill) {
      if (!exact || days > (r.type === "trip" ? 1 : 2)) return "no";
      /* typed as paid by the Visa, and the bank names an account: never taken without asking */
      if (r.onCard && n.acct && n.acct !== r.acct) return "ask";
      if (!((n.acct && n.acct === r.acct) || r.holds || r.anyAcct)) return "no";
      return n.how === "shop" ? "yes" : "ask";
    }
    var named = r.sub ? n.sub === r.sub : !!n.env && n.env === r.env;
    if ((n.env || n.sub) && !named) return "no";
    /* another cycle's row that is already recorded is only this money near its own date */
    if (r.type !== "due" && days > 10 && r.month !== monthOf(n.date)) return "no";
    if (named) {
      if (r.sub) return gap <= Math.max(1, r.amount * 0.05) && sameAcct ? "yes" : "ask";
      if (n.how === "bill") return r.type === "typed" && !close ? "ask" : "yes";
      return close ? "yes" : r.type === "due" ? "no" : "ask";
    }
    if (!close) return "no";
    if (r.type === "due") return sameAcct && (days <= 10 || r.date < n.date) ? "ask" : "no";
    if (days > 10) return "no";
    return sameAcct || (n.how !== "shop" && r.type !== "self") ? "ask" : "no";
  }

  /*
   * The row this money is, and the one to ask about. Earlier cycle first, what is
   * recorded before what is only expected, then the nearest amount.
   * { yes: row or null, ask: [rows] }
   */
  function pickSame(n, rows) {
    function order(a, b) {
      return (a.month < b.month ? -1 : a.month > b.month ? 1 : 0) || (a.type === "due") - (b.type === "due") || Math.abs(a.amount - n.amount) - Math.abs(b.amount - n.amount);
    }
    var yes = [];
    var ask = [];
    rows.forEach(function (r) {
      var v = isSameMoney(n, r);
      if (v === "yes") yes.push(r);
      else if (v === "ask") ask.push(r);
    });
    yes.sort(order);
    ask.sort(function (a, b) { return (a.type === "due") - (b.type === "due") || order(a, b); });
    var first = yes[0] || null;
    /* typed, and said not to be the bill: before this money is taken as the bill, is it that entry? */
    if (first && first.type === "due" && !first.sub) {
      var said = yes.concat(ask).filter(function (r) { return r.type === "typed" && r.env === first.env && r.x && r.x.notbill === "yes"; })[0];
      if (said) return { yes: null, ask: [said].concat(ask.filter(function (r) { return r !== said; })) };
    }
    /* an older bill still open, but this cycle's was recorded days ago: which one is it? */
    if (first && first.type === "due") {
      var later = yes.filter(function (r) { return r.type !== "due" && r.month > first.month && Math.abs(daysBetween(r.date, n.date)) <= 3; })[0];
      /* something typed in its envelope that does not add up: is that the bill? */
      var typed = ask.filter(function (r) { return r.type === "typed" && r.bill && r.env === first.env && !first.sub; })[0];
      if (later || typed) return { yes: null, ask: [later || typed].concat(ask) };
    }
    return { yes: first, ask: ask };
  }

  /*
   * Every row new money could be: what is in the books and was not logged by a
   * bank message, and every bill or subscription still expected.
   * o: { payments, envs, expected, linked, not (ids he said are something else),
   *      card, visaOn(month), acct (of the new money), logged (also the rows
   *      messages logged, for what he records by hand) }
   */
  function moneyRows(o) {
    var envs = {};
    (o.envs || []).forEach(function (e) { envs[e.id] = e; });
    var linked = o.linked || {};
    var skip = o.not || {};
    var due = o.expected || [];
    var live = {};
    var claimed = {};
    (o.payments || []).forEach(function (p) {
      if (p.del) return;
      live[p.id] = true;
      if (p.bill) claimed[p.bill] = true;
    });
    var out = [];
    due.forEach(function (x) {
      if (live[x.id] || claimed[x.id] || linked[x.id] || skip[x.id]) return;
      out.push({ id: x.id, type: "due", amount: num(x.amount), out: true, acct: x.acct || "", date: x.date, month: x.month, env: x.env, sub: x.sub || "", bill: true, item: x });
    });
    (o.payments || []).forEach(function (p) {
      var amt = num(p.amount);
      if (p.del || skip[p.id] || p.kind === "opening" || p.kind === "adjust" || /^fee-/.test(p.id) || !amt) return;
      var date = dateOf(p);
      var r = { id: p.id, amount: Math.abs(amt), out: amt > 0, acct: p.acct || "", date: date, month: monthOf(date), env: p.env, sub: "", bill: false, held: !!linked[p.id], x: p };
      var id = /^(bill|sub)-(\d{4}-\d{2})-(.+)$/.exec(p.bill || p.id);
      if (id) {
        r.bill = true;
        r.month = id[2];
        if (id[1] === "sub") {
          r.sub = p.sub || id[3];
        } else r.env = id[3];
      }
      if (p.source === "sms") {
        if (!o.logged) return;
        r.type = "sms";
      } else if (p.source === "car") r.type = "fill";
      else if (p.source === "household") r.type = "trip";
      else if (p.source === "app" || p.source === "plan") r.type = "typed";
      else r.type = p.confirmed === "yes" ? "tap" : "self";
      var vis = visParts(p.vis, amt).map(function (y) { return y.env; });
      if (r.type === "typed" && !id && p.notbill !== "yes" && amt > 0) {
        var b = [p.env].concat(vis).filter(function (k) { return envs[k] && envs[k].kind === "bill"; })[0];
        if (b) {
          r.bill = true;
          r.env = b;
          /* an older bill of this envelope is still open: the entry belongs to it first */
          var open = due.filter(function (x) { return !x.sub && x.env === b && x.month < r.month && !live[x.id] && !claimed[x.id]; })[0];
          if (open) {
            r.claims = open;
            r.month = open.month;
          }
        }
      }
      r.holds = !!o.acct && [p.env].concat(vis).some(function (k) { return envs[k] && envs[k].home_acct === o.acct; });
      out.push(r);
    });
    return out;
  }

  /*
   * What he typed by hand that may be this open bill: asked, "is this the bill?".
   * A later cycle's entry goes to the oldest open bill first.
   */
  function typedFor(data, envId, month, used, open) {
    var ix = index(data);
    var card = visaCard(ix);
    /* an older bill of this envelope is asked about first */
    if ((open || []).some(function (x) { return !x.sub && x.env === envId && x.month < month; })) return [];
    var x = (open || []).filter(function (y) { return y.id === billId(month, envId); })[0];
    var n = { how: "bill", env: envId, out: true, amount: x ? num(x.amount) : 0, date: x ? x.date : range(month).end };
    var rows = moneyRows({ payments: data.payments, envs: ix.envs, linked: used });
    return rows.filter(function (r) {
      if (r.type !== "typed" || r.x.bill || r.x.label === "Bill" || r.x.kind === "bill" || r.month < month) return false;
      if (r.env !== envId || !r.bill) return false;
      if (!(card && visaOn(data, monthOf(r.date))) && !(findEnv(ix, r.x.env) || {}).id) return false;
      return isSameMoney(n, Object.assign({}, r, { month: month })) !== "no";
    }).map(function (r) { return r.x; });
  }

  /*
   * A closed month's bill paid now: its money went to Remaining when the
   * month closed, so it comes back to the envelope with the payment.
   */
  function lateMove(data, item, pay) {
    var ix = index(data);
    var e = ix.env[item.env];
    var from = monthOf(item.date);
    if (!e || e.kind !== "bill" || !ix.remaining || monthOf(pay.date) <= from) return null;
    if (!(data.months || []).some(function (m) { return m.id === from && m.status === "closed"; })) return null;
    var acct = pay.acct || homeOf(ix, e.id) || "";
    return { id: ("late-" + pay.id).slice(0, 64), date: pay.date, from_env: ix.remaining, from_acct: acct, to_env: e.id, to_acct: acct, amount: r2(Math.min(num(pay.amount), num(item.amount))), note: "Late bill", del: "" };
  }

  /* the date a payment of this expected bill is written with: a closed month is never written to */
  function settleDate(data, item, date) {
    var own = monthOf(item.date);
    if (monthOf(date) === own) return date;
    var closed = (data.months || []).some(function (m) { return m.id === own && m.status === "closed"; });
    return closed ? date : item.date;
  }

  function duePosts(data, today, existing) {
    return dueList(data, today, existing).filter(function (p) { return !p.expected; });
  }

  /* due by today and still without a bank message or a tap, oldest first */
  function expectedList(data, today, existing) {
    return dueList(data, today, existing)
      .filter(function (p) { return p.expected; })
      .map(function (p) {
        var x = Object.assign({ month: monthOf(p.date) }, p);
        /* carried on from an earlier cycle: named with its month */
        if (x.month < monthOf(today)) x.of = FULL_MONTHS[Number(x.month.slice(5)) - 1];
        return x;
      })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  function dueList(data, today, existing) {
    var ix = index(data);
    existing = existing || function (id) { return (data.payments || []).filter(function (p) { return p.id === id; })[0] || null; };
    function add(p, month, env) {
      if (waitsForProof(month, env)) p.expected = true;
      out.push(p);
    }
    var start = ix.settings.start_month || "";
    var out = [];
    var subs = subsByEnv(data);
    var card = visaCard(ix);
    /* payments he said belong to a named bill ("yes, that was January's") */
    var claimed = {};
    (data.payments || []).forEach(function (p) { if (!p.del && p.bill) claimed[p.bill] = true; });
    /* envelopes with an older bill still open: a later entry by hand is asked about first */
    var open = {};
    /* another cycle's bill or subscription, paid late, never counts for this one */
    function others(p, id, month) {
      if (month < CONFIRM_FROM) return false;
      if (p.bill) return p.bill !== id;
      var m = /^(bill|sub)-(\d{4}-\d{2})-/.exec(p.id);
      return !!m && m[2] !== month;
    }
    (data.months || []).slice().sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }).forEach(function (mrow) {
      /* closed months too: a bill that fell due before the month was closed still happened */
      if (mrow.status !== "open" && mrow.status !== "closed") return;
      if (mrow.id < start) return;
      var month = mrow.id;
      var b = {};
      (data.budgets || []).forEach(function (x) {
        if (x.month === month) b[x.env] = num(x.amount);
      });
      /* an envelope whose Visa share covers what posts by itself is posted on the card */
      function postAcct(envId, amount) {
        var covered = card && visaOn(data, month) && amount > 0 && shareOf(data, month, envId, b[envId]) >= r2(amount);
        return covered ? card.acct : homeOf(ix, envId) || "";
      }
      ix.envs.forEach(function (e) {
        /* an envelope with a subscriptions list posts each one on its own day, not the whole envelope */
        if (subs[e.id]) {
          /* a month already paid in one payment (before the list existed) is left as it is */
          if (seen(existing(billId(month, e.id)), waitsForProof(month, e))) return;
          /* a charge he sorted or typed before the subscription posted stands for it: one charge, one subscription */
          var stands = {};
          if (month >= VISA_FROM) {
            (data.payments || []).forEach(function (p) {
              if (p.del || (p.source !== "sms" && p.source !== "app") || monthOf(dateOf(p)) !== month || others(p, "", month)) return;
              var pe = findEnv(ix, p.env);
              if (!(pe && pe.id === e.id) && !visParts(p.vis, num(p.amount)).some(function (x) { return x.env === e.id; })) return;
              var said = (String(p.note || "") + " " + String(p.label || "")).toLowerCase();
              var best = subs[e.id]
                .filter(function (s) {
                  if (stands[s.id] || seen(existing(subId(month, s.id)), waitsForProof(month, e))) return false;
                  return Math.abs(num(p.amount) - num(s.amount)) < 0.01 || [s.merchant, s.name].some(function (w) { return w && said.indexOf(String(w).toLowerCase()) >= 0; });
                })
                .sort(function (a, b) { return Math.abs(num(a.amount) - num(p.amount)) - Math.abs(num(b.amount) - num(p.amount)); })[0];
              if (best) stands[best.id] = true;
            });
          }
          subs[e.id].forEach(function (sub) {
            if (stands[sub.id]) return;
            /* "Paid with" on the subscription wins, from the first Visa cycle */
            var own = month >= VISA_FROM && sub.acct;
            var sd = subDate(month, sub);
            if (!sd || sd > today) return;
            var sid = subId(month, sub.id);
            if (seen(existing(sid), waitsForProof(month, e)) || claimed[sid]) return;
            add({ id: sid, date: sd, env: e.id, acct: own || postAcct(e.id, subsMonthly(subs[e.id]).monthly), amount: num(sub.amount), label: "Subscription", note: sub.name || "", kind: "spend", source: "auto", sub: sub.id }, month, e);
          });
          return;
        }
        if (e.kind !== "bill") return;
        var amount = num(b[e.id]);
        if (!amount) return;
        var date = billDate(month, e);
        if (!date || date > today) return;
        var id = billId(month, e.id);
        var waits = waitsForProof(month, e);
        if (seen(existing(id), waits) || claimed[id]) return;
        /* only a payment that is this bill counts: labelled Bill, kind bill, or within 1 of the budget */
        var paid = (data.payments || []).some(function (p) {
          if (p.del || p.kind === "opening") return false;
          /* another month's bill, paid late, is not this one; nor is one he said was something else */
          if (others(p, id, month) || (waits && p.notbill === "yes" && p.kind !== "bill" && p.label !== "Bill")) return false;
          if (waits && open[e.id] && (p.source === "app" || p.source === "plan") && p.label !== "Bill" && p.kind !== "bill") return false;
          /* a card charge sorted to this bill is the bill */
          if (card && visaOn(data, month) && monthOf(dateOf(p)) === month && visParts(p.vis, num(p.amount)).some(function (x) { return x.env === e.id; })) return true;
          var pe = findEnv(ix, p.env);
          if (!pe || pe.id !== e.id || monthOf(dateOf(p)) !== month) return false;
          if (p.label === "Bill" || p.kind === "bill") return true;
          /* an expected bill: a bank charge is it at any amount; one typed by hand only when close, else he is asked */
          if (!waits) return Math.abs(num(p.amount) - amount) <= 1;
          return p.source === "sms" ? num(p.amount) > 0 : closeAmount(p.amount, amount);
        });
        if (paid) return;
        if (waits) open[e.id] = true;
        add({ id: id, date: date, env: e.id, acct: postAcct(e.id, amount), amount: amount, label: "Bill", note: "", kind: "bill", source: "auto" }, month, e);
      });
    });
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  payday                                                           */
  /* ---------------------------------------------------------------- */

  /** What each account should receive for a month, grouped by bank. */
  function transferSheet(data, month, budgetsFor, salary) {
    var ix = index(data);
    var per = {};
    var others = 0;
    ix.envs.forEach(function (e) {
      if (e.kind === "remaining") return;
      var amt = num(budgetsFor[e.id]);
      others += amt;
      spread(ix, e.id, amt).forEach(function (s) {
        if (s.acct) per[s.acct] = (per[s.acct] || 0) + s.amount;
      });
    });
    if (ix.remaining) {
      spread(ix, ix.remaining, num(salary) - others).forEach(function (s) {
        if (s.acct) per[s.acct] = (per[s.acct] || 0) + s.amount;
      });
    }
    var salaryAcct = ix.settings.salary_acct || homeOf(ix, ix.remaining);
    var banks = {};
    ix.accts.forEach(function (a) {
      var amt = r2(per[a.id] || 0);
      if (!amt || a.id === salaryAcct) return;
      var bank = a.bank || a.name;
      (banks[bank] = banks[bank] || []).push({ acct: a.id, name: a.name, amount: amt });
    });
    return {
      salaryAcct: salaryAcct,
      keep: r2(per[salaryAcct] || 0),
      banks: Object.keys(banks).map(function (k) {
        return {
          bank: k,
          rows: banks[k],
          total: r2(banks[k].reduce(function (s, r) { return s + r.amount; }, 0)),
        };
      }),
    };
  }

  /* ---------------------------------------------------------------- */
  /*  planned purchases                                                */
  /* ---------------------------------------------------------------- */

  /** The type of a planned purchase: instalment, oneoff or inflow. Tamara, Tabby and "instal" names default to instalment. */
  function itemType(it) {
    var t = String((it && it.type) || "").toLowerCase();
    if (t === "installment") t = "instalment";
    if (t === "instalment" || t === "oneoff" || t === "inflow") return t;
    return /tamara|tabby|instal/i.test(String((it && it.name) || "")) ? "instalment" : "oneoff";
  }

  /**
   * A list of things to buy from one envelope, in your order. What is saved
   * now pays for them from the top; the monthly amount arrives each payday
   * for the rest. Items have a type:
   *   oneoff      waits in the queue, in order (the default)
   *   instalment  has a fixed due date (by) and is never delayed by the queue
   *   inflow      money expected in: it adds to what is saved, from its date
   * Instalments due before a one-off is ready are taken out of what is saved
   * first, so the queue never spends money an instalment needs.
   * Each item comes back with:
   *   state   ready (affordable now) | later (paydays away) | stuck (nothing goes in each month)
   *           | due (an instalment) | inflow
   *   months  paydays until it is affordable; date: that payday (instalments: the due date)
   *   late    it will not be ready by the date you want it; needMonthly: the monthly amount that would make it
   * opts.today: the date "now" means (default: the month's first day)
   */
  function purchasePlan(items, saved, monthly, month, opts) {
    saved = num(saved);
    monthly = num(monthly);
    var now = (opts && opts.today) || range(month).start;
    var typed = items.map(function (it) {
      return { item: it, type: itemType(it) };
    });
    function dateAt(k) {
      return k === 0 ? now : range(addMonths(month, k)).start;
    }
    /*
     * Money known to arrive or leave by a date, other than the monthly amount.
     * Buying now has to leave what instalments need before the next payday, so
     * for "now" instalments due before that payday are taken out.
     */
    var nextPay = range(addMonths(month, 1)).start;
    function adjust(date) {
      var v = 0;
      typed.forEach(function (x) {
        var by = x.item.by || "";
        if (x.type === "inflow" && (!by || by <= date)) v += num(x.item.price);
        if (x.type === "instalment" && by && (date === now ? by < nextPay : by <= date)) v -= num(x.item.price);
      });
      return v;
    }
    var cum = 0;
    return typed.map(function (x) {
      var it = x.item;
      var out = { item: it, type: x.type, cum: 0, state: "ready", months: 0, date: null, late: false, needMonthly: null };
      if (x.type === "inflow") {
        out.state = "inflow";
        out.date = it.by || null;
        return out;
      }
      if (x.type === "instalment") {
        out.state = "due";
        out.date = it.by || null;
        out.days = it.by ? daysBetween(now, it.by) : null;
        out.cum = r2(num(it.price));
        return out;
      }
      cum = r2(cum + num(it.price));
      out.cum = cum;
      var k = 0;
      while (k <= 600 && saved + monthly * k + adjust(dateAt(k)) < cum - 0.005) {
        if (monthly <= 0) {
          k = 601;
          break;
        }
        k++;
      }
      var need = r2(cum - saved - adjust(now));
      if (k > 600) out.state = "stuck";
      else if (k > 0) {
        out.state = "later";
        out.months = k;
        out.date = dateAt(k);
      }
      if (it.by && out.state !== "ready") {
        var j = 0;
        while (j < 600 && dateAt(j + 1) <= it.by) j++;
        out.late = out.state === "stuck" || out.date > it.by;
        if (out.late) out.needMonthly = j ? Math.ceil((cum - saved - adjust(it.by)) / j) : null;
      }
      return out;
    });
  }

  /**
   * What the planned purchases ask of the envelope's money soon.
   * left: the envelope's balance now. Instalments and one-offs with a date count; inflows do not.
   *   due30        total due from today to 30 days ahead (overdue included)
   *   beforePayday instalments due before the next payday
   *   free         left minus those instalments
   *   list         the instalments counted, with dates
   */
  function purchaseSummary(items, left, today) {
    var nextPay = range(addMonths(monthOf(today), 1)).start;
    var horizon = ymd(new Date(noon(today).getTime() + 30 * 86400000));
    var due30 = 0;
    var before = 0;
    var list = [];
    var oneoffs = 0;
    var instal = 0;
    var inflow = 0;
    items.forEach(function (it) {
      var t = itemType(it);
      var price = num(it.price);
      if (t === "inflow") inflow += price;
      else if (t === "instalment") instal += price;
      else oneoffs += price;
      if (t === "inflow" || !it.by) return;
      if (it.by <= horizon) due30 += price;
      if (t === "instalment" && it.by < nextPay) {
        before += price;
        list.push(it);
      }
    });
    return {
      due30: r2(due30),
      beforePayday: r2(before),
      free: r2(num(left) - before),
      list: list,
      nextPayday: nextPay,
      oneoffTotal: r2(oneoffs),
      instalmentTotal: r2(instal),
      inflowTotal: r2(inflow),
    };
  }

  /* ---------------------------------------------------------------- */
  /*  looking ahead: forecast, cards, next month                        */
  /* ---------------------------------------------------------------- */

  function daySum(map, from, to) {
    var t = 0;
    Object.keys(map || {}).forEach(function (d) {
      /* a day nets its refunds against its own spending; money in (a card's limit) never goes below zero */
      if ((!from || d >= from) && (!to || d <= to)) t += Math.max(0, map[d]);
    });
    return t;
  }

  /**
   * Where each spending envelope ends the month, from today.
   *   atPace  at the daily pace of the days already gone
   *   atCap   at the daily cap from today (an envelope without a cap: the even
   *           pace its money allows over the whole month)
   * overflowCap / overflowPace: the sum of the negative ends, as a negative number.
   */
  function forecast(built, month, today) {
    var mo = built.byMonth[month];
    var r = range(month);
    var total = daysBetween(r.start, r.end) + 1;
    var elapsed = Math.min(total, Math.max(1, daysBetween(r.start, today) + 1));
    var daysLeft = Math.max(0, daysBetween(today, r.end) + 1);
    var items = [];
    var cap = 0;
    var pace = 0;
    if (mo) {
      built.index.envs.forEach(function (e) {
        if (e.kind !== "spending" || e.active === "no") return;
        var o = mo.env[e.id];
        if (!o) return;
        var left = leftOf(o);
        var spent = spentOf(o);
        var avail = o.visa ? r2(left + spent) : r2(o.carry + o.opening + o.budget + o.moved + o.received);
        if (avail < 0.005 && spent < 0.005 && left > -0.005) return;
        var byDay = (built.spentBy && built.spentBy.env[e.id]) || {};
        var todaySpent = Math.max(0, byDay[today] || 0);
        var before = spent - todaySpent;
        var done = elapsed - 1;
        var perDay = done > 0 ? Math.max(0, before) / done : Math.max(0, spent);
        var capDay = num(e.daily_cap);
        var hasCap = capDay > 0;
        var evenDay = Math.max(0, avail) / total;
        var useCap = hasCap ? capDay : evenDay;
        var future = Math.max(0, daysLeft - 1);
        var atPace = r2(left - Math.max(0, perDay - todaySpent) - perDay * future);
        var atCap = r2(left - Math.max(0, useCap - todaySpent) - useCap * future);
        if (daysLeft === 0) {
          atPace = left;
          atCap = left;
        }
        if (atPace < 0) pace += atPace;
        if (atCap < 0) cap += atCap;
        items.push({ env: e.id, name: e.name, left: left, cash: o.visa ? o.visa.cash : null, avail: avail, spent: spent, spentToday: r2(todaySpent), perDay: r2(perDay), capDay: r2(useCap), hasCap: hasCap, atPace: atPace, atCap: atCap });
      });
    }
    return { month: month, today: today, daysLeft: daysLeft, days: total, elapsed: elapsed, items: items, overflowCap: r2(cap), overflowPace: r2(pace) };
  }

  /** The last statement cut on or before a date, for a statement day. */
  function lastCut(today, day) {
    var y = Number(today.slice(0, 4));
    var m = Number(today.slice(5, 7));
    function cutIn(yy, mm) {
      var last = new Date(yy, mm, 0).getDate();
      return yy + "-" + pad(mm) + "-" + pad(Math.min(Number(day), last));
    }
    var c = cutIn(y, m);
    if (c <= today) return c;
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    return cutIn(y, m);
  }

  /**
   * Credit cards: accounts with type "credit" (limit, statement_day). The
   * card's fund envelope holds the available credit, so
   *   owed now = limit - available, taken from the envelope or from the
   *              account, whichever shows more (spending on other envelopes
   *              paid with the card counts on the account)
   *   open     spent on the card since the last statement cut: lands on the next statement
   *   closed   what is left owed from statements already cut, if unpaid
   */
  function cardOwed(built, month, today) {
    var mo = built.byMonth[month];
    var ix = built.index;
    var out = [];
    if (!mo) return out;
    var visa = visaCard(ix);
    ix.accts.forEach(function (a) {
      var isVisa = !!visa && a.id === visa.acct;
      if ((a.type !== "credit" && !isVisa) || a.active === "no") return;
      var limit = isVisa ? visa.limit : num(a.limit);
      var day = isVisa ? visa.day : num(a.statement_day) || num(ix.settings.card_statement_day) || 24;
      var envs = ix.envs.filter(function (e) {
        return e.home_acct === a.id && e.kind === "fund";
      });
      var envLeft = envs.reduce(function (s, e) {
        return s + (mo.env[e.id] ? mo.env[e.id].left : 0);
      }, 0);
      var ao = mo.acct[a.id] || { left: 0 };
      var owedEnv = envs.length ? limit - envLeft : 0;
      var owedAcct = limit - ao.left;
      var raw = r2(Math.max(owedEnv, owedAcct));
      var booked = Math.max(0, raw);
      var owedNow = Math.max(0, r2(raw + (isVisa && month === built.current ? built.cardLine || 0 : 0)));
      var cut = lastCut(today, day);
      var byDay = (built.spentBy && built.spentBy.acct[a.id]) || {};
      var after = Math.max(0, r2(daySum(byDay, addDay(cut, 1), null)));
      /* the unsent line is no statement left unpaid */
      var open = Math.max(0, r2(Math.min(booked, after) + owedNow - booked));
      out.push({
        acct: a.id,
        name: a.name,
        limit: limit,
        statementDay: day,
        lastCut: cut,
        nextCut: nextCut(today, day),
        env: envs.map(function (e) { return e.id; }),
        available: r2(limit - owedNow),
        /* by the books, the card's own line taken as sent: what the bank check starts from */
        book: r2(limit - booked),
        owedNow: owedNow,
        open: r2(open),
        closed: r2(owedNow - open),
      });
    });
    return out;
  }

  function addDay(date, n) {
    return ymd(new Date(noon(date).getTime() + n * 86400000));
  }

  function nextCut(today, day) {
    var c = lastCut(today, day);
    var y = Number(c.slice(0, 4));
    var m = Number(c.slice(5, 7)) + 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    var last = new Date(y, m, 0).getDate();
    return y + "-" + pad(m) + "-" + pad(Math.min(Number(day), last));
  }

  /* ---------------------------------------------------------------- */
  /*  what is short                                                    */
  /* ---------------------------------------------------------------- */

  /*
   * Bills, subscriptions and dated planned items of this cycle that have not
   * been paid yet: env -> [{ name, date, amount, side: "card" | "cash" }].
   * existing is the one duePosts takes: a deleted post stays deleted.
   */
  /* a bank amount against a planned or billed one: a riyal either way, or 1% on larger ones, never more than 5 */
  function closeAmount(said, expected) {
    return Math.abs(num(said) - num(expected)) <= Math.max(1, Math.min(5, num(expected) * 0.01)) + 0.004;
  }

  /*
   * Planned items already paid though not marked bought: id -> { card }.
   * A payment counts from the item's own cycle up to the month asked about,
   * and each payment stands for one item only.
   */
  function paidItems(data, ix, card, month) {
    var tied = {};
    (data.purchases || []).forEach(function (x) { if (!x.del && x.ref) tied[x.ref] = true; });
    var parts = [];
    (data.payments || []).forEach(function (p) {
      var pm = monthOf(dateOf(p));
      if (p.del || p.kind === "opening" || p.kind === "adjust" || p.source === "auto" || tied[p.id] || pm > month) return;
      var cc = card && visaOn(data, pm) ? cardCharge(ix, card, p) : null;
      if (cc) cc.parts.forEach(function (x) { parts.push({ env: x.env, amount: x.amount, month: pm, card: true }); });
      else {
        var e = findEnv(ix, p.env);
        if (e) parts.push({ env: e.id, amount: num(p.amount), month: pm, card: false });
      }
    });
    var end = range(month).end;
    var out = {};
    (data.purchases || []).filter(function (it) {
      return !it.del && it.by && it.by <= end && itemType(it) !== "inflow" && num(it.price) > 0 && !(it.status === "bought" && it.ref);
    }).sort(function (a, b) {
      /* one marked bought by hand takes its payment first, so it cannot stand for another */
      var bought = (b.status === "bought") - (a.status === "bought");
      return bought || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0);
    }).forEach(function (it) {
      var own = monthOf(it.by);
      var price = num(it.price);
      var best = null;
      parts.forEach(function (x) {
        if (x.env !== it.env || x.month < own || isSameMoney({ out: true, amount: price }, { type: "plan", out: x.amount > 0, amount: x.amount, held: x.used }) !== "yes") return;
        if (!best || x.month < best.month || (x.month === best.month && Math.abs(x.amount - price) < Math.abs(best.amount - price))) best = x;
      });
      if (!best) return;
      best.used = true;
      if (it.status !== "bought") out[it.id] = { card: best.card };
    });
    return out;
  }

  function datedCharges(data, built, month, existing) {
    var ix = built.index;
    var card = built.card;
    var r = range(month);
    var out = {};
    function add(env, x) {
      (out[env] = out[env] || []).push(x);
    }
    var find = existing || function (id) {
      return (data.payments || []).filter(function (p) { return p.id === id; })[0] || null;
    };
    dueList(data, r.end, find).forEach(function (p) {
      var at = monthOf(p.date);
      if (at !== month && !(p.expected && at < month)) return;
      /* expected from an earlier cycle: its bill money rolled into Remaining, so it is still due from there */
      var name = p.note || (ix.env[p.env] || {}).name || p.env;
      /* a subscription's money stays in its envelope, only a bill's rolled away */
      add(at === month || p.sub ? p.env : ix.remaining || p.env, { name: at === month ? name : FULL_MONTHS[Number(at.slice(5)) - 1] + " " + name, date: p.date, amount: num(p.amount), side: card && p.acct === card.acct ? "card" : "cash" });
    });

    var done = paidItems(data, ix, card, month);
    var budget = {};
    (data.budgets || []).forEach(function (b) { if (b.month === month && !b.del) budget[b.env] = num(b.amount); });
    (data.purchases || []).forEach(function (it) {
      if (it.del || it.status === "bought" || itemType(it) === "inflow" || !it.by || it.by > r.end || !ix.env[it.env]) return;
      var price = num(it.price);
      if (!(price > 0)) return;
      if (done[it.id]) return;
      /* on the card when marked so, or when the Visa share covers it, or is the whole envelope */
      var share = visaOn(data, month) ? shareOf(data, month, it.env, budget[it.env]) : 0;
      var onCard = card && (it.on_card === "yes" || (share > 0 && share >= r2(Math.min(price, budget[it.env] || 0))));
      add(it.env, { name: it.name, date: it.by, amount: price, side: onCard ? "card" : "cash" });
    });
    Object.keys(out).forEach(function (k) {
      out[k].sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    });
    return out;
  }

  /*
   * Money put into an envelope by hand this cycle, less what was moved out of
   * it afterwards; sending to the card is neither. Money moved out before
   * never eats what is put in later.
   */
  function movedByHand(data, card, month, envId) {
    return (data.moves || []).filter(function (m) {
      return !(m.del || m.vshare === "yes" || m.vshare === "park" || m.from_env === m.to_env || (card && m.to_env === card.env) || monthOf(dateOf(m)) !== month);
    }).map(function (m, i) { return { m: m, i: i }; }).sort(function (a, b) {
      var x = dateOf(a.m) + String(a.m.ts || "");
      var y = dateOf(b.m) + String(b.m.ts || "");
      return x < y ? -1 : x > y ? 1 : a.i - b.i;
    }).reduce(function (s, x) {
      var m = x.m;
      return Math.max(0, r2(s + (m.to_env === envId ? num(m.amount) : 0) - (m.from_env === envId ? num(m.amount) : 0)));
    }, 0);
  }

  /*
   * What an envelope is missing once these charges have been taken: what is
   * below zero now, and on top of it what the charges still to come will miss.
   */
  function shortBy(data, built, month, e, o, charges) {
    var total = leftOf(o);
    var card = 0;
    var cash = 0;
    charges.forEach(function (x) {
      if (x.side === "card") card = r2(card + x.amount);
      else cash = r2(cash + x.amount);
    });
    if (o.visa && o.visa.adv) {
      var unused = r2(o.visa.adv - o.visa.advUsed);
      var wanted = Math.max(0, card - Math.max(0, o.visa.left - unused));
      total = r2(total - Math.max(0, unused - wanted));
    }
    var coming = 0;
    if (o.visa && e.kind !== "bill") {
      /* each side has to hold its own charges; spending over the share and money moved in by hand count against the account side */
      var over = Math.max(0, -o.visa.left);
      var free = Math.max(0, r2(o.visa.cash - cash - over));
      var extra = Math.min(movedByHand(data, built.card, month, e.id), free);
      var cardNeed = card ? Math.max(0, card - Math.max(0, o.visa.left) - extra) : 0;
      var cashNeed = card || cash ? Math.max(0, cash + over - o.visa.cash) : 0;
      coming = cardNeed + cashNeed;
    } else if (card + cash > 0) coming = card + cash - total;
    return r2(Math.max(0, -total, coming));
  }

  /*
   * The one forecast the Month card, "Next month", the Cut line and Tidy up
   * all read. No pace and no guessing: what is below zero now, plus dated
   * charges still to come that will not fit.
   *   short: [{ env, name, amount, now, by, charges }]
   *   card:  { owed, available, uncovered, known } or null. known: the shares
   *          say what is covered; without them a credit account's whole
   *          amount counts as still to pay, and the Visa is only shown. A card charge not sorted yet changes neither short
   *          nor uncovered.
   */
  function outlook(data, built, month, today, existing) {
    var mo = built.byMonth[month];
    var ix = built.index;
    var out = { short: [], total: 0, dated: {}, card: null, funded: !!(mo && mo.funded) };
    if (!mo || !mo.funded) return out;
    var dated = (out.dated = datedCharges(data, built, month, existing));
    ix.envs.forEach(function (e) {
      if (built.card && e.id === built.card.env) return;
      var o = mo.env[e.id];
      var charges = dated[e.id] || [];
      var amount = shortBy(data, built, month, e, o, charges);
      if (amount < 0.005) return;
      var now = shortBy(data, built, month, e, o, []);
      var by = null;
      for (var i = 0; i < charges.length && now < 0.005 && !by; i++) {
        if (shortBy(data, built, month, e, o, charges.slice(0, i + 1)) >= 0.005) by = charges[i].date;
      }
      /* name only the charges on a side that does not hold them */
      var tight = charges;
      if (o.visa && e.kind !== "bill") {
        var sum = function (side) { return charges.reduce(function (t, x) { return x.side === side ? r2(t + x.amount) : t; }, 0); };
        var over = { card: sum("card") > o.visa.left + 0.004, cash: sum("cash") > o.visa.cash + 0.004 };
        var only = charges.filter(function (x) { return over[x.side]; });
        if (only.length) tight = only;
      }
      out.short.push({ env: e.id, name: e.name, amount: amount, now: now, by: by, charges: tight });
      out.total = r2(out.total + amount);
    });

    var cards = cardOwed(built, month, today);
    if (!cards.length) return out;
    /* unsorted: waiting for an envelope. later: next payday pays it. The rest of what is covered is his own money, there now */
    var c = { owed: 0, available: 0, uncovered: 0, known: false, unsorted: 0, later: 0, mine: 0 };
    cards.forEach(function (x) {
      c.owed = r2(c.owed + x.owedNow);
      c.available = r2(c.available + x.available);
      if (built.card && x.acct === built.card.acct && visaOn(data, month)) {
        var ahead = visaAhead(data, built, month);
        var over = 0;
        /* spending over a share is that envelope's money, which next payday does not pay */
        if (!ahead.unpaid) {
          Object.keys(mo.env).forEach(function (id) {
            var v = mo.env[id].visa;
            if (v) over += Math.max(0, v.charged - v.share - v.adv - Math.max(0, v.carry) - v.kept);
          });
        }
        var uncovered = ahead.cover;
        /* of that, spending over a share: already short in its envelope, or backed by its cash */
        c.mine = Math.min(uncovered, r2(over));
        var unsorted = built.unsorted.reduce(function (s, u) { return u.month === month && u.amount > 0 ? r2(s + u.amount) : s; }, 0);
        unsorted = Math.min(unsorted, Math.max(0, r2(x.owedNow - uncovered)));
        /* reserved and not yet sent: in his accounts now */
        var here = r2((ahead.unpaid ? Math.min(ahead.unpaid, visaList(data, built, month).total) : 0) + (built.cardLine || 0));
        if (!ahead.unpaid) {
          Object.keys(mo.env).forEach(function (id) {
            var v = mo.env[id].visa;
            if (!v) return;
            var inShare = v.share + Math.max(0, v.carry) + v.kept;
            /* inside the share: what is still reserved. Over it: what the envelope holds in the account */
            here += Math.max(0, Math.min(v.charged, inShare, v.held)) + Math.max(0, Math.min(v.charged - inShare - v.adv, v.cash));
          });
        }
        var later = Math.max(0, r2(x.owedNow - uncovered - unsorted - here));
        /* next payday only pays what next month's shares, and the overspend it repays, add up to */
        var plan = planFor(data, addMonths(month, 1));
        var shares = ix.envs.reduce(function (s, e) { return shareable(e) ? s + shareOf(data, addMonths(month, 1), e.id, plan.budgets[e.id]) : s; }, 0);
        var missed = Math.max(0, r2(later - shares - over - room(data, built, month).due));
        var payday = paydayCover(data, built, month);
        c.uncovered = r2(c.uncovered + (payday === null ? uncovered + missed : payday));
        c.unsorted = unsorted;
        c.later = payday === null ? r2(later - missed) : 0;
        c.known = true;
      } else if (ix.acct[x.acct].type === "credit") c.uncovered = r2(c.uncovered + x.owedNow);
    });
    out.card = c;
    return out;
  }

  /**
   * "Next month starts at -X": what is short by the forecast above, plus what
   * the card owes that nothing covers.
   * data adds next month's variable total.
   */
  function nextMonthStart(built, month, today, data, existing) {
    var o = outlook(data || {}, built, month, today, existing);
    var card = o.card ? r2(o.card.uncovered - (o.card.mine || 0)) : 0;
    var out = {
      outlook: o,
      short: o.total,
      card: card,
      cards: cardOwed(built, month, today),
      startsAt: r2(-o.total - card),
      nextVariable: null,
      nextVariableAfter: null,
      reducePct: null,
    };
    if (data) {
      var plan = planFor(data, addMonths(month, 1));
      var tot = 0;
      built.index.envs.forEach(function (e) {
        if (e.kind === "spending" && e.active !== "no") tot += num(plan.budgets[e.id]);
      });
      out.nextVariable = r2(tot);
      out.nextVariableAfter = r2(tot + out.startsAt);
      out.reducePct = tot > 0 ? Math.round((-out.startsAt / tot) * 100) : null;
    }
    return out;
  }

  /*
   * The envelopes spent from day by day, the only ones a pace means anything
   * for: a daily cap, or spending on 5 or more days in one of the last three
   * cycles. Never one with a subscriptions list or a purchases list.
   */
  function dailyEnvs(data, built, month) {
    var out = {};
    var listed = {};
    (data.subs || []).concat(data.purchases || []).forEach(function (x) { if (!x.del) listed[x.env] = true; });
    built.index.envs.forEach(function (e) {
      if (e.kind !== "spending" || e.active === "no") return;
      if (num(e.daily_cap) > 0) out[e.id] = true;
      else if (!listed[e.id]) {
        var by = (built.spentBy && built.spentBy.env[e.id]) || {};
        for (var i = 1; i <= 3; i++) {
          var r = range(addMonths(month, -i));
          if (Object.keys(by).filter(function (d) { return d >= r.start && d <= r.end && by[d] > 0; }).length >= 5) out[e.id] = true;
        }
      }
    });
    return out;
  }

  /** Whole months from one month id to another: ("2026-11", "2027-02") -> 3. */
  function monthsBetween(a, b) {
    var pa = a.split("-").map(Number);
    var pb = b.split("-").map(Number);
    return (pb[0] - pa[0]) * 12 + (pb[1] - pa[1]);
  }

  /**
   * Debts and instalments with an end: committed envelopes that have an end
   * month, and instalment purchases still to pay.
   * monthsLeft counts the current month, so the last payment month is included.
   */
  function endDates(data, month, today) {
    var ix = index(data);
    var debts = [];
    ix.envs.forEach(function (e) {
      if (e.active === "no" || !e.ends_on) return;
      var left = monthsBetween(month, e.ends_on) + 1;
      if (left < 1) return;
      var monthly = num(e.standard);
      debts.push({ env: e.id, name: e.name, group: e.group || "", endsOn: e.ends_on, monthsLeft: left, monthly: monthly, remaining: r2(monthly * left) });
    });
    debts.sort(function (a, b) {
      return a.endsOn < b.endsOn ? -1 : a.endsOn > b.endsOn ? 1 : 0;
    });
    var done = paidItems(data, ix, visaCard(ix), month);
    var instalments = (data.purchases || [])
      .filter(function (p) {
        return !p.del && p.status !== "bought" && !done[p.id] && itemType(p) === "instalment";
      })
      .sort(function (a, b) {
        return String(a.by || "9999").localeCompare(String(b.by || "9999"));
      })
      .map(function (p) {
        return { id: p.id, env: p.env, name: p.name, price: num(p.price), by: p.by || "", days: p.by ? daysBetween(today, p.by) : null };
      });
    var last = instalments.filter(function (i) { return i.by; }).slice(-1)[0];
    return {
      debts: debts,
      debtsMonthly: r2(debts.reduce(function (s, d) { return s + d.monthly; }, 0)),
      instalments: instalments,
      instalmentTotal: r2(instalments.reduce(function (s, i) { return s + i.price; }, 0)),
      lastInstalment: last ? last.by : "",
    };
  }

  var SWEEP_DAYS = 4;

  /**
   * End of month tidy-up, offered in the last days before payday: money that
   * spending envelopes will not need moves to the ones the forecast says are
   * short, and what is left over goes to Remaining. Never from funds, bills,
   * Subscriptions, an envelope called Car, or one marked no_sweep. What is
   * still due stays, and a daily envelope keeps its last days of spending.
   */
  function sweepPlan(built, month, today, data, existing) {
    data = data || {};
    var fc = forecast(built, month, today);
    var ix = built.index;
    var look = outlook(data, built, month, today, existing);
    var daily = dailyEnvs(data, built, month);
    var subs = subsByEnv(data);
    var opens = addDay(range(month).end, 1 - SWEEP_DAYS);
    var open = today >= opens;
    var short = look.short.map(function (s) { return { env: s.env, name: s.name, need: s.amount }; });
    /* dated items and instalments of the next cycle are held back where the money is saved */
    var next = range(addMonths(month, 1));
    var ahead = {};
    (data.purchases || []).forEach(function (x) {
      /* next cycle's dated items, and everything with no date still to buy */
      if (x.del || x.status === "bought" || itemType(x) === "inflow" || (x.by && (x.by < next.start || x.by > next.end))) return;
      ahead[x.env] = r2((ahead[x.env] || 0) + num(x.price));
    });
    var spare = [];
    fc.items.forEach(function (it) {
      var e = ix.env[it.env];
      if (short.some(function (s) { return s.env === it.env; })) return;
      if (e.no_sweep === "yes" || subs[e.id] || /subscription/i.test(e.name || "") || /^subs/i.test(e.id || "")) return;
      if (/\bcar\b/i.test(e.name || "") || /^car/i.test(e.id || "")) return;
      var card = 0;
      var cash = 0;
      (look.dated[e.id] || []).forEach(function (x) {
        if (x.side === "card") card += x.amount;
        else cash += x.amount;
      });
      var o = built.byMonth[month].env[e.id];
      /* unused room is the card's only: the figures here are read without it */
      var lent = o.visa ? r2(o.visa.adv - o.visa.advUsed) : 0;
      var free = it.left - lent - card - cash;
      /* an unspent Visa share is room on the card, not money that can be moved */
      if (o.visa) free = Math.min(free, o.visa.cash - cash - Math.max(0, card - o.visa.left));
      if (daily[e.id]) free = Math.min(free, (it.hasCap ? it.atCap : it.atPace) - lent - card - cash);
      free = Math.min(free, it.left - lent - card - cash - (ahead[e.id] || 0));
      var give = Math.floor(r2(free));
      if (give >= 1) spare.push({ env: it.env, name: it.name, spare: give });
    });
    spare.sort(function (a, b) { return b.spare - a.spare; });
    short.sort(function (a, b) { return b.need - a.need; });
    /*
     * Which accounts really hold an envelope's money, own account first, less
     * what moves already offered take from them.
     */
    var held = {};
    Object.keys(built.byMonth[month].held).forEach(function (k) { held[k] = built.byMonth[month].held[k]; });
    function takeFrom(env, amount) {
      var home = homeOf(ix, env);
      var others = ix.accts.map(function (a) { return a.id; }).filter(function (id) { return id !== home && (!built.card || id !== built.card.acct); });
      others.sort(function (a, b) { return (held[env + "|" + b] || 0) - (held[env + "|" + a] || 0); });
      var out = [];
      var need = amount;
      (home ? [home] : []).concat(others).forEach(function (id) {
        var take = r2(Math.min(need, Math.max(0, held[env + "|" + id] || 0)));
        if (take < 0.005) return;
        held[env + "|" + id] = r2(held[env + "|" + id] - take);
        need = r2(need - take);
        out.push({ acct: id, amount: take });
      });
      /* books that disagree with themselves: the rest is named on the own account */
      if (need >= 0.005) {
        if (out.length && out[0].acct === home) out[0].amount = r2(out[0].amount + need);
        else out.unshift({ acct: home || "", amount: need });
      }
      return out;
    }
    function offer(p, to, toName, amount, kind) {
      takeFrom(p.env, amount).forEach(function (t) {
        moves.push({ from: p.env, fromName: p.name, fromAcct: t.acct, to: to, toName: toName, amount: t.amount, kind: kind });
      });
    }
    var moves = [];
    var pool = spare.map(function (s) { return { env: s.env, name: s.name, left: s.spare }; });
    if (open) {
      short.forEach(function (sh) {
        var need = sh.need;
        pool.forEach(function (p) {
          if (need < 0.005 || p.left < 1) return;
          var amt = Math.min(p.left, Math.ceil(need));
          offer(p, sh.env, sh.name, amt, "cover");
          p.left -= amt;
          need = r2(need - amt);
        });
        sh.covered = r2(sh.need - need);
      });
      var rem = ix.remaining ? ix.env[ix.remaining] : null;
      if (rem) {
        pool.forEach(function (p) {
          if (p.left >= 1) offer(p, rem.id, rem.name, p.left, "sweep");
        });
      }
    }
    return { open: open, opens: opens, spare: spare, short: short, moves: moves, daysLeft: fc.daysLeft };
  }

  /* what is owed on the card now, by the books */
  function visaBooked(built, month) {
    var c = built.card;
    var mo = built.byMonth[month];
    if (!c || !mo) return 0;
    var avail = Math.min(mo.env[c.env] ? mo.env[c.env].left : c.limit, mo.acct[c.acct] ? mo.acct[c.acct].left : c.limit);
    return r2(c.limit - avail);
  }

  function visaOwed(built, month) {
    return Math.max(0, visaBooked(built, month));
  }

  /*
   * The card's own line of the budget is in the books from the day the month
   * opens, before any money is sent: until it is sent the card still owes it.
   */
  function cardLine(data, built, month) {
    var card = built.card;
    var mo = built.byMonth[month];
    if (!card || month !== built.current || !mo || !mo.acct[card.acct]) return 0;
    var row = (data.months || []).filter(function (m) { return m.id === month; })[0] || {};
    if (String(row.transfers_done || "").split(",").indexOf(card.acct) >= 0) return 0;
    var ix = built.index;
    var salary = ix.settings.salary_acct || homeOf(ix, ix.remaining);
    var direct = (ix.settings.visa_pay_acct || salary) === salary;
    var sent = (data.moves || []).some(function (m) {
      var id = String(m.id);
      return !m.del && (id.indexOf("vp1-" + month + "-" + card.env + "-") === 0 || (direct && id.indexOf("vp2-" + month + "-") === 0));
    });
    return sent ? 0 : Math.max(0, r2(num(mo.acct[card.acct].funding)));
  }

  /*
   * What the card owes: the one figure every screen says. Money planned for it
   * and not sent never lowers it. (visaOwed is the books' own figure, for the
   * payday moves only.) What covers it is worked out once, in outlook().card.
   */
  function cardOwes(built, month) {
    /* added before the floor at zero: a line larger than the debt must not be owed on top of it */
    return Math.max(0, r2(visaBooked(built, month) + (month === built.current ? built.cardLine || 0 : 0)));
  }

  /*
   * Payday: what to move to the card, per envelope and source account. Each
   * envelope gives what is reserved for the card (this share included) plus
   * what it overspent before, and never more in total than the card owes.
   */
  function visaList(data, built, month) {
    var mo = built.byMonth[month];
    var ix = built.index;
    var out = { owed: visaOwed(built, month), rows: [], early: [], total: 0, beyond: 0, stays: 0 };
    if (!built.card || !mo || !visaOn(data, month)) return out;
    var list = [];
    ix.envs.forEach(function (e) {
      var o = mo.env[e.id];
      if (!o || !o.visa) return;
      if (o.visa.early > 0.005) out.early.push({ env: e.id, amount: o.visa.early });
      var over = Math.max(0, -o.visa.carry);
      var want = r2(o.visa.held + over);
      if (want >= 0.005) list.push({ env: e.id, want: want, amount: 0, over: over, unsent: Math.min(o.visa.unsent, o.visa.held), budget: o.budget });
    });
    /* last cycle's room, its own line */
    var rentEnv = ix.settings.visa_extra_env || "rent";
    var owing = roomOwing(data, built, month);
    if (owing >= 0.005) list.push({ env: ix.env[rentEnv] ? rentEnv : ix.remaining, room: true, want: owing, amount: 0, over: 0, unsent: 0 });
    /* when the card owes less than the list: what was really overspent goes first, then the rest in order */
    var room = out.owed;
    function give(x, up) {
      var add = r2(Math.max(0, Math.min(up - x.amount, room)));
      x.amount = r2(x.amount + add);
      room = r2(room - add);
    }
    list.forEach(function (x) { give(x, x.over); });
    /* then last cycle's room: it is already charged, like an overspend */
    list.forEach(function (x) { if (x.room) give(x, x.want); });
    /* then bills: their money is for a charge already made or coming by itself */
    list.forEach(function (x) { if (!x.room && ix.env[x.env].kind === "bill") give(x, x.want); });
    /* then what was left over from last month, then this month's */
    list.forEach(function (x) { give(x, r2(x.over + x.unsent)); });
    list.forEach(function (x) { give(x, x.want); });
    var wanted = 0;
    list.forEach(function (x) {
      wanted = r2(wanted + x.want);
      out.total = r2(out.total + x.amount);
      var real = x.room ? roomLeftSources(data, built, month, x.amount, rentEnv) : null;
      var row = { env: x.env, want: x.want, amount: x.amount, over: x.over, unsent: Math.max(0, r2(Math.min(x.unsent, x.amount - x.over))), from: real ? real.from : sourcesOf(data, ix, month, x.env, x.budget, x.amount) };
      if (x.room) { row.room = true; row.short = real.short; }
      out.rows.push(row);
    });
    out.stays = r2(wanted - out.total);
    out.beyond = Math.max(0, r2(out.owed - wanted));
    return out;
  }

  /*
   * Share money already sent from an envelope's account to the account the
   * card is paid from, and not yet paid to the card: env -> { acct, amount }.
   */
  function parked(data, cardEnv, month) {
    var out = {};
    (data.moves || [])
      .filter(function (m) { return !m.del && monthOf(dateOf(m)) <= month; })
      /* month by month, and within a month what arrived before what left */
      .map(function (m) { return { m: m, at: monthOf(dateOf(m)) + (m.vshare === "park" ? "0" : "1") }; })
      .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; })
      .forEach(function (x) {
        var m = x.m;
        var p = out[m.from_env];
        if (m.vshare === "park") {
          p = out[m.from_env] = out[m.from_env] || { acct: m.to_acct, amount: 0 };
          p.acct = m.to_acct;
          p.amount = r2(p.amount + num(m.amount));
        } else if (p && m.from_acct === p.acct && (m.to_env === cardEnv || m.to_acct !== p.acct || m.to_env !== m.from_env)) {
          /* paid to the card, or moved on by hand: no longer waiting */
          p.amount = r2(Math.max(0, p.amount - num(m.amount)));
        }
      });
    return out;
  }

  /* which accounts the share comes from: what is parked first, then its home, then its fixed splits */
  function sourcesOf(data, ix, month, envId, budget, amount) {
    var card = visaCard(ix);
    var home = homeOf(ix, envId);
    var parts = spread(ix, envId, budget);
    var caps = [parts.pop()].concat(parts);
    var moved = {};
    (data.moves || []).forEach(function (m) {
      if (m.del || m.from_env !== envId || monthOf(dateOf(m)) !== month) return;
      /* paying parked money on is not a second time out of the account */
      if (m.vshare === "park" || (m.vshare === "yes" && String(m.id).indexOf("vp2-") !== 0)) moved[m.from_acct] = (moved[m.from_acct] || 0) + num(m.amount);
    });
    var out = [];
    var need = amount;
    function add(acct, take) {
      var x = out.filter(function (y) { return y.acct === acct; })[0];
      if (x) x.amount = r2(x.amount + take);
      else out.push({ acct: acct, amount: take });
      need = r2(need - take);
    }
    var there = card && parked(data, card.env, month)[envId];
    if (there && need > 0.004 && there.amount > 0.004) add(there.acct, Math.min(need, there.amount));
    caps.forEach(function (c) {
      var take = r2(Math.min(need, Math.max(0, c.amount - (moved[c.acct] || 0))));
      if (take > 0) add(c.acct, take);
    });
    if (need > 0.004) add(home, need);
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  payday with shares: cash to each account, one amount to the card  */
  /* ---------------------------------------------------------------- */

  /*
   * opt: { acct: the account the card is paid from, rentEnv, rent: send this
   * cycle's rent share to the card too }. The books are not touched here.
   *
   * Every account gets its budget less what it would have sent to the card.
   * That money goes from the salary account to opt.acct instead, in one
   * transfer (send), and from there to the card.
   */
  function visaPayday(data, built, month, opt) {
    var ix = built.index;
    var card = built.card;
    var mo = built.byMonth[month];
    var row = (data.months || []).filter(function (m) { return m.id === month; })[0] || {};
    var budget = {};
    (data.budgets || []).forEach(function (b) { if (b.month === month && !b.del) budget[b.env] = num(b.amount); });
    var sheet = transferSheet(data, month, budget, num(row.salary));
    var salaryAcct = sheet.salaryAcct;
    var pay = opt.acct;
    var per = {};
    var bankOfAcct = {};
    sheet.banks.forEach(function (b) {
      b.rows.forEach(function (r) {
        per[r.acct] = r.amount;
        bankOfAcct[r.acct] = b.bank;
      });
    });
    per[salaryAcct] = sheet.keep;

    var wants = [];
    ix.envs.forEach(function (e) {
      var o = mo.env[e.id];
      if (!o || !o.visa) return;
      var want = r2(o.visa.held + Math.max(0, -o.visa.carry));
      if (want >= 0.005) wants.push({ env: e.id, kind: e.kind, want: want, unsent: Math.min(o.visa.unsent, o.visa.held) });
    });
    wants.sort(function (a, b) { return (b.kind === "bill") - (a.kind === "bill"); });

    var room = {};
    Object.keys(per).forEach(function (a) { room[a] = per[a]; });
    var there = parked(data, card.env, month);
    var taken = {};
    var items = [];
    function item(env, kind, from, amount) {
      var left = amount;
      var was = there[env];
      var waits = was ? r2(was.amount - (taken[env] || 0)) : 0;
      if (was && was.acct === from && from === pay && waits > 0.004) {
        var p = r2(Math.min(left, waits));
        taken[env] = r2((taken[env] || 0) + p);
        items.push({ env: env, kind: kind, from: from, amount: p, source: "there" });
        left = r2(left - p);
      }
      var cover = r2(Math.min(left, Math.max(0, room[from] || 0)));
      if (cover > 0) {
        room[from] = r2(room[from] - cover);
        items.push({ env: env, kind: kind, from: from, amount: cover, source: "salary" });
        left = r2(left - cover);
      }
      /* more than this account gets this month: it sends the rest itself */
      if (left > 0.004) items.push({ env: env, kind: kind, from: from, amount: left, source: from === pay ? "there" : "own" });
    }

    var done = String(row.transfers_done || "").split(",");
    /* the card's own line of the budget, unless it was already sent the long way */
    if (per[card.acct] > 0 && done.indexOf(card.acct) < 0) item(card.env, "visa", card.acct, r2(per[card.acct]));
    wants.forEach(function (w) {
      sourcesOf(data, ix, month, w.env, budget[w.env] || 0, w.want).forEach(function (f) { item(w.env, "share", f.acct, f.amount); });
    });
    /* last cycle's used room, never more than the card owes. It is already charged, so it is paid before the new shares */
    var due = Math.max(0, r2(Math.min(roomOwing(data, built, month), visaOwed(built, month))));
    var fromRent = 0;
    roomSources(data, built, month, due, opt.rentEnv).forEach(function (f) {
      if (f.env === opt.rentEnv) fromRent = f.amount;
      item(f.env, "room", f.acct, f.amount);
    });
    var rent = null;
    if (opt.rentEnv && ix.env[opt.rentEnv]) {
      /* what the tick adds: the rent share less what the room already takes from it */
      rent = { env: opt.rentEnv, amount: Math.max(0, r2(rentUnsent(data, built, month, opt.rentEnv) - fromRent)) };
      if (opt.rent && rent.amount > 0) item(opt.rentEnv, "rent", homeOf(ix, opt.rentEnv), rent.amount);
    }

    function total(test) {
      return items.reduce(function (s, x) { return test(x) ? r2(s + x.amount) : s; }, 0);
    }
    var netted = {};
    items.forEach(function (x) { if (x.source === "salary") netted[x.from] = r2((netted[x.from] || 0) + x.amount); });
    var accounts = [];
    sheet.banks.forEach(function (b) {
      b.rows.forEach(function (r) {
        var amount = r2(r.amount - (netted[r.acct] || 0));
        if (r.acct !== card.acct && Math.abs(amount) >= 0.005) accounts.push({ acct: r.acct, name: r.name, bank: b.bank, amount: amount });
      });
    });
    var own = [];
    items.forEach(function (x) {
      if (x.source !== "own") return;
      var o = own.filter(function (y) { return y.acct === x.from; })[0];
      if (!o) own.push((o = { acct: x.from, amount: 0 }));
      o.amount = r2(o.amount + x.amount);
    });

    /* what the paying account held before this payday, other than money waiting for the card */
    function waiting(env) { return shareable(ix.env[env]) && there[env] && there[env].acct === pay ? there[env].amount : 0; }
    var parkedHere = Object.keys(there).reduce(function (s, env) { return r2(s + waiting(env)); }, 0);
    var before = mo.acct[pay] ? Math.max(0, r2(mo.acct[pay].carry + mo.acct[pay].opening - parkedHere)) : 0;
    var beforeEnvs = ix.envs.filter(function (e) {
      /* what it has there, less what it is short of elsewhere: two halves of one split cancel out */
      var atPay = mo.holds[e.id + "|" + pay] || 0;
      Object.keys(mo.holds).forEach(function (k) { if (k.indexOf(e.id + "|") === 0 && k !== e.id + "|" + pay) atPay += Math.min(0, mo.holds[k]); });
      return mo.env[e.id] && mo.env[e.id].carry > 0.005 && atPay > 0.005 && waiting(e.id) <= 0.004;
    }).map(function (e) { return e.id; });

    return {
      month: month,
      salaryAcct: salaryAcct,
      payAcct: pay,
      cardAcct: card.acct,
      cardEnv: card.env,
      keep: r2(sheet.keep - (netted[salaryAcct] || 0)),
      accounts: accounts,
      own: own,
      items: items,
      rent: rent,
      room: due,
      roomRent: fromRent,
      /* what Remaining does not have of it: said, never hidden */
      roomShort: Math.max(0, r2(due - fromRent - Math.max(0, mo.env[ix.remaining] ? mo.env[ix.remaining].left : 0))),
      send: pay === salaryAcct ? 0 : total(function (x) { return x.source === "salary"; }),
      total: total(function () { return true; }),
      unsent: wants.reduce(function (s, w) { return r2(s + w.unsent); }, 0),
      before: before,
      beforeEnvs: beforeEnvs,
    };
  }

  /*
   * What the paying account still holds from before the payday: what it held,
   * less what has left it since by anything but the payday's own steps.
   */
  function stillBefore(data, month, plan) {
    var gone = (data.moves || []).reduce(function (s, x) {
      if (x.del || monthOf(dateOf(x)) !== month || /^vp\d-/.test(x.id) || x.from_acct === x.to_acct) return s;
      return r2(s + (x.from_acct === plan.payAcct ? num(x.amount) : x.to_acct === plan.payAcct ? -num(x.amount) : 0));
    }, 0);
    return Math.max(0, r2(plan.before - Math.max(0, gone)));
  }

  /* an envelope's money in its account now, and after these share rows are written */
  function shareCash(data, today, month, envId, writes) {
    function cash(d) {
      var mo = build(d, today).byMonth[month];
      var o = mo && mo.funded ? mo.env[envId] : null;
      return o ? (o.visa ? o.visa.cash : o.left) : null;
    }
    var rows = {};
    writes.forEach(function (w) { rows[w.row.id] = w.row; });
    var next = Object.assign({}, data, {
      vshares: (data.vshares || []).filter(function (x) { return !rows[x.id]; }).concat(Object.keys(rows).map(function (id) { return rows[id]; }).filter(function (x) { return !x.del; })),
    });
    var before = cash(data);
    return before === null ? null : { before: before, after: cash(next) };
  }

  /*
   * The first dated bill paid from an account that will not hold enough for
   * it: { acct, name, date, by }. An envelope that is itself short is said on
   * its own line and left out here.
   */
  function accountShort(data, built, look) {
    var mo = built.byMonth[built.current];
    if (!mo || !look.funded) return null;
    var said = {};
    look.short.forEach(function (x) { said[x.env] = true; });
    var due = [];
    Object.keys(look.dated).forEach(function (id) {
      if (said[id]) return;
      look.dated[id].forEach(function (x) {
        var acct = x.side === "card" ? null : homeOf(built.index, id);
        if (acct && mo.acct[acct]) due.push({ acct: acct, name: x.name, date: x.date, amount: x.amount });
      });
    });
    due.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var left = {};
    for (var i = 0; i < due.length; i++) {
      var d = due[i];
      var card = built.card && d.acct === built.card.acct;
      if (card) continue;
      if (left[d.acct] === undefined) left[d.acct] = mo.acct[d.acct].left;
      left[d.acct] = r2(left[d.acct] - d.amount);
      if (left[d.acct] < -0.005) return { acct: d.acct, name: d.name, date: d.date, by: r2(-left[d.acct]) };
    }
    return null;
  }

  function moveId(step, month, parts) {
    return (step + "-" + month + "-" + parts.join("-")).slice(0, 64);
  }

  /* the room's transfer and the rent's can share an envelope and account: each keeps its own row */
  function sendId(month, x) {
    return moveId("vp1", month, x.kind === "room" ? [x.env, x.from, x.source, "room"] : [x.env, x.from, x.source]);
  }

  /*
   * The moves a transfer to the paying account records: the envelopes keep
   * their money, now in that account. part: "salary", or the account that
   * sends its own. The same plan always gives the same rows, so two phones
   * cannot record it twice.
   */
  function visaSendMoves(plan, month, part) {
    return plan.items
      .filter(function (x) { return part === "salary" ? x.source === "salary" : x.source === "own" && x.from === part; })
      .map(function (x) {
        return { id: sendId(month, x), from_env: x.env, from_acct: x.from, to_env: x.env, to_acct: plan.payAcct, amount: x.amount, note: "Visa payday", vshare: "park", del: "" };
      });
  }

  /*
   * The moves paying the card records, never more than the card owes: the
   * card's own line first, then the shares, the rent last. Nothing once paid.
   */
  function visaPayMoves(data, built, month, plan) {
    var live = {};
    (data.moves || []).forEach(function (m) { if (!m.del) live[m.id] = m; });
    if (Object.keys(live).some(function (id) { return id.indexOf("vp2-" + month + "-") === 0; })) return [];
    var direct = plan.payAcct === plan.salaryAcct;
    var ready = {};
    var order = [];
    var lineWaiting = 0;
    plan.items.forEach(function (x) {
      var sent = direct || x.source === "there" || live[sendId(month, x)];
      if (!sent) return;
      var k = x.env + "|" + x.from + (x.kind === "room" ? "|room" : "");
      if (!ready[k]) {
        ready[k] = { env: x.env, from: x.from, kind: x.kind, amount: 0 };
        order.push(k);
      }
      ready[k].amount = r2(ready[k].amount + x.amount);
      /* not sent on yet, the books still count the card's line as paid */
      if (direct && x.kind === "visa") lineWaiting = r2(lineWaiting + x.amount);
    });
    var waiting = parked(data, plan.cardEnv, month);
    var byList = {};
    Object.keys(live).forEach(function (id) {
      var m = live[id];
      if (m.vshare === "yes" && m.to_env === plan.cardEnv && id.indexOf("vp") !== 0 && monthOf(dateOf(m)) === month) byList[m.from_env + "|" + m.from_acct] = r2((byList[m.from_env + "|" + m.from_acct] || 0) + num(m.amount));
    });
    var rank = { visa: 0, room: 1, share: 2, rent: 3 };
    var taken = {};
    var room = r2(visaOwed(built, month) + lineWaiting);
    var out = [];
    order
      .map(function (k) { return ready[k]; })
      .sort(function (a, b) { return rank[a.kind] - rank[b.kind]; })
      .forEach(function (x) {
        var from = direct ? x.from : plan.payAcct;
        /* what was since paid from the Visa list is not paid again: only the money still waiting goes */
        var k = x.env + "|" + from;
        /* the room was already netted against what was paid from the Visa list */
        var still = direct ? r2(x.amount - (x.kind === "room" ? 0 : byList[k] || 0)) : (waiting[x.env] && waiting[x.env].acct === from ? r2(waiting[x.env].amount - (taken[x.env] || 0)) : 0);
        var amount = r2(Math.min(x.amount, room, Math.max(0, still)));
        if (amount < 0.005) return;
        taken[x.env] = r2((taken[x.env] || 0) + amount);
        room = r2(room - amount);
        if (x.kind === "visa" && from === plan.cardAcct) return;
        out.push({ id: moveId("vp2", month, x.kind === "room" ? [x.env, x.from, "room"] : [x.env, x.from]), from_env: x.env, from_acct: from, to_env: plan.cardEnv, to_acct: plan.cardAcct, amount: amount, note: "Visa payday", vshare: x.kind === "share" ? "yes" : x.kind === "room" ? "room" : "", del: "" });
      });
    return out;
  }

  /*
   * Payday before the card is paid: what the card still needs once the whole
   * list, the ticked rent included, has gone to it. null when payday is not
   * waiting (paid, or done the longer way). The same figure as payday step 4.
   */
  function paydayCover(data, built, month) {
    var card = built.card;
    var row = (data.months || []).filter(function (m) { return m.id === month; })[0];
    if (!card || month !== built.current || !row || row.status !== "open" || !visaOn(data, month)) return null;
    var moves = (data.moves || []).filter(function (m) { return !m.del; });
    function has(prefix) { return moves.some(function (m) { return String(m.id).indexOf(prefix) === 0; }); }
    if (has("vp2-" + month + "-")) return null;
    var done = String(row.transfers_done || "").split(",").filter(String);
    var settings = built.index.settings;
    var plan = null;
    if (done.length || has("vp1-" + month + "-")) {
      try { plan = JSON.parse(settings["visa_plan_" + month] || "null"); } catch (e) { plan = null; }
      if (!plan && (done.length || moves.some(function (m) { return m.vshare === "yes" && m.to_env === card.env && String(m.id).indexOf("vp") !== 0 && monthOf(dateOf(m)) === month; }))) return null;
    } else if (moves.some(function (m) { return m.vshare === "yes" && m.to_env === card.env && monthOf(dateOf(m)) === month; })) return null;
    if (!plan) plan = visaPayday(data, built, month, { acct: settings.visa_pay_acct || settings.salary_acct || homeOf(built.index, built.index.remaining), rentEnv: settings.visa_extra_env || "rent", rent: settings["visa_rent_" + month] === "yes" });
    var waiting = has("vp1-" + month + "-" + plan.cardEnv + "-") ? 0 : plan.items.reduce(function (s, x) { return x.kind === "visa" ? r2(s + x.amount) : s; }, 0);
    return Math.max(0, r2(visaOwed(built, month) + waiting - plan.total));
  }

  /*
   * What is still unpaid on the statement that closes on the closing day of
   * the month this cycle starts in. Money moved to the card pays the oldest
   * first, so charges made after that day never bring a paid statement back.
   */
  function visaClosing(data, built, month) {
    var c = built.card;
    if (!c || !visaOn(data, month)) return null;
    var cut = range(month).start.slice(0, 8) + pad(c.day);
    var paid = (data.moves || [])
      .filter(function (m) { return !m.del && m.to_env === c.env && monthOf(dateOf(m)) === month; })
      .map(dateOf)
      .sort()[0];
    var newer = 0;
    var afterPaying = 0;
    (data.payments || []).forEach(function (p) {
      var d = dateOf(p);
      var amt = num(p.amount);
      if (p.del || p.kind === "opening" || amt <= 0 || monthOf(d) !== month) return;
      var e = findEnv(built.index, p.env);
      if ((p.acct && built.index.acct[p.acct] ? p.acct : homeOf(built.index, e && e.id)) !== c.acct) return;
      if (d > cut) newer += amt;
      else if (paid && d >= paid) afterPaying += amt;
    });
    var amount = r2(cardOwes(built, month) - newer);
    if (amount < 0.005) return null;
    var next = addMonths(cut.slice(0, 7), 1);
    return { amount: amount, cut: cut, due: next + "-" + pad(c.day), after: !!paid && amount <= r2(afterPaying) };
  }

  /*
   * What the card needs beyond the payday list (cover), and how much of the
   * new spending the next payday pays by itself (next). While the closing
   * statement is unpaid, cover is the part of it the list does not reach;
   * after that, only spending over a share or outside the envelopes.
   */
  function visaAhead(data, built, month) {
    var mo = built.byMonth[month];
    var closing = visaClosing(data, built, month);
    var unpaid = closing ? closing.amount : 0;
    var spend = Math.max(0, r2(cardOwes(built, month) - unpaid));
    var shares = 0;
    var unsorted = 0;
    Object.keys(mo ? mo.env : {}).forEach(function (id) {
      var v = mo.env[id].visa;
      if (v) shares += Math.max(0, Math.min(v.charged, v.share + v.adv + Math.max(0, v.carry) + v.kept));
    });
    built.unsorted.forEach(function (u) {
      if (u.month === month && u.amount > 0) unsorted += u.amount;
    });
    /* charges outside the envelopes that the room holds are paid next payday too */
    var r = room(data, built, month);
    var cover = unpaid ? unpaid - visaList(data, built, month).total - (built.cardLine || 0) : spend - shares - unsorted - r.paid;
    var next = r2(Math.min(spend, shares + r.paid));
    return { unpaid: unpaid, cover: Math.max(0, r2(cover)), next: next, room: r2(Math.min(next, r.due)) };
  }

  /* ---------------------------------------------------------------- */
  /*  transfers between his accounts, as the bank reports them          */
  /* ---------------------------------------------------------------- */

  /* the most a bank takes on a transfer: a nearby amount is worth a question, never a silent match */
  var BANK_FEE = 5.75;

  /* the books settle a message only at the same amount, or with the fee the message itself shows */
  function exactMoney(said, booked, fee) {
    return Math.abs(r2(said - booked)) < 0.01 || (num(fee) > 0 && (Math.abs(r2(said - booked - fee)) < 0.01 || Math.abs(r2(booked - said - fee)) < 0.01));
  }

  /* the two halves of a transfer against each other: equal, or the fee on top on the sending side */
  function sameMoney(said, booked, side) {
    var over = r2(said - booked);
    return Math.abs(over) < 0.01 || (side !== "in" && over > 0 && over <= BANK_FEE);
  }

  /*
   * A transfer already in the books: a move logged by hand (or several between
   * the same two accounts), or a payday transfer he ticked. m: { from, to,
   * side, amount, date }; used: refs other messages hold. Returns a ref or "".
   */
  /* moves already in the books between these accounts, as rows for the one rule */
  function moneyMoves(data, m, used) {
    return (data.moves || []).filter(function (x) {
      return !x.del && x.from_acct && x.to_acct && x.from_acct !== x.to_acct && x.vshare !== "park" &&
        (!m.from || x.from_acct === m.from) && (!m.to || x.to_acct === m.to);
    }).map(function (x) { return { id: x.id, type: "move", out: true, amount: num(x.amount), date: dateOf(x), month: "", held: !!used[x.id], x: x }; });
  }

  function moveNews(m) {
    return { how: "move", out: true, amount: m.amount, date: m.date, fee: m.fee };
  }

  function movedBefore(data, m, used) {
    if (!m.date || (!m.from && !m.to)) return "";
    var rows = moneyMoves(data, m, used);
    var one = rows.filter(function (r) { return isSameMoney(moveNews(m), r) === "yes"; })
      .sort(function (a, b) { return Math.abs(daysBetween(a.date, m.date)) - Math.abs(daysBetween(b.date, m.date)); })[0];
    if (one) return one.id;
    var near = rows.filter(function (r) { return !r.held && Math.abs(daysBetween(r.date, m.date)) <= 3; });
    if (m.from && m.to && near.length > 1) {
      var sum = near.reduce(function (s, x) { return r2(s + x.amount); }, 0);
      if (exactMoney(m.amount, sum, m.fee)) return near.map(function (x) { return x.id; }).join(",");
    }
    var pay = paydayTransfer(data, m);
    return pay && pay.ticked && !used[pay.ref] ? pay.ref : "";
  }

  /* a move close to the message but not the same: he is asked, nearest first */
  function nearMove(data, m, used) {
    if (!m.date || (!m.from && !m.to)) return null;
    var row = moneyMoves(data, m, used).filter(function (r) { return isSameMoney(moveNews(m), r) !== "no"; })
      .sort(function (a, b) { return Math.abs(a.amount - m.amount) - Math.abs(b.amount - m.amount); })[0];
    return row ? row.x : null;
  }

  /* does this look like this cycle's payday transfer to an account? The budget already counts that money there */
  function paydayTransfer(data, m) {
    if (!m.to || !m.date) return null;
    var month = monthOf(m.date);
    var start = range(month).start;
    if (daysBetween(start, m.date) > 5) return null;
    var row = (data.months || []).filter(function (x) { return x.id === month; })[0];
    if (!row) return null;
    var ix = index(data);
    var salaryAcct = ix.settings.salary_acct || homeOf(ix, ix.remaining);
    if (m.to === salaryAcct || (m.from && m.from !== salaryAcct)) return null;
    var amounts = [];
    try {
      var plan = JSON.parse(ix.settings["visa_plan_" + month] || "null");
      if (plan) {
        (plan.accounts || []).forEach(function (a) { if (a.acct === m.to) amounts.push(num(a.amount)); });
        if (plan.payAcct === m.to) amounts.push(num(plan.send), r2(num(plan.send) + amounts.reduce(function (s, x) { return s + x; }, 0)));
      }
    } catch (e) { /* no stored plan: the plain sheet below */ }
    var budget = {};
    (data.budgets || []).forEach(function (b) { if (b.month === month && !b.del) budget[b.env] = num(b.amount); });
    transferSheet(data, month, budget, num(row.salary)).banks.forEach(function (b) {
      b.rows.forEach(function (r) { if (r.acct === m.to) amounts.push(r.amount); });
    });
    if (!amounts.some(function (x) { return x > 0 && exactMoney(m.amount, x, m.fee); })) return null;
    return { ref: "tick-" + month + "-" + m.to, ticked: String(row.transfers_done || "").split(",").indexOf(m.to) >= 0 };
  }

  /*
   * Is this transfer between his accounts one of the payday's own? The money
   * often goes in two hops: salary to the paying account in one sum, then on
   * from there, so both starting places count.
   */
  function paydayOwn(data, m, plan) {
    if (paydayTransfer(data, m)) return true;
    if (!m.to || !m.date) return false;
    var month = monthOf(m.date);
    if (daysBetween(range(month).start, m.date) > 5) return false;
    var row = (data.months || []).filter(function (x) { return x.id === month; })[0];
    if (!row) return false;
    var ix = index(data);
    var salary = ix.settings.salary_acct || homeOf(ix, ix.remaining);
    var pay = (plan && plan.payAcct) || ix.settings.visa_pay_acct || salary;
    var fromPay = !m.from || m.from === pay;
    var fromSalary = !m.from || m.from === salary;
    var bank = ix.acct[pay] && ix.acct[pay].bank;
    var amounts = [];
    var together = 0;
    function row1(acct, amount) {
      if (acct === m.to && fromPay) amounts.push(num(amount));
      if (ix.acct[acct] && ix.acct[acct].bank === bank) together = r2(together + num(amount));
    }
    var budget = {};
    (data.budgets || []).forEach(function (b) { if (b.month === month && !b.del) budget[b.env] = num(b.amount); });
    var sheet = [];
    transferSheet(data, month, budget, num(row.salary)).banks.forEach(function (b) { sheet = sheet.concat(b.rows); });
    sheet.forEach(function (r) { row1(r.acct, r.amount); });
    if (m.to === pay && fromSalary && pay !== salary) amounts.push(together);
    if (plan) {
      together = num(plan.send);
      (plan.accounts || []).forEach(function (a) { row1(a.acct, a.amount); });
      if (m.to === pay && fromSalary && pay !== salary) amounts.push(num(plan.send), together);
    }
    return amounts.some(function (x) { return x > 0 && exactMoney(m.amount, x, m.fee); });
  }

  /*
   * Are these the two messages of one transfer? One says money left, one says
   * it arrived, within a quarter of an hour, on accounts that do not clash.
   * a, b: { from, to, side, amount, at (minutes) }
   */
  function onePair(a, b) {
    if (!a.side || !b.side || a.side === b.side) return false;
    var out = a.side === "out" ? a : b;
    var into = a.side === "out" ? b : a;
    if (Math.abs(out.at - into.at) > 15 || !sameMoney(out.amount, into.amount, "out")) return false;
    if (out.from && into.from && out.from !== into.from) return false;
    if (out.to && into.to && out.to !== into.to) return false;
    var from = out.from || into.from;
    var to = into.to || out.to;
    return !(from && to && from === to);
  }

  /*
   * One side out, one side in, same day, same money, accounts that do not
   * clash: "sure" when they are one pair by the clock, or when both messages
   * name both accounts alike and arrived together; else "ask".
   * a, b: { from, to, side, amount, at, date }
   */
  function sameTransfer(a, b) {
    if (onePair(a, b)) return "sure";
    if (!a.date || a.date !== b.date || !onePair(Object.assign({}, a, { at: 0 }), Object.assign({}, b, { at: 0 }))) return "";
    return "ask";
  }

  /*
   * The bank's own balance against the app's, as of the time of the bank's last
   * message. msgs: [{ balance, date, time }] of one account's messages; book:
   * what the app says now; waiting: messages of that account not dealt with yet.
   * more (optional): { data, built, acct, month, at: rowId -> "date time" of
   * the bank message a row came from }. What is dated or typed after the
   * message is left out and reported in since, never called a difference. The
   * card's budget line that has not been sent yet is not counted as paid.
   */
  function bankCheck(msgs, book, waiting, more) {
    function at(date, time) { return date + " " + (time ? String(time).padStart(5, "0") : "00:00"); }
    var last = msgs.slice().sort(function (a, b) { return at(a.date, a.time) < at(b.date, b.time) ? -1 : at(a.date, a.time) > at(b.date, b.time) ? 1 : 0; }).pop();
    if (!last) return null;
    var planned = 0;
    var later = []; /* { amount: what it did to the account, maybe: the bank may already know it } */
    if (more && more.built && more.built.byMonth[more.month]) {
      var data = more.data;
      var ix = more.built.index;
      var id = more.acct;
      var when = at(last.date, last.time);
      var settings = ix.settings;
      var months = {};
      (data.months || []).forEach(function (m) { months[m.id] = m; });
      /* a row's time: the bank message it came from, else the day it is dated and, that same day, when it was typed (Riyadh) */
      var after = function (rowId, date, ts, correction) {
        var said = more.at && more.at[rowId];
        if (said) {
          if (said.slice(0, 10) === last.date ? said.length > 10 && said > when : said > when) later.push({ row: rowId, maybe: false });
          else return null;
        } else {
          if (date < last.date) return null;
          var typed = Date.parse(ts || "");
          var stamp = isNaN(typed) ? "9999" : new Date(typed + 3 * 3600000).toISOString().slice(0, 16).replace("T", " ");
          if (date === last.date && stamp <= when) return null;
          later.push({ row: rowId, maybe: correction || date === last.date });
        }
        return later[later.length - 1];
      };
      var count = function (amount, rowId, date, ts, correction) {
        if (!amount || monthOf(date) > more.month) return;
        var x = after(rowId, date, ts, correction);
        if (x) x.amount = amount;
      };
      var acctOf = function (acct, envRef) {
        if (acct && ix.acct[acct]) return acct;
        var e = findEnv(ix, envRef) || ix.env[ix.remaining];
        return e ? homeOf(ix, e.id) : null;
      };
      (data.payments || []).forEach(function (p) {
        if (p.del) return;
        var mine = p.kind === "opening" ? p.acct === id : acctOf(p.acct, p.env) === id;
        if (mine) count(-num(p.amount), p.id, dateOf(p), p.ts, p.kind === "adjust");
      });
      (data.moves || []).forEach(function (m) {
        if (m.del) return;
        var from = m.from_acct || (m.from_env ? homeOf(ix, m.from_env) : null);
        var to = m.to_acct || (m.to_env ? homeOf(ix, m.to_env) : null);
        if (from !== to && (from === id || to === id)) count(to === id ? num(m.amount) : -num(m.amount), m.id, dateOf(m), m.ts, false);
      });
      (data.reserve_moves || []).forEach(function (m) {
        if (!m.del && m.acct === id) count(m.dir === "out" ? num(m.amount) : -num(m.amount), m.id, dateOf(m), m.ts, false);
      });
      /* the card's own line lands in the books when the month opens, before anything is sent */
      var card = more.built.card;
      var line = card && card.acct === id ? cardLine(data, more.built, more.built.current) : 0;
      planned = line;
      /* payday money of a month opened after the message */
      Object.keys(months).forEach(function (m) {
        var mo = more.built.byMonth[m];
        var opened = Date.parse(months[m].opened || "");
        if (!mo || m > more.month || isNaN(opened) || !mo.acct[id]) return;
        var amount = r2(num(mo.acct[id].funding) - (m === more.built.current ? line : 0));
        if (amount && new Date(opened + 3 * 3600000).toISOString().slice(0, 16).replace("T", " ") > when) later.push({ amount: amount, maybe: false });
      });
      later = later.filter(function (x) { return x.amount; });
    }
    var since = r2(later.reduce(function (s, x) { return s + x.amount; }, 0));
    var app = r2(num(book) - planned - since);
    var diff = r2(app - last.balance);
    function result(state, counted, unsent) {
      return { bank: last.balance, date: last.date, app: app, diff: state === "matches" ? 0 : diff, since: counted, planned: unsent, state: state };
    }
    if (diff === 0) return result("matches", since, planned);
    if (r2(num(book) - last.balance) === 0) return result("matches", 0, 0);
    /* a correction, a typed entry of that same day or the card's line may already be in the bank's figure */
    var maybe = later.filter(function (x) { return x.maybe; });
    if (planned) maybe.push({ amount: planned, line: true });
    maybe = maybe.slice(-12);
    for (var bits = 1; bits < 1 << maybe.length; bits++) {
      var add = 0;
      var lineIn = false;
      for (var i = 0; i < maybe.length; i++) {
        if (!(bits & (1 << i))) continue;
        add += maybe[i].amount;
        if (maybe[i].line) lineIn = true;
      }
      if (r2(app + add - last.balance) === 0) return result("matches", r2(since - add + (lineIn ? planned : 0)), lineIn ? 0 : planned);
    }
    return result(waiting ? "waiting" : "differs", since, planned);
  }

  /* what an envelope has left and has spent, the card side included */
  function leftOf(o) {
    return o.visa ? o.total : o.left;
  }

  function spentOf(o) {
    return o.visa ? r2(o.spent + o.visa.charged) : o.spent;
  }

  var Calc = {
    VISA_FROM: VISA_FROM,
    visaCard: visaCard,
    visaOn: visaOn,
    advanceOf: advanceOf,
    room: room,
    advanceCheck: advanceCheck,
    roomOwing: roomOwing,
    closeAmount: closeAmount,
    paidItems: paidItems,
    shareable: shareable,
    shareRow: shareRow,
    shareOf: shareOf,
    visParts: visParts,
    cardCharge: cardCharge,
    visaOwed: visaOwed,
    cardLine: cardLine,
    paydayOwn: paydayOwn,
    stillBefore: stillBefore,
    shareCash: shareCash,
    accountShort: accountShort,
    cardOwes: cardOwes,
    visaList: visaList,
    visaClosing: visaClosing,
    visaAhead: visaAhead,
    visaPayday: visaPayday,
    paydayCover: paydayCover,
    skippedList: skippedList,
    typedFor: typedFor,
    isSameMoney: isSameMoney,
    pickSame: pickSame,
    moneyRows: moneyRows,
    lateMove: lateMove,
    settleDate: settleDate,
    visaSendMoves: visaSendMoves,
    visaPayMoves: visaPayMoves,
    parked: parked,
    leftOf: leftOf,
    spentOf: spentOf,
    KINDS: KINDS,
    ymd: ymd,
    monthOf: monthOf,
    addMonths: addMonths,
    range: range,
    dueDate: dueDate,
    billDate: billDate,
    monthLabel: monthLabel,
    dayLabel: dayLabel,
    daysBetween: daysBetween,
    num: num,
    r2: r2,
    money: money,
    index: index,
    findEnv: findEnv,
    homeOf: homeOf,
    dateOf: dateOf,
    spread: spread,
    build: build,
    planFor: planFor,
    billId: billId,
    duePosts: duePosts,
    expectedList: expectedList,
    postsItself: postsItself,
    CONFIRM_FROM: CONFIRM_FROM,
    movedBefore: movedBefore,
    nearMove: nearMove,
    sameTransfer: sameTransfer,
    paydayTransfer: paydayTransfer,
    onePair: onePair,
    bankCheck: bankCheck,
    subDate: subDate,
    subId: subId,
    subAcct: subAcct,
    subsByEnv: subsByEnv,
    subsMonthly: subsMonthly,
    transferSheet: transferSheet,
    purchasePlan: purchasePlan,
    purchaseSummary: purchaseSummary,
    itemType: itemType,
    forecast: forecast,
    cardOwed: cardOwed,
    lastCut: lastCut,
    nextMonthStart: nextMonthStart,
    datedCharges: datedCharges,
    outlook: outlook,
    dailyEnvs: dailyEnvs,
    monthsBetween: monthsBetween,
    endDates: endDates,
    sweepPlan: sweepPlan,
    addDay: addDay,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(typeof window !== "undefined" ? window : this);
