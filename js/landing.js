/* ============================================================
   PIXEL LAB — landing.js
   The landing page: the live processing demo in the hero, and
   the scroll reveals for the rest of the page.

   The hero. A real photograph is run through real image
   processing in the browser, and a light sweep carries it from
   one operation to the next:

       original -> grayscale -> Sobel edges -> posterised dither
                -> RGB channel split -> back to the original

   The four processed frames are built once, off the animation
   path, and each animation frame is a handful of drawImage calls,
   so the loop stays cheap on a phone. It stops when the tab is
   hidden, when the hero scrolls out of view, and when the visitor
   asks for reduced motion (one static frame, no loop).
   ============================================================ */
window.PL = window.PL || {};

(function () {
  'use strict';

  /* ---------------------------------------------------------- tuning */

  const STAGES = [
    { id: 'original', label: 'ORIGINAL',     note: 'source pixels' },
    { id: 'gray',     label: 'GRAYSCALE',    note: '0.299R + 0.587G + 0.114B' },
    { id: 'edges',    label: 'SOBEL EDGES',  note: '|Gx| + |Gy| · 3×3' },
    { id: 'poster',   label: 'POSTERIZE',    note: '4 levels · Bayer 4×4' },
    { id: 'split',    label: 'RGB SPLIT',    note: 'R −6 px · B +6 px' }
  ];

  const BUFFER_W = 480;            // processing resolution
  const BUFFER_H = 576;            // 5:6, the aspect of the hero stage
  const CYCLE_MS = 5400;           // one sweep plus the hold at the end
  const TRAVEL_MS = 3800;          // how long the sweep takes to cross
  const EDGE_PAD = 0.055;          // sweep starts and ends just outside the frame
  const MAX_DPR = 2;

  /* ---------------------------------------------------------- pixel work
     Small, dependency-free implementations of the four operations the
     hero shows. They run once per page load on a 480x576 buffer.
     ---------------------------------------------------------- */

  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  function lumaField(d, n) {
    const g = new Uint8ClampedArray(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    return g;
  }

  function grayFrame(base) {
    const w = base.width, h = base.height, d = base.data, n = w * h;
    const g = lumaField(d, n);
    const out = new ImageData(w, h);
    const o = out.data;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const v = g[p];
      o[i] = v; o[i + 1] = v; o[i + 2] = v; o[i + 3] = 255;
    }
    return out;
  }

  function edgesFrame(base) {
    const w = base.width, h = base.height, d = base.data;
    const g = lumaField(d, w * h);
    const out = new ImageData(w, h);
    const o = out.data;
    const kx = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
    const ky = [-1, -2, -1, 0, 0, 0, 1, 2, 1];
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let gx = 0, gy = 0;
        for (let j = -1; j <= 1; j++) {
          let yy = y + j;
          if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1;
          for (let i = -1; i <= 1; i++) {
            let xx = x + i;
            if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1;
            const v = g[yy * w + xx];
            const k = (j + 1) * 3 + (i + 1);
            gx += v * kx[k];
            gy += v * ky[k];
          }
        }
        // a faint ghost of the photo keeps the subject readable,
        // the gradient magnitude is drawn on top of it
        const mag = (Math.abs(gx) + Math.abs(gy)) * 1.35;
        let v = g[row + x] * 0.17 + mag;
        if (v > 255) v = 255;
        const idx = (row + x) * 4;
        o[idx] = v; o[idx + 1] = v; o[idx + 2] = v; o[idx + 3] = 255;
      }
    }
    return out;
  }

  function posterFrame(base) {
    const w = base.width, h = base.height, d = base.data;
    const out = new ImageData(w, h);
    const o = out.data;
    const step = 85;                       // 4 levels: 0, 85, 170, 255
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const b = (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.47) * step;
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          let v = Math.round((d[i + c] + b) / step) * step;
          if (v < 0) v = 0; else if (v > 255) v = 255;
          o[i + c] = v;
        }
        o[i + 3] = 255;
      }
    }
    return out;
  }

  function splitFrame(base) {
    const w = base.width, h = base.height, d = base.data;
    const out = new ImageData(w, h);
    const o = out.data;
    const off = Math.max(3, Math.round(w * 0.010));
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xr = x + off < w ? x + off : w - 1;   // red pulled left
        const xb = x - off >= 0 ? x - off : 0;      // blue pushed right
        const i = (row + x) * 4;
        o[i] = d[(row + xr) * 4];
        o[i + 1] = d[(row + x) * 4 + 1];
        o[i + 2] = d[(row + xb) * 4 + 2];
        o[i + 3] = 255;
      }
    }
    return out;
  }

  function syntheticFrame() {
    // used only if the photo cannot be decoded: a gradient with soft
    // discs, so the hero still shows something worth looking at
    const out = new ImageData(BUFFER_W, BUFFER_H);
    const o = out.data;
    for (let y = 0; y < BUFFER_H; y++) {
      for (let x = 0; x < BUFFER_W; x++) {
        const i = (y * BUFFER_W + x) * 4;
        const t = y / BUFFER_H, s = x / BUFFER_W;
        let r = 30 + 120 * t + 60 * s;
        let g = 60 + 90 * (1 - t) + 40 * s;
        let b = 140 - 70 * t + 90 * (1 - s);
        const dx = s - 0.38, dy = t - 0.42, d = Math.sqrt(dx * dx + dy * dy);
        const k = Math.max(0, 1 - d / 0.34);
        r += 150 * k; g += 90 * k; b += 60 * k;
        o[i] = Math.min(255, r); o[i + 1] = Math.min(255, g); o[i + 2] = Math.min(255, b);
        o[i + 3] = 255;
      }
    }
    return out;
  }

  /* ---------------------------------------------------------- state */

  const D = {
    figure: null,
    stage: null,
    canvas: null,
    ctx: null,
    opLabel: null,
    opNote: null,
    steps: null,
    frames: {},          // stage id -> canvas at buffer resolution
    ready: false,
    running: false,
    raf: 0,
    offset: 0,           // clock offset used by seek()
    shownStage: -1,
    dpr: 1,
    w: 0,
    h: 0,
    grid: null,
    glow: null,
    glowBand: 0,
    colors: {},
    io: null,
    ro: null,
    inView: true,
    mq: null
  };

  const reduceQuery = () => window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => !!(D.mq && D.mq.matches);
  const now = () => performance.now();

  /* ---------------------------------------------------------- colours
     The canvas takes its accents from CSS, so each theme gets its
     own sweep, grid and fringe without touching this file.
     ---------------------------------------------------------- */

  function readColors() {
    if (!D.figure) return;
    const cs = getComputedStyle(D.figure);
    const pick = (name, fallback) => {
      const v = cs.getPropertyValue(name).trim();
      return v || fallback;
    };
    D.colors = {
      grid: pick('--demo-grid', 'rgba(255,255,255,.07)'),
      glowSoft: pick('--demo-glow-soft', 'rgba(79,140,255,.16)'),
      glow: pick('--demo-glow', 'rgba(150,190,255,.55)'),
      core: pick('--demo-core', 'rgba(255,255,255,.9)'),
      fringeA: pick('--demo-fringe-a', 'rgba(255,60,90,.5)'),
      fringeB: pick('--demo-fringe-b', 'rgba(60,200,255,.5)')
    };
    D.grid = null;
    D.glow = null;
  }

  function gridPattern() {
    if (D.grid) return D.grid;
    const spacing = Math.max(8, Math.round(D.w / 26));
    const tile = document.createElement('canvas');
    tile.width = tile.height = spacing;
    const g = tile.getContext('2d');
    g.fillStyle = D.colors.grid;
    g.fillRect(0, 0, spacing, 1);
    g.fillRect(0, 0, 1, spacing);
    D.grid = D.ctx.createPattern(tile, 'repeat');
    return D.grid;
  }

  function glowGradient(band) {
    if (D.glow && D.glowBand === band) return D.glow;
    const g = D.ctx.createLinearGradient(0, 0, band, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.34, D.colors.glowSoft);
    g.addColorStop(0.5, D.colors.glow);
    g.addColorStop(0.66, D.colors.glowSoft);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    D.glow = g;
    D.glowBand = band;
    return g;
  }

  /* ---------------------------------------------------------- sizing */

  function resize() {
    // clientWidth/Height is the content box: the canvas sits inside the
    // card's 1px border, so the bitmap matches it exactly.
    const cssW = D.stage.clientWidth;
    const cssH = D.stage.clientHeight;
    if (!cssW || !cssH) return;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const w = Math.round(cssW * dpr);
    const h = Math.round(cssH * dpr);
    if (w === D.w && h === D.h) return;
    D.w = w; D.h = h; D.dpr = dpr;
    D.canvas.width = w;
    D.canvas.height = h;
    D.grid = null;
    D.glow = null;
    draw(now() + D.offset);
  }

  /* ---------------------------------------------------------- drawing */

  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  function frameCanvas(id) {
    return D.frames[id] || D.frames.original || null;
  }

  function draw(clock) {
    const ctx = D.ctx;
    if (!ctx || !D.w || !D.h) return;
    const W = D.w, H = D.h;
    const still = reduced();

    let idx, phase, t;
    if (still) {
      idx = 0;
      phase = 0;
      t = 0.56;
    } else {
      idx = Math.floor(clock / CYCLE_MS);
      phase = clock - idx * CYCLE_MS;
      t = phase >= TRAVEL_MS ? 1 : easeInOut(phase / TRAVEL_MS);
    }
    const prevStage = STAGES[idx % STAGES.length];
    const nextStage = STAGES[(idx + 1) % STAGES.length];
    setStageLabel(idx, still);

    const prev = frameCanvas(still ? 'original' : prevStage.id);
    const next = frameCanvas(still ? 'poster' : nextStage.id);
    if (!prev) return;

    // slow drift so the photo is never perfectly still. The source rect
    // lives in buffer coordinates, so the frame fills the canvas at any
    // size and pixel ratio.
    const bw = prev.width, bh = prev.height;
    const drift = still ? 0 : clock;
    const zoom = still ? 1.04 : 1.05 + 0.035 * Math.sin(drift * 0.000085);
    const sw = bw / zoom, sh = bh / zoom;
    const px = still ? 0 : Math.sin(drift * 0.000062) * (bw - sw) * 0.45;
    const py = still ? 0 : Math.cos(drift * 0.000048) * (bh - sh) * 0.45;
    const sx = Math.min(Math.max((bw - sw) / 2 + px, 0), bw - sw);
    const sy = Math.min(Math.max((bh - sh) / 2 + py, 0), bh - sh);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(prev, sx, sy, sw, sh, 0, 0, W, H);

    const sweepX = (-EDGE_PAD + t * (1 + EDGE_PAD * 2)) * W;
    if (next && next !== prev && sweepX > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.min(sweepX, W), H);
      ctx.clip();
      ctx.drawImage(next, sx, sy, sw, sh, 0, 0, W, H);
      ctx.restore();
    }

    // faint pixel grid over the whole frame
    ctx.fillStyle = gridPattern();
    ctx.fillRect(0, 0, W, H);

    // the sweep: soft band, two thin colour fringes, one bright core
    if (sweepX > -W * 0.2 && sweepX < W * 1.2) {
      const band = Math.max(56, Math.round(W * 0.19));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(sweepX - band / 2, 0);
      ctx.fillStyle = glowGradient(band);
      ctx.fillRect(0, 0, band, H);
      ctx.restore();

      const fringe = Math.max(2, W * 0.0035);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = D.colors.fringeA;
      ctx.fillRect(sweepX - fringe * 2.6, 0, fringe, H);
      ctx.fillStyle = D.colors.fringeB;
      ctx.fillRect(sweepX + fringe * 1.6, 0, fringe, H);
      ctx.restore();

      ctx.fillStyle = D.colors.core;
      ctx.fillRect(sweepX - Math.max(0.75, W * 0.0009), 0, Math.max(1.5, W * 0.0018), H);
    }
  }

  function setStageLabel(idx, still) {
    const stage = still ? STAGES[3] : STAGES[(idx + 1) % STAGES.length];
    const key = stage.id;
    if (D.shownStage === key) return;
    D.shownStage = key;
    if (D.opLabel) D.opLabel.textContent = stage.label;
    if (D.opNote) D.opNote.textContent = stage.note;
    if (D.steps) {
      const active = STAGES.findIndex((s) => s.id === key);
      Array.prototype.forEach.call(D.steps.children, (el, i) => {
        el.classList.toggle('on', i === active);
      });
    }
  }

  /* ---------------------------------------------------------- the loop */

  function canAnimate() {
    return !reduced() && !document.hidden && D.inView && D.ready;
  }

  function loop(ts) {
    D.raf = 0;
    if (!D.running) return;
    if (!canAnimate()) { D.running = false; return; }
    draw(ts + D.offset);
    D.raf = requestAnimationFrame(loop);
  }

  function start() {
    if (D.running || !canAnimate()) return;
    D.running = true;
    D.raf = requestAnimationFrame(loop);
  }

  function stop() {
    D.running = false;
    if (D.raf) cancelAnimationFrame(D.raf);
    D.raf = 0;
  }

  function sync() {
    if (canAnimate()) {
      start();
    } else {
      stop();
      draw(now() + D.offset);        // leave a correct frame behind
    }
  }

  /* ---------------------------------------------------------- setup */

  function toCanvas(imageData) {
    const c = document.createElement('canvas');
    c.width = imageData.width;
    c.height = imageData.height;
    c.getContext('2d').putImageData(imageData, 0, 0);
    return c;
  }

  function buildFrames(base) {
    // one operation at a time, so a phone never blocks on all of them
    const jobs = [
      ['gray', () => grayFrame(base)],
      ['edges', () => edgesFrame(base)],
      ['poster', () => posterFrame(base)],
      ['split', () => splitFrame(base)]
    ];
    const run = (i) => {
      if (i >= jobs.length) { D.ready = true; sync(); return; }
      const [id, fn] = jobs[i];
      D.frames[id] = toCanvas(fn());
      if (i === 0) { D.ready = true; sync(); }   // first wipe can start early
      const nextTick = window.requestIdleCallback || ((cb) => setTimeout(cb, 40));
      nextTick(() => run(i + 1), { timeout: 600 });
    };
    run(0);
  }

  function baseFromImage(img) {
    const c = document.createElement('canvas');
    c.width = BUFFER_W;
    c.height = BUFFER_H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    // centre-crop the photo to the buffer's aspect
    const scale = Math.max(BUFFER_W / img.width, BUFFER_H / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    g.drawImage(img, (BUFFER_W - dw) / 2, (BUFFER_H - dh) / 2, dw, dh);
    return g.getImageData(0, 0, BUFFER_W, BUFFER_H);
  }

  function useSynthetic() {
    const synth = syntheticFrame();
    D.frames.original = toCanvas(synth);
    D.ready = true;
    sync();
    buildFrames(synth);
  }

  function loadPhoto(src) {
    const img = new Image();
    img.decoding = 'async';
    const ready = () => {
      let base;
      try {
        base = baseFromImage(img);
      } catch (err) {
        useSynthetic();
        return;
      }
      D.frames.original = toCanvas(base);
      D.ready = true;
      sync();
      buildFrames(base);
    };
    img.onload = () => {
      if (img.decode) img.decode().then(ready, ready);
      else ready();
    };
    img.onerror = useSynthetic;
    img.src = src;
  }

  function buildSteps() {
    if (!D.steps) return;
    D.steps.textContent = '';
    STAGES.forEach((s) => {
      const el = document.createElement('i');
      el.setAttribute('data-stage', s.id);
      D.steps.appendChild(el);
    });
  }

  function watchTheme() {
    if (!window.MutationObserver) return;
    new MutationObserver(() => {
      readColors();
      draw(now() + D.offset);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  /* ---------------------------------------------------------- scroll reveals */

  function initReveals() {
    const items = document.querySelectorAll('.reveal');
    if (!items.length) return;
    const showAll = () => items.forEach((el) => el.classList.add('in'));
    if (!window.IntersectionObserver || reduced()) { showAll(); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    items.forEach((el) => io.observe(el));
  }

  function init() {
    D.figure = document.getElementById('heroDemo');
    D.stage = document.getElementById('demoStage');
    D.canvas = document.getElementById('demoCanvas');
    if (!D.figure || !D.stage || !D.canvas) return;
    D.ctx = D.canvas.getContext('2d', { alpha: false });
    D.opLabel = document.getElementById('demoOp');
    D.opNote = document.getElementById('demoNote');
    D.steps = document.getElementById('demoSteps');

    buildSteps();
    readColors();
    watchTheme();
    resize();
    initReveals();

    if (window.ResizeObserver) {
      D.ro = new ResizeObserver(() => resize());
      D.ro.observe(D.stage);
    } else {
      window.addEventListener('resize', resize);
    }

    if (window.IntersectionObserver) {
      D.io = new IntersectionObserver((entries) => {
        D.inView = entries.some((e) => e.isIntersecting);
        sync();
      }, { threshold: 0.01 });
      D.io.observe(D.figure);
    }

    D.mq = reduceQuery();
    if (D.mq.addEventListener) D.mq.addEventListener('change', sync);
    else if (D.mq.addListener) D.mq.addListener(sync);

    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', sync);

    loadPhoto('assets/demo-photo.jpg');
    if (reduced()) draw(now()); else sync();
  }

  /* ---------------------------------------------------------- test hook */
  // Used by the headless verification run to freeze the animation on an
  // exact moment. Harmless in production.
  window.PL.heroDemo = {
    seek(ms) {
      D.offset = ms - now();
      draw(ms);
    },
    pause() { stop(); },
    resume() { sync(); },
    info() {
      return {
        ready: D.ready,
        running: D.running,
        reduced: reduced(),
        stage: D.shownStage,
        size: [D.w, D.h],
        stages: STAGES.map((s) => s.id)
      };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
