"""Browser test, made-up data: expected bills, transfer cards, held and dismissed
messages, a closed month, Car fill-ups, the bank check.
Run: python3 test/browser_bills.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
import datetime, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright
from sheet import store

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
HUB = "https://hub.invalid/exec"
errors, results = [], []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/" % server.server_address[1]


def check(name, cond, info=""):
    results.append(bool(cond))
    print("ok  " if cond else "FAIL", name, "" if cond else str(info)[:300])


class Hub:
    def __init__(self):
        self.apps, self.n = {"budget": {}, "car": {}}, 0

    def stamp(self):
        self.n += 1
        return "2027-01-03T%02d:%02d:%02d.000Z" % (self.n // 3600, self.n // 60 % 60, self.n % 60)

    def put(self, table, row, app="budget"):
        row = dict(row, ts=self.stamp())
        row.setdefault("del", "")
        self.apps[app].setdefault(table, {}).setdefault(row["id"], {}).update(row)

    def row(self, table, i, app="budget"):
        return self.apps[app].get(table, {}).get(i) or {}

    def live(self, table, app="budget"):
        return [r for r in self.apps[app].get(table, {}).values() if not r.get("del")]

    def handle(self, route):
        body = json.loads(route.request.post_data or "{}")
        tables = self.apps.setdefault(body.get("app") or "none", {})
        out = {"ok": True, "ts": self.stamp()}
        if body.get("action") == "push":
            for it in body["rows"]:
                store(tables, it, out["ts"])
            out["written"] = len(body["rows"])
        elif body.get("action") == "pull":
            since = body.get("since") or ""
            out.update(cursor=out["ts"], tables={t: [r for r in v.values() if not since or r["ts"] >= since] for t, v in tables.items()})
        route.fulfill(status=200, content_type="application/json", body=json.dumps(out))


def books():
    hub = Hub()
    for i, v in (("start_month", "2026-12"), ("payday_bills", "done"), ("salary_acct", "pay")):
        hub.put("settings", {"id": i, "value": v})
    for n, (a, name, bank, sms) in enumerate((("pay", "Salary", "snb", "4444 snb"), ("main", "Main", "Rajhi", "1111"), ("house", "House", "Rajhi", "2222"),
                                              ("digital", "Digital Card", "Rajhi", "6666"), ("visa", "Visa", "Rajhi", "9999"))):
        hub.put("accounts", {"id": a, "name": name, "bank": bank, "type": "bank", "order": n + 1, "active": "yes", "sms": sms})
    envs = (("loan", "Loan", "bill", "pay", 900, {"on_payday": "yes"}), ("stc", "STC line", "bill", "house", 300, {"due_day": 28}),
            ("help", "Home help", "bill", "main", 1000, {"due_day": 28}), ("food", "Eating Out", "spending", "main", 600, {}),
            ("fuel", "Fuel", "spending", "house", 400, {"car": "fuel"}), ("subs", "Subscriptions", "spending", "digital", 90, {}),
            ("remaining", "Remaining", "remaining", "pay", 0, {}))
    for n, (e, name, kind, acct, amt, extra) in enumerate(envs):
        hub.put("envelopes", dict({"id": e, "name": name, "kind": kind, "home_acct": acct, "standard": amt, "order": n + 1, "active": "yes", "group": "Bills" if kind == "bill" else "Living"}, **extra))
        if kind != "remaining":
            for m in ("2026-12", "2027-01"):
                hub.put("budgets", {"id": m + "_" + e, "month": m, "env": e, "amount": amt})
    hub.put("months", {"id": "2026-12", "status": "closed", "salary": 5000})
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 5000})
    return hub


def message(hub, i, text, when, sender="AlRajhiBank"):
    hub.put("sms", {"id": i, "text": text, "sender": sender})
    hub.apps["budget"]["sms"][i]["ts"] = when


def open_app(browser, hub, when="2027-01-03T10:00:00+03:00", apps=("budget",)):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, timezone_id="Asia/Riyadh", service_workers="block")
    ctx.route(HUB + "**", hub.handle)
    ctx.add_init_script("if(!localStorage.getItem('lifeapps.config'))localStorage.setItem('lifeapps.config',JSON.stringify({url:'%s',key:'k',name:'t',apps:%s,mode:'full'}))" % (HUB, json.dumps(list(apps))))
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p.clock.set_fixed_time(datetime.datetime.fromisoformat(when))
    p.goto(BASE + "budget/index.html#/")
    p.wait_for_selector(".env")
    p.wait_for_timeout(1800)
    return ctx, p


def go(p, h):
    p.evaluate("()=>{location.hash='#/x'}")
    p.evaluate("h=>{location.hash='#'+h}", h)
    p.wait_for_timeout(350)


def text(p, sel="main"):
    return p.locator(sel).first.inner_text() if p.locator(sel).count() else ""


def tap(p, sel):
    if not p.locator(sel).count():
        return False
    p.locator(sel).first.tap()
    p.wait_for_timeout(700)
    return True


def shot(p, name):
    check("no sideways scroll: " + name, p.evaluate("document.documentElement.scrollWidth<=window.innerWidth"))
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        p.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=True)


def expected(browser):
    hub = books()
    ctx, p = open_app(browser, hub)
    box = text(p, "#expected")
    check("expected bills are listed, not posted", "STC line 300.00" in box and "Home help 1,000.00" in box and not hub.row("payments", "bill-2027-01-stc"), box)
    check("the payday bill still posts itself", hub.row("payments", "bill-2027-01-loan").get("amount") == "900.00", hub.row("payments", "bill-2027-01-loan"))
    check("late ones say so", "Late, expected 28 Dec" in box, box)
    shot(p, "expected")
    tap(p, '[data-paid="bill-2027-01-stc"]')
    check("Paid posts it once", hub.row("payments", "bill-2027-01-stc").get("confirmed") == "yes" and "STC line" not in text(p, "#expected"), text(p, "#expected"))
    tap(p, "#undo button")
    check("Undo brings it back as expected", "STC line" in text(p, "#expected") and hub.row("payments", "bill-2027-01-stc").get("undone") == "yes", hub.row("payments", "bill-2027-01-stc"))
    tap(p, '[data-skip="bill-2027-01-help"]')
    p.reload()
    p.wait_for_selector(".env")
    p.wait_for_timeout(1500)
    check("Skip stays skipped after a reload", "Home help" not in text(p, "#expected") and hub.row("payments", "bill-2027-01-help").get("del"), text(p, "#expected"))
    go(p, "/env/stc")
    check("its envelope page shows it too", "Expected, not confirmed" in text(p).title() or "expected" in text(p).lower(), text(p))
    go(p, "/edit-env/stc")
    check("a bill says how it counts as paid", p.locator("#e-posts").count() == 1 and p.locator("#e-posts").input_value() == "bank", text(p))
    if p.locator("#e-posts").count():
        p.locator("#e-posts").select_option("self")
        tap(p, ".save-bar button")
    check("set to post by itself: it posts", hub.row("envelopes", "stc").get("posts") == "self", hub.row("envelopes", "stc"))
    ctx.close()


def transfers(browser):
    hub = books()
    message(hub, "o", "حوالة صادرة بين حساباتك\nب:SR 140.50\nمن:1111\nل:2222\n02/01/27 10:00", "2027-01-02T07:00:00.000Z")
    message(hub, "i", "حوالة واردة بين حساباتك\nب:SR 140\nل:2222\nمن:1111\n02/01/27 10:01", "2027-01-02T07:01:00.000Z")
    hub.put("moves", {"id": "hand", "date": "2027-01-02", "from_env": "", "from_acct": "house", "to_env": "", "to_acct": "main", "amount": 70})
    message(hub, "h", "حوالة صادرة بين حساباتك\nب:SR 70\nمن:2222\nل:1111\n02/01/27 12:00", "2027-01-02T09:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("out and in make one card", p.locator("main .sms").count() == 1 and hub.row("sms", "i").get("status") == "paired", text(p))
    check("a transfer already logged by hand asks nothing", hub.row("sms", "h").get("status") == "move-ok" and hub.row("sms", "h").get("ref") == "hand", hub.row("sms", "h"))
    check("nothing is logged before he confirms", len(hub.live("moves")) == 1, hub.live("moves"))
    shot(p, "transfer")
    tap(p, ".sms-confirm")
    moved = [m for m in hub.live("moves") if m["id"] != "hand"]
    fee = hub.row("payments", "fee-o")
    check("confirm moves what arrived, the fee on its own", len(moved) == 1 and moved[0]["amount"] == "140.00" and moved[0]["from_acct"] == "main" and moved[0]["to_acct"] == "house" and fee.get("amount") == "0.50", (moved, fee))
    go(p, "/inbox")
    check("the other half is settled with it", p.locator("main .sms").count() == 0, text(p))
    ctx.close()

    hub = books()
    message(hub, "o", "حوالة صادرة بين حساباتك\nب:SR 40\nمن:1111\nل:2222\n02/01/27 10:00", "2027-01-02T07:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    tap(p, ".sms-nothing")
    check("Nothing to log leaves no move", not hub.live("moves") and hub.row("sms", "o").get("status") == "move-ok", hub.row("sms", "o"))
    tap(p, "#undo button")
    check("and can be undone", hub.row("sms", "o").get("status") == "move" and p.locator("main .sms").count() == 1, hub.row("sms", "o"))
    tap(p, "main .sms a.btn")
    if p.locator("#mv-from-env").count():
        p.locator("#mv-from-env").select_option("fuel")
        p.locator("#mv-to-env").select_option("subs")
    check("choosing envelopes keeps the bank's accounts", p.locator("#mv-from-acct").count() == 1 and p.locator("#mv-from-acct").input_value() == "main" and p.locator("#mv-to-acct").input_value() == "house")
    tap(p, ".save-bar button")
    check("saved with those accounts", [(m["from_acct"], m["to_acct"], m["from_env"]) for m in hub.live("moves")] == [("main", "house", "fuel")], hub.live("moves"))
    ctx.close()


def held(browser):
    hub = books()
    message(hub, "f", "اشعار: رصيد غير كافِ\nبطاقة:1111\nشراء بمبلغ SAR 33.00 في 2027-01-02", "2027-01-02T07:00:00.000Z")
    message(hub, "u", "Something we cannot read at all", "2027-01-02T07:05:00.000Z")
    message(hub, "c", "شراء\nبطاقة:1111\nلدى:SHOP\nSAR 25.00\n2026-12-10", "2027-01-02T07:10:00.000Z")
    message(hub, "k", "رمز مؤقت:1234\nالمبلغ:SAR 100.00", "2027-01-02T07:20:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("a failed payment waits and logs nothing", "did not go through" in text(p, '[data-sms="f"]') and not hub.row("payments", "sms-f"), text(p))
    check("a one-time code asks nothing", hub.row("sms", "k").get("why") == "code", hub.row("sms", "k"))
    shot(p, "held")
    for i, button in (("f", "button:has-text('Dismiss')"), ("u", "button:has-text('Dismiss')"), ("c", "button:has-text('Dismiss')")):
        tap(p, '[data-sms="%s"] %s' % (i, button))
        gone = hub.row("sms", i).get("status") == "ignored"
        tap(p, "#undo button")
        check("Dismiss can be undone: " + i, gone and hub.row("sms", i).get("status") in ("review", "unread"), hub.row("sms", i))
    check("a closed month offers more than Dismiss", p.locator('[data-sms="c"] .sms-late').count() == 1 and p.locator('[data-sms="c"] .sms-counted').count() == 1, text(p, '[data-sms="c"]'))
    tap(p, '[data-sms="c"] .sms-counted')
    check("already counted: nothing logged", hub.row("sms", "c").get("why") == "counted" and not hub.row("payments", "sms-c"), hub.row("sms", "c"))
    tap(p, "#undo button")
    tap(p, '[data-sms="c"] .sms-late')
    card = '[data-sms="c"]'
    if p.locator(card + " select.sms-env").count():
        p.locator(card + " select.sms-env").select_option("food")
        tap(p, card + " button.btn-primary")
    check("log it in the open month", hub.row("payments", "sms-c").get("date") == "2027-01-03" and hub.row("payments", "sms-c").get("env") == "food", hub.row("payments", "sms-c"))
    ctx.close()


def car_and_bank(browser):
    hub = books()
    hub.put("payments", {"id": "eat", "date": "2027-01-02", "env": "food", "amount": 80, "kind": "spend", "source": "sms", "note": "Station"})
    hub.put("fuel", {"id": "f1", "date": "2027-01-02", "cost": 80, "litres": 30, "odo": 1000}, app="car")
    message(hub, "b", "شراء\nبطاقة:6666\nلدى:SHOP\nSAR 10.00\nرصيد:55.00 SAR\n2027-01-02 09:00", "2027-01-02T06:00:00.000Z")
    ctx, p = open_app(browser, hub, apps=("budget", "car"))
    p.wait_for_timeout(1500)
    check("a fill-up also logged elsewhere asks before posting", p.locator("#car-ask").count() == 1 and not hub.row("payments", "car-fuel-f1"), text(p))
    shot(p, "car")
    tap(p, '[data-car="same"]')
    p.wait_for_timeout(1500)
    fills = [x for x in hub.live("payments") if float(x["amount"]) == 80]
    check("yes: counted once, under fuel", len(fills) == 1 and fills[0]["env"] == "fuel" and hub.row("fuel", "f1", "car").get("budget_ref") == "eat", (fills, hub.row("fuel", "f1", "car")))
    go(p, "/acct/digital")
    check("bank check: the difference and since when", "Differs by" in text(p, "#bank-check") and "since 2 Jan" in text(p, "#bank-check"), text(p))
    shot(p, "bankcheck")
    go(p, "/acct/main")
    check("no bank line where messages carry no balance", p.locator("#bank-check").count() == 0, text(p))
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for part in (expected, transfers, held, car_and_bank):
        try:
            part(browser)
        except Exception as e:  # an old version lacks whole screens: report, do not hide
            check(part.__name__ + " ran to the end", False, e)
    browser.close()
check("no console or page errors", not errors, errors[:5])
print("%d of %d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
