"use strict";
/* The sync client sends only the fields this device changed. */
var T = require("./harness.js");
var test = T.test, assert = T.assert;
var store = {};
global.window = global;
global.localStorage = { getItem: function (k) { return k in store ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); }, removeItem: function (k) { delete store[k]; } };
global.document = { addEventListener: function () {} };
global.addEventListener = function () {};
require("../shared/hub.js");

test("a new row goes up whole, an edit lists only what changed", function () {
  var hub = new Hub("t");
  hub.put("envelopes", { id: "a", name: "Rent", standard: 3000, note: "x" });
  assert.deepStrictEqual(hub.outbox["envelopes/a"].changed.sort(), ["del", "name", "note", "standard"]);
  /* pretend it reached the hub */
  hub.outbox = {};
  /* the whole row is passed back with one field edited, like the screens do */
  hub.put("envelopes", { id: "a", name: "Rent", standard: 3200, note: "x" });
  assert.deepStrictEqual(hub.outbox["envelopes/a"].changed, ["standard"]);
  assert.strictEqual(hub.outbox["envelopes/a"].row.name, "Rent", "the row itself is still whole, for old hubs");
});

test("two edits before a sync add up; a number that reads the same is not a change", function () {
  var hub = new Hub("t2");
  hub.put("x", { id: "r", a: 1, b: 2 });
  hub.outbox = {};
  hub.put("x", { id: "r", a: 1 });
  assert.deepStrictEqual(hub.outbox["x/r"].changed, []);
  hub.put("x", { id: "r", b: 5 });
  hub.put("x", { id: "r", a: 9 });
  assert.deepStrictEqual(hub.outbox["x/r"].changed.sort(), ["a", "b"]);
});

test("a queued change without a field list stays a whole row", function () {
  var hub = new Hub("t3");
  hub.put("x", { id: "r", a: 1 });
  hub.outbox = { "x/r": { table: "x", row: { id: "r", a: 1, del: "" }, rev: 1 } };
  hub.put("x", { id: "r", a: 2 });
  assert.strictEqual(hub.outbox["x/r"].changed, undefined);
});

test("bringing back a deleted row lists del", function () {
  var hub = new Hub("t4");
  hub.put("x", { id: "r", a: 1 });
  hub.remove("x", "r");
  hub.outbox = {};
  hub.put("x", { id: "r", a: 2 });
  assert.deepStrictEqual(hub.outbox["x/r"].changed.sort(), ["a", "del"]);
});

T.run("hub.test.js");
