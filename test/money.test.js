/* "Is this money I already have?": the one rule (calc.js isSameMoney) and the paths that use it.
   Made-up books and figures. The screens are covered by browser_money.py and browser_already.py. */
"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert;
var C = require("../budget/calc.js");
global.Calc = C;
var Sms = require("../budget/sms.js");

var HOWS = ["bill", "transfer", "shop", "typed", "tap", "car", "move"];
var TYPES = ["move", "plan", "typed", "tap", "self", "trip", "fill", "sms", "due"];
function news(how, more) { return Object.assign({ how: how, out: true, amount: 100, acct: "a", date: "2027-01-05", env: "", sub: "" }, more || {}); }
function row(type, more) { return Object.assign({ type: type, out: true, amount: 100, acct: "a", date: "2027-01-05", month: "2027-01", env: "e", sub: "", bill: false }, more || {}); }

test("money out never matches money in, and a row a message already settled is never settled again", function () {
  HOWS.forEach(function (how) {
    TYPES.forEach(function (type) {
      [false, true].forEach(function (bill) {
        assert.strictEqual(C.isSameMoney(news(how, { out: false }), row(type, { bill: bill })), "no", how + " " + type);
        assert.strictEqual(C.isSameMoney(news(how), row(type, { bill: bill, held: true })), "no", how + " " + type);
      });
    });
  });
});

test("a row he tapped is settled by itself only by its own biller, shop or remembered number", function () {
  var tapped = row("tap", { bill: true, env: "tel" });
  assert.strictEqual(C.isSameMoney(news("bill", { env: "tel" }), tapped), "yes");
  assert.strictEqual(C.isSameMoney(news("transfer", { env: "tel" }), tapped), "yes");
  ["shop", "bill", "transfer"].forEach(function (how) {
    assert.notStrictEqual(C.isSameMoney(news(how), tapped), "yes", how);
    assert.strictEqual(C.isSameMoney(news(how, { env: "water" }), tapped), "no", how);
  });
});

test("an earlier cycle's open bill comes before this cycle's bill of the same biller", function () {
  var n = news("bill", { env: "tel", date: "2027-01-27" });
  var old = row("due", { bill: true, env: "tel", month: "2027-01", date: "2026-12-28", id: "old" });
  var cur = row("due", { bill: true, env: "tel", month: "2027-02", date: "2027-01-28", id: "new" });
  assert.strictEqual(C.pickSame(n, [cur, old]).yes.id, "old");
  var tapped = row("tap", { bill: true, env: "tel", month: "2027-01", date: "2027-01-26", id: "tapped" });
  assert.strictEqual(C.pickSame(n, [cur, tapped]).yes.id, "tapped");
});

/* ------------------------------------------------------------------ */

function books() {
  var d = {
    settings: [{ id: "start_month", value: "2027-01" }, { id: "salary_acct", value: "pay" }],
    accounts: [
      { id: "pay", name: "Salary", order: 1, type: "bank", bank: "snb", sms: "4444 snb" },
      { id: "house", name: "House", order: 2, type: "bank", bank: "rajhi", sms: "2222" },
    ],
    envelopes: [
      { id: "tel", name: "STC line", kind: "bill", home_acct: "house", due_day: 28, standard: 300, order: 1 },
      { id: "subs", name: "Subscriptions", kind: "spending", home_acct: "house", standard: 90, order: 2 },
      { id: "remaining", name: "Remaining", kind: "remaining", home_acct: "pay", order: 9 },
    ],
    months: [{ id: "2027-01", month: "2027-01", status: "closed", salary: 5000 }, { id: "2027-02", month: "2027-02", status: "open", salary: 5000 }],
    budgets: [], splits: [], moves: [], reserves: [], reserve_moves: [], purchases: [], vshares: [], payments: [],
    subs: [{ id: "s", env: "subs", name: "Music", amount: 30, day: 29, every: "month", merchant: "TUNES" }],
  };
  ["2027-01", "2027-02"].forEach(function (m) { d.budgets.push({ month: m, env: "tel", amount: 300 }, { month: m, env: "subs", amount: 90 }); });
  return d;
}
function existing(d) { return function (id) { return d.payments.filter(function (p) { return p.id === id; })[0] || null; }; }
function ctx(d, today, more) {
  return Object.assign({ accounts: d.accounts, envs: d.envelopes, payments: d.payments.filter(function (p) { return !p.del; }), subs: d.subs, memory: {}, ignore: [], others: [], trips: [], linked: {},
    expected: C.expectedList(d, today, existing(d)), closed: function (m) { return d.months.some(function (x) { return x.id === m && x.status === "closed"; }); } }, more || {});
}
function read(text, day) { return Sms.read(text, "AlRajhiBank", day); }
function buy(amount, shop, day) { return read("شراء\nبطاقة:2222\nلدى:" + shop + "\nSAR " + amount + "\n" + day, day); }

test("a subscription charged late is never dated into a closed month", function () {
  var d = books();
  var r = Sms.decide({ id: "a" }, buy("30.00", "TUNES", "2027-01-26"), ctx(d, "2027-01-26"));
  assert.strictEqual(r.payment.id, "sub-2027-01-s");
  assert.strictEqual(r.payment.date, "2027-01-26");
});

test("a late subscription's shortage points to Subscriptions, a late bill's to Remaining", function () {
  var d = books();
  d.months[0].status = "open";
  var built = C.build(d, "2027-01-26");
  var dated = C.datedCharges(d, built, "2027-02", existing(d));
  var has = function (env, amount) { return (dated[env] || []).some(function (x) { return x.amount === amount && /January/.test(x.name); }); };
  assert.ok(has("subs", 30), JSON.stringify(dated));
  assert.ok(has("remaining", 300), JSON.stringify(dated));
});

test("a skipped late bill stays listed in the cycle it was skipped in", function () {
  var rows = [{ id: "bill-2027-01-tel", del: "2027-01-26T09:00:00Z", skipped: "yes", skipin: "2027-02" }];
  assert.strictEqual(C.skippedList(rows, "2027-02").length, 1);
  assert.strictEqual(C.skippedList(rows, "2027-01").length, 0);
});

test("a purchase that carries a code line is a purchase, not a one-time code", function () {
  var p = read("Online Purchase\nBy:2222\nAmount:SAR 40.00\nAt:SHOP\ncode: 123456\n2027-01-05", "2027-01-05");
  assert.notStrictEqual(p.type, "code");
  assert.strictEqual(read("Your code: 123456 do not share it", "2027-01-05").type, "code");
});

test("transfer halves and payday ticks: one move settles one message", function () {
  var d = books();
  d.moves = [{ id: "m1", date: "2027-02-01", from_acct: "pay", to_acct: "house", amount: 140 }];
  var msg = { from: "pay", to: "house", amount: 140, date: "2027-02-01", fee: 0 };
  assert.strictEqual(C.movedBefore(d, msg, {}), "m1");
  assert.strictEqual(C.movedBefore(d, msg, { m1: true }), "");
  assert.strictEqual(C.movedBefore(d, Object.assign({}, msg, { date: "2027-02-06" }), {}), "");
  /* a ticked payday transfer */
  d.moves = [];
  d.months[1].transfers_done = "house";
  var pay = { from: "pay", to: "house", amount: 390, date: "2027-01-26", fee: 0 };
  assert.strictEqual(C.movedBefore(d, pay, {}), "tick-2027-02-house");
  assert.strictEqual(C.movedBefore(d, pay, { "tick-2027-02-house": true }), "");
});

test("planned instalments: one payment stands for one of them", function () {
  var d = books();
  d.payments = [{ id: "p1", date: "2027-02-01", env: "subs", acct: "house", amount: 200, kind: "spend", source: "app" }];
  d.purchases = [1, 2].map(function (i) { return { id: "i" + i, env: "subs", name: "Phone " + i, price: 200, by: "2027-02-1" + i }; });
  var built = C.build(d, "2027-02-02");
  var names = (C.datedCharges(d, built, "2027-02", existing(d)).subs || []).map(function (x) { return x.name; }).filter(function (n) { return /Phone/.test(n); });
  assert.strictEqual(names.length, 1, names.join());
});

test("a fill-up at a shop whose name does not say fuel is asked about once, and a yes is remembered", function () {
  var d = books();
  d.envelopes.push({ id: "fuel", name: "Fuel", kind: "spending", home_acct: "house", standard: 400, order: 3, car: "fuel" });
  d.payments = [{ id: "car-fuel-1", date: "2027-02-02", env: "fuel", acct: "house", amount: 58, kind: "spend", source: "car" }];
  var first = Sms.decide({ id: "a" }, buy("58.00", "NORTHWAY", "2027-02-02"), ctx(d, "2027-02-02"));
  assert.deepStrictEqual([first.status, first.reason, first.env], ["review", "same", "fuel"]);
  var memory = {};
  memory[first.key] = "fuel";
  var next = Sms.decide({ id: "b" }, buy("58.00", "NORTHWAY", "2027-02-02"), ctx(d, "2027-02-02", { memory: memory }));
  assert.deepStrictEqual([next.status, next.ref], ["match", "car-fuel-1"]);
});

test("a message never takes a row recorded for a later cycle weeks away", function () {
  var later = row("self", { bill: true, sub: "s", env: "subs", month: "2027-02", date: "2027-02-18" });
  assert.strictEqual(C.isSameMoney(news("shop", { sub: "s", date: "2027-01-18" }), later), "no");
});

test("a tapped subscription with an older one still open: the message asks, it is never logged beside it", function () {
  var d = books();
  d.payments = [{ id: "sub-2027-02-s", date: "2027-01-29", env: "subs", sub: "s", acct: "house", amount: 30, kind: "spend", source: "auto", confirmed: "yes" }];
  var r = Sms.decide({ id: "a" }, buy("30.00", "TUNES", "2027-01-29"), ctx(d, "2027-01-29"));
  assert.deepStrictEqual([r.status, r.reason, r.same], ["review", "same", "sub-2027-02-s"]);
});

test("when more than one row could be the money, a no moves on to the next one", function () {
  var d = books();
  d.accounts.push({ id: "main", name: "Main", order: 3, type: "bank", bank: "rajhi", sms: "1111" });
  d.envelopes.push({ id: "food", name: "Food", kind: "spending", home_acct: "house", standard: 100, order: 4 });
  d.payments = [{ id: "t1", date: "2027-02-02", env: "tel", acct: "", amount: 300, kind: "spend", source: "app" }, { id: "t2", date: "2027-02-02", env: "food", acct: "house", amount: 300, kind: "spend", source: "app" }];
  var send = read("حوالة داخلية صادرة بـSR 300\nمن2222\nلـ8888;SOMEONE\n2027-02-02", "2027-02-02");
  var r = Sms.decide({ id: "a" }, send, ctx(d, "2027-02-02"));
  assert.strictEqual(r.reason, "same");
  assert.deepStrictEqual(r.same.split(",").sort(), ["t1", "t2"]);
  var next = Sms.decide({ id: "a", notsame: r.same.split(",")[0] }, send, ctx(d, "2027-02-02"));
  assert.strictEqual(next.same, r.same.split(",")[1]);
});

T.run("money.test.js");
