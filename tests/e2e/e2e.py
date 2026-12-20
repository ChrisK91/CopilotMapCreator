"""Browser tests for Waypoint Slop, with fake tile, routing, search and elevation servers.

Usage: python3 -I e2e.py <dist> <chrome executable> <screenshot dir> [--only a,b] [--jobs N] [--list]

The checks are grouped into suites that each start from a fresh page, so they can run in
parallel (--jobs, default: up to 4) or alone (--only). See README.md for which suite covers what.
Needs: pip install playwright mapbox-vector-tile shapely numpy pillow"""
import argparse, base64 as _b64, functools, json, math, os, re, subprocess, sys, time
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

def ok(name, cond, info=""):
    results.append((name, bool(cond)))
    print(("PASS" if cond else "FAIL"), name, info)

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
    ok(name, bool(steps) and not failed, " · ".join(f"{s[0]}: {'ok' if s[1] else 'FAIL ' + str(s[2] if len(s) > 2 else '')[:300]}" for s in steps))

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

def wait_ok(page, condition, timeout=int(5000 * SLOW)):
    """Whether a condition (JavaScript) comes true within the timeout: for checks whose test is the wait itself."""
    try:
        page.wait_for_function(condition, timeout=timeout); return True
    except Exception:
        return False

# Fixes of the pitfalls in CLAUDE.md and docs/pitfalls.md, and the check that guards each (suite, check name).
# A full run fails if one of them is no longer reported, also as a step of a merged check (ok_all).
GUARDS = {
    "The moving marker as a GeoJSON layer lags the camera": ("marker", "Fixes: at zoom 15 the marker stays in view and steady in the preview"),
    "A frozen marker copy, the route undrawn after reopening (isStyleLoaded)": ("marker", "Fixes: reopening the preview leaves no frozen marker and draws the travelled route"),
    "The opening flight along the van Wijk path (mix)": ("marker", "Camera: the opening flight keeps the marker on screen and steady"),
    "A half-circle blend keeps its way round": ("camera_steady", "Turning with the route: a half-circle blend to the next leg turns smoothly"),
    "A follow switch during a fly-over starts from the camera": ("editing", "Follow switches: a switch during a fly-over doesn't jump"),
    "A fast leg's zoom wavering across a tile level": ("camera_steady", "Fast legs: the zoom doesn't waver across a tile level"),
    "Stuck Undo (readProject gives stops new ids)": ("features", "Undo after routing steps back through every added stop"),
    "Neu-Ulm is a place, not two airport codes": ("search", "A town like Neu-Ulm is a place, not two airport codes (one search)"),
    "A camera step in a part's last pause": ("camera_detours", "Parts: a camera step in a part's last pause holds to the end of the part"),
    "A look-at-place move carried into the move after it": ("creator_camera", "Camera moves: looking at a place lets the marker leave the frame"),
    "The phone sheet jumping (overflow: clip)": ("phone", "Phone: Detail, Place names, Projection and 'Draw as it goes' keep the sheet in place"),
    "Routed legs cached in the browser (fresh context)": ("routing", "Routed legs are kept in the browser: a reload asks no router"),
}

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
    page.wait_for_timeout(100)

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
    page.click("#menu summary"); page.locator("#teams-switch").check(force=True); page.wait_for_timeout(300)
    if page.evaluate("document.querySelector('#menu').open"): page.click("#menu summary")

def suite_search(browser):
    """Empty start, search, lists, stations, flights, reorder, remove with undo."""
    ctx, page = new_page(browser, **DESKTOP)
    ok_step("Empty trip offers four ways to start", page.locator(".start-option").count() == 4 and page.locator("text=Start from the demo").is_visible() and page.locator("text=team race demo").count() == 0)
    page.locator(".start-option", has_text="Search a place").click()
    ok_step("'Search a place' puts the cursor in the search box", page.evaluate("document.activeElement.id") == "search-input")
    ok_step("A cheeky tagline shows", len(page.inner_text("#tagline")) > 5, page.inner_text("#tagline"))
    ok_all("Empty start: four ways to start, 'Search a place' focuses the search, a tagline")
    ok_step("Teams are off by default", page.locator(".team-chips").count() == 0 and page.locator(".team-more summary").inner_text().strip().startswith("Moving marker"))
    ok_step("Zoom readout on the map", page.inner_text("#zoom-readout").startswith("Zoom "), page.inner_text("#zoom-readout"))
    ok_all("Empty start: teams are off, the map shows its zoom")

    # Search shows choices when a name is ambiguous.
    page.fill("#search-input", "springfield"); page.press("#search-input", "Enter")
    page.wait_for_selector(".result", timeout=int(5000 * SLOW))
    ok_step("Ambiguous search offers a choice", page.locator(".result").count() == 3 and "Massachusetts" in page.locator(".result").nth(1).inner_text())
    page.locator(".result").nth(1).click()
    page.wait_for_function("document.querySelectorAll('.stop').length === 1", timeout=int(5000 * SLOW))
    ok_step("Picking a result adds that place", page.locator(".search-results").is_hidden() and "Springfield" in page.locator(".stop-name").first.input_value())
    ok_all("Search: an ambiguous search offers a choice, picking one adds it")
    # Wrong place? Find the right one.
    stop_menu(page, 0, "Find the right place")
    ok_step("Find the right place prefills the search", page.input_value("#search-input") == "Springfield" and "is-replacing" in page.get_attribute("#search-form", "class"))
    page.fill("#search-input", "paris"); page.press("#search-input", "Enter")
    page.wait_for_function("document.querySelector('.stop-name').value === 'Paris'", timeout=int(5000 * SLOW))
    ok_step("The stop moves to the new place", page.locator(".stop").count() == 1)
    ok_all("Search: Find the right place prefills the search and moves the stop")
    # Several places at once.
    page.fill("#search-input", "berlin; prague; vienna"); page.press("#search-input", "Enter")
    page.wait_for_function("document.querySelectorAll('.stop').length === 4", timeout=int(15000 * SLOW))
    ok_step("A list of places adds several stops", [page.locator(".stop-name").nth(i).input_value() for i in range(4)] == ["Paris", "Berlin", "Prague", "Vienna"])
    page.fill("#search-input", "berlin, prague"); page.press("#search-input", "Enter")
    page.wait_for_selector(".result-list", timeout=int(5000 * SLOW))
    ok_step("Comma lists offer 'Add 2 stops'", "Add 2 stops" in page.inner_text(".result-list"))
    ok_all("Search: a list of places adds several stops, comma lists offer them")
    page.keyboard.press("Escape")
    # Drag to reorder: Paris (first) below Prague.
    handle = page.locator(".drag-handle").first
    hb = handle.bounding_box(); target = page.locator(".stop").nth(2).bounding_box()
    page.mouse.move(hb["x"] + 10, hb["y"] + 10); page.mouse.down()
    page.mouse.move(hb["x"] + 10, target["y"] + target["height"] / 2 + 5, steps=8); page.mouse.up()
    page.wait_for_timeout(300)
    ok("Dragging reorders stops", [page.locator(".stop-name").nth(i).input_value() for i in range(4)] == ["Berlin", "Prague", "Paris", "Vienna"],
       str([page.locator(".stop-name").nth(i).input_value() for i in range(4)]))
    # Remove with Undo in the status line.
    stop_menu(page, 2, "Remove stop")
    ok_step("Removing offers Undo", page.locator("#status .link-button").is_visible() and page.locator(".stop").count() == 3)
    page.locator("#status .link-button").click(); page.wait_for_timeout(200)
    ok_step("Undo from the status brings it back", page.locator(".stop").count() == 4)
    ok_all("Removing a stop offers Undo in the status, which brings it back")
    stop_menu(page, 2, "Remove stop")
    route_ready(page)
    durs = [leg_secs(page, i) for i in range(2)]
    ok("Auto pace: legs get seconds from their distance", all(leg_auto(page, i) for i in range(2)) and durs[0] != durs[1], str(durs))
    # Stations: entrances and platforms fold into the station; real choices are listed with their kind.
    page.fill("#search-input", "wien hbf"); page.press("#search-input", "Enter")
    page.wait_for_selector(".result", timeout=int(5000 * SLOW))
    kinds = page.locator(".result .kind").all_inner_texts()
    ok_step("Station search folds entrances and shows the kinds", kinds == ["Station", "Station"] and "incl. 2 entrances" in page.locator(".result").first.inner_text(), str(kinds))
    page.locator(".result").nth(1).hover(); page.wait_for_timeout(600)
    ok_step("Highlighting a result previews it on the map", page.locator(".pin-preview").count() == 1)
    page.locator(".result").first.click()
    page.wait_for_function("document.querySelectorAll('.stop').length === 4", timeout=int(5000 * SLOW))
    ok_step("Picking it adds the station, preview cleared", page.locator(".stop-name").nth(3).input_value() == "Wien Hauptbahnhof" and page.locator(".pin-preview").count() == 0)
    ok_all("Stations: entrances folded, kinds shown, previewed on the map, added")
    # Add after a chosen stop.
    stop_menu(page, 0, "Add stops after this")
    ok_step("'Add after' shows where new stops go", page.locator("#insert-chip").is_visible() and "Berlin" in page.inner_text("#insert-chip"))
    page.fill("#search-input", "paris"); page.press("#search-input", "Enter")
    page.wait_for_function("document.querySelectorAll('.stop').length === 5", timeout=int(5000 * SLOW))
    names = [page.locator(".stop-name").nth(i).input_value() for i in range(5)]
    ok_step("The new stop goes in after the chosen one", names[:3] == ["Berlin", "Paris", "Prague"] and page.locator(".leg").count() == 4, str(names))
    ok_all("'Add after': shows where new stops go and puts them there")
    page.locator("#insert-chip button").click()
    # Flights.
    page.fill("#search-input", "LH400"); page.press("#search-input", "Enter")
    page.wait_for_selector(".result", timeout=int(8000 * SLOW))
    ok_step("A flight number shows the flight", "LH400" in page.locator(".result").first.inner_text() and "FRA" in page.locator(".result").first.inner_text())
    page.locator(".result").first.hover(); page.wait_for_timeout(300)
    ok_step("The flight preview shows both airports", page.locator(".pin-preview").count() == 2)
    ok_all("Flights: a flight number shows the flight with both airports")
    page.locator(".result").first.click()
    page.wait_for_function("document.querySelectorAll('.stop').length === 7", timeout=int(5000 * SLOW))
    ok_step("A flight adds both airports and a flight leg", "(JFK)" in page.locator(".stop-name").nth(6).input_value()
       and page.locator(".leg-mode").last.inner_text() == "Flight"
       and page.locator(".stop").nth(6).locator(".stop-sub").inner_text() == "✈ LH400")
    page.fill("#search-input", "FRA - JFK"); page.press("#search-input", "Enter")
    page.wait_for_selector(".result", timeout=int(8000 * SLOW))
    ok_step("Two airport codes work too", "FRA–JFK" in page.locator(".result").first.inner_text())
    ok_all("Flights: a flight adds both airports and a flight leg, two airport codes too")
    page.keyboard.press("Escape")
    before = len([u for u in requests if "nominatim" in u])
    page.fill("#search-input", "Neu-ulm"); page.press("#search-input", "Enter")
    page.wait_for_function("[...document.querySelectorAll('.stop-name')].some(e => e.value === 'Neu-Ulm')", timeout=int(8000 * SLOW))
    asked = [u for u in requests if "nominatim" in u][before:]
    ok("A town like Neu-Ulm is a place, not two airport codes (one search)", len([u for u in asked if "search" in u]) == 1, str(asked))
    page.keyboard.press("Escape")
    page.click("#menu summary"); page.click("#new-project"); page.wait_for_timeout(300)
    for i, name in enumerate(["berlin", "prague", "vienna"], 1):
        add(page, name, i)
    route_ready(page)
    ok_step("3 stops, 2 legs, routed", page.locator(".leg").count() == 2, page.inner_text("#summary"))
    seen = page.evaluate("window.__busySeen")
    ok_step("Map shows a busy chip while waiting for servers", any("Routing" in t for t in seen) and any("Searching" in t for t in seen), str(seen[:4]))
    ok_all("Routing: three stops routed, a busy chip while waiting")
    ctx.close()

def suite_routing(browser):
    """Modes, rail snapping and splitting, request reuse, failures and retries."""
    ctx, page = new_page(browser, **DESKTOP)
    three_stops(page)
    set_mode(page, 1, "Rail")
    page.wait_for_timeout(400)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(10000 * SLOW))
    ok("Rail leg uses its own mode", leg_mode(page, 1) == "Rail")
    last_brouter = [u for u in requests if "brouter" in u][-1]
    ok("Rail stops snap to nearby stations first", any("overpass" in u for u in requests) and "16.383" in last_brouter and "profile=rail" in last_brouter, last_brouter[-90:])
    before = len(requests)
    set_mode(page, 1, "Road")
    page.wait_for_timeout(400)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(10000 * SLOW))
    set_mode(page, 1, "Rail")
    page.wait_for_timeout(600)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(10000 * SLOW))
    ok("Switching modes back and forth reuses routed legs", len(requests) == before and page.locator("#itinerary .hint-warn").count() == 0, f"{len(requests) - before} new requests")
    # Routed legs are kept in the browser: after a reload the same trip needs no routing request.
    page.wait_for_timeout(500)
    before = len([u for u in requests if "brouter" in u or "route/v1" in u or "overpass" in u])
    page.reload(); page.wait_for_selector("#editor-map canvas", state="attached")
    page.wait_for_function("document.querySelectorAll('.leg').length == 2 && !document.querySelector('.leg-flag.is-busy')", timeout=int(10000 * SLOW))
    page.wait_for_timeout(1500)
    after = len([u for u in requests if "brouter" in u or "route/v1" in u or "overpass" in u])
    ok("Routed legs are kept in the browser: a reload asks no router", after == before and page.locator("#itinerary .hint-warn").count() == 0, f"{after - before} new routing requests")

    # A rail leg the server can't route in one go is split at a station in the middle.
    rail_limit["km"] = 150
    rail_limit["flaky"] = 1  # and the busy server cuts the first search short
    before = len(requests)
    set_mode(page, 0, "Rail")
    page.wait_for_timeout(400)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready') || document.querySelector('#status').textContent.includes('failed')", timeout=int(30000 * SLOW))
    brs = [u for u in requests[before:] if "brouter" in u]
    ok("A search cut short is retried, a long leg is split at a middle station", page.locator("#itinerary .hint-warn").count() == 0 and len(brs) >= 4 and brs[0] == brs[1] and "Route ready" in page.inner_text("#status"),
       f"{len(brs)} BRouter requests, status: {page.inner_text('#status')}")
    rail_limit["km"] = None
    set_mode(page, 0, "Road"); page.wait_for_timeout(300)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(10000 * SLOW))


    stop_menu(page, 1, "Hide marker")
    ok("Stop marker can be hidden", "stop-hidden" in page.locator(".stop").nth(1).get_attribute("class"))
    stop_menu(page, 1, "Show marker")

    fail_routes.add("routed-foot")  # walking routes are not cached yet, so this request fails
    set_mode(page, 1, "Walk")
    page.wait_for_selector("#itinerary .hint-warn", timeout=int(30000 * SLOW))
    ok("Failed routing falls back to a straight line with a note", "straight line" in page.inner_text("#itinerary .hint-warn") and "Trying again" in page.inner_text("#status"), page.inner_text("#status"))
    ok_step("The leg row and the trip check flag it", "straight" in page.locator(".leg").nth(1).locator(".leg-flag").inner_text() and page.locator("#trip-check.is-warn").is_visible()
       and page.locator(".leg").nth(1).locator(".leg-flag svg.icon").count() == 1 and "⚠" not in page.locator(".leg").nth(1).locator(".leg-flag").inner_text())
    page.click("#trip-check")
    ok_step("The trip check names the leg", "Prague → Vienna is a straight line" in page.inner_text(".popover"), page.inner_text(".popover"))
    ok_all("Failed routing: the leg row and the trip check flag the leg by name")
    page.keyboard.press("Escape")
    fail_routes.discard("routed-foot")
    page.locator("#itinerary .hint-warn [data-retry]").click()
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(15000 * SLOW))
    ok("“Try again” routes the failed leg", page.locator("#itinerary .hint-warn").count() == 0)
    fail_routes.add("routed-foot")
    set_mode(page, 1, "Rail")
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(15000 * SLOW))
    fail_routes.clear()
    set_mode(page, 1, "Rail")
    page.wait_for_timeout(400)
    page.wait_for_function("document.querySelector('#status').textContent.includes('Route ready')", timeout=int(10000 * SLOW))
    ctx.close()

def suite_editor(browser):
    """Selection, map menu, shortcuts, leg details, undo, timeline, pictures, map styles, preview, still, MP4 export, saving."""
    ctx, page = new_page(browser, **DESKTOP)
    three_stops(page)
    set_mode(page, 1, "Rail")
    page.wait_for_timeout(400)
    route_ready(page)
    # ---- One open at a time, map selection, the map menu, shortcuts ----
    open_leg(page, 1); open_stop(page, 0)
    ok_step("Only one stop or leg is open at a time", page.locator(".itinerary > .is-open").count() == 1 and "is-open" in page.locator(".stop").nth(0).get_attribute("class"))
    page.locator(".maplibregl-marker.pin:not(.pin-other)").nth(2).click(); page.wait_for_timeout(300)
    ok_step("Clicking a pin opens that stop in the list", "is-open" in page.locator(".stop").nth(2).get_attribute("class") and page.locator(".pin.is-selected").count() == 1)
    page.locator("#timeline .segment").nth(1).click(); page.wait_for_timeout(300)
    ok_step("Clicking a timeline segment opens that leg", "is-open" in page.locator(".leg").nth(1).get_attribute("class") and page.locator("#timeline .segment.is-selected").count() == 1)
    ok_all("Selection: one stop or leg open at a time, from a pin or a timeline segment")
    mbox = page.locator("#editor-map").bounding_box()
    page.mouse.click(mbox["x"] + 60, mbox["y"] + mbox["height"] - 90, button="right"); page.wait_for_timeout(300)
    items = page.locator(".popover-item").all_inner_texts()
    ok_step("Right-click on the map offers to add a stop there", any("Add a stop here" in i for i in items), str(items))
    page.locator(".popover-item", has_text="Add a stop here").click()
    page.wait_for_function("document.querySelectorAll('.stop').length === 4", timeout=int(5000 * SLOW))
    page.wait_for_function("[...document.querySelectorAll('.stop-name')].some(e => e.value === 'Lakeside')", timeout=int(5000 * SLOW))
    ok_step("A stop put on the map gets the place's name", page.locator(".stop-name").nth(3).input_value() == "Lakeside" and any("/reverse" in u for u in requests))
    ok_all("Map menu: right-click adds a stop there, named after the place")
    stop_menu(page, 3, "Remove stop")
    page.wait_for_function("document.querySelectorAll('.stop').length === 3", timeout=int(5000 * SLOW))
    route_ready(page)
    page.evaluate("document.activeElement && document.activeElement.blur()")
    page.keyboard.press("Escape"); page.wait_for_timeout(100)
    page.keyboard.press("j"); page.wait_for_timeout(150)
    first = page.evaluate("[...document.querySelectorAll('.itinerary > .is-open')].map(e => e.dataset.kind + e.dataset.index).join()")
    page.keyboard.press("j"); page.wait_for_timeout(150)
    second = page.evaluate("[...document.querySelectorAll('.itinerary > .is-open')].map(e => e.dataset.kind + e.dataset.index).join()")
    ok_step("J steps through stops and legs", first == "stop0" and second == "leg0", f"{first} {second}")
    page.keyboard.press("?"); page.wait_for_timeout(150)
    ok_step("? shows the keyboard shortcuts", page.evaluate("document.querySelector('#shortcuts').open") and page.locator("#shortcuts kbd").count() > 8)
    page.keyboard.press("Escape"); page.wait_for_timeout(100)
    page.keyboard.press("3"); page.wait_for_timeout(200)
    ok_step("3 opens the video tab, which shows the video frame on the map", page.locator("#panel-video").is_visible() and page.locator("#frame-guide").is_visible() and "16:9" in page.inner_text("#frame-label"))
    ok_all("Shortcuts: J steps through the list, ? lists the keys, 3 opens the Video tab with its frame")
    credits_note = page.locator("#credits-hint")
    ok_step("Map credits: no licence note while credits are on", credits_note.count() == 1 and credits_note.is_hidden())
    page.locator('input[data-bind="video.credits"]').uncheck(); page.wait_for_timeout(200)
    ok_step("Map credits: the licence note shows while they are off, right under the switches", credits_note.is_visible()
            and credits_note.evaluate("e => e.previousElementSibling.matches('.switches') && !!e.previousElementSibling.querySelector('[data-bind=\"video.credits\"]')"))
    ok_all("Map credits: the licence note sits under its switch and shows only while credits are off")
    ok("Format: no phone export note on a computer, even at 1080p", page.evaluate("document.querySelector('[data-bind=\"video.quality\"]').value") == "1080"
       and page.locator("#panel-video .hint", has_text="On phones").is_hidden())
    page.click("#trip-check")
    ok("The trip check notes that map credits are off", "Map credits are off" in page.inner_text(".popover"))
    page.keyboard.press("Escape")
    page.locator('input[data-bind="video.credits"]').check()
    page.click("#tab-route")
    ok("No frame outside the video tab", page.locator("#frame-guide").is_hidden())

    open_leg(page, 0).locator(".leg-more > summary").click()
    details = page.locator(".leg").nth(0).locator(".leg-details")
    ok_step("A new leg uses the video's camera and zoom", details.locator("select").nth(2).input_value() == "auto" and "Video setting" in details.inner_text())
    details.locator("select").nth(2).select_option("follow")
    map_settled(page)  # opening the leg flies the map to it; copy its zoom once it has landed
    details.locator("text=Use map zoom").click()
    map_zoom = float(page.inner_text("#zoom-readout").split()[1])
    leg_zoom = float(details.locator('input[aria-label="Zoom"]').input_value())
    ok_step("Use map zoom copies the map's zoom", abs(leg_zoom - round(map_zoom * 2) / 2) < 0.01, f"map {map_zoom}, leg {leg_zoom}")
    details.locator('button[aria-label="Use the video\'s zoom"]').click()
    ok_step("↺ gives the zoom back to the video setting", details.locator('input[aria-label="Zoom"]').count() == 0 and "Video setting" in details.inner_text())
    details.locator("select").nth(2).select_option("overview")
    ok_step("A whole-leg view has no zoom to set", not details.locator("text=Use map zoom").is_visible())
    ok_all("Leg zoom: a new leg uses the video's camera, Use map zoom, ↺, none on a whole-leg view")
    details.locator('input[aria-label="Pause at end"]').fill("1"); details.locator('input[aria-label="Pause at end"]').blur()
    ok("Leg details: the pause set there shows on the leg's timeline bar", wait_ok(page, "() => { const s = document.querySelectorAll('#timeline .segment')[0]; return !!s && /pause 1\\ss/.test(s.title) && !!s.querySelector('.segment-hold'); }"),
       page.locator("#timeline .segment").first.get_attribute("title"))
    dur = page.locator(".leg-duration input").nth(0)
    before_dur = float(dur.input_value())
    page.locator(".leg-duration").nth(0).locator('button[aria-label^="More"]').click()
    ok_step("Stepper + raises the duration", float(dur.input_value()) == before_dur + 0.5, f"{before_dur} -> {dur.input_value()}")
    page.wait_for_timeout(700)
    page.click("#undo-button"); page.wait_for_timeout(300)
    ok_step("Undo restores the duration", float(page.locator(".leg-duration input").nth(0).input_value()) == before_dur, page.locator(".leg-duration input").nth(0).input_value())
    page.click("#redo-button"); page.wait_for_timeout(300)
    ok_step("Redo applies it again", float(page.locator(".leg-duration input").nth(0).input_value()) == before_dur + 0.5)
    ok_all("Duration stepper: + raises it, Undo and Redo")
    # Timeline: drag the first segment's edge to the right.
    handle = page.locator(".segment-handle").first
    hb = handle.bounding_box()
    page.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + hb["height"] / 2); page.mouse.down()
    page.mouse.move(hb["x"] + 80, hb["y"] + hb["height"] / 2, steps=6); page.mouse.up()
    page.wait_for_timeout(300)
    ok("Dragging a timeline segment lengthens the leg", float(page.locator(".leg-duration input").nth(0).input_value()) > before_dur + 1, page.locator(".leg-duration input").nth(0).input_value())
    # Marker picture for a stop.
    open_stop(page, 1)
    with page.expect_file_chooser() as fc:
        page.locator(".stop").nth(1).locator("text=Use a picture").click()
    fc.value.set_files(files=[{"name": "me.png", "mimeType": "image/png", "buffer": png("#3a7")}])
    page.wait_for_selector(".pin-image", timeout=int(5000 * SLOW))
    ok("Stop gets a marker picture", page.locator(".stop-badge-image").count() == 1)

    page.click("#edit-button")
    box_ = page.locator("#editor-map").bounding_box()
    page.mouse.click(box_["x"] + 140, box_["y"] + box_["height"] - 140)
    ok("Tap on map adds a stop in edit mode", wait_ok(page, "document.querySelectorAll('.stop').length === 4"), str(page.locator(".stop").count()))
    page.click("#edit-button")
    page.wait_for_timeout(1200)
    snap(page, path=f"{OUT}/desktop-route.png")

    page.click("#tab-style")
    ok_step("Style gallery offers ten styles with previews", page.locator(".style-card").count() == 10 and page.locator(".style-card svg").count() == 10)
    page.locator('[data-style="pop"]').click()
    ok_step("Picking a style selects it", page.locator('[data-style="pop"]').get_attribute("aria-checked") == "true")
    ok_all("Style gallery: ten styles with previews, picking one selects it")
    page.locator('input[name="detail"][value="detailed"]').check(force=True)
    page.wait_for_timeout(200)
    page.click("#fine-tune summary")
    ok_step("Detail level switches layers on", page.locator('[data-layer="rail"] .layer-toggle input').is_checked() and page.locator('[data-layer="stationNames"] .layer-toggle input').is_checked())
    page.locator('input[name="detail"][value="minimal"]').check(force=True)
    page.wait_for_timeout(200)
    ok_step("Minimal hides them again", not page.locator('[data-layer="rail"] .layer-toggle input').is_checked() and not page.locator('[data-layer="roadsMajor"] .layer-toggle input').is_checked())
    ok_all("Detail level: switches layers on, Minimal hides them again")
    page.locator('input[name="detail"][value="balanced"]').check(force=True)
    page.wait_for_timeout(200)
    page.locator('[data-layer="streetNames"] .layer-toggle input').check()
    page.locator('[data-layer="streetNames"] .zoom-ruler').evaluate("r => { r.value = 14.5; r.dispatchEvent(new Event('input', { bubbles: true })); }")
    page.locator('[data-layer="rail"] .layer-toggle input').check()
    ok_step("Fine-tuning shows a 'Fine-tuned' mark and the zoom on the ruler", page.locator("#customized").is_visible() and page.locator('[data-layer="streetNames"] .zoom-value').inner_text() == "z14.5")
    zoom_before = page.inner_text("#zoom-readout")
    page.locator('[data-layer="streetNames"] .layer-more').click()
    page.locator('[data-layer="streetNames"]').locator("text=Zoom map here").click()
    page.wait_for_timeout(1300)
    ok_step("'Zoom map here' takes the map to where the layer appears", float(page.inner_text("#zoom-readout").split()[1]) >= 15.5 and "is-hidden-here" not in page.get_attribute('[data-layer="streetNames"]', "class"), f"{zoom_before} -> {page.inner_text('#zoom-readout')}")
    page.click("#fit-button"); page.wait_for_timeout(1200)
    ok_step("Layers not visible at this zoom are dimmed", "is-hidden-here" in page.get_attribute('[data-layer="streetNames"]', "class"))
    ok_all("Fine-tuning: the Fine-tuned mark and ruler, Zoom map here, dimmed layers")
    page.locator('input[name="language"][value="both"]').check(force=True)
    page.once("dialog", lambda d: d.accept("My Pop"))
    page.locator("text=Save as my style").click()
    page.wait_for_timeout(300)
    ok_step("A look can be saved as my own style", page.locator(".style-card", has_text="My Pop").count() == 1 and page.locator('[data-style="saved-0"]').get_attribute("aria-checked") == "true")
    # Export the saved style, delete it, import the file again, and share it as a link.
    with page.expect_download() as dl:
        page.locator('[data-style="saved-0"]').locator("xpath=..").locator(".style-export").click()
    dl.value.save_as(f"{OUT}/style.json")
    exported = json.load(open(f"{OUT}/style.json"))
    ok_step("A saved style exports as a style file", exported["format"] == "waypoint-slop-style" and exported["name"] == "My Pop" and exported["theme"]["layers"]["streetNames"]["minZoom"] == 14.5
       and dl.value.suggested_filename == "my-pop.waypoint-style.json", dl.value.suggested_filename)
    ok_all("Saved styles: save my own, export it as a style file")
    page.locator('[data-style="saved-0"]').locator("xpath=..").locator(".style-delete").click()
    page.locator('[data-style="atlas"]').click()
    with page.expect_file_chooser() as fc:
        page.locator("text=Import style").click()
    fc.value.set_files(f"{OUT}/style.json")
    page.wait_for_selector('.style-card:has-text("My Pop")', timeout=int(5000 * SLOW))
    ok_step("Importing a style file adds and applies it", page.locator('[data-style="saved-0"]').get_attribute("aria-checked") == "true"
       and page.locator('[data-layer="streetNames"] .zoom-value').inner_text() == "z14.5")
    with page.expect_file_chooser() as fc:
        page.locator("text=Import style").click()
    fc.value.set_files(files=[{"name": "x.json", "mimeType": "application/json", "buffer": b'{"format":"waypoint-slop-project","version":3}'}])
    page.wait_for_timeout(300)
    ok_step("A project file is not taken as a style", "not a Waypoint Slop style" in page.inner_text("#status"), page.inner_text("#status"))
    ok_all("Style files: importing adds and applies one, a project file is not a style")
    page.locator("text=Share style").click()
    page.wait_for_function("document.querySelector('#status').textContent.includes('copied')", timeout=int(5000 * SLOW))
    style_link = page.evaluate("navigator.clipboard.readText()")
    other = ctx.new_page(); watch(other)
    other.goto(style_link)
    other.wait_for_selector("#editor-map canvas", state="attached")
    other.click("#tab-style")
    other.wait_for_function("!location.hash", timeout=int(8000 * SLOW))
    other.wait_for_timeout(300)
    ok("A style link adds the style for the receiver", "#style=" not in other.url and other.locator('.style-card:has-text("My Pop")').count() == 1
       and other.locator('[data-style="saved-0"]').get_attribute("aria-checked") == "true", f"{len(style_link)} chars")
    other.close()
    page.wait_for_timeout(800)
    route_pixels = page.locator("#editor-map").screenshot()
    from PIL import Image; import io
    img = Image.open(io.BytesIO(route_pixels)).convert("RGB")
    blue = sum(1 for px in img.getdata() if px[2] > 180 and px[0] < 80 and px[1] < 120)
    ok("Route still drawn after style change", blue > 200, f"{blue} route-colored pixels")
    snap(page, path=f"{OUT}/desktop-style.png")

    page.click("#tab-video")
    page.locator('input[value="9:16"]').check(force=True)
    page.fill('input[data-bind="video.headline"]', "Race to Vienna")
    page.fill('input[data-bind="video.subtitle"]', "Day 2 · Team blue")
    page.select_option('select[data-bind="video.quality"]', "720")
    snap(page, path=f"{OUT}/desktop-video.png")
    page.click("#tab-route")
    page.locator("summary", has_text="Pictures on the map").click()
    with page.expect_file_chooser() as fc:
        page.locator("text=Add a picture to the map").click()
    fc.value.set_files(files=[{"name": "castle.png", "mimeType": "image/png", "buffer": png("#c84")}])
    page.wait_for_selector(".map-picture", timeout=int(5000 * SLOW))
    page.locator(".picture input").first.fill("Castle"); page.locator(".picture input").first.blur()
    ok("Picture placed on the map", page.locator(".map-picture").count() == 1 and page.locator(".picture").count() == 1)

    # Short legs, opening and ending, so the export test is quick.
    set_bound(page, "video.intro", 1); set_bound(page, "video.outro", 1); set_bound(page, "video.endHold", 0)
    page.click("#tab-route")
    for i in range(page.locator(".leg").count()):
        open_leg(page, i)
        page.locator(".leg-duration input").first.fill("1"); page.locator(".leg-duration input").first.blur()

    open_preview(page)
    stage = page.evaluate("(() => { const s = document.querySelector('#stage'); return [s.style.width, s.style.height]; })()")
    ok_step("Preview opens in 9:16", stage == ["540px", "960px"], str(stage))
    page.click("#play-button") if page.get_attribute("#play-button", "aria-label") == "Play" else None
    v1_ = int(page.input_value("#scrubber")); page.wait_for_timeout(700); v2_ = int(page.input_value("#scrubber"))
    ok_step("Preview plays", v2_ > v1_, f"{v1_} -> {v2_}")
    ok_all("Preview: opens in 9:16 and plays")
    stage_idle(page, lambda: page.locator("#scrubber").fill("450"))
    snap(page, path=f"{OUT}/desktop-preview.png")

    with page.expect_download(timeout=int(30000 * SLOW)) as dl:
        page.click("#still-button")
    dl.value.save_as(f"{OUT}/still.png")
    w, h = map(int, subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", f"{OUT}/still.png"], capture_output=True, text=True).stdout.strip().split(","))
    ok("Still image at export size", (w, h) == (720, 1280), f"{w}x{h}")

    started = time.time()
    with page.expect_download(timeout=export_timeout(6)) as dl:
        page.click("#export-button")
    dl.value.save_as(f"{OUT}/video.mp4")
    codec, vw, vh, dur, frames = ffprobe(f"{OUT}/video.mp4")
    expected = 1 + 1 + 1 + 1 + 1 + 1  # three 1 s legs, 1 s pause on leg 1, 1 s opening, 1 s ending
    ok_step("MP4 export: H.264, 720x1280", (codec, vw, vh) == ("h264", 720, 1280), f"{codec} {vw}x{vh}")
    ok_step("MP4 export: full length, no dropped frames", abs(dur - expected) < 0.2 and frames == expected * 30, f"{dur:.2f}s, {frames} frames, rendered in {time.time() - started:.0f}s")
    ok_step("Status after export", "Done" in page.inner_text("#export-status"), page.inner_text("#export-status"))
    ok_all("MP4 export: H.264 at 720x1280, full length with no dropped frames, Done")

    page.click("#close-player")
    with page.expect_download() as dl:
        page.click("#menu summary"); page.click("#save-project")
    dl.value.save_as(f"{OUT}/project.json")
    saved = json.load(open(f"{OUT}/project.json"))
    ok_step("Project saves as version 3 with pictures and names", saved["version"] == 3 and len(saved["stops"]) == 4 and saved["teams"][0]["legs"][1]["mode"] == "rail"
       and len(saved["pictures"]) == 1 and saved["pictures"][0]["label"] == "Castle" and saved["theme"]["layers"]["streetNames"]["show"] and saved["theme"]["layers"]["streetNames"]["minZoom"] == 14.5 and saved["theme"]["labels"]["language"] == "both"
       and sum(1 for x in saved["stops"] if x["image"]) == 1)
    page.set_input_files("#project-file", f"{OUT}/project.json")
    page.wait_for_function("document.querySelectorAll('.stop').length === 4", timeout=int(5000 * SLOW))
    ok_step("Saved project opens again", page.locator('input[data-bind="video.headline"]').input_value() == "Race to Vienna")
    ok_all("Project file: saved as version 3 with pictures and names, opens again")
    ctx.close()

def suite_teams(browser):
    """Request batching, share links, teams (split, ride along, meet, delete), autosave, dark mode."""
    ctx, page = new_page(browser, **DESKTOP)
    add(page, "berlin", 1); add(page, "prague", 2)
    route_ready(page)
    saved = save_project(page, "teams-base.json")
    # Batching: a fresh 4-leg road trip is one request, not four.
    trip = json.loads(json.dumps(saved))
    trip["pictures"] = []
    trip["stops"] = [dict(trip["stops"][0], id=f"s{i}", name=f"S{i}", lat=50 + i * 0.3, lng=8 + i * 0.4, showMarker=True, image=None) for i in range(5)]
    trip["teams"] = [dict(trip["teams"][0], stopIds=[f"s{i}" for i in range(5)], legs=[dict(trip["teams"][0]["legs"][0], mode="road", track=None) for _ in range(4)])]
    before = len(requests)
    page.set_input_files("#project-file", {"name": "trip.json", "mimeType": "application/json", "buffer": json.dumps(trip).encode()})
    route_ready(page)
    new = [u for u in requests[before:] if "/route/v1/" in u]
    ok("Neighbouring road legs are routed with one request", len(new) == 1 and new[0].count(";") == 4 and page.locator("#itinerary .hint-warn").count() == 0, f"{len(new)} requests")

    page.click("#share-project")
    page.wait_for_function("document.querySelector('#status').textContent.includes('Link copied')", timeout=int(5000 * SLOW))
    link = page.evaluate("navigator.clipboard.readText()")
    other = ctx.new_page(); watch(other)
    other.goto(link)
    other.wait_for_function("document.querySelectorAll('.stop').length === 5", timeout=int(8000 * SLOW))
    ok("Share link opens the same trip", "#trip=" not in other.url and other.locator(".stop-name").nth(4).input_value() == "S4", f"{len(link)} chars")
    other.close()

    # Teams: switch on, add one that starts together, give it its own stop.
    page.click("#menu summary")
    page.locator("#teams-switch").check()
    page.keyboard.press("Escape")
    ok_step("Teams switch shows the team row", page.locator(".team-chip").count() == 2, page.inner_text("#teams")[:60])
    page.locator(".team-add").click()
    ok_step("＋ Team adds a team that starts at the same stop", page.locator(".team-chip:not(.team-add)").count() == 2 and page.locator(".stop").count() == 1 and "Shared with" in page.inner_text(".stop"))
    ok_all("Teams: the switch shows the team row, ＋ Team starts at the same stop")
    before = len(requests)
    add(page, "vienna", 2)
    page.wait_for_timeout(400)
    route_ready(page)
    ok_step("Second team routes its own leg", page.locator(".timeline-row").count() == 2 and page.locator(".leg").count() == 1, f"{page.locator('.timeline-row').count()} timeline rows")
    page.locator(".team-add").click(); page.locator(".team-add").click()
    ok_step("Number of teams is dynamic", page.locator(".team-chip:not(.team-add)").count() == 4)
    ok_all("Teams: a second team routes its own leg, the number of teams is dynamic")
    page.locator(".team-chip", has_text="Team Red").click()
    open_leg(page, 0)
    if not page.locator(".leg").first.locator(".leg-more").evaluate("d => d.open"):
        page.locator(".leg").first.locator(".leg-more > summary").click()
    sel = page.locator(".leg").first.locator("select", has=page.locator('option[value="combine"]'))
    sel.select_option("combine")
    page.wait_for_timeout(700)
    page.click("#menu summary"); page.click("#save-project") if False else page.keyboard.press("Escape")
    ok("Each leg can choose how teams' markers meet", sel.input_value() == "combine" and page.locator("#overlap-field").count() == 1)
    page.locator(".team-chip", has_text="Team Purple").click()
    names = [t.strip() for t in page.locator(".team-chip:not(.team-add)").all_inner_texts()]
    ok("New teams get color names", names[:4] == ["Team Red", "Team Blue", "Team Green", "Team Purple"], str(names))
    # Ride along: Team Purple starts at S0 (shared with Team Red) and rides with it to S2.
    page.locator(".join select").select_option(label="Ride with Team Red to S2")
    page.locator(".join button").click()
    page.wait_for_timeout(500)
    ok("Ride with another team copies its stops and legs", page.locator(".stop").count() == 3 and page.locator(".timeline-row.is-active .segment.is-together").count() == 2,
       f"{page.locator('.stop').count()} stops, {page.locator('.timeline-row.is-active .segment.is-together').count()} together")
    # Editing a shared stretch keeps it one line: Team Red's first leg follows.
    set_mode(page, 0, "Walk")
    page.wait_for_timeout(400)
    page.locator(".team-chip", has_text="Team Red").click()
    ok("Changing a shared leg changes it for every team on it", leg_mode(page, 0) == "Walk")
    set_mode(page, 0, "Road")
    page.wait_for_timeout(400)
    # Meet: Team Blue (S0 → Vienna) meets Team Red at S4 afterwards.
    page.locator(".team-chip", has_text="Team Blue").click()
    page.locator(".join select").select_option(label="Meet Team Red at S4")
    page.locator(".join button").click()
    page.wait_for_timeout(500)
    ok("Meet another team at its stop", page.locator(".stop").count() == 3 and "Shared with Team Red" in page.locator(".stop").nth(2).inner_text()
       and page.locator(".timeline-row.is-active .segment.meets").count() >= 1)
    route_ready(page)
    page.locator(".team-chip", has_text="Team Purple").click()
    # New teams open their settings; open them only if they were closed since.
    if not page.evaluate("document.getElementById('team-settings').open"): page.locator(".team-more summary").click()
    page.locator(".team-more button", has_text="Delete").click()
    ok_step("A team can be deleted", page.locator(".team-chip:not(.team-add)").count() == 3)
    page.click("#undo-button"); page.wait_for_timeout(300)
    ok_step("Undo brings the team back", page.locator(".team-chip:not(.team-add)").count() == 4)
    ok_all("Teams: a team can be deleted, Undo brings it back")
    page.click("#tab-video")
    ok_step("Camera can follow one team or all", page.locator("#follow-field").is_visible() and page.locator("#follow-select option").count() == 5)
    page.click("#tab-route")
    open_preview(page)
    ok_step("Preview has a follow switch for teams", page.locator("#player-follow").is_visible() and page.locator("#player-follow option").count() == 5)
    ok_all("Teams: the camera follows one team or all, from the preview too")
    stage_idle(page, lambda: page.locator("#scrubber").fill("700"))
    snap(page, path=f"{OUT}/desktop-teams-preview.png")
    page.locator("#player-follow").select_option(label="Follow: Team Blue"); page.wait_for_timeout(1500)
    snap(page, path=f"{OUT}/desktop-teams-follow.png")
    page.locator("#player-follow").select_option(value="all")
    with page.expect_download(timeout=int(30000 * SLOW)) as dl:
        page.click("#still-button")
    dl.value.save_as(f"{OUT}/teams-still.png")
    ok("Still image with several teams", os.path.getsize(f"{OUT}/teams-still.png") > 10000)
    page.click("#close-player")

    # Autosave: a reload keeps the trip.
    page.reload(); page.wait_for_selector("#editor-map canvas", state="attached"); page.wait_for_timeout(800)
    ok("Trip is restored after a reload", page.locator(".team-chip:not(.team-add)").count() == 4 and page.locator(".stop").count() >= 1, page.inner_text("#status"))
    page.click("#menu summary"); page.click("#new-project")
    page.wait_for_timeout(300)

    # Dark appearance.
    page.click("#menu summary")
    page.locator('input[name="appearance"][value="dark"]').check(force=True)
    page.keyboard.press("Escape")
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    ok("Dark appearance", page.evaluate("document.documentElement.dataset.theme") == "dark" and bg == "rgb(23, 22, 20)", bg)
    page.click("text=Or start from the team race demo")
    route_ready(page)
    page.wait_for_timeout(1200)
    snap(page, path=f"{OUT}/desktop-dark-example.png")
    page.click("#menu summary")
    page.locator('input[name="appearance"][value="light"]').check(force=True)
    page.keyboard.press("Escape")

    ctx.close()

def suite_clock(browser):
    """Trip clock: estimates, waits, conflicts, leaving together, clock video export."""
    ctx, page = new_page(browser, **DESKTOP)
    teams_on(page)
    page.click("text=Or start from the team race demo")
    route_ready(page)
    page.click("#tab-video")
    page.locator("#timing-section summary").click()
    page.locator('input[name="timing"][value="clock"]').check(force=True)
    page.wait_for_timeout(300)
    ok("Trip clock settings appear", page.locator("#clock-settings").is_visible())
    page.click("#tab-route")
    chips = page.locator(".leg-time")
    ok("Legs show estimated times", chips.count() == 3 and chips.first.inner_text().startswith("~09:00 → ~"), chips.first.inner_text() if chips.count() else "none")
    # Team Blue starts 45 min later, then leaves Prague together with nobody; Team Red waits 30 min in Salzburg.
    open_leg(page, 1)
    page.locator(".clock-fields input[type=time]").first.fill("10:00")
    page.locator(".clock-fields input[type=time]").first.blur()
    page.wait_for_timeout(400)
    ok_step("Leaving before arriving is flagged", page.locator(".leg-time").nth(1).inner_text().startswith("⚠"), page.locator(".leg-time").nth(1).inner_text())
    ok_step("The trip check lists it", page.locator("#trip-check.is-warn").is_visible())
    ok_all("Trip clock: leaving before arriving is flagged, also in the trip check")
    page.locator(".clock-fields input[type=time]").first.fill("14:00")
    page.locator(".clock-fields input[type=time]").first.blur()
    page.wait_for_timeout(400)
    ok("A later departure means waiting", page.locator(".leg-time").nth(1).inner_text().startswith("14:00") and page.locator(".timeline-row.is-active .segment-wait").count() == 1,
       page.locator(".leg-time").nth(1).inner_text())
    page.locator(".team-chip", has_text="Team Blue").click()
    open_leg(page, 0)
    page.locator(".clock-fields button", has_text="Leave with Team Red").click()
    page.wait_for_timeout(300)
    ok("Leave together copies the other team's departure", page.locator(".leg-time").first.inner_text().startswith("09:00"), page.locator(".leg-time").first.inner_text())
    page.locator(".clock-fields input[type=time]").first.fill("09:45")
    page.locator(".clock-fields input[type=time]").first.blur()
    page.wait_for_timeout(300)
    ok("Timeline uses one clock axis", page.locator(".timeline-clock").count() == 2 and "09:45" in page.locator(".timeline-row.is-active .timeline-total").inner_text(),
       page.locator(".timeline-row.is-active .timeline-total").inner_text())
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("20"))
    snap(page, path=f"{OUT}/clock-start.png")
    stage_idle(page, lambda: page.locator("#scrubber").fill("450"))
    snap(page, path=f"{OUT}/clock-mid.png")
    dur_text = page.inner_text("#time")
    page.click("#close-player")
    ok("Clock-mode video length follows the scale", dur_text.split("/")[1].strip() not in ("0:15", "0:00"), dur_text)
    # Short export to check the whole clock pipeline.
    page.click("#tab-video")
    page.locator('input[data-bind="timing.scale"]').fill("1"); page.locator('input[data-bind="timing.scale"]').blur()
    set_bound(page, "video.intro", 0); set_bound(page, "video.outro", 0)
    page.locator('input[data-bind="timing.skipQuiet"]').check(force=True)
    page.select_option('select[data-bind="video.quality"]', "720")
    open_preview(page)
    clock_total = page.evaluate("() => { const [a, b] = document.querySelector('#time').textContent.split(' / ')[1].split(':'); return Number(a) * 60 + Number(b); }")
    scrub_to(page, round(1000 * 2 / clock_total)); page.locator("#player").press("i")
    scrub_to(page, round(1000 * 4 / clock_total)); page.locator("#player").press("o")
    with page.expect_download(timeout=export_timeout(2)) as dl:
        page.click("#export-button")
    dl.value.save_as(f"{OUT}/clock.mp4")
    codec, vw, vh, dur, frames = ffprobe(f"{OUT}/clock.mp4")
    ok("Trip clock video exports (a 2 s stretch of it)", codec == "h264" and clock_total > 6 and abs(dur - 2) < 0.2, f"{codec} {vw}x{vh} {dur:.1f}s {frames} frames of {clock_total} s")
    page.click("#clear-range")
    page.click("#close-player")
    page.locator('input[name="timing"][value="seconds"]').check(force=True)
    page.wait_for_timeout(300)

    ctx.close()

def suite_solo(browser):
    """Solo demo: opening, ending, arrival photo, export in parts, pace, credits, GPX, old and invalid files, globe."""
    ctx, page = new_page(browser, **DESKTOP)
    page.click("#menu summary"); page.click("#new-project"); page.wait_for_timeout(300)
    page.click("#tab-route")
    page.click("text=Start from the demo")
    route_ready(page)
    page.wait_for_timeout(500)
    ok("Solo example: one traveller, five stops, auto pace", page.locator(".stop").count() == 5 and page.locator(".team-chip:not(.team-add)").count() <= 1
       and leg_auto(page, 0))
    page.click("#menu summary"); page.locator("#photos-switch").check(); page.keyboard.press("Escape")
    open_stop(page, 1)
    with page.expect_file_chooser() as fc:
        page.locator(".stop").nth(1).get_by_role("button", name="Add photos").click()
    fc.value.set_files(files=[{"name": "berlin.png", "mimeType": "image/png", "buffer": png("#d5a")}])
    page.wait_for_selector(".photo-thumb", timeout=int(5000 * SLOW))
    ok("Arrival photo added to a stop", page.locator(".photo-thumb").count() == 1)
    leg0 = leg_secs(page, 0)
    legs_total = sum(leg_secs(page, i) for i in range(4))
    open_preview(page)
    total = 2 + legs_total + 3
    shown = page.inner_text("#time").split("/")[1].strip()
    ok("Video includes opening and ending", shown == f"{int(total // 60)}:{round(total % 60):02d}", f"{shown} vs {total}")
    stage_idle(page, lambda: page.locator("#scrubber").fill(str(int(1000 * 0.3 / total))))
    snap(page, path=f"{OUT}/solo-intro.png")
    page.locator("#scrubber").fill(str(int(1000 * (2 + leg0 + 0.8) / total))); page.wait_for_timeout(1500)
    snap(page, path=f"{OUT}/solo-photo.png")
    stage_idle(page, lambda: page.locator("#scrubber").fill("995"))
    snap(page, path=f"{OUT}/solo-end.png")
    ok("No share button without phone sharing", page.locator("#share-video").is_hidden())
    # ---- Export in parts ----
    page.evaluate("(() => { const s = document.querySelector('select[data-bind=\"video.quality\"]'); s.value = '720'; s.dispatchEvent(new Event('change', { bubbles: true })); })()")
    set_bound(page, "timing.paceFactor", 0.5); page.wait_for_timeout(300)  # shorter legs: shorter parts to export
    page.click("#parts-button"); page.wait_for_timeout(200)
    page.locator("#parts-panel .stepper-input").fill("10"); page.locator("#parts-panel .stepper-input").blur()
    page.locator("#parts-panel button", has_text="Split automatically").click(); page.wait_for_timeout(400)
    lengths = [r.split("\n")[2] for r in page.locator(".part-row").all_inner_texts()]
    ok_step("Parts: split automatically at stops, none too long", len(lengths) >= 3 and all(l <= "0:10" for l in lengths), str(lengths))
    with page.expect_download(timeout=export_timeout(11)) as dl:
        page.locator(".part-row").first.locator("button", has_text="Export").click()
    dl.value.save_as(f"{OUT}/part1.mp4")
    codec, w, h, secs, frames = ffprobe(f"{OUT}/part1.mp4")
    expected = int(lengths[0].split(":")[0]) * 60 + int(lengths[0].split(":")[1])
    ok_step("Parts: one part exports as its own short MP4", "part-1-of-" in dl.value.suggested_filename and abs(secs - expected - 1) < 1.2, f"{dl.value.suggested_filename} {secs:.1f}s vs {expected}s")
    ok_all("Parts: split at stops, none too long, one part exports as its own MP4")
    page.wait_for_function("document.querySelector('#export-status').textContent.startsWith('Done')", timeout=int(10000 * SLOW))
    page.select_option("#part-select", "1"); page.wait_for_timeout(300)
    ok_step("Parts: a part can be previewed on its own", page.inner_text("#time").endswith(lengths[1]) and "Export part 2" in page.inner_text("#export-button"), page.inner_text("#time"))
    stage_idle(page, lambda: page.locator("#scrubber").fill("60"))
    snap(page, path=f"{OUT}/part-label.png")
    page.click("#parts-button"); page.locator("#parts-panel button", has_text="One video again").click(); page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    ok_step("Parts: back to one video", page.locator("#part-select").is_hidden() and page.inner_text("#export-button") == "Export MP4")
    ok_all("Parts: one previews on its own, back to one video")
    page.click("#close-player")
    set_bound(page, "timing.paceFactor", 1); page.wait_for_timeout(300)
    page.click("#tab-video")
    page.locator('input[name="pace"][value="even"]').check(force=True)
    page.wait_for_timeout(300)
    page.click("#tab-route")
    ok("Even pace gives every auto leg the same time", len(set(leg_secs(page, i) for i in range(4))) == 1)
    page.click("#menu summary"); page.locator("#photos-switch").uncheck(); page.keyboard.press("Escape")


    page.set_input_files("#gpx-trip", {"name": "hike.gpx", "mimeType": "application/gpx+xml", "buffer": GPX.encode()})
    page.wait_for_function("document.querySelectorAll('.stop').length === 7", timeout=int(5000 * SLOW))
    ok("GPX trip appends stops and a GPX leg", page.locator(".leg-mode").last.inner_text() == "GPX")


    v1 = {"format": "waypoint-slop-project", "version": 1,
          "stops": [{"id": "a", "name": "Paris", "lat": 48.857, "lng": 2.352, "icon": "🚆", "label": "", "color": "#a9ecce"},
                    {"id": "b", "name": "Berlin", "lat": 52.52, "lng": 13.405, "icon": "🚆", "label": "Night train", "color": "#a9ecce"}],
          "newStop": {"icon": "🚆", "label": ""}, "routeMode": "rail", "importedTrack": None,
          "segments": [{"from": "a", "to": "b", "settings": {"mode": "follow", "place": "", "lat": None, "lng": None, "duration": 9, "defaultDuration": False, "zoom": 5, "easing": "linear", "freezeMode": "hold", "freezeDuration": 3, "color": "#123456", "lineStyle": "dashed", "weight": 6}}],
          "video": {"resolution": "1920x1080", "duration": 15, "mapView": "3d", "showExportHeadline": True, "exportHeadline": "Old project", "followStopMarkers": False, "showFollowMarker": True, "followMarkerIcon": "✦", "followMarkerColor": "#ffc38f", "followMarkerSize": 38, "terrain": False}}
    page.set_input_files("#project-file", {"name": "old.json", "mimeType": "application/json", "buffer": json.dumps(v1).encode()})
    page.wait_for_function("document.querySelectorAll('.stop').length === 2", timeout=int(5000 * SLOW))
    page.wait_for_timeout(500)
    leg = page.evaluate("JSON.parse(JSON.stringify(window.__project ?? null))")
    ok("Version 1 project opens (mode, timing, style kept)",
       leg_mode(page, 0) == "Rail"
       and leg_secs(page, 0) == 9
       and page.locator('input[value="globe"]').is_checked()
       and page.locator('input[data-bind="video.headline"]').input_value() == "Old project")
    page.set_input_files("#project-file", {"name": "bad.json", "mimeType": "application/json", "buffer": b'{"format":"other"}'})
    page.wait_for_timeout(400)
    ok("Invalid project is rejected", "not a valid" in page.inner_text("#status"), page.inner_text("#status"))
    page.wait_for_timeout(1500)
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("300"))
    snap(page, path=f"{OUT}/desktop-globe.png")
    page.click("#close-player")
    ctx.close()

def suite_view3d(browser):
    """3D: tilted and free views, angles in the video, turning with the route, per-leg angles."""
    tctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    tctx.route("**/*", route)
    page = tctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.locator("text=Start from the demo").click(); route_ready(page)
    page.click("#tab-style")
    section = page.locator("details.view3d")
    ok("3D: an extra, closed, showing 2D", not section.evaluate("d => d.open") and "2D" in section.locator("summary").inner_text())
    ok_step("3D: the editor map is flat in 2D", page.inner_text("#zoom-readout").count("·") == 0, page.inner_text("#zoom-readout"))
    section.locator("summary").click()
    page.locator('input[name="view3d"][value="tilt"]').check(force=True)
    # The map eases to the angle (0.7 s); without a GPU a frame can take longer than that, so wait for the readout.
    readout = "document.querySelector('#zoom-readout').textContent"
    wait_ok(page, f"{readout}.includes('tilt 45°') && !{readout}.includes('turn')", 5000)
    ok_step("3D: Tilted leans the editor map back", "tilt 45°" in page.inner_text("#zoom-readout") and "turn" not in page.inner_text("#zoom-readout"), page.inner_text("#zoom-readout"))
    ok_all("3D: the editor map is flat in 2D and leans back when Tilted")
    ok_step("3D: Tilted shows no tilt or turn sliders", page.locator('input[data-bind="video.view3d.pitch"]').is_hidden() and page.locator('input[data-bind="video.view3d.terrain"]').is_visible())
    page.locator('input[name="view3d"][value="free"]').check(force=True)
    wait_ok(page, f"{readout}.includes('tilt 50°')", 5000)
    page.locator('input[data-bind="video.view3d.bearing"]').fill("30")
    wait_ok(page, f"{readout}.includes('turn 30°') && {readout}.includes('tilt 50°')", 5000)
    ok_step("3D: Free 3D turns the editor map with the slider", "turn 30°" in page.inner_text("#zoom-readout") and "tilt 50°" in page.inner_text("#zoom-readout"), page.inner_text("#zoom-readout"))
    ok_all("3D: Tilted has no sliders, Free 3D turns the map with them")
    ok("3D: the page itself doesn't scroll", page.evaluate("document.documentElement.scrollHeight <= innerHeight"))
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("0"))
    opening = page.inner_text("#camera-zoom")
    stage_idle(page, lambda: page.locator("#scrubber").fill("400"))
    leg = page.inner_text("#camera-zoom")
    ok("3D: the video uses the angle; the opening tilts less", "tilt 40°" in opening and "tilt 50°" in leg and "turn 30°" in leg, f"{opening} | {leg}")
    with page.expect_download(timeout=int(20000 * SLOW)) as dl:
        page.click("#still-button")
    dl.value.save_as(f"{OUT}/3d-still.png")
    from PIL import Image as _Im
    still = _Im.open(f"{OUT}/3d-still.png")
    ok("3D: a still image with terrain finishes loading", still.size == (1920, 1080) and "Image saved" in page.inner_text("#export-status"), str(still.size))
    page.click("#close-player")
    # Turn with the route: the camera faces the way the marker travels (Amsterdam → Berlin: east).
    page.locator('input[name="view3d-turn"][value="route"]').check(force=True); page.wait_for_timeout(300)
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("150"))
    east = page.inner_text("#camera-zoom")
    page.click("#close-player")
    turned = int(east.split("turn ")[1].rstrip("°")) if "turn " in east else 0
    ok("3D: 'turn with the route' faces the direction of travel", 60 <= turned <= 120, east)
    # Close in, the chase view turns with the road's general direction, not with every bend
    # (the zigzag test routes swung it back and forth).
    set_bound(page, "video.camera.zoom", "12"); page.wait_for_timeout(300)
    open_preview(page)
    turns = page.evaluate("""() => {
      const scrubber = document.querySelector('#scrubber'); const out = [];
      for (let v = 100; v <= 220; v += 1) {
        scrubber.value = String(v); scrubber.dispatchEvent(new Event('input'));
        const m = document.querySelector('#camera-zoom').textContent.match(/turn (-?\\d+)°/);
        out.push(m ? Number(m[1]) : 0);
      }
      return out;
    }""")
    page.click("#close-player")
    steps = [((b - a + 540) % 360) - 180 for a, b in zip(turns, turns[1:])]
    swings = sum(1 for a, b in zip(steps, steps[1:]) if a * b < 0 and abs(a) >= 1 and abs(b) >= 1)
    ok("3D: a close chase view turns steadily", max(abs(v) for v in steps) <= 3 and swings == 0, f"max {max(abs(v) for v in steps)}° per step, {swings} swings")
    set_bound(page, "video.camera.zoom", "6"); page.wait_for_timeout(300)
    page.locator('input[name="view3d-turn"][value="fixed"]').check(force=True); page.wait_for_timeout(300)
    # A leg's own angle: shown on the map while the leg is open, edited by tilting the map.
    page.click("#tab-route")
    open_leg(page, 1).locator(".leg-more > summary").click()
    page.locator('select[aria-label="Camera angle of this leg"]').select_option("own"); page.wait_for_timeout(300)
    tilt = page.locator('input[aria-label="Tilt of this leg"]')
    tilt.fill("20"); tilt.blur()
    # Wait until the map has eased to the leg's tilt: turning it earlier would save the half-way tilt into the leg.
    wait_ok(page, "document.querySelector('#zoom-readout').textContent.includes('tilt 20°')")
    ok_step("3D: a leg's own angle shows on the map while it's open", "tilt 20°" in page.inner_text("#zoom-readout"), page.inner_text("#zoom-readout"))
    page.focus("#editor-map canvas"); page.wait_for_timeout(200)
    page.keyboard.press("Shift+ArrowLeft")
    # The map eases round and saves the leg's turn when it stops; without a GPU that can take a few seconds.
    wait_ok(page, "(() => { const i = document.querySelector('input[aria-label=\"Turn of this leg\"]'); return i && i.value !== '30'; })()")
    leg_turn = page.locator('input[aria-label="Turn of this leg"]').input_value() if page.locator('input[aria-label="Turn of this leg"]').count() else "?"
    video_turn = page.locator('input[data-bind="video.view3d.bearing"]').input_value()
    ok_step("3D: turning the map while the leg is open changes the leg, not the video", leg_turn not in ("30", "?") and video_turn == "30", f"leg {leg_turn}, video {video_turn}")
    page.keyboard.press("Escape")
    wait_ok(page, "document.querySelector('#zoom-readout').textContent.includes('tilt 50°') && document.querySelector('#zoom-readout').textContent.includes('turn 30°')")
    ok_step("3D: closing the leg brings back the video's angle", "tilt 50°" in page.inner_text("#zoom-readout") and "turn 30°" in page.inner_text("#zoom-readout"), page.inner_text("#zoom-readout"))
    ok_all("3D: a leg's own angle shows while it's open, turning changes the leg, closing brings the video's back")
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("400"))
    ok("3D: the video uses the leg's own angle on that leg", "tilt 20°" in page.inner_text("#camera-zoom"), page.inner_text("#camera-zoom"))
    page.click("#close-player")

    # Heights on terrain: the camera glides over ridges instead of jumping with the ground under it.
    def heights(page, choice):
        set_bound(page, "video.camera.zoom", "11")
        page.locator(f'input[name="view3d-smoothing"][value="{choice}"]').check(force=True); page.wait_for_timeout(300)
        open_preview(page)
        rows = []
        for v in range(300, 341, 2):
            stage_idle(page, lambda: scrub_to(page, v), 20000)  # terrain: slow frames
            page.wait_for_timeout(120)
            st = page.locator("#stage")
            rows.append((float(st.get_attribute("data-elevation") or 0), float(st.get_attribute("data-clearance") or 0), st.get_attribute("data-moved")))
        page.click("#close-player"); page.wait_for_timeout(300)
        return rows
    page.click("#tab-style")
    ok("3D heights: Smooth is the default camera height on terrain", page.locator('input[name="view3d-smoothing"][value="2"]').is_checked())
    ground = heights(page, "0")
    smooth = heights(page, "2")
    jump = lambda rows: max(abs(b[0] - a[0]) for a, b in zip(rows, rows[1:]))
    ok_step("3D heights: the smoothed camera height doesn't jump over ridges", jump(smooth) < 0.4 * jump(ground), f"largest step {jump(smooth):.0f} m smoothed, {jump(ground):.0f} m on the ground")
    ok_step("3D heights: the camera stays above the terrain and the map never has to move it", min(r[1] for r in smooth) > 0 and all(r[2] == "false" for r in smooth), str(smooth[:4]))
    ok_all("3D heights: the smoothed camera doesn't jump over ridges and stays above the terrain")
    set_bound(page, "video.camera.zoom", "6"); page.wait_for_timeout(300)

    # Flights fly in an arc in 3D: the plane is drawn above its place on the map.
    trip = save_project(page, "3d-flight.json")
    trip["teams"][0]["legs"][0].update(mode="flight", track=None)
    trip["video"]["view3d"].update(mode="tilt", terrain=False, arc=0.15)
    def plane_lift(data):
        load_project(page, data)
        open_preview(page)
        total = float(page.evaluate("() => { const [a, b] = document.querySelector('#time').textContent.split(' / ')[1].split(':'); return Number(a) * 60 + Number(b); }"))
        leg = data["teams"][0]["legs"][0]
        mid = data["video"]["intro"] + leg["duration"] / 2
        stage_idle(page, lambda: scrub_to(page, round(mid / total * 1000)), 20000)
        page.wait_for_timeout(300)
        lift = float(page.locator("#stage").get_attribute("data-marker-lift") or 0)
        marker = page.locator("#stage").get_attribute("data-marker")
        snap(page.locator("#stage"), path=f"{OUT}/3d-flight-{data['video']['view3d']['arc']}.png")
        page.click("#close-player"); page.wait_for_timeout(300)
        return lift, marker
    high, marker = plane_lift(trip)
    trip["video"]["view3d"]["arc"] = 0
    flat, _ = plane_lift(trip)
    x, y = (float(v) for v in marker.split(","))
    ok_step("3D: a plane flies in an arc above the map", high > 40 and abs(flat) < 2, f"{high:.0f} px above its place with an arc, {flat:.0f} px without")
    ok_step("3D: the camera rises with the plane, so it stays in the frame", 0 < x < 960 and 0 < y < 540, marker)
    ok_all("3D: a plane flies in an arc and the camera rises with it")
    page.click("#tab-style")
    page.locator('input[name="view3d"][value="2d"]').check(force=True); page.wait_for_timeout(1200)
    ok("3D: back to 2D makes the map flat and north up again", page.inner_text("#zoom-readout").count("·") == 0, page.inner_text("#zoom-readout"))
    tctx.close()

def suite_fixes(browser):
    """Auto pace marks, label languages, camera steps, parts without overviews."""
    rctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    rctx.route("**/*", route)
    page = rctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.locator("text=Start from the demo").click(); route_ready(page)
    leg0 = open_leg(page, 0)
    leg0.locator(".leg-duration .stepper-button").last.click(); page.wait_for_timeout(200)
    ok_step("Fixes: ↺ (back to automatic) shows right after changing a leg's seconds", leg0.locator(".stepper-reset").count() == 1)
    page.click("#tab-video")
    f = page.locator('input[data-bind="timing.paceFactor"]'); f.fill("2"); f.blur(); page.wait_for_timeout(500)
    labels = page.locator("#timeline .segment-label").all_inner_texts()
    hand = [page.locator("#timeline .segment-label").nth(i).locator("[data-kind=edit]").count() for i in range(2)]
    ok_step("Fixes: the timeline marks legs that keep their seconds (edit icon)", hand == [1, 0], str(labels) + str(hand))
    ok_all("Fixes: ↺ shows right after changing a leg's seconds, the timeline marks kept seconds")
    f.fill("1"); f.blur(); page.wait_for_timeout(300)
    page.click("#tab-route")
    # Map labels in another language.
    page.click("#tab-style")
    page.select_option('select[data-bind="theme.labels.lang"]', "de"); page.wait_for_timeout(300)
    ok("Fixes: place names can be translated to another language", page.locator('input[name="language"][value="english"] + span').inner_text() == "German")
    page.click("#tab-route")
    # Camera steps: an area after arriving, and the zoom changing along a leg.
    open_leg(page, 0)
    more = page.locator(".leg").nth(0).locator(".leg-more")
    if not more.evaluate("d => d.open"): more.locator(":scope > summary").click()
    page.locator('.leg.is-open select[aria-label="Camera after arriving"]').select_option("area")
    page.locator('.leg.is-open input[aria-label="Area to show"]').fill("mallorca")
    page.locator('.leg.is-open .shot-field button', has_text="Set").click()
    page.wait_for_function("document.querySelector('.leg [data-leg-flag=\"0\"]')?.textContent.includes('Mallorca')", timeout=int(8000 * SLOW))
    step_pill = page.locator(".leg").nth(0).locator(".leg-pill-step")
    ok("Fixes: a camera shot after arriving shows in the leg row, with a pause added", "Mallorca" in step_pill.inner_text() and step_pill.locator("svg.icon").count() == 1 and "📷" not in page.locator(".leg").nth(0).locator(".leg-flag").inner_text() and "pause 3 s" in (page.locator("#timeline .segment").first.get_attribute("title") or "").replace("\u00a0", " "))
    open_leg(page, 1)
    more = page.locator(".leg").nth(1).locator(".leg-more")
    if not more.evaluate("d => d.open"): more.locator(":scope > summary").click()
    page.locator(".leg.is-open .zoom-change input[type=checkbox]").check(); page.wait_for_timeout(200)
    ok("Fixes: the zoom can change along a leg", page.locator(".leg.is-open .zoom-end").is_visible())
    open_preview(page)
    total = page.inner_text("#time").split("/")[1].strip()
    secs = lambda s: int(s.split(":")[0]) * 60 + int(s.split(":")[1])
    zooms = []
    for v in (2 + 8.5 + 1.5,):  # in the pause after leg 1 (Mallorca shot)
        page.locator("#scrubber").fill(str(int(1000 * v / secs(total)))); page.wait_for_timeout(500)
        zooms.append(page.inner_text("#camera-zoom"))
    ok("Fixes: during the pause the camera shows the area", "Zoom 9" in zooms[0] or "Zoom 8" in zooms[0] or "Zoom 7" in zooms[0], str(zooms))
    page.click("#close-player")
    # Parts without their own opening and ending.
    open_preview(page)
    page.click("#parts-button"); page.wait_for_timeout(200)
    page.locator("#parts-panel .stepper-input").fill("15"); page.locator("#parts-panel .stepper-input").blur()
    page.locator("#parts-panel button", has_text="Split automatically").click(); page.wait_for_timeout(300)
    with_overview = [r.split("\n")[2] for r in page.locator(".part-row").all_inner_texts()]
    page.locator("#parts-panel .switch", has_text="End each part").locator("input").uncheck(); page.wait_for_timeout(300)
    page.locator("#parts-panel .switch", has_text="Start each part").locator("input").uncheck(); page.wait_for_timeout(300)
    without = [r.split("\n")[2] for r in page.locator(".part-row").all_inner_texts()]
    ok("Fixes: parts can start and end without their own overview", secs(without[1]) == secs(with_overview[1]) - 5, f"{with_overview} -> {without}")
    page.locator("#parts-panel button", has_text="One video again").click()
    page.keyboard.press("Escape"); page.click("#close-player")
    rctx.close()

def suite_marker(browser):
    """The moving marker stays steady with the camera at high zoom."""
    mctx = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    mctx.route("**/*", route)
    page = mctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.locator("text=Start from the demo").click(); route_ready(page)
    with page.expect_download() as dl:
        page.click("#menu summary"); page.click("#save-project")
    dl.value.save_as(f"{OUT}/demo-z.json")
    data = json.load(open(f"{OUT}/demo-z.json"))
    _m = _I.new("RGB", (64, 64), (255, 0, 255)); _buf = _io.BytesIO(); _m.save(_buf, "PNG")
    data["teams"][0]["image"] = "data:image/png;base64," + _b64.b64encode(_buf.getvalue()).decode()
    for leg in data["teams"][0]["legs"]:
        leg["camera"] = "follow"; leg["zoom"] = 15; leg["duration"] = 10; leg["autoDuration"] = False
    data["video"]["headline"] = ""; data["video"]["subtitle"] = ""
    load_project(page, data)
    open_preview(page)
    page.click("#play-button"); stage_idle(page, lambda: page.locator("#scrubber").fill("150")); page.click("#play-button")
    track = page.evaluate("""() => new Promise(resolve => {
      const canvas = document.querySelector('#stage canvas.stage-overlay');
      const probe = document.createElement('canvas'); const ctx = probe.getContext('2d', { willReadFrequently: true });
      const out = []; let n = 0;
      const tick = () => {
        probe.width = canvas.width / 4; probe.height = canvas.height / 4;
        ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
        const d = ctx.getImageData(0, 0, probe.width, probe.height).data;
        let sx = 0, sy = 0, c = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i+1] < 80 && d[i+2] > 200) { const p = i / 4; sx += p % probe.width; sy += Math.floor(p / probe.width); c++; }
        out.push(c ? [sx / c * 4, sy / c * 4] : null);
        if (++n < 60) requestAnimationFrame(tick); else resolve(out);
      };
      requestAnimationFrame(tick);
    })""")
    seen = [q for q in track if q]
    moves = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(seen, seen[1:])]
    ok("Fixes: at zoom 15 the marker stays in view and steady in the preview", len(seen) == len(track) and max(moves) < 20, f"{len(seen)}/{len(track)} frames, max move {max(moves) if moves else 0:.0f}px")
    mctx.close()

    # Reopening the preview must show the same map as a fresh page: no frozen copy of an emoji
    # marker left by the restyle, and the travelled route drawn up to the marker.
    rctx = browser.new_context(viewport={"width": 1280, "height": 800})
    rctx.route("**/*", route)
    page = rctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.locator("text=Start from the demo").click(); route_ready(page)
    if not page.evaluate("document.getElementById('team-settings').open"): page.locator(".team-more summary").click()
    mark = page.locator(".mark-input"); mark.fill("🦊"); mark.blur(); page.wait_for_timeout(400)
    def map_only(at):
        open_preview(page)
        stage_idle(page, lambda: page.locator("#scrubber").fill(at))
        page.add_style_tag(content="#stage canvas.stage-overlay { opacity: 0 }"); page.wait_for_timeout(300)
        shot = _I.open(_io.BytesIO(page.locator("#stage").screenshot())).convert("RGB")
        page.click("#close-player"); page.wait_for_timeout(300)
        return shot
    map_only("500")
    again = map_only("520")
    page.reload(); page.wait_for_selector("#editor-map canvas", state="attached"); route_ready(page)
    fresh = map_only("520")
    diff = _IC.difference(again, fresh).convert("L").point(lambda v: 255 if v > 40 else 0)
    changed = sum(1 for v in diff.getdata() if v)
    if changed >= 50: again.save(f"{OUT}/reopen-again.png"); fresh.save(f"{OUT}/reopen-fresh.png")
    ok("Fixes: reopening the preview leaves no frozen marker and draws the travelled route", changed < 50, f"{changed} pixels differ from a fresh page")
    rctx.close()

    # Camera moves keep the marker on screen and steady: the opening flight down to a close
    # zoom (it used to swing the marker far off screen and whip it back), and a change of
    # leg with look-ahead, a marker offset and a new zoom (the marker drifted and jumped).
    cctx = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    cctx.route("**/*", route)
    page = cctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.locator("text=Start from the demo").click(); route_ready(page)
    data = save_project(page, "demo-cam")
    data["teams"][0]["image"] = "data:image/png;base64," + _b64.b64encode(_buf.getvalue()).decode()
    data["video"]["headline"] = ""; data["video"]["subtitle"] = ""; data["video"]["intro"] = 2
    data["video"]["camera"].update({"mode": "follow", "zoom": 11, "lookAhead": 0.25, "offsetY": 0.15})
    for i, leg in enumerate(data["teams"][0]["legs"]):
        leg["camera"] = "auto"; leg["zoom"] = 11 if i == 0 else 8 if i % 2 else 6; leg["duration"] = 4; leg["hold"] = 0; leg["autoDuration"] = False
    load_project(page, data)
    open_preview(page); page.click("#play-button")
    def marker_path(start, end):
        """Marker position on the overlay (frame pixels) at each scrubber step from start to end."""
        return page.evaluate("""([start, end]) => {
          const canvas = document.querySelector('#stage canvas.stage-overlay');
          const scrubber = document.querySelector('#scrubber');
          const probe = document.createElement('canvas'); const ctx = probe.getContext('2d', { willReadFrequently: true });
          const out = [];
          for (let v = start; v <= end; v += 1) {
            scrubber.value = String(v); scrubber.dispatchEvent(new Event('input'));
            probe.width = canvas.width / 2; probe.height = canvas.height / 2;
            ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
            const d = ctx.getImageData(0, 0, probe.width, probe.height).data;
            let sx = 0, sy = 0, c = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i+1] < 80 && d[i+2] > 200) { const p = i / 4; sx += p % probe.width; sy += Math.floor(p / probe.width); c++; }
            const scale = 2 * 960 / canvas.width;
            out.push(c ? [sx / c * scale, sy / c * scale] : null);
          }
          return out;
        }""", [start, end])
    total = 2 + 4 * len(data["teams"][0]["legs"]) + data["video"]["outro"]
    step = lambda seconds: round(seconds / total * 1000)
    def steadiness(track):
        seen = [q for q in track if q]
        moves = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(seen, seen[1:])]
        return len(seen), len(track), max(moves) if moves else 0
    seen, count, most = steadiness(marker_path(step(0.5), step(1.95)))
    ok("Camera: the opening flight keeps the marker on screen and steady", seen == count and most < 40, f"{seen}/{count} frames, max move {most:.0f}px")
    seen, count, most = steadiness(marker_path(step(8.5), step(11.5)))
    ok("Camera: a new leg with look-ahead, offset and another zoom doesn't make the marker jump", seen == count and most < 40, f"{seen}/{count} frames, max move {most:.0f}px")
    page.click("#close-player")
    cctx.close()

def suite_review(browser):
    """One marker identity, team settings, timeline labels, folded video sections."""
    vctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    vctx.route("**/*", route)
    page = vctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    page.click("#menu summary"); page.locator("#teams-switch").check(force=True); page.wait_for_timeout(300)
    if page.evaluate("document.querySelector('#menu').open"): page.click("#menu summary")
    page.click("#menu summary"); page.click("#new-project"); page.wait_for_timeout(500)
    page.locator("text=Or start from the team race demo").click(); route_ready(page)
    ok_step("Review: team chips show each team's marker", page.locator(".team-chip .marker-preview").count() == 2)
    ok_step("Review: the settings row names the team and its marker", "Team Red" in page.locator(".team-more summary").inner_text() and "each leg's emoji" in page.locator(".team-more summary").inner_text(), page.locator(".team-more summary").inner_text())
    page.locator('.team-chip[aria-selected="true"]').click(); page.wait_for_timeout(300)
    ok_step("Review: tapping the active team opens its settings", page.evaluate("document.getElementById('team-settings').open") and page.locator('.team-chip[aria-expanded="true"]').count() == 1)
    ok_all("Teams: chips show each team's marker, the settings row names it, tapping opens it")
    mark = page.locator(".mark-input"); mark.fill("🇩🇪"); mark.blur()
    ok_step("Review: a flag marker is drawn from a picture (same on every device)", wait_ok(page, "document.querySelector('.marker-field .hint')?.textContent.includes('drawn as a picture')", 8000))
    page.wait_for_timeout(500)
    ok_step("Review: the settings row shows the new marker", "🇩🇪" in page.locator(".team-more summary").inner_text())
    ok_all("Review: a flag marker is drawn from a picture, the row shows it")
    # The leg emoji now explains what it does, and links to the marker.
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    overlap_auto = leg.locator("select:has(option[value=combine]) option[value=auto]").inner_text()
    ok("Leg: 'Teams close together' says what the video setting is", overlap_auto == "Video setting (Side by side)", overlap_auto)
    ok_step("Review: with its own marker, a leg's emoji says it is the badge", "badge" in leg.locator(".emoji-field").inner_text(), leg.locator(".emoji-field").inner_text())
    page.locator(".team-more summary").click(); page.wait_for_timeout(200)  # close it
    leg.locator(".emoji-field button", has_text="Marker settings").click(); page.wait_for_timeout(500)
    ok_step("Review: 'Marker settings' opens the team's marker", page.evaluate("document.getElementById('team-settings').open"))
    ok_all("Teams: a leg's emoji is the badge, Marker settings opens the team's marker")
    # Timeline: destinations and team markers.
    names = page.locator("#timeline .segment-name").all_inner_texts()
    ok_step("Review: timeline bars name where each leg goes", "Salzburg Hbf" in names, str(names[:4]))
    ok_step("Review: timeline rows show the team marker", page.locator("#timeline .timeline-marker").count() == 2)
    ok_all("Timeline: bars name where each leg goes, rows show the team marker")
    # Legend in the video uses the team markers.
    open_preview(page)
    stage_idle(page, lambda: page.locator("#scrubber").fill("450"))
    snap(page, path=f"{OUT}/review-legend.png")
    page.click("#close-player")
    # Video tab: fine-tuning sections are closed and say their values.
    page.click("#tab-video")
    closed = page.evaluate("[...document.querySelectorAll('#panel-video details.video-more')].map(d => d.open)")
    values = page.locator("#panel-video .summary-value").all_inner_texts()
    ok_step("Review: video fine-tuning is folded away, showing current values", closed == [False] * 5 and values[0].startswith("Follow") and values[1].startswith("Opening") and values[3] in ("Seconds per leg", "Trip clock"), f"{closed} {values}")
    page.locator("#route-section summary").click()
    page.locator('input[name="ahead"][value="faint"] + span').click(); page.wait_for_timeout(300)
    ok_step("Review: a section's summary follows its setting", "faint" in page.locator('[data-summary="route"]').inner_text())
    ok_all("Video tab: fine-tuning folded with current values that follow the settings")
    snap(page.locator("#panel-video"), path=f"{OUT}/review-video.png")
    # A nested fold's value that doesn't fit beside its title moves whole to its own line (it used to wrap mid-phrase under the title).
    set_bound(page, "video.endHold", 2); page.wait_for_timeout(200)
    if not page.evaluate("document.getElementById('ending-section').open"): page.locator("#ending-section > summary").click()
    timing = page.evaluate("""() => { const v = document.querySelector('#ending-timing .more-value'), s = v.parentElement;
      const title = s.getClientRects()[0]; return [v.getClientRects().length, Math.round(v.getBoundingClientRect().top - title.top), v.textContent]; }""")
    ok("Fold values: Camera timing's value is one block on its own line, not split under the title", timing[0] == 1 and timing[1] > 8, str(timing))
    vctx.close()

def suite_photos(browser):
    """Trip from photos, in another time zone, and photos without location (Android)."""
    import glob
    pctx = browser.new_context(viewport={"width": 1440, "height": 900}, timezone_id="America/New_York")
    pctx.route("**/*", route)
    page = pctx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    before = len([u for u in requests if "/reverse" in u])
    with page.expect_file_chooser() as fc:
        page.locator(".start-option", has_text="From your photos").click()
    fc.value.set_files(sorted(glob.glob(os.path.join(HERE, "photos", "*.jpg"))))
    page.wait_for_selector("#photos-panel[open]", timeout=int(15000 * SLOW))
    page.wait_for_function("[...document.querySelectorAll('.photo-text input')].every(i => !i.value.startsWith('Place'))", timeout=int(15000 * SLOW))
    rows = page.locator(".photo-stop").all_inner_texts()
    ok("Photos: grouped into places, photos without location left out", len(rows) == 4 and "2 without location" in page.inner_text("#photos-panel"), str(len(rows)))
    ok("Photos: times are the local times on the photos", "09:05" in rows[0] or "9:05" in rows[0], rows[0])
    checked = [c.is_checked() for c in page.locator(".photo-row input[type=checkbox]").all()]
    ok("Photos: a single photo on the way starts unticked", checked == [True, False, True, True] and "on the way" in rows[1], str(checked))
    names = [i.input_value() for i in page.locator(".photo-text input").all()]
    ok("Photos: places get names, one lookup each", names[0] == "Berlin" and names[2] == "Prague" and len([u for u in requests if "/reverse" in u]) - before == 4, str(names))
    page.locator(".photo-pick").first.click(); page.wait_for_timeout(500)
    ok("Photos: tapping the photo shows another one", page.locator(".photo-pick").first.get_attribute("data-count").startswith("3/"), page.locator(".photo-pick").first.get_attribute("data-count"))
    page.locator(".photo-mode select").first.select_option("rail")
    page.locator("#photos-panel button", has_text="Add 3 stops").click()
    page.wait_for_function("document.querySelectorAll('.stop').length === 3", timeout=int(10000 * SLOW))
    page.wait_for_timeout(1500)
    times = page.locator(".leg-time").all_inner_texts()
    ok("Photos: stops with day labels, the chosen mode, and photo times", [n.input_value() for n in page.locator(".stop-name").all()] == ["Berlin", "Prague", "Vienna"]
       and page.locator(".stop-sub").all_inner_texts() == ["Day 1", "Day 2"] and leg_mode(page, 0) == "Rail" and times[0] == "11:55 → 15:30", str(times))
    ok("Photos: an overnight stay is a wait, not a long drive", times[1].endswith("12:20 (+1d)") and "(+1d) →" in times[1], times[1])
    open_stop(page, 1)
    ok("Photos: each stop gets its arrival photos (the chosen one and up to two more)", 1 <= page.locator(".stop.is-open .photo-thumb").count() <= 3, str(page.locator(".stop.is-open .photo-thumb").count()))
    open_preview(page)
    total = page.inner_text("#time").split("/")[1].strip()
    ok("Photos: the video stays short (waits are skipped)", total < "1:40", total)
    page.click("#close-player")
    pctx.close()
    # Photos as Android's photo picker hands them to a website: time kept, location removed, no extension.
    actx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
        user_agent="Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36")
    actx.route("**/*", route)
    page = actx.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    with page.expect_file_chooser() as fc:
        page.locator(".start-option", has_text="From your photos").tap()
    fc.value.set_files(sorted(glob.glob(os.path.join(HERE, "photos-android", "*"))))
    page.wait_for_selector("#photos-panel[open]", timeout=int(15000 * SLOW))
    text = page.inner_text("#photos-panel")
    snap(page, path=f"{OUT}/photos-android.png")
    ok_step("Photos without location: a dialog says what was found and why (Android)", "2 with a time, 0 with a location" in text and "Android's photo picker removes the location" in text, text[:160])
    ok_step("Photos without location: offers to pick other photos", page.locator("#photos-panel button", has_text="Pick other photos").is_visible())
    ok_all("Photos without location (Android): a dialog says what was found and why, and offers other photos")
    actx.close()

def suite_phone(browser):
    """Phone layout: sheet, tabs, menu above the sheet, full-screen preview."""
    phone = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, accept_downloads=True)
    phone.route("**/*", route)
    page = phone.new_page(); watch(page)
    page.goto(f"http://localhost:{PORT}/")
    page.wait_for_selector("#editor-map canvas", state="attached")
    for i, name in enumerate(["paris", "berlin", "prague"], 1):
        add(page, name, i)
    route_ready(page)
    set_mode(page, 0, "Flight", tap=True)
    page.wait_for_timeout(1200)
    snap(page, path=f"{OUT}/phone-route.png", full_page=True)
    no_scroll = page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    ok("Phone: no sideways scrolling", no_scroll)
    # The steps to a video are badges on the tabs; every tab's name fits, at 390 px and on a 360 px phone
    # (there only the next step keeps its number, the others are dots).
    TAB_FIT = """() => ({ clipped: [...document.querySelectorAll('.tab')].filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.id),
      numbers: [...document.querySelectorAll('.tab .tab-step')].filter(b => b.getBoundingClientRect().width > 10).length,
      badges: document.querySelectorAll('.tab .tab-step').length, page: document.documentElement.scrollWidth > innerWidth })"""
    at390 = page.evaluate(TAB_FIT)
    page.set_viewport_size({"width": 360, "height": 780}); page.wait_for_timeout(300)
    at360 = page.evaluate(TAB_FIT)
    page.set_viewport_size({"width": 390, "height": 844}); page.wait_for_timeout(300)
    ok("Phone: the step badges fit the tabs at 390 px; at 360 px only the next step keeps its number",
       at390["badges"] == 3 and at390["numbers"] == 3 and not at390["clipped"] and not at390["page"] and at360["numbers"] == 1 and not at360["clipped"] and not at360["page"], json.dumps([at390, at360]))
    ok("Phone: timeline under the map", page.locator("#timeline").is_visible())
    sheet_box = page.locator(".panel").bounding_box(); map_box = page.locator("#editor-map").bounding_box()
    ok_step("Phone: the map stays above the editor sheet", page.evaluate("document.querySelector('.app').dataset.sheet") == "half" and map_box["height"] > 250 and sheet_box["y"] > 380, f"{map_box} {sheet_box}")
    hb = page.locator("#sheet-handle").bounding_box()
    page.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + 10); page.mouse.down(); page.mouse.move(hb["x"] + hb["width"] / 2, hb["y"] + 320, steps=8); page.mouse.up()
    page.wait_for_timeout(500)
    ok_step("Phone: dragging the handle down leaves more map", page.evaluate("document.querySelector('.app').dataset.sheet") == "peek" and page.locator("#editor-map").bounding_box()["height"] > map_box["height"] + 200)
    ok_all("Phone: the map stays above the sheet, dragging the handle leaves more map")
    page.locator("#sheet-handle").tap(); page.wait_for_timeout(400)
    # Choosing Detail, Place names or Projection must not slide the sheet away. Phones scroll a
    # focused control into view; the hidden radio buttons used to sit outside the panel.
    page.locator("#tab-style").tap(); page.wait_for_timeout(300)
    page.evaluate("document.querySelector('#panel-style').scrollTop = 1000")
    top = page.locator(".panel").bounding_box()["y"]
    moved = []
    for name, value in [("detail", "minimal"), ("language", "both"), ("view", "globe"), ("view", "flat")]:
        page.locator(f'input[name="{name}"][value="{value}"] + span').tap()
        page.evaluate(f"document.querySelector('input[name=\"{name}\"][value=\"{value}\"]').scrollIntoView({{block: 'nearest'}})")
        page.wait_for_timeout(300)
        moved.append(round(page.locator(".panel").bounding_box()["y"] - top))
    page.locator("#tab-video").tap(); page.wait_for_timeout(300)
    set_bound(page, "video.quality", 1080); page.wait_for_timeout(200)
    ok_step("Phone: the export note shows at 1080p", page.locator("#phone-quality-hint").is_visible())
    set_bound(page, "video.quality", 720); page.wait_for_timeout(200)
    ok_step("Phone: no export note at 720p", page.locator("#phone-quality-hint").count() == 1 and page.locator("#phone-quality-hint").is_hidden())
    ok_all("Phone: the note about phone exports shows only above 720p")
    # A folded section's value that is too long for its title's line goes whole to the next line: never "…", never "2" and "s" apart.
    set_bound(page, "video.outro", 3); set_bound(page, "video.endHold", 2); page.wait_for_timeout(300)
    fold = page.evaluate("""() => { const v = document.querySelector('#ending-section .summary-value'), t = document.querySelector('#ending-section .summary-title');
      const parts = [...v.querySelectorAll('.summary-part')];
      return { clipped: v.scrollWidth > v.clientWidth + 1, parts: parts.length, split: parts.filter(p => p.getClientRects().length > 1).map(p => p.textContent),
        below: v.getBoundingClientRect().top > t.getBoundingClientRect().bottom - 2, text: v.textContent }; }""")
    ok("Phone: Opening & ending's long folded value moves under its title, whole (no '…', no split '2 s')",
       not fold["clipped"] and fold["parts"] >= 4 and not fold["split"] and fold["below"] and "last frame 2 s" in fold["text"], str(fold))
    page.evaluate("document.getElementById('route-section').open = true")
    page.evaluate("document.querySelector('#panel-video').scrollTop = 5000")
    page.locator('input[name="ahead"][value="hide"] + span').tap()
    page.evaluate("document.querySelector('input[name=\"ahead\"][value=\"hide\"]').scrollIntoView({block: 'nearest'})")
    page.wait_for_timeout(300)
    moved.append(round(page.locator(".panel").bounding_box()["y"] - top))
    page.locator('input[name="ahead"][value="faint"] + span').tap()
    ok("Phone: Detail, Place names, Projection and 'Draw as it goes' keep the sheet in place", moved == [0, 0, 0, 0, 0], str(moved))
    page.locator("#tab-route").tap(); page.wait_for_timeout(200)
    page.locator("#menu summary").tap(); page.wait_for_timeout(300)
    sbox = page.locator("#save-project").bounding_box()
    hit = page.evaluate(f"document.elementFromPoint({sbox['x'] + 20}, {sbox['y'] + sbox['height'] / 2})?.id")
    ok("Phone: the ⋯ menu opens above the editor sheet (Save is reachable)", hit == "save-project", str(hit))
    page.keyboard.press("Escape"); page.wait_for_timeout(200)
    if page.evaluate("document.querySelector('#menu').open"): page.locator("#menu summary").tap()
    ok("Phone: tapping the handle brings the sheet back", page.evaluate("document.querySelector('.app').dataset.sheet") == "half")
    page.locator(".maplibregl-marker.pin").nth(1).tap(); page.wait_for_timeout(500)
    ok("Phone: tapping a pin opens the stop in the sheet", page.locator(".stop.is-open").is_visible())
    page.tap("#tab-video")
    page.locator('input[value="9:16"]').check(force=True)
    page.tap("#preview-button")
    page.wait_for_timeout(2000)
    rect = page.evaluate("(() => { const r = document.querySelector('#player').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")
    ok_step("Phone: preview fills the screen", rect == [0, 0, 390, 844], str(rect))
    sbox = page.locator("#stage").bounding_box()
    ok_step("Phone: 9:16 frame uses most of the screen", sbox["height"] > 600, f"{sbox['width']:.0f}x{sbox['height']:.0f}")
    ok_all("Phone: the preview fills the screen, the 9:16 frame most of it")
    stage_idle(page, lambda: page.locator("#scrubber").fill("500"))
    snap(page, path=f"{OUT}/phone-preview.png")
    ok("Phone: new trips export at 720p", page.evaluate("document.querySelector('select[data-bind=\"video.quality\"]').value") == "720")
    ok("Phone: controls reachable", page.locator("#export-button").is_visible() and page.locator("#close-player").is_visible())

    # Closed leg rows say what each leg has: up to three pills ("+n" for the rest), all of it in words for screen readers;
    # the open leg's "Style, camera & more" says what the leg sets itself, on its own line.
    pctx, pp = new_page(browser, viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True, accept_downloads=True)
    pp.locator("text=Start from the demo").tap(); route_ready(pp)
    demo = save_project(pp, "phone-pills-demo.json")
    legs = demo["teams"][0]["legs"]
    legs[0].update({"mode": "flight", "hold": 3, "event": "Challenge", "autoDuration": False, "duration": 12.5,
                    "keys": [{"at": 0.3, "zoom": 8, "angle": None, "look": None}, {"at": 0.7, "zoom": 6, "angle": None, "look": None}],
                    "waits": [{"at": 0.5, "seconds": 2, "caption": ""}],
                    "cameraStops": [{"at": 0.4, "hold": 2, "flyIn": 1, "flyOut": 1, "view": {"look": "marker", "zoomBy": 2}}, {"at": 0.8, "hold": 2, "flyIn": 1, "flyOut": 1, "view": {"look": "marker", "zoomBy": 2}}]})
    legs[1].update({"hold": 2})
    load_project(pp, demo, timeout=int(15000 * SLOW))
    row = pp.locator(".leg").nth(0)
    pills = row.locator(".leg-pill").all_inner_texts()
    said = row.locator(".leg-said").text_content() if row.locator(".leg-said").count() else ""
    fits = pp.evaluate("""() => [...document.querySelectorAll('.leg-summary')].filter(s => s.scrollWidth > s.clientWidth + 1 || [...s.children].some(c => c.getBoundingClientRect().right > s.getBoundingClientRect().right + 1)).length""")
    ok_step("Leg pills: a busy leg shows three pills, the last '+2', the rest in words for screen readers",
       [p.replace("\u00a0", " ") for p in pills] == ["3 s", "2", "+2"] and said == "Pause 3 s at the end, 2 camera detours, 2 camera moves, 1 wait."
       and row.locator(".leg-flag").get_attribute("aria-hidden") == "true" and row.locator(".leg-summary").get_attribute("aria-describedby") == row.locator(".leg-said").get_attribute("id"), f"{pills} {said!r}")
    ok_step("Leg pills: a leg with only a pause shows it", pp.locator(".leg").nth(1).locator(".leg-pill").all_inner_texts() == ["2 s"], str(pp.locator(".leg").nth(1).locator(".leg-pill").all_inner_texts()))
    ok_step("Leg pills: every row fits a 390 px phone (Flight, event, pills, ✎ time)", fits == 0 and pp.evaluate("document.documentElement.scrollWidth <= innerWidth"), str(fits))
    leg = open_leg(pp, 1)
    more = leg.locator(".leg-more")
    if not more.evaluate("d => d.open"): leg.locator(".leg-more > summary").tap(); pp.wait_for_timeout(200)
    first = leg.locator(".leg-more-value").inner_text() if leg.locator(".leg-more-value").count() else ""
    leg.locator('input[aria-label="Pause at end"]').fill("0"); leg.locator('input[aria-label="Pause at end"]').dispatch_event("change")
    pp.wait_for_timeout(300)
    ok_step("Leg pills: a changed pause redraws the row in place", pp.locator(".leg").nth(1).locator(".leg-pill").count() == 0, str(pp.locator(".leg").nth(1).locator(".leg-pill").all_inner_texts()))
    ok_all("Leg pills: up to three on a closed row, words for screen readers, they fit a phone and follow changes")
    value = lambda: leg.locator(".leg-more-value").inner_text() if leg.locator(".leg-more-value").count() else ""
    leg.locator("select:has(option[value=dashed])").select_option("dashed"); pp.wait_for_timeout(300)
    box_t = pp.evaluate("() => { const v = document.querySelector('.leg.is-open .leg-more-value'); return v ? v.getBoundingClientRect().top - v.parentElement.getClientRects()[0].top : 0; }")
    ok("Leg fold: 'Style, camera & more' shows what the leg sets itself, on its own line, and follows a change", first == "video settings" and value() == "dashed line" and box_t > 8, f"{first!r} -> {value()!r} {box_t}")
    pctx.close()

def suite_design(browser):
    """Design toolkit: the stylesheet keeps to its tokens; text contrast in light and dark; design.html renders."""
    import re, glob
    root = os.path.dirname(os.path.dirname(HERE))
    css = open(os.path.join(root, "styles.css")).read()
    tokens_end = css.index("* { box-sizing: border-box; }")
    rest = css[tokens_end:]
    raw = [m.group(0) for m in re.finditer(r"#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|font-size: [0-9.]+px|font: [0-9]{3} [0-9.]+px", rest)]
    ok("Design: colours and font sizes outside the token block are tokens", not raw, str(raw[:5]))
    dark = re.findall(r'(?:prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\)|:root\[data-theme="dark"\]) \{([^}]*)\}', css)
    norm = [sorted(l.strip() for l in block.strip().splitlines()) for block in dark]
    ok("Design: the two dark blocks are the same", len(norm) == 2 and norm[0] == norm[1], str(len(norm)))
    sources = [css] + [open(f).read() for f in glob.glob(os.path.join(root, "src", "**", "*.ts"), recursive=True)] + [open(os.path.join(root, n)).read() for n in ("index.html", "design.html")]
    defined = set()
    for text in sources:
        defined |= set(re.findall(r"(--[a-z0-9-]+)\s*:", text)) | set(re.findall(r"setProperty\(\s*[\"'`](--[a-z0-9-]+)", text))
    used = set()
    for text in sources:
        used |= set(re.findall(r"var\((--[a-z0-9-]+)\)", text))  # var(--x) without a fallback
    ok("Design: every token used is defined", not (used - defined), str(sorted(used - defined)))

    ctx, page = new_page(browser, viewport={"width": 1280, "height": 900})
    page.goto(URL + "design.html"); page.wait_for_selector("#ds-contrast .ds-pair")
    ok("Design: the toolkit lists the tokens", page.locator("#ds-colours .ds-swatch").count() >= 25 and page.locator("#ds-type .ds-type").count() == 9,
       f"{page.locator('#ds-colours .ds-swatch').count()} colours, {page.locator('#ds-type .ds-type').count()} sizes")
    for theme in ("light", "dark"):
        page.locator(f'input[name="ds-theme"][value="{theme}"] + span').click(); page.wait_for_timeout(200)
        pairs = page.eval_on_selector_all("#ds-contrast .ds-pair", "els => els.map(e => [e.dataset.pair, +e.dataset.ratio, +e.dataset.need])")
        low = [f"{p} {r}:1 (needs {n})" for p, r, n in pairs if r < n]
        ok(f"Design: text contrast meets WCAG AA ({theme})", len(pairs) >= 10 and not low, "; ".join(low) or " ".join(f"{r}" for _, r, _ in pairs))
        snap(page, path=f"{OUT}/design-{theme}.png", full_page=True)
    # Every switch is a toggle (track and knob) that still works as a checkbox: a click turns it on, the knob moves, the track darkens.
    sw = page.locator(".switch input").first
    def look(): return sw.evaluate("i => { const c = getComputedStyle(i), k = getComputedStyle(i, '::before'); return [c.appearance, i.getBoundingClientRect().width, i.getBoundingClientRect().height, c.backgroundColor, k.transform, i.checked]; }")
    before = look(); sw.click(); page.wait_for_timeout(400); after = look(); sw.click()
    ok("Design: a switch is drawn as a toggle, its knob and track change when it is switched",
       before[0] == "none" and before[1] > before[2] + 8 and before[3] != after[3] and before[4] != after[4] and before[5] != after[5], json.dumps([before, after]))
    ctx.close()

def suite_features(browser):
    """Guided start, mini preview, history and versions, bend-point legs, video camera, teams extras."""
    ctx, page = new_page(browser, **DESKTOP)
    steps = lambda: page.locator(".tab-step[data-guide-step]").evaluate_all("bs => bs.map(b => b.dataset.guideStep + (b.classList.contains('is-done') ? '+' : '-'))")
    ok_step("Guide: four steps on an empty trip, none done", steps() == ["places-", "look-", "format-", "export-"], str(steps()))
    # The steps are badges on the tabs and the Preview button (no row of their own); each tab is read with its name first.
    where = page.evaluate("""() => ({ row: !!document.querySelector('#guide'), on: [...document.querySelectorAll('.tab-step')].map(b => b.parentElement.id),
      current: document.querySelector('.tab-step.is-current')?.parentElement.id, label: document.querySelector('#tab-route').textContent.trim() })""")
    ok_step("Guide: the steps are badges on the tabs and the Preview button, the next one marked, no row under the tabs",
       not where["row"] and where["on"] == ["tab-route", "tab-style", "tab-video", "preview-button"] and where["current"] == "tab-route" and where["label"].startswith("1Route · step 1 of 4, next"), json.dumps(where))
    three_stops(page)
    page.click("#tab-style")
    ok_step("Guide: only opening the Map style tab doesn't tick Look yet", steps() == ["places+", "look-", "format-", "export-"], str(steps()))
    ok_all("Guide: four steps, none done; opening Map style alone doesn't tick Look")
    page.click("#tab-video")
    ok_step("Guide: going on from the Map style tab ticks Look, and the open Video tab not yet Format", steps() == ["places+", "look+", "format-", "export-"], str(steps()))
    page.click("#tab-route")
    ok_step("Guide: places, look and format are ticked off", steps() == ["places+", "look+", "format+", "export-"], str(steps()))
    ok_all("Guide: going on ticks Look, then places, look and format")
    # The ⋯ menu in groups; its "Steps to a video" switch hides the badges and brings them back; undo, redo and ⋯ are Material icons.
    page.click("#menu summary"); page.wait_for_timeout(200)
    groups = page.locator("#menu .menu-label").all_inner_texts()
    gs = page.locator("#guide-switch")
    was_on = gs.is_checked()
    gs.uncheck(); page.wait_for_timeout(200); hidden_badges = page.locator(".tab-step").count()
    gs.check(); page.wait_for_timeout(200); shown_badges = page.locator(".tab-step").count()
    page.keyboard.press("Escape")
    icons_ok = page.evaluate("""() => ['#undo-button', '#redo-button', '#menu > summary'].every(s => { const e = document.querySelector(s); return e.querySelector('svg.icon') && !/[↶↷⋯]/.test(e.textContent); })""")
    ok("Menu: grouped (Trip, Extras, Appearance); Steps to a video switches the tab badges off and on; undo, redo and ⋯ are icons",
       [g.lower() for g in groups] == ["trip", "extras", "appearance"] and was_on and hidden_badges == 0 and shown_badges == 4 and icons_ok and page.locator("#guide-item").count() == 0,
       f"{groups} {was_on} {hidden_badges} {shown_badges} {icons_ok}")

    # Undo goes all the way back after routing (restored snapshots used to look like new edits).
    for _ in range(3):
        page.click("#undo-button"); page.wait_for_timeout(250)
    ok("Undo after routing steps back through every added stop", page.locator("#itinerary .stop").count() == 0, str(page.locator("#itinerary .stop").count()))
    for _ in range(3):
        page.click("#redo-button"); page.wait_for_timeout(250)
    route_ready(page)

    # History list and named versions.
    def history():
        page.click("#menu summary"); page.click("#history-item"); page.wait_for_timeout(200)
        return page.locator("#history-panel")
    panel = history()
    ok_step("History lists the steps with what changed", panel.locator("button.history-step").count() >= 3 and "Added a stop" in panel.inner_text(), panel.inner_text()[:120])
    panel.locator('input').first.fill("Three cities"); panel.locator('button[type=submit]').click(); page.wait_for_timeout(300)
    ok_step("A version can be saved by name", "Three cities" in panel.locator(".version-list").inner_text())
    ok_all("History: lists the steps, a version can be saved by name")
    panel.locator("button.history-step").nth(1).click(); page.wait_for_timeout(400)
    ok_step("Jumping back in the history list undoes two steps", page.locator("#itinerary .stop").count() == 1)
    panel.locator(".version-list button", has_text="Open").click(); page.wait_for_timeout(600)
    ok_step("Opening a version brings the trip back", page.locator("#itinerary .stop").count() == 3 and not panel.is_visible())
    ok_all("History: jumping back undoes two steps, a version brings the trip back")
    panel = history()
    panel.locator('.version-list button[aria-label^="Delete"]').click(); page.wait_for_timeout(300)
    ok_step("A version can be deleted", panel.locator(".version-list li").count() == 0)
    page.keyboard.press("Escape"); page.wait_for_timeout(150)
    ok_step("Escape closes the history dialog", not panel.is_visible())
    ok_all("History: a version can be deleted, Escape closes the dialog")
    route_ready(page)

    # Reordering: a stop keeps the leg that leads to it.
    set_mode(page, 1, "Rail"); page.wait_for_timeout(300)
    route_ready(page); page.locator(".drag-handle").nth(2).press("ArrowUp"); page.wait_for_timeout(500)
    names = [page.locator(".stop").nth(i).locator("input").first.input_value() for i in range(3)]
    ok("A moved stop brings its incoming leg along", names[1].startswith("Vienna") and leg_mode(page, 0) == "Rail" and leg_mode(page, 1) == "Road", f"{names} {leg_mode(page, 0)} {leg_mode(page, 1)}")
    page.click("#undo-button"); page.wait_for_timeout(300); route_ready(page)

    # Bend points: legs joined by a hidden stop act as one leg.
    stop_menu(page, 1, "Hide marker"); page.wait_for_timeout(300); route_ready(page)
    leg = open_leg(page, 0)
    segments = page.locator("#timeline .segment-name").all_inner_texts()
    ok_step("Legs through a bend point are one leg to the viewer", "Part of one leg from Berlin" in leg.inner_text() and leg.locator('input[aria-label="Pause at end"]').count() == 0 and all("Vienna" in n or n.strip() == "2" for n in segments), str(segments))
    set_mode(page, 0, "Rail"); page.wait_for_timeout(300)
    ok_step("Changing the mode of one part changes the whole leg", leg_mode(page, 1) == "Rail")
    ok_all("Bend points: legs through one are one leg, its mode changes as one")
    stop_menu(page, 1, "Show marker"); page.wait_for_timeout(300)

    # Video-wide camera: legs say they use it; the folded section shows its value.
    page.click("#tab-video")
    summary = page.locator("#camera-section .summary-value").inner_text()
    set_bound(page, "video.camera.zoom", "9"); page.wait_for_timeout(200)
    ok_step("The camera section shows the video's camera", summary.startswith("Follow") and "zoom 9" in page.locator("#camera-section .summary-value").inner_text(), summary)
    page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-more").evaluate("d => d.open"): leg.locator(".leg-more > summary").click()
    ok_step("A leg names the video setting it follows", "Video setting: 9" in leg.inner_text() and "Video setting (" in leg.locator("select").nth(2).inner_text())
    ok_all("Video camera: the camera section shows it, a leg names the setting it follows")

    # Mini preview: off by default, hidden while the full preview is open.
    ok_step("Mini preview is off by default", page.locator("#mini-preview").is_hidden())
    page.click("#mini-button"); page.wait_for_timeout(600)
    ok_step("Mini preview plays the video next to the editor", page.locator("#mini-preview").is_visible() and page.locator("#mini-stage canvas").count() >= 1)
    ok_all("Mini preview: off by default, plays the video next to the editor")
    open_preview(page)
    ok_step("The full preview hides the mini one and estimates the export", page.locator("#mini-preview").is_hidden() and "roughly" in page.inner_text("#export-status"), page.inner_text("#export-status"))
    page.click("#close-player"); page.wait_for_timeout(300)
    page.click("#mini-close"); page.wait_for_timeout(200)
    ok_step("Mini preview can be closed", page.locator("#mini-preview").is_hidden())
    ok_all("Mini preview: hidden by the full preview (which estimates the export), can be closed")
    ctx.close()

    # Teams: notes for shared stops and splits, leaderboard switch, events, one video per team.
    ctx, page = new_page(browser, **DESKTOP)
    teams_on(page)
    page.locator("text=Or start from the team race demo").click(); route_ready(page)
    shared = next(i for i in range(page.locator(".stop").count()) if "Shared with" in page.locator(".stop").nth(i).inner_text())
    page.locator(".stop").nth(shared).locator('button[title="More actions"]').click()
    detail = page.locator(".popover-item", has_text="Hide marker").inner_text()
    page.keyboard.press("Escape")
    ok("Hiding a shared stop says it hides it for the other team too", "Also for" in detail, detail)
    page.click("#tab-video")
    ok_step("The leaderboard is offered with several teams", page.locator("#leaderboard-field").is_visible())
    page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-more").evaluate("d => d.open"): leg.locator(".leg-more > summary").click()
    event = leg.locator('input[aria-label^="Event"]')
    event.fill("Challenge: eat a Sachertorte"); event.blur(); page.wait_for_timeout(300)
    ok_step("An event marks its leg and gives it time on screen", page.locator(".leg").nth(0).locator(".leg-event").count() == 1 and float(leg.locator('input[aria-label="Pause at end"]').input_value()) >= 2)
    ok_all("Teams: the leaderboard is offered, an event marks its leg with time on screen")
    ctx.close()

    # One video per team, on a tiny two-team trip so the export stays short.
    ctx, page = new_page(browser, **DESKTOP)
    add(page, "berlin", 1); add(page, "prague", 2); route_ready(page)
    trip = save_project(page, "features-teams.json")
    one = trip["teams"][0]
    for leg in one["legs"]: leg.update(duration=1, autoDuration=False, hold=0)
    trip["teams"] = [one, dict(one, id="t2", name="Team Blue", color="#2255cc")]
    trip["video"].update(intro=0, outro=0, stats=False, follow=one["id"])
    page.set_input_files("#project-file", {"name": "t.json", "mimeType": "application/json", "buffer": json.dumps(trip).encode()})
    route_ready(page)
    stop_menu(page, 0, "Add stops after this")
    page.fill("#search-input", "linz"); page.press("#search-input", "Enter")
    page.wait_for_function("document.querySelector('#status').textContent.includes('straight on')", timeout=int(8000 * SLOW))
    ok("A stop inside a shared stretch says the route splits there", "Team Blue still goes straight on" in page.inner_text("#status"), page.inner_text("#status"))
    page.click("#undo-button"); page.wait_for_timeout(300); route_ready(page)
    ctx.close()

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

def fixed_legs(data, seconds=4, hold=0):
    """Every leg the same length, with the video's camera."""
    for team in data["teams"]:
        for leg in team["legs"]:
            leg["duration"] = seconds; leg["hold"] = hold; leg["autoDuration"] = False; leg["camera"] = "auto"; leg["zoom"] = None
    return data

# The camera of each frame: scrubs the preview to each time and reads the stage's camera.
CAMERA_SAMPLE_JS = """vs => vs.map(v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input'));
  const st = document.querySelector('#stage').dataset;
  return [st.center, Number(st.zoom), Number(st.bearing), st.markerAt || ''].join('|'); })"""
def camera_sample(page, times, total):
    rows = page.evaluate(CAMERA_SAMPLE_JS, [round(t / total * 1000) for t in times])
    out = []
    for row in rows:
        c, z, b, m = row.split("|")
        lat, lng = [float(v) for v in c.split(",")]
        out.append({"lat": lat, "lng": lng, "zoom": float(z), "bearing": float(b), "marker": [float(v) for v in m.split(",")] if m else None})
    return out
def frame_px(a, b):
    """How far the camera's centre moved between two frames, in frame pixels at their zoom."""
    z = (a["zoom"] + b["zoom"]) / 2; scale = 512 * 2 ** z
    y = lambda lat: math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))
    return math.hypot((b["lng"] - a["lng"]) / 360 * scale, (y(b["lat"]) - y(a["lat"])) / (2 * math.pi) * scale) + abs(b["zoom"] - a["zoom"]) * 200
def frame_jumps(frames):
    """Steps much larger than both neighbours (a cut, not a flight)."""
    steps = [frame_px(a, b) for a, b in zip(frames, frames[1:])]
    return [(i, round(s)) for i, s in enumerate(steps) if 0 < i < len(steps) - 1 and s > 3 * max(steps[i - 1], steps[i + 1]) + 3]

def suite_camera_view(browser):
    """Video camera: slider readouts, speed limit, opening hold, start view, still end, stop names clear of the marker, layer order."""
    load, fixed = load_project, fixed_legs


    ctx, page = new_page(browser, **DESKTOP)
    # Real glyphs for bold text (stop names), so the stop-name check below can see the names.
    glyphs = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts", "noto-sans-bold-0-255.pbf"), "rb").read()
    ctx.route("**/fonts/Noto*Bold/0-255.pbf", lambda r: r.fulfill(body=glyphs, content_type="application/x-protobuf", headers=CORS))
    page.locator("text=Start from the demo").click(); route_ready(page)
    page.click("#tab-video")
    section = page.locator("#camera-section")
    if not section.evaluate("d => d.open"): section.locator("summary").click()
    slider = page.locator('input[data-bind="video.camera.offsetX"]')
    slider.fill("-0.1"); page.wait_for_timeout(100)
    readout = slider.evaluate("e => e.nextElementSibling.value")
    ok("Camera: marker position sliders say their value", readout == "10 % left" and page.locator('input[data-bind="video.traveler.size"]').evaluate("e => e.nextElementSibling.value") == "1.0×", readout)
    slider.fill("0")

    # Speed limit: a close camera zooms out on a fast leg, unless the zoom is kept.
    data = fixed(save_project(page, "camera-speed.json"))
    data["video"].update({"intro": 0, "outro": 0, "headline": "", "subtitle": ""})
    data["video"]["camera"].update({"zoom": 12, "maxSpeed": 480})
    total = 4 * len(data["teams"][0]["legs"])
    load(page, data); open_preview(page); page.click("#play-button")
    limited = zoom_at(page, 2, total)
    page.click("#close-player")
    set_bound(page, "video.camera.maxSpeed", "0"); page.wait_for_timeout(300)
    open_preview(page); page.click("#play-button")
    kept = zoom_at(page, 2, total)
    page.click("#close-player")
    ok_step("Camera: on a fast leg the camera zooms out, unless the zoom is kept", limited < 9 and abs(kept - 12) < 0.05, f"mid-leg {limited}, kept {kept}")
    ok_step("Camera: the folded section says when the zoom is kept on fast legs", "keeps zoom" in section.locator(".summary-value").inner_text(), section.locator(".summary-value").inner_text())
    ok_all("Camera: a fast leg zooms out unless the zoom is kept, and the folded section says so")

    # Opening and ending timing; the still end of the video.
    # The speed limit is off here: this is about the opening's hold, not about how far the camera zooms.
    data["video"]["camera"]["maxSpeed"] = 0
    data["video"].update({"intro": 2, "introHold": 0.7})
    load(page, data); total = 2 + 4 * len(data["teams"][0]["legs"])
    open_preview(page); page.click("#play-button")
    holding = zoom_at(page, 1, total)
    page.click("#close-player")
    set_bound(page, "video.introHold", "0"); page.wait_for_timeout(300)
    open_preview(page); page.click("#play-button")
    flying = zoom_at(page, 1, total)
    page.click("#close-player")
    ok("Opening: the overview holds as long as chosen before the flight in", flying > holding + 1, f"held {holding}, flying {flying}")
    # Selectable start: the opening starts on a chosen view instead of the whole trip.
    import copy
    def stage_at(seconds, total):
        zoom_at(page, seconds, total)
        a = page.locator("#stage")
        lat, lng = [float(v) for v in a.get_attribute("data-center").split(",")]
        return lat, lng, float(a.get_attribute("data-zoom")), float(a.get_attribute("data-bearing"))
    data["video"].update({"intro": 2, "introHold": 0.35, "startView": None})
    load(page, data)
    open_preview(page)
    overview_start = stage_at(0, total)
    page.click("#close-player")
    view = {"name": "Your view", "center": [47.0, 8.0], "zoom": 9, "pitch": 0, "bearing": 90}
    mine = copy.deepcopy(data); mine["video"]["startView"] = view
    load(page, mine)
    ok_step("Start view: the folded Opening & ending section says so", "on your view" in page.locator("#ending-section .summary-value").inner_text(), page.locator("#ending-section .summary-value").inner_text())
    open_preview(page)
    first = stage_at(0, total)
    ok_step("Start view: the first frame shows the chosen view (flat video: north up)", abs(first[0] - 47) < 0.01 and abs(first[1] - 8) < 0.01 and abs(first[2] - 9) < 0.01 and abs(first[3]) < 1, str(first))
    ok_step("Start view: without one the first frame shows the whole trip (files from before)", abs(overview_start[2] - 9) > 0.5 and abs(overview_start[3]) < 1, str(overview_start))
    ok_all("Start view: the first frame shows the chosen view, the whole trip without one, the folded section says so")
    page.click("#close-player")
    # Flying in with a chase-cam heading (Free 3D, turning with the route) never flips the way round.
    chase = copy.deepcopy(mine)
    chase["video"]["view3d"].update({"mode": "free", "pitch": 60, "bearing": 0, "turn": "route"})
    chase["video"]["startView"]["bearing"] = 170; chase["video"]["startView"]["pitch"] = 50
    load(page, chase); open_preview(page)
    bearings = [stage_at(0.1 * i, total)[3] for i in range(0, 21)]
    steps = [((b - a + 540) % 360) - 180 for a, b in zip(bearings, bearings[1:])]
    ok_step("Start view: the first frame turns the start bearing, and the fly-in goes one way round", abs(((bearings[0] - 170 + 540) % 360) - 180) < 1 and max(steps) * min(steps) >= -1 and max(abs(x) for x in steps) < 30, str([round(x) for x in steps]))
    page.click("#close-player")
    # Flat video: the stored tilt and turn don't apply.
    flat = copy.deepcopy(mine); flat["video"]["startView"]["bearing"] = 120
    load(page, flat); open_preview(page)
    ok_step("Start view: in a flat video the start view is flat and north up", abs(stage_at(0, total)[3]) < 1)
    ok_all("Start view: turns the start bearing one way round, flat and north up in a flat video")
    page.click("#close-player")
    # No opening: the row is switched off and says why.
    page.click("#tab-video")
    if not page.locator("#ending-section").evaluate("d => d.open"): page.locator("#ending-section > summary").click()
    ok_step("Start view: with an opening the button works", page.locator("#start-view-set").is_enabled() and page.locator("#start-view-note").is_hidden())
    set_bound(page, "video.intro", 0); page.wait_for_timeout(200)
    ok_step("Start view: without an opening the row is off, with a note", page.locator("#start-view-set").is_disabled() and page.locator("#start-view-note").is_visible())
    ok_all("Start view: the button works with an opening, without one the row is off with a note")
    set_bound(page, "video.intro", 2); page.wait_for_timeout(200)
    # "Use the map's view": the zoom is raised from the map's size to the video frame's.
    page.locator("#start-view-clear").click(); page.wait_for_timeout(100)
    page.evaluate("document.querySelector('#start-view-set').click()"); page.wait_for_timeout(300)
    got = save_project(page, "camera-startview.json")["video"]["startView"]
    box_side = page.evaluate("(() => { const r = document.querySelector('#frame-box').getBoundingClientRect(); return Math.min(r.width, r.height); })()")
    shown = float(page.inner_text(".zoom-readout, #zoom-readout, .map-zoom").split("Zoom ")[1].split(" ")[0]) if page.locator(".zoom-readout, #zoom-readout, .map-zoom").count() else None
    ok_step("Start view: the map's view is saved, its zoom raised to the video frame's size", got is not None and shown is not None and abs(got["zoom"] - (shown + math.log2(540 / box_side))) < 0.15, f"{got} readout {shown} box {box_side}")
    page.locator("#start-view-clear").click(); page.wait_for_timeout(100)
    ok_step("Start view: × goes back to the whole trip", page.locator("#start-view-name").inner_text() == "Whole trip")
    ok_all("Start view: the map's view is saved at the video frame's zoom, × goes back to the whole trip")
    short = {**data, "teams": [{**data["teams"][0], "stopIds": data["teams"][0]["stopIds"][:2], "legs": data["teams"][0]["legs"][:1]}]}
    short["teams"][0]["legs"][0]["duration"] = 1
    short["video"].update({"intro": 0, "outro": 0, "endHold": 2, "quality": 720})
    load(page, short); page.wait_for_timeout(1000)
    open_preview(page)
    with page.expect_download(timeout=export_timeout(3)) as dl:
        page.click("#export-button")
    dl.value.save_as(f"{OUT}/end-hold.mp4")
    seconds = ffprobe(f"{OUT}/end-hold.mp4")[3]
    page.click("#close-player")
    ok("Export: the last frame stays as long as chosen", abs(seconds - 3) < 0.1, f"{seconds:.2f} s for 1 s of trip and 2 s of still end")

    # Stop names keep clear of the marker when it arrives (it covered the start of the name).
    data = fixed(data, seconds=3, hold=3)
    _m = _I.new("RGB", (64, 64), (255, 0, 255)); _b = _io.BytesIO(); _m.save(_b, "PNG")
    data["teams"][0]["image"] = "data:image/png;base64," + _b64.b64encode(_b.getvalue()).decode()
    data["video"].update({"intro": 0, "outro": 0, "legCaption": False, "progressBar": False, "credits": False, "quality": 1080})
    data["video"]["camera"].update({"zoom": 7, "maxSpeed": 0})
    def still(names):
        data["video"]["stopNames"] = names
        load(page, data)
        open_preview(page); page.click("#play-button")
        zoom_at(page, 4.5, 6 * len(data["teams"][0]["legs"]))
        page.wait_for_timeout(1500)
        with page.expect_download(timeout=int(20000 * SLOW)) as dl:
            page.click("#still-button")
        path = f"{OUT}/names-{names}.png"; dl.value.save_as(path)
        page.click("#close-player")
        return _I.open(path).convert("RGB")
    with_names, without = still(True), still(False)
    pink = [(x, y) for y in range(0, with_names.height, 2) for x in range(0, with_names.width, 2) if with_names.getpixel((x, y)) == (255, 0, 255)]
    if pink:
        left, right = min(p[0] for p in pink), max(p[0] for p in pink)
        top, bottom = min(p[1] for p in pink), max(p[1] for p in pink)
        middle = (left + right) // 2
        diff = _IC.difference(with_names, without).convert("L")
        # Where the name begins: the first changed pixel to the right of the marker's middle, in its rows.
        begins = next((x for x in range(middle, min(with_names.width, right + 400)) if any(diff.getpixel((x, y)) > 40 for y in range(top, bottom, 2))), None)
        gap = (begins - right) if begins is not None else None
    else:
        gap = None
    # Measured from the picture; the marker's ring adds about 10 px around it (1080p), which used to
    # cover the start of the name (11 px from the picture: the ring and the first letter overlapped).
    ok("Stop names: the name starts clear of the arriving marker", gap is not None and gap >= 18, f"{gap} px between the marker's picture and the name")

    # Layer order: the route can lie over the map's place names.
    page.click("#tab-style")
    fine = page.locator("#fine-tune")
    if not fine.evaluate("d => d.open"): fine.locator("summary").click()
    switch = page.locator('input[data-bind="theme.effects.routeOnTop"]')
    ok("Layer order: a switch puts the route over place names, off by default", switch.count() == 1 and not switch.is_checked())
    ctx.close()

def suite_camera_steady(browser):
    """Video camera: every team in view, tile levels fading in, no wavering on fast legs, damping, marker path, turning with the route."""
    load, fixed = load_project, fixed_legs
    ctx, page = new_page(browser, **DESKTOP)
    teams_on(page)
    page.locator("text=Or start from the team race demo").click(); route_ready(page)
    data = fixed(save_project(page, "camera-all.json"))
    data["video"].update({"intro": 0, "outro": 0, "follow": "all"})
    data["video"]["camera"].update({"zoom": 10, "maxSpeed": 0})
    data["teams"][0]["legs"][0].update({"hold": 3, "shot": {"kind": "area", "name": "Mallorca", "bounds": [39.3, 2.3, 39.95, 3.5]}})
    total = max(4 * len(team["legs"]) for team in data["teams"]) + 3
    load(page, data)
    page.click("#tab-route"); open_leg(page, 0)
    leg = page.locator(".leg").nth(0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ok_step("Every team in view: a leg says which of its camera settings still count", "keeps every team in view" in leg.inner_text())
    page.click("#tab-video")
    ok_step("Every team in view: the Video tab explains it next to 'Camera follows'", page.locator("#follow-hint").is_visible())
    ok_all("Every team in view: the leg and the Video tab say which camera settings count")
    open_preview(page); page.click("#play-button")
    arriving, shot = zoom_at(page, 3.9, total), zoom_at(page, 5.5, total)
    page.click("#close-player")
    ok("Every team in view: a camera step shows its area while all teams stay in view", shot < arriving - 1, f"arriving {arriving}, during the step {shot}")
    ctx.close()

    # Tile levels: features that come with a new level fade in as the camera zooms into it, instead
    # of popping up in one frame; a camera that stays on one level fades nothing.
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    data = fixed(save_project(page, "camera-levels.json"))
    data["video"].update({"intro": 3, "introHold": 0, "outro": 0, "headline": "", "subtitle": ""})
    data["video"]["camera"].update({"zoom": 10, "maxSpeed": 0})
    total = 3 + 4 * len(data["teams"][0]["legs"])
    load(page, data)
    open_preview(page); page.click("#play-button")
    samples = []
    for k in range(0, 61):
        at = k * 0.05
        zoom = zoom_at(page, at, total)
        fades = {int(a): float(b) for a, b in (item.split(":") for item in page.locator("#stage").get_attribute("data-level-fade").split())}
        samples.append((at, zoom, fades))
    settled = (zoom_at(page, 5, total), page.locator("#stage").get_attribute("data-level-fade"))
    page.click("#close-player")
    # Just after the zoom passes 9, level 9's features are still faint; a little later they are full.
    after = [fades.get(9, 1) for at, zoom, fades in samples if 9.0 <= zoom < 9.6]
    ok_step("Tile levels: new features fade in after the camera zooms into their level", bool(after) and min(after) < 0.5 and max(after) > min(after), f"level 9 fades while at zoom 9 to 9.6: {after}")
    # Only levels on screen in both frames count (below a level, its features aren't drawn at all);
    # the zoom readout is rounded to 0.1.
    steps = [abs(b[2].get(level, 1) - a[2].get(level, 1)) for a, b in zip(samples, samples[1:]) for level in range(6, 14) if level <= min(a[1], b[1]) - 0.05]
    ok_step("Tile levels: the fade is gradual, not a jump", max(steps) < 0.6, f"largest change between frames 0.05 s apart: {max(steps):.2f}")
    ok_step("Tile levels: a camera that stays on one level fades nothing", settled[1] == "", f"zoom {settled[0]}, fading '{settled[1]}'")
    ok_all("Tile levels: new features fade in gradually after the zoom enters their level, none on one level")
    ctx.close()

    # A fast-leg zoom-out that wavers around a whole zoom stays on it, instead of switching tile
    # levels back and forth every few seconds ("Close follow" on the demo: 9.02, 8.98, 9.02 …).
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    page.click("#tab-video")
    page.locator("#camera-presets .preset-button", has_text="Close follow").click(); page.wait_for_timeout(300)
    data = save_project(page, "camera-hover.json")
    data["video"].update({"intro": 0, "outro": 0})
    load(page, data)
    open_preview(page); page.click("#play-button")
    total = float(page.inner_text("#time").split("/ ")[1].split(":")[0]) * 60 + float(page.inner_text("#time").split("/ ")[1].split(":")[1])
    zooms = []
    for k in range(0, 1001, 4):
        page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", k)
        zooms.append(float(page.locator("#stage").get_attribute("data-zoom")))
    page.click("#close-player")
    # Back-and-forth: the level changes and changes back within 8 s of video.
    changes = [i for i in range(1, len(zooms)) if math.floor(zooms[i] + 1e-6) != math.floor(zooms[i - 1] + 1e-6)]
    step = total / 250
    wavers = sum(1 for a, b in zip(changes, changes[1:]) if (b - a) * step < 8 and math.floor(zooms[a - 1] + 1e-6) == math.floor(zooms[b] + 1e-6))
    ok("Fast legs: the zoom doesn't waver across a tile level", wavers <= 1, f"{len(changes)} level changes in {total:.0f} s, {wavers} back and forth: {[(round(i * step, 1), zooms[i]) for i in changes][:12]}")
    ctx.close()

    # Damping: on a serpentine, a steady camera follows the general direction instead of every bend.
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    data = save_project(page, "camera-steady.json")
    team = data["teams"][0]
    team["stopIds"] = team["stopIds"][:2]
    a = next(s for s in data["stops"] if s["id"] == team["stopIds"][0]); b = next(s for s in data["stops"] if s["id"] == team["stopIds"][1])
    a.update({"lat": 47.0, "lng": 11.0}); b.update({"lat": 47.3, "lng": 11.0})
    # A road that swings 2 km left and right every 1.5 km.
    track = [[47.0 + i * 0.3 / 400, 11.0 + 0.027 * math.sin(i / 400 * 2 * math.pi * 22)] for i in range(401)]
    leg = team["legs"][0]
    team["legs"] = [leg]
    leg.update({"mode": "gpx", "track": track, "duration": 20, "autoDuration": False, "hold": 0, "camera": "auto", "zoom": None, "keys": [], "zoomEnd": None, "shot": None, "event": ""})
    data["video"].update({"intro": 0, "outro": 0})
    data["video"]["camera"].update({"mode": "follow", "zoom": 12, "lookAhead": 0, "offsetX": 0, "offsetY": 0, "maxSpeed": 0})
    def sway(damping):
        data["video"]["camera"]["damping"] = damping
        load(page, data)
        open_preview(page); page.click("#play-button")
        xs = []
        for k in range(150, 851, 5):
            page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", k)
            xs.append(float(page.locator("#stage").get_attribute("data-center").split(",")[1]))
        page.click("#close-player")
        # Sideways swing of the camera: how far it goes left and right in total (degrees of longitude).
        return sum(abs(b - a) for a, b in zip(xs, xs[1:]))
    normal, steady = sway(0), sway(2.5)
    ok_step("Damping: a very steady camera sways far less on a serpentine", steady < normal * 0.35, f"sideways travel {normal:.4f}° normal, {steady:.4f}° very steady")
    page.click("#tab-video")
    section = page.locator("#camera-section")
    if not section.evaluate("d => d.open"): section.locator("summary").click()
    ok_step("Damping: the Camera section names it when folded", "very steady" in page.locator('[data-summary="camera"]').inner_text(), page.locator('[data-summary="camera"]').inner_text())
    ok_all("Damping: a very steady camera sways far less, the folded section names it")

    # Marker path: on the serpentine the marker rounds off the bends, and still stops exactly on the stops.
    wiggly = [[47.0 + i * 0.3 / 400, 11.0 + 0.0027 * math.sin(i / 400 * 2 * math.pi * 22)] for i in range(401)]
    swung = data["teams"][0]["legs"][0]["track"]
    data["teams"][0]["legs"][0]["track"] = wiggly
    def marker_path(smooth):
        data["video"]["traveler"]["smooth"] = smooth
        data["video"]["camera"].update({"damping": 2.5})
        load(page, data)
        open_preview(page); page.click("#play-button")
        def marker_at(k):
            stage_idle(page, lambda: scrub_to(page, k))
            x, y = page.locator("#stage").get_attribute("data-marker").split(",")
            return float(x), float(y)
        points = [marker_at(k) for k in range(300, 400, 2)]
        end = marker_at(1000)
        page.click("#close-player")
        xs = [p[0] for p in points]
        return max(xs) - min(xs), end
    exact_range, exact_end = marker_path(0)
    smooth_range, smooth_end = marker_path(70)
    ok_step("Marker path: a smooth marker swings and turns less on tight bends", smooth_range < exact_range * 0.6, f"sideways swing {exact_range:.0f} px exact, {smooth_range:.0f} px very smooth")
    ok_step("Marker path: it still arrives exactly on the stop", abs(exact_end[0] - smooth_end[0]) < 1.5 and abs(exact_end[1] - smooth_end[1]) < 1.5, f"{exact_end} exact, {smooth_end} smooth")
    page.click("#tab-video")
    section = page.locator("#route-section")
    if not section.evaluate("d => d.open"): section.locator("summary").click()
    ok_step("Marker path: the Route section names it when folded", "marker very smooth" in page.locator('[data-summary="route"]').inner_text(), page.locator('[data-summary="route"]').inner_text())
    ok_all("Marker path: a smooth marker rounds the bends, still arrives on the stop, the folded section names it")
    data["video"]["traveler"]["smooth"] = 0; data["video"]["camera"]["damping"] = 0
    data["teams"][0]["legs"][0]["track"] = swung

    # Turning with the route: a road south that swings a little, then a leg back north. The blend
    # between them turns half a circle; the wobbling heading must not flip the way round.
    turn = json.loads(json.dumps(data))
    team = turn["teams"][0]
    c = dict(next(s for s in turn["stops"] if s["id"] == team["stopIds"][0]), id="turn-c")
    turn["stops"].append(c)
    a = next(s for s in turn["stops"] if s["id"] == team["stopIds"][0]); b = next(s for s in turn["stops"] if s["id"] == team["stopIds"][1])
    a.update({"lat": 47.3, "lng": 11.0}); b.update({"lat": 47.0, "lng": 11.0}); c.update({"lat": 47.3, "lng": 11.06})
    team["stopIds"] = [a["id"], b["id"], c["id"]]
    south = [[47.3 - i * 0.3 / 400, 11.0 + 0.01 * math.sin(i / 400 * 2 * math.pi * 2.5)] for i in range(401)]
    north = [[47.0 + i * 0.3 / 100, 11.0 + 0.06 * i / 100] for i in range(101)]
    team["legs"] = [dict(team["legs"][0], track=south, duration=10), dict(team["legs"][0], track=north, duration=10)]
    turn["video"]["camera"].update({"damping": 0, "blend": 0.3})
    turn["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0, "turn": "route", "terrain": False})
    load(page, turn)
    open_preview(page); page.click("#play-button")
    bearings = []
    for k in range(330, 520, 2):
        page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", k)
        bearings.append(float(page.locator("#stage").get_attribute("data-bearing")))
    page.click("#close-player")
    steps = [abs((b - a + 540) % 360 - 180) for a, b in zip(bearings, bearings[1:])]
    total = abs(sum((b - a + 540) % 360 - 180 for a, b in zip(bearings, bearings[1:])))
    ok("Turning with the route: a half-circle blend to the next leg turns smoothly", max(steps) < 25 and total > 120, f"largest step {max(steps):.1f}°, turned {total:.0f}°, {[round(x) for x in bearings[::6]]}")
    ctx.close()

def suite_camera_detours(browser):
    """Camera detours (fly to a view, zoom on the marker) and circling a stop, frame by frame; parts, every team in view, cost."""
    load, fixed, px, jumps = load_project, fixed_legs, frame_px, frame_jumps
    sample = lambda times, total: camera_sample(page, times, total)
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    stops = fixed(save_project(page, "camera-stops.json"), seconds=6, hold=0)
    stops["video"].update({"intro": 0, "outro": 0, "headline": "", "subtitle": "", "legCaption": False, "progressBar": False})
    stops["video"]["camera"].update({"zoom": 10, "maxSpeed": 0, "damping": 0, "lookAhead": 0, "offsetX": 0, "offsetY": 0})
    stops["video"]["traveler"].update({"smooth": 0})
    stops["video"]["view3d"].update({"mode": "2d", "turn": "fixed", "terrain": False})
    stop_legs = stops["teams"][0]["legs"]
    for l in stop_legs: l.update({"easing": "linear", "waits": [], "keys": [], "cameraStops": []})
    stotal = 6 * len(stop_legs)
    place = {"look": "place", "center": [48.5, 15.5], "zoom": 8, "pitch": 0, "bearing": 0, "name": "Wachau"}
    # At 60 % of leg 1 (3.6 s): flies until 5.1 s, stays until 10.1 s (across the start of leg 2 at 6 s), back by 11.6 s.
    stop_legs[0]["cameraStops"] = [{"at": 0.6, "hold": 5, "flyIn": 1.5, "flyOut": 1.5, "view": place}]
    load(page, stops)
    open_preview(page); page.click("#play-button")
    times = [3.0 + 0.1 * i for i in range(95)]
    frames = sample(times, stotal)
    page.click("#close-player")
    hold = [f for t, f in zip(times, frames) if 5.25 < t < 9.95]
    ok_step("Camera detours: during the hold the camera stands still on its view, across the start of the next leg",
       len(hold) > 40 and all(abs(f["lat"] - 48.5) < 1e-5 and abs(f["lng"] - 15.5) < 1e-5 and abs(f["zoom"] - 8) < 1e-3 for f in hold), json.dumps(hold[:2]))
    ok_step("Camera detours: flying there and back the camera never jumps (0.1 s steps)", not jumps(frames) and px(frames[0], frames[5]) > 0, str(jumps(frames)))
    ok_all("Camera detours: the camera holds its view across the next leg's start, never jumps there and back")
    after = frames[-1]
    bare = json.loads(json.dumps(stops)); [l.pop("cameraStops") for l in bare["teams"][0]["legs"]]
    load(page, bare)
    open_preview(page); page.click("#play-button")
    plain = sample([times[0], times[5], times[-1], 20.0], stotal)
    page.click("#close-player")
    withstop = [frames[0], frames[5], frames[-1]]
    ok("Camera detours: before and after the stop the camera is the route camera, as in a file without stops",
       all(abs(a["lat"] - b["lat"]) < 1e-6 and abs(a["lng"] - b["lng"]) < 1e-6 and abs(a["zoom"] - b["zoom"]) < 1e-4 for a, b in zip(withstop, plain)), json.dumps([withstop, plain]))
    # Chase cam: the camera turns to the view's bearing and back without flipping round or jerking.
    chase_stops = json.loads(json.dumps(stops))
    chase_stops["video"]["view3d"].update({"mode": "free", "pitch": 60, "bearing": 0, "turn": "route"})
    chase_stops["teams"][0]["legs"][0]["cameraStops"][0]["view"].update({"pitch": 40, "bearing": 150})
    load(page, chase_stops)
    open_preview(page); page.click("#play-button")
    cframes = sample(times, stotal)
    page.click("#close-player")
    turns = [((b["bearing"] - a["bearing"] + 540) % 360) - 180 for a, b in zip(cframes, cframes[1:])]
    # Flights: 3.6–5.1 s and 10.1–11.6 s (steps from 3.0 s); a degree of the route's own wobble at their ends is allowed.
    fly_in = turns[7:21]; fly_out = turns[72:86]
    ok("Camera detours: with Chase cam the turn stays gentle and each flight turns one way round",
       max(abs(x) for x in turns) <= 10 and (min(fly_in) >= -1.5 or max(fly_in) <= 1.5) and (min(fly_out) >= -1.5 or max(fly_out) <= 1.5) and not jumps(cframes),
       f"largest {max(abs(x) for x in turns):.1f}°, in {[round(x) for x in fly_in]}, out {[round(x) for x in fly_out]}, jumps {jumps(cframes)}")
    # "Zoom in for a moment": the camera zooms in about the marker, so the marker stays where the route camera has it.
    zoomed = json.loads(json.dumps(stops))
    zoomed["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.6, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]
    load(page, zoomed)
    open_preview(page); page.click("#play-button")
    ztimes = [3.5 + 0.25 * i for i in range(22)]
    zf = sample(ztimes, stotal)
    page.click("#close-player")
    load(page, bare)
    open_preview(page); page.click("#play-button")
    zb = sample(ztimes, stotal)
    page.click("#close-player")
    miss = max(math.hypot(a["marker"][0] - b["marker"][0], a["marker"][1] - b["marker"][1]) for a, b in zip(zf, zb) if a["marker"] and b["marker"])
    rise = max(a["zoom"] - b["zoom"] for a, b in zip(zf, zb))
    ok("Camera detours: zooming in for a moment goes 2 closer and keeps the marker where it was on screen", abs(rise - 2) < 0.01 and miss < 1.5, f"zoom +{rise:.2f}, marker off by {miss:.2f} px")
    # A part that starts in the middle of a stop opens into the stop's view.
    parted = json.loads(json.dumps(stops))
    parted["video"]["cuts"] = [parted["teams"][0]["stopIds"][1]]
    parted["video"].update({"intro": 1, "partIntro": True})
    # The stop starts at 5.4 s, before the part (6 s): the part's opening flies into its flight, the hold follows.
    parted["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.9, "hold": 4, "flyIn": 1.5, "flyOut": 1.5, "view": place}]
    load(page, parted)
    open_preview(page); page.click("#play-button")
    page.select_option("#part-select", "1"); page.wait_for_timeout(300)
    plen = page.evaluate("() => { const t = document.querySelector('#time').textContent.split('/')[1].trim().split(':'); return Number(t[0]) * 60 + Number(t[1]); }")
    pf = sample([0.1 * i for i in range(40)], plen)
    page.click("#close-player")
    holding = [f for f in pf[20:39]]
    ok("Camera detours: a part that starts during a stop opens into the stop's view, without a jump",
       all(abs(f["lat"] - 48.5) < 1e-4 and abs(f["lng"] - 15.5) < 1e-4 for f in holding) and not jumps(pf), json.dumps(pf[18]) + str(jumps(pf)))
    # A camera step in a part's last pause holds to the end instead of moving on to the next part's leg.
    stepped = json.loads(json.dumps(stops))
    stepped["video"].update({"cuts": [stepped["teams"][0]["stopIds"][1]], "intro": 0, "outro": 0})
    stepped["teams"][0]["legs"][0].update({"hold": 4, "cameraStops": [], "shot": {"kind": "area", "name": "Area", "bounds": [47.0, 12.0, 48.0, 14.0]}})
    load(page, stepped)
    open_preview(page); page.click("#play-button")
    page.select_option("#part-select", "0"); page.wait_for_timeout(300)
    sf = sample([8.9, 9.4, 9.9], 10)
    page.click("#close-player")
    ok("Parts: a camera step in a part's last pause holds to the end of the part", max(px(sf[0], b) for b in sf[1:]) < 0.5 and abs(sf[0]["lat"] - 47.5) < 0.3, json.dumps(sf))
    # Circling the stop (orbit): on arrival at stop 2 (6 s; pause 10 s) the camera flies there in 0.5 s, turns over an 8 s hold
    # (6.5-14.5 s) and flies back (from 14.5 s). The bearing comes from start + turn * ease, never from a blend, so it can't flip.
    # The way back never turns faster than the circle (45°/s on average): 180° back takes 4 s, 90° 2 s, a whole circle has nothing to unwind.
    ORBIT_SPEED = 45
    def orbit_frames(turn_by, hold=8, mode="free", pause=10, at_times=None, fly_in=0.5, fly_out=2, extra=None):
        o = json.loads(json.dumps(stops))
        o["video"]["view3d"].update({"mode": mode, "pitch": 50, "bearing": 0, "turn": "fixed"})
        if extra: extra(o)
        o["teams"][0]["legs"][0]["hold"] = pause
        o["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": hold, "flyIn": fly_in, "flyOut": fly_out, "view": {"look": "stop", "turnBy": turn_by}}]
        load(page, o)
        open_preview(page); page.click("#play-button")
        ts = at_times or [5.5 + 0.1 * i for i in range(146)]
        fr = sample(ts, stotal + pause)
        page.click("#close-player")
        return ts, fr
    def turned(fr):
        return [((b["bearing"] - a["bearing"] + 540) % 360) - 180 for a, b in zip(fr, fr[1:])]
    results = {}
    for turn_by in [90, -90, 360, -360, 180, -180]:
        ts, fr = orbit_frames(turn_by)
        steps = turned(fr)
        hold_idx = [i for i, t in enumerate(ts[:-1]) if 6.55 < t < 14.45]
        out_idx = [i for i, t in enumerate(ts[:-1]) if t > 14.45]
        results[turn_by] = (ts, fr, steps, hold_idx, out_idx)
        during = sum(steps[i] for i in hold_idx)
        same_way = all(steps[i] * turn_by >= -0.05 for i in hold_idx)
        biggest = max(abs(steps[i]) for i in hold_idx)
        ok_step(f"Circling: a {turn_by:+d}° circle turns exactly that far over its hold, one way round, never faster than the cap allows",
           abs(during - turn_by) < 2 and same_way and biggest <= 1.5 * ORBIT_SPEED * 0.1 + 0.5, f"turned {during:.1f}°, largest step {biggest:.2f}°, same way {same_way}")
    ok_all("Circling: ±90°, ±180° and ±360° circles turn exactly that far over the hold, one way round, within the cap")
    ts, fr, steps, hold_idx, out_idx = results[90]
    hold_frames = [fr[i] for i in hold_idx]
    marks = [f["marker"] for f in hold_frames if f["marker"]]
    spread = max(math.hypot(m[0] - marks[0][0], m[1] - marks[0][1]) for m in marks) if marks else 999
    ok_step("Circling: the camera circles about the waiting marker, which stays put in the frame", len(marks) > 60 and spread < 3, f"spread {spread:.2f} px, {json.dumps(hold_frames[0])}")
    ok_step("Circling: flying there and back the camera never jumps (0.1 s steps)", not any(jumps(v[1]) for v in results.values()) and max(abs(x) for x in steps) < 10, f"{[jumps(v[1]) for v in results.values()]} largest turn {max(abs(x) for x in steps):.1f}°")
    ok_all("Circling: about the waiting marker, which stays put, never jumping there and back")
    back = {k: sum(v[2][i] for i in v[4]) for k, v in results.items()}
    ok_step("Circling: the way back unwinds 90° the short way, a whole circle needs none, half a circle goes on the way it turned",
       abs(back[90] + 90) < 3 and abs(back[-90] - 90) < 3 and abs(back[360]) < 3 and abs(back[-360]) < 3 and abs(back[180] - 180) < 3 and abs(back[-180] + 180) < 3, json.dumps({k: round(v, 1) for k, v in back.items()}))
    def still_turning(turn_by, at):
        ts, fr, steps = results[turn_by][:3]
        return max(abs(x) for t, x in zip(ts, steps) if at - 0.25 <= t <= at + 0.05)
    out_fast = {k: max(abs(v[2][i]) for i in v[4]) for k, v in results.items()}
    ok_step("Circling: half a circle takes at least 4 s back and never turns faster than the circle (45°/s, 1.6 x at the peak)",
       still_turning(180, 18.2) > 0.3 and still_turning(-180, 18.2) > 0.3 and out_fast[180] <= ORBIT_SPEED * 1.6 * 0.1 and out_fast[-180] <= ORBIT_SPEED * 1.6 * 0.1,
       f"at 18.2 s {still_turning(180, 18.2):.2f}° / {still_turning(-180, 18.2):.2f}° per step, fastest {out_fast[180]:.2f}° / {out_fast[-180]:.2f}° per 0.1 s")
    ok_step("Circling: a quarter circle takes 2 s back at the same speed, a whole circle has nothing to unwind",
       still_turning(90, 16.2) > 0.3 and out_fast[90] <= ORBIT_SPEED * 1.6 * 0.1 and out_fast[360] < 0.05 and out_fast[-360] < 0.05,
       f"at 16.2 s {still_turning(90, 16.2):.2f}°, fastest {out_fast[90]:.2f}°, whole circle {out_fast[360]:.3f}°")
    ok_all("Circling: the way back unwinds the short way at the circle's speed (half a circle 4 s, a quarter 2 s, a whole none)")
    # The timeline band of the half circle shows the way back as it plays (4 s, though the stop says 2).
    o180 = json.loads(json.dumps(stops)); o180["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0, "turn": "fixed"})
    o180["teams"][0]["legs"][0].update({"hold": 10, "cameraStops": [{"at": 1, "hold": 8, "flyIn": 0.5, "flyOut": 2, "view": {"look": "stop", "turnBy": 180}}]})
    load(page, o180)
    band = page.locator("#timeline .stop-mark").first
    band_style, band_title = band.get_attribute("style") or "", (band.get_attribute("aria-label") or "").replace("\u00a0", " ")
    ok("Circling: the timeline band of a half circle ends after its 4 s way back", "--out: 32.0%" in band_style and "back in 4 s" in band_title and "circles the stop 180°" in band_title, band_style + " / " + band_title)
    # Chase cam, the marker low in the frame: the camera circles about the marker's place on screen, so the short flight
    # there doesn't pull the marker to the middle (0.05 s steps).
    def chase(o):
        o["video"]["view3d"].update({"pitch": 60, "turn": "route"})
        o["video"]["camera"].update({"offsetY": 0.25})
    cts = [5.5 + 0.05 * i for i in range(40)]
    cts_, cfr = orbit_frames(90, hold=4, pause=6, at_times=cts, extra=chase)
    on_screen = [f["marker"] for t, f in zip(cts, cfr) if 5.95 <= t <= 7.0 and f["marker"]]
    slide = max(math.hypot(m[0] - on_screen[0][0], m[1] - on_screen[0][1]) for m in on_screen) if on_screen else 999
    ok("Circling: with Chase cam the flight there keeps the marker where the camera had it (no jolt to the middle)",
       len(on_screen) > 15 and slide < 6 and not jumps(cfr), f"marker moved {slide:.1f} px, {len(on_screen)} frames, jumps {jumps(cfr)}")
    # A short stay turns no faster than the cap: 1 s can turn 45° of the 360° asked.
    ts, fr = orbit_frames(360, hold=1, pause=3, at_times=[5.5 + 0.1 * i for i in range(50)])
    steps = turned(fr)
    short = sum(x for t, x in zip(ts, steps) if 6.5 <= t < 7.5)
    ok("Circling: a short stay turns only as far as the speed cap allows (45° in 1 s)", abs(short - ORBIT_SPEED) < 2, f"turned {short:.1f}°")
    # A flat video can't circle: the camera pushes in on the stop instead, with no turn.
    ts, fr = orbit_frames(90, mode="2d")
    hold_frames = [f for t, f in zip(ts, fr) if 6.5 <= t <= 14.5]
    ok("Circling: in a flat video the camera pushes in by 0.6 instead of turning",
       all(abs(f["bearing"]) < 0.01 for f in fr) and abs((hold_frames[-1]["zoom"] - hold_frames[0]["zoom"]) - 0.6) < 0.02 and not jumps(fr), f"zoom {hold_frames[0]['zoom']:.3f} -> {hold_frames[-1]['zoom']:.3f}")
    # A part that starts in the middle of a circle (cut at stop 2, 4 s pause, 6 s hold) opens into it
    # (its 1 s opening flies from the part's overview to the turned camera, so turn steps are checked after it).
    po = json.loads(json.dumps(stops))
    po["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0, "turn": "fixed"})
    po["video"].update({"cuts": [po["teams"][0]["stopIds"][1]], "intro": 1, "partIntro": True})
    po["teams"][0]["legs"][0]["hold"] = 4
    po["teams"][0]["legs"][0]["cameraStops"] = [{"at": 1, "hold": 6, "flyIn": 1, "flyOut": 2, "view": {"look": "stop", "turnBy": 180}}]
    load(page, po)
    open_preview(page); page.click("#play-button")
    page.select_option("#part-select", "1"); page.wait_for_timeout(300)
    plen = page.evaluate("() => { const t = document.querySelector('#time').textContent.split('/')[1].trim().split(':'); return Number(t[0]) * 60 + Number(t[1]); }")
    pf = sample([0.1 * i for i in range(45)], plen)
    page.click("#close-player")
    pturn = turned(pf)
    # The circle goes round stop 2 (where the marker waited), so the camera's centre keeps its distance from it.
    stop2 = next(st for st in stops["stops"] if st["id"] == stops["teams"][0]["stopIds"][1])
    round_stop = lambda f: px(f, {"lat": stop2["lat"], "lng": stop2["lng"], "zoom": f["zoom"]})
    ok("Circling: a part that starts during a circle opens into it and keeps turning, without a jump",
       max(abs(round_stop(f) - round_stop(pf[12])) for f in pf[12:28]) < 2 and sum(pturn[12:28]) > 10 and not jumps(pf) and max(abs(x) for x in pturn[10:]) < 10, f"{json.dumps(pf[15])} turned {sum(pturn[12:28]):.1f} jumps {jumps(pf)} largest {max(abs(x) for x in pturn):.1f}° (opening {max(abs(x) for x in pturn[:10]):.1f}°)")
    # Every team in view (race demo): a stop on a place takes the camera over; a zoom on a marker needs a followed team and is skipped.
    ctx.close()
    ctx, page = new_page(browser, **DESKTOP)
    teams_on(page)
    page.locator("text=Or start from the team race demo").click(); route_ready(page)
    race = fixed(save_project(page, "camera-stops-race.json"), seconds=6, hold=0)
    race["video"]["camera"].update({"zoom": 10, "maxSpeed": 0})
    race["video"].update({"follow": "all", "switches": [], "intro": 0, "outro": 0, "news": "note"})
    rtotal = max(6 * len(t["legs"]) for t in race["teams"])
    rl = race["teams"][0]["legs"][0]
    seconds0 = rl["duration"]
    rl["easing"] = "linear"; rl["waits"] = []
    rl["cameraStops"] = [{"at": 0.4, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": place}]
    race["teams"][0]["legs"][1].update({"easing": "linear", "waits": [], "cameraStops": [{"at": 0.5, "hold": 2, "flyIn": 1, "flyOut": 1, "view": {"look": "marker", "zoomBy": 2}}]})
    load(page, race)
    open_preview(page); page.click("#play-button")
    took = sample([0.4 * seconds0 + 2.5], rtotal)[0]
    skipped = sample([seconds0 + 0.5 * race["teams"][0]["legs"][1]["duration"] + 1.5], rtotal)[0]
    page.click("#close-player")
    race_plain = json.loads(json.dumps(race)); race_plain["teams"][0]["legs"][0]["cameraStops"] = []; race_plain["teams"][0]["legs"][1]["cameraStops"] = []
    load(page, race_plain)
    open_preview(page); page.click("#play-button")
    plain_skip = sample([seconds0 + 0.5 * race["teams"][0]["legs"][1]["duration"] + 1.5], rtotal)[0]
    page.click("#close-player")
    ok("Camera detours: with every team in view a stop on a place takes the camera over; a zoom on a marker is skipped",
       abs(took["lat"] - 48.5) < 1e-4 and abs(took["zoom"] - 8) < 1e-3 and abs(skipped["zoom"] - plain_skip["zoom"]) < 1e-4 and abs(skipped["lat"] - plain_skip["lat"]) < 1e-6, json.dumps([took, skipped, plain_skip]))
    # Cost: four stops on the race demo keep frames well under three times as slow.
    def frame_cost(project):
        load(page, project)
        open_preview(page); page.click("#play-button")
        cost = page.evaluate("""n => { const s = document.querySelector('#scrubber'); const t0 = performance.now();
          for (let i = 0; i < n; i++) { s.value = String(100 + i * 17); s.dispatchEvent(new Event('input')); } return performance.now() - t0; }""", 40)
        page.click("#close-player")
        return cost
    four = json.loads(json.dumps(race)); four["video"]["follow"] = race["teams"][0]["id"]
    four["teams"][0]["legs"][0]["cameraStops"] = [{"at": a, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": place if k % 2 else {"look": "marker", "zoomBy": 2}} for k, a in enumerate([0.2, 0.4, 0.6, 0.8])]
    none = json.loads(json.dumps(four)); none["teams"][0]["legs"][0]["cameraStops"] = []
    frame_cost(none)
    base_cost, stop_cost = frame_cost(none), frame_cost(four)
    ok("Camera detours: four stops keep scrubbing under three times as slow", stop_cost < 3 * base_cost, f"{base_cost:.0f} ms without, {stop_cost:.0f} ms with four stops (40 frames)")
    # Circling needs a followed team: with every team in view, or following another team (its perspective), it is skipped.
    orbit_race = json.loads(json.dumps(race_plain))
    orbit_race["video"]["view3d"].update({"mode": "free", "pitch": 50, "bearing": 0, "turn": "fixed"})
    plain3d = json.loads(json.dumps(orbit_race))
    orbit_race["teams"][0]["legs"][0].update({"hold": 4, "cameraStops": [{"at": 1, "hold": 3, "flyIn": 1, "flyOut": 2, "view": {"look": "stop", "turnBy": 90}}]})
    plain3d["teams"][0]["legs"][0]["hold"] = 4
    def race_at(project, follow):
        p = json.loads(json.dumps(project)); p["video"]["follow"] = follow
        load(page, p)
        open_preview(page); page.click("#play-button")
        length = page.evaluate("() => { const t = document.querySelector('#time').textContent.split('/')[1].trim().split(':'); return Number(t[0]) * 60 + Number(t[1]); }")
        f = sample([seconds0 + 2.5], length)[0]
        page.click("#close-player")
        return f
    other = race["teams"][1]["id"]
    seen = {k: race_at(orbit_race, k) for k in ["all", other, race["teams"][0]["id"]]}
    base = {k: race_at(plain3d, k) for k in ["all", other, race["teams"][0]["id"]]}
    same = lambda a, b: abs(a["lat"] - b["lat"]) < 1e-6 and abs(a["zoom"] - b["zoom"]) < 1e-4 and abs(a["bearing"] - b["bearing"]) < 0.01
    ok("Circling: skipped with every team in view and in another team's perspective, played when following its team",
       same(seen["all"], base["all"]) and same(seen[other], base[other]) and not same(seen[race["teams"][0]["id"]], base[race["teams"][0]["id"]]), json.dumps([seen, base]))
    ctx.close()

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
        page.locator("#camera-presets .preset-button", has_text=name).click(); page.wait_for_timeout(300)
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

def suite_creator_camera(browser):
    """Creators: camera presets, zoom names, the frame guide's dot and look-ahead, camera moves on a leg and from the preview, the waits fold."""
    load, scrub, zoom_at = creator_helpers()

    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    ok("Zoom names: the map's zoom readout says what it shows", "(" in page.inner_text("#zoom-readout"), page.inner_text("#zoom-readout"))
    page.click("#tab-video"); page.set_viewport_size({"width": 1000, "height": 600}); page.wait_for_timeout(700)
    box0 = page.evaluate("(() => { const r = document.querySelector('#frame-box').getBoundingClientRect(); return Math.min(r.width, r.height); })()")
    shown0 = float(page.inner_text("#zoom-readout").split("Zoom ")[1].split(" ")[0])
    page.evaluate("document.querySelector('#camera-map-zoom').click()"); page.wait_for_timeout(200)
    z0 = save_project(page, "creator-map-zoom.json")["video"]["camera"]["zoom"]
    ok("Use map zoom: the video's zoom is what the frame guide shows (the map's zoom raised to the frame's size, in half steps)", math.log2(540 / box0) > 0.4 and z0 * 2 == round(z0 * 2) and abs(z0 - (shown0 + math.log2(540 / box0))) < 0.35, f"{z0} vs {shown0} + log2(540/{box0})")
    set_bound(page, "video.camera.zoom", 6); page.set_viewport_size({"width": 1440, "height": 900}); page.wait_for_timeout(500)
    presets = page.locator("#camera-presets .preset-button")
    ok_step("Camera presets: four camera styles in view in the Video tab", presets.count() == 4 and presets.nth(0).is_visible(), str(presets.count()))
    hint = page.inner_text("#camera-preset-hint")
    ok_step("Camera presets: the standard camera is named, not called your own", "standard camera" in hint and "Your own" not in hint, hint)
    ok_all("Camera presets: four in view, the standard camera named")
    presets.filter(has_text="Chase cam").click(); page.wait_for_timeout(300)
    status_now, status_box = page.inner_text("#status"), page.locator("#status").bounding_box()
    status_seen = page.locator("#status").is_visible()
    data = save_project(page, "creator-chase.json")
    ok_step("Camera presets: one click sets the camera and the 3D angle", data["video"]["view3d"]["mode"] == "free" and data["video"]["view3d"]["turn"] == "route" and data["video"]["camera"]["zoom"] == 13,
       json.dumps({"view3d": data["video"]["view3d"], "zoom": data["video"]["camera"]["zoom"]}))
    ok_step("Status: a message shows on the Video tab too, inside the screen", status_seen and "Camera: Chase cam" in status_now and 0 <= status_box["y"] < 900, status_now)
    ok_step("Camera presets: the chosen style is marked", presets.filter(has_text="Chase cam").get_attribute("aria-pressed") == "true" and presets.filter(has_text="Cinematic").get_attribute("aria-pressed") == "false")
    ok_all("Camera presets: one click sets camera and 3D angle, marks the style and says so in the status")
    section = page.locator("#camera-section")
    if not section.evaluate("d => d.open"): section.locator("summary").click()
    words = section.locator("output.stepper-words").first.inner_text()
    ok("Zoom names: the camera zoom says what it shows", words == "District", words)
    ok_step("Camera: the camera section links to tilt and turn", "turns with the route" in page.inner_text("#camera-angle-value"), page.inner_text("#camera-angle-value"))
    page.click("#camera-angle-open"); page.wait_for_timeout(400)
    ok_step("Camera: the link opens Map style → 3D view", page.locator("#panel-style").is_visible() and page.locator("#style-panel details.view3d").evaluate("d => d.open"))
    ok_all("Camera: the camera section links to tilt and turn in Map style → 3D view")
    page.click("#tab-video")
    presets.filter(has_text="Close follow").click(); page.wait_for_timeout(300)
    ok("Camera presets: a flat preset brings the map back to 2D", "flat" in page.inner_text("#camera-angle-value"), page.inner_text("#camera-angle-value"))
    ok("Camera presets: a matching style needs no words under the cards", page.locator("#camera-preset-hint").is_hidden(), page.inner_text("#camera-preset-hint"))
    # The frame guide shows where a following camera keeps the marker, and its look-ahead.
    set_bound(page, "video.camera.offsetX", "-0.2"); set_bound(page, "video.camera.lookAhead", "0.15")
    # The dot slides to its place (a CSS transition); on a busy machine that takes longer than its 0.15 s.
    wait_ok(page, """(() => { const f = document.querySelector('#frame-box').getBoundingClientRect(), m = document.querySelector('#frame-marker').getBoundingClientRect();
        return Math.abs((m.left - f.left) / f.width - 0.3) < 0.01; })()""", 3000)
    box_w = page.locator("#frame-box").evaluate("e => e.getBoundingClientRect().width")
    box_l = page.locator("#frame-box").evaluate("e => e.getBoundingClientRect().left")
    mark_x = page.locator("#frame-marker").evaluate("e => e.getBoundingClientRect().left")
    ahead = page.locator("#frame-ahead").evaluate("e => e.getBoundingClientRect().width")
    ok_step("Frame guide: a dot shows where the marker sits in the frame", not page.locator("#frame-marker").evaluate("e => e.hidden") and abs((mark_x - box_l) / box_w - 0.3) < 0.02, f"{(mark_x - box_l) / box_w:.3f} of the frame width")
    ok_step("Frame guide: a circle shows how far the camera looks ahead", abs(ahead / box_w - 0.3) < 0.03, f"{ahead / box_w:.3f}")
    ok_all("Frame guide: a dot where the marker sits, a circle for the look-ahead")
    ok("Camera presets: changed values mean your own camera", page.locator("#camera-presets [aria-pressed=true]").count() == 0 and "Your own" in page.inner_text("#camera-preset-hint"))
    set_bound(page, "video.camera.offsetX", "-0.3"); set_bound(page, "video.camera.lookAhead", "0.25"); page.wait_for_timeout(300)
    edge = page.locator("#camera-edge-warning")
    ok_step("Frame guide: a marker far off the middle with look-ahead warns that it can leave the frame", edge.is_visible() and "left" in edge.inner_text() and "is-out" in page.locator("#frame-ahead").get_attribute("class"), edge.inner_text() if edge.is_visible() else "no warning")
    snap(page, path=f"{OUT}/creator-edge.png")
    page.click("#camera-center"); page.wait_for_timeout(300)
    ok_step("Frame guide: back to the middle clears the warning", not edge.is_visible() and "is-out" not in (page.locator("#frame-ahead").get_attribute("class") or ""))
    ok_all("Frame guide: warns when the marker can leave the frame, back to the middle clears it")
    section.locator("summary").click(); page.wait_for_timeout(200)
    ok("Frame guide: the dot shows only while the camera settings are open", page.locator("#frame-marker").evaluate("e => e.hidden"))

    # Camera moves along a leg.
    page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    moves = leg.locator("details.camera-moves")
    ok_step("Camera moves: folded on a leg without moves, saying so", moves.is_visible() and not moves.evaluate("d => d.open") and "none" in moves.locator("summary").inner_text(), moves.locator("summary").inner_text())
    moves.locator("summary").click()
    moves.locator("text=Add a camera move").click(); page.wait_for_timeout(200)
    key = moves.locator(".camera-key")
    key.locator('input[type=checkbox]').first.check(); page.wait_for_timeout(200)
    data = save_project(page, "creator-moves.json")
    keys = data["teams"][0]["legs"][0]["keys"]
    ok_step("Camera moves: adding one gives a move halfway with a zoom", key.count() == 1 and len(keys) == 1 and keys[0]["at"] == 0.5 and keys[0]["zoom"] is not None and "1 move" in moves.locator("summary").inner_text(), json.dumps(keys))
    moves.locator("text=Add a camera move").click(); page.wait_for_timeout(200)
    keys = save_project(page, "creator-moves2.json")["teams"][0]["legs"][0]["keys"]
    ok_step("Camera moves: a second move doesn't land on the first one", len(keys) == 2 and keys[0]["at"] != keys[1]["at"], json.dumps(keys))
    flag = leg.locator(".leg-pill-moves").inner_text() + " | " + leg.locator(".leg-said").text_content()
    ok_step("Camera moves: the leg row says it has moves", flag.startswith("2 |") and "2 camera moves" in flag and "🎥" not in flag, flag)
    ticks = page.locator("#timeline .move-tick")
    ok_step("Camera moves: the timeline marks where each move is", ticks.count() == 2 and (ticks.first.get_attribute("aria-label") or "").startswith("Camera move 1"), str(ticks.count()))
    ok_all("Camera moves: the fold adds moves apart from each other, the leg row and the timeline mark them")
    leg.locator("select:has(option[value=overview])").select_option("overview"); page.wait_for_timeout(200)
    note = leg.locator("p.hint", has_text="camera moves")
    ok("Camera moves: kept with a note when the leg stops following", note.is_visible() and not moves.is_visible() and "follows the marker" in note.inner_text(), note.inner_text() if note.count() else "no note")
    leg.locator("select:has(option[value=overview])").select_option("auto"); page.wait_for_timeout(200)

    # Waits along a leg: folded and empty by default; adding one carries the camera moves over to the leg's time.
    waits = leg.locator("details.leg-waits")
    ok_step("Waits: folded on a leg without waits, saying so", waits.is_visible() and not waits.evaluate("d => d.open") and "none" in waits.locator("summary").inner_text(), waits.locator("summary").inner_text())
    waits.locator("summary").click()
    waits.locator("text=Add a wait").click(); page.wait_for_timeout(200)
    saved = save_project(page, "creator-waits.json")["teams"][0]["legs"]
    ok_step("Waits: adding one gives a 2 s wait halfway, shown on the folded row", saved[0]["waits"] == [{"at": 0.5, "seconds": 2, "note": ""}] and "1 wait, 2 s" in waits.locator("summary").inner_text(), json.dumps(saved[0]["waits"]) + " " + waits.locator("summary").inner_text())
    ok_all("Waits: folded and empty, adding one gives a 2 s wait halfway")
    ok_step("Waits: the camera moves now count in the leg's time, and say so",
       [k["at"] for k in saved[0]["keys"]] != [k["at"] for k in keys] and moves.locator(".moves-in-time").is_visible(), json.dumps([k["at"] for k in saved[0]["keys"]]))
    ok_step("Waits: the timeline marks the wait", page.locator("#timeline .wait-mark").count() == 1)
    ok_all("Waits: the moves now count in the leg's time, the timeline marks the wait")
    waits.locator('button[aria-label="More How long wait 1 is"]').click(); page.wait_for_timeout(200)
    ok_step("Waits: a longer wait updates the folded row", "1 wait, 2.5 s" in waits.locator("summary").inner_text(), waits.locator("summary").inner_text())
    waits.locator('button[aria-label="Less How long wait 1 is"]').click(); page.wait_for_timeout(200)
    caption = waits.locator('input[aria-label="Caption of wait 1"]')
    caption.fill("  Lunch in Lyon  "); caption.dispatch_event("change"); page.wait_for_timeout(200)
    snap(leg, path=f"{OUT}/creator-wait-fold.png")
    noted = save_project(page, "creator-waits-note.json")["teams"][0]["legs"][0]["waits"]
    ok_step("Waits: a caption is typed in the wait's row and saved trimmed", noted == [{"at": 0.5, "seconds": 2, "note": "Lunch in Lyon"}] and caption.input_value() == "  Lunch in Lyon  " and caption.get_attribute("maxlength") == "60", json.dumps(noted))
    waits.locator('button[aria-label="Remove wait 1"]').click(); page.wait_for_timeout(200)
    saved = save_project(page, "creator-waits-gone.json")["teams"][0]["legs"]
    ok_step("Waits: removing the last one folds back to none and the moves to the way",
       saved[0]["waits"] == [] and "none" in waits.locator("summary").inner_text() and all(abs(a["at"] - b["at"]) < 0.025 for a, b in zip(saved[0]["keys"], keys)),
       json.dumps([k["at"] for k in saved[0]["keys"]]))
    ok_all("Waits: longer, a caption saved trimmed, removing the last folds back")
    # Legs joined at a bend point keep their waits in step (shares of the whole run).
    stop_menu(page, 1, "Hide marker"); page.wait_for_timeout(300)
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    waits = leg.locator("details.leg-waits")
    if not waits.evaluate("d => d.open"): waits.locator("summary").click()
    waits.locator("text=Add a wait").click(); page.wait_for_timeout(200)
    saved = save_project(page, "creator-waits-run.json")["teams"][0]["legs"]
    ok("Waits: legs joined at a bend point keep the same waits", saved[0]["waits"] == saved[1]["waits"] == [{"at": 0.5, "seconds": 2, "note": ""}], json.dumps([saved[0]["waits"], saved[1]["waits"]]))
    stop_menu(page, 1, "Show marker"); page.wait_for_timeout(300)


    # The camera follows its moves: zoom out halfway, then look at a place far away (the marker leaves the frame).
    creator_trip(data)
    first = data["teams"][0]["legs"][0]
    first["keys"] = [{"at": 0.5, "zoom": 7, "angle": None, "look": None}]
    total = 4 * len(data["teams"][0]["legs"])
    load(page, data)
    open_preview(page); page.click("#play-button")
    early, late = zoom_at(page, 0.3, total), zoom_at(page, 3.0, total)
    page.click("#close-player")
    ok("Camera moves: the zoom changes where the move is", abs(early - 10) < 0.1 and abs(late - 7) < 0.1, f"at 8 %: {early}, at 75 %: {late}")

    # A camera move added in the preview, at the moment on screen, with its zoom changed live.
    first["keys"] = []
    load(page, data)
    open_preview(page); page.click("#play-button")
    scrub(page, 2.0, total)
    page.locator("#player").press("m"); page.wait_for_timeout(200)
    bar = page.locator("#move-bar")
    add_here = bar.get_by_role("button", name="Camera move", exact=True)
    ok_step("Preview moves: M opens the move bar at this moment", bar.is_visible() and add_here.is_visible() and "leg 1 ·" in bar.locator(".moment-head").inner_text().lower(), bar.inner_text())
    # The tool is "Moment" (it does more than camera moves), outlined while its bar is open.
    mb = page.locator("#move-button")
    ok("Preview: the bar's tool is called Moment and is outlined while its bar is open",
       mb.get_attribute("aria-label") == "This moment" and (mb.get_attribute("title") or "").startswith("This moment:") and mb.get_attribute("aria-expanded") == "true"
       and mb.evaluate("b => getComputedStyle(b).outlineStyle") == "solid", f"{mb.get_attribute('aria-label')} / {mb.evaluate('b => getComputedStyle(b).outlineStyle')}")
    zoom_before = float(page.inner_text("#camera-zoom").split("Zoom ")[1].split(" ")[0])
    add_here.click(); page.wait_for_timeout(300)
    zoom_added = float(page.inner_text("#camera-zoom").split("Zoom ")[1].split(" ")[0])
    ok_step("Preview moves: a new move keeps the zoom on screen", "Move 1" in bar.inner_text() and abs(zoom_added - zoom_before) < 0.3, f"{zoom_before} → {zoom_added}")
    for _ in range(4): bar.locator('button[aria-label="Less Zoom of move 1"]').click()
    page.wait_for_timeout(300)
    zoom_changed = float(page.inner_text("#camera-zoom").split("Zoom ")[1].split(" ")[0])
    snap(page, path=f"{OUT}/creator-move-bar.png")
    ok_step("Preview moves: changing its zoom shows at once", zoom_changed < zoom_added - 1, f"{zoom_added} → {zoom_changed}")
    ok_all("Preview moves: M opens the bar, a new move keeps the zoom and changes it live")
    page.click("#close-player"); page.wait_for_timeout(300)
    keys = save_project(page, "creator-preview-move.json")["teams"][0]["legs"][0]["keys"]
    ok_step("Preview moves: the move is saved on the leg where it was added", len(keys) == 1 and 0.2 < keys[0]["at"] < 0.8 and keys[0]["zoom"] is not None and keys[0]["zoom"] <= zoom_before - 1.5, json.dumps(keys))
    snap(page, path=f"{OUT}/creator-move-tick.png")
    ok_step("Preview moves: the timeline marks it", page.locator("#timeline .move-tick").count() == 1)
    open_preview(page); page.click("#play-button")
    scrub(page, 2.0, total)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    bar.get_by_role("button", name="Remove move 1").click(); page.wait_for_timeout(200)
    ok_step("Preview moves: Remove takes it away again", add_here.is_visible(), bar.inner_text())
    ok_all("Preview moves: saved on its leg, marked on the timeline, removed again")
    page.click("#close-player"); page.wait_for_timeout(300)
    _m = _I.new("RGB", (64, 64), (255, 0, 255)); _b = _io.BytesIO(); _m.save(_b, "PNG")
    data["teams"][0]["image"] = "data:image/png;base64," + _b64.b64encode(_b.getvalue()).decode()
    first["keys"] = [{"at": 0.3, "zoom": None, "angle": None, "look": {"name": "Far away", "lat": 40.0, "lng": 0.0}}]
    load(page, data)
    def pink_at(seconds):
        open_preview(page); page.click("#play-button")
        scrub(page, seconds, total); page.wait_for_timeout(1200)
        with page.expect_download(timeout=int(20000 * SLOW)) as dl:
            page.click("#still-button")
        path = f"{OUT}/creator-look-{seconds}.png"; dl.value.save_as(path)
        page.click("#close-player")
        img = _I.open(path).convert("RGB").resize((320, 180))
        return sum(1 for y in range(180) for x in range(320) if img.getpixel((x, y)) == (255, 0, 255))
    before, looking = pink_at(0.4), pink_at(3.5)
    ok("Camera moves: looking at a place lets the marker leave the frame", before > 0 and looking == 0, f"marker pixels before {before}, while looking away {looking}")
    ctx.close()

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
    page.click("#more-exports"); page.wait_for_timeout(300)
    with page.expect_download() as dl:
        page.locator("#exports-panel button", has_text="Markers (CSV)").click()
    dl.value.save_as(f"{OUT}/creator-wait-markers.csv")
    import csv as _csv
    rows = [r for r in _csv.DictReader(open(f"{OUT}/creator-wait-markers.csv", encoding="utf-8")) if r["Kind"] == "wait"]
    ok_step("Wait captions: the markers CSV lists them where the wait starts", len(rows) == 1 and rows[0]["Name"] == "Lunch in Lyon" and abs(float(rows[0]["Seconds"]) - 1.25) < 0.05, json.dumps(rows))
    ok_all("Wait captions: a banner while the marker waits, a row in the markers CSV")
    page.keyboard.press("Escape"); page.wait_for_timeout(200)
    page.click("#close-player"); page.wait_for_timeout(300)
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
    page.click("#close-player"); page.wait_for_timeout(300)
    ok_step("Wait captions: with the trip clock too", early == "" and during == "Ferry", f"{early!r} {during!r}")
    ok_all("Waits with the trip clock: hatched where they happen, the caption shows")
    first["waits"] = []
    # Adding a wait at the moment on screen, from the preview's 🎥 bar (the leg has two camera moves).
    load(page, data)
    open_preview(page); page.click("#play-button")
    scrub(page, 0.05, total)
    page.click("#move-button"); page.wait_for_timeout(200)
    ok_step("Preview waits: no wait right at the start of a leg, and the bar says why", "only just set off" in bar.inner_text() and bar.locator(".wait-add").count() == 0, bar.inner_text())
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None; page.wait_for_timeout(200)
    adder = bar.locator(".wait-add")
    ok_step("Preview waits: the bar offers to stop the marker here", adder.is_visible() and adder.inner_text().strip() == "Wait 2 s", bar.inner_text())
    adder.click(); page.wait_for_timeout(300)
    ok_step("Preview waits: after adding, the preview stands in the new wait, which can be removed",
       "Wait 1 · leg 1 at" in bar.inner_text() and bar.get_by_role("button", name="Remove wait 1").count() == 1 and "stayed where the marker is" in bar.inner_text(), bar.inner_text())
    ok_all("Preview waits: none at a leg's start, the bar offers one, the preview stands in it")
    def marker_now(seconds):
        stage_idle(page, lambda: scrub(page, seconds, total))
        return [float(v) for v in page.locator("#stage").get_attribute("data-center").split(",")]
    a, b = marker_now(1.1), marker_now(1.9)
    page.click("#close-player"); page.wait_for_timeout(700)
    added = save_project(page, "creator-preview-wait.json")["teams"][0]["legs"][0]
    ok_step("Preview waits: a 2 s wait where the marker was, and it stands still there", len(added["waits"]) == 1 and abs(added["waits"][0]["at"] - 0.156) < 0.011
       and added["waits"][0]["seconds"] == 2 and abs(a[0] - b[0]) + abs(a[1] - b[1]) < 1e-4, json.dumps(added["waits"]) + f" {a} {b}")
    ok_step("Preview waits: the leg's camera moves were carried over to its time", [k["at"] for k in added["keys"]] != [0.3, 0.6], json.dumps([k["at"] for k in added["keys"]]))
    ok_step("Preview waits: the timeline marks it", page.locator("#timeline .wait-mark").count() == 1)
    ok_all("Preview waits: a 2 s wait where the marker was, moves carried over, marked on the timeline")
    page.click("#undo-button"); page.wait_for_timeout(500)
    undone = save_project(page, "creator-preview-wait-undo.json")["teams"][0]["legs"][0]
    ok("Preview waits: one Undo takes the wait back, moves and all", undone["waits"] == [] and [k["at"] for k in undone["keys"]] == [0.3, 0.6], json.dumps(undone["waits"]))
    open_preview(page); page.click("#play-button")
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None; page.wait_for_timeout(200)
    bar.locator(".wait-add").click(); page.wait_for_timeout(300)
    # In the wait, its length and caption change in place.
    bar.locator('button[aria-label="More How long wait 1 is"]').click(); page.wait_for_timeout(200)
    note = bar.locator('input[aria-label="Caption of wait 1"]'); note.fill("Ferry ride"); note.dispatch_event("change"); page.wait_for_timeout(300)
    banner = page.locator("#stage").get_attribute("data-banner")
    still_here = "Wait 1 ·" in bar.inner_text()
    snap(page, path=f"{OUT}/creator-wait-bar.png")
    page.click("#close-player"); page.wait_for_timeout(700)
    edited = save_project(page, "creator-preview-wait-edit.json")["teams"][0]["legs"][0]["waits"]
    ok("Preview waits: the bar changes the wait's length and caption in place", len(edited) == 1 and edited[0]["seconds"] == 2.5 and edited[0]["note"] == "Ferry ride"
       and banner == "Ferry ride" and still_here, json.dumps(edited) + f" {banner!r}")
    open_preview(page); page.click("#play-button")
    scrub(page, 1.0, total); page.click("#move-button") if not bar.is_visible() else None; page.wait_for_timeout(200)
    bar.get_by_role("button", name="Remove wait").click(); page.wait_for_timeout(300)
    ok_step("Preview waits: Remove wait takes it away again", bar.get_by_role("button", name="Remove wait 1").count() == 0 and "Wait 1 ·" not in bar.inner_text(), bar.inner_text())
    page.click("#close-player"); page.wait_for_timeout(300)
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
    page.click("#close-player"); page.wait_for_timeout(700)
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
        page.set_viewport_size({"width": width, "height": height}); page.wait_for_timeout(300)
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
    page.set_viewport_size({"width": 1440, "height": 900}); page.wait_for_timeout(300)
    page.click("#close-player"); page.wait_for_timeout(300)
    load(page, cs)
    open_preview(page); page.click("#play-button")
    scrub(page, 0.5, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    ok_step("Camera detours: not during the opening, and the bar says why", "not during the opening or ending" in bar.inner_text() and bar.locator(".stop-hold").count() == 0, bar.inner_text())
    # The bar's heading says when and where; what can't be here is said once, on one reason line.
    head = bar.locator(".moment-head").inner_text() if bar.locator(".moment-head").count() else ""
    whys = bar.locator(".moment-why").count()
    ok("Moment bar: the heading names the time and the opening; one reason line, not one per kind",
       head.startswith("At 0:00.") and "Opening" in head and whys == 1 and bar.inner_text().count("opening") == 1, f"{head!r} / {whys} reason lines / {bar.inner_text()!r}")
    scrub(page, 3.0, ctotal); page.wait_for_timeout(200)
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
    bar.locator(".stop-hold").click(); page.wait_for_timeout(300)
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
    page.click("#close-player"); page.wait_for_timeout(700)
    added = save_project(page, "creator-camera-stop.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Camera detours: a 3 s stop on the view that was on screen, where the marker was", len(added) == 1 and added[0]["view"]["look"] == "place" and added[0]["hold"] == 3 and abs(added[0]["at"] - 0.5) < 0.03 and "center" in added[0]["view"], json.dumps(added))
    mark = page.locator("#timeline .stop-mark")
    ok_step("Camera detours: the timeline shows a detour holding a view", mark.count() == 1 and mark.get_attribute("data-kind") == "hold", str(mark.count()))
    page.click("#undo-button"); page.wait_for_timeout(500)
    ok_step("Camera detours: one Undo takes the stop back", save_project(page, "creator-camera-stop-undo.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Camera detours: a 3 s stop on the view on screen, marked on the timeline, one Undo takes it back")
    open_preview(page); page.click("#play-button")
    scrub(page, 3.0, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    bar.locator(".stop-hold").click(); page.wait_for_timeout(300)
    bar.locator('button[aria-label="More How long camera detour 1 stays"]').click(); page.wait_for_timeout(200)
    bar.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click(); page.wait_for_timeout(200)
    still_in = "Camera detour 1 ·" in bar.inner_text()
    page.click("#close-player"); page.wait_for_timeout(700)
    edited = save_project(page, "creator-camera-stop-edit.json")["teams"][0]["legs"][0]["cameraStops"]
    ok("Camera detours: the bar changes how long it stays and flies back, in place", len(edited) == 1 and edited[0]["hold"] == 3.5 and edited[0]["flyOut"] == 2 and still_in, json.dumps(edited))
    open_preview(page); page.click("#play-button")
    scrub(page, 10.6, ctotal)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    bar.locator(".stop-zoom").click(); page.wait_for_timeout(300)
    zoom_text = bar.inner_text()
    bar.get_by_role("button", name="Remove camera detour 1").click(); page.wait_for_timeout(300)
    gone_text = bar.inner_text()
    zoom_back = bar.locator(".stop-zoom").count() == 1
    page.click("#close-player"); page.wait_for_timeout(700)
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
    stop_menu(page, 1, "Remove stop"); page.wait_for_timeout(300)
    ok("Camera detours: removing a stop says its leg's camera stops went too", "camera detour went with the leg" in page.inner_text("#status"), page.inner_text("#status"))
    # A bend point shown again splits the leg: the camera stops stay with the first part only.
    bent = json.loads(json.dumps(cs))
    hidden = bent["teams"][0]["stopIds"][1]
    for s in bent["stops"]:
        if s["id"] == hidden: s["showMarker"] = False
    stop_copy = [{"at": 0.3, "hold": 3, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]
    bent["teams"][0]["legs"][0]["cameraStops"] = stop_copy; bent["teams"][0]["legs"][1]["cameraStops"] = stop_copy
    load(page, bent)
    stop_menu(page, 1, "Show marker"); page.wait_for_timeout(500)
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
    fold.locator(".stop-add").click(); page.wait_for_timeout(200)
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
    stays_in.fill("12.5"); page.wait_for_timeout(100)
    plus_after = fold.locator('button[aria-label="More How long camera detour 1 stays"]').bounding_box()["x"]
    typed_gap = stays_in.evaluate(UNIT_GAP)
    stays_in.fill("2"); stays_in.dispatch_event("change"); page.wait_for_timeout(200)
    ok_step("Steppers: typing a longer number widens it, the unit stays beside it and + stays put", abs(plus_after - plus_before) < 0.5 and 0 <= typed_gap <= 6, f"+ moved {plus_after - plus_before:.1f} px, gap {typed_gap:.1f}")
    ok_step("Steppers: digits and the + sit in the middle of their boxes (within 1.5 px)", abs(digits) <= 1.5 and abs(plus) <= 1.5, f"digits {digits:+.1f} px, plus {plus:+.1f} px")
    ok_all("Steppers (fold): the unit inside the box right after the digits, widening in place, digits and + centred")
    fold.locator('button[aria-label="Remove camera detour 1"]').click(); page.wait_for_timeout(300)
    gone = stops_of("creator-stoplist-trash.json")
    page.click("#undo-button"); page.wait_for_timeout(500)
    ok("Icons: the trash button removes the detour, and one Undo brings it back", gone == [] and len(stops_of("creator-stoplist-trash-undo.json")) == 1, json.dumps(gone))
    leg, fold = stops_fold()
    page.wait_for_timeout(800)
    # Three clicks in one go: separate Playwright clicks can be more than the history's 0.5 s apart on a busy machine.
    fold.locator('button[aria-label="More How long camera detour 1 stays"]').evaluate("b => { b.click(); b.click(); b.click(); }")
    page.wait_for_timeout(300)
    ok_step("Camera detours list: Stays changes in place and keeps the fold open", stops_of("creator-stoplist-stays.json")[0]["hold"] == 3.5 and fold.evaluate("d => d.open"))
    page.click("#undo-button"); page.wait_for_timeout(500)
    ok_step("Camera detours list: three quick clicks on Stays are one undo step", stops_of("creator-stoplist-undo.json")[0]["hold"] == 2)
    ok_all("Camera detours list: Stays changes in place, three quick clicks are one undo step")
    leg, fold = stops_fold()
    fold.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click(); page.wait_for_timeout(200)
    fold.locator('button[aria-label="More How much closer camera detour 1 zooms"]').click(); page.wait_for_timeout(200)
    edited = stops_of("creator-stoplist-edit.json")[0]
    ok_step("Camera detours list: back-to-the-route time and the zoom change", edited["flyOut"] == 2 and edited["view"]["zoomBy"] == 2.5, json.dumps(edited))
    for _ in range(5): fold.locator('button[aria-label="Less How much closer camera detour 1 zooms"]').click()
    page.wait_for_timeout(200)
    ok_step("Camera detours list: zooming by nothing is skipped", stops_of("creator-stoplist-zero.json")[0]["view"]["zoomBy"] == -0.5, json.dumps(stops_of("creator-stoplist-zero.json")[0]["view"]))
    ok_all("Camera detours list: back time and zoom change, a zoom by nothing is skipped")
    # "Looks at: This view" and "Use the map's view": the zoom is the video frame's, as for the start view.
    fold.locator('select[aria-label="Camera detour 1 looks at"]').select_option("place"); page.wait_for_timeout(300)
    placed = stops_of("creator-stoplist-place.json")[0]
    ok("Camera detours list: This view makes a place view the camera flies to", placed["view"]["look"] == "place" and "center" in placed["view"] and "zoom" in placed["view"] and "Your view" in fold.inner_text(), json.dumps(placed["view"]))
    how = fold.locator(".stop-use-how")
    ok("Camera detours list: the place row says in words to move the map first (phones see no tooltip)", how.count() == 1 and how.is_visible() and "Move the map there first" in how.inner_text(), fold.inner_text()[:300])
    page.click("#tab-video")
    ending = page.locator("#ending-section")
    if not ending.evaluate("d => d.open"): ending.locator(":scope > summary").click()
    page.evaluate("document.querySelector('#start-view-set').click()"); page.wait_for_timeout(300)
    start_zoom = save_project(page, "creator-stoplist-start.json")["video"]["startView"]["zoom"]
    box_side = page.evaluate("(() => { const r = document.querySelector('#frame-box').getBoundingClientRect(); return Math.min(r.width, r.height); })()")
    page.click("#tab-route")
    leg, fold = stops_fold()
    fold.get_by_role("button", name="Use the map's view").click(); page.wait_for_timeout(300)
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
    fold.locator('button[aria-label="More Tilt of camera detour 1"]').click(); page.wait_for_timeout(200)
    ok("Camera detours list: in Free 3D a stop has its own tilt and turn", stops_of("creator-stoplist-tilt.json")[0]["view"]["pitch"] == 5 and fold.locator('input[aria-label="Turn of camera detour 1"]').count() == 1)
    # Full: four stops, add is off and says why. Remove goes back to none.
    full = json.loads(json.dumps(cs))
    full["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.2 * (i + 1), "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}} for i in range(4)]
    load(page, full); page.click("#tab-route")
    leg, fold = stops_fold()
    ok_step("Camera detours list: with four stops adding is off and says why", fold.locator(".stop-add").is_disabled() and "up to 4" in fold.inner_text() and "4 detours" in fold.locator(":scope > summary").inner_text(), fold.locator(":scope > summary").inner_text())
    for _ in range(4): fold.locator('.camera-stop button.key-remove').first.click(); page.wait_for_timeout(150)
    ok_step("Camera detours list: removing them all folds back to none", stops_of("creator-stoplist-gone.json") == [] and "none" in fold.locator(":scope > summary").inner_text())
    ok_all("Camera detours list: four stops at most, removing them all folds back")
    # Legs joined at a bend point: stops are kept on every part, edited from either.
    bend = json.loads(json.dumps(cs)); hid = bend["teams"][0]["stopIds"][1]
    for st in bend["stops"]:
        if st["id"] == hid: st["showMarker"] = False
    load(page, bend); page.click("#tab-route")
    leg, fold = stops_fold(1)
    fold.locator(".stop-add").click(); page.wait_for_timeout(200)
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
    pfold.locator("details.stop-more > summary").tap(); phone.wait_for_timeout(300)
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
    phone.locator("#preview-button").tap(); phone.wait_for_timeout(800)
    phone.evaluate("document.querySelector('#play-button').click()")
    zf_total = 2 + 4 * len(zf["teams"][0]["legs"]) + 1.5
    scrub(phone, 5.6, zf_total)
    pbar = phone.locator("#move-bar")
    if not pbar.is_visible(): phone.evaluate("document.querySelector('#move-button').click()")
    phone.wait_for_timeout(300)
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
    pbar.get_by_role("button", name="Remove camera detour 1").tap(); phone.wait_for_timeout(300)
    sizes = pbar.evaluate("""b => ({ small: [...b.querySelectorAll('button, select, input')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 43.5)
        .map(x => (x.getAttribute('aria-label') || x.textContent.trim()) + ' ' + Math.round(x.getBoundingClientRect().height)),
      video: Math.round(document.querySelector('#player-screen').getBoundingClientRect().height), buttons: b.querySelectorAll('.moment-add').length })""")
    ok("Phone: the Moment bar edits the detour in one card, its controls are 44 px, the video keeps 40 % of the height with the bar open",
       card == 1 and small_card == [] and sizes["buttons"] >= 2 and sizes["small"] == [] and sizes["video"] >= 0.4 * 844, f"card {card} {small_card} " + json.dumps(sizes))
    phone.evaluate("document.querySelector('#close-player').click()"); phone.wait_for_timeout(500)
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
    page.wait_for_timeout(200)
    travelling = bar.locator(".stop-orbit").count()
    scrub(page, 7.0, ototal); page.wait_for_timeout(200)
    ok_step("Circling: 🔄 Circle this stop shows only while the marker waits at a stop", travelling == 0 and bar.locator(".stop-orbit").is_enabled(), f"{travelling} / {bar.inner_text()}")
    bar.locator(".stop-orbit").click(); page.wait_for_timeout(300)
    orbit_text = bar.inner_text()
    snap(page, path=f"{OUT}/creator-orbit-bar.png")
    page.click("#close-player"); page.wait_for_timeout(700)
    circle = save_project(page, "creator-orbit.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Circling: one click adds a 90° circle on arrival for the pause (3.5 s after a 0.5 s flight in 4 s), and the bar edits it",
       len(circle) == 1 and circle[0]["at"] == 1 and circle[0]["view"] == {"look": "stop", "turnBy": 90} and circle[0]["hold"] == 3.5 and circle[0]["flyIn"] == 0.5 and circle[0]["flyOut"] == 2
       and "circles the stop" in orbit_text and "Turns" in orbit_text and "clockwise (the map turns anticlockwise)" in orbit_text, json.dumps(circle) + " / " + orbit_text)
    omark = page.locator("#timeline .stop-mark")
    ok_step("Circling: the timeline shows its band as a circle", omark.count() == 1 and omark.get_attribute("data-kind") == "circle", str(omark.count()))
    page.click("#undo-button"); page.wait_for_timeout(500)
    ok_step("Circling: one Undo takes the circle back", save_project(page, "creator-orbit-undo.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Circling from the preview: only while waiting, one click a 90° circle edited in the bar, a circle band, one Undo")
    # A camera step in the same pause is replaced (with Undo in the status), and the turn is set in the bar.
    co["teams"][0]["legs"][0]["shot"] = {"kind": "area", "name": "Area", "bounds": [47.0, 12.0, 48.0, 14.0]}
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 7.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    bar.locator(".stop-orbit").click(); page.wait_for_timeout(300)
    status = page.inner_text("#status")
    bar.locator('button[aria-label="More How far camera detour 1 circles"]').click(); page.wait_for_timeout(300)
    page.click("#close-player"); page.wait_for_timeout(700)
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
    page.wait_for_timeout(200)
    ok("Circling: in a flat video the button says the camera pushes in instead", bar.locator(".stop-orbit").is_enabled() and "pushes in instead of circling" in bar.inner_text(), bar.inner_text())
    page.click("#close-player"); page.wait_for_timeout(300)
    # "After arriving → Circle the stop" in the leg row: one choice, a 3 s pause if there was none.
    load(page, cs); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    leg.locator("select.shot-kind").select_option("orbit"); page.wait_for_timeout(500)
    after = save_project(page, "creator-orbit-after.json")["teams"][0]["legs"][0]
    ok_step("Circling: After arriving → Circle the stop adds a circle on arrival (a 0.5 s flight, 2.5 s stay) and a 3 s pause",
       after["hold"] == 3 and len(after["cameraStops"]) == 1 and after["cameraStops"][0]["view"]["look"] == "stop" and after["cameraStops"][0]["at"] == 1 and after["cameraStops"][0]["hold"] == 2.5 and after["cameraStops"][0]["flyIn"] == 0.5, json.dumps(after["cameraStops"]) + str(after["hold"]))
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ok_step("Circling: the leg row shows the choice, and the circle in its camera stops", leg.locator("select.shot-kind").input_value() == "orbit" and leg.locator('select[aria-label="Camera detour 1 looks at"]').input_value() == "stop", leg.locator("select.shot-kind").input_value())
    leg.locator("select.shot-kind").select_option("none"); page.wait_for_timeout(500)
    ok_step("Circling: Stay on the marker takes the circle away", save_project(page, "creator-orbit-none.json")["teams"][0]["legs"][0]["cameraStops"] == [])
    ok_all("Circling: After arriving → Circle the stop adds one with a pause, shown in the row, Stay takes it away")
    # "Looks at: Circle the stop" in the fold: on arrival, with the turn and the flat-video note.
    zs = json.loads(json.dumps(cs)); zs["teams"][0]["legs"][0].update({"hold": 4, "cameraStops": [{"at": 0.5, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]})
    load(page, zs); page.click("#tab-route")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    ofold = leg.locator("details.camera-stops")
    if not ofold.evaluate("d => d.open"): ofold.locator(":scope > summary").click()
    ofold.locator('select[aria-label="Camera detour 1 looks at"]').select_option("stop"); page.wait_for_timeout(300)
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
    page.wait_for_timeout(800)
    fix.click(); page.wait_for_timeout(300)
    fixed_stop = save_project(page, "creator-orbit-fix.json")["teams"][0]["legs"][0]["cameraStops"][0]
    ok_step("Detour rows: the fix sets the stay to 2 s, the stepper shows it and the warning is gone",
       fixed_stop["hold"] == 2 and ofold.locator('input[aria-label="How long camera detour 1 stays"]').input_value() == "2" and "Turns 45° in 1 s" not in ofold.inner_text() and not ofold.locator(".orbit-note").is_visible(), json.dumps(fixed_stop))
    page.click("#undo-button"); page.wait_for_timeout(500)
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
    ofold.locator('button[aria-label="Less How far camera detour 1 circles"]').click(); page.wait_for_timeout(300)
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
    page.wait_for_timeout(200)
    bar.locator(".stop-orbit").click(); page.wait_for_timeout(300)
    page.click("#close-player"); page.wait_for_timeout(700)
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
    if fix.count() == 1: fix.click(); page.wait_for_timeout(300)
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
    page.wait_for_timeout(200)
    bar.locator(".stop-orbit").click(); page.wait_for_timeout(300)
    ok_step("Circle note (bar): a long enough stay shows no note", orbit_note() == "", orbit_note())
    set_in(stays(), 1)
    ok_step("Circle note (bar): shortening the stay shows the note at once, saying what to do", orbit_note() == "Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.", orbit_note())
    set_in(stays(), 4)
    ok_step("Circle note (bar): a long enough stay again hides it", orbit_note() == "", orbit_note())
    set_in(stays(), 1)
    bar.locator(".orbit-fix").click(); page.wait_for_timeout(300)
    ok_step("Circle note (bar): Stay 2 s fixes a short circle in one tap", stays().input_value() == "2" and orbit_note() == "", f"{stays().input_value()} {orbit_note()!r}")
    turns_line = bar.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])
    ok_step("Detour bar: Turns sits beside its stepper too", turns_line == [], str(turns_line))
    ok_all("Circle note (bar): shows when the stay is too short, says what to do, Stay 2 s fixes it")
    set_in(stays(), 4)
    set_in(turns(), 180)
    ok_step("Circle note (bar): the way back follows a half circle up to 4 s, and cannot be set lower", back().input_value() == "4" and back().get_attribute("min") == "4", f"{back().input_value()} min {back().get_attribute('min')}")
    set_in(turns(), 90)
    ok_step("Circle note (bar): and back down to 2 s when the turn is 90° again", back().input_value() == "2" and back().get_attribute("min") == "2", f"{back().input_value()} min {back().get_attribute('min')}")
    page.click("#close-player"); page.wait_for_timeout(700)
    saved = save_project(page, "creator-orbit-follow.json")["teams"][0]["legs"][0]["cameraStops"]
    ok_step("Circle note (bar): the stored way back is the one shown", len(saved) == 1 and saved[0]["flyOut"] == 2 and saved[0]["hold"] == 4, json.dumps(saved))
    ok_all("Circle way back (bar): follows the turn up and down and is stored as shown")
    load(page, co)
    open_preview(page); page.click("#play-button")
    scrub(page, 3.0, ototal)
    if not bar.is_visible(): page.click("#move-button")
    page.wait_for_timeout(200)
    bar.locator(".stop-zoom").click(); page.wait_for_timeout(300)
    zoom_in = bar.locator('input[aria-label="How much closer camera detour 1 zooms"]')
    less = bar.locator('button[aria-label="Less How much closer camera detour 1 zooms"]')
    for _ in range(3): less.click()
    at_half = zoom_in.input_value()
    less.click()
    below = zoom_in.input_value()
    page.click("#close-player"); page.wait_for_timeout(700)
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
    page.locator('input[name="view3d"][value="2d"]').check(force=True); page.wait_for_timeout(300)
    page.click("#tab-route")
    leg, fold = open_fold()
    ok_step("3D mode: switched to flat, the open leg says the camera pushes in and has no Turns stepper", fold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 0 and "pushes in instead of turning" in fold.inner_text(), fold.inner_text()[:300])
    page.click("#tab-style")
    page.locator('input[name="view3d"][value="free"]').check(force=True); page.wait_for_timeout(300)
    page.click("#tab-route")
    leg, fold = open_fold()
    ok_step("3D mode: back in Free 3D the Turns stepper is there again", fold.locator('input[aria-label="How far camera detour 1 circles"]').count() == 1)
    ok_all("3D mode: the open leg's Turns stepper and flat-video note follow the 3D mode")

    ctx.close()

def suite_creator_export(browser):
    """Creators: folded summaries, the trip check's length, 25 fps, high quality, green-screen video without text, in and out points, frame steps."""
    load, scrub, zoom_at = creator_helpers()
    ctx, page, data = creator_start(browser)
    first = data["teams"][0]["legs"][0]
    cs, ctotal = creator_detour_trip(data)
    # Folded summaries tell the truth: whole legs have no off-centre or look-ahead; no ending, no distance card.
    sm = json.loads(json.dumps(cs)); sm["video"]["camera"].update({"mode": "overview", "lookAhead": 0.2, "offsetX": 0.1, "offsetY": 0.1}); sm["video"].update({"outro": 0, "stats": True})
    load(page, sm); page.click("#tab-video")
    ok_step("Summary: whole legs don't claim off-centre or looking ahead", page.locator('[data-summary="camera"]').inner_text() == "Whole legs", page.locator('[data-summary="camera"]').inner_text())
    ok_step("Summary: with no ending the opening & ending line has no distance card", "distance card" not in page.locator('[data-summary="ending"]').inner_text(), page.locator('[data-summary="ending"]').inner_text())
    sm["video"]["outro"] = 3
    load(page, sm); page.click("#tab-video")
    ok_step("Summary: with an ending the distance card is named", "distance card" in page.locator('[data-summary="ending"]').inner_text(), page.locator('[data-summary="ending"]').inner_text())
    ok_all("Summary: whole legs claim no off-centre or look-ahead, the distance card only with an ending")
    # The trip check never says 1:60.
    tc = json.loads(json.dumps(cs)); tc["video"].update({"aspect": "9:16", "intro": 1, "outro": 1})
    legs_n = len(tc["teams"][0]["legs"])
    for l in tc["teams"][0]["legs"]: l["duration"] = round((119.6 - 2) / legs_n, 4)
    load(page, tc); page.click("#tab-route")
    page.click("#trip-check"); page.wait_for_timeout(200)
    ok("Trip check: a 119.6 s video is 2:00 long, not 1:60", "The video is 2:00 long" in page.inner_text(".popover"), page.inner_text(".popover")[:200])
    page.keyboard.press("Escape")

    # Export options: 25 fps, high quality, route and markers on green, no text.
    first["keys"] = []
    data["teams"][0]["stopIds"] = data["teams"][0]["stopIds"][:3]; data["teams"][0]["legs"] = data["teams"][0]["legs"][:2]
    for l in data["teams"][0]["legs"]: l["duration"] = 2
    data["teams"][0]["image"] = None
    data["video"].update({"fps": 25, "bitrate": "high", "layers": "key", "headline": "Should not show", "legCaption": True, "progressBar": True, "endHold": 0})
    load(page, data)
    page.click("#tab-video")
    summary = page.locator("#export-section .summary-value").inner_text()
    ok_step("Export: the folded section shows frame rate, quality and what is in the video", "25 fps" in summary and "editing" in summary and "key colour" in summary, summary)
    lh = page.locator("#layers-hint")
    ok_step("Export: On screen says the text switches are off while the video shows only route and markers", not lh.evaluate("e => e.hidden") and "key colour" in lh.inner_text(), lh.inner_text())
    open_preview(page)
    ok_step("Export: the estimate mentions the frame rate", "25 fps" in page.inner_text("#export-status"), page.inner_text("#export-status"))
    ok_all("Export: the folded section, the On screen hint and the estimate say 25 fps and key colour")
    option_line = lambda: page.evaluate("(() => { const e = document.querySelector('#layers-option-hint'); return e && !e.hidden ? e.textContent : null; })()")
    keyed = option_line()
    set_bound(page, "video.layers", "all"); page.wait_for_timeout(200)
    everything = option_line()
    set_bound(page, "video.layers", "key"); page.wait_for_timeout(200)
    ok("Export: In the video explains only the chosen option, nothing for Everything", keyed is not None and "key colour" in keyed and "Text only" not in keyed and everything is None, f"{keyed!r} / {everything!r}")
    # In and out points: export only a stretch (one export checks the stretch, 25 fps and the key colour).
    scrub(page, 1, 4); page.locator("#player").press("i")
    scrub(page, 2.5, 4); page.locator("#player").press("o")
    ok_step("Range: I and O mark the stretch to export", "1:01.0" not in page.inner_text("#range-text") and "0:01.0 – 0:02.5" in page.inner_text("#range-text") and page.inner_text("#export-button") == "Export range", page.inner_text("#range-text"))
    ok_step("Range: the estimate names the stretch to the tenth", "0:01.0–0:02.5" in page.inner_text("#export-status"), page.inner_text("#export-status"))
    ok_all("Range: I and O mark the stretch, the estimate names it")
    with page.expect_download(timeout=export_timeout(1.5, fps=25)) as dl:
        page.click("#export-button")
    name = dl.value.suggested_filename
    dl.value.save_as(f"{OUT}/creator-key.mp4")
    fps, seconds = video_info(f"{OUT}/creator-key.mp4")
    ok_step("Export: 25 fps when chosen", abs(fps - 25) < 0.01, f"{fps} fps")
    ok_step("Range: only the marked stretch is exported", abs(seconds - 1.5) < 0.1 and "1.0s-2.5s" in name, f"{seconds:.2f} s, {name}")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "0.5", "-i", f"{OUT}/creator-key.mp4", "-frames:v", "1", f"{OUT}/creator-key.png"], check=True)
    frame = _I.open(f"{OUT}/creator-key.png").convert("RGB")
    corners = [frame.getpixel((x, y)) for x, y in [(30, 30), (frame.width - 30, 30), (30, frame.height - 30), (frame.width // 2, 40)]]
    green = all(abs(r - 0) < 25 and abs(g - 177) < 25 and abs(b - 64) < 25 for r, g, b in corners)
    ok_step("Export: route and markers on keying green, without the title or other cards", green, str(corners))
    ok_all("Export: the stretch alone, at 25 fps, on keying green")
    page.click("#clear-range"); page.wait_for_timeout(100)
    ok("Range: 'Whole video again' clears it", page.inner_text("#export-button") == "Export MP4")

    # Frame stepping: , and . move exactly one frame (1/25 s), Shift one second.
    def at():
        return float(page.locator("#scrubber").get_attribute("data-time"))
    scrub(page, 1.013, 4); page.locator("#range-button").focus(); page.keyboard.press(".")
    first_step = at()
    ok_step("Frames: . lands on the 25 fps grid", abs(first_step * 25 - round(first_step * 25)) < 1e-6 and first_step > 1.0, str(first_step))
    page.keyboard.press("."); second = at()
    ok_step("Frames: . steps exactly one frame forward", abs(second - first_step - 0.04) < 1e-6, f"{first_step} -> {second}")
    page.keyboard.press(","); page.keyboard.press(",")
    ok_step("Frames: , steps exactly one frame back", abs(at() - (first_step - 0.04)) < 1e-6, str(at()))
    page.keyboard.press("Shift+."); plus = at()
    ok_step("Frames: Shift+. steps one second", abs(plus - (first_step - 0.04) - 1.0) < 1e-6, str(plus))
    page.locator("#scrubber").focus(); before = at(); page.keyboard.press("ArrowRight")
    ok_step("Frames: → on the position slider is one frame, not 1/1000 of the video", abs(at() - before - 0.04) < 1e-6, f"{before} -> {at()}")
    ok_all("Frames: . and , step one frame, Shift+. a second, → on the slider a frame")
    page.locator("#range-button").focus(); page.keyboard.press("i"); page.wait_for_timeout(100)
    ok_step("Frames: the in point sits on a frame", abs(float(page.get_attribute("#range-bar", "data-from")) * 25 - round(float(page.get_attribute("#range-bar", "data-from")) * 25)) < 1e-6, page.get_attribute("#range-bar", "data-from"))
    page.click("#clear-range")
    scrub(page, 3.99, 4); page.locator("#scrubber").focus()
    for _ in range(10): page.keyboard.press("ArrowRight")
    end = at(); page.keyboard.press("ArrowRight")
    ok_step("Frames: stepping stops on the last frame", at() == end and abs(end * 25 - round(end * 25)) < 1e-6 and end <= 4.0, str(end))
    for _ in range(300): page.keyboard.press("ArrowLeft")
    ok_step("Frames: and on the first one", at() == 0, str(at()))
    ok_all("Frames: the in point on a frame, stepping stops at both ends")
    page.click("#close-player")
    ctx.close()

def suite_editing(browser):
    """For video editors: follow switches, perspectives, timecode, markers and chapters, pictures at every arrival, text-only video on a key colour, points scoring."""
    import zipfile, csv as _csv, io as _io2
    load = load_project
    def scrub(page, seconds):
        total = float(page.evaluate("() => { const [a, b] = document.querySelector('#time').textContent.split(' / ')[1].split(':'); return Number(a) * 60 + Number(b); }"))
        page.evaluate("v => { const s = document.querySelector('#scrubber'); s.value = String(v); s.dispatchEvent(new Event('input')); }", round(seconds / total * 1000))
    def center_lng(page):
        return float(page.locator("#stage").get_attribute("data-center").split(",")[1])
    def timecode(path):
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_tag_string:stream_tags=timecode", "-of", "json", path], capture_output=True, text=True).stdout
        return [(s.get("codec_tag_string"), s.get("tags", {}).get("timecode")) for s in json.loads(out)["streams"]]

    ctx, page = new_page(browser, **DESKTOP)
    for i, name in enumerate(["berlin", "prague", "vienna", "paris"], 1):
        add(page, name, i)
    route_ready(page)
    trip = save_project(page, "editing-base.json")
    one = trip["teams"][0]
    ids = one["stopIds"]
    for leg in one["legs"]: leg.update(duration=3, autoDuration=False, hold=0, camera="follow", zoom=7)
    a = dict(one, stopIds=ids[:3], legs=one["legs"][:2], name="Team A")
    b = dict(one, id="tb", name="Team B", color="#2255cc", stopIds=[ids[0], ids[3]], legs=[dict(one["legs"][0])])
    trip["teams"] = [a, b]
    trip["video"].update(intro=1, outro=1, stats=False, follow=a["id"], endHold=0, leaderboard=True)
    load(page, trip); route_ready(page)

    # Follow switches: from the preview's camera bar, at the moment on screen.
    open_preview(page); page.click("#play-button")
    scrub(page, 4.5); following_a = center_lng(page)
    scrub(page, 1.5)
    page.click("#move-button"); page.wait_for_timeout(200)
    bar = page.locator("#move-bar")
    ok_step("Follow switches: the camera bar offers to follow another team from here", "From here" in bar.inner_text(), bar.inner_text())
    bar.locator('select[aria-label="The camera follows from here"]').select_option(label="Team B"); page.wait_for_timeout(300)
    ok_step("Follow switches: the bar then shows the switch with Remove", "Switch at" in bar.inner_text() and bar.get_by_role("button", name="Remove switch").count() == 1, bar.inner_text())
    scrub(page, 4.5); following_b = center_lng(page)
    ok_step("Follow switches: after the switch the camera follows the other team", following_a > 13.8 and following_b < 12.5, f"lng following A {following_a:.2f}, after the switch {following_b:.2f}")
    ok_all("Follow switches: from the camera bar, shown with Remove, the camera follows the other team")
    page.click("#move-button")
    page.click("#close-player"); page.wait_for_timeout(300)
    ok_step("Follow switches: the timeline marks the switch", page.locator(".switch-mark").count() >= 1)
    page.click("#tab-video")
    page.locator("#switch-list").scroll_into_view_if_needed(); snap(page, path=f"{OUT}/editing-switches.png")
    ok_step("Follow switches: the Video tab lists the switch", page.locator("#switch-list .switch-row").count() == 1 and page.locator("#switch-list").is_visible())
    ok_all("Follow switches: marked on the timeline, listed in the Video tab")

    # Perspectives and timecode: the same stretch from two cameras, both with the same timecode.
    set_bound(page, "video.timecode", "hour"); page.wait_for_timeout(200)
    summary = page.locator("#export-section .summary-value").inner_text()
    ok("Timecode: the folded Export section says so", "timecode" in summary, summary)
    open_preview(page); page.click("#play-button")
    scrub(page, 2); page.locator("#player").press("i")
    scrub(page, 2.5); page.locator("#player").press("o")
    page.click("#more-exports"); page.wait_for_timeout(300)
    panel = page.locator("#exports-panel")
    snap(page, path=f"{OUT}/editing-more.png")
    labels = panel.locator(".switch").all_inner_texts()
    ok_step("Perspectives: the video as set, each team and everyone in view", len(labels) == 4 and "1 switch" in labels[0], str(labels))
    ok_step("Perspectives: the dialog names the stretch they cover", "0:02.0–0:02.5" in panel.inner_text(), panel.locator(".hint").first.inner_text())
    ok_all("Perspectives: the dialog offers each one and names the stretch")
    panel.locator("label", has_text="This video").locator("input").check()
    panel.locator("label", has_text="Following Team A").locator("input").uncheck()
    panel.locator("label", has_text="Everyone in view").locator("input").uncheck()
    files = []
    page.on("download", lambda d: (files.append(d.suggested_filename), d.save_as(f"{OUT}/editing-{d.suggested_filename}")))
    panel.locator("button", has_text="Export 2 videos").click()
    page.wait_for_function("document.querySelector('#export-status').textContent.includes('Done')", timeout=int(120000 * SLOW))
    page.wait_for_timeout(800)
    mp4s = [f for f in files if f.endswith(".mp4")]
    ok_step("Perspectives: one file for the video as set and one following Team B", len(mp4s) == 2 and any("team-b" in f for f in mp4s), str(mp4s))
    codes = [timecode(f"{OUT}/editing-{f}") for f in mp4s]
    ok_step("Timecode: each file carries a timecode track at its place in the video", all(("tmcd", "01:00:02:00") in c for c in codes), str(codes))
    data = save_project(page, "editing-after.json")
    ok_step("Perspectives: the video's follow switches are kept", len(data["video"]["switches"]) == 1 and data["video"]["follow"] == a["id"], json.dumps(data["video"]["switches"]))
    ok_all("Perspectives: one file each, with timecode tracks, the follow switches kept")

    # Markers and chapters.
    page.click("#clear-range"); page.wait_for_timeout(100)
    page.click("#more-exports"); page.wait_for_timeout(300)
    with page.expect_download() as dl:
        panel.locator("button", has_text="Markers (CSV)").click()
    dl.value.save_as(f"{OUT}/editing-markers.csv")
    rows = list(_csv.DictReader(open(f"{OUT}/editing-markers.csv", encoding="utf-8")))
    kinds = [r["Kind"] for r in rows]
    ok_step("Markers: arrivals of both teams, the switch and the ending, with timecodes", kinds.count("arrival") == 3 and "switch" in kinds and "ending" in kinds and rows[0]["Timecode"] == "01:00:00:00"
       and any("Team B arrives" in r["Name"] for r in rows), json.dumps(rows[:6]))
    arrival = next(r for r in rows if r["Kind"] == "arrival")
    ok_step("Markers: an arrival's time and timecode agree", abs(float(arrival["Seconds"]) - 4) < 0.05 and arrival["Timecode"] == "01:00:04:00", json.dumps(arrival))
    ok_all("Markers CSV: arrivals, switch and ending, times and timecodes agree")
    panel.locator("button", has_text="YouTube chapters").click(); page.wait_for_timeout(200)
    ok("Chapters: a short video says why there are none", "at least three chapters" in panel.locator("#exports-status").inner_text(), panel.locator("#exports-status").inner_text())

    # Pictures at every arrival, in one ZIP.
    with page.expect_download(timeout=int(30000 * SLOW)) as dl:
        panel.locator("button", has_text="Pictures at every arrival").click()
    dl.value.save_as(f"{OUT}/editing-arrivals.zip")
    names = zipfile.ZipFile(f"{OUT}/editing-arrivals.zip").namelist()
    pngs = [zipfile.ZipFile(f"{OUT}/editing-arrivals.zip").read(n)[:8] for n in names]
    ok("Pictures: one PNG per arrival in a ZIP", len(names) == 3 and all(p == b"\x89PNG\r\n\x1a\n" for p in pngs) and "arrives" in names[0], str(names))
    page.keyboard.press("Escape"); page.click("#close-player")

    # Camera stops play with the team the camera follows: a perspective of another team leaves
    # them out, and the markers CSV lists the ones that play.
    stopped = json.loads(json.dumps(data))
    stopped["video"]["switches"] = []
    stopped["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.5, "hold": 3, "flyIn": 1, "flyOut": 1, "view": {"look": "place", "center": [40.0, 0.0], "zoom": 6, "name": "Somewhere"}}]
    load(page, stopped)
    open_preview(page); page.click("#play-button")
    scrub(page, 4.0); at_stop = page.locator("#stage").get_attribute("data-center")
    page.locator("#player-follow").select_option(stopped["teams"][1]["id"]); page.wait_for_timeout(300)
    scrub(page, 4.0); other = page.locator("#stage").get_attribute("data-center")
    page.locator("#player-follow").select_option(stopped["teams"][0]["id"]); page.wait_for_timeout(300)
    ok("Camera detours: the stop plays while its team is followed, not in another team's perspective", at_stop.startswith("40.000000,0.000000") and not other.startswith("40.000000"), f"{at_stop} / {other}")
    page.click("#more-exports"); page.wait_for_timeout(300)
    with page.expect_download() as dl:
        panel.locator("button", has_text="Markers (CSV)").click()
    dl.value.save_as(f"{OUT}/editing-stop-markers.csv")
    stop_rows = [r for r in _csv.DictReader(open(f"{OUT}/editing-stop-markers.csv", encoding="utf-8")) if r["Kind"] == "stop"]
    ok("Markers: a camera stop is a row of its own (at 2.5 s)", len(stop_rows) == 1 and "Camera detour: Somewhere" in stop_rows[0]["Name"] and abs(float(stop_rows[0]["Seconds"]) - 2.5) < 0.05, json.dumps(stop_rows))
    page.keyboard.press("Escape"); page.click("#close-player")

    # Chapters on a longer trip: the first at 0:00, then the followed team's arrivals.
    long = json.loads(json.dumps(data))
    for team in long["teams"]:
        for leg in team["legs"]: leg["duration"] = 15
    long["video"]["switches"] = []; long["video"]["outro"] = 12
    load(page, long); route_ready(page)
    open_preview(page); page.click("#play-button")
    page.click("#more-exports"); page.wait_for_timeout(300)
    with page.expect_download() as dl:
        panel.locator("button", has_text="YouTube chapters").click()
    dl.value.save_as(f"{OUT}/editing-chapters.txt")
    chapters = open(f"{OUT}/editing-chapters.txt", encoding="utf-8").read().strip().splitlines()
    ok("Chapters: start at 0:00, one per arrival of the followed team", len(chapters) == 3 and chapters[0].startswith("0:00 ") and chapters[1].startswith("0:16 "), str(chapters))
    page.keyboard.press("Escape"); page.click("#close-player")

    # Text only, on a key colour: the cards without the map.
    short = json.loads(json.dumps(data))
    short["video"].update(layers="overlay", keyColor="#0047bb", headline="Overlay title", switches=[])
    load(page, short); route_ready(page)
    page.click("#tab-video")
    ok_step("Text only: the key colour is offered", not page.locator("#key-color-field").evaluate("e => e.hidden"))
    open_preview(page); page.click("#play-button")
    scrub(page, 3); page.wait_for_timeout(800)
    with page.expect_download(timeout=int(20000 * SLOW)) as dl:
        page.click("#still-button")
    dl.value.save_as(f"{OUT}/editing-overlay.png")
    img = _I.open(f"{OUT}/editing-overlay.png").convert("RGB")
    w, hgt = img.size
    corners = [img.getpixel((x, y)) for x, y in [(w - 20, hgt // 2), (w // 2, hgt // 2), (20, hgt // 2)]]
    blue = all(abs(r - 0) < 20 and abs(g - 71) < 20 and abs(b - 187) < 20 for r, g, b in corners)
    dark = sum(1 for y in range(0, hgt // 4, 4) for x in range(0, w // 2, 4) if sum(img.getpixel((x, y))) < 120)
    ok_step("Text only: key colour ground with the title card, no map", blue and dark > 50, f"{corners}, dark pixels {dark}")
    ok_all("Text only: the key colour is offered, the title card on it, no map")
    page.click("#close-player")

    # Points scoring: switched on in the Video tab, given in a leg's settings and in the preview.
    pts = json.loads(json.dumps(data))
    pts["video"]["switches"] = []
    load(page, pts); route_ready(page)
    page.click("#tab-video")
    ok_step("Points: offered with several teams, off by default", page.locator("#points-field").is_visible() and not page.locator("#points-switch").is_checked())
    page.locator("#points-switch").check(force=True); page.wait_for_timeout(300)
    ok_step("Points: switching on says where to give them", page.locator("#points-hint").is_visible())
    ok_all("Points: offered with several teams, off by default, switching on says where to give them")
    # The News and Teams close together hints say what the chosen option does, not every option.
    before = page.evaluate("[document.querySelector('input[name=news]:checked').value, document.querySelector('input[name=overlap]:checked').value]")
    page.evaluate("document.querySelector('input[name=news][value=note]').click()"); page.wait_for_timeout(200)
    news = page.evaluate("document.querySelector('#news-hint').textContent")
    ok_step("Option hints: News says only what Short note does", "Meanwhile" in news and "flies over" not in news and "Show all" not in news, news)
    page.evaluate("document.querySelector('input[name=overlap][value=group]').click()"); page.wait_for_timeout(200)
    over = page.inner_text("#overlap-hint")
    ok_step("Option hints: Teams close together says only what Group does", page.locator("#overlap-hint").is_visible() and "+1" in over and "next to each other" not in over, over)
    ok_all("Option hints: News and Teams close together describe only the chosen option")
    page.evaluate("([n, o]) => { document.querySelector(`input[name=news][value=${n}]`).click(); document.querySelector(`input[name=overlap][value=${o}]`).click(); }", before)
    page.click("#tab-route")
    page.locator(".team-chip", has_text="Team B").first.click()
    page.wait_for_timeout(300)
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    leg.locator("button", has_text="Add points").click(); page.wait_for_timeout(200)
    row = leg.locator(".award-row").first
    row.locator('input[aria-label="Points of award 1"]').fill("5"); row.locator('input[aria-label="Points of award 1"]').dispatch_event("change")
    row.locator('input[type=text]').fill("Challenge won"); row.locator('input[type=text]').dispatch_event("change")
    page.wait_for_timeout(300)
    # Points: stepping down from +1 gives a penalty (not a deleted row); × removes the award on its own row after a re-sort.
    leg.locator("button", has_text="Add points").click(); page.wait_for_timeout(200)
    second = leg.locator(".award-row").nth(1)
    second.locator('button[aria-label="Less Points of award 2"]').click(); page.wait_for_timeout(200)
    ok_step("Points: stepping down from +1 gives -1 and keeps the row", leg.locator(".award-row").count() == 2 and second.locator('input[aria-label="Points of award 2"]').input_value() == "-1",
       f"{leg.locator('.award-row').count()} rows")
    note2 = second.locator('input[type=text]'); note2.fill("B"); note2.dispatch_event("change")
    when2 = second.locator('input[aria-label^="When award 2"]'); when2.fill("50"); when2.dispatch_event("change"); page.wait_for_timeout(300)
    row_b = page.evaluate("[...document.querySelectorAll('.leg.is-open .award-row')].findIndex(r => r.querySelector('input[type=text]').value === 'B')")
    leg.locator(".award-row").nth(row_b).locator('button[aria-label^="Remove award"]').click(); page.wait_for_timeout(300)
    left = page.evaluate("[...document.querySelectorAll('.leg.is-open .award-row input[type=text]')].map(i => i.value)")
    ok_step("Points: × removes the award on its own row, also after the rows were sorted by when", left == ["Challenge won"], str(left))
    ok_all("Points: the award rows step over 0 and remove the right award")
    snap(leg, path=f"{OUT}/editing-leg-points.png")
    open_preview(page); page.click("#play-button")
    scrub(page, 4.3); snap(page, path=f"{OUT}/editing-points-video.png")
    board = page.locator("#stage").get_attribute("data-board")
    ok_step("Points: the leaderboard ranks by points", board.startswith("Team B:🏁 5") and "Team A:0" in board, board)
    ok_step("Points: a note shows as a banner", "Team B +5 · Challenge won" in page.locator("#stage").get_attribute("data-banner"), page.locator("#stage").get_attribute("data-banner"))
    ok_all("Points: the leaderboard ranks by points, a note is a banner")
    scrub(page, 2.5)
    page.click("#move-button"); page.wait_for_timeout(200)
    # The Points button opens the points row only when it is wanted.
    closed = bar.locator('select[aria-label="Team that gets the points"]').count()
    bar.locator(".points-add").click(); page.wait_for_timeout(200)
    ok_step("Points: the camera bar's Points button opens the row that gives points at this moment", closed == 0 and bar.locator(".points-add").get_attribute("aria-expanded") == "true"
       and bar.get_by_role("button", name="Give points", exact=True).count() == 1, bar.inner_text())
    bar.locator('select[aria-label="Team that gets the points"]').select_option(label="Team A"); page.wait_for_timeout(200)
    step = bar.locator('input[aria-label="Points to give"]')
    bar.locator('button[aria-label="Less Points to give"]').click()
    ok_step("Points: the bar's stepper steps over 0 (a 0 award would do nothing)", step.input_value() == "-1", step.input_value())
    step.fill("7"); step.dispatch_event("change")
    bar.get_by_role("button", name="Give points", exact=True).click(); page.wait_for_timeout(300)
    snap(page, path=f"{OUT}/editing-bar.png")
    ok_step("Points: an award at this moment can be removed again", bar.get_by_role("button", name="Remove +7").count() == 1, bar.inner_text())
    ok_all("Points: the camera bar gives, steps and removes points at this moment")
    scrub(page, 6.5)
    board = page.locator("#stage").get_attribute("data-board")
    ok_step("Points: points given in the preview count from that moment", board.startswith("Team A:") and ":7" in board.split("|")[0], board)
    page.click("#move-button"); page.click("#close-player"); page.wait_for_timeout(300)
    data = save_project(page, "editing-points.json")
    given = [p for t in data["teams"] for l in t["legs"] for p in l["points"]]
    ok_step("Points: awards are saved on their legs", sorted(p["value"] for p in given) == [5, 7] and data["video"]["points"], json.dumps(given))
    ok_all("Points: given in the preview, they count from that moment and are saved on their legs")
    page.click("#tab-video"); page.locator("#points-switch").uncheck(force=True); page.wait_for_timeout(300)
    open_preview(page); page.click("#play-button"); scrub(page, 2.5)
    board = page.locator("#stage").get_attribute("data-board")
    ok("Points: switched off, the leaderboard shows progress again", "%" in board, board)
    page.click("#close-player"); page.wait_for_timeout(300)

    # Who the camera follows decides whether an open leg's camera stops play: the open leg says so after the change.
    fl = json.loads(json.dumps(pts))
    fl["teams"][0]["legs"][0]["cameraStops"] = [{"at": 0.5, "hold": 2, "flyIn": 1.5, "flyOut": 1.5, "view": {"look": "marker", "zoomBy": 2}}]
    fl["video"]["follow"] = fl["teams"][0]["id"]
    load(page, fl); page.click("#tab-route")
    page.locator(".team-chip", has_text="Team A").first.click(); page.wait_for_timeout(300)
    def follow_fold():
        leg = open_leg(page, 0)
        if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
        fold = leg.locator("details.camera-stops")
        if not fold.evaluate("d => d.open"): fold.locator(":scope > summary").click()
        return fold
    before_follow = follow_fold().inner_text()
    page.click("#tab-video"); page.locator("#follow-select").select_option(label="Team B"); page.wait_for_timeout(300)
    page.click("#tab-route")
    after_follow = follow_fold().inner_text()
    ok("Follow: the open leg says its camera stop doesn't play once another team is followed", "Doesn't play" not in before_follow and "Doesn't play: the camera follows Team B" in after_follow, after_follow[:300])

    # News belongs to the team on screen: the camera flies to Team B for its event and back.
    news = json.loads(json.dumps(trip))
    news["teams"][1]["legs"][0]["event"] = "Lost the tickets"
    news["teams"][1]["legs"][0]["hold"] = 2
    for leg in news["teams"][0]["legs"]: leg["duration"] = 5
    news["video"].update(follow=news["teams"][0]["id"], switches=[], points=False, news="visit")
    load(page, news); route_ready(page)
    page.click("#tab-video")
    ok("News: the Video tab offers what to do with other teams' news", page.locator("#news-field").is_visible() and page.locator('input[name="news"][value="visit"]').is_checked())
    open_preview(page); page.click("#play-button")
    scrub(page, 1.5); before = center_lng(page)
    scrub(page, 4.6); visiting = center_lng(page); banner = page.locator("#stage").get_attribute("data-banner")
    snap(page, path=f"{OUT}/editing-news-visit.png")
    ok_step("News: the camera visits the other team as its event shows", before > 12 and visiting < 5, f"before {before:.2f}, at the event {visiting:.2f}")
    ok_step("News: on the visit the banner is the event itself", banner == "Lost the tickets", banner)
    scrub(page, 9.5); back = center_lng(page)
    ok_step("News: after the visit the camera is back with the followed team", back > 12, f"{back:.2f}")
    ok_all("News: the camera visits the other team as its event shows, with the event as banner, and comes back")
    page.click("#close-player"); page.wait_for_timeout(300)
    page.locator('input[name="news"][value="note"]').check(force=True); page.wait_for_timeout(300)
    open_preview(page); page.click("#play-button")
    scrub(page, 4.6); staying = center_lng(page); banner = page.locator("#stage").get_attribute("data-banner")
    ok_step("News: as a short note the camera stays and the banner says where", staying > 12 and banner == "Meanwhile · Team B: Lost the tickets", f"{staying:.2f} {banner}")
    page.click("#close-player"); page.wait_for_timeout(300)
    # A long wait doesn't keep the banner on screen: at most 6 s.
    news["teams"][1]["legs"][0]["hold"] = 10
    news["video"]["news"] = "note"
    load(page, news); route_ready(page)
    open_preview(page); page.click("#play-button")
    scrub(page, 9.5); early = page.locator("#stage").get_attribute("data-banner")
    scrub(page, 10.6); late = page.locator("#stage").get_attribute("data-banner")
    ok_step("News: a banner stays at most 6 s, even during a long wait", "Lost the tickets" in early and late == "", f"{early!r} then {late!r}")
    ok_all("News: as a short note the camera stays; a banner stays at most 6 s")
    page.click("#close-player"); page.wait_for_timeout(300)
    # A captioned wait along another team's leg is news too: visited, or a short note.
    paused = json.loads(json.dumps(news))
    paused["teams"][1]["legs"][0].update(event="", hold=0, duration=8, easing="ease", waits=[{"at": 0.6, "seconds": 2, "note": "Coffee stop"}])
    paused["video"]["news"] = "visit"
    load(page, paused); route_ready(page)
    open_preview(page); page.click("#play-button")
    scrub(page, 4.9); visiting = center_lng(page); banner = page.locator("#stage").get_attribute("data-banner")
    ok_step("Wait captions: 'Fly there' visits the other team while it waits", visiting < 10 and banner == "Coffee stop", f"{visiting:.2f} {banner!r}")
    page.click("#close-player"); page.wait_for_timeout(300)
    paused["video"]["news"] = "note"
    load(page, paused); route_ready(page)
    open_preview(page); page.click("#play-button")
    scrub(page, 4.9); staying = center_lng(page); banner = page.locator("#stage").get_attribute("data-banner")
    ok_step("Wait captions: as a short note the camera stays and the banner says who", staying > 12 and banner == "Meanwhile · Team B: Coffee stop", f"{staying:.2f} {banner!r}")
    ok_all("Wait captions: Fly there visits the waiting team, a short note says who")
    page.click("#close-player"); page.wait_for_timeout(300)
    # A switch made while the camera is still flying over starts from where the camera is: no jump.
    quick = json.loads(json.dumps(trip))
    quick["video"].update(follow=a["id"], switches=[{"at": 2.0, "follow": "tb"}, {"at": 2.5, "follow": a["id"]}], news="note")
    load(page, quick); route_ready(page)
    open_preview(page); page.click("#play-button")
    lngs = []
    for at in (2.40, 2.45, 2.55, 2.60):
        scrub(page, at); lngs.append(center_lng(page))
    steps = [abs(lngs[i + 1] - lngs[i]) for i in range(3)]
    ok("Follow switches: a switch during a fly-over doesn't jump", steps[1] < 3 * max(steps[0], steps[2], 0.02), f"lng {[round(x, 2) for x in lngs]}")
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
    page.locator('#marker-shapes [data-shape=pin]').click(); page.wait_for_timeout(300)
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    pin = below("pin")
    ok_step("Shapes: a pin stands on its tip, a round marker is centred on the point", round_["below"] > 150 and pin["below"] < 25, f"round {round_['below']}, pin {pin['below']}")
    page.click("#close-player")
    page.locator('#marker-shapes [data-shape=flag]').click(); page.wait_for_timeout(300)
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    flag = below("flag")
    ok_step("Shapes: a flag stands on the foot of its pole (its cloth lies to the right)", flag["left"] < 25 and round_["left"] > 80, f"round {round_['left']}, flag {flag['left']}")
    ok_all("Shapes: a pin stands on its tip, a flag on its pole's foot, a round marker centred")
    page.click("#close-player")
    # Float hovers; a flat view keeps it round.
    page.locator('#marker-shapes [data-shape=float]').click(); page.wait_for_timeout(300)
    ok_step("Shapes: Float says it needs a tilted view", "tilted" in page.locator("#status").inner_text().lower() or "tilted" in page.locator("#marker-shape-hint").inner_text().lower())
    open_preview(page)
    stage_idle(page, lambda: scrub_to(page, 450)); drawn()
    flat_float = below("float")
    ok_step("Shapes: Float is round in a flat view", abs(flat_float["below"] - round_["below"]) < 40, f"round {round_['below']}, float {flat_float['below']}")
    ok_all("Shapes: Float needs a tilted view and is round in a flat one")
    page.click("#close-player")
    # A leg can have its own shape; the video's stays for the others.
    page.locator('#marker-shapes [data-shape=round]').click(); page.wait_for_timeout(200)
    page.click("#tab-route")
    page.locator("#itinerary .leg").first.click(); page.wait_for_timeout(300)
    page.locator("#itinerary .leg").first.locator(".leg-more > summary").click(); page.wait_for_timeout(200)
    own = page.locator("#itinerary .leg").first.locator("select").filter(has=page.locator("option", has_text="Video setting (Round)"))
    ok("Shapes: a leg offers its own shape, with the video's named", own.count() == 1, str(own.count()))
    # A team with a picture: the ring switch and the picture section appear; look at every shape in a tilted view.
    page.click("#tab-video")
    ok_step("Shapes: no ring switch without a picture marker", page.locator("#marker-ring-field").is_hidden())
    for shape in ["round", "pin", "tile", "flag", "arrow", "float"]:  # (the shapes with an emoji, flat view)
        page.locator(f"#marker-shapes [data-shape={shape}]").click(); page.wait_for_timeout(200)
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
        page.locator(f"#marker-shapes [data-shape={shape}]").click(); page.wait_for_timeout(300)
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
    section.locator("button", has_text="Reset").click(); page.wait_for_timeout(700)
    before = preview()
    section.locator('input[type=range]').evaluate("e => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); }"); page.wait_for_timeout(600)
    zoomed = preview()
    section.locator('button[aria-label="Move the picture left"]').click(); page.wait_for_timeout(600)
    moved = preview()
    section.locator("button", has_text="Reset").click(); page.wait_for_timeout(600)
    ok_step("Shapes: zooming and moving change which part of the picture shows, and Reset brings it back", zoomed != before and moved != zoomed and preview() == before, f"zoom {zoomed != before}, move {moved != zoomed}, reset {preview() == before}, lengths {len(before)} {len(preview())} {len(zoomed)} blank={before.startswith('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAAAXNSR0IArs4c6QAAAA1JREFUeF7t') }")
    ok_all("Shapes: the picture section zooms and moves the picture, Reset brings it back")
    page.click("#tab-video")
    page.locator("#marker-ring").uncheck(force=True); page.wait_for_timeout(300)
    page.locator("#marker-shapes [data-shape=pin]").click(); page.wait_for_timeout(300)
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
    page.locator("#marker-shapes [data-shape=arrow]").click(); page.wait_for_timeout(300)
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
    page.locator("#marker-shapes [data-shape=dot]").click(); page.wait_for_timeout(300)
    ok_step("Dot: the pulse switch shows for a Dot, on in a new project", page.locator("#marker-pulse-field").is_visible() and page.locator("#marker-pulse-field input").is_checked())
    open_preview(page)
    scrub(450); on1 = ink()
    scrub(460); on2 = ink()
    snap(page.locator("#stage"), path=f"{OUT}/shape-dot-pulse.png")
    page.click("#close-player")
    page.locator("#marker-pulse-field input").uncheck(); page.wait_for_timeout(300)
    open_preview(page)
    scrub(450); off1 = ink()
    page.click("#close-player")
    ok_step("Dot: the pulse draws a ring around the dot that moves on with time", on1["pulse"] != "" and on2["pulse"] != "" and on1["pulse"] != on2["pulse"] and off1["pulse"] == "" and on1["faint"] > off1["faint"] + 20, f"{on1['pulse']} {on2['pulse']} {off1['pulse']} ink {on1['faint']} vs {off1['faint']}")
    ok_all("Dot: the pulse switch, a ring that moves on with time")
    page.locator("#marker-pulse-field input").check(); page.wait_for_timeout(200)
    # Shape per team: the team's own beats the video's, a leg's own beats the team's.
    page.locator("#marker-shapes [data-shape=round]").click(); page.wait_for_timeout(200)
    page.click("#tab-route")
    settings = page.locator("#team-settings")
    if not settings.evaluate("e => e.open"): settings.locator("summary").first.click()
    team_shape = settings.locator("select.team-shape")
    ok_step("Team shape: the team settings offer a shape, the video's named first", team_shape.count() == 1 and "Video setting (Round)" in (team_shape.locator("option").first.text_content() or ""), str(team_shape.count()))
    team_shape.select_option("pin"); page.wait_for_timeout(400)
    open_preview(page); scrub(300)
    team_icon = ink()["icon"]
    page.click("#close-player")
    leg = open_leg(page, 0)
    if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
    page.wait_for_timeout(200)
    leg_shape = leg.locator("select").filter(has=page.locator("option", has_text="Team setting (Pin)"))
    ok_step("Team shape: a leg names the team's shape as its default", leg_shape.count() == 1, str(leg_shape.count()))
    leg_shape.select_option("flag"); page.wait_for_timeout(400)
    open_preview(page); scrub(150)
    leg_icon = ink()["icon"]; scrub(800); later_icon = ink()["icon"]
    page.click("#close-player")
    ok_step("Team shape: the team's shape beats the video's, a leg's own beats the team's", "|pin:" in team_icon and "|flag:" in leg_icon and "|pin:" in later_icon, f"{team_icon} / {leg_icon} / {later_icon}")
    ok_all("Team shape: offered in the team settings, named on a leg, team beats video and leg beats team")
    leg_shape.select_option("auto")
    if not settings.evaluate("e => e.open"): settings.locator("summary").first.click()  # opening a leg may fold the team settings
    team_shape = page.locator("#team-settings select.team-shape"); team_shape.select_option("auto"); page.wait_for_timeout(300)
    # The marker's fine-tuning: every control changes the picture; Reset brings it back.
    mark = page.locator("#team-settings .mark-input"); mark.fill("🦊"); mark.press("Enter"); page.wait_for_timeout(400)
    page.click("#tab-video")
    fine = page.locator("#marker-fine")
    ok_step("Fine-tune: folded, it says the marker is standard", not fine.evaluate("e => e.open") and "Standard" in fine.locator("summary").inner_text())
    fine.locator("summary").click(); page.wait_for_timeout(200)
    preview = lambda: page.locator("#marker-fine-preview canvas").evaluate("c => c.toDataURL()")
    base = preview()
    seen = {}
    for key, value in [("border", "1.8"), ("icon", "0.7"), ("iconX", "0.6"), ("iconY", "-0.6"), ("badge", "tl"), ("badgeSize", "1.5")]:
        set_bound(page, f"video.traveler.{key}", value); page.wait_for_timeout(250)
        seen[key] = preview()
        set_bound(page, f"video.traveler.{key}", {"border": 1, "icon": 1, "iconX": 0, "iconY": 0, "badge": "auto", "badgeSize": 1}[key]); page.wait_for_timeout(250)
    ok_step("Fine-tune: outline, icon size and place, badge corner and size each change the marker", all(v != base for v in seen.values()) and len(set(seen.values())) == 6, str({k: v != base for k, v in seen.items()}))
    ok_all("Fine-tune: folded says Standard, each control changes the marker")
    for shape in ["round", "pin", "tile", "flag", "arrow", "float"]:
        page.locator(f"#marker-shapes [data-shape={shape}]").click(); page.wait_for_timeout(200)
        for corner in ["auto", "tl"]:
            set_bound(page, "video.traveler.badge", corner); page.wait_for_timeout(200)
            snap(page.locator("#marker-fine-preview"), path=f"{OUT}/shape-fine-{shape}-{corner}.png")
    set_bound(page, "video.traveler.badge", "auto")
    page.locator("#marker-shapes [data-shape=round]").click(); page.wait_for_timeout(200)
    set_bound(page, "video.traveler.border", "1.6"); set_bound(page, "video.traveler.shadowOpacity", "0.5"); page.wait_for_timeout(300)
    ok_step("Fine-tune: a changed look says Custom", "Custom" in fine.locator("summary").inner_text())
    page.click("#marker-fine-reset"); page.wait_for_timeout(400)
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
    field.locator("select").select_option("pin"); page.wait_for_timeout(700)
    button = field.locator("button.shape-from")
    ok_step("From this leg on: offered next to the leg's shape, with what it does", button.inner_text() == "Use for this and all later legs" and "Later legs keep this shape" in field.locator(".hint").inner_text(), button.inner_text())
    button.click(); page.wait_for_timeout(700)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-2.json")["teams"][0]["legs"]]
    ok_step("From this leg on: this and every later leg get the shape, earlier ones keep theirs", shapes_now == ["auto", "pin", "pin"], str(shapes_now))
    page.click("#undo-button"); page.wait_for_timeout(500)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-3.json")["teams"][0]["legs"]]
    ok_step("From this leg on: one Undo takes it back", shapes_now == ["auto", "pin", "auto"], str(shapes_now))
    ok_all("From this leg on: offered, sets this and later legs, one Undo")
    ok_step("From this leg on: the last leg has nothing later, so no button", leg_shape(2).locator("button.shape-from").count() == 0 and page.locator(".leg").nth(2).locator(".leg-details select:has(option[value=pin])").count() >= 1)
    # From the middle of a run (stop 2 is a bend point): the run's earlier part changes too.
    stop_menu(page, 1, "Hide marker"); page.wait_for_timeout(400)
    field = leg_shape(1)
    field.locator("select").select_option("flag"); page.wait_for_timeout(300)
    field.locator("button.shape-from").click(); page.wait_for_timeout(400)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-4.json")["teams"][0]["legs"]]
    ok_step("From this leg on: from the middle of a run, the whole run and later legs", shapes_now == ["flag", "flag", "flag"], str(shapes_now))
    ok_all("From this leg on: no button on the last leg, from the middle of a run the whole run")
    field = leg_shape(1)
    field.locator("select").select_option("auto"); page.wait_for_timeout(300)
    ok_step("From this leg on: on 'Video setting' it resets later legs instead", "Video setting for this and later legs" == field.locator("button.shape-from").inner_text(), field.locator("button.shape-from").inner_text())
    field.locator("button.shape-from").click(); page.wait_for_timeout(400)
    shapes_now = [l["markerShape"] for l in save_project(page, "from-leg-5.json")["teams"][0]["legs"]]
    ok_step("From this leg on: later legs go back to the video setting", shapes_now == ["auto", "auto", "auto"], str(shapes_now))
    ok_all("From this leg on: on Video setting it resets later legs")
    ctx.close()

def suite_timeline(browser):
    """The timeline's marks: camera lane, strip, key, detail with Edit and Watch, keyboard, phone layout and clusters."""
    load = load_project
    ctx, page = new_page(browser, **DESKTOP)
    page.locator("text=Start from the demo").click(); route_ready(page)
    trip = save_project(page, "timeline.json")
    legs = trip["teams"][0]["legs"]
    for l in legs: l.update({"duration": 8, "hold": 0, "autoDuration": True, "keys": [], "cameraStops": [], "waits": [], "points": [], "event": "", "camera": "auto"})
    trip["video"].update({"switches": [], "points": False})
    trip["video"]["camera"]["mode"] = "follow"
    load(page, trip); page.wait_for_timeout(500)
    ok_step("Timeline: a plain trip has no camera lane and no strip", page.locator("#timeline .timeline-lane:visible").count() == 0 and page.locator("#timeline .timeline-strip:visible").count() == 0)
    ok_step("Timeline: a plain trip has no key button", page.locator("#timeline .timeline-key").count() == 0)
    ok_step("Timeline: its name says how to use it in plain words", "segment" not in (page.get_attribute("#timeline", "aria-label") or "") and "drag the end of a leg" in (page.get_attribute("#timeline", "aria-label") or ""))
    ok_all("Timeline: a plain trip has no lane, strip or key; its name says how to use it")
    # Every kind of mark.
    legs[1].update({"hold": 3, "event": "Missed the train", "keys": [{"at": 0.3, "zoom": 11, "angle": None, "look": None}, {"at": 0.36, "zoom": 12, "angle": None, "look": None}]})
    legs[2].update({"waits": [{"at": 0.5, "seconds": 2, "note": ""}], "points": [{"at": 1, "value": 1, "note": "Found the flag"}]})
    legs[-1]["cameraStops"] = [{"at": 0.4, "hold": 3, "flyIn": 1.5, "flyOut": 2, "view": {"look": "place", "center": [50.09, 14.4], "zoom": 12, "pitch": 0, "bearing": 0, "name": "Prague Castle"}}]
    trip["video"].update({"points": True, "follow": "all", "switches": [{"at": trip["video"]["intro"] + 22, "follow": trip["teams"][0]["id"]}]})
    load(page, trip); page.wait_for_timeout(800)
    kinds = lambda band: page.eval_on_selector_all(f"#timeline .timeline-row.is-active .timeline-{band} .tl-mark", "els => els.map(e => e.dataset.kind)")
    lane, strip = kinds("lane"), kinds("strip")
    ok_step("Timeline marks: the camera lane has moves, the detour and the follow switch", sorted(lane) == ["follow", "hold", "move", "move"], str(lane))
    ok_step("Timeline marks: the strip has the wait, the points and the event", sorted(strip) == ["event", "points", "wait"], str(strip))
    ok_step("Timeline marks: the bar keeps the pause and the wait as stripes", page.locator("#timeline .segment-hold[data-kind=pause]").count() == 1 and page.locator("#timeline .wait-mark").count() == 1)
    ok_all("Timeline marks: the lane, the strip and the bar's stripes")
    labels = page.eval_on_selector_all("#timeline .tl-mark", "els => Object.fromEntries(els.map(e => [e.dataset.kind, e.getAttribute('aria-label')]))")
    ok_step("Timeline marks say what they are in plain words", labels["hold"].startswith("Camera detour · shows Prague Castle") and "back in 2\u00a0s" in labels["hold"]
       and labels["follow"].startswith("From 0:") and f"follows {trip['teams'][0]['name']}" in labels["follow"] and labels["move"].startswith("Camera move 2 · at 0:") and "Found the flag" in labels["points"], str(labels))
    ok_step("Timeline marks carry their video time", all(page.eval_on_selector_all("#timeline .tl-mark", "els => els.map(e => e.dataset.time !== undefined)")))
    ok_all("Timeline marks: plain words and video times")
    # The key lists only the marks this trip has.
    page.locator("#timeline .timeline-key").click(); page.wait_for_timeout(200)
    key = page.locator(".popover-key").inner_text()
    ok_step("Key: lists the marks this trip has", all(w in key for w in ["Stripes: the marker stands still", "Wait on the way", "Pause at the stop", "Camera move", "Camera detour", "Camera follows another team", "Points given here", "Event shown here"]), key)
    ok_step("Key: leaves out marks the trip doesn't have", not any(w in key for w in ["zoom in for a moment", "circle the stop", "Travelling together", "Waiting at the stop", "Seconds set by you"]), key)
    ok_all("Key: lists the marks the trip has, and only those")
    page.keyboard.press("Escape")
    # Hover names a mark at once; a click shows it with Edit and Watch.
    hold = page.locator("#timeline .tl-mark[data-kind=hold]")
    hold.locator(".tl-chip").hover(); page.wait_for_timeout(150)
    ok("Hover names the mark", page.locator("#timeline .timeline-hover").is_visible() and "Camera detour" in page.inner_text("#timeline .timeline-hover"))
    hold.locator(".tl-chip").click(); page.wait_for_timeout(200)
    pop = page.locator(".popover-mark")
    ok_step("Clicking a mark shows what it is, with Edit and Watch", pop.count() == 1 and "Camera detour · Prague Castle" in pop.inner_text() and pop.locator("button", has_text="Edit").count() == 1 and pop.locator("button", has_text="Watch").count() == 1, pop.inner_text() if pop.count() else "")
    pop.locator("button", has_text="Edit").click(); page.wait_for_timeout(500)
    open_leg_index = page.eval_on_selector_all(".leg", "els => els.findIndex(e => e.classList.contains('is-open'))")
    ok_step("Edit opens the detour's leg with Camera stops open", open_leg_index == len(legs) - 1 and page.locator(".leg.is-open .camera-stops[open]").count() == 1, str(open_leg_index))
    # Watch opens the preview at that moment.
    when = float(hold.get_attribute("data-time"))
    hold.locator(".tl-chip").click(); page.locator(".popover-mark button", has_text="Watch").click(); page.wait_for_timeout(300)
    shown = float(page.get_attribute("#scrubber", "data-time") or -1)
    ok_step("Watch opens the preview at the mark", page.locator("#player").is_visible() and when - 0.1 <= shown <= when + 2.5, f"{shown} vs {when}")
    ok_all("Marks: a click shows what it is, Edit opens the leg, Watch the preview")
    page.locator("#close-player").click(); page.wait_for_timeout(300)
    # Keyboard: the lane is one tab stop, arrows move between marks, Enter opens.
    first = page.locator("#timeline .timeline-lane .tl-mark[tabindex='0']")
    ok_step("Keyboard: the lane is one tab stop", first.count() == 1)
    first.focus(); page.keyboard.press("ArrowRight")
    moved = page.evaluate("document.activeElement.closest('.timeline-lane') && document.activeElement.getAttribute('tabindex') === '0' && document.activeElement !== document.querySelector('#timeline .timeline-lane .tl-mark')")
    page.keyboard.press("End"); page.keyboard.press("Enter"); page.wait_for_timeout(200)
    ok_step("Keyboard: arrows move between marks and Enter opens one", bool(moved) and page.locator(".popover-mark").count() == 1)
    ok_all("Keyboard: the lane is one tab stop, arrows and Enter")
    page.keyboard.press("Escape")
    snap(page.locator("#timeline"), path=f"{OUT}/timeline-desktop.png")
    ctx.close()
    # Phones: header, strip, detail line, clusters, nothing sideways.
    ctx, page = new_page(browser, viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    load(page, trip); page.wait_for_timeout(1000)
    ok_step("Phone timeline: a header line with the total and the key", page.locator("#timeline .timeline-head-total").is_visible() and page.locator("#timeline .timeline-key").is_visible())
    over = page.evaluate("[document.documentElement.scrollWidth, document.querySelector('#timeline').scrollWidth, document.querySelector('#timeline').clientWidth]")
    ok_step("Phone timeline: nothing scrolls sideways (390 px)", over[0] <= 390 and over[1] <= over[2], str(over))
    pill = page.locator("#timeline .timeline-lane .tl-cluster")
    ok_step("Phone timeline: marks closer than 22 px become one pill", pill.count() == 1 and pill.inner_text() == "2", str(pill.count()))
    ok_all("Phone timeline: a header line, no sideways scrolling, close marks as one pill")
    page.locator("#timeline .tl-mark[data-kind=hold] .tl-chip").tap(); page.wait_for_timeout(300)
    detail = page.locator("#timeline .timeline-detail")
    sizes = page.eval_on_selector_all("#timeline .timeline-detail button", "els => els.map(e => Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width)))")
    ok_step("Phone: a tapped mark opens the detail line with Edit and Watch", detail.is_visible() and "Camera detour" in detail.inner_text() and "Edit" in detail.inner_text() and "Watch" in detail.inner_text(), detail.inner_text() if detail.count() else "")
    ok_step("Phone: the detail line's buttons are 44 px", min(sizes) >= 44, str(sizes))
    title = page.inner_text("#timeline .timeline-detail-head strong")
    page.locator("#timeline .timeline-step[data-step='-1']").tap(); page.wait_for_timeout(200)
    ok_step("Phone: ‹ › step through the marks", page.inner_text("#timeline .timeline-detail-head strong") != title, page.inner_text("#timeline .timeline-detail-head strong"))
    ok_all("Phone: a tapped mark opens the detail line with 44 px buttons, ‹ › step")
    pill.tap(); page.wait_for_timeout(200)
    ok_step("Phone: a pill opens its first mark, 1 of 2", "1 of 2" in page.inner_text("#timeline .timeline-detail-head strong"))
    page.locator("#timeline .timeline-edit").tap(); page.wait_for_timeout(600)
    ok_step("Phone: Edit opens the leg with Camera moves", page.locator(".leg.is-open .camera-moves").count() == 1 and page.eval_on_selector_all(".leg", "els => els.findIndex(e => e.classList.contains('is-open'))") == 1)
    ok_all("Phone: a pill opens its first mark, Edit opens the leg")
    snap(page.locator("#timeline"), path=f"{OUT}/timeline-phone.png")
    ctx.close()
    ctx, page = new_page(browser, viewport={"width": 362, "height": 780}, is_mobile=True, has_touch=True)
    load(page, trip); page.wait_for_timeout(800)
    over = page.evaluate("[document.documentElement.scrollWidth, document.querySelector('#timeline').scrollWidth, document.querySelector('#timeline').clientWidth]")
    ok("Phone timeline: nothing scrolls sideways (362 px)", over[0] <= 362 and over[1] <= over[2], str(over))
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
            route_ready(page); page.wait_for_timeout(800)
            shot("2-demo")
            leg = open_leg(page, 1)
            if not leg.locator(".leg-details").is_visible(): leg.locator(".leg-more > summary").click()
            page.wait_for_timeout(300)
            shot("3-open-leg")
            page.locator("#tab-style").click(); page.wait_for_timeout(500)
            shot("4-style")
            page.locator("#tab-video").click(); page.wait_for_timeout(500)
            shot("5-video")
            page.locator("#preview-button").click(); page.wait_for_timeout(1200)
            stage_idle(page, lambda: page.locator("#scrubber").fill("400"))
            shot("6-preview")
            # The Moment bar open at that moment (heading, buttons, reason line).
            page.evaluate("document.querySelector('#move-button').click()"); page.wait_for_timeout(300)
            shot("6b-moment")
            page.locator("#close-player").click()
            page.locator("#tab-route").click()
            teams_on(page)
            page.click("#menu summary"); page.click("#new-project"); page.wait_for_timeout(300)
            page.locator("text=Or start from the team race demo").click()
            route_ready(page); page.wait_for_timeout(800)
            shot("7-team-race")
            ctx.close()
    ok("Screenshots for the UX review are saved", len([f for f in os.listdir(OUT) if f.startswith("screens-")]) >= 32)

SUITES = {name[len("suite_"):]: fn for name, fn in list(globals().items()) if name.startswith("suite_")}
# Measured run time in seconds (4 jobs, 4 cores, SwiftShader, 19 Dec 2026). The runner starts the longest
# first, so parallel runs finish together, and kills a suite that takes more than twice its cost (at least 60 s).
# Times measured on this machine are kept in .costs.json (ignored by git) and win over this table.
COST = {"creator_circle": 147, "camera_detours": 126, "camera_steady": 92, "camera_view": 70, "shapes_picker": 68,
        "creator_detours": 67, "editing": 61, "view3d": 61, "editor": 50, "solo": 45, "shapes_tuning": 44, "creator_waits": 43,
        "creator_camera": 39, "screens": 37, "routing": 33, "features": 30, "teams": 27, "clock": 24, "search": 24,
        "creator_export": 24, "marker": 20, "phone": 16, "timeline": 16, "review": 10, "photos": 9, "fixes": 8, "design": 3}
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
