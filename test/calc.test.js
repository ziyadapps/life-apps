"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert, near = T.near;
var Calc = require("../budget/calc.js");

var F = require("./fixture.js");
var TODAY = F.TODAY;
var fixture = F.fixture;

test("monthOf and range follow payday (25th, Friday earlier, Saturday later)", function () {
  assert.strictEqual(Calc.monthOf("2026-12-06"), "2026-12");
  assert.strictEqual(Calc.monthOf("2026-11-25"), "2026-12");
  assert.strictEqual(Calc.monthOf("2026-11-24"), "2026-11");
  var r = Calc.range("2026-12");
  assert.strictEqual(r.start, "2026-11-25");
  /* 25 Dec 2026 is a Friday: payday moves to the 24th, so the December cycle ends on the 23rd */
  assert.strictEqual(r.end, "2026-12-23");
  assert.strictEqual(Calc.range("2027-01").start, "2026-12-24");
  /* a Saturday payday moves to the Sunday: 25 Jul 2026 is a Saturday */
  assert.strictEqual(Calc.range("2026-08").start, "2026-07-26");
  assert.strictEqual(Calc.monthOf("2026-12-24"), "2027-01");
  assert.strictEqual(Calc.addMonths("2026-12", 2), "2027-02");
});

test("build: balances and books balance on a small fixture", function () {
  var b = Calc.build(fixture(), TODAY);
  var mo = b.byMonth["2026-12"];
  near(mo.env.allowance.spent, 1049.01);
  near(mo.env.allowance.left, 150.99);
  near(mo.env.dining.left, 68.91);
  near(mo.env.household.left, 10);
  near(mo.env.visa.left, 10560.73);
  near(mo.env.groceries.left, 0);
  near(mo.env.rent.left, 3000);
  assert.strictEqual(mo.totals.gap, 0);
  assert.strictEqual(b.issues.filter(function (i) { return i.kind === "unknown-envelope"; }).length, 0);
});

test("forecast: pace and cap projections, overflow is the sum of negatives", function () {
  var b = Calc.build(fixture(), TODAY);
  var f = Calc.forecast(b, "2026-12", TODAY);
  assert.strictEqual(f.daysLeft, 18);
  var a = f.items.filter(function (i) { return i.env === "allowance"; })[0];
  assert.ok(a.hasCap);
  /* 150.99 left, 40 cap: today has 80 spent already so 0 more today, then 17 full days at 40 */
  near(a.atCap, 150.99 - 17 * 40);
  /* pace: (1049.01 - 80) / 11 completed days = 88.092 a day */
  near(a.perDay, 88.09, "pace", 0.01);
  near(a.atPace, 150.99 - (88.092 - 80) - 88.092 * 17, "atPace (the rest of today to the pace, then 17 days)", 0.05);
  assert.ok(a.atPace < a.atCap);
  var neg = f.items.filter(function (i) { return i.atCap < 0; }).reduce(function (s, i) { return s + i.atCap; }, 0);
  near(f.overflowCap, neg, "overflowCap", 0.01);
  var negP = f.items.filter(function (i) { return i.atPace < 0; }).reduce(function (s, i) { return s + i.atPace; }, 0);
  near(f.overflowPace, negP, "overflowPace", 0.01);
  /* an envelope fully moved out has nothing to forecast */
  assert.strictEqual(f.items.filter(function (i) { return i.env === "groceries"; }).length, 0);
});

test("card owed: Visa limit 11000, owed 439.27 on the open statement", function () {
  var b = Calc.build(fixture(), TODAY);
  var c = Calc.cardOwed(b, "2026-12", TODAY)[0];
  assert.strictEqual(c.acct, "visa");
  near(c.owedNow, 439.27);
  near(c.available, 10560.73);
  assert.strictEqual(c.lastCut, "2026-11-24");
  near(c.open, 439.27);
  near(c.closed, 0);
});

test("card owed: spend before the cut is on the closed statement until paid", function () {
  var d = fixture();
  d.accounts[1].statement_day = 5; /* cut on 5 Dec: the 3 Dec purchase is on the closed statement */
  var b = Calc.build(d, TODAY);
  var c = Calc.cardOwed(b, "2026-12", TODAY)[0];
  assert.strictEqual(c.lastCut, "2026-12-05");
  near(c.open, 0);
  near(c.closed, 439.27);
  /* paying the statement (a move into the card) clears it */
  d.moves.push({ id: "pay", date: "2026-12-06", from_env: "remaining", to_env: "visa", amount: 439.27 });
  var c2 = Calc.cardOwed(Calc.build(d, TODAY), "2026-12", TODAY)[0];
  near(c2.owedNow, 0);
});

test("nextMonthStart: what is short plus the card, with next month's variable total", function () {
  var d = fixture();
  var b = Calc.build(d, TODAY);
  var n = Calc.nextMonthStart(b, "2026-12", TODAY, d);
  near(n.card, 439.27, "no shares: the whole card is still to pay");
  near(n.short, 0, "a pace or a daily cap makes nothing short");
  near(n.startsAt, -439.27);
  assert.ok(n.nextVariable > 0);
  near(n.nextVariableAfter, n.nextVariable + n.startsAt, "after", 0.01);
  /* a dated purchase that will not fit is short by the part that does not */
  d.purchases.push({ id: "tvc", env: "planned", name: "Headphones", price: 300, by: "2026-12-20", on_card: "yes", type: "oneoff" });
  var n2 = Calc.nextMonthStart(b, "2026-12", TODAY, d);
  near(n2.short, 113.4);
  near(n2.startsAt, -552.67);
});

test("endDates: committed envelopes with an end month and instalments", function () {
  var e = Calc.endDates(fixture(), "2026-12", TODAY);
  assert.strictEqual(e.debts.length, 1);
  assert.strictEqual(e.debts[0].name, "Loan");
  /* Dec 2026 to Mar 2031, both included: 52 months */
  assert.strictEqual(e.debts[0].monthsLeft, 52);
  assert.strictEqual(e.instalments.length, 2);
  assert.strictEqual(e.lastInstalment, "2027-02-09");
  near(e.instalmentTotal, 832.11);
});

test("sweepPlan: spare covers short, never Car, funds or no_sweep", function () {
  var d = fixture();
  d.envelopes.push({ id: "car", name: "Car", kind: "spending", group: "Living", home_acct: "rajhi", standard: 800, order: 10 });
  d.budgets.push({ month: "2026-12", env: "car", amount: 800 });
  var b = Calc.build(d, TODAY);
  var LATE = "2026-12-22";
  var sp = Calc.sweepPlan(b, "2026-12", LATE, d);
  assert.strictEqual(sp.short.length, 0, "nothing is below zero and nothing dated is left");
  assert.ok(sp.spare.length > 0);
  assert.ok(!sp.spare.some(function (s) { return s.env === "car" || s.env === "planned" || s.env === "visa"; }), "car and funds are never swept");
  sp.moves.forEach(function (m) { assert.notStrictEqual(m.from, "car"); });
  /* flagging an envelope no_sweep keeps it out too */
  d.envelopes.filter(function (x) { return x.id === "dining"; })[0].no_sweep = "yes";
  var sp2 = Calc.sweepPlan(Calc.build(d, TODAY), "2026-12", LATE, d);
  assert.ok(!sp2.spare.some(function (s) { return s.env === "dining"; }));
});

test("purchasePlan: instalments keep their dates, inflows add to saved, one-offs queue", function () {
  var items = [
    { id: "a", name: "Tamara (3)", price: 416.06, by: "2027-01-09" },
    { id: "b", name: "Monitor", price: 600 },
    { id: "c", name: "Gift back", price: 300, type: "inflow" },
    { id: "d", name: "Chair", price: 200, type: "oneoff" },
  ];
  assert.strictEqual(Calc.itemType(items[0]), "instalment");
  assert.strictEqual(Calc.itemType(items[1]), "oneoff");
  assert.strictEqual(Calc.itemType({ name: "Tabby phone" }), "instalment");
  var rows = Calc.purchasePlan(items, 186.6, 500, "2026-12", { today: TODAY });
  assert.strictEqual(rows[0].state, "due");
  assert.strictEqual(rows[0].date, "2027-01-09");
  assert.strictEqual(rows[2].state, "inflow");
  /* saved 186.60 + inflow 300 = 486.60: not enough for the 600 monitor now; the 25 Dec payday brings 500 */
  assert.strictEqual(rows[1].state, "later");
  assert.strictEqual(rows[1].months, 1);
  /* the Chair queues behind the Monitor: 800 in all */
  assert.strictEqual(rows[3].cum, 800);
  assert.strictEqual(rows[3].months, 1);
  /* without the inflow the monitor waits */
  var rows2 = Calc.purchasePlan(items.filter(function (x) { return x.id !== "c"; }), 186.6, 500, "2026-12", { today: TODAY });
  assert.strictEqual(rows2[1].months, 1);
  /* 800 in all, and from 9 Jan the Tamara instalment (416.06) is taken out too: the third payday */
  assert.strictEqual(rows2[2].months, 3);
  /* instalments due before the payday are taken out of the money the queue can use */
  var rows3 = Calc.purchasePlan([{ id: "i", name: "Tamara", price: 400, by: "2026-12-20" }, { id: "o", name: "Phone", price: 450 }], 500, 100, "2026-12", { today: TODAY });
  assert.strictEqual(rows3[0].state, "due");
  assert.notStrictEqual(rows3[1].state, "ready", "the 400 instalment leaves only 100 free");
  /* no monthly amount and not enough: stuck */
  var rows4 = Calc.purchasePlan([{ id: "o", name: "Phone", price: 450 }], 100, 0, "2026-12", { today: TODAY });
  assert.strictEqual(rows4[0].state, "stuck");
});

test("purchaseSummary: due in 30 days and free to spend", function () {
  var items = [
    { id: "a", name: "Tamara (3)", price: 416.06, by: "2027-01-09" },
    { id: "b", name: "Tamara (4)", price: 416.05, by: "2027-02-09" },
    { id: "c", name: "Tabby", price: 100, by: "2026-12-15" },
    { id: "d", name: "Monitor", price: 600, by: "2026-12-30" },
  ];
  var s = Calc.purchaseSummary(items, 186.6, TODAY);
  near(s.due30, 700, "Tabby (15 Dec) and the Monitor (30 Dec) fall in 30 days from 6 Dec");
  near(s.beforePayday, 100);
  near(s.free, 86.6);
  var s2 = Calc.purchaseSummary(items.slice(0, 2), 186.6, TODAY);
  near(s2.free, 186.6);
  near(s2.due30, 0);
});

test("duePosts: only a payment that is the bill counts as paying it", function () {
  var d = fixture();
  d.payments = [{ id: "x", date: "2026-11-26", env: "loan", acct: "rajhi", amount: 35, label: "Fee", kind: "spend" }];
  var posts = Calc.duePosts(d, TODAY, function () { return null; });
  assert.ok(posts.some(function (p) { return p.env === "loan"; }), "an unrelated 35 payment does not mark the loan paid");
  d.payments = [{ id: "y", date: "2026-11-26", env: "loan", acct: "rajhi", amount: 1500, label: "", kind: "spend" }];
  assert.ok(!Calc.duePosts(d, TODAY, function () { return null; }).some(function (p) { return p.env === "loan"; }), "the full amount counts");
  d.payments = [{ id: "z", date: "2026-11-26", env: "loan", acct: "rajhi", amount: 20, label: "Bill", kind: "bill" }];
  assert.ok(!Calc.duePosts(d, TODAY, function () { return null; }).some(function (p) { return p.env === "loan"; }), "a Bill payment counts");
});

test("a bill that ends over budget is reported, not lost in Remaining", function () {
  var d = fixture();
  d.payments.push({ id: "big", date: "2026-11-26", env: "rent", acct: "rajhi", amount: 3400, label: "Bill", kind: "bill" });
  var b2 = Calc.build(d, "2027-01-05");
  var over2 = b2.issues.filter(function (i) { return i.kind === "bill-over" && i.env === "rent"; });
  assert.strictEqual(over2.length, 1);
  near(over2[0].over, 400);
  assert.strictEqual(over2[0].month, "2026-12");
  near(b2.byMonth["2026-12"].env.rent.billOver, 400);
});

T.run("calc.test.js");
