"""Browser test, made-up data: every bank message card has a way out, and Car's
"From the bank" rows can be marked as not fuel.
Run: python3 test/browser_dismiss_notfuel.py [app root]   (needs playwright and Chrome)"""
import functools, http.server, json, os, sys, threading, datetime
from playwright.sync_api import sync_playwright

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
HUB = "https://hub.invalid/exec"
NOW = datetime.datetime.fromisoformat("2026-12-10T12:00:00+03:00")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/" % server.server_address[1]

errors, results, n = [], [], [0]


def stamp():
    n[0] += 1
    return "2026-12-10T08:%02d:%02d.000Z" % (n[0] // 60 % 60, n[0] % 60)


def table(rows):
    return {r["id"]: dict(r, ts=r.get("ts") or stamp(), **{"del": ""}) for r in rows}


apps = {
    "budget": {
        "settings": table([{"id": "start_month", "value": "2026-12"}]),
        "accounts": table([
            {"id": "main", "name": "Main", "type": "bank", "order": 1, "sms": "1111"},
            {"id": "wallet", "name": "Wallet", "type": "bank", "order": 2},
        ]),
        "envelopes": table([
            {"id": "fuel", "name": "Fuel", "kind": "spending", "home_acct": "wallet", "standard": 500, "car": "fuel", "order": 1},
            {"id": "food", "name": "Food", "kind": "spending", "home_acct": "main", "standard": 900, "order": 2},
            {"id": "remaining", "name": "Remaining", "kind": "remaining", "home_acct": "main", "order": 9},
        ]),
        "months": table([{"id": "2026-12", "status": "open", "salary": 5000}]),
        "payments": table([{"id": "p%d" % i, "date": "2026-12-0%d" % i, "env": "fuel", "acct": "wallet", "amount": 10 * i, "kind": "spend", "source": "sms", "note": "SHOP %d" % i} for i in range(2, 6)]),
        "sms": table([
            {"id": "shop", "sender": "Store", "status": "", "text": "Purchase approved for SAR 42.50. Thank you."},
            {"id": "shop2", "sender": "Store", "status": "", "text": "Purchase approved for SAR 43.50. Thank you."},
            {"id": "shop3", "sender": "Store", "status": "", "text": "Purchase approved for SAR 44.50. Thank you."},
            {"id": "named", "sender": "SNB-AlAhli", "status": "", "text": "Purchase of SAR 12.00 at Test Store on 2026-12-09"},
        ]),
    },
    "car": {"settings": table([{"id": "delivered", "value": "2026-12-01"}])},
}


def handle(route):
    body = json.loads(route.request.post_data or "{}")
    a, app = body.get("action"), body.get("app")
    T = apps.setdefault(app, {}) if app else {}
    ts = stamp()
    if a == "push":
        for it in body["rows"]:
            cur = T.setdefault(it["table"], {}).setdefault(it["row"]["id"], {})
            keys = it["changed"] if cur and it.get("changed") is not None else list(it["row"])
            for k in keys:
                cur[k] = it["row"].get(k, "")
            cur["id"], cur["ts"] = it["row"]["id"], ts
        out = {"ok": True, "ts": ts, "written": len(body["rows"])}
    elif a == "pull":
        since = body.get("since") or ""
        out = {"ok": True, "cursor": ts, "tables": {t: [r for r in v.values() if not since or str(r.get("ts", "")) >= since] for t, v in T.items()}}
    else:
        out = {"ok": True, "ts": ts, "version": "x", "apps": ["*"], "mode": "full"}
    route.fulfill(status=200, content_type="application/json", body=json.dumps(out))


def check(name, cond, info=""):
    results.append(bool(cond))
    print("ok  " if cond else "FAIL", name, "" if cond else str(info)[:900])


with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = br.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="Asia/Riyadh", service_workers="block")
    ctx.route(HUB + "**", handle)
    ctx.add_init_script("if(!localStorage.getItem('lifeapps.config'))localStorage.setItem('lifeapps.config',JSON.stringify({url:'%s',key:'k',name:'t',apps:['budget','car','household'],mode:'full'}))" % HUB)
    p = ctx.new_page()
    p.set_default_timeout(3000)
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p.clock.set_fixed_time(NOW)

    def open_(path):
        p.goto(BASE + path)
        p.reload()
        p.wait_for_timeout(2500)

    def until(cond):
        for _ in range(100):
            if cond():
                return
            p.wait_for_timeout(100)

    def inbox():
        # the inbox does not redraw when a sync lands: wait for every message to be read, then open it again
        open_("budget/index.html#/inbox")
        until(lambda: all(r.get("status") for r in apps["budget"]["sms"].values()))
        open_("budget/index.html#/inbox")
        p.wait_for_selector("#sms-done, .sms")

    def step(name, fn):
        try:
            fn()
        except Exception as e:
            check(name, False, str(e)[:900].replace("\n", " / "))

    def sms(i):
        return apps["budget"]["sms"][i]

    def card(i):
        return p.locator('.sms[data-sms="%s"]' % i)

    def bank():
        return apps["car"].get("bank", {})

    def waiting():
        return sorted(k for k, v in bank().items() if not v.get("done"))

    def wait():
        p.wait_for_timeout(1500)

    # ---- bank messages ----
    inbox()
    check("shop message waits on the account card", sms("shop").get("reason") == "link-bank" and not sms("shop").get("bank"), sms("shop"))
    check("question reads whole with no bank", "Which account is this message about?" in card("shop").inner_text(), card("shop").inner_text())

    def dismiss():
        card("shop").get_by_role("button", name="Dismiss").tap()
        wait()
        inbox()
        check("dismissed stays dismissed after a reload and sync", sms("shop")["status"] == "ignored" and sms("shop")["why"] == "dismissed" and card("shop").count() == 0, sms("shop"))
        check("it shows in Recent as Dismissed", "Dismissed" in p.locator('#sms-done [data-sms="shop"]').inner_text())
    step("dismiss", dismiss)

    def ignore_empty():
        card("shop2").locator("select").select_option("*ignore")
        card("shop2").get_by_role("button", name="Save").tap()
        wait()
        check("ignore it, no bank or number: that message goes", sms("shop2")["status"] == "ignored" and card("shop2").count() == 0, sms("shop2"))
        check("and no empty word is stored", not apps["budget"]["settings"].get("sms_ignore", {}).get("value"), apps["budget"]["settings"].get("sms_ignore"))
    step("ignore empty", ignore_empty)

    def pick_account():
        card("shop3").locator("select").select_option("main")
        card("shop3").get_by_role("button", name="Save").tap()
        wait()
        check("picking an account moves on to the envelope", card("shop3").locator("select.sms-env").count() == 1, card("shop3").inner_text())
        card("shop3").locator("select.sms-env").select_option("food")
        card("shop3").get_by_role("button", name="Log it").tap()
        wait()
        check("and it logs from that account", apps["budget"]["payments"].get("sms-shop3", {}).get("acct") == "main", sms("shop3"))
    step("pick account", pick_account)

    def ignore_named():
        card("named").locator("select").select_option("*ignore")
        card("named").get_by_role("button", name="Save").tap()
        wait()
        check("ignore it, known bank but no number: that message goes", sms("named")["status"] == "ignored" and card("named").count() == 0, sms("named"))
        check("and the bank is not stored", sms("named").get("bank") and not apps["budget"]["settings"].get("sms_ignore", {}).get("value"), (sms("named"), apps["budget"]["settings"].get("sms_ignore")))
    step("ignore named", ignore_named)

    # ---- Car ----
    open_("budget/index.html#/")
    until(lambda: len(waiting()) == 4)
    check("Budget offers the four fuel payments to Car", len(waiting()) == 4, bank())
    money = json.dumps(apps["budget"]["payments"], sort_keys=True)
    open_("car/index.html#/fuel")

    def not_fuel():
        b = p.locator('[data-bank="b-p2"] button')
        box = b.bounding_box()
        link = p.locator('[data-bank="b-p2"] a').bounding_box()
        check("Not fuel is 44px and apart from the row link", box["height"] >= 44 and box["width"] >= 44 and box["x"] - (link["x"] + link["width"]) >= 8, (box, link))
        b.tap()
        wait()
        check("one tap removes it from the list", "b-p2" not in waiting() and p.locator('[data-bank="b-p2"]').count() == 0)
        p.locator("#undo button").tap()
        wait()
        check("Undo brings it back", "b-p2" in waiting() and p.locator('[data-bank="b-p2"]').count() == 1)
        p.locator('[data-bank="b-p2"] button').tap()
        wait()
    step("not fuel", not_fuel)

    def from_form():
        p.locator('[data-bank="b-p3"] a').tap()
        p.wait_for_timeout(400)
        p.evaluate("window.scrollTo(0, document.body.scrollHeight)")
        p.locator("#f-notfuel").tap()
        wait()
        check("Not fuel inside the fill form", "b-p3" not in waiting() and p.url.endswith("#/fuel"), p.url)
    step("form", from_form)

    open_("budget/index.html#/")
    check("Budget does not offer them again", waiting() == ["b-p4", "b-p5"], waiting())
    open_("car/index.html#/")
    check("Car home counts only the two left", "2 fill-ups from the bank" in p.locator("main").inner_text(), p.locator("main").inner_text()[:200])
    open_("car/index.html#/fuel")

    def fast_taps():
        box = p.locator('[data-bank="b-p5"] button').bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        p.touchscreen.tap(x, y)
        p.wait_for_timeout(150)
        p.touchscreen.tap(x, y)
        wait()
        check("two fast taps remove one payment", waiting() == ["b-p4"], waiting())
        p.locator('[data-bank="b-p4"] button').tap()
        wait()
        check("a later tap removes the next", waiting() == [], waiting())
        p.locator("#undo button").tap()
        wait()
        check("Undo brings back everything removed", waiting() == ["b-p4", "b-p5"], waiting())
    step("fast taps", fast_taps)

    def none():
        b = p.get_by_role("button", name="None of these is fuel")
        b.tap()
        check("the first tap only asks", len(waiting()) == 2)
        p.get_by_role("button", name="Tap again: none is fuel").tap()
        wait()
        check("the second tap clears the list", waiting() == [] and p.locator("#bank").count() == 0, waiting())
    step("none", none)

    open_("budget/index.html#/")
    check("still not offered again", waiting() == [], waiting())
    check("Budget payments untouched by Car's choice", json.dumps(apps["budget"]["payments"], sort_keys=True) == money)
    open_("today/index.html")
    check("Today no longer shows them", "from the bank need" not in p.locator("main").inner_text())
    br.close()

print("%d of %d passed, %d console errors %s" % (sum(results), len(results), len(errors), errors[:3]))
sys.exit(0 if all(results) and not errors else 1)
