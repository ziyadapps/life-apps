"use strict";
/* a small set of books for the December 2026 cycle (25 Nov to 24 Dec), today 6 Dec */
var TODAY = "2026-12-06";
function fixture() {
  var pay = [];
  var n = 0;
  function spend(date, env, amount, acct, extra) {
    pay.push(Object.assign({ id: "p" + ++n, date: date, env: env, acct: acct || "", amount: amount, kind: "spend" }, extra || {}));
  }
  /* My Allowance: 1049.01 over 11 days, 40.00 of it today */
  [["2026-11-26", 90], ["2026-11-27", 110], ["2026-11-28", 95], ["2026-11-29", 80], ["2026-11-30", 100], ["2026-12-01", 85],
   ["2026-12-02", 120], ["2026-12-03", 75], ["2026-12-04", 100], ["2026-12-05", 114.01], ["2026-12-06", 80]].forEach(function (x) { spend(x[0], "allowance", x[1]); });
  /* Family dining and household */
  spend("2026-12-02", "dining", 431.09);
  spend("2026-12-03", "household", 190);
  spend("2026-12-04", "planned", 313.4);
  /* Visa: the limit comes in as money in, a purchase on the card reduces it */
  pay.push({ id: "visa-in", date: "2026-11-25", env: "visa", acct: "visa", amount: -11000, kind: "income" });
  spend("2026-12-03", "visa", 439.27, "visa");
  return {
    settings: [{ id: "start_month", value: "2026-12" }],
    accounts: [
      { id: "rajhi", name: "Rajhi", order: 1, type: "bank" },
      { id: "visa", name: "Visa", order: 2, type: "credit", limit: 11000, statement_day: 24 },
    ],
    envelopes: [
      { id: "allowance", name: "My Allowance", kind: "spending", group: "Living", home_acct: "rajhi", daily_cap: 40, standard: 1200, order: 1 },
      { id: "dining", name: "Family Dining", kind: "spending", group: "Living", home_acct: "rajhi", standard: 500, order: 2 },
      { id: "household", name: "Household Extra", kind: "spending", group: "Living", home_acct: "rajhi", standard: 200, order: 3 },
      { id: "groceries", name: "Groceries", kind: "spending", group: "Living", home_acct: "rajhi", standard: 1000, order: 4 },
      { id: "rent", name: "Rent", kind: "bill", group: "Bills", home_acct: "rajhi", on_payday: "yes", standard: 3000, order: 5 },
      { id: "loan", name: "Loan", kind: "bill", group: "Committed", home_acct: "rajhi", due_day: 26, standard: 1500, ends_on: "2031-03", order: 6 },
      { id: "planned", name: "Planned Purchases", kind: "fund", group: "Funds", home_acct: "rajhi", standard: 500, order: 7 },
      { id: "visa", name: "Visa", kind: "fund", group: "Funds", home_acct: "visa", standard: 0, order: 8 },
      { id: "remaining", name: "Remaining", kind: "remaining", group: "Funds", home_acct: "rajhi", order: 9 },
    ],
    months: [{ id: "2026-12", month: "2026-12", status: "open", salary: 15000 }],
    budgets: [
      { month: "2026-12", env: "allowance", amount: 1200 },
      { month: "2026-12", env: "dining", amount: 500 },
      { month: "2026-12", env: "household", amount: 200 },
      { month: "2026-12", env: "groceries", amount: 1000 },
      { month: "2026-12", env: "rent", amount: 3000 },
      { month: "2026-12", env: "loan", amount: 1500 },
      { month: "2026-12", env: "planned", amount: 500 },
      { month: "2026-12", env: "visa", amount: 0 },
    ],
    payments: pay,
    moves: [{ id: "mv1", date: "2026-11-26", from_env: "groceries", to_env: "remaining", amount: 1000 }],
    purchases: [
      { id: "t3", env: "planned", name: "Tamara (3)", price: 416.06, by: "2027-01-09", order: 1 },
      { id: "t4", env: "planned", name: "Tamara (4)", price: 416.05, by: "2027-02-09", order: 2 },
      { id: "tv", env: "planned", name: "Monitor", price: 600, by: "", order: 3 },
    ],
    splits: [], reserves: [], reserve_moves: [],
  };
}


module.exports = { TODAY: TODAY, fixture: fixture };
