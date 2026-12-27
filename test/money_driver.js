/*
 * Drives the real Budget app in the page for test/browser_money.py: a table of
 * "is this money I already have?" cases and a random run. He is played
 * truthfully: a question is answered with what really happened.
 * Made-up books, shops and amounts.
 */
(function () {
  "use strict";
  var tick = function () { return new Promise(function (r) { setTimeout(r, 0); }); };
  var day = 86400000;

  function at(date, hour) {
    return Date.parse(date + "T" + (hour || "12") + ":00:00+03:00");
  }
  function iso(ms) {
    return new Date(ms + 3 * 3600000).toISOString().slice(0, 10);
  }
  function add(date, n) {
    return iso(at(date) + n * day);
  }

  /* -------- the world ----------------------------------------------- */

  var ACCTS = [["pay", "4444 snb"], ["main", "1111"], ["house", "2222"], ["digital", "6666"]];
  var NUM = { pay: "4444", main: "1111", house: "2222", digital: "6666" };
  var BILLS = {
    tel: { amount: 300, acct: "house", biller: "الاتصالات السعودية" },
    water: { amount: 50, acct: "house", biller: "شركة المياه الوطنية" },
    help: { amount: 1000, acct: "main", to: "7777" },
  };
  var SUB = { amount: 30, acct: "digital", shop: "TUNES" };

  function books(o) {
    var t = { settings: {}, accounts: {}, envelopes: {}, months: {}, budgets: {}, subs: {}, payments: {}, moves: {}, sms: {}, memory: {}, splits: {}, labels: {} };
    function put(table, row) {
      row.del = "";
      row.ts = "2026-12-01T00:00:00.000Z";
      t[table][row.id] = row;
    }
    [["start_month", "2027-01"], ["payday_bills", "done"], ["salary_acct", "pay"]].forEach(function (s) { put("settings", { id: s[0], value: s[1] }); });
    ACCTS.forEach(function (a, i) { put("accounts", { id: a[0], name: a[0], bank: "Rajhi", type: "bank", order: i + 1, active: "yes", sms: a[1] }); });
    var envs = [["tel", "STC line", "bill", "house", 300, { due_day: 28 }], ["water", "Water", "bill", "house", 50, { due_day: 28 }],
      ["help", "Home help", "bill", "main", 1000, { due_day: 28 }], ["food", "Eating Out", "spending", "main", 3000, {}],
      ["misc", "Misc", "spending", "house", 3000, {}], ["fuel", "Fuel", "spending", "house", 800, { car: "fuel" }],
      ["subs", "Subscriptions", "spending", "digital", 90, {}], ["remaining", "Remaining", "remaining", "pay", 0, {}]];
    envs.forEach(function (e, i) {
      put("envelopes", Object.assign({ id: e[0], name: e[1], kind: e[2], home_acct: e[3], standard: e[4], order: i + 1, active: "yes", group: "Living" }, e[5]));
      if (e[2] !== "remaining") ["2027-01", "2027-02"].forEach(function (m) { put("budgets", { id: m + "_" + e[0], month: m, env: e[0], amount: e[4] }); });
    });
    put("months", { id: "2027-01", month: "2027-01", status: "open", salary: 12000 });
    put("subs", { id: "s", env: "subs", name: "Music", amount: 30, day: 28, every: "month", merchant: "TUNES", active: "yes" });
    if (o && o.memory) put("memory", { id: "mem1", key: "to|7777", env: "help" });
    return t;
  }

  /* -------- the app ------------------------------------------------- */

  var W = null;
  function hub() { return window.__hubs.budget; }
  function car() { return window.__hubs.car; }
  function emit(h) {
    h.state = "syncing";
    h.emit();
    h.state = "idle";
    h.emit();
  }
  function live(table) {
    var t = hub().tables[table] || {};
    return Object.keys(t).map(function (k) { return t[k]; }).filter(function (r) { return !r.del; });
  }
  function carLive() {
    var t = car().tables.fuel || {};
    return Object.keys(t).map(function (k) { return t[k]; }).filter(function (r) { return !r.del; });
  }
  async function go(path) {
    location.hash = "#/x";
    await tick();
    location.hash = "#" + path;
    await tick();
    await tick();
  }
  function $(sel) { return document.querySelector("main " + sel); }
  function click(el) { if (el) el.click(); return !!el; }
  function setv(el, v, ev) {
    el.value = v;
    el.dispatchEvent(new Event(ev || "input", { bubbles: true }));
  }

  async function reset(o) {
    window.__now = at("2026-12-28");
    W = { today: "2026-12-28", reals: [], owner: {}, n: 0, closed: null, log: [] };
    await go("/more");
    hub().tables = books(o);
    hub().outbox = {};
    car().tables = { fuel: {}, services: {}, settings: {}, bank: {}, odo: {} };
    car().outbox = {};
    emit(car());
    emit(hub());
    await go("/");
  }

  function setDay(d) {
    W.today = d;
    window.__now = at(d);
    emit(hub());
  }

  /* -------- what he and the bank do ---------------------------------- */

  function dmy(d) { return d.slice(8) + "-" + d.slice(5, 7) + "-" + d.slice(0, 4); }

  /* the message the bank sends for one real payment */
  function textOf(r) {
    var n = NUM[r.acct];
    if (r.via === "bill") return "سداد فاتورة\nمن:" + n + "\nمبلغ:SR " + r.amount + "\nالخدمة: " + r.biller + "\n" + r.date;
    if (r.via === "transfer") return "حوالة داخلية صادرة بـSR " + r.amount + "\nمن" + n + "\nلـ" + r.to + ";SOMEONE\n" + r.date;
    if (r.via === "refund") return "عكس عملية شراء\nبطاقة:" + n + "\nمبلغ:SAR " + r.amount + "\nلدى:" + r.shop + "\n" + dmy(r.date);
    return "شراء\nبطاقة:" + n + "\nلدى:" + r.shop + "\nSAR " + r.amount + "\n" + r.date;
  }

  function ownNew(r, before) {
    live("payments").forEach(function (p) { if (!before[p.id] && !(p.id in W.owner)) W.owner[p.id] = r.key; });
  }
  function ids() {
    var o = {};
    live("payments").forEach(function (p) { o[p.id] = 1; });
    return o;
  }

  async function message(r) {
    var before = ids();
    var id = "m" + (++W.n);
    r.msg = id;
    var h = hub();
    h.tables.sms[id] = { id: id, text: textOf(r), sender: "AlRajhiBank", ts: new Date(window.__now + W.n * 60000).toISOString(), del: "" };
    emit(h);
    await tick();
    var row = h.tables.sms[id];
    if (row.ref && !W.owner[row.ref]) W.owner[row.ref] = r.key;
    ownNew(r, before);
    W.log.push("msg " + r.key + " " + r.via + " " + r.amount + " " + r.acct + " " + r.date + " -> " + row.status + " " + (row.reason || "") + " " + (row.ref || ""));
  }

  /* he records it himself: taps Paid, types it, or enters the fill-up in Car. false when the app gives no way now */
  async function byHand(r, how) {
    var before = ids();
    if (how === "tap") {
      await go("/");
      var b = $('[data-paid="' + r.billId + '"]');
      if (!b) return false;
      b.click();
      await tick();
      var q = $("#paid-same");
      if (q) {
        var p = S_asked(r);
        click(q.querySelector('[data-answer="' + p + '"]'));
        await tick();
      }
      r.hand = "tap";
    } else if (how === "car") {
      var id = "f" + (++W.n);
      car().put("fuel", { id: id, date: r.date, cost: r.filled, litres: 20, odo: 1000 + W.n, budget: "", budget_ref: "" });
      r.fill = id;
      emit(car());
      emit(hub());
      await tick();
      await answerCar(r);
      r.hand = "car";
    } else {
      await go("/add");
      click($('[data-env="' + r.env + '"]'));
      setv($("#pay-amount"), String(r.filled || r.amount));
      setv($("#pay-acct"), r.acct === r.home ? "" : r.acct, "change");
      if (r.acct === r.home) click($('#pay-quick [data-pick="home"]'));
      setv($("#pay-date"), r.date);
      var had = ids();
      click(document.querySelector("main .save-bar button"));
      await tick();
      var same = $("#add-same");
      if (same) {
        /* the bill's own question, a waiting message's, or a row already logged: each answered with what is true */
        var asked = same.getAttribute("data-sms-ask");
        var bill = same.getAttribute("data-bill-ask");
        var yes = asked ? r.msg === asked : bill ? r.billId === bill : loggedIsMine(r);
        click(same.querySelector('[data-answer="' + (yes ? "yes" : "no") + '"]'));
        await tick();
      } else if (Object.keys(ids()).length === Object.keys(had).length) return false;
      r.hand = "type";
      /* saving goes back a screen: let that happen before the next step */
      await new Promise(function (f) { setTimeout(f, 30); });
    }
    ownNew(r, before);
    W.log.push(how + " " + r.key + " " + (r.filled || r.amount) + " " + r.acct + " " + r.date);
    return true;
  }

  /* truth for the two "already logged" questions: does the books' row for this money belong to r? */
  function loggedIsMine(r) {
    return live("payments").some(function (p) { return W.owner[p.id] === r.key; });
  }
  function S_asked(r) {
    return loggedIsMine(r) ? "yes" : "no";
  }

  async function answerCar(r) {
    await go("/");
    var box = document.querySelector("#car-ask");
    if (!box) return;
    var waiting = carLive().filter(function (f) { return !f.budget; });
    if (!waiting.length) return;
    var owner = null;
    W.reals.forEach(function (x) { if (x.fill === waiting[0].id) owner = x; });
    if (!owner) return;
    click(box.querySelector('[data-car="' + (loggedIsMine(owner) ? "same" : "both") + '"]'));
    await tick();
  }

  /* answer one "same payment?" card truthfully */
  async function answerSame() {
    await go("/inbox");
    var box = $("#same-payment");
    if (!box) return false;
    var card = box.closest("[data-sms]").getAttribute("data-sms");
    var row = hub().tables.sms[card];
    var real = W.reals.filter(function (x) { return x.msg === card; })[0];
    var yes = W.owner[row.same] === real.key;
    var before = ids();
    click(box.querySelector('[data-answer="' + (yes ? "yes" : "no") + '"]'));
    await tick();
    var now = hub().tables.sms[card];
    if (now.ref && !W.owner[now.ref]) W.owner[now.ref] = real.key;
    ownNew(real, before);
    W.log.push("answer " + real.key + " " + (yes ? "yes" : "no"));
    return true;
  }

  /* every Undo the app offers in Recent */
  async function undoers() {
    await go("/inbox");
    var out = [];
    document.querySelectorAll("#sms-done .row, #by-hand .row").forEach(function (row) {
      var b = Array.prototype.filter.call(row.querySelectorAll("button"), function (x) { return x.textContent === "Undo"; })[0];
      if (b) out.push({ row: row, button: b, sms: row.getAttribute("data-sms"), pay: row.getAttribute("data-byhand") });
    });
    return out;
  }

  async function undo(u) {
    u.button.click();
    u.button.click();
    await tick();
    if (u.pay) {
      var key = W.owner[u.pay];
      W.reals.forEach(function (x) { if (x.key === key && x.hand === "tap" && !live("payments").some(function (p) { return p.id === u.pay; })) x.hand = ""; });
      if (!live("payments").some(function (p) { return p.id === u.pay; })) delete W.owner[u.pay];
    }
    Object.keys(W.owner).forEach(function (id) { if (!live("payments").some(function (p) { return p.id === id; })) delete W.owner[id]; });
    W.log.push("undo " + (u.sms || u.pay));
  }

  async function closeJanuary() {
    if (W.closed) return;
    if (W.today < "2027-01-25") setDay("2027-01-25");
    await go("/payday/close");
    var b = document.querySelector("main .save-bar button");
    if (!b) return;
    b.click();
    await tick();
    hub().put("months", { id: "2027-02", month: "2027-02", status: "open", salary: 12000, transfers_done: "", closed: "", opened: "x" });
    await tick();
    W.closed = monthTable("2027-01");
    W.log.push("close January");
  }

  /* -------- what must always hold ------------------------------------ */

  function data() {
    var d = {};
    Object.keys(hub().tables).forEach(function (t) { d[t] = live(t); });
    return d;
  }
  function monthTable(m) {
    return JSON.stringify(window.Calc.build(data(), W.today).byMonth[m]);
  }

  function problems() {
    var out = [];
    var d = data();
    var built = window.Calc.build(d, W.today);
    built.months.forEach(function (m) {
      var g = built.byMonth[m].totals.gap;
      if (Math.abs(g) > 0.004) out.push("books gap " + g + " in " + m);
    });
    if (W.closed && JSON.stringify(built.byMonth["2027-01"]) !== W.closed) out.push("a closed month changed");
    var spent = 0;
    var back = 0;
    d.payments.forEach(function (p) {
      var a = Number(p.amount) || 0;
      if (/^fee-/.test(p.id) || p.kind === "opening") return;
      if (a > 0) spent += a;
      else back -= a;
    });
    var waitSpend = 0;
    var waitBack = 0;
    var open = 0;
    d.sms.forEach(function (s) {
      if (s.status !== "review" && s.status !== "unread" && s.status !== "waiting") return;
      var a = Number(s.amount) || 0;
      if (s.reason === "money-in") waitBack += a;
      else waitSpend += a;
    });
    carLive().forEach(function (f) { if (!f.budget) waitSpend += Number(f.cost); });
    /* a real payment counts once a message arrived, or while his own record of it stands */
    var real = 0;
    var refunds = 0;
    W.reals.forEach(function (r) {
      var on = !!r.msg || (r.hand && live("payments").some(function (p) { return W.owner[p.id] === r.key; })) || (r.hand === "car" && carLive().some(function (f) { return f.id === r.fill; }));
      if (!on) return;
      if (r.via === "refund") refunds += r.amount;
      else real += r.amount;
    });
    var slack = 0.5;
    if (spent > real + slack) out.push("counted twice: books " + spent.toFixed(2) + ", real " + real.toFixed(2));
    if (spent + waitSpend < real - slack) out.push("swallowed: books " + spent.toFixed(2) + " + waiting " + waitSpend.toFixed(2) + ", real " + real.toFixed(2));
    if (back > refunds + slack || back + waitBack < refunds - slack) out.push("refunds: books " + back + " + waiting " + waitBack + ", sent " + refunds);
    return out;
  }

  /* -------- the table -------------------------------------------------- */

  function real(key, kind, o) {
    var r = { key: key, date: o.date };
    if (kind === "tel" || kind === "water") {
      var b = BILLS[kind];
      Object.assign(r, { env: kind, amount: b.amount, acct: b.acct, home: b.acct, via: "bill", biller: b.biller, billId: "bill-" + (o.cycle || "2027-01") + "-" + kind });
    } else if (kind === "help") {
      Object.assign(r, { env: "help", amount: 1000, acct: "main", home: "main", via: "transfer", to: "7777", billId: "bill-" + (o.cycle || "2027-01") + "-help" });
    } else if (kind === "sub") {
      Object.assign(r, { env: "subs", amount: 30, acct: "digital", home: "digital", via: "shop", shop: "TUNES", billId: "sub-" + (o.cycle || "2027-01") + "-s" });
    } else if (kind === "fuel") {
      Object.assign(r, { env: "fuel", amount: 60.02, filled: 60, acct: "house", home: "house", via: "shop", shop: "NORTH STATION" });
    } else if (kind === "shop") {
      Object.assign(r, { env: "food", amount: 17, acct: "main", home: "main", via: "shop", shop: "CAFE ONE" });
    } else if (kind === "xfer") {
      Object.assign(r, { env: "food", amount: 450, acct: "main", home: "main", via: "transfer", to: "8888" });
    }
    return Object.assign(r, o);
  }

  /* one settler on one real payment */
  async function settle(r, how) {
    if (r.date > W.today) setDay(r.date);
    if (how === "msg") {
      await message(r);
      return true;
    }
    return byHand(r, how);
  }

  async function runCase(c) {
    await reset(c);
    var date = "2026-12-28";
    var a = real("A", c.kind, { date: c.first === "msg" || c.same ? date : date });
    var b = c.same ? a : real("B", c.other || c.kind, Object.assign({ date: add(date, c.days) }, c.differ));
    W.reals = c.same ? [a] : [a, b];
    var first = a;
    var second = b;
    /* the same payment: its two records, the second up to three days later */
    if (!(await settle(first, c.first))) return { skip: "no way to " + c.first };
    var bad = problems();
    setDay(add(W.today, c.same ? c.days : 0));
    if (c.closed) await closeJanuary();
    var kept = c.closed ? W.closed : null;
    var done = await settle(second, c.second);
    bad = bad.concat(problems());
    for (var i = 0; i < 3 && (await answerSame()); i++) bad = bad.concat(problems());
    /* then everything the app offers to undo, one by one */
    for (var n = 0; n < 4; n++) {
      var list = await undoers();
      if (!list.length) break;
      await undo(list[0]);
      bad = bad.concat(problems());
    }
    if (kept && monthTable("2027-01") !== kept) bad.push("a closed month changed");
    return { bad: bad, log: W.log, gave: done };
  }

  /* -------- the random run ---------------------------------------------- */

  function random(seed) {
    var s = seed >>> 0 || 1;
    return function (n) {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return n ? s % n : s / 4294967296;
    };
  }

  async function sequence(seed) {
    var rnd = random(seed * 2654435761);
    await reset({ memory: rnd(2) });
    var keys = 0;
    var used = {};
    var shopAmount = 0;
    /* shop money repeats a bill's figure, never another shop's on the same account: nothing could tell those apart */
    function figure(acct, list) {
      var free = list.filter(function (x) { return !used[acct + "|" + x]; });
      if (!free.length) return 0;
      var v = free[rnd(free.length)];
      used[acct + "|" + v] = 1;
      return v;
    }
    function fresh() {
      var kind = ["tel", "water", "help", "sub", "fuel", "shop", "shop", "xfer", "refund"][rnd(9)];
      var date = W.today;
      var cycle = date >= "2027-01-25" ? "2027-02" : "2027-01";
      var key = "p" + (++keys);
      if (kind === "refund") {
        var acct = ["main", "house"][rnd(2)];
        var amt = figure("back" + acct, [50, 17, 23.5]);
        return amt ? real(key, "shop", { date: date, via: "refund", acct: acct, amount: amt, env: "food", home: "main" }) : null;
      }
      if (kind === "tel" || kind === "water" || kind === "help" || kind === "sub") {
        if (used[kind + cycle] || date.slice(8) < "28" && date.slice(8) > "08") return null;
        used[kind + cycle] = 1;
        var r = real(key, kind, { date: date, cycle: cycle });
        if (kind !== "sub" && kind !== "help" && !rnd(4)) r.amount = r.amount + 12;
        used[r.acct + "|" + r.amount] = 1;
        return r;
      }
      if (kind === "fuel") {
        var f = figure("house", [60.02, 72.02, 88.02]);
        return f ? real(key, "fuel", { date: date, amount: f, filled: Math.round((f - 0.02) * 100) / 100 }) : null;
      }
      var account = kind === "xfer" ? "main" : ["main", "house"][rnd(2)];
      var v = figure(account, kind === "xfer" ? [450, 1000, 300] : [50, 300, 1000, 30, 17, 23.5, 41.25]);
      if (!v) return null;
      var env = account === "main" ? "food" : "misc";
      return real(key, kind, { date: date, acct: account, home: account, env: env, amount: v, shop: "CORNER " + "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[shopAmount++ % 26] + "X" });
    }
    function ways(r) {
      var out = [];
      if (!r.msg) out.push("msg");
      if (!r.hand && r.via !== "refund") {
        if (r.env === "fuel") out.push("car", "car");
        else out.push("type");
        if (r.billId && r.amount === (BILLS[r.env] || SUB).amount) out.push("tap", "tap");
      }
      return out;
    }
    var trail = [];
    var length = 6 + rnd(7);
    for (var step = 0; step < length; step++) {
      var roll = rnd(100);
      if (roll < 35) {
        var r = fresh();
        if (r) {
          var w = ways(r);
          W.reals.push(r);
          if (!(await settle(r, w[rnd(w.length)]))) W.log.push("(no way)");
        }
      } else if (roll < 62) {
        var older = W.reals.filter(function (x) { return ways(x).length && add(x.date, 3) >= W.today; });
        if (older.length) {
          var q = older[rnd(older.length)];
          var v = ways(q);
          await settle(q, v[rnd(v.length)]);
        }
      } else if (roll < 74) {
        var list = await undoers();
        if (list.length) await undo(list[rnd(list.length)]);
      } else if (roll < 84) {
        await answerSame();
      } else if (roll < 92) {
        setDay(add(W.today, 1 + rnd(3)));
      } else if (roll < 96) {
        if (W.today >= "2027-01-20" || rnd(3) === 0) await closeJanuary();
      } else {
        setDay(add(W.today, 29));
      }
      var bad = problems();
      if (bad.length) return { bad: bad, log: W.log, steps: step + 1 };
    }
    return { bad: [], steps: length, log: trail };
  }

  window.__money = { runCase: runCase, sequence: sequence };
})();
