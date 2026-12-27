"""Browser test, made-up data: the screens around "is this money I already have?".
Undo of a late Paid, Skip and Bring back, a dropped bank fee, the From chips and
the close step. Run: python3 test/browser_already.py [app root]"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
exec(open(os.path.join(HERE, "browser_bills.py")).read().split("\ndef expected(browser):")[0])
from playwright.sync_api import sync_playwright


def later():
    """January is closed, February is running, January's line bill never came"""
    hub = books()
    hub.put("months", {"id": "2027-01", "status": "closed", "salary": 5000})
    hub.put("months", {"id": "2027-02", "status": "open", "salary": 5000})
    for e, amt in (("loan", 900), ("stc", 300), ("help", 1000), ("food", 600), ("fuel", 400), ("subs", 90)):
        hub.put("budgets", {"id": "2027-02_" + e, "month": "2027-02", "env": e, "amount": amt})
    return hub


def live(hub, table, i):
    r = hub.row(table, i)
    return r if r and not r.get("del") else None


def late_undo(browser):
    hub = later()
    ctx, p = open_app(browser, hub, "2027-01-26T10:00:00+03:00")
    tap(p, '[data-paid="bill-2027-01-stc"]')
    check("a late Paid moves the money back from Remaining", live(hub, "moves", "late-bill-2027-01-stc"), hub.apps["budget"].get("moves"))
    tap(p, "#undo button")
    check("Undo removes that move too", live(hub, "payments", "bill-2027-01-stc") is None and live(hub, "moves", "late-bill-2027-01-stc") is None, hub.apps["budget"].get("moves"))
    tap(p, '[data-paid="bill-2027-01-stc"]')
    go(p, "/inbox")
    check("a tapped row is listed under Marked by you", p.locator('[data-byhand="bill-2027-01-stc"]').count() == 1, text(p))
    tap(p, '[data-byhand="bill-2027-01-stc"] button')
    tap(p, '[data-byhand="bill-2027-01-stc"] button')
    check("Undo there puts back the row and the move", live(hub, "payments", "bill-2027-01-stc") is None and live(hub, "moves", "late-bill-2027-01-stc") is None, hub.apps["budget"].get("moves"))
    go(p, "/")
    tap(p, '[data-skip="bill-2027-01-stc"]')
    go(p, "/x")
    go(p, "/")
    check("a skipped late bill stays visible", p.locator('[data-skipped="bill-2027-01-stc"]').count() == 1, text(p, "#expected"))
    tap(p, '[data-unskip="bill-2027-01-stc"]')
    check("and Bring back expects it again", p.locator('[data-expected="bill-2027-01-stc"]').count() == 1, text(p, "#expected"))
    ctx.close()


def fee(browser):
    hub = books()
    hub.put("moves", {"id": "hand", "date": "2027-01-02", "from_env": "", "from_acct": "house", "to_env": "", "to_acct": "main", "amount": 70})
    message(hub, "h", "حوالة صادرة بين حساباتك\nب:SR 70\nالرسوم:SR 0.50\nمن:2222\nل:1111\n02/01/27 12:00", "2027-01-02T09:00:00.000Z")
    ctx, p = open_app(browser, hub)
    check("the transfer is the move he made", hub.row("sms", "h").get("ref") == "hand", hub.row("sms", "h"))
    check("and its fee is logged, not dropped", (live(hub, "payments", "fee-h") or {}).get("amount") == "0.50", hub.apps["budget"].get("payments", {}).get("fee-h"))
    ctx.close()


def chips(browser):
    hub = books()
    hub.put("envelopes", {"id": "subs", "standard": 500})
    hub.put("budgets", {"id": "2027-01_subs", "month": "2027-01", "env": "subs", "amount": 500})
    hub.put("subs", {"id": "s", "env": "subs", "name": "Music", "amount": 450, "day": 20, "every": "month", "active": "yes"})
    ctx, p = open_app(browser, hub)
    go(p, "/move")
    p.locator("#mv-to-env").select_option("fuel")
    p.locator("#mv-amount").fill("100")
    p.wait_for_timeout(300)
    offered = p.locator("main [data-from]").evaluate_all("els=>els.map(e=>e.dataset.from)")
    check("From chips skip money still due in that envelope", offered and "subs" not in offered, offered)
    ctx.close()


def closing(browser):
    hub = books()
    ctx, p = open_app(browser, hub, "2027-01-26T10:00:00+03:00")
    go(p, "/payday/close")
    box = text(p, "#close-expected")
    check("the close step lists what is not confirmed, one line each", p.locator("#close-expected .kv, #close-expected .list > *").count() >= 2 and "STC line" in box and ", " not in box.split("\n")[0], box)
    shot(p, "close")
    ctx.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for f in (late_undo, fee, chips, closing):
        try:
            f(browser)
        except Exception as e:
            check(f.__name__ + " ran", False, repr(e).split("Call log")[0])
    browser.close()
check("no console errors", not errors, errors[:3])
print("\n%d/%d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
