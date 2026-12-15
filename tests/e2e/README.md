# Browser tests

Playwright (Python) tests against the built app, with fake local servers for vector tiles, routing (BRouter), Overpass, Nominatim (search and reverse lookups), adsbdb and terrarium elevation tiles. No real map service is contacted. They cover routing, rendering, camera steadiness, phone layouts and real MP4 exports.

```sh
npm run build
pip install -r tests/e2e/requirements.txt
python3 -m playwright install chromium   # or point to any Chrome/Chromium
python3 -I tests/e2e/e2e.py dist <path to chrome> /tmp/e2e-shots
```

- Without a GPU, the browser runs with SwiftShader (`--use-angle=swiftshader`); a full run takes about 7 minutes. 3D exports with terrain take about 0.9 s per frame there: slow, not hung.
- Screenshots of each step go to the given folder.
- `photos/` and `photos-android/` are test photos with (and without) locations; `make_photos.py` made them.
- Never name a variable `box` in the test file: it shadows shapely's `box`.
