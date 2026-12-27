"""Browser test, made-up data: is this money I already have?  Every pair of ways to
record one payment, in both orders, then undone; and a random run of taps, typed
entries, messages, undo and closing a month. After every step: books gap 0, each
real payment counted once or waiting on screen, no closed month changed.
Run: python3 test/browser_money.py [app root] [random sequences] [seed]"""
import functools, http.server, itertools, json, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..")
RUNS = int(sys.argv[2]) if len(sys.argv) > 2 else 300
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 20261227
HUB = "https://hub.invalid/exec"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=server.serve_forever, daemon=True).start()

# a clock the test moves, taps that are never "too quick", and the hubs in reach, never syncing
BOOT = """
window.__now = Date.parse('2026-12-28T12:00:00+03:00');
(function () {
  var Real = Date;
  window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(window.__now); } static now() { return window.__now; } };
  var t = 0;
  Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: function () { if (this.__t === undefined) this.__t = (t += 1000); return this.__t; } });
  window.__hubs = {};
  var H;
  Object.defineProperty(window, 'Hub', { configurable: true, get: function () { return H; }, set: function (v) {
    H = v;
    v.prototype.start = function () { window.__hubs[this.app] = this; };
    v.prototype.sync = function () { return Promise.resolve(); };
    v.prototype.save = function () {};
  } });
  localStorage.setItem('lifeapps.config', JSON.stringify({ url: '%s', key: 'k', name: 't', apps: ['budget', 'car'], mode: 'full' }));
})();
""" % HUB


def table():
    """(first, second) for one payment (same) or two different ones"""
    pairs = [("tel", "msg", "tap"), ("tel", "msg", "type"), ("water", "msg", "type"), ("help", "msg", "tap"), ("help", "msg", "type"), ("sub", "msg", "tap"),
             ("sub", "msg", "type"), ("shop", "msg", "type"), ("xfer", "msg", "type"), ("fuel", "msg", "car"), ("tel", "tap", "type"), ("fuel", "msg", "type")]
    out = []
    for (kind, x, y), days, closed, memory in itertools.product(pairs, (0, 1, 3), (False, True), (False, True)):
        if memory and kind != "help":
            continue
        for first, second in ((x, y), (y, x)):
            out.append(dict(kind=kind, first=first, second=second, days=days, closed=closed, memory=memory, same=True))
    # two payments of the same figure: another account, another shop, or both
    two = [("tel", "shop", "tap", "msg"), ("tel", "shop", "type", "msg"), ("water", "shop", "tap", "msg"), ("help", "xfer", "tap", "msg"),
           ("help", "xfer", "type", "msg"), ("sub", "shop", "tap", "msg"), ("fuel", "shop", "car", "msg"), ("shop", "shop", "type", "msg"), ("shop", "shop", "msg", "msg"),
           # the reviewer's cases: something typed, then a transfer of the same figure that is not it
           ("shop", "xfer", "type", "msg"), ("sub", "xfer", "type", "msg")]
    amounts = dict(tel=300, water=50, help=1000, sub=30, fuel=60, shop=17)
    for (kind, other, x, y), days, closed, acct, shop in itertools.product(two, (0, 1, 3), (False, True), ("same", "other"), ("same", "other")):
        differ = dict(amount=amounts[kind])
        home = dict(tel="house", water="house", help="main", sub="digital", fuel="house", shop="main")[kind]
        at = home if acct == "same" else ("main" if home != "main" else "house")
        differ.update(acct=at, home=at, env="food" if at == "main" else "misc")
        if other == "shop":
            differ["shop"] = dict(sub="TUNES", fuel="NORTH STATION").get(kind, "CAFE ONE") if shop == "same" else "CORNER"
        elif shop == "same":
            differ["to"] = "7777"
        else:
            differ["to"] = "8888"
        # nothing on the screen or in the message could tell these apart
        if x in ("type", "car") and kind in ("shop", "fuel") and acct == "same" and (shop == "same" or x == "type"):
            continue
        # a Car entry names no account: the same station and figure is the same fill-up
        if x == "car" and other == "shop" and shop == "same":
            continue
        if x == "tap" and shop == "same" and (other == "shop" and kind == "sub" or other == "xfer"):
            continue
        if x == "type" and other == "xfer" and acct == "same" and shop == "same":
            continue
        if kind == "shop" and y == "msg" and x == "msg" and days == 0 and acct == "same" and shop == "same":
            continue
        for first, second in (((x, y), (y, x)) if x != y else ((x, y),)):
            out.append(dict(kind=kind, other=other, first=first, second=second, days=days, closed=closed, same=False, differ=differ))
    return out


def main():
    errors, failed, skipped = [], [], 0
    with sync_playwright() as pw:
        br = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = br.new_context(viewport={"width": 390, "height": 844}, timezone_id="Asia/Riyadh", service_workers="block")
        ctx.route(HUB + "**", lambda route: route.fulfill(status=200, content_type="application/json", body='{"ok":true,"ts":"x","cursor":"","tables":{}}'))
        ctx.add_init_script(BOOT)
        p = ctx.new_page()
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("console", lambda m: m.type == "error" and errors.append(m.text))
        p.goto("http://127.0.0.1:%d/budget/index.html#/" % server.server_address[1])
        p.wait_for_function("window.__hubs.budget")
        p.add_script_tag(path=os.path.join(HERE, "money_driver.js"))

        cases = table()
        start = time.time()
        for c in cases:
            r = p.evaluate("c => window.__money.runCase(c)", c)
            if "skip" in r:
                skipped += 1
            elif r["bad"]:
                failed.append((c, r))
        print("table: %d cases, %d wrong, %d had no button to press (%.0f s)" % (len(cases), len(failed), skipped, time.time() - start))
        kinds = {}
        for c, r in failed:
            k = (c["kind"], c.get("other", "-"), c["first"], c["second"], "closed" if c["closed"] else "open", r["bad"][0].split(":")[0])
            kinds.setdefault(k, []).append((c, r))
        for k, v in list(kinds.items())[:40]:
            print(" ", len(v), k, v[0][1]["bad"][0], "|", " / ".join(v[0][1]["log"]))

        start = time.time()
        wrong = {}
        count = steps = 0
        for n in range(RUNS):
            r = p.evaluate("s => window.__money.sequence(s)", SEED + n)
            steps += r["steps"]
            if r["bad"]:
                count += 1
                wrong.setdefault(r["bad"][0].split(":")[0], []).append((SEED + n, r))
            if count >= 200:
                break
        print("random: seed %d, %d sequences, %d steps, %d sequences wrong (%.0f s)" % (SEED, n + 1, steps, count, time.time() - start))
        for k, v in wrong.items():
            v.sort(key=lambda x: x[1]["steps"])
            print(" ", len(v), k)
            for seed, r in v[:3]:
                print("    seed", seed, r["bad"][0], "|", " / ".join(r["log"]))
        br.close()
    print("console errors:", len(errors), errors[:3])
    sys.exit(1 if failed or count or errors else 0)


main()
