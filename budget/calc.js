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
   *         reserves, reserve_moves, settings }   (rows as the hub gives them)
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
          var left = r2(carry + share - used);
          /* a bill paid by card beyond its share: its own account money stays for the card, listed next payday */
          var kept = 0;
          if (e.kind === "bill" && left < 0) kept = r2(Math.max(0, Math.min(-left, o.left - Math.max(0, held))));
          left = r2(left + kept);
          visaLeft[e.id] = left;
          visaHeld[e.id] = r2(held + kept);
          visaKept[e.id] = kept;
          if (!share && !carry && !used && !moved && !held) return;
          o.visa = { share: share, carry: carry, charged: used, moved: moved, unsent: unsent, left: left, held: Math.max(0, held), kept: kept, early: Math.max(0, -held), cash: r2(o.left - Math.max(0, held) - kept) };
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
    });

    return {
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

  function duePosts(data, today, existing) {
    var ix = index(data);
    var start = ix.settings.start_month || "";
    var out = [];
    var subs = subsByEnv(data);
    var card = visaCard(ix);
    (data.months || []).forEach(function (mrow) {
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
          if (existing(billId(month, e.id))) return;
          /* a charge he sorted or typed before the subscription posted stands for it: one charge, one subscription */
          var stands = {};
          if (month >= VISA_FROM) {
            (data.payments || []).forEach(function (p) {
              if (p.del || (p.source !== "sms" && p.source !== "app") || monthOf(dateOf(p)) !== month) return;
              var pe = findEnv(ix, p.env);
              if (!(pe && pe.id === e.id) && !visParts(p.vis, num(p.amount)).some(function (x) { return x.env === e.id; })) return;
              var said = (String(p.note || "") + " " + String(p.label || "")).toLowerCase();
              var best = subs[e.id]
                .filter(function (s) {
                  if (stands[s.id] || existing(subId(month, s.id))) return false;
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
            if (existing(sid)) return;
            out.push({ id: sid, date: sd, env: e.id, acct: own || postAcct(e.id, subsMonthly(subs[e.id]).monthly), amount: num(sub.amount), label: "Subscription", note: sub.name || "", kind: "spend", source: "auto", sub: sub.id });
          });
          return;
        }
        if (e.kind !== "bill") return;
        var amount = num(b[e.id]);
        if (!amount) return;
        var date = billDate(month, e);
        if (!date || date > today) return;
        var id = billId(month, e.id);
        if (existing(id)) return;
        /* only a payment that is this bill counts: labelled Bill, kind bill, or within 1 of the budget */
        var paid = (data.payments || []).some(function (p) {
          if (p.del || p.kind === "opening") return false;
          /* a card charge sorted to this bill is the bill */
          if (card && visaOn(data, month) && monthOf(dateOf(p)) === month && visParts(p.vis, num(p.amount)).some(function (x) { return x.env === e.id; })) return true;
          var pe = findEnv(ix, p.env);
          if (!pe || pe.id !== e.id || monthOf(dateOf(p)) !== month) return false;
          return p.label === "Bill" || p.kind === "bill" || Math.abs(num(p.amount) - amount) <= 1;
        });
        if (paid) return;
        out.push({ id: id, date: date, env: e.id, acct: postAcct(e.id, amount), amount: amount, label: "Bill", note: "", kind: "bill", source: "auto" });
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
    ix.accts.forEach(function (a) {
      if (a.type !== "credit" || a.active === "no") return;
      var limit = num(a.limit);
      var day = num(a.statement_day) || num(ix.settings.card_statement_day) || 24;
      var envs = ix.envs.filter(function (e) {
        return e.home_acct === a.id && e.kind === "fund";
      });
      var envLeft = envs.reduce(function (s, e) {
        return s + (mo.env[e.id] ? mo.env[e.id].left : 0);
      }, 0);
      var ao = mo.acct[a.id] || { left: 0 };
      var owedEnv = envs.length ? limit - envLeft : 0;
      var owedAcct = limit - ao.left;
      var owedNow = Math.max(0, r2(Math.max(owedEnv, owedAcct)));
      var cut = lastCut(today, day);
      var byDay = (built.spentBy && built.spentBy.acct[a.id]) || {};
      var after = Math.max(0, r2(daySum(byDay, addDay(cut, 1), null)));
      var open = Math.min(owedNow, after);
      out.push({
        acct: a.id,
        name: a.name,
        limit: limit,
        statementDay: day,
        lastCut: cut,
        nextCut: nextCut(today, day),
        env: envs.map(function (e) { return e.id; }),
        available: r2(limit - owedNow),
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

  /**
   * "Next month starts at -X": what you will already owe when the next month
   * opens. The realistic figure is the overspend at the daily cap plus what
   * lands on the card statement; the pace figure uses today's daily pace.
   * data (optional) adds one-off purchases marked "on card" that fall due
   * before the month ends, and next month's variable total.
   */
  function nextMonthStart(built, month, today, data) {
    var fc = forecast(built, month, today);
    var cards = cardOwed(built, month, today);
    var r = range(month);
    var card = 0;
    var cardClosed = 0;
    cards.forEach(function (c) {
      card += c.open;
      cardClosed += c.closed;
    });
    var mo = built.byMonth[month];
    if (mo && card > 0) {
      var sorted = 0;
      Object.keys(mo.env).forEach(function (id) {
        if (mo.env[id].visa) sorted += mo.env[id].visa.charged;
      });
      card = Math.max(0, r2(card - sorted));
    }
    var planned = 0;
    var plannedItems = [];
    ((data && data.purchases) || []).forEach(function (p) {
      if (p.del || p.status === "bought" || p.on_card !== "yes") return;
      if (itemType(p) !== "oneoff") return;
      if (p.by && p.by > r.end) return;
      planned += num(p.price);
      plannedItems.push(p);
    });
    card = r2(card + planned);
    var atCap = r2(fc.overflowCap - card - cardClosed);
    var atPace = r2(fc.overflowPace - card - cardClosed);
    var out = {
      overflowCap: fc.overflowCap,
      overflowPace: fc.overflowPace,
      card: card,
      cardClosed: r2(cardClosed),
      cardPlanned: r2(planned),
      plannedItems: plannedItems,
      cards: cards,
      startsAtCap: atCap,
      startsAtPace: atPace,
      nextVariable: null,
      nextVariableAfterCap: null,
      nextVariableAfterPace: null,
      reducePct: null,
    };
    if (data) {
      var plan = planFor(data, addMonths(month, 1));
      var ix = built.index;
      var tot = 0;
      ix.envs.forEach(function (e) {
        if (e.kind === "spending" && e.active !== "no") tot += num(plan.budgets[e.id]);
      });
      out.nextVariable = r2(tot);
      out.nextVariableAfterCap = r2(tot + atCap);
      out.nextVariableAfterPace = r2(tot + atPace);
      out.reducePct = tot > 0 ? Math.round((-atCap / tot) * 100) : null;
    }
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
    var instalments = (data.purchases || [])
      .filter(function (p) {
        return !p.del && p.status !== "bought" && itemType(p) === "instalment";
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

  /**
   * End of month tidy-up: money that spending envelopes will not need moves
   * to the ones that will run short, and what is left over goes to Remaining.
   * Never touches funds, bills, an envelope called Car, or one marked no_sweep.
   * Spare and short use the realistic end figure: at the daily cap if the
   * envelope has one, otherwise at its own pace.
   */
  function sweepPlan(built, month, today) {
    var fc = forecast(built, month, today);
    var ix = built.index;
    var spare = [];
    var short = [];
    fc.items.forEach(function (it) {
      var e = ix.env[it.env];
      var end = it.hasCap ? it.atCap : it.atPace;
      if (end < -0.005) short.push({ env: it.env, name: it.name, need: r2(-end) });
      else {
        var skip = e.no_sweep === "yes" || /\bcar\b/i.test(e.name || "") || /^car/i.test(e.id || "");
        /* an unspent Visa share is room on the card, not money that can be moved */
        var give = Math.floor(it.cash === null ? end : Math.min(end, it.cash));
        if (!skip && give >= 1) spare.push({ env: it.env, name: it.name, spare: give });
      }
    });
    spare.sort(function (a, b) { return b.spare - a.spare; });
    short.sort(function (a, b) { return b.need - a.need; });
    var moves = [];
    var pool = spare.map(function (s) { return { env: s.env, name: s.name, left: s.spare }; });
    short.forEach(function (sh) {
      var need = sh.need;
      pool.forEach(function (p) {
        if (need < 0.005 || p.left < 1) return;
        var amt = Math.min(p.left, Math.ceil(need));
        amt = Math.min(amt, p.left);
        moves.push({ from: p.env, fromName: p.name, to: sh.env, toName: sh.name, amount: amt, kind: "cover" });
        p.left -= amt;
        need = r2(need - amt);
      });
      sh.covered = r2(sh.need - need);
    });
    var rem = ix.remaining ? ix.env[ix.remaining] : null;
    if (rem) {
      pool.forEach(function (p) {
        if (p.left >= 1) moves.push({ from: p.env, fromName: p.name, to: rem.id, toName: rem.name, amount: p.left, kind: "sweep" });
      });
    }
    return { spare: spare, short: short, moves: moves, daysLeft: fc.daysLeft };
  }

  /* what is owed on the card now, by the books */
  function visaOwed(built, month) {
    var c = built.card;
    var mo = built.byMonth[month];
    if (!c || !mo) return 0;
    var avail = Math.min(mo.env[c.env] ? mo.env[c.env].left : c.limit, mo.acct[c.acct] ? mo.acct[c.acct].left : c.limit);
    return Math.max(0, r2(c.limit - avail));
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
    /* when the card owes less than the list: what was really overspent goes first, then the rest in order */
    var room = out.owed;
    function give(x, up) {
      var add = r2(Math.max(0, Math.min(up - x.amount, room)));
      x.amount = r2(x.amount + add);
      room = r2(room - add);
    }
    list.forEach(function (x) { give(x, x.over); });
    /* then bills: their money is for a charge already made or coming by itself */
    list.forEach(function (x) { if (ix.env[x.env].kind === "bill") give(x, x.want); });
    /* then what was left over from last month, then this month's */
    list.forEach(function (x) { give(x, r2(x.over + x.unsent)); });
    list.forEach(function (x) { give(x, x.want); });
    var wanted = 0;
    list.forEach(function (x) {
      wanted = r2(wanted + x.want);
      out.total = r2(out.total + x.amount);
      out.rows.push({ env: x.env, want: x.want, amount: x.amount, over: x.over, unsent: Math.max(0, r2(Math.min(x.unsent, x.amount - x.over))), from: sourcesOf(data, ix, month, x.env, x.budget, x.amount) });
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
    var items = [];
    function item(env, kind, from, amount) {
      var left = amount;
      var was = there[env];
      if (was && was.acct === from && from === pay && was.amount > 0.004) {
        var p = r2(Math.min(left, was.amount));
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
    var rent = null;
    if (opt.rentEnv && ix.env[opt.rentEnv]) {
      var sent = (data.moves || []).reduce(function (s, m) {
        return !m.del && m.from_env === opt.rentEnv && m.to_env === card.env && String(m.id).indexOf("vp") !== 0 && monthOf(dateOf(m)) === month ? r2(s + num(m.amount)) : s;
      }, 0);
      rent = { env: opt.rentEnv, amount: Math.max(0, r2((budget[opt.rentEnv] || 0) - sent)) };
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
      send: pay === salaryAcct ? 0 : total(function (x) { return x.source === "salary"; }),
      total: total(function () { return true; }),
      unsent: wants.reduce(function (s, w) { return r2(s + w.unsent); }, 0),
      before: before,
      beforeEnvs: beforeEnvs,
    };
  }

  function moveId(step, month, parts) {
    return (step + "-" + month + "-" + parts.join("-")).slice(0, 64);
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
        return { id: moveId("vp1", month, [x.env, x.from, x.source]), from_env: x.env, from_acct: x.from, to_env: x.env, to_acct: plan.payAcct, amount: x.amount, note: "Visa payday", vshare: "park", del: "" };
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
      var sent = direct || x.source === "there" || live[moveId("vp1", month, [x.env, x.from, x.source])];
      if (!sent) return;
      var k = x.env + "|" + x.from;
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
    var rank = { visa: 0, share: 1, rent: 2 };
    var room = r2(visaOwed(built, month) + lineWaiting);
    var out = [];
    order
      .map(function (k) { return ready[k]; })
      .sort(function (a, b) { return rank[a.kind] - rank[b.kind]; })
      .forEach(function (x) {
        var from = direct ? x.from : plan.payAcct;
        /* what was since paid from the Visa list is not paid again: only the money still waiting goes */
        var k = x.env + "|" + from;
        var still = direct ? r2(x.amount - (byList[k] || 0)) : (waiting[x.env] && waiting[x.env].acct === from ? waiting[x.env].amount : 0);
        var amount = r2(Math.min(x.amount, room, Math.max(0, still)));
        if (amount < 0.005) return;
        room = r2(room - amount);
        if (x.kind === "visa" && from === plan.cardAcct) return;
        out.push({ id: moveId("vp2", month, [x.env, x.from]), from_env: x.env, from_acct: from, to_env: plan.cardEnv, to_acct: plan.cardAcct, amount: amount, note: "Visa payday", vshare: x.kind === "share" ? "yes" : "", del: "" });
      });
    return out;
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
    var amount = r2(visaOwed(built, month) - newer);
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
    var spend = Math.max(0, r2(visaOwed(built, month) - unpaid));
    var shares = 0;
    var unsorted = 0;
    Object.keys(mo ? mo.env : {}).forEach(function (id) {
      var v = mo.env[id].visa;
      if (v) shares += Math.max(0, Math.min(v.charged, v.share + Math.max(0, v.carry) + v.kept));
    });
    built.unsorted.forEach(function (u) {
      if (u.month === month && u.amount > 0) unsorted += u.amount;
    });
    var cover = unpaid ? unpaid - visaList(data, built, month).total : spend - shares - unsorted;
    return { unpaid: unpaid, cover: Math.max(0, r2(cover)), next: r2(Math.min(spend, shares)) };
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
    shareable: shareable,
    shareRow: shareRow,
    shareOf: shareOf,
    visParts: visParts,
    cardCharge: cardCharge,
    visaOwed: visaOwed,
    visaList: visaList,
    visaClosing: visaClosing,
    visaAhead: visaAhead,
    visaPayday: visaPayday,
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
    monthsBetween: monthsBetween,
    endDates: endDates,
    sweepPlan: sweepPlan,
    addDay: addDay,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Calc;
  else root.Calc = Calc;
})(typeof window !== "undefined" ? window : this);
