"""Run with Python Playwright and Chromium. All network requests are intercepted."""
import base64
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TODAY = "2026-12-15T00:01:00+05:30"
OLD = "2026-12-14T23:59:00+05:30"
slug = "example"
stage = dict(stage="copy-v2", input=50, cache_read=900, output=50, token_limit=1000,
             turns=1, status="failed")
run = dict(at=TODAY, slug=slug, title="Example", kind="carousel", phase="first-build",
           status="failed", measurements=[
               dict(model="deepseek", spend=0.21, currency="USD", tokens=1000, per_stage=[stage], detail=dict(cache_read=900)),
               dict(model="sonnet", tokens=500), dict(model="seedream", tokens=50000)])
files = {
    "studio/schedule/now/older.json": dict(status="done", added=OLD, result="news/morning/2026-12-14/brief-1234.json"),
    "news/morning/2026-12-14/brief-1234.json": dict(date="2026-12-14", market_phase="live", headline="Old"),
    "studio/schedule/build/a.json": dict(slug=slug, kind="carousel", status="failed", added=TODAY),
    "studio/jobs/b.json": dict(id=slug, status="blocked", updated=TODAY, blocked="Review copy"),
    "studio/jobs/c.json": dict(id="older", status="blocked", updated=OLD, blocked="Review chart"),
    "studio/carousel-usage.json": {"runs": {"one": run}},
    "studio/model-usage/2026-12.json": {"runs": {"one": run}},
    "studio/post-tokens.json": json.loads((ROOT / "tests/post-tokens.json").read_text()),
    "studio/dev-usage.json": json.loads((ROOT / "tests/dev-usage.json").read_text()),
    "studio/benchmarks/history.json": json.loads((ROOT / "tests/history.json").read_text()),
    "live.json": {"updated": OLD, "runs": []},
}


uploads = []
def mock(route):
    request = route.request
    url = urlparse(request.url)
    if url.hostname == "app.test":
        path = ROOT / (url.path.strip("/") or "index.html")
        if path.is_file():
            return route.fulfill(path=path)
    if url.hostname != "api.github.com":
        return route.abort()
    if url.path.endswith("/git/blobs"):
        uploads.append(json.loads(base64.b64decode(request.post_data_json["content"])))
        return route.fulfill(json={"sha": "uploaded"})
    if url.path.endswith("/git/ref/heads/main"):
        return route.fulfill(json={"object": {"sha": "head"}})
    if url.path.endswith("/git/commits/head"):
        return route.fulfill(json={"tree":{"sha":"tree"}})
    if url.path.endswith("/git/trees"):
        path = request.post_data_json["tree"][0]["path"]
        assert path.startswith("studio/schedule/flow-topics/") and path.endswith(".json")
        return route.fulfill(json={"sha":"tree2"})
    if url.path.endswith(("/git/commits","/git/refs/heads/main")):
        return route.fulfill(json={"sha":"commit"})
    if url.path.endswith("/git/trees/main"):
        return route.fulfill(json={"tree":[dict(type="blob",path=k,sha="mock") for k in files]})
    if url.path == "/user":
        return route.fulfill(json={"login": "tester"})
    if "/git/ref/heads/usage-" in url.path:
        return route.fulfill(json={"object": {"sha": url.path.split("/")[-1]}})
    if url.path.endswith("/contents/usage.json") and url.query.startswith("ref=usage-"):
        payload = {"updated": TODAY, "balance": {"currency": "USD", "total": "0.00" if url.query.endswith("byteplus") else "9.21"}}
        if url.query.endswith("codex"):
            payload = {"updated": TODAY, "unavailable": True, "reason": "login"}
        return route.fulfill(json={"content": base64.b64encode(json.dumps(payload).encode()).decode()})
    key = url.path.split("/contents/")[-1]
    if key in ("studio/schedule/build", "studio/jobs"):
        return route.fulfill(json=[dict(name=k.split("/")[-1], path=k, sha=k)
                                   for k in files if k.startswith(key+"/")])
    if key in files:
        if "raw" in request.headers["accept"]:
            return route.fulfill(json=files[key])
        data = base64.b64encode(json.dumps(files[key]).encode()).decode()
        return route.fulfill(json={"content": data})
    return route.fulfill(status=404, json={"message": "Missing mock"})


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("STUDIO_CHROME") or None)
    page = browser.new_page(viewport={"width": 390, "height": 844}, service_workers="block")
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", mock)
    page.add_init_script("localStorage.setItem('rm.token','test')")
    page.clock.set_fixed_time(datetime(2026, 12, 14, 18, 32, tzinfo=timezone.utc))
    page.goto("https://app.test/")
    page.locator("#walletSummary strong").first.wait_for()
    assert page.locator("#walletSummary strong").all_inner_texts() == ["$0.00", "$9.21"]
    assert page.locator("#walletSummary a").first.get_attribute("href") == "https://console.byteplus.com/finance/overview"
    assert page.evaluate("walletView({reason:'setup'})") == "Setup needed"
    page.locator("#externalUsage").get_by_text("Codex login expired").wait_for(state="attached")
    assert page.evaluate("walletView({balance:{currency:'USD',total:null}})") == "Unavailable"
    for width in (320, 768, 1280, 390):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("#flowTopic").fill("GST split")
    page.locator("#topicAdd").click()
    page.locator("#topicList .queueRow").wait_for()
    assert len(uploads)==1 and uploads[0]["status"]=="queued" and uploads[0]["topic"]=="GST split"
    page.locator("#flowTopic").fill("gst split")
    page.locator("#topicAdd").click()
    assert len(uploads)==1
    page.locator("#bellN").wait_for()
    assert page.locator("#bellN").text_content() == "1"
    page.evaluate("loadNow(['studio/schedule/now/older.json','news/morning/2026-12-14/brief-1234.json'])")
    assert page.locator("#nowBrief").inner_text() == ""
    assert "Earlier briefs" in page.locator("#nowHist").inner_text()
    page.locator("#bell").click()
    assert not page.locator('[data-ans-in="older"]').is_visible()
    page.locator("#olderQuestions > summary").click()
    page.locator("#olderQuestions .reply > summary").click()
    reply = page.locator('[data-ans-in="older"]')
    reply.fill("Keep this answer")
    reply.blur()
    page.evaluate("loadLive()")
    assert reply.is_visible() and reply.input_value() == "Keep this answer"
    del files["studio/jobs/b.json"]
    del files["studio/schedule/build/a.json"]
    page.evaluate("loadLive()")
    page.locator("#live").wait_for(state="hidden")
    assert not page.locator("#bellN").is_visible()
    page.keyboard.press("Escape")
    page.locator("#openAnalytics").click()
    page.locator(".usageStrip").wait_for()
    assert page.locator(".usageStrip strong").all_text_contents() == ["1.5K","1.5K","90%"]
    assert "DeepSeek $0.21" in page.locator(".spendAlert").inner_text()
    assert page.evaluate("""() => {
      const run = spend => ({slug:'a', measurements:[{model:'deepseek',currency:'USD',spend},
                                                     {model:'seedream',currency:'USD',spend:1}]});
      const over = deepSeekAlerts([run(.12),run(.09),run(null)]);
      return !deepSeekAlerts([run(.12),run(.08)]).size && over.get('a').micros === 210000
        && over.get('a').partial && !deepSeekAlerts([run(null)]).size;
    }""")
    page.locator(".analytics-post > summary").click()
    page.locator(".analytics-post .analytics-help > summary").first.click()
    page.locator("#analyticsRefresh").click()
    page.locator(".analytics-post .stageLine").wait_for()
    assert "Limit reached" in page.locator(".analytics-post .stageLine").inner_text()
    goal = page.locator("#tokenGoal")
    assert "0 of 5" in goal.inner_text() and "610.75K" in goal.inner_text()
    assert "1.23B" in goal.inner_text() and "14 project sessions" in goal.inner_text() and "97%" in goal.inner_text()
    goal.locator('[data-post="midday-2026-12-21-v2"] > summary').click()
    assert "352.29K" in goal.inner_text() and "rechecks 3" in goal.inner_text()
    page.locator("#analyticsRefresh").click()
    page.locator('#tokenGoal [data-post="midday-2026-12-21-v2"][open]').wait_for()
    past = page.locator("#failureBook")
    assert "1 of 2" in past.inner_text() and "2 failed builds" in past.inner_text()
    past.locator('[data-post="all"] > summary').click()
    assert "A provider was out that day" in past.inner_text()              # an outage is never shown as a repair
    past.locator('[data-post="postmarket-2026-12-21-v2"] > summary').click()
    assert "finishes offline" in past.inner_text() and "0 of 1 cleared" in past.inner_text()
    if os.getenv("SHOT_PAST"):
        past.screenshot(path=os.environ["SHOT_PAST"])
    if os.getenv("SHOT"):
        goal.screenshot(path=os.environ["SHOT"])
    for width in (320,390,768,1280):
        page.set_viewport_size({"width":width,"height":844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("#analyticsPeriod").select_option("7")
    assert page.locator(".analytics-post").count() == 0
    page.locator("#analyticsPeriod").select_option("today")
    assert page.locator(".analytics-post").count() == 1
    assert page.evaluate("""() => {
      const req = {'x.json': {m:{slug:'old',added:'2026-12-14T12:10:00Z',status:'pending'}}};
      const live = {runs:[{id:'x',status:'running'}]};
      return !activity(req,[],{...live,updated:'2026-12-14T12:11:00Z'}).rows.length &&
        activity(req,[],{...live,updated:new Date().toISOString()}).rows[0].st==='running';
    }""")
    for i in range(65):
        bid=f"bookmark-{i:03}"
        files[f"bookmarks/{bid}/bookmark.json"]=dict(id=bid,added=OLD,images=[],source="web",note=bid)
    files["studio/artwork/example/art.json"]=dict(bookmark="bookmark-000",status="used",used_by="example-post")
    files["studio/artwork/reserved/art.json"]=dict(bookmark="bookmark-001",status="picked",used_by="future-post")
    page.locator('[data-tab="saved"]').click()
    page.locator('#bmFilter [data-f="used"]').click()
    assert "example-post" in page.locator("#bmGrid").inner_text()
    assert "Unused · 63" in page.locator("#bmFilter").inner_text()
    page.locator('#bmFilter [data-f="picked"]').click()
    assert "future-post" in page.locator("#bmGrid").inner_text()
    assert not page.locator("[data-again]").count()
    assert not errors, errors
    browser.close()
    print("PASS: activity, archives, drafts, usage, refresh, filters and responsive widths")
