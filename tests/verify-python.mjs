/* ============================================================
   PIXEL LAB — tests/verify-python.mjs
   End-to-end verification in headless Chrome:

     - all 19 operations applied through the real UI, in Python
     - the code SHOW CODE displays is the code that ran
     - every template variant exercised
     - per-operation timings on a 1600x1100 and a 2600x1733 image
     - the Python panel: code, progress, console, traceback
     - no console errors, no Python tracebacks
     - a 390 px phone layout
     - the full-resolution export and the offline message

   Usage:
     python3 -m http.server 8000          # from the project root
     node tests/verify-python.mjs --base=http://127.0.0.1:8000/ [--out=./docs/verify]
        [--img1600=tests/fixtures/photo-1600x1100.jpg] [--img2600=...]
        [--second1600=...] [--second2600=...]

   Without --img* the two test images are built in the page by scaling
   assets/demo-photo.jpg to the requested size, so the run is self-contained.
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { launchAndOpen, sleep } from './cdp-driver.mjs';

const args = {};
for (const arg of process.argv.slice(2)) {
  const [k, ...rest] = arg.replace(/^--/, '').split('=');
  args[k] = rest.join('=');
}
const BASE = args.base || 'http://127.0.0.1:8000/';
const OUT = path.resolve(args.out || './docs/verify');
const CHROME = args.chrome || process.env.CHROME_BIN || 'google-chrome';
fs.mkdirSync(OUT, { recursive: true });

const OPS = [
  'grayscale', 'brightness', 'scale', 'complement', 'solarize', 'histogram', 'blend', 'subtract',
  'stretch', 'average', 'gaussian', 'saltpepper', 'median', 'dilation', 'erosion', 'opening',
  'closing', 'otsu', 'dither'
];

const VARIANTS = [
  ['grayscale', { method: 'average' }],
  ['grayscale', { method: 'lightness' }],
  ['scale', { mode: 'divide', factor: 1.5 }],
  ['subtract', { mode: 'clipped' }],
  ['stretch', { mode: 'percentile', clip: 2 }],
  ['otsu', { invert: true }],
  ['dither', { serpentine: true }]
];

const report = {
  base: BASE, chrome: null, pyodide: null,
  firstLoad: null, runs: [], variants: [], codeChecks: [], consoleErrors: [], failures: [], screenshots: []
};

function fail(msg) { report.failures.push(msg); console.log('FAIL ' + msg); }

const session = await launchAndOpen(BASE + 'index.html', { port: 9231, chrome: CHROME, viewport: { width: 1440, height: 900 } });
const { page } = session;

try {
  await page.waitFor('window.PL && window.PL.app && window.PL.heroDemo', { timeout: 30000, label: 'app boot' });
  await page.waitFor('window.PL.heroDemo.info().ready', { timeout: 20000, label: 'hero frames' });
  report.heroStages = await page.evaluate('PL.heroDemo.info()');

  // ---- helper functions inside the page -----------------------------------
  await page.evaluate(`window.T = {
    async image(url, w, h) {
      let source;
      if (url) {
        const blob = await (await fetch(url)).blob();
        source = await createImageBitmap(blob);
      } else {
        source = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = 'assets/demo-photo.jpg';
        });
      }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, w, h);
      return { data: g.getImageData(0, 0, w, h), canvas: c };
    },
    install(main, second) {
      PL.app.showApp();
      PL.app.setImage(main.data, {
        name: 'test-' + main.data.width + 'x' + main.data.height + '.jpg',
        size: 0, type: 'image/jpeg',
        origW: main.data.width, origH: main.data.height, scaled: false, full: main.canvas
      });
      if (second) {
        PL.app.state.second = second.data;
        PL.app.state.secondName = 'second.jpg';
        PL.app.state.secondFull = second.canvas;
      }
    },
    setParams(id, patch) {
      const store = PL.app.paramsFor(id);
      if (store) Object.assign(store, patch);
    }
  }; true`);

  // ---- first load + first operation --------------------------------------
  const t0 = Date.now();
  await page.evaluate(`(async () => {
    const main = await T.image(${JSON.stringify(args.img1600 || null)}, 1600, 1100);
    const second = await T.image(${JSON.stringify(args.second1600 || null)}, 1600, 1100);
    T.install(main, second);
    PL.app.selectOp('grayscale');
  })()`);
  await page.evaluate('PL.app.apply()');
  report.firstLoad = {
    wallMs: Date.now() - t0,
    pythonLoadMs: await page.evaluate('PL.app.python.status().loadMs'),
    pyodide: await page.evaluate('PL.app.python.version'),
    packages: await page.evaluate('PL.app.python.packages')
  };
  console.log('first load: ' + JSON.stringify(report.firstLoad));

  // ---- every operation, both sizes ---------------------------------------
  async function runAll(size, imgArg, secondArg) {
    await page.evaluate(`(async () => {
      const main = await T.image(${JSON.stringify(imgArg)}, ${size[0]}, ${size[1]});
      const second = await T.image(${JSON.stringify(secondArg)}, ${size[0]}, ${size[1]});
      T.install(main, second);
    })()`);
    const rows = [];
    for (const id of OPS) {
      await page.evaluate(`PL.app.selectOp(${JSON.stringify(id)})`);
      const started = Date.now();
      await page.evaluate('PL.app.apply()');
      const run = await page.evaluate('JSON.parse(JSON.stringify(PL.app.lastRun()))');
      const panel = await page.evaluate('PL.app.runPanel()');
      const changed = await page.evaluate('PL.app.state.current.width + "x" + PL.app.state.current.height');
      const row = {
        id, ms: Math.round(run.ms), wallMs: Date.now() - started, steps: run.steps,
        error: run.error ? String(run.error).trim().split('\n').pop() : null,
        errorLine: run.errorLine || 0,
        size: changed, panelStatus: panel.status, panelLines: panel.lines,
        code: run.code
      };
      rows.push(row);
      if (row.error) fail(id + ' threw: ' + row.error);
      if (!panel.visible) fail(id + ': the Python panel is not visible');
      console.log(`${size[0]}x${size[1]}  ${id.padEnd(12)} ${String(row.ms).padStart(6)} ms  steps=${row.steps}`);
    }
    return rows;
  }

  report.runs.push({ label: '1600x1100', rows: await runAll([1600, 1100], args.img1600 || null, args.second1600 || null) });
  report.runs.push({ label: '2600x1733', rows: await runAll([2600, 1733], args.img2600 || null, args.second2600 || null) });

  // ---- the shown code is the executed code -------------------------------
  for (const row of report.runs[0].rows) {
    await page.evaluate(`PL.app.selectOp(${JSON.stringify(row.id)})`);
    await page.evaluate('PL.app.openCode()');
    const shown = await page.evaluate('PL.app.currentCode()');
    const panelDrawn = await page.evaluate(`document.getElementById('runCode').children.length`);
    await page.evaluate('PL.app.closeCode()');
    const ok = shown === row.code && shown.length > 0;
    report.codeChecks.push({ id: row.id, match: ok, lines: shown.split('\n').length, panelLines: panelDrawn });
    if (!ok) fail('SHOW CODE does not match the code that ran for ' + row.id);
  }

  // ---- every template variant (back on the smaller image) ----------------
  await page.evaluate(`(async () => {
    const main = await T.image(${JSON.stringify(args.img1600 || null)}, 1600, 1100);
    const second = await T.image(${JSON.stringify(args.second1600 || null)}, 1600, 1100);
    T.install(main, second);
  })()`);
  for (const [id, patch] of VARIANTS) {
    await page.evaluate(`T.setParams(${JSON.stringify(id)}, ${JSON.stringify(patch)}); PL.app.selectOp(${JSON.stringify(id)})`);
    await page.evaluate('PL.app.apply()');
    const run = await page.evaluate('JSON.parse(JSON.stringify(PL.app.lastRun()))');
    const label = id + ' ' + JSON.stringify(patch);
    report.variants.push({ label, ms: Math.round(run.ms), error: run.error ? String(run.error).trim().split('\n').pop() : null });
    if (run.error) fail('variant ' + label + ' threw: ' + String(run.error).trim().split('\n').pop());
    console.log('variant ' + label.padEnd(40) + ' ' + Math.round(run.ms) + ' ms');
  }

  // ---- a run in progress: screenshot of the panel ------------------------
  await page.evaluate(`PL.app.selectOp('dither')`);
  await page.evaluate('PL.app.apply()', { awaitPromise: false });
  await page.waitFor(`PL.app.runPanel().status.includes('Running') || PL.app.runPanel().status.includes('Loading')`,
    { timeout: 60000, label: 'run started' });
  report.screenshots.push(await page.screenshot(path.join(OUT, 'run-panel.png')));
  await page.waitFor(`(PL.app.lastRun() || {}).opId === 'dither'`, { timeout: 120000, label: 'dither done' });
  report.screenshots.push(await page.screenshot(path.join(OUT, 'run-panel-done.png')));

  // ---- histogram prints land in the console ------------------------------
  await page.evaluate(`PL.app.selectOp('histogram'); PL.app.apply()`);
  const consoleText = await page.evaluate('PL.app.runPanel().console');
  report.consoleText = consoleText;
  if (!/peak bin/.test(consoleText)) fail('histogram prints did not reach the console panel');

  // ---- error path: a traceback in plain text ----------------------------
  const errorRun = await page.evaluate(`(async () => {
    const res = await PL.app.python.run({
      code: 'import cv2\\n\\nvalue = 1 / 0\\nresult = None',
      image: PL.app.state.current,
      second: null
    });
    return { error: res.error, line: res.errorLine };
  })()`);
  report.errorPath = { line: errorRun.line, tail: String(errorRun.error || '').trim().split('\n').pop() };
  if (errorRun.line !== 3) fail('the failing line was not reported (got ' + errorRun.line + ')');

  // ---- full-resolution export -------------------------------------------
  await page.evaluate(`PL.app.selectOp('solarize')`);
  await page.evaluate('PL.app.apply()');
  await page.evaluate(`PL.app.selectOp('median')`);
  await page.evaluate('PL.app.apply()');
  const full = await page.evaluate(`(async () => {
    const img = await PL.app.buildFullRes();
    return { w: img.width, h: img.height };
  })()`);
  report.fullRes = full;
  if (full.w !== 1600 || full.h !== 1100) fail('full-resolution chain gave ' + full.w + 'x' + full.h);

  // ---- undo / reset still work ------------------------------------------
  const undo = await page.evaluate(`(() => {
    const before = PL.app.state.opChain.length;
    PL.app.undo();
    return { before, after: PL.app.state.opChain.length };
  })()`);
  report.undo = undo;
  if (undo.after !== undo.before - 1) fail('undo did not step back');

  // ---- phone layout ------------------------------------------------------
  await page.setViewport(390, 844, true, 2);
  await sleep(600);
  await page.evaluate(`window.scrollTo(0, 0)`);
  report.screenshots.push(await page.screenshot(path.join(OUT, 'mobile-390.png')));
  const mobile = await page.evaluate(`(() => {
    const apply = document.getElementById('applyBtn').getBoundingClientRect();
    const panel = document.getElementById('panel').getBoundingClientRect();
    const run = document.getElementById('runPanel').getBoundingClientRect();
    return {
      width: window.innerWidth, applyVisible: apply.width > 0 && apply.height > 0,
      applyInsideViewport: apply.right <= window.innerWidth + 1,
      panelWidth: Math.round(panel.width), runWidth: Math.round(run.width),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1
    };
  })()`);
  report.mobile = mobile;
  if (!mobile.applyVisible) fail('the Apply button is not visible at 390 px');
  if (mobile.overflowX) fail('the page scrolls sideways at 390 px');
  await page.evaluate(`PL.app.selectOp('otsu'); PL.app.apply()`);
  await sleep(400);
  report.screenshots.push(await page.screenshot(path.join(OUT, 'mobile-390-run.png')));

  // ---- offline: the shell still opens, Python explains itself ------------
  await page.setViewport(1440, 900, false, 1);
  await session.conn.send('Network.enable', {}, page.sessionId);
  await session.conn.send('Network.emulateNetworkConditions',
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }, page.sessionId);
  await session.conn.send('Page.reload', {}, page.sessionId);
  await sleep(1500);
  await page.waitFor('window.PL && window.PL.app', { timeout: 25000, label: 'offline shell' });
  const offlineShell = await page.evaluate(`({
    hasShell: !!document.querySelector('.landing') && !document.getElementById('landing').hidden,
    title: document.title
  })`);
  report.offlineShell = offlineShell;
  if (!offlineShell.hasShell) fail('the app shell did not open offline');
  report.screenshots.push(await page.screenshot(path.join(OUT, 'offline-shell.png')));

  // ---- the first load cannot reach the CDN: one plain message ------------
  await session.conn.send('Network.emulateNetworkConditions',
    { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, page.sessionId);
  await session.conn.send('Network.setCacheDisabled', { cacheDisabled: true }, page.sessionId);
  await session.conn.send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] }, page.sessionId);
  await session.conn.send('Page.reload', {}, page.sessionId);
  await sleep(1200);
  await page.waitFor('window.PL && window.PL.app', { timeout: 25000, label: 'blocked shell' });
  const offline = await page.evaluate(`(async () => {
    PL.app.showApp();
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    const g = c.getContext('2d');
    g.fillStyle = '#3a5f8f'; g.fillRect(0, 0, 640, 480);
    g.fillStyle = '#e8d6a0'; g.fillRect(80, 60, 300, 220);
    PL.app.setImage(g.getImageData(0, 0, 640, 480), {
      name: 'offline.png', size: 0, type: 'image/png', origW: 640, origH: 480, scaled: false, full: c
    });
    PL.app.selectOp('grayscale');
    await PL.app.apply();
    return {
      hasShell: !!document.querySelector('.landing'),
      note: document.getElementById('note').innerText,
      status: PL.app.runPanel().status,
      console: PL.app.runPanel().console
    };
  })()`);
  report.offline = offline;
  if (!/Python could not be loaded/.test(offline.note + ' ' + offline.status)) {
    fail('the offline message did not appear: ' + JSON.stringify(offline));
  }
  if (/Traceback/.test(offline.console)) fail('the offline failure showed a Python traceback');
  report.screenshots.push(await page.screenshot(path.join(OUT, 'offline.png')));
  await session.conn.send('Network.setBlockedURLs', { urls: [] }, page.sessionId);

  // ---- console -----------------------------------------------------------
  const errors = page.consoleErrors()
    .filter((e) => !/favicon|manifest|Failed to load resource/i.test(e.text))
    .filter((e) => !/net::ERR_INTERNET_DISCONNECTED|offline/i.test(e.text));
  report.consoleErrors = errors;
  for (const e of errors) fail('console: ' + e.text);
} catch (err) {
  fail('verification stopped: ' + err.message);
} finally {
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log('\n' + (report.failures.length ? 'FAILURES:\n - ' + report.failures.join('\n - ') : 'No failures.'));
  console.log('report: ' + path.join(OUT, 'report.json'));
  await session.stop();
}
process.exit(report.failures.length ? 1 : 0);
