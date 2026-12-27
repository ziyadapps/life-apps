/*
 * Budget v2: the screens.
 *
 * Every screen reads the same model from calc.js, so a figure is the same
 * wherever it appears. Screens are plain functions that draw into <main>;
 * the address bar holds which one is showing (#/, #/env/rent, #/payday ...).
 */
(function () {
  "use strict";

  var h = Kit.h;
  var TABLES = [
    "envelopes", "accounts", "splits", "months", "budgets", "payments",
    "moves", "reconciles", "reserves", "reserve_moves", "planned", "labels", "settings",
    "subs", "sms", "memory", "purchases", "vshares", "advances",
  ];
  var GROUPS = ["Living", "Bills", "Committed", "Funds"];
  var KIND_NAMES = { spending: "Spending", bill: "Bill", fund: "Fund", remaining: "Remaining" };

  var S = { hub: null, data: null, model: null, main: null, syncedOnce: false };

  /* ---------------------------------------------------------------- */
  /*  data                                                             */
  /* ---------------------------------------------------------------- */

  function today() {
    return Calc.ymd(new Date());
  }

  function refresh() {
    var d = {};
    TABLES.forEach(function (t) {
      d[t] = S.hub.all(t);
    });
    S.data = d;
    S.model = Calc.build(d, today());
    /* the look ahead, worked out once per change so every screen shows the same figures */
    var M = S.model.current;
    S.fc = Calc.forecast(S.model, M, today());
    S.cards = Calc.cardOwed(S.model, M, today());
    S.next = Calc.nextMonthStart(S.model, M, today(), d, function (id) { return S.hub.raw("payments", id); });
    S.look = S.next.outlook;
    var raw = function (id) { return S.hub.raw("payments", id); };
    /* due by today and not confirmed; and everything still waiting up to the end of the cycle, for matching messages */
    S.expected = Calc.expectedList(d, today(), raw);
    S.coming = Calc.expectedList(d, Calc.range(M).end, raw);
    S.daily = Calc.dailyEnvs(d, S.model, M);
  }

  function fcOf(envId) {
    return ((S.fc && S.fc.items) || []).filter(function (i) { return i.env === envId; })[0] || null;
  }

  function cardOf(envId) {
    return (S.cards || []).filter(function (c) { return c.env.indexOf(envId) >= 0; })[0] || null;
  }

  function money(n) {
    return Calc.money(n);
  }

  /* pace means nothing in the first week of a cycle */
  function paceShown() {
    return !!S.fc && S.fc.elapsed > 7;
  }

  function shortOf(envId) {
    return ((S.look && S.look.short) || []).filter(function (s) { return s.env === envId; })[0] || null;
  }

  /* "Short 120.00 by 22 Jan" */
  function shortText(s) {
    return "Short " + money(s.amount) + (s.by ? " by " + Calc.dayLabel(s.by) : "");
  }

  /* the card account, whatever its type, and the month's card figures */
  function cardAcctId() {
    return S.model.card ? S.model.card.acct : null;
  }

  function cardFigures(id) {
    return (S.cards || []).filter(function (c) { return c.acct === id; })[0] || null;
  }

  /* where the money of a short envelope gets fixed */
  function coverHref(s) {
    return "#/move?to=" + s.env + "&amount=" + s.amount.toFixed(2);
  }

  function env(id) {
    return S.model.index.env[id] || null;
  }

  function envName(id) {
    var e = Calc.findEnv(S.model.index, id);
    return e ? e.name : id || "No envelope";
  }

  function acctName(id) {
    var a = S.model.index.acct[id];
    return a ? a.name : id || "No account";
  }

  function monthRow(m) {
    return S.data.months.filter(function (r) {
      return r.id === m;
    })[0];
  }

  function statusOf(m) {
    var r = monthRow(m);
    return r ? r.status : "none";
  }

  function setting(k) {
    return S.model.index.settings[k];
  }

  function hasBooks() {
    return S.data.envelopes.length > 0;
  }

  function budgetsOf(m) {
    var out = {};
    S.data.budgets.forEach(function (b) {
      if (b.month === m) out[b.env] = Calc.num(b.amount);
    });
    return out;
  }

  function paymentsIn(m, filter) {
    return S.data.payments
      .filter(function (p) {
        return Calc.monthOf(Calc.dateOf(p)) === m && (!filter || filter(p));
      })
      .sort(function (a, b) {
        var da = Calc.dateOf(a);
        var db = Calc.dateOf(b);
        return da < db ? 1 : da > db ? -1 : String(b.ts || "~") < String(a.ts || "~") ? -1 : 1;
      });
  }

  function envOfPayment(p) {
    var e = Calc.findEnv(S.model.index, p.env);
    return e ? e.id : p.env;
  }

  function activeEnvs() {
    return S.model.index.envs.filter(function (e) {
      return e.active !== "no";
    });
  }

  /**
   * One-time tidy for books brought in before bills could be due "on payday":
   * a bill due on the 25th (the old payday) becomes a payday bill, so it
   * follows the new payday. Marked done in settings, so it runs once.
   */
  function upgradePaydayBills() {
    if (setting("payday_bills") === "done" || S.upgraded) return;
    S.upgraded = true;
    var items = activeEnvs()
      .filter(function (e) {
        return e.kind === "bill" && Calc.num(e.due_day) === 25 && e.on_payday !== "yes";
      })
      .map(function (e) {
        return { table: "envelopes", row: { id: e.id, on_payday: "yes", due_day: null } };
      });
    items.push({ table: "settings", row: { id: "payday_bills", value: "done" } });
    S.hub.putMany(items);
  }

  /** Bills whose due day has come post themselves, once this device has caught up. */
  function postDueBills() {
    if (!S.syncedOnce || !hasBooks()) return;
    if (setting("payday_bills") !== "done") return upgradePaydayBills();
    var posts = Calc.duePosts(S.data, today(), function (id) {
      return S.hub.raw("payments", id);
    });
    if (posts.length) {
      S.hub.putMany(
        posts.map(function (p) {
          return { table: "payments", row: p };
        })
      );
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Visa shares                                                      */
  /* ---------------------------------------------------------------- */

  /* from the first Visa cycle on; before it nothing about the Visa shows */
  function visaOpen() {
    return !!S.model.card && S.model.current >= Calc.VISA_FROM;
  }

  /* and once a share has been set */
  function visaLive() {
    return visaOpen() && Calc.visaOn(S.data, S.model.current);
  }

  /* a card charge or refund of a Visa cycle, else null */
  function chargeOf(p) {
    if (!S.model.card || !Calc.visaOn(S.data, Calc.monthOf(Calc.dateOf(p)))) return null;
    return Calc.cardCharge(S.model.index, S.model.card, p);
  }

  function partOf(c, envId) {
    return c.parts.reduce(function (s, x) { return x.env === envId ? Calc.r2(s + x.amount) : s; }, 0);
  }

  /* whether a payment belongs on an envelope's screen */
  function onEnv(p, id) {
    var c = chargeOf(p);
    if (!c) return envOfPayment(p) === id;
    return id === S.model.card.env || partOf(c, id) !== 0;
  }

  /* "already in the books" checks see the envelope a card charge was sorted to */
  function isFor(p, id) {
    var c = chargeOf(p);
    return c ? partOf(c, id) !== 0 : envOfPayment(p) === id;
  }

  function sameAmount(p, id, amount) {
    var c = chargeOf(p);
    return Math.abs(Calc.num(p.amount) - amount) < 0.01 || (!!c && Math.abs(partOf(c, id) - amount) < 0.01);
  }

  function shareEnvs() {
    return activeEnvs().filter(Calc.shareable).sort(function (a, b) { return (a.kind === "bill") - (b.kind === "bill"); });
  }

  /* a budget for the envelope this month, opened or still a plan */
  function monthBudget(envId) {
    var b = budgetsOf(S.model.current)[envId];
    return b !== undefined ? b : Calc.num(Calc.planFor(S.data, S.model.current).budgets[envId]);
  }

  function shareText(e) {
    var M = S.model.current;
    var r = Calc.shareRow(S.data, M, e.id);
    var v = Calc.shareOf(S.data, M, e.id, monthBudget(e.id));
    if (!v) return "None from the Visa";
    return (r.all === "yes" ? "All, " + money(v) : money(v) + " of " + money(monthBudget(e.id))) + (r.mode === "month" ? ", this cycle only" : "");
  }

  /* what a share change asks of the accounts now */
  function shareAdvice(envId) {
    var mo = S.model.byMonth[S.model.current];
    var v = mo && mo.env[envId] && mo.env[envId].visa;
    if (!v) return "";
    if (v.held > 0.005 && shortPayday(S.model.current) && !paidShort(S.model.current)) return "Its share goes to the card on the payday screen.";
    if (v.early > 0.005) return money(v.early) + " is already on the card, so it is not in the account. For cash now, add real money; otherwise keep it back next payday.";
    if (v.held > 0.005) {
      return Calc.visaOwed(S.model, S.model.current) > 0.005
        ? "Move " + money(v.held) + " to the Visa from its account."
        : money(v.held) + " stays in its account for the Visa until the card owes it.";
    }
    return "";
  }

  /* what puts back exactly what was there. get: table, id -> the stored row, deleted or not */
  function reverseOf(writes, get) {
    return writes.map(function (w) {
      var old = get(w.table, w.row.id);
      /* a row this write creates is taken back by marking it undone */
      if (!old) return { table: w.table, row: { id: w.row.id, del: new Date().toISOString(), undone: "yes" } };
      var row = { id: w.row.id };
      /* how it had been deleted comes back too */
      Object.keys(w.row).concat(["del", "skipped", "undone"].filter(function (k) { return old[k]; })).forEach(function (k) { row[k] = old[k] === undefined || old[k] === null ? "" : old[k]; });
      return { table: w.table, row: row };
    });
  }

  function stored(table, id) {
    return S.hub.raw(table, id);
  }

  /* a message's card was answered: kept on the message too, so Recent can undo it later */
  /* a card left waiting while its month closed is logged today: a closed month is never written to */
  function openDate(date) {
    return statusOf(Calc.monthOf(date)) === "closed" ? today() : date;
  }

  function settleSms(r, writes, said) {
    var mine = writes.filter(function (w) { return w.table === "sms" && w.row.id === r.id; })[0];
    if (mine) mine.row.back = JSON.stringify(reverseOf(writes.filter(function (w) { return w !== mine; }), stored));
    doWithUndo(writes, said);
  }

  /* writes, then offers to put back exactly what was there, for a few seconds */
  var undoTimer = null;
  function hideUndo() {
    var el = document.getElementById("undo");
    if (el) el.remove();
    clearTimeout(undoTimer);
  }

  function doWithUndo(writes, said) {
    var prev = reverseOf(writes, stored);
    S.hub.putMany(writes);
    hideUndo();
    var bar = h("div", { id: "undo", class: "undo", role: "status" }, h("span", null, said),
      h("button", { type: "button", class: "btn btn-quiet", onclick: function () {
        hideUndo();
        S.hub.putMany(prev);
        redraw();
      } }, "Undo"));
    document.body.appendChild(bar);
    undoTimer = setTimeout(hideUndo, 7000);
  }

  /* vis says which envelopes a charge is for; the payment itself stays on the card */
  function sortCharge(p, vis, said) {
    doWithUndo([{ table: "payments", row: { id: p.id, env: S.model.card.env, acct: S.model.card.acct, vis: vis } }], said);
  }

  /* something already in the books (a posted bill, a fill-up, a trip, a hand entry, a bought item) that may be this very charge */
  function selfPosted(p, amount, envId) {
    var month = Calc.monthOf(Calc.dateOf(p));
    var amt = amount === undefined ? Calc.num(p.amount) : amount;
    var shop = Sms.bare(p.note);
    var taken = {};
    S.data.sms.forEach(function (r) { if (r.ref) taken[r.ref] = 1; });
    return S.data.payments.filter(function (x) {
      if (["auto", "car", "household", "app", "plan"].indexOf(x.source) < 0 || x.id === p.id || taken[x.id] || x.kind === "opening" || Calc.monthOf(Calc.dateOf(x)) !== month) return false;
      if (envOfPayment(x) === S.model.card.env && !x.vis) return false;
      /* only a posted bill may differ a little; anything else has to be the same amount within two days */
      if (x.source === "car") {
        var fuel = carEnv("fuel");
        var station = !!fuel && (envId === fuel.id || Sms.stationLike(stationCtx(), p.note, fuel.id));
        return Calc.isSameMoney({ how: "car", out: true, amount: amt, date: Calc.dateOf(p), station: station },
          { type: "fill", out: true, amount: Calc.num(x.amount), date: Calc.dateOf(x) }) !== "no";
      }
      if (x.source !== "auto") return Math.abs(Calc.num(x.amount) - amt) < 0.01 && Math.abs(Calc.daysBetween(Calc.dateOf(x), Calc.dateOf(p))) <= 2;
      var sb = (S.data.subs || []).filter(function (u) { return u.id === x.sub; })[0];
      var words = sb ? Sms.bare(sb.merchant || sb.name) : "";
      return (words && shop && shop.indexOf(words) >= 0) || Math.abs(Calc.num(x.amount) - amt) <= Math.max(1, amt * 0.1);
    });
  }

  /*
   * The charge and what was already there are one payment: keep the entry
   * that was there, on the card. rest: parts of the charge nothing covers,
   * which stay on the charge itself.
   */
  function mergeInto(p, hits, rest) {
    var month = Calc.monthOf(Calc.dateOf(p));
    if (statusOf(month) === "closed") {
      Kit.toast(Calc.monthLabel(month) + " is closed, so nothing in it is changed. Reopen it from History to count these once.");
      return;
    }
    var writes = [];
    hits.forEach(function (t) {
      /* a fill-up follows its Car entry, so the bank's figure is kept on the charge and the entry tied to it */
      if (t.x.source === "car" && hits.length === 1 && !(rest || []).length && Math.abs(Calc.num(t.x.amount) - t.amount) > 0.004 && S.car) {
        var table = t.x.id.indexOf("car-fuel-") === 0 ? "fuel" : "services";
        writes.push({ table: "payments", row: { id: p.id, vis: envOfPayment(t.x) === S.model.card.env ? t.x.vis : t.x.env } });
        writes.push({ table: "payments", row: { id: t.x.id, del: new Date().toISOString() } });
        S.car.put(table, { id: t.x.id.replace(/^car-(fuel|svc)-/, ""), budget: "linked", budget_ref: p.id });
        return;
      }
      writes.push({ table: "payments", row: { id: t.x.id, amount: t.amount, acct: S.model.card.acct } });
    });
    if (writes.length && writes[0].row.id === p.id) return doWithUndo(writes, "Counted once");
    var sum = (rest || []).reduce(function (n, r) { return Calc.r2(n + r.amount); }, 0);
    if (sum) {
      writes.push({ table: "payments", row: { id: p.id, amount: sum, env: S.model.card.env, acct: S.model.card.acct, vis: rest.length === 1 ? rest[0].env : rest.map(function (r) { return r.env + ":" + r.amount; }).join("|") } });
    } else {
      writes.push({ table: "payments", row: { id: p.id, del: new Date().toISOString() } });
      S.data.sms.forEach(function (r) { if (r.ref === p.id) writes.push({ table: "sms", row: { id: r.id, status: "matched", ref: hits[0].x.id } }); });
    }
    doWithUndo(writes, "Counted once, as " + (hits[0].x.note || envName(hits[0].x.env)));
  }

  /* asked before anything is written; counting once is the first choice */
  function askSame(box, envId, x, merge, add) {
    var old = box.querySelector("#ask");
    if (old) old.remove();
    var ask = h("div", { id: "ask", class: "ask", role: "alert" },
      h("p", { class: "note" }, envName(envId) + " already has " + money(x.amount) + " on " + Calc.dayLabel(Calc.dateOf(x)) + (x.note ? " (" + x.note + ")" : "") + ". Same purchase?"),
      h("div", { class: "btn-row" },
        h("button", { type: "button", class: "btn btn-primary", "data-merge": x.id, onclick: merge }, "Yes, count it once"),
        h("button", { type: "button", class: "btn", "data-add": "yes", onclick: add }, "No, add this too")));
    box.insertBefore(ask, box.querySelector(".chips") || null);
    ask.scrollIntoView({ block: "nearest" });
  }

  /*
   * What he is recording by hand may already be in the books: a message, Car or a
   * tap got there first. The same rule as for messages, and here it only asks.
   */
  function loggedAlready(n) {
    var rows = Calc.moneyRows({ payments: S.data.payments, envs: S.model.index.envs, logged: true, acct: n.acct });
    /* a late bill is filed on its due date: the money moved on the day its message says */
    var paid = {};
    S.data.sms.forEach(function (m) { if (m.ref && m.date) paid[m.ref] = m.date; });
    rows.forEach(function (r) { if (paid[r.id]) r.date = paid[r.id]; });
    return Calc.pickSame(n, rows.filter(function (r) { return r.type !== "typed"; })).ask;
  }

  function redraw() {
    var y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }

  function chargeCard(p, after) {
    var c = chargeOf(p);
    var one = c.parts.length === 1 && !c.unsorted ? c.parts[0].env : "";
    var total = Calc.num(p.amount);
    var box = h("div", { class: "card-pad charge", "data-charge": p.id });
    box.appendChild(h("div", { class: "sms-head" },
      h("span", { class: "row-title" }, (p.note || p.label || (total < 0 ? "Refund" : "Card charge")) + ", " + Calc.dayLabel(Calc.dateOf(p))),
      h("span", { class: "amt" + (total < 0 ? " in" : "") }, money(Math.abs(total)))));
    if (total < 0) box.appendChild(h("p", { class: "note" }, "Money back on the card. Pick the envelope it belongs to."));
    var chips = h("div", { class: "chips", role: "group", "aria-label": "Envelope for this charge" });
    function chip(label, on, attrs, fn) {
      var a = { type: "button", class: "chip", "aria-pressed": on ? "true" : "false", onclick: fn };
      Object.keys(attrs).forEach(function (k) { a[k] = attrs[k]; });
      chips.appendChild(h("button", a, label));
    }
    var M = S.model.current;
    var order = usageOrder().filter(Calc.shareable);
    var shared = order.filter(function (e) { return Calc.shareOf(S.data, M, e.id, monthBudget(e.id)) > 0; });
    function envChip(e) {
      chip(e.name, one === e.id, { "data-env": e.id }, function () {
        function add() {
          sortCharge(p, e.id, money(Math.abs(total)) + " is " + e.name);
          after();
        }
        var twin = selfPosted(p, undefined, e.id).filter(function (x) { return isFor(x, e.id); })[0];
        if (!twin) return add();
        askSame(box, e.id, twin, function () { mergeInto(p, [{ x: twin, amount: total }]); after(); }, add);
      });
    }
    selfPosted(p).forEach(function (x) {
      chip("It is " + (x.note || envName(x.env)) + ", already " + (x.source === "auto" ? "posted" : "logged"), false, { "data-merge": x.id }, function () {
        mergeInto(p, [{ x: x, amount: total }]);
        after();
      });
    });
    /* envelopes with a share first, then the other spending ones; bills are folded below */
    var first = shared.concat(order.filter(function (e) { return e.kind === "spending" && shared.indexOf(e) < 0; }));
    first.forEach(envChip);
    chip("Not from an envelope", p.vis === "no", { "data-env": "no" }, function () {
      sortCharge(p, "no", "Left outside the envelopes");
      after();
    });
    box.appendChild(chips);
    var others = order.filter(function (e) { return first.indexOf(e) < 0; });
    if (others.length) {
      var top = chips;
      chips = h("div", { class: "chips", role: "group", "aria-label": "Bills" });
      others.forEach(envChip);
      box.appendChild(h("details", { class: "sms-raw", open: others.some(function (e) { return e.id === one; }) }, h("summary", null, "Bills"), chips));
      chips = top;
    }

    var splitOpts = [{ value: "", label: "Choose" }].concat(shareEnvs().map(function (e) { return { value: e.id, label: e.name }; }));
    var envA = select(splitOpts, c.parts[0] ? c.parts[0].env : "", { "aria-label": "First envelope" });
    var amtA = numberInput(c.parts.length > 1 ? Math.abs(c.parts[0].amount) : "", { "aria-label": "Amount for the first envelope", placeholder: "0.00" });
    var envB = select(splitOpts, c.parts[1] ? c.parts[1].env : "", { "aria-label": "Second envelope" });
    var msg = errorLine();
    box.appendChild(h("details", { class: "sms-raw" }, h("summary", null, "Split between two envelopes"),
      field("First envelope", envA), field("Amount for the first", amtA), field("The rest goes to", envB), msg,
      h("button", { class: "btn", type: "button", "data-split": "yes", onclick: function () {
        var n = readNumber(amtA);
        if (!envA.value || !envB.value || envA.value === envB.value) { msg.textContent = "Choose two different envelopes."; return; }
        if (n === null || isNaN(n) || n <= 0 || n >= Math.abs(total)) { msg.textContent = "Type an amount smaller than " + money(Math.abs(total)) + "."; return; }
        var parts = [{ env: envA.value, amount: n }, { env: envB.value, amount: Calc.r2(Math.abs(total) - n) }];
        function add() {
          sortCharge(p, parts[0].env + ":" + parts[0].amount + "|" + parts[1].env + ":" + parts[1].amount, "Split");
          after();
        }
        var hits = [];
        var rest = [];
        parts.forEach(function (part) {
          var x = selfPosted(p, part.amount).filter(function (y) { return isFor(y, part.env) && !hits.some(function (t) { return t.x.id === y.id; }); })[0];
          if (x) hits.push({ x: x, amount: part.amount, env: part.env });
          else rest.push(part);
        });
        if (!hits.length) return add();
        askSame(box, hits[0].env, hits[0].x, function () { mergeInto(p, hits, rest); after(); }, add);
      } }, "Save the split")));
    return box;
  }

  /* card charges waiting for an envelope, oldest first; the first is open, one tap sorts it */
  function unsortedSection() {
    var list = S.model.unsorted.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var sum = Calc.r2(list.reduce(function (s, x) { return s + x.amount; }, 0));
    var kids = h("div", { id: "unsorted" });
    if (!list.length) kids.appendChild(h("div", { class: "list" }, h("div", { class: "empty" }, "Every charge is sorted.")));
    list.forEach(function (x, i) {
      if (!i) { kids.appendChild(chargeCard(x.payment, redraw)); return; }
      if (i === 1) kids.appendChild(h("div", { class: "list", id: "unsorted-rest", style: "margin-top:8px" }));
      kids.lastChild.appendChild(h("a", { class: "row-link", href: "#/charge/" + x.payment.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, x.payment.note || x.payment.label || "Card charge"), h("span", { class: "row-sub" }, Calc.dayLabel(x.date))),
        amountText(Math.abs(x.amount), x.amount < 0 ? "in" : ""), chevron()));
    });
    return section("Not sorted" + (list.length ? " (" + list.length + "), " + money(sum) : ""), kids);
  }

  function shareMoves(m) {
    return S.data.moves.filter(function (x) { return x.vshare === "yes" && x.to_env === S.model.card.env && Calc.monthOf(Calc.dateOf(x)) === m; });
  }

  /* one tick is one real transfer: it records the move, unticking takes it back */
  function roomMoves(m) {
    return S.data.moves.filter(function (x) { return x.vshare === "room" && x.to_env === S.model.card.env && Calc.monthOf(Calc.dateOf(x)) === m; });
  }

  function recordShare(m, envId, acct, amount, isRoom) {
    var base = ((isRoom ? "vr-" : "vs-") + m + "-" + envId + "-" + acct).slice(0, 58);
    var n = 1;
    while (S.hub.raw("moves", base + "-" + n)) n++;
    var d = today();
    var row = { id: base + "-" + n, date: d, from_env: envId, from_acct: acct, to_env: S.model.card.env, to_acct: S.model.card.acct, amount: amount, note: isRoom ? "Room" : "Visa share", vshare: isRoom ? "room" : "yes" };
    var writes = [{ table: "moves", row: row }];
    /* a bank message about this transfer that is already waiting is this move */
    var sent = shareMoves(m).concat(roomMoves(m)).filter(function (x) { return x.from_acct === acct; }).reduce(function (s, x) { return Calc.r2(s + Calc.num(x.amount)); }, amount);
    var sms = S.data.sms.filter(function (r) {
      return r.status === "move" && r.to_acct === S.model.card.acct && (Math.abs(Calc.num(r.amount) - amount) < 0.01 || Math.abs(Calc.num(r.amount) - sent) < 0.01);
    })[0];
    if (sms) writes.push({ table: "sms", row: { id: sms.id, status: "move-ok", ref: row.id } });
    S.hub.putMany(writes);
  }

  /* ---------------------------------------------------------------- */
  /*  payday with shares: cash to each account, one amount to the card  */
  /* ---------------------------------------------------------------- */

  function movesOf(prefix) {
    return S.data.moves.filter(function (x) { return String(x.id).indexOf(prefix) === 0; });
  }

  function doneList(m) {
    return String((monthRow(m) || {}).transfers_done || "").split(",").filter(String);
  }

  /* the plan is fixed by the first tick, so what was already sent stays right */
  function frozenPlan(m) {
    if (!doneList(m).length && !movesOf("vp1-" + m + "-").length && !movesOf("vp2-" + m + "-").length) return null;
    try {
      return JSON.parse(setting("visa_plan_" + m) || "null");
    } catch (e) {
      return null;
    }
  }

  /* not for a payday already started the longer way */
  function shortPayday(m) {
    if (m !== S.model.current || statusOf(m) !== "open" || !visaLive()) return false;
    if (frozenPlan(m)) return true;
    return !doneList(m).length && !shareMoves(m).some(function (x) { return String(x.id).indexOf("vp") !== 0; });
  }

  /* between the two card ticks the amounts are fixed: lowering a budget in them would leave an account short */
  function lowerBlocked(m, envId, amount) {
    var plan = m === S.model.current && !movesOf("vp2-" + m + "-").length ? frozenPlan(m) : null;
    var budget = (S.data.budgets || []).filter(function (b) { return b.month === m && b.env === envId; })[0];
    if (!plan || !plan.items.some(function (x) { return x.env === envId; }) || !(amount < Calc.num(budget && budget.amount))) return "";
    return envName(envId) + " is part of a card payment you have not finished. Tick Pay the Visa on the payday screen, or untick everything there, then lower it.";
  }

  function paidShort(m) {
    return movesOf("vp2-" + m + "-").length > 0;
  }

  /* the account the card is paid from: chosen, else the first everyday account at the card's bank */
  function payAccount() {
    var accts = S.model.index.accts.filter(function (a) { return a.active !== "no" && a.id !== S.model.card.acct; });
    var chosen = setting("visa_pay_acct");
    if (accts.some(function (a) { return a.id === chosen; })) return chosen;
    var bank = (S.model.index.acct[S.model.card.acct] || {}).bank;
    var same = accts.filter(function (a) { return bank && a.bank === bank && (!a.type || a.type === "bank"); })[0];
    return same ? same.id : setting("salary_acct") || (accts[0] || {}).id;
  }

  function paydayPlan(m) {
    return frozenPlan(m) || Calc.visaPayday(S.data, S.model, m, { acct: payAccount(), rentEnv: setting("visa_extra_env") || "rent", rent: setting("visa_rent_" + m) === "yes" });
  }

  function freeze(plan) {
    if (!frozenPlan(plan.month)) S.hub.put("settings", { id: "visa_plan_" + plan.month, value: JSON.stringify(plan) });
  }

  /* a bank message about this transfer that is already waiting is this one */
  function closeMessage(acct, amount, ref) {
    var r = S.data.sms.filter(function (x) {
      var here = (x.status === "move" && x.to_acct === acct) || (x.status === "review" && x.reason === "money-in" && x.acct === acct);
      return here && Math.abs(Calc.num(x.moved || x.amount) - amount) < 0.01;
    })[0];
    if (r) S.hub.put("sms", { id: r.id, status: "move-ok", ref: ref });
  }

  function sumOf(list) {
    return list.reduce(function (s, x) { return Calc.r2(s + Calc.num(x.amount)); }, 0);
  }

  function shortAccounts(main, m, plan) {
    var done = doneList(m);
    var banks = {};
    plan.accounts.forEach(function (a) { (banks[a.bank] = banks[a.bank] || []).push(a); });
    Object.keys(banks).forEach(function (bank) {
      var list = h("div", { class: "list" });
      banks[bank].forEach(function (r) {
        var box = h("input", { type: "checkbox", class: "tick", "aria-label": "Sent to " + r.name, "data-name": "Cash for " + r.name, "data-acct": r.acct, checked: done.indexOf(r.acct) >= 0 });
        box.addEventListener("change", function () {
          freeze(plan);
          var now = doneList(m).filter(function (x) { return x !== r.acct; });
          if (box.checked) now.push(r.acct);
          S.hub.put("months", { id: m, transfers_done: now.join(",") });
          redraw();
        });
        list.appendChild(h("label", { class: "row" }, box, h("div", { class: "row-main" }, h("span", { class: "row-title" }, r.name)), amountText(r.amount)));
      });
      main.appendChild(section("Cash for envelopes: " + bank + ", " + money(sumOf(banks[bank])), list));
    });
  }

  function rentChoice(main, m, plan) {
    if (!plan.rent || !(plan.rent.amount > 0.005)) return;
    var started = !!frozenPlan(m);
    var rent = h("input", { type: "checkbox", id: "visa-rent", checked: setting("visa_rent_" + m) === "yes", disabled: started });
    rent.addEventListener("change", function () {
      S.hub.put("settings", { id: "visa_rent_" + m, value: rent.checked ? "yes" : "" });
      redraw();
    });
    main.appendChild(h("label", { class: "check-line" }, rent, h("span", null, "Also send this cycle's " + envName(plan.rent.env) + " to the card (" + money(plan.rent.amount) + ")")));
    if (started && !paidShort(m)) main.appendChild(h("p", { class: "note" }, "Untick everything to change this."));
  }

  function shortCard(main, m) {
    var plan = paydayPlan(m);
    var started = !!frozenPlan(m);
    var paid = movesOf("vp2-" + m + "-");
    var pay = plan.payAcct;
    var direct = pay === plan.salaryAcct;
    var box = h("div", { id: "visa-card" });
    /* paid straight from the salary account, the card's own line has no move but is part of the payment */
    var line = direct ? sumOf(plan.items.filter(function (x) { return x.kind === "visa"; })) : 0;
    var list = h("div", { class: "list" });

    /* what paying would record once everything has arrived: the same call that records it */
    var arrivals = (direct ? [] : Calc.visaSendMoves(plan, m, "salary")).concat(plan.own.reduce(function (all, o) { return all.concat(Calc.visaSendMoves(plan, m, o.acct)); }, []));
    var after = Object.assign({}, S.data, { moves: S.data.moves.filter(function (x) { return !arrivals.some(function (y) { return y.id === x.id; }); }).concat(arrivals.map(function (x) { return Object.assign({ date: today() }, x); })) });
    var preview = paid.length ? paid : Calc.visaPayMoves(after, Calc.build(after, today()), m, plan);
    var paying = preview.length ? Calc.r2(sumOf(preview) + line) : 0;

    function has(rows) {
      return rows.length > 0 && rows.every(function (r) { return S.data.moves.some(function (x) { return x.id === r.id; }); });
    }

    function row(label, sub, amount, checked, off, attrs, change) {
      var a = { type: "checkbox", class: "tick", "aria-label": label, checked: checked, disabled: off };
      Object.keys(attrs).forEach(function (k) { a[k] = attrs[k]; });
      var tick = h("input", a);
      tick.addEventListener("change", function () { change(tick.checked); redraw(); });
      list.appendChild(h("label", { class: "row" }, tick, h("div", { class: "row-main" }, h("span", { class: "row-title" }, label), sub ? h("span", { class: "row-sub" }, sub) : null), amountText(amount, checked ? "muted" : "")));
    }

    function sendRow(part, label, sub, amount, attrs) {
      var rows = Calc.visaSendMoves(plan, m, part);
      var checked = has(rows);
      row(label, sub, amount, checked, paid.length > 0, attrs, function (on) {
        if (!on) return rows.forEach(function (r) { S.hub.remove("moves", r.id); });
        freeze(plan);
        S.hub.putMany(rows.map(function (r) { return { table: "moves", row: Object.assign({ date: today() }, r) }; }));
        closeMessage(pay, amount, rows[0].id);
      });
      return checked;
    }

    var arrived = true;
    if (!direct && plan.send > 0) arrived = sendRow("salary", "Send card money to " + acctName(pay), "From " + acctName(plan.salaryAcct) + ", separate from the cash below", plan.send, { "data-step": "send" });
    plan.own.forEach(function (o) {
      if (!sendRow(o.acct, "From " + acctName(o.acct) + " to " + acctName(pay), "Money already in that account", o.amount, { "data-step": "own" })) arrived = false;
    });
    if (plan.total > 0.005) {
      row("Pay the Visa from " + acctName(pay), !arrived && !paid.length ? "After the money has arrived" : null, paying, paid.length > 0, !arrived || (!paid.length && paying < 0.005), { "data-step": "pay" }, function (on) {
        if (!on) return paid.forEach(function (r) { S.hub.remove("moves", r.id); });
        freeze(plan);
        var rows = Calc.visaPayMoves(S.data, S.model, m, plan);
        if (!rows.length) return;
        S.hub.putMany(rows.map(function (r) { return { table: "moves", row: Object.assign({ date: today() }, r) }; }));
        closeMessage(plan.cardAcct, Calc.r2(sumOf(rows) + line), rows[0].id);
      });
    }
    box.appendChild(list);

    /* last cycle's used room, on its own line, and said plainly when the rent is not ticked */
    if (plan.room > 0.005) {
      var rest = Calc.r2(plan.room - plan.roomRent);
      var rentName = plan.rent ? envName(plan.rent.env) : "";
      box.appendChild(h("p", { class: "note", id: "visa-room" }, "Includes " + money(plan.room) + " of last month's room, from " + (plan.roomRent > 0.005 ? rentName + (rest > 0.005 ? " (" + money(plan.roomRent) + ") and " + envName(S.model.index.remaining) + " (" + money(rest) + ")" : "") : envName(S.model.index.remaining)) + "."));
      if (plan.roomShort > 0.005) box.appendChild(h("p", { class: "note neg", id: "room-short" }, envName(S.model.index.remaining) + " is short by " + money(plan.roomShort) + " for this."));
      if (plan.rent && setting("visa_rent_" + m) !== "yes") box.appendChild(h("p", { class: "note neg", id: "room-rent-warn" }, "Room was used and " + rentName + " is not ticked." + (plan.roomRent > 0.005 ? " " + money(plan.roomRent) + " of " + rentName + " still goes to the card to pay it." : " The room is not paid from it.")));
    }

    /* by envelope, folded */
    if (plan.unsent > 0.005) box.appendChild(h("p", { class: "note" }, "Includes " + money(plan.unsent) + " not sent last month."));
    var names = {};
    var order = [];
    var stays = {};
    plan.items.forEach(function (x) {
      var label = x.kind === "visa" ? "Visa budget line" : x.kind === "room" ? "From the room" : envName(x.env);
      var key = x.kind === "room" ? "room" : x.env;
      if (!names[key]) { names[key] = { label: label, amount: 0 }; order.push(key); }
      names[key].amount = Calc.r2(names[key].amount + x.amount);
    });
    order.forEach(function (id) {
      if (direct && id === plan.cardEnv) return;
      var left = Calc.r2(names[id].amount - sumOf(preview.filter(function (p) { return id === "room" ? p.vshare === "room" : p.vshare !== "room" && p.from_env === id; })));
      if (left > 0.004) stays[id] = left;
    });
    var inside = h("div", { class: "list" });
    order.forEach(function (id) { inside.appendChild(kv(names[id].label, money(names[id].amount))); });
    if (order.length) box.appendChild(h("details", { class: "folded", id: "visa-breakdown" }, h("summary", null, "What is in it"), inside));

    var closing = paid.length ? Calc.visaClosing(S.data, S.model, m) : null;
    var cover = paid.length ? (closing && !closing.after ? closing.amount : 0) : Math.max(0, Calc.r2(Calc.cardOwes(S.model, m) - plan.total));
    if (!paid.length) box.appendChild(h("p", { class: "note", id: "card-owes" }, "The card owes " + money(Calc.cardOwes(S.model, m)) + "."));
    if (cover > 0.005) {
      box.appendChild(h("p", { class: "note", id: "still-cover" }, "The card needs " + money(cover) + " more. Send it, then record it below."));
      box.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, h("a", { class: "btn btn-wide", id: "visa-extra", href: "#/move?to_acct=" + plan.cardAcct + "&amount=" + cover }, "Add extra money to the card")));
    }
    var kept = Object.keys(stays);
    if (kept.length) {
      box.appendChild(h("p", { class: "note", id: "visa-stays" }, money(kept.reduce(function (n, id) { return Calc.r2(n + stays[id]); }, 0)) + " stays in " + acctName(pay) + ", the card does not owe it: " + kept.map(function (id) { return names[id].label + " " + money(stays[id]); }).join(", ") + "."));
    }
    var before = Calc.stillBefore(S.data, m, plan);
    if (before > 0.005) {
      box.appendChild(h("p", { class: "note", id: "visa-before" }, acctName(pay) + " already holds " + money(before) + " from before" + (plan.beforeEnvs.length ? " (" + plan.beforeEnvs.map(envName).join(", ") + ")" : "") + ". It is not part of this: leave it there."));
    }
    var note = closingNote(m);
    if (note) box.appendChild(note);

    var sel = select(acctOptions(false).filter(function (o) { return o.value !== plan.cardAcct; }), pay, { id: "visa-pay-acct" });
    sel.disabled = started;
    sel.setAttribute("data-saves", "1");
    sel.addEventListener("change", function () {
      S.hub.put("settings", { id: "visa_pay_acct", value: sel.value });
      redraw();
    });
    box.appendChild(field("Card paid from", sel));
    if (!paid.length) {
      var now = Calc.visaPayday(S.data, S.model, m, { acct: pay, rentEnv: setting("visa_extra_env") || "rent", rent: setting("visa_rent_" + m) === "yes" });
      if (started && Math.abs(now.total - plan.total) > 0.005) box.appendChild(h("p", { class: "note", id: "visa-changed" }, "Shares changed after your first tick. This keeps the first amounts: the difference shows on the Visa screen once paid."));
    }
    main.appendChild(section("Card money", box));
  }

  function visaMoveSection(M) {
    var v = Calc.visaList(S.data, S.model, M);
    var box = h("div", { id: "visa-move" });
    if (statusOf(M) !== "open") {
      box.appendChild(h("p", { class: "note" }, "Open " + Calc.monthLabel(M) + " first."));
      return section("Pay the card", box);
    }
    /* until the payday transfer is paid there is one way to pay: the payday screen */
    if (shortPayday(M) && !paidShort(M)) {
      var due = h("div", { class: "list" }, kv("Card balance", money(Calc.cardOwes(S.model, M))));
      if (stillToCover() > 0.005) due.appendChild(kv("Still to cover", money(stillToCover())));
      box.appendChild(due);
      box.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, h("a", { class: "btn btn-wide btn-primary", id: "to-payday", href: "#/payday/transfers" }, "Pay it on the payday screen")));
      return section("Pay the card", box);
    }
    var ahead = Calc.visaAhead(S.data, S.model, M);
    var owes = Calc.cardOwes(S.model, M);
    var more = stillToCover();
    var first = kv("Send now", money(v.total));
    first.className = "kv send-now";
    first.id = "send-now";
    var sums = h("div", { class: "list" }, first);
    if (more > 0.005) {
      var cover = kv("Still to cover", money(more));
      cover.id = "still-cover";
      sums.appendChild(cover);
    }
    var later = more <= 0.005 && ahead.next > 0.005 && Math.abs(ahead.next - owes) < 0.01;
    var owed = kv(later ? "Card balance (next payday pays it)" : "Card balance", money(owes));
    owed.id = "card-balance";
    sums.appendChild(owed);
    if (ahead.next > 0.005 && !later) sums.appendChild(kv("Next payday pays", money(ahead.next)));
    if (ahead.room > 0.005) {
      var fromRoom = kv("Of that, from the room", money(ahead.room));
      fromRoom.id = "next-room";
      sums.appendChild(fromRoom);
    }
    box.appendChild(sums);
    /* money charged after paying has its own note below */
    var closing = closingNote(M);
    if (more > 0.005 && !closing) box.appendChild(h("p", { class: "note" }, (ahead.unpaid ? "Not in your shares." : "Over a share or outside the envelopes.") + " The card needs " + money(more) + " more. Send it, then record it below."));
    var unsent = v.rows.reduce(function (n, r) { return Calc.r2(n + Math.min(r.unsent, r.amount)); }, 0);
    if (unsent > 0.005) box.appendChild(h("p", { class: "note" }, "Includes " + money(unsent) + " not sent last month."));
    if (v.stays > 0.005) box.appendChild(h("p", { class: "note" }, money(v.stays) + " stays in its accounts: the card does not owe it yet."));
    if (closing) box.appendChild(closing);
    function shareRowEl(r) {
      var name = r.room ? "From the room" : envName(r.env);
      var tick = h("input", { type: "checkbox", class: "tick", "aria-label": "Moved " + name + " from " + acctName(r.acct), "data-share": r.room ? "room" : r.env, "data-name": name, checked: !!r.move });
      tick.addEventListener("change", function () {
        if (r.move) doWithUndo([{ table: "moves", row: { id: r.move.id, del: new Date().toISOString() } }], "Unticked " + name + " " + money(r.amount));
        else recordShare(M, r.env, r.acct, r.amount, r.room);
        redraw();
      });
      var sub = r.move ? "From " + acctName(r.acct) + ", moved " + Calc.dayLabel(Calc.dateOf(r.move)) : r.room ? "Last month's, paid from " + envName(r.env) : r.over > 0.005 ? "Includes " + money(r.over) + " overspent" : "Tick once you have sent it";
      return h("label", { class: "row" }, tick, h("div", { class: "row-main" },
        h("span", { class: "row-title", dir: "auto" }, name), h("span", { class: "row-sub" }, sub)),
        amountText(r.amount, r.move ? "muted" : ""));
    }
    var accts = {};
    v.rows.forEach(function (r) {
      r.from.forEach(function (f) { (accts[f.acct] = accts[f.acct] || []).push({ env: f.env || r.env, acct: f.acct, amount: f.amount, over: r.over, room: r.room }); });
    });
    Object.keys(accts).forEach(function (a) {
      var total = accts[a].reduce(function (n, r) { return Calc.r2(n + r.amount); }, 0);
      box.appendChild(section("From " + acctName(a) + ", " + money(total) + " to send", h("div", { class: "list" }, accts[a].map(shareRowEl))));
    });
    v.rows.forEach(function (r) {
      if (r.short > 0.005) box.appendChild(h("p", { class: "note neg", id: "room-short" }, envName(S.model.index.remaining) + " does not hold " + money(r.short) + " of last month's room. Sending it takes " + acctName(Calc.homeOf(S.model.index, S.model.index.remaining)) + " below zero."));
    });
    v.early.forEach(function (x) {
      box.appendChild(h("p", { class: "note" }, envName(x.env) + ": " + money(x.amount) + " is already on the card. Keep it back next payday."));
    });
    box.appendChild(h("div", { class: "btn-row", style: "margin-top:16px" }, h("a", { class: "btn btn-wide", id: "visa-extra", href: "#/move?to_acct=" + S.model.card.acct + (more > 0.005 ? "&amount=" + more : "") }, "Add extra money to the card")));
    box.appendChild(h("p", { class: "note" }, "A tick does not send money. Send it in your bank app first, then tick. Do not log its bank message again."));
    var done = shareMoves(M).concat(roomMoves(M)).map(function (x) { return { env: x.from_env, acct: x.from_acct, amount: Calc.num(x.amount), move: x, room: x.vshare === "room" }; });
    if (done.length) box.appendChild(fold("visa-done", "Moved (" + done.length + "), " + money(done.reduce(function (n, r) { return Calc.r2(n + r.amount); }, 0)), h("div", { class: "list" }, done.map(shareRowEl))));
    return section("Pay the card", box);
  }

  /* what nothing covers: worked out once, in calc.js, and said the same on every screen */
  function stillToCover() {
    var c = S.look && S.look.card;
    return c && c.known ? c.uncovered : 0;
  }

  function closingNote(M) {
    var c = Calc.visaClosing(S.data, S.model, M);
    if (!c || !c.after) return null;
    return h("p", { class: "note", id: "visa-closing" }, "Pay " + money(c.amount) + " to the card by " + Calc.dayLabel(c.due) + ". Charged after your Visa payment.");
  }

  /* every envelope with what it spends on the Visa: shared ones first, the other bills folded */
  function shareList(from) {
    var M = S.model.current;
    function amount(e) { return Calc.shareOf(S.data, M, e.id, monthBudget(e.id)); }
    function link(e) {
      var v = amount(e);
      var r = Calc.shareRow(S.data, M, e.id);
      return h("a", { class: "row-link", href: "#/share/" + e.id + "?back=" + from, "data-share-env": e.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, e.name), v && r.mode === "month" ? h("span", { class: "row-sub" }, "This cycle only") : null),
        h("span", { class: "amt" + (v ? "" : " muted") }, v ? money(v) : "none"), chevron());
    }
    var all = shareEnvs();
    var shared = all.filter(function (e) { return amount(e) > 0; });
    var spending = all.filter(function (e) { return e.kind !== "bill" && shared.indexOf(e) < 0; });
    var bills = all.filter(function (e) { return e.kind === "bill" && shared.indexOf(e) < 0; });
    var box = h("div", { id: "share-list" });
    box.appendChild(h("div", { class: "list" }, shared.concat(spending).map(link)));
    if (bills.length) box.appendChild(h("details", { class: "folded" }, h("summary", null, "Bills and committed"), h("div", { class: "list" }, bills.map(link))));
    return box;
  }

  function viewShares(main) {
    if (!visaOpen()) return viewMissing(main);
    main.appendChild(back("Visa", "/visa"));
    main.appendChild(h("div", null, title("Visa shares", "How much of each envelope you spend on the Visa, " + Calc.monthLabel(S.model.current) + ".")));
    main.appendChild(shareList("shares"));
  }

  function viewVisa(main) {
    if (!visaOpen()) return viewMissing(main);
    var M = S.model.current;
    main.appendChild(back("Month"));
    main.appendChild(h("div", null, title("Visa", "What you spend on the card, and what to send to pay it.")));
    if (visaLive()) {
      main.appendChild(visaMoveSection(M));
      if (S.model.unsorted.length) main.appendChild(unsortedSection());
    }
    var checked = bankNote(S.model.card.acct);
    if (checked) main.appendChild(checked);
    if (visaLive()) main.appendChild(roomSection(M));
    var any = shareEnvs().some(function (e) { return Calc.shareOf(S.data, M, e.id, monthBudget(e.id)) > 0; });
    main.appendChild(section(null, fold("shares-fold", "Shares, " + Calc.monthLabel(M), shareList("visa"), !any)));
  }

  function roomWords() {
    var rent = env(setting("visa_extra_env") || "rent");
    return "Room is extra card spending now, paid from next payday's " + (rent ? rent.name : envName(S.model.index.remaining)) + ".";
  }

  /* typed once a cycle; what is given out and what is charged outside the envelopes comes off it */
  function roomSection(M) {
    var r = Calc.room(S.data, S.model, M);
    var box = h("div", { id: "room-box" });
    var list = h("div", { class: "list" });
    function line(label, value, id, bad) {
      var el = kv(label, value);
      el.id = id;
      if (bad) el.lastChild.className = "neg";
      list.appendChild(el);
    }
    box.appendChild(h("p", { class: "note", id: "room-what" }, roomWords()));
    line("Room typed", r.typed === null ? "not set" : money(r.typed), "room-typed");
    line("Given to envelopes", money(r.given), "room-given");
    line("Charged, not from an envelope", money(r.outside), "room-outside");
    line(r.left !== null && r.left < 0 ? "Over the room" : "Room left", r.left === null ? "not set" : money(Math.abs(r.left)), "room-left", r.left !== null && r.left < 0);
    box.appendChild(list);
    if (statusOf(M) === "open") {
      var inp = numberInput(r.typed === null ? "" : r.typed, { id: "room-input", placeholder: "not set", enterkeyhint: "done" });
      var msg = errorLine();
      inp.addEventListener("input", function () { msg.textContent = ""; });
      box.appendChild(h("form", { style: "margin-top:22px", onsubmit: function (ev) {
        ev.preventDefault();
        var empty = !String(inp.value).trim();
        var n = empty ? null : readNumber(inp);
        if (!empty && (n === null || isNaN(n) || n < 0)) { msg.textContent = "Type an amount of 0 or more, or leave it empty."; return; }
        var now = Calc.room(S.data, S.model, M);
        if (now.typed !== r.typed) {
          r = now;
          msg.textContent = "This changed on another phone: the room is now " + (now.typed === null ? "not set" : money(now.typed)) + ". Tap again to replace it.";
          return;
        }
        if ((empty && now.given > 0.004) || (!empty && n < now.given - 0.004)) { msg.textContent = money(now.given) + " is already given out. The room cannot be less."; return; }
        function store() {
          S.hub.put("settings", { id: "room_" + M, value: empty ? "" : String(n) });
          inp.removeAttribute("data-typed");
          Kit.toast(empty ? "Room is not set" : "Room is " + money(n));
          if (S.roomFor) S.roomFor.saved = !empty;
          redraw();
        }
        var old = document.getElementById("room-high");
        if (old) old.remove();
        /* more than the bank would let through */
        var free = (cardFigures(S.model.card.acct) || {}).available;
        free = free === undefined ? null : free;
        if (!empty && free !== null && n > free + 0.004) {
          var high = question("The card has only " + money(Math.max(0, free)) + " credit left. Set the room to " + money(n) + " anyway?", "Change it", "Set it anyway",
            function () { high.remove(); inp.focus(); }, store, "room-high");
          msg.parentNode.insertBefore(high, msg);
          return;
        }
        store();
      } }, field("Room for " + Calc.monthLabel(M), inp, "Next payday's money you can spend on the Visa now."), msg,
        h("div", { class: "btn-row" }, h("button", { class: "btn", type: "submit", id: "room-save" }, "Save the room"))));
      var back = S.roomFor;
      if (back && back.saved && env(back.env)) box.appendChild(h("div", { class: "btn-row" }, h("a", { class: "btn btn-wide btn-primary", id: "room-return", href: "#/room/" + back.env + (back.amount ? "?amount=" + back.amount : "") }, "Back to " + env(back.env).name + ": add from room")));
    }
    return section("Room, " + Calc.monthLabel(M), box);
  }

  /* giving an envelope some of the room, or taking back what it has not spent */
  function viewRoom(main, id, query) {
    S.roomFor = null;
    var e = env(id);
    var M = S.model.current;
    if (!visaLive() || !e || !Calc.shareable(e) || statusOf(M) !== "open") return viewMissing(main);
    var r = Calc.room(S.data, S.model, M);
    var had = Calc.advanceOf(S.data, M, id);
    var v = (S.model.byMonth[M].env[id] || {}).visa;
    main.appendChild(back(e.name, "/env/" + id));
    main.appendChild(h("h1", { class: "page-title" }, "Add from room"));
    main.appendChild(h("p", { class: "page-lead" }, e.name + ". " + roomWords() + " Card only, it is not cash. What is not spent ends with " + Calc.monthLabel(M) + "."));
    var list = h("div", { class: "list", style: "margin-bottom:12px" });
    var left = kv("Room left", r.left === null ? "not set" : money(r.left));
    left.id = "room-left";
    list.appendChild(left);
    var given = kv("Given to this envelope", money(had));
    given.id = "room-had";
    list.appendChild(given);
    if (had && v) list.appendChild(kv("Of it spent", money(v.advUsed)));
    main.appendChild(list);
    var cash = roomCashNote(id);
    if (cash) main.appendChild(cash);
    if (r.typed === null) {
      main.appendChild(h("div", { class: "btn-row" }, h("a", { class: "btn btn-wide btn-primary", id: "room-set", href: "#/visa", onclick: function (ev) {
        /* drawn and focused inside the tap, so the iPhone opens the keyboard */
        ev.preventDefault();
        S.roomFor = { env: id, amount: query && query.amount ? query.amount : "" };
        history.pushState(null, "", "#/visa");
        render();
        var box = document.getElementById("room-input");
        if (!box) return;
        box.focus({ preventScroll: true });
        box.scrollIntoView({ block: "center" });
      } }, "Type the room on the Visa screen")));
      if (!had) return;
    }
    var inp = numberInput(query && query.amount ? query.amount : "", { id: "room-amount", placeholder: "0.00", enterkeyhint: "done" });
    var msg = errorLine();
    inp.addEventListener("input", function () { msg.textContent = ""; });
    var busy = false;
    function save(sign) {
      var n = readNumber(inp);
      if (n === null || isNaN(n) || n <= 0) { msg.textContent = "Type an amount above 0."; return; }
      if (busy) return;
      busy = true;
      /* hear the other phone first, if the network answers quickly */
      var wait = new Promise(function (done) { setTimeout(done, 1500); });
      Promise.race([S.hub.sync(), wait]).then(function () {
        busy = false;
        var now = Calc.advanceOf(S.data, M, id);
        if (Math.abs(now - had) > 0.004) {
          had = now;
          given.lastChild.textContent = money(now);
          msg.textContent = "This changed on another phone: " + money(now) + " is now given here. Tap again to " + (sign > 0 ? "add " : "take back ") + money(n) + ".";
          return;
        }
        var res = Calc.advanceCheck(S.data, S.model, M, id, sign * n);
        if (res.error) { msg.textContent = res.error; return; }
        /* each gift is its own row: one phone never writes over another's */
        var row = { id: (M + "_" + id).slice(0, 50) + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), env: id, month: M, amount: Calc.r2(sign * n), del: "" };
        go("/env/" + id);
        doWithUndo([{ table: "advances", row: row }], money(n) + (sign > 0 ? " added from room" : " back in the room"));
      });
    }
    var buttons = h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary", type: "submit", id: "room-add" }, "Add from room"));
    if (had) buttons.appendChild(h("button", { class: "btn", type: "button", id: "room-back", onclick: function () { save(-1); } }, "Take back"));
    main.appendChild(h("form", { onsubmit: function (ev) { ev.preventDefault(); save(1); } }, field("Amount", inp), msg, buttons));
  }

  function roomCashNote(id) {
    var o = S.model.byMonth[S.model.current].env[id];
    var cash = o ? (o.visa ? o.visa.cash : o.left) : 0;
    if (!(cash < -0.005)) return null;
    return h("p", { class: "note", id: "room-cash" }, "Cash is short, and room cannot fill that: use ", h("a", { href: "#/move?to=" + id + "&amount=" + (-cash) }, "Move money"), ".");
  }

  function viewShare(main, id, query) {
    var e = env(id);
    if (!visaOpen() || !e || !Calc.shareable(e)) return viewMissing(main);
    var M = S.model.current;
    var budget = monthBudget(id);
    var row = Calc.shareRow(S.data, M, id);
    var now = Calc.shareOf(S.data, M, id, budget);
    var pick = !now ? "none" : row.all === "yes" ? "all" : "share";
    var from = query && (query.back === "shares" || query.back === "visa") ? query.back : "";
    var oneCycle = !!row && row.mode === "month";
    if (from) main.appendChild(back(from === "shares" ? "Visa shares" : "Visa", "/" + from));
    else main.appendChild(back(e.name, "/env/" + id));
    main.appendChild(h("h1", { class: "page-title" }, e.name));
    main.appendChild(h("p", { class: "page-lead" }, "How much of this envelope you spend on the Visa. " + Calc.monthLabel(M) + " budget " + money(budget) + "."));
    main.appendChild(h("p", { class: "note", id: "share-current" }, "Now: " + (now ? money(now) : "none") + (row ? oneCycle ? ", this cycle only." : ", from now on." : ".")));
    var chips = h("div", { class: "chips", role: "group", "aria-label": "How much from the Visa" });
    var amount = numberInput(pick === "share" ? now : "", { id: "share-amount", placeholder: "0.00", enterkeyhint: "done" });
    var amountField = field("Amount from the Visa", amount);
    var cash = h("p", { class: "note", id: "share-cash" });
    function value() {
      if (pick === "none") return 0;
      if (pick === "all") return budget;
      return readNumber(amount);
    }
    function paint() {
      amountField.hidden = pick !== "share";
      var v = value();
      cash.textContent = v === null || isNaN(v) || v > budget ? "" : money(v) + " on the Visa, " + money(Calc.r2(budget - v)) + " from the account.";
      Array.prototype.forEach.call(chips.children, function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-pick") === pick ? "true" : "false"); });
    }
    [["none", "None"], ["share", "A share"], ["all", "All"]].forEach(function (c) {
      chips.appendChild(h("button", { type: "button", class: "chip", "data-choice": "1", "data-pick": c[0], onclick: function () { pick = c[0]; paint(); if (pick === "share") amount.focus(); } }, c[1]));
    });
    amount.addEventListener("input", paint);
    var msg = errorLine();
    function save(mode) {
      var v = value();
      if (v === null || isNaN(v) || v < 0) { msg.textContent = "Type the amount, 0 or more."; return; }
      if (v > budget + 0.004) { msg.textContent = "A share cannot be more than the budget, " + money(budget) + "."; return; }
      if (statusOf(M) === "closed") { msg.textContent = Calc.monthLabel(M) + " is closed."; return; }
      var writes = [{ table: "vshares", row: { id: (mode === "from" ? "from_" : "") + M + "_" + id, env: id, month: M, mode: mode, amount: pick === "all" ? 0 : v, all: pick === "all" ? "yes" : "" } }];
      if (mode === "from" && S.hub.get("vshares", M + "_" + id)) writes.push({ table: "vshares", row: { id: M + "_" + id, del: new Date().toISOString() } });
      function store() {
        S.hub.putMany(writes);
        Kit.toast(e.name + ": " + shareText(e));
        go(from ? "/" + from : "/env/" + id);
      }
      var old = document.getElementById("share-over");
      if (old) old.remove();
      msg.textContent = "";
      /* more for the card than the account holds: said first, with the room offered */
      var was = statusOf(M) === "open" ? Calc.shareCash(S.data, today(), M, id, writes) : null;
      if (was && was.after < -0.005 && was.after < was.before - 0.005) {
        var extra = Calc.r2(Math.min(0, was.before) - was.after);
        var text = e.name + " has " + money(Math.max(0, was.before)) + " in its account. This would take it to " + money(was.after) + ".";
        var box = visaLive()
          ? question(text + " To spend more on the Visa, add from room.", "Add from room", "Save it anyway", function () { go("/room/" + id + "?amount=" + extra); }, store, "share-over")
          : question(text, "Change it", "Save it anyway", function () { box.remove(); amount.focus(); }, store, "share-over");
        msg.parentNode.insertBefore(box, msg);
        return;
      }
      store();
    }
    /* the main button, and the keyboard's Go, keep the kind of share it already is */
    var main1 = oneCycle ? "month" : "from";
    function button(mode, isMain) {
      var a = { class: "btn" + (isMain ? " btn-primary" : ""), type: isMain ? "submit" : "button", id: mode === "from" ? "share-from" : "share-cycle" };
      if (!isMain) a.onclick = function () { save(mode); };
      return h("button", a, mode === "from" ? "Save from now on" : "Save this cycle only");
    }
    var held = (S.model.byMonth[M] || { env: {} }).env[id];
    if (visaLive() && statusOf(M) === "open" && held && (held.visa ? held.visa.cash : held.left) < 0.005) {
      main.appendChild(h("div", { class: "btn-row" }, h("a", { class: "btn btn-wide btn-primary", id: "share-room", href: "#/room/" + id }, "Add from room")));
      main.appendChild(h("p", { class: "note", id: "share-nocash" }, "Nothing is left in its account. To spend more on the Visa, add from room."));
    }
    var form = h("form", { onsubmit: function (ev) { ev.preventDefault(); save(main1); } }, chips, h("div", { style: "margin-top:14px" }, amountField), cash, msg,
      h("div", { class: "btn-row" }, button(main1, true), button(oneCycle ? "from" : "month", false)));
    main.appendChild(form);
    paint();
  }

  function viewCharge(main, id) {
    var p = S.data.payments.filter(function (x) { return x.id === id; })[0];
    if (!p || !chargeOf(p)) return viewMissing(main);
    main.appendChild(back("Visa", "/visa"));
    main.appendChild(h("h1", { class: "page-title" }, "Card charge"));
    main.appendChild(chargeCard(p, function () { go("/visa"); }));
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, h("a", { class: "btn", href: "#/add/" + id }, "Edit or delete the payment")));
  }

  function visaBanners(main) {
    if (!visaLive()) return;
    var M = S.model.current;
    var n = S.model.unsorted.length;
    function banner(id, head, text, href) {
      main.appendChild(h("a", { class: "banner", "data-tone": "warn", href: href || "#/visa", id: id },
        h("span", { class: "banner-title" }, head), h("span", { class: "banner-text" }, text)));
    }
    if (n) banner("unsorted-banner", n === 1 ? "1 Visa charge not sorted" : n + " Visa charges not sorted", "One tap picks the envelope.");
    /* one reminder, there until the closing statement is paid in full */
    var c = Calc.visaClosing(S.data, S.model, M);
    if (!c) return;
    if (c.after) banner("closing-banner", "Pay " + money(c.amount) + " to the card by " + Calc.dayLabel(c.due), "Charged after your Visa payment");
    else if (statusOf(M) === "open") {
      if (shortPayday(M) && !paidShort(M)) banner("move-banner", "Payday: move " + money(c.amount) + " to the Visa", "Open the Payday screen. Due " + Calc.dayLabel(c.due) + ".", "#/payday/transfers");
      else banner("move-banner", "Move " + money(c.amount) + " to the Visa", "Left on the last bill, due " + Calc.dayLabel(c.due) + ".");
    }
  }

  /* two figures for an envelope with a Visa share: card budget and cash */
  function twoFigures(o, left) {
    var rows = [];
    if (Math.abs(left) >= 0.005) rows.push(h("small", null, left < 0 ? "Visa over" : "Visa left"), h("b", { class: left < 0 ? "neg" : "" }, money(Math.abs(left))));
    if (Math.abs(o.visa.cash) >= 0.005) rows.push(h("small", null, "In account"), h("b", { class: o.visa.cash < 0 ? "neg" : "" }, money(o.visa.cash)));
    if (!rows.length) return h("span", { class: "env-left zero" }, money(0));
    return h("span", { class: "env-two" }, rows);
  }

  /* share money moved to the card: it is not "moved out" */
  function sentToCard(M, id) {
    return S.model.card && id !== S.model.card.env && M >= Calc.VISA_FROM
      ? shareMoves(M).reduce(function (n, x) { return x.from_env === id ? Calc.r2(n + Calc.num(x.amount)) : n; }, 0) : 0;
  }

  /* room that was given and not spent ends with its month: a closed month has none of it left */
  function expiredRoom(o) {
    return o && o.visa && o.visa.adv ? Calc.r2(o.visa.adv - o.visa.advUsed) : 0;
  }

  /* a section that stays as he left it when the screen is drawn again */
  function fold(id, summary, kids, open) {
    S.folds = S.folds || {};
    if (id in S.folds) open = S.folds[id];
    var d = h("details", { class: "folded", id: id, open: !!open }, h("summary", null, summary), kids);
    d.addEventListener("toggle", function () { S.folds[id] = d.open; });
    return d;
  }

  /* money in an envelope already meant for something with a date, this cycle */
  function promisedText(envId) {
    var mine = purchasesOf(envId);
    var list = (((S.look && S.look.dated) || {})[envId] || []).filter(function (x) {
      return mine.some(function (it) { return it.name === x.name && it.by === x.date; });
    });
    if (!list.length) return null;
    var sum = list.reduce(function (n, x) { return Calc.r2(n + x.amount); }, 0);
    /* the name is isolated: an Arabic one must not turn the line around */
    return [money(sum) + " promised: ", h("bdi", null, list[0].name), ", " + Calc.dayLabel(list[0].date) + (list.length > 1 ? " and " + (list.length - 1) + " more" : "")];
  }

  /* ---------------------------------------------------------------- */
  /*  small pieces                                                     */
  /* ---------------------------------------------------------------- */

  function go(path) {
    if (location.hash === "#" + path) render();
    else location.hash = path;
  }

  /* the screens he came through, so every back link names the one before this */
  var trail = [];
  var ROOTS = { "": 1, accounts: 1, plan: 1, more: 1 };

  function screenName(r) {
    var a = r.args[0];
    var e = a && (r.name === "env" || r.name === "share") ? env(a) : null;
    if (e) return e.name;
    if (r.name === "acct") return acctName(a);
    if (r.name === "month" || (r.name === "history" && a)) return Calc.monthLabel(a);
    return { "": "Month", accounts: "Accounts", plan: "Plan", more: "More", payday: "Payday", "payday-acct": "Payday", add: "Spending", move: "Move money", visa: "Visa", shares: "Visa shares", room: "Add from room", history: "History", setup: "Envelopes and accounts", "edit-env": "Settings", "edit-acct": "Account", reserves: "Reserves", inbox: "Messages", next: "What is short", subs: "Subscriptions", sub: "Subscription", buy: "Planned purchases", buyitem: "Purchase", trips: "Trips", sweep: "Tidy up", charge: "Card charge", import: "Old books" }[r.name] || "";
  }

  function walk(r) {
    if (!screenName(r)) return;
    var path = location.hash.slice(1) || "/";
    /* the payday steps are one screen */
    var key = r.name === "payday" || r.name === "payday-acct" ? "payday" : path;
    var step = { key: key, path: path, name: r.name, args: r.args };
    if (ROOTS[r.name]) { trail = [step]; return; }
    for (var i = 0; i < trail.length; i++) {
      if (trail[i].key === key) {
        trail.length = i;
        break;
      }
    }
    trail.push(step);
  }

  function back(label, path) {
    var was = trail[trail.length - 2];
    if (was) {
      label = screenName(was);
      path = was.path;
    } else if (!label || label === "Back") label = path && path.indexOf("/env/") === 0 ? envName(path.slice(5)) : "Month";
    return h("a", { class: "back", href: "#" + (path || "/") }, "‹ ", h("bdi", null, label));
  }

  /* the keyboard takes the lower half: what matters goes to the top */
  var lifting = null;
  function liftOnKeyboard(input, block) {
    function lift() {
      setTimeout(function () { if (document.activeElement === input) block().scrollIntoView({ block: "start" }); }, 250);
    }
    input.addEventListener("focus", function () { if (!input.hasAttribute("data-auto")) lift(); });
    /* already focused when the screen opened: the tap is what brings the keyboard */
    input.addEventListener("click", lift);
    if (window.visualViewport) {
      if (lifting) window.visualViewport.removeEventListener("resize", lifting);
      var height = window.visualViewport.height;
      lifting = function () {
        if (window.visualViewport.height < height - 100) lift();
        height = window.visualViewport.height;
      };
      window.visualViewport.addEventListener("resize", lifting);
    }
  }

  function title(text, lead) {
    return [h("h1", { class: "page-title" }, text), lead ? h("p", { class: "page-lead" }, lead) : null];
  }

  function section(name, kids) {
    return h("section", { class: "section" }, name ? h("h2", { class: "section-title" }, name) : null, kids);
  }

  function kv(label, value) {
    return h("div", { class: "kv" }, h("span", null, label), h("span", null, value));
  }

  /*
   * A labelled control. Only a single input, select or textarea goes inside a
   * <label>: on iPhone, a tap anywhere in a label also "clicks" the first
   * control in it, so a group of buttons (envelope or label chips) must sit in
   * a plain group instead, or every tap lands on the first button.
   */
  function field(label, input, hint) {
    var single = input && /^(INPUT|SELECT|TEXTAREA)$/.test(input.tagName);
    return h(
      single ? "label" : "div",
      single ? { class: "field" } : { class: "field", role: "group", "aria-label": label },
      h("span", { class: "field-label" }, label),
      input,
      hint ? h("span", { class: "note" }, hint) : null
    );
  }

  function numberInput(value, attrs) {
    var a = {
      class: "field-input",
      type: "text",
      inputmode: "decimal",
      autocomplete: "off",
      value: value === null || value === undefined || value === "" ? "" : String(value),
    };
    Object.keys(attrs || {}).forEach(function (k) {
      a[k] = attrs[k];
    });
    return h("input", a);
  }

  function readNumber(input) {
    /* Arabic digits, the Arabic decimal mark, and thousands marks of either kind */
    var v = String(input.value || "").replace(/[,٬\u00a0 ]/g, "").replace(/٫/g, ".").replace(/[٠-٩]/g, function (d) {
      return String("٠١٢٣٤٥٦٧٨٩".indexOf(d));
    }).replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); }).trim();
    if (v === "") return null;
    var n = Number(v);
    return isFinite(n) ? Calc.r2(n) : NaN;
  }

  function select(options, value, attrs) {
    var a = { class: "select" };
    Object.keys(attrs || {}).forEach(function (k) {
      a[k] = attrs[k];
    });
    var el = h("select", a);
    options.forEach(function (o) {
      var opt = h("option", { value: o.value }, o.label);
      if (String(o.value) === String(value === null || value === undefined ? "" : value)) opt.selected = true;
      el.appendChild(opt);
    });
    return el;
  }

  function envOptions(withNone, noneLabel) {
    var out = withNone ? [{ value: "", label: noneLabel || "None" }] : [];
    activeEnvs().forEach(function (e) {
      out.push({ value: e.id, label: e.name });
    });
    return out;
  }

  function acctOptions(withNone, noneLabel) {
    var out = withNone ? [{ value: "", label: noneLabel || "None" }] : [];
    S.model.index.accts.forEach(function (a) {
      if (a.active === "no") return;
      out.push({ value: a.id, label: a.name });
    });
    return out;
  }

  function amountText(n, cls) {
    return h("span", { class: "amt" + (cls ? " " + cls : "") }, money(n));
  }

  function errorLine() {
    return h("p", { class: "form-error", role: "alert" });
  }

  function primary(label, onclick) {
    return h("button", { class: "btn btn-primary btn-wide", type: "button", onclick: onclick }, label);
  }

  function chevron() {
    return h("span", { class: "chev", "aria-hidden": "true" }, "›");
  }

  var ICONS = {
    month: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    accounts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5 12 4l8 5.5M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3.5 20h17"/></svg>',
    add: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19V9M12 19V5M19 19v-7"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></svg>',
  };

  function icon(name) {
    var span = h("span", { "aria-hidden": "true" });
    span.innerHTML = ICONS[name];
    return span.firstChild;
  }

  /* ---------------------------------------------------------------- */
  /*  Month                                                            */
  /* ---------------------------------------------------------------- */

  function paydayBanner() {
    var M = S.model.current;
    var open = S.data.months
      .filter(function (r) {
        return r.status === "open";
      })
      .map(function (r) {
        return r.id;
      })
      .sort();
    if (open.length && open[0] < M) {
      return h(
        "a",
        { class: "banner", href: "#/payday" },
        h("span", { class: "banner-title" }, "It's payday. Close " + Calc.monthLabel(open[0])),
        h("span", { class: "banner-text" }, "Check your accounts, close the month, then open " + Calc.monthLabel(M) + ".")
      );
    }
    if (statusOf(M) !== "open" && statusOf(M) !== "closed") {
      return h(
        "a",
        { class: "banner", href: "#/payday" },
        h("span", { class: "banner-title" }, "Open " + Calc.monthLabel(M)),
        h("span", { class: "banner-text" }, "Enter this month's salary and review its budget. Until then, nothing new is funded.")
      );
    }
    return null;
  }

  /** Where spending "should" be today if the month's money were spread evenly: { share (0..1), expected } */
  function paceOf(M, avail, spent) {
    if (!(avail > 0)) return null;
    var r = Calc.range(M);
    var total = Calc.daysBetween(r.start, r.end) + 1;
    var gone = Math.min(total, Math.max(0, Calc.daysBetween(r.start, today()) + 1));
    var share = gone / total;
    return { share: share, expected: Calc.r2(avail * share) };
  }

  /** What an envelope has had this month: carried, budgeted, moved in or out, received. Money moved out is gone. */
  function availOf(o) {
    return o.carry + o.opening + o.budget + o.moved + o.received;
  }

  function spentToday(envId) {
    var by = (S.model.spentBy && S.model.spentBy.env[envId]) || {};
    return by[today()] || 0;
  }

  /**
   * Nothing to watch: no money left, none spent today, and not below zero.
   * Swept, fully moved out, paid bills, zero budgets. These fold away.
   */
  function isEmpty(e, mo) {
    var o = mo.env[e.id] || { left: 0 };
    if (o.visa && (Math.abs(o.visa.left) >= 0.005 || Math.abs(o.visa.cash) >= 0.005)) return false;
    if (Math.abs(Calc.leftOf(o)) >= 0.005) return false;
    if (Math.abs(spentToday(e.id)) >= 0.005) return false;
    /* money borrowed from a fund, like the rent share, stays in sight */
    if (e.kind === "fund" && o.moved < -0.005) return false;
    return true;
  }

  function foldState(group, v) {
    var all = {};
    try { all = JSON.parse(localStorage.getItem("lifeapps.budget.empty") || "{}") || {}; } catch (err) {}
    if (v === undefined) return !!all[group];
    all[group] = v ? 1 : 0;
    try { localStorage.setItem("lifeapps.budget.empty", JSON.stringify(all)); } catch (err) {}
    return !!v;
  }

  function stmtLabel(card) {
    return new Date(Calc.monthOf(card.nextCut) + "-15T12:00:00").toLocaleDateString("en-GB", { month: "long" });
  }

  function envRow(e, mo, M) {
    var o = mo.env[e.id] || { left: 0, budget: 0, spent: 0, carry: 0, moved: 0, received: 0, opening: 0 };
    var cur = M === S.model.current;
    var sub = "";
    var bar = null;
    var gone = statusOf(M) === "closed" ? expiredRoom(o) : 0;
    var left = Calc.r2(Calc.leftOf(o) - gone);
    var spent = Calc.spentOf(o);
    var avail = o.visa ? Calc.r2(left + spent) : availOf(o);
    var fcLine = "";
    var href = "#/env/" + e.id;
    var big = money(o.left);
    var promised = cur && e.kind !== "bill" && !shortOf(e.id) ? promisedText(e.id) : null;
    var bigLabel = "";
    var paceAt;
    if (e.kind === "bill") {
      var pays = paymentsIn(M, function (p) {
        return onEnv(p, e.id) && p.kind !== "opening";
      });
      var owed = cur ? S.expected.filter(function (x) { return x.env === e.id; })[0] : null;
      if (owed) sub = "Expected " + Calc.dayLabel(owed.date) + ", not confirmed";
      else if (pays.length) sub = "Paid " + Calc.dayLabel(Calc.dateOf(pays[0])) + (pays.length > 1 ? " and more" : "");
      else if (!o.budget) sub = "Nothing due this month";
      else if (Calc.billDate(M, e) && mo.funded) sub = (e.on_payday === "yes" ? "Due on payday, " : "Due ") + Calc.dayLabel(Calc.billDate(M, e));
      else sub = "Budget " + money(o.budget);
      if (o.billOver) fcLine = "over its budget by " + money(o.billOver);
    } else if (e.kind === "remaining") {
      sub = "Not set aside for anything";
    } else if (e.kind === "fund") {
      var target = Calc.num(e.target);
      var card = cur ? cardOf(e.id) : null;
      if (card && visaOpen()) href = "#/visa";
      var wants = cur ? purchasesOf(e.id) : [];
      if (card) {
        /* a credit card is kept as available credit: what you owe is the figure that matters */
        big = money(card.owedNow);
        bigLabel = "Owed";
        sub = "Lands on the " + stmtLabel(card) + " statement. Credit left " + money(card.available) + ", not your money";
        if (card.closed > 0.005) sub += ". " + money(card.closed) + " is on a closed statement";
      } else if (wants.length) {
        var ps = Calc.purchaseSummary(wants, o.left, today());
        big = money(ps.free);
        bigLabel = "Free";
        sub = "Saved " + money(o.left) + (ps.beforePayday > 0.005 ? ", " + money(ps.beforePayday) + " instalments before payday" : "") + (ps.due30 > 0.005 ? ". " + money(ps.due30) + " due in 30 days" : "");
      } else {
        sub = target ? money(o.left) + " of " + money(target) : "Saved " + money(o.left);
        if (o.moved < 0) sub += ", borrowed " + money(-o.moved) + " this month";
        if (target) bar = Math.max(0, Math.min(1, o.left / target));
      }
    } else {
      /* why the figure is less than the budget, when money was moved out */
      var out = -Calc.r2((o.moved || 0) + sentToCard(M, e.id));
      var whole = function (x) { return money(x).replace(/\.00$/, ""); };
      /* said on the daily allowance, short enough for its one line */
      sub = cur && S.daily[e.id] && out > 0.004 ? whole(spent) + " of " + whole(Calc.r2(avail + out)) + ", " + whole(out) + " moved out" : "Spent " + money(spent) + " of " + money(avail);
      bar = avail > 0 ? Math.max(0, Math.min(1, spent / avail)) : spent > 0 ? 1 : 0;
      var pace = paceOf(M, avail, spent);
      if (pace && cur && S.daily[e.id] && paceShown()) {
        var gap = Calc.r2(spent - pace.expected);
        sub += " · " + (gap > 1 ? money(gap) + " over pace" : "on pace");
        paceAt = pace.share;
      }
      var f = cur ? fcOf(e.id) : null;
      if (f && f.hasCap && f.atCap < -0.005) fcLine = "estimate: ends " + money(f.atCap) + " at the daily cap";
    }
    /* dated charges that will not fit */
    var sh = cur ? shortOf(e.id) : null;
    if (sh && sh.by) fcLine = shortText(sh);
    var tone = left < 0 || (o.visa && o.visa.left < 0) || o.billOver ? "bad" : e.kind === "spending" && ((paceAt !== undefined && spent - avail * paceAt > 1) || bar > 0.9) ? "warn" : null;
    return h(
      "a",
      { class: "env", href: href },
      h(
        "div",
        { class: "env-main" },
        h("span", { class: "env-name" }, e.name),
        h("span", { class: "env-sub" }, sub),
        fcLine ? h("span", { class: "env-fc" }, fcLine) : null,
        promised && !(e.kind === "fund") ? h("span", { class: "env-sub env-promised" }, promised) : null,
        bar !== null
          ? h("div", { class: "bar", "data-tone": tone, "aria-hidden": "true" }, h("span", { style: "width:" + Math.round(bar * 100) + "%" }),
              paceAt !== undefined ? h("i", { class: "pace", style: "left:" + Math.round(paceAt * 100) + "%" }) : null)
          : null
      ),
      o.visa ? twoFigures(o, Calc.r2(o.visa.left - gone)) : h("span", { class: "env-left" + (o.left < 0 ? " neg" : Math.abs(o.left) < 0.005 && !bigLabel ? " zero" : "") + (bigLabel ? " tagged" : "") }, bigLabel ? h("small", null, bigLabel) : null, big)
    );
  }

  /**
   * The daily allowance: what is left today, what the rest of the month can
   * really afford a day, the last seven days against the cap, and where the
   * month ends at this pace.
   */
  /* room never fills a cash minus, so the minus is said beside the figure that includes it */
  function cashMinus(o) {
    return o && o.visa && o.visa.cash < -0.005 ? h("p", { class: "note neg cash-minus" }, "In account " + money(o.visa.cash) + ". Room cannot fill it.") : null;
  }

  function dailyCards(mo, M) {
    var t = today();
    var r = Calc.range(M);
    var daysLeft = Math.max(1, Calc.daysBetween(t, r.end) + 1);
    var spentOn = function (e, d) {
      var by = (S.model.spentBy && S.model.spentBy.env[e.id]) || {};
      return Math.max(0, by[d] || 0);
    };
    return activeEnvs()
      .filter(function (e) {
        return Calc.num(e.daily_cap) > 0 && e.kind === "spending";
      })
      .map(function (e) {
        var cap = Calc.num(e.daily_cap);
        var spent = Calc.r2(spentOn(e, t));
        var left = Calc.r2(cap - spent);
        var monthLeft = Calc.r2(Calc.leftOf((mo && mo.env[e.id]) || {}) || 0);
        /* what each remaining day can have, today included, from what is left now */
        var safe = Calc.r2(monthLeft / daysLeft);
        var f = fcOf(e.id);
        var week = [];
        for (var i = 6; i >= 0; i--) {
          var d = Calc.ymd(new Date(new Date(t + "T12:00:00").getTime() - i * 86400000));
          if (d < r.start) continue;
          week.push({ d: d, spent: Calc.r2(spentOn(e, d)) });
        }
        var scale = Math.max(cap * 1.5, Math.max.apply(null, week.map(function (x) { return x.spent; }).concat([1])) * 1.05);
        var strip = h("div", { class: "d-strip", "aria-hidden": "true" },
          h("div", { class: "d-bars" },
            h("i", { class: "d-cap", style: "bottom:" + (cap / scale * 100).toFixed(1) + "%" }),
            week.map(function (x) {
              return h("span", { class: "d-bar" + (x.d === t ? " today" : "") + (x.spent > cap + 0.005 ? " over" : ""), title: money(x.spent) },
                h("span", { style: "height:" + Math.max(x.spent > 0 ? 3 : 0, Math.round((x.spent / scale) * 100)) + "%" }));
            })),
          h("div", { class: "d-names" }, week.map(function (x) {
            return h("span", { class: x.d === t ? "today" : "" }, new Date(x.d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "narrow" }));
          })));
        var tone = left < 0 || monthLeft <= 0 ? "bad" : safe < cap - 0.005 ? "warn" : null;
        function whole(v) { var w = Math.round(Math.abs(v)).toLocaleString("en-US"); return w + (v < -0.5 ? " short" : " spare"); }
        var fcText = !f ? "" : "Estimate: ends " + whole(f.atCap) + " at " + Calc.money(f.capDay, { whole: true }) + " a day" + (paceShown() ? ", " + whole(f.atPace) + " at your pace" : "");
        return h(
          "a",
          { class: "daily", href: "#/env/" + e.id, "data-tone": tone, id: "daily-" + e.id },
          h("div", { class: "d-top" }, h("span", { class: "d-title" }, e.name + " today"), h("span", { class: "d-days" }, daysLeft + (daysLeft === 1 ? " day" : " days") + " left")),
          h("div", { class: "d-hero" }, h("span", { class: "d-big" + (left < 0 ? " neg" : "") }, money(left)), h("span", { class: "d-of" }, left < 0 ? "over the cap today" : "left of " + money(cap))),
          h("div", { class: "d-stats" },
            h("div", null, h("b", null, money(spent)), h("span", null, "Spent today")),
            h("div", null, h("b", { class: safe < cap - 0.005 ? "warn" : "" }, money(Math.max(safe, 0))), h("span", null, "Safe a day, cap " + money(cap))),
            h("div", null, h("b", { class: monthLeft < 0 ? "neg" : "" }, money(monthLeft)), h("span", null, "Left this month"))),
          cashMinus(mo && mo.env[e.id]),
          strip,
          fcText ? h("p", { class: "d-fc" }, fcText) : null
        );
      });
  }

  /* "am I okay?": a short headline, a line for each short envelope, then the card */
  function statusParts() {
    var o = S.look;
    var n = o.short.length;
    var out = { head: n ? n + (n === 1 ? " envelope" : " envelopes") + " short" : o.funded ? "Nothing is short" : "Open " + Calc.monthLabel(S.model.current) + " to check what is short", rows: [], more: "", card: "" };
    var list = o.short.slice().sort(function (a, b) { return b.amount - a.amount; });
    /* never taller than the allowance card under it */
    var show = list.length > 4 ? 3 : list.length;
    out.rows = list.slice(0, show).map(function (s) { return { name: s.name, amount: money(s.amount) + (s.by ? " by " + Calc.dayLabel(s.by) : "") }; });
    if (list.length > show) out.more = "and " + (list.length - show) + " more, " + money(o.total) + " in all";
    var thin = Calc.accountShort(S.data, S.model, o);
    out.bill = thin ? acctName(thin.acct) + ": " + money(thin.by) + " short, " + thin.name + " " + Calc.dayLabel(thin.date) : "";
    var c = o.card;
    if (c) {
      if (c.owed < 0.005) out.card = "The card owes nothing.";
      else if (!c.known) out.card = "Card owes " + money(c.owed) + ".";
      else if (c.uncovered >= 0.005) out.card = "Card owes " + money(c.owed) + ", " + money(c.uncovered) + " still to cover" + (c.unsorted >= 0.005 ? ", " + money(c.unsorted) + " not sorted yet." : ".");
      else if (c.unsorted >= 0.005) {
        var rest = Calc.r2(c.owed - c.unsorted);
        out.card = "Card owes " + money(c.owed) + ", " + (rest < 0.005 ? "not sorted yet." : money(c.unsorted) + " not sorted yet, " + (c.later >= 0.005 ? "next payday covers the rest." : "the rest is covered."));
      } else out.card = "Card owes " + money(c.owed) + (c.later >= 0.005 ? ", next payday covers it." : ", covered.");
    }
    return out;
  }

  /** The top card. Tapping it opens the way to fix what it says. */
  function statusCard() {
    var o = S.look;
    /* a month not opened yet: the payday banner is the only thing to say */
    if (!o || !S.model.byMonth[S.model.current] || (!o.funded && paydayBanner())) return null;
    var uncovered = o.card && o.card.known && o.card.uncovered > 0.005;
    var href = o.short.length === 1 ? coverHref(o.short[0]) : o.short.length ? "#/next" : uncovered ? "#/visa" : "#/next";
    var p = statusParts();
    return h("a", { class: "nextcard", href: href, id: "next-card", "data-tone": o.short.length || uncovered ? "bad" : "good" },
      h("span", { id: "status-line" },
        h("span", { class: "nc-status" }, p.head),
        p.rows.map(function (r) { return h("span", { class: "nc-row" }, h("span", { class: "nc-name", dir: "auto" }, r.name), h("span", { class: "nc-amt" }, r.amount)); }),
        p.more ? h("span", { class: "nc-row nc-more" }, p.more) : null,
        p.card ? h("span", { class: "nc-line" }, p.card) : null,
        p.bill ? h("span", { class: "nc-line nc-bill neg", id: "account-short" }, p.bill) : null),
      chevron());
  }

  /* ---- bills and subscriptions expected, not yet confirmed --------- */

  function expectedName(x) {
    var name = x.note || envName(x.env);
    return x.of ? x.of + " " + name : name;
  }

  /* what goes with a payment of an expected bill when its month has closed */
  function lateWrites(item, pay) {
    var mv = item && item.month ? Calc.lateMove(S.data, item, pay) : null;
    return mv ? [{ table: "moves", row: mv }] : [];
  }

  /* skip: its own status. Nothing is counted and it is not asked about again */
  function settleExpected(x, skip, anyway) {
    if (!skip && !anyway) {
      var n = { how: "tap", env: x.env, out: true, amount: Calc.num(x.amount), acct: x.acct, date: x.date };
      var hit = loggedAlready(n).concat(loggedAlready(Object.assign({}, n, { date: today() }))).filter(function (r) { return r.type === "sms"; })[0];
      if (hit) {
        S.asking = { bill: x.id, pay: hit.id };
        return redraw();
      }
    }
    S.asking = null;
    var date = skip ? x.date : Calc.settleDate(S.data, x, today());
    var row = { id: x.id, date: date, env: x.env, acct: x.acct, amount: x.amount, label: x.label, note: x.note, kind: x.kind, source: x.source, del: skip ? new Date().toISOString() : "" };
    if (x.sub) row.sub = x.sub;
    if (skip) Object.assign(row, { skipped: "yes", skipin: S.model.current });
    else row.confirmed = "yes";
    doWithUndo([{ table: "payments", row: row }].concat(skip ? [] : lateWrites(x, row)), expectedName(x) + (skip ? " skipped" : " marked paid, " + money(x.amount)));
    redraw();
  }

  /* tapped Paid after a message had logged this much: the same money? */
  function paidQuestion(x) {
    if (!S.asking || S.asking.bill !== x.id) return null;
    var p = S.data.payments.filter(function (y) { return y.id === S.asking.pay; })[0];
    if (!p) return null;
    return question(money(p.amount) + " on " + Calc.dayLabel(Calc.dateOf(p)) + (p.note ? " (" + p.note + ")" : "") + " is already logged. Is that this bill?",
      "Yes, count it once", "No, paid separately", function () {
        S.asking = null;
        var row = { id: p.id, kind: "bill", label: "Bill" };
        if (chargeOf(p)) row.vis = x.env;
        else row.env = x.env;
        /* logged as another cycle's: it counts for this one instead */
        if (/^bill-/.test(p.id) || Calc.monthOf(Calc.dateOf(p)) !== x.month) row.bill = x.id;
        doWithUndo([{ table: "payments", row: Object.assign(row, { billq: "yes" }) }].concat(lateWrites(x, p)), "Counted once, as " + expectedName(x));
        redraw();
      }, function () { settleExpected(x, false, true); }, "paid-same");
  }

  /* "you typed X: is this the bill?" Unanswered, the bill stays expected */
  function billQuestion(x) {
    if (x.sub) return null;
    var typed = Calc.typedFor(S.data, x.env, x.month, linkedRefs(), S.coming)[0];
    if (!typed) return null;
    function say(fields, said, more) {
      doWithUndo([{ table: "payments", row: Object.assign({ id: typed.id }, fields) }].concat(more || []), said);
      redraw();
    }
    return h("div", { class: "card-pad ask", "data-isbill": x.id },
      h("p", { class: "note" }, "You typed " + money(typed.amount) + " in " + envName(x.env) + " on " + Calc.dayLabel(Calc.dateOf(typed)) + ". Is this the bill?"),
      h("div", { class: "btn-row" },
        h("button", { type: "button", class: "btn btn-primary", "data-once": "1", "data-answer": "yes", onclick: function () {
          var row = { kind: "bill", label: "Bill", billq: "yes" };
          /* typed in a later cycle: said which bill it is, so it counts for that one only */
          if (Calc.monthOf(Calc.dateOf(typed)) !== x.month) row.bill = x.id;
          say(row, "Counted as " + expectedName(x), lateWrites(x, typed));
        } }, "Yes, it is the bill"),
        h("button", { type: "button", class: "btn", "data-once": "1", "data-answer": "no", onclick: function () { say({ notbill: "yes" }, "Kept as something else"); } }, "No")));
  }

  function skippedNow() {
    var t = S.hub.tables.payments || {};
    return Calc.skippedList(Object.keys(t).map(function (k) { return t[k]; }), S.model.current);
  }

  /* what he skipped this cycle, with the way back */
  function skippedRows(envId) {
    return skippedNow().filter(function (p) { return !envId || p.env === envId; }).map(function (p) {
      var name = p.note || envName(p.env);
      return h("div", { class: "row", "data-skipped": p.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, name + " " + money(p.amount)), h("span", { class: "row-sub" }, "Skipped, " + Calc.dayLabel(p.date))),
        h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", "data-unskip": p.id, onclick: function () {
          /* a plain deleted row: a bill that waits for proof is expected again, one that posts itself posts */
          doWithUndo([{ table: "payments", row: { id: p.id, del: new Date().toISOString(), skipped: "", undone: "yes" } }], name + " is expected again");
          redraw();
        } }, "Bring back"));
    });
  }

  function expectedSection(items) {
    var skipped = skippedRows();
    if (!items.length && !skipped.length) return null;
    var list = h("div", { class: "list", id: "expected" });
    items.forEach(function (x) {
      var late = Calc.daysBetween(x.date, today()) > 3;
      list.appendChild(h("div", { class: "row expected", "data-expected": x.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, expectedName(x) + " " + money(x.amount)),
          h("span", { class: "row-sub wrap" + (late ? " neg" : "") }, (late ? "Late, expected " : "Expected ") + Calc.dayLabel(x.date))),
        h("button", { class: "btn", type: "button", "data-once": "1", "data-paid": x.id, onclick: function () { settleExpected(x, false); } }, "Paid"),
        h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", "data-skip": x.id, onclick: function () { settleExpected(x, true); } }, "Skip")));
      var q = paidQuestion(x) || billQuestion(x);
      if (q) list.appendChild(q);
    });
    var box = h("div", null);
    if (items.length) box.appendChild(list);
    if (skipped.length) box.appendChild(h("div", { class: "list", id: "skipped" }, skipped));
    if (items.length) box.appendChild(h("p", { class: "note" }, "A bank message ticks these off. The money stays set aside until then."));
    return section(items.length ? "Expected, not confirmed" : "Skipped this month", box);
  }

  /* ---- the bank's own balance against the app's -------------------- */

  function readSms(r) {
    return Sms.read(r.text, r.sender, arrivedDay(r.ts));
  }

  function bankLine(acctId) {
    var a = S.model.index.acct[acctId];
    if (!a) return null;
    var nums = Sms.bare(a.sms || "").split(" ").filter(function (n) { return /^\d{4}$/.test(n); });
    if (!nums.length) return null;
    var mine = function (p) { return p.from.concat(p.to).some(function (n) { return nums.indexOf(n) >= 0; }); };
    var msgs = [];
    var waiting = 0;
    /* which rows came from a bank message, and the bank's time for it */
    var from = {};
    S.data.sms.forEach(function (r) {
      if (!r.text || !r.ts || r.status === "duplicate") return;
      var p = readSms(r);
      var time = p.date ? p.date + (p.time ? " " + ("0" + p.time).slice(-5) : "") : "";
      if (time) String(r.ref || "").split(",").concat(["sms-" + r.id, "tr-" + r.id, "fee-" + r.id]).forEach(function (id) { if (id) from[id] = time; });
      var open = !r.status || r.status === "waiting" || r.status === "review" || r.status === "unread" || r.status === "move";
      if (open && (mine(p) || r.acct === acctId || r.from_acct === acctId || r.to_acct === acctId) && p.type !== "code" && p.type !== "ignore") waiting++;
      if (p.balance !== null && p.type !== "declined" && mine(p)) msgs.push(p);
    });
    var card = acctId === cardAcctId() ? (S.cards || []).filter(function (c) { return c.acct === acctId; })[0] : null;
    var M = card ? S.model.current : latestMonth();
    var mo = S.model.byMonth[M];
    var x = Calc.bankCheck(msgs, card ? card.book : mo.acct[acctId] ? mo.acct[acctId].left : 0, waiting, { data: S.data, built: S.model, acct: acctId, month: M, at: from });
    if (!x) return null;
    var said = (card ? "Bank credit left " : "Bank ") + money(x.bank) + " on " + Calc.dayLabel(x.date);
    var since = Math.abs(x.since) > 0.004 ? ". Since then the app " + (x.since > 0 ? "added " : "took ") + money(Math.abs(x.since)) : "";
    var held = x.planned > 0.004 ? ". " + money(x.planned) + " planned for the card is not sent yet" : "";
    var out = { planned: x.planned };
    if (x.state === "matches") return Object.assign(out, { text: said + ", matches" + since + held, tone: "good" });
    if (x.state === "waiting") return Object.assign(out, { text: said + ". " + waiting + (waiting === 1 ? " message is" : " messages are") + " still waiting, so not compared yet", tone: "warn" });
    return Object.assign(out, {
      text: "Differs by " + money(Math.abs(x.diff)) + " since " + Calc.dayLabel(x.date) + (card ? ": credit left at the bank " : ": bank ") + money(x.bank) + ", app " + money(x.app) + since + held,
      next: x.diff > 0 ? "Something spent is not logged" : "Money that came in is not logged",
      tone: "bad",
    });
  }

  /* the line, and under a real difference the one thing to do next */
  function bankNote(acctId, id) {
    var b = bankLine(acctId);
    if (!b) return null;
    var line = h("p", { class: "note bankcheck" + (b.tone === "bad" ? " neg" : ""), id: id || "bank-check" }, b.text);
    if (!b.next) return line;
    var here = current && current.name === "acct" && current.args[0] === acctId;
    return h("div", null, line, h("a", { class: "bank-next", id: "bank-next", href: "#/acct/" + acctId, onclick: here ? function (ev) {
      ev.preventDefault();
      var box = document.getElementById("reconcile");
      if (box) box.scrollIntoView({ block: "start" });
    } : null }, b.next + (here ? ": fix it below" : ": fix it") + " ›"));
  }

  /** "N waiting to sync", with a tap to send now. */
  function syncBadge() {
    var n = S.hub.pendingCount();
    if (!n) return null;
    return h("button", { class: "syncbadge", type: "button", id: "sync-badge", onclick: function () {
      S.hub.sync().then(function (ok) { Kit.toast(ok ? "Synced" : S.hub.error || "Could not sync"); });
    } }, n + " waiting to sync", h("span", null, "Tap to send now"));
  }

  function sweepNow() {
    return Calc.sweepPlan(S.model, S.model.current, today(), S.data, function (id) { return S.hub.raw("payments", id); });
  }

  /* the bank transfer a move between two envelopes' accounts needs, or "" */
  function transferText(fromAcct, toAcct, amount) {
    return fromAcct && toAcct && fromAcct !== toAcct ? "Also transfer " + money(amount) + " in your bank: " + acctName(fromAcct) + " to " + acctName(toAcct) : "";
  }

  /* transfers of the moves already applied this cycle */
  function sweptTransfers() {
    var lines = S.data.moves
      .filter(function (m) { return m.note === "Sweep" && Calc.monthOf(Calc.dateOf(m)) === S.model.current && transferText(m.from_acct, m.to_acct, m.amount); })
      .map(function (m) { return h("div", { class: "sweep-row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, envName(m.from_env) + " to " + envName(m.to_env)), h("span", { class: "row-sub wrap" }, transferText(m.from_acct, m.to_acct, m.amount)))); });
    if (!lines.length) return null;
    return h("div", { class: "sweep", id: "sweep-transfers" },
      h("div", { class: "sweep-head" }, h("span", { class: "row-title" }, "Applied"), h("span", { class: "row-sub wrap" }, "Make these transfers if you have not yet")), lines);
  }

  /** In the last days before payday: spare money to the envelopes that run short. */
  function sweepCard(plan) {
    if (!plan.moves.length) return null;
    var box = h("div", { class: "sweep", id: "sweep-card" },
      h("div", { class: "sweep-head" }, h("span", { class: "row-title" }, "Tidy up before payday"), h("span", { class: "row-sub" }, plan.daysLeft + (plan.daysLeft === 1 ? " day" : " days") + " left. Suggested moves, one tap each.")));
    plan.moves.forEach(function (m) {
      var move = transferText(m.fromAcct, Calc.homeOf(S.model.index, m.to), m.amount);
      box.appendChild(h("div", { class: "sweep-row" },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, m.fromName + " to " + m.toName), h("span", { class: "row-sub" }, m.kind === "sweep" ? "Spare, goes to " + m.toName : "Covers a shortfall"), move ? h("span", { class: "row-sub wrap" }, move) : null),
        h("span", { class: "amt" }, money(m.amount)),
        h("button", { class: "btn", type: "button", "data-move": m.from + ">" + m.to, onclick: function () { applySweep([m]); } }, "Apply")));
    });
    if (plan.moves.length > 1) box.appendChild(h("div", { class: "btn-row", style: "padding:0 14px 12px" }, h("button", { class: "btn btn-primary", type: "button", id: "sweep-all", onclick: function () { applySweep(plan.moves); } }, "Apply all " + plan.moves.length)));
    return box;
  }

  function applySweep(moves) {
    var d = today();
    if (statusOf(Calc.monthOf(d)) === "closed") { Kit.toast("This month is closed."); return; }
    S.hub.putMany(moves.map(function (m) {
      return { table: "moves", row: { date: d, from_env: m.from, from_acct: m.fromAcct || "", to_env: m.to, to_acct: Calc.homeOf(S.model.index, m.to) || "", amount: m.amount, note: "Sweep" } };
    }));
    Kit.toast("Moved " + money(moves.reduce(function (s, m) { return s + m.amount; }, 0)));
    render();
  }

  function viewMonth(main) {
    if (!hasBooks()) return viewEmpty(main);
    var M = S.model.current;
    var mo = S.model.byMonth[M];
    var r = Calc.range(M);
    var daysLeft = Calc.daysBetween(today(), r.end) + 1;

    main.appendChild(
      h(
        "div",
        { class: "month-head" },
        h("h2", { class: "month-name" }, Calc.monthLabel(M)),
        h("span", { class: "month-range" }, Calc.dayLabel(r.start) + " to " + Calc.dayLabel(r.end) + ", " + daysLeft + (daysLeft === 1 ? " day" : " days") + " to payday")
      )
    );
    var smsB = smsBanner();
    if (smsB) main.appendChild(smsB);
    var payBanner = paydayBanner();
    if (payBanner) main.appendChild(payBanner);
    var badge = syncBadge();
    if (badge) main.appendChild(badge);
    var nc = statusCard();
    if (nc) main.appendChild(nc);
    var exp = expectedSection(S.expected);
    if (exp) main.appendChild(exp);
    var ask = carAskSection();
    if (ask) main.appendChild(ask);
    dailyCards(mo, M).forEach(function (c) {
      main.appendChild(c);
    });
    var sw = sweepCard(sweepNow());
    if (sw) main.appendChild(sw);
    var moved = sweptTransfers();
    if (moved) main.appendChild(moved);
    var tripBanner = tripsBanner();
    if (tripBanner) main.appendChild(tripBanner);
    visaBanners(main);
    if (mo && mo.totals.gap !== 0) {
      main.appendChild(
        h(
          "a",
          { class: "banner", "data-tone": "bad", href: "#/accounts" },
          h("span", { class: "banner-title" }, "Books out by " + money(mo.totals.gap)),
          h("span", { class: "banner-text" }, "Accounts and envelopes no longer add up to the same total. Something has an envelope but no account. Tap to see accounts.")
        )
      );
    }
    var unknown = S.model.issues.filter(function (i) {
      return i.kind === "unknown-envelope" && i.id;
    });
    if (unknown.length) {
      main.appendChild(
        h(
          "a",
          { class: "banner", "data-tone": "warn", href: "#/add/" + unknown[0].id },
          h("span", { class: "banner-title" }, unknown.length === 1 ? "A payment has no envelope" : unknown.length + " payments have no envelope"),
          h("span", { class: "banner-text" }, "\"" + unknown[0].env + "\" is not an envelope name, so it is counted in Remaining. Tap to choose one.")
        )
      );
    }

    S.model.issues.filter(function (i) { return i.kind === "bill-over" && i.month === M; }).forEach(function (i) {
      main.appendChild(h("a", { class: "banner", "data-tone": "bad", href: "#/env/" + i.env },
        h("span", { class: "banner-title" }, envName(i.env) + " is over its budget by " + money(i.over)),
        h("span", { class: "banner-text" }, "The extra comes out of Remaining when the month rolls. Tap to see the payments.")));
    });

    /* envelopes in each group; paid bills and empty envelopes fold into two rows at the bottom */
    var settledBills = [];
    var empties = [];
    GROUPS.concat(["Other"]).forEach(function (g) {
      var envs = activeEnvs().filter(function (e) {
        if (e.kind === "remaining") return false;
        return (GROUPS.indexOf(e.group) >= 0 ? e.group : "Other") === g;
      });
      if (g === "Funds" && S.model.index.remaining) envs.push(env(S.model.index.remaining));
      var shown = [];
      envs.forEach(function (e) {
        if (mo && isEmpty(e, mo)) (e.kind === "bill" ? settledBills : empties).push(e);
        else shown.push(e);
      });
      if (!shown.length) return;
      var list = h("div", { class: "list" });
      shown.forEach(function (e) { list.appendChild(envRow(e, mo, M)); });
      main.appendChild(section(g, list));
    });
    function foldBox(key, label, envs) {
      if (!envs.length) return;
      var open = foldState(key);
      var foldList = h("div", { class: "list", id: key + "-list", style: "margin-top:8px" });
      envs.forEach(function (e) { foldList.appendChild(envRow(e, mo, M)); });
      foldList.hidden = !open;
      var head = h("button", { type: "button", class: "fold", id: key + "-toggle", "aria-expanded": String(open), onclick: function () {
        var now = foldList.hidden;
        foldList.hidden = !now;
        head.setAttribute("aria-expanded", String(now));
        foldState(key, now);
      } }, h("span", null, label), h("span", { class: "fold-sub" }, envs.map(function (e) { return e.name; }).join(", ")));
      main.appendChild(h("section", { class: "section" }, head, foldList));
    }
    foldBox("empty", empties.length + " empty", empties);
    foldBox("settled", "Settled this month (" + settledBills.length + ")", settledBills);

    if (mo) {
      main.appendChild(
        h(
          "p",
          { class: "note", style: "margin:16px 0 0" },
          mo.totals.gap === 0
            ? "Books balance: accounts and envelopes agree. Your money: " + money(ownMoney(mo)) + (cardAcctId() ? ", the card not counted." : ".")
            : "Accounts " + money(mo.totals.accounts) + ", envelopes " + money(mo.totals.envelopes) + "."
        )
      );
    }
  }

  function viewEmpty(main) {
    main.appendChild(h("div", null, title("Set up your budget", "Bring in the books from your old budget app, or start with an empty set of envelopes.")));
    main.appendChild(primary("Bring in my old books", function () { go("/import"); }));
    main.appendChild(h("p", { class: "note", style: "margin-top:16px" }, "Starting fresh instead? Add accounts and envelopes from More, then Envelopes and accounts."));
  }

  /* ---------------------------------------------------------------- */
  /*  Envelope                                                         */
  /* ---------------------------------------------------------------- */

  function viewEnv(main, id) {
    var e = env(id);
    if (!e) return viewMissing(main);
    var M = S.model.current;
    var mo = S.model.byMonth[M];
    var o = (mo && mo.env[id]) || {};
    var st = statusOf(M);
    main.appendChild(back("Month"));
    main.appendChild(h("h1", { class: "page-title" }, e.name));
    var isCard = !!S.model.card && id === S.model.card.env && !!cardFigures(S.model.card.acct);
    main.appendChild(h("p", { class: "page-lead" }, isCard ? "Your credit card" : KIND_NAMES[e.kind] + (e.home_acct ? ", kept in " + acctName(e.home_acct) : "")));
    var v = o.visa;
    var gone = st === "closed" ? expiredRoom(o) : 0;
    var vleft = v ? Calc.r2(v.left - gone) : 0;
    function figure(n, label, id, bad) {
      return h("div", { class: "hero", id: id }, h("span", { class: "hero-value" + (n < 0 || bad ? " neg" : "") }, money(n), h("span", { class: "cur" }, "SAR")), h("span", { class: "hero-label" }, label));
    }
    if (v) main.appendChild(h("div", { class: "two-hero" }, figure(Math.abs(vleft), vleft < 0 ? "Visa over" : "Visa left", "hero-visa", vleft < 0), figure(v.cash, "In account", "hero-cash")));
    else if (isCard) {
      var cf = cardFigures(S.model.card.acct);
      main.appendChild(figure(cf.owedNow, "Card owes", "hero-owed"));
      main.appendChild(h("p", { class: "note", id: "credit-left" }, "Credit left " + money(cf.available) + " (not your money)"));
      if (visaOpen()) main.appendChild(h("div", { class: "list", style: "margin-bottom:12px" }, h("a", { class: "row-link", href: "#/visa", id: "open-visa" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, "Open the Visa screen")), chevron())));
    } else main.appendChild(figure(o.left || 0, "Left in " + Calc.monthLabel(M)));
    var sh = shortOf(id);
    if (sh) main.appendChild(h("a", { class: "banner", "data-tone": "bad", href: coverHref(sh), id: "env-short" },
      h("span", { class: "banner-title" }, shortText(sh)),
      h("span", { class: "banner-text" }, (sh.by ? sh.charges.map(function (x) { return x.name + " " + money(x.amount) + " on " + Calc.dayLabel(x.date) + (x.side === "card" ? " (Visa)" : ""); }).join(", ") + ". " : "") + "Tap to move money here.")));
    main.appendChild(h("div", { class: "btn-row env-actions" },
      h("a", { class: "btn btn-primary", href: "#/add?env=" + id, id: "env-add" }, "Add spending"),
      h("a", { class: "btn", href: sh ? coverHref(sh) : "#/move?from=" + id, id: "env-move" }, "Move money"),
      h("a", { class: "btn", href: "#/edit-env/" + id }, "Settings")));
    var here = expectedSection(S.expected.filter(function (x) { return x.env === id; }));
    if (here) main.appendChild(here);
    /* the editor for this envelope's share, right under its figures */
    if (visaOpen() && Calc.shareable(e)) {
      var mine = Calc.shareOf(S.data, M, id, monthBudget(id));
      var links = h("div", { class: "list", style: "margin-bottom:12px" }, h("a", { class: "row-link", href: "#/share/" + id, id: "share-row" },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, "From the Visa: " + (mine ? money(mine) : "none"))), chevron()));
      var roomed = visaLive() && st === "open";
      if (roomed) {
        var r = Calc.room(S.data, S.model, M);
        var roomFirst = (v ? v.cash : o.left || 0) < 0.005;
        links[roomFirst ? "insertBefore" : "appendChild"](h("a", { class: "row-link", href: "#/room/" + id, id: "room-row" },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, "Add from room"),
            h("span", { class: "row-sub" }, r.left === null ? "Room not set" : r.left < 0 ? "Over the room by " + money(-r.left) : "Room left " + money(r.left))), chevron()), roomFirst ? links.firstChild : undefined);
      }
      main.appendChild(links);
      var cash = roomed && roomCashNote(id);
      if (cash) main.appendChild(cash);
    }
    var advice = v && shareAdvice(id);
    if (advice) main.appendChild(h("p", { class: "note", id: "share-advice" }, advice));
    /* money sent for the card that it did not need: say where it is */
    var there = S.model.card && id !== S.model.card.env && visaLive() ? Calc.parked(S.data, S.model.card.env, M)[id] : null;
    if (there && there.amount > 0.005 && (paidShort(M) || !movesOf("vp1-" + M + "-").length)) main.appendChild(h("p", { class: "note", id: "kept-at" }, money(there.amount) + " of this is in " + acctName(there.acct) + ": it was sent for the Visa and the card did not need it."));

    var rows = h("div", { class: "list" });
    if (o.carry || o.opening) rows.appendChild(kv("Brought forward", money((o.carry || 0) + (o.opening || 0))));
    rows.appendChild(kv(e.kind === "remaining" ? "This month (salary less budgets)" : "Budget this month", money(o.budget || 0)));
    /* share money moved to the card is not "moved out" */
    var toCard = sentToCard(M, id);
    var moved = Calc.r2((o.moved || 0) + toCard);
    if (moved) rows.appendChild(kv(moved > 0 ? "Moved in" : "Moved out", money(Math.abs(moved))));
    if (toCard) rows.appendChild(kv("Sent to the Visa", money(toCard)));
    if (o.received) rows.appendChild(kv("Money in", money(o.received)));
    rows.appendChild(kv(v ? "Spent from the account" : "Spent", money(o.spent || 0)));
    if (v) {
      rows.appendChild(kv("Visa share this cycle", money(v.share)));
      if (v.adv) rows.appendChild(kv("From room this cycle", money(v.adv)));
      if (v.carry > 0) rows.appendChild(h("div", { class: "kv" }, h("span", null, money(v.carry) + " kept for later on the Visa")));
      else if (v.carry < 0) rows.appendChild(kv("Overspent on the Visa before", money(-v.carry)));
      rows.appendChild(kv("Charged on the Visa", money(v.charged)));
    }
    if (e.kind === "fund" && Calc.num(e.target)) rows.appendChild(kv("Target", money(e.target) + (e.target_date ? " by " + e.target_date : "")));
    var card = cardOf(id);
    if (card && M === S.model.current) {
      rows.appendChild(kv("Credit limit", money(card.limit)));
      rows.appendChild(kv("Available credit", money(card.available)));
      rows.appendChild(kv("Owed now", money(card.owedNow)));
      rows.appendChild(kv("On the open statement (cut " + Calc.dayLabel(card.nextCut) + ")", money(card.open)));
      if (card.closed > 0.005) rows.appendChild(kv("On a closed statement, unpaid", money(card.closed)));
    }
    if (e.kind === "bill" && e.on_payday === "yes") rows.appendChild(kv("Due", "On payday"));
    else if (e.kind === "bill" && Calc.num(e.due_day)) rows.appendChild(kv("Due day", String(e.due_day)));

    var editor = null;
    if (e.kind !== "remaining" && st === "open") {
      var inp = h("input", { class: "inline-input", inputmode: "decimal", value: String(Calc.num(budgetsOf(M)[id])) , "aria-label": "Budget for " + Calc.monthLabel(M)});
      var msg = errorLine();
      editor = section(
          "Budget for " + Calc.monthLabel(M) + " only",
          h(
            "div",
            null,
            h(
              "div",
              { class: "list" },
              h(
                "div",
                { class: "row" },
                h("div", { class: "row-main" }, h("span", { class: "row-title" }, "This month"), h("span", { class: "row-sub" }, "Standard month: " + money(e.standard))),
                inp,
                h(
                  "button",
                  {
                    class: "btn",
                    type: "button",
                    onclick: function () {
                      var n = readNumber(inp);
                      if (n === null || isNaN(n) || n < 0) {
                        msg.textContent = "Type an amount of 0 or more.";
                        return;
                      }
                      var blocked = lowerBlocked(M, id, n);
                      if (blocked) {
                        msg.textContent = blocked;
                        return;
                      }
                      S.hub.put("budgets", { id: M + "_" + id, month: M, env: id, amount: n });
                      Kit.toast(e.name + " is " + money(n) + " for " + Calc.monthLabel(M));
                      render();
                    },
                  },
                  "Save"
                )
              )
            ),
            msg,
            h("p", { class: "note" }, "To change every month from now on, edit the standard month in Plan.")
          )
        );
    }

    /* the same for planned purchases */
    var wants = purchasesOf(id);
    if (wants.length) {
      var first = purchasePlanOf(id).rows[0];
      main.appendChild(h("div", { class: "list", style: "margin-top:12px" }, h("a", { class: "row-link", href: "#/buy/" + id, id: "buy-link" },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, "Planned purchases (" + wants.length + ")"),
          h("span", { class: "row-sub" }, "Next: " + first.item.name + ", " + planText(first).replace(/^About /, "about ").replace("Ready now", "ready now"))),
        chevron())));
    }

    /* only an envelope that has a subscriptions list shows it; one is started from Settings */
    var subs = subsOf(id);
    if (subs.length) {
      var sl = h("a", { class: "row-link", href: "#/subs/" + id, id: "subs-link" },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, "Subscriptions (" + subs.length + ")"),
          h("span", { class: "row-sub" }, money(Calc.subsMonthly(subs).perMonth) + " a month, each on its own day")),
        chevron());
      main.appendChild(h("div", { class: "list", style: "margin-top:12px" }, sl));
    }

    var pays = paymentsIn(M, function (p) {
      return onEnv(p, id);
    });
    var moves = S.data.moves.filter(function (m) {
      return (m.from_env === id || m.to_env === id) && Calc.monthOf(Calc.dateOf(m)) === M;
    });
    main.appendChild(section("Spending this month", paymentList(pays, true, id)));
    var gone = skippedRows(id);
    if (gone.length) main.appendChild(section("Skipped this month", h("div", { class: "list" }, gone)));
    if (moves.length) main.appendChild(section("Moves this month", moveList(moves, id)));
    main.appendChild(section(null, fold("sums", "How this adds up", rows)));
    if (editor) main.appendChild(editor);
  }

  function paymentList(pays, hideEnv, envId) {
    var list = h("div", { class: "list" });
    if (!pays.length) {
      list.appendChild(h("div", { class: "empty" }, "No payments yet."));
      return list;
    }
    pays.forEach(function (p) {
      var amt = Calc.num(p.amount);
      var named = p.kind === "adjust" ? p.label : p.note || p.label;
      var titleText = p.kind === "opening" ? "Brought forward" : named || (amt < 0 ? "Money in" : "Spending");
      var bits = [Calc.dayLabel(Calc.dateOf(p))];
      if (!hideEnv && p.env) bits.push(envName(p.env));
      if (p.acct) bits.push(acctName(p.acct));
      if (p.label && p.label !== titleText) bits.push(p.label);
      if (p.note && p.note !== titleText) bits.push(p.note);
      if (p.source === "auto") bits.push("posted on its due day");
      var c = chargeOf(p);
      if (c) {
        if (c.parts.length) bits.push("for " + c.parts.map(function (x) { return envName(x.env); }).join(" and "));
        if (c.unsorted) bits.push("not sorted");
        /* on the envelope's screen a split charge shows its own part */
        if (envId && envId !== S.model.card.env) amt = partOf(c, envId);
      }
      if (S.hub.isPending("payments", p.id)) bits.unshift("waiting to send");
      list.appendChild(
        h(
          p.kind === "opening" ? "div" : "a",
          { class: "row-link", href: p.kind === "opening" ? null : (c ? "#/charge/" : "#/add/") + p.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title", dir: "auto" }, titleText), h("span", { class: "row-sub" }, bits.join(", "))),
          amountText(Math.abs(amt), amt < 0 ? "in" : "")
        )
      );
    });
    return list;
  }

  function moveList(moves, envId) {
    var list = h("div", { class: "list" });
    moves.forEach(function (m) {
      var out = envId ? m.from_env === envId : false;
      var from = m.from_env ? envName(m.from_env) : acctName(m.from_acct);
      var to = m.to_env ? envName(m.to_env) : acctName(m.to_acct);
      var said = from + " to " + to;
      var sub = Calc.dayLabel(Calc.dateOf(m)) + (m.note ? ", " + m.note : "");
      var same = m.from_env && m.from_env === m.to_env;
      if (same) {
        var accts = acctName(m.from_acct) + " to " + acctName(m.to_acct);
        said = accts;
        if (m.vshare === "park") {
          said = m.from_acct === cardAcctId() ? "Set aside for the Visa, in " + acctName(m.to_acct) : "Set aside for the Visa: " + accts;
          sub = Calc.dayLabel(Calc.dateOf(m));
        } else if (m.to_acct === cardAcctId() && m.vshare) said = "Paid to the Visa from " + acctName(m.from_acct);
      } else if (envId && m.from_env === envId && S.model.card && m.to_env === S.model.card.env && m.vshare) {
        said = "Paid to the Visa";
        sub = Calc.dayLabel(Calc.dateOf(m)) + (m.vshare === "yes" && moves.some(function (x) { return x.vshare === "park" && x.from_env === m.from_env; }) ? ", same money as set aside" : "");
      }
      list.appendChild(
        h(
          "a",
          { class: "row-link", href: "#/move/" + m.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title wraps" }, said), h("span", { class: "row-sub" }, sub)),
          amountText(Calc.num(m.amount), out || same ? "" : "in")
        )
      );
    });
    return list;
  }

  /* ---------------------------------------------------------------- */
  /*  Add or edit a payment                                            */
  /* ---------------------------------------------------------------- */

  /* most used in the last three cycles first; a card charge counts for the envelope it was sorted to */
  function usage() {
    var since = Calc.range(Calc.addMonths(S.model.current, -3)).start;
    var count = {};
    S.data.payments.forEach(function (p) {
      if (Calc.dateOf(p) < since || p.kind === "opening" || p.kind === "bill" || p.kind === "adjust" || p.kind === "income") return;
      var c = chargeOf(p);
      var ids = c ? c.parts.map(function (x) { return x.env; }) : [envOfPayment(p)];
      ids.forEach(function (id) { count[id] = (count[id] || 0) + 1; });
    });
    if (S.model.card) delete count[S.model.card.env];
    return count;
  }

  function usageOrder(count) {
    count = count || usage();
    return activeEnvs().sort(function (a, b) {
      return (count[b.id] || 0) - (count[a.id] || 0) || Calc.num(a.order) - Calc.num(b.order);
    });
  }

  var TOP_CHIPS = 6;

  function viewAdd(main, id, query) {
    var existing = id ? S.data.payments.filter(function (p) { return p.id === id; })[0] : null;
    if (id && !existing) return viewMissing(main);
    /* from: "" nothing picked, "home" the envelope's own account, else an account */
    var f = {
      dir: existing && Calc.num(existing.amount) < 0 ? "in" : "out",
      env: existing ? envOfPayment(existing) : query.env || "",
      from: existing ? existing.acct || "" : "",
      label: existing ? existing.label || "" : "",
      date: existing ? Calc.dateOf(existing) : today(),
      all: false,
    };
    if (f.env && !env(f.env)) f.env = "";

    main.appendChild(back("Back", existing ? "/" : query.env ? "/env/" + query.env : "/"));
    main.appendChild(h("h1", { class: "page-title" }, existing ? (f.dir === "in" ? "Money in" : "Spending") : "Add spending"));

    var dirToggle = h("div", { class: "toggle", role: "group", "aria-label": "Money out or in" });
    [["out", "Spent"], ["in", "Money in"]].forEach(function (d) {
      dirToggle.appendChild(
        h("button", { type: "button", "data-choice": "1", "aria-pressed": f.dir === d[0] ? "true" : "false", onclick: function () {
          f.dir = d[0];
          Array.prototype.forEach.call(dirToggle.children, function (b, i) { b.setAttribute("aria-pressed", i === (d[0] === "out" ? 0 : 1) ? "true" : "false"); });
          paintFrom();
        } }, d[1])
      );
    });
    main.appendChild(dirToggle);

    var amount = h("input", {
      class: "amount-input",
      id: "pay-amount",
      type: "text",
      inputmode: "decimal",
      autocomplete: "off",
      placeholder: "0.00",
      "aria-label": "Amount",
      value: existing ? String(Math.abs(Calc.num(existing.amount))) : "",
    });
    var acctSel = h("select", { class: "select", id: "pay-acct" });
    var payTop = h("div", { class: "pay-top" }, amount, h("label", { class: "pay-from" }, h("span", { class: "field-label" }, "Paid from"), acctSel));
    main.appendChild(payTop);
    liftOnKeyboard(amount, function () { return payTop; });

    var cardId = visaLive() ? S.model.card.acct : null;
    var cashAcct = S.model.index.accts.filter(function (a) { return a.type === "cash" && a.active !== "no"; })[0];
    var cashId = cashAcct ? cashAcct.id : null;
    function home() {
      return f.env ? Calc.homeOf(S.model.index, f.env) || "" : "";
    }
    function noCash() {
      var o = (S.model.byMonth[S.model.current] || { env: {} }).env[f.env];
      if (!o) return false;
      return (o.visa ? o.visa.cash : o.left) < 0.005;
    }
    /* the card is never picked for him, and an empty envelope cannot have paid by itself */
    function mustPick() {
      return !existing && !!f.env && !f.from && f.dir === "out" && (noCash() || (!!S.model.card && home() === S.model.card.acct));
    }
    /* said before saving, not found out after */
    function belowZero(acct) {
      var n = readNumber(amount);
      var mo = S.model.byMonth[S.model.current];
      if (existing || f.dir !== "out" || !(n > 0) || !mo || !mo.funded || acct === cardId) return "";
      var o = f.env && mo.env[f.env];
      if (cashId && acct === cashId && mo.acct[cashId] && n > mo.acct[cashId].left + 0.004) return cashAcct.name + " goes below zero: " + money(Calc.r2(mo.acct[cashId].left - n)) + ".";
      var had = o ? (o.visa ? o.visa.cash : o.left) : 0;
      return o && n > had + 0.004 ? envName(f.env) + " goes below zero in its account: " + money(Calc.r2(had - n)) + "." : "";
    }
    var quick = h("div", { class: "chips", role: "group", "aria-label": "Paid from", id: "pay-quick" });
    var fromNote = h("p", { class: "note", id: "pay-from-note" });
    var chips = {};
    function quickChip(key, label) {
      chips[key] = h("button", { type: "button", class: "chip", "data-choice": "1", "data-pick": key, onclick: function () {
        f.from = key === "visa" ? cardId : key === "cash" ? cashId : "home";
        acctSel.removeAttribute("data-typed");
        msg.textContent = "";
        paintFrom();
      } }, label);
      quick.appendChild(chips[key]);
    }
    if (cardId) quickChip("visa", acctName(cardId));
    quickChip("home", "Account");
    if (cashId) quickChip("cash", cashAcct.name);

    function paintFrom() {
      var own = home();
      var pick = mustPick();
      Kit.clear(acctSel);
      var first = pick ? "Choose" : own ? acctName(own) : "Envelope's account";
      acctSel.appendChild(h("option", { value: "" }, first));
      acctOptions(false).forEach(function (o) {
        if (o.value !== own || o.value === f.from || pick) acctSel.appendChild(h("option", { value: o.value }, o.label));
      });
      acctSel.value = f.from === "home" ? "" : f.from;
      acctSel.classList.toggle("need", pick);
      var actual = f.from === "home" ? own : f.from || (pick ? "" : own);
      chips.home.hidden = !own || own === cardId || own === cashId;
      if (own) chips.home.textContent = acctName(own);
      Object.keys(chips).forEach(function (k) {
        var id = k === "visa" ? cardId : k === "cash" ? cashId : own;
        chips[k].setAttribute("aria-pressed", actual && actual === id ? "true" : "false");
      });
      fromNote.textContent = pick ? (noCash() ? "No cash left in " + envName(f.env) + ". " : "") + "Tap where you paid from." : belowZero(actual);
    }
    acctSel.addEventListener("change", function () {
      /* "Choose" picked back is nothing picked */
      f.from = acctSel.value || (acctSel.options[0].textContent === "Choose" ? "" : "home");
      msg.textContent = "";
      paintFrom();
    });
    main.appendChild(quick);
    main.appendChild(fromNote);

    var envChips = h("div", { class: "chips", role: "group", "aria-label": "Envelope" });
    var labelChips = h("div", { class: "chips", role: "group", "aria-label": "Label" });
    var count = usage();
    var order = usageOrder(count);
    /* an envelope with nothing in it is not offered among the first */
    var cycle = S.model.byMonth[S.model.current];
    function has(e) {
      var o = cycle && cycle.funded ? cycle.env[e.id] : null;
      return !o || (o.visa ? Math.max(0, o.visa.cash) + Math.max(0, o.visa.left) : o.left) > 0.004;
    }
    var top = order.filter(has).concat(order.filter(function (e) { return !has(e); })).slice(0, TOP_CHIPS).map(function (e) { return e.id; });
    var first = "";

    function paintEnvs() {
      Kit.clear(envChips);
      var rest = 0;
      order.slice().sort(function (a, b) { return (b.id === first) - (a.id === first); }).forEach(function (e) {
        var shown = f.all || top.indexOf(e.id) >= 0 || f.env === e.id;
        if (!shown) rest++;
        envChips.appendChild(
          h("button", { type: "button", class: "chip", "data-choice": "1", "aria-pressed": f.env === e.id ? "true" : "false", "data-env": e.id, hidden: !shown, dir: "auto", onclick: function () {
            f.env = e.id;
            /* picked from the long list: it closes, and the pick shows first */
            if (f.all && top.indexOf(e.id) < 0) first = e.id;
            f.all = false;
            msg.textContent = "";
            paintEnvs();
            paintLabels();
            paintFrom();
          } }, e.name)
        );
      });
      if (rest) envChips.appendChild(h("button", { type: "button", class: "chip chip-more", id: "env-more", onclick: function () { f.all = true; paintEnvs(); } }, "More (" + rest + ")"));
    }
    var labelField = field("Label", labelChips);
    function paintLabels() {
      Kit.clear(labelChips);
      S.data.labels
        .slice()
        .sort(function (a, b) { return Calc.num(a.order) - Calc.num(b.order); })
        .filter(function (l) {
          var envs = String(l.envs || "").split(",").map(function (s) { return s.trim(); }).filter(String);
          return !envs.length || !f.env || envs.indexOf(f.env) >= 0;
        })
        .forEach(function (l) {
          labelChips.appendChild(
            h("button", { type: "button", class: "chip", "data-choice": "1", "aria-pressed": f.label === l.name ? "true" : "false", onclick: function () {
              f.label = f.label === l.name ? "" : l.name;
              paintLabels();
            } }, l.name)
          );
        });
      /* no heading with nothing under it */
      labelField.hidden = !labelChips.firstChild;
    }
    var msg = errorLine();
    paintEnvs();
    paintLabels();
    paintFrom();
    amount.addEventListener("input", paintFrom);

    main.appendChild(h("div", { style: "margin-top:12px" }, field("Envelope", envChips)));
    main.appendChild(labelField);
    var date = h("input", { class: "field-input", type: "date", value: f.date, id: "pay-date" });
    var note = h("input", { class: "field-input", type: "text", dir: "auto", value: existing ? existing.note || "" : "", placeholder: "Optional", id: "pay-note" });
    main.appendChild(h("div", { class: "two" }, field("Date", date), field("Note", note)));

    var save = primary(existing ? "Save changes" : "Save spending", function () {
      var n = readNumber(amount);
      if (n === null || isNaN(n) || n <= 0) {
        msg.textContent = "Type the amount, more than 0.";
        amount.focus();
        return;
      }
      if (!f.env) {
        msg.textContent = "Choose an envelope.";
        return;
      }
      if (mustPick()) {
        msg.textContent = "Tap where you paid from: the card, an account or cash.";
        return;
      }
      var d = date.value || today();
      var m = Calc.monthOf(d);
      if (statusOf(m) === "closed") {
        msg.textContent = Calc.monthLabel(m) + " is closed. Change the date, or reopen the month from History.";
        return;
      }
      var row = {
        date: d,
        env: f.env,
        acct: f.from === "home" ? "" : f.from,
        amount: f.dir === "in" ? -n : n,
        label: f.label,
        note: note.value.trim(),
        kind: existing ? (existing.kind === "bill" || existing.kind === "adjust" || existing.kind === "income" ? existing.kind : "spend") : f.dir === "in" ? "income" : "spend",
        source: existing ? existing.source || "" : "app",
      };
      if (existing) row.id = existing.id;
      if (existing && existing.vis && row.env !== envOfPayment(existing)) row.vis = "";
      function said() { return "Saved " + money(n) + (f.dir === "in" ? " into " : " from ") + envName(f.env); }
      function leave() { history.length > 1 ? history.back() : go("/"); }
      function store() {
        S.hub.put("payments", row);
        Kit.toast(said());
        leave();
      }
      var old = document.getElementById("add-same");
      if (old) old.remove();
      var hit = !existing && f.dir === "out" && loggedAlready({ how: "typed", env: env(f.env).kind === "bill" ? f.env : "", out: true, amount: n, acct: row.acct || home(), date: d })[0];
      if (!hit) {
        /* one short question, and only when something real may be this payment */
        var ask = !existing && f.dir === "out" && typedQuestion(row, n, d, said, store, leave);
        if (ask) return msg.parentNode.insertBefore(ask, msg);
        return store();
      }
      var was = hit.x;
      var box = question(money(was.amount) + " on " + Calc.dayLabel(Calc.dateOf(was)) + (was.note ? " (" + was.note + ")" : "") + " is already logged in " + envName(envOfPayment(was)) + ". Same payment?",
        "Yes, do not add it", "No, add this too", function () { Kit.toast("Not added: already logged"); go("/"); }, store, "add-same");
      msg.parentNode.insertBefore(box, msg);
    });
    main.appendChild(h("div", { class: "save-bar" }, msg, save));

    if (existing) {
      main.appendChild(
        h("div", { class: "btn-row", style: "margin-top:12px" }, Kit.confirmButton("Delete", "Tap again to delete", function () {
          if (statusOf(Calc.monthOf(Calc.dateOf(existing))) === "closed") {
            msg.textContent = "That month is closed. Reopen it from History to delete this.";
            return;
          }
          S.hub.remove("payments", existing.id);
          Kit.toast("Deleted");
          go("/");
        }))
      );
      if (existing.kind === "bill" && existing.source === "auto") {
        main.appendChild(h("p", { class: "note" }, "This bill posted itself on its due day at the budgeted amount. If the real bill was different, change the amount: the difference settles against Remaining at the end of the month."));
      }
    } else {
      setTimeout(function () {
        /* opening the screen is not the keyboard coming up: nothing scrolls */
        amount.setAttribute("data-auto", "1");
        amount.focus();
        amount.removeAttribute("data-auto");
      }, 50);
    }
  }

  /* a message still waiting that says this very amount, within 3 days */
  function waitingFor(n, d) {
    var best = null;
    S.data.sms.forEach(function (r) {
      if (!r.text || !(!r.status || r.status === "waiting" || r.status === "review") || /^(money-in|failed|notice)$/.test(r.reason || "")) return;
      var p = readSms(r);
      if (!/^(purchase|online|withdrawal|bill|transfer_out)$/.test(p.type) || !p.date || Math.abs(p.amount - n) > 0.004) return;
      var days = Math.abs(Calc.daysBetween(p.date, d));
      if (days <= 3 && (!best || days < best.days)) best = { row: r, said: p, days: days };
    });
    return best;
  }

  /*
   * He is saving a payment by hand. Asked here, once: is it the message that
   * is waiting, or else the bill still expected in this envelope? null when
   * neither is there.
   */
  function typedQuestion(row, n, d, said, store, leave) {
    var e = env(row.env);
    var bill = e.kind === "bill" ? S.coming.filter(function (x) { return !x.sub && x.env === row.env; })[0] : null;
    if (!row.id) row.id = Hub.newId();
    function asBill(x) {
      var at = Calc.settleDate(S.data, bill, d);
      return Object.assign(x, { id: bill.id, date: at, kind: "bill", label: "Bill", del: "" });
    }
    var w = waitingFor(n, d);
    var box;
    if (w) {
      var r = w.row;
      var acct = r.acct && S.model.index.acct[r.acct] ? r.acct : "";
      var src = acct || (w.said.from[0] && Sms.accountByNumber(S.model.index.accts, w.said.from[0]) || {}).id || "";
      box = question("A bank message for " + money(n) + " on " + Calc.dayLabel(w.said.date) + (w.said.merchant || w.said.biller ? " (" + (w.said.merchant || w.said.biller) + ")" : "") + (src ? ", from " + acctName(src) + "," : "") + " is waiting. Same payment?",
        "Yes, same payment", "No, another one",
        function () {
          var mine = Object.assign({}, row);
          /* the bank's account is the true one */
          var moved = src && src !== (mine.acct || Calc.homeOf(S.model.index, mine.env));
          if (src) mine.acct = src;
          if (bill) asBill(mine);
          var writes = [{ table: "payments", row: mine }].concat(bill ? lateWrites(bill, mine) : [], [{ table: "sms", row: { id: r.id, status: "matched", ref: mine.id, env: mine.env, amount: n, date: w.said.date } }]);
          settleSms(r, writes, said() + (moved ? ", paid from " + acctName(src) : "") + ", counted once");
          leave();
        },
        function () {
          S.hub.putMany([{ table: "payments", row: row }, { table: "sms", row: { id: r.id, notsame: String(r.notsame || "").split(",").filter(String).concat([row.id]).join(",") } }]);
          Kit.toast(said());
          leave();
        }, "add-same");
      box.setAttribute("data-sms-ask", r.id);
    } else if (bill) {
      box = question("Is this the " + expectedName(bill) + " bill (" + money(bill.amount) + ", due " + Calc.dayLabel(bill.date) + ")?",
        "Yes, it is the bill", "No, something else",
        function () {
          var mine = asBill(Object.assign({}, row));
          doWithUndo([{ table: "payments", row: mine }].concat(lateWrites(bill, mine)), "Counted as " + expectedName(bill));
          leave();
        },
        function () {
          row.notbill = "yes";
          store();
        }, "add-same");
      box.setAttribute("data-bill-ask", bill.id);
    }
    return box || null;
  }

  /* ---------------------------------------------------------------- */
  /*  Move money                                                       */
  /* ---------------------------------------------------------------- */

  /* where an envelope's money really is, own account first: share money set aside for the card is not it */
  function holderOf(envId, amount) {
    var M = S.model.current;
    var home = Calc.homeOf(S.model.index, envId) || "";
    var held = (S.model.byMonth[M] || {}).held || {};
    var parked = S.model.card && visaLive() ? Calc.parked(S.data, S.model.card.env, M)[envId] : null;
    function has(a) {
      return Calc.r2((held[envId + "|" + a] || 0) - (parked && parked.acct === a ? parked.amount : 0));
    }
    if (home && has(home) >= Math.max(amount || 0, 0.005)) return home;
    var best = home;
    S.model.index.accts.forEach(function (a) {
      if (a.id === cardAcctId() || a.active === "no") return;
      if (has(a.id) > Math.max(best ? has(best) : 0, 0.004)) best = a.id;
    });
    return best;
  }

  function viewMove(main, id, query) {
    var existing = id ? S.data.moves.filter(function (m) { return m.id === id; })[0] : null;
    if (id && !existing) return viewMissing(main);
    var M = S.model.current;
    var mo = S.model.byMonth[M] || { env: {}, acct: {} };
    var cardEnv = S.model.card ? S.model.card.env : "";
    main.appendChild(back("Back", query.from ? "/env/" + query.from : "/"));
    main.appendChild(h("div", null, title(existing ? "Move" : "Move money", "From one envelope or account to another. When the two accounts differ, make the same transfer in your bank apps.")));

    /* from a bank message: an envelope is suggested only when both sides have one, and the accounts stay the bank's */
    var sms = query.sms ? S.data.sms.filter(function (x) { return x.id === query.sms; })[0] : null;
    var guessFrom = onlyEnvOf(query.from_acct);
    var guessTo = onlyEnvOf(query.to_acct);
    if (sms && !(guessFrom && guessTo)) guessFrom = guessTo = "";
    var startFrom = query.from || guessFrom;
    var startTo = query.to || guessTo;
    var startAmount = query.amount || "";
    var plain = !existing && !sms && !query.from_acct && !query.to_acct && !query.to;
    /* a short envelope is where money is wanted, so it starts in To */
    if (plain && query.from) {
      var mine = shortOf(query.from);
      if (mine) {
        startTo = query.from;
        startFrom = "";
        startAmount = startAmount || mine.amount.toFixed(2);
      }
    } else if (plain && !query.amount) {
      var worst = ((S.look && S.look.short) || []).slice().sort(function (a, b) { return b.amount - a.amount; })[0];
      if (worst) startTo = worst.env;
    }

    function envChoices() {
      return [{ value: "", label: "No envelope (bank transfer only)" }].concat(activeEnvs().map(function (e) {
        var o = mo.env[e.id] || { left: 0 };
        var has = e.id === cardEnv ? "" : o.visa ? money(o.visa.cash) + (o.visa.left > 0.004 ? " + " + money(o.visa.left) + " Visa" : "") : money(o.left);
        return { value: e.id, label: e.name + (has ? " · " + has : "") };
      }));
    }
    function acctChoices() {
      return [{ value: "", label: "No bank transfer" }].concat(acctOptions(false).map(function (o) {
        return { value: o.value, label: o.label + (o.value === cardAcctId() || !mo.acct[o.value] ? "" : " · " + money(mo.acct[o.value].left)) };
      }));
    }
    var startFromAcct = existing ? existing.from_acct : query.from_acct || (startFrom && !sms ? holderOf(startFrom, Number(startAmount) || 0) : startFrom ? Calc.homeOf(S.model.index, startFrom) || "" : "");
    var fromEnv = select(envChoices(), existing ? existing.from_env : startFrom, { id: "mv-from-env" });
    var fromAcct = select(acctChoices(), startFromAcct, { id: "mv-from-acct" });
    var toEnv = select(envChoices(), existing ? existing.to_env : startTo, { id: "mv-to-env" });
    var toAcct = select(acctChoices(), existing ? existing.to_acct : startTo ? Calc.homeOf(S.model.index, startTo) || "" : query.to_acct || "", { id: "mv-to-acct" });
    var amount = numberInput(existing ? existing.amount : startAmount, { id: "mv-amount", placeholder: "0.00" });
    var date = h("input", { class: "field-input", type: "date", value: existing ? Calc.dateOf(existing) : query.date || today(), id: "mv-date" });
    var note = h("input", { class: "field-input", type: "text", dir: "auto", value: existing ? existing.note || "" : "", placeholder: "Optional", id: "mv-note" });
    var expl = h("div", { class: "move-result", id: "mv-result", "aria-live": "polite" });
    var fromHas = h("p", { class: "note", id: "mv-from-has" });
    var toHas = h("p", { class: "note", id: "mv-to-has" });
    var kindSel = select([{ value: "", label: "Extra money to the card" }, { value: "yes", label: "Its Visa share" }], existing ? existing.vshare || "" : "", { id: "mv-vshare" });
    var kindField = field("This money is", kindSel, "Extra money, like the rent share or one-off money, never shows as left on the Visa.");
    var msg = errorLine();
    /* the account follows the envelope until he, or the bank, has said which */
    var fromSaid = !!(existing || query.from_acct);
    fromEnv.addEventListener("change", function () {
      if (!(sms && query.from_acct)) {
        fromAcct.value = fromEnv.value ? holderOf(fromEnv.value, readNumber(amount) || 0) : "";
        fromSaid = false;
      }
      explain();
    });
    toEnv.addEventListener("change", function () {
      if (!(sms && query.to_acct)) toAcct.value = Calc.homeOf(S.model.index, toEnv.value) || "";
      explain();
    });
    fromAcct.addEventListener("change", function () { fromSaid = true; explain(); });
    kindSel.addEventListener("change", explain);
    toAcct.addEventListener("change", explain);
    amount.addEventListener("input", function () {
      if (!fromSaid && !sms && fromEnv.value) fromAcct.value = holderOf(fromEnv.value, readNumber(amount) || 0);
      explain();
    });
    /* the amount and what it does sit together, above the keyboard */
    liftOnKeyboard(amount, function () { return amountRow; });

    /* a share is asked about only while part of it has not been sent */
    function shareMove() {
      if (!visaLive() || toEnv.value !== cardEnv) return false;
      var e = env(fromEnv.value);
      if (!e || !Calc.shareable(e)) return false;
      if (existing && existing.vshare === "yes") return true;
      var v = (mo.env[e.id] || {}).visa;
      return !!v && v.held + Math.max(0, -v.carry) > 0.004;
    }

    /* cash that is not there because it is already on the card */
    function onCard() {
      var o = mo.env[fromEnv.value];
      if (existing || sms || !o || !o.visa || !toEnv.value || toEnv.value === cardEnv || toEnv.value === fromEnv.value) return null;
      var n = readNumber(amount);
      if (!(o.visa.left > 0.004) || !(n > Math.max(0, o.visa.cash) + 0.004)) return null;
      return { cash: Math.max(0, o.visa.cash), card: o.visa.left };
    }

    function hasLine(envId, acctId) {
      var bits = [];
      var o = mo.env[envId];
      if (o && envId !== cardEnv) {
        if (o.visa) bits.push(envName(envId) + " has " + money(o.visa.cash) + " in the account and " + money(Math.abs(o.visa.left)) + (o.visa.left < 0 ? " over" : "") + " on the Visa.");
        else bits.push(envName(envId) + " has " + money(o.left) + ".");
      }
      if (acctId === cardAcctId() && acctId) bits.push("The card owes " + money(Calc.cardOwes(S.model, M)) + ".");
      else if (mo.acct[acctId]) bits.push(acctName(acctId) + " has " + money(mo.acct[acctId].left) + ".");
      return bits.join(" ");
    }

    /* up to three envelopes whose own cash covers it, a tap each. Never bills, funds or what is committed. */
    function fromChips(n, id) {
      var others = activeEnvs().map(function (e) {
        var o = mo.env[e.id] || { left: 0 };
        /* what is still due from it this cycle is not spare */
        var due = (((S.look || {}).dated || {})[e.id] || []).reduce(function (s, x) { return o.visa && x.side === "card" ? s : Calc.r2(s + x.amount); }, 0);
        return { id: e.id, name: e.name, kind: e.kind, group: e.group, has: Calc.r2((o.visa ? o.visa.cash : o.left) - due) };
      }).filter(function (x) { return x.id !== fromEnv.value && x.id !== toEnv.value && x.id !== cardEnv && x.kind !== "bill" && x.kind !== "fund" && x.group !== "Committed" && x.has >= n - 0.004; }).sort(function (a, b) { return b.has - a.has; }).slice(0, 3);
      if (!others.length) return;
      expl.appendChild(h("div", { class: "chips", id: id }, others.map(function (x) {
        return h("button", { type: "button", class: "chip", "data-from": x.id, onclick: function () {
          fromEnv.value = x.id;
          fromEnv.dispatchEvent(new Event("change", { bubbles: true }));
        } }, "From ", h("bdi", null, x.name), " (" + money(x.has) + ")");
      })));
    }

    function line(text, cls) {
      expl.appendChild(h("p", { class: "note" + (cls ? " " + cls : "") }, text));
    }

    function explain() {
      /* an old complaint about the last choice goes with it */
      msg.textContent = "";
      kindField.hidden = !shareMove();
      fromHas.textContent = hasLine(fromEnv.value, fromAcct.value);
      toHas.textContent = hasLine(toEnv.value, toAcct.value);
      Kit.clear(expl);
      var n = readNumber(amount);
      var stuck = onCard();
      var from = mo.env[fromEnv.value];
      if (stuck) {
        line("Only " + money(stuck.cash) + " of " + envName(fromEnv.value) + " is in an account. " + money(stuck.card) + " is already on the Visa and cannot be moved." + (stuck.cash > 0.004 ? " Move up to " + money(stuck.cash) + ", or take it from another envelope." : " Take it from another envelope."), "neg");
        fromChips(n, "mv-instead");
        return;
      }
      if (n > 0 && !existing && !sms && !fromEnv.value && !fromAcct.value && toEnv.value) fromChips(n, "mv-from-chips");
      if (n > 0 && !existing && (fromEnv.value || fromAcct.value)) {
        var after = [];
        if (from && fromEnv.value !== toEnv.value && fromEnv.value !== cardEnv) {
          var had = from.visa ? from.visa.cash : from.left;
          after.push(envName(fromEnv.value) + " " + money(had) + " becomes " + money(Calc.r2(had - n)));
        }
        if (toEnv.value === cardEnv && toEnv.value !== fromEnv.value) {
          var owes = Calc.cardOwes(S.model, M);
          after.push("card balance " + money(owes) + " becomes " + money(Math.max(0, Calc.r2(owes - n))));
        } else if (mo.env[toEnv.value] && fromEnv.value !== toEnv.value) {
          var t = mo.env[toEnv.value];
          var was = t.visa ? t.visa.cash : t.left;
          after.push(envName(toEnv.value) + " " + money(was) + " becomes " + money(Calc.r2(was + n)));
        }
        if (!fromEnv.value && !toEnv.value && mo.acct[fromAcct.value] && mo.acct[toAcct.value] && fromAcct.value !== toAcct.value) {
          after.push(acctName(fromAcct.value) + " " + money(mo.acct[fromAcct.value].left) + " becomes " + money(Calc.r2(mo.acct[fromAcct.value].left - n)));
          after.push(acctName(toAcct.value) + " " + money(mo.acct[toAcct.value].left) + " becomes " + money(Calc.r2(mo.acct[toAcct.value].left + n)));
        }
        if (after.length) line("After: " + after.join("; ") + ".", "result");
      }
      if (from && from.visa && toEnv.value === cardEnv && !existing && from.visa.held < 0.005 && from.visa.moved > 0.004) line(money(from.visa.moved) + " of " + envName(fromEnv.value) + " has already been sent to the Visa.", "warn");
      /* more for the card than the envelope holds in its account */
      if (from && toEnv.value === cardEnv && fromEnv.value !== cardEnv && !existing && n > 0) {
        var has = Calc.r2(Math.max(0, from.visa ? from.visa.cash : from.left) + (from.visa && kindSel.value === "yes" ? from.visa.held : 0));
        if (n > has + 0.004) {
          line(envName(fromEnv.value) + " has only " + money(has) + " in its account. This would take it below zero.", "neg");
          var e = env(fromEnv.value);
          if (visaLive() && e && Calc.shareable(e)) expl.appendChild(h("div", { class: "btn-row" }, h("a", { class: "btn", id: "mv-room", href: "#/room/" + e.id + "?amount=" + Calc.r2(n - has) }, "Add from room")));
        }
      }
      if (fromAcct.value && toAcct.value && fromAcct.value !== toAcct.value) line("Transfer it in your bank apps: " + acctName(fromAcct.value) + " to " + acctName(toAcct.value) + ".");
      if (fromAcct.value && toAcct.value && fromAcct.value === toAcct.value) line("Both sides are in " + acctName(fromAcct.value) + ", so no bank transfer is needed.");
    }

    var amountRow = h("div", { class: "two amount-row" }, field("Amount", amount), field("Date", date));
    /* how much and what it does come first: from a short envelope, one chip and Move money */
    main.appendChild(amountRow);
    main.appendChild(expl);
    main.appendChild(section("From", h("div", null, field("Envelope", fromEnv), field("Account", fromAcct), fromHas)));
    main.appendChild(section("To", h("div", null, field("Envelope", toEnv), field("Account", toAcct), toHas)));
    main.appendChild(kindField);
    main.appendChild(field("Note", note));
    explain();
    main.appendChild(
      h("div", { class: "save-bar" }, msg, primary(existing ? "Save changes" : "Move money", function () {
        var n = readNumber(amount);
        if (n === null || isNaN(n) || n <= 0) {
          msg.textContent = "Type the amount, more than 0.";
          return;
        }
        if (!fromEnv.value && !fromAcct.value) { msg.textContent = "Choose where the money comes from."; return; }
        if (!toEnv.value && !toAcct.value) { msg.textContent = "Choose where the money goes."; return; }
        if (!!fromEnv.value !== !!toEnv.value) { msg.textContent = "Choose an envelope on both sides, or on neither (a move between accounts only)."; return; }
        if (!!fromAcct.value !== !!toAcct.value) { msg.textContent = "Choose an account on both sides, or on neither (a change of purpose only)."; return; }
        if (fromEnv.value === toEnv.value && fromAcct.value === toAcct.value) { msg.textContent = "The two sides are the same."; return; }
        if (onCard()) { explain(); msg.textContent = "That money is on the Visa, so it cannot be moved. See above."; return; }
        var d = date.value || today();
        if (statusOf(Calc.monthOf(d)) === "closed") { msg.textContent = Calc.monthLabel(Calc.monthOf(d)) + " is closed. Change the date."; return; }
        var row = { date: d, from_env: fromEnv.value, from_acct: fromAcct.value, to_env: toEnv.value, to_acct: toAcct.value, amount: n, note: note.value.trim() };
        if (existing) row.id = existing.id;
        if (shareMove()) row.vshare = kindSel.value;
        else if (existing && existing.vshare) row.vshare = "";
        if (!row.id) row.id = sms ? "tr-" + sms.id : Hub.newId();
        /* a message has logged this very transfer: asked, not moved twice */
        if (!existing && !sms && row.from_acct && row.to_acct && row.from_acct !== row.to_acct && !S.movedAnyway) {
          var refs = linkedRefs();
          var twin = S.data.moves.filter(function (m) {
            return refs[m.id] && m.from_acct === row.from_acct && m.to_acct === row.to_acct &&
              Calc.isSameMoney({ how: "move", out: true, amount: n, date: d }, { type: "move", out: true, amount: Calc.num(m.amount), date: Calc.dateOf(m) }) !== "no";
          })[0];
          if (twin) {
            var old = document.getElementById("move-same");
            if (old) old.remove();
            var self = this;
            msg.parentNode.insertBefore(question("A bank message already logged " + money(twin.amount) + " from " + acctName(twin.from_acct) + " to " + acctName(twin.to_acct) + " on " + Calc.dayLabel(Calc.dateOf(twin)) + ". Same transfer?",
              "Yes, do not add it", "No, another one", function () { Kit.toast("Not added: already logged"); go("/"); }, function () { S.movedAnyway = true; self.click(); }, "move-same"), msg);
            return;
          }
        }
        S.movedAnyway = false;
        /* one write, so nothing matches the new move to another waiting message in between */
        var writes = [{ table: "moves", row: row }];
        if (sms) {
          writes.push({ table: "sms", row: { id: sms.id, status: "move-ok", ref: row.id } });
          var fee = feeRow(sms, d, row.from_acct);
          if (fee) writes.push(fee);
        }
        S.hub.putMany(writes);
        Kit.toast("Moved " + money(n));
        history.length > 1 ? history.back() : go("/");
      }))
    );
    if (existing) {
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, Kit.confirmButton("Delete move", "Tap again to delete", function () {
        S.hub.remove("moves", existing.id);
        Kit.toast("Move deleted");
        go("/");
      })));
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Accounts                                                         */
  /* ---------------------------------------------------------------- */

  function latestMonth() {
    return S.model.months[S.model.months.length - 1];
  }

  /* the money in his own accounts: the card's free credit is the bank's */
  function ownMoney(mo) {
    var id = cardAcctId();
    return Calc.r2(mo.totals.accounts - (id && mo.acct[id] ? mo.acct[id].left : 0));
  }

  function cardText(mo, id) {
    var now = mo.month === S.model.current;
    var owes = now ? Calc.cardOwes(S.model, mo.month) : Math.max(0, Calc.r2(S.model.card.limit - mo.acct[id].left));
    return "Card owes " + money(owes) + ", credit left " + money(mo.acct[id].left - (now ? S.model.cardLine : 0)) + " (not your money)";
  }

  function bankRow(acctId) {
    var b = bankLine(acctId);
    return b ? h("span", { class: "row-sub wrap bankcheck" + (b.tone === "bad" ? " neg" : "") }, b.text + (b.next ? ". " + b.next + ": tap to fix it" : "")) : null;
  }

  function viewAccounts(main) {
    if (!hasBooks()) return viewEmpty(main);
    var M = latestMonth();
    var mo = S.model.byMonth[M];
    main.appendChild(h("div", null, title("Accounts", "Where your money sits right now, by the books. Tap one to check it against your bank.")));
    var list = h("div", { class: "list" });
    var cardId = cardAcctId();
    S.model.index.accts.forEach(function (a) {
      var o = mo.acct[a.id];
      if (a.id === cardId || (a.active === "no" && Math.abs(o.left) < 0.005)) return;
      list.appendChild(
        h("a", { class: "row-link", href: "#/acct/" + a.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, a.name), h("span", { class: "row-sub" }, (a.bank || "") + (a.type && a.type !== "bank" ? ", " + a.type : "")),
            bankRow(a.id)),
          amountText(o.left, Math.abs(o.left) < 0.005 ? "muted" : ""), chevron())
      );
    });
    main.appendChild(list);
    var mine = h("div", { class: "list", style: "margin-top:16px", id: "own-money" },
      kv("Your money", money(ownMoney(mo))),
      kv("Difference", mo.totals.gap === 0 ? "None, the books balance" : money(mo.totals.gap))
    );
    main.appendChild(mine);
    if (cardId) {
      var owes = cardText(mo, cardId);
      main.appendChild(section("The card", h("div", { class: "list" }, h("a", { class: "row-link", href: "#/acct/" + cardId, id: "card-row" },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, acctName(cardId)), h("span", { class: "row-sub wrap" }, owes),
          bankRow(cardId)), chevron()))));
    }
    var res = S.model.reserves;
    if (res.length) {
      var rl = h("div", { class: "list" });
      res.forEach(function (r) {
        rl.appendChild(h("a", { class: "row-link", href: "#/reserves" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, r.name)), amountText(r.balance), chevron()));
      });
      main.appendChild(section("Reserves, kept outside the month", rl));
    }
  }

  function viewAccount(main, id) {
    var a = S.model.index.acct[id];
    if (!a) return viewMissing(main);
    var M = latestMonth();
    var o = S.model.byMonth[M].acct[id];
    main.appendChild(back("Accounts", "/accounts"));
    main.appendChild(h("h1", { class: "page-title" }, a.name));
    main.appendChild(h("div", { class: "hero" }, h("span", { class: "hero-value" }, money(o.left - (id === cardAcctId() && M === S.model.current ? S.model.cardLine : 0)), h("span", { class: "cur" }, "SAR")), h("span", { class: "hero-label" }, id === cardAcctId() ? "Credit left, " + Calc.monthLabel(M) + ". " + cardText(S.model.byMonth[M], id) : "By the books, " + Calc.monthLabel(M))));
    var rows = h("div", { class: "list" });
    if (o.carry || o.opening) rows.appendChild(kv("Brought forward", money(o.carry + o.opening)));
    rows.appendChild(kv("Payday", money(o.funding)));
    if (o.moved) rows.appendChild(kv(o.moved > 0 ? "Moved in" : "Moved out", money(Math.abs(o.moved))));
    if (o.received) rows.appendChild(kv("Money in", money(o.received)));
    rows.appendChild(kv("Spent", money(o.spent)));
    var checked = bankNote(id);
    if (checked) main.appendChild(checked);
    main.appendChild(rows);
    var unsent = id === cardAcctId() ? (bankLine(id) || {}).planned || 0 : 0;
    var block = reconcileBlock(id, M, Calc.r2(o.left - unsent), render);
    block.id = "reconcile";
    if (unsent > 0.004) block.appendChild(h("p", { class: "note" }, money(unsent) + " planned for the card and not sent yet is not counted here."));
    main.appendChild(block);
    var pays = paymentsIn(M, function (p) {
      var acct = p.acct || Calc.homeOf(S.model.index, envOfPayment(p));
      return acct === id && p.kind !== "opening";
    });
    main.appendChild(section("Spending this month", paymentList(pays, false)));
  }

  /**
   * Type what the bank shows; a difference becomes one adjustment payment in
   * the envelope you choose, dated inside the month being checked.
   */
  function reconcileBlock(acctId, M, book, onDone) {
    var bank = numberInput("", { placeholder: "What your bank app shows", "aria-label": "Bank balance for " + acctName(acctId) });
    var envSel = select(envOptions(false), S.model.index.remaining || "", { "aria-label": "Envelope for the difference" });
    var out = h("p", { class: "note" });
    var msg = errorLine();
    var fixBtn = h("button", { class: "btn", type: "button", hidden: true }, "Fix the difference");
    function check() {
      var n = readNumber(bank);
      fixBtn.hidden = true;
      if (n === null) { out.textContent = ""; return; }
      if (isNaN(n)) { out.textContent = "Type a number."; return; }
      var gap = Calc.r2(book - n);
      if (gap === 0) { out.textContent = "Matches the books exactly."; return; }
      out.textContent = gap > 0
        ? "The bank has " + money(gap) + " less than the books: something was spent and not logged."
        : "The bank has " + money(-gap) + " more than the books: money came in that was not logged.";
      fixBtn.hidden = false;
    }
    bank.addEventListener("input", check);
    fixBtn.addEventListener("click", function () {
      var n = readNumber(bank);
      var gap = Calc.r2(book - n);
      var r = Calc.range(M);
      var d = today() > r.end ? r.end : today() < r.start ? r.start : today();
      var pid = Hub.newId();
      S.hub.putMany([
        { table: "payments", row: { id: pid, date: d, env: envSel.value, acct: acctId, amount: gap, label: "Adjustment", note: "Bank showed " + money(n), kind: "adjust", source: "app" } },
        { table: "reconciles", row: { id: M + "_" + acctId, month: M, acct: acctId, bank_balance: n, book_balance: book, fix: pid } },
      ]);
      Kit.toast(acctName(acctId) + " now matches the bank");
      if (onDone) onDone();
    });
    var save = h("button", { class: "btn", type: "button", onclick: function () {
      var n = readNumber(bank);
      if (n === null || isNaN(n)) { msg.textContent = "Type the bank balance first."; return; }
      if (Calc.r2(book - n) !== 0) { msg.textContent = "There is a difference. Choose an envelope for it and press Fix the difference."; return; }
      S.hub.put("reconciles", { id: M + "_" + acctId, month: M, acct: acctId, bank_balance: n, book_balance: book, fix: "" });
      Kit.toast(acctName(acctId) + " checked");
      if (onDone) onDone();
    } }, "Matches");
    return section("Check against your bank", h("div", null,
      field("Balance in your bank app", bank),
      out,
      field("Put any difference in", envSel),
      h("div", { class: "btn-row" }, save, fixBtn),
      msg));
  }

  /* ---------------------------------------------------------------- */
  /*  Payday                                                           */
  /* ---------------------------------------------------------------- */

  function viewPayday(main, step) {
    if (!hasBooks()) return viewEmpty(main);
    var M = S.model.current;
    var open = S.data.months.filter(function (r) { return r.status === "open"; }).map(function (r) { return r.id; }).sort();
    var closing = open.length && open[0] < M ? open[0] : null;
    var opening = statusOf(M) === "open" || statusOf(M) === "closed" ? null : M;
    if (!step) step = closing ? "check" : opening ? "open" : "transfers";

    var order = ["check", "close", "open", "transfers"];
    var bar = h("div", { class: "steps", "aria-hidden": "true" });
    order.forEach(function (s, i) {
      bar.appendChild(h("span", { "data-on": i <= order.indexOf(step) ? "yes" : null }));
    });
    main.appendChild(back("Month"));
    main.appendChild(h("h1", { class: "page-title" }, "Payday"));
    main.appendChild(bar);

    if (step === "check") return paydayCheck(main, closing || open[0] || M);
    if (step === "close") return paydayClose(main, closing);
    if (step === "open") return paydayOpen(main, opening || M);
    return paydayTransfers(main, M);
  }

  function paydayCheck(main, m) {
    var mo = S.model.byMonth[latestMonth()];
    main.appendChild(h("p", { class: "page-lead" }, "Step 1 of 4: check each account against your bank app. Do this before you move the new salary around. For the account your salary lands in, type the balance without the salary."));
    var done = {};
    S.data.reconciles.forEach(function (r) { if (r.month === m) done[r.acct] = r; });
    var list = h("div", { class: "list" });
    S.model.index.accts.forEach(function (a) {
      if (a.active === "no") return;
      var o = mo.acct[a.id];
      var r = done[a.id];
      list.appendChild(h("a", { class: "row-link", href: "#/payday-acct/" + a.id + "/" + m },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, a.name), h("span", { class: "row-sub" }, r ? "Checked: bank " + money(r.bank_balance) : "Not checked yet")),
        amountText(o.left, r ? "in" : ""), chevron()));
    });
    main.appendChild(list);
    main.appendChild(h("p", { class: "note" }, "You can skip any account. Checking is what keeps the books honest, though."));
    main.appendChild(h("div", { class: "save-bar" }, primary("Next: close " + Calc.monthLabel(m), function () { go("/payday/close"); })));
  }

  function viewPaydayAcct(main, acctId, m) {
    var a = S.model.index.acct[acctId];
    if (!a) return viewMissing(main);
    var book = S.model.byMonth[latestMonth()].acct[acctId].left;
    main.appendChild(back("Payday", "/payday/check"));
    main.appendChild(h("h1", { class: "page-title" }, a.name));
    main.appendChild(h("div", { class: "hero" }, h("span", { class: "hero-value" }, money(book), h("span", { class: "cur" }, "SAR")), h("span", { class: "hero-label" }, "By the books")));
    main.appendChild(reconcileBlock(acctId, m, book, function () { go("/payday/check"); }));
  }

  function paydayClose(main, m) {
    if (!m) {
      main.appendChild(h("p", { class: "page-lead" }, "There is no month waiting to be closed."));
      main.appendChild(primary("Next: open " + Calc.monthLabel(S.model.current), function () { go("/payday/open"); }));
      return;
    }
    var mo = S.model.byMonth[m];
    var billsLeft = 0;
    var rolling = [];
    var cardEnv = S.model.card ? S.model.card.env : "";
    activeEnvs().forEach(function (e) {
      var o = mo.env[e.id];
      /* the card's free credit is not money of his, so it carries nothing over */
      if (!o || e.id === cardEnv) return;
      var sides = [];
      if (e.kind === "bill") {
        billsLeft += o.left - (o.visa ? o.visa.held + o.visa.kept : 0);
        return;
      }
      if (o.visa) {
        var left = Calc.r2(o.visa.left - expiredRoom(o));
        if (Math.abs(left) >= 0.005) sides.push(money(Math.abs(left)) + (left < 0 ? " over on the Visa" : " on the Visa"));
        if (Math.abs(o.visa.cash) >= 0.005) sides.push(money(o.visa.cash) + " in the account");
      } else if (e.kind !== "remaining" && Math.abs(o.left) >= 0.005) sides.push(money(o.left));
      if (sides.length) rolling.push(h("div", { class: "kv", "data-carry": e.id }, h("span", { dir: "auto" }, e.name), h("span", null, sides.map(function (x) { return h("span", { class: "carry-side" }, x); }))));
    });
    main.appendChild(h("p", { class: "page-lead" }, "Step 2 of 4: close " + Calc.monthLabel(m) + ". Once closed, nothing new can be dated into it unless you reopen it."));
    main.appendChild(h("div", { class: "list" },
      kv("Remaining at the end", money(mo.env[S.model.index.remaining].left)),
      kv("Left in bills, going to Remaining", money(billsLeft)),
      kv("Books balance", mo.totals.gap === 0 ? "Yes" : "Out by " + money(mo.totals.gap))
    ));
    if (rolling.length) main.appendChild(section("Carrying over", h("div", { class: "list", id: "carrying" }, rolling)));
    var unconfirmed = S.expected.filter(function (x) { return x.month === m; });
    if (unconfirmed.length) main.appendChild(section("Still not confirmed", h("div", { id: "close-expected" },
      h("div", { class: "list" }, unconfirmed.map(function (x) { return kv(expectedName(x), money(x.amount)); })),
      h("p", { class: "note" }, "They stay on the Month screen until a bank message or your tap."))));
    var waiting = smsWaiting();
    if (waiting.length) main.appendChild(section(waiting.length === 1 ? "1 bank message still waiting" : waiting.length + " bank messages still waiting", h("div", { class: "list", id: "close-messages" }, waiting.map(function (r) {
      return h("a", { class: "row-link", href: "#/inbox" }, h("div", { class: "row-main" }, h("span", { class: "row-title", dir: "auto" }, smsHead(r))), amountText(Calc.num(r.moved || r.amount)), chevron());
    }))));
    main.appendChild(h("div", { class: "save-bar" }, primary("Close " + Calc.monthLabel(m), function () {
      /* bills that fell due in this month and were never posted go in first */
      var posts = Calc.duePosts(S.data, today(), function (id) { return S.hub.raw("payments", id); }).filter(function (p) {
        return Calc.monthOf(p.date) === m;
      });
      var items = posts.map(function (p) { return { table: "payments", row: p }; });
      items.push({ table: "months", row: { id: m, month: m, status: "closed", closed: new Date().toISOString() } });
      S.hub.putMany(items);
      Kit.toast(Calc.monthLabel(m) + " is closed");
      go("/payday/open");
    })));
  }

  function paydayOpen(main, m) {
    var plan = Calc.planFor(S.data, m);
    var already = statusOf(m) === "open" || statusOf(m) === "closed";
    main.appendChild(h("p", { class: "page-lead" }, "Step 3 of 4: open " + Calc.monthLabel(m) + ". " + (plan.fromDraft ? "These figures come from the plan you prepared for it." : "These figures come from your standard month.") + " Change anything for this month only."));
    if (already) {
      main.appendChild(h("p", { class: "note" }, Calc.monthLabel(m) + " is already open. Change its budget from Plan."));
      main.appendChild(primary("Next: transfers", function () { go("/payday/transfers"); }));
      return;
    }
    var salary = numberInput(plan.salary || "", { id: "open-salary" });
    main.appendChild(field("Salary this month", salary));
    var inputs = {};
    var remLine = h("span", null);
    function total() {
      var sum = 0;
      Object.keys(inputs).forEach(function (k) { sum += readNumber(inputs[k]) || 0; });
      var s = readNumber(salary) || 0;
      remLine.textContent = money(s - sum);
    }
    GROUPS.concat(["Other"]).forEach(function (g) {
      var envs = activeEnvs().filter(function (e) {
        return e.kind !== "remaining" && (GROUPS.indexOf(e.group) >= 0 ? e.group : "Other") === g;
      });
      if (!envs.length) return;
      var list = h("div", { class: "list" });
      envs.forEach(function (e) {
        var inp = h("input", { class: "inline-input", inputmode: "decimal", value: String(Calc.num(plan.budgets[e.id])), "aria-label": e.name, "data-env": e.id });
        inp.addEventListener("input", total);
        inputs[e.id] = inp;
        list.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, e.name), h("span", { class: "row-sub" }, KIND_NAMES[e.kind] + (Calc.num(e.standard) !== Calc.num(plan.budgets[e.id]) ? ", standard " + money(e.standard) : ""))), inp));
      });
      main.appendChild(section(g, list));
    });
    salary.addEventListener("input", total);
    total();
    main.appendChild(h("div", { class: "list", style: "margin-top:16px" }, h("div", { class: "kv" }, h("span", null, "Remaining after budgets"), remLine)));
    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary("Open " + Calc.monthLabel(m), function () {
      var s = readNumber(salary);
      if (s === null || isNaN(s) || s <= 0) { msg.textContent = "Type this month's salary."; salary.focus(); return; }
      var items = [];
      var bad = false;
      Object.keys(inputs).forEach(function (k) {
        var n = readNumber(inputs[k]);
        if (n === null) n = 0;
        if (isNaN(n) || n < 0) bad = true;
        items.push({ table: "budgets", row: { id: m + "_" + k, month: m, env: k, amount: n } });
      });
      if (bad) { msg.textContent = "Every budget needs to be a number of 0 or more."; return; }
      items.push({ table: "months", row: { id: m, month: m, status: "open", salary: s, opened: new Date().toISOString(), closed: "", transfers_done: "" } });
      S.hub.putMany(items);
      Kit.toast(Calc.monthLabel(m) + " is open");
      go("/payday/transfers");
    })));
  }

  function paydayTransfers(main, m) {
    var row = monthRow(m);
    if (!row || row.status === "draft" || row.status === "none") {
      main.appendChild(h("p", { class: "page-lead" }, Calc.monthLabel(m) + " is not open yet."));
      main.appendChild(primary("Open " + Calc.monthLabel(m), function () { go("/payday/open"); }));
      return;
    }
    var sheet = Calc.transferSheet(S.data, m, budgetsOf(m), row.salary);
    var done = String(row.transfers_done || "").split(",").filter(String);
    var short = shortPayday(m);
    var plan = short ? paydayPlan(m) : null;
    main.appendChild(h("p", { class: "page-lead" }, "Step 4 of 4: " + (short ? "the card money goes in one transfer, then each account gets its cash part." : "send each account its share.") + " Your salary lands in " + acctName(sheet.salaryAcct) + ", which keeps " + money(short ? plan.keep : sheet.keep) + "."));
    if (short) {
      rentChoice(main, m, plan);
      shortCard(main, m);
      shortAccounts(main, m, plan);
    }
    (short ? [] : sheet.banks).forEach(function (b) {
      var list = h("div", { class: "list" });
      b.rows.forEach(function (r) {
        var box = h("input", { type: "checkbox", class: "tick", "aria-label": "Sent to " + r.name });
        box.checked = done.indexOf(r.acct) >= 0;
        box.addEventListener("change", function () {
          var now = String((monthRow(m) || {}).transfers_done || "").split(",").filter(String).filter(function (x) { return x !== r.acct; });
          if (box.checked) now.push(r.acct);
          S.hub.put("months", { id: m, transfers_done: now.join(",") });
          redraw();
        });
        list.appendChild(h("label", { class: "row" }, box, h("div", { class: "row-main" }, h("span", { class: "row-title" }, r.name)), amountText(r.amount)));
      });
      main.appendChild(section(b.bank + ", " + money(b.total), list));
    });
    if (m === S.model.current && visaLive() && !short) {
      main.appendChild(h("p", { class: "note" }, "After the transfers above:"));
      main.appendChild(visaMoveSection(m));
    }
    if (m === S.model.current && visaOpen()) {
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, h("a", { class: "btn btn-wide", id: "set-shares", href: "#/shares" }, "Set the Visa shares")));
    }
    /* what is left to tick, said beside Done */
    var open = Array.prototype.filter.call(main.querySelectorAll("input.tick"), function (x) { return !x.checked; })
      .map(function (x) { return x.getAttribute("data-name") || String(x.getAttribute("aria-label")).replace(/^Sent to /, ""); });
    main.appendChild(h("div", { class: "save-bar" },
      open.length ? h("p", { class: "note unticked", id: "unticked" }, "Still unticked: ",
        open.slice(0, 3).map(function (name, i) { return [i ? ", " : "", h("bdi", null, name)]; }),
        (open.length > 3 ? " and " + (open.length - 3) + " more" : "") + ".") : null,
      primary(open.length ? "Done, " + open.length + " not ticked" : "Done", function () { go("/"); })));
  }

  /* ---------------------------------------------------------------- */
  /*  Plan: standard month and months ahead                            */
  /* ---------------------------------------------------------------- */

  function viewPlan(main) {
    if (!hasBooks()) return viewEmpty(main);
    main.appendChild(h("div", null, title("Plan", "Your standard month is what a normal month looks like. Changing it only affects months you have not opened yet; a month with its own plan keeps it.")));
    var M = S.model.current;

    var months = S.data.months.filter(function (r) { return r.id >= M; }).sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    var ml = h("div", { class: "list" });
    months.forEach(function (r) {
      var b = budgetsOf(r.id);
      var sum = Object.keys(b).reduce(function (s, k) { return s + b[k]; }, 0);
      ml.appendChild(h("a", { class: "row-link", href: "#/month/" + r.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, Calc.monthLabel(r.id)), h("span", { class: "row-sub" }, (r.status === "open" ? "Open now" : r.status === "draft" ? "Planned ahead" : r.status) + ", salary " + money(r.salary))),
        amountText(Calc.num(r.salary) - sum), chevron()));
    });
    var next = Calc.addMonths(months.length ? months[months.length - 1].id : M, 1);
    ml.appendChild(h("button", { class: "row-link", type: "button", style: "width:100%;border:0;background:none;font:inherit;text-align:left;cursor:pointer", onclick: function () {
      var plan = Calc.planFor(S.data, next);
      var items = Object.keys(plan.budgets).map(function (k) { return { table: "budgets", row: { id: next + "_" + k, month: next, env: k, amount: plan.budgets[k] } }; });
      items.push({ table: "months", row: { id: next, month: next, status: "draft", salary: plan.salary, opened: "", closed: "", transfers_done: "" } });
      S.hub.putMany(items);
      go("/month/" + next);
    } }, h("div", { class: "row-main" }, h("span", { class: "row-title", style: "color:var(--accent-text)" }, "Plan " + Calc.monthLabel(next) + " ahead"), h("span", { class: "row-sub" }, "Starts from the standard month"))));
    main.appendChild(section("This month and ahead", ml));
    main.appendChild(h("p", { class: "note" }, "Each figure on the right is what would be left in Remaining after budgets."));

    /* debts and instalments with an end */
    var ends = Calc.endDates(S.data, M, today());
    if (ends.debts.length || ends.instalments.length) {
      var dl = h("div", { class: "list", id: "debts-list" });
      ends.debts.forEach(function (d) {
        var yrs = d.monthsLeft >= 12 ? " (" + (Math.floor(d.monthsLeft / 12 * 10) / 10) + " years)" : "";
        dl.appendChild(h("a", { class: "row-link", href: "#/env/" + d.env },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, d.name), h("span", { class: "row-sub" }, "Ends " + Calc.monthLabel(d.endsOn) + ", " + d.monthsLeft + (d.monthsLeft === 1 ? " month" : " months") + " left" + yrs)),
          h("span", { class: "amt-pair" }, h("span", { class: "amt" }, money(d.monthly)), h("small", null, "a month"))));
      });
      ends.instalments.forEach(function (i) {
        dl.appendChild(h("a", { class: "row-link", href: "#/buyitem/" + i.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, i.name), h("span", { class: "row-sub" }, i.by ? "Due " + Calc.dayLabel(i.by) + ", " + (i.days < 0 ? -i.days + " days late" : i.days === 0 ? "today" : "in " + i.days + " days") : "No date yet")),
          amountText(i.price)));
      });
      main.appendChild(section("Debts and instalments", dl));
      var bits = [];
      if (ends.debts.length) bits.push(money(ends.debtsMonthly) + " a month goes to committed payments");
      if (ends.instalments.length) bits.push(money(ends.instalmentTotal) + " of instalments left, the last on " + Calc.dayLabel(ends.lastInstalment) + " " + ends.lastInstalment.slice(0, 4));
      main.appendChild(h("p", { class: "note" }, bits.join(". ") + "."));
    }

    /* standard month */
    var inputs = {};
    var salary = numberInput(setting("standard_salary") || "", { id: "std-salary" });
    var remLine = h("span", null);
    function total() {
      var sum = 0;
      Object.keys(inputs).forEach(function (k) { sum += readNumber(inputs[k]) || 0; });
      remLine.textContent = money((readNumber(salary) || 0) - sum);
    }
    var std = h("div", null, field("Standard salary", salary));
    GROUPS.concat(["Other"]).forEach(function (g) {
      var envs = activeEnvs().filter(function (e) { return e.kind !== "remaining" && (GROUPS.indexOf(e.group) >= 0 ? e.group : "Other") === g; });
      if (!envs.length) return;
      var list = h("div", { class: "list", style: "margin-bottom:12px" });
      envs.forEach(function (e) {
        var inp = h("input", { class: "inline-input", inputmode: "decimal", value: String(Calc.num(e.standard)), "aria-label": e.name + " standard", "data-env": e.id });
        inp.addEventListener("input", total);
        inputs[e.id] = inp;
        list.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, e.name), h("span", { class: "row-sub" }, g + (e.ends_on ? ", ends " + Calc.monthLabel(e.ends_on) : "")), suggestLine(e, Calc.addMonths(M, 1), inp, total)), inp));
      });
      std.appendChild(list);
    });
    salary.addEventListener("input", total);
    total();
    std.appendChild(h("div", { class: "list" }, h("div", { class: "kv" }, h("span", null, "Remaining in a standard month"), remLine)));
    var msg = errorLine();
    std.appendChild(msg);
    std.appendChild(h("div", { class: "save-bar" }, primary("Save standard month", function () {
      var items = [];
      var bad = false;
      Object.keys(inputs).forEach(function (k) {
        var n = readNumber(inputs[k]);
        if (n === null) n = 0;
        if (isNaN(n) || n < 0) bad = true;
        if (Calc.num(env(k).standard) !== n) items.push({ table: "envelopes", row: { id: k, standard: n } });
      });
      var s = readNumber(salary);
      if (bad || (s !== null && isNaN(s))) { msg.textContent = "Every amount needs to be a number of 0 or more."; return; }
      if (s !== null && String(s) !== String(setting("standard_salary"))) items.push({ table: "settings", row: { id: "standard_salary", value: String(s) } });
      S.hub.putMany(items);
      Kit.toast(items.length ? "Standard month saved" : "Nothing changed");
    })));
    main.appendChild(section("Standard month", std));
  }

  function viewMonthBudget(main, m) {
    var row = monthRow(m);
    if (!row) return viewMissing(main);
    var closed = row.status === "closed";
    main.appendChild(back("Plan", "/plan"));
    main.appendChild(h("div", null, title(Calc.monthLabel(m), row.status === "open" ? "Open now. Changes here apply to " + Calc.monthLabel(m) + " only." : row.status === "draft" ? "Planned ahead. When payday comes, this month opens with these figures instead of the standard month." : "Closed. Reopen it from History to change it.")));
    var b = budgetsOf(m);
    var salary = numberInput(row.salary, { id: "m-salary", disabled: closed });
    var lent = m >= S.model.current && !closed ? roomLine(m) : null;
    if (lent) main.appendChild(lent);
    main.appendChild(field("Salary", salary));
    var inputs = {};
    var remLine = h("span", null);
    function total() {
      var sum = 0;
      Object.keys(inputs).forEach(function (k) { sum += readNumber(inputs[k]) || 0; });
      remLine.textContent = money((readNumber(salary) || 0) - sum);
    }
    GROUPS.concat(["Other"]).forEach(function (g) {
      var envs = activeEnvs().filter(function (e) { return e.kind !== "remaining" && (GROUPS.indexOf(e.group) >= 0 ? e.group : "Other") === g; });
      if (!envs.length) return;
      var list = h("div", { class: "list" });
      envs.forEach(function (e) {
        var inp = h("input", { class: "inline-input", inputmode: "decimal", value: String(Calc.num(b[e.id])), "aria-label": e.name, disabled: closed });
        inp.addEventListener("input", total);
        inputs[e.id] = inp;
        list.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, e.name), h("span", { class: "row-sub" }, "Standard " + money(e.standard)), suggestLine(e, m, inp, total)), inp));
      });
      main.appendChild(section(g, list));
    });
    salary.addEventListener("input", total);
    total();
    main.appendChild(h("div", { class: "list", style: "margin-top:16px" }, h("div", { class: "kv" }, h("span", null, "Remaining after budgets"), remLine)));
    if (closed) return;
    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary("Save " + Calc.monthLabel(m), function () {
      var items = [];
      var bad = false;
      Object.keys(inputs).forEach(function (k) {
        var n = readNumber(inputs[k]);
        if (n === null) n = 0;
        if (isNaN(n) || n < 0) bad = true;
        if (Calc.num(b[k]) !== n || b[k] === undefined) items.push({ table: "budgets", row: { id: m + "_" + k, month: m, env: k, amount: n } });
      });
      var s = readNumber(salary);
      if (bad || s === null || isNaN(s)) { msg.textContent = "Every amount needs to be a number of 0 or more."; return; }
      var blocked = items.map(function (x) { return lowerBlocked(m, x.row.env, x.row.amount); }).filter(String)[0];
      if (blocked) { msg.textContent = blocked; return; }
      if (s !== Calc.num(row.salary)) items.push({ table: "months", row: { id: m, salary: s } });
      S.hub.putMany(items);
      Kit.toast(Calc.monthLabel(m) + " saved");
    })));
    if (row.status === "draft") {
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" },
        Kit.confirmButton("Reset to standard month", "Tap again to reset", function () {
          var items = activeEnvs().filter(function (e) { return e.kind !== "remaining"; }).map(function (e) {
            return { table: "budgets", row: { id: m + "_" + e.id, month: m, env: e.id, amount: e.ends_on && m > e.ends_on ? 0 : Calc.num(e.standard) } };
          });
          items.push({ table: "months", row: { id: m, salary: Calc.num(setting("standard_salary")) } });
          S.hub.putMany(items);
          Kit.toast(Calc.monthLabel(m) + " now matches the standard month");
        })));
    }
  }

  /* ---------------------------------------------------------------- */
  /*  More                                                             */
  /* ---------------------------------------------------------------- */

  function viewMore(main) {
    main.appendChild(h("div", null, title("More")));
    var visa = visaOpen() ? [["/visa", "Visa", "What you spend on the card, and what to send to pay it"]] : [];
    [
      ["Daily", [["/move", "Move money", "Between envelopes or accounts"]].concat(visa, [["/inbox", "Bank messages", "Your bank SMS, read and logged"], ["/trips", "Shopping trips", "From Household, to post or leave out"]])],
      ["Monthly", [["/payday", "Payday", "Check accounts, close the month, open the next, transfers"], ["/sweep", "Tidy up before payday", "Spare money to the envelopes that run short"], ["/reserves", "Reserves and planned money", "Portfolio, other reserves, things you expect to pay or receive"], ["/history", "History", "Past months and their spending"]]],
      ["Setup", [["/setup", "Envelopes and accounts", "Names, kinds, home accounts, due days, labels"]]],
    ].forEach(function (group) {
      main.appendChild(section(group[0], h("div", { class: "list" }, group[1].map(function (l) {
        return h("a", { class: "row-link", href: "#" + l[0] }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, l[1]), h("span", { class: "row-sub" }, l[2])), chevron());
      }))));
    });

    var checks = h("div", { class: "list", hidden: true, style: "margin-top:12px" });
    var checkBtn = h("button", { class: "btn", type: "button", onclick: function () {
      checkBtn.disabled = true;
      var config = Hub.config();
      Promise.all([Hub.call(config, { action: "ping" }), Hub.call(config, { action: "health" })]).then(function (res) {
        Kit.clear(checks);
        [{ name: "Hub version", pass: true, detail: res[0].version }, { name: "This device's key", pass: true, detail: res[0].key }].concat(res[1].checks).forEach(function (c) {
          checks.appendChild(h("div", { class: "row check", "data-pass": c.pass ? "yes" : "no" }, h("span", { class: "check-mark" }, c.pass ? "✓" : "!"), h("div", { class: "row-main" }, h("span", { class: "row-title" }, c.name), c.detail ? h("span", { class: "row-sub" }, c.detail) : null)));
        });
        checks.hidden = false;
      }).catch(function (err) {
        Kit.toast(err.kind === "offline" ? "Cannot reach the hub right now." : err.message);
      }).then(function () { checkBtn.disabled = false; });
    } }, "Check the hub");
    var lastBackup = "";
    try { lastBackup = localStorage.getItem("lifeapps.budget.backup") || ""; } catch (err) {}
    var badge = syncBadge();
    main.appendChild(section("Back up", h("div", null,
      badge,
      h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary", type: "button", id: "backup-now", onclick: backupNow }, "Back up now")),
      h("p", { class: "note" }, "Saves every table in Budget as one file on this phone. " + (lastBackup ? "Last backup " + Kit.ago(lastBackup) + "." : "No backup made on this phone yet.")))));
    main.appendChild(section("This device", h("div", null,
      h("div", { class: "btn-row" }, checkBtn, Kit.confirmButton("Lock this device", "Tap again to lock", function () { Kit.lockDevice(S.hub); })),
      checks,
      h("p", { class: "note" }, "Last synced " + Kit.ago(S.hub.lastSync) + ".")
    )));
  }

  /** Downloads a JSON file with every table, deleted rows and the unsent outbox included. */
  function backupNow() {
    var out = { app: "budget", exported: new Date().toISOString(), cursor: S.hub.cursor, tables: {}, waiting: Object.keys(S.hub.outbox) };
    Object.keys(S.hub.tables).forEach(function (t) {
      out.tables[t] = Object.keys(S.hub.tables[t]).map(function (id) { return S.hub.tables[t][id]; });
    });
    var blob = new Blob([JSON.stringify(out, null, 1)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: "budget-backup-" + today() + ".json", style: "display:none" });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
    try { localStorage.setItem("lifeapps.budget.backup", new Date().toISOString()); } catch (err) {}
    var rows = Object.keys(out.tables).reduce(function (n, t) { return n + out.tables[t].length; }, 0);
    Kit.toast("Backup saved: " + rows + " rows");
  }

  /* ---------------------------------------------------------------- */
  /*  Setup: envelopes, accounts, labels                               */
  /* ---------------------------------------------------------------- */

  function viewSetup(main) {
    main.appendChild(back("More", "/more"));
    main.appendChild(h("div", null, title("Envelopes and accounts")));
    var el = h("div", { class: "list" });
    S.model.index.envs.forEach(function (e) {
      el.appendChild(h("a", { class: "row-link", href: "#/edit-env/" + e.id }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, e.name + (e.active === "no" ? " (hidden)" : "")), h("span", { class: "row-sub" }, KIND_NAMES[e.kind] + ", " + (e.group || "Other") + (e.home_acct ? ", " + acctName(e.home_acct) : ""))), chevron()));
    });
    main.appendChild(section("Envelopes", el));
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:10px" }, h("a", { class: "btn", href: "#/edit-env/new" }, "Add envelope")));
    var al = h("div", { class: "list" });
    S.model.index.accts.forEach(function (a) {
      al.appendChild(h("a", { class: "row-link", href: "#/edit-acct/" + a.id }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, a.name + (a.active === "no" ? " (hidden)" : "")), h("span", { class: "row-sub" }, (a.bank || "") + ", " + (a.type || "bank"))), chevron()));
    });
    main.appendChild(section("Accounts", al));
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:10px" }, h("a", { class: "btn", href: "#/edit-acct/new" }, "Add account")));

    /* labels */
    var ll = h("div", { class: "list" });
    S.data.labels.slice().sort(function (a, b) { return Calc.num(a.order) - Calc.num(b.order); }).forEach(function (l) {
      ll.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, l.name)), Kit.confirmButton("Remove", "Tap again", function () { S.hub.remove("labels", l.id); render(); }, "btn btn-quiet")));
    });
    var newLabel = h("input", { class: "field-input", type: "text", placeholder: "New label, like Pharmacy", "aria-label": "New label" });
    main.appendChild(section("Labels", h("div", null, ll, h("div", { class: "composer-inner", style: "margin-top:10px" }, newLabel, h("button", { class: "btn", type: "button", onclick: function () {
      var name = newLabel.value.trim();
      if (!name) return;
      S.hub.put("labels", { id: Migrate.slug(name) + "-" + Hub.newId().slice(0, 4), name: name, envs: "", order: S.data.labels.length + 1 });
      render();
    } }, "Add")))));
  }

  function viewEditEnv(main, id) {
    var isNew = id === "new";
    var e = isNew ? { kind: "spending", group: "Living", active: "yes" } : env(id);
    if (!e) return viewMissing(main);
    main.appendChild(back("Envelopes", "/setup"));
    main.appendChild(h("h1", { class: "page-title" }, isNew ? "New envelope" : e.name));
    var name = h("input", { class: "field-input", type: "text", value: e.name || "", id: "e-name" });
    var kind = e.kind === "remaining" ? null : select([{ value: "spending", label: "Spending: what is left rolls on" }, { value: "bill", label: "Bill: posts itself on its due day" }, { value: "fund", label: "Fund: saves toward a target" }], e.kind, { id: "e-kind" });
    var group = select(GROUPS.map(function (g) { return { value: g, label: g }; }), e.group, { id: "e-group" });
    var standard = numberInput(e.standard, { id: "e-standard" });
    var home = select(acctOptions(true, "No account"), e.home_acct, { id: "e-home" });
    var dueWhen = select([{ value: "payday", label: "On payday" }, { value: "day", label: "On a day of the month" }], e.on_payday === "yes" ? "payday" : "day", { id: "e-when" });
    var due = numberInput(e.due_day, { id: "e-due", inputmode: "numeric", placeholder: "1 to 31" });
    var cap = numberInput(e.daily_cap, { id: "e-cap", placeholder: "Optional" });
    var target = numberInput(e.target, { id: "e-target", placeholder: "Optional" });
    var targetDate = h("input", { class: "field-input", type: "date", value: e.target_date || "", id: "e-tdate" });
    var ends = h("input", { class: "field-input", type: "month", value: e.ends_on || "", id: "e-ends" });
    var active = select([{ value: "yes", label: "Shown" }, { value: "no", label: "Hidden" }], e.active || "yes", { id: "e-active" });
    var posts = select([{ value: "self", label: "Posts by itself on its day" }, { value: "bank", label: "Expected: a bank message or my tap" }], Calc.postsItself(e) ? "self" : "bank", { id: "e-posts" });
    var postsField = field("Counted as paid", posts, "For bills and subscriptions taken by standing order choose the first.");
    var inHousehold = select([{ value: "", label: "No" }, { value: "yes", label: "Yes: name, balance and spending this month" }], e.household || "", { id: "e-household" });
    var nameAr = h("input", { class: "field-input", type: "text", dir: "rtl", value: e.name_ar || "", id: "e-name-ar", placeholder: "Optional" });
    var inCar = select([{ value: "", label: "No" }, { value: "fuel", label: "Fuel: fill-ups post here" }, { value: "service", label: "Maintenance: services post here" }], e.car || "", { id: "e-car" });

    main.appendChild(field("Name", name));
    if (kind) main.appendChild(field("Kind", kind));
    main.appendChild(field("Group", group));
    if (e.kind !== "remaining") main.appendChild(field("Standard month amount", standard));
    main.appendChild(field("Kept in", home, "Payday money for this envelope lands here, and payments come from here unless you choose another account."));
    var dueField = field("Day of the month", due);
    var billBits = h("div", null, field("Due", dueWhen, "The day the bill is paid, at its budgeted amount."), h("div", { class: "two" }, dueField, field("Last month", ends)));
    function showDue() {
      dueField.style.visibility = dueWhen.value === "day" ? "visible" : "hidden";
    }
    dueWhen.addEventListener("change", showDue);
    showDue();
    var noSweep = select([{ value: "", label: "Yes: spare money may be moved out" }, { value: "yes", label: "No: keep it as it is" }], e.no_sweep || "", { id: "e-nosweep" });
    var spendBits = h("div", null, field("Daily allowance", cap, "Shows how much is left today on the Month screen."), field("Tidy up before payday", noSweep, "Whether the tidy up helper may take spare money from this envelope."));
    var fundBits = h("div", null, h("div", { class: "two" }, field("Target", target), field("By", targetDate)));
    main.appendChild(billBits);
    if (e.kind === "bill" || isNew || subsOf(id).length) main.appendChild(postsField);
    main.appendChild(spendBits);
    main.appendChild(fundBits);
    function show() {
      var k = kind ? kind.value : e.kind;
      billBits.hidden = k !== "bill";
      spendBits.hidden = k !== "spending";
      fundBits.hidden = k !== "fund";
      postsField.hidden = !(k === "bill" || (!isNew && subsOf(id).length));
    }
    if (kind) kind.addEventListener("change", show);
    show();

    /* fixed amounts that go to other accounts */
    var splits = isNew ? [] : S.data.splits.filter(function (s) { return s.env === id; });
    var splitRows = h("div", { class: "list" });
    var draft = S.refreshing && S.splitDraft && S.splitDraft.id === id && S.splitDraft.touched ? S.splitDraft : null;
    if (!draft) draft = S.splitDraft = { id: id, touched: false, rows: splits.map(function (s) { return { id: s.id, acct: s.acct, amount: s.amount, keep: true }; }) };
    var splitState = draft.rows;
    function paintSplits() {
      Kit.clear(splitRows);
      if (!splitState.filter(function (s) { return s.keep; }).length) splitRows.appendChild(h("div", { class: "empty" }, "None. The whole amount goes to the account above."));
      splitState.forEach(function (s) {
        if (!s.keep) return;
        var a = select(acctOptions(false), s.acct, { "aria-label": "Account" });
        var amt = h("input", { class: "inline-input", inputmode: "decimal", value: String(s.amount || ""), "aria-label": "Amount" });
        a.addEventListener("change", function () { s.acct = a.value; draft.touched = true; });
        amt.addEventListener("input", function () { s.amount = readNumber(amt); draft.touched = true; });
        splitRows.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, a), amt, h("button", { class: "btn btn-quiet", type: "button", onclick: function () { s.keep = false; draft.touched = true; paintSplits(); } }, "Remove")));
      });
    }
    paintSplits();
    main.appendChild(section("Fixed amounts to other accounts", h("div", null, splitRows, h("div", { class: "btn-row", style: "margin-top:8px" }, h("button", { class: "btn", type: "button", onclick: function () {
      splitState.push({ id: "", acct: (S.model.index.accts[0] || {}).id, amount: 0, keep: true });
      draft.touched = true;
      paintSplits();
    } }, "Add a fixed amount")), h("p", { class: "note" }, "For example 200 a month to Rajhi 2nd, the rest to UrPay."))));
    main.appendChild(field("Visibility", active));
    main.appendChild(field("Show in Household", inHousehold, "Household shows this envelope's balance to everyone with a Household key. You still post the purchases."));
    main.appendChild(field("Arabic name for Household", nameAr));
    main.appendChild(field("Car app", inCar, "Fill-ups or services logged in Car post to this envelope, and Car suggests its monthly amount."));
    if (!isNew && e.kind !== "remaining" && !purchasesOf(id).length) {
      main.appendChild(field("Planned purchases", h("a", { class: "btn", href: "#/buy/" + id, id: "buy-start" }, "Start a planned purchases list"), "Things to buy from this envelope, in order. Shows when each one will be affordable."));
    }
    if (!isNew && (e.kind === "bill" || e.kind === "spending") && !subsOf(id).length) {
      main.appendChild(field("Subscriptions list", h("a", { class: "btn", href: "#/subs/" + id, id: "subs-start" }, "Start a subscriptions list"), "For an envelope paid in several charges through the month, each on its own day."));
    }

    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary(isNew ? "Add envelope" : "Save envelope", function () {
      var nm = name.value.trim();
      if (!nm) { msg.textContent = "Give it a name."; return; }
      var clash = S.model.index.envs.filter(function (x) { return x.id !== id && String(x.name).toLowerCase() === nm.toLowerCase(); });
      if (clash.length) { msg.textContent = "Another envelope is already called that."; return; }
      var k = kind ? kind.value : e.kind;
      var std = readNumber(standard);
      var d = readNumber(due);
      var onPayday = k === "bill" && dueWhen.value === "payday";
      if (k === "bill" && !onPayday && d !== null && (isNaN(d) || d < 1 || d > 31)) { msg.textContent = "The due day is a day of the month, 1 to 31."; return; }
      var row = {
        name: nm,
        kind: k,
        group: group.value,
        home_acct: home.value,
        active: active.value,
        household: inHousehold.value,
        car: inCar.value,
        name_ar: nameAr.value.trim(),
        on_payday: onPayday ? "yes" : "",
        due_day: k === "bill" && !onPayday && d ? Math.round(d) : null,
        daily_cap: k === "spending" ? readNumber(cap) : null,
        no_sweep: k === "spending" ? noSweep.value : "",
        target: k === "fund" ? readNumber(target) : null,
        target_date: k === "fund" ? targetDate.value : "",
        ends_on: k === "bill" ? ends.value : "",
      };
      /* stored only when it is not what the envelope would do anyway */
      if (!postsField.hidden) row.posts = (posts.value === "self") === Calc.postsItself({ kind: k, on_payday: row.on_payday }) ? "" : posts.value;
      if (k !== "remaining") row.standard = std === null || isNaN(std) ? 0 : std;
      if (isNew) {
        var nid = Migrate.slug(nm);
        while (env(nid)) nid = Migrate.slug(nm) + "-" + Hub.newId().slice(0, 3);
        row.id = nid;
        row.order = S.model.index.envs.length + 1;
      } else row.id = id;
      var items = [{ table: "envelopes", row: row }];
      splitState.forEach(function (s) {
        if (!s.keep) { if (s.id) S.hub.remove("splits", s.id); return; }
        if (!s.acct || !s.amount) return;
        items.push({ table: "splits", row: { id: s.id || row.id + "_" + s.acct, env: row.id, acct: s.acct, amount: s.amount } });
      });
      S.hub.putMany(items);
      Kit.toast(isNew ? nm + " added" : nm + " saved");
      go("/setup");
    })));
  }

  function viewEditAcct(main, id) {
    var isNew = id === "new";
    var a = isNew ? { type: "bank", active: "yes" } : S.model.index.acct[id];
    if (!a) return viewMissing(main);
    main.appendChild(back("Envelopes and accounts", "/setup"));
    main.appendChild(h("h1", { class: "page-title" }, isNew ? "New account" : a.name));
    var name = h("input", { class: "field-input", type: "text", value: a.name || "", id: "a-name" });
    var bank = h("input", { class: "field-input", type: "text", value: a.bank || "", id: "a-bank", placeholder: "Rajhi, SNB, Cash ..." });
    var type = select([{ value: "bank", label: "Bank account" }, { value: "savings", label: "Savings" }, { value: "cash", label: "Cash" }, { value: "credit", label: "Credit card" }], a.type || "bank", { id: "a-type" });
    var limit = numberInput(a.limit, { id: "a-limit", placeholder: "Like 11000" });
    var stmtDay = numberInput(a.statement_day, { id: "a-stmt", inputmode: "numeric", placeholder: "Default " + (setting("card_statement_day") || 24) });
    var cardBits = h("div", null, h("div", { class: "two" }, field("Credit limit", limit), field("Statement day", stmtDay)),
      h("p", { class: "note", style: "margin-top:-4px" }, "The day of the month the statement is cut. Spending after it lands on the next statement. Leave empty for the 24th, the day before payday."));
    function showCardBits() { cardBits.hidden = type.value !== "credit"; }
    type.addEventListener("change", showCardBits);
    var active = select([{ value: "yes", label: "Shown" }, { value: "no", label: "Hidden" }], a.active || "yes", { id: "a-active" });
    var smsNums = h("input", { class: "field-input", type: "text", value: a.sms || "", id: "a-sms", placeholder: "Like 1234 5678", autocomplete: "off" });
    main.appendChild(field("Name", name));
    main.appendChild(field("Bank", bank, "Payday transfers are grouped by bank."));
    main.appendChild(field("Type", type));
    main.appendChild(cardBits);
    showCardBits();
    main.appendChild(field("Visibility", active));
    main.appendChild(field("Numbers in bank messages", smsNums, "The last 4 digits of this account and its cards, with spaces between. For a wallet whose messages carry no number, its name (barq)."));
    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary(isNew ? "Add account" : "Save account", function () {
      var nm = name.value.trim();
      if (!nm) { msg.textContent = "Give it a name."; return; }
      var lim = readNumber(limit);
      var sd = readNumber(stmtDay);
      if (type.value === "credit") {
        if (lim === null || isNaN(lim) || lim <= 0) { msg.textContent = "Type the credit limit, more than 0."; return; }
        if (sd !== null && (isNaN(sd) || sd < 1 || sd > 31)) { msg.textContent = "The statement day is a day of the month, 1 to 31."; return; }
      }
      var row = { name: nm, bank: bank.value.trim(), type: type.value, active: active.value, sms: smsNums.value.trim() };
      if (type.value === "credit") {
        row.limit = lim;
        row.statement_day = sd === null ? null : Math.round(sd);
      }
      if (isNew) {
        var nid = Migrate.slug(nm);
        while (S.model.index.acct[nid]) nid = Migrate.slug(nm) + "-" + Hub.newId().slice(0, 3);
        row.id = nid;
        row.order = S.model.index.accts.length + 1;
      } else row.id = id;
      S.hub.put("accounts", row);
      Kit.toast(nm + " saved");
      go("/setup");
    })));
  }

  /* ---------------------------------------------------------------- */
  /*  Reserves and planned money                                       */
  /* ---------------------------------------------------------------- */

  function viewReserves(main) {
    main.appendChild(back("More", "/more"));
    main.appendChild(h("div", null, title("Reserves and planned money", "Reserves sit outside the monthly envelopes, like your portfolio. Planned money is what you expect to pay or receive.")));
    var rl = h("div", { class: "list" });
    S.model.reserves.forEach(function (r) {
      rl.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, r.name)), amountText(r.balance)));
    });
    main.appendChild(section("Reserves", rl));

    /* a move in or out of a reserve */
    var res = select(S.model.reserves.map(function (r) { return { value: r.id, label: r.name }; }), (S.model.reserves[0] || {}).id, { "aria-label": "Reserve" });
    var dir = select([{ value: "in", label: "Into the reserve" }, { value: "out", label: "Out of the reserve" }], "out", { "aria-label": "Direction" });
    var amt = numberInput("", { placeholder: "0.00", "aria-label": "Amount" });
    var acct = select(acctOptions(true, "Not through an account"), "", { "aria-label": "Account" });
    var note = h("input", { class: "field-input", type: "text", placeholder: "Note", "aria-label": "Note" });
    var msg = errorLine();
    main.appendChild(section("Record a reserve move", h("div", null,
      h("div", { class: "two" }, field("Reserve", res), field("Direction", dir)),
      h("div", { class: "two" }, field("Amount", amt), field("Account", acct)),
      field("Note", note),
      h("p", { class: "note" }, "With an account, the money also lands in (or leaves) that account and Remaining. Without one, only the reserve changes."),
      msg,
      h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary", type: "button", onclick: function () {
        var n = readNumber(amt);
        if (n === null || isNaN(n) || n <= 0) { msg.textContent = "Type the amount, more than 0."; return; }
        S.hub.put("reserve_moves", { date: today(), reserve: res.value, acct: acct.value, amount: n, dir: dir.value, note: note.value.trim() });
        Kit.toast("Reserve move saved");
        render();
      } }, "Save move"))
    )));

    var moves = S.data.reserve_moves.slice().sort(function (a, b) { return Calc.dateOf(a) < Calc.dateOf(b) ? 1 : -1; }).slice(0, 15);
    if (moves.length) {
      var ml = h("div", { class: "list" });
      moves.forEach(function (m) {
        var r = S.model.reserves.filter(function (x) { return x.id === m.reserve; })[0];
        ml.appendChild(h("div", { class: "row" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, (m.dir === "in" ? "Into " : "Out of ") + (r ? r.name : m.reserve)), h("span", { class: "row-sub" }, Calc.dayLabel(Calc.dateOf(m)) + (m.acct ? ", " + acctName(m.acct) : "") + (m.note ? ", " + m.note : ""))), amountText(Calc.num(m.amount), m.dir === "in" ? "in" : ""), Kit.confirmButton("Delete", "Sure?", function () { S.hub.remove("reserve_moves", m.id); render(); }, "btn btn-quiet")));
      });
      main.appendChild(section("Recent reserve moves", ml));
    }

    /* planned money */
    var pl = h("div", { class: "list" });
    var planned = S.data.planned.slice().sort(function (a, b) {
      var o = { planned: 0, idea: 1, done: 2 };
      return (o[a.status] - o[b.status]) || String(a.month || "~").localeCompare(String(b.month || "~"));
    });
    if (!planned.length) pl.appendChild(h("div", { class: "empty" }, "Nothing planned."));
    planned.forEach(function (p) {
      var target = String(p.target || "");
      var tname = target.indexOf("reserve:") === 0 ? (S.model.reserves.filter(function (r) { return r.id === target.slice(8); })[0] || {}).name : envName(target.slice(4));
      var sub = (p.dir === "in" ? "Coming in to " : "Going out of ") + (tname || target) + (p.month ? ", " + Calc.monthLabel(p.month) : "") + (p.status === "done" ? ", done" : p.status === "idea" ? ", an idea" : "");
      var actions = h("div", { class: "btn-row" });
      if (p.status !== "done") actions.appendChild(h("button", { class: "btn", type: "button", onclick: function () { recordPlanned(p); render(); } }, "Record"));
      else if (/^(payments|reserve_moves)\//.test(p.record || "")) actions.appendChild(Kit.confirmButton("Undo", "Tap again", function () { undoPlanned(p); render(); }, "btn btn-quiet"));
      actions.appendChild(Kit.confirmButton("Delete", "Sure?", function () { S.hub.remove("planned", p.id); render(); }, "btn btn-quiet"));
      pl.appendChild(h("div", { class: "row stack" }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, p.name), h("span", { class: "row-sub" }, sub)), amountText(Calc.num(p.amount), p.dir === "in" ? "in" : ""), actions));
    });
    main.appendChild(section("Planned", pl));

    var pName = h("input", { class: "field-input", type: "text", placeholder: "What is it", "aria-label": "Name" });
    var pAmt = numberInput("", { placeholder: "0.00", "aria-label": "Amount" });
    var pDir = select([{ value: "out", label: "Money out" }, { value: "in", label: "Money in" }], "out", { "aria-label": "Direction" });
    var pMonth = h("input", { class: "field-input", type: "month", "aria-label": "Month" });
    var targets = envOptions(false).map(function (o) { return { value: "env:" + o.value, label: o.label }; }).concat(S.model.reserves.map(function (r) { return { value: "reserve:" + r.id, label: r.name + " (reserve)" }; }));
    var pTarget = select(targets, "env:" + (S.model.index.remaining || ""), { "aria-label": "Envelope or reserve" });
    var pMsg = errorLine();
    main.appendChild(section("Plan something", h("div", null,
      field("Name", pName),
      h("div", { class: "two" }, field("Amount", pAmt), field("Direction", pDir)),
      h("div", { class: "two" }, field("Month", pMonth), field("Envelope or reserve", pTarget)),
      pMsg,
      h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary", type: "button", onclick: function () {
        var n = readNumber(pAmt);
        if (!pName.value.trim()) { pMsg.textContent = "Give it a name."; return; }
        if (n === null || isNaN(n) || n <= 0) { pMsg.textContent = "Type the amount, more than 0."; return; }
        S.hub.put("planned", { name: pName.value.trim(), amount: n, month: pMonth.value, dir: pDir.value, target: pTarget.value, status: pMonth.value ? "planned" : "idea", record: "" });
        Kit.toast("Planned");
        render();
      } }, "Add to plan"))
    )));
  }

  /** Recording turns a plan into the real thing: a payment, money in, or a reserve move. */
  function recordPlanned(p) {
    var target = String(p.target || "");
    var amount = Calc.num(p.amount);
    var ref;
    if (target.indexOf("reserve:") === 0) {
      var rid = Hub.newId();
      S.hub.put("reserve_moves", { id: rid, date: today(), reserve: target.slice(8), acct: "", amount: amount, dir: p.dir === "in" ? "in" : "out", note: p.name });
      ref = "reserve_moves/" + rid;
    } else {
      var envId = target.slice(4) || S.model.index.remaining;
      if (statusOf(S.model.current) === "closed") { Kit.toast("This month is closed."); return; }
      var pid = Hub.newId();
      S.hub.put("payments", { id: pid, date: today(), env: envId, acct: "", amount: p.dir === "in" ? -amount : amount, label: p.dir === "in" ? "Income" : "Planned", note: p.name, kind: p.dir === "in" ? "income" : "spend", source: "plan" });
      ref = "payments/" + pid;
    }
    S.hub.put("planned", { id: p.id, status: "done", record: ref });
    Kit.toast(p.name + " recorded");
  }

  function undoPlanned(p) {
    var parts = String(p.record || "").split("/");
    if (parts.length === 2) S.hub.remove(parts[0], parts[1]);
    S.hub.put("planned", { id: p.id, status: p.month ? "planned" : "idea", record: "" });
    Kit.toast(p.name + " undone");
  }

  /* ---------------------------------------------------------------- */
  /*  History                                                          */
  /* ---------------------------------------------------------------- */

  function viewHistory(main) {
    main.appendChild(back("More", "/more"));
    main.appendChild(h("div", null, title("History")));
    var months = {};
    S.data.months.forEach(function (r) { months[r.id] = r; });
    S.data.payments.forEach(function (p) { var m = Calc.monthOf(Calc.dateOf(p)); if (!months[m]) months[m] = { id: m, status: "none" }; });
    var list = h("div", { class: "list" });
    Object.keys(months).sort().reverse().forEach(function (m) {
      var spent = paymentsIn(m, function (p) { return p.kind !== "opening" && Calc.num(p.amount) > 0; }).reduce(function (s, p) { return s + Calc.num(p.amount); }, 0);
      var st = months[m].status;
      list.appendChild(h("a", { class: "row-link", href: "#/history/" + m }, h("div", { class: "row-main" }, h("span", { class: "row-title" }, Calc.monthLabel(m)), h("span", { class: "row-sub" }, (st === "open" ? "Open" : st === "closed" ? "Closed" : st === "draft" ? "Planned ahead" : "Not opened") + ", spent " + money(spent))), chevron()));
    });
    main.appendChild(list);
  }

  function viewHistoryMonth(main, m) {
    var row = monthRow(m);
    main.appendChild(back("History", "/history"));
    main.appendChild(h("div", null, title(Calc.monthLabel(m), Calc.dayLabel(Calc.range(m).start) + " to " + Calc.dayLabel(Calc.range(m).end) + (row && row.salary ? ", salary " + money(row.salary) : ""))));
    var b = budgetsOf(m);
    var spent = {};
    paymentsIn(m, function (p) { return p.kind !== "opening"; }).forEach(function (p) {
      var c = chargeOf(p);
      var bits = c ? c.parts.concat(c.unsorted ? [{ env: S.model.card.env, amount: c.unsorted }] : []) : [{ env: envOfPayment(p), amount: Calc.num(p.amount) }];
      bits.forEach(function (x) { spent[x.env] = (spent[x.env] || 0) + x.amount; });
    });
    var table = h("table", { class: "check-table" }, h("thead", null, h("tr", null, h("th", null, "Envelope"), h("th", null, "Budget"), h("th", null, "Spent"))));
    var body = h("tbody");
    S.model.index.envs.forEach(function (e) {
      if (!b[e.id] && !spent[e.id]) return;
      body.appendChild(h("tr", null, h("td", null, e.name), h("td", null, e.kind === "remaining" ? "" : money(b[e.id] || 0)), h("td", null, money(spent[e.id] || 0))));
    });
    table.appendChild(body);
    main.appendChild(section("Budget and spending", table));
    main.appendChild(section("Payments", paymentList(paymentsIn(m), false)));
    if (row && row.status === "closed" && m >= S.model.start) {
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:14px" }, Kit.confirmButton("Reopen " + Calc.monthLabel(m), "Tap again to reopen", function () {
        S.hub.put("months", { id: m, status: "open", closed: "" });
        Kit.toast(Calc.monthLabel(m) + " is open again");
      })));
    }
    if (m < S.model.start) main.appendChild(h("p", { class: "note" }, "This month comes from the old app. It is kept for the record; balances start in " + Calc.monthLabel(S.model.start) + "."));
  }

  /* ---------------------------------------------------------------- */
  /*  Bring in old books                                               */
  /* ---------------------------------------------------------------- */

  function viewImport(main) {
    main.appendChild(back("More", "/more"));
    main.appendChild(h("div", null, title("Bring in old books", "In the old app, open Setup, scroll to Backup and press Copy. Paste it here. Nothing is saved until you have seen the check.")));
    if (hasBooks()) {
      main.appendChild(h("p", { class: "banner", "data-tone": "warn" }, h("span", { class: "banner-title" }, "This app already has books"), h("span", { class: "banner-text" }, "Bringing books in is for an empty app. Clear this app's books first if you want to start again from the old app.")));
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, Kit.confirmButton("Clear this app's books", "Tap again: this deletes everything here", function () {
        var items = [];
        TABLES.forEach(function (t) {
          S.hub.all(t).forEach(function (r) { items.push({ table: t, row: { id: r.id, del: new Date().toISOString() } }); });
        });
        S.hub.putMany(items);
        Kit.toast("Cleared. Paste your backup again.");
      })));
      return;
    }
    var text = h("textarea", { class: "field-input", id: "import-text", placeholder: "Paste the backup here", spellcheck: "false" });
    var file = h("input", { type: "file", accept: ".txt,.json,text/plain", "aria-label": "Or choose the downloaded backup file" });
    file.addEventListener("change", function () {
      var f = file.files && file.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { text.value = String(reader.result || ""); };
      reader.readAsText(f);
    });
    var out = h("div");
    var msg = errorLine();
    main.appendChild(field("Backup text", text));
    main.appendChild(field("Or the downloaded backup file", file));
    main.appendChild(msg);
    main.appendChild(primary("Check it", function () {
      msg.textContent = "";
      Kit.clear(out);
      var res;
      try {
        res = Migrate.run(text.value, today());
      } catch (err) {
        msg.textContent = err.message;
        return;
      }
      showCheck(out, res);
    }));
    main.appendChild(out);
  }

  function showCheck(out, res) {
    var h2 = h;
    var bad = res.check.filter(function (c) { return Math.abs(c.gap) >= 0.005; });
    out.appendChild(h2("div", { class: "banner", "data-tone": res.ok ? null : "bad", style: "margin-top:18px" },
      h2("span", { class: "banner-title" }, res.ok ? "Everything matches the old app" : bad.length + " balances do not match"),
      h2("span", { class: "banner-text" }, res.ok
        ? "All " + res.check.length + " envelopes, accounts and reserves for " + Calc.monthLabel(res.month) + " are the same to the halala."
        : "Do not bring these books in. Send me a screenshot of this page.")));
    var table = h2("table", { class: "check-table" }, h2("thead", null, h2("tr", null, h2("th", null, ""), h2("th", null, "Old app"), h2("th", null, "Budget v2"))));
    var body = h2("tbody");
    res.check.forEach(function (c) {
      body.appendChild(h2("tr", { "data-bad": Math.abs(c.gap) >= 0.005 ? "yes" : null }, h2("td", null, c.name), h2("td", null, money(c.old)), h2("td", null, money(c.now))));
    });
    table.appendChild(body);
    out.appendChild(section("Balances in " + Calc.monthLabel(res.month), table));
    out.appendChild(h2("p", { class: "note" }, "Coming across: " + res.counts.payments + " payments, " + res.counts.envelopes + " envelopes, " + res.counts.accounts + " accounts, " + res.counts.months + " months, " + res.counts.moves + " moves, " + res.counts.planned + " planned items."));
    if (!res.ok) return;
    out.appendChild(h2("div", { class: "save-bar" }, primary("Bring it in", function () {
      var items = [];
      Object.keys(res.tables).forEach(function (t) {
        res.tables[t].forEach(function (row) { items.push({ table: t, row: row }); });
      });
      S.hub.putMany(items);
      Kit.toast("Your books are in. Sending them to your sheet.");
      go("/");
    })));
  }

  function viewMissing(main) {
    main.appendChild(back("Month"));
    main.appendChild(h("p", { class: "empty" }, "That is not here any more. It may have been deleted on another device."));
  }

  /* ---------------------------------------------------------------- */
  /*  Household: shared envelope balances, and trips into the books     */
  /* ---------------------------------------------------------------- */

  /*
   * Envelopes with "Show in Household" are copied into the Household sheet
   * (left, spent this month, the month's dates), so a household-only key
   * sees those figures and nothing else. Written only once this device has
   * caught up with the hub, so an old copy never overwrites a newer one.
   */
  var SHARE_FIELDS = ["name", "name_ar", "order", "left", "spent", "month", "month_start", "month_end", "opened"];

  function shareEnvelopes() {
    if (!S.household || !S.syncedOnce || !S.householdSynced || !hasBooks()) return;
    var M = S.model.current;
    var mo = S.model.byMonth[M];
    if (!mo) return;
    var r = Calc.range(M);
    var now = new Date().toISOString();
    var want = {};
    S.model.index.envs.forEach(function (e, i) {
      if (e.household !== "yes" || e.active === "no") return;
      var o = mo.env[e.id] || { left: 0, spent: 0, received: 0 };
      want[e.id] = {
        id: e.id,
        name: e.name,
        name_ar: e.name_ar || "",
        order: i + 1,
        left: Calc.r2(Calc.leftOf(o)),
        spent: Calc.r2(Calc.spentOf(o) - (o.received || 0)),
        month: M,
        month_start: r.start,
        month_end: r.end,
        opened: mo.funded ? "yes" : "no",
      };
    });
    var writes = [];
    Object.keys(want).forEach(function (id) {
      var have = S.household.get("envelopes", id);
      var same = have && SHARE_FIELDS.every(function (k) { return String(have[k]) === String(want[id][k]); });
      /* unchanged figures are re-dated once an hour, so "Updated" stays honest */
      if (same && have.updated && Date.parse(now) - Date.parse(have.updated) < 3600000) return;
      writes.push({ table: "envelopes", row: Object.assign({ updated: now }, want[id]) });
    });
    S.household.all("envelopes").forEach(function (row) {
      if (!want[row.id]) writes.push({ table: "envelopes", row: { id: row.id, del: now } });
    });
    if (writes.length) S.household.putMany(writes);
  }

  function tripsWaiting() {
    if (!S.household) return [];
    return S.household
      .all("trips")
      .filter(function (t) {
        return t.status === "done" && !t.budget;
      })
      .sort(function (a, b) {
        return String(a.date) < String(b.date) ? -1 : 1;
      });
  }

  function tripStore(t) {
    var s = t.store ? S.household.get("stores", t.store) : null;
    if (s) return s.name || s.name_ar;
    return t.kind === "paid" ? "Quick purchase" : t.store || "Shop";
  }

  function tripNote(t, items) {
    var bits = [tripStore(t)];
    if (t.note) bits.push(t.note);
    else if (items.length) bits.push(items.length + (items.length === 1 ? " item" : " items"));
    return bits.join(", ");
  }

  function tripPayment(t, env, acct, amount, date, items) {
    return {
      id: "trip-" + t.id,
      date: date,
      env: env,
      acct: acct || "",
      amount: amount,
      label: "",
      note: tripNote(t, items),
      kind: "spend",
      source: "household",
    };
  }

  /*
   * Trips entered on a phone whose key also opens Budget (yours) post
   * straight away, to the envelope chosen when the trip was saved. Anything
   * that cannot post (no envelope, a closed month) waits for review instead.
   */
  function postOwnTrips() {
    if (!S.household || !S.syncedOnce || !S.householdSynced || !hasBooks()) return;
    var now = new Date().toISOString();
    var pays = [];
    var marks = [];
    var linked = {};
    S.household.all("trips").forEach(function (t) { if (t.budget_ref) linked[t.budget_ref] = 1; });
    tripsWaiting().forEach(function (t) {
      if (t.auto !== "yes") return;
      var e = Calc.findEnv(S.model.index, t.env);
      var d = String(t.date || today()).slice(0, 10);
      if (!e || !(Calc.num(t.total) > 0) || statusOf(Calc.monthOf(d)) === "closed") return;
      if (S.hub.get("payments", "trip-" + t.id)) return;
      /* the bank's message came first and was sorted to this envelope: that is the purchase */
      var seen = S.data.payments.filter(function (x) {
        return chargeOf(x) && !linked[x.id] && isFor(x, e.id) && sameAmount(x, e.id, Calc.num(t.total)) && Math.abs(Calc.daysBetween(Calc.dateOf(x), d)) <= 2;
      })[0];
      if (seen) {
        linked[seen.id] = 1;
        marks.push({ table: "trips", row: { id: t.id, budget: "posted", budget_ref: seen.id, posted: now } });
        return;
      }
      pays.push({ table: "payments", row: tripPayment(t, e.id, "", Calc.r2(Calc.num(t.total)), d, tripItems(t)) });
      marks.push({ table: "trips", row: { id: t.id, budget: "posted", budget_ref: "trip-" + t.id, posted: now } });
    });
    if (!marks.length) return;
    S.hub.putMany(pays);
    S.household.putMany(marks);
    refresh();
  }

  function tripsBanner() {
    var n = tripsWaiting().filter(function (t) { return t.auto !== "yes"; }).length;
    if (!n) return null;
    return h(
      "a",
      { class: "banner", href: "#/trips", id: "trips-banner" },
      h("span", { class: "banner-title" }, n === 1 ? "1 shopping trip to review" : n + " shopping trips to review"),
      h("span", { class: "banner-text" }, "From Household. Check the amount and envelope, then post it or leave it out.")
    );
  }

  /* items stay readable here after they are cleared from the list */
  function tripItems(t) {
    var all = S.household.tables.items || {};
    return Object.keys(all)
      .map(function (k) {
        return all[k];
      })
      .filter(function (i) {
        return i.trip === t.id;
      });
  }

  /** Payments already in the books that look like this trip: same envelope and amount, within 3 days. */
  function lookalikes(t, envId, amount) {
    var d = String(t.date || today()).slice(0, 10);
    return S.data.payments.filter(function (p) {
      if (p.id === "trip-" + t.id || !isFor(p, envId)) return false;
      if (!sameAmount(p, envId, amount)) return false;
      return Math.abs(Calc.daysBetween(Calc.dateOf(p), d)) <= 3;
    });
  }

  function productName(i) {
    var p = S.household.get("products", i.product);
    var name = p ? p.name || p.name_ar : i.name;
    return name + (i.size ? " " + i.size : "");
  }

  function tripCard(t) {
    var items = tripItems(t);
    var list = t.list ? S.household.get("lists", t.list) : null;
    var guess = Calc.findEnv(S.model.index, t.env || (list && (list.env || list.budget_env)) || "Groceries");
    var date = h("input", { class: "field-input", type: "date", value: String(t.date || today()).slice(0, 10), "aria-label": "Date" });
    var amount = numberInput(Calc.num(t.total) ? Calc.num(t.total).toFixed(2) : "", { "aria-label": "Amount", class: "field-input trip-amount" });
    var envSel = select(envOptions(true, "Choose an envelope"), guess ? guess.id : "", { "aria-label": "Envelope", class: "select trip-env" });
    var acctSel = select(acctOptions(true, "Envelope's account"), "", { "aria-label": "Account" });
    var warn = h("p", { class: "note trip-dup", role: "status" });
    function checkDup() {
      var n = readNumber(amount);
      var same = n && envSel.value ? lookalikes(t, envSel.value, n) : [];
      warn.textContent = same.length
        ? "Already in Budget? " + same.map(function (p) { return money(p.amount) + " on " + Calc.dayLabel(Calc.dateOf(p)) + (p.note ? " (" + p.note + ")" : ""); }).join("; ") + ". Leave this out if it is the same purchase."
        : "";
      warn.hidden = !same.length;
    }
    amount.addEventListener("input", checkDup);
    envSel.addEventListener("change", checkDup);
    checkDup();
    var msg = errorLine();
    var who = t.by ? ", by " + t.by : "";
    var lines = items.map(function (i) {
      return h("div", { class: "kv" }, h("span", null, productName(i) + " (" + Calc.num(i.qty) + " " + (i.unit || "") + ")"), h("span", null, Calc.num(i.price) > 0 ? money(i.price) : "no price"));
    });
    var diff = Calc.r2(Calc.num(t.total) - Calc.num(t.items_total));
    return h(
      "section",
      { class: "section trip", "data-trip": t.id },
      h("h2", { class: "section-title" }, tripStore(t) + ", " + Calc.dayLabel(String(t.date).slice(0, 10)) + who),
      h(
        "div",
        { class: "card-pad" },
        t.note ? h("p", { class: "note", style: "margin-top:0" }, t.note) : null,
        items.length
          ? h("details", null, h("summary", null, items.length + (items.length === 1 ? " item" : " items") + ", priced " + money(t.items_total) + (diff ? ", receipt " + money(t.total) : "")), h("div", { style: "margin-top:6px" }, lines))
          : null,
        h("div", { class: "two" }, field("Amount", amount), field("Date", date)),
        field("Envelope", envSel),
        field("Account", acctSel),
        warn,
        msg,
        h(
          "div",
          { class: "btn-row" },
          h("button", { class: "btn btn-primary", type: "button", onclick: function () {
            var n = readNumber(amount);
            if (n === null || isNaN(n) || n <= 0) { msg.textContent = "Type the amount, more than 0."; return; }
            if (!envSel.value) { msg.textContent = "Choose an envelope."; return; }
            var d = date.value || today();
            if (statusOf(Calc.monthOf(d)) === "closed") { msg.textContent = Calc.monthLabel(Calc.monthOf(d)) + " is closed. Change the date."; return; }
            S.hub.put("payments", tripPayment(t, envSel.value, acctSel.value, n, d, items));
            S.household.put("trips", { id: t.id, env: envSel.value, budget: "posted", budget_ref: "trip-" + t.id, posted: new Date().toISOString() });
            Kit.toast("Posted " + money(n) + " from " + envName(envSel.value));
            render();
          } }, "Post to Budget"),
          Kit.confirmButton("Leave out", "Tap again to leave out", function () {
            S.household.put("trips", { id: t.id, budget: "skipped" });
            render();
          })
        )
      )
    );
  }

  /* ---------------------------------------------------------------- */
  /*  Car: fill-ups and services into the books                        */
  /* ---------------------------------------------------------------- */

  function carEnv(role) {
    return activeEnvs().filter(function (e) { return e.car === role; })[0] || null;
  }

  function carRows(table) {
    var t = (S.car && S.car.tables[table]) || {};
    return Object.keys(t).map(function (k) { return t[k]; });
  }

  function carPayment(table, r, envId) {
    var fuel = table === "fuel";
    var note = fuel
      ? "Fuel, " + Calc.num(r.litres).toFixed(1) + " L at " + Math.round(Calc.num(r.odo)).toLocaleString("en-US") + " km" + (r.note ? ", " + r.note : "")
      : "Service at " + Math.round(Calc.num(r.odo)).toLocaleString("en-US") + " km" + (r.place ? ", " + r.place : "");
    return { id: (fuel ? "car-fuel-" : "car-svc-") + r.id, date: String(r.date).slice(0, 10), env: envId, acct: "", amount: Calc.r2(Calc.num(r.cost)), label: "", note: note, kind: "spend", source: "car" };
  }

  function stationCtx() {
    return { memory: smsMemory(), payments: S.data.payments };
  }

  /*
   * Fill-ups and services from Car post to the envelopes marked for them.
   * A fill-up the bank's message already logged (same envelope, same
   * amount, within a day) is linked to it instead, so it counts once.
   * Fill-ups the bank logged first are listed in Car to add their km.
   */
  function postCarEntries() {
    if (!S.car || !S.syncedOnce || !S.carSynced || !hasBooks()) return;
    var now = new Date().toISOString();
    var pays = [];
    var marks = [];
    var used = {};
    var asks = [];
    ["fuel", "services"].forEach(function (t) {
      carRows(t).forEach(function (r) { if (r.budget_ref && !r.del) used[r.budget_ref] = r.id; });
    });
    ["fuel", "services"].forEach(function (table) {
      var envRow = carEnv(table === "fuel" ? "fuel" : "service");
      carRows(table).forEach(function (r) {
        var payId = (table === "fuel" ? "car-fuel-" : "car-svc-") + r.id;
        var existing = S.hub.get("payments", payId);
        var open = function (p) { return statusOf(Calc.monthOf(Calc.dateOf(p))) !== "closed"; };
        if (r.del) {
          if (existing && open(existing)) pays.push({ id: payId, del: now });
          if ((existing || r.budget === "remove") && r.budget !== "removed") marks.push({ table: table, row: { id: r.id, budget: "removed" } });
          return;
        }
        if (r.budget === "linked") return;
        /* already posted: keep the payment in step with the entry (a device that had not heard it was posted may have cleared the mark) */
        if (existing) {
          var np = carPayment(table, r, existing.env);
          if (open(existing) && (Calc.num(existing.amount) !== np.amount || Calc.dateOf(existing) !== np.date || existing.note !== np.note)) {
            pays.push({ id: payId, amount: np.amount, date: np.date, note: np.note });
          }
          if (r.budget !== "posted" || r.budget_ref !== payId) marks.push({ table: table, row: { id: r.id, budget: "posted", budget_ref: payId } });
          return;
        }
        if (!envRow || !(Calc.num(r.cost) > 0) || (r.budget && r.budget !== "none" && r.budget !== "update")) return;
        var d = String(r.date).slice(0, 10);
        if (statusOf(Calc.monthOf(d)) === "closed") return;
        var amount = Calc.r2(Calc.num(r.cost));
        /* "yes", "ask" or "no": is this payment the fill-up? one already in its envelope counts as at a fuel shop */
        var fill = function (x) {
          if (x.source === "car" || used[x.id] || Calc.num(x.amount) <= 0 || /^(bill|sub|fee)-/.test(x.id)) return "no";
          return Calc.isSameMoney({ how: "car", out: true, amount: amount, date: d },
            { type: "sms", out: true, amount: sameAmount(x, envRow.id, amount) ? amount : Calc.num(x.amount), date: Calc.dateOf(x), station: isFor(x, envRow.id) || Sms.stationLike(stationCtx(), x.note, envRow.id) });
        };
        var same = S.data.payments.filter(function (x) { return isFor(x, envRow.id) && fill(x) === "yes" && sameAmount(x, envRow.id, amount); })[0];
        if (same) {
          used[same.id] = r.id;
          marks.push({ table: table, row: { id: r.id, budget: "linked", budget_ref: same.id, posted: now } });
          return;
        }
        var pay = carPayment(table, r, envRow.id);
        /* the same amount and day somewhere else: it waits for his answer rather than count twice */
        var other = S.data.payments.filter(function (x) {
          return (x.source === "sms" || x.source === "app") && x.kind !== "income" && x.vis !== "no" && fill(x) !== "no";
        }).sort(function (a, b) { return Math.abs(Calc.num(a.amount) - amount) - Math.abs(Calc.num(b.amount) - amount); })[0];
        if (other) {
          used[other.id] = r.id;
          asks.push({ table: table, entry: r.id, env: envRow.id, pay: pay, other: other.id });
          return;
        }
        pays.push(pay);
        marks.push({ table: table, row: { id: r.id, budget: "posted", budget_ref: pay.id, posted: now } });
      });
    });
    S.carAsk = asks;

    /* fuel the bank logged that has no fill-up in Car yet */
    var fuelEnv = carEnv("fuel");
    var start = String((S.car.get("settings", "delivered") || {}).value || "").slice(0, 10) || Calc.ymd(new Date(Date.now() - 60 * 86400000));
    var bank = {};
    carRows("bank").forEach(function (b) { bank[b.id] = b; });
    var want = {};
    if (fuelEnv) {
      S.data.payments.forEach(function (p) {
        if (p.source !== "sms" || !isFor(p, fuelEnv.id) || Calc.dateOf(p) < start || used[p.id] || Calc.num(p.amount) <= 0) return;
        want["b-" + p.id] = p;
      });
    }
    Object.keys(want).forEach(function (id) {
      var p = want[id];
      if (bank[id] && !bank[id].del) return;
      marks.push({ table: "bank", row: { id: id, ref: p.id, date: Calc.dateOf(p), amount: Calc.r2(chargeOf(p) ? partOf(chargeOf(p), fuelEnv.id) : Calc.num(p.amount)), merchant: p.note || "", done: "" } });
    });
    Object.keys(bank).forEach(function (id) {
      var b = bank[id];
      if (b.del || b.done || want[id]) return;
      marks.push({ table: "bank", row: { id: id, done: now } });
    });
    if (pays.length) S.hub.putMany(pays.map(function (x) { return { table: "payments", row: x }; }));
    if (marks.length) S.car.putMany(marks);
    if (pays.length) refresh();
  }

  /* yes: one purchase, kept as the charge already there, under fuel. no: the Car entry posts too */
  function answerCar(q, same) {
    var x = S.data.payments.filter(function (p) { return p.id === q.other; })[0];
    if (!x || !S.car) return;
    var now = new Date().toISOString();
    if (same) {
      var onCard = !!S.model.card && envOfPayment(x) === S.model.card.env;
      S.car.put(q.table, { id: q.entry, budget: "linked", budget_ref: x.id, posted: now });
      if (statusOf(Calc.monthOf(Calc.dateOf(x))) !== "closed") S.hub.put("payments", onCard ? { id: x.id, vis: q.env } : { id: x.id, env: q.env });
    } else {
      S.car.put(q.table, { id: q.entry, budget: "posted", budget_ref: q.pay.id, posted: now });
      S.hub.put("payments", Object.assign({}, q.pay, { date: openDate(q.pay.date) }));
    }
    S.carAsk = S.carAsk.filter(function (y) { return y !== q; });
    redraw();
  }

  function carAskSection() {
    if (!S.carAsk || !S.carAsk.length) return null;
    var box = h("div", { id: "car-ask" });
    S.carAsk.forEach(function (q) {
      var x = S.data.payments.filter(function (p) { return p.id === q.other; })[0];
      if (!x) return;
      var onCard = !!S.model.card && envOfPayment(x) === S.model.card.env;
      var where = onCard ? (x.vis ? "a card charge already sorted" : "a card charge not sorted yet") : envName(envOfPayment(x));
      box.appendChild(h("div", { class: "card-pad ask" },
        h("p", { class: "note" }, q.pay.note.split(",")[0] + " from Car, " + money(q.pay.amount) + " on " + Calc.dayLabel(q.pay.date) + ". There is " + money(x.amount) + " on " + Calc.dayLabel(Calc.dateOf(x)) + (x.note ? " (" + x.note + ")" : "") + ", " + where + ". Same purchase?"),
        h("div", { class: "btn-row" },
          h("button", { type: "button", class: "btn btn-primary", "data-car": "same", onclick: function () { answerCar(q, true); } }, "Yes, count it once"),
          h("button", { type: "button", class: "btn", "data-car": "both", onclick: function () { answerCar(q, false); } }, "No, add this too"))));
    });
    return section("From Car", box);
  }

  /* the car envelopes' balances, for the Car app */
  function shareCarEnvelopes() {
    if (!S.car || !S.syncedOnce || !S.carSynced || !hasBooks()) return;
    var M = S.model.current;
    var mo = S.model.byMonth[M];
    if (!mo) return;
    var now = new Date().toISOString();
    var want = {};
    activeEnvs().forEach(function (e) {
      if (e.car !== "fuel" && e.car !== "service") return;
      var o = mo.env[e.id] || { left: 0, spent: 0, received: 0 };
      want[e.id] = { id: e.id, name: e.name, role: e.car, left: Calc.r2(Calc.leftOf(o)), spent: Calc.r2(Calc.spentOf(o) - (o.received || 0)), month: M };
    });
    var writes = [];
    Object.keys(want).forEach(function (id) {
      var have = S.car.get("envelopes", id);
      var same = have && ["name", "role", "left", "spent", "month"].every(function (k) { return String(have[k]) === String(want[id][k]); });
      if (same && have.updated && Date.parse(now) - Date.parse(have.updated) < 3600000) return;
      writes.push({ table: "envelopes", row: Object.assign({ updated: now }, want[id]) });
    });
    S.car.all("envelopes").forEach(function (row) {
      if (!want[row.id]) writes.push({ table: "envelopes", row: { id: row.id, del: now } });
    });
    if (writes.length) S.car.putMany(writes);
  }

  /** What Car suggests for an envelope in a month: { amount, note } or null. */
  function carSuggest(e, m) {
    if (!S.car || !window.CarCalc || (e.car !== "fuel" && e.car !== "service")) return null;
    var d = {};
    ["settings", "fuel", "services", "odo"].forEach(function (t) { d[t] = S.car.all(t); });
    var r = Calc.range(m);
    var t = today();
    if (e.car === "fuel") {
      var f = CarCalc.fuelFor(d, Calc.daysBetween(r.start, r.end) + 1, t);
      return f ? { amount: f.amount, note: "about " + f.km.toLocaleString("en-US") + " km" + (f.fromSticker ? ", sticker km a litre" : "") } : null;
    }
    var mt = CarCalc.maintenanceFor(d, t, r.start, r.end);
    if (!mt.dated) return null;
    return { amount: mt.monthly, note: "saved monthly" + (mt.due ? ", " + money(mt.due) + " due this month" : "") + (mt.unknown.length ? ", some prices missing" : "") };
  }

  function suggestLine(e, m, inp, onSet) {
    var sg = carSuggest(e, m);
    if (!sg) return null;
    return h("button", { type: "button", class: "btn btn-quiet car-suggest", style: "padding:2px 0;min-height:0;font-size:13px;text-align:left;justify-content:flex-start", onclick: function () {
      inp.value = String(sg.amount);
      if (onSet) onSet();
    } }, "Car suggests " + money(sg.amount) + " (" + sg.note + "). Use it");
  }

  function viewTrips(main) {
    main.appendChild(back("Back", "/"));
    main.appendChild(h("div", null, title("Shopping trips", "From Household. Hers wait here for review; yours post by themselves.")));
    if (!S.household) {
      main.appendChild(h("p", { class: "empty" }, "This device's key does not open Household."));
      return;
    }
    var waiting = tripsWaiting();
    if (!waiting.length) main.appendChild(h("div", { class: "list" }, h("div", { class: "empty" }, "Nothing to review.")));
    waiting.forEach(function (t) {
      main.appendChild(tripCard(t));
    });
    var recent = S.household
      .all("trips")
      .filter(function (t) {
        return t.budget === "posted" || t.budget === "skipped";
      })
      .sort(function (a, b) {
        return String(b.date) < String(a.date) ? -1 : 1;
      })
      .slice(0, 20);
    if (!recent.length) return;
    var list = h("div", { class: "list", id: "trips-done" });
    recent.forEach(function (t) {
      var pay = t.budget === "posted" ? S.hub.get("payments", t.budget_ref) : null;
      var sub = t.budget === "posted" ? (pay ? envName(pay.env) + ", " + money(pay.amount) + (t.auto === "yes" ? ", posted by itself" : "") : "Payment deleted in Budget") : "Left out";
      list.appendChild(
        h(
          "div",
          { class: "row", "data-trip": t.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, tripStore(t) + ", " + Calc.dayLabel(String(t.date).slice(0, 10)) + (t.by ? ", " + t.by : "")), h("span", { class: "row-sub" }, sub)),
          Kit.confirmButton("Undo", "Tap again", function () {
            /* a trip linked to the bank's own charge leaves that charge alone */
            if (pay && pay.source !== "sms") {
              if (statusOf(Calc.monthOf(Calc.dateOf(pay))) === "closed") { Kit.toast("That month is closed."); return; }
              S.hub.remove("payments", pay.id);
            }
            /* an undone trip waits for review, even one that posted by itself */
            S.household.put("trips", { id: t.id, budget: "", budget_ref: "", posted: "", auto: "" });
            render();
          }, "btn btn-quiet")
        )
      );
    });
    main.appendChild(section("Done", list));
  }

  /* ---------------------------------------------------------------- */
  /*  Subscriptions: a list inside an envelope                         */
  /* ---------------------------------------------------------------- */

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function subsOf(envId, all) {
    return (S.data.subs || [])
      .filter(function (s) { return s.env === envId && (all || s.active !== "no"); })
      .sort(function (a, b) { return Calc.num(a.day) - Calc.num(b.day) || String(a.name).localeCompare(String(b.name)); });
  }

  function ordinal(n) {
    n = Number(n);
    var s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
    return n + s;
  }

  function subWhen(s) {
    return s.every === "year" ? "Every year, " + Number(s.day) + " " + (MONTHS[Number(s.month) - 1] || "") : "Every month on the " + ordinal(s.day);
  }

  /** This month's state of one subscription: paid (and when), due on a day, or not this month. */
  function subState(s, M) {
    if (!Calc.subDate(M, s)) return { paid: null, text: "Not this month" };
    if (S.data.payments.some(function (p) { return p.id === Calc.billId(M, s.env); })) return { paid: true, text: "Paid on payday with the whole envelope this month" };
    var pid = Calc.subId(M, s.id);
    var paid = S.data.payments.filter(function (p) { return p.id === pid || (p.sub === s.id && Calc.monthOf(Calc.dateOf(p)) === M); })[0];
    if (paid) {
      var bySms = S.data.sms.some(function (m) { return m.ref === paid.id && (m.status === "updated" || m.status === "posted"); });
      return { paid: paid, text: "Paid " + Calc.dayLabel(Calc.dateOf(paid)) + (Calc.r2(Calc.num(paid.amount)) !== Calc.r2(Calc.num(s.amount)) ? ", " + money(paid.amount) : "") + (bySms ? ", confirmed by the bank" : "") };
    }
    var d = Calc.subDate(M, s);
    var waits = S.expected.some(function (x) { return x.id === pid; });
    return { paid: null, text: d ? (waits ? "Expected " : "Due ") + Calc.dayLabel(d) + (waits ? ", not confirmed" : "") : "Not this month" };
  }

  /* ---------------------------------------------------------------- */
  /*  Next month, and the sweep                                        */
  /* ---------------------------------------------------------------- */

  /* room used in the cycle before m and not yet paid: m's payday pays it */
  function roomLine(m) {
    if (!S.model.card || !Calc.visaOn(S.data, S.model.current) || m < S.model.current) return null;
    var ahead = m === Calc.addMonths(S.model.current, 1);
    var mine = ahead ? Calc.room(S.data, S.model, S.model.current).due : 0;
    var before = ahead || m === S.model.current ? Calc.roomOwing(S.data, S.model, S.model.current) : 0;
    var due = Calc.r2(mine + before);
    var whose = mine > 0.005 ? (before > 0.005 ? "this month's and last month's room" : "this month's room") : "last month's room";
    var rent = env(setting("visa_extra_env") || "rent");
    return due > 0.005 ? h("p", { class: "note", id: "room-next" }, money(due) + " of " + whose + " will be paid from " + (rent ? rent.name : envName(S.model.index.remaining)) + ".") : null;
  }

  function viewNext(main) {
    main.appendChild(back("Month"));
    var n = S.next;
    var o = n.outlook;
    var M = S.model.current;
    var lent = roomLine(Calc.addMonths(M, 1));
    main.appendChild(h("h1", { class: "page-title" }, "What is short"));
    main.appendChild(h("p", { class: "page-lead" }, "What is short today, plus dated charges that will not fit before " + Calc.monthLabel(Calc.addMonths(M, 1)) + " opens."));
    main.appendChild(h("div", { class: "hero" },
      h("span", { class: "hero-value" + (n.startsAt < 0 ? " neg" : ""), id: "next-hero" }, money(n.startsAt), h("span", { class: "cur" }, "SAR")),
      h("span", { class: "hero-label" }, "Next month starts at this. " + statusParts().head + "." + (statusParts().card ? " " + statusParts().card : ""))));
    if (lent) main.appendChild(lent);

    var over = h("div", { class: "list", id: "next-over" });
    if (!o.short.length) over.appendChild(h("div", { class: "empty" }, "No envelope is short."));
    o.short.forEach(function (s) {
      var why = s.by ? s.charges.map(function (x) { return x.name + " " + money(x.amount) + " on " + Calc.dayLabel(x.date) + (x.side === "card" ? " (Visa)" : ""); }).join(", ") : "Below zero now";
      over.appendChild(h("a", { class: "row-link", href: coverHref(s), "data-short": s.env },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, s.name), h("span", { class: "row-sub wrap" }, why + ". Tap to move money here")),
        h("span", { class: "amt neg" }, money(s.amount))));
    });
    main.appendChild(section("Short, by envelope", over));
    var gone = skippedRows();
    if (gone.length) main.appendChild(section("Skipped this month", h("div", { class: "list", id: "next-skipped" }, gone)));

    /* guesses, kept apart from the figure above */
    var guess = [];
    S.fc.items.forEach(function (i) {
      if (!S.daily[i.env]) return;
      var bits = [];
      if (i.hasCap && i.atCap < -0.005) bits.push(money(i.atCap) + " at " + money(i.capDay) + " a day");
      if (paceShown() && i.atPace < -0.005) bits.push(money(i.atPace) + " at today's pace");
      if (bits.length) guess.push(h("a", { class: "row-link", href: "#/env/" + i.env },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, i.name), h("span", { class: "row-sub wrap" }, "Could end " + bits.join(", "))), chevron()));
    });
    if (guess.length) main.appendChild(section("Estimate only, not counted above", h("div", { class: "list", id: "next-estimate" }, guess)));

    var cards = h("div", { class: "list", id: "next-card-list" });
    n.cards.forEach(function (c) {
      cards.appendChild(kv(c.name + ": on the open statement (cut " + Calc.dayLabel(c.nextCut) + ")", money(c.open)));
      if (c.closed > 0.005) cards.appendChild(kv(c.name + ": closed statement, unpaid", money(c.closed)));
    });
    if (o.card) cards.appendChild(kv("Card owes", money(o.card.owed)));
    if (o.card && o.card.known) {
      cards.appendChild(kv("Still to cover", money(o.card.uncovered)));
      if (o.card.later > 0.005) cards.appendChild(kv("Next payday pays", money(o.card.later)));
    }
    if (!n.cards.length) cards.appendChild(h("div", { class: "empty" }, "No card set up."));
    main.appendChild(section("The card", cards));

    if (n.nextVariable !== null) {
      main.appendChild(section("What it does to next month", h("div", { class: "list" },
        kv("Variable envelopes, standard", money(n.nextVariable)),
        kv("Carried in", money(n.startsAt)),
        kv("Left to spend", money(n.nextVariableAfter)),
        kv("Cut to the budget", n.reducePct !== null && n.startsAt < 0 ? n.reducePct + "%" : "None"))));
    }
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:16px" }, h("a", { class: "btn", href: "#/sweep" }, "Tidy up envelopes")));
  }

  function viewSweep(main) {
    main.appendChild(back("More", "/more"));
    main.appendChild(h("div", null, title("Tidy up before payday", "Spare money moves to the envelopes that are short; what is left over goes to Remaining. Car, funds, bills, Subscriptions and envelopes you marked are never touched, and what is still due stays.")));
    var plan = sweepNow();
    var card = sweepCard(plan);
    if (card) main.appendChild(card);
    else main.appendChild(h("div", { class: "list" }, h("div", { class: "empty", id: "sweep-empty" }, plan.open ? "Nothing to tidy up: no envelope has spare money to move." : "Opens on " + Calc.dayLabel(plan.opens) + ", 4 days before payday.")));
    var moved = sweptTransfers();
    if (moved) main.appendChild(moved);
    var sp = h("div", { class: "list", id: "sweep-spare" });
    if (plan.open) plan.spare.forEach(function (x) { sp.appendChild(kv(x.name, money(x.spare) + " spare")); });
    plan.short.forEach(function (x) { sp.appendChild(kv(x.name, money(x.need) + " short")); });
    if (sp.childNodes.length) main.appendChild(section("Where each stands", sp));
  }

  /* ---------------------------------------------------------------- */
  /*  Planned purchases                                                */
  /* ---------------------------------------------------------------- */

  function purchasesOf(envId, bought) {
    return (S.data.purchases || [])
      .filter(function (p) { return p.env === envId && (bought ? p.status === "bought" : p.status !== "bought"); })
      .sort(function (a, b) {
        if (bought) return String(b.bought || "").localeCompare(String(a.bought || ""));
        return Calc.num(a.order) - Calc.num(b.order) || String(a.added || "").localeCompare(String(b.added || ""));
      });
  }

  /* bank charges on the card in a month that could be this purchase, not yet tied to a bought item */
  function cardCharges(envId, amount, month, unsorted) {
    var tied = {};
    (S.data.purchases || []).forEach(function (x) { if (x.ref) tied[x.ref] = 1; });
    return S.data.payments.filter(function (x) {
      var c = x.source === "sms" && !tied[x.id] && Calc.monthOf(Calc.dateOf(x)) === month && chargeOf(x);
      if (!c) return false;
      return Calc.closeAmount(partOf(c, envId), amount) || (unsorted && !!c.unsorted && Calc.closeAmount(c.unsorted, amount));
    });
  }

  /** The envelope's plan: what is saved now and what goes in each month pay for the list from the top. */
  function purchasePlanOf(envId) {
    var e = env(envId);
    var M = S.model.current;
    var mo = S.model.byMonth[M];
    var oe = mo && mo.env[envId];
    var saved = oe ? (oe.visa ? oe.visa.cash : oe.left) : 0;
    var monthly = Calc.num(e.standard);
    var items = purchasesOf(envId);
    /* with a Visa share, an instalment's money may be on the card already: not taken from the account again */
    var covered = 0;
    var done = Calc.paidItems(S.data, S.model.index, S.model.card, M);
    var open = items.filter(function (it) { return !done[it.id]; });
    if (oe && oe.visa) {
      var nextPay = Calc.range(Calc.addMonths(M, 1)).start;
      var due = open.reduce(function (t, it) { return Calc.itemType(it) === "instalment" && it.by && it.by < nextPay ? Calc.r2(t + Calc.num(it.price)) : t; }, 0);
      covered = Math.min(Math.max(0, oe.visa.left), due);
    }
    var have = Calc.r2(saved + covered);
    var planned = Calc.purchasePlan(open, have, monthly, M, { today: today() });
    var rows = items.map(function (it) {
      if (done[it.id]) return { item: it, type: Calc.itemType(it), state: "paid", paid: done[it.id], date: it.by || null, months: 0, late: false };
      return planned.shift();
    });
    return { saved: saved, monthly: monthly, rows: rows, summary: Calc.purchaseSummary(open, have, today()) };
  }

  function planText(r) {
    if (r.paid) return (r.paid.card ? "Charged on the Visa" : "Paid") + ". Mark it bought";
    if (r.state === "due") return r.date ? "Due " + Calc.dayLabel(r.date) + (r.days < 0 ? ", " + (-r.days) + " days late" : r.days === 0 ? ", today" : ", in " + r.days + (r.days === 1 ? " day" : " days")) : "Instalment, no date yet";
    if (r.state === "inflow") return r.item.by ? "Money in, expected " + Calc.dayLabel(r.item.by) : "Money in, counted as saved";
    if (r.state === "ready") return "Ready now";
    if (r.state === "stuck") return "Nothing goes in each month: set the standard month in Plan";
    var t = "About " + Calc.monthLabel(Calc.monthOf(r.date)) + (r.months === 1 ? ", next payday" : ", in " + r.months + " paydays");
    if (r.late) t += ". Late for " + Calc.dayLabel(r.item.by) + (r.needMonthly ? ": needs " + money(r.needMonthly) + " a month" : "");
    return t;
  }

  var TYPE_NAMES = { oneoff: "To buy", instalment: "Instalments", inflow: "Money coming in" };

  function viewBuy(main, envId) {
    var e = env(envId);
    if (!e) return viewMissing(main);
    main.appendChild(back(e.name, "/env/" + envId));
    main.appendChild(h("div", null, title("Planned purchases", "From " + e.name + ". Instalments keep their dates, things to buy wait in your order, and money coming in counts as saved.")));
    var p = purchasePlanOf(envId);
    var sm = p.summary;
    var oneoffs = p.rows.filter(function (r) { return r.type === "oneoff"; });
    var last = oneoffs[oneoffs.length - 1];
    var sum = h("div", { class: "list", id: "buy-summary" });
    sum.appendChild(kv("Saved now", money(p.saved)));
    sum.appendChild(kv("Free to spend", money(sm.free)));
    sum.appendChild(kv("Due in the next 30 days", money(sm.due30)));
    sum.appendChild(kv("Goes in each month", money(p.monthly)));
    sum.appendChild(kv("Things to buy, in all", money(sm.oneoffTotal)));
    if (sm.instalmentTotal) sum.appendChild(kv("Instalments still to pay", money(sm.instalmentTotal)));
    if (last) sum.appendChild(kv("Everything bought by", last.state === "ready" ? "Now" : last.state === "stuck" ? "Not with nothing going in" : Calc.monthLabel(Calc.monthOf(last.date))));
    main.appendChild(sum);
    if (sm.beforePayday > 0.005) main.appendChild(h("p", { class: "note" }, money(sm.beforePayday) + " of instalments fall due before payday on " + Calc.dayLabel(sm.nextPayday) + ", so free to spend is " + money(sm.free) + "."));

    var order = ["instalment", "oneoff", "inflow"];
    var anyRows = false;
    order.forEach(function (type) {
      var rows = p.rows.filter(function (r) { return r.type === type; });
      if (type === "instalment") rows.sort(function (a, b) { return String(a.item.by || "9999").localeCompare(String(b.item.by || "9999")); });
      if (!rows.length) return;
      anyRows = true;
      var list = h("div", { class: "list", id: "buy-list-" + type });
      rows.forEach(function (r, i) {
        var it = r.item;
        var move = function (d) {
          var items = purchasesOf(envId);
          var ids = items.map(function (x) { return x.id; });
          var queue = rows.map(function (x) { return x.item.id; });
          var j = i + d;
          if (j < 0 || j >= queue.length) return;
          /* swap the two one-offs where they stand in the whole list */
          var pa = ids.indexOf(queue[i]);
          var pb = ids.indexOf(queue[j]);
          var t = items[pa];
          items[pa] = items[pb];
          items[pb] = t;
          S.hub.putMany(items.map(function (x, n) { return { table: "purchases", row: { id: x.id, order: n + 1 } }; }));
          render();
        };
        var rowKids = [];
        if (type === "oneoff") {
          rowKids.push(h("div", { class: "buy-move" },
            h("button", { type: "button", class: "btn btn-quiet", "aria-label": "Move up", disabled: i === 0, onclick: function () { move(-1); } }, "▲"),
            h("button", { type: "button", class: "btn btn-quiet", "aria-label": "Move down", disabled: i === rows.length - 1, onclick: function () { move(1); } }, "▼")));
        }
        rowKids.push(h("a", { class: "row-main", href: "#/buyitem/" + it.id, style: "color:inherit;text-decoration:none" },
          h("span", { class: "row-title" }, it.name + (it.on_card === "yes" ? " (on card)" : "")),
          h("span", { class: "row-sub", "data-tone": r.late || (r.days !== undefined && r.days !== null && r.days < 0) ? "bad" : r.state === "ready" ? "good" : null }, planText(r))));
        rowKids.push(amountText(it.price, type === "inflow" ? "in" : ""));
        list.appendChild(h("div", { class: "row buy-row", "data-buy": it.id }, rowKids));
      });
      main.appendChild(section(TYPE_NAMES[type], list));
    });
    if (!anyRows) main.appendChild(h("div", { class: "list", style: "margin-top:12px" }, h("div", { class: "empty" }, "Nothing on the list yet.")));
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:10px" }, h("a", { class: "btn btn-primary", href: "#/buyitem/new?env=" + envId, id: "buy-add" }, "Add something")));
    if (Calc.r2(p.monthly) <= 0 && oneoffs.length) main.appendChild(h("p", { class: "note" }, "This envelope gets nothing each month yet. Set its standard month in Plan."));

    var done = purchasesOf(envId, true).slice(0, 20);
    if (done.length) {
      var dl = h("div", { class: "list", id: "buy-done" });
      done.forEach(function (it) {
        dl.appendChild(h("div", { class: "row", "data-buy": it.id },
          h("div", { class: "row-main" }, h("span", { class: "row-title" }, it.name), h("span", { class: "row-sub" }, "Bought " + Calc.dayLabel(it.bought) + " for " + money(it.paid))),
          Kit.confirmButton("Undo", "Tap again", function () {
            var pay = it.ref ? S.hub.get("payments", it.ref) : null;
            if (pay && statusOf(Calc.monthOf(Calc.dateOf(pay))) === "closed") { Kit.toast("That month is closed."); return; }
            /* tied to the bank's own charge: that stays */
            if (pay && pay.source !== "sms") S.hub.remove("payments", pay.id);
            S.hub.put("purchases", { id: it.id, status: "", bought: "", paid: "", ref: "" });
            render();
          }, "btn btn-quiet")));
      });
      main.appendChild(section("Bought", dl));
    }
  }

  function viewBuyItem(main, id, query) {
    var isNew = id === "new";
    var it = isNew ? { env: query.env || "" } : (S.data.purchases || []).filter(function (x) { return x.id === id; })[0];
    if (!it || !env(it.env)) return viewMissing(main);
    var e = env(it.env);
    main.appendChild(back("Planned purchases", "/buy/" + it.env));
    main.appendChild(h("h1", { class: "page-title" }, isNew ? "Add something to buy" : it.name));
    var name = h("input", { class: "field-input", type: "text", id: "buy-name", value: it.name || "", placeholder: "What it is" });
    var price = numberInput(it.price, { id: "buy-price", placeholder: "0.00" });
    var by = h("input", { class: "field-input", type: "date", id: "buy-by", value: it.by || "" });
    var note = h("input", { class: "field-input", type: "text", id: "buy-note", value: it.note || "", placeholder: "Optional: where, which model, a link" });
    var type = select([
      { value: "oneoff", label: "Something to buy: waits in the queue" },
      { value: "instalment", label: "Instalment: fixed date, never delayed" },
      { value: "inflow", label: "Money coming in: counts as saved" },
    ], isNew ? "oneoff" : Calc.itemType(it), { id: "buy-type" });
    var onCard = h("input", { type: "checkbox", id: "buy-card", checked: it.on_card === "yes" });
    var cardLine = h("label", { class: "check-line" }, onCard, h("span", null, "Paid by card. Short only if the Visa share cannot hold it."));
    function showCard() { cardLine.hidden = type.value !== "oneoff"; }
    type.addEventListener("change", showCard);
    showCard();
    main.appendChild(field("Name", name));
    main.appendChild(field("Kind", type));
    main.appendChild(h("div", { class: "two" }, field("Price", price), field("Date", by)));
    main.appendChild(h("p", { class: "note", style: "margin-top:-4px" }, "The date is when an instalment falls due, or when money is expected. For something to buy it is optional: the list says if it will be late and what a month it would need."));
    main.appendChild(cardLine);
    main.appendChild(field("Note", note));
    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary(isNew ? "Add to the list" : "Save", function () {
      var nm = name.value.trim();
      var n = readNumber(price);
      if (!nm) { msg.textContent = "Give it a name."; return; }
      if (n === null || isNaN(n) || n <= 0) { msg.textContent = "Type the price, more than 0."; return; }
      if (type.value === "instalment" && !by.value) { msg.textContent = "An instalment needs its due date."; return; }
      var row = { env: it.env, name: nm, price: n, by: by.value || "", note: note.value.trim(), type: type.value, on_card: type.value === "oneoff" && onCard.checked ? "yes" : "" };
      if (isNew) {
        row.order = purchasesOf(it.env).length + 1;
        row.added = new Date().toISOString();
        row.status = "";
      } else row.id = it.id;
      S.hub.put("purchases", row);
      Kit.toast(nm + (isNew ? " added" : " saved"));
      go("/buy/" + it.env);
    }, "buy-save")));
    main.querySelector(".save-bar button").id = "buy-save";
    if (isNew || it.status === "bought") return;

    /* bought it: the payment comes out of the envelope */
    var amount = numberInput(Calc.num(it.price).toFixed(2), { id: "buy-paid" });
    var date = h("input", { class: "field-input", type: "date", id: "buy-date", value: today() });
    var credit = S.model.index.accts.filter(function (a) { return a.type === "credit" && a.active !== "no"; })[0];
    var acctSel = select(acctOptions(true, "Envelope's account"), it.on_card === "yes" && credit ? credit.id : "", { id: "buy-acct", "aria-label": "Account" });
    var bmsg = errorLine();
    var p = purchasePlanOf(it.env);
    var mine = p.rows.filter(function (r) { return r.item.id === it.id; })[0];
    var boughtBox = h("div", null,
      mine && mine.type === "oneoff" && mine.state !== "ready" ? h("p", { class: "note", style: "margin-top:0" }, "Not fully saved for yet: " + e.name + " has " + money(p.saved) + ". Buying it now leaves less for the rest of the list.") : null,
      h("div", { class: "two" }, field("Paid", amount), field("Date", date)),
      field("Paid from", acctSel),
      bmsg,
      h("div", { class: "btn-row" }, h("button", { type: "button", class: "btn btn-primary", id: "buy-bought", onclick: function () {
        var n = readNumber(amount);
        if (n === null || isNaN(n) || n <= 0) { bmsg.textContent = "Type what you paid."; return; }
        var d = date.value || today();
        if (statusOf(Calc.monthOf(d)) === "closed") { bmsg.textContent = Calc.monthLabel(Calc.monthOf(d)) + " is closed. Change the date."; return; }
        function add() {
          var pid = "buy-" + it.id;
          S.hub.putMany([
            { table: "payments", row: { id: pid, date: d, env: it.env, acct: acctSel.value, amount: n, label: "", note: it.name, kind: "spend", source: "plan" } },
            { table: "purchases", row: { id: it.id, status: "bought", bought: d, paid: n, ref: pid } },
          ]);
          Kit.toast("Bought " + it.name + ". " + money(n) + " from " + e.name);
          go("/buy/" + it.env);
        }
        /* the bank may have logged this on the card already */
        var seen = cardCharges(it.env, n, Calc.monthOf(d), true)[0];
        if (!seen) return add();
        askSame(boughtBox, it.env, seen, function () {
          var writes = [{ table: "purchases", row: { id: it.id, status: "bought", bought: Calc.dateOf(seen), paid: n, ref: seen.id } }];
          if (chargeOf(seen).unsorted) writes.push({ table: "payments", row: { id: seen.id, env: S.model.card.env, acct: S.model.card.acct, vis: it.env } });
          S.hub.putMany(writes);
          Kit.toast("Bought " + it.name + ", counted once");
          go("/buy/" + it.env);
        }, add);
      } }, "Mark as bought")));
    main.appendChild(section("Bought it", boughtBox));
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, Kit.confirmButton("Delete", "Tap again to delete", function () {
      S.hub.remove("purchases", it.id);
      go("/buy/" + it.env);
    })));
  }

  function viewSubs(main, envId) {
    var e = env(envId);
    if (!e) return viewMissing(main);
    var M = S.model.current;
    main.appendChild(back(e.name, "/env/" + envId));
    main.appendChild(h("div", null, title("Subscriptions", "In " + e.name + (Calc.postsItself(e) ? ". Each one posts itself on its own day, and its bank message corrects the amount." : ". Each one is expected on its day and counts as paid when the bank message arrives, or when you say so."))));
    var all = subsOf(envId, true);
    var list = h("div", { class: "list", id: "subs" });
    if (!all.length) list.appendChild(h("div", { class: "empty" }, "None yet."));
    all.forEach(function (s) {
      var st = subState(s, M);
      list.appendChild(h("a", { class: "row-link", href: "#/sub/" + s.id, "data-sub": s.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, s.name + (s.active === "no" ? " (stopped)" : "")), h("span", { class: "row-sub" }, subWhen(s) + ". " + (s.active === "no" ? "" : st.text))),
        amountText(s.amount, s.every === "year" ? "muted" : ""), chevron()));
    });
    main.appendChild(list);
    main.appendChild(h("div", { class: "btn-row", style: "margin-top:10px" }, h("a", { class: "btn btn-primary", href: "#/sub/new?env=" + envId }, "Add a subscription")));

    var t = Calc.subsMonthly(subsOf(envId));
    if (all.length) {
      var rows = h("div", { class: "list" });
      rows.appendChild(kv("Monthly ones", money(t.monthly)));
      if (t.yearly) rows.appendChild(kv("Yearly ones, " + money(t.yearly) + " a year", money(Calc.r2(t.yearly / 12)) + " a month"));
      rows.appendChild(kv("Set aside each month", money(t.perMonth)));
      rows.appendChild(kv("Standard month now", money(e.standard)));
      main.appendChild(section("What it costs", rows));
      if (Calc.r2(Calc.num(e.standard)) !== t.perMonth) {
        main.appendChild(h("div", { class: "btn-row", style: "margin-top:8px" }, h("button", { class: "btn", type: "button", id: "subs-standard", onclick: function () {
          S.hub.put("envelopes", { id: envId, standard: t.perMonth });
          Kit.toast("Standard month for " + e.name + " is " + money(t.perMonth));
          render();
        } }, "Make " + money(t.perMonth) + " the standard month")));
      }
      if (t.yearly && e.kind === "bill") {
        main.appendChild(h("p", { class: "note" }, "This envelope is a Bill, so what is left goes to Remaining at the end of each month, and the money set aside for yearly ones would not build up. Change its kind to Spending in Settings."));
      }
    }
  }

  function viewSub(main, id, query) {
    var isNew = id === "new";
    var s = isNew ? { env: query.env || "", every: "month", active: "yes" } : (S.data.subs || []).filter(function (x) { return x.id === id; })[0];
    if (!s || !env(s.env)) return viewMissing(main);
    main.appendChild(back("Subscriptions", "/subs/" + s.env));
    main.appendChild(h("h1", { class: "page-title" }, isNew ? "New subscription" : s.name));
    var name = h("input", { class: "field-input", type: "text", id: "sub-name", value: s.name || "", placeholder: "Netflix" });
    var amount = numberInput(s.amount, { id: "sub-amount", placeholder: "0.00" });
    var day = numberInput(s.day, { id: "sub-day", inputmode: "numeric", placeholder: "1 to 31" });
    var every = select([{ value: "month", label: "Every month" }, { value: "year", label: "Every year" }], s.every || "month", { id: "sub-every" });
    var month = select(MONTHS.map(function (m, i) { return { value: String(i + 1), label: m }; }), s.month || "1", { id: "sub-month" });
    var merchant = h("input", { class: "field-input", type: "text", id: "sub-merchant", value: s.merchant || "", placeholder: "Optional, like NETFLIX", dir: "ltr" });
    var paidWith = select([{ value: "", label: "The envelope's usual account" }].concat(acctOptions(false)), s.acct || "", { id: "sub-acct" });
    var active = select([{ value: "yes", label: "Active" }, { value: "no", label: "Stopped" }], s.active || "yes", { id: "sub-active" });
    main.appendChild(field("Name", name));
    main.appendChild(h("div", { class: "two" }, field("Amount", amount), field("Day it charges", day)));
    main.appendChild(field("How often", every));
    var monthField = field("Month it renews", month);
    main.appendChild(monthField);
    function showMonth() { monthField.hidden = every.value !== "year"; }
    every.addEventListener("change", showMonth);
    showMonth();
    main.appendChild(field("Name in the bank message", merchant, "How it shows in the SMS. Leave it empty if the name is the same."));
    main.appendChild(field("Paid with", paidWith, "Used from the January 2027 cycle."));
    main.appendChild(field("Status", active));
    var msg = errorLine();
    main.appendChild(msg);
    main.appendChild(h("div", { class: "save-bar" }, primary(isNew ? "Add subscription" : "Save", function () {
      var nm = name.value.trim();
      var n = readNumber(amount);
      var d = readNumber(day);
      if (!nm) { msg.textContent = "Give it a name."; return; }
      if (n === null || isNaN(n) || n <= 0) { msg.textContent = "Type the amount, more than 0."; return; }
      if (d === null || isNaN(d) || d < 1 || d > 31) { msg.textContent = "The day is a day of the month, 1 to 31."; return; }
      var row = { env: s.env, name: nm, amount: n, day: Math.round(d), every: every.value, month: every.value === "year" ? Number(month.value) : 0, merchant: merchant.value.trim(), active: active.value, acct: paidWith.value };
      if (!isNew) row.id = s.id;
      S.hub.put("subs", row);
      Kit.toast(nm + (isNew ? " added" : " saved"));
      go("/subs/" + s.env);
    })));
    if (!isNew) {
      main.appendChild(h("div", { class: "btn-row", style: "margin-top:12px" }, Kit.confirmButton("Delete", "Tap again to delete", function () {
        S.hub.remove("subs", s.id);
        go("/subs/" + s.env);
      })));
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Bank messages                                                    */
  /* ---------------------------------------------------------------- */

  var BANK_NAMES = { rajhi: "Al Rajhi", snb: "SNB", alinma: "Alinma", sab: "SAB", stc: "STC Bank", urpay: "UrPay", barq: "Barq", anb: "ANB" };

  /** The single envelope an account holds, if it holds only one. */
  function onlyEnvOf(acctId) {
    if (!acctId) return "";
    var held = activeEnvs().filter(function (e) { return e.home_acct === acctId && e.kind !== "remaining"; });
    return held.length === 1 ? held[0].id : "";
  }

  function smsIgnore() {
    return String(setting("sms_ignore") || "").split(/[\s,]+/).filter(String);
  }

  function smsMemory() {
    var m = {};
    (S.data.memory || []).forEach(function (r) { if (r.key) m[r.key] = r.env; });
    return m;
  }

  function arrivedDay(ts) {
    return ts ? Calc.ymd(new Date(ts)) : today();
  }

  /*
   * Reads new messages and acts on them: logs, matches, corrects bills and
   * subscriptions, or leaves them for you. Runs once this device has caught
   * up, like bills posting themselves.
   */
  function processSms() {
    if (!S.syncedOnce || !hasBooks() || S.processing) return;
    settleWaitingMoves();
    var todo = S.data.sms.filter(function (r) { return r.ts && r.text && (!r.status || r.status === "waiting"); })
      .sort(function (a, b) { return String(a.ts) < String(b.ts) ? -1 : 1; });
    if (!todo.length) return;
    S.processing = true;
    try {
      var linked = linkedRefs();
      var others = S.data.sms.filter(function (r) { return r.status && r.status !== "waiting"; }).map(function (r) { return { date: r.date, status: r.status, amount: Calc.num(r.amount) }; });
      var trips = S.household ? S.household.all("trips") : [];
      var ctx = {
        accounts: S.model.index.accts,
        envs: activeEnvs(),
        ignore: smsIgnore(),
        memory: smsMemory(),
        subs: S.data.subs || [],
        subAcct: function (sub, m) { return Calc.subAcct(S.data, m, sub); },
        payments: S.data.payments.slice(),
        trips: trips,
        others: others,
        linked: linked,
        expected: S.coming,
        now: new Date().toISOString(),
        card: S.model.card ? S.model.card.acct : "",
        cardEnv: S.model.card ? S.model.card.env : "",
        visaOn: function (m) { return Calc.visaOn(S.data, m); },
        visaFrom: Calc.VISA_FROM,
        closed: function (m) { return statusOf(m) === "closed"; },
      };
      var pays = [];
      var smsRows = [];
      var tripMarks = [];
      var lates = [];
      /* each row as it was before this run's earlier writes: what a message's Undo puts back */
      var shadow = {};
      function before(table, id) {
        var k = table + "/" + id;
        if (k in shadow) return shadow[k];
        return (table === "trips" ? S.household : S.hub).raw(table, id) || null;
      }
      function note(w) {
        shadow[w.table + "/" + w.row.id] = Object.assign({}, before(w.table, w.row.id), w.row);
      }
      var seen = S.data.sms.filter(function (o) { return o.status && o.status !== "waiting" && o.status !== "duplicate"; });
      todo.forEach(function (r) {
        var text = Sms.clean(r.text);
        /* the same message twice (two automations both caught it) is read once */
        var twin = seen.filter(function (o) {
          return o.id !== r.id && Sms.clean(o.text) === text && Math.abs(Date.parse(o.ts) - Date.parse(r.ts)) < 30 * 60000;
        })[0];
        if (twin) {
          smsRows.push({ id: r.id, status: "duplicate", ref: twin.id, bank: twin.bank || "", amount: Calc.num(twin.amount), date: twin.date || "", merchant: twin.merchant || "" });
          return;
        }
        var p = Sms.read(r.text, r.sender, arrivedDay(r.ts));
        var d = Sms.decide(r, p, ctx);
        var row = { id: r.id, kind: p.type, bank: p.bank, amount: p.amount || 0, date: p.date || "", merchant: p.merchant || p.biller || "", status: d.status, back: "" };
        var from = { pays: pays.length, lates: lates.length, trips: tripMarks.length };
        var hit = d.status === "post" || d.status === "update" || d.status === "match";
        var moved = hit && (d.fix && d.fix.acct) ? d.fix.acct : "";
        switch (d.status) {
          case "post":
            pays.push(d.payment);
            linked[d.payment.id] = 1;
            var item = S.coming.filter(function (x) { return x.id === d.payment.id; })[0];
            lateWrites(item, d.payment).forEach(function (w) { lates.push(w.row); });
            Object.assign(row, { status: "posted", ref: d.payment.id, env: d.payment.env, acct: d.payment.acct, flag: d.flag || "", sub: d.sub || "" });
            break;
          case "match":
            Object.assign(row, { status: "matched", ref: d.ref });
            if (d.fix) pays.push(Object.assign({ id: d.ref }, d.fix));
            /* an older bill he had typed: its money comes back from Remaining */
            if (d.late) lateWrites(d.late, Object.assign({}, before("payments", d.ref), d.fix)).forEach(function (w) { lates.push(w.row); });
            linked[d.ref] = 1;
            if (d.postTrip) {
              var tr = trips.filter(function (x) { return x.id === d.postTrip.trip; })[0];
              pays.push(tripPayment(tr, d.postTrip.env, d.postTrip.acct, p.amount, String(tr.date || p.date).slice(0, 10), tripItems(tr)));
              tripMarks.push({ table: "trips", row: { id: tr.id, env: d.postTrip.env, budget: "posted", budget_ref: "trip-" + tr.id, posted: new Date().toISOString() } });
              row.trip = tr.id;
            }
            break;
          case "update":
            pays.push(Object.assign({ id: d.ref, amount: d.amount }, d.fix || {}));
            var lm = S.hub.get("moves", "late-" + d.ref);
            if (lm) lates.push(Object.assign({ id: lm.id, amount: Math.min(Calc.num(lm.amount), d.amount) }, d.fix && d.fix.acct ? { from_acct: d.fix.acct, to_acct: d.fix.acct } : {}));
            Object.assign(row, { status: "updated", ref: d.ref, was: d.was, env: d.env || "", flag: d.flag || "", sub: d.sub || "" });
            linked[d.ref] = 1;
            break;
          case "move":
            Object.assign(row, { status: "move", from_acct: d.from || "", to_acct: d.to || "" });
            Object.assign(row, { side: Sms.sideOf(p), moved: p.amount });
            if (d.payday && oneOfPayday(row, p)) row.status = "move-ok";
            var done = recordedCardMove(d.to, p, linked);
            var already = done ? done.id : Calc.movedBefore(S.data, { from: row.from_acct, to: row.to_acct, side: row.side, amount: p.amount, fee: p.fee, date: p.date }, usedBy(linked, r));
            if (already) {
              Object.assign(row, { status: "move-ok", ref: already });
              var fee = droppedFee(r.id, p.fee, p.amount, p.date, row.from_acct, already);
              if (fee) pays.push(fee.row);
              already.split(",").forEach(function (x) { linked[x] = 1; });
            }
            break;
          case "ignored":
            row.why = d.why || "";
            if (d.note) row.what = d.note;
            break;
          case "review":
            /* the payday transfer arriving in the paying account, after the tick */
            var sent = d.reason === "money-in" && S.model.card && d.acct !== S.model.card.acct ? recordedCardMove(d.acct, p, linked) : null;
            if (sent) {
              Object.assign(row, { status: "move-ok", ref: sent.id });
              linked[sent.id] = 1;
              break;
            }
            row.sub = d.sub || "";
            Object.assign(row, { reason: d.reason, number: d.number || "", key: d.key || "", what: d.what || p.merchant || p.biller || "", acct: d.acct || "", currency: d.currency || "", foreign: d.foreign || "", bill: d.bill || "" });
            if (d.reason === "same" || d.reason === "again") Object.assign(row, { env: d.env || "", same: d.same || "" });
            break;
        }
        seen.push(r);
        if (moved) row.paidfrom = moved;
        /* the next message of this batch sees what this one wrote: a second one never overwrites the first */
        var wrote = d.status === "post" ? d.payment : hit && d.ref ? Object.assign({ id: d.ref }, d.fix, d.amount ? { amount: d.amount } : {}) : null;
        if (wrote) {
          var at = ctx.payments.map(function (x) { return x.id; }).indexOf(wrote.id);
          if (at < 0) ctx.payments.push(Object.assign({}, wrote));
          else ctx.payments[at] = Object.assign({}, ctx.payments[at], wrote);
        }
        if (d.status === "waiting" && r.status === "waiting") return;
        (pairUp(r, p, row, smsRows) || []).forEach(function (w) {
          if (w.table === "moves") lates.push(w.row);
          else if (!pays.some(function (x) { return x.id === "fee-" + row.pair; })) pays.push(w.row);
        });
        var writes = pays.slice(from.pays).map(function (x) { return { table: "payments", row: x }; })
          .concat(lates.slice(from.lates).map(function (x) { return { table: "moves", row: x }; }), tripMarks.slice(from.trips));
        if (writes.length) row.back = JSON.stringify(reverseOf(writes, before));
        writes.forEach(note);
        others.push({ date: row.date, status: row.status, amount: row.amount });
        smsRows.push(row);
      });
      var writes = pays.map(function (x) { return { table: "payments", row: x }; }).concat(lates.map(function (x) { return { table: "moves", row: x }; }), smsRows.map(function (x) { return { table: "sms", row: x }; }));
      if (writes.length) S.hub.putMany(writes);
      if (tripMarks.length && S.household) S.household.putMany(tripMarks);
    } finally {
      S.processing = false;
    }
  }

  /* refs that already belong to a message; one transfer can stand for several moves */
  function linkedRefs() {
    var linked = {};
    S.data.sms.forEach(function (r) { String(r.ref || "").split(",").forEach(function (x) { if (x) linked[x] = 1; }); });
    return linked;
  }

  /* a transfer still waiting that he has since logged or ticked needs no card any more */
  /* the refs a message may not take: other messages', and what he said it is not */
  function usedBy(linked, r) {
    var out = Object.assign({}, linked);
    String(r.notsame || "").split(",").forEach(function (x) { if (x) out[x] = 1; });
    return out;
  }

  /*
   * A transfer counted by a move he had logged, or a tick: the fee its message
   * shows is logged on its own, unless the move already carries it.
   */
  function droppedFee(id, fee, amount, date, acct, ref) {
    fee = Calc.num(fee);
    if (!(fee > 0.005) || !S.model.index.remaining || stored("payments", "fee-" + id)) return null;
    var booked = sumOf(S.data.moves.filter(function (m) { return String(ref).split(",").indexOf(m.id) >= 0; }));
    if (booked && Math.abs(booked - amount - fee) < 0.01) return null;
    var w = feeRow({ id: id, fee: fee }, date && openDate(date), acct);
    return w;
  }

  function settleWaitingMoves() {
    var linked = linkedRefs();
    var rows = [];
    var fees = [];
    S.data.sms.forEach(function (r) {
      if (r.status !== "move") return;
      var amounts = [Calc.num(r.moved || r.amount)];
      if (Calc.num(r.fee)) amounts.push(Calc.r2(amounts[0] + Calc.num(r.fee)));
      for (var i = 0; i < amounts.length; i++) {
        var fee = r.text ? readSms(r).fee : 0;
        var ref = Calc.movedBefore(S.data, { from: r.from_acct, to: r.to_acct, side: r.side, amount: amounts[i], fee: fee, date: r.date }, usedBy(linked, r));
        if (ref) {
          ref.split(",").forEach(function (x) { linked[x] = 1; });
          var w = droppedFee(r.id, r.fee || fee, amounts[0], r.date, r.from_acct, ref);
          if (w) fees.push(w);
          rows.push({ table: "sms", row: { id: r.id, status: "move-ok", ref: ref, back: w ? JSON.stringify(reverseOf([w], stored)) : "" } });
          return;
        }
      }
    });
    if (rows.length) S.hub.putMany(rows.concat(fees));
    var batch = [];
    var more = [];
    S.data.sms.filter(function (r) { return r.status === "move" && !r.pair && r.text && r.ts; })
      .sort(function (a, b) { return String(a.ts) < String(b.ts) ? -1 : 1; })
      .forEach(function (r) {
        var mine = batch.filter(function (x) { return x.id === r.id; })[0];
        if (mine && (mine.pair || mine.status === "move-ok")) return;
        var row = Object.assign({}, r, mine);
        var was = JSON.stringify(row);
        (pairUp(r, readSms(r), row, batch) || []).forEach(function (w) { more.push(w); });
        if (JSON.stringify(row) === was) return;
        var at = batch.filter(function (x) { return x.id === r.id; })[0];
        if (at) Object.assign(at, row);
        else batch.push({ id: r.id, status: row.status, ref: row.ref || "", pair: row.pair || "", from_acct: row.from_acct, to_acct: row.to_acct, moved: row.moved, fee: row.fee || "" });
      });
    if (batch.length) S.hub.putMany(batch.map(function (x) { return { table: "sms", row: x }; }).concat(more));
  }

  /* one half of a transfer: where from, where to, which way and when */
  function half(text, p, st) {
    var sides = Sms.sidesOf(p, S.model.index.accts);
    var clock = p.time ? Date.parse(p.date + "T" + ("0" + p.time).slice(-5) + ":00Z") : NaN;
    return {
      side: Sms.sideOf(p),
      from: st.from_acct || sides.from,
      to: st.to_acct || sides.to || (st.reason === "money-in" ? st.acct : ""),
      amount: p.amount,
      at: (isNaN(clock) ? Date.parse(text.ts) : clock) / 60000,
      date: p.date,
    };
  }

  /* two halves arrived far apart are one only when both name both accounts alike; else he is asked */
  function surely(a, b, ta, tb) {
    if (Calc.sameTransfer(a, b) !== "sure") return false;
    return Math.abs(Date.parse(ta) - Date.parse(tb)) <= 6 * 3600000 || !!(a.from && a.to && a.from === b.from && a.to === b.to);
  }

  function saidNo(r, o) {
    return String(r.notsame || "").split(",").indexOf(o.id) >= 0 || String(o.notsame || "").split(",").indexOf(r.id) >= 0;
  }

  /* the other half this card may be, when it is not certain enough to join by itself */
  function twinOf(r) {
    if (!r.text || r.pair) return null;
    var me = half(r, readSms(r), r);
    if (!me.side || !me.amount) return null;
    var found = null;
    S.data.sms.forEach(function (o) {
      if (o.id === r.id || o.pair || !o.text || saidNo(r, o)) return;
      var done = o.status === "move-ok";
      if (!(done || o.status === "move" || (o.status === "review" && o.reason === "money-in"))) return;
      if (S.data.sms.some(function (x) { return x.pair === o.id; })) return;
      /* between two waiting cards only the later one asks */
      if (!done && !(String(o.ts) < String(r.ts) || (o.ts === r.ts && o.id < r.id))) return;
      var them = half(o, readSms(o), o);
      if (!Calc.sameTransfer(me, them)) return;
      if (!found || Math.abs(them.at - me.at) < Math.abs(found.them.at - me.at)) found = { row: o, me: me, them: them };
    });
    return found;
  }

  /* he says the two are one: the other stays (or is already logged), this one is its other half */
  function joinHalves(r, twin) {
    var o = twin.row;
    var out = twin.me.side === "out" ? twin.me : twin.them;
    var into = twin.me.side === "out" ? twin.them : twin.me;
    var theirs = { id: o.id, pair: r.id };
    if (o.status !== "move-ok") Object.assign(theirs, { status: "move", from_acct: out.from || into.from, to_acct: into.to || out.to, moved: into.amount, fee: Calc.r2(out.amount - into.amount) || "" });
    var writes = [{ table: "sms", row: { id: r.id, status: "paired", ref: o.id, pair: o.id } }, { table: "sms", row: theirs }];
    if (o.status === "move-ok" && !stored("payments", "fee-" + o.id)) {
      var charged = Calc.r2(out.amount - into.amount);
      var fix = charged > 0 ? lessTheFee(o, o.ref, out.amount, into.amount, r.date, out.from || into.from) : null;
      var w = fix || [droppedFee(r.id, charged, into.amount, r.date, out.from || into.from, o.ref)].filter(Boolean);
      writes = writes.concat(w);
    }
    doWithUndo(writes, "Counted as one transfer");
    render();
  }

  function question(text, yes, no, onYes, onNo, id) {
    return h("div", { class: "ask", id: id || null, role: "alert" },
      h("p", { class: "note" }, text),
      h("div", { class: "btn-row" },
        h("button", { type: "button", class: "btn btn-primary", "data-once": "1", "data-answer": "yes", onclick: onYes }, yes),
        h("button", { type: "button", class: "btn", "data-once": "1", "data-answer": "no", onclick: onNo }, no)));
  }

  function refuse(r, otherId) {
    S.hub.put("sms", { id: r.id, notsame: String(r.notsame || "").split(",").filter(String).concat([otherId]).join(",") });
    render();
  }

  /* "is this the same money?" for a transfer card: the other half, or a move he typed. null when there is nothing to ask */
  function sameQuestion(r) {
    var twin = twinOf(r);
    if (twin) {
      var o = twin.row;
      var done = o.status === "move-ok";
      return question("Same transfer? " + money(twin.them.amount) + " " + (twin.them.side === "out" ? "leaving" : "arriving") + " on " + Calc.dayLabel(twin.them.date) + (done ? " is already dealt with." : " is also waiting."),
        "Yes, one transfer", "No, two transfers", function () { joinHalves(r, twin); }, function () { refuse(r, o.id); }, "same-transfer");
    }
    if (r.status !== "move") return null;
    var near = Calc.nearMove(S.data, { from: r.from_acct, to: r.to_acct, amount: Calc.num(r.moved || r.amount), date: r.date }, linkedRefs());
    if (!near || String(r.notsame || "").split(",").indexOf(near.id) >= 0) return null;
    return question("You already logged " + money(near.amount) + " from " + acctName(near.from_acct) + " to " + acctName(near.to_acct) + " on " + Calc.dayLabel(Calc.dateOf(near)) + ". Is it this one?",
      "Yes, it is that move", "No, another one", function () {
        var w = droppedFee(r.id, r.fee, Calc.num(r.moved || r.amount), r.date, r.from_acct, near.id);
        settleSms(r, [{ table: "sms", row: { id: r.id, status: "move-ok", ref: near.id } }].concat(w || []), "Counted once");
        render();
      }, function () { refuse(r, near.id); }, "same-move");
  }

  /*
   * The out and in messages of one transfer become one card: the first stays,
   * the second is marked "paired" and is settled with it.
   */
  function pairUp(r, p, row, batch) {
    function isMove(x) { return x.status === "move" || x.status === "move-ok"; }
    function moneyIn(x) { return x.status === "review" && x.reason === "money-in"; }
    if (!isMove(row) && !moneyIn(row)) return;
    var me = half(r, p, row);
    if (!me.side || !me.amount) return;
    var now = {};
    S.data.sms.forEach(function (x) { now[x.id] = x; });
    batch.forEach(function (x) { now[x.id] = Object.assign({}, now[x.id], x); });
    var best = null;
    Object.keys(now).forEach(function (id) {
      var o = now[id];
      if (id === r.id || o.pair || !o.text || saidNo(r, o) || !(isMove(o) || moneyIn(o) || (o.status === "ignored" && o.why === "dismissed"))) return;
      if (!isMove(row) && !isMove(o)) return;
      var them = half(o, readSms(o), o);
      if (!surely(me, them, r.ts, o.ts)) return;
      if (!best || Math.abs(them.at - me.at) < Math.abs(best.them.at - me.at)) best = { row: o, them: them };
    });
    if (!best) return;
    var o = best.row;
    var out = me.side === "out" ? me : best.them;
    var into = me.side === "out" ? best.them : me;
    var both = { from_acct: out.from || into.from, to_acct: into.to || out.to, moved: into.amount, fee: Calc.r2(out.amount - into.amount) || "" };
    function change(id, fields) {
      var at = batch.filter(function (x) { return x.id === id; })[0];
      if (at) Object.assign(at, fields);
      else batch.push(Object.assign({ id: id }, fields));
    }
    var theirs = { pair: r.id };
    if (row.status === "move-ok" && o.status === "move-ok") {
      /* both already need nothing (payday): just remember they belong together */
      Object.assign(row, { pair: o.id });
    } else if (o.status === "move-ok" || o.status === "ignored") {
      /* the first half is settled already: nothing new */
      Object.assign(row, { status: "paired", ref: o.id, pair: o.id });
    } else if (row.status === "move-ok") {
      /* this half matched what he logged: so does the other */
      Object.assign(row, { pair: o.id });
      Object.assign(theirs, { status: "move-ok", ref: row.ref || r.id });
    } else if (o.status === "move") {
      Object.assign(row, { status: "paired", ref: o.id, pair: o.id });
      Object.assign(theirs, both);
    } else if (row.status === "move") {
      Object.assign(row, both, { pair: o.id });
      Object.assign(theirs, { status: "paired", ref: r.id });
    } else return;
    change(o.id, theirs);
    /* one half counted by a move in the books without the fee: the fee is logged with the pair */
    var settled = o.status === "move-ok" ? o.ref : row.status === "move-ok" ? row.ref : "";
    var charged = Calc.r2(out.amount - into.amount);
    if (!settled || !(charged > 0) || stored("payments", "fee-" + o.id)) return;
    return lessTheFee(o, settled, out.amount, into.amount, r.date, both.from_acct) || [droppedFee(r.id, charged, into.amount, r.date, both.from_acct, settled)].filter(Boolean);
  }

  /*
   * The move "Confirm transfer" wrote from the sending message carried the fee
   * into the other account: it is set to what arrived, and the fee is logged.
   */
  function lessTheFee(o, ref, sent, arrived, date, acct) {
    var mv = ref === "tr-" + o.id ? S.hub.get("moves", ref) : null;
    if (!mv || Math.abs(Calc.num(mv.amount) - sent) > 0.004 || stored("payments", "fee-" + o.id)) return null;
    var fee = feeRow({ id: o.id, fee: Calc.r2(sent - arrived) }, openDate(Calc.dateOf(mv) || date), mv.from_acct || acct);
    if (!fee) return null;
    return [{ table: "moves", row: { id: ref, amount: arrived } }, fee];
  }

  /*
   * On payday only the payday's own transfers need nothing from him: the
   * amount the plan sends to that account. Anything else is asked, like any
   * other transfer. Before the month is opened there is no plan to hold it to.
   */
  function oneOfPayday(row, p) {
    var month = Calc.monthOf(p.date);
    if (!S.data.months.some(function (m) { return m.id === month; })) return true;
    var m = { from: row.from_acct, to: row.to_acct, side: row.side, amount: p.amount, fee: p.fee, date: p.date };
    /* the plan he ticked, or the one the Payday screen would show now */
    var plan = month === S.model.current && visaOpen() ? paydayPlan(month) : null;
    if (Calc.paydayOwn(S.data, m, plan)) return true;
    /* a half that does not say where it went: held to every account the plan sends to */
    return !m.to && S.model.index.accts.some(function (a) { return Calc.paydayOwn(S.data, Object.assign({}, m, { to: a.id }), plan); });
  }

  /* a payment to the card that is already a move (ticked on the Visa list, or logged) */
  function recordedCardMove(to, p, linked) {
    var c = S.model.card;
    if (!c || !p.date || !Calc.visaOn(S.data, Calc.monthOf(p.date))) return null;
    if (to !== c.acct) {
      /* the payday transfer to the account the card is paid from */
      var sent = S.data.moves.filter(function (m) { return m.vshare === "park" && m.to_acct === to && !linked[m.id] && String(m.id).slice(-7) === "-salary" && Math.abs(Calc.daysBetween(Calc.dateOf(m), p.date)) <= 3; });
      return sent.length && Math.abs(sumOf(sent) - p.amount) < 0.01 ? sent[0] : null;
    }
    var near = S.data.moves.filter(function (m) { return m.to_acct === c.acct && !linked[m.id] && Math.abs(Calc.daysBetween(Calc.dateOf(m), p.date)) <= 3; });
    function sum(list) { return list.reduce(function (s, m) { return s + Calc.num(m.amount); }, 0); }
    function same(n) { return Math.abs(n - p.amount) < 0.01; }
    return near.filter(function (m) { return same(Calc.num(m.amount)); })[0] ||
      near.filter(function (m) { return same(sum(near.filter(function (x) { return x.from_acct === m.from_acct; }))); })[0] ||
      (near.length && same(sum(near)) ? near[0] : null);
  }

  /** Messages that need a look: something to choose, a move to log, or text that could not be read. */
  function smsWaiting() {
    return S.data.sms.filter(function (r) { return r.status === "review" || r.status === "unread" || r.status === "move"; });
  }

  function smsBanner() {
    var n = smsWaiting().length;
    if (!n) return null;
    return h("a", { class: "banner", href: "#/inbox", id: "sms-banner", "data-tone": "warn" },
      h("span", { class: "banner-title" }, n === 1 ? "1 bank message needs you" : n + " bank messages need you"),
      h("span", { class: "banner-text" }, "Choose an envelope, link a card, or log a move."));
  }

  function smsHead(r) {
    return [BANK_NAMES[r.bank] || r.bank || "Bank", r.date ? Calc.dayLabel(r.date) : "", r.merchant]
      .map(function (x) { return String(x || "").replace(/^[\s,.;:\-]+|[\s,;:\-]+$/g, ""); }).filter(String).join(", ");
  }

  function rawText(r, name) {
    return h("details", { class: "sms-raw" }, h("summary", null, name || "Message"), h("pre", null, Sms.clean(r.text)));
  }

  /* after you link a number or teach a merchant, the messages waiting on it are read again */
  function rereadWhere(test) {
    var rows = S.data.sms.filter(function (r) { return r.status === "review" && test(r); }).map(function (r) { return { table: "sms", row: { id: r.id, status: "" } }; });
    if (rows.length) S.hub.putMany(rows);
  }

  /* set aside with a tap to take it back */
  function setAside(r, fields, said) {
    doWithUndo([{ table: "sms", row: Object.assign({ id: r.id }, fields) }], said);
    render();
  }

  function dismiss(r) {
    setAside(r, { status: "ignored", why: "dismissed" }, "Dismissed");
  }

  /* a second tap right after Dismiss, Confirm, Paid, Skip or an answer is a slip: the row below has moved up */
  function onceOnly() {
    var last = -Infinity;
    document.addEventListener("click", function (ev) {
      if (!ev.target.closest || !ev.target.closest("[data-once]")) return;
      if (ev.timeStamp - last < 600) {
        ev.stopPropagation();
        ev.preventDefault();
        return;
      }
      last = ev.timeStamp;
    }, true);
  }

  /* the bank's fee on a transfer is its own small cost, from Remaining */
  function feeRow(r, date, acct) {
    var fee = Calc.num(r.fee);
    if (!(fee > 0.005) || !S.model.index.remaining) return null;
    if (!date) {
      var said = S.data.sms.filter(function (x) { return x.id === r.id; })[0];
      date = openDate((said && (said.date || (said.text && readSms(said).date))) || today());
    }
    return { table: "payments", row: { id: "fee-" + r.id, date: date, env: S.model.index.remaining, acct: acct, amount: fee, label: "", note: "Bank fee", kind: "spend", source: "sms" } };
  }

  /* the two account balances move; no envelope changes what it holds */
  function confirmTransfer(r, msg) {
    if (statusOf(Calc.monthOf(r.date)) === "closed") { msg.textContent = Calc.monthLabel(Calc.monthOf(r.date)) + " is closed."; return; }
    var amt = Calc.num(r.moved || r.amount);
    var id = "tr-" + r.id;
    var writes = [{ table: "moves", row: { id: id, date: r.date, from_env: "", from_acct: r.from_acct, to_env: "", to_acct: r.to_acct, amount: amt, note: "Bank transfer" } }];
    var fee = feeRow(r, r.date, r.from_acct);
    if (fee) writes.push(fee);
    writes.push({ table: "sms", row: { id: r.id, status: "move-ok", ref: id } });
    settleSms(r, writes, "Logged " + money(amt) + ", " + acctName(r.from_acct) + " to " + acctName(r.to_acct));
    render();
  }

  function transferCard(r, box) {
    var amt = Calc.num(r.moved || r.amount);
    var from = r.from_acct || "";
    var to = r.to_acct || "";
    var msg = errorLine();
    box.appendChild(h("p", { class: "note" }, "Between your accounts: " + (from ? acctName(from) : "another account") + " to " + (to ? acctName(to) : "another account") + ", " + money(amt) + "." + (Calc.num(r.fee) > 0 ? " The bank took a fee of " + money(r.fee) + ", logged with it." : "")));
    var other = r.pair ? S.data.sms.filter(function (x) { return x.id === r.pair; })[0] : null;
    if (other) {
      box.appendChild(h("p", { class: "note" }, "One transfer, two messages."));
      var side = Sms.sideOf(readSms(r)), side2 = Sms.sideOf(readSms(other));
      var names = side && side2 && side !== side2;
      var both = [[r, names ? "Message " + side : "First message"], [other, names ? "Message " + side2 : "Second message"]];
      if (side === "in") both.reverse();
      both.forEach(function (x) { box.appendChild(rawText(x[0], x[1])); });
    } else box.appendChild(rawText(r));
    box.appendChild(msg);
    var toCard = visaLive() && to === S.model.card.acct;
    var onCard = !!S.model.card && (from === S.model.card.acct || to === S.model.card.acct);
    var planned = Calc.paydayTransfer(S.data, { from: from, to: to, side: "in", amount: amt, date: r.date });
    var direct = !!(from && to && from !== to && !onCard && !planned);
    if (planned) box.appendChild(h("p", { class: "note" }, "This is the amount of your payday transfer to " + acctName(to) + ", which the budget already counts there."));
    var onPayday = toCard && shortPayday(S.model.current) && !paidShort(S.model.current);
    var same = sameQuestion(r);
    if (same) {
      box.appendChild(same);
      box.appendChild(h("div", { class: "btn-row" }, h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
      return box;
    }
    if (toCard) box.appendChild(h("p", { class: "note" }, "If this is your payday payment, tick it on the " + (onPayday ? "Payday screen" : "Visa screen") + " instead, so it is not recorded twice."));
    var q = "?amount=" + amt + "&date=" + r.date + "&sms=" + r.id + (from ? "&from_acct=" + from : "") + (to ? "&to_acct=" + to : "");
    var form = h("a", { class: "btn" + (toCard || planned || direct ? "" : " btn-primary"), href: "#/move" + q }, direct ? "Also change purpose" : "Log as a move");
    box.appendChild(h("div", { class: "btn-row" },
      toCard ? h("a", { class: "btn btn-primary", href: onPayday ? "#/payday/transfers" : "#/visa" }, onPayday ? "Open the Payday screen" : "Open the Visa screen") : null,
      direct ? h("button", { class: "btn btn-primary sms-confirm", type: "button", "data-once": "1", onclick: function () { confirmTransfer(r, msg); } }, "Confirm transfer") : null,
      form,
      h("button", { class: "btn" + (planned ? " btn-primary" : " btn-quiet") + " sms-nothing", type: "button", "data-once": "1", onclick: function () { setAside(r, { status: "move-ok", why: "nothing" }, "Nothing logged"); } }, "Nothing to log")));
    return box;
  }

  /* a closed month: log it in the open one, or say the books already have it */
  function closedCard(r, box) {
    var now = S.model.current;
    var p = readSms(r);
    box.appendChild(h("p", { class: "note" }, Calc.monthLabel(Calc.monthOf(r.date)) + " is closed, so this was not logged."));
    box.appendChild(rawText(r));
    var log = statusOf(now) === "open" ? h("button", { class: "btn btn-primary sms-late", type: "button", onclick: function () {
      var sides = Sms.sidesOf(p, S.model.index.accts);
      var side = Sms.sideOf(p);
      var move = side === "in" ? p.type !== "transfer_in" || !!sides.from : p.type === "own_transfer" || p.type === "card_payment" || (side === "out" && !!sides.to);
      var row = { id: r.id, date: today(), what: (p.merchant || p.biller || "") + " (" + Calc.dayLabel(r.date) + ")" };
      if (move) Object.assign(row, { status: "move", from_acct: sides.from, to_acct: sides.to, side: side, moved: p.amount });
      else {
        var back = /refund|reversal|transfer_in|topup/.test(p.type);
        Object.assign(row, { status: "review", reason: back ? "money-in" : "spend", acct: back ? sides.to || sides.from : sides.from });
      }
      S.hub.put("sms", row);
      render();
    } }, "Log it in " + Calc.monthLabel(now)) : null;
    box.appendChild(h("div", { class: "btn-row" }, log,
      h("button", { class: "btn sms-counted", type: "button", "data-once": "1", onclick: function () { setAside(r, { status: "ignored", why: "counted" }, "Marked as already counted"); } }, "Already counted"),
      h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
    return box;
  }

  /* a failed payment or a bill notice: nothing was logged, he decides */
  function heldCard(r, box) {
    box.appendChild(h("p", { class: "note" }, r.reason === "failed" ? "The bank says this did not go through, so nothing was logged." : "This is a bill notice, not a payment, so nothing was logged."));
    box.appendChild(rawText(r));
    box.appendChild(h("div", { class: "btn-row" },
      h("button", { class: "btn sms-paid", type: "button", onclick: function () { S.hub.put("sms", { id: r.id, status: "review", reason: "spend", key: "" }); render(); } }, "It was paid: log it"),
      h("button", { class: "btn btn-primary", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
    return box;
  }

  /* the posted or expected bill a transfer may be */
  function billOf(id) {
    return S.coming.filter(function (x) { return x.id === id; })[0] || S.data.payments.filter(function (x) { return x.id === id; })[0] || null;
  }

  function smsCard(r) {
    var box = h("div", { class: "card-pad sms", "data-sms": r.id });
    var msg = errorLine();
    var shown = Calc.num(r.status === "move" ? r.moved || r.amount : r.amount);
    var head = h("div", { class: "sms-head" }, h("span", { class: "row-title" }, smsHead(r)), shown ? h("span", { class: "amt" + (r.reason === "money-in" ? " in" : "") }, money(shown)) : null);
    box.appendChild(head);

    if (r.status === "unread") {
      box.appendChild(h("p", { class: "note" }, "This message could not be read."));
      box.appendChild(rawText(r));
      box.appendChild(h("div", { class: "btn-row" },
        h("a", { class: "btn", href: "#/add" }, "Add spending"),
        h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
      return box;
    }

    if (r.status === "move") return transferCard(r, box);
    if (r.reason === "failed" || r.reason === "notice") return heldCard(r, box);

    if (r.reason === "link" || r.reason === "link-bank") {
      /* what an answer here is remembered by; a shop's message may have neither a number nor a bank */
      var token = r.reason === "link" ? r.number : r.bank;
      var bankName = BANK_NAMES[r.bank] || r.bank || "";
      var label = !token ? "Which account is this message about?" : r.reason === "link" ? "Which account is " + (bankName || "number") + " " + r.number + "?" : "Which account sends these " + bankName + " messages?";
      var opts = acctOptions(true, "Choose").concat([{ value: "*ignore", label: "Not in the books (ignore it)" }]);
      var sel = select(opts, "", { "aria-label": label, class: "select sms-link" });
      box.appendChild(h("p", { class: "note" }, label));
      box.appendChild(sel);
      box.appendChild(rawText(r));
      box.appendChild(msg);
      box.appendChild(h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary", type: "button", onclick: function () {
        if (!sel.value) { msg.textContent = "Choose an account."; return; }
        /* no number on the message, so nothing to remember an "ignore" by: this one message only */
        if (sel.value === "*ignore" && (r.reason === "link-bank" || !token)) return dismiss(r);
        if (!token) {
          /* nothing to remember, so the account chosen is for this one message only */
          S.hub.put("sms", r.kind === "card_payment" ? { id: r.id, status: "move", from_acct: "", to_acct: sel.value } : { id: r.id, reason: /refund|reversal/.test(r.kind) ? "money-in" : "spend", acct: sel.value });
          return render();
        }
        if (sel.value === "*ignore") {
          S.hub.put("settings", { id: "sms_ignore", value: smsIgnore().concat([token]).join(" ") });
        } else {
          var a = S.model.index.acct[sel.value];
          var list = String(a.sms || "").split(/\s+/).filter(String);
          if (list.indexOf(token) < 0) list.push(token);
          S.hub.put("accounts", { id: a.id, sms: list.join(" ") });
        }
        rereadWhere(function (x) { return x.reason === r.reason && (x.number === r.number && x.bank === r.bank); });
        render();
      } }, "Save"), h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
      return box;
    }

    if (r.reason === "closed") return closedCard(r, box);
    if (r.reason === "same") {
      var mine = String(r.same || "").split(",").filter(function (id) { return !usedElsewhere(id, r.id); })
        .map(function (id) { return S.data.payments.filter(function (x) { return x.id === id; })[0]; }).filter(Boolean)[0];
      if (mine) return sameCard(r, box, mine);
    }
    if (r.reason === "money-in") {
      var half2 = sameQuestion(r);
      if (half2) {
        box.appendChild(half2);
        box.appendChild(rawText(r));
        return box;
      }
    }

    /* spend or money in: choose the envelope, and remember the merchant */
    var riyal = null;
    if (r.reason === "foreign") {
      riyal = numberInput("", { id: "sms-riyal", placeholder: "0.00" });
      box.appendChild(h("p", { class: "note" }, "Charged in " + r.currency + " " + money(r.foreign) + ". The riyal amount is not in the message: take it from your bank app."));
      box.appendChild(field("Amount in riyals", riyal));
    }
    /* it looks like a listed subscription, but the price or the card is not the usual one */
    var sb = r.sub ? (S.data.subs || []).filter(function (u) { return u.id === r.sub; })[0] : null;
    var sid = sb ? Calc.subId(Calc.monthOf(r.date), sb.id) : "";
    if (sb && !S.data.sms.some(function (x) { return x.ref === sid; })) {
      box.appendChild(h("p", { class: "note" }, "Is this " + sb.name + " (" + money(sb.amount) + " on the list)? If it is something else, choose an envelope below."));
      box.appendChild(h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary sms-is-sub", type: "button", onclick: function () {
        var was = S.data.payments.filter(function (x) { return x.id === sid; })[0];
        var row = was ? { id: sid, amount: Calc.num(r.amount), acct: r.acct, vis: "" } : { id: sid, date: openDate(r.date), env: sb.env, acct: r.acct, amount: Calc.num(r.amount), label: "", note: sb.name, kind: "spend", source: "sms", sub: sb.id };
        settleSms(r, [{ table: "payments", row: row }, { table: "sms", row: { id: r.id, status: was ? "updated" : "posted", ref: sid, env: sb.env, was: was ? Calc.num(was.amount) : "", flag: Calc.r2(Calc.num(sb.amount)) === Calc.r2(Calc.num(r.amount)) ? "" : "price" } }], "Logged " + money(r.amount) + " as " + sb.name);
        render();
      } }, "Yes, it is " + sb.name)));
    }
    var bill = r.bill ? billOf(r.bill) : null;
    /* one row never takes two messages: after an Undo, another may have taken it */
    if (bill && !bill.month && usedElsewhere(bill.id, r.id)) bill = null;
    var held = activeEnvs().filter(function (e) { return e.home_acct === r.acct && e.kind !== "remaining"; });
    if (r.reason === "again" && env(r.env)) box.appendChild(h("p", { class: "note", id: "again" }, envName(r.env) + " is already confirmed for this month. If this is a second payment, log it; if not, ignore it."));
    var envSel = select(envOptions(true, "Choose an envelope"), r.reason === "again" && env(r.env) ? r.env : held.length === 1 ? held[0].id : "", { "aria-label": "Envelope", class: "select sms-env" });
    var remember = h("input", { type: "checkbox", checked: !!r.key, class: "sms-remember" });
    box.appendChild(h("p", { class: "note" }, (r.reason === "money-in" ? "Money in" : "Paid") + (r.acct ? " from " + acctName(r.acct) : "") + (held.length > 1 ? ". " + acctName(r.acct) + " holds " + held.map(function (e) { return e.name; }).join(", ") + "." : ".")));
    box.appendChild(field("Envelope", envSel));
    /* card charges are never placed by shop once the Visa shares run */
    if (visaOpen() && r.acct === S.model.card.acct) remember.checked = false;
    else if (r.key) box.appendChild(h("label", { class: "check-line" }, remember, h("span", null, "Next time, put \"" + (r.what || r.merchant) + "\" here by itself")));
    box.appendChild(rawText(r));
    box.appendChild(msg);
    if (bill) {
      var posted = !bill.month;
      var typedIt = bill.source === "app" || bill.source === "plan";
      var other = posted && r.acct && bill.acct !== r.acct && (typedIt || bill.confirmed === "yes") ? acctName(r.acct) : "";
      box.appendChild(h("p", { class: "note" }, "This looks like " + expectedName(bill) + ", " + money(bill.amount) + (posted ? typedIt ? ", already logged." : ", already posted." : ", still expected.") + (other ? " The message says " + other + ": that account is used." : "")));
      box.appendChild(h("div", { class: "btn-row" }, h("button", { class: "btn btn-primary sms-is-bill", type: "button", "data-once": "1", onclick: function () {
        var w = [];
        if (posted) {
          var fix = { id: bill.id };
          if (other) fix.acct = r.acct;
          if (typedIt) fix.kind = "bill";
          /* a typed entry for a bill of an older cycle counts for that one */
          var older = typedIt ? S.coming.filter(function (x) { return !x.sub && x.env === envOfPayment(bill) && x.month < Calc.monthOf(Calc.dateOf(bill)); })[0] : null;
          if (older) fix.bill = older.id;
          if (statusOf(Calc.monthOf(Calc.dateOf(bill))) !== "closed" && (other || typedIt)) w.push({ table: "payments", row: fix });
          if (older) w = w.concat(lateWrites(older, bill));
          w.push({ table: "sms", row: { id: r.id, status: "matched", ref: bill.id, paidfrom: other ? r.acct : "" } });
        } else {
          var at = Calc.settleDate(S.data, bill, openDate(r.date));
          var row = { id: bill.id, date: at, env: bill.env, acct: r.acct || bill.acct, amount: Calc.num(r.amount), label: "", note: r.what || "", kind: "bill", source: "sms" };
          w = [{ table: "payments", row: row }].concat(lateWrites(bill, row));
          w.push({ table: "sms", row: { id: r.id, status: "posted", ref: bill.id, env: bill.env } });
        }
        if (r.key && remember.checked) w.push({ table: "memory", row: { id: Sms.memoryId(r.key), key: r.key, env: bill.env } });
        settleSms(r, w, "Counted once, as " + expectedName(bill));
        render();
      } }, "Yes, it is " + expectedName(bill))));
    }
    box.appendChild(h("div", { class: "btn-row" },
      h("button", { class: "btn" + (bill ? "" : " btn-primary"), type: "button", "data-once": "1", onclick: function () {
        if (!envSel.value) { msg.textContent = "Choose an envelope."; return; }
        var amt = Calc.num(r.amount);
        if (riyal) {
          amt = readNumber(riyal);
          if (amt === null || isNaN(amt) || amt <= 0) { msg.textContent = "Type the amount in riyals."; return; }
        }
        var pay = { id: "sms-" + r.id, date: openDate(r.date), env: envSel.value, acct: r.acct || "", amount: r.reason === "money-in" ? -amt : amt, label: "", note: r.what || r.merchant || "", kind: r.reason === "money-in" ? "income" : "spend", source: "sms" };
        /* paying a bill that is still expected: it is that bill, not a second charge */
        var due = r.reason !== "money-in" && env(envSel.value).kind === "bill"
          ? S.coming.filter(function (x) { return !x.sub && x.env === envSel.value && x.date <= Calc.addDay(r.date, 10); })[0] : null;
        if (due) Object.assign(pay, { id: due.id, kind: "bill", date: Calc.settleDate(S.data, due, openDate(r.date)) });
        var w = [{ table: "payments", row: pay }, { table: "sms", row: { id: r.id, status: "posted", ref: pay.id, env: envSel.value } }].concat(due ? lateWrites(due, pay) : []);
        if (r.key && remember.checked) w.push({ table: "memory", row: { id: Sms.memoryId(r.key), key: r.key, env: envSel.value } });
        settleSms(r, w, "Logged " + money(amt) + " in " + envName(envSel.value));
        if (r.key && remember.checked) rereadWhere(function (x) { return x.key === r.key && x.id !== r.id; });
        render();
      } }, "Log it"),
      h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
    return box;
  }

  function usedElsewhere(rowId, smsId) {
    return S.data.sms.some(function (x) { return x.id !== smsId && String(x.ref || "").split(",").indexOf(rowId) >= 0; });
  }

  /* something he typed or logged looks like this message: one tap says whether it is the same money */
  function sameCard(r, box, mine) {
    var envId = r.env || mine.env;
    var car = mine.source === "car";
    /* what posted or what he tapped, as against what he typed */
    var posted = mine.source === "auto" || /^(bill|sub)-/.test(mine.id);
    var said = posted ? (mine.confirmed === "yes" ? "You marked " + (mine.note || envName(mine.env)) + " paid, " : (mine.note || envName(mine.env)) + " posted by itself, ") + money(mine.amount)
      : (car ? "Car has a fill-up of " : mine.source === "household" ? "A Household trip logged " : "You already typed ") + money(mine.amount) + (car ? "" : " in " + envName(envId));
    var frozen = statusOf(Calc.monthOf(Calc.dateOf(mine))) === "closed";
    /* typed as paid by the Visa, and the bank names an account: the bank's is used, and said */
    var notCard = !frozen && !car && !!S.model.card && mine.acct === S.model.card.acct && !!r.acct && r.acct !== mine.acct;
    if (notCard) said = "You typed it as paid by the Visa. " + said;
    box.appendChild(question(said + " on " + Calc.dayLabel(Calc.dateOf(mine)) + ". The bank says " + money(r.amount) + (r.acct ? " from " + acctName(r.acct) : "") + ". Same payment?",
      "Yes, count it once", "No, log this too",
      function () {
        var w = [];
        if (car && r.key) w.push({ table: "memory", row: { id: Sms.memoryId(r.key), key: r.key, env: envId } });
        if (frozen) {
          /* a closed month is left as it is: only what differs is logged, now */
          var more = Calc.r2(Calc.num(r.amount) - Calc.num(mine.amount));
          if (more) w.push({ table: "payments", row: { id: "sms-" + r.id, date: openDate(r.date), env: envId, acct: r.acct || "", amount: more, label: "", note: "Above what was logged", kind: "spend", source: "sms" } });
          w.push({ table: "sms", row: { id: r.id, status: "matched", ref: mine.id } });
        } else if (!car) {
          /* the bank's figure and account are the true ones */
          var fix = { id: mine.id, amount: Calc.num(r.amount), acct: r.acct || mine.acct };
          if (!posted && mine.notbill !== "yes") fix.kind = "bill";
          var older = r.bill ? S.coming.filter(function (x) { return x.id === r.bill && x.month < Calc.monthOf(Calc.dateOf(mine)); })[0] : null;
          if (older) fix.bill = older.id;
          w.push({ table: "payments", row: fix });
          w.push({ table: "sms", row: { id: r.id, status: "matched", ref: mine.id } });
          if (older) w = w.concat(lateWrites(older, Object.assign({}, mine, fix)));
        } else {
          /* a Car payment follows its entry, so the bank's is written and the entry tied to it */
          var pay = { id: "sms-" + r.id, date: openDate(r.date), env: envId, acct: r.acct || "", amount: Calc.num(r.amount), label: "", note: mine.note || r.what || "", kind: "spend", source: "sms" };
          w.push({ table: "payments", row: pay });
          w.push({ table: "payments", row: { id: mine.id, del: new Date().toISOString() } });
          w.push({ table: "sms", row: { id: r.id, status: "posted", ref: pay.id, env: envId } });
          if (S.car) S.car.put(mine.id.indexOf("car-fuel-") === 0 ? "fuel" : "services", { id: mine.id.replace(/^car-(fuel|svc)-/, ""), budget: "linked", budget_ref: pay.id });
        }
        settleSms(r, w, notCard ? "Counted once, paid from " + acctName(r.acct) + ", not the Visa" : "Counted once");
        render();
      },
      function () {
        /* "not that one" and nothing more: the message is read again as if that row were not there.
           It never decides the envelope */
        S.hub.putMany([{ table: "sms", row: { id: r.id, status: "", notsame: String(r.notsame || "").split(",").filter(String).concat([mine.id]).join(",") } }]);
        render();
      }, "same-payment"));
    box.appendChild(rawText(r));
    box.appendChild(h("div", { class: "btn-row" }, h("button", { class: "btn btn-quiet", type: "button", "data-once": "1", onclick: function () { dismiss(r); } }, "Dismiss, log nothing")));
    return box;
  }

  /*
   * Undo from Recent: everything the message changed is put back, and it waits
   * for him again. What it was matched with is not taken again by itself.
   */
  function undoSms(r) {
    var back = null;
    try { back = JSON.parse(r.back || "null"); } catch (e) { back = null; }
    var refs = String(r.ref || "").split(",").filter(String);
    if (!back) {
      /* settled by the version before this one */
      back = [];
      if (r.status === "posted") {
        back.push({ table: "payments", row: { id: r.ref, del: new Date().toISOString(), undone: "yes" } });
        if (stored("moves", "late-" + r.ref)) back.push({ table: "moves", row: { id: "late-" + r.ref, del: new Date().toISOString() } });
      }
    }
    var shut = back.map(function (w) { var now = w.table === "trips" ? null : stored(w.table, w.row.id); return now ? Calc.monthOf(Calc.dateOf(now)) : ""; })
      .filter(function (m) { return m && statusOf(m) === "closed"; })[0];
    if (shut) return Kit.toast(Calc.monthLabel(shut) + " is closed: nothing in it is changed.");
    var row = { id: r.id, ref: "", back: "", notsame: String(r.notsame || "").split(",").filter(String).concat(refs).join(",") };
    if (r.status === "move-ok" && (r.from_acct || r.to_acct)) row.status = "move";
    else {
      var bill = /^(bill|sub)-/.test(r.ref || "") ? r.ref : "";
      Object.assign(row, {
        status: "review", reason: /refund|reversal|transfer_in|topup/.test(r.kind) ? "money-in" : "spend", bill: bill, what: r.merchant || "",
        acct: r.acct || (stored("payments", r.ref) || {}).acct || "",
        key: r.key || (r.acct && r.merchant ? Sms.memoryKey("merchant", r.acct, r.merchant) : ""),
      });
    }
    var trips = back.filter(function (w) { return w.table === "trips"; });
    if (trips.length && S.household) S.household.putMany(trips);
    S.hub.putMany(back.filter(function (w) { return w.table !== "trips"; }).concat([{ table: "sms", row: row }]));
    render();
  }

  /*
   * What he settled himself, with no message behind it: tapped Paid, skipped, or
   * said "that is the bill". Each can be undone from here.
   */
  function byHandSection() {
    var linked = linkedRefs();
    var since = Calc.addMonths(S.model.current, -1);
    var rows = S.data.payments.filter(function (p) {
      var tapped = /^(bill|sub)-/.test(p.id) && p.confirmed === "yes";
      return (tapped || p.billq === "yes") && !linked[p.id] && Calc.monthOf(Calc.dateOf(p)) >= since;
    }).map(function (p) {
      var shut = statusOf(Calc.monthOf(Calc.dateOf(p))) === "closed";
      var name = p.billq === "yes" ? envName(envOfPayment(p)) : p.note || envName(p.env);
      return h("div", { class: "row", "data-byhand": p.id },
        h("div", { class: "row-main" }, h("span", { class: "row-title" }, name + ", " + Calc.dayLabel(Calc.dateOf(p))), h("span", { class: "row-sub" }, p.billq === "yes" ? "You said it is the bill" : "Marked paid by you")),
        amountText(Calc.num(p.amount), "muted"),
        shut ? null : Kit.confirmButton("Undo", "Tap again", function () {
          var w = [{ table: "payments", row: p.billq === "yes" ? { id: p.id, kind: "spend", label: "", bill: "", billq: "" } : { id: p.id, del: new Date().toISOString(), undone: "yes" } }];
          var late = "late-" + p.id;
          if (stored("moves", late)) w.push({ table: "moves", row: { id: late.slice(0, 64), del: new Date().toISOString() } });
          S.hub.putMany(w);
          render();
        }, "btn btn-quiet"));
    });
    var all = rows.concat(skippedRows());
    return all.length ? section("Marked by you", h("div", { class: "list", id: "by-hand" }, all)) : null;
  }

  function smsDoneLine(r) {
    var what;
    var undo = null;
    var extra = null;
    if (/^(posted|matched|updated)$/.test(r.status) || (r.status === "move-ok" && r.why !== "nothing" && (r.ref || r.back))) {
      undo = function () { undoSms(r); };
    }
    if (r.status === "posted") {
      what = "Logged in " + envName(r.env);
    } else if (r.status === "matched") {
      var twin = r.ref ? S.hub.get("payments", r.ref) : null;
      what = r.trip ? "Matched her Household trip, now in Budget" : "Already in your books" + (twin ? ": " + (twin.note || twin.label || envName(twin.env)) + ", " + Calc.dayLabel(Calc.dateOf(twin)) : "");
      /* a genuine second purchase of the same amount: log it after all */
      if (!r.trip && twin && twin.kind !== "bill" && !/^(bill|sub)-/.test(twin.id)) {
        extra = Kit.confirmButton("Not the same", "Log it too?", function () {
          var d = String(r.date || Calc.dateOf(twin));
          if (statusOf(Calc.monthOf(d)) === "closed") { Kit.toast(Calc.monthLabel(Calc.monthOf(d)) + " is closed."); return; }
          var pid = "sms-" + r.id;
          S.hub.putMany([
            { table: "payments", row: { id: pid, date: d, env: twin.env, acct: twin.acct || "", amount: Calc.num(r.amount), label: "", note: r.merchant || "", kind: "spend", source: "sms" } },
            { table: "sms", row: { id: r.id, status: "posted", ref: pid, env: twin.env, acct: twin.acct || "", notdup: "yes" } },
          ]);
          Kit.toast("Logged " + money(r.amount) + " in " + envName(twin.env));
          render();
        }, "btn btn-quiet");
      }
    }
    else if (r.status === "updated") what = (r.sub ? "Subscription" : "Bill") + (Calc.r2(Calc.num(r.was)) === Calc.r2(Calc.num(r.amount)) ? " confirmed by the bank" : " corrected: " + money(r.amount) + " (it had posted at " + money(r.was) + ")");
    else if (r.status === "move-ok") what = r.why === "nothing" ? "Dismissed" : "Between your accounts";
    else if (r.status === "paired") what = "The other half of the same transfer";
    else if (r.status === "duplicate") what = "Same message twice";
    else if (r.status === "waiting") {
      what = "Waiting up to 12 hours for her Household trip";
      extra = h("button", { class: "btn btn-quiet", type: "button", onclick: function () { S.hub.put("sms", { id: r.id, status: "", force: "yes" }); } }, "Log now");
    } else what = { declined: "Declined by the bank, nothing to log", salary: "Salary: payday takes care of it", untracked: "Card outside the books", notice: "Notice, nothing to log", dismissed: "Dismissed", closed: "Month closed", code: "One-time code", counted: "Already counted" }[r.why] || "Ignored";
    if (r.paidfrom) what += ". Paid from " + acctName(r.paidfrom) + ", as the message says";
    if ((r.status === "ignored" && /^(dismissed|counted)$/.test(r.why)) || (r.status === "move-ok" && r.why === "nothing")) {
      extra = h("button", { class: "btn btn-quiet sms-back", type: "button", "data-once": "1", onclick: function () { S.hub.put("sms", { id: r.id, status: "", why: "", notsame: "" }); render(); } }, "Bring back");
    }
    if (r.flag === "price" && r.sub) {
      var sub = (S.data.subs || []).filter(function (s) { return s.id === r.sub; })[0];
      if (sub && Calc.r2(Calc.num(sub.amount)) !== Calc.r2(Calc.num(r.amount))) {
        what += ". The list says " + money(sub.amount);
        extra = h("button", { class: "btn btn-quiet", type: "button", onclick: function () { S.hub.put("subs", { id: sub.id, amount: Calc.num(r.amount) }); Kit.toast(sub.name + " is now " + money(r.amount)); render(); } }, "Update the list");
      }
    }
    return h("div", { class: "row", "data-sms": r.id },
      h("div", { class: "row-main" }, h("span", { class: "row-title" }, smsHead(r)), h("span", { class: "row-sub" }, what)),
      amountText(r.amount, "muted"),
      extra,
      undo ? Kit.confirmButton("Undo", "Tap again", undo, "btn btn-quiet") : null);
  }

  function viewInbox(main) {
    main.appendChild(back("Back", "/"));
    main.appendChild(h("div", null, title("Bank messages", "Your bank SMS, read and logged. What could not be decided waits here.")));
    var waiting = smsWaiting().sort(function (a, b) { return String(a.ts) < String(b.ts) ? -1 : 1; });
    var loose = visaLive() ? S.model.unsorted.length : 0;
    if (loose) main.appendChild(h("a", { class: "banner", "data-tone": "warn", href: "#/visa", id: "inbox-unsorted" },
      h("span", { class: "banner-title" }, loose === 1 ? "1 Visa charge not sorted" : loose + " Visa charges not sorted"),
      h("span", { class: "banner-text" }, "Pick its envelope on the Visa screen.")));
    if (!waiting.length) main.appendChild(h("div", { class: "list" }, h("div", { class: "empty" }, "Nothing needs you.")));
    waiting.forEach(function (r) { main.appendChild(section(null, smsCard(r))); });
    var done = S.data.sms.filter(function (r) { return r.status && r.status !== "review" && r.status !== "unread" && r.status !== "move"; })
      .sort(function (a, b) { return String(b.ts) < String(a.ts) ? -1 : 1; })
      .slice(0, 50);
    if (done.length) main.appendChild(section("Recent", h("div", { class: "list", id: "sms-done" }, done.map(smsDoneLine))));
    var mine = byHandSection();
    if (mine) main.appendChild(mine);
    var ign = h("input", { class: "field-input", type: "text", id: "sms-ignore", value: smsIgnore().join(" "), placeholder: "Like 9876" });
    main.appendChild(section("Cards outside the books", h("div", null, field("Numbers to ignore", ign, "Messages for these cards or accounts are never logged."),
      h("button", { class: "btn", type: "button", onclick: function () { S.hub.put("settings", { id: "sms_ignore", value: ign.value.trim() }); Kit.toast("Saved"); } }, "Save"))));
  }

  /* ---------------------------------------------------------------- */
  /*  routing                                                          */
  /* ---------------------------------------------------------------- */

  /* screens with inputs are not redrawn when a sync lands, so typing is never lost */
  var FORMS = { room: 1, add: 1, move: 1, payday: 1, "payday-acct": 1, plan: 1, month: 1, "edit-env": 1, "edit-acct": 1, reserves: 1, import: 1, env: 1, acct: 1, setup: 1, trips: 1, inbox: 1, sub: 1, buyitem: 1, visa: 1, share: 1, charge: 1 };

  function parseRoute() {
    var raw = (location.hash || "#/").slice(1);
    var q = {};
    var qs = raw.indexOf("?");
    if (qs >= 0) {
      raw.slice(qs + 1).split("&").forEach(function (kvp) {
        var p = kvp.split("=");
        q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
      });
      raw = raw.slice(0, qs);
    }
    var parts = raw.split("/").filter(String);
    return { name: parts[0] || "", args: parts.slice(1), query: q };
  }

  /*
   * A screen with inputs is not redrawn when new data lands; it says so
   * instead. drawn is what the screen on show was built from.
   */
  var drawn = "";
  function signature() {
    /* the sheet hands a number back as "200.00" and leaves an empty field out: not news */
    function plain(k, v) {
      if (k === "ts" || v === "" || v === null) return undefined;
      return typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
    }
    function rows(list) {
      return list.map(function (r) {
        var sorted = {};
        Object.keys(r).sort().forEach(function (k) { sorted[k] = r[k]; });
        return JSON.stringify(sorted, plain);
      }).sort().join("");
    }
    return TABLES.map(function (t) { return rows(S.data[t] || []); }).join("|") + (S.household ? rows(S.household.all("trips")) : "");
  }

  function staleLine() {
    var el = document.getElementById("stale");
    if (el) el.remove();
  }

  function checkStale() {
    if (!current || !FORMS[current.name] || document.getElementById("stale") || signature() === drawn) return;
    document.body.appendChild(h("button", { type: "button", id: "stale", class: "stale", onclick: refreshScreen }, "New data. Tap to refresh"));
  }

  /*
   * A control is known by the card it sits in (message, charge, trip), its
   * own name, and its place among the same names there, so one card's answer
   * never lands on another.
   */
  function keyed(selector, name) {
    var seen = {};
    return Array.prototype.map.call(S.main.querySelectorAll(selector), function (el) {
      var card = el.closest("[data-sms], [data-charge], [data-trip]");
      var at = card ? ["data-sms", "data-charge", "data-trip"].map(function (a) { return card.getAttribute(a) || ""; }).join(",") : "";
      var k = at + "|" + name(el);
      seen[k] = (seen[k] || 0) + 1;
      return { key: k + "|" + seen[k], el: el };
    });
  }

  function byKey(list) {
    var out = {};
    list.forEach(function (x) { out[x.key] = x.el; });
    return out;
  }

  function fieldList() {
    return keyed("input, select, textarea", function (el) { return el.id || el.getAttribute("aria-label") || el.type + "." + el.className; });
  }
  function groupList() {
    return keyed('[role="group"]', function (el) { return el.getAttribute("aria-label") || ""; });
  }
  function foldList() {
    return keyed("details", function (el) { return el.id || el.className; });
  }
  function choiceName(b) {
    return b.getAttribute("data-env") || b.getAttribute("data-pick") || b.textContent;
  }

  /* redraws with the new data and puts back what he had typed, picked or opened */
  function refreshScreen() {
    var fields = fieldList().filter(function (x) {
      return x.el.hasAttribute("data-typed") && x.el.type !== "file" && !x.el.hasAttribute("data-saves");
    }).map(function (x) {
      var box = x.el.type === "checkbox";
      return { key: x.key, box: box, value: box ? x.el.checked : x.el.value };
    /* a tick that saves at once is already in the data: only plain ones are kept */
    }).filter(function (t) { return !t.box || /buy-card|sms-remember/.test(t.key); });
    var picked = groupList().filter(function (x) { return x.el.hasAttribute("data-picked"); }).map(function (x) {
      return { key: x.key, on: Array.prototype.filter.call(x.el.querySelectorAll("button[data-choice]"), function (b) { return b.getAttribute("aria-pressed") === "true"; }).map(choiceName) };
    });
    var folds = foldList().map(function (x) { return { key: x.key, open: x.el.open }; });
    S.refreshing = true;
    redraw();
    S.refreshing = false;

    /* chips first: picking one can reset a field */
    picked.forEach(function (g) {
      var group = byKey(groupList())[g.key];
      if (!group) return;
      function buttons() { return Array.prototype.slice.call(group.querySelectorAll("button[data-choice]")); }
      function on(b) { return b.getAttribute("aria-pressed") === "true"; }
      g.on.forEach(function (n) {
        var b = buttons().filter(function (y) { return choiceName(y) === n; })[0];
        if (b && !on(b)) b.click();
      });
      /* one he had switched off */
      if (!g.on.length) buttons().forEach(function (b) { if (on(b)) b.click(); });
    });
    function put(t, el, tell) {
      if (t.box) el.checked = t.value;
      else el.value = t.value;
      el.setAttribute("data-typed", "1");
      if (tell && !t.box) ["input", "change"].forEach(function (type) { el.dispatchEvent(new Event(type, { bubbles: true })); });
    }
    /* once with the events, so what depends on a field follows; again, so nothing they reset stays reset */
    [true, false].forEach(function (tell) {
      var now = byKey(fieldList());
      fields.forEach(function (t) { if (now[t.key]) put(t, now[t.key], tell); });
    });
    var open = byKey(foldList());
    folds.forEach(function (f) { if (open[f.key]) open[f.key].open = f.open; });
  }

  var current = null;
  function render() {
    var r = parseRoute();
    current = r;
    walk(r);
    var main = S.main;
    Kit.clear(main);
    var a = r.args;
    switch (r.name) {
      case "": viewMonth(main); break;
      case "env": viewEnv(main, a[0]); break;
      case "add": viewAdd(main, a[0], r.query); break;
      case "move": viewMove(main, a[0], r.query); break;
      case "accounts": viewAccounts(main); break;
      case "acct": viewAccount(main, a[0]); break;
      case "payday": viewPayday(main, a[0]); break;
      case "payday-acct": viewPaydayAcct(main, a[0], a[1]); break;
      case "plan": viewPlan(main); break;
      case "month": viewMonthBudget(main, a[0]); break;
      case "more": viewMore(main); break;
      case "setup": viewSetup(main); break;
      case "edit-env": viewEditEnv(main, a[0]); break;
      case "edit-acct": viewEditAcct(main, a[0]); break;
      case "reserves": viewReserves(main); break;
      case "history": a[0] ? viewHistoryMonth(main, a[0]) : viewHistory(main); break;
      case "import": viewImport(main); break;
      case "trips": viewTrips(main); break;
      case "inbox": viewInbox(main); break;
      case "subs": viewSubs(main, a[0]); break;
      case "sub": viewSub(main, a[0], r.query); break;
      case "next": viewNext(main); break;
      case "sweep": viewSweep(main); break;
      case "buy": viewBuy(main, a[0]); break;
      case "buyitem": viewBuyItem(main, a[0], r.query); break;
      case "visa": viewVisa(main); break;
      case "share": viewShare(main, a[0], r.query); break;
      case "room": viewRoom(main, a[0], r.query); break;
      case "shares": viewShares(main); break;
      case "charge": viewCharge(main, a[0]); break;
      default: viewMissing(main);
    }
    staleLine();
    drawn = signature();
    paintTabs(r.name);
    window.scrollTo(0, 0);
  }

  var tabEls = {};
  function tabbar() {
    var bar = h("nav", { class: "tabbar", "aria-label": "Main" });
    var inner = h("div", { class: "tabbar-inner" });
    [["", "Month", "month"], ["accounts", "Accounts", "accounts"], ["add", "Add", "add"], ["plan", "Plan", "plan"], ["more", "More", "more"]].forEach(function (t) {
      var el;
      if (t[0] === "add") el = h("a", { class: "tab-add", href: "#/add", "aria-label": "Add spending" }, icon("add"));
      else el = h("a", { class: "tab", href: "#/" + t[0] }, icon(t[2]), h("span", null, t[1]));
      tabEls[t[0]] = el;
      inner.appendChild(el);
    });
    bar.appendChild(inner);
    return bar;
  }

  function paintTabs(name) {
    var owner = { "": "", env: "", accounts: "accounts", acct: "accounts", plan: "plan", month: "plan", more: "more", setup: "more", "edit-env": "more", "edit-acct": "more", reserves: "more", history: "more", import: "more", payday: "", "payday-acct": "", trips: "", inbox: "", subs: "", sub: "", buy: "", buyitem: "", next: "", sweep: "more", visa: "more", share: "more", shares: "more", charge: "" }[name];
    Object.keys(tabEls).forEach(function (k) {
      if (k === "add") return;
      if (k === owner) tabEls[k].setAttribute("aria-current", "page");
      else tabEls[k].removeAttribute("aria-current");
    });
  }

  Kit.start({
    app: "budget",
    title: "Budget",
    render: function (main, hub) {
      S.hub = hub;
      S.main = main;
      refresh();
      onceOnly();
      document.body.appendChild(tabbar());
      var lastState = hub.state;
      main.addEventListener("click", function (ev) {
        var b = ev.target.closest("button[data-choice]");
        var group = b && b.closest('[role="group"]');
        if (group) group.setAttribute("data-picked", "1");
      }, true);
      ["input", "change"].forEach(function (type) {
        main.addEventListener(type, function (ev) { ev.target.setAttribute("data-typed", "1"); }, true);
      });
      hub.on(function () {
        /* bills only post once this device has caught up with the others */
        if (lastState === "syncing" && hub.state === "idle") S.syncedOnce = true;
        lastState = hub.state;
        refresh();
        postDueBills();
        postOwnTrips();
        postCarEntries();
        processSms();
        shareEnvelopes();
        shareCarEnvelopes();
        if (!current || !FORMS[current.name]) render();
        /* after whoever wrote has redrawn, if they were going to */
        else setTimeout(checkStale, 0);
      });
      startHousehold();
      startCar();
      window.addEventListener("hashchange", render);
      render();
    },
    onWho: function () {
      startHousehold();
      startCar();
      if (!current || !FORMS[current.name]) render();
      else checkStale();
    },
  });

  /* Car's fill-ups and services post here, on keys that open both apps */
  function startCar() {
    if (S.car || !Kit.canUse("car")) return;
    S.car = new Hub("car");
    var last = S.car.state;
    S.car.on(function () {
      if (last === "syncing" && S.car.state === "idle") S.carSynced = true;
      last = S.car.state;
      var asked = JSON.stringify(S.carAsk || []);
      postCarEntries();
      shareCarEnvelopes();
      if (asked !== JSON.stringify(S.carAsk || []) && (!current || !FORMS[current.name])) render();
    });
    S.car.start();
  }

  /* Household's trips wait here for review, on keys that open both apps */
  function startHousehold() {
    if (S.household || !Kit.canUse("household")) return;
    S.household = new Hub("household");
    var last = S.household.state;
    S.household.on(function () {
      if (last === "syncing" && S.household.state === "idle") S.householdSynced = true;
      last = S.household.state;
      postOwnTrips();
      processSms();
      shareEnvelopes();
      if (!current || !FORMS[current.name]) render();
      else setTimeout(checkStale, 0);
    });
    S.household.start();
  }
})();
