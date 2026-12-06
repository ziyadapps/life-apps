/* A tiny test harness: no dependencies. Each test file requires this, runs its tests and sets the exit code. */
"use strict";
var assert = require("assert");
var results = { pass: 0, fail: 0 };
var queue = [];

function test(name, fn) {
  queue.push({ name: name, fn: fn });
}

function near(actual, expected, msg, tol) {
  var t = tol === undefined ? 0.005 : tol;
  if (Math.abs(actual - expected) > t) throw new Error((msg || "number") + ": expected " + expected + ", got " + actual);
}

function run(file) {
  queue.forEach(function (t) {
    try {
      t.fn();
      results.pass++;
      console.log("  ok   " + t.name);
    } catch (e) {
      results.fail++;
      console.log("  FAIL " + t.name + "\n       " + (e && e.message));
    }
  });
  console.log(file + ": " + results.pass + " passed, " + results.fail + " failed");
  if (results.fail) process.exitCode = 1;
}

module.exports = { test: test, run: run, assert: assert, near: near };
