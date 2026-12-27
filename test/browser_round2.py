"""Browser test, made-up data: the screens behind "is this the same money I already have?",
Skip and Undo, double taps, a late bill, the room with two phones.
Run: python3 test/browser_round2.py [app root] [screenshot folder]   (needs playwright and Chrome)"""
import os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def lib(name, end):
    """the made-up books and helpers of another browser test, without running it"""
    ns = {"__file__": os.path.join(HERE, name), "__name__": name}
    src = open(os.path.join(HERE, name), encoding="utf-8").read()
    exec(compile(src[:src.index(end)], name, "exec"), ns)
    return ns


B = lib("browser_bills.py", "def expected(browser):")
R = lib("browser_room.py", "def run(browser):")
results, errors = B["results"], B["errors"]
check, books, message, open_app, go, text, tap, shot = [B[k] for k in ("check", "books", "message", "open_app", "go", "text", "tap", "shot")]


def reload(p):
    p.reload()
    p.wait_for_selector(".env")
    p.wait_for_timeout(1500)


def moves(hub):
    return [m for m in hub.live("moves")]


def pays(hub, env):
    return [x for x in hub.live("payments") if x.get("env") == env and x.get("date", "") >= "2026-12-25"]


def bill_msg(amount, day):
    return "سداد فاتورة\nمن:2222\nمبلغ:SR %s\nالخدمة: الاتصالات السعودية\n%s" % (amount, day)


def skip(browser):
    hub = books()
    ctx, p = open_app(browser, hub)
    tap(p, '[data-paid="bill-2027-01-stc"]')
    tap(p, "#undo button")
    reload(p)
    check("H1 undo of Paid survives a reload: expected again, nothing counted", "STC line" in text(p, "#expected") and not pays(hub, "stc"), (text(p, "#expected"), pays(hub, "stc")))
    tap(p, '[data-skip="bill-2027-01-stc"]')
    tap(p, "#undo button")
    reload(p)
    check("H1 undo of Skip survives a reload", "STC line" in text(p, "#expected") and "STC line" not in text(p, "#skipped"), text(p))

    ctx.close()

    hub = books()
    ctx, p = open_app(browser, hub)
    # two quick taps: the second lands on the row that moved up
    before = p.locator("[data-expected]").count()
    p.locator("[data-skip]").first.tap()
    p.wait_for_timeout(120)
    p.locator("[data-skip]").first.tap()
    p.wait_for_timeout(700)
    check("M5 a second quick tap on Skip does nothing", before > 1 and p.locator("[data-expected]").count() == before - 1, (before, p.locator("[data-expected]").count()))
    skipped = text(p, "#skipped")
    check("M3 Month shows what was skipped, with a way back", "Skipped" in skipped and p.locator("[data-unskip]").count() == 1, text(p))
    name = "STC line" if "STC line" in skipped else "Home help"
    shot(p, "r2_skipped")
    p.goto(B["BASE"] + "today/index.html")
    p.wait_for_selector(".card")
    p.wait_for_timeout(1200)
    check("M3 Today says it was skipped", "Skipped this month" in text(p) and name in text(p), text(p))
    p.goto(B["BASE"] + "budget/index.html#/")
    p.wait_for_selector(".env")
    p.wait_for_timeout(1500)
    tap(p, "[data-unskip]")
    check("M3 Bring back: expected again", name in text(p, "#expected") and not p.locator("[data-unskip]").count(), text(p))
    ctx.close()


def typed(browser):
    hub = books()
    hub.put("payments", {"id": "h", "date": "2027-01-02", "env": "stc", "acct": "house", "amount": 40, "kind": "spend", "source": "app"})
    ctx, p = open_app(browser, hub)
    check("L4 a typed payment far from the bill: the bill stays expected and it asks", "STC line 300.00" in text(p, "#expected") and p.locator('[data-isbill="bill-2027-01-stc"]').count() == 1, text(p))
    shot(p, "r2_isbill")
    tap(p, '[data-isbill] [data-answer="yes"]')
    check("L4 yes: counted as the bill, once", "STC line 300.00" not in text(p, "#expected") and [x["id"] for x in pays(hub, "stc")] == ["h"], (text(p, "#expected"), pays(hub, "stc")))
    ctx.close()

    hub = books()
    hub.put("payments", {"id": "h", "date": "2027-01-02", "env": "stc", "acct": "house", "amount": 40, "kind": "spend", "source": "app"})
    message(hub, "b", bill_msg(312, "2027-01-03"), "2027-01-03T05:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("M1 typed first, the message a different figure: it asks before logging", p.locator("#same-payment").count() == 1 and len(pays(hub, "stc")) == 1, (text(p), pays(hub, "stc")))
    shot(p, "r2_same")
    tap(p, '#same-payment [data-answer="yes"]')
    got = pays(hub, "stc")
    check("M1 yes: one payment, with the bank's figure", len(got) == 1 and got[0]["amount"] == "312.00", got)
    ctx.close()

    hub = books()
    hub.put("payments", {"id": "bill-2027-01-stc", "date": "2027-01-02", "env": "stc", "acct": "house", "amount": 300, "kind": "bill", "source": "sms"})
    hub.put("sms", {"id": "old", "status": "posted", "ref": "bill-2027-01-stc", "env": "stc", "kind": "bill", "amount": 300})
    message(hub, "b", bill_msg(90, "2027-01-03"), "2027-01-03T05:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("M2 a second payment to the biller asks, the first is untouched", p.locator("#again").count() == 1 and float(hub.row("payments", "bill-2027-01-stc").get("amount")) == 300, (text(p), hub.row("payments", "bill-2027-01-stc")))
    ctx.close()

    hub = books()
    hub.put("payments", {"id": "bill-2027-01-stc", "date": "2027-01-02", "env": "stc", "acct": "main", "amount": 300, "kind": "bill", "source": "auto", "confirmed": "yes"})
    message(hub, "b", bill_msg(300, "2027-01-03"), "2027-01-03T05:00:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("L3 the message's account is used and said", hub.row("payments", "bill-2027-01-stc").get("acct") == "house" and "Paid from House, as the message says" in text(p, "#sms-done"), (hub.row("payments", "bill-2027-01-stc"), text(p)))
    ctx.close()


def bring_back(browser):
    hub = books()
    message(hub, "u", "Something we cannot read at all", "2027-01-02T07:05:00.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    tap(p, '[data-sms="u"] button:has-text("Dismiss")')
    p.reload()
    p.wait_for_timeout(2500)
    go(p, "/inbox")
    check("M5 Recent offers Bring back after Undo is gone", p.locator('#sms-done [data-sms="u"] .sms-back').count() == 1, text(p))
    tap(p, ".sms-back")
    check("M5 Bring back: the card waits again", p.locator('main .sms').count() == 1 and hub.row("sms", "u").get("status") != "ignored", hub.row("sms", "u"))
    ctx.close()


def out_msg(amount, clock, day="02/01/27"):
    return "حوالة صادرة بين حساباتك\nب:SR %s\nمن:1111\nل:2222\n%s %s" % (amount, day, clock)


def in_msg(amount, clock, day="02/01/27", sender=True):
    return "حوالة واردة بين حساباتك\nب:SR %s\nل:2222\n%s%s %s" % (amount, "من:1111\n" if sender else "", day, clock)


def transfers(browser):
    for label, both in (("both accounts named", True), ("the sender not named", False)):
        hub = books()
        message(hub, "o", out_msg(140, "01:00"), "2027-01-02T01:00:00.000Z")
        ctx, p = open_app(browser, hub)
        go(p, "/inbox")
        tap(p, ".sms-confirm")
        message(hub, "i", in_msg(140, "21:00", sender=both), "2027-01-02T18:00:00.000Z")
        ctx.close()
        ctx, p = open_app(browser, hub)
        go(p, "/inbox")
        check("H2 the late half never offers a second Confirm: " + label, p.locator(".sms-confirm").count() == 0 and len(moves(hub)) == 1, (text(p), moves(hub)))
        if p.locator("#same-transfer").count():
            shot(p, "r2_same_transfer")
            tap(p, '#same-transfer [data-answer="yes"]')
        check("H2 one move at the end: " + label, len(moves(hub)) == 1 and not p.locator("main .sms").count() and hub.row("sms", "i").get("status") in ("paired", "move-ok"), (hub.row("sms", "i"), moves(hub), text(p)))
        ctx.close()

    hub = books()
    for i, text_, side, when in (("o", out_msg(200, "10:00"), "out", "2027-01-02T07:00:00.000Z"), ("i", in_msg(200, "10:00"), "in", "2027-01-02T07:00:30.000Z")):
        message(hub, i, text_, when)
        hub.put("sms", {"id": i, "status": "move", "from_acct": "main", "to_acct": "house", "side": side, "moved": 200, "amount": 200, "date": "2027-01-02", "kind": "transfer"})
        hub.apps["budget"]["sms"][i]["ts"] = when
    ctx, p = open_app(browser, hub)
    p.wait_for_timeout(1000)
    go(p, "/inbox")
    check("S2 two halves already waiting become one card", p.locator("main .sms").count() == 1, (text(p), hub.row("sms", "o"), hub.row("sms", "i")))
    shot(p, "r2_one_card")
    tap(p, ".sms-confirm")
    check("S2 one confirm, one move, nothing left", len(moves(hub)) == 1 and not p.locator("main .sms").count(), (moves(hub), text(p)))
    ctx.close()


def sender_side(browser):
    # the arriving message comes first and names no sender; the leaving one does
    hub = books()
    message(hub, "i", in_msg(55, "10:00", sender=False), "2027-01-02T07:00:00.000Z")
    message(hub, "o", out_msg(55, "10:00"), "2027-01-02T07:00:30.000Z")
    ctx, p = open_app(browser, hub)
    go(p, "/inbox")
    check("L2 one card, From filled from the half that names it", p.locator("main .sms").count() == 1 and "Main to House" in text(p, "main .sms") and p.locator(".sms-confirm").count() == 1, (text(p), hub.row("sms", "i"), hub.row("sms", "o")))
    ctx.close()


def late_bill(browser):
    hub = books()
    hub.put("months", {"id": "2027-01", "status": "closed", "salary": 5000})
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    for e, amt in (("loan", 900), ("stc", 300), ("help", 1000), ("food", 600), ("fuel", 400), ("subs", 90)):
        hub.put("budgets", {"id": "2027-02_" + e, "month": "2027-02", "env": e, "amount": amt})
    ctx, p = open_app(browser, hub, "2027-01-26T10:00:00+03:00")
    check("M7 a bill left when January closed carries on, named", "January STC line" in text(p, "#expected"), text(p, "#expected"))
    tap(p, '[data-paid="bill-2027-01-stc"]')
    pay, mv = hub.row("payments", "bill-2027-01-stc"), hub.row("moves", "late-bill-2027-01-stc")
    check("M7 logged in the open month on its real date, January untouched", pay.get("date") == "2027-01-26" and mv.get("date") == "2027-01-26" and mv.get("to_env") == "stc", (pay, mv))
    shot(p, "r2_late")
    ctx.close()


def more_list(browser):
    hub = books()
    for i in range(6):
        hub.put("envelopes", {"id": "x%d" % i, "name": "Extra %d" % i, "kind": "spending", "home_acct": "main", "standard": 0, "order": 20 + i, "active": "yes"})
    ctx, p = open_app(browser, hub)
    go(p, "/add")
    tap(p, "#env-more")
    last = p.locator('main [aria-label="Envelope"] [data-env]').last.get_attribute("data-env")
    tap(p, 'main [data-env="%s"]' % last)
    shown = p.eval_on_selector_all('main [aria-label="Envelope"] [data-env]:not([hidden])', "els => els.map(e => e.getAttribute('data-env'))")
    check("S3 the long list closes and the pick shows first", p.locator("#env-more").count() == 1 and shown[:1] == [last] and len(shown) <= 7, (last, shown))
    shot(p, "r2_more")
    p.fill("main input[inputmode=decimal]", "١٬٢٠٠٫٥")
    p.locator("#pay-acct").select_option("main")
    tap(p, ".save-bar button")
    p.wait_for_timeout(900)
    got = [x for x in hub.live("payments") if x.get("env") == last]
    check("R8 Arabic thousands and decimal marks", [x["amount"] for x in got] == ["1200.50"], (got, text(p)))
    ctx.close()


def room(browser):
    hub = R["books"]()
    hub.put("settings", {"id": "room_2027-01", "value": "800"})
    ctx, p = R["open_app"](browser, hub, "2026-12-29T10:00:00+03:00")
    go(p, "/room/mine")
    p.fill("#room-amount", "200")
    hub.put("advances", {"id": "other-phone", "env": "mine", "month": "2027-01", "amount": "100.00"})
    tap(p, "#room-add")
    p.wait_for_timeout(1200)
    check("R6 the other phone's figure is shown and it asks", "changed on another phone: 100.00" in text(p) and len(hub.t["advances"]) == 1, text(p))
    p.wait_for_timeout(700)
    b = p.locator("#room-add")
    b.evaluate("e => { e.click(); e.click(); }")
    p.wait_for_timeout(2500)
    amounts = sorted(x["amount"] for x in hub.t["advances"].values() if not x.get("del"))
    check("R6 R7 a second tap adds it on top, a double tap adds it once", amounts == ["100.00", "200.00"], amounts)
    # the card goes past the share: that part is room, paid on the next payday
    hub.put("payments", {"id": "big", "date": "2026-12-29", "env": "visa", "acct": "visa", "amount": 800, "vis": "mine", "kind": "spend", "source": "sms"})
    R["sync"](p)
    go(p, "/next")
    check("R4 /next says this month's room comes from Rent", "of this month's room will be paid from Rent" in text(p, "#room-next"), text(p))
    shot(p, "r2_next")
    # spend the allowance's cash past zero: room is card only
    hub.put("payments", {"id": "cash-over", "date": "2026-12-29", "env": "mine", "amount": 100, "kind": "spend", "source": "app"})
    R["sync"](p)
    go(p, "/")
    check("R2 the daily card says the account side is below zero", "Room cannot fill it." in text(p, "#daily-mine"), text(p, "#daily-mine"))
    shot(p, "r2_cash_minus")
    t = R["today"](p)
    check("R2 Today says it too", "Room cannot fill it." in t, t)
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for part in (skip, typed, bring_back, transfers, sender_side, late_bill, more_list, room):
        try:
            part(browser)
        except Exception as e:  # an old version lacks whole screens: report, do not hide
            check(part.__name__ + " ran to the end", False, e)
    browser.close()
errors = errors + R["errors"]
results = results + R["results"]
check("no console or page errors", not errors, errors[:5])
print("%d of %d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
