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
      { id: "subs", name: "Subscriptions", kind: "spending", home_acct: "digital", standard: 60, order: 4 },
      { id: "phone", name: "Phone", kind: "bill", home_acct: "main", due_day: 28, standard: 180, order: 5 },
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
  near(C.nextMonthStart(b, "2027-01", "2027-01-22", d).card, open1 - 60);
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

test("card message for a subscription posted from its own account: one payment, moved to the card", function () {
  var d = books();
  d.subs = [{ id: "m1", env: "subs", name: "Music", amount: 15, day: 28, every: "month", merchant: "Spotify" }];
  share(d, "mine", 60, "2027-01");
  d.payments.push({ id: "sub-2027-01-m1", date: "2026-12-28", env: "subs", acct: "digital", amount: 15, source: "auto", sub: "m1" });
  var r = Sms.decide({ id: "a" }, buy(15, "Spotify", "2026-12-28"), ctx(d));
  assert.strictEqual(r.status, "update");
  assert.deepStrictEqual(r.fix, { acct: "visa", env: "subs", vis: "" });
  r = Sms.decide({ id: "a" }, buy(240, "Spotify", "2026-12-28"), ctx(d));
  assert.strictEqual(r.status, "post", "another purchase from the same shop is not the subscription");
  assert.strictEqual(r.payment.env, "visa");
  /* posted on the card, then the bank says it came from the digital card */
  d.payments[d.payments.length - 1].acct = "visa";
  d.accounts[3].sms = "1111";
  r = Sms.decide({ id: "a" }, buy(15, "Spotify", "2026-12-28", "purchase", "1111"), ctx(d));
  assert.deepStrictEqual(r.fix, { acct: "digital" });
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

T.run("visa.test.js");
