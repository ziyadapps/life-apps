/* The room: next payday's money, spendable now on the card only. Made-up books for the January 2027 cycle. */
"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert, near = T.near;
var C = require("../budget/calc.js");
var Sms = require("../budget/sms.js");

var J = "2027-01";
var F = "2027-02";
function books(room) {
  var d = {
    settings: [{ id: "start_month", value: J }, { id: "salary_acct", value: "main" }],
    accounts: [
      { id: "main", name: "Main", order: 1, type: "bank", bank: "One" },
      { id: "wallet", name: "Wallet", order: 2, type: "bank", bank: "Two" },
      { id: "save", name: "Savings", order: 3, type: "bank", bank: "One" },
      { id: "visa", name: "Visa", order: 4, type: "bank", bank: "One" },
    ],
    envelopes: [
      { id: "mine", name: "Allowance", kind: "spending", home_acct: "wallet", standard: 1000, daily_cap: 30, order: 1 },
      { id: "food", name: "Food", kind: "spending", home_acct: "main", standard: 600, order: 2 },
      { id: "cash", name: "Gifts", kind: "spending", home_acct: "main", standard: 100, order: 3 },
      { id: "rent", name: "Rent", kind: "fund", home_acct: "save", standard: 2000, order: 4 },
      { id: "visa", name: "Visa", kind: "fund", home_acct: "visa", target: 5000, order: 5 },
      { id: "remaining", name: "Remaining", kind: "remaining", home_acct: "main", order: 6 },
    ],
    months: [{ id: J, month: J, status: "open", salary: 5000 }],
    budgets: [], splits: [], moves: [], reserves: [], reserve_moves: [], purchases: [], subs: [], advances: [],
    vshares: [
      { id: "v1", env: "mine", month: J, mode: "from", amount: 800 },
      { id: "v2", env: "food", month: J, mode: "from", amount: 600 },
    ],
    /* the card starts clear; its limit is the available credit */
    payments: [
      { id: "lim", date: "2026-12-24", env: "visa", acct: "visa", amount: -5000, kind: "income", source: "app" },
      /* last month's bill, which the shares pay */
      { id: "old", date: "2026-12-24", env: "visa", acct: "visa", amount: 1400, kind: "adjust", source: "app" },
    ],
  };
  d.envelopes.forEach(function (e) {
    if (e.kind !== "remaining") d.budgets.push({ id: J + "_" + e.id, month: J, env: e.id, amount: e.id === "visa" ? 0 : e.standard });
  });
  /* January's shares were sent to the card on payday */
  d.moves.push({ id: "s1", date: "2026-12-24", from_env: "mine", from_acct: "wallet", to_env: "visa", to_acct: "visa", amount: 800, vshare: "yes" });
  d.moves.push({ id: "s2", date: "2026-12-24", from_env: "food", from_acct: "main", to_env: "visa", to_acct: "visa", amount: 600, vshare: "yes" });
  if (room !== undefined) d.settings.push({ id: "room_" + J, value: String(room) });
  return d;
}
var n = 0;
function charge(d, amount, vis, date) {
  d.payments.push({ id: "p" + ++n, date: date || "2027-01-10", env: "visa", acct: "visa", amount: amount, vis: vis, kind: "spend", source: "sms" });
}
function give(d, env, add, today) {
  var r = C.advanceCheck(d, C.build(d, today || "2026-12-27"), J, env, add);
  if (r.error) return r.error;
  d.advances = d.advances.filter(function (a) { return a.env !== env; });
  if (r.amount > 0) d.advances.push({ id: J + "_" + env, env: env, month: J, amount: r.amount });
  return "";
}
function month(d, date) {
  var b = C.build(d, date);
  return { built: b, mo: b.byMonth[C.monthOf(date)] };
}

/* close January, open February, tick the whole payday */
function february(d, rentTick) {
  d = JSON.parse(JSON.stringify(d));
  d.months[0].status = "closed";
  d.months.push({ id: F, month: F, status: "open", salary: 5000 });
  d.budgets.filter(function (b) { return b.month === J; }).forEach(function (b) { d.budgets.push({ id: F + "_" + b.env, month: F, env: b.env, amount: b.amount }); });
  if (rentTick) d.settings.push({ id: "visa_rent_" + F, value: "yes" });
  return d;
}
function payday(d, rentTick, date) {
  date = date || "2027-01-25";
  var b = C.build(d, date);
  var plan = C.visaPayday(d, b, F, { acct: "main", rentEnv: "rent", rent: rentTick });
  /* as the app does: the paying account is the salary account, so nothing is sent to itself */
  (plan.payAcct === plan.salaryAcct ? [] : C.visaSendMoves(plan, F, "salary")).concat(plan.own.reduce(function (all, o) { return all.concat(C.visaSendMoves(plan, F, o.acct)); }, []))
    .forEach(function (m) { d.moves.push(Object.assign({ date: date }, m)); });
  var rows = C.visaPayMoves(d, C.build(d, date), F, plan);
  rows.forEach(function (m) { d.moves.push(Object.assign({ date: date }, m)); });
  return { plan: plan, rows: rows };
}
function sum(list, test) {
  return list.filter(test).reduce(function (s, x) { return Math.round((s + x.amount) * 100) / 100; }, 0);
}
/* January: part of the allowance taken as cash and a small card charge, then 130 given from the room */
function case130() {
  var d = books(800);
  /* a share of 750 of the 1000, and the 250 left in the account taken out */
  d.vshares[0].amount = 750;
  d.moves.filter(function (m) { return m.id === "s1"; })[0].amount = 750;
  d.payments.filter(function (p) { return p.id === "old"; })[0].amount = 1350;
  d.moves.push({ id: "out", date: "2026-12-26", from_env: "mine", from_acct: "wallet", to_env: "cash", to_acct: "main", amount: 250 });
  charge(d, 22, "mine", "2026-12-26");
  return d;
}

test("130 from the room puts the allowance back, on the card only", function () {
  var d = case130();
  var before = month(d, "2026-12-27");
  near(C.leftOf(before.mo.env.mine), 728);
  assert.strictEqual(give(d, "mine", 130), "");
  var after = month(d, "2026-12-27");
  near(C.leftOf(after.mo.env.mine), 858);
  near(after.mo.env.mine.visa.left, 858);
  near(after.mo.env.mine.visa.cash, 0);
  near(after.mo.env.mine.visa.cash, before.mo.env.mine.visa.cash, "cash untouched");
  near(after.mo.totals.gap, 0);
  near(after.mo.env.remaining.left, before.mo.env.remaining.left);
  near(C.visaOwed(after.built, J), C.visaOwed(before.built, J));
  near(C.room(d, after.built, J).left, 670);
});

test("room not set is null, never 0, and nothing can be given", function () {
  var d = books();
  assert.strictEqual(C.room(d, C.build(d, "2026-12-27"), J).left, null);
  assert.ok(/not set/.test(give(d, "mine", 10)));
});

test("a charge not from an envelope reduces the room and next payday covers it", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 300, "no");
  var m = month(d, "2027-01-20");
  var r = C.room(d, m.built, J);
  assert.deepStrictEqual([r.typed, r.given, r.outside, r.left], [800, 200, 300, 300]);
  var a = C.visaAhead(d, m.built, J);
  near(a.cover, 0);
  near(a.next, 300);
  near(a.room, 300);
});

test("with no room typed, a charge outside the envelopes is still to cover, as before", function () {
  var d = books();
  charge(d, 300, "no");
  var m = month(d, "2027-01-20");
  near(C.visaAhead(d, m.built, J).cover, 300);
});

test("blocks: more than the room, more than the card's credit, spent room, closed month", function () {
  var d = books(800);
  assert.ok(/Only 800/.test(give(d, "mine", 801)));
  var tight = books(9000);
  assert.ok(/card has only 5,000/.test(give(tight, "mine", 5001)));
  give(d, "mine", 200);
  charge(d, 950, "mine");
  assert.ok(/150\.00 of it is already spent/.test(give(d, "mine", -200, "2027-01-20")));
  assert.strictEqual(give(d, "mine", -50, "2027-01-20"), "");
  near(d.advances[0].amount, 150);
  assert.ok(/closed/.test(C.advanceCheck(february(d), C.build(february(d), "2027-01-25"), J, "mine", 10).error));
});

test("room never makes a cash minus look covered", function () {
  var d = books(800);
  d.payments.push({ id: "c", date: "2026-12-26", env: "cash", acct: "main", amount: 275, kind: "spend", source: "app" });
  function short(x) {
    var m = month(x, "2026-12-27");
    return C.outlook(x, m.built, J, "2026-12-27").short.map(function (s) { return [s.env, s.amount]; });
  }
  assert.deepStrictEqual(short(d), [["cash", 175]]);
  give(d, "cash", 175);
  assert.deepStrictEqual(short(d), [["cash", 175]], "unused room is card only");
});

test("an envelope the room covers is not short", function () {
  var d = books(800);
  charge(d, 1100, "mine");
  var m = month(d, "2027-01-22");
  assert.deepStrictEqual(C.outlook(d, m.built, J, "2027-01-22").short.map(function (s) { return [s.env, s.amount]; }), [["mine", 100]]);
  give(d, "mine", 100, "2027-01-22");
  m = month(d, "2027-01-22");
  assert.deepStrictEqual(C.outlook(d, m.built, J, "2027-01-22").short, []);
});

test("unused room is never offered by Tidy up as cash", function () {
  var d = books(800);
  var spare = C.sweepPlan(month(d, "2027-01-22").built, J, "2027-01-22", d).spare;
  give(d, "mine", 300, "2027-01-22");
  assert.ok(spare.length, "something was spare");
  assert.deepStrictEqual(C.sweepPlan(month(d, "2027-01-22").built, J, "2027-01-22", d).spare, spare);
});

[["unused", 0, 0], ["partly used", 900, 100], ["used exactly", 1000, 200], ["over by 50", 1050, 200]].forEach(function (c) {
  test("February payday, " + c[0] + ": the used part comes from rent, the share stays, the books agree", function () {
    var d = books(800);
    give(d, "mine", 200);
    if (c[1]) charge(d, c[1], "mine");
    charge(d, 600, "food");
    near(month(d, "2027-01-22").mo.totals.gap, 0);
    var f = february(d, true);
    var p = payday(f, true);
    var m = month(f, "2027-01-25");
    near(m.mo.env.mine.visa.share, 800);
    near(m.mo.env.mine.visa.carry, c[1] ? 0 : 800, "unused room never carries; an overspend is repaid on payday");
    near(sum(p.plan.items, function (x) { return x.kind === "room"; }), c[2]);
    near(sum(p.plan.items, function (x) { return x.kind === "rent"; }), 2000 - c[2]);
    near(sum(p.plan.items, function (x) { return x.env === "mine"; }), 800 + Math.max(0, c[1] - 1000), "only the part past share and room comes from the new share");
    near(sum(p.rows, function (x) { return x.vshare === "room" && x.from_env === "rent"; }), c[2]);
    near(C.roomOwing(f, m.built, F), 0);
    near(m.mo.totals.gap, 0);
    assert.strictEqual(C.visaPayMoves(f, m.built, F, p.plan).length, 0, "once only");
    if (c[1]) near(C.visaOwed(m.built, F), 0);
  });
});

test("two advances at once, and one removed", function () {
  var d = books(800);
  give(d, "mine", 200);
  give(d, "food", 100);
  charge(d, 1000, "mine");
  charge(d, 700, "food");
  var m = month(d, "2027-01-22");
  near(C.room(d, m.built, J).given, 300);
  near(C.room(d, m.built, J).due, 300);
  var f = february(d, true);
  near(sum(payday(f, true).plan.items, function (x) { return x.kind === "room"; }), 300);
  near(month(f, "2027-01-25").mo.totals.gap, 0);
  var e = books(800);
  give(e, "mine", 200);
  give(e, "mine", -200);
  near(C.room(e, C.build(e, "2026-12-27"), J).left, 800);
});

test("rent not ticked: the used part still comes from rent, the rest of rent stays", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 1000, "mine");
  var f = february(d, false);
  var p = payday(f, false);
  near(p.plan.room, 200);
  near(p.plan.roomRent, 200);
  near(sum(p.plan.items, function (x) { return x.env === "rent"; }), 200);
  near(month(f, "2027-01-25").mo.totals.gap, 0);
});

test("more than the rent share: the rest comes from Remaining", function () {
  var d = books(2500);
  charge(d, 2300, "no");
  var f = february(d, true);
  var p = payday(f, true);
  near(sum(p.plan.items, function (x) { return x.env === "rent"; }), 2000);
  near(sum(p.plan.items, function (x) { return x.env === "remaining"; }), 300);
  near(month(f, "2027-01-25").mo.totals.gap, 0);
});

test("the longer way: the Visa list has the room as its own row", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 1000, "mine");
  var f = february(d, false);
  var v = C.visaList(f, C.build(f, "2027-01-25"), F);
  var row = v.rows.filter(function (r) { return r.room; });
  assert.strictEqual(row.length, 1);
  assert.deepStrictEqual(row[0].from, [{ env: "rent", acct: "save", amount: 200 }]);
});

test("old data without the table works", function () {
  var d = books(800);
  delete d.advances;
  var m = month(d, "2026-12-27");
  near(C.leftOf(m.mo.env.mine), 1000);
  assert.strictEqual(C.room(d, m.built, J).given, 0);
});

test("a shop whose name starts with apple is a shop; Apple Pay is not one", function () {
  function shop(line) {
    var p = Sms.read("شراء\nبطاقة:1234;مدى\nمبلغ:SAR 20\n" + line + "\nفي:26-12-27 10:00", "", "2026-12-27");
    return p && p.merchant;
  }
  assert.strictEqual(shop("لدى:Applebees"), "Applebees");
  assert.strictEqual(shop("لدى:Apple.com"), "Apple.com");
  assert.notStrictEqual(shop("من:Apple Pay"), "Apple Pay");
  assert.notStrictEqual(shop("من:ApplePay"), "ApplePay");
  assert.notStrictEqual(shop("من:ابل باي"), "ابل باي");
});

/* apply a Visa list as ticks, then nothing may be below zero unless the row says so */
function tickList(d, date) {
  var v = C.visaList(d, C.build(d, date), F);
  var short = 0;
  v.rows.forEach(function (r, i) {
    short += r.short || 0;
    r.from.forEach(function (f, k) {
      d.moves.push({ id: "tick" + date + i + k, date: date, from_env: f.env || r.env, from_acct: f.acct, to_env: "visa", to_acct: "visa", amount: f.amount, vshare: r.room ? "room" : "yes" });
    });
  });
  return { list: v, short: short, mo: C.build(d, date).byMonth[F] };
}

/* January's rent left the savings account, so February holds one rent share only */
function paidRent(d) {
  d.payments.push({ id: "rent1", date: "2027-01-02", env: "rent", acct: "save", amount: 2000, kind: "spend", source: "app" });
}

test("a late January charge after payday is not taken from a Rent account already sent to the card", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 850, "mine");
  charge(d, 3000, "no");
  paidRent(d);
  var f = february(d, true);
  payday(f, true);
  near(C.build(f, "2027-01-26").byMonth[F].env.rent.left, 0);
  charge(f, 100, "mine", "2027-01-24");
  var t = tickList(f, "2027-01-27");
  var row = t.list.rows.filter(function (r) { return r.room; })[0];
  assert.ok(row, "the room row is there");
  row.from.forEach(function (x) { assert.strictEqual(x.env, "remaining", JSON.stringify(row.from)); });
  assert.ok(t.mo.env.rent.left >= -0.005, "rent " + t.mo.env.rent.left);
  assert.ok(t.mo.acct.save.left >= -0.005, "savings " + t.mo.acct.save.left);
});

test("a January charge sorted after the card is paid: the same", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 750, "mine");
  charge(d, 100, "", "2027-01-20");
  charge(d, 3000, "no");
  paidRent(d);
  var f = february(d, true);
  payday(f, true);
  f.payments.filter(function (p) { return p.vis === ""; })[0].vis = "mine";
  var t = tickList(f, "2027-01-27");
  assert.ok(t.mo.env.rent.left >= -0.005, "rent " + t.mo.env.rent.left);
  t.list.rows.filter(function (r) { return r.room; }).forEach(function (r) {
    r.from.forEach(function (x) { assert.ok(t.mo.acct[x.acct].left >= -0.005 || r.short > 0, x.acct + " " + t.mo.acct[x.acct].left); });
  });
});

test("what Remaining does not hold is said on the row", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 850, "mine");
  charge(d, 3000, "no");
  paidRent(d);
  var f = february(d, true);
  payday(f, true);
  var left = C.build(f, "2027-01-26").byMonth[F].env.remaining.left;
  f.payments.push({ id: "drain", date: "2027-01-26", env: "remaining", acct: "main", amount: left, kind: "spend", source: "app" });
  charge(f, 100, "mine", "2027-01-24");
  var row = C.visaList(f, C.build(f, "2027-01-27"), F).rows.filter(function (r) { return r.room; })[0];
  assert.ok(row.amount > 0 && Math.abs(Number(row.short) - row.amount) < 0.005, "short " + row.short + " of " + row.amount);
});

test("used room not paid in February stays owed in March", function () {
  var d = books(800);
  give(d, "mine", 200);
  charge(d, 900, "mine");
  var f = february(d, false);
  near(C.roomOwing(f, C.build(f, "2027-02-20"), F), 100);
  f.months[1].status = "closed";
  f.months.push({ id: "2027-03", month: "2027-03", status: "open", salary: 5000 });
  near(C.roomOwing(f, C.build(f, "2027-02-26"), "2027-03"), 100);
  f.moves.push({ id: "r", date: "2027-02-26", from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: 100, vshare: "room" });
  near(C.roomOwing(f, C.build(f, "2027-02-27"), "2027-03"), 0);
});

test("gifts from two phones add up; a take-back is its own row", function () {
  var d = books(800);
  d.advances.push({ id: "a", env: "mine", month: J, amount: 200 }, { id: "b", env: "mine", month: J, amount: "100.00" }, { id: "c", env: "mine", month: J, amount: -50 });
  near(C.advanceOf(d, J, "mine"), 250);
});

test("payday morning: what Month says is not covered is what step 4 says the card still needs", function () {
  var d = books(800);
  d.payments.filter(function (p) { return p.id === "old"; })[0].amount = 6000;
  var f = february(d, true);
  f.months[0].status = "closed";
  var b = C.build(f, "2027-01-25");
  var plan = C.visaPayday(f, b, F, { acct: "main", rentEnv: "rent", rent: true });
  var line = plan.items.reduce(function (s, x) { return x.kind === "visa" ? s + x.amount : s; }, 0);
  var step4 = Math.max(0, Math.round((C.visaOwed(b, F) + line - plan.total) * 100) / 100);
  assert.ok(plan.total > 0 && step4 > 0, "a real gap to compare: " + step4);
  f.settings.push({ id: "visa_pay_acct", value: "main" });
  near(C.outlook(f, C.build(f, "2027-01-25"), F, "2027-01-25").card.uncovered, step4);
});

T.run("room.test.js");
