/*
 * Today: one screen for what needs you now, across every app.
 *
 * It keeps its own copy of the Budget and Household data (read only, apart
 * from ticking list items) and works it out with the same calc.js Budget
 * uses, so the figures always agree with the Budget app.
 */
(function () {
  "use strict";

  var h = Kit.h;
  var BUDGET_TABLES = ["envelopes", "accounts", "splits", "months", "budgets", "payments", "moves", "reserves", "reserve_moves", "planned", "settings", "subs", "vshares", "advances"];
  var S = { budget: null, household: null, car: null, main: null };

  function today() {
    return Calc.ymd(new Date());
  }

  function addDays(date, n) {
    var d = new Date(date + "T12:00:00");
    d.setDate(d.getDate() + n);
    return Calc.ymd(d);
  }

  function weekday(date) {
    return new Date(date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long" });
  }

  function money(n) {
    return Calc.money(n);
  }

  function budgetData() {
    var d = {};
    BUDGET_TABLES.forEach(function (t) {
      d[t] = S.budget.all(t);
    });
    return d;
  }

  function card(title, kids, href) {
    return h(
      href ? "a" : "section",
      { class: "card", href: href || null },
      h("h2", { class: "card-title" }, title),
      kids
    );
  }

  function line(left, right, sub, tone) {
    return h(
      "div",
      { class: "line", "data-tone": tone || null },
      h("div", { class: "line-main" }, h("span", { class: "line-title" }, left), sub ? h("span", { class: "line-sub" }, sub) : null),
      right !== null && right !== undefined ? h("span", { class: "line-value" }, right) : null
    );
  }

  /* ---------------------------------------------------------------- */
  /*  money                                                            */
  /* ---------------------------------------------------------------- */

  function moneyCards(main) {
    var data = budgetData();
    if (!data.envelopes.length) return;
    var t0 = today();
    var model = Calc.build(data, t0);
    var M = model.current;
    var mo = model.byMonth[M];
    var r = Calc.range(M);
    var nextPay = addDays(r.end, 1);
    var days = Calc.daysBetween(t0, nextPay);
    var monthRow = data.months.filter(function (m) { return m.id === M; })[0];
    var funded = monthRow && (monthRow.status === "open" || monthRow.status === "closed");

    main.appendChild(
      h("div", { class: "today-head" },
        h("h2", { class: "today-date" }, weekday(t0) + " " + Calc.dayLabel(t0)),
        h("span", { class: "today-sub" }, days === 0 ? "Payday is today" : "Payday in " + days + (days === 1 ? " day" : " days") + ", " + weekday(nextPay) + " " + Calc.dayLabel(nextPay)))
    );

    var openOld = data.months.filter(function (m) { return m.status === "open" && m.id < M; });
    if (openOld.length || !funded) {
      main.appendChild(
        h("a", { class: "card card-alert", href: "../budget/#/payday" },
          h("h2", { class: "card-title" }, "It's payday"),
          h("p", { class: "card-text" }, openOld.length ? "Close " + Calc.monthLabel(openOld[0].id) + " and open " + Calc.monthLabel(M) + " in Budget." : "Open " + Calc.monthLabel(M) + " in Budget."))
      );
    }

    /* allowance today */
    var daily = model.index.envs.filter(function (e) { return e.active !== "no" && Calc.num(e.daily_cap) > 0; });
    daily.forEach(function (e) {
      /* the same figures Budget uses, card charges sorted to this envelope included */
      var spent = (model.spentBy.env[e.id] || {})[t0] || 0;
      if (Calc.visaOn(data, M)) spent = Math.max(0, spent);
      var left = Calc.r2(Calc.num(e.daily_cap) - spent);
      var monthLeft = mo && mo.env[e.id] ? Calc.leftOf(mo.env[e.id]) : 0;
      main.appendChild(
        card(e.name + " today", [
          h("span", { class: "big" + (left < 0 ? " neg" : "") }, money(left)),
          h("p", { class: "card-text" }, "left of " + money(e.daily_cap) + ". " + money(monthLeft) + " left this month."),
        ], "../budget/#/env/" + e.id)
      );
    });

    /* bills and subscriptions past their day with no bank message or tap yet: the same list Budget shows */
    var waiting = Calc.expectedList(data, t0, function (id) { return S.budget.raw("payments", id); })
      .filter(function (x) { return x.date < t0; });
    if (waiting.length) {
      var lateList = h("div", { class: "lines" });
      waiting.forEach(function (x) {
        var name = (x.of ? x.of + " " : "") + (x.note || (model.index.env[x.env] || {}).name || x.env);
        var late = Calc.daysBetween(x.date, t0) > 3;
        lateList.appendChild(line(name, money(x.amount), (late ? "Late, expected " : "Expected ") + Calc.dayLabel(x.date), "warn"));
      });
      main.appendChild(card("Expected, not confirmed", lateList, "../budget/"));
    }

    /* what he skipped this cycle: said, so it is not taken for paid */
    var rows = S.budget.tables.payments || {};
    var skipped = Calc.skippedList(Object.keys(rows).map(function (k) { return rows[k]; }), M);
    if (skipped.length) {
      var skipList = h("div", { class: "lines" });
      skipped.forEach(function (p) { skipList.appendChild(line(p.note || (model.index.env[p.env] || {}).name || p.env, money(p.amount), "Skipped")); });
      main.appendChild(card("Skipped this month", skipList, "../budget/"));
    }

    /* room never fills a cash minus: the allowance says it */
    daily.forEach(function (e) {
      var v = mo && mo.env[e.id] && mo.env[e.id].visa;
      if (v && v.cash < -0.005) main.appendChild(card(e.name, [h("p", { class: "card-text neg" }, "In account " + money(v.cash) + ". Room cannot fill it.")], "../budget/#/env/" + e.id));
    });

    /* bills due in the next 7 days, not paid yet */
    var horizon = addDays(t0, 7);
    var due = [];
    [M, Calc.addMonths(M, 1)].forEach(function (m) {
      var row = data.months.filter(function (x) { return x.id === m; })[0];
      var b = {};
      if (row && row.status !== "draft") data.budgets.forEach(function (x) { if (x.month === m) b[x.env] = Calc.num(x.amount); });
      else b = Calc.planFor(data, m).budgets;
      model.index.envs.forEach(function (e) {
        if (e.kind !== "bill" || e.active === "no") return;
        var date = Calc.billDate(m, e);
        if (!date || date < t0 || date > horizon || !Calc.num(b[e.id])) return;
        var paid = data.payments.some(function (p) {
          var c = model.card && Calc.visaOn(data, Calc.monthOf(Calc.dateOf(p))) ? Calc.cardCharge(model.index, model.card, p) : null;
          if (c) return Calc.monthOf(Calc.dateOf(p)) === m && c.parts.some(function (x) { return x.env === e.id; });
          var pe = Calc.findEnv(model.index, p.env);
          return pe && pe.id === e.id && Calc.monthOf(Calc.dateOf(p)) === m;
        });
        if (!paid && !skipped.some(function (p) { return p.id === Calc.billId(m, e.id); })) due.push({ name: e.name, date: date, amount: b[e.id], payday: e.on_payday === "yes" });
      });
    });
    due.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var billList = h("div", { class: "lines" });
    if (!due.length) billList.appendChild(h("p", { class: "card-text" }, "Nothing due in the next 7 days."));
    due.forEach(function (d) {
      billList.appendChild(line(d.name, money(d.amount), (d.date === t0 ? "Today" : weekday(d.date) + " " + Calc.dayLabel(d.date)) + (d.payday ? ", on payday" : "")));
    });
    var total = due.reduce(function (s, d) { return s + d.amount; }, 0);
    main.appendChild(card("Bills this week" + (due.length ? ", " + money(total) : ""), billList, "../budget/"));

    /* funds with a date coming up, and planned money this month */
    var soon = [];
    model.index.envs.forEach(function (e) {
      if (e.kind !== "fund" || !e.target_date || !Calc.num(e.target)) return;
      var daysTo = Calc.daysBetween(t0, e.target_date);
      if (daysTo < 0 || daysTo > 60) return;
      var have = mo && mo.env[e.id] ? mo.env[e.id].left : 0;
      var need = Calc.r2(Calc.num(e.target) - have);
      soon.push(line(e.name, need > 0 ? money(need) + " to go" : "Ready", "Due " + Calc.dayLabel(e.target_date) + ", " + money(have) + " of " + money(e.target), need > 0 ? "warn" : "good"));
    });
    data.planned.forEach(function (p) {
      if (p.status !== "planned" || p.month !== M) return;
      soon.push(line(p.name, money(p.amount), (p.dir === "in" ? "Expected in " : "Expected out ") + Calc.monthLabel(M)));
    });
    if (soon.length) main.appendChild(card("Coming up", h("div", { class: "lines" }, soon), "../budget/#/reserves"));
  }

  /* ---------------------------------------------------------------- */
  /*  lists                                                            */
  /* ---------------------------------------------------------------- */

  function listCard(main) {
    if (!S.household) return;
    var lists = S.household.all("lists").filter(function (l) { return l.active !== "no"; }).sort(function (a, b) { return Number(a.order || 0) - Number(b.order || 0); });
    if (!lists.length) return;
    var items = S.household.all("items").filter(function (i) { return !i.done; });
    var wrap = h("div", { class: "lines" });
    var any = false;
    lists.forEach(function (l) {
      var open = items.filter(function (i) { return i.list === l.id; });
      if (!open.length) return;
      any = true;
      var names = open.slice(0, 4).map(function (i) { return i.name; }).join(", ") + (open.length > 4 ? ", and " + (open.length - 4) + " more" : "");
      wrap.appendChild(line(l.name || l.name_ar, String(open.length), names));
    });
    if (!any) wrap.appendChild(h("p", { class: "card-text" }, "All lists are done."));
    main.appendChild(card("Lists", wrap, "../household/"));
  }

  /* trips finished in Household that Budget has not had yet */
  function tripsCard(main) {
    if (!S.household) return;
    var waiting = S.household.all("trips").filter(function (t) { return t.status === "done" && !t.budget && t.auto !== "yes"; });
    if (!waiting.length) return;
    var stores = {};
    S.household.all("stores").forEach(function (s) { stores[s.id] = s.name || s.name_ar; });
    var wrap = h("div", { class: "lines" });
    waiting.forEach(function (t) {
      wrap.appendChild(line((stores[t.store] || (t.kind === "paid" ? "Quick purchase" : "Shop")) + ", " + Calc.dayLabel(String(t.date).slice(0, 10)), money(t.total), t.by ? "by " + t.by : null));
    });
    main.appendChild(card(waiting.length === 1 ? "1 shopping trip to review" : waiting.length + " shopping trips to review", wrap, "../budget/#/trips"));
  }

  /* ---------------------------------------------------------------- */
  /*  car                                                              */
  /* ---------------------------------------------------------------- */

  /* what the car needs: a service coming up, a date, a fill-up from the bank */
  function carCard(main) {
    if (!S.car || !window.CarCalc) return;
    var d = {};
    ["settings", "fuel", "services", "odo", "bank"].forEach(function (t) { d[t] = S.car.all(t); });
    if (!d.fuel.length && !d.settings.length) return;
    var alerts = CarCalc.alerts(d, today());
    if (!alerts.length) return;
    var wrap = h("div", { class: "lines" });
    alerts.forEach(function (a) { wrap.appendChild(line(a.text, null, a.sub, a.tone)); });
    main.appendChild(card("Car", wrap, "../car/"));
  }

  /* new episodes of what you watch, and what just arrived on Emby */
  function watchCard(main) {
    if (!S.watch || !window.WatchData) return;
    var alerts = WatchData.alerts(S.watch.all("items"), today());
    if (!alerts.length) return;
    var wrap = h("div", { class: "lines" });
    alerts.slice(0, 6).forEach(function (a) { wrap.appendChild(line(a.text, null, a.sub)); });
    main.appendChild(card("To watch", wrap, "../watchlist/"));
  }

  function startWatch() {
    if (S.watch || !Kit.canUse("watchlist")) return;
    S.watch = new Hub("watchlist");
    S.watch.on(render);
    S.watch.start();
  }

  function startCar() {
    if (S.car || !Kit.canUse("car")) return;
    S.car = new Hub("car");
    S.car.on(render);
    S.car.start();
  }

  /* ---------------------------------------------------------------- */
  /*  page                                                             */
  /* ---------------------------------------------------------------- */

  function render() {
    var main = S.main;
    Kit.clear(main);
    if (!S.budget.all("envelopes").length && !(S.household && S.household.all("lists").length)) {
      main.appendChild(h("p", { class: "empty" }, "Waiting for your apps to sync…"));
      return;
    }
    moneyCards(main);
    tripsCard(main);
    listCard(main);
    carCard(main);
    watchCard(main);
  }

  Kit.start({
    app: "budget",
    title: "Today",
    render: function (main, hub) {
      S.budget = hub;
      S.main = main;
      hub.on(render);
      if (Kit.canUse("household") || !Kit.who().apps) {
        S.household = new Hub("household");
        S.household.on(render);
        S.household.start();
      }
      startCar();
      startWatch();
      render();
      /* a new day, or a return to the app, redraws */
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") render();
      });
    },
    onWho: function () {
      if (!S.household && Kit.canUse("household")) {
        S.household = new Hub("household");
        S.household.on(render);
        S.household.start();
      }
      startCar();
      startWatch();
      render();
    },
  });
})();
