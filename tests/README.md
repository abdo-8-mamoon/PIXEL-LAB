# Manual test checklist

Run with `python -m http.server 8000` and open localhost:8000.

- [ ] Upload JPG, PNG and WEBP; drag/drop; invalid file feedback.
- [ ] Capture from a camera after granting permission.
- [ ] Test all 19 operations on a real image and inspect both previews.
- [ ] Test second-image blending and subtraction with different dimensions.
- [ ] Change every visible parameter and apply again.
- [ ] Show and copy the operation-specific Python code for all operations.
- [ ] Undo, reset to original, clear history and download PNG/JPG.
- [ ] Test zoom, mobile sidebar, light/dark mode and narrow viewport.
- [ ] Install PWA over HTTPS and check offline shell after first load.
- [ ] Inspect browser console and camera permissions.

Automated browser/device testing has not been performed in this environment. Do not treat this checklist as a completed test report.
