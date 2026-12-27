/* What the Month card says is short: made-up books for the January 2027 cycle (24 Dec to 24 Jan). */
"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert, near = T.near;
var C = require("../budget/calc.js");

var M = "2027-01";
function books() {
  var d = {
    settings: [{ id: "start_month", value: M }],
    accounts: [
      { id: "main", name: "Main", order: 1, type: "bank", bank: "One" },
      { id: "digital", name: "Digital", order: 2, type: "bank", bank: "One" },
      { id: "other", name: "Other", order: 3, type: "bank", bank: "Two" },
      { id: "visa", name: "Visa", order: 4, type: "bank", bank: "One" },
    ],
    envelopes: [
      { id: "mine", name: "My Allowance", kind: "spending", home_acct: "main", daily_cap: 40, standard: 1200, order: 1 },
      { id: "gifts", name: "Gifts", kind: "spending", home_acct: "main", standard: 100, order: 2 },
      { id: "subs", name: "Subscriptions", kind: "spending", home_acct: "digital", standard: 250, order: 3 },
      { id: "net", name: "Mobile", kind: "spending", home_acct: "main", standard: 200, order: 4 },
      { id: "baby", name: "Child", kind: "spending", home_acct: "other", standard: 700, order: 5 },
      { id: "plan", name: "Planned", kind: "spending", home_acct: "main", standard: 400, order: 6 },
      { id: "phone", name: "Phone", kind: "bill", home_acct: "main", due_day: 28, standard: 180, order: 7 },
      { id: "visa", name: "Visa", kind: "fund", home_acct: "visa", target: 5000, order: 8 },
      { id: "remaining", name: "Remaining", kind: "remaining", home_acct: "main", order: 9 },
    ],
    months: [{ id: M, month: M, status: "open", salary: 5000 }],
    budgets: [], splits: [], moves: [], reserves: [], reserve_moves: [], purchases: [],
    subs: [
      { id: "a", env: "subs", name: "Music", amount: 90, day: 29, every: "month" },
      { id: "b", env: "subs", name: "Big one", amount: 400, day: 22, every: "month", acct: "visa" },
    ],
    vshares: [
      { id: "v1", env: "subs", month: M, mode: "from", amount: 150 },
      { id: "v2", env: "net", month: M, mode: "from", amount: 0, all: "yes" },
      { id: "v3", env: "plan", month: M, mode: "from", amount: 0, all: "yes" },
      { id: "v4", env: "mine", month: M, mode: "from", amount: 1000 },
    ],
    /* the limit, and what was already owed when the cycle opened */
    payments: [
      { id: "lim", date: "2026-12-24", env: "visa", acct: "visa", amount: -5000, kind: "income", source: "app" },
      { id: "old", date: "2026-12-24", env: "visa", acct: "visa", amount: 1750, kind: "adjust", source: "app" },
    ],
  };
  d.envelopes.forEach(function (e) {
    if (e.kind !== "remaining") d.budgets.push({ month: M, env: e.id, amount: e.id === "visa" ? 0 : e.standard });
  });
  /* the shares have been sent to the card */
  [["subs", "digital", 150], ["net", "main", 200], ["plan", "main", 400], ["mine", "main", 1000]].forEach(function (x, i) {
    d.moves.push({ id: "s" + i, date: "2026-12-24", from_env: x[0], from_acct: x[1], to_env: "visa", to_acct: "visa", amount: x[2], vshare: "yes" });
  });
  return d;
}
var n = 0;
function pay(d, date, env, amount, extra) {
  d.payments.push(Object.assign({ id: "p" + ++n, date: date, env: env, amount: amount, kind: "spend", source: "sms" }, extra || {}));
}
function charge(d, date, amount, vis) {
  pay(d, date, "visa", amount, { acct: "visa", vis: vis || "" });
}
function move(d, date, from, fromAcct, to, toAcct, amount, note) {
  d.moves.push({ id: "m" + ++n, date: date, from_env: from, from_acct: fromAcct, to_env: to, to_acct: toAcct, amount: amount, note: note || "" });
}
function look(d, today) {
  return C.outlook(d, C.build(d, today), M, today);
}
function short(o) {
  return o.short.map(function (s) { return [s.env, s.amount, s.by]; });
}

test("only a subscription that will not fit its side is short, by its date; paid bills and pace never are", function () {
  var d = books();
  /* a mobile bill paid in full, and an allowance spent fast in the first days */
  charge(d, "2026-12-27", 200, "net");
  [24, 25, 26].forEach(function (x) { charge(d, "2026-12-" + x, 250, "mine"); });
  var o = look(d, "2026-12-27");
  /* 400 on the card against 150 left there; 90 from the account against 100 */
  assert.deepStrictEqual(short(o), [["subs", 250, "2027-01-22"]]);
  near(o.total, 250);
});

test("below zero now is short; covering it changes the figure at once", function () {
  var d = books();
  d.subs = [];
  pay(d, "2026-12-25", "gifts", 340);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["gifts", 240, null]]);
  move(d, "2026-12-27", "baby", "other", "gifts", "main", 200);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["gifts", 40, null]]);
  move(d, "2026-12-27", "baby", "other", "gifts", "main", 40);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), []);
});

test("money moved in covers a charge coming on the card; the account's own leftover does not", function () {
  var d = books();
  move(d, "2026-12-27", "baby", "other", "subs", "digital", 100);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["subs", 150, "2027-01-22"]]);
  move(d, "2026-12-27", "baby", "other", "subs", "digital", 150);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), []);
});

test("dated planned items and bills that will not fit are counted once, whether paid or not", function () {
  var d = books();
  d.subs = [];
  d.purchases = [{ id: "t", env: "plan", name: "Instalment", price: 450, by: "2027-01-09", type: "instalment" }];
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["plan", 50, "2027-01-09"]], "the envelope is all on the card: 50 more than it holds");
  d.purchases[0].price = 400;
  assert.deepStrictEqual(short(look(d, "2026-12-27")), []);
  charge(d, "2027-01-09", 400, "plan");
  assert.deepStrictEqual(short(look(d, "2027-01-10")), [], "the bank charge stands for the item still marked to buy");
  /* a bill whose envelope was emptied */
  move(d, "2026-12-27", "phone", "main", "gifts", "main", 180);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["phone", 180, "2026-12-28"]]);
});

test("a bill you skipped is not expected again; one the app posted too early and you deleted is", function () {
  var d = books();
  d.subs = [];
  move(d, "2026-12-27", "phone", "main", "gifts", "main", 180);
  var b = C.build(d, "2026-12-29");
  function look(row) { return C.outlook(d, b, M, "2026-12-29", function (id) { return id === "bill-" + M + "-phone" ? row : null; }); }
  assert.deepStrictEqual(look({ del: "2026-12-29T00:00:00Z", skipped: "yes" }).short, []);
  assert.strictEqual(look({ del: "2026-12-29T00:00:00Z" }).short.length, 1);
});

test("the Visa is the card although its type is bank: one definition, and covered or not", function () {
  var d = books();
  charge(d, "2026-12-27", 300, "mine");
  var b = C.build(d, "2026-12-27");
  var c = C.cardOwed(b, M, "2026-12-27")[0];
  near(c.owedNow, C.visaOwed(b, M));
  near(c.available, 5000 - c.owedNow);
  var o = look(d, "2026-12-27");
  assert.ok(o.card.known);
  near(o.card.uncovered, 0);
  /* a charge not for any envelope has no money behind it */
  charge(d, "2026-12-27", 70, "no");
  near(look(d, "2026-12-27").card.uncovered, 70);
});

test("an unsorted card charge moves no headline", function () {
  var d = books();
  var before = C.nextMonthStart(C.build(d, "2026-12-27"), M, "2026-12-27", d);
  charge(d, "2026-12-27", 60, "");
  var after = C.nextMonthStart(C.build(d, "2026-12-27"), M, "2026-12-27", d);
  near(after.startsAt, before.startsAt);
  near(after.short, before.short);
  near(after.outlook.card.uncovered, before.outlook.card.uncovered);
});

test("spending over a share is counted once: by its envelope if it has no money, not again on the card", function () {
  var d = books();
  d.subs = [];
  charge(d, "2026-12-27", 260, "net");
  var n = C.nextMonthStart(C.build(d, "2026-12-27"), M, "2026-12-27", d);
  near(n.short, 60);
  near(n.card, 0);
  near(n.startsAt, -60);
});

test("Tidy up: opens 4 days before payday, never gives from Subscriptions, keeps back what is due", function () {
  var d = books();
  pay(d, "2026-12-25", "gifts", 150);
  d.purchases = [{ id: "g", env: "baby", name: "Seat", price: 500, by: "2027-01-23", type: "instalment" }];
  d.subs = [{ id: "a", env: "subs", name: "Music", amount: 10, day: 23, every: "month" }];
  var early = C.sweepPlan(C.build(d, "2027-01-20"), M, "2027-01-20", d);
  assert.strictEqual(early.open, false);
  assert.strictEqual(early.opens, "2027-01-21");
  assert.strictEqual(early.moves.length, 0);
  var sp = C.sweepPlan(C.build(d, "2027-01-21"), M, "2027-01-21", d);
  assert.strictEqual(sp.open, true);
  assert.ok(!sp.spare.some(function (s) { return s.env === "subs"; }), JSON.stringify(sp.spare));
  var baby = sp.spare.filter(function (s) { return s.env === "baby"; })[0];
  near(baby.spare, 200);
  assert.deepStrictEqual(sp.short.map(function (s) { return [s.env, s.need]; }), [["gifts", 50]]);
});

test("Tidy up moves from the account that really holds the money", function () {
  var d = books();
  d.splits = [{ id: "sp", env: "mine", acct: "other", amount: 200 }];
  var sp = C.sweepPlan(C.build(d, "2027-01-23"), M, "2027-01-23", d);
  var from = sp.moves.filter(function (m) { return m.from === "mine"; })[0];
  assert.ok(from, JSON.stringify(sp.moves));
  assert.strictEqual(from.fromAcct, "other");
});

test("pace is for daily envelopes only: a cap, or spending on many days", function () {
  var d = books();
  var day = C.dailyEnvs(d, C.build(d, "2026-12-27"), M);
  assert.ok(day.mine);
  assert.ok(!day.gifts && !day.net && !day.subs && !day.baby);
});

test("below zero now and the charges still to come are added together", function () {
  var d = books();
  charge(d, "2026-12-25", 300, "subs");
  /* 50 under now; 400 more on the card and 90 from an account holding 100 */
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["subs", 540, null]]);
  move(d, "2026-12-27", "baby", "other", "subs", "digital", 50);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), [["subs", 490, "2026-12-29"]], "covering only what is below zero leaves the rest");
  move(d, "2026-12-27", "baby", "other", "subs", "digital", 490);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), []);
});

test("covering the full short clears it, also after money was moved out earlier", function () {
  var d = books();
  move(d, "2026-12-27", "subs", "digital", "gifts", "main", 13);
  var s = look(d, "2026-12-27").short[0];
  near(s.amount, 253);
  move(d, "2026-12-27", "baby", "other", "subs", "digital", s.amount);
  assert.deepStrictEqual(short(look(d, "2026-12-27")), []);
});

function openFeb(d) {
  d.months[0].status = "closed";
  d.months.push({ id: "2027-02", month: "2027-02", status: "open", salary: 5000 });
  d.budgets.filter(function (b) { return b.month === M; }).forEach(function (b) { d.budgets.push({ month: "2027-02", env: b.env, amount: b.amount }); });
}
function planned(d, today, month) {
  return (C.datedCharges(d, C.build(d, today), month).plan || []).map(function (x) { return x.name; });
}

test("a paid instalment never comes back, though not marked bought and a little different", function () {
  var d = books();
  d.purchases = [
    { id: "i3", env: "plan", name: "Third", price: 316.06, by: "2027-01-09", type: "instalment" },
    { id: "i4", env: "plan", name: "Fourth", price: 316.05, by: "2027-02-09", type: "instalment" },
  ];
  charge(d, "2027-01-09", 317.5, "plan");
  assert.deepStrictEqual(planned(d, "2027-01-10", M), []);
  openFeb(d);
  assert.deepStrictEqual(planned(d, "2027-01-26", "2027-02"), ["Fourth"]);
  assert.deepStrictEqual(C.endDates(d, "2027-02", "2027-01-26").instalments.map(function (x) { return x.name; }), ["Fourth"]);
  /* paid late, in the next cycle: still not again in the one after */
  d.payments = d.payments.filter(function (p) { return p.amount !== 317.5; });
  charge(d, "2027-01-28", 316.06, "plan");
  assert.ok(C.paidItems(d, C.build(d, "2027-03-01").index, C.build(d, "2027-03-01").card, "2027-03").i3);
});

test("a small difference is a match, a large one is not: the same rule for bills and instalments", function () {
  assert.ok(C.closeAmount(317.5, 316.06));
  assert.ok(C.closeAmount(1503, 1500));
  assert.ok(!C.closeAmount(330, 316.06));
  assert.ok(!C.closeAmount(52, 50));
});

test("a month not opened yet has nothing short", function () {
  var d = books();
  var o = C.outlook(d, C.build(d, "2027-01-25"), "2027-02", "2027-01-25");
  assert.deepStrictEqual(o.short, []);
  assert.strictEqual(o.card, null);
});

test("the card says what its cover rests on: not sorted, next payday, or money there now", function () {
  var d = books();
  charge(d, "2026-12-27", 200, "net");
  charge(d, "2026-12-27", 60, "");
  var c = look(d, "2026-12-27").card;
  near(c.unsorted, 60);
  near(c.later, 200);
  near(c.uncovered, 0);
  /* next month has no shares: that payday pays none of it */
  d.vshares.forEach(function (v) { v.mode = "month"; });
  c = look(d, "2026-12-27").card;
  near(c.later, 0);
  near(c.uncovered, 200);
});

test("a share not yet sent to the card is his own money, there now", function () {
  var d = books();
  d.moves = d.moves.filter(function (m) { return m.from_env !== "net"; });
  d.payments[1].amount = 1550;
  charge(d, "2026-12-27", 200, "net");
  var c = look(d, "2026-12-27").card;
  near(c.owed, 200);
  near(c.later, 0);
  near(c.uncovered, 0);
});

test("Tidy up takes from each account no more than it holds, over all its moves", function () {
  var d = books();
  pay(d, "2026-12-25", "gifts", 340);
  d.splits = [{ id: "sp", env: "baby", acct: "digital", amount: 400 }];
  var b = C.build(d, "2027-01-23");
  var sp = C.sweepPlan(b, M, "2027-01-23", d);
  var taken = {};
  sp.moves.forEach(function (m) { var k = m.from + "|" + m.fromAcct; taken[k] = (taken[k] || 0) + m.amount; });
  assert.ok(sp.moves.filter(function (m) { return m.from === "baby"; }).length > 1);
  Object.keys(taken).forEach(function (k) {
    assert.ok(taken[k] <= (b.byMonth[M].held[k] || 0) + 0.004, k + " gives " + taken[k] + " and holds " + b.byMonth[M].held[k]);
  });
});

test("Tidy up keeps back the money saved for planned items with no date", function () {
  var d = books();
  d.purchases = [{ id: "u", env: "baby", name: "Desk", price: 500, type: "oneoff" }];
  var sp = C.sweepPlan(C.build(d, "2027-01-23"), M, "2027-01-23", d);
  near(sp.spare.filter(function (s) { return s.env === "baby"; })[0].spare, 200);
});

T.run("truth.test.js");
