# PIXEL LAB — Image Processing Studio

An interactive, installable web studio for the classical digital image processing operations taught in an
undergraduate image processing course. Upload or capture a photo, apply any of **19 operations**, compare the
original and the processed result with a draggable before/after slider, read the algorithm explanation, and watch
the **Python (OpenCV + NumPy)** code run.

The processing engine is Python. There is no JavaScript implementation of any algorithm: the browser UI hands the
pixels to **Pyodide**, runs the exact code the panel displays, and draws the array that comes back. Everything
still runs in the browser, so the site deploys to GitHub Pages with no server.

---

## Contents

- [Overview](#overview)
- [The Python engine](#the-python-engine)
- [Watching Python run](#watching-python-run)
- [The 19 operations](#the-19-operations)
- [Measured performance](#measured-performance)
- [The landing hero](#the-landing-hero)
- [Technologies](#technologies)
- [Project structure](#project-structure)
- [Run it locally](#run-it-locally)
- [Deploy on GitHub Pages](#deploy-on-github-pages)
- [Install it as a PWA](#install-it-as-a-pwa)
- [Tests](#tests)
- [Screenshots](#screenshots)
- [Photo credit](#photo-credit)
- [Team members](#team-members)
- [Notes and limitations](#notes-and-limitations)

---

## Overview

PIXEL LAB is a university project built as a real product rather than a mockup:

- the image processing is **real Python**, running in the browser through Pyodide, with numpy and the Pyodide
  build of opencv-python;
- every operation has its own controls, its own explanation and its own Python source, and the code you read is
  the code that runs;
- the interface is a single-page app with a calm editorial landing page and a three-panel studio (operations,
  workspace, details), plus a result section that scrolls in below it;
- the whole thing is a **PWA**: it installs, it opens offline, and it never needs a server.

## The Python engine

**One source of truth.** The Python for all 19 operations lives in `python/op_code.json`, as a list of lines with
`{{placeholder}}` markers for the parameters. Three things read that file:

| Reader | What it does |
| --- | --- |
| `js/python-engine.js` | substitutes the current parameter values and runs the result in Pyodide |
| `python/pl_code.py` | the same substitution for the build scripts and the CLI demo |
| `python/build_hero_frames.py` | renders the landing frames with the same code |

So the studio, the command-line demo and the hero frames can never drift apart, and there is no second
implementation of any algorithm anywhere in the project.

**How a run works.** Pressing Apply:

1. takes the pixels currently on the canvas (`ImageData`, RGBA) and copies them into a NumPy array in BGR order;
2. splits the displayed Python into its top-level statements and executes them one by one, so the panel can show
   which statement is running;
3. reads `result` back as a NumPy array, converts it to RGBA, and draws it on the canvas.

`img` and (for blending and subtraction) `second` are the only things the studio provides: every snippet starts
with a comment saying so. Everything else — the OpenCV call, the parameters, the arithmetic — is in the text you
see.

**Loading, once.** Nothing is downloaded on the landing page. The first Apply loads Pyodide 0.27.7, numpy 2.0.2 and
opencv-python 4.10.0 from the jsDelivr CDN, with byte-accurate progress ("Loading Python… 40%"), then switches to
"Running…". Later applies reuse the loaded runtime, and later visits get it from the browser's HTTP cache. The
service worker does **not** precache it (see [Notes](#notes-and-limitations)).

**Parameters, chaining, undo, export.** Every operation still chains on the current result, `Start from original`
applies to the untouched original, undo and reset work on the returned arrays, and the full-resolution export
re-runs the recorded Python — the exact text that ran at working size — on the untouched original pixels.

## Watching Python run

The right-hand panel shows a Python block while an operation runs:

- **the code**, with line numbers, the same text as SHOW PYTHON CODE;
- **progress**: a bar for the statements completed and a highlighted line for the statement being executed, plus
  a running clock in tenths of a second;
- **a console** that captures anything the script prints (`print()` in the histogram and Otsu snippets) and, if
  the run fails, the full Python traceback in plain text with the failing line marked in red;
- **the measured runtime** of that run.

The highlight is honest about its granularity: it moves one top-level statement at a time. A single-statement
operation such as the dithering loop stays highlighted on its `for` line for the whole run, and the clock and the
console are the only live feedback during it. There is no per-line tracing, because `sys.settrace` would make the
pure-Python loops several times slower.

## The 19 operations

| # | Category | Operation | Controls |
| --- | --- | --- | --- |
| 1 | A — Point operations | RGB → Grayscale | luminance / average / lightness |
| 2 | A | Brightness (add / subtract) | offset −150…+150 |
| 3 | A | Multiplication / Division | mode + factor 0.1…3 (division by zero guarded) |
| 4 | A | Complement (negative) | — |
| 5 | A | Solarization | threshold 0…255 |
| 6 | B — Histogram operations | Histogram | RGB + grayscale charts |
| 7 | B | Image blending | second image + alpha 0…1 |
| 8 | B | Image subtraction | second image + absolute / clipped |
| 9 | B | Histogram stretching | min–max / percentile + clip % |
| 10 | C — Filtering | Average filter | 3×3 … 11×11 |
| 11 | C | Gaussian filter | kernel 3×3 … 15×15 + sigma |
| 12 | C | Salt & pepper noise | density % + new sample |
| 13 | C | Median filter | 3×3 … 9×9 |
| 14 | D — Morphology | Dilation | element size + square / cross |
| 15 | D | Erosion | element size + square / cross |
| 16 | D | Opening (erode → dilate) | element size + square / cross |
| 17 | D | Closing (dilate → erode) | element size + square / cross |
| 18 | E — Advanced | Otsu thresholding | computed threshold shown, optional invert |
| 19 | E | Floyd–Steinberg dithering | classic / serpentine scan |

Morphological operations are defined on sets of pixels, so the app converts the picture to grayscale intensity and
operates on that single channel; the panel says so.

**Nothing had to fall back to NumPy.** Every operation runs on the OpenCV function its code shows: `cvtColor`,
`filter2D`, `GaussianBlur`, `medianBlur`, `getStructuringElement` + `dilate`/`erode`/`morphologyEx`, `addWeighted`,
`resize`, `calcHist`, `threshold(..., THRESH_OTSU)`. The two operations OpenCV does not provide — histogram
stretching and Floyd–Steinberg dithering — were already NumPy/Python, and their code says exactly what runs.

## Measured performance

Headless Chrome, no GPU, on a 1600 × 1100 (1.76 MP) and a 2600 × 1733 (4.5 MP) photograph, measured with
`tests/verify-python.mjs` (the number includes copying the pixels in, running the Python, and copying the result
out):

| Operation | 1600 × 1100 | 2600 × 1733 |
| --- | --- | --- |
| Grayscale | 0.50 s | 0.98 s |
| Brightness | 0.29 s | 0.45 s |
| Multiplication | 0.38 s | 0.66 s |
| Complement | 0.14 s | 0.22 s |
| Solarization | 0.44 s | 0.58 s |
| Histogram | 0.64 s | 0.78 s |
| Blend | 0.53 s | 0.77 s |
| Subtract | 0.57 s | 0.80 s |
| Stretch | 0.49 s | 0.78 s |
| Average 3×3 | 0.47 s | 0.74 s |
| Gaussian 5×5 | 0.33 s | 0.55 s |
| Salt & pepper | 0.89 s | 1.10 s |
| Median 3×3 | 0.58 s | 0.78 s |
| Dilation | 0.50 s | 0.66 s |
| Erosion | 0.49 s | 0.65 s |
| Opening | 0.53 s | 0.66 s |
| Closing | 0.57 s | 0.64 s |
| Otsu | 0.52 s | 0.63 s |
| **Dithering** | **6.5 s** | **16–17 s** |

The OpenCV calls themselves are fast (a 5×5 Gaussian on 4.5 MP takes 0.08 s inside Python); most of the time above
is the fixed cost of moving pixels across the JavaScript/Python boundary and starting a run.

**Dithering is slow, and that is not hidden.** Floyd–Steinberg is sequential, so it cannot be vectorised: it is a
Python loop over 4.5 million pixels. At 1600 × 1100 it takes about 6.5 s, at 2600 × 1733 about 16 s. The studio
shows the clock while it runs and the operation still completes. The previous JavaScript version did the same
operation in well under a second, so this is the one place where moving the engine to Python costs real time.

**First load** (cold, ~18 MB of runtime + packages over the CDN): 9.2–10.4 s until Python is ready, of which about
1–2 s is the download on a fast connection and the rest is booting the WebAssembly runtime and installing numpy and
OpenCV. With the files already in the browser cache the same load takes about 5.7 s. After that, an operation
starts immediately.

## The landing hero

The hero sweeps a real photograph through grayscale, Sobel edges, a posterised Bayer dither and an RGB channel
split. Those four processed frames used to be computed in JavaScript when the page loaded; they are now generated
once, at build time, by `python/build_hero_frames.py`, and shipped as five JPEGs in `assets/hero/` (436 KB total).
The grayscale frame is produced by the studio's own operation 1, rendered from `python/op_code.json`; the other
three are the hero's own effects, defined in the build script because they are not among the 19 operations.

The landing page therefore never downloads Pyodide, and the animation is still just a handful of `drawImage`
calls per frame. To rebuild the frames after changing the Python:

```bash
python python/build_hero_frames.py
```

## Technologies

- **HTML5** semantic markup, **CSS3** custom properties, grid, glassmorphism, keyframe animation
- **JavaScript (ES6+)** for the interface only: classic scripts, no build step, no framework, no dependencies
- **Pyodide 0.27.7** in the browser, with **NumPy 2.0.2** and **OpenCV 4.10.0** (`opencv-python`, Pyodide build)
- **Canvas 2D API** for display, **`ImageData`** for the pixels that cross the boundary
- **Service Worker** + **Web App Manifest** for the PWA
- **`getUserMedia`** for camera capture
- **Python 3** for the build scripts (`opencv-python-headless`, `numpy`)

## Project structure

```
pixel-lab/
├── index.html                  # landing page + studio markup
├── manifest.json               # PWA manifest
├── service-worker.js           # app-shell cache (never the Python runtime)
├── README.md
├── assets/
│   ├── demo-photo.jpg          # the photo the landing hero was built from (CC0, 640 × 768)
│   ├── hero/                   # the five prebuilt hero frames (480 × 576)
│   └── icons/
├── css/
│   ├── base.css                # design tokens, buttons, switches, modals, toast
│   ├── landing.css             # animated landing page
│   └── app.css                 # studio layout, the Python panel, responsive rules
├── js/
│   ├── core.js                 # ImageData copy + canvas helpers (no algorithms)
│   ├── python-engine.js        # Pyodide loader, code rendering, statement-by-statement runner
│   ├── ops.js                  # operation registry: controls, Python keys, theory
│   ├── app.js                  # UI controller: state, history, zoom, Python panel, PWA
│   └── landing.js              # landing hero: draws the prebuilt frames, scroll reveals
├── python/
│   ├── op_code.json            # THE Python for all 19 operations (single source of truth)
│   ├── pl_code.py              # renders op_code.json (same substitution as the browser)
│   ├── build_hero_frames.py    # builds assets/hero/*.jpg from the same code
│   ├── main_demo.py            # runs all 19 operations from the command line
│   └── requirements.txt
├── tests/
│   ├── verify-python.mjs       # headless-Chrome verification: all 19 ops, timings, screenshots
│   ├── cdp-driver.mjs          # tiny Chrome DevTools Protocol driver (no npm packages)
│   └── README.md
└── docs/
    ├── screenshots/            # screenshots used in this README
    └── verify/                 # the last verification run: report.json + screenshots
```

Every path in the project is **relative**, so the app works from a subdirectory such as
`https://username.github.io/pixel-lab/`.

## Run it locally

The app is static, but a service worker and the camera need a real origin, so serve the folder instead of opening
the file directly.

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

`http://localhost` counts as a secure context, so the camera and the service worker work there without HTTPS. The
first Apply downloads about 18 MB of Python runtime from the CDN, so that first run needs a connection.

Running the Python from the command line (it executes the same `op_code.json` the browser runs):

```bash
cd python
pip install -r requirements.txt
python main_demo.py path/to/photo.jpg     # writes ./output/*.png
python main_demo.py --self-test           # synthesises a test image
python build_hero_frames.py               # rebuilds assets/hero/*.jpg
```

## Deploy on GitHub Pages

1. Create a repository and push the **contents of this folder** (so that `index.html` is at the repository root).
2. In the repository go to **Settings → Pages**.
3. Under *Build and deployment*, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, then **Save**.
4. Wait for the deployment, then open `https://<username>.github.io/<repository>/`.

There is no build step. The Python runtime comes from the jsDelivr CDN at run time, so nothing has to be bundled
and the repository stays small.

## Install it as a PWA

1. Serve the app over **HTTPS** (GitHub Pages does this for you) or from `http://localhost`.
2. Open it in Chrome, Edge or Samsung Internet on Android, or Chrome / Edge on desktop.
3. Click the **Install App** button in the top bar, or use the browser menu → *Install app* / *Add to Home Screen*.
4. The app opens in its own window, and the shell is cached for offline use.

Notes:

- Service workers, the install prompt and `getUserMedia` **require a secure context**.
- On iOS the install path is Safari → Share → *Add to Home Screen*.
- Camera capture needs permission; if it is denied the app explains what to change instead of failing silently.

## Tests

- `tests/verify-python.mjs` — the end-to-end check used for the numbers above. In headless Chrome it uploads a
  1600 × 1100 and a 2600 × 1733 photograph, applies all 19 operations through the real controls, exercises every
  parameter variant, compares the code SHOW PYTHON CODE displays with the code that ran, checks the run panel
  (code, progress, console, traceback), the full-resolution export, undo, a 390 px phone layout, and the offline
  message when the CDN cannot be reached. It fails on any console error, any Python traceback, or any mismatch,
  and writes `docs/verify/report.json` plus screenshots.

  ```bash
  python3 -m http.server 8000          # from the project root, in another shell
  node tests/verify-python.mjs --base=http://127.0.0.1:8000/
  ```

  It needs Node 20+ and a `google-chrome` binary (set `CHROME_BIN` if it is elsewhere). No npm packages.

- `python/main_demo.py --self-test` — runs all 19 snippets through CPython + OpenCV, which catches a broken
  snippet without a browser.

## Screenshots

**Landing page, night treatment**

![Landing page](docs/screenshots/landing.jpg)

**Landing page, daylight treatment**

![Landing page in the light theme](docs/screenshots/landing-light.jpg)

**Studio with a filter applied and the divider dragged**

![Studio](docs/screenshots/dashboard.jpg)

**Result section with the full-resolution export**

![Result section](docs/screenshots/result.jpg)

**Python code viewer**

![Python code viewer](docs/screenshots/code.jpg)

**Phone layout**

<img src="docs/screenshots/mobile.jpg" alt="Mobile layout" width="280" />

The screenshots in `docs/verify/` are produced by the verification run and show the Python panel mid-run.

## Photo credit

The photograph in the landing hero is *Tabby cat with blue eyes* by **AdinaVoicu** (Pixabay), released under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) and served from
[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Tabby_cat_with_blue_eyes-3336579.jpg). It ships as
`assets/demo-photo.jpg`, 640 × 768, 70 KB, and `assets/hero/*.jpg` are derived from it.

## Team members

- **Abdelrahman Mamoon**
- **Abdelrahman Elhoshy**
- **Yousef Hamed**

## Notes and limitations

- **Python, once.** The first Apply downloads about 18 MB (Pyodide + numpy + opencv-python) from the jsDelivr CDN.
  After that the browser caches it, so later visits start in a few seconds, and a reload works offline once the
  files are cached. If the CDN cannot be reached, the studio says so in one plain sentence instead of showing a
  stack trace.
- **The runtime is not precached.** The service worker caches the app shell only. Precaching tens of megabytes of
  WebAssembly would make the first visit slow and would break the install prompt on slow connections, so the
  browser's own HTTP cache does that job.
- **Dithering is slow.** 6.5 s at 1600 × 1100 and 16–17 s at 2600 × 1733, because Floyd–Steinberg is a sequential
  loop that cannot be vectorised. Everything else finishes in about a second.
- **No backend.** All processing happens in the browser, which is why the app deploys to GitHub Pages.
- **Large images are downscaled for the workspace.** Anything above 2600 px on its longest side is resized on
  import; the full-resolution export re-runs the recorded Python on the untouched original instead.
- **Morphology outputs grayscale.** Dilation, erosion, opening and closing are single-channel operations.
- **Blend and subtract resize the second image.** The Python code scales it to cover and centre-crops it, and the
  panel says so.
- **Histogram is a measurement.** Operation 6 draws charts and does not change the image, so it does not add a step
  to the undo history.
- **Division by zero** in operation 3 is guarded by substituting 0.05 instead of producing undefined values.
- **Rounding.** OpenCV and NumPy truncate where the old JavaScript implementation rounded, so a pixel can differ by
  one level from the previous version. The verification run compares results and reports the differences.

## License

MIT — free to use for coursework, teaching and demos.
