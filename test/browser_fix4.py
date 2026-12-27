"""Browser test, made-up data: what a first-time user and the last review found.
W1 to W9 (one card figure, the typed bill, room, words, Month and Payday) and
X1 to X5 (bank messages: "No", fees, the bank's account, typed while waiting).
Run: python3 test/browser_fix4.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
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
    print("ok  " if cond else "FAIL", name, "" if cond else str(info)[:260].replace("\n", " / "))


class Hub:
    def __init__(self):
        self.t, self.n = {}, 0

    def stamp(self):
        self.n += 1
        return "2027-01-01T%02d:%02d:%02d.000Z" % (self.n // 3600, self.n // 60 % 60, self.n % 60)

    def put(self, table, row):
        row = dict(row, ts=self.stamp())
        row.setdefault("del", "")
        self.t.setdefault(table, {}).setdefault(row["id"], {}).update(row)

    def row(self, table, i):
        return self.t.get(table, {}).get(i) or {}

    def live(self, table, f=lambda r: True):
        return [r for r in self.t.get(table, {}).values() if not r.get("del") and f(r)]

    def handle(self, route):
        body = json.loads(route.request.post_data or "{}")
        out = {"ok": True, "ts": self.stamp()}
        budget = body.get("app") == "budget"
        if body.get("action") == "push":
            for it in body["rows"]:
                if budget:
                    store(self.t, it, out["ts"])
            out["written"] = len(body["rows"])
        elif body.get("action") == "pull":
            since = body.get("since") or ""
            out.update(cursor=out["ts"], tables={k: [r for r in v.values() if not since or r["ts"] >= since] for k, v in self.t.items()} if budget else {})
        route.fulfill(status=200, content_type="application/json", body=json.dumps(out))


ACCOUNTS = (("snb", "Salary", "4444 snb", "bank"), ("main", "Main", "1111", "bank"), ("house", "House", "2222", "bank"), ("digital", "Digital", "6666", "bank"),
            ("visa", "Visa", "9999", "bank"), ("other", "Other", "3355", "bank"), ("cash", "Cash", "", "cash"))
ENVS = (("allow", "Allowance", "spending", "main", 500), ("gifts", "Gifts", "spending", "main", 100), ("food", "Eating Out", "spending", "main", 900),
        ("none", "Nothing Box", "spending", "main", 0), ("elec", "Electricity", "bill", "house", 300), ("fuel", "Fuel", "spending", "house", 400),
        ("visa", "Visa", "fund", "visa", 200), ("remaining", "Remaining", "remaining", "snb", 0))


def books(line=200, rent=True):
    hub = Hub()
    for i, v in (("start_month", "2027-01"), ("payday_bills", "done"), ("salary_acct", "snb")):
        hub.put("settings", {"id": i, "value": v})
    for n, (a, name, sms, kind) in enumerate(ACCOUNTS):
        hub.put("accounts", {"id": a, "name": name, "bank": "One", "type": kind, "order": n + 1, "active": "yes", "sms": sms})
    for n, (e, name, kind, acct, amt) in enumerate(ENVS):
        row = {"id": e, "name": name, "kind": kind, "home_acct": acct, "standard": amt, "order": n + 1, "active": "yes", "group": "Bills" if kind == "bill" else "Living"}
        if kind == "bill":
            row["due_day"] = 10
        if e == "allow":
            row["daily_cap"] = 40
        if e == "visa":
            row.update(target=5000, group="Funds")
        hub.put("envelopes", row)
        if kind != "remaining":
            hub.put("budgets", {"id": "2027-01_" + e, "month": "2027-01", "env": e, "amount": line if e == "visa" else amt})
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 5000})
    hub.put("payments", {"id": "lim", "date": "2026-12-24", "env": "visa", "acct": "visa", "amount": -5000, "kind": "income", "source": "app"})
    hub.put("payments", {"id": "old", "date": "2026-12-24", "env": "visa", "acct": "visa", "amount": 350, "kind": "adjust", "source": "app"})
    hub.put("vshares", {"id": "from_2027-01_food", "env": "food", "month": "2027-01", "mode": "from", "amount": 100})
    return hub


def share(hub, env, amount):
    hub.put("vshares", {"id": "from_2027-01_" + env, "env": env, "month": "2027-01", "mode": "from", "amount": amount})


def pay(hub, i, env, amount, date="2027-01-02", **x):
    hub.put("payments", dict({"id": i, "date": date, "env": env, "amount": amount, "kind": "spend", "source": "app"}, **x))


def msg(hub, i, text, when="2027-01-03T06:00:00.000Z", sender="AlRajhiBank"):
    hub.put("sms", {"id": i, "text": text, "sender": sender})
    hub.t["sms"][i]["ts"] = when


def buy(amount, card, shop, when="03-01-2027 09:00"):
    return "شراء\nبطاقة:%s\nمبلغ: SAR %s\nلدى:%s\n%s" % (card, amount, shop, when)


def open_app(browser, hub, when="2027-01-03T10:00:00+03:00", path="/"):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, timezone_id="Asia/Riyadh", service_workers="block")
    ctx.route(HUB + "**", hub.handle)
    ctx.add_init_script("if(!localStorage.getItem('lifeapps.config'))localStorage.setItem('lifeapps.config',JSON.stringify({url:'%s',key:'k',name:'t',apps:['budget'],mode:'full'}))" % HUB)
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
    return " ".join(p.locator(sel).first.inner_text().split()) if p.locator(sel).count() else ""


def tap(p, sel):
    if not p.locator(sel).count():
        return False
    p.locator(sel).first.tap()
    p.wait_for_timeout(700)
    return True


def href(p, sel):
    return p.locator(sel).first.get_attribute("href") if p.locator(sel).count() else ""


def shot(p, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        p.screenshot(path=os.path.join(SHOTS, name + ".png"))
        check("no sideways scroll: " + name, p.evaluate("document.documentElement.scrollWidth<=window.innerWidth"))


def typed(p, env, amount, acct=""):
    go(p, "/add?env=" + env)
    p.locator("#pay-amount").fill(amount)
    if acct:
        p.locator("#pay-acct").select_option(acct)
    p.locator(".save-bar button").first.tap()
    p.wait_for_timeout(700)


def w1(browser):
    """the card's own line is planned and not sent: every screen still says 350"""
    ctx, p = open_app(browser, books())
    month = text(p, "#next-card")
    check("W1 Month card says what the card owes", "Card owes 350.00" in month, month)
    check("W1 the Move banner says it", "350.00 to the Visa" in text(p, "#move-banner"), text(p, "#move-banner"))
    shot(p, "w1_month")
    for path, want, what in (("/next", "Card owes 350.00", "/next"), ("/visa", "350.00", "Visa"), ("/accounts", "Card owes 350.00", "Accounts"), ("/payday/transfers", "350.00", "Payday"), ("/env/visa", "350.00", "Visa envelope")):
        go(p, path)
        check("W1 %s says the same" % what, want in text(p), text(p))
    ctx.close()


def w2(browser):
    hub = books()
    ctx, p = open_app(browser, hub)
    typed(p, "elec", "300")
    ask = text(p, "[data-bill-ask]")
    check("W2 a bill typed before its date asks if it is the bill", "Is this the Electricity bill" in ask, text(p))
    shot(p, "w2_ask")
    tap(p, "[data-bill-ask] [data-answer=yes]")
    go(p, "/")
    check("W2 yes: it is not expected or short any more", hub.row("payments", "bill-2027-01-elec").get("kind") == "bill" and "Electricity" not in text(p, "#next-card"), text(p, "#next-card"))
    ctx.close()


def w3(browser):
    hub = books()
    share(hub, "allow", 300)
    pay(hub, "cashspent", "allow", 200)
    hub.put("settings", {"id": "room_2027-01", "value": "600"})
    ctx, p = open_app(browser, hub)
    go(p, "/env/allow")
    first = text(p, "main .list .row-link")
    check("W3 nothing in the account: Add from room comes first", first.startswith("Add from room"), first)
    go(p, "/share/allow")
    check("W3 the share screen offers the room", p.locator("#share-room").count() == 1, text(p))
    tap(p, "[data-pick=share]")
    p.locator("#share-amount").fill("500")
    tap(p, "#share-from")
    ask = text(p, "#share-over")
    check("W3 more than the account holds is questioned", "-200.00" in ask and hub.row("vshares", "from_2027-01_allow").get("amount") in (300, "300"), ask)
    shot(p, "w3_share")
    tap(p, "#share-over [data-answer=yes]")
    check("W3 Add from room opens with the amount", p.locator("#room-amount").count() == 1 and p.locator("#room-amount").input_value() in ("200", "200.00"), p.url)
    go(p, "/move?from=allow&to=visa")
    p.locator("#mv-amount").fill("200")
    p.wait_for_timeout(300)
    check("W3 Move money to the card warns and offers the room", "below zero" in text(p, "#mv-result") and p.locator("#mv-room").count() == 1, text(p, "#mv-result"))
    ctx.close()


def w4(browser):
    hub = books()
    pay(hub, "c1", "visa", 180, acct="visa", vis="food")
    ctx, p = open_app(browser, hub)
    month = text(p, "#next-card")
    check("W4 Month: only the part inside the share waits for payday", "Card owes 530.00, 230.00 still to cover." in month, month)
    go(p, "/next")
    check("W4 /next says the same", "Still to cover 230.00" in text(p), text(p))
    go(p, "/visa")
    check("W4 Visa says the same", "230.00" in text(p, "#visa-move") and "next payday pays it" not in text(p), text(p, "#visa-move"))
    ctx.close()


def w5(browser):
    hub = books()
    msg(hub, "bal", "شراء\nبطاقة:9999\nمبلغ: SAR 10.00\nلدى:SHOP\nرصيد:4840.00 SAR\n02-01-2027 09:00", "2027-01-02T06:00:00.000Z")
    msg(hub, "o", "حوالة صادرة بين حساباتك\nب:SR 40\nمن:1111\nل:2222\n02/01/27 10:00", "2027-01-02T07:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/next")
    check("W5 the title matches the card he tapped", text(p, "main .page-title") == "What is short", text(p))
    go(p, "/move")
    p.locator("#mv-amount").fill("50")
    p.wait_for_timeout(300)
    check("W5 no After line before a source is picked", "After:" not in text(p, "#mv-result"), text(p, "#mv-result"))
    go(p, "/visa")
    check("W5 the bank line says credit left", "credit left" in text(p, "#bank-check").lower(), text(p, "#bank-check"))
    go(p, "/inbox")
    check("W5 Bank messages mentions unsorted charges", "not sorted" in text(p, "#inbox-unsorted"), text(p))
    tap(p, '[data-sms="o"] .sms-nothing')
    go(p, "/x")
    go(p, "/inbox")
    check("W5 a dismissed transfer reads Dismissed", "Dismissed" in text(p, '#sms-done [data-sms="o"]'), text(p, "#sms-done"))
    ctx.close()


def w6(browser):
    hub = books()
    hub.put("settings", {"id": "visa_extra_env", "value": "elec"})
    ctx, p = open_app(browser, hub)
    go(p, "/room/allow")
    check("W6 a line says what room is and who pays it", "paid from next payday's Electricity" in text(p), text(p))
    tap(p, "#room-set")
    p.locator("#room-input").fill("9000")
    tap(p, "#room-save")
    check("W6 room above the free credit is questioned", "credit left" in text(p, "#room-high") and not hub.row("settings", "room_2027-01").get("value"), text(p))
    tap(p, "#room-high [data-answer=yes]")
    p.locator("#room-input").fill("600")
    tap(p, "#room-save")
    check("W6 one tap back to where he came from", href(p, "#room-return").startswith("#/room/allow"), text(p))
    shot(p, "w6_room")
    pay(hub, "r", "visa", 70, acct="visa", vis="no")
    p.evaluate("()=>window.dispatchEvent(new Event('online'))")
    p.wait_for_timeout(900)
    go(p, "/next")
    said = text(p, "#room-next")
    check("W6 room used this month is called this month's", not said or "this month's room" in said, said)
    check("W6 and the line is there", "this month's room" in said, text(p))
    ctx.close()


def w7(browser):
    hub = books()
    hub.put("moves", {"id": "m1", "date": "2027-01-02", "from_env": "allow", "from_acct": "main", "to_env": "gifts", "to_acct": "main", "amount": 200})
    ctx, p = open_app(browser, hub)
    row = text(p, 'a.env[href="#/env/allow"]')
    check("W7 says why it is lower", "of 500, 200 moved out" in row, row)
    ctx.close()


def w8(browser):
    hub = books()
    hub.put("moves", {"id": "m1", "date": "2027-01-02", "from_env": "", "from_acct": "house", "to_env": "", "to_acct": "main", "amount": 500})
    ctx, p = open_app(browser, hub)
    line = text(p, "#account-short")
    check("W8 the account that cannot pay the bill, and the bill", "House: " in line and "short, Electricity" in line, text(p, "#next-card"))
    card = p.locator("#next-card").bounding_box()["height"]
    daily = p.locator(".daily").first.bounding_box()["height"] if p.locator(".daily").count() else 400
    check("W8 the status card stays under the allowance card's height", card < daily, (card, daily))
    shot(p, "w8_month")
    ctx.close()


def w9(browser):
    hub = books()
    pay(hub, "c1", "visa", 500, acct="visa", vis="food")
    ctx, p = open_app(browser, hub)
    check("W9 Month points to Payday on payday morning", "Payday" in text(p, "#move-banner") and href(p, "#move-banner") == "#/payday/transfers", text(p, "#move-banner"))
    go(p, "/payday/transfers")
    extra = href(p, "#visa-extra")
    check("W9 Add extra money opens with the missing amount", "amount=" in extra, extra)
    go(p, "/add")
    first = p.locator("main [data-env]:visible").evaluate_all("els=>els.map(e=>e.dataset.env)")
    check("W9 an empty envelope is not among the first", "none" not in first, first)
    go(p, "/add?env=gifts")
    p.locator("#pay-amount").fill("150")
    p.wait_for_timeout(300)
    check("W9 going below zero is said", "below zero" in text(p, "#pay-from-note"), text(p, "#pay-from-note"))
    ctx.close()

    hub = books()
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 5000})
    hub.put("payments", {"id": "had", "date": "2026-12-24", "env": "gifts", "acct": "main", "amount": -700, "kind": "opening", "source": "app"})
    hub.put("settings", {"id": "visa_pay_acct", "value": "main"})
    ctx, p = open_app(browser, hub)
    go(p, "/payday/transfers")
    was = text(p, "#visa-before")
    hub.put("moves", {"id": "extra", "date": "2027-01-03", "from_env": "gifts", "from_acct": "main", "to_env": "visa", "to_acct": "visa", "amount": 300})
    p.evaluate("()=>window.dispatchEvent(new Event('online'))")
    p.wait_for_timeout(900)
    go(p, "/x")
    go(p, "/payday/transfers")
    now = text(p, "#visa-before")
    check("W9 the leave it there line follows the money", "700.00" in was and "400.00" in now, (was, now))
    ctx.close()


def x1(browser):
    hub = books()
    pay(hub, "t1", "gifts", 100, date="2027-01-03")
    msg(hub, "m", "حوالة داخلية صادرة\nبـSR 100\nمن1111\nلـ7777;SOMEONE\n03/01/27 09:00")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    asked = tap(p, "main .sms [data-answer=no]")
    p.wait_for_timeout(900)
    made = hub.live("payments", lambda r: r["id"] not in ("lim", "old", "t1"))
    check("X1 No means not that one: it asks for the envelope, and logs nothing by itself", asked and not made and hub.row("sms", "m").get("status") in ("", "review", "waiting", "unread"), (asked, made, hub.row("sms", "m").get("status")))
    ctx.close()


def x2(browser):
    hub = books()
    hub.put("moves", {"id": "mv", "date": "2027-01-03", "from_env": "", "from_acct": "house", "to_env": "", "to_acct": "main", "amount": 70, "note": "typed"})
    msg(hub, "h", "حوالة صادرة بين حساباتك\nب:SR 70\nالرسوم:SR 0.50\nمن:2222\nل:1111")
    ctx, p = open_app(browser, hub)
    fees = [r for r in hub.live("payments") if r["id"].startswith("fee-")]
    check("X2 a fee found while reading carries the message's date", len(fees) == 1 and str(fees[0].get("date")).startswith("2027-01-03"), fees)
    ctx.close()

    # the two messages of one transfer, beside the move he already made
    hub = books()
    hub.put("accounts", {"id": "snb", "sms": "4444 snb"})
    hub.put("moves", {"id": "mv", "date": "2027-01-03", "from_env": "", "from_acct": "snb", "to_env": "", "to_acct": "other", "amount": 1000, "note": "typed"})
    msg(hub, "o", "حوالة صادرة محلية ب1000.58 SAR\nل*3355 SOMEONE\n03/01/27 09:00", sender="SNB-AlAhli")
    msg(hub, "i", "حوالة واردة محلية 1000 SAR\nمن SOMEONE\nلـ*3355\n27-01-03 09:02", sender="Alinma")
    ctx, p = open_app(browser, hub)
    p.wait_for_timeout(900)
    fees = [r for r in hub.live("payments") if r["id"].startswith("fee-")]
    check("X2 a fee found between two messages carries their date", len(fees) == 1 and str(fees[0].get("date")).startswith("2027-01-03"), fees)
    ctx.close()


def x3(browser):
    hub = books()
    pay(hub, "t1", "gifts", 40, date="2027-01-03", acct="visa")
    msg(hub, "m", buy("40.00", "1111", "SHOP"))
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    ask = text(p, "main .sms")
    check("X3 typed as Visa, the bank names an account: asked and said", "paid by the Visa" in ask, ask or hub.row("sms", "m"))
    tap(p, "main .sms [data-answer=yes]")
    p.wait_for_timeout(900)
    got = [r.get("acct") for r in hub.live("payments", lambda r: float(r.get("amount") or 0) == 40)]
    check("X3 one payment, from the bank's account", got == ["main"], got)
    ctx.close()


def x4(browser):
    # a transfer with a fee: confirmed after the first message, then the second comes
    hub = books()
    hub.put("accounts", {"id": "snb", "sms": "4444 snb"})
    msg(hub, "o", "حوالة صادرة محلية ب1000.58 SAR\nل*3355 SOMEONE\n03/01/27 09:00", sender="SNB-AlAhli")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    tap(p, ".sms-confirm")
    msg(hub, "i", "حوالة واردة محلية 1000 SAR\nمن SOMEONE\nلـ*3355\n27-01-03 09:02", sender="Alinma")
    p.evaluate("()=>window.dispatchEvent(new Event('online'))")
    p.wait_for_timeout(1800)
    out = sum(float(r["amount"]) for r in hub.live("moves")) + sum(float(r["amount"]) for r in hub.live("payments", lambda r: r["id"].startswith("fee-")))
    check("X4 the fee is not credited to the other account", abs(out - 1000.58) < 0.005 and [float(r["amount"]) for r in hub.live("moves")] == [1000.0], (hub.live("moves"), hub.live("payments", lambda r: r["id"].startswith("fee-"))))
    ctx.close()

    # payday: an own transfer that matches no tick is asked about
    hub = books()
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    msg(hub, "p", "حوالة صادرة بين حساباتك\nب:SR 33\nمن:1111\nل:2222\n25/01/27 10:00", "2027-01-25T07:00:00.000Z")
    ctx, p = open_app(browser, hub, "2027-01-25T13:00:00+03:00")
    check("X4 an extra own transfer on payday asks", hub.row("sms", "p").get("status") == "move", hub.row("sms", "p"))
    ctx.close()

    # the payday's own second hop, from the paying account on to another, is not asked about
    hub = books()
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    hub.put("budgets", {"id": "2027-02_fuel", "month": "2027-02", "env": "fuel", "amount": 400})
    hub.put("settings", {"id": "visa_pay_acct", "value": "main"})
    msg(hub, "p", "حوالة صادرة بين حساباتك\nب:SR 400\nمن:1111\nل:2222\n25/01/27 10:00", "2027-01-25T07:00:00.000Z")
    ctx, p = open_app(browser, hub, "2027-01-25T13:00:00+03:00")
    check("X4 the payday's second hop is still nothing to log", hub.row("sms", "p").get("status") == "move-ok", hub.row("sms", "p"))
    ctx.close()

    # after Undo one row never takes two messages
    hub = books()
    pay(hub, "bill-2027-01-elec", "elec", 300, date="2027-01-02", acct="house", kind="bill", confirmed="yes")
    out = "حوالة داخلية صادرة\nبـSR 300\nمن2222\nلـ7777;SOMEONE\n%s"
    msg(hub, "a", out % "03/01/27 09:00")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    tap(p, "main .sms [data-answer=yes]")
    p.wait_for_timeout(500)
    go(p, "/x")
    go(p, "/inbox")
    tap(p, '#sms-done [data-sms="a"] button:has-text("Undo")')
    p.locator('#sms-done [data-sms="a"] button').last.tap()
    p.wait_for_timeout(900)
    msg(hub, "b", out % "03/01/27 09:30")
    p.evaluate("()=>window.dispatchEvent(new Event('online'))")
    p.wait_for_timeout(1500)
    go(p, "/x")
    go(p, "/inbox")
    for sel in ('[data-sms="b"] [data-answer=yes]', '[data-sms="a"] button:has-text("Yes, it is")', '[data-sms="a"] [data-answer=yes]'):
        tap(p, sel)
        go(p, "/x")
        go(p, "/inbox")
    p.wait_for_timeout(900)
    refs = [hub.row("sms", i).get("ref") for i in "ab" if hub.row("sms", i).get("ref")]
    check("X4 one row never takes two messages", len(refs) == len(set(refs)), [(hub.row("sms", i).get("status"), hub.row("sms", i).get("ref")) for i in "ab"])
    ctx.close()

    # a closed month's charge sorted onto a Car entry leaves that month alone
    hub = books()
    hub.put("months", {"id": "2027-01", "status": "closed", "salary": 5000})
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    pay(hub, "ch", "visa", 60, date="2027-01-10", acct="visa", source="sms")
    pay(hub, "car-fuel-1", "fuel", 60, date="2027-01-10", source="car")
    ctx, p = open_app(browser, hub, "2027-02-03T10:00:00+03:00")
    before = json.dumps([{k: r.get(k) for k in ("id", "env", "acct", "amount", "vis", "del")} for r in hub.live("payments")], sort_keys=True)
    go(p, "/visa")
    tap(p, '[data-env="fuel"]') or tap(p, '[data-pick="fuel"]')
    tap(p, "#ask [data-merge]")
    p.wait_for_timeout(900)
    after = json.dumps([{k: r.get(k) for k in ("id", "env", "acct", "amount", "vis", "del")} for r in hub.live("payments")], sort_keys=True)
    check("X4 a closed month is not changed by sorting onto a Car entry", before == after, after)
    ctx.close()


def x5(browser):
    hub = books()
    msg(hub, "m", buy("45.00", "1111", "SHOP"))
    ctx, p = open_app(browser, hub)
    typed(p, "gifts", "45")
    ask = text(p, "[data-sms-ask]")
    check("X5 typed while its message waits: Same payment?", "Same payment?" in ask, text(p))
    shot(p, "x5_ask")
    tap(p, "[data-sms-ask] [data-answer=yes]")
    p.wait_for_timeout(900)
    got = hub.live("payments", lambda r: float(r.get("amount") or 0) == 45)
    check("X5 counted once", len(got) == 1 and hub.row("sms", "m").get("status") == "matched", (got, hub.row("sms", "m")))
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    only = os.environ.get("ONLY")
    for f in (w1, w2, w3, w4, w5, w6, w7, w8, w9, x1, x2, x3, x4, x5):
        if only and f.__name__ not in only.split(","):
            continue
        try:
            f(browser)
        except Exception as e:
            check(f.__name__ + " ran", False, repr(e).split("Call log")[0])
    browser.close()
check("no console errors", not errors, errors[:3])
print("\n%d/%d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
