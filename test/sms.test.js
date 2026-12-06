"use strict";
var T = require("./harness.js");
var test = T.test, assert = T.assert;
var Sms = require("../budget/sms.js");

var DAY = "2026-12-05";
var ctx = {
  accounts: [{ id: "rajhi", name: "Rajhi", sms: "1234" }, { id: "visa", name: "Visa", sms: "5678" }],
  envs: [{ id: "allowance", name: "My Allowance", home_acct: "rajhi", kind: "spending" }],
  payments: [], memory: {}, subs: [],
};
function go(text, sender) {
  var p = Sms.read(text, sender || "", DAY);
  return { p: p, d: Sms.decide({ id: "s1", ts: "2026-12-05T10:00:00Z" }, p, ctx) };
}

test("purchase in Arabic (existing format) still parses and posts", function () {
  var r = go("شراء\nبطاقة:1234\nلدى:JARIR\nSAR 45.00\n2026-12-05");
  assert.strictEqual(r.p.type, "purchase");
  assert.strictEqual(r.p.amount, 45);
  assert.strictEqual(r.p.merchant, "JARIR");
  assert.strictEqual(r.d.status, "post");
  assert.strictEqual(r.d.payment.env, "allowance");
  assert.strictEqual(r.d.payment.amount, 45);
});

test("online purchase", function () {
  var r = go("شراء انترنت\nبطاقة:1234\nمن:AMAZON.SA\nSAR 150.00\n2026-12-05");
  assert.strictEqual(r.p.type, "online");
  assert.strictEqual(r.p.amount, 150);
  assert.strictEqual(r.d.status, "post");
});

test("declined is ignored with a note, never logged", function () {
  var a = go("تم رفض عملية شراء\nبطاقة:1234\nSAR 45.00\nلدى:JARIR\n2026-12-05");
  assert.strictEqual(a.p.type, "declined");
  assert.strictEqual(a.d.status, "ignored");
  assert.strictEqual(a.d.why, "declined");
  assert.ok(a.d.note);
  var b = go("Your purchase of SAR 45.00 on card 1234 at JARIR was declined");
  assert.strictEqual(b.d.status, "ignored");
  assert.strictEqual(b.d.why, "declined");
  var c = go("عملية مرفوضة بمبلغ 20 ريال بطاقة 1234");
  assert.strictEqual(c.d.why, "declined");
});

test("reversal gives money back like a refund", function () {
  var a = go("Reversal SAR 20.00 Card 1234 at JARIR 2026-12-05");
  assert.strictEqual(a.p.type, "reversal");
  assert.strictEqual(a.p.amount, 20);
  assert.strictEqual(a.d.status, "post");
  assert.strictEqual(a.d.payment.amount, -20, "money back: a negative payment");
  assert.strictEqual(a.d.payment.kind, "income");
  var b = go("عكس عملية شراء\nبطاقة:1234\nSAR 30.00\n2026-12-05");
  assert.strictEqual(b.p.type, "reversal");
  assert.strictEqual(b.d.payment.amount, -30);
});

test("English purchase: the amount is not the card number", function () {
  var a = go("Purchase SAR 45.00 Card 1234 at JARIR on 2026-12-05");
  assert.strictEqual(a.p.type, "purchase");
  assert.strictEqual(a.p.amount, 45);
  assert.deepStrictEqual(a.p.from, ["1234"]);
  assert.strictEqual(a.d.status, "post");
  var b = go("Purchase Card 1234 SAR 45.00 at STARBUCKS 2026-12-05");
  assert.strictEqual(b.p.amount, 45);
  assert.strictEqual(b.p.merchant, "STARBUCKS");
});

test("foreign currency goes to review with its amount and currency", function () {
  var a = go("Purchase USD 12.50 Card 1234 at AMAZON.COM online 2026-12-05");
  assert.strictEqual(a.p.amount, null);
  assert.deepStrictEqual(a.p.foreign, { currency: "USD", amount: 12.5 });
  assert.strictEqual(a.d.status, "review");
  assert.strictEqual(a.d.reason, "foreign");
  assert.strictEqual(a.d.currency, "USD");
  assert.strictEqual(a.d.foreign, 12.5);
  var b = go("شراء انترنت\nبطاقة:1234\nمبلغ 30.00 يورو\nمن:SHOP\n2026-12-05");
  assert.strictEqual(b.d.status, "review");
  assert.strictEqual(b.d.currency, "EUR");
});

test("salary and one time codes are ignored", function () {
  var a = go("إيداع رواتب\nSAR 15,000.00\n2026-12-25");
  assert.strictEqual(a.d.status, "ignored");
  assert.strictEqual(a.d.why, "salary");
  var b = go("رمز التحقق 482913 لا تشاركه مع أحد");
  assert.strictEqual(b.d.status, "ignored");
  assert.strictEqual(b.d.why, "notice");
  var c = go("Your OTP is 482913");
  assert.strictEqual(c.d.status, "ignored");
});

test("balance is not mistaken for the amount", function () {
  var r = go("شراء\nبطاقة:1234\nلدى:JARIR\nSAR 45.00\nرصيد SAR 9,999.00\n2026-12-05");
  assert.strictEqual(r.p.amount, 45);
  assert.strictEqual(r.p.balance, 9999);
});

T.run("sms.test.js");
