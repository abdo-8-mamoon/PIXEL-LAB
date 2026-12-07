# Tests

Two checks, no npm packages required.

## 1. The Python itself (no browser)

```bash
cd python
pip install -r requirements.txt
python main_demo.py --self-test
```

This renders every operation from `op_code.json` with the studio's default parameters and executes it with
CPython + OpenCV. If a snippet has a typo or uses a function that is not available, it fails here in a second.

## 2. The studio in headless Chrome

```bash
# from the project root
python3 -m http.server 8000

# in another shell
node tests/verify-python.mjs --base=http://127.0.0.1:8000/
```

What it checks:

- all 19 operations applied through the real controls, at 1600 × 1100 and at 2600 × 1733;
- every parameter variant (all three grayscale methods, division, clipped subtraction, percentile stretching,
  inverted Otsu, serpentine dithering);
- that the code **SHOW PYTHON CODE** displays is exactly the code that ran, for all 19;
- the Python panel: visible, code drawn, progress text, console output from `print()`;
- a deliberate failing snippet, to check the traceback and the highlighted line;
- the full-resolution export re-runs the recorded Python chain;
- undo, and a 390 px phone layout (no sideways scrolling, Apply visible);
- the offline shell, and the plain message shown when the Python CDN cannot be reached;
- no console errors and no Python tracebacks anywhere in the run.

It writes `docs/verify/report.json` (all timings, every operation) and screenshots into `docs/verify/`.

Requirements: Node 20+ and a Chrome binary named `google-chrome` (override with `CHROME_BIN`). The driver
`cdp-driver.mjs` speaks the Chrome DevTools Protocol directly, so there is nothing to install.

### Test images

By default the script scales `assets/demo-photo.jpg` to the two sizes, so it is self-contained. To time a real
photograph, pass the images as URLs relative to the page:

```bash
node tests/verify-python.mjs --base=http://127.0.0.1:8000/ \
  --img1600=../../photos/photo-1600x1100.jpg --img2600=../../photos/photo-2600x1733.jpg \
  --second1600=../../photos/second-1600x1100.jpg --second2600=../../photos/second-2600x1733.jpg
```
