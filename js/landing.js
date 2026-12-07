/* ============================================================
   PIXEL LAB — landing.js
   The landing page: the live processing demo in the hero, and
   the scroll reveals for the rest of the page.

   The hero. A real photograph is run through real image
   processing in the browser, and a light sweep carries it from
   one operation to the next:

       original -> grayscale -> Sobel edges -> posterised dither
                -> RGB channel split -> back to the original

   The four processed frames are generated at build time by
   python/build_hero_frames.py (the grayscale frame is the studio's own
   Python grayscale code) and shipped as images, so the landing page
   never downloads Pyodide. Each animation frame is a handful of
   drawImage calls, so the loop stays cheap on a phone. It stops when
   the tab is hidden, when the hero scrolls out of view, and when the
   visitor asks for reduced motion (one static frame, no loop).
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

  /* ---------------------------------------------------------- frames
     The five frames are generated once, at build time, by
     python/build_hero_frames.py, from the same Python code the studio
     runs, and shipped as images. The landing page therefore never loads
     Pyodide: this file only draws and blends the frames it is given.
     ---------------------------------------------------------- */

  const FRAMES = {
    original: 'assets/hero/original.jpg',
    gray: 'assets/hero/gray.jpg',
    edges: 'assets/hero/edges.jpg',
    poster: 'assets/hero/poster.jpg',
    split: 'assets/hero/split.jpg'
  };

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
    const bw = frameWidth(prev), bh = frameHeight(prev);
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

  /* ---------------------------------------------------------- loading */

  function frameWidth(img) { return img.naturalWidth || img.width || 0; }
  function frameHeight(img) { return img.naturalHeight || img.height || 0; }

  /** A flat gradient stand-in, used only if a frame image cannot be decoded. */
  function fallbackFrame() {
    const c = document.createElement('canvas');
    c.width = BUFFER_W;
    c.height = BUFFER_H;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, BUFFER_W, BUFFER_H);
    grad.addColorStop(0, '#1b2a4a');
    grad.addColorStop(0.55, '#4f8cff');
    grad.addColorStop(1, '#a855f7');
    g.fillStyle = grad;
    g.fillRect(0, 0, BUFFER_W, BUFFER_H);
    return c;
  }

  /** Load the five prebuilt frames; the first one that arrives can start the sweep. */
  function loadFrames() {
    const jobs = STAGES.map((stage) => new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { D.frames[stage.id] = img; resolve(stage.id); };
      img.onerror = () => resolve(null);
      img.src = FRAMES[stage.id];
    }));
    jobs[0].then((id) => {
      if (id) {
        D.ready = true;
        sync();
      }
    });
    return Promise.all(jobs).then((ids) => {
      if (ids.some((id) => !id)) {
        STAGES.forEach((stage) => { if (!D.frames[stage.id]) D.frames[stage.id] = fallbackFrame(); });
      }
      D.ready = true;
      sync();
    });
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

    loadFrames();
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
