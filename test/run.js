/* Runs every test file with plain node. Exits with a non-zero code if any fails. */
"use strict";
var cp = require("child_process");
var path = require("path");
var files = ["calc.test.js", "sms.test.js", "hub.test.js", "visa.test.js", "truth.test.js", "bills.test.js", "room.test.js", "money.test.js"];
var failed = 0;
files.forEach(function (f) {
  var r = cp.spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: "inherit" });
  if (r.status !== 0) failed++;
});
console.log(failed ? "\n" + failed + " test file(s) FAILED" : "\nAll test files passed");
process.exit(failed ? 1 : 0);
