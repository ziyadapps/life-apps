/* Bank messages and bills: expected bills, transfers between accounts, failed payments, the bank check.
   Made-up books and messages for the January 2027 cycle (24 Dec to 24 Jan). */
"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert, near = T.near;
var C = require("../budget/calc.js");
global.Calc = C;
var Sms = require("../budget/sms.js");

var M = "2027-01";
function books() {
  var d = {
    settings: [{ id: "start_month", value: "2026-12" }, { id: "salary_acct", value: "pay" }],
    accounts: [
      { id: "pay", name: "Salary", order: 1, type: "bank", bank: "snb", sms: "4444 snb" },
      { id: "main", name: "Main", order: 2, type: "bank", bank: "rajhi", sms: "1111" },
      { id: "house", name: "House", order: 3, type: "bank", bank: "rajhi", sms: "2222" },
    ],
    envelopes: [
      { id: "loan", name: "Loan", kind: "bill", home_acct: "pay", on_payday: "yes", standard: 900, order: 1 },
      { id: "tel", name: "STC line", kind: "bill", home_acct: "house", due_day: 28, standard: 300, order: 2 },
      { id: "home", name: "Household help", kind: "bill", home_acct: "main", due_day: 28, standard: 1000, order: 3 },
      { id: "circle", name: "Circle", kind: "bill", home_acct: "house", due_day: 28, standard: 100, posts: "self", order: 4 },
      { id: "subs", name: "Subscriptions", kind: "spending", home_acct: "main", standard: 90, order: 5 },
      { id: "remaining", name: "Remaining", kind: "remaining", home_acct: "pay", order: 9 },
    ],
    months: [{ id: "2026-12", month: "2026-12", status: "closed", salary: 5000 }, { id: M, month: M, status: "open", salary: 5000 }],
    budgets: [], splits: [], moves: [], reserves: [], reserve_moves: [], purchases: [], vshares: [], payments: [],
    subs: [{ id: "s", env: "subs", name: "Music", amount: 30, day: 29, every: "month", merchant: "TUNES" }],
  };
  d.envelopes.forEach(function (e) {
    if (e.kind === "remaining") return;
    d.budgets.push({ month: "2026-12", env: e.id, amount: e.standard }, { month: M, env: e.id, amount: e.standard });
  });
  return d;
}
function existing(d) {
  return function (id) { return d.payments.filter(function (p) { return p.id === id; })[0] || null; };
}
function ctx(d, more) {
  return Object.assign({ accounts: d.accounts, envs: d.envelopes, payments: d.payments.filter(function (p) { return !p.del; }), subs: d.subs, memory: {}, ignore: [], others: [], trips: [], linked: {}, expected: C.expectedList(d, C.range(M).end, existing(d)) }, more || {});
}
function read(text, day, sender) { return Sms.read(text, sender || "AlRajhiBank", day); }
var bill = function (amount, day) { return read("سداد فاتورة\nمن:2222\nمبلغ:SR " + amount + "\nالخدمة: الاتصالات السعودية\n" + day, day); };
var out = function (amount, day) { return read("حوالة داخلية صادرة بـSR " + amount + "\nمن1111\nلـ7777;SOMEONE\n" + day, day); };

test("only payday bills and those marked so post themselves from January; the rest are expected", function () {
  var d = books();
  var posts = C.duePosts(d, "2026-12-29", existing(d)).map(function (p) { return p.id; });
  assert.ok(posts.indexOf("bill-2027-01-loan") >= 0 && posts.indexOf("bill-2027-01-circle") >= 0, posts.join());
  assert.ok(posts.indexOf("bill-2027-01-tel") < 0 && posts.indexOf("bill-2027-01-home") < 0 && posts.indexOf("sub-2027-01-s") < 0, posts.join());
  assert.deepStrictEqual(C.expectedList(d, "2026-12-29", existing(d)).map(function (p) { return p.id; }).sort(), ["bill-2027-01-home", "bill-2027-01-tel", "sub-2027-01-s"]);
  /* December and before post exactly as they did */
  assert.ok(posts.indexOf("bill-2026-12-tel") >= 0 && posts.indexOf("sub-2026-12-s") >= 0, posts.join());
});

test("skipped stays skipped; deleted: expected again if it waits for proof, gone for good if it posts itself", function () {
  var d = books();
  var at = "2026-12-29T00:00:00Z";
  d.payments.push({ id: "bill-2027-01-tel", del: at, skipped: "yes" }, { id: "bill-2027-01-home", del: at, undone: "yes" }, { id: "bill-2027-01-loan", del: at }, { id: "bill-2027-01-circle", del: at, undone: "yes" });
  var ids = C.expectedList(d, "2026-12-29", existing(d)).map(function (p) { return p.id; });
  assert.ok(ids.indexOf("bill-2027-01-tel") < 0, ids.join());
  assert.ok(ids.indexOf("bill-2027-01-home") >= 0, ids.join());
  var posts = C.duePosts(d, "2026-12-29", existing(d)).map(function (p) { return p.id; });
  assert.ok(posts.indexOf("bill-2027-01-loan") < 0, "deleted self-posting bill stays deleted: " + posts.join());
  assert.ok(posts.indexOf("bill-2027-01-circle") >= 0, "undone posts again: " + posts.join());
  d.payments[0] = { id: "bill-2027-01-tel", del: at };
  assert.ok(C.expectedList(d, "2026-12-29", existing(d)).some(function (x) { return x.id === "bill-2027-01-tel"; }), "deleted waiting bill is due again");
});

test("expected money stays set aside: the forecast still counts it, and it stays listed after the cycle", function () {
  var d = books();
  var o = C.outlook(d, C.build(d, "2027-01-02"), M, "2027-01-02", existing(d));
  var dated = o.dated.tel || [];
  assert.strictEqual(dated.length, 1, JSON.stringify(o.dated));
  near(C.build(d, "2027-01-02").byMonth[M].env.tel.left, 300);
  d.months.push({ id: "2027-02", month: "2027-02", status: "open", salary: 5000 });
  var later = C.expectedList(d, "2027-01-26", existing(d));
  assert.ok(later.some(function (x) { return x.id === "bill-2027-01-tel"; }), "still listed next cycle");
});

test("a bill message counts it once, early, late or in the next cycle", function () {
  var d = books();
  var early = Sms.decide({ id: "a" }, bill(310, "2026-12-26"), ctx(d));
  assert.deepStrictEqual([early.status, early.payment.id], ["post", "bill-2027-01-tel"]);
  d.payments.push(early.payment);
  assert.ok(!C.expectedList(d, "2027-01-20", existing(d)).some(function (x) { return x.env === "tel"; }));
  d = books();
  d.months.push({ id: "2027-02", month: "2027-02", status: "open", salary: 5000 });
  var late = Sms.decide({ id: "a" }, bill(300, "2027-01-25"), ctx(d, { expected: C.expectedList(d, "2027-02-23", existing(d)) }));
  assert.deepStrictEqual([late.payment.id, late.payment.date], ["bill-2027-01-tel", "2026-12-28"]);
});

test("a subscription's bank message confirms it once", function () {
  var d = books();
  var r = Sms.decide({ id: "a" }, read("شراء\nبطاقة:1111\nلدى:TUNES\nSAR 30.00\n2026-12-29", "2026-12-29"), ctx(d));
  assert.deepStrictEqual([r.status, r.payment.id], ["post", "sub-2027-01-s"]);
  d.payments.push(r.payment);
  assert.ok(!C.expectedList(d, "2027-01-20", existing(d)).some(function (x) { return x.sub; }));
});

test("a transfer out is offered its bill, posted or expected, and matched once the number is known", function () {
  var d = books();
  var offer = Sms.decide({ id: "a" }, out(1000, "2026-12-28"), ctx(d));
  assert.deepStrictEqual([offer.status, offer.bill], ["review", "bill-2027-01-home"]);
  var known = { memory: { "to|7777": "home" } };
  var r = Sms.decide({ id: "a" }, out(1000, "2026-12-28"), ctx(d, known));
  assert.deepStrictEqual([r.status, r.payment.id], ["post", "bill-2027-01-home"]);
  d.payments.push({ id: "bill-2027-01-home", date: "2026-12-28", env: "home", acct: "main", amount: 1000, source: "auto", kind: "bill" });
  r = Sms.decide({ id: "a" }, out(1000, "2026-12-28"), ctx(d, known));
  assert.deepStrictEqual([r.status, r.ref], ["match", "bill-2027-01-home"]);
});

test("a bill a few riyals off on a large amount is still offered as that bill", function () {
  var d = books();
  assert.strictEqual(Sms.decide({ id: "a" }, out(1003, "2026-12-28"), ctx(d)).bill, "bill-2027-01-home");
  assert.ok(!Sms.decide({ id: "a" }, out(1030, "2026-12-28"), ctx(d)).bill);
});

test("failed payments, bill notices and a lone fee never post; one-time codes are ignored", function () {
  var d = books();
  function go(t) { var p = read(t, "2027-01-02"); return { p: p, d: Sms.decide({ id: "a" }, p, ctx(d)) }; }
  assert.strictEqual(go("اشعار: رصيد غير كافِ\nبطاقة:1111\nشراء بمبلغ SAR 33.00 في 2027-01-02").d.reason, "failed");
  assert.strictEqual(go("نود اشعاركم بصدور فاتورة جديدة\nبمبلغ إجمالي 123.45 ريال\n2027-01-02").d.reason, "notice");
  assert.strictEqual(go("شراء دولي\nبطاقة:1111\nمبلغ:7.00 USD\nالرسوم/الضريبة:SAR 0.60\nمن:GAMES\nالرصيد المتبقي:88.00 SAR\n2-1-2027").p.amount, null, "what is left is not the charge");
  var f = go("شراء دولي\nبطاقة:1111\nمبلغ:7.00 USD\nالرسوم/الضريبة:SAR 0.60\nمن:GAMES\n2-1-2027");
  assert.deepStrictEqual([f.d.status, f.d.reason], ["review", "foreign"]);
  ["رمز مؤقت:1234\nلـ :تحويل داخلي\nالمبلغ:SAR 100.00", "لا تشارك رمز التفعيل 2345\nتحويل لبنك محلي\nمبلغ SAR 200", "3456 is your login verification code for SAR 40", "حوالة\nلا تشارك الرمز\nرمز: 4567\nمبلغ: SAR 50.00"].forEach(function (t) {
    var r = go(t);
    assert.deepStrictEqual([r.d.status, r.d.why], ["ignored", "code"], t);
  });
});

test("a transfer already logged by hand or ticked on payday is nothing new", function () {
  var d = books();
  d.moves.push({ id: "h", date: "2027-01-10", from_acct: "main", to_acct: "house", amount: 200 });
  var m = { from: "main", to: "house", side: "out", amount: 200.5, date: "2027-01-10" };
  assert.strictEqual(C.movedBefore(d, m, {}), "", "a different amount with no fee shown is asked, not settled");
  assert.strictEqual(C.nearMove(d, m, {}).id, "h");
  m.fee = 0.5;
  assert.strictEqual(C.movedBefore(d, m, {}), "h");
  assert.strictEqual(C.movedBefore(d, m, { h: 1 }), "");
  assert.strictEqual(C.movedBefore(d, Object.assign({}, m, { side: "in", fee: 0 }), {}), "", "no fee shown");
  d.months[1].transfers_done = "house";
  var pay = { from: "pay", to: "house", side: "in", amount: 400, date: "2026-12-26" };
  assert.strictEqual(C.movedBefore(d, pay, {}), "tick-2027-01-house");
  d.months[1].transfers_done = "";
  assert.strictEqual(C.movedBefore(d, pay, {}), "");
  assert.strictEqual(C.paydayTransfer(d, pay).ticked, false);
});

test("out and in messages pair on accounts, time and amount, with a bank fee allowed", function () {
  var a = { side: "out", from: "pay", to: "house", amount: 500.5, at: 100 };
  var b = { side: "in", from: "", to: "house", amount: 500, at: 101 };
  assert.ok(C.onePair(a, b) && C.onePair(b, a));
  assert.ok(!C.onePair(a, Object.assign({}, b, { to: "main" })), "other account");
  assert.ok(!C.onePair(a, Object.assign({}, b, { at: 200 })), "hours apart");
  assert.ok(!C.onePair(a, Object.assign({}, b, { amount: 450 })), "not a fee");
  assert.ok(!C.onePair(a, Object.assign({}, a)), "two going out");
  assert.strictEqual(Sms.sideOf(read("حوالة صادرة بين حساباتك\nب:SR 10\nمن:1111\nل:2222", "2027-01-02")), "out");
  assert.strictEqual(Sms.sideOf(read("حوالة واردة بين حساباتك\nب:SR 10\nل:2222\nمن:1111", "2027-01-02")), "in");
  var card = read("بطاقة ائتمانية:تحويل\nمن بطاقة:1111;فيزا\nالى حساب:2222\nمبلغ:SR 69", "2027-01-02");
  assert.strictEqual(card.type, "own_transfer");
  assert.deepStrictEqual([card.from, card.to], [["1111"], ["2222"]]);
});

test("the bank check: matches, differs, or waits for messages", function () {
  var msgs = [{ balance: 500, date: "2027-01-02", time: "9:00" }, { balance: 450, date: "2027-01-02", time: "18:00" }];
  assert.strictEqual(C.bankCheck(msgs, 450, 0).state, "matches");
  var x = C.bankCheck(msgs, 400, 0);
  assert.deepStrictEqual([x.state, x.bank, x.diff, x.date], ["differs", 450, -50, "2027-01-02"]);
  assert.strictEqual(C.bankCheck(msgs, 400, 2).state, "waiting");
  assert.strictEqual(C.bankCheck([], 400, 0), null);
});

test("Tidy up holds back what the next cycle's dated items and instalments need", function () {
  var d = books();
  d.envelopes.push({ id: "plan", name: "Planned", kind: "spending", home_acct: "main", standard: 500, order: 6 });
  d.budgets.push({ month: M, env: "plan", amount: 500 });
  var spare = function () {
    var p = C.sweepPlan(C.build(d, "2027-01-22"), M, "2027-01-22", d, existing(d));
    var x = p.spare.filter(function (s) { return s.env === "plan"; })[0];
    return x ? x.spare : 0;
  };
  assert.strictEqual(spare(), 500);
  d.purchases.push({ id: "i", env: "plan", name: "Instalment", price: 120, type: "instalment", by: "2027-02-05" }, { id: "o", env: "plan", name: "Chair", price: 80, type: "oneoff", by: "2027-02-20" }, { id: "f", env: "plan", name: "Far", price: 90, type: "oneoff", by: "2027-05-01" });
  assert.strictEqual(spare(), 300);
});

/* Bills and subscriptions, day by day: whenever the message comes, each counts once. */
[["before the date", -2], ["on a later day", 3], ["never", null]].forEach(function (when) {
  test("day by day, the message " + when[0] + ": each bill counts once", function () {
    var d = books();
    var texts = {
      "bill-2027-01-tel": ["2026-12-28", function (day) { return bill(300, day); }],
      "bill-2027-01-home": ["2026-12-28", function (day) { return out(1000, day); }],
      "sub-2027-01-s": ["2026-12-29", function (day) { return read("شراء\nبطاقة:1111\nلدى:TUNES\nSAR 30.00\n" + day, day); }],
    };
    for (var day = "2026-12-24"; day <= "2027-01-23"; day = C.addDay(day, 1)) {
      C.duePosts(d, day, existing(d)).forEach(function (p) { d.payments.push(p); });
      Object.keys(texts).forEach(function (id) {
        if (when[1] === null || C.addDay(texts[id][0], when[1]) !== day) return;
        var r = Sms.decide({ id: "m-" + id }, texts[id][1](day), ctx(d, { memory: { "to|7777": "home" }, expected: C.expectedList(d, C.range(M).end, existing(d)) }));
        assert.ok(r.status === "post" || r.status === "match" || r.status === "update", id + " " + r.status);
        if (r.payment) d.payments.push(r.payment);
      });
    }
    var waiting = C.expectedList(d, "2027-01-23", existing(d)).map(function (x) { return x.id; });
    ["bill-2027-01-loan", "bill-2027-01-circle"].concat(Object.keys(texts)).forEach(function (id) {
      var n = d.payments.filter(function (p) { return p.id === id; }).length;
      var self = !texts[id];
      assert.strictEqual(n, self || when[1] !== null ? 1 : 0, id + " rows");
      assert.strictEqual(waiting.indexOf(id) >= 0, !self && when[1] === null, id + " waiting");
    });
    var mo = C.build(d, "2027-01-23").byMonth[M];
    near(mo.totals.gap, 0);
    near(mo.env.tel.spent, when[1] === null ? 0 : 300);
    near(mo.env.home.spent, when[1] === null ? 0 : 1000);
    near(mo.env.subs.spent, when[1] === null ? 0 : 30);
  });
});

/* ---- the same money, once ---- */
function typed(d, id, env, amount, date, more) {
  d.payments.push(Object.assign({ id: id, date: date || "2027-01-04", env: env, acct: "main", amount: amount, kind: "spend", source: "app" }, more || {}));
}

test("halves far apart or with clocks apart are asked about, not joined or ignored", function () {
  var a = { side: "out", from: "pay", to: "house", amount: 300, at: 100, date: "2027-01-05" };
  var b = { side: "in", from: "pay", to: "house", amount: 300, at: 101, date: "2027-01-05" };
  assert.strictEqual(C.sameTransfer(a, b), "sure");
  assert.strictEqual(C.sameTransfer(a, Object.assign({}, b, { at: 700 })), "ask");
  assert.strictEqual(C.sameTransfer(a, Object.assign({}, b, { at: 700, date: "2027-01-06" })), "");
  assert.strictEqual(C.sameTransfer(a, Object.assign({}, b, { to: "main" })), "");
});

test("typed by hand first: the bill message is matched to it, or asks, never a second payment", function () {
  var d = books();
  typed(d, "h", "tel", 300);
  var r = Sms.decide({ id: "a" }, bill(300, "2027-01-05"), ctx(d));
  assert.deepStrictEqual([r.status, r.ref], ["match", "h"]);
  d.payments[0].amount = 40;
  r = Sms.decide({ id: "a" }, bill(312, "2027-01-05"), ctx(d));
  assert.deepStrictEqual([r.status, r.reason, r.same], ["review", "same", "h"]);
});

test("a typed payment that is not close leaves the bill expected until he says it is the bill", function () {
  var d = books();
  typed(d, "h", "tel", 10);
  var has = function () { return C.expectedList(d, "2026-12-29", existing(d)).some(function (x) { return x.id === "bill-2027-01-tel"; }); };
  assert.ok(has(), "still expected");
  assert.strictEqual(C.typedFor(d, "tel", M).length, 1);
  d.payments[0].notbill = "yes";
  assert.ok(has() && !C.typedFor(d, "tel", M).length, "said no: not asked again");
  d.payments[0].kind = "bill";
  assert.ok(!has(), "said yes: counted");
});

test("a second payment to the same biller in one cycle asks", function () {
  var d = books();
  d.payments.push({ id: "bill-2027-01-tel", date: "2027-01-05", env: "tel", acct: "house", amount: 312, source: "sms", kind: "bill" });
  var r = Sms.decide({ id: "b" }, bill(90, "2027-01-06"), ctx(d, { linked: { "bill-2027-01-tel": 1 } }));
  assert.deepStrictEqual([r.status, r.reason], ["review", "again"]);
});

test("the message's account wins over the tap", function () {
  var d = books();
  d.payments.push({ id: "bill-2027-01-tel", date: "2027-01-05", env: "tel", acct: "main", amount: 300, source: "auto", kind: "bill", confirmed: "yes" });
  var r = Sms.decide({ id: "a" }, bill(300, "2027-01-05"), ctx(d));
  assert.deepStrictEqual([r.status, r.fix && r.fix.acct], ["update", "house"]);
});

test("the nearest amount is offered first", function () {
  var d = books();
  d.budgets.forEach(function (b) { if (b.env === "home" && b.month === M) b.amount = 101; });
  var r = Sms.decide({ id: "a" }, out(101, "2027-01-05"), ctx(d));
  assert.strictEqual(r.bill, "bill-2027-01-home", "exact 101, not the 100 one");
});

test("a fill-up typed a little differently, or three days off, is asked about", function () {
  var d = books();
  d.payments.push({ id: "car-fuel-1", date: "2027-01-03", env: "subs", acct: "", amount: 101, source: "car", kind: "spend" });
  var buy = read("شراء\nبطاقة:1111\nمبلغ:SR 102.50\nلدى:STATION\n2027-01-06", "2027-01-06");
  var r = Sms.decide({ id: "a", ts: "2027-01-06T10:00:00Z" }, buy, ctx(d));
  assert.deepStrictEqual([r.status, r.reason, r.same], ["review", "same", "car-fuel-1"]);
  /* any other shop at a near figure is just a purchase */
  var coffee = read("شراء\nبطاقة:1111\nمبلغ:SR 102.50\nلدى:COFFEE\n2027-01-06", "2027-01-06");
  assert.notStrictEqual(Sms.decide({ id: "b", ts: "2027-01-06T10:00:00Z" }, coffee, ctx(d)).reason, "same");
  /* a shop he has bought fuel from before counts as one */
  d.payments.push({ id: "was", date: "2026-12-10", env: "subs", amount: 60, source: "sms", note: "COFFEE", kind: "spend" });
  assert.strictEqual(Sms.decide({ id: "b", ts: "2027-01-06T10:00:00Z" }, coffee, ctx(d)).reason, "same");
});

test("a failed payment in other words and a fee beside another currency both wait", function () {
  assert.strictEqual(read("تعذر إتمام عملية الشراء\nبطاقة:1111\nمبلغ:SAR 64", "2027-01-05").type, "declined");
  assert.strictEqual(read("Your purchase could not be completed\nSAR 64", "2027-01-05").type, "declined");
  ["مبلغ:USD 9.99\nرسوم:SAR 0.95", "مبلغ:USD 9.99\nSAR 0.95 :رسوم"].forEach(function (body) {
    var p = read("شراء انترنت\nبطاقة:1111\n" + body + "\nلدى:SHOP\n05-01-2027", "2027-01-05");
    assert.ok(!(p.amount > 0), body + " -> " + p.amount);
  });
});

test("a closed month is not written to: the late bill is named and paid on its real date", function () {
  var d = books();
  d.months[1].status = "closed";
  d.months.push({ id: "2027-02", month: "2027-02", status: "open", salary: 5000 });
  var x = C.expectedList(d, "2027-01-26", existing(d)).filter(function (y) { return y.id === "bill-2027-01-tel"; })[0];
  assert.strictEqual(x.of, "January");
  assert.strictEqual(C.settleDate(d, x, "2027-01-26"), "2027-01-26");
  var mv = C.lateMove(d, x, { id: x.id, date: "2027-01-26", acct: "house", amount: 300 });
  assert.deepStrictEqual([mv.from_env, mv.to_env, mv.amount], ["remaining", "tel", 300]);
  var r = Sms.decide({ id: "a" }, bill(300, "2027-01-26"), ctx(d, { closed: function (m) { return m === M; }, expected: C.expectedList(d, "2027-02-24", existing(d)) }));
  assert.deepStrictEqual([r.payment.id, r.payment.date], ["bill-2027-01-tel", "2027-01-26"]);
});

/* The card against its bank: 1,000 free at the end of December, 300 of January's budget still to send. */
function cardBooks() {
  var d = books();
  d.accounts.push({ id: "visa", name: "Visa", order: 8, type: "bank", bank: "rajhi", sms: "9999" });
  d.envelopes.push({ id: "visa", name: "Visa", kind: "fund", home_acct: "visa", target: 9000, standard: 300, order: 8 });
  d.months[1].opened = "2026-12-24T05:00:00.000Z";
  d.budgets.push({ month: M, env: "visa", amount: 300 });
  d.payments.push({ id: "lim", date: "2026-11-26", env: "visa", acct: "visa", amount: -1000, kind: "income", ts: "2026-11-26T05:00:00.000Z" });
  return d;
}
/* as the screen asks it: the message is of 2 Jan 09:00, the book is what the app says now */
function card(d, bank, waiting, at) {
  var b = C.build(d, "2027-01-04");
  return C.bankCheck([{ balance: bank, date: "2027-01-02", time: "9:00" }], b.byMonth[M].acct.visa.left, waiting || 0, { data: d, built: b, acct: "visa", month: M, at: at || {} });
}
var cardRow = function (id, date, amount, ts, kind) { return { id: id, date: date, env: "visa", acct: "visa", amount: amount, ts: ts, kind: kind || "spend" }; };

test("bank check: a match, with the card's line planned and not sent not counted as paid", function () {
  var x = card(cardBooks(), 1000);
  assert.deepStrictEqual([x.state, x.planned, x.since, x.app], ["matches", 300, 0, 1000]);
});

test("bank check: a real difference stays one, as of the message", function () {
  var x = card(cardBooks(), 940);
  assert.deepStrictEqual([x.state, x.diff, x.app], ["differs", 60, 1000]);
});

test("bank check: a purchase typed later is named apart, never a difference", function () {
  [["2027-01-02", "2027-01-02T16:00:00.000Z"], ["2027-01-03", "2027-01-03T05:00:00.000Z"]].forEach(function (w) {
    var d = cardBooks();
    d.payments.push(cardRow("p", w[0], 50, w[1]));
    var x = card(d, 1000);
    assert.deepStrictEqual([x.state, x.since], ["matches", -50], w[0]);
  });
});

test("bank check: typed that same day but already in the bank's figure counts", function () {
  var d = cardBooks();
  d.payments.push(cardRow("p", "2027-01-02", 50, "2027-01-02T16:00:00.000Z"));
  var x = card(d, 950);
  assert.deepStrictEqual([x.state, x.since], ["matches", 0]);
});

test("bank check: a cashback with no message is a difference until typed, and then it matches", function () {
  var d = cardBooks();
  assert.deepStrictEqual([card(d, 1175).state, card(d, 1175).diff], ["differs", -175]);
  d.payments.push(cardRow("c", "2027-01-03", -175, "2027-01-03T05:00:00.000Z", "adjust"));
  assert.strictEqual(card(d, 1175).state, "matches");
  /* typed for a cashback that came after the message: named apart */
  var x = card(d, 1000);
  assert.deepStrictEqual([x.state, x.since], ["matches", 175]);
});

test("bank check: a row from a later message takes the bank's own time", function () {
  var d = cardBooks();
  d.payments.push(cardRow("sms-z", "2027-01-02", 80, "2027-01-02T07:00:00.000Z"));
  var x = card(d, 1000, 0, { "sms-z": "2027-01-02 09:30" });
  assert.deepStrictEqual([x.state, x.since], ["matches", -80]);
});

test("bank check: messages waiting", function () {
  assert.strictEqual(card(cardBooks(), 940, 2).state, "waiting");
});

test("bank check: payday money of a month opened after the message is named apart", function () {
  var d = cardBooks();
  d.budgets.push({ month: M, env: "tel", amount: 0 });
  d.months[1].opened = "2027-01-02T12:00:00.000Z";
  var b = C.build(d, "2027-01-04");
  var funded = b.byMonth[M].acct.house.funding, before = b.byMonth["2026-12"].acct.house.left;
  var x = C.bankCheck([{ balance: before, date: "2027-01-02", time: "9:00" }], b.byMonth[M].acct.house.left, 0, { data: d, built: b, acct: "house", month: M, at: {} });
  assert.ok(funded > 0);
  assert.deepStrictEqual([x.state, x.since], ["matches", funded]);
});

T.run("bills.test.js");
