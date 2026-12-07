/**
 * PIXEL LAB — end-to-end browser test.
 *
 * Drives a real Chromium over the served project: loads the landing page,
 * uploads a photo, runs all 19 operations through the real UI controls,
 * opens every Python code panel, checks undo / reset / zoom / compare /
 * download, then repeats the layout checks at a phone viewport.
 *
 *   npm i puppeteer-core
 *   CHROME_PATH=/usr/bin/google-chrome node e2e-puppeteer.mjs
 *
 * Environment:
 *   BASE_URL   default http://127.0.0.1:8123
 *   IMAGE_1    first test photo   IMAGE_2   second photo (blend / subtract)
 *   IMAGE_BIG  a photo above the 2600 px working limit, for the full-resolution export
 *   OUT_DIR    screenshots + report.json
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123';
const OUT = process.env.OUT_DIR || './e2e-out';
const IMG1 = process.env.IMAGE_1 || './sample1.jpg';
const IMG2 = process.env.IMAGE_2 || './sample2.jpg';
const IMG_BIG = process.env.IMAGE_BIG || '';
const DL = path.join(OUT, 'downloads');

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DL, { recursive: true });

const report = { startedAt: new Date().toISOString(), base: BASE, ops: [], checks: [], consoleErrors: [], pageErrors: [], failedRequests: [] };
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });

const CASES = [
  { id: 'grayscale', values: { method: 'luminance' }, token: '0.299', param: null },
  { id: 'brightness', values: { amount: 60 }, token: 'offset', param: '60' },
  { id: 'scale', values: { mode: 'multiply', factor: 1.4 }, token: 'factor', param: '1.40' },
  { id: 'complement', values: {}, token: '255 - img', param: null },
  { id: 'solarize', values: { threshold: 110 }, token: 'threshold', param: '110' },
  { id: 'histogram', values: {}, token: 'calcHist', param: null, analysis: true },
  { id: 'blend', values: { alpha: 0.5 }, token: 'addWeighted', param: '0.50', needsSecond: true },
  { id: 'subtract', values: { mode: 'absolute' }, token: 'np.abs', param: null, needsSecond: true },
  { id: 'stretch', values: { mode: 'percentile', clip: 2 }, token: 'percentile', param: '2.0' },
  { id: 'average', values: { kernel: '5' }, token: 'filter2D', param: '5' },
  { id: 'gaussian', values: { kernel: '7', sigma: 2.5 }, token: 'GaussianBlur', param: '2.5' },
  { id: 'saltpepper', values: { density: 8 }, token: 'default_rng', param: '0.080' },
  { id: 'median', values: { kernel: '3' }, token: 'medianBlur', param: '3' },
  { id: 'dilation', values: { size: '5' }, token: 'cv2.dilate', param: '5' },
  { id: 'erosion', values: { size: '5' }, token: 'cv2.erode', param: '5' },
  { id: 'opening', values: { size: '5' }, token: 'MORPH_OPEN', param: '5' },
  { id: 'closing', values: { size: '5' }, token: 'MORPH_CLOSE', param: '5' },
  { id: 'otsu', values: {}, token: 'THRESH_OTSU', param: null },
  { id: 'dither', values: { serpentine: true }, token: '7 / 16', param: null, fromOriginal: true }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Width and height straight out of the PNG IHDR chunk. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

async function waitForDownload(dir, re, timeoutMs) {
  const until = Date.now() + (timeoutMs || 60000);
  while (Date.now() < until) {
    const hit = fs.readdirSync(dir).find((f) => re.test(f) && !f.endsWith('.crdownload'));
    if (hit) {
      const size = fs.statSync(path.join(dir, hit)).size;
      if (size > 1000) { await sleep(250); return hit; }
    }
    await sleep(300);
  }
  return null;
}

async function waitIdle(page) {
  await page.waitForFunction(() => {
    const l = document.getElementById('loader');
    return !l || l.hidden === true;
  }, { timeout: 30000 });
  await sleep(120);
}

async function pixelHash(page) {
  return page.evaluate(() => {
    const img = window.PL.app.state.current;
    if (!img) return null;
    let h = 0;
    const d = img.data;
    for (let i = 0; i < d.length; i += 11) h = (h * 31 + d[i]) | 0;
    return h + ':' + img.width + 'x' + img.height;
  });
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--font-render-hinting=none']
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => report.pageErrors.push(String(e)));
  page.on('requestfailed', (r) => report.failedRequests.push(r.url() + ' :: ' + (r.failure() && r.failure().errorText)));

  /* ---------------- landing ---------------- */
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
  await sleep(1400);
  const landing = await page.evaluate(() => ({
    title: document.querySelector('.hero-title').innerText.replace(/\s+/g, ' ').trim(),
    sub: document.querySelector('.hero-sub').innerText.trim(),
    team: Array.from(document.querySelectorAll('.team-name')).map((n) => n.innerText.trim()),
    teamVisible: Array.from(document.querySelectorAll('.team-name')).every((n) => n.offsetParent !== null && parseFloat(getComputedStyle(n).fontSize) >= 14),
    startVisible: !!document.getElementById('startBtn').offsetParent
  }));
  const teamOk = landing.team.length === 3 &&
    landing.team[0] === 'Abdelrahman Mamoon' && landing.team[1] === 'Abdelrahman Elhoshy' && landing.team[2] === 'Yousef Hamed';
  report.checks.push({
    name: 'landing content, three prominent team names',
    pass: landing.title === 'PIXEL LAB' && /digital image processing/i.test(landing.sub) && teamOk && landing.teamVisible && landing.startVisible,
    detail: JSON.stringify(landing)
  });
  await shot(page, '01-landing-desktop');
  await page.screenshot({ path: path.join(OUT, '01b-landing-full.png'), fullPage: true });

  /* ---------------- start + upload ---------------- */
  await page.click('#startBtn');
  await page.waitForSelector('#app:not([hidden])', { timeout: 8000 });
  await shot(page, '02-dashboard-empty');

  const input = await page.$('#fileInput');
  await input.uploadFile(path.resolve(IMG1));
  await page.waitForFunction(() => window.PL.app.state.original !== null, { timeout: 15000 });
  await waitIdle(page);
  const loaded = await page.evaluate(() => ({
    w: PL.app.state.original.width, h: PL.app.state.original.height,
    boardVisible: !document.getElementById('board').hidden,
    meta: document.getElementById('stageMeta').textContent
  }));
  report.checks.push({ name: 'image upload + empty state swap', pass: loaded.boardVisible && loaded.w > 0, detail: JSON.stringify(loaded) });

  const resultPanel = await page.evaluate(() => {
    const sec = document.getElementById('resultSection');
    const canvas = document.getElementById('resultCanvas');
    const img = PL.app.state.current;
    return {
      visible: !sec.hidden && sec.getBoundingClientRect().height > 100,
      below: sec.getBoundingClientRect().top >= document.querySelector('.app-grid').getBoundingClientRect().bottom - 2,
      canvasMatches: canvas.width === img.width && canvas.height === img.height,
      meta: document.getElementById('resultMeta').innerText,
      hint: document.getElementById('resultHint').innerText
    };
  });
  report.checks.push({
    name: 'result section below the workspace shows the processed image',
    pass: resultPanel.visible && resultPanel.below && resultPanel.canvasMatches && /working copy/.test(resultPanel.meta),
    detail: JSON.stringify(resultPanel)
  });
  await page.evaluate(() => document.getElementById('resultSection').scrollIntoView({ block: 'start' }));
  await sleep(400);
  await shot(page, '10-result-section');
  await page.evaluate(() => window.scrollTo(0, 0));
  report.image = loaded;

  /* ---------------- all 19 operations ---------------- */
  for (const c of CASES) {
    const entry = { id: c.id, ok: false };
    const before = await pixelHash(page);

    await page.evaluate((id) => {
      document.querySelector('.op-btn[data-op="' + id + '"]').click();
    }, c.id);

    if (c.fromOriginal) {
      await page.evaluate(() => {
        const cb = document.getElementById('fromOriginal');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    if (c.needsSecond) {
      const second = await page.$('#ctl-second');
      if (!second) { entry.error = 'no second-image control'; report.ops.push(entry); continue; }
      await second.uploadFile(path.resolve(IMG2));
      await sleep(500);
    }

    await page.evaluate((values) => {
      Object.entries(values).forEach(([key, val]) => {
        const inp = document.getElementById('ctl-' + key);
        if (!inp) return;
        if (inp.type === 'range') { inp.value = String(val); inp.dispatchEvent(new Event('input', { bubbles: true })); }
        else if (inp.tagName === 'SELECT') { inp.value = String(val); inp.dispatchEvent(new Event('change', { bubbles: true })); }
        else if (inp.type === 'checkbox') { inp.checked = !!val; inp.dispatchEvent(new Event('change', { bubbles: true })); }
      });
    }, c.values);

    await page.click('#applyBtn');
    await waitIdle(page);
    const after = await pixelHash(page);
    if (c.fromOriginal) {
      await page.evaluate(() => {
        const cb = document.getElementById('fromOriginal');
        cb.checked = false;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    const ui = await page.evaluate(() => ({
      note: document.getElementById('note').hidden ? '' : document.getElementById('note').innerText.trim(),
      charts: document.getElementById('charts').hidden ? 0 : document.querySelectorAll('#charts canvas').length,
      opName: document.getElementById('opName').innerText.trim(),
      history: document.getElementById('historyChips').innerText.trim()
    }));

    entry.imageChanged = before !== after;
    entry.charts = ui.charts;
    entry.note = ui.note.slice(0, 140);

    if (c.analysis) {
      entry.ok = ui.charts >= 4 && ui.note.length > 10 && before === after;
    } else {
      entry.ok = entry.imageChanged && ui.note.length > 5;
    }

    // SHOW CODE panel
    await page.click('#showCodeBtn');
    await page.waitForSelector('#codeModal:not([hidden])', { timeout: 5000 });
    const code = await page.evaluate(() => ({
      text: document.getElementById('codeBody').innerText,
      title: document.getElementById('codeTitle').innerText,
      spans: document.querySelectorAll('#codeBody span').length
    }));
    entry.codeOk = /import cv2/.test(code.text) && code.text.includes(c.token) && code.spans > 5 && (!c.param || code.text.includes(c.param));
    entry.codeChars = code.text.length;
    if (!entry.codeOk) entry.codeMissing = { token: c.token, param: c.param, head: code.text.slice(0, 200) };
    if (c.id === 'gaussian') { await sleep(700); await shot(page, '04-code-modal'); }
    await page.click('#collapseCodeBtn');
    await page.waitForFunction(() => document.getElementById('codeModal').hidden, { timeout: 4000 });

    if (c.id === 'histogram') await shot(page, '05-histogram-charts');
    if (c.id === 'median') await shot(page, '03-dashboard-filtered');
    report.ops.push(entry);
  }

  /* ---------------- workspace controls ---------------- */
  await page.evaluate(() => document.querySelector('.op-btn[data-op="gaussian"]').click());
  await page.click('#applyBtn');
  await waitIdle(page);
  const hashBeforeUndo = await pixelHash(page);
  await page.click('#undoBtn');
  await sleep(250);
  const hashAfterUndo = await pixelHash(page);
  report.checks.push({ name: 'undo restores the previous image', pass: hashBeforeUndo !== hashAfterUndo, detail: hashBeforeUndo + ' -> ' + hashAfterUndo });

  await page.click('#resetOriginalBtn');
  await sleep(250);
  const resetOk = await page.evaluate(() => {
    const a = PL.app.state.original.data, b = PL.app.state.current.data;
    for (let i = 0; i < a.length; i += 97) if (a[i] !== b[i]) return false;
    return true;
  });
  report.checks.push({ name: 'reset to original', pass: resetOk, detail: 'current buffer equals the original buffer' });

  const zoom = await page.evaluate(async () => {
    const before = document.getElementById('zoomVal').innerText;
    document.getElementById('zoomIn').click();
    const afterIn = document.getElementById('zoomVal').innerText;
    document.getElementById('zoomIn').click();
    const afterTwo = document.getElementById('zoomVal').innerText;
    document.getElementById('zoomFit').click();
    const fitted = document.getElementById('zoomVal').innerText;
    document.getElementById('zoomReset').click();
    return { before, afterIn, afterTwo, fitted, frame: document.getElementById('canvasFrame').style.width };
  });
  report.checks.push({ name: 'zoom in / fit / reset', pass: zoom.afterIn !== zoom.before && zoom.afterTwo !== zoom.afterIn && zoom.fitted === zoom.before, detail: JSON.stringify(zoom) });

  const compare = await page.evaluate(() => {
    const slider = document.getElementById('baSlider');
    slider.value = '20';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    const clip = document.getElementById('cAfter').style.clipPath;
    const line = document.getElementById('baLine').style.left;
    document.getElementById('compareToggle').checked = false;
    document.getElementById('compareToggle').dispatchEvent(new Event('change', { bubbles: true }));
    const off = document.getElementById('canvasFrame').classList.contains('compare-off');
    document.getElementById('compareToggle').checked = true;
    document.getElementById('compareToggle').dispatchEvent(new Event('change', { bubbles: true }));
    return { clip, line, off };
  });
  report.checks.push({ name: 'before/after slider + compare toggle', pass: /20%/.test(compare.clip) && compare.line === '20%' && compare.off, detail: JSON.stringify(compare) });

  /* ---------------- the divider is draggable by hand ---------------- */
  const frameBox = await page.evaluate(() => {
    const r = document.getElementById('canvasFrame').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.move(frameBox.x + frameBox.w * 0.5, frameBox.y + frameBox.h * 0.5);
  await page.mouse.down();
  await page.mouse.move(frameBox.x + frameBox.w * 0.72, frameBox.y + frameBox.h * 0.5, { steps: 12 });
  await page.mouse.up();
  await sleep(150);
  const drag = await page.evaluate(() => ({
    baPos: Math.round(PL.app.state.baPos),
    slider: Number(document.getElementById('baSlider').value),
    line: document.getElementById('baLine').style.left,
    clip: document.getElementById('cAfter').style.clipPath,
    aria: document.getElementById('baLine').getAttribute('aria-valuenow')
  }));
  report.checks.push({
    name: 'divider dragged with the mouse, slider stays in sync',
    pass: drag.baPos > 62 && drag.baPos < 82 && Math.abs(drag.slider - drag.baPos) < 1 && /inset/.test(drag.clip) && drag.aria === String(drag.baPos),
    detail: JSON.stringify(drag)
  });
  await shot(page, '03b-dashboard-divider-dragged');

  /* ---------------- clear the canvas, then undo it ---------------- */
  const cleared = await page.evaluate(() => {
    document.getElementById('clearBtn').click();
    return {
      dropzone: !document.getElementById('dropzone').hidden,
      boardHidden: document.getElementById('board').hidden,
      resultHidden: document.getElementById('resultSection').hidden,
      undoEnabled: !document.getElementById('undoBtn').disabled,
      meta: document.getElementById('stageMeta').innerText
    };
  });
  await sleep(200);
  await shot(page, '03c-dashboard-cleared');
  const restored = await page.evaluate(() => {
    document.getElementById('undoBtn').click();
    return { boardVisible: !document.getElementById('board').hidden, hasImage: !!PL.app.state.original, resultVisible: !document.getElementById('resultSection').hidden };
  });
  report.checks.push({
    name: 'clear image returns to the empty canvas, undo brings it back',
    pass: cleared.dropzone && cleared.boardHidden && cleared.resultHidden && cleared.undoEnabled && restored.boardVisible && restored.hasImage && restored.resultVisible,
    detail: JSON.stringify({ cleared, restored })
  });

  /* ---------------- downloads ---------------- */
  await page.click('#downloadBtn');
  await page.click('#downloadMenu button[data-fmt="png"]');
  await sleep(900);
  await page.click('#downloadBtn');
  await page.click('#downloadMenu button[data-fmt="jpg"]');
  await sleep(900);
  const files = fs.readdirSync(DL).filter((f) => !f.endsWith('.crdownload'));
  const png = files.find((f) => f.endsWith('.png'));
  const jpg = files.find((f) => f.endsWith('.jpg'));
  report.checks.push({
    name: 'download PNG + JPG',
    pass: !!(png && jpg) && fs.statSync(path.join(DL, png)).size > 5000 && fs.statSync(path.join(DL, jpg)).size > 5000,
    detail: files.map((f) => f + ' ' + fs.statSync(path.join(DL, f)).size + 'B').join(', ')
  });

  /* ---------------- full-resolution export ---------------- */
  if (IMG_BIG) {
    const bigInput = await page.$('#fileInput');
    await bigInput.uploadFile(path.resolve(IMG_BIG));
    await page.waitForFunction(() => window.PL.app.state.original !== null, { timeout: 40000 });
    await waitIdle(page);
    const big = await page.evaluate(() => ({
      working: PL.app.state.original.width + 'x' + PL.app.state.original.height,
      full: PL.app.state.fullCanvas.width + 'x' + PL.app.state.fullCanvas.height,
      hint: document.getElementById('resultHint').innerText
    }));

    // one operation, then measure the full-resolution rebuild against the maths
    await page.evaluate(() => document.querySelector('.op-btn[data-op="complement"]').click());
    await page.click('#applyBtn');
    await waitIdle(page);
    const stats = await page.evaluate(async () => {
      const full = PL.app.state.fullCanvas;
      const base = full.getContext('2d').getImageData(0, 0, full.width, full.height);
      let m0 = 0;
      for (let i = 0; i < base.data.length; i += 4) m0 += base.data[i];
      m0 /= base.data.length / 4;
      const out = await PL.app.buildFullRes();
      let m1 = 0;
      for (let i = 0; i < out.data.length; i += 4) m1 += out.data[i];
      m1 /= out.data.length / 4;
      return { w: out.width, h: out.height, originalMean: m0, resultMean: m1 };
    });
    const complementOk = Math.abs(stats.resultMean - (255 - stats.originalMean)) < 2;

    // and the actual file on disk
    const beforeCount = fs.readdirSync(DL).length;
    await page.click('#fullResPng');
    await page.waitForFunction(() => document.getElementById('resultBusy').hidden === true, { timeout: 120000 });
    const fullFile = await waitForDownload(DL, /-full-.*\.png$/, 60000);
    const fullDims = fullFile ? pngSize(path.join(DL, fullFile)) : null;
    const fullBytes = fullFile ? fs.statSync(path.join(DL, fullFile)).size : 0;
    report.checks.push({
      name: 'full-resolution PNG is exported at the original pixel dimensions',
      pass: !!fullFile && fullDims.width === 4200 && fullDims.height === 2800 && stats.w === 4200 && stats.h === 2800 && complementOk,
      detail: JSON.stringify({ big, stats, fullFile, fullDims, fullBytes, filesBefore: beforeCount })
    });
    await page.evaluate(() => document.getElementById('resultSection').scrollIntoView({ block: 'start' }));
    await sleep(300);
    await shot(page, '10b-result-fullres');
    await page.evaluate(() => window.scrollTo(0, 0));
    // back to the small photo for the remaining checks
    const backInput = await page.$('#fileInput');
    await backInput.uploadFile(path.resolve(IMG1));
    await page.waitForFunction(() => window.PL.app.state.original !== null, { timeout: 20000 });
    await waitIdle(page);
  }

  /* ---------------- camera ---------------- */
  const cam = await page.evaluate(async () => {
    document.getElementById('cameraBtn').click();
    await new Promise((r) => setTimeout(r, 1800));
    const modal = !document.getElementById('cameraModal').hidden;
    const err = document.getElementById('camError').hidden ? '' : document.getElementById('camError').innerText;
    const firstLabel = document.getElementById('camFacing').innerText;
    const firstShoot = !document.getElementById('camShoot').disabled;
    document.getElementById('camFlip').click();
    await new Promise((r) => setTimeout(r, 1800));
    const secondLabel = document.getElementById('camFacing').innerText;
    const secondShoot = !document.getElementById('camShoot').disabled;
    const flipErr = document.getElementById('camError').hidden ? '' : document.getElementById('camError').innerText;
    const live = document.getElementById('camVideo').videoWidth > 0;
    let captured = false;
    let capturedName = '';
    if (secondShoot) {
      document.getElementById('camShoot').click();
      await new Promise((r) => setTimeout(r, 700));
      captured = !!PL.app.state.original;
      capturedName = PL.app.state.fileInfo ? PL.app.state.fileInfo.name : '';
    }
    return { modal, err, firstLabel, secondLabel, firstShoot, secondShoot, flipErr, live, captured, capturedName, closed: document.getElementById('cameraModal').hidden };
  });
  report.checks.push({
    name: 'camera modal, front/back flip, capture',
    pass: cam.modal && cam.firstShoot && cam.secondShoot && cam.firstLabel !== cam.secondLabel && cam.live && cam.captured && /camera-/.test(cam.capturedName) && cam.closed,
    detail: JSON.stringify(cam)
  });

  /* ---------------- PWA ---------------- */
  const pwa = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    let manifestOk = false, manifestName = '';
    try {
      const res = await fetch(link.href);
      const json = await res.json();
      manifestOk = !!json.icons && json.icons.length >= 3 && json.display === 'standalone';
      manifestName = json.name;
    } catch (e) { manifestName = 'fetch failed: ' + e.message; }
    let swState = 'unsupported';
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      swState = reg ? (reg.active ? 'active' : 'registered') : 'none';
    }
    return { manifestOk, manifestName, swState };
  });
  report.checks.push({ name: 'PWA manifest + service worker', pass: pwa.manifestOk && (pwa.swState === 'active' || pwa.swState === 'registered'), detail: JSON.stringify(pwa) });

  /* ---------------- theme toggle ---------------- */
  const theme = await page.evaluate(() => {
    const before = document.documentElement.getAttribute('data-theme');
    document.getElementById('themeBtn').click();
    const after = document.documentElement.getAttribute('data-theme');
    document.getElementById('themeBtn').click();
    return { before, after };
  });
  report.checks.push({ name: 'theme toggle', pass: theme.before !== theme.after, detail: JSON.stringify(theme) });

  /* ---------------- mobile ---------------- */
  const mobile = await browser.newPage();
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  mobile.on('pageerror', (e) => report.pageErrors.push('mobile: ' + String(e)));
  await mobile.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
  await sleep(1200);
  await shot(mobile, '06-landing-mobile');
  const overflowX = await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await mobile.click('#startBtn');
  await mobile.waitForSelector('#app:not([hidden])');
  const mInput = await mobile.$('#fileInput');
  await mInput.uploadFile(path.resolve(IMG1));
  await mobile.waitForFunction(() => window.PL.app.state.original !== null, { timeout: 15000 });
  await mobile.evaluate(() => document.querySelector('.op-btn[data-op="otsu"]').click());
  await mobile.click('#applyBtn');
  await waitIdle(mobile);
  await sleep(3200);                       // let the toast clear before the screenshot
  await shot(mobile, '07-dashboard-mobile');
  const drawer = await mobile.evaluate(async () => {
    document.getElementById('menuBtn').click();
    await new Promise((r) => setTimeout(r, 400));
    const open = document.getElementById('sidebar').classList.contains('open');
    return { open, scrim: !document.getElementById('scrim').hidden };
  });
  await shot(mobile, '08-drawer-mobile');
  report.checks.push({ name: 'mobile layout, drawer and no horizontal overflow', pass: overflowX && drawer.open && drawer.scrim, detail: JSON.stringify({ overflowX, drawer }) });

  // close the drawer, bring the canvas back on screen and drag the divider with a finger
  await mobile.evaluate(() => document.getElementById('scrim').click());
  await sleep(400);
  await mobile.evaluate(() => document.getElementById('canvasFrame').scrollIntoView({ block: 'center' }));
  await sleep(400);
  const mBox = await mobile.evaluate(() => {
    const r = document.getElementById('canvasFrame').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const mcdp = await mobile.createCDPSession();
  const sx = mBox.x + mBox.w * 0.5;
  const sy = mBox.y + mBox.h * 0.5;
  await mcdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
  for (let i = 1; i <= 8; i++) {
    await mcdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx + i * (mBox.w * 0.02), y: sy }] });
    await sleep(40);
  }
  await mcdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(200);
  const touchDrag = await mobile.evaluate(() => ({
    baPos: Math.round(PL.app.state.baPos),
    slider: Number(document.getElementById('baSlider').value),
    line: document.getElementById('baLine').style.left
  }));
  report.checks.push({
    name: 'divider dragged by touch on the phone viewport',
    pass: touchDrag.baPos > 55 && Math.abs(touchDrag.slider - touchDrag.baPos) < 1,
    detail: JSON.stringify(touchDrag)
  });
  await shot(mobile, '08b-dashboard-mobile-divider');

  /* ---------------- algorithm tests page ---------------- */
  const algo = await browser.newPage();
  algo.on('pageerror', (e) => report.pageErrors.push('algorithm-tests: ' + String(e)));
  await algo.goto(BASE + '/tests/algorithm-tests.html', { waitUntil: 'networkidle2' });
  await algo.waitForFunction(() => window.__TESTS_DONE === true, { timeout: 60000 });
  report.algorithms = await algo.evaluate(() => window.__TEST_RESULTS);
  await algo.setViewport({ width: 1100, height: 1400 });
  await shot(algo, '09-algorithm-tests');

  /* ---------------- verdict ---------------- */
  const opsPassed = report.ops.filter((o) => o.ok && o.codeOk).length;
  report.summary = {
    operationsPassed: opsPassed + '/' + report.ops.length,
    checksPassed: report.checks.filter((c) => c.pass).length + '/' + report.checks.length,
    algorithmTests: report.algorithms.passed + '/' + report.algorithms.total,
    consoleErrors: report.consoleErrors.length,
    pageErrors: report.pageErrors.length,
    failedRequests: report.failedRequests.length
  };
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.summary, null, 2));
  if (report.pageErrors.length) console.log('PAGE ERRORS:', report.pageErrors.slice(0, 5));
  if (report.consoleErrors.length) console.log('CONSOLE ERRORS:', report.consoleErrors.slice(0, 5));
  if (report.failedRequests.length) console.log('FAILED REQUESTS:', report.failedRequests.slice(0, 5));
  const failedOps = report.ops.filter((o) => !o.ok || !o.codeOk);
  if (failedOps.length) console.log('FAILED OPS:', JSON.stringify(failedOps, null, 2));
  const failedChecks = report.checks.filter((c) => !c.pass);
  if (failedChecks.length) console.log('FAILED CHECKS:', JSON.stringify(failedChecks, null, 2));
} finally {
  await browser.close();
}
