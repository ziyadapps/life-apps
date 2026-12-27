"""Browser test, made-up data, the screens: the Month card and rows, Add spending, Move money
(also with the keyboard open), the envelope page, the Visa screen, payday, More, bank message
cards, tap targets, a long Arabic name and an empty sheet.
Run: python3 test/browser_screens.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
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


LONG = "مصاريف العائلة الكبيرة والمناسبات السنوية المختلفة جدا"


def books(extra=True):
    hub = Hub()
    for i, v in (("start_month", "2027-01"), ("payday_bills", "done"), ("salary_acct", "main")):
        hub.put("settings", {"id": i, "value": v})
    accts = (("main", "Main", "bank"), ("wallet", "Wallet", "bank"), ("save", "Savings", "bank"), ("purse", "Cash", "cash"), ("visa", "Visa", "bank"))
    for i, (a, name, kind) in enumerate(accts):
        hub.put("accounts", {"id": a, "name": name, "bank": "One", "type": kind, "order": i + 1, "active": "yes"})
    envs = [("mine", "Allowance", "spending", "wallet", 1000), ("food", "Eating Out", "spending", "main", 900),
            ("gifts", "Gifts", "spending", "main", 100), ("long", LONG, "spending", "main", 50),
            ("fun", "Fun", "spending", "main", 300), ("buy", "Purchases", "spending", "main", 500),
            ("laundry", "Laundry", "spending", "main", 80), ("kit", "Kitchen", "spending", "main", 60),
            ("kept", "Kept", "spending", "main", 0),
            ("rent", "Rent", "fund", "save", 2000), ("visa", "Visa", "fund", "visa", 0), ("remaining", "Remaining", "remaining", "main", 0)]
    for i, (e, name, kind, acct, amt) in enumerate(envs):
        row = {"id": e, "name": name, "kind": kind, "home_acct": acct, "standard": amt, "order": i + 1, "active": "yes", "group": "Funds" if kind == "fund" else "Living"}
        if e == "visa":
            row.update(target=9000)
        if e == "rent":
            row.update(target=12000)
        hub.put("envelopes", row)
        if kind != "remaining":
            hub.put("budgets", {"id": "2027-01_" + e, "month": "2027-01", "env": e, "amount": amt})
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 9000})

    def pay(i, date, env, amount, **x):
        hub.put("payments", dict({"id": i, "date": date, "env": env, "amount": amount, "kind": "spend", "source": "sms", "note": "Corner Shop"}, **x))

    pay("lim", "2026-12-24", "visa", -9000, acct="visa", kind="income", source="app")
    # the food share is all on the card side, the fun share is half sent
    hub.put("vshares", {"id": "from_2027-01_food", "env": "food", "month": "2027-01", "mode": "from", "amount": 900})
    hub.put("vshares", {"id": "from_2027-01_fun", "env": "fun", "month": "2027-01", "mode": "from", "amount": 200})
    hub.put("moves", {"id": "vp1-2027-01-food-main", "date": "2026-12-24", "from_env": "food", "from_acct": "main", "to_env": "food", "to_acct": "wallet", "amount": 900, "vshare": "park"})
    hub.put("moves", {"id": "vp2-2027-01-food-wallet", "date": "2026-12-24", "from_env": "food", "from_acct": "wallet", "to_env": "visa", "to_acct": "visa", "amount": 900, "vshare": "yes"})
    hub.put("moves", {"id": "r1", "date": "2026-12-24", "from_env": "rent", "from_acct": "save", "to_env": "visa", "to_acct": "visa", "amount": 2000})
    if extra:
        pay("g", "2026-12-25", "gifts", 340)
        pay("l", "2026-12-26", "long", 75)
    # money of this envelope that really sits in another account
    hub.put("moves", {"id": "k1", "date": "2026-12-25", "from_env": "mine", "from_acct": "wallet", "to_env": "kept", "to_acct": "save", "amount": 400})
    for i in range(3):
        pay("f%d" % i, "2026-12-2%d" % (5 + i), "fun", 1, note="Cinema")
        pay("fo%d" % i, "2026-12-2%d" % (5 + i), "visa", 2, acct="visa", vis="food")
    hub.put("purchases", {"id": "t", "env": "buy", "name": "Sofa part", "price": 310, "by": "2027-01-09", "type": "instalment", "status": ""})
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


def flat(s):
    return " ".join(s.split())


def small_targets(p):
    """anything he taps that is under 44 px high; a tick is tapped through its whole row"""
    return p.evaluate("""()=>[...document.querySelectorAll('main a, main button, main select, main summary, main input:not([type=checkbox]), .tabbar a')]
      .filter(e=>e.offsetParent && e.getBoundingClientRect().height<43.5).map(e=>e.tagName+' '+(e.textContent||e.id).trim().slice(0,30))""")


def pressed(p, group):
    return p.eval_on_selector_all('%s [aria-pressed=true]' % group, "els => els.map(e => e.textContent)")


def month(browser):
    hub = books()
    hub.put("sms", {"id": "w", "text": "x", "kind": "purchase", "amount": 5, "date": "2026-12-27", "merchant": " , ", "what": "A", "status": "review", "reason": "spend", "acct": "main", "read": "yes"})
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    head = flat(text(p, "#next-card"))
    check("card: a short headline, then a line for each envelope", head.startswith("2 envelopes short Gifts 240.00 ") and p.locator("#next-card .nc-row").count() == 2, head)
    check("card: a long name keeps to one line, its amount whole", p.eval_on_selector_all("#next-card .nc-row", "r=>r.every(x=>x.offsetHeight<30)") and "25.00" in head, head)
    h = p.evaluate("()=>{const d=document.querySelector('.daily');return [document.querySelector('#next-card').offsetHeight, d?d.offsetHeight:280]}")
    check("card: not taller than the allowance card", h[0] <= h[1], h)
    check("waiting messages come first", p.evaluate("()=>!!(document.querySelector('#sms-banner').compareDocumentPosition(document.querySelector('#next-card'))&4)"))
    food = flat(text(p, 'a.env[href="#/env/food"]'))
    check("a row hides the side that is 0", "Visa left" in food and "In account" not in food, food)
    buy = flat(text(p, 'a.env[href="#/env/buy"]'))
    check("money promised to a dated purchase is marked", "310.00 promised: Sofa part, 9 Jan" in buy, buy)
    rent = flat(text(p, 'a.env[href="#/env/rent"]'))
    check("borrowed rent stays in sight", "borrowed 2,000.00" in rent and p.locator("#empty-list a[href='#/env/rent']").count() == 0, rent)
    check("Month: nothing small to tap", not small_targets(p), small_targets(p))
    narrow(p, "month")
    shot(p, "screens_month")

    go(p, "/env/food")
    order = p.evaluate("()=>[...document.querySelectorAll('.env-actions, .row-link, #sums, .two-hero')].map(e=>e.id||e.classList[e.classList.length-1])")
    check("envelope page: figures, then actions, then the rest", order.index("env-actions") < order.index("share-row") and order[-1] == "sums", order)
    env = text(p)
    check("sums are folded", "How this adds up" in env and "Budget this month" not in env, env)
    check("no envelope moved to itself by name", "Eating Out to Eating Out" not in env and "Set aside for the Visa: Main to Wallet" in env and "Paid to the Visa" in env, env)
    titles = p.eval_on_selector_all("main .row-link .row-title", "e=>e.map(x=>x.textContent)")
    check("the shop is the title", "Corner Shop" not in env or "Payment" not in titles, titles)
    check("envelope page: nothing small to tap", not small_targets(p), small_targets(p))
    color = p.eval_on_selector("#env-move", "e=>getComputedStyle(e).color")
    check("link buttons are the app's colour", color != "rgb(0, 0, 238)", color)
    go(p, "/env/rent")
    check("back link is a full target", p.eval_on_selector(".back", "e=>e.getBoundingClientRect().height>=43.5"))

    go(p, "/next")
    check("/next: nothing small to tap", not small_targets(p), small_targets(p))
    go(p, "/more")
    more = text(p)
    check("More: three groups, no old books", all(x in more for x in ("Daily", "Monthly", "Setup")) and "old books" not in more and more.index("Daily") < more.index("Move money") < more.index("Monthly") < more.index("Payday") < more.index("Setup"), more)
    go(p, "/inbox")
    title = p.locator('[data-sms="w"] .row-title').inner_text()
    check("message title has no stray comma", not title.rstrip().endswith(","), title)
    check("messages: nothing small to tap", not small_targets(p), small_targets(p))
    ctx.close()


def add(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    go(p, "/add")
    check("add: titled Add spending", "Add spending" in text(p), text(p))
    chips = p.eval_on_selector_all('[aria-label="Envelope"] [data-env]', "e=>e.filter(x=>!x.hidden).map(x=>x.dataset.env)")
    check("six most used first, the card not among them", len(chips) == 6 and set(chips[:2]) == {"food", "fun"} and "visa" not in chips, chips)
    p.locator("#env-more").tap()
    check("More shows the rest", p.locator('[aria-label="Envelope"] [data-env]:visible').count() == 12)

    p.locator('[data-env="fun"]').tap()
    check("paid from names the envelope's account", p.eval_on_selector("#pay-acct", "s=>s.options[s.selectedIndex].text") == "Main" and pressed(p, "#pay-quick") == ["Main"], pressed(p, "#pay-quick"))
    p.fill("#pay-amount", "7")
    p.locator(".save-bar button").tap()
    p.wait_for_timeout(700)
    rows = [r for r in hub.t["payments"].values() if float(r.get("amount") or 0) == 7]
    check("left alone, it is saved as before: no account named", len(rows) == 1 and rows[0].get("acct", "") == "", rows)

    for env_id, why in (("gifts", "below zero"), ("food", "all on the card"), ("visa", "the card itself")):
        go(p, "/add")
        if p.locator("#env-more").count():
            p.locator("#env-more").tap()
        p.locator('[data-env="%s"]' % env_id).tap()
        p.fill("#pay-amount", "9")
        check("%s: nothing is picked, the Visa least of all" % why, pressed(p, "#pay-quick") == [] and p.input_value("#pay-acct") == "", pressed(p, "#pay-quick"))
        p.locator(".save-bar button").tap()
        p.wait_for_timeout(400)
        check("%s: Save waits for where it was paid from" % why, "Tap where you paid from" in text(p) and p.locator("#pay-amount").count() == 1, text(p))
    p.locator('[data-pick="cash"]').tap()
    p.locator(".save-bar button").tap()
    p.wait_for_timeout(700)
    rows = [r for r in hub.t["payments"].values() if float(r.get("amount") or 0) == 9]
    check("Cash in one tap", len(rows) == 1 and rows[0]["acct"] == "purse", rows)

    go(p, "/add")
    p.locator('[data-env="food"]').tap()
    p.locator('[data-pick="visa"]').tap()
    p.fill("#pay-amount", "11")
    hub.put("payments", {"id": "other", "date": "2026-12-27", "env": "fun", "amount": 1, "kind": "spend", "source": "app", "note": "Elsewhere"})
    sync(p)
    p.locator("#stale").tap()
    p.wait_for_timeout(500)
    check("new data keeps envelope, card and amount", pressed(p, "#pay-quick") == ["Visa"] and p.input_value("#pay-amount") == "11" and pressed(p, '[aria-label="Envelope"]') == ["Eating Out"], (pressed(p, "#pay-quick"), pressed(p, '[aria-label="Envelope"]')))
    check("add: nothing small to tap", not small_targets(p), small_targets(p))
    narrow(p, "add")
    shot(p, "screens_add")
    p.set_viewport_size({"width": 390, "height": 460})
    p.locator("#pay-amount").focus()
    p.locator(".save-bar button").scroll_into_view_if_needed()
    box = p.locator(".save-bar button").bounding_box()
    check("add, keyboard open: Save can be reached", box["y"] >= 0 and box["y"] + box["height"] <= 461, box)
    ctx.close()


def move(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    go(p, "/move?from=gifts")
    check("a short envelope starts in To", p.input_value("#mv-to-env") == "gifts" and p.input_value("#mv-from-env") == "" and p.input_value("#mv-amount") == "240.00")
    go(p, "/move")
    check("opened plain: the shortest is already in To", p.input_value("#mv-to-env") == "gifts", p.input_value("#mv-to-env"))
    check("balances on both sides", "Gifts has -240.00." in text(p, "#mv-to-has") and "Main has " in text(p, "#mv-to-has"), text(p, "#mv-to-has"))
    p.locator("#mv-from-env").select_option("kept")
    check("takes from the account that holds the money", p.input_value("#mv-from-acct") == "save", p.input_value("#mv-from-acct"))
    p.fill("#mv-amount", "100")
    res = flat(text(p, "#mv-result"))
    check("says what both will be, and the transfer", "Kept 400.00 becomes 300.00" in res and "Gifts -240.00 becomes -140.00" in res and "Transfer it in your bank apps: Savings to Main" in res, res)
    check("no question about shares here", p.locator("#mv-vshare").is_hidden())

    p.locator("#mv-from-env").select_option("food")
    res = flat(text(p, "#mv-result"))
    check("money already on the card is said", "Only 0.00 of Eating Out is in an account." in res and "already on the Visa" in res, res)
    p.locator(".save-bar button").tap()
    p.wait_for_timeout(500)
    check("and nothing is saved", p.locator("#mv-amount").count() == 1 and not [r for r in hub.t["moves"].values() if r.get("to_env") == "gifts"])
    check("offers envelopes that have it", p.locator("#mv-instead button").count() > 0, res)
    narrow(p, "move, blocked")
    shot(p, "screens_move_card")
    pick = p.locator("#mv-instead button").first.get_attribute("data-from")
    p.locator("#mv-instead button").first.tap()
    check("one tap takes it from there", p.input_value("#mv-from-env") == pick and p.input_value("#mv-from-acct") != "", pick)
    p.locator("#mv-from-env").select_option("kept")
    check("the refusal goes with the choice", "cannot be moved" not in text(p), text(p))

    # the keyboard takes the lower half: the amount and its result stay above it
    p.set_viewport_size({"width": 390, "height": 460})
    p.locator("#mv-amount").focus()
    p.wait_for_timeout(600)
    a, r = p.locator("#mv-amount").bounding_box(), p.locator("#mv-result .note.result").bounding_box()
    check("keyboard open: amount and result line in sight", a["y"] >= 50 and r["y"] + r["height"] <= 300, (a, r))
    shot(p, "screens_move_keyboard")
    p.set_viewport_size({"width": 390, "height": 844})
    check("move: nothing small to tap", not small_targets(p), small_targets(p))
    p.locator(".save-bar button").tap()
    p.wait_for_timeout(700)
    check("saved from the right account", [(x["from_acct"], x["to_acct"]) for x in hub.t["moves"].values() if x.get("to_env") == "gifts"] == [("save", "main")])

    go(p, "/move")
    p.locator("#mv-from-env").select_option("fun")
    p.locator("#mv-to-env").select_option("visa")
    check("extra or share: asked while part of the share is unsent", p.locator("#mv-vshare").is_visible())
    p.locator("#mv-from-env").select_option("food")
    check("not asked once it is all sent", p.locator("#mv-vshare").is_hidden())
    ctx.close()


def visa(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    go(p, "/visa")
    t = text(p)
    check("Send now comes first", t.index("Send now") < t.index("Card balance") < t.index("Room,"), t)
    check("done rows are folded", "Moved (" in t and p.locator("#visa-done input:visible").count() == 0, t)
    p.locator("#visa-done summary").tap()
    before = [x["id"] for x in hub.t["moves"].values() if not x["del"]]
    p.locator('#visa-done input[data-share="food"]').tap()
    p.wait_for_timeout(500)
    check("untick has Undo", p.locator("#undo").count() == 1 and "Unticked Eating Out 900.00" in text(p, "#undo"), text(p, "#undo"))
    p.locator("#undo button").tap()
    p.wait_for_timeout(900)
    check("Undo puts it back", sorted(x["id"] for x in hub.t["moves"].values() if not x["del"]) == sorted(before))
    check("Visa: nothing small to tap", not small_targets(p), small_targets(p))
    narrow(p, "visa")
    ctx.close()


def payday(browser):
    hub = books(extra=False)
    hub.t["moves"] = {}
    # salary lands apart from the account the card is paid from, so there is a card transfer to tick
    hub.put("settings", {"id": "salary_acct", "value": "save"})
    hub.put("settings", {"id": "visa_pay_acct", "value": "main"})
    ctx, p = open_app(browser, hub, "2026-12-24T10:00:00+03:00")
    go(p, "/payday/transfers")
    t = text(p)
    check("card block first, then the cash", t.index("Card money") < t.index("Cash for envelopes") and "Send card money to" in t, t)
    n = p.locator("input.tick:not(:checked)").count()
    check("Done says what is still unticked", "Done, %d not ticked" % n in text(p) and "Still unticked:" in text(p, "#unticked"), text(p))
    p.locator('[data-step="send"]').tap()
    p.wait_for_timeout(700)
    check("and counts down", "Done, %d not ticked" % (n - 1) in text(p), text(p))
    check("payday: nothing small to tap", not small_targets(p), small_targets(p))
    narrow(p, "payday")
    ctx.close()

    hub = books()
    hub.put("sms", {"id": "w", "text": "x", "kind": "purchase", "amount": 5, "date": "2027-01-20", "merchant": "Late One", "what": "A", "status": "review", "reason": "spend", "acct": "main", "read": "yes"})
    hub.put("advances", {"id": "2027-01_food", "env": "food", "month": "2027-01", "amount": 100})
    hub.put("settings", {"id": "room_2027-01", "value": "500"})
    ctx, p = open_app(browser, hub, "2027-01-25T10:00:00+03:00")
    go(p, "/payday/close")
    t = text(p)
    check("closing lists the waiting messages", "1 bank message still waiting" in t and "Late One" in t, t)
    # 100 of room was given to an envelope that has spent 6 of its 900 share: the unused room is not carried
    check("closing does not count expired room", "894.00 on the Visa" in text(p, '[data-carry="food"]'), t)
    ctx.close()


def designer(browser):
    """the designer's round: carry over, covering a short envelope, the keyboard, words, back links, bank check"""
    hub = books()
    # a committed envelope with plenty of cash: never offered to cover another
    hub.put("envelopes", {"id": "promise", "name": "Promised", "kind": "spending", "home_acct": "main", "standard": 5000, "order": 20, "active": "yes", "group": "Committed"})
    hub.put("budgets", {"id": "2027-01_promise", "month": "2027-01", "env": "promise", "amount": 5000})
    for a in hub.t["accounts"].values():
        if a["id"] == "visa":
            a["sms"] = "9999"
    hub.put("sms", {"id": "b", "text": "شراء\nبطاقة:9999\nمبلغ:SAR 6.00\nلدى:SHOP\nرصيد:100.00 SR\n26-12-2026 10:00", "status": "posted", "ref": "fo1", "amount": 6, "date": "2026-12-26"})
    hub.put("sms", {"id": "w", "text": "x", "kind": "purchase", "amount": 5, "date": "2026-12-27", "merchant": "Shop", "what": "A", "status": "review", "reason": "spend", "acct": "main", "read": "yes"})
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    back = lambda: flat(text(p, "main .back"))
    top = lambda sel: p.locator(sel).first.bounding_box()

    p.locator('a.env[href="#/env/gifts"]').tap()
    p.wait_for_timeout(400)
    check("back: the envelope opened from Month says Month", back() == "\u2039 Month", back())
    p.locator("#env-short").tap()
    p.wait_for_timeout(400)
    check("back: Move money names the envelope", back() == "\u2039 Gifts", back())
    chips = p.eval_on_selector_all("#mv-from-chips button", "e=>e.map(x=>x.dataset.from)")
    check("From chips while From is empty, never a committed, bill or fund envelope", 0 < len(chips) <= 3 and not set(chips) & {"promise", "rent", "visa", "gifts"}, chips)
    order = [top("#mv-amount")["y"], top("#mv-result")["y"], top("#mv-from-env")["y"]]
    check("amount, then the result, then From", order == sorted(order), order)
    if not chips:
        chips = ["mine"]
        check("the chips are there to tap", False)
        p.locator("#mv-from-env").evaluate("e=>e.insertAdjacentHTML('afterend','<i id=mv-from-chips><button>stub</button></i>')")
    a, c, save = top("#mv-amount"), top("#mv-from-chips"), top(".save-bar button")
    check("amount and chips above the button", a["y"] > 0 and c["y"] + c["height"] <= save["y"], (a, c, save))
    p.set_viewport_size({"width": 390, "height": 450})
    p.locator("#mv-amount").tap()
    p.wait_for_timeout(700)
    c, save = top("#mv-from-chips"), top(".save-bar button")
    check("keyboard open: chips above the button", top("#mv-amount")["y"] >= 50 and c["y"] + c["height"] <= save["y"], (c, save))
    shot(p, "designer_move_keyboard")
    p.locator("#mv-amount").blur()
    p.set_viewport_size({"width": 390, "height": 844})
    p.locator("#mv-from-chips button").first.tap()
    if p.locator("#mv-from-chips i, i#mv-from-chips").count():
        p.locator("#mv-from-env").select_option("mine")
    res, save = top("#mv-result .note.result"), top(".save-bar button")
    check("after the chip the result is above the button", res["y"] + res["height"] <= save["y"], (res, save))
    options = p.eval_on_selector_all("#mv-from-env option, #mv-from-acct option", "e=>e.map(x=>x.textContent)")
    check("words: the two empty choices", "No envelope (bank transfer only)" in options and "No bank transfer" in options, options)
    check("words: the list is short enough to read", any(o.endswith(" + 900.00 Visa") for o in options) or any(" Visa" in o and "on the Visa" not in o for o in options), options)
    p.locator(".save-bar button").tap()
    p.wait_for_timeout(900)
    moved = [r for r in hub.t["moves"].values() if r.get("to_env") == "gifts"]
    check("two taps cover it: chip, then Move money", len(moved) == 1 and float(moved[0]["amount"]) == 240 and moved[0]["from_env"] == chips[0], moved)

    go(p, "/")
    go(p, "/env/food")
    p.locator("#env-add").tap()
    p.wait_for_timeout(400)
    check("back: Add names the envelope", back() == "\u2039 Eating Out", back())
    p.locator("main .back").tap()
    p.wait_for_timeout(400)
    check("back: and returning says Month again", back() == "\u2039 Month" and "#/env/food" in p.url, (back(), p.url))
    p.locator(".tabbar a[href='#/more']").tap()
    p.wait_for_timeout(300)
    p.locator("main a[href='#/visa']").first.tap()
    p.wait_for_timeout(400)
    check("back: the Visa screen from More says More", back() == "\u2039 More", back())
    check("words: the Visa section", "Pay the card" in text(p), text(p))

    go(p, "/inbox")
    check("words: Dismiss, log nothing", "Dismiss, log nothing" in text(p, '[data-sms="w"]'), text(p))

    go(p, "/")
    p.locator(".tabbar a.tab-add").tap()
    p.wait_for_timeout(400)
    check("words: Envelope's account", p.eval_on_selector("#pay-acct", "s=>s.options[0].textContent") == "Envelope's account")
    p.locator("#pay-amount").fill("1745.60")
    for w in (390, 360):
        p.set_viewport_size({"width": w, "height": 844})
        fit = p.evaluate("""()=>{const s=document.querySelector('#pay-acct'),c=getComputedStyle(s),x=document.createElement('canvas').getContext('2d');x.font=c.fontSize+' '+c.fontFamily;const a=document.querySelector('#pay-amount');return [x.measureText(s.options[0].textContent).width, s.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight), a.scrollWidth, a.clientWidth]}""")
        check("words not cut, amount whole at %d" % w, fit[0] <= fit[1] and fit[2] <= fit[3], fit)
    p.set_viewport_size({"width": 390, "height": 844})
    check("no Label heading with nothing under it", p.get_by_text("Label", exact=True).count() == 0 or not p.get_by_text("Label", exact=True).is_visible())
    p.set_viewport_size({"width": 390, "height": 450})
    p.locator("#pay-amount").tap()
    p.wait_for_timeout(700)
    pay, env_chip, save = top(".pay-top"), top('[aria-label="Envelope"] [data-env]'), top(".save-bar button")
    check("keyboard open: the amount row goes to the top, envelopes usable", 50 <= pay["y"] <= 110 and env_chip["y"] + env_chip["height"] <= save["y"], (pay, env_chip, save))
    shot(p, "designer_add_keyboard")
    p.set_viewport_size({"width": 390, "height": 844})

    go(p, "/env/long")
    p.locator("#env-add").tap()
    p.wait_for_timeout(400)
    for w in (390, 360):
        p.set_viewport_size({"width": w, "height": 844})
        narrow(p, "a long Arabic back link at %d" % w)
    check("back: a long Arabic name, one line", top("main .back")["height"] <= 60 and LONG[:8] in back(), back())
    p.set_viewport_size({"width": 390, "height": 844})

    go(p, "/")
    go(p, "/env/food")
    p.locator("#room-row").tap()
    p.wait_for_timeout(400)
    p.locator("#room-set").tap()
    p.wait_for_timeout(500)
    box = top("#room-input")
    check("the room link lands on the room box, focused", p.evaluate("document.activeElement.id") == "room-input" and 0 < box["y"] < 700, (p.url, box))

    go(p, "/acct/visa")
    check("bank check: a real difference has one next step", "Differs by" in text(p, "#bank-check") and p.locator("#bank-next").count() == 1 and top("#bank-next")["height"] >= 43.5, text(p))
    check("designer: nothing small to tap", not small_targets(p), small_targets(p))
    narrow(p, "account with a difference")
    shot(p, "designer_bank")
    ctx.close()

    hub = books()
    ctx, p = open_app(browser, hub, "2027-01-25T10:00:00+03:00")
    go(p, "/payday/close")
    ids = p.eval_on_selector_all("#carrying [data-carry]", "e=>e.map(x=>x.dataset.carry)")
    check("carrying over: a row each, the card left out", ids and len(ids) == len(set(ids)) and "visa" not in ids, ids)
    rows = p.eval_on_selector_all("#carrying .carry-side", "e=>e.map(x=>x.textContent)")
    check("carrying over: no zero side", rows and not any(r.startswith("0.00") for r in rows), rows)
    for w in (390, 360):
        p.set_viewport_size({"width": w, "height": 844})
        narrow(p, "closing at %d" % w)
    shot(p, "designer_close")
    ctx.close()


def empty(browser):
    hub = Hub()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
    ctx.route(HUB + "**", hub.handle)
    ctx.add_init_script("localStorage.setItem('lifeapps.config',JSON.stringify({url:'%s',key:'k',name:'t',apps:['budget'],mode:'full'}))" % HUB)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p.goto(BASE + "budget/index.html#/")
    p.wait_for_timeout(2500)
    before = len(errors)
    for r in ("/", "/add", "/move", "/visa", "/more", "/next", "/accounts", "/payday", "/inbox", "/env/x", "/sweep"):
        go(p, r)
        check("empty sheet: %s shows something" % r, len(text(p)) > 10, text(p))
    check("empty sheet: no errors", len(errors) == before, errors[before:])
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for fn in (month, add, move, visa, payday, designer, empty):
        try:
            fn(browser)
        except Exception as e:
            check("ran to the end: " + fn.__name__, False, e)
    browser.close()
check("no console or page errors", not errors, errors)
print("%d of %d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
