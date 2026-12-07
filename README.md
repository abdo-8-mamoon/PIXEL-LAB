# PIXEL LAB — Image Processing Studio

A client-side educational image-processing studio built with HTML, CSS and JavaScript Canvas. Images stay in the browser; no Python server or external image upload is used.

## Features
- Upload JPG, PNG and WEBP images; drag and drop; camera capture where supported.
- 19 operations: grayscale, brightness, multiplication/division, negative, solarization, RGB histogram, blending, subtraction, histogram stretching, average, Gaussian, salt-and-pepper noise, median, dilation, erosion, opening, closing, Otsu thresholding and Floyd–Steinberg dithering.
- Before/after previews, operation parameters, undo, reset, zoom, download PNG/JPG and Python reference code.
- Responsive layout, light/dark toggle and PWA shell caching.

## Run locally
Use a local static server (service workers and camera require localhost or HTTPS):
```bash
python -m http.server 8000
```
Open http://localhost:8000.

## GitHub Pages
1. Create a GitHub repository and upload the contents of this folder to its root.
2. Open **Settings → Pages**.
3. Select **Deploy from a branch**, choose `main` and `/ (root)`, then Save.
4. Open the published HTTPS URL. Relative paths are used for repository subdirectories.

## Install as an app
Open the site over HTTPS (GitHub Pages is HTTPS) or localhost in a supported browser, then use **Install App** when offered or the browser's install menu. Camera access also requires HTTPS or localhost and user permission. PWA installation varies by browser.

## Team
- Abdelrahman Mamoon
- Abdelrahman Elhoshy
- Yousef Hamed

## Architecture and limitations
The 19 image operations run locally in JavaScript. The Python snippets shown in the code viewer are educational OpenCV/NumPy reference implementations and are not executed by the website. Morphology is applied to grayscale intensity images in this implementation. Histogram display opens a separate browser window. Very large images are downscaled to a maximum dimension of 2200 pixels for browser performance. Camera and install prompts depend on browser support.

## Project structure
- `index.html` — app markup
- `css/style.css` — responsive design system
- `js/app.js` — interface, image loading, history and export
- `js/filters/algorithms.js` — image-processing algorithms
- `python/` — runnable Python reference modules
- `manifest.json`, `service-worker.js` — PWA support
- `tests/` — manual test checklist

## Testing
See `tests/README.md`. Run the local server and test in a modern Chromium/Firefox browser. This package was checked for required assets and JavaScript syntax; full browser/device testing is still required before production claims.
