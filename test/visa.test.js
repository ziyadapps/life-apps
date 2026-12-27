"use strict";
/* Visa shares: worked examples for January and February 2027, on made-up books. */
var T = require("./harness.js");
var test = T.test, assert = T.assert, near = T.near;
var C = require("../budget/calc.js");
var Sms = require("../budget/sms.js");

/* cycles: January 2027 starts 24 Dec (the 25th is a Friday), February starts 25 Jan */
function books() {
  var d = {
    settings: [{ id: "start_month", value: "2026-12" }],
    accounts: [
      { id: "main", name: "Main", order: 1, type: "bank" },
      { id: "wallet", name: "Wallet", order: 2, type: "bank" },
      { id: "second", name: "Second", order: 3, type: "bank" },
      { id: "digital", name: "Digital", order: 4, type: "bank" },
      { id: "save", name: "Savings", order: 5, type: "savings" },
      { id: "visa", name: "Visa", order: 6, type: "bank", sms: "9999" },
    ],
    envelopes: [
      { id: "mine", name: "My Allowance", kind: "spending", home_acct: "wallet", standard: 900, daily_cap: 24, order: 1 },
      { id: "baby", name: "Child", kind: "spending", home_acct: "main", standard: 450, order: 2 },
      { id: "dining", name: "Eating Out", kind: "spending", home_acct: "main", standard: 600, order: 3 },
      { id: "subs", name: "Subscriptions", kind: "spending", home_acct: "digital", standard: 60, posts: "self", order: 4 },
      { id: "phone", name: "Phone", kind: "bill", home_acct: "main", due_day: 28, standard: 180, posts: "self", order: 5 },
      { id: "rent", name: "Rent", kind: "fund", home_acct: "save", standard: 2400, order: 6 },
      { id: "visa", name: "Visa", kind: "fund", home_acct: "visa", target: 6600, order: 7 },
      { id: "remaining", name: "Remaining", kind: "remaining", home_acct: "main", order: 9 },
    ],
    splits: [{ id: "s1", env: "mine", acct: "second", amount: 120 }],
    months: [], budgets: [], moves: [], reserves: [], reserve_moves: [], subs: [], purchases: [], vshares: [],
    payments: [
      /* the limit, and an amount already owed from December */
      { id: "lim", date: "2026-11-26", env: "visa", amount: -6600, kind: "income", source: "app" },
      { id: "old", date: "2026-12-10", env: "visa", acct: "visa", amount: 1200, kind: "spend" },
    ],
  };
  open(d, "2027-01");
  return d;
}
function open(d, m) {
  d.months.push({ id: m, month: m, status: "open", salary: 6000 });
  d.envelopes.forEach(function (e) {
    if (e.kind !== "remaining") d.budgets.push({ month: m, env: e.id, amount: e.id === "visa" ? 0 : e.standard });
  });
}
function share(d, env, amount, month, mode) {
  mode = mode || "from";
  var id = (mode === "from" ? "from_" : "") + month + "_" + env;
  d.vshares = d.vshares.filter(function (r) { return r.id !== id; });
  d.vshares.push({ id: id, env: env, month: month, mode: mode, amount: amount === "all" ? 0 : amount, all: amount === "all" ? "yes" : "" });
}
var n = 0;
function charge(d, date, amount, vis, extra) {
  d.payments.push(Object.assign({ id: "c" + ++n, date: date, env: "visa", acct: "visa", amount: amount, kind: amount < 0 ? "income" : "spend", source: "sms", vis: vis || "" }, extra || {}));
  return d.payments[d.payments.length - 1];
}
/* tick every row of the payday list */
function payday(d, month, date) {
  var v = C.visaList(d, C.build(d, date), month);
  v.rows.forEach(function (r) {
    r.from.forEach(function (f) {
      d.moves.push({ id: "vs" + ++n, date: date, from_env: r.env, from_acct: f.acct, to_env: "visa", to_acct: "visa", amount: f.amount, vshare: "yes" });
    });
  });
  return v;
}
function env(d, date, id, month) {
  return C.build(d, date).byMonth[month || C.monthOf(date)].env[id];
}
function figures(o, visa, cash, msg) {
  near(o.visa.left, visa, msg + " left on the Visa");
  near(o.visa.cash, cash, msg + " left in the account");
}

test("payday January: each shared envelope shows its Visa and account parts; the move pays December's bill", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  share(d, "baby", 138.44, "2027-01");
  figures(env(d, "2026-12-24", "mine"), 780, 120, "Mine before moving");
  var v = payday(d, "2027-01", "2026-12-24");
  near(v.owed, 1200);
  near(v.total, 918.44);
  near(v.beyond, 281.56, "December's bill is bigger than the shares");
  assert.deepStrictEqual(v.rows[0].from, [{ acct: "wallet", amount: 780 }]);
  figures(env(d, "2026-12-24", "mine"), 780, 120, "Mine");
  figures(env(d, "2026-12-24", "baby"), 138.44, 311.56, "Child");
  var b = C.build(d, "2026-12-24");
  near(b.byMonth["2027-01"].totals.gap, 0, "books balance");
  near(C.visaOwed(b, "2027-01"), 281.56);
});

test("the card owes less than the shares: only what is owed moves, the rest stays in its account", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  share(d, "dining", "all", "2027-01");
  var v = payday(d, "2027-01", "2026-12-24");
  near(v.total, 1200);
  near(v.stays, 180);
  near(v.rows[1].amount, 420);
  figures(env(d, "2026-12-24", "dining"), 600, 0, "Dining, the rest reserved in the account");
  near(env(d, "2026-12-24", "dining").visa.held, 180);
});

test("sorting, extras and the card total: unsorted charges count in what the card owes", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  var c = charge(d, "2026-12-27", 48);
  var b = C.build(d, "2026-12-27");
  near(C.visaOwed(b, "2027-01"), 1200 - 780 + 48);
  assert.strictEqual(b.unsorted.length, 1);
  c.vis = "mine";
  b = C.build(d, "2026-12-27");
  near(C.visaOwed(b, "2027-01"), 468, "sorting does not move money");
  assert.strictEqual(b.unsorted.length, 0);
  figures(b.byMonth["2027-01"].env.mine, 732, 120, "Mine");
  near(C.leftOf(b.byMonth["2027-01"].env.mine), 852);
  near(C.spentOf(b.byMonth["2027-01"].env.mine), 48);
  near(b.spentBy.env.mine["2026-12-27"], 48, "the daily allowance sees it");
  /* rent share to the card on payday: extra money, never left on the Visa */
  d.moves.push({ id: "rentx", date: "2026-12-27", from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: 420 });
  b = C.build(d, "2026-12-27");
  near(C.visaOwed(b, "2027-01"), 48);
  assert.strictEqual(b.byMonth["2027-01"].env.rent.visa, undefined);
  figures(b.byMonth["2027-01"].env.mine, 732, 120, "Mine after the extra");
  near(b.byMonth["2027-01"].totals.gap, 0);
});

test("move to another envelope, split across two, not from an envelope", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  var c = charge(d, "2026-12-28", 60, "mine");
  c.vis = "dining";
  near(env(d, "2026-12-28", "mine").visa.left, 780);
  near(env(d, "2026-12-28", "dining").visa.left, -60);
  c.vis = "mine:18|baby:42";
  near(env(d, "2026-12-28", "mine").visa.left, 762);
  near(env(d, "2026-12-28", "baby").visa.left, -42);
  c.vis = "mine:18";
  assert.strictEqual(C.build(d, "2026-12-28").unsorted[0].amount, 42);
  var f = charge(d, "2026-12-29", 300, "no");
  var b = C.build(d, "2026-12-29");
  near(C.visaOwed(b, "2027-01"), 420 + 60 + 300);
  assert.ok(!b.unsorted.some(function (u) { return u.payment === f; }));
});

test("refund: goes to Not sorted, then gives the envelope its room back", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  charge(d, "2026-12-27", 120, "mine");
  var r = charge(d, "2026-12-30", -30);
  assert.strictEqual(C.build(d, "2026-12-30").unsorted[0].amount, -30);
  r.vis = "mine";
  near(env(d, "2026-12-30", "mine").visa.left, 690);
  near(C.visaOwed(C.build(d, "2026-12-30"), "2027-01"), 420 + 90);
});

test("share raised mid cycle: move that much more; lowered: keep it back, and the account shows real cash only", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  share(d, "mine", 840, "2027-01", "month");
  var o = env(d, "2026-12-28", "mine");
  figures(o, 840, 60, "raised");
  near(o.visa.held, 60);
  near(C.visaList(d, C.build(d, "2026-12-28"), "2027-01").total, 60);
  share(d, "mine", 720, "2027-01", "month");
  o = env(d, "2026-12-28", "mine");
  figures(o, 720, 120, "lowered: the wallet holds 200, not 300");
  near(o.visa.early, 60);
  near(C.leftOf(o), 900);
});

test("February after underspending: unspent share carries on the Visa and its money is reserved", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  d.moves.push({ id: "clear", date: "2026-12-24", from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: 420 });
  charge(d, "2027-01-05", 720, "mine");
  open(d, "2027-02");
  var v = payday(d, "2027-02", "2027-01-25");
  near(v.owed, 720, "this cycle's share pays last cycle's charges");
  near(v.total, 720);
  near(v.stays, 60);
  var o = env(d, "2027-01-25", "mine");
  figures(o, 840, 240, "February");
  near(o.visa.held, 60);
  near(o.visa.carry, 60);
  near(C.leftOf(o), 1080);
});

test("February after overspending: the extra comes from the envelope's cash, the card is paid in full", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  d.moves.push({ id: "clear", date: "2026-12-24", from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: 420 });
  charge(d, "2027-01-05", 828, "mine");
  near(env(d, "2027-01-05", "mine").visa.left, -48);
  open(d, "2027-02");
  var v = payday(d, "2027-02", "2027-01-25");
  near(v.total, 828);
  near(v.rows[0].over, 48);
  var o = env(d, "2027-01-25", "mine");
  /* January left its cash part; February adds a budget and sends the share plus the overspend */
  figures(o, 780, 192, "February");
  near(C.visaOwed(C.build(d, "2027-01-25"), "2027-02"), 0);
});

test("an envelope with no share that was charged pays it on payday", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  charge(d, "2027-01-05", 54, "dining");
  open(d, "2027-02");
  var v = C.visaList(d, C.build(d, "2027-01-25"), "2027-02");
  near(v.rows.filter(function (r) { return r.env === "dining"; })[0].amount, 54);
});

test("closing day: a charge after the payment, on or before the 25th, is shown with its due date", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  charge(d, "2026-12-25", 36, "mine");
  charge(d, "2026-12-26", 24, "mine");
  var c = C.visaClosing(d, C.build(d, "2026-12-27"), "2027-01");
  /* 420 of December's bill is still unpaid, plus the 36 of the 25th; the 26th is on the next statement */
  assert.deepStrictEqual(c, { amount: 456, cut: "2026-12-25", due: "2027-01-25", after: false });
  extra(d, "2026-12-27", 420);
  assert.deepStrictEqual(C.visaClosing(d, C.build(d, "2026-12-27"), "2027-01"), { amount: 36, cut: "2026-12-25", due: "2027-01-25", after: true });
});

test("this cycle only does not leak; from now on does not rewrite earlier cycles; never above the budget", function () {
  var d = books();
  share(d, "mine", 600, "2027-01");
  share(d, "mine", 780, "2027-01", "month");
  near(C.shareOf(d, "2027-01", "mine", 900), 780);
  near(C.shareOf(d, "2027-02", "mine", 900), 600);
  share(d, "mine", 300, "2027-02");
  near(C.shareOf(d, "2027-01", "mine", 900), 780);
  near(C.shareOf(d, "2027-03", "mine", 900), 300);
  share(d, "mine", 5999.40, "2027-03");
  near(C.shareOf(d, "2027-03", "mine", 900), 900);
  share(d, "mine", "all", "2027-04");
  near(C.shareOf(d, "2027-04", "mine", 740.40), 740.40);
  near(C.shareOf(d, "2026-12", "mine", 900), 0);
});

test("share stopped: money already on the card stays spendable there, money never sent goes back to the account", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  charge(d, "2027-01-05", 600, "mine");
  open(d, "2027-02");
  share(d, "mine", 0, "2027-02");
  var o = env(d, "2027-01-25", "mine");
  figures(o, 180, 1020, "already sent");
  near(C.leftOf(o), 1200);
  /* never ticked: all of it is cash again */
  d.moves = [];
  o = env(d, "2027-01-25", "mine");
  figures(o, 0, 1200, "never sent: what was charged is still reserved for what was charged");
  near(o.visa.held, 600);
  near(C.leftOf(o), 1200);
});

test("bills and subscriptions post on the card only when the share covers them, and never twice", function () {
  var d = books();
  d.subs = [{ id: "m1", env: "subs", name: "Music", amount: 15, day: 28, every: "month", merchant: "Spotify" }];
  function posts() { return C.duePosts(d, "2026-12-29", function (id) { return d.payments.filter(function (p) { return p.id === id; })[0]; }); }
  var before = posts();
  assert.deepStrictEqual(before.map(function (p) { return p.acct; }), ["digital", "main"]);
  share(d, "subs", "all", "2027-01");
  share(d, "phone", 60, "2027-01");
  assert.deepStrictEqual(posts().map(function (p) { return p.acct; }), ["visa", "main"], "a part share of the bill is not enough");
  share(d, "phone", "all", "2027-01");
  assert.deepStrictEqual(posts().map(function (p) { return p.acct; }), ["visa", "visa"]);
  d.payments = d.payments.concat(posts());
  var b = C.build(d, "2026-12-29");
  near(C.visaOwed(b, "2027-01"), 1395);
  near(b.byMonth["2027-01"].env.subs.visa.left, 45);
  near(b.byMonth["2027-01"].env.phone.visa.left, 0);
  near(b.byMonth["2027-01"].totals.gap, 0);
  assert.strictEqual(posts().length, 0);
  /* a charge sorted to the bill counts as the bill */
  d.payments = d.payments.filter(function (p) { return p.id !== "bill-2027-01-phone"; });
  charge(d, "2026-12-28", 192, "phone");
  assert.strictEqual(posts().length, 0);
});

test("an unspent Visa share is not swept as cash, and card charges are not counted twice next month", function () {
  var d = books();
  d.accounts[5].type = "credit";
  d.accounts[5].limit = 6600;
  share(d, "mine", "all", "2027-01");
  payday(d, "2027-01", "2026-12-24");
  var b = C.build(d, "2027-01-22");
  var sw = C.sweepPlan(b, "2027-01", "2027-01-22");
  assert.ok(!sw.spare.some(function (x) { return x.env === "mine"; }), JSON.stringify(sw.spare));
  charge(d, "2027-01-02", 60, "mine");
  b = C.build(d, "2027-01-22");
  var open1 = C.cardOwed(b, "2027-01", "2027-01-22")[0].open;
  /* the 300 left of December is all nothing covers: the sorted 60 is its envelope's */
  near(C.nextMonthStart(b, "2027-01", "2027-01-22", d).card, 300);
  near(open1, 60);
});

test("no share set: January behaves exactly as before", function () {
  var d = books();
  charge(d, "2026-12-27", 48, "", { env: "visa" });
  charge(d, "2026-12-28", 30, "", { env: "mine" });
  d.moves.push({ id: "m", date: "2026-12-27", from_env: "mine", from_acct: "wallet", to_env: "visa", to_acct: "visa", amount: 10 });
  var b = C.build(d, "2026-12-29");
  near(b.byMonth["2027-01"].env.mine.left, 860);
  assert.strictEqual(b.byMonth["2027-01"].env.mine.visa, undefined);
  assert.strictEqual(b.unsorted.length, 0);
});

/* ---- bank messages ------------------------------------------------ */

function ctx(d, more) {
  return Object.assign({ accounts: d.accounts, envs: d.envelopes, payments: d.payments, subs: d.subs, card: "visa", cardEnv: "visa", visaFrom: C.VISA_FROM, visaOn: function (m) { return C.visaOn(d, m); }, memory: {}, ignore: [], others: [], trips: [] }, more || {});
}
function buy(amount, merchant, date, type, card) {
  return { type: type || "purchase", amount: amount, date: date, merchant: merchant, from: [card || "9999"], to: [], bank: "rajhi" };
}

test("a remembered shop never places a Visa charge once shares run", function () {
  var d = books();
  var mem = {};
  mem[Sms.memoryKey("merchant", "visa", "Keeta")] = "dining";
  var r = Sms.decide({ id: "a" }, buy(24, "Keeta", "2026-12-27"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "visa", "no share yet: still not by its shop");
  share(d, "mine", 60, "2027-01");
  r = Sms.decide({ id: "a" }, buy(24, "Keeta", "2026-12-27"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "visa");
  r = Sms.decide({ id: "a" }, buy(24, "Keeta", "2026-12-20"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "dining", "December: as today");
});

test("a subscription paid from another card than usual asks; one set to the Visa matches it", function () {
  var d = books();
  d.subs = [{ id: "m1", env: "subs", name: "Music", amount: 15, day: 28, every: "month", merchant: "Spotify" }];
  share(d, "mine", 60, "2027-01");
  d.payments.push({ id: "sub-2027-01-m1", date: "2026-12-28", env: "subs", acct: "digital", amount: 15, source: "auto", sub: "m1" });
  var r = Sms.decide({ id: "a" }, buy(15, "Spotify", "2026-12-28"), ctx(d));
  assert.strictEqual(r.status, "post");
  assert.strictEqual(r.payment.env, "visa", "Not sorted, where he says what it was");
  d.payments[d.payments.length - 1].acct = "visa";
  r = Sms.decide({ id: "a" }, buy(15, "Spotify", "2026-12-28"), ctx(d));
  assert.strictEqual(r.status, "update");
  assert.strictEqual(r.ref, "sub-2027-01-m1");
});

test("a fill-up or a Household trip paid by Visa is one payment on the card", function () {
  var d = books();
  share(d, "mine", 60, "2027-01");
  d.payments.push({ id: "car1", date: "2026-12-27", env: "mine", acct: "wallet", amount: 42, source: "car" });
  var r = Sms.decide({ id: "a" }, buy(42, "Station", "2026-12-27"), ctx(d));
  assert.deepStrictEqual([r.status, r.ref, r.fix], ["match", "car1", { acct: "visa" }]);
  var trip = { id: "t1", status: "done", total: 33, date: "2026-12-27", env: "dining", budget: "posted", budget_ref: "trip-t1" };
  r = Sms.decide({ id: "b" }, buy(33, "Panda", "2026-12-27"), ctx(d, { trips: [trip] }));
  assert.deepStrictEqual([r.status, r.ref, r.fix], ["match", "trip-t1", { acct: "visa" }]);
});

/* fix round 1 */
function extra(d, date, amount) {
  d.moves.push({ id: "x" + ++n, date: date, from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: amount });
}
/* January paid in full on payday: shares ticked and December's bill topped up */
function paidJanuary() {
  var d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  extra(d, "2026-12-24", 420);
  return d;
}
function ahead(d, date) {
  var b = C.build(d, date), m = C.monthOf(date);
  return C.visaAhead(d, b, m);
}

test("fix 2: after the bill is paid a charge inside its share asks for nothing; the next payday covers it", function () {
  var d = paidJanuary();
  charge(d, "2026-12-28", 120, "mine");
  var a = ahead(d, "2026-12-28");
  near(a.cover, 0, "nothing to add now");
  near(a.next, 120, "next payday covers it");
  charge(d, "2026-12-29", 30, "no");
  near(ahead(d, "2026-12-29").cover, 30, "outside the envelopes");
  charge(d, "2026-12-30", 700, "mine");
  near(ahead(d, "2026-12-30").cover, 70, "over the share, plus outside");
  extra(d, "2026-12-30", 70);
  near(ahead(d, "2026-12-30").cover, 0, "added as extra: not asked twice");
});

test("fix 3: the closing statement shows what is still unpaid, however it was paid, and never comes back", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  /* part payment made after the closing day, no payday move before it */
  extra(d, "2026-12-26", 500);
  var c = C.visaClosing(d, C.build(d, "2026-12-27"), "2027-01");
  assert.ok(c, "notice after a part payment on the 26th");
  near(c.amount, 700);
  assert.strictEqual(c.due, "2027-01-25");
  assert.strictEqual(c.after, false, "old bill, not charges after a payment");
  /* more of the old bill unpaid than what was charged after paying */
  d = books();
  share(d, "mine", 780, "2027-01");
  payday(d, "2027-01", "2026-12-24");
  charge(d, "2026-12-25", 36, "mine");
  charge(d, "2026-12-26", 24, "mine");
  near(C.visaClosing(d, C.build(d, "2026-12-27"), "2027-01").amount, 1200 - 780 + 36, "old and new, not the next statement's");
  extra(d, "2026-12-27", 1200 - 780 + 36);
  assert.strictEqual(C.visaClosing(d, C.build(d, "2026-12-27"), "2027-01"), null, "paid");
  charge(d, "2027-01-07", 500, "mine");
  assert.strictEqual(C.visaClosing(d, C.build(d, "2027-01-08"), "2027-01"), null, "stays gone");
});

test("fix 7: a bill paid by Visa without a share keeps its money for the card, not spare, not taken twice", function () {
  var d = paidJanuary();
  var base = env(d, "2027-01-20", "remaining").left;
  charge(d, "2026-12-28", 150, "phone");
  var o = env(d, "2027-01-20", "phone");
  figures(o, 0, 30, "Phone in January");
  assert.strictEqual(C.visaList(d, C.build(d, "2027-01-20"), "2027-01").total, 0, "not asked for mid cycle");
  near(ahead(d, "2027-01-20").next, 150);
  open(d, "2027-02");
  var b = C.build(d, "2027-01-25");
  near(b.byMonth["2027-02"].env.remaining.left - b.byMonth["2027-02"].env.remaining.budget, base + 30, "only the unspent 30 goes to Remaining");
  var v = C.visaList(d, b, "2027-02");
  near(v.rows.filter(function (r) { return r.env === "phone"; })[0].amount, 150, "on the next payday list");
  payday(d, "2027-02", "2027-01-25");
  o = env(d, "2027-01-25", "phone");
  near(C.leftOf(o), 180, "February's budget is whole");
  near(C.build(d, "2027-01-25").byMonth["2027-02"].totals.gap, 0);
});

test("fix 10: from January a card charge is never placed by its shop, even before the first share", function () {
  var d = books();
  d.subs = [{ id: "m1", env: "subs", name: "Music", amount: 15, day: 28, every: "month", merchant: "Spotify" }];
  var mem = {};
  mem[Sms.memoryKey("merchant", "visa", "Keeta")] = "dining";
  mem[Sms.memoryKey("biller", "", "Telco")] = "phone";
  var r = Sms.decide({ id: "a" }, buy(48, "Keeta", "2026-12-28"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "visa");
  r = Sms.decide({ id: "b" }, buy(240, "Spotify", "2026-12-28"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "visa", "same shop, another price");
  d.subs[0].acct = "visa";
  r = Sms.decide({ id: "c" }, buy(15, "Spotify", "2026-12-28"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "subs", "the listed subscription is still placed");
  var bill = buy(150, "", "2026-12-28", "bill");
  bill.biller = "Telco";
  r = Sms.decide({ id: "d" }, bill, ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "visa", "a bill message is not placed either");
  r = Sms.decide({ id: "e" }, buy(48, "Keeta", "2026-12-20"), ctx(d, { memory: mem }));
  assert.strictEqual(r.payment.env, "dining", "December as before");
});

test("fix 16: what was not sent last month is sent first and named", function () {
  var d = books();
  share(d, "mine", 780, "2027-01");
  share(d, "dining", "all", "2027-01");
  payday(d, "2027-01", "2026-12-24"); /* the card owes 1200: 180 of Eating Out stays */
  charge(d, "2027-01-05", 300, "mine");
  open(d, "2027-02");
  var v = C.visaList(d, C.build(d, "2027-01-25"), "2027-02");
  var dining = v.rows.filter(function (r) { return r.env === "dining"; })[0];
  near(dining.unsent, 180);
  near(dining.amount, 180, "the 180 first");
  near(v.total, 300);
  near(v.rows.reduce(function (s, r) { return s + r.unsent; }, 0), 180);
});

/* item 22: the shorter payday */
function shortBooks(extraBudget) {
  var d = books();
  d.settings.push({ id: "salary_acct", value: "main" });
  if (extraBudget) d.budgets.filter(function (b) { return b.env === "visa" && b.month === "2027-01"; })[0].amount = extraBudget;
  share(d, "mine", 780, "2027-01");
  share(d, "dining", 300, "2027-01");
  share(d, "subs", 45, "2027-01");
  return d;
}
var PAY = { acct: "second", rentEnv: "rent", rent: true };
function plan(d, opt, date, month) {
  date = date || "2026-12-24";
  return C.visaPayday(d, C.build(d, date), month || "2027-01", opt || PAY);
}
function record(d, rows, date) {
  rows.forEach(function (r) {
    var row = Object.assign({ date: date || "2026-12-24" }, r);
    d.moves = d.moves.filter(function (m) { return m.id !== row.id; });
    d.moves.push(row);
  });
}
function snapshot(d, date) {
  var b = C.build(d, date || "2026-12-24");
  var m = b.byMonth[C.monthOf(date || "2026-12-24")];
  var out = { env: {}, acct: {}, owed: C.visaOwed(b, m.month), gap: m.totals.gap };
  Object.keys(m.env).forEach(function (id) { var o = m.env[id]; out.env[id] = [o.left, C.leftOf(o), o.visa ? o.visa.left : null, o.visa ? o.visa.cash : null]; });
  Object.keys(m.acct).forEach(function (id) { out.acct[id] = m.acct[id].left; });
  return out;
}
function noNegative(s, msg) {
  Object.keys(s.acct).forEach(function (id) { assert.ok(s.acct[id] > -0.005, msg + ": " + id + " is " + s.acct[id]); });
  near(s.gap, 0, msg + " gap");
}
function received(p, acct) {
  return p.accounts.filter(function (a) { return a.acct === acct; }).reduce(function (s, a) { return s + a.amount; }, 0);
}

test("22: each account gets its cash part only, and one amount goes to the card", function () {
  var d = shortBooks(30);
  var p = plan(d);
  near(received(p, "wallet"), 0, "780 of the wallet's 780 is Visa: no row");
  assert.ok(!p.accounts.some(function (a) { return a.acct === "wallet" || a.acct === "visa"; }));
  near(received(p, "digital"), 15);
  near(received(p, "save"), 0, "all rent goes to the card");
  near(p.total, 780 + 300 + 45 + 2400 + 30, "shares, rent and the Visa line");
  near(p.send, p.total);
  near(p.due, 1200 + 30);
  near(p.pay, 1230, "never more than the card owes");
  near(p.stays, p.total - 1230);
  near(p.cover, 0);
  p = plan(d, { acct: "second", rentEnv: "rent", rent: false });
  near(received(p, "save"), 2400);
  near(p.cover, 1230 - 1155, "still to cover");
  near(p.stays, 0);
});

test("22: the books end as in the longer route, and stopping after any step is safe", function () {
  var long = shortBooks(30);
  payday(long, "2027-01", "2026-12-24");
  var d = shortBooks(30);
  d.accounts.forEach(function (a) { if (a.id === "visa") a.limit = 6600; });
  d.payments.push({ id: "big", date: "2026-12-12", env: "visa", acct: "visa", amount: 3000, kind: "spend" });
  long.payments.push({ id: "big", date: "2026-12-12", env: "visa", acct: "visa", amount: 3000, kind: "spend" });
  long.moves = [];
  payday(long, "2027-01", "2026-12-24");
  long.moves.push({ id: "r", date: "2026-12-24", from_env: "rent", from_acct: "save", to_env: "visa", to_acct: "visa", amount: 2400 });
  var p = plan(d);
  var before = snapshot(d);
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  var mid = snapshot(d);
  noNegative(mid, "after sending");
  near(mid.acct.second - before.acct.second, p.send, "the money is in the paying account");
  near(mid.owed, p.due, "nothing paid yet");
  /* twice, as from two phones */
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  assert.deepStrictEqual(snapshot(d), mid);
  var pay = C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p);
  record(d, pay);
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  var end = snapshot(d);
  noNegative(end, "after paying");
  near(pay.reduce(function (s, m) { return s + m.amount; }, 0), p.pay);
  var want = snapshot(long);
  assert.deepStrictEqual(end, want, "every envelope and account as the longer route leaves them");
});

test("22: more than the card owes stays in the paying account, and is taken from there later", function () {
  var d = shortBooks();
  var opt = { acct: "second", rentEnv: "rent", rent: false };
  d.payments[1].amount = 500; /* December's bill */
  var p = plan(d, opt);
  near(p.pay, 500);
  near(p.stays, 1125 - 500);
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  var s = snapshot(d);
  noNegative(s, "stays");
  near(s.owed, 0);
  charge(d, "2026-12-28", 100, "mine");
  var v = C.visaList(d, C.build(d, "2026-12-28"), "2027-01");
  assert.ok(v.rows.every(function (r) { return r.from.every(function (f) { return f.acct === "second"; }); }), JSON.stringify(v.rows));
});

test("22: money already in the paying account is named, not mixed in", function () {
  var d = shortBooks();
  open(d, "2026-12");
  d.budgets = d.budgets.filter(function (b) { return b.month !== "2026-12" || b.env === "dining"; });
  d.moves.push({ id: "park", date: "2026-12-10", from_env: "dining", from_acct: "main", to_env: "dining", to_acct: "second", amount: 90 });
  d.months[0].status = "open";
  var p = plan(d);
  assert.ok(p.before >= 90, "what is there from before: " + p.before);
  assert.ok(p.beforeEnvs.indexOf("dining") >= 0, JSON.stringify(p.beforeEnvs));
  near(p.send, p.total, "and it is not part of what is sent");
});

test("22: unsent or overspent money comes off that account's salary transfer", function () {
  var d = shortBooks();
  var p = plan(d);
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  charge(d, "2027-01-05", 828, "mine"); /* 48 over: comes from the split account, which has cash part to spare */
  charge(d, "2027-01-06", 70, "subs"); /* 25 over: more than the digital card gets in a month */
  open(d, "2027-02");
  var q = plan(d, PAY, "2027-01-25", "2027-02");
  function of(env) { return q.items.filter(function (i) { return i.env === env; }).reduce(function (s, i) { return C.r2(s + i.amount); }, 0); }
  near(of("mine"), 828);
  near(of("subs"), 70);
  near(received(q, "wallet"), 0);
  near(received(q, "second"), 120 - 48);
  near(received(q, "digital"), 0);
  assert.deepStrictEqual(q.own, [{ acct: "digital", amount: 10 }], "nothing left of its transfer, so it sends the rest itself");
  record(d, C.visaSendMoves(q, "2027-02", "salary"), "2027-01-25");
  record(d, C.visaSendMoves(q, "2027-02", "digital"), "2027-01-25");
  record(d, C.visaPayMoves(d, C.build(d, "2027-01-25"), "2027-02", q), "2027-01-25");
  noNegative(snapshot(d, "2027-01-25"), "February");
});

test("22: the month after, money left in the paying account is not sent again", function () {
  var d = shortBooks();
  d.payments[1].amount = 500;
  var p = plan(d);
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  open(d, "2027-02");
  var q = plan(d, { acct: "second", rentEnv: "rent", rent: false }, "2027-01-25", "2027-02");
  var there = q.items.filter(function (i) { return i.source === "there"; });
  near(q.total - q.send, there.reduce(function (s, i) { return s + i.amount; }, 0), "only what has to move is sent");
  assert.ok(q.send < q.total, "some was waiting there");
  assert.ok(q.beforeEnvs.indexOf("rent") >= 0, "rent left behind is still named: " + q.before + " " + JSON.stringify(q.beforeEnvs));
  record(d, C.visaSendMoves(q, "2027-02", "salary"), "2027-01-25");
  record(d, C.visaPayMoves(d, C.build(d, "2027-01-25"), "2027-02", q), "2027-01-25");
  noNegative(snapshot(d, "2027-01-25"), "February");
});

/* ---- a second charge from the same subscription --------------------- */

function subBooks() {
  var d = books();
  d.accounts[3].sms = "1111";
  d.subs = [
    { id: "ai", env: "subs", name: "Assistant", amount: 90, day: 18, every: "month", merchant: "Anthropic" },
    { id: "a1", env: "subs", name: "Small", amount: 4, day: 12, every: "month", merchant: "APPLE.COM" },
    { id: "a2", env: "subs", name: "Cloud", amount: 13, day: 21, every: "month", merchant: "APPLE.COM" },
  ];
  return d;
}

test("a payment a bank message already confirmed is never overwritten", function () {
  var d = subBooks();
  d.payments.push({ id: "sub-2026-12-ai", date: "2026-12-18", env: "subs", acct: "digital", amount: 90, source: "auto", sub: "ai" });
  var taken = { "sub-2026-12-ai": 1 };
  var r = Sms.decide({ id: "b" }, buy(360, "Anthropic", "2026-12-22"), ctx(d, { linked: taken }));
  assert.strictEqual(r.status, "post", "December, on the card: its own payment there");
  assert.strictEqual(r.payment.id, "sms-b");
  assert.strictEqual(r.payment.acct, "visa");
  r = Sms.decide({ id: "c" }, buy(90, "Anthropic", "2026-12-22", "purchase", "1111"), ctx(d, { linked: taken }));
  assert.notStrictEqual(r.status, "update", "same price, same card, still another charge");
  d.payments.push({ id: "sub-2027-01-ai", date: "2027-01-18", env: "subs", acct: "visa", amount: 90, source: "auto", sub: "ai" });
  d.subs[0].acct = "visa";
  r = Sms.decide({ id: "e" }, buy(90, "Anthropic", "2027-01-19"), ctx(d, { linked: { "sub-2027-01-ai": 1 } }));
  assert.strictEqual(r.status, "post");
  assert.strictEqual(r.payment.env, "visa", "from January: Not sorted");
});

test("another card or a clearly different price asks", function () {
  var d = subBooks();
  d.payments.push({ id: "sub-2026-12-ai", date: "2026-12-18", env: "subs", acct: "digital", amount: 90, source: "auto", sub: "ai" });
  var r = Sms.decide({ id: "a" }, buy(360, "Anthropic", "2026-12-22", "purchase", "1111"), ctx(d));
  assert.strictEqual(r.status, "review");
  assert.strictEqual(r.sub, "ai");
  r = Sms.decide({ id: "a" }, buy(90, "Anthropic", "2026-12-18"), ctx(d));
  assert.strictEqual(r.status, "review", "right price, other card");
  r = Sms.decide({ id: "a" }, buy(92, "Anthropic", "2026-12-18", "purchase", "1111"), ctx(d));
  assert.strictEqual(r.status, "update");
  assert.strictEqual(r.flag, "price");
});

test("one shop with two subscriptions: the nearest price", function () {
  var d = subBooks();
  var r = Sms.decide({ id: "a" }, buy(13, "APPLE.COM/BILL", "2026-12-21", "purchase", "1111"), ctx(d));
  assert.strictEqual(r.payment.id, "sub-2026-12-a2");
});

test("Paid with: posts on that account from January, once", function () {
  var d = subBooks();
  d.subs[0].acct = "visa";
  var dec = C.duePosts(d, "2026-12-24", function () { return null; });
  dec.filter(function (x) { return x.sub === "ai" && x.id.indexOf("2026-12") > 0; }).forEach(function (x) { assert.strictEqual(x.acct, "digital", "December as before"); });
  var jan = C.duePosts(d, "2027-01-20", function () { return null; }).filter(function (x) { return x.id === "sub-2027-01-ai"; })[0];
  assert.strictEqual(jan.acct, "visa");
  d.payments.push(jan);
  var r = Sms.decide({ id: "a" }, buy(90, "Anthropic", "2027-01-18"), ctx(d));
  assert.strictEqual(r.status, "update");
});

test("an international charge takes the total due, fees included", function () {
  ["إجمالي المبلغ المستحق: SAR 191.80", "اجمالي المبلغ المستحق SAR 191.80", "إجمالي المبلغ المستحق: 191.80 SAR", "الإجمالي المستحق:191.80", "إجمالي المبلغ: ١٩١٫٨٠ ر.س"].forEach(function (line) {
    var p = Sms.read("شراء انترنت\nبطاقة:9999\nمبلغ: USD 50.00\nالمبلغ: SAR 187.50\nالرسوم: SAR 4.30\n" + line + "\nلدى:ANTHROPIC\n22/12/26", "AlRajhiBank", "2026-12-22");
    assert.strictEqual(p.amount, 191.80, line);
  });
  var plain = Sms.read("شراء\nبطاقة:9999\nمبلغ: SAR 45.00\nلدى:SHOP\n22/12/26", "AlRajhiBank", "2026-12-22");
  assert.strictEqual(plain.amount, 45);
});

test("the bank's international wording: total due, and the card told apart by its digits", function () {
  var d = subBooks();
  function msg(card, tail, sar, fee, total, unit) {
    return "شراء دولي\nبطاقة:" + card + " ;" + tail + "\nمبلغ: 11.00 USD(" + sar + " ريال)\nلدى:ANTHROPIC\nرسوم وضريبة: " + fee + "\nسعر الصرف~ 3.750000\n" + unit + "\nدولة:USA\nرصيد: 500.00 SAR\n18-12-2026 14:00";
  }
  var a = Sms.read(msg("1111", "فيزا", "41.25", "0.95", 0, "اجمالي المبلغ المستحق: 42.20"), "AlRajhiBank", "2026-12-18");
  assert.strictEqual(a.amount, 42.2);
  assert.deepStrictEqual(a.from, ["1111"]);
  var b = Sms.read(msg("9999", "فيزا-ابل باي", "161.00", "3.70", 0, "إجمالي المبلغ المستحق: 164.70 SAR"), "AlRajhiBank", "2026-12-22");
  assert.strictEqual(b.amount, 164.7);
  assert.deepStrictEqual(b.from, ["9999"]);
  d.subs[0].amount = 42;
  var first = Sms.decide({ id: "a" }, a, ctx(d));
  assert.strictEqual(first.payment.acct, "digital");
  assert.strictEqual(first.payment.amount, 42.2);
  d.payments.push(first.payment);
  var second = Sms.decide({ id: "b" }, b, ctx(d, { linked: { "sub-2026-12-ai": 1 } }));
  assert.strictEqual(second.status, "post");
  assert.strictEqual(second.payment.acct, "visa");
  assert.strictEqual(second.payment.id, "sms-b");
});

/* ---- round 2 ------------------------------------------------------ */

test("a payment he added by hand first: the message matches it, never posts a second", function () {
  var d = subBooks();
  d.subs[0].acct = "visa";
  d.payments.push({ id: "h1", date: "2027-01-22", env: "subs", acct: "visa", amount: 90, kind: "spend", source: "app" });
  var r = Sms.decide({ id: "a" }, buy(90, "Anthropic", "2027-01-22"), ctx(d));
  assert.deepStrictEqual([r.status, r.ref], ["match", "h1"]);
  d.payments[d.payments.length - 1].amount = 450;
  r = Sms.decide({ id: "a" }, buy(450, "Anthropic", "2027-01-22"), ctx(d));
  assert.deepStrictEqual([r.status, r.ref], ["match", "h1"], "a clearly different price too");
});

test("a subscription charge sorted by hand before it posts is not posted again", function () {
  var d = subBooks();
  function posted(id) { return C.duePosts(d, "2027-01-23", function () { return null; }).filter(function (x) { return x.id === id; }).length; }
  d.payments.push({ id: "sms-x", date: "2027-01-22", env: "visa", acct: "visa", amount: 450, kind: "spend", source: "sms", note: "ANTHROPIC", vis: "subs" });
  assert.strictEqual(posted("sub-2027-01-ai"), 0, "sorted to Subscriptions in Not sorted");
  assert.strictEqual(posted("sub-2027-01-a2"), 1, "the others still post");
  d.payments[d.payments.length - 1] = { id: "sms-x", date: "2027-01-22", env: "subs", acct: "digital", amount: 450, kind: "spend", source: "sms", note: "ANTHROPIC" };
  assert.strictEqual(posted("sub-2027-01-ai"), 0, "logged from its message");
  d.payments[d.payments.length - 1].note = "a book";
  assert.strictEqual(posted("sub-2027-01-ai"), 1, "something else from that envelope");
  d.payments.pop();
  d.payments.push({ id: "sms-y", date: "2027-01-10", env: "visa", acct: "visa", amount: 40, kind: "spend", source: "sms", note: "APPLE.COM/BILL", vis: "subs" });
  assert.strictEqual(posted("sub-2027-01-a1") + posted("sub-2027-01-a2"), 1, "one charge stands for one subscription");
});

test("a share unticked and ticked again on the Visa list is not paid a second time on payday", function () {
  var d = books();
  share(d, "mine", 500, "2027-01");
  var p = plan(d);
  record(d, C.visaSendMoves(p, "2027-01", "salary"));
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  var end = snapshot(d);
  /* Visa list: untick (the payday move goes), tick again from where the money is */
  d.moves = d.moves.filter(function (m) { return !(String(m.id).indexOf("vp2-") === 0 && m.from_env === "mine"); });
  C.visaList(d, C.build(d, "2026-12-24"), "2027-01").rows.forEach(function (row) {
    row.from.forEach(function (f, i) { d.moves.push({ id: "vs-" + i + "-" + f.acct, date: "2026-12-24", from_env: row.env, from_acct: f.acct, to_env: "visa", to_acct: "visa", amount: f.amount, vshare: "yes" }); });
  });
  /* payday screen: untick Pay the Visa, tick it again */
  d.moves = d.moves.filter(function (m) { return String(m.id).indexOf("vp2-") !== 0; });
  record(d, C.visaPayMoves(d, C.build(d, "2026-12-24"), "2027-01", p));
  assert.deepStrictEqual(snapshot(d), end);
});

test("an envelope is named as old money in the paying account only if it really has some there", function () {
  var d = books();
  /* net nothing between the paying account and savings, with its real money in its own account */
  d.moves.push({ id: "x", date: "2026-12-05", from_env: "mine", from_acct: "save", to_env: "mine", to_acct: "second", amount: 88 });
  d.payments.push({ id: "in", date: "2026-12-06", env: "mine", acct: "wallet", amount: -200, kind: "income" });
  share(d, "dining", 100, "2027-01");
  assert.ok(plan(d).beforeEnvs.indexOf("mine") < 0, JSON.stringify(plan(d).beforeEnvs));
});

T.run("visa.test.js");
