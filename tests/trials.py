"""Studio → Trials, against a mocked GitHub at 390 px. FINANCE_REPO: a checkout of Finance_Repo that holds studio/creative-trials. SHOTS: folder for screenshots."""
import base64
import json
import os
from pathlib import Path
from urllib.parse import unquote, urlparse

from playwright.sync_api import sync_playwright

ROOT, REPO = Path(__file__).resolve().parents[1], Path(os.environ["FINANCE_REPO"])
trials = json.loads((REPO / "studio/creative-trials/index.json").read_text())["trials"]
ratings, trees, seen = {}, [], []


def mock(route):
    req, url = route.request, urlparse(route.request.url)
    if url.hostname == "app.test":
        p = ROOT / (url.path.strip("/") or "index.html")
        return route.fulfill(path=p) if p.is_file() else route.abort()
    if url.hostname != "api.github.com":
        return route.abort()
    if url.path.endswith("/git/blobs"):
        ratings["sent"] = json.loads(base64.b64decode(req.post_data_json["content"]))
        return route.fulfill(json={"sha": "b"})
    if url.path.endswith("/git/ref/heads/main"):
        return route.fulfill(json={"object": {"sha": "head"}})
    if url.path.endswith("/git/commits/head"):
        return route.fulfill(json={"tree": {"sha": "t"}})
    if url.path.endswith("/git/trees") and req.method == "POST":
        trees.append([x["path"] for x in req.post_data_json["tree"]])
        return route.fulfill(json={"sha": "t2"})
    if url.path.endswith(("/git/commits", "/git/refs/heads/main")):
        return route.fulfill(json={"sha": "c"})
    if url.path == "/user":
        return route.fulfill(json={"login": "tester"})
    key = unquote(url.path.split("/contents/")[-1])
    if key.startswith(("studio/creative-trials/", "bookmarks/")) and (REPO / key).is_file():
        seen.append(key)
        data = (REPO / key).read_bytes()
        return route.fulfill(body=data) if "raw" in req.headers["accept"] else route.fulfill(json={"content": base64.b64encode(data).decode()})
    return route.fulfill(status=404, json={"message": "Missing mock"})


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv("STUDIO_CHROME") or None)
    page = b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, service_workers="block")
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", mock)
    page.add_init_script("localStorage.setItem('rm.token','test')")
    page.goto("https://app.test/")
    page.evaluate("document.querySelector('[data-tab=\"studio\"], [data-go=\"studio\"]')?.click()")
    page.locator('[data-seg="studio"] [data-s="trials"]').click()
    page.locator(".trial").first.wait_for()
    assert page.locator(".trial").count() == len(trials) and page.locator("#trialCount").inner_text() == str(len(trials))
    shots = Path(os.getenv("SHOTS", ""))
    for i, t in enumerate(trials):
        card = page.locator(f'[data-trial="{t["slug"]}"]')
        card.scroll_into_view_if_needed()
        assert t["title"] in card.inner_text() and ("Not certified" in card.inner_text()) == (not t["certified"])
        page.wait_for_function("s => [...document.querySelectorAll(`[data-trial='${s}'] .sl`)].every(e => e.style.backgroundImage)", arg=t["slug"])
        assert card.locator(".sl").count() == (n := len(t["slides"]))
        card.locator('[data-snav$=":1"]').click()
        page.wait_for_function("i => document.querySelector(`[data-cnt='t${i}']`).textContent.startsWith('2 / ')", arg=i)
        card.locator(f'[data-sgo="t{i}:0"]').click()
        page.wait_for_function("i => document.querySelector(`[data-cnt='t${i}']`).textContent.startsWith('1 / ')", arg=i)
        if os.getenv("SHOTS"):
            page.evaluate("s => document.querySelector(`[data-trial='${s}']`).scrollIntoView()", t["slug"])
            page.screenshot(path=shots / f"trial-{i + 1}.png")
        said = card.inner_text()
        assert all(x in said for x in ("Words", "Pictures", t["scores"]["reader"]["note"])) and all((x in said) == (t["scores"]["reader"]["score"] is not None and t["scores"]["reader"]["version"] == v) for x, v in ((", for an earlier version.", "earlier"), (", version not proven.", "unknown")))
        for d in card.locator("details").all():
            d.locator("summary").click()
        page.wait_for_function("s => [...document.querySelectorAll(`[data-trial='${s}'] img`)].every(e => e.complete && e.naturalWidth > 0)", arg=t["slug"])
        for name, k in (("Words", "copy"), ("Pictures", "visual")):
            box = card.locator(f'[data-tscore="{name}"]')
            assert box.locator(".marks li").count() == len(t["scores"][k]["rows"]) and all(r["why"] in box.inner_text() for r in t["scores"][k]["rows"])
        assert page.evaluate("document.documentElement.scrollWidth <= 390")
        if os.getenv("SHOTS"):
            card.locator('[data-tscore="Words"]').scroll_into_view_if_needed()
            page.evaluate("s => document.querySelector(`[data-trial='${s}'] [data-tscore]`).scrollIntoView()", t["slug"])
            page.screenshot(path=shots / f"scores-{i + 1}.png")
        assert (t.get("kind") or "Experiment") in card.inner_text() and card.locator(".refs img").count() == len(t["references"]) and f'{t["cost"]["tokens"]:,}'.replace(",", "") in card.inner_text().replace(",", "")
        assert card.locator("[data-pdel],[data-share],[data-save],[data-cuse],[data-rsend]").count() == 0      # nothing here publishes, shares, deletes or builds
        if t["slides"][0]["type"] == "video":
            card.locator("[data-tplay]").click()
            card.locator(".sl video").wait_for()
        if t.get("film"):
            card.locator("[data-tfilm]").click()
            page.wait_for_function("s => document.querySelector(`[data-trial='${s}'] .film video`)?.src.startsWith('blob:')", arg=t["slug"])
        if os.getenv("SHOTS"):
            card.screenshot(path=shots / f"trial-{i + 1}-open.png")
    for width in (320, 768, 1280, 390):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        cut = page.evaluate("""() => [...document.querySelectorAll('.trial .marks li, .trial .reader, .trial summary, .trial p')].filter(e => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth)).map(e => e.textContent.slice(0, 60))""")
        assert not cut, (width, cut)                                  # every scorecard is open here: no line of any trial runs out of its box
    if os.getenv("SHOTS"):
        page.set_viewport_size({"width": 320, "height": 800})
        page.locator('.trial [data-tscore="Words"]').first.screenshot(path=shots / "scores-320.png")
        page.set_viewport_size({"width": 390, "height": 844})
    # one broken scorecard says so and takes nothing else with it
    whole = json.dumps(trials)
    bad = json.loads(whole)
    for t, x in zip(bad, [None, "good", {}, {"copy": None, "visual": {"rows": None}, "reader": None}, {**bad[4]["scores"], "reader": {"score": 5, "of": 5, "current": "false", "version": "this", "note": "x"}},
                          {**bad[5]["scores"], "reader": {"score": "5", "of": 5, "current": True, "version": "this", "note": 7}}, {**bad[6]["scores"], "copy": {"rows": [None, {"what": "A"}, {"what": "B", "mark": "great", "slides": "2", "why": None}]}}]):
        t["scores"] = x
    shown = page.evaluate("b => { const keep = trials; trials = b; drawTrials(); const out = [...document.querySelectorAll('.trial')].map(e => e.textContent); trials = keep; drawTrials(); return out }", bad)
    assert len(shown) == len(trials) and not errors, errors
    assert "no whole scorecard" in shown[2] and "no whole scorecard" in shown[3] and "version not proven" in shown[4] and "5 of 5" not in shown[5] and "No reason given." in shown[6]
    first = page.locator(".trial").first
    first.locator('[data-trv="fine"]').click()
    first.locator("textarea").fill("Good idea, weak slide 4")
    first.locator("[data-trsend]").click()
    first.get_by_text("Saved with the trial.").wait_for()
    slug = trials[0]["slug"]
    assert trees == [[f"studio/creative-trials/ratings/{slug}.json"]] and ratings["sent"]["verdict"] == "fine" and ratings["sent"]["slug"] == slug
    assert "You rated it Fine: Good idea, weak slide 4" in first.inner_text()
    page.evaluate("cars = []; drawCarousels()")                       # the feed's own list knows nothing of them
    assert page.locator("#carGrid .car").count() == 0 and not errors, errors
    b.close()
print("trials: ok")
