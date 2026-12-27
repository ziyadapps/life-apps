"""Browser test, made-up data: "Add from room", the room on the Visa screen, the same
figures on Today, late expected bills on Today, and the payday line.
Run: python3 test/browser_room.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
import datetime, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright
from sheet import store

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
HUB = "https://hub.invalid/exec"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/" % server.server_address[1]
errors, results = [], []


def check(name, cond, info=""):
    results.append(bool(cond))
    print("ok  " if cond else "FAIL", name, "" if cond else str(info)[:300])


class Hub:
    def __init__(self):
        self.t, self.h, self.n = {}, {}, 0

    def put(self, table, row, into=None):
        self.n += 1
        row = dict(row, ts="2027-06-01T00:%02d:%02d.000Z" % (self.n // 60 % 60, self.n % 60))
        row.setdefault("del", "")
        (self.t if into is None else into).setdefault(table, {}).setdefault(row["id"], {}).update(row)

    def handle(self, route):
        body = json.loads(route.request.post_data or "{}")
        out = {"ok": True, "ts": "2027-06-02T00:00:00.000Z"}
        if body.get("action") == "push":
            for it in body["rows"]:
                if body.get("app") == "budget":
                    self.n += 1
                    store(self.t, it, "2027-06-01T00:%02d:%02d.000Z" % (self.n // 60 % 60, self.n % 60))
            out["written"] = len(body["rows"])
        elif body.get("action") == "pull":
            since = body.get("since") or ""
            tables = self.t if body.get("app") == "budget" else self.h if body.get("app") == "household" else {}
            out.update(cursor="2027-06-01T00:%02d:%02d.000Z" % (self.n // 60 % 60, self.n % 60),
                       tables={k: [r for r in v.values() if not since or r["ts"] >= since] for k, v in tables.items()})
        route.fulfill(status=200, content_type="application/json", body=json.dumps(out))


def books():
    hub = Hub()
    for i, v in (("start_month", "2027-01"), ("payday_bills", "done"), ("salary_acct", "main")):
        hub.put("settings", {"id": i, "value": v})
    for i, (a, name, bank) in enumerate((("main", "Main", "One"), ("wallet", "Wallet", "Two"), ("save", "Savings", "One"), ("visa", "Visa", "One"))):
        hub.put("accounts", {"id": a, "name": name, "bank": bank, "type": "bank", "order": i + 1, "active": "yes"})
    envs = (("mine", "Allowance", "spending", "wallet", 1000), ("gifts", "Gifts", "spending", "main", 100),
            ("net", "Internet", "bill", "main", 200), ("rent", "Rent", "fund", "save", 2000),
            ("visa", "Visa", "fund", "visa", 0), ("remaining", "Remaining", "remaining", "main", 0))
    for i, (e, name, kind, acct, amt) in enumerate(envs):
        row = {"id": e, "name": name, "kind": kind, "home_acct": acct, "standard": amt, "order": i + 1, "active": "yes", "group": "Living"}
        if e == "mine":
            row.update(daily_cap=40)
        if e == "net":
            row.update(due_day=25)
        if e == "visa":
            row.update(target=5000, group="Funds")
        hub.put("envelopes", row)
        if kind != "remaining":
            hub.put("budgets", {"id": "2027-01_" + e, "month": "2027-01", "env": e, "amount": amt})
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 5000})
    hub.put("vshares", {"id": "from_2027-01_mine", "env": "mine", "month": "2027-01", "mode": "from", "amount": 750})

    # a subscription whose day has passed with no message
    hub.put("subs", {"id": "music", "env": "gifts", "name": "Music", "amount": 9, "day": 26, "every": "month"})

    def pay(i, date, env, amount, **x):
        hub.put("payments", dict({"id": i, "date": date, "env": env, "amount": amount, "kind": "spend", "source": "sms", "note": "Shop"}, **x))

    pay("lim", "2026-12-24", "visa", -5000, acct="visa", kind="income", source="app")
    pay("old", "2026-12-24", "visa", 750, acct="visa", kind="adjust", source="app")
    hub.put("moves", {"id": "s1", "date": "2026-12-24", "from_env": "mine", "from_acct": "wallet", "to_env": "visa", "to_acct": "visa", "amount": 750, "vshare": "yes"})
    hub.put("moves", {"id": "cash", "date": "2026-12-26", "from_env": "mine", "from_acct": "wallet", "to_env": "gifts", "to_acct": "main", "amount": 250})
    pay("g", "2026-12-26", "gifts", 390)
    pay("c", "2026-12-27", "visa", 22, acct="visa", vis="mine")
    return hub


def open_app(browser, hub, when):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, timezone_id="Asia/Riyadh", service_workers="block")
    ctx.route(HUB + "**", hub.handle)
    ctx.add_init_script("if(!localStorage.getItem('lifeapps.config'))localStorage.setItem('lifeapps.config',JSON.stringify({url:'%s',key:'k',name:'t',apps:['budget','household'],mode:'full'}))" % HUB)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p.clock.set_fixed_time(datetime.datetime.fromisoformat(when))
    p.goto(BASE + "budget/index.html#/")
    p.wait_for_selector(".env")
    p.wait_for_timeout(1500)
    return ctx, p


def go(p, h):
    p.evaluate("()=>{location.hash='#/x'}")
    p.evaluate("h=>{location.hash='#'+h}", h)
    p.wait_for_timeout(350)


def text(p, sel="main"):
    return p.locator(sel).first.inner_text() if p.locator(sel).count() else ""


def shot(p, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        p.screenshot(path=os.path.join(SHOTS, name + ".png"))


def narrow(p, name):
    check("no sideways scroll: " + name, p.evaluate("document.documentElement.scrollWidth<=window.innerWidth"))


def sync(p):
    p.evaluate("()=>window.dispatchEvent(new Event('online'))")
    p.wait_for_timeout(900)


def today(p):
    p.goto(BASE + "today/index.html")
    p.wait_for_selector(".card")
    p.wait_for_timeout(1200)
    return text(p)


def budget(p, route):
    p.goto(BASE + "budget/index.html#" + route)
    p.wait_for_timeout(1500)


def run(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2026-12-29T10:00:00+03:00")
    t = today(p)
    check("Today lists the late bill", "Expected, not confirmed" in t and "Internet" in t and "Late, expected 25 Dec" in t, t)
    check("and the late subscription, as Budget does", "Music" in t and "Expected 26 Dec" in t, t)
    check("Today before: what Budget says is left", "728.00 left this month" in t, t)
    shot(p, "today_late")

    budget(p, "/env/mine")
    check("row says the room is not set", "Room not set" in text(p, "#room-row"), text(p))
    go(p, "/room/mine")
    check("nothing can be given until it is typed", p.locator("#room-add").count() == 0 and p.locator("#room-set").count() == 1, text(p))
    go(p, "/visa")
    check("not set, never 0", "not set" in text(p, "#room-typed") and "not set" in text(p, "#room-left"), text(p, "#room-box"))
    p.fill("#room-input", "500")
    p.locator("#room-save").tap()
    p.wait_for_timeout(600)
    check("room typed", "500.00" in text(p, "#room-left"), text(p, "#room-box"))
    narrow(p, "visa")

    go(p, "/room/mine")
    p.fill("#room-amount", "600")
    p.locator("#room-add").tap()
    p.wait_for_timeout(300)
    check("more than the room is blocked and says why", "Only 500.00 of room is left." in text(p), text(p))
    p.fill("#room-amount", "200")
    check("the message goes when he types again", "Only 500.00" not in text(p), text(p))
    shot(p, "room_form")
    p.set_viewport_size({"width": 390, "height": 460})
    p.locator("#room-amount").focus()
    p.locator("#room-add").scroll_into_view_if_needed()
    box = p.locator("#room-add").bounding_box()
    check("keyboard open: the button can be reached", box["y"] >= 0 and box["y"] + box["height"] <= 461, box)
    narrow(p, "room form")
    # a sync while the amount is typed loses nothing
    hub.put("payments", {"id": "other", "date": "2026-12-29", "env": "gifts", "amount": 1, "kind": "spend", "source": "app", "note": "Elsewhere"})
    sync(p)
    p.locator("#stale").tap()
    p.wait_for_timeout(400)
    check("new data keeps what was typed", p.input_value("#room-amount") == "200")
    p.set_viewport_size({"width": 390, "height": 844})
    p.locator("#room-add").tap()
    p.wait_for_timeout(900)
    check("Visa left up by 200", "928.00" in text(p, "#hero-visa"), text(p, "#hero-visa"))
    check("the row says what room is left", "Room left 300.00" in text(p, "#room-row"), text(p, "#room-row"))
    shot(p, "env_after")
    go(p, "/")
    check("Month daily card includes it", "928.00" in text(p, "#daily-mine"), text(p, "#daily-mine"))
    sync(p)
    check("the new table went to the sheet", [k[:13] for k in hub.t.get("advances", {})] == ["2027-01_mine_"], hub.t.get("advances"))
    t = today(p)
    check("Today equals Budget", "928.00 left this month" in t, t)

    budget(p, "/env/gifts")
    check("cash short: one plain line, pointing to Move money", "room cannot fill that: use Move money." in text(p, "#room-cash"), text(p))
    go(p, "/room/gifts")
    p.fill("#room-amount", "100")
    p.locator("#room-add").tap()
    p.wait_for_timeout(700)
    go(p, "/")
    check("the cash minus still counts as short", "Gifts" in text(p, "#next-card"), text(p, "#next-card"))

    go(p, "/room/mine")
    p.fill("#room-amount", "500")
    p.locator("#room-back").tap()
    p.wait_for_timeout(300)
    check("cannot take back more than was given", "Only 200.00 was given." in text(p), text(p))
    p.fill("#room-amount", "200")
    p.locator("#room-back").tap()
    p.wait_for_timeout(900)
    check("taken back", "728.00" in today(p), "")
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    run(browser)
    browser.close()
check("no console errors", not errors, errors)
print("%d of %d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
