"""Browser tests for Waypoint Slop, with fake tile, routing, search and elevation servers.

Usage: python3 -I e2e.py <dist> <chrome executable> <screenshot dir> [--only a,b] [--jobs N] [--list]

The checks are grouped into suites that each start from a fresh page, so they can run in
parallel (--jobs, default: up to 4) or alone (--only). See README.md for which suite covers what.
Needs: pip install playwright mapbox-vector-tile shapely numpy pillow"""
import argparse, base64 as _b64, functools, json, math, os, re, subprocess, sys, time
from pathlib import Path
import mapbox_vector_tile
import shapely
from shapely.geometry import LineString, Point, Polygon, box
from playwright.sync_api import sync_playwright, Page

parser = argparse.ArgumentParser()
parser.add_argument("dist"); parser.add_argument("exe"); parser.add_argument("out")
parser.add_argument("--only", default="", help="comma-separated suites to run (default: all)")
parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1), help="suites run in parallel")
parser.add_argument("--shard", default="", help="i/n: run only the i-th of n cost-balanced groups of the selected suites (for CI)")
parser.add_argument("--list", action="store_true", help="list the suites and exit")
parser.add_argument("--worker", default="", help=argparse.SUPPRESS)
parser.add_argument("--port", type=int, default=8777, help=argparse.SUPPRESS)
ARGS = parser.parse_args()
# Slower machines (CI) set E2E_SLOW=2.5: every timeout (Playwright's defaults and each explicit timeout=), every fixed
# wait_for_timeout and the per-suite time limit are multiplied by it. Write new timeouts as timeout=int(N * SLOW), and wait for a condition
# (wait_ok, wait_for_function) rather than a fixed wait_for_timeout before reading something that animates.
SLOW = float(os.environ.get("E2E_SLOW", "1"))
DIST, EXE, OUT = ARGS.dist, ARGS.exe, ARGS.out
# Fixed waits (page.wait_for_timeout, ~400 of them) give an animation or a re-render time to finish. On a slow machine
# those take longer too, so every fixed wait is stretched by the same factor as the timeouts.
_fixed_wait = Page.wait_for_timeout
Page.wait_for_timeout = lambda self, timeout: _fixed_wait(self, timeout * SLOW)
HERE = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
PORT = ARGS.port
URL = f"http://localhost:{PORT}/"

# ---- A small made-up world as vector tiles (OpenMapTiles layer names) ----
R = 6378137.0
def merc(lng, lat, z=None):
    return (R * math.radians(lng), R * math.log(math.tan(math.pi / 4 + math.radians(max(-85, min(85, lat))) / 2)))
def to_merc(geom):
    return shapely.transform(geom, lambda xy: [merc(x, y) for x, y in xy])
WORLD = {
    "water": [box(-30, 35, -6, 62), box(-5, 53, 8.5, 61), box(3, 30, 20, 42.5), box(10.5, 54.3, 24, 61), box(12.5, 41, 19, 45.5)],
    "landcover": [(box(11, 47, 14, 48.6), {"class": "wood"}), (box(14.5, 49.5, 16.5, 50.5), {"class": "grass"})],
    "boundary": [(LineString([(6.5, 44), (6.5, 54)]), {"admin_level": 2, "maritime": 0}),
                 (LineString([(6.5, 50.5), (12.5, 50.5), (15, 51), (19, 50)]), {"admin_level": 2, "maritime": 0}),
                 (LineString([(13, 50.4), (13.5, 48.6), (17, 48.7)]), {"admin_level": 2, "maritime": 0}),
                 (LineString([(9, 47.5), (13, 47.6), (16, 47)]), {"admin_level": 2, "maritime": 0})],
    "transportation": [(LineString([(13.4, 52.5), (13.7, 51.0), (14.4, 50.1), (16.4, 48.2)]), {"class": "motorway"}),
                       (LineString([(2.35, 48.85), (8.7, 50.1), (13.4, 52.5)]), {"class": "motorway"}),
                       (LineString([(13.4, 52.5), (12.4, 51.3), (14.4, 50.1)]), {"class": "rail"}),
                       (LineString([(14.4, 50.1), (15.5, 49.2), (16.4, 48.2)]), {"class": "rail"})],
}
@functools.lru_cache(maxsize=None)
def tile(z, x, y):
    n = 2 ** z; size = 2 * 20037508.34 / n
    minx = -20037508.34 + x * size; maxy = 20037508.34 - y * size
    bounds = (minx, maxy - size, minx + size, maxy)
    clip = box(*bounds).buffer(size * 0.05)
    layers = []
    for name, items in WORLD.items():
        feats = []
        for item in items:
            geom, props = item if isinstance(item, tuple) else (item, {})
            g = to_merc(geom).intersection(clip)
            if not g.is_empty:
                feats.append({"geometry": g, "properties": props})
        if feats:
            layers.append({"name": name, "features": feats})
    if not layers:
        return b""
    return mapbox_vector_tile.encode(layers, default_options={"quantize_bounds": bounds, "extents": 4096})

PLACES = {"berlin": (52.52, 13.405), "prague": (50.075, 14.437), "vienna": (48.208, 16.373), "paris": (48.857, 2.352)}
errors, results, fail_routes, requests = [], [], set(), []
rail_limit = {"km": None, "flaky": 0}
def snap(target, **kw):
    """Saves a screenshot for review. These are not checks: without a GPU, Chrome can be too busy drawing a playing
    3D preview to hand over a frame in time, and a missing review picture shouldn't fail the suite. Screenshots that a
    check measures call .screenshot() directly and stay strict."""
    try:
        target.screenshot(timeout=int(10000 * SLOW), **kw)
    except Exception as e:
        print(f"note: screenshot {os.path.basename(str(kw.get('path', '')))} skipped ({type(e).__name__})")

def ok(name, cond, info="", steps=""):
    """One result. The detail is printed only for a failure (a full run's output costs tokens); steps (the step
    names of a merged check) are printed for a pass too, so the GUARDS check still finds them."""
    results.append((name, bool(cond)))
    print(("PASS" if cond else "FAIL"), name, info if not cond else (f"[{steps}]" if steps else ""))

_steps = []
def ok_step(name, cond, info=""):
    """One step of a flow (add → shows → edit → remove): recorded now, reported by the ok_all after it."""
    _steps.append((name, cond, info))

def ok_all(name, steps=None):
    """One check for a flow: it passes when every step did. The detail names each step (so a search for an old
    check name still finds it), with what a failed step saw. steps: (name, condition[, detail]) tuples, or
    the ok_step() calls since the last ok_all."""
    steps = list(_steps if steps is None else steps); _steps.clear()
    failed = [s for s in steps if not s[1]]
    ok(name, bool(steps) and not failed, " · ".join(f"{s[0]}: {'ok' if s[1] else 'FAIL ' + str(s[2] if len(s) > 2 else '')[:300]}" for s in steps), steps=" · ".join(s[0] for s in steps))

def map_settled(page, timeout=int(10000 * SLOW)):
    """Waits until the editor map has stopped moving: its zoom readout unchanged for about half a second.
    Opening a stop or leg flies the map there; reading or copying its view before it lands gets a half-way value."""
    page.evaluate("window.__settle = { t: null, n: 0 }")
    try:
        page.wait_for_function("""() => { const t = document.querySelector('#zoom-readout').textContent, w = window.__settle;
            if (w.t === t) w.n++; else { w.t = t; w.n = 0; } return w.n >= 5; }""", polling=100, timeout=timeout)
        return True
    except Exception:
        return False

def settle(page, timeout=int(5000 * SLOW)):
    """Waits until the page has nothing left to do: no routing or search under way, no debounce before an undo
    step (`<html data-pending>` is 0), the chip over the map hidden, and two animation frames have painted.
    Replaces sleeping after an action."""
    try:
        page.wait_for_function("() => (document.documentElement.dataset.pending || '0') === '0' && (document.querySelector('#map-busy')?.hidden ?? true)", timeout=timeout)
    except Exception: pass
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")

def wait_ok(page, condition, timeout=int(5000 * SLOW)):
    """Whether a condition (JavaScript) comes true within the timeout: for checks whose test is the wait itself."""
    try:
        page.wait_for_function(condition, timeout=timeout); return True
    except Exception:
        return False

# Fixes of the pitfalls in CLAUDE.md and docs/pitfalls.md, and the check that guards each (suite, check name): tests/guards.json.
# A full run fails if one of them is no longer reported, also as a step of a merged check (ok_all).
GUARDS = {g["pitfall"]: (g["suite"], g["check"]) for g in json.load(open(os.path.join(HERE, "..", "guards.json")))["guards"] if g["layer"] == "e2e"}

def zigzag(a, b, n=120):
    (x1, y1), (x2, y2) = a, b
    return [[x1 + (x2 - x1) * i / n + 0.03 * math.sin(i), y1 + (y2 - y1) * i / n + 0.02 * math.cos(i * 1.7)] for i in range(n + 1)]

CORS = {"access-control-allow-origin": "*"}
def route(r):
    u = r.request.url
    if u.startswith(f"http://localhost:{PORT}"):
        return r.continue_()
    if u == "https://tiles.openfreemap.org/planet":
        return r.fulfill(json={"tilejson": "3.0.0", "tiles": ["https://tiles.openfreemap.org/test/{z}/{x}/{y}.pbf"], "minzoom": 0, "maxzoom": 14}, headers=CORS)
    if u.startswith("https://tiles.openfreemap.org/test/"):
        z, x, y = map(int, u.split("/test/")[1].split(".")[0].split("/"))
        return r.fulfill(body=tile(z, x, y), content_type="application/x-protobuf", headers=CORS)
    if u.startswith("https://tiles.openfreemap.org/fonts/"):
        return r.fulfill(body=b"", content_type="application/x-protobuf", headers=CORS)
    if "elevation-tiles-prod/terrarium" in u:
        z, x, y = map(int, u.split("/terrarium/")[1].split(".")[0].split("/"))
        return r.fulfill(body=dem_tile(z, x, y), content_type="image/png", headers=CORS)
    if "nominatim" in u and "/reverse" in u:
        requests.append(u)
        from urllib.parse import parse_qs, urlparse
        q = parse_qs(urlparse(u).query); la, lo = float(q["lat"][0]), float(q["lon"][0])
        near = [n for n, (a, b) in PLACES.items() if abs(a - la) < 0.3 and abs(b - lo) < 0.4]
        name = near[0].title() if near else "Lakeside"
        return r.fulfill(json={"name": name, "address": {"village": name}}, headers=CORS)
    if "nominatim" in u:
        requests.append(u)
        from urllib.parse import unquote_plus
        q = unquote_plus(u.split("q=")[1].split("&")[0]).lower()
        if q == "springfield":
            return r.fulfill(json=[{"lat": "39.78", "lon": "-89.65", "name": "Springfield", "display_name": "Springfield, Sangamon County, Illinois, United States"},
                                   {"lat": "42.10", "lon": "-72.59", "name": "Springfield", "display_name": "Springfield, Hampden County, Massachusetts, United States"},
                                   {"lat": "37.21", "lon": "-93.29", "name": "Springfield", "display_name": "Springfield, Greene County, Missouri, United States"}], headers=CORS)
        if q == "wien hbf":
            return r.fulfill(json=[
                {"lat": "48.1849", "lon": "16.3772", "name": "Wien Hauptbahnhof", "display_name": "Wien Hauptbahnhof, Eingang Süd, Favoriten, Wien, Österreich", "category": "railway", "type": "subway_entrance"},
                {"lat": "48.1852", "lon": "16.3766", "name": "Wien Hauptbahnhof", "display_name": "Wien Hauptbahnhof, Favoriten, Wien, Österreich", "category": "railway", "type": "station"},
                {"lat": "48.1855", "lon": "16.3760", "name": "Wien Hauptbahnhof", "display_name": "Wien Hauptbahnhof, Bahnsteig 3, Wien, Österreich", "category": "public_transport", "type": "platform"},
                {"lat": "47.0722", "lon": "15.4167", "name": "Graz Hauptbahnhof", "display_name": "Graz Hauptbahnhof, Graz, Steiermark, Österreich", "category": "railway", "type": "station"}], headers=CORS)
        if q == "mallorca":
            return r.fulfill(json=[{"lat": "39.61", "lon": "2.99", "name": "Mallorca", "display_name": "Mallorca, Illes Balears, España", "category": "place", "type": "island", "boundingbox": ["39.26", "39.96", "2.30", "3.48"]}], headers=CORS)
        if q in ("fra airport", "jfk airport"):
            code = q[:3].upper()
            lat, lng = (50.0379, 8.5622) if code == "FRA" else (40.6413, -73.7781)
            return r.fulfill(json=[{"lat": str(lat), "lon": str(lng), "name": f"{code} Airport", "display_name": f"{code} Airport", "category": "aeroway", "type": "aerodrome", "extratags": {"iata": code}}], headers=CORS)
        lat, lng = PLACES.get(q, (50, 10))
        return r.fulfill(json=[{"lat": str(lat), "lon": str(lng), "name": q.title(), "display_name": q.title()}], headers=CORS)
    if "api.adsbdb.com" in u:
        requests.append(u)
        if u.endswith("/LH400"):
            airport = lambda name, iata, lat, lng: {"name": name, "iata_code": iata, "icao_code": "X" + iata, "latitude": lat, "longitude": lng}
            return r.fulfill(json={"response": {"flightroute": {"callsign": "DLH400", "callsign_iata": "LH400", "airline": {"name": "Lufthansa"},
                "origin": airport("Frankfurt am Main Airport", "FRA", 50.0379, 8.5622), "destination": airport("John F Kennedy International Airport", "JFK", 40.6413, -73.7781)}}}, headers=CORS)
        return r.fulfill(status=404, json={"response": "unknown callsign"}, headers=CORS)
    if "/route/v1/driving/" in u:
        requests.append(u)
        pts = [tuple(map(float, p.split(","))) for p in u.split("/driving/")[1].split("?")[0].split(";")]
        if any(k in u for k in fail_routes):
            return r.fulfill(status=503, body="down", headers=CORS)
        coords = []
        for a, b in zip(pts, pts[1:]):
            coords += zigzag(a, b)[(1 if coords else 0):]
        return r.fulfill(json={"code": "Ok", "routes": [{"geometry": {"coordinates": coords}}], "waypoints": [{"location": list(p)} for p in pts]}, headers=CORS)
    if "overpass" in u:
        requests.append(u)
        from urllib.parse import parse_qs, unquote_plus
        body = unquote_plus(r.request.post_data or "")
        import re
        nodes = [{"type": "node", "id": i, "lat": float(la) + 0.01, "lon": float(lo) + 0.01, "tags": {"railway": "station"}} for i, (la, lo) in enumerate(re.findall(r"around:\d+,([-\d.]+),([-\d.]+)", body))]
        return r.fulfill(json={"elements": nodes}, headers=CORS)
    if "brouter.de/brouter" in u:
        from urllib.parse import parse_qs, urlparse
        q = parse_qs(urlparse(u).query)
        requests.append(u)
        pts = [tuple(map(float, p.split(","))) for p in q["lonlats"][0].split("|")]
        import math
        km = lambda a, b: 111 * math.hypot(a[1] - b[1], (a[0] - b[0]) * math.cos(math.radians(a[1])))
        # Like the real server, refuse searches it can't finish (here: any stretch over the limit).
        if rail_limit["flaky"] > 0:
            rail_limit["flaky"] -= 1
            return r.fulfill(status=400, body="operation killed by thread-priority-watchdog after 12 seconds\n", headers=CORS)
        if rail_limit["km"] and any(km(a, b) > rail_limit["km"] for a, b in zip(pts, pts[1:])):
            return r.fulfill(status=400, body="no track found at pass=0\n", headers=CORS)
        coords = []
        for a, b in zip(pts, pts[1:]):
            coords += zigzag(a, b, 60)[(1 if coords else 0):]
        return r.fulfill(json={"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"profile": q["profile"][0]}, "geometry": {"type": "LineString", "coordinates": coords}}]}, headers=CORS)
    return r.abort()

from PIL import Image as _I, ImageDraw as _D, ImageChops as _IC
import numpy as _np
_dem_cache = {}
def dem_tile(z, x, y):
    """Terrarium elevation tile: rolling hills up to ~1800 m (elevation = R*256 + G + B/256 - 32768)."""
    key = (z, x, y)
    if key not in _dem_cache:
        n = 2 ** z
        px = (x + (_np.arange(256) + 0.5) / 256) / n
        py = (y + (_np.arange(256) + 0.5) / 256) / n
        X, Y = _np.meshgrid(px, py)
        e = 900 + 900 * _np.sin(X * 2 * _np.pi * 180) * _np.cos(Y * 2 * _np.pi * 140)
        # Bumps a few kilometres across, like ridges along a road (the camera must not jump over them).
        e = e + 150 * _np.sin(X * 2 * _np.pi * 5000) * _np.cos(Y * 2 * _np.pi * 4000)
        v = e + 32768
        r = _np.floor(v / 256); g = _np.floor(v - r * 256); bb = _np.floor((v - _np.floor(v)) * 256)
        im = _I.fromarray(_np.stack([r, g, bb], -1).astype(_np.uint8), "RGB")
        buf = _io.BytesIO(); im.save(buf, "PNG"); _dem_cache[key] = buf.getvalue()
    return _dem_cache[key]
import io as _io
def png(color):
    im = _I.new("RGB", (400, 300), color); _D.Draw(im).ellipse((100, 50, 300, 250), fill="white")
    b = _io.BytesIO(); im.save(b, "PNG"); return b.getvalue()

def ffprobe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,nb_frames:format=duration", "-of", "json", path], capture_output=True, text=True).stdout
    data = json.loads(out); s = data["streams"][0]
    return s["codec_name"], s["width"], s["height"], float(data["format"]["duration"]), int(s.get("nb_frames", 0))

GPX = '<gpx><trk><name>Alpine hike</name><trkseg>' + "".join(f'<trkpt lat="{47.3 + i * 0.004}" lon="{11.4 + i * 0.006 + 0.01 * math.sin(i / 4)}"/>' for i in range(80)) + "</trkseg></trk></gpx>"

BUSY_WATCH = """
window.__busySeen = [];
document.addEventListener('DOMContentLoaded', () => {
  const chip = document.querySelector('#map-busy');
  if (!chip) return;  // not the app (design.html)
  new MutationObserver(() => { if (!chip.hidden) window.__busySeen.push(chip.textContent); }).observe(chip, { attributes: true, childList: true, subtree: true });
});
"""
def watch(page):
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and "ERR_FAILED" not in m.text and "net::" not in m.text and "503" not in m.text and "400 (Bad Request)" not in m.text else None)

def open_leg(page, i):
    leg = page.locator(".leg").nth(i)
    if "is-open" not in (leg.get_attribute("class") or ""):
        leg.locator(".leg-summary").click()
    return leg

def open_stop(page, i):
    stop = page.locator(".stop").nth(i)
    if "is-open" not in (stop.get_attribute("class") or ""):
        stop.locator(".stop-badge").click()
    return stop

def stop_menu(page, i, label):
    page.locator(".stop").nth(i).locator('button[title="More actions"]').click()
    page.locator(".popover-item", has_text=label).first.click()

def set_mode(page, i, mode, tap=False):
    leg = open_leg(page, i)
    button = leg.locator(f'.mode[aria-label="{mode}"]')
    button.tap() if tap else button.click()

def leg_mode(page, i):
    return page.locator(".leg").nth(i).locator(".leg-mode").inner_text().strip()

def leg_secs(page, i):
    return float(page.locator(".leg").nth(i).locator(".leg-time").inner_text().split(" s")[0])

def leg_auto(page, i):
    return "✎" not in page.locator(".leg").nth(i).locator(".leg-time").inner_text()

def add(page, name, expect):
    page.fill("#search-input", name)
    page.press("#search-input", "Enter")
    # The app itself queues searches one per second, so there is no need to wait here.
    page.wait_for_function(f"document.querySelectorAll('.stop').length === {expect}", timeout=int(8000 * SLOW))


DESKTOP = dict(viewport={"width": 1440, "height": 900}, device_scale_factor=2, accept_downloads=True, permissions=["clipboard-read", "clipboard-write"])

def ink_offset(locator, inset=3, name=""):
    """How far (CSS px, + = lower) the ink inside an element sits from its vertical middle (screenshot rows that differ from the background)."""
    import io
    from PIL import Image as _I
    png = locator.screenshot()
    if name: open(f"{OUT}/{name}.png", "wb").write(png)
    im = _I.open(io.BytesIO(png)).convert("L"); w, h = im.size; px = im.load()
    back = px[inset, inset]
    rows = [y for y in range(inset, h - inset) if any(abs(px[x, y] - back) > 60 for x in range(inset, w - inset))]
    scale = h / locator.bounding_box()["height"]
    return ((rows[0] + rows[-1]) / 2 - (h - 1) / 2) / scale if rows else 99


def new_page(browser, **options):
    """A fresh browser context with the fake servers, and the app opened in it."""
    ctx = browser.new_context(**{"viewport": {"width": 1440, "height": 900}, "accept_downloads": True, **options})
    ctx.add_init_script(BUSY_WATCH)
    ctx.route("**/*", route)
    page = ctx.new_page(); watch(page)
    page.goto(URL)
    page.wait_for_selector("#editor-map canvas", state="attached")
    return ctx, page

def route_ready(page, timeout=int(8000 * SLOW)):
    """Waits for "Route ready" in the status line (the fake routers answer at once; only `routing` needs longer, for its retries)."""
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=timeout)

def scrub_to(page, value):
    """Moves the preview's position slider (0–1000) as a drag would."""
    page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", value)

def stage_idle(page, action, timeout=int(3000 * SLOW)):
    """Runs action (one that redraws the video frame) and waits until the frame has finished drawing.
    If nothing needed drawing, the frame never reports it: then it goes on after the timeout."""
    before = page.locator("#stage").get_attribute("data-idle") or "0"
    action()
    try: page.wait_for_function(f"(document.querySelector('#stage').dataset.idle || '0') !== '{before}'", timeout=timeout)
    except Exception: pass
    # An idle from the frame before can land just after the action; two animation frames let the overlay paint.
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")

def open_preview(page, timeout=int(3000 * SLOW)):
    """Opens the preview and waits until it plays: the player has drawn a frame at a new moment.
    (A playing preview never goes idle, so stage_idle would only time out here.)"""
    before = page.locator("#scrubber").get_attribute("data-time") or ""
    page.click("#preview-button")
    try: page.wait_for_function("b => (document.querySelector('#scrubber').dataset.time || '') !== b", arg=before, timeout=timeout)
    except Exception: pass

def export_timeout(seconds, fps=30, per_frame=0.25):
    """Milliseconds to wait for an export of this many seconds of video: 10 s plus a quarter second a frame
    (use per_frame=0.9 for 3D with terrain). A hang then fails in a minute, not in five."""
    return int((10 + seconds * fps * per_frame) * 1000 * SLOW)

def three_stops(page):
    for i, name in enumerate(["berlin", "prague", "vienna"], 1):
        add(page, name, i)
    route_ready(page)

def set_bound(page, key, value):
    """Sets a data-bind input that may sit in a closed section."""
    page.evaluate("([k, v]) => { const e = document.querySelector(`[data-bind=\"${k}\"]`); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }", [key, str(value)])

def save_project(page, name):
    with page.expect_download() as dl:
        page.click("#menu summary"); page.click("#save-project")
    dl.value.save_as(f"{OUT}/{name}")
    return json.load(open(f"{OUT}/{name}"))

def teams_on(page):
    page.click("#menu summary"); page.locator("#teams-switch").check(force=True)
    if page.evaluate("document.querySelector('#menu').open"): page.click("#menu summary")

def load_project(page, data, timeout=int(5000 * SLOW)):
    """Opens a project (a dict) as if the person picked its file, and waits until it is open and its route
    drawn ("Opened f.json. Route ready.", nothing busy)."""
    page.evaluate("document.querySelector('#status').textContent = ''")
    page.set_input_files("#project-file", {"name": "f.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()})
    routed = any(t.get("legs") for t in data.get("teams", []))
    page.wait_for_function("""routed => { const s = document.querySelector('#status').textContent;
      return (s.includes('Opened') && (!routed || s.includes('Route ready')) || s.includes('Routing failed')) && document.querySelector('#map-busy').hidden; }""", arg=routed, timeout=timeout)

def zoom_at(page, seconds, total, wait=0):
    """The camera zoom the preview shows at a time (the preview must be open)."""
    page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", round(seconds / total * 1000))
    if wait: page.wait_for_timeout(wait)
    return float(page.inner_text("#camera-zoom").split("Zoom ")[1].split(" ")[0])

# Layout checks for the creator suites (camera detour rows, steppers).
# Layout of a camera detour (fold rows and the preview bar's pairs): each label sits beside its stepper, nothing scrolls sideways.
SAME_LINE = """(root, labels) => labels.map(name => {
    const l = [...root.querySelectorAll('.detour-label, .mini-label')].find(e => e.firstChild && e.firstChild.textContent.trim() === name);
    if (!l) return name + ': no label';
    const s = l.closest('.detour-field, .stop-pair')?.querySelector('.stepper');
    if (!s) return name + ': no stepper beside it';
    const a = l.getBoundingClientRect(), b = s.getBoundingClientRect();
    return (Math.abs(a.top - b.top) <= 6 || Math.abs(a.top + a.height / 2 - b.top - b.height / 2) <= 4) && a.right <= b.left + 1 ? '' : `${name}: ${Math.round(a.top)} vs ${Math.round(b.top)}`;
}).filter(Boolean)"""
FITS = "els => els.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className + ' ' + e.scrollWidth + '>' + e.clientWidth)"
# The preview's bar: nothing sticks out of it or the window, Export and Close inside ('' when it fits).
PLAYER_BAR_FITS = """() => { const bar = document.querySelector('.player-bar'), r = bar.getBoundingClientRect(), bad = [];
    if (bar.scrollWidth > bar.clientWidth + 1) bad.push(`bar ${bar.scrollWidth}>${bar.clientWidth}`);
    if (document.documentElement.scrollWidth > innerWidth) bad.push(`page ${document.documentElement.scrollWidth}>${innerWidth}`);
    for (const id of ['export-button', 'close-player', 'more-exports']) { const b = document.getElementById(id).getBoundingClientRect();
      if (b.right > r.right + 1 || b.left < r.left - 1 || b.bottom > r.bottom + 1) bad.push(`${id} at ${Math.round(b.left)}..${Math.round(b.right)} of ${Math.round(r.right)}`); }
    return bad.join(', '); }"""
# Options whose text is wider than their select's text area (its box less padding and the arrow, 24 px).
SELECT_FITS = """els => els.flatMap(s => { const cs = getComputedStyle(s), c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
    const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
    return [...s.options].filter(o => c.measureText(o.text).width > room).map(o => `${o.text}: ${Math.round(c.measureText(o.text).width)} > ${Math.round(room)}`); })"""
# How far the unit sits from the right edge of the digits (the number's ink, from its font and alignment).
UNIT_GAP = """i => { const cs = getComputedStyle(i); const c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
    const w = c.measureText(i.value).width, r = i.getBoundingClientRect();
    const left = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const box = r.width - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const right = cs.textAlign === 'right' || cs.textAlign === 'end' ? left + box : cs.textAlign === 'center' ? left + (box + w) / 2 : left + w;
    return i.parentElement.querySelector('.stepper-unit').getBoundingClientRect().left - right; }"""
def video_info(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,bit_rate:format=duration", "-of", "json", path], capture_output=True, text=True).stdout
    data = json.loads(out); num, den = data["streams"][0]["avg_frame_rate"].split("/")
    return float(num) / float(den), float(data["format"]["duration"])

def creator_trip(data):
    """The demo as the creator suites use it: 4 s legs without pauses, the video's camera at zoom 10, no text."""
    for team in data["teams"]:
        for l in team["legs"]:
            l.update({"duration": 4, "hold": 0, "autoDuration": False, "camera": "auto", "zoom": None, "keys": []})
    data["video"].update({"intro": 0, "outro": 0, "legCaption": False, "progressBar": False, "credits": False, "headline": "", "subtitle": "", "quality": 720})
    data["video"]["camera"].update({"zoom": 10, "maxSpeed": 0, "offsetX": 0, "lookAhead": 0})
    return data

def creator_start(browser):
    """A page with the demo and the camera the creator suites start from (Chase cam, then Close follow: flat, the
    tilt and turn of Chase cam kept), as creator_trip; the team without a picture and no camera damping."""
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    page.click("#tab-video")
    for name in ("Chase cam", "Close follow"):
        page.locator("#camera-presets .preset-button", has_text=name).click()
    data = creator_trip(save_project(page, "creator-start.json"))
    data["teams"][0]["image"] = None
    data["video"]["camera"].update({"damping": 0})
    page.click("#tab-route")
    return ctx, page, data

def creator_detour_trip(data):
    """Linear 4 s legs with no moves, waits or detours, a 1 s opening and ending; and the video's length."""
    cs = json.loads(json.dumps(data))
    for l in cs["teams"][0]["legs"]: l.update({"keys": [], "waits": [], "cameraStops": [], "duration": 4, "hold": 0, "autoDuration": False, "easing": "linear"})
    cs["video"].update({"intro": 1, "outro": 1})
    return cs, 2 + 4 * len(cs["teams"][0]["legs"])

def creator_helpers():
    load = load_project
    def scrub(page, seconds, total):
        page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", round(seconds / total * 1000))
    return load, scrub, zoom_at

def suite_creator_waits(browser):
    """Creators: waits along a leg (the marker stands still), captions, the trip clock, adding a wait from the preview."""
    load, scrub, zoom_at = creator_helpers()
    ctx, page, data = creator_start(browser)
    first, total, bar = data["teams"][0]["legs"][0], 4 * len(data["teams"][0]["legs"]), page.locator("#move-bar")
    # Waits along a leg: the marker stands still while the video goes on; the leg keeps its length.
    first["keys"] = []
    data["teams"][0]["image"] = None
    for l in data["teams"][0]["legs"]: l.pop("waits", None)
    def marker_at(seconds):
        stage_idle(page, lambda: scrub(page, seconds, total))
        stage = page.locator("#stage")
        x, y = stage.get_attribute("data-marker").split(",")
        return float(x), float(y), float(stage.get_attribute("data-zoom")), stage.get_attribute("data-center")
    def run_preview(times):
        load(page, data)
        open_preview(page); page.click("#play-button")
        found = [marker_at(t) for t in times]
        page.click("#close-player")
        return found
    for l in data["teams"][0]["legs"]: l["camera"] = "fixed"
    times = [1.0, 1.8, 2.0, 2.2, 3.98, 5.0]
    plain = run_preview(times)
    old = save_project(page, "creator-no-waits.json")
    ok("Waits: a file from before opens without waits", all(l["waits"] == [] for l in old["teams"][0]["legs"]))
    plain_total = page.locator("#timeline .timeline-total").inner_text()
    first["waits"] = [{"at": 0.5, "seconds": 1.5}]
    waited = run_preview(times)
    still = max(abs(a[0] - b[0]) + abs(a[1] - b[1]) for a, b in zip(waited[1:4], waited[2:4]))
    moving = abs(plain[1][0] - plain[3][0]) + abs(plain[1][1] - plain[3][1])
    ok_step("Waits: the marker stands still during the wait", still < 0.6 and moving > 5, f"moved {still:.2f} px during the wait, {moving:.1f} px without it")
    ok_step("Waits: it moves on faster before the wait and arrives at the same moment", abs(waited[0][0] - plain[0][0]) + abs(waited[0][1] - plain[0][1]) > 3
       and all(abs(a[0] - b[0]) + abs(a[1] - b[1]) < 1.5 for a, b in zip(waited[4:], plain[4:])), json.dumps([waited[0][:2], plain[0][:2], waited[4][:2], plain[4][:2]]))
    ok_step("Waits: the leg keeps its length", page.locator("#timeline .timeline-total").inner_text() == plain_total, page.locator("#timeline .timeline-total").inner_text() + " vs " + plain_total)
    ok_all("Waits: the marker stands still, moves on faster before and arrives on time, the leg keeps its length")
    # A caption shows as a banner while the marker waits (1.25–2.75 s here; a banner stays at least 3 s).
    first["waits"] = [{"at": 0.5, "seconds": 1.5, "note": "Lunch in Lyon"}]
    load(page, data)
    open_preview(page); page.click("#play-button")
    def banner_at(seconds):
        scrub(page, seconds, total)
        return page.locator("#stage").get_attribute("data-banner") or ""
    banners = [banner_at(t) for t in (1.0, 1.5, 2.5, 4.5)]
    ok_step("Wait captions: the banner shows while the marker waits, not before or long after", banners == ["", "Lunch in Lyon", "Lunch in Lyon", ""], json.dumps(banners))
    page.click("#more-exports")
    with page.expect_download() as dl:
        page.locator("#exports-panel button", has_text="Markers (CSV)").click()
    dl.value.save_as(f"{OUT}/creator-wait-markers.csv")
    import csv as _csv
    rows = [r for r in _csv.DictReader(open(f"{OUT}/creator-wait-markers.csv", encoding="utf-8")) if r["Kind"] == "wait"]
    ok_step("Wait captions: the markers CSV lists them where the wait starts", len(rows) == 1 and rows[0]["Name"] == "Lunch in Lyon" and abs(float(rows[0]["Seconds"]) - 1.25) < 0.05, json.dumps(rows))
    ok_all("Wait captions: a banner while the marker waits, a row in the markers CSV")
    page.keyboard.press("Escape")
    page.click("#close-player")
    # A camera move inside the wait: on a leg with waits, moves are at a share of its time.
    for l in data["teams"][0]["legs"]: l["camera"] = "auto"
    data["video"]["camera"].update({"damping": 0})
    first["keys"] = [{"at": 0.3, "zoom": 10, "angle": None, "look": None}, {"at": 0.6, "zoom": 7, "angle": None, "look": None}]
    during = run_preview([1.8, 2.2])
    ok("Waits: a camera move zooms while the marker waits", during[0][2] - during[1][2] > 0.5, json.dumps(during))
    bad = json.loads(json.dumps(data)); bad["teams"][0]["legs"][0]["waits"] = [{"at": 2, "seconds": 100, "note": "   " + "x" * 80}, {"at": "x", "seconds": 1}, {"at": 0.96, "seconds": 1}]
    load(page, bad)
    read = save_project(page, "creator-bad-waits.json")["teams"][0]["legs"][0]["waits"]
    ok("Waits: the reader keeps valid waits only, within range and apart", read == [{"at": 0.95, "seconds": 30, "note": "x" * 60}], json.dumps(read))
    # The trip-clock timeline hatches waits too, in trip minutes (09:00–10:00 a leg, 10 s of video per hour).
    clock = json.loads(json.dumps(data)); clock["timing"].update({"mode": "clock", "scale": 10, "skipQuiet": False})
    for i, l in enumerate(clock["teams"][0]["legs"]): l.update({"depart": 540 + 60 * i, "arrive": 600 + 60 * i, "easing": "ease", "waits": []})
    clock["teams"][0]["legs"][0]["waits"] = [{"at": 0.5, "seconds": 2, "note": "Ferry"}]
    load(page, clock)
    page.wait_for_selector("#timeline .timeline-clock .wait-mark", state="attached", timeout=int(5000 * SLOW))
    marks = page.locator("#timeline .timeline-clock .wait-mark")
    legs_n = len(clock["teams"][0]["legs"])
    box_style = marks.first.evaluate("e => [parseFloat(e.style.left), parseFloat(e.style.width), getComputedStyle(e).position, e.getBoundingClientRect().width]")
    ok_step("Waits: the trip-clock timeline hatches the wait where it happens", marks.count() == 1 and abs(box_style[0] - 2400 / (60 * legs_n)) < 0.2
       and abs(box_style[1] - 1200 / (60 * legs_n)) < 0.2 and box_style[2] == "absolute" and box_style[3] > 1, json.dumps(box_style))
    # With the trip clock, the caption shows during the wait too (4–6 s of video here).
    clock_total = 10 * legs_n
    open_preview(page); page.click("#play-button")
    scrub(page, 2.0, clock_total); early = page.locator("#stage").get_attribute("data-banner") or ""
    scrub(page, 5.0, clock_total); during = page.locator("#stage").get_attribute("data-banner") or ""
    page.click("#close-player")
    ok_step("Wait captions: with the trip clock too", early == "" and during == "Ferry", f"{early!r} {during!r}")
    ok_all("Waits with the trip clock: hatched where they happen, the caption shows")
    first["waits"] = []
    # Adding a wait at the moment on screen, from the preview's 🎥 bar (the leg has two camera moves).
    load(page, data)
    open_preview(page); page.click("#play-button")
    scrub(page, 0.05, total)
    page.click("#move-button")
    ok_step("Preview waits: no wait right at the start of a leg, and the bar says why", "only just set off" in bar.inner_text() and bar.locator(".wait-add").count() == 0, bar.inner_text())
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None
    adder = bar.locator(".wait-add")
    ok_step("Preview waits: the bar offers to stop the marker here", adder.is_visible() and adder.inner_text().strip() == "Wait 2 s", bar.inner_text())
    adder.click()
    ok_step("Preview waits: after adding, the preview stands in the new wait, which can be removed",
       "Wait 1 · leg 1 at" in bar.inner_text() and bar.get_by_role("button", name="Remove wait 1").count() == 1 and "stayed where the marker is" in bar.inner_text(), bar.inner_text())
    ok_all("Preview waits: none at a leg's start, the bar offers one, the preview stands in it")
    def marker_now(seconds):
        stage_idle(page, lambda: scrub(page, seconds, total))
        return [float(v) for v in page.locator("#stage").get_attribute("data-center").split(",")]
    a, b = marker_now(1.1), marker_now(1.9)
    page.click("#close-player"); settle(page)
    added = save_project(page, "creator-preview-wait.json")["teams"][0]["legs"][0]
    ok_step("Preview waits: a 2 s wait where the marker was, and it stands still there", len(added["waits"]) == 1 and abs(added["waits"][0]["at"] - 0.156) < 0.011
       and added["waits"][0]["seconds"] == 2 and abs(a[0] - b[0]) + abs(a[1] - b[1]) < 1e-4, json.dumps(added["waits"]) + f" {a} {b}")
    ok_step("Preview waits: the leg's camera moves were carried over to its time", [k["at"] for k in added["keys"]] != [0.3, 0.6], json.dumps([k["at"] for k in added["keys"]]))
    ok_step("Preview waits: the timeline marks it", page.locator("#timeline .wait-mark").count() == 1)
    ok_all("Preview waits: a 2 s wait where the marker was, moves carried over, marked on the timeline")
    page.click("#undo-button"); settle(page)
    undone = save_project(page, "creator-preview-wait-undo.json")["teams"][0]["legs"][0]
    ok("Preview waits: one Undo takes the wait back, moves and all", undone["waits"] == [] and [k["at"] for k in undone["keys"]] == [0.3, 0.6], json.dumps(undone["waits"]))
    open_preview(page); page.click("#play-button")
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None
    bar.locator(".wait-add").click()
    # In the wait, its length and caption change in place.
    bar.locator('button[aria-label="More How long wait 1 is"]').click()
    note = bar.locator('input[aria-label="Caption of wait 1"]'); note.fill("Ferry ride"); note.dispatch_event("change")
    banner = page.locator("#stage").get_attribute("data-banner")
    still_here = "Wait 1 ·" in bar.inner_text()
    snap(page, path=f"{OUT}/creator-wait-bar.png")
    page.click("#close-player"); settle(page)
    edited = save_project(page, "creator-preview-wait-edit.json")["teams"][0]["legs"][0]["waits"]
    ok("Preview waits: the bar changes the wait's length and caption in place", len(edited) == 1 and edited[0]["seconds"] == 2.5 and edited[0]["note"] == "Ferry ride"
       and banner == "Ferry ride" and still_here, json.dumps(edited) + f" {banner!r}")
    open_preview(page); page.click("#play-button")
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None
    bar.get_by_role("button", name="Remove wait").click()
    ok_step("Preview waits: Remove wait takes it away again", bar.get_by_role("button", name="Remove wait 1").count() == 0 and "Wait 1 ·" not in bar.inner_text(), bar.inner_text())
    page.click("#close-player")
    ok_step("Preview waits: removed, the leg has none", save_project(page, "creator-preview-wait-gone.json")["teams"][0]["legs"][0]["waits"] == [])
    ok_all("Preview waits: Remove wait takes it away again")

    cs, ctotal = creator_detour_trip(data)
    # The wait spacing check in the preview accepts a gap of exactly 5 % (0.30 after 0.25 used to read "too close").
    ws = json.loads(json.dumps(cs)); ws["teams"][0]["legs"][0]["waits"] = [{"at": 0.25, "seconds": 0.5, "note": ""}]
    load(page, ws)
    open_preview(page); page.click("#play-button")
    placed = False
    for k in range(60):
        scrub(page, 2.0 + k * 0.02, ctotal)
        if not bar.is_visible(): page.click("#move-button")
        if bar.locator(".wait-add").count() and "Too close" not in bar.inner_text() and "Wait 1 ·" not in bar.inner_text() and "Wait 2 ·" not in bar.inner_text():
            bar.locator(".wait-add").click(); placed = True; break
    page.click("#close-player"); settle(page)
    waits_now = save_project(page, "creator-wait-gap.json")["teams"][0]["legs"][0]["waits"]
    ok("Preview waits: a wait exactly 5 % after another is accepted", placed and len(waits_now) == 2 and abs(waits_now[1]["at"] - 0.30) < 0.001, json.dumps(waits_now))
    ctx.close()

def suite_creator_detours(browser):
    """Creators: camera detours from the preview's bar and in the leg list, icons and steppers, the fold on a phone."""
    load, scrub, zoom_at = creator_helpers()
    ctx, page, data = creator_start(browser)
    cs, ctotal = creator_detour_trip(data)
    bar = page.locator("#move-bar")
    # The preview's bar wraps instead of clipping Export, also with a long readout (zoom, tilt and turn).
    tilted = json.loads(json.dumps(cs)); tilted["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 30, "turn": "fixed"})
    load(page, tilted)
    open_preview(page); page.click("#play-button")
    stage_idle(page, lambda: scrub(page, 3.0, ctotal))
    bar_steps = []
    for width, height in ((1440, 900), (1100, 800)):
        page.set_viewport_size({"width": width, "height": height})
        fit = page.evaluate(PLAYER_BAR_FITS)
        bar_steps.append((f"Preview bar: everything inside at {width} px (readout '{page.inner_text('#camera-zoom')}')", fit == "" and "tilt" in page.inner_text("#camera-zoom"), fit))
        if width == 1440:
            # With the editor beside it, the bar keeps to one line (the readout goes under it), so the video gets that line back.
            one = page.evaluate("""() => { const tops = [...document.querySelectorAll('.player-bar > *, .player-tools > *')].filter(e => e.offsetParent && !e.matches('.player-tools'))
                .map(e => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2));
              const info = document.querySelector('.player-info .camera-zoom');
              return { lines: new Set(tops.map(t => Math.round(t / 10))).size, spread: Math.max(...tops) - Math.min(...tops), height: Math.round(document.querySelector('.player-bar').getBoundingClientRect().height),
                readout: info && info.offsetParent ? info.textContent : '' }; }""")
            ok("Preview bar: one line at 1440 px with the editor beside it; the camera readout shows under it", one["spread"] <= 4 and one["height"] < 80 and "tilt" in one["readout"], str(one))
    page.set_viewport_size({"width": 1440, "height": 900})
    page.click("#close-player")
    load(page, cs)
    open_preview(page); page.click("#play-button")
    scrub(page, 0.5, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    ok_step("Camera detours: not during the opening, and the bar says why", "not during the opening or ending" in bar.inner_text() and bar.locator(".stop-hold").count() == 0, bar.inner_text())
    # The bar's heading says when and where; what can't be here is said once, on one reason line.
    head = bar.locator(".moment-head").inner_text() if bar.locator(".moment-head").count() else ""
    whys = bar.locator(".moment-why").count()
    ok("Moment bar: the heading names the time and the opening; one reason line, not one per kind",
       head.startswith("At 0:00.") and "Opening" in head and whys == 1 and bar.inner_text().count("opening") == 1, f"{head!r} / {whys} reason lines / {bar.inner_text()!r}")
    scrub(page, 3.0, ctotal)
    ok_step("Camera detours: the bar offers to hold the camera or zoom in", bar.locator(".stop-hold").is_visible() and bar.locator(".stop-zoom").is_enabled(), bar.inner_text())
    ok_all("Camera detours: the bar offers hold and zoom, not during the opening")
    glyphs = "🎥🎬📌🔍🔄📹📷⌖×✕"
    ok_step("Icons: the preview's bars use icons, not emoji (Hold, Zoom in, Move, Close, Play)",
       not [g for g in glyphs if g in bar.inner_text() + page.inner_text(".player-bar")] and bar.locator(".stop-hold svg.icon").count() == 1 and bar.locator(".stop-zoom svg.icon").count() == 1
       and page.locator("#move-button svg.icon").count() == 1 and page.locator("#close-player svg.icon").count() == 1 and page.locator("#play-button svg.icon").count() == 1,
       bar.inner_text() + " | " + page.inner_text(".player-bar"))
    # One row of icon-and-word buttons: no "＋" glyphs, the sentence in the title, nothing shown disabled (what can't be here is hidden).
    adds = bar.evaluate("""b => [...b.querySelectorAll('.moment-actions .moment-add')].map(x => [x.textContent.trim(), !!x.querySelector('svg.icon'), !!x.title, x.disabled])""")
    ok("Moment bar: icon-and-word buttons (Camera move, Wait 2 s, Hold view, Zoom in), no ＋ glyphs, none disabled",
       [a[0] for a in adds][:4] == ["Camera move", "Wait 2 s", "Hold view", "Zoom in"] and all(a[1] and a[2] and not a[3] for a in adds)
       and "＋" not in bar.inner_text() and bar.locator("button:disabled").count() == 0, json.dumps(adds) + " " + bar.inner_text())
    bar.locator(".stop-hold").click()
    snap(page, path=f"{OUT}/creator-stop-bar.png")
    ok_step("Icons: inside a detour the bar removes it with a trash button saying which", bar.locator('button[aria-label="Remove camera detour 1"] svg.icon').count() == 1 and "Remove camera" not in bar.inner_text(), bar.inner_text())
    ok_all("Icons: the preview's bars use icons, a detour's trash button says which")
    ok("Steppers: in the dark bar too, the unit sits inside the number's box", bar.locator('input[aria-label="How long camera detour 1 stays"]').evaluate("i => i.parentElement.matches('.sfield') && i.parentElement.querySelector('.stepper-unit')?.textContent === 's'"))
    ok_step("Camera detours: after adding, the preview stands in the stop, which says how long it stays", "Camera detour 1 · leg 1" in bar.inner_text() and "Stays" in bar.inner_text() and "Back in" in bar.inner_text(), bar.inner_text())
    title_apart = bar.evaluate("""b => { const t = [...b.querySelectorAll('span')].find(e => e.textContent.startsWith('Camera detour 1 ·'));
        const s = [...b.querySelectorAll('.mini-label')].find(e => e.textContent === 'Stays'); if (!t || !s) return 'missing';
        return s.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1 ? '' : `title ${Math.round(t.getBoundingClientRect().right)} / Stays ${Math.round(s.getBoundingClientRect().left)} on one line`; }""")
    ok_step("Detour bar: the title has a line of its own, so it never runs into Stays", title_apart == "", title_apart)
    pairs_bar = bar.evaluate(SAME_LINE, ["Stays", "Back in"])
    trash_title = bar.evaluate("b => { const t = b.querySelector('button[aria-label=\"Remove camera detour 1\"]'), c = [...b.querySelectorAll('span')].find(e => e.textContent.startsWith('Camera detour 1 ·')); if (!t || !c) return false; const a = t.getBoundingClientRect(), d = c.getBoundingClientRect(); return Math.abs((a.top + a.bottom) / 2 - (d.top + d.bottom) / 2) <= 6; }")
    ok_step("Detour bar: Stays and Back in each sit beside their stepper, and the trash ends the title line", pairs_bar == [] and trash_title, f"{pairs_bar} {trash_title}")
    ok_all("Detour bar: the preview stands in the stop, the title on its own line, labels beside their steppers")
    page.click("#close-player"); settle(page)
    added = save_project(page, "creator-camera-stop.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Camera detours: a 3 s stop on the view that was on screen, where the marker was", len(added) == 1 and added[0]["view"]["look"] == "place" and added[0]["hold"] == 3 and abs(added[0]["at"] - 0.5) < 0.03 and "center" in added[0]["view"], json.dumps(added))
    mark = page.locator("#timeline .stop-mark")
    ok_step("Camera detours: the timeline shows a detour holding a view", mark.count() == 1 and mark.get_attribute("data-kind") == "hold", str(mark.count()))
    page.click("#undo-button"); settle(page)
    ok_step("Camera detours: one Undo takes the stop back", save_project(page, "creator-camera-stop-undo.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Camera detours: a 3 s stop on the view on screen, marked on the timeline, one Undo takes it back")
    open_preview(page); page.click("#play-button")
    scrub(page, 3.0, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-hold").click()
    bar.locator('button[aria-label="More How long camera detour 1 stays"]').click()
    bar.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click()
    still_in = "Camera detour 1 ·" in bar.inner_text()
    page.click("#close-player"); settle(page)
    edited = save_project(page, "creator-camera-stop-edit.json")["teams"][0]["legs"][0]["cameraStops"]
    ok("Camera detours: the bar changes how long it stays and flies back, in place", len(edited) == 1 and edited[0]["hold"] == 3.5 and edited[0]["flyOut"] == 2 and still_in, json.dumps(edited))
    open_preview(page); page.click("#play-button")
    scrub(page, 10.6, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-zoom").click()
    zoom_text = bar.inner_text()
    bar.get_by_role("button", name="Remove camera detour 1").click()
    gone_text = bar.inner_text()
    zoom_back = bar.locator(".stop-zoom").count() == 1
    page.click("#close-player"); settle(page)
    legs_now = save_project(page, "creator-camera-zoom.json")["teams"][0]["legs"]
    ok("Camera detours: Zoom in for a moment adds +2 for 2 s, and Remove takes a stop away", "zooms in by 2" in zoom_text and zoom_back and "zooms in by 2" not in gone_text
       and len(legs_now[0]["cameraStops"]) == 1 and legs_now[2]["cameraStops"] == [], zoom_text + " / " + gone_text + json.dumps([l["cameraStops"] for l in legs_now[:3]]))
    # The trip clock's timeline shows stops too.
    cclock = json.loads(json.dumps(cs)); cclock["timing"].update({"mode": "clock", "scale": 10, "skipQuiet": False})
    for i, l in enumerate(cclock["teams"][0]["legs"]): l.update({"depart": 540 + 60 * i, "arrive": 600 + 60 * i})
    cclock["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.5, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]
    load(page, cclock)
    page.wait_for_selector("#timeline .timeline-clock", state="attached", timeout=int(5000 * SLOW))
    cmark = page.locator("#timeline .stop-mark")
    ok("Camera detours: the trip-clock timeline shows a zoom detour where it starts", cmark.count() == 1 and cmark.get_attribute("data-kind") == "zoom" and abs(cmark.evaluate("e => parseFloat(e.style.left)") - 50 / len(cclock["teams"][0]["legs"])) < 0.5,
       str(cmark.evaluate("e => e.style.cssText")) if cmark.count() else "none")
    # Removing a stop removes the leg to it with its camera stops, and says so.
    load(page, cs | {"teams": [dict(cs["teams"][0], legs=[dict(cs["teams"][0]["legs"][0], cameraStops=[{"at": 0.5, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}])] + cs["teams"][0]["legs"][1:])]})
    stop_menu(page, 1, "Remove stop")
    ok("Camera detours: removing a stop says its leg's camera stops went too", "camera detour went with the leg" in page.inner_text("#status"), page.inner_text("#status"))
    # A bend point shown again splits the leg: the camera stops stay with the first part only.
    bent = json.loads(json.dumps(cs))
    hidden = bent["teams"][0]["stopIds"][1]
    for s in bent["stops"]:
        if s["id"] == hidden: s["showMarker"] = False
    stop_copy = [{"at": 0.3, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]
    bent["teams"][0]["legs"][0]["cameraStops"] = stop_copy; bent["teams"][0]["legs"][1]["cameraStops"] = stop_copy
    load(page, bent)
    stop_menu(page, 1, "Show marker"); settle(page)
    split = save_project(page, "creator-camera-split.json")["teams"][0]["legs"]
    ok("Camera detours: a bend point made a stop again keeps the camera stops on the first part only", len(split[0]["cameraStops"]) == 1 and split[1]["cameraStops"] == [], json.dumps([l["cameraStops"] for l in split[:2]]))
    # The circle trips the phone checks below open (as in creator_circle).
    zs = json.loads(json.dumps(cs)); zs["teams"][0]["legs"][0].update({"hold": 4, "cameraStops": [{"at": 0.5, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]})
    zf = json.loads(json.dumps(zs)); zf["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0})
    zf["teams"][0]["legs"][0]["hold"] = 1.5
    zf["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": 1, "flyIn": 1, "flyOut": 2, "view": {"look": "stop", "turnBy": 90}}]

    # Camera stops in the leg list (C2): the fold in the leg row.
    def stops_fold(i=0):
        leg = open_leg(page, i)
        if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
        fold = leg.locator("details.camera-stops")
        if not fold.evaluate("d => d.open"): fold.locator(":scope > summary").click()
        return leg, fold
    def stops_of(name):
        return save_project(page, name)["teams"][0]["legs"][0]["cameraStops"]
    load(page, cs)
    page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    fold = leg.locator("details.camera-stops")
    ok_step("Camera detours list: folded on a leg without stops, saying so", fold.is_visible() and not fold.evaluate("d => d.open") and "none" in fold.locator(":scope > summary").inner_text(), fold.locator(":scope > summary").inner_text())
    fold.locator(":scope > summary").click()
    ok_step("Camera detours list: one sentence says how stops differ from moves", "detours take it away and bring it back" in fold.inner_text(), fold.inner_text()[:200])
    fold.locator(".stop-add").click()
    added = stops_of("creator-stoplist-add.json")
    ok_step("Camera detours list: adding gives a zoom on the marker halfway, shown on the folded row",
       len(added) == 1 and added[0]["view"] == {"look": "marker", "zoomBy": 2} and added[0]["hold"] == 2 and added[0]["at"] == 0.5 and "1 detour" in fold.locator(":scope > summary").inner_text(), json.dumps(added))
    snap(page, path=f"{OUT}/creator-stoplist-desktop.png")
    ok_step("Camera detours list: the row says when it starts, in the video", re.search(r"of the way · \d+:\d\d$", fold.locator(".stop-when").inner_text()) is not None, fold.locator(".stop-when").inner_text())
    ok_all("Camera detours list: folded and empty, a sentence on detours, adding a zoom halfway, the row says when")
    # Icons, not emoji (batch 0): the fold's buttons are Material icons beside words or with an aria-label saying what.
    glyphs = "🎥🎬📌🔍🔄📹📷⌖×✕"
    leg_text = leg.inner_text()
    ok_step("Icons: no control emoji left in the open leg; removing a detour is a trash icon saying what it removes",
       not [g for g in glyphs if g in leg_text] and fold.locator('button[aria-label="Remove camera detour 1"] svg.icon').count() == 1,
       str([g for g in glyphs if g in leg_text]))
    ok_step("Camera detours: the fold says detours, and camera stop is gone from the leg's words",
       fold.locator(":scope > summary").inner_text().startswith("Camera detours") and "camera stop" not in leg_text.lower() and fold.locator(".stop-num").inner_text() == "1", fold.locator(":scope > summary").inner_text())
    ok_all("Icons: no control emoji in the open leg, the fold says detours")
    # Steppers: the unit sits inside the number's box, and the digits and the − / + sit in the middle.
    stays_in = fold.locator('input[aria-label="How long camera detour 1 stays"]')
    ok_step("Steppers: the unit is inside the number's box", stays_in.evaluate("i => i.parentElement.classList.contains('sfield') && i.parentElement.querySelector('.stepper-unit')?.textContent === 's'"))
    digits, plus = ink_offset(stays_in.locator("xpath=.."), 3, "creator-stepper-digits"), ink_offset(fold.locator('button[aria-label="More How long camera detour 1 stays"]'), 3, "creator-stepper-plus")
    unit_gap = stays_in.evaluate(UNIT_GAP)
    pct_gap = fold.locator('input[aria-label="Where camera detour 1 starts, in % of the way"]').evaluate(UNIT_GAP)
    ok_step("Steppers: the unit sits right after the digits (\"2 s\", \"50 %\"), within 6 px", 0 <= unit_gap <= 6 and 0 <= pct_gap <= 6, f"2 s: {unit_gap:.1f} px, 50 %: {pct_gap:.1f} px")
    plus_before = fold.locator('button[aria-label="More How long camera detour 1 stays"]').bounding_box()["x"]
    stays_in.fill("12.5")
    plus_after = fold.locator('button[aria-label="More How long camera detour 1 stays"]').bounding_box()["x"]
    typed_gap = stays_in.evaluate(UNIT_GAP)
    stays_in.fill("2"); stays_in.dispatch_event("change")
    ok_step("Steppers: typing a longer number widens it, the unit stays beside it and + stays put", abs(plus_after - plus_before) < 0.5 and 0 <= typed_gap <= 6, f"+ moved {plus_after - plus_before:.1f} px, gap {typed_gap:.1f}")
    ok_step("Steppers: digits and the + sit in the middle of their boxes (within 1.5 px)", abs(digits) <= 1.5 and abs(plus) <= 1.5, f"digits {digits:+.1f} px, plus {plus:+.1f} px")
    ok_all("Steppers (fold): the unit inside the box right after the digits, widening in place, digits and + centred")
    fold.locator('button[aria-label="Remove camera detour 1"]').click()
    gone = stops_of("creator-stoplist-trash.json")
    page.click("#undo-button"); settle(page)
    ok("Icons: the trash button removes the detour, and one Undo brings it back", gone == [] and len(stops_of("creator-stoplist-trash-undo.json")) == 1, json.dumps(gone))
    leg, fold = stops_fold()
    settle(page)
    # Three clicks in one go: separate Playwright clicks can be more than the history's 0.5 s apart on a busy machine.
    fold.locator('button[aria-label="More How long camera detour 1 stays"]').evaluate("b => { b.click(); b.click(); b.click(); }")
    ok_step("Camera detours list: Stays changes in place and keeps the fold open", stops_of("creator-stoplist-stays.json")[0]["hold"] == 3.5 and fold.evaluate("d => d.open"))
    page.click("#undo-button"); settle(page)
    ok_step("Camera detours list: three quick clicks on Stays are one undo step", stops_of("creator-stoplist-undo.json")[0]["hold"] == 2)
    ok_all("Camera detours list: Stays changes in place, three quick clicks are one undo step")
    leg, fold = stops_fold()
    fold.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click()
    fold.locator('button[aria-label="More How much closer camera detour 1 zooms"]').click()
    edited = stops_of("creator-stoplist-edit.json")[0]
    ok_step("Camera detours list: back-to-the-route time and the zoom change", edited["flyOut"] == 2 and edited["view"]["zoomBy"] == 2.5, json.dumps(edited))
    for _ in range(5): fold.locator('button[aria-label="Less How much closer camera detour 1 zooms"]').click()
    ok_step("Camera detours list: zooming by nothing is skipped", stops_of("creator-stoplist-zero.json")[0]["view"]["zoomBy"] == -0.5, json.dumps(stops_of("creator-stoplist-zero.json")[0]["view"]))
    ok_all("Camera detours list: back time and zoom change, a zoom by nothing is skipped")
    # "Looks at: This view" and "Use the map's view": the zoom is the video frame's, as for the start view.
    fold.locator('select[aria-label="Camera detour 1 looks at"]').select_option("place")
    placed = stops_of("creator-stoplist-place.json")[0]
    ok("Camera detours list: This view makes a place view the camera flies to", placed["view"]["look"] == "place" and "center" in placed["view"] and "zoom" in placed["view"] and "Your view" in fold.inner_text(), json.dumps(placed["view"]))
    how = fold.locator(".stop-use-how")
    ok("Camera detours list: the place row says in words to move the map first (phones see no tooltip)", how.count() == 1 and how.is_visible() and "Move the map there first" in how.inner_text(), fold.inner_text()[:300])
    page.click("#tab-video")
    ending = page.locator("#ending-section")
    if not ending.evaluate("d => d.open"): ending.locator(":scope > summary").click()
    page.evaluate("document.querySelector('#start-view-set').click()")
    start_zoom = save_project(page, "creator-stoplist-start.json")["video"]["startView"]["zoom"]
    box_side = page.evaluate("(() => { const r = document.querySelector('#frame-box').getBoundingClientRect(); return Math.min(r.width, r.height); })()")
    page.click("#tab-route")
    leg, fold = stops_fold()
    fold.get_by_role("button", name="Use the map's view").click()
    taken = stops_of("creator-stoplist-use.json")[0]["view"]
    ok_step("Camera detours list: the map's view from the leg list matches the start view's (the guide's size, not the hidden tab)", abs(taken["zoom"] - start_zoom) < 0.02, f"{taken['zoom']} vs {start_zoom}, box {box_side}")
    shown = float(page.inner_text("#zoom-readout").split("Zoom ")[1].split(" ")[0])
    ok_step("Camera detours list: that zoom is the map's raised to the video frame's size", abs(taken["zoom"] - (shown + math.log2(540 / box_side))) < 0.15, f"{taken['zoom']} readout {shown} box {box_side}")
    ok_all("Camera detours list: the map's view matches the start view's, raised to the video frame's size")
    fold.locator("details.stop-more > summary").click()
    ok("Camera detours list: in a flat video there is no tilt and turn to set", fold.locator('input[aria-label="Tilt of camera detour 1"]').count() == 0 and "follow the video's 3D setting" in fold.inner_text())
    # The marker out of the picture.
    far = json.loads(json.dumps(cs))
    far["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.4, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "place", "center": [10.0, -40.0], "zoom": 9, "pitch": 0, "bearing": 0, "name": "Mid-Atlantic"}}]
    load(page, far); page.click("#tab-route")
    leg, fold = stops_fold()
    warn = fold.locator(".camera-stop .hint-warn")
    ok_step("Camera detours list: a place view far from the marker says the marker is out of the picture", warn.is_visible() and "out of the picture for 3 s of the 3 s hold" in warn.inner_text(), warn.inner_text())
    near = json.loads(json.dumps(far))
    start_stop = [st for st in near["stops"] if st["id"] == near["teams"][0]["stopIds"][0]][0]
    near["teams"][0]["legs"][0]["cameraStops"][0]["view"].update({"center": [start_stop["lat"], start_stop["lng"]], "zoom": 3})
    load(page, near); page.click("#tab-route")
    leg, fold = stops_fold()
    ok_step("Camera detours list: a wide view that keeps the marker in shows no warning", not fold.locator(".camera-stop .hint-warn").is_visible(), fold.locator(".camera-stop .hint-warn").inner_text())
    ok_all("Camera detours list: a far place view warns the marker is out of the picture, a wide one doesn't")
    # Free 3D: tilt and turn.
    free = json.loads(json.dumps(far)); free["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0})
    load(page, free); page.click("#tab-route")
    leg, fold = stops_fold()
    if not fold.locator("details.stop-more").evaluate("d => d.open"): fold.locator("details.stop-more > summary").click()
    fold.locator('button[aria-label="More Tilt of camera detour 1"]').click()
    ok("Camera detours list: in Free 3D a stop has its own tilt and turn", stops_of("creator-stoplist-tilt.json")[0]["view"]["pitch"] == 5 and fold.locator('input[aria-label="Turn of camera detour 1"]').count() == 1)
    # Full: four stops, add is off and says why. Remove goes back to none.
    full = json.loads(json.dumps(cs))
    full["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.2 * (i + 1), "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}} for i in range(4)]
    load(page, full); page.click("#tab-route")
    leg, fold = stops_fold()
    ok_step("Camera detours list: with four stops adding is off and says why", fold.locator(".stop-add").is_disabled() and "up to 4" in fold.inner_text() and "4 detours" in fold.locator(":scope > summary").inner_text(), fold.locator(":scope > summary").inner_text())
    for _ in range(4): fold.locator('.camera-stop button.key-remove').first.click()
    ok_step("Camera detours list: removing them all folds back to none", stops_of("creator-stoplist-gone.json") == [] and "none" in fold.locator(":scope > summary").inner_text())
    ok_all("Camera detours list: four stops at most, removing them all folds back")
    # Legs joined at a bend point: stops are kept on every part, edited from either.
    bend = json.loads(json.dumps(cs)); hid = bend["teams"][0]["stopIds"][1]
    for st in bend["stops"]:
        if st["id"] == hid: st["showMarker"] = False
    load(page, bend); page.click("#tab-route")
    leg, fold = stops_fold(1)
    fold.locator(".stop-add").click()
    parts = save_project(page, "creator-stoplist-bend.json")["teams"][0]["legs"]
    ok("Camera detours list: from the second part of a run the stop is kept on every part", len(parts[0]["cameraStops"]) == 1 and parts[0]["cameraStops"] == parts[1]["cameraStops"] and "through its bend points" in fold.locator(".stop-when").inner_text(), json.dumps([p["cameraStops"] for p in parts[:2]]))
    # Phone: the fold fits the narrow sheet.
    pctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True)
    pctx.route("**/*", route)
    phone = pctx.new_page(); watch(phone)
    phone.goto(URL); phone.wait_for_selector("#editor-map canvas", state="attached")
    load_project(phone, far)
    phone.locator(".leg").first.locator(".leg-summary").tap(); phone.wait_for_timeout(200)
    phone.locator(".leg").first.locator(".leg-more > summary").tap(); phone.wait_for_timeout(200)
    pfold = phone.locator("details.camera-stops")
    if not pfold.evaluate("d => d.open"): pfold.locator(":scope > summary").tap()
    pfold.locator("details.stop-more > summary").tap(); settle(phone)
    pfold.locator(".camera-stop").scroll_into_view_if_needed()
    inside = pfold.locator(".camera-stop").evaluate("e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1; }")
    steppers = pfold.locator(".camera-stop .stepper").evaluate_all("els => els.every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; })")
    ok_step("Phone: the camera stops fold fits the sheet, steppers and all, with no sideways scrolling", inside and steppers and phone.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"{inside} {steppers}")
    snap(phone, path=f"{OUT}/creator-stoplist-phone.png")
    load_project(phone, zf)
    phone.locator(".leg").first.locator(".leg-summary").tap(); phone.wait_for_timeout(200)
    if not phone.locator(".leg").first.locator(".leg-details").is_visible(): phone.locator(".leg").first.locator(".leg-more > summary").tap(); phone.wait_for_timeout(200)
    pfold = phone.locator("details.camera-stops")
    if not pfold.evaluate("d => d.open"): pfold.locator(":scope > summary").tap()
    pfold.locator(".camera-stop").scroll_into_view_if_needed(); phone.wait_for_timeout(200)
    snap(phone, path=f"{OUT}/creator-orbit-fold-phone.png")
    ok_step("Phone: a circle's row fits the sheet with no sideways scrolling", phone.evaluate("document.documentElement.scrollWidth <= window.innerWidth") and pfold.locator(".camera-stop").evaluate("e => e.getBoundingClientRect().right <= window.innerWidth + 1"))
    clipped = pfold.locator(".camera-stop select").evaluate_all(SELECT_FITS)
    ok("Phone: every option of the detour row's selects fits its field (Looks at)", clipped == [] and pfold.locator(".camera-stop select").count() >= 1, str(clipped))
    plines = pfold.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])
    pover = pfold.locator(".camera-stop, .detour-field").evaluate_all(FITS)
    ok_step("Phone: in the 362 px sheet Stays, Back in and Turns sit beside their steppers, no row overflows", plines == [] and pover == [] and pfold.evaluate("d => d.scrollWidth <= d.clientWidth + 1"), f"{plines} {pover}")
    ok_all("Phone: the detours fold and a circle's row fit the 362 px sheet, labels beside their steppers")
    # The preview's bar on a phone: the detour's title, pairs and notes wrap inside 390 px.
    phone.locator("#preview-button").tap(); settle(phone)
    phone.evaluate("document.querySelector('#play-button').click()")
    zf_total = 2 + 4 * len(zf["teams"][0]["legs"]) + 1.5
    scrub(phone, 5.6, zf_total)
    pbar = phone.locator("#move-bar")
    if not pbar.is_visible(): phone.evaluate("document.querySelector('#move-button').click()")
    settle(phone)
    pbar.locator(".stop-panel").scroll_into_view_if_needed()
    snap(phone, path=f"{OUT}/creator-stop-bar-phone.png")
    fit = phone.evaluate(PLAYER_BAR_FITS)
    bar_steps.append(("Preview bar: everything inside at 390 px (full-screen preview)", fit == "", fit))
    ok_all("Preview bar: wraps instead of clipping Export, with a long readout, on desktop and phone", bar_steps)
    # In the bar a circle's Turns reads like the fold's: the degrees inside the field, a gap before every unit.
    turns_bar = pbar.locator('input[aria-label="How far camera detour 1 circles"]')
    unit_bar = turns_bar.evaluate("i => i.parentElement.querySelector('.stepper-unit')?.textContent || ''")
    gaps_bar = pbar.locator(".sfield:has(.stepper-unit) .stepper-input").evaluate_all(f"els => els.map({UNIT_GAP})")
    words_bar = pbar.locator(".stepper-words").evaluate_all("els => els.map(e => e.textContent)")
    ok("Detour bar: Turns has its degree sign inside the field, and every unit a visible gap (3 to 6 px) after its digits",
       unit_bar == "°" and len(gaps_bar) == 3 and all(3 <= g <= 6 for g in gaps_bar) and "clockwise (the map turns anticlockwise)" in words_bar,
       f"unit {unit_bar!r}, gaps {[round(g, 1) for g in gaps_bar]}, words {words_bar}")
    bpairs = pbar.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])
    ok("Phone: the preview's detour bar fits 390 px, each label beside its stepper", pbar.evaluate("b => b.scrollWidth <= b.clientWidth + 1") and phone.evaluate("document.documentElement.scrollWidth <= window.innerWidth") and bpairs == [] and "Camera detour 1 ·" in pbar.inner_text(),
       f"{pbar.evaluate('b => [b.scrollWidth, b.clientWidth]')} {bpairs} {pbar.inner_text()[:200]}")
    # The detour is edited in one card; every control in the bar is a 44 px target; the video keeps at least 40 % of the height.
    card = pbar.locator(".moment-item.stop-panel").count()
    # Targets: buttons, selects and fields (a stepper's number counts as its box); a link inside a sentence ("Stay 2 s") is text.
    small_card = pbar.evaluate("""b => [...b.querySelectorAll('button:not(.link-button), select, input')].filter(x => x.offsetParent && (x.closest('.sfield') || x).getBoundingClientRect().height < 43.5)
        .map(x => (x.getAttribute('aria-label') || x.textContent.trim()) + ' ' + Math.round(x.getBoundingClientRect().height))""")
    # With nothing here (the detour removed), the video keeps 40 % of the height.
    pbar.get_by_role("button", name="Remove camera detour 1").tap(); settle(phone)
    sizes = pbar.evaluate("""b => ({ small: [...b.querySelectorAll('button, select, input')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 43.5)
        .map(x => (x.getAttribute('aria-label') || x.textContent.trim()) + ' ' + Math.round(x.getBoundingClientRect().height)),
      video: Math.round(document.querySelector('#player-screen').getBoundingClientRect().height), buttons: b.querySelectorAll('.moment-add').length })""")
    ok("Phone: the Moment bar edits the detour in one card, its controls are 44 px, the video keeps 40 % of the height with the bar open",
       card == 1 and small_card == [] and sizes["buttons"] >= 2 and sizes["small"] == [] and sizes["video"] >= 0.4 * 844, f"card {card} {small_card} " + json.dumps(sizes))
    phone.evaluate("document.querySelector('#close-player').click()"); settle(phone)
    load_project(phone, far)
    phone.locator(".leg").first.locator(".leg-summary").tap(); phone.wait_for_timeout(200)
    if not phone.locator(".leg").first.locator(".leg-details").is_visible(): phone.locator(".leg").first.locator(".leg-more > summary").tap(); phone.wait_for_timeout(200)
    pfold = phone.locator("details.camera-stops")
    if not pfold.evaluate("d => d.open"): pfold.locator(":scope > summary").tap()
    pfold.locator('button[aria-label="More How long camera detour 1 stays"]').tap(); phone.wait_for_timeout(200)
    ok("Phone: tapping a stepper in the fold works", pfold.locator('input[aria-label="How long camera detour 1 stays"]').input_value() == "3.5")
    pctx.close()
    ctx.close()

def suite_creator_circle(browser):
    """Creators: circling a stop from the preview and the leg row, its notes and steppers, the way back, notes of an open leg, the 3D mode."""
    load, scrub, zoom_at = creator_helpers()
    ctx, page, data = creator_start(browser)
    cs, ctotal = creator_detour_trip(data)
    bar = page.locator("#move-bar")
    # Circling the stop (C3) from the preview: only while the marker waits at a stop.
    co = json.loads(json.dumps(cs))
    co["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0, "turn": "fixed"})
    co["teams"][0]["legs"][0]["hold"] = 4
    ototal = ctotal + 4
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 3.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    travelling = bar.locator(".stop-orbit").count()
    scrub(page, 7.0, ototal)
    ok_step("Circling: 🔄 Circle this stop shows only while the marker waits at a stop", travelling == 0 and bar.locator(".stop-orbit").is_enabled(), f"{travelling} / {bar.inner_text()}")
    bar.locator(".stop-orbit").click()
    orbit_text = bar.inner_text()
    snap(page, path=f"{OUT}/creator-orbit-bar.png")
    page.click("#close-player"); settle(page)
    circle = save_project(page, "creator-orbit.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Circling: one click adds a 90° circle on arrival for the pause (3.5 s after a 0.5 s flight in 4 s), and the bar edits it",
       len(circle) == 1 and circle[0]["at"] == 1 and circle[0]["view"] == {"look": "stop", "turnBy": 90} and circle[0]["hold"] == 3.5 and circle[0]["flyIn"] == 0.5 and circle[0]["flyOut"] == 2
       and "circles the stop" in orbit_text and "Turns" in orbit_text and "clockwise (the map turns anticlockwise)" in orbit_text, json.dumps(circle) + " / " + orbit_text)
    omark = page.locator("#timeline .stop-mark")
    ok_step("Circling: the timeline shows its band as a circle", omark.count() == 1 and omark.get_attribute("data-kind") == "circle", str(omark.count()))
    page.click("#undo-button"); settle(page)
    ok_step("Circling: one Undo takes the circle back", save_project(page, "creator-orbit-undo.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Circling from the preview: only while waiting, one click a 90° circle edited in the bar, a circle band, one Undo")
    # A camera step in the same pause is replaced (with Undo in the status), and the turn is set in the bar.
    co["teams"][0]["legs"][0]["shot"] = {"kind": "area", "name": "Area", "bounds": [47.0, 12.0, 48.0, 14.0]}
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 7.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-orbit").click()
    status = page.inner_text("#status")
    bar.locator('button[aria-label="More How far camera detour 1 circles"]').click()
    page.click("#close-player"); settle(page)
    leg0 = save_project(page, "creator-orbit-shot.json")["teams"][0]["legs"][0]
    ok_step("Circling: adding a circle replaces the camera step in that pause and says so", leg0["shot"] is None and "replaced the camera step (Area: Area)" in status and len(leg0["cameraStops"]) == 1, status + json.dumps(leg0["shot"]))
    ok_step("Circling: the bar's Turns stepper changes how far it circles, and the way back grows with it (105° at 45°/s: 2.5 s)", leg0["cameraStops"][0]["view"]["turnBy"] == 105 and leg0["cameraStops"][0]["flyOut"] == 2.5, json.dumps(leg0["cameraStops"]))
    ok_all("Circling: replaces the camera step in that pause, the Turns stepper sets the turn and the way back")
    # In a flat video the bar says the camera pushes in instead.
    flat = json.loads(json.dumps(co)); flat["video"]["view3d"]["mode"] = "2d"; flat["teams"][0]["legs"][0]["shot"] = None
    load(page, flat)
    open_preview(page); page.click("#play-button")
    scrub(page, 7.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    ok("Circling: in a flat video the button says the camera pushes in instead", bar.locator(".stop-orbit").is_enabled() and "pushes in instead of circling" in bar.inner_text(), bar.inner_text())
    page.click("#close-player")
    # "After arriving → Circle the stop" in the leg row: one choice, a 3 s pause if there was none.
    load(page, cs); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    leg.locator("select.shot-kind").select_option("orbit"); settle(page)
    after = save_project(page, "creator-orbit-after.json")["teams"][0]["legs"][0]
    ok_step("Circling: After arriving → Circle the stop adds a circle on arrival (a 0.5 s flight, 2.5 s stay) and a 3 s pause",
       after["hold"] == 3 and len(after["cameraStops"]) == 1 and after["cameraStops"][0]["view"]["look"] == "stop" and after["cameraStops"][0]["at"] == 1 and after["cameraStops"][0]["hold"] == 2.5 and after["cameraStops"][0]["flyIn"] == 0.5, json.dumps(after["cameraStops"]) + str(after["hold"]))
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ok_step("Circling: the leg row shows the choice, and the circle in its camera stops", leg.locator("select.shot-kind").input_value() == "orbit" and leg.locator('select[aria-label="Camera detour 1 looks at"]').input_value() == "stop", leg.locator("select.shot-kind").input_value())
    leg.locator("select.shot-kind").select_option("none"); settle(page)
    ok_step("Circling: Stay on the marker takes the circle away", save_project(page, "creator-orbit-none.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Circling: After arriving → Circle the stop adds one with a pause, shown in the row, Stay takes it away")
    # "Looks at: Circle the stop" in the fold: on arrival, with the turn and the flat-video note.
    zs = json.loads(json.dumps(cs)); zs["teams"][0]["legs"][0].update({"hold": 4, "cameraStops": [{"at": 0.5, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]})
    load(page, zs); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    ofold.locator('select[aria-label="Camera detour 1 looks at"]').select_option("stop")
    looked = save_project(page, "creator-orbit-looks.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Circling: Looks at → The stop moves it on arrival, as long as the pause, turning 90°",
       looked == [{"at": 1, "hold": 3.5, "flyIn": 0.5, "flyOut": 2, "view": {"look": "stop", "turnBy": 90}}], json.dumps(looked))
    ok_step("Circling: in a flat video the fold says it pushes in and how to circle", "pushes in instead of turning" in ofold.inner_text() and ofold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 0, ofold.inner_text()[:300])
    ok_all("Circling: Looks at → The stop on arrival; the flat-video note")
    # Free 3D: the fold shows the turn; a short pause says the circle turns less (screenshots for review).
    zf = json.loads(json.dumps(zs)); zf["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0})
    zf["teams"][0]["legs"][0]["hold"] = 1.5
    zf["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": 1, "flyIn": 1, "flyOut": 2, "view": {"look": "stop", "turnBy": 90}}]
    load(page, zf); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    ofold.locator(".camera-stop").scroll_into_view_if_needed()
    snap(page, path=f"{OUT}/creator-orbit-fold-desktop.png")
    ok("Circling: in Free 3D the fold has the turn stepper and says a short stay turns less", ofold.locator('input[aria-label="How far camera detour 1 circles"]').input_value() == "90" and "Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°." in ofold.inner_text() and "sets off before the circle ends" in ofold.inner_text(), ofold.inner_text()[:400])
    lines = ofold.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])
    over = ofold.locator(".camera-stop, .detour-field").evaluate_all(FITS)
    ok("Detour rows: Stays, Back in and Turns sit beside their steppers, and no row overflows (desktop sidebar)", lines == [] and over == [] and ofold.evaluate("d => d.scrollWidth <= d.clientWidth + 1"), f"{lines} {over}")
    fix = ofold.locator(".orbit-fix")
    ok_step("Detour rows: a circle too short to turn all the way offers Stay 2 s as a one-tap fix", fix.count() == 1 and fix.inner_text() == "Stay 2 s", fix.inner_text() if fix.count() else "no fix")
    settle(page)
    fix.click()
    fixed_stop = save_project(page, "creator-orbit-fix.json")["teams"][0]["legs"][0]["cameraStops"][0]
    ok_step("Detour rows: the fix sets the stay to 2 s, the stepper shows it and the warning is gone",
       fixed_stop["hold"] == 2 and ofold.locator('input[aria-label="How long camera detour 1 stays"]').input_value() == "2" and "Turns 45° in 1 s" not in ofold.inner_text() and not ofold.locator(".orbit-note").is_visible(), json.dumps(fixed_stop))
    page.click("#undo-button"); settle(page)
    ok_step("Detour rows: one Undo takes the fix back", save_project(page, "creator-orbit-fix-undo.json")["teams"][0]["legs"][0]["cameraStops"][0]["hold"] == 1)
    ok_all("Detour rows: Stay 2 s fixes a short circle in one tap, one Undo takes it back")

    # A half circle whose way back is set shorter than it needs: the row says how long it really takes.
    hf = json.loads(json.dumps(zf)); hf["teams"][0]["legs"][0]["hold"] = 10
    hf["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": 4, "flyIn": 0.5, "flyOut": 2, "view": {"look": "stop", "turnBy": 180}}]
    load(page, hf); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    ok_step("Circling: a half circle's row says the way back takes 4 s at 45°/s, and the turn reads clockwise with the map anticlockwise",
       "The way back takes 4 s: the camera turns at most 45°/s" in ofold.inner_text() and ofold.locator(".detour-sublabel").inner_text() == "clockwise" and "(the map turns anticlockwise)" in ofold.inner_text(), ofold.inner_text()[:500])
    ofold.locator('button[aria-label="Less How far camera detour 1 circles"]').click()
    ok_step("Circling: turning it less keeps the stored way back at least what the turn needs", save_project(page, "creator-orbit-165.json")["teams"][0]["legs"][0]["cameraStops"][0]["flyOut"] == 4, "")
    ok_all("Circling: a half circle's row says its way back takes 4 s, a smaller turn keeps it long enough")
    # The last stop of a video without an ending: the clip would end before the camera is back, and the row says so.
    last_leg = len(zf["teams"][0]["legs"]) - 1
    ze = json.loads(json.dumps(zf)); ze["video"]["outro"] = 0
    ze["teams"][0]["legs"][0].update({"hold": 0, "cameraStops": []})
    ze["teams"][0]["legs"][last_leg].update({"hold": 4, "cameraStops": [{"at": 1, "hold": 3.5, "flyIn": 0.5, "flyOut": 2, "view": {"look": "stop", "turnBy": 90}}]})
    load(page, ze); page.click("#tab-route")
    leg = open_leg(page, last_leg)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    ofold.locator(".camera-stop").scroll_into_view_if_needed()
    snap(page, path=f"{OUT}/creator-orbit-end-warning.png")
    # A 1.5 s stay would turn the 90° circle only 67° (its own note would then ask for 2 s): only the ending is suggested.
    ok_step("Circling: on the last stop without an ending the row says the video ends before the camera is back, and what to do",
       "The video ends 2 s before the circle is back on the route" in ofold.inner_text() and "add an ending (Video → Opening & ending)." in ofold.inner_text()
       and ofold.locator(".stop-fix").count() == 0, ofold.inner_text()[:500])
    # One click in that last pause makes a circle that is back on the route by the end (4 s: 0.5 there, 1.5 stay → 2 min, back 2).
    ze["teams"][0]["legs"][last_leg].update({"hold": 6, "cameraStops": []})
    load(page, ze)
    etotal = 1 + 4 * len(ze["teams"][0]["legs"]) + 6
    open_preview(page); page.click("#play-button")
    scrub(page, etotal - 1, etotal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-orbit").click()
    page.click("#close-player"); settle(page)
    end_circle = save_project(page, "creator-orbit-end.json")["teams"][0]["legs"][last_leg]["cameraStops"]
    ok_step("Circling: one click in the video's last pause leaves time for the way back (6 s pause: stays 3.5 s)",
       len(end_circle) == 1 and end_circle[0]["hold"] == 3.5 and end_circle[0]["flyIn"] == 0.5 and end_circle[0]["flyOut"] == 2, json.dumps(end_circle))
    ok_all("Circling: the last stop without an ending warns, one click there leaves time for the way back")
    # A 45° circle turns all the way in 1 s: the row offers the stay that fits as a one-tap fix.
    ze["teams"][0]["legs"][last_leg].update({"hold": 4, "cameraStops": [{"at": 1, "hold": 3.5, "flyIn": 0.5, "flyOut": 2, "view": {"look": "stop", "turnBy": 45}}]})
    load(page, ze); page.click("#tab-route")
    leg = open_leg(page, last_leg)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    fix = ofold.locator(".stop-fix")
    ok_step("Detour fixes: 'the video ends' offers the stay that fits as one tap", fix.count() == 1 and fix.inner_text() == "Stay 1.5 s" and "to be back in time" in ofold.inner_text(), ofold.inner_text()[:500])
    if fix.count() == 1: fix.click()
    fixed = save_project(page, "creator-orbit-end-fix.json")["teams"][0]["legs"][last_leg]["cameraStops"][0]
    ok_step("Detour fixes: one tap sets the stay (stepper too) and the warning goes", fixed["hold"] == 1.5 and ofold.locator('input[aria-label="How long camera detour 1 stays"]').input_value() == "1.5"
       and "The video ends" not in ofold.inner_text(), f"{json.dumps(fixed)} {ofold.inner_text()[:300]}")
    ok_all("Detour fixes: 'the video ends' offers the stay that fits; one tap sets it")

    # UI bug fixes: the preview bar's circle note and steppers (E1, E2, A3, A5), notes of an open leg (E3, A1, A6, A7, E4).
    def orbit_note():
        if not bar.locator(".orbit-note").count(): return ""
        return bar.locator(".orbit-note").evaluate("e => e.hidden ? '' : e.textContent")
    stays = lambda: bar.locator('input[aria-label="How long camera detour 1 stays"]')
    turns = lambda: bar.locator('input[aria-label="How far camera detour 1 circles"]')
    back = lambda: bar.locator('input[aria-label="How long camera detour 1 takes back to the route"]')
    def set_in(box, value):
        box.fill(str(value)); box.dispatch_event("change")
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 7.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-orbit").click()
    ok_step("Circle note (bar): a long enough stay shows no note", orbit_note() == "", orbit_note())
    set_in(stays(), 1)
    ok_step("Circle note (bar): shortening the stay shows the note at once, saying what to do", orbit_note() == "Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.", orbit_note())
    set_in(stays(), 4)
    ok_step("Circle note (bar): a long enough stay again hides it", orbit_note() == "", orbit_note())
    set_in(stays(), 1)
    bar.locator(".orbit-fix").click()
    ok_step("Circle note (bar): Stay 2 s fixes a short circle in one tap", stays().input_value() == "2" and orbit_note() == "", f"{stays().input_value()} {orbit_note()!r}")
    turns_line = bar.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])
    ok_step("Detour bar: Turns sits beside its stepper too", turns_line == [], str(turns_line))
    ok_all("Circle note (bar): shows when the stay is too short, says what to do, Stay 2 s fixes it")
    set_in(stays(), 4)
    set_in(turns(), 180)
    ok_step("Circle note (bar): the way back follows a half circle up to 4 s, and cannot be set lower", back().input_value() == "4" and back().get_attribute("min") == "4", f"{back().input_value()} min {back().get_attribute('min')}")
    set_in(turns(), 90)
    ok_step("Circle note (bar): and back down to 2 s when the turn is 90° again", back().input_value() == "2" and back().get_attribute("min") == "2", f"{back().input_value()} min {back().get_attribute('min')}")
    page.click("#close-player"); settle(page)
    saved = save_project(page, "creator-orbit-follow.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Circle note (bar): the stored way back is the one shown", len(saved) == 1 and saved[0]["flyOut"] == 2 and saved[0]["hold"] == 4, json.dumps(saved))
    ok_all("Circle way back (bar): follows the turn up and down and is stored as shown")
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 3.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    bar.locator(".stop-zoom").click()
    zoom_in = bar.locator('input[aria-label="How much closer camera detour 1 zooms"]')
    less = bar.locator('button[aria-label="Less How much closer camera detour 1 zooms"]')
    for _ in range(3): less.click()
    at_half = zoom_in.input_value()
    less.click()
    below = zoom_in.input_value()
    page.click("#close-player"); settle(page)
    zoomed = save_project(page, "creator-zoom-negative.json")["teams"][0]["legs"][0]["cameraStops"]
    ok("Zoom stepper (bar): steps over 0 to -0.5 and shows the stored value", at_half == "0.5" and below == "-0.5" and zoomed[0]["view"]["zoomBy"] == -0.5, f"{at_half} {below} {json.dumps(zoomed)}")

    def open_fold(i=0):
        leg = open_leg(page, i)
        if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
        fold = leg.locator("details.camera-stops")
        if not fold.evaluate("d => d.open"): fold.locator(":scope > summary").click()
        return leg, fold
    # A circle's stored way back follows the turn down as well as up, unless it was set by hand.
    fo = json.loads(json.dumps(zf)); fo["teams"][0]["legs"][0]["hold"] = 10
    fo["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": 4, "flyIn": 0.5, "flyOut": 4, "view": {"look": "stop", "turnBy": 180}}]
    load(page, fo); page.click("#tab-route")
    leg, fold = open_fold()
    back_in = fold.locator('input[aria-label="How long camera detour 1 takes back to the route"]')
    ok_step("Circle way back (list): a half circle's back stepper cannot go below the 4 s it needs", back_in.get_attribute("min") == "4", back_in.get_attribute("min"))
    set_in(fold.locator('input[aria-label="How far camera detour 1 circles"]'), 90)
    stored = save_project(page, "creator-orbit-down.json")["teams"][0]["legs"][0]["cameraStops"][0]
    ok_step("Circle way back (list): turning it down to 90° takes the stored way back down to 2 s", stored["flyOut"] == 2 and back_in.input_value() == "2" and back_in.get_attribute("min") == "2", f"{json.dumps(stored)} {back_in.input_value()}")
    set_in(back_in, 3)
    set_in(fold.locator('input[aria-label="How far camera detour 1 circles"]'), 75)
    ok_step("Circle way back (list): a value set by hand is kept when the turn changes", save_project(page, "creator-orbit-kept.json")["teams"][0]["legs"][0]["cameraStops"][0]["flyOut"] == 3)
    ok_all("Circle way back (list): at least what the turn needs, follows it down, kept when set by hand")

    # Notes of an open leg follow Pause and Duration (they used to stay as they were built).
    load(page, zf); page.click("#tab-route")
    leg, fold = open_fold()
    gone = "() => !document.querySelector('.leg.is-open details.camera-stops').innerText.includes('sets off before the circle ends')"
    shown = "() => document.querySelector('.leg.is-open details.camera-stops').innerText.includes('sets off before the circle ends')"
    moves_on = leg.locator(".field", has_text="Moves on")
    ok_step("Open leg notes: the circle's pause warning shows with a short pause, and Moves on is hidden by a pause", "sets off before the circle ends" in fold.inner_text() and not moves_on.is_visible(), fold.inner_text()[:200])
    set_in(leg.locator('input[aria-label="Pause at end"]'), 6)
    try: page.wait_for_function(gone, timeout=int(3000 * SLOW))
    except Exception: pass
    ok_step("Open leg notes: a longer pause takes the warning away without reopening the leg", "sets off before the circle ends" not in fold.inner_text())
    set_in(leg.locator('input[aria-label="Pause at end"]'), 0)
    try: page.wait_for_function(shown, timeout=int(3000 * SLOW))
    except Exception: pass
    ok_step("Open leg notes: no pause brings the warning back, and shows Moves on", moves_on.is_visible(), fold.inner_text()[:200])
    ok_all("Open leg notes: the circle's pause warning follows the pause without reopening the leg")
    # "The marker sets off before the circle ends": one tap gives the leg the pause the circle needs (the circle stays as set).
    fix = fold.locator(".stop-fix")
    words = fix.inner_text() if fix.count() == 1 else ""
    need = float(words.split(" ")[1]) if words.startswith("Pause ") else -1
    if fix.count() == 1: fix.click()
    try: page.wait_for_function(gone, timeout=int(3000 * SLOW))
    except Exception: pass
    hold = save_project(page, "creator-orbit-pause-fix.json")["teams"][0]["legs"][0]["hold"]
    ok("Detour fixes: 'the marker sets off' offers the pause as one tap; it sets the pause (stepper too) and the warning goes",
       need > 0 and hold == need and float(leg.locator('input[aria-label="Pause at end"]').input_value()) == need and "sets off before the circle ends" not in fold.inner_text(),
       f"{words!r} hold {hold} {fold.inner_text()[:200]}")
    wl = json.loads(json.dumps(cs)); wl["teams"][0]["legs"][0]["waits"] = [{"at": 0.5, "seconds": 2, "note": ""}]
    load(page, wl); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    waits = leg.locator("details.leg-waits")
    ok_step("Open leg notes: the waits note says how long the leg lasts", "The leg still lasts 4 s" in waits.inner_text(), waits.inner_text()[:200])
    set_in(leg.locator('input[aria-label="Duration of leg 1 in seconds"]'), 10)
    try: page.wait_for_function("() => document.querySelector('.leg.is-open details.leg-waits').innerText.includes('lasts 10 s')", timeout=int(3000 * SLOW))
    except Exception: pass
    ok_step("Open leg notes: a new Duration is in the waits note at once", "lasts 10 s" in waits.inner_text(), waits.inner_text()[:200])
    ok_all("Open leg notes: the waits note says how long the leg lasts, at once")
    # The 3D mode decides what an open leg offers: Turns, and the flat-video advice.
    load(page, zf); page.click("#tab-route")
    leg, fold = open_fold()
    ok_step("3D mode: in Free 3D the fold has a Turns stepper", fold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 1)
    page.click("#tab-style")
    angle = page.locator("#style-panel details.view3d")
    if not angle.evaluate("d => d.open"): angle.locator("summary").first.click()
    page.locator('input[name="view3d"][value="2d"]').check(force=True)
    page.click("#tab-route")
    leg, fold = open_fold()
    ok_step("3D mode: switched to flat, the open leg says the camera pushes in and has no Turns stepper", fold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 0 and "pushes in instead of turning" in fold.inner_text(), fold.inner_text()[:300])
    page.click("#tab-style")
    page.locator('input[name="view3d"][value="free"]').check(force=True)
    page.click("#tab-route")
    leg, fold = open_fold()
    ok_step("3D mode: back in Free 3D the Turns stepper is there again", fold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 1)
    ok_all("3D mode: the open leg's Turns stepper and flat-video note follow the 3D mode")

    ctx.close()

def suite_shapes_picker(browser):
    """Marker shapes: the picker, where each shape stands on the map, the ring colour, the picture section."""
    ctx, page = new_page(browser, **DESKTOP)
    three_stops(page)
    page.click("#tab-video")
    shapes = page.locator("#marker-shapes .shape-button")
    names = shapes.evaluate_all("bs => bs.map(b => b.dataset.shape + (b.getAttribute('aria-checked') === 'true' ? '*' : ''))")
    ok_step("Shapes: the Video tab offers seven, Round is the default", names == ["round*", "pin", "tile", "flag", "arrow", "dot", "float"], str(names))
    page.locator("#marker-shapes .shape-preview").first.wait_for(state="attached")
    ok_step("Shapes: each button shows the marker in that shape", page.locator("#marker-shapes canvas").count() == 7)
    ok_all("Shapes: seven in the Video tab, Round the default, each button drawn in its shape")
    open_preview(page)
    def below(shape, tilt=False):
        """Opaque pixels under and left of the map point: the shape's body sits above (pin) or right of (flag) its anchor."""
        page.evaluate("s => document.querySelector(`#marker-shapes [data-shape=${s}]`)?.click()", shape) if False else None
        return page.evaluate("""() => {
          const stage = document.querySelector('#stage'); const canvas = stage.querySelector('canvas.stage-overlay');
          const [mx, my] = stage.dataset.marker.split(',').map(Number);
          const k = canvas.width / stage.clientWidth * 1; const ctx = canvas.getContext('2d', { willReadFrequently: true });
          const count = (x0, y0, x1, y1) => { const d = ctx.getImageData(Math.round(x0 * k), Math.round(y0 * k), Math.max(1, Math.round((x1 - x0) * k)), Math.max(1, Math.round((y1 - y0) * k))).data; let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) c++; return c; };
          return { below: count(mx - 30, my + 6, mx + 30, my + 40), left: count(mx - 60, my - 20, mx - 10, my + 4), mx, my };
        }""")
    def drawn():
        """Waits until the overlay shows the marker: under load the first frame can still lack its icon."""
        try: page.wait_for_function("""() => {
          const stage = document.querySelector('#stage'); const canvas = stage.querySelector('canvas.stage-overlay');
          if (!stage.dataset.marker || !canvas) return false;
          const [mx, my] = stage.dataset.marker.split(',').map(Number); const k = canvas.width / stage.clientWidth;
          const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(Math.round((mx - 40) * k), Math.round((my - 60) * k), Math.round(80 * k), Math.round(110 * k)).data;
          let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) c++; return c > 100;
        }""", timeout=int(8000 * SLOW))
        except Exception: pass
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    round_ = below("round")
    page.click("#close-player")
    page.locator('#marker-shapes [data-shape=pin]').click()
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    pin = below("pin")
    ok_step("Shapes: a pin stands on its tip, a round marker is centred on the point", round_["below"] > 150 and pin["below"] < 25, f"round {round_['below']}, pin {pin['below']}")
    page.click("#close-player")
    page.locator('#marker-shapes [data-shape=flag]').click()
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    flag = below("flag")
    ok_step("Shapes: a flag stands on the foot of its pole (its cloth lies to the right)", flag["left"] < 25 and round_["left"] > 80, f"round {round_['left']}, flag {flag['left']}")
    ok_all("Shapes: a pin stands on its tip, a flag on its pole's foot, a round marker centred")
    page.click("#close-player")
    # Float hovers; a flat view keeps it round.
    page.locator('#marker-shapes [data-shape=float]').click()
    ok_step("Shapes: Float says it needs a tilted view", "tilted" in page.locator("#status").inner_text().lower() or "tilted" in page.locator("#marker-shape-hint").inner_text().lower())
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    flat_float = below("float")
    ok_step("Shapes: Float is round in a flat view", abs(flat_float["below"] - round_["below"]) < 40, f"round {round_['below']}, float {flat_float['below']}")
    ok_all("Shapes: Float needs a tilted view and is round in a flat one")
    page.click("#close-player")
    # A leg can have its own shape; the video's stays for the others.
    page.locator('#marker-shapes [data-shape=round]').click()
    page.click("#tab-route")
    page.locator("#itinerary .leg").first.click()
    page.locator("#itinerary .leg").first.locator(".leg-more > summary").click()
    own = page.locator("#itinerary .leg").first.locator("select").filter(has=page.locator("option", has_text="Video setting (Round)"))
    ok("Shapes: a leg offers its own shape, with the video's named", own.count() == 1, str(own.count()))
    # A team with a picture: the ring switch and the picture section appear; look at every shape in a tilted view.
    page.click("#tab-video")
    ok_step("Shapes: no ring switch without a picture marker", page.locator("#marker-ring-field").is_hidden())
    for shape in ["round", "pin", "tile", "flag", "arrow", "float"]:  # (the shapes with an emoji, flat view)
        page.locator(f"#marker-shapes [data-shape={shape}]").click()
        open_preview(page)
        stage_idle(page, lambda: scrub_to(page, 450))
        snap(page.locator("#stage"), path=f"{OUT}/shape-{shape}-emoji.png")
        page.click("#close-player")
    page.locator("#marker-shapes [data-shape=round]").click()
    save_project(page, "shapes.json")
    data = json.load(open(f"{OUT}/shapes.json"))
    picture = page.evaluate("""() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
      const sky = g.createLinearGradient(0, 0, 0, 128); sky.addColorStop(0, '#5aa0ff'); sky.addColorStop(1, '#bfe0ff'); g.fillStyle = sky; g.fillRect(0, 0, 128, 128);
      g.fillStyle = '#f4f4f4'; g.beginPath(); g.moveTo(10, 120); g.lineTo(64, 20); g.lineTo(118, 120); g.closePath(); g.fill();
      g.fillStyle = '#e4572e'; g.fillRect(0, 100, 128, 28); return c.toDataURL('image/png'); }""")
    data["teams"][0]["image"] = picture
    data["video"]["view3d"]["mode"] = "tilt"
    load_project(page, data)
    page.click("#tab-video")
    ok_step("Shapes: a picture marker offers the team colour switch, on by default", page.locator("#marker-ring-field").is_visible() and page.locator("#marker-ring").is_checked())
    ok_all("Shapes: the ring switch only for a picture marker, on by default")
    for shape in ["round", "pin", "tile", "flag", "arrow", "dot", "float"]:
        page.locator(f"#marker-shapes [data-shape={shape}]").click()
        open_preview(page)
        stage_idle(page, lambda: scrub_to(page, 450))
        snap(page.locator("#stage"), path=f"{OUT}/shape-{shape}-picture.png")
        page.click("#close-player")
    # The picture section: zoom and move which part of the picture shows.
    page.click("#tab-route")
    settings = page.locator("#team-settings")
    if not settings.evaluate("e => e.open"): settings.locator("summary").first.click()
    section = settings.locator(".crop-section")
    ok_step("Shapes: a picture marker has a picture section in the team settings", section.count() == 1)
    section.locator("summary").click()
    preview = lambda: section.locator("canvas.crop-preview").evaluate("c => c.toDataURL()")
    section.locator("button", has_text="Reset").click(); settle(page)
    before = preview()
    section.locator('input[type=range]').evaluate("e => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); }"); settle(page)
    zoomed = preview()
    section.locator('button[aria-label="Move the picture left"]').click(); settle(page)
    moved = preview()
    section.locator("button", has_text="Reset").click(); settle(page)
    ok_step("Shapes: zooming and moving change which part of the picture shows, and Reset brings it back", zoomed != before and moved != zoomed and preview() == before, f"zoom {zoomed != before}, move {moved != zoomed}, reset {preview() == before}, lengths {len(before)} {len(preview())} {len(zoomed)} blank={before.startswith('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAAAXNSR0IArs4c6QAAAA1JREFUeF7t') }")
    ok_all("Shapes: the picture section zooms and moves the picture, Reset brings it back")
    page.click("#tab-video")
    page.locator("#marker-ring").uncheck(force=True)
    page.locator("#marker-shapes [data-shape=pin]").click()
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450))
    snap(page.locator("#stage"), path=f"{OUT}/shape-pin-white.png")
    page.click("#close-player")
    ctx.close()

def suite_shapes_tuning(browser):
    """Arrow, pulsing Dot, shape per team, the marker's fine-tuning, old files."""
    ctx, page = new_page(browser, **DESKTOP)
    three_stops(page)
    page.click("#tab-video")
    def scrub(value, wait=3000):
        stage_idle(page, lambda: scrub_to(page, value), wait)
    def ink():
        """The marker's point, the middle of the opaque pixels around it, and how many sit right at the point."""
        return page.evaluate("""() => {
          const stage = document.querySelector('#stage'); const canvas = stage.querySelector('canvas.stage-overlay');
          const [mx, my] = stage.dataset.marker.split(',').map(Number);
          const k = canvas.width / stage.clientWidth; const g = canvas.getContext('2d', { willReadFrequently: true });
          const R = 60; const x0 = Math.round((mx - R) * k), y0 = Math.round((my - R) * k), w = Math.round(2 * R * k);
          const d = g.getImageData(x0, y0, w, w).data; let sx = 0, sy = 0, n = 0, near = 0, faint = 0;
          for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) faint += d[(j * w + i) * 4 + 3] / 255;
          for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) if (d[(j * w + i) * 4 + 3] > 120) {
            const x = (x0 + i) / k, y = (y0 + j) / k; sx += x; sy += y; n++; if (Math.hypot(x - mx, y - my) < 4) near++; }
          return { mx, my, cx: n ? sx / n : mx, cy: n ? sy / n : my, n, near, faint, icon: stage.dataset.markerIcon, pulse: stage.dataset.pulse };
        }""")
    import math
    page.locator("#marker-shapes [data-shape=arrow]").click()
    open_preview(page)
    results = []
    for value in (300, 700):
        scrub(value - 8); a = page.locator("#stage").get_attribute("data-center").split(",")
        scrub(value + 8); b = ink(); c = page.locator("#stage").get_attribute("data-center").split(",")
        lat = math.radians(float(a[0]))
        travel = math.degrees(math.atan2((float(c[1]) - float(a[1])) * math.cos(lat), float(c[0]) - float(a[0])))
        heading = int(b["icon"].split(":h")[-1])
        body = math.degrees(math.atan2(b["cy"] - b["my"], b["cx"] - b["mx"]))  # screen angle, 0 = right, 90 = down
        diff = lambda x, y: abs((x - y + 180) % 360 - 180)
        results.append((round(diff(heading, travel)), round(diff(body, heading + 90)), b["near"]))
    snap(page.locator("#stage"), path=f"{OUT}/shape-arrow-moving.png")
    ok_step("Arrow: it points the way the marker travels, its tip on the point and its body behind", all(h < 25 and body < 25 and near > 0 for h, body, near in results), str(results))
    # Turning the camera turns the arrow on screen with the route.
    heads = []
    for bearing in (0, 90):
        page.click("#close-player")
        data = save_project(page, "arrow.json")
        data["video"]["view3d"].update({"mode": "free", "pitch": 0, "bearing": bearing, "turn": "fixed", "terrain": False})
        load_project(page, data)
        open_preview(page)
        scrub(296)  # the first frames after loading still settle the new view; read the second scrub's frame
        scrub(300)
        heads.append(int(ink()["icon"].split(":h")[-1]))
    ok_step("Arrow: turning the camera turns the arrow by as much", abs(((heads[0] - heads[1]) % 360) - 90) <= 6, str(heads))
    ok_all("Arrow: points the way it travels and turns with the camera")
    page.click("#close-player")
    # Dot: a ring pulses from it, in time with the video.
    page.locator("#marker-shapes [data-shape=dot]").click()
    ok_step("Dot: the pulse switch shows for a Dot, on in a new project", page.locator("#marker-pulse-field").is_visible() and page.locator("#marker-pulse-field input").is_checked())
    open_preview(page)
    scrub(450); on1 = ink()
    scrub(460); on2 = ink()
    snap(page.locator("#stage"), path=f"{OUT}/shape-dot-pulse.png")
    page.click("#close-player")
    page.locator("#marker-pulse-field input").uncheck()
    open_preview(page)
    scrub(450); off1 = ink()
    page.click("#close-player")
    ok_step("Dot: the pulse draws a ring around the dot that moves on with time", on1["pulse"] != "" and on2["pulse"] != "" and on1["pulse"] != on2["pulse"] and off1["pulse"] == "" and on1["faint"] > off1["faint"] + 20, f"{on1['pulse']} {on2['pulse']} {off1['pulse']} ink {on1['faint']} vs {off1['faint']}")
    ok_all("Dot: the pulse switch, a ring that moves on with time")
    page.locator("#marker-pulse-field input").check()
    # Shape per team: the team's own beats the video's, a leg's own beats the team's.
    page.locator("#marker-shapes [data-shape=round]").click()
    page.click("#tab-route")
    settings = page.locator("#team-settings")
    if not settings.evaluate("e => e.open"): settings.locator("summary").first.click()
    team_shape = settings.locator("select.team-shape")
    ok_step("Team shape: the team settings offer a shape, the video's named first", team_shape.count() == 1 and "Video setting (Round)" in (team_shape.locator("option").first.text_content() or ""), str(team_shape.count()))
    team_shape.select_option("pin"); settle(page)
    open_preview(page); scrub(300)
    team_icon = ink()["icon"]
    page.click("#close-player")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    leg_shape = leg.locator("select").filter(has=page.locator("option", has_text="Team setting (Pin)"))
    ok_step("Team shape: a leg names the team's shape as its default", leg_shape.count() == 1, str(leg_shape.count()))
    leg_shape.select_option("flag"); settle(page)
    open_preview(page); scrub(150)
    leg_icon = ink()["icon"]; scrub(800); later_icon = ink()["icon"]
    page.click("#close-player")
    ok_step("Team shape: the team's shape beats the video's, a leg's own beats the team's", "|pin:" in team_icon and "|flag:" in leg_icon and "|pin:" in later_icon, f"{team_icon} / {leg_icon} / {later_icon}")
    ok_all("Team shape: offered in the team settings, named on a leg, team beats video and leg beats team")
    leg_shape.select_option("auto")
    if not settings.evaluate("e => e.open"): settings.locator("summary").first.click()  # opening a leg may fold the team settings
    team_shape = page.locator("#team-settings select.team-shape"); team_shape.select_option("auto")
    # The marker's fine-tuning: every control changes the picture; Reset brings it back.
    mark = page.locator("#team-settings .mark-input"); mark.fill("🦊"); mark.press("Enter"); settle(page)
    page.click("#tab-video")
    fine = page.locator("#marker-fine")
    ok_step("Fine-tune: folded, it says the marker is standard", not fine.evaluate("e => e.open") and "Standard" in fine.locator("summary").inner_text())
    fine.locator("summary").click()
    preview = lambda: page.locator("#marker-fine-preview canvas").evaluate("c => c.toDataURL()")
    base = preview()
    seen = {}
    for key, value in [("border", "1.8"), ("icon", "0.7"), ("iconX", "0.6"), ("iconY", "-0.6"), ("badge", "tl"), ("badgeSize", "1.5")]:
        set_bound(page, f"video.traveler.{key}", value)
        seen[key] = preview()
        set_bound(page, f"video.traveler.{key}", {"border": 1, "icon": 1, "iconX": 0, "iconY": 0, "badge": "auto", "badgeSize": 1}[key])
    ok_step("Fine-tune: outline, icon size and place, badge corner and size each change the marker", all(v != base for v in seen.values()) and len(set(seen.values())) == 6, str({k: v != base for k, v in seen.items()}))
    ok_all("Fine-tune: folded says Standard, each control changes the marker")
    for shape in ["round", "pin", "tile", "flag", "arrow", "float"]:
        page.locator(f"#marker-shapes [data-shape={shape}]").click()
        for corner in ["auto", "tl"]:
            set_bound(page, "video.traveler.badge", corner)
            snap(page.locator("#marker-fine-preview"), path=f"{OUT}/shape-fine-{shape}-{corner}.png")
    set_bound(page, "video.traveler.badge", "auto")
    page.locator("#marker-shapes [data-shape=round]").click()
    set_bound(page, "video.traveler.border", "1.6"); set_bound(page, "video.traveler.shadowOpacity", "0.5")
    ok_step("Fine-tune: a changed look says Custom", "Custom" in fine.locator("summary").inner_text())
    page.click("#marker-fine-reset"); settle(page)
    saved = save_project(page, "fine.json")["video"]["traveler"]
    ok_step("Fine-tune: Reset brings the standard look back", preview() == base and saved["border"] == 1 and saved["shadowOpacity"] == 0.26 and "Standard" in fine.locator("summary").inner_text(), str(saved))
    ok_all("Fine-tune: a changed look says Custom, Reset brings the standard back")
    # Old files: no shape, ring or fine values: the round marker from before, without a style key.
    old = save_project(page, "old.json")
    old["video"]["traveler"] = {"show": True, "size": 1}
    for team in old["teams"]:
        team.pop("markerShape", None); team.pop("imageCrop", None)
        for l in team["legs"]: l.pop("markerShape", None)
    load_project(page, old)
    open_preview(page); scrub(300)
    old_icon = ink()["icon"]
    page.click("#close-player")
    again = save_project(page, "old-again.json")
    t = again["video"]["traveler"]
    # Perspective: tilted, with the marker low in the frame (closer), its size follows the view when asked.
    sized = save_project(page, "persp.json")
    sized["video"]["view3d"]["mode"] = "tilt"; sized["video"]["camera"].update(offsetY=0.3, mode="follow", lookAhead=0)
    def size_at(on):
        sized["video"]["traveler"]["perspective"] = on
        load_project(page, sized)
        page.click("#tab-video"); box = page.locator('input[data-bind="video.traveler.perspective"]')
        open_preview(page); scrub(300)
        value = float(page.locator("#stage").get_attribute("data-marker-size")); page.click("#close-player")
        return value, box.is_checked()
    flat_size, flat_on = size_at(False)
    near_size, near_on = size_at(True)
    ok("Perspective: off keeps the size, on makes a marker low in a tilted frame larger", not flat_on and near_on and near_size > flat_size * 1.08, f"{flat_size} vs {near_size}")
    ok("Old files: open with the round marker and classic ring, no pulse, and no style in the icon name", len(old_icon.split("|")) == 4 and t["shape"] == "round" and t["ring"] == "classic" and t["pulse"] is False and t["badge"] == "auto" and again["teams"][0]["markerShape"] == "auto", f"{old_icon} {t}")
    # "From this leg on": a leg's shape for it and every later leg, in one undo step.
    four = save_project(page, "from-leg.json")
    team = four["teams"][0]
    last = next(x for x in four["stops"] if x["id"] == team["stopIds"][-1])
    extra = dict(last, id="extra-stop", name="Extra", lat=last["lat"] + 0.05, lng=last["lng"] + 0.05)
    four["stops"].append(extra); team["stopIds"].append(extra["id"]); team["legs"].append(json.loads(json.dumps(team["legs"][-1])))
    for l in team["legs"]: l["markerShape"] = "auto"
    load_project(page, four)
    page.click("#tab-route")
    def leg_shape(i):
        leg = open_leg(page, i)
        if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
        return leg.locator(".shape-from-field")
    field = leg_shape(1)
    field.locator("select").select_option("pin"); settle(page)
    button = field.locator("button.shape-from")
    ok_step("From this leg on: offered next to the leg's shape, with what it does", button.inner_text() == "Use for this and all later legs" and "Later legs keep this shape" in field.locator(".hint").inner_text(), button.inner_text())
    button.click(); settle(page)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-2.json")["teams"][0]["legs"]]
    ok_step("From this leg on: this and every later leg get the shape, earlier ones keep theirs", shapes_now == ["auto", "pin", "pin"], str(shapes_now))
    page.click("#undo-button"); settle(page)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-3.json")["teams"][0]["legs"]]
    ok_step("From this leg on: one Undo takes it back", shapes_now == ["auto", "pin", "auto"], str(shapes_now))
    ok_all("From this leg on: offered, sets this and later legs, one Undo")
    ok_step("From this leg on: the last leg has nothing later, so no button", leg_shape(2).locator("button.shape-from").count() == 0 and page.locator(".leg").nth(2).locator(".leg-details select:has(option[value=pin])").count() >= 1)
    # From the middle of a run (stop 2 is a bend point): the run's earlier part changes too.
    stop_menu(page, 1, "Hide marker"); settle(page)
    field = leg_shape(1)
    field.locator("select").select_option("flag")
    field.locator("button.shape-from").click(); settle(page)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-4.json")["teams"][0]["legs"]]
    ok_step("From this leg on: from the middle of a run, the whole run and later legs", shapes_now == ["flag", "flag", "flag"], str(shapes_now))
    ok_all("From this leg on: no button on the last leg, from the middle of a run the whole run")
    field = leg_shape(1)
    field.locator("select").select_option("auto")
    ok_step("From this leg on: on 'Video setting' it resets later legs instead", "Video setting for this and later legs" == field.locator("button.shape-from").inner_text(), field.locator("button.shape-from").inner_text())
    field.locator("button.shape-from").click(); settle(page)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-5.json")["teams"][0]["legs"]]
    ok_step("From this leg on: later legs go back to the video setting", shapes_now == ["auto", "auto", "auto"], str(shapes_now))
    ok_all("From this leg on: on Video setting it resets later legs")
    ctx.close()

def suite_screens(browser):
    """Screenshots for UX reviews (desktop and phone, light and dark): empty start, demo, open leg, tabs, preview, team race."""
    for label, options in [("desktop", dict(viewport={"width": 1440, "height": 900}, device_scale_factor=1)),
                           ("phone", dict(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True))]:
        for scheme in ("light", "dark"):
            ctx, page = new_page(browser, color_scheme=scheme, **options)
            shot = lambda name: snap(page, path=f"{OUT}/screens-{label}-{scheme}-{name}.png")
            shot("1-empty")
            page.locator(".start-option", has_text="Start from the demo").click()
            route_ready(page); settle(page)
            shot("2-demo")
            leg = open_leg(page, 1)
            if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
            shot("3-open-leg")
            page.locator("#tab-style").click(); settle(page)
            shot("4-style")
            page.locator("#tab-video").click(); settle(page)
            shot("5-video")
            page.locator("#preview-button").click(); settle(page)
            stage_idle(page, lambda: page.locator("#scrubber").fill("400"))
            shot("6-preview")
            # The Moment bar open at that moment (heading, buttons, reason line).
            page.evaluate("document.querySelector('#move-button').click()")
            shot("6b-moment")
            page.locator("#close-player").click()
            page.locator("#tab-route").click()
            teams_on(page)
            page.click("#menu summary"); page.click("#new-project")
            page.locator("text=Or start from the team race demo").click()
            route_ready(page); settle(page)
            shot("7-team-race")
            ctx.close()
    ok("Screenshots for the UX review are saved", len([f for f in os.listdir(OUT) if f.startswith("screens-")]) >= 32)

SUITES = {name[len("suite_"):]: fn for name, fn in list(globals().items()) if name.startswith("suite_")}
# Measured run time in seconds (4 jobs, 4 cores, SwiftShader, 19 Dec 2026). The runner starts the longest
# first, so parallel runs finish together, and kills a suite that takes more than twice its cost (at least 60 s).
# Times measured on this machine are kept in .costs.json (ignored by git) and win over this table.
COST = {"creator_circle": 147, "shapes_picker": 68, "creator_detours": 67, "shapes_tuning": 44,
        "creator_waits": 43, "screens": 37}
ON_DEMAND = {"screens"}  # not in a run without --only: it asserts almost nothing; run it for a UX review (--only screens)
COSTS_FILE = os.path.join(HERE, ".costs.json")

def learned_costs():
    try:
        return {k: float(v) for k, v in json.load(open(COSTS_FILE)).items()}
    except (OSError, ValueError, AttributeError):
        return {}

def run_worker(names):
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EXE, args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        plain_context = browser.new_context
        def new_context(**options):
            """Every context waits 10 s for an element or a condition (the fake servers answer at once, but four
            browsers starting together can keep the preview from opening within 5 s), 20 s for a page load."""
            ctx = plain_context(**options)
            ctx.set_default_timeout(10000 * SLOW); ctx.set_default_navigation_timeout(20000 * SLOW)
            return ctx
        browser.new_context = new_context
        for name in names:
            errors.clear(); _steps.clear()
            try:
                SUITES[name](browser)
            except Exception as e:  # a failed step ends the suite, not the run
                import traceback
                here = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith("e2e.py")][-1]
                ok(f"{name}: suite ran to the end", False, f"{type(e).__name__} at line {here.lineno} ({here.line}): {str(e).splitlines()[0][:300]}")
            ok(f"{name}: no errors in the browser", not errors, str(errors[:3]))
        browser.close()
    sys.exit(0 if all(r[1] for r in results) else 1)

def serve(directory):
    """The built app on a free port, in a thread of this process (so two runs at once don't collide)."""
    import http.server, socket, threading
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k): super().__init__(*a, directory=directory, **k)
        def log_message(self, *a): pass
    class DualStack(http.server.ThreadingHTTPServer):  # localhost may resolve to ::1 or 127.0.0.1
        address_family = socket.AF_INET6
        daemon_threads = True
        def server_bind(self):
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            super().server_bind()
    try:
        srv = DualStack(("::", 0), Quiet)
    except OSError:  # no IPv6
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet); srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]

def run_all(names):
    """Runs each suite in its own process, a few at a time, and prints their results in order."""
    import tempfile
    srv, port = serve(DIST)
    learned = learned_costs()
    cost = lambda n: learned.get(n, COST.get(n, 30))
    # A guard against a hung suite, not a speed check: on CI (four browsers sharing a runner without a GPU) suites
    # took 3 to 5 times their local time, so 2x local times E2E_SLOW was too close.
    limit = lambda n: SLOW * max(60, 3 * max(cost(n), COST.get(n, 0)))
    logs = tempfile.TemporaryDirectory()
    started, queue, running, done, killed = time.time(), sorted(names, key=lambda n: -cost(n)), {}, {}, set()
    try:
        while queue or running:
            while queue and len(running) < max(1, ARGS.jobs):
                name = queue.pop(0)
                log = os.path.join(logs.name, name + ".log")
                cmd = [sys.executable, "-I", "-u", os.path.abspath(__file__), DIST, EXE, OUT, "--worker", name, "--port", str(port)]
                running[name] = (subprocess.Popen(cmd, stdout=open(log, "w"), stderr=subprocess.STDOUT, text=True, start_new_session=True), time.time(), log)
            for name, (proc, t0, log) in list(running.items()):
                secs = time.time() - t0
                if proc.poll() is None and secs > limit(name):
                    import signal
                    os.killpg(proc.pid, signal.SIGKILL); proc.wait(); killed.add(name)  # with its browser
                    lines = [l for l in open(log).read().splitlines() if l.startswith(("PASS ", "FAIL "))]
                    last = lines[-1][5:][:120] if lines else "none"
                    with open(log, "a") as f:
                        f.write(f"\nFAIL {name}: timed out after {secs:.0f}s, last check: {last}\n")
                if proc.poll() is not None:
                    done[name] = (open(log).read(), secs)
                    del running[name]
                    print(f"[{time.time() - started:4.0f}s] {name} finished in {secs:.0f}s", flush=True)
            time.sleep(0.2)
    finally:
        srv.shutdown()
        for proc, _, _ in running.values():  # interrupted: stop the workers and their browsers too
            try: os.killpg(proc.pid, 9)
            except OSError: pass
    passed = failed = 0
    for name in names:
        output, secs = done[name]
        print(f"\n==== {name} ({secs:.0f}s) ====")
        print(output.rstrip())
        passed += output.count("\nPASS ") + output.startswith("PASS ")
        failed += output.count("\nFAIL ") + output.startswith("FAIL ")
        if "PASS " not in output and "FAIL " not in output:
            failed += 1
    learned.update({n: round(done[n][1], 1) for n in names if n not in killed and "\nFAIL " not in "\n" + done[n][0]})  # a failed suite may have stopped early
    try:
        json.dump(learned, open(COSTS_FILE, "w"), indent=0, sort_keys=True)
    except OSError:
        pass
    for fix, (suite, check) in GUARDS.items():
        if suite in done and check not in done[suite][0]:  # as a check, or as a step of a merged one
            print(f"FAIL guard missing: {fix} ({suite}: {check})"); failed += 1
    print(f"\nResult: {passed}/{passed + failed} passed in {time.time() - started:.0f}s")
    return failed == 0

if __name__ == "__main__":
    if ARGS.list:
        for name, fn in SUITES.items():
            print(f"{name:15} {fn.__doc__}")
        print("\nGroups: " + ", ".join(sorted({n.split('_')[0] for n in SUITES if '_' in n})) + " run all their parts (--only creator).")
        sys.exit(0)
    if ARGS.worker:
        run_worker(ARGS.worker.split(","))
    # A group name runs all its parts: creator → creator_camera, creator_waits, …
    names = [m for n in ARGS.only.split(",") if n for m in ([n] if n in SUITES else [s for s in SUITES if s.startswith(n + "_")] or [n])] or list(SUITES)
    names = list(dict.fromkeys(names))
    if not ARGS.only:
        names = [n for n in names if n not in ON_DEMAND]  # screens: screenshots for UX reviews, run it by name
    unknown = [n for n in names if n not in SUITES]
    if unknown:
        sys.exit(f"Unknown suite(s): {', '.join(unknown)}. Use --list.")
    if ARGS.shard:
        # Cost-balanced split for CI: the costliest suite goes to the emptiest shard, deterministically.
        index, count = (int(x) for x in ARGS.shard.split("/"))
        if not 1 <= index <= count:
            sys.exit("--shard wants i/n with 1 <= i <= n")
        bins = [[0, []] for _ in range(count)]
        for n in sorted(names, key=lambda n: (-COST.get(n, 30), n)):
            smallest = min(bins, key=lambda b: b[0]); smallest[0] += COST.get(n, 30); smallest[1].append(n)
        names = bins[index - 1][1]
        print(f"Shard {index}/{count}: {', '.join(names)} (about {bins[index - 1][0]} s of suites)")
    sys.exit(0 if run_all(names) else 1)
