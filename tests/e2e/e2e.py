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
COST = {"screens": 37}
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
