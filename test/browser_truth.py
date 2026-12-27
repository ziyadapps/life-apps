"""Browser test, made-up data: the Month card says what is really short, the card
is never his money, Tidy up, and "New data" on an open form.
Run: python3 test/browser_truth.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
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
    for i, (a, name, bank) in enumerate((("main", "Main", "One"), ("digital", "Digital", "One"), ("other", "Other", "Two"), ("visa", "Visa", "One"))):
        hub.put("accounts", {"id": a, "name": name, "bank": bank, "type": "bank", "order": i + 1, "active": "yes"})
    envs = (("gifts", "Gifts", "spending", "main", 100), ("subs", "Subscriptions", "spending", "digital", 250),
            ("baby", "Child", "spending", "other", 700), ("food", "Eating Out", "spending", "main", 900),
            ("visa", "Visa", "fund", "visa", 0), ("remaining", "Remaining", "remaining", "main", 0))
    for i, (e, name, kind, acct, amt) in enumerate(envs):
        row = {"id": e, "name": name, "kind": kind, "home_acct": acct, "standard": amt, "order": i + 1, "active": "yes", "group": "Living"}
        if e == "visa":
            row.update(target=5000, group="Funds")
        hub.put("envelopes", row)
        if kind != "remaining":
            hub.put("budgets", {"id": "2027-01_" + e, "month": "2027-01", "env": e, "amount": amt})
    hub.put("months", {"id": "2027-01", "status": "open", "salary": 5000})
    hub.put("subs", {"id": "big", "env": "subs", "name": "Big one", "amount": 400, "day": 22, "every": "month", "acct": "visa"})
    hub.put("vshares", {"id": "from_2027-01_subs", "env": "subs", "month": "2027-01", "mode": "from", "amount": 150})

    def pay(i, date, env, amount, **x):
        hub.put("payments", dict({"id": i, "date": date, "env": env, "amount": amount, "kind": "spend", "source": "sms", "note": "Shop"}, **x))

    pay("lim", "2026-12-24", "visa", -5000, acct="visa", kind="income", source="app")
    pay("old", "2026-12-24", "visa", 150, acct="visa", kind="adjust", source="app")
    hub.put("moves", {"id": "s1", "date": "2026-12-24", "from_env": "subs", "from_acct": "digital", "to_env": "visa", "to_acct": "visa", "amount": 150, "vshare": "yes"})
    pay("g", "2026-12-25", "gifts", 340)
    pay("c", "2026-12-27", "visa", 120, acct="visa", vis="food")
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


def run(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    line = text(p, "#next-card")
    check("top card: two short, by name and amount, and what next payday does not pay", " ".join(line.split()).startswith("2 envelopes short Subscriptions 250.00 by 22 Jan Gifts 240.00 Card owes 120.00, 120.00 still to cover."), line)
    month = text(p)
    check("no pace in the first week", "pace" not in month, month)
    check("Visa row shows what is owed and says credit is not his", "120.00" in text(p, 'a.env[href="#/visa"]') and "not your money" in text(p, 'a.env[href="#/visa"]'), month)
    check("Month footnote leaves the card out of his money", "the card not counted" in month and "your accounts hold" not in month, month)
    shot(p, "month")
    narrow(p, "month")

    go(p, "/next")
    nxt = text(p)
    check("Next month: the same figures, and the card exists", "-490.00" in nxt and "Subscriptions" in nxt and "Big one 400.00 on 22 Jan (Visa)" in nxt and "No credit card" not in nxt, nxt)
    shot(p, "next")
    narrow(p, "next")

    go(p, "/accounts")
    acc = text(p)
    own = text(p, "#own-money")
    check("Accounts: own money without the card", "Your money" in own and "All accounts" not in acc and "None, the books balance" in own, acc)
    check("Accounts: the card apart", "Card owes 120.00, credit left 4,880.00 (not your money)" in acc, acc)
    shot(p, "accounts")
    go(p, "/env/visa")
    env = text(p)
    check("Visa envelope: owed first, then the link", "Card owes" in env and env.index("Card owes") < env.index("Credit left") and p.locator("#open-visa").count() == 1, env)
    shot(p, "env_visa")
    narrow(p, "env visa")

    go(p, "/sweep")
    sw = text(p)
    check("Tidy up before the last 4 days: says when, offers nothing", "Opens on 21 Jan" in sw and p.locator("[data-move]").count() == 0, sw)

    # an open form is not redrawn, it says there is new data
    go(p, "/add")
    amount = p.locator("main input[inputmode=decimal]").first
    amount.fill("12.5")
    sync(p)
    check("sync with nothing new: no line", p.locator("#stale").count() == 0)
    hub.put("payments", {"id": "other-phone", "date": "2026-12-27", "env": "baby", "amount": 11, "kind": "spend", "source": "app", "note": "Elsewhere"})
    sync(p)
    check("new data on an open form: the line shows and nothing typed is lost", p.locator("#stale").count() == 1 and amount.input_value() == "12.5", text(p, "#stale"))
    shot(p, "stale")
    narrow(p, "add with the line")
    if p.locator("#stale").count():
        p.locator("#stale").tap()
        p.wait_for_timeout(400)
    check("tap refreshes and keeps what was typed", p.locator("#stale").count() == 0 and p.locator("main input[inputmode=decimal]").first.input_value() == "12.5")

    # his own save on an open form is not "new data", also after the sheet echoes it
    go(p, "/env/baby")
    p.locator('input[aria-label^="Budget for"]').fill("650")
    p.locator("main .row button").first.tap()
    p.wait_for_timeout(900)
    sync(p)
    check("own save: no line", p.locator("#stale").count() == 0, text(p, "#stale"))

    # covering from the card changes the line at once
    go(p, "/")
    p.locator('#next-card').tap()
    p.wait_for_timeout(400)
    check("two short: the card opens the list", p.locator('[data-short="gifts"]').count() == 1)
    if p.locator('[data-short="gifts"]').count():
        p.locator('[data-short="gifts"]').tap()
        p.wait_for_timeout(400)
        check("Move money opens aimed at the short envelope", p.locator("#mv-to-env").input_value() == "gifts" and p.locator("#mv-amount").input_value() in ("240", "240.00"))
        p.locator("#mv-from-env").select_option("baby")
        p.locator(".save-bar button").tap()
        p.wait_for_timeout(600)
    go(p, "/")
    line = text(p, "#next-card")
    check("covered: the line changes at once", " ".join(line.split()).startswith("1 envelope short Subscriptions 250.00 by 22 Jan") and "Gifts" not in line, line)
    shot(p, "month_covered")
    ctx.close()

    # the last days before payday
    hub = books()
    ctx, p = open_app(browser, hub, "2027-01-21T10:00:00+03:00")
    go(p, "/sweep")
    sw = text(p)
    check("Tidy up open: moves offered, none from Subscriptions", p.locator("[data-move]").count() > 0 and p.locator('[data-move^="subs>"]').count() == 0, sw)
    check("Tidy up names the bank transfer before Apply", "in your bank: Other to " in sw, sw)
    shot(p, "sweep")
    narrow(p, "sweep")
    if p.locator("#sweep-all").count():
        p.locator("#sweep-all").tap()
        p.wait_for_timeout(600)
    done = text(p, "#sweep-transfers")
    check("Tidy up still names the transfers after Apply", "in your bank: Other to " in done, text(p))
    shot(p, "sweep_applied")
    narrow(p, "sweep applied")
    ctx.close()


def refresh(p, hub):
    """something arrives from another device; he taps the line"""
    hub.n += 1
    hub.put("payments", {"id": "n%d" % hub.n, "date": "2026-12-27", "env": "baby", "amount": 1, "kind": "spend", "source": "app", "note": "Elsewhere"})
    sync(p)
    if p.locator("#stale").count():
        p.locator("#stale").tap()
        p.wait_for_timeout(500)
        return True
    return False


def values(p, sel):
    return p.eval_on_selector_all(sel, "els => els.map(e => e.type === 'checkbox' ? e.checked : e.value)")


def pressed(p):
    return p.eval_on_selector_all("main [aria-pressed=true]", "els => els.map(e => e.textContent)")


def forms(browser):
    hub = books()
    for i, (sid, amt, shop) in enumerate((("m1", 41, "One"), ("m2", 42, "Two"))):
        hub.put("sms", {"id": sid, "ts_in": i, "text": "x", "kind": "purchase", "amount": amt, "date": "2026-12-27", "merchant": shop, "what": shop, "status": "review", "reason": "spend", "acct": "main", "key": "k" + sid, "read": "yes"})
    for u, amt in (("u1", 70), ("u2", 80)):
        hub.put("payments", {"id": u, "date": "2026-12-26", "env": "visa", "acct": "visa", "amount": amt, "kind": "spend", "source": "sms", "note": "Card " + u, "vis": ""})
    for t in ("t1", "t2"):
        hub.put("trips", {"id": t, "date": "2026-12-27", "status": "done", "total": 55 if t == "t1" else 66, "budget": "", "by": "Other"}, hub.h)
    hub.put("purchases", {"id": "x", "env": "food", "name": "Lamp", "price": 100, "by": "", "type": "oneoff", "status": ""})
    hub.put("splits", {"id": "sp", "env": "food", "acct": "digital", "amount": 100})
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")

    go(p, "/inbox")
    cards = p.locator(".card-pad.sms")
    check("two messages wait", cards.count() == 2, text(p))
    first, second = p.locator('[data-sms="m1"] select'), p.locator('[data-sms="m2"] select')
    first.first.select_option("gifts")
    before = second.first.input_value()
    p.locator('[data-sms="m1"] .sms-remember').uncheck()
    ok = refresh(p, hub)
    check("inbox: the chosen envelope and tick stay on their own card", ok and first.first.input_value() == "gifts" and second.first.input_value() == before and not p.locator('[data-sms="m1"] .sms-remember').is_checked() and p.locator('[data-sms="m2"] .sms-remember').is_checked(), (ok, first.first.input_value(), second.first.input_value()))

    go(p, "/add")
    p.locator("main button", has_text="Money in").tap()
    p.locator('main [data-env="gifts"]').tap()
    p.locator("#pay-acct").select_option("other")
    p.locator("#pay-note").fill("typed")
    was = pressed(p)
    ok = refresh(p, hub)
    check("add: Money in, envelope, account and note stay", ok and pressed(p) == was and p.locator("#pay-acct").input_value() == "other" and p.locator("#pay-note").input_value() == "typed", (was, pressed(p), p.locator("#pay-acct").input_value()))

    go(p, "/share/subs")
    p.locator('[data-pick="none"]').tap()
    ok = refresh(p, hub)
    check("share: None stays picked", ok and pressed(p) == ["None"], pressed(p))

    go(p, "/visa")
    card = p.locator("[data-charge]").first
    cid = card.get_attribute("data-charge")
    card.locator("summary", has_text="Split").tap()
    card.locator('[aria-label="First envelope"]').select_option("subs")
    card.locator('[aria-label="Amount for the first envelope"]').fill("20")
    card.locator('[aria-label="Second envelope"]').select_option("food")
    ok = refresh(p, hub)
    card = p.locator('[data-charge="%s"]' % cid)
    got = values(p, '[data-charge="%s"] details select, [data-charge="%s"] details input' % (cid, cid))
    check("split charge: both envelopes, the amount and the open fold stay", ok and got == ["subs", "20", "food"] and card.locator('[aria-label="First envelope"]').is_visible(), got)

    go(p, "/trips")
    one, two = '[data-trip="t1"] ', '[data-trip="t2"] '
    check("two trips wait", p.locator("[data-trip]").count() == 2, text(p))
    p.locator(one + ".trip-env").select_option("gifts")
    before = p.locator(two + ".trip-env").input_value()
    p.locator(one + '[aria-label="Account"]').select_option("other")
    ok = refresh(p, hub)
    check("trips: one trip's envelope and account never land on the other", ok and p.locator(one + ".trip-env").input_value() == "gifts" and p.locator(one + '[aria-label="Account"]').input_value() == "other" and p.locator(two + ".trip-env").input_value() == before and p.locator(two + '[aria-label="Account"]').input_value() == "", values(p, "main select"))

    go(p, "/edit-env/food")
    p.locator("main button", has_text="Add").last.tap()
    p.locator('main input[aria-label="Amount"]').last.fill("33")
    ok = refresh(p, hub)
    check("envelope form: an added split row stays", ok and values(p, 'main input[aria-label="Amount"]')[-1:] == ["33"] and p.locator('main input[aria-label="Amount"]').count() == 2, values(p, 'main input[aria-label="Amount"]'))

    go(p, "/buyitem/x")
    check("card tick wording", "Short only if the Visa share cannot hold it" in text(p), text(p))
    p.locator("#buy-card").check()
    ok = refresh(p, hub)
    check("planned item: the tick stays", ok and p.locator("#buy-card").is_checked())
    ctx.close()


def card_words(browser):
    hub = books()
    hub.put("payments", {"id": "in", "date": "2026-12-27", "env": "visa", "acct": "visa", "amount": 100, "kind": "spend", "source": "sms", "note": "Shop", "vis": "subs"})
    ctx, p = open_app(browser, hub, "2026-12-27T10:00:00+03:00")
    line = text(p, "#next-card")
    check("past a share: only the rest is still to cover", "Card owes 220.00, 120.00 still to cover." in line, line)
    hub.put("payments", {"id": "u", "date": "2026-12-27", "env": "visa", "acct": "visa", "amount": 60, "kind": "spend", "source": "sms", "note": "Shop", "vis": ""})
    sync(p)
    line = text(p, "#next-card")
    check("unsorted charges are said, not called covered", "60.00 not sorted yet" in line and "covered." not in line.replace("covers the rest.", ""), line)
    ctx.close()


def unopened(browser):
    ctx, p = open_app(browser, books(), "2027-01-25T08:00:00+03:00")
    check("payday morning: the open-the-month hint and no status card", p.locator("#next-card").count() == 0 and "then open Feb 2027" in text(p), text(p)[:300])
    shot(p, "unopened")
    narrow(p, "unopened")
    ctx.close()


def paid_instalment(browser):
    hub = books()
    hub.put("purchases", {"id": "i", "env": "food", "name": "Sofa part", "price": 310, "by": "2027-01-09", "type": "instalment", "status": ""})
    hub.put("payments", {"id": "ip", "date": "2027-01-09", "env": "food", "amount": 311, "kind": "spend", "source": "app", "note": "Sofa"})
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    for e, a in (("gifts", 100), ("subs", 250), ("baby", 700), ("food", 900)):
        hub.put("budgets", {"id": "2027-02_" + e, "month": "2027-02", "env": e, "amount": a})
    ctx, p = open_app(browser, hub, "2027-01-28T08:00:00+03:00")
    go(p, "/buy/food")
    check("a paid instalment reads paid, not due", "Paid. Mark it bought" in text(p) and "days late" not in text(p), text(p))
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for part in (run, forms, card_words, unopened, paid_instalment):
        try:
            part(browser)
        except Exception as e:  # an old version lacks whole screens: report, do not hide
            check("ran to the end: " + part.__name__, False, e)
    browser.close()
check("no console or page errors", not errors, errors[:5])
print("%d of %d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
