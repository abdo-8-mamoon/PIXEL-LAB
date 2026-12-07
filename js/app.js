/* ============================================================
   PIXEL LAB — app.js
   UI controller: landing page, studio, image pipeline, history,
   code viewer, PWA hooks and camera capture.
   ============================================================ */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const MAX_DIM = 2600;          // images are downscaled beyond this for memory safety
  const MAX_HISTORY = 8;

  const state = {
    original: null,
    current: null,
    history: [],
    opHistory: [],
    second: null,
    secondName: '',
    secondFull: null,
    activeOp: null,
    params: {},
    zoom: 1,
    fitScale: 1,
    compare: true,
    baPos: 50,
    eduTab: 'definition',
    fileInfo: null,
    busy: false,
    busyFull: false,
    fullCanvas: null,       // the decoded image at its original resolution
    opChain: [],            // the operations applied so far, so they can be re-run at full size
    cleared: null           // the last cleared session, so Clear image can be undone
  };

  const el = {};

  /* ------------------------------------------------ boot */
  function init() {
    [
      'landing', 'app', 'startBtn', 'themeBtnLanding', 'themeBtn', 'installBtn', 'installBtnLanding',
      'opNav', 'opCount', 'panel', 'panelEmpty', 'panelBody', 'replaceBtn', 'opNum', 'opName', 'opCat', 'opDesc', 'controls',
      'applyBtn', 'fromOriginal', 'note', 'charts', 'eduTabs', 'eduBody', 'showCodeBtn',
      'dropzone', 'board', 'canvasFrame', 'cBefore', 'cAfter', 'baLine', 'baSlider', 'compareToggle',
      'fileInput', 'pickBtn', 'cameraBtn', 'loader', 'loaderText', 'stageMeta', 'fileChip',
      'zoomIn', 'zoomOut', 'zoomFit', 'zoomReset', 'zoomVal', 'undoBtn', 'resetOriginalBtn',
      'historyChips', 'homeBtn', 'resetBtn', 'downloadBtn', 'downloadMenu', 'menuBtn', 'sidebar', 'scrim',
      'codeModal', 'codeBody', 'codeTitle', 'codeSub', 'codeParams', 'copyCodeBtn', 'downloadCodeBtn', 'collapseCodeBtn',
      'cameraModal', 'camVideo', 'camShoot', 'camClose', 'camCancel', 'camError', 'toast', 'closePanel', 'viewer',
      'camFlip', 'camFacing', 'clearBtn', 'resultSection', 'resultCanvas', 'resultMeta', 'resultNote', 'resultHint',
      'resultCaption', 'resultBusy', 'resultBusyText', 'fullResPng', 'fullResJpg', 'fullResSize',
      'runPanel', 'runTitle', 'runTime', 'runBar', 'runStatus', 'runCode', 'runConsole', 'runToggle'
    ].forEach((id) => { el[id] = document.getElementById(id); });

    buildNav();
    wireEvents();
    applyTheme(localStorage.getItem('pl-theme') || 'dark');
    registerServiceWorker();
    exposeApi();
    // the Python source is one small JSON file; fetch it now so SHOW CODE is instant
    PL.py.loadTemplates().catch((err) => console.warn('Python templates not loaded yet:', err.message));
  }

  /* ------------------------------------------------ navigation */
  function buildNav() {
    const nav = el.opNav;
    nav.innerHTML = '';
    PL.CATEGORIES.forEach((cat) => {
      const group = document.createElement('div');
      group.className = 'nav-group';
      group.dataset.cat = cat.id;
      const h = document.createElement('h4');
      h.innerHTML = '<span class="gdot"></span>' + cat.title;
      group.appendChild(h);
      PL.OPS.filter((o) => o.cat === cat.id).forEach((op) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'op-btn';
        b.dataset.op = op.id;
        b.title = op.name;
        b.innerHTML = '<span class="n">' + String(op.num).padStart(2, '0') + '</span><span class="label">' + op.name + '</span>';
        b.addEventListener('click', () => selectOp(op.id));
        group.appendChild(b);
      });
      nav.appendChild(group);
    });
    el.opCount.textContent = String(PL.OPS.length);
  }

  function selectOp(id) {
    const op = PL.getOp(id);
    if (!op) return;
    state.activeOp = op;
    state.eduTab = 'definition';
    $$('.op-btn', el.opNav).forEach((b) => b.classList.toggle('active', b.dataset.op === id));
    el.panelEmpty.hidden = true;
    el.panelBody.hidden = false;
    el.opNum.textContent = String(op.num).padStart(2, '0');
    el.opName.textContent = op.name;
    el.opCat.textContent = categoryTitle(op.cat);
    el.opDesc.textContent = op.desc;
    el.applyBtn.textContent = op.id === 'histogram' ? 'Compute' : 'Apply';
    el.note.hidden = true;
    el.note.className = 'note';
    el.charts.hidden = true;
    el.charts.innerHTML = '';
    renderControls(op);
    renderEdu();
    el.panel.scrollTop = 0;
    if (window.matchMedia('(max-width: 1180px)').matches) closeSidebar();
    if (window.matchMedia('(max-width: 1180px)').matches) {
      el.panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function categoryTitle(id) {
    const c = PL.CATEGORIES.find((x) => x.id === id);
    return c ? c.title : '';
  }

  /* ------------------------------------------------ controls */
  function paramStore(op) {
    if (!state.params[op.id]) {
      const p = {};
      op.controls.forEach((c) => {
        if (c.type === 'button') return;
        p[c.key] = c.value !== undefined ? c.value : (c.type === 'checkbox' ? false : '');
      });
      state.params[op.id] = p;
    }
    return state.params[op.id];
  }

  function renderControls(op) {
    const store = paramStore(op);
    if (op.id === 'saltpepper' && !store.seed) store.seed = 1337;
    const box = el.controls;
    box.innerHTML = '';

    op.controls.forEach((c) => {
      const wrap = document.createElement('div');
      wrap.className = 'control';
      wrap.dataset.key = c.key;

      if (c.type === 'slider') {
        const val = Number(store[c.key]);
        wrap.innerHTML =
          '<div class="control-top"><label for="ctl-' + c.key + '">' + c.label + '</label>' +
          '<span class="control-val" id="val-' + c.key + '">' + (c.fmt ? c.fmt(val) : val) + '</span></div>';
        const input = document.createElement('input');
        input.type = 'range';
        input.id = 'ctl-' + c.key;
        input.min = c.min; input.max = c.max; input.step = c.step; input.value = val;
        input.addEventListener('input', () => {
          store[c.key] = Number(input.value);
          $('#val-' + c.key, wrap).textContent = c.fmt ? c.fmt(Number(input.value)) : input.value;
          paintRange(input);
        });
        wrap.appendChild(input);
        paintRange(input);
      } else if (c.type === 'select') {
        wrap.innerHTML = '<div class="control-top"><label for="ctl-' + c.key + '">' + c.label + '</label></div>';
        const sel = document.createElement('select');
        sel.id = 'ctl-' + c.key;
        c.options.forEach((o) => {
          const opt = document.createElement('option');
          opt.value = o.v; opt.textContent = o.t;
          if (String(store[c.key]) === String(o.v)) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => { store[c.key] = sel.value; });
        wrap.appendChild(sel);
      } else if (c.type === 'checkbox') {
        const label = document.createElement('label');
        label.className = 'switch';
        label.innerHTML = '<input type="checkbox" id="ctl-' + c.key + '"' + (store[c.key] ? ' checked' : '') + '><span></span>' + c.label;
        const cb = $('input', label);
        cb.addEventListener('change', () => { store[c.key] = cb.checked; });
        wrap.appendChild(label);
      } else if (c.type === 'file') {
        wrap.innerHTML =
          '<div class="control-top"><span class="control-label">' + c.label + '</span></div>' +
          '<div class="control-file"><img class="thumb" id="thumb-' + c.key + '" alt="" hidden>' +
          '<span class="file-name" id="name-' + c.key + '">No image selected</span></div>';
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.id = 'ctl-' + c.key;
        input.style.marginTop = '8px';
        input.addEventListener('change', () => {
          if (input.files && input.files[0]) loadSecondImage(input.files[0]);
        });
        wrap.appendChild(input);
      } else if (c.type === 'button') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost btn-sm';
        b.textContent = c.label;
        b.id = 'btn-' + c.key;
        b.addEventListener('click', () => {
          if (c.key === 'reseed') {
            store.seed = Math.floor(Math.random() * 900000) + 1000;
            toast('New noise sample: seed ' + store.seed);
            applyActive();
          }
        });
        wrap.appendChild(b);
      }
      box.appendChild(wrap);
    });

    if (op.id === 'blend' || op.id === 'subtract') refreshSecondPreview();
    refreshVisibility(op, store);
  }

  /** Controls can declare visibleIf(params); hide the ones that do not apply. */
  function refreshVisibility(op, store) {
    op.controls.forEach((c) => {
      if (!c.visibleIf) return;
      const wrap = el.controls.querySelector('.control[data-key="' + c.key + '"]');
      if (wrap) wrap.hidden = !c.visibleIf(store);
    });
  }

  function paintRange(input) {
    const min = Number(input.min), max = Number(input.max), v = Number(input.value);
    const pct = ((v - min) / (max - min)) * 100;
    input.style.setProperty('--fill', pct + '%');
  }

  function refreshSecondPreview() {
    const thumb = document.getElementById('thumb-second');
    const name = document.getElementById('name-second');
    if (!thumb || !name) return;
    if (state.second) {
      thumb.hidden = false;
      thumb.src = PL.util.thumb(state.second, 90).toDataURL('image/jpeg', 0.8);
      name.textContent = state.secondName + ' · ' + state.second.width + '×' + state.second.height;
    } else {
      thumb.hidden = true;
      name.textContent = 'No image selected';
    }
  }

  /* ------------------------------------------------ education */
  function renderEdu() {
    const op = state.activeOp;
    if (!op) return;
    $$('#eduTabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.eduTab));
    const text = op.edu[state.eduTab] || '';
    let html;
    if (state.eduTab === 'formula') {
      html = '<div class="formula">' + escapeHtml(text) + '</div>';
    } else {
      html = text.split('\n\n').map((para) => '<p>' + escapeHtml(para) + '</p>').join('');
    }
    el.eduBody.innerHTML = html;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ------------------------------------------------ image loading */
  function loadImageFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name)) {
      toast('That file is not an image.', 'err');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, MAX_DIM / Math.max(w, h));
      w = Math.max(1, Math.round(w * scale));
      h = Math.max(1, Math.round(h * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      setImage(ctx.getImageData(0, 0, w, h), {
        name: file.name,
        size: file.size,
        type: file.type || 'image/*',
        origW: img.naturalWidth,
        origH: img.naturalHeight,
        scaled: scale < 1,
        full: fullCanvasFrom(img, img.naturalWidth, img.naturalHeight)
      });
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not decode that image.', 'err'); };
    img.src = url;
  }

  /** Keep the untouched original pixels so the full-resolution export can re-run the chain. */
  function fullCanvasFrom(source, w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    return c;
  }

  function setImage(imageData, info) {
    state.original = PL.util.clone(imageData);
    state.current = PL.util.clone(imageData);
    state.history = [];
    state.opHistory = [];
    state.opChain = [];
    state.cleared = null;
    state.fullCanvas = info.full || null;
    state.fileInfo = info;
    state.zoom = 1;
    el.dropzone.hidden = true;
    el.board.hidden = false;
    el.fileChip.hidden = false;
    el.fileChip.textContent = info.name + ' · ' + info.origW + '×' + info.origH +
      (info.size ? ' · ' + (info.size / 1024).toFixed(0) + ' KB' : '');
    el.undoBtn.disabled = true;
    el.resetOriginalBtn.disabled = false;
    render();
    toast('Image loaded: ' + info.name, 'ok');
  }

  function loadSecondImage(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let w = img.naturalWidth, h = img.naturalHeight;
      const scale = Math.min(1, MAX_DIM / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      state.second = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      state.secondFull = fullCanvasFrom(img, img.naturalWidth, img.naturalHeight);
      state.secondName = file.name;
      refreshSecondPreview();
      toast('Second image ready: ' + file.name, 'ok');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not decode the second image.', 'err'); };
    img.src = url;
  }

  /* ------------------------------------------------ apply (Python) */
  async function applyActive() {
    const op = state.activeOp;
    if (!op || state.busy) return;
    if (!state.original) {
      toast('Load an image first.', 'err');
      el.dropzone.classList.add('drag');
      setTimeout(() => el.dropzone.classList.remove('drag'), 700);
      return;
    }
    if ((op.id === 'blend' || op.id === 'subtract') && !state.second) {
      showNote('Upload a second image to ' + (op.id === 'blend' ? 'blend with.' : 'subtract.'), 'warn');
      toast('Upload a second image first.', 'err');
      return;
    }

    const store = paramStore(op);
    const params = Object.assign({}, store);
    const fromOriginal = el.fromOriginal.checked;
    const src = fromOriginal ? PL.util.clone(state.original) : state.current;

    let code;
    try {
      await PL.py.loadTemplates();
      code = PL.py.render(op, params);
    } catch (err) {
      toast('Could not prepare the Python code: ' + err.message, 'err');
      return;
    }

    state.busy = true;
    setApplyBusy(true);
    const run = beginRun(op, code);

    try {
      if (!PL.py.status().loaded) {
        run.status('Loading Python…', 'the first run downloads the runtime once, then the browser caches it');
        await PL.py.ensure((p) => {
          showLoader(p.label + ' ' + p.pct + '%');
          run.loading(p);
        });
      }
      showLoader('Running…');
      run.status('Running…', op.name + ' on ' + src.width + '×' + src.height + ' px');

      const res = await PL.py.run({
        code,
        image: src,
        second: state.second,
        onStep: (s) => run.step(s),
        onStdout: (line) => run.stdout(line)
      });
      run.finish(res);
      lastRun = {
        opId: op.id, code: code, ms: res.ms, steps: res.steps,
        error: res.error, errorLine: res.errorLine,
        width: res.width, height: res.height, output: res.output
      };

      if (res.error) {
        showNote('The Python run stopped with an error. The traceback is in the Python panel below.', 'err');
        toast('Python error on line ' + res.errorLine + ' — see the Python panel.', 'err');
      } else {
        await applyResult(op, params, res, fromOriginal, code, src);
      }
    } catch (err) {
      console.warn('Python run failed:', err.message);
      run.fail(err);
      showNote(escapeHtml(err.message), 'err');
      toast(err.message, 'err');
    } finally {
      hideLoader();
      state.busy = false;
      setApplyBusy(false);
    }
  }

  function setApplyBusy(on) {
    const op = state.activeOp;
    el.applyBtn.disabled = on;
    if (on) el.applyBtn.textContent = 'Running…';
    else if (op) el.applyBtn.textContent = op.id === 'histogram' ? 'Compute' : 'Apply';
  }

  function showNote(html, kind) {
    el.note.hidden = false;
    el.note.className = 'note' + (kind ? ' ' + kind : '');
    el.note.innerHTML = html;
  }

  /** Take the array that came back from Python and make it the current image. */
  async function applyResult(op, params, res, fromOriginal, code, src) {
    if (res.image) {
      pushHistory(op.name);
      state.current = res.image;
      state.opHistory.push({ name: op.name, at: Date.now() });
      state.opChain.push({
        opId: op.id, params: Object.assign({}, params), code: code, fromOriginal: fromOriginal
      });
    } else {
      state.opHistory.push({ name: op.name, at: Date.now() });
    }

    if (res.hists) {
      const charts = [];
      if (res.hists.blue) {
        charts.push({ title: 'Red channel', color: '#f87171', bins: res.hists.red });
        charts.push({ title: 'Green channel', color: '#4ade80', bins: res.hists.green });
        charts.push({ title: 'Blue channel', color: '#60a5fa', bins: res.hists.blue });
        charts.push({ title: 'Grayscale (luminance)', color: '#cbd5e1', bins: res.hists.gray });
      }
      if (charts.length) renderCharts(charts);
    } else if (op.id === 'stretch' && res.image) {
      // the before/after comparison: two small histogram measurements in Python
      const before = await PL.py.grayHistogram(src);
      const after = await PL.py.grayHistogram(res.image);
      renderCharts([
        { title: 'Grayscale histogram — before', color: '#94a3b8', bins: before },
        { title: 'Grayscale histogram — after', color: '#60a5fa', bins: after }
      ]);
    } else {
      el.charts.hidden = true;
      el.charts.innerHTML = '';
    }

    const note = noteFor(op, params, res.info);
    if (note) showNote(note);
    else { el.note.hidden = true; el.note.className = 'note'; }

    render();
  }

  /** The result note, written from the facts the Python run returned. */
  function noteFor(op, params, info) {
    const b = (v) => '<b>' + escapeHtml(String(v)) + '</b>';
    const i = info || {};
    switch (op.id) {
      case 'grayscale':
        return 'Method: ' + b(params.method) + '. One output value per pixel, so the result is fully desaturated.';
      case 'brightness': {
        const d = Math.round(Number(params.amount));
        return 'Added ' + b((d >= 0 ? '+' : '') + d) + ' to every channel' +
          (d > 0 ? ' (values above 255 are clipped, so bright areas can blow out).'
            : d < 0 ? ' (values below 0 are clipped to black).' : '.');
      }
      case 'scale':
        return (params.mode === 'divide' ? 'Divided' : 'Multiplied') + ' every channel by ' + b(Number(params.factor).toFixed(2)) +
          (params.mode === 'divide' ? ' (division is guarded: a factor of 0 becomes 0.05).' : '.');
      case 'complement':
        return 's = 255 - r for every channel. The result is the photographic negative.';
      case 'solarize':
        return 'Threshold ' + b(Math.round(Number(params.threshold))) +
          ': channels brighter than the threshold are inverted, darker ones are untouched.';
      case 'histogram':
        return 'Grayscale range in use: ' + b(i.low + ' – ' + i.high) +
          '. The histogram is a pure measurement: the image itself is left unchanged.';
      case 'blend':
        return '<b>g = ' + Number(params.alpha).toFixed(2) + '·f + ' + (1 - Number(params.alpha)).toFixed(2) + '·h</b>. ' +
          'The second image was scaled and centre-cropped to ' + state.current.width + '×' + state.current.height + ' before blending.';
      case 'subtract':
        return (params.mode === 'clipped'
          ? '<b>f - h</b> clipped at 0: only pixels where the current image is brighter than the second one survive.'
          : '<b>|f - h|</b> per channel: differences in either direction become bright, which is what change detection needs.');
      case 'stretch': {
        const r = (i.ranges || []).map((x, k) => ['R', 'G', 'B'][k] + '[' + x[0] + '–' + x[1] + ']').join(', ');
        return 'Stretched ' + b(r) + ' to the full 0–255 range' +
          (params.mode === 'percentile' ? ' (ignoring the outer ' + Number(params.clip).toFixed(1) + '% of pixels per channel).' : ' (min–max).');
      }
      case 'average':
        return '<b>' + params.kernel + '×' + params.kernel + '</b> box kernel (' + (params.kernel * params.kernel) +
          ' neighbours, all weighted 1/' + (params.kernel * params.kernel) + '). Larger kernels blur more.';
      case 'gaussian':
        return 'Kernel <b>' + params.kernel + '×' + params.kernel + '</b>, σ = <b>' + Number(params.sigma).toFixed(1) + '</b>. ' +
          'Weights follow the Gaussian curve, so the centre pixel dominates and neighbours fade smoothly.';
      case 'saltpepper':
        return '<b>' + Number(params.density).toFixed(1) + '%</b> of pixels (' + i.count +
          ') replaced by pure black or white. Sample seed <b>' + params.seed + '</b> — press “New sample” for a different random draw.';
      case 'median':
        return '<b>' + params.kernel + '×' + params.kernel + '</b> median (' + (params.kernel * params.kernel) +
          ' neighbours per channel). The median rejects isolated extremes, so salt & pepper noise disappears while edges stay sharp.';
      case 'dilation':
      case 'erosion':
      case 'opening':
      case 'closing': {
        const label = { dilation: 'Dilation (local maximum)', erosion: 'Erosion (local minimum)', opening: 'Opening = erosion then dilation', closing: 'Closing = dilation then erosion' }[op.id];
        return '<b>' + label + '</b> with a ' + params.size + '×' + params.size + ' ' + params.shape + ' structuring element. ' + MORPH_NOTE;
      }
      case 'otsu':
        return 'Otsu threshold = <b>' + Math.round(i.threshold) +
          '</b> (chosen automatically: it maximises the variance between the two classes). ' +
          Number(i.foreground_pct).toFixed(1) + '% of pixels are brighter than the threshold' +
          (params.invert ? ' and are shown black.' : ' and are shown white.');
      case 'dither':
        return 'Each pixel keeps only 1 bit (black or white). The rounding error is pushed to the not-yet-visited neighbours ' +
          'with weights <b>7/16, 3/16, 5/16, 1/16</b>, so the eye still perceives the original tones. ' +
          (params.serpentine ? 'Serpentine scan: every other row is processed right-to-left.' : 'Classic left-to-right scan.');
      default:
        return '';
    }
  }

  const MORPH_NOTE = 'Morphology is defined on sets of pixels, so it is normally applied to a binary or a grayscale image. ' +
    'PIXEL LAB converts the picture to grayscale intensity and works on that single channel.';

  /* ------------------------------------------------ the Python panel
     Shows the code that is running, the statement it is on, the
     console output, and the traceback if it stops. */
  let runTimer = 0;
  let runStart = 0;
  let runLines = [];
  let runMarked = 0;
  let lastRun = null;      // what the last Apply actually executed (for the test harness)

  function beginRun(op, code) {
    runLines = code.split('\n');
    runMarked = 0;
    el.runPanel.hidden = false;
    el.runTitle.textContent = op.name;
    el.runTime.textContent = '0.0 s';
    el.runStatus.textContent = 'Preparing…';
    el.runBar.style.width = '0%';
    el.runBar.classList.remove('done', 'err', 'indeterminate');
    el.runConsole.textContent = '';
    el.runConsole.hidden = false;
    el.runCode.innerHTML = runLines.map((line, n) =>
      '<li data-line="' + (n + 1) + '"><span class="ln">' + (n + 1) + '</span><span class="lc">' +
      (line ? escapeHtml(line) : '&nbsp;') + '</span></li>').join('');
    markLine(1);
    clearInterval(runTimer);
    runStart = performance.now();
    runTimer = setInterval(() => {
      el.runTime.textContent = ((performance.now() - runStart) / 1000).toFixed(1) + ' s';
    }, 100);

    return {
      status(text, detail) {
        el.runStatus.textContent = text + (detail ? ' · ' + detail : '');
      },
      loading(p) {
        el.runBar.style.width = p.pct + '%';
        el.runStatus.textContent = p.label + ' ' + p.pct + '%' + (p.detail ? ' · ' + p.detail : '');
        if (p.pct >= 100) el.runBar.classList.add('done');
      },
      step(s) {
        el.runBar.style.width = Math.round((s.index / s.total) * 100) + '%';
        const next = s.nextLine || s.line;
        markLine(next);
        el.runStatus.textContent = 'Running… statement ' + s.index + ' of ' + s.total +
          ' · line ' + s.line + (s.ms > 200 ? ' · ' + (s.ms / 1000).toFixed(2) + ' s' : '');
      },
      stdout(line) {
        el.runConsole.textContent += (el.runConsole.textContent ? '\n' : '') + line;
        el.runConsole.scrollTop = el.runConsole.scrollHeight;
      },
      finish(res) {
        clearInterval(runTimer);
        el.runTime.textContent = (res.ms / 1000).toFixed(2) + ' s';
        el.runBar.classList.add(res.error ? 'err' : 'done');
        if (res.error) {
          el.runBar.style.width = '100%';
          el.runStatus.textContent = 'Stopped on line ' + res.errorLine;
          markLine(res.errorLine, true);
          const trace = res.error.trim();
          el.runConsole.textContent += (el.runConsole.textContent ? '\n' : '') + trace;
          el.runConsole.classList.add('err');
          el.runConsole.scrollTop = el.runConsole.scrollHeight;
        } else {
          el.runBar.style.width = '100%';
          el.runStatus.textContent = 'Done · ' + res.steps + (res.steps === 1 ? ' statement' : ' statements') +
            ' · ' + (res.ms / 1000).toFixed(2) + ' s';
          markLine(0);
        }
      },
      fail(err) {
        clearInterval(runTimer);
        el.runTime.textContent = ((performance.now() - runStart) / 1000).toFixed(2) + ' s';
        el.runBar.classList.add('err');
        el.runStatus.textContent = 'Could not run';
        el.runConsole.classList.add('err');
        el.runConsole.textContent += (el.runConsole.textContent ? '\n' : '') + err.message;
      }
    };
  }

  function markLine(n, isError) {
    const items = el.runCode.children;
    if (runMarked && items[runMarked - 1]) {
      items[runMarked - 1].classList.remove('cur');
      items[runMarked - 1].classList.remove('err');
    }
    runMarked = n;
    if (!n || !items[n - 1]) return;
    items[n - 1].classList.add(isError ? 'err' : 'cur');
    const box = el.runCode.parentElement;
    if (box) {
      const top = items[n - 1].offsetTop - box.clientHeight / 2;
      box.scrollTop = Math.max(0, top);
    }
  }

  function firstLine(text) {
    const lines = String(text || '').trim().split('\n').filter(Boolean);
    return lines.length ? lines[lines.length - 1].trim() : 'unknown error';
  }

  function pushHistory(label) {
    if (!state.current) return;
    state.history.push({ label: label, img: PL.util.clone(state.current) });
    if (state.history.length > MAX_HISTORY) state.history.shift();
    el.undoBtn.disabled = false;
  }

  function undo() {
    if (state.cleared && !state.original) { restoreCleared(); return; }
    if (!state.history.length) return;
    const last = state.history.pop();
    state.current = last.img;
    state.opHistory.pop();
    state.opChain.pop();
    el.undoBtn.disabled = state.history.length === 0;
    render();
    toast('Undid: ' + last.label);
  }

  /** Clear image: back to the empty canvas in one click, undoable in one click. */
  function clearImage() {
    if (!state.original) { toast('There is no image on the canvas.'); return; }
    state.cleared = {
      original: state.original, current: state.current, fileInfo: state.fileInfo,
      history: state.history, opHistory: state.opHistory, opChain: state.opChain,
      second: state.second, secondName: state.secondName, secondFull: state.secondFull,
      fullCanvas: state.fullCanvas
    };
    state.original = null;
    state.current = null;
    state.fileInfo = null;
    state.history = [];
    state.opHistory = [];
    state.opChain = [];
    state.second = null;
    state.secondName = '';
    state.secondFull = null;
    state.fullCanvas = null;
    state.zoom = 1;
    el.dropzone.hidden = false;
    el.board.hidden = true;
    el.fileChip.hidden = true;
    el.fileChip.textContent = '';
    el.stageMeta.textContent = 'No image loaded';
    el.undoBtn.disabled = false;
    el.resetOriginalBtn.disabled = true;
    el.historyChips.innerHTML = '<span class="chip">history empty</span>';
    el.resultSection.hidden = true;
    el.charts.hidden = true;
    el.note.hidden = true;
    toast('Canvas cleared. Undo brings the image back.', 'ok');
  }

  function restoreCleared() {
    const c = state.cleared;
    if (!c) return;
    state.cleared = null;
    state.original = c.original;
    state.current = c.current;
    state.fileInfo = c.fileInfo;
    state.history = c.history;
    state.opHistory = c.opHistory;
    state.opChain = c.opChain;
    state.second = c.second;
    state.secondName = c.secondName;
    state.secondFull = c.secondFull;
    state.fullCanvas = c.fullCanvas;
    el.dropzone.hidden = true;
    el.board.hidden = false;
    el.fileChip.hidden = false;
    el.fileChip.textContent = c.fileInfo.name + ' · ' + c.fileInfo.origW + '×' + c.fileInfo.origH +
      (c.fileInfo.size ? ' · ' + (c.fileInfo.size / 1024).toFixed(0) + ' KB' : '');
    el.undoBtn.disabled = state.history.length === 0;
    el.resetOriginalBtn.disabled = false;
    render();
    toast('Image restored.', 'ok');
  }

  function resetToOriginal() {
    if (!state.original) return;
    pushHistory('Reset to original');
    state.current = PL.util.clone(state.original);
    state.opHistory = [];
    state.opChain = [];
    render();
    toast('Back to the original image.');
  }

  function nextFrame() {
    return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  }

  function showLoader(text) {
    el.loaderText.textContent = text || 'Processing…';
    el.loader.hidden = false;
  }
  function hideLoader() { el.loader.hidden = true; }

  /* ------------------------------------------------ rendering */
  function render() {
    if (!state.original || !state.current) return;
    const img = state.current;
    const before = state.original;

    if (el.cBefore.width !== before.width || el.cBefore.height !== before.height) {
      el.cBefore.width = before.width; el.cBefore.height = before.height;
    }
    if (el.cAfter.width !== img.width || el.cAfter.height !== img.height) {
      el.cAfter.width = img.width; el.cAfter.height = img.height;
    }
    el.cBefore.getContext('2d').putImageData(before, 0, 0);
    el.cAfter.getContext('2d').putImageData(img, 0, 0);

    layout();
    updateMeta();
    updateChips();
    updateCompare();
    updateResult();
  }

  function layout() {
    if (!state.original) return;
    const board = el.board;
    const availW = Math.max(80, board.clientWidth - 44);
    const availH = Math.max(80, board.clientHeight - 44);
    const img = state.original;
    state.fitScale = Math.min(1, availW / img.width, availH / img.height);
    const w = Math.max(24, Math.round(img.width * state.fitScale * state.zoom));
    const h = Math.max(24, Math.round(img.height * state.fitScale * state.zoom));
    el.canvasFrame.style.width = w + 'px';
    el.canvasFrame.style.height = h + 'px';
    el.zoomVal.textContent = Math.round(state.fitScale * state.zoom * 100) + '%';
    el.cBefore.style.imageRendering = state.zoom > 1.5 ? 'pixelated' : 'auto';
    el.cAfter.style.imageRendering = state.zoom > 1.5 ? 'pixelated' : 'auto';
  }

  function updateMeta() {
    const img = state.current, info = state.fileInfo;
    const parts = [img.width + '×' + img.height + ' px'];
    if (info) {
      parts.push(info.type.replace('image/', '').toUpperCase());
      if (info.size) parts.push((info.size / 1024).toFixed(0) + ' KB');
      if (info.scaled) parts.push('from ' + info.origW + '×' + info.origH);
    }
    parts.push(state.opHistory.length + (state.opHistory.length === 1 ? ' operation' : ' operations'));
    el.stageMeta.textContent = parts.join(' · ');
  }

  function updateChips() {
    const chips = state.opHistory.slice(-6);
    if (!chips.length) { el.historyChips.innerHTML = '<span class="chip">history empty</span>'; return; }
    el.historyChips.innerHTML = chips
      .map((c, i) => '<span class="chip' + (i === chips.length - 1 ? ' latest' : '') + '">' + escapeHtml(c.name) + '</span>')
      .join('');
  }

  function updateCompare() {
    el.canvasFrame.classList.toggle('compare-off', !state.compare);
    el.cAfter.style.clipPath = state.compare ? 'inset(0 0 0 ' + state.baPos + '%)' : 'none';
    el.baLine.style.left = state.baPos + '%';
    el.baSlider.value = state.baPos;
    el.baLine.setAttribute('aria-valuenow', String(Math.round(state.baPos)));
    paintRange(el.baSlider);
  }

  /* ------------------------------------------------ charts */
  function renderCharts(charts) {
    const box = el.charts;
    box.innerHTML = '';
    box.hidden = false;
    charts.forEach((chart) => {
      const card = document.createElement('div');
      card.className = 'chart-card';
      const head = document.createElement('header');
      const total = chart.bins.reduce((a, b) => a + b, 0);
      head.innerHTML = '<span>' + escapeHtml(chart.title) + '</span><span>' + total.toLocaleString() + ' px</span>';
      const canvas = document.createElement('canvas');
      canvas.width = 620; canvas.height = 168;
      card.appendChild(head);
      card.appendChild(canvas);
      box.appendChild(card);
      drawHistogram(canvas, chart.bins, chart.color);
    });
  }

  function drawHistogram(canvas, bins, color) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height, pad = 4;
    ctx.clearRect(0, 0, w, h);
    let max = 0;
    for (let i = 1; i < 256; i++) if (bins[i] > max) max = bins[i];
    if (!max) max = 1;
    const bw = (w - pad * 2) / 256;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, color);
    grad.addColorStop(1, color + '22');
    ctx.fillStyle = grad;
    for (let i = 0; i < 256; i++) {
      const norm = Math.sqrt(bins[i] / max);       // sqrt keeps the tail visible
      const bh = Math.max(bins[i] ? 1.5 : 0, norm * (h - pad * 2));
      ctx.fillRect(pad + i * bw, h - pad - bh, Math.max(1, bw - 0.4), bh);
    }
    ctx.strokeStyle = 'rgba(140,160,200,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, h - pad + 0.5);
    ctx.lineTo(w - pad, h - pad + 0.5);
    ctx.stroke();
  }

  /* ------------------------------------------------ code viewer */
  let currentCode = '';
  async function openCode() {
    const op = state.activeOp;
    if (!op) return;
    const params = paramStore(op);
    let code;
    try {
      await PL.py.loadTemplates();
      code = PL.py.render(op, params);
    } catch (e) { code = '# Code generation failed: ' + e.message; }
    currentCode = code;
    el.codeBody.innerHTML = highlightPython(code);
    el.codeTitle.textContent = op.name + '.py';
    el.codeSub.textContent = 'Operation ' + op.num + ' · the exact Python that runs in your browser';
    el.codeParams.textContent = describeParams(op, params);
    el.codeModal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeCode() {
    el.codeModal.hidden = true;
    document.body.style.overflow = '';
  }

  function describeParams(op, params) {
    const bits = [];
    op.controls.forEach((c) => {
      if (c.type === 'button' || c.type === 'file') return;
      if (c.type === 'checkbox') { if (params[c.key]) bits.push(c.label.toLowerCase()); return; }
      const v = params[c.key];
      bits.push(c.key + '=' + v);
    });
    return bits.length ? bits.join(' · ') : 'no parameters';
  }

  function highlightPython(code) {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const re = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\b(\d+(?:\.\d+)?)\b|\b(import|from|as|def|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|class|with|lambda|pass|break|continue|global|try|except|finally|raise|yield)\b|\b(print|cv2|np|numpy|math|int|float|len|range|enumerate|min|max|abs)\b/g;
    let out = '', last = 0, m;
    while ((m = re.exec(code)) !== null) {
      out += esc(code.slice(last, m.index));
      const t = m[0];
      const cls = m[1] ? 'tok-com' : m[2] ? 'tok-str' : m[3] ? 'tok-num' : m[4] ? 'tok-kw' : 'tok-fn';
      out += '<span class="' + cls + '">' + esc(t) + '</span>';
      last = m.index + t.length;
    }
    out += esc(code.slice(last));
    return out;
  }

  /* ------------------------------------------------ result panel */
  function updateResult() {
    if (!state.original || !state.current) { el.resultSection.hidden = true; return; }
    el.resultSection.hidden = false;
    const img = state.current;
    const info = state.fileInfo || {};
    const ops = state.opChain.length;
    const fullW = info.origW || img.width;
    const fullH = info.origH || img.height;

    if (el.resultCanvas.width !== img.width || el.resultCanvas.height !== img.height) {
      el.resultCanvas.width = img.width;
      el.resultCanvas.height = img.height;
    }
    el.resultCanvas.getContext('2d').putImageData(img, 0, 0);

    el.resultMeta.textContent = img.width + '×' + img.height + ' working copy · ' +
      (ops ? ops + (ops === 1 ? ' operation' : ' operations') : 'no operations yet') +
      (fullW !== img.width || fullH !== img.height ? ' · original ' + fullW + '×' + fullH : '');
    el.fullResSize.textContent = fullW + '×' + fullH + ' PNG';

    const steps = ops === 1 ? 'the operation' : 'all ' + ops + ' operations';
    el.resultNote.innerHTML = ops
      ? 'Full resolution re-runs ' + steps + ' on the untouched original at <b>' + fullW + '×' + fullH + '</b> and exports that size.'
      : 'No operation applied yet, so the full-resolution download exports the original at <b>' + fullW + '×' + fullH + '</b>.';

    const mp = (fullW * fullH) / 1e6;
    if (info.scaled || mp > 8) {
      el.resultHint.innerHTML = 'Large image: the working copy is capped at ' + MAX_DIM +
        ' px on the long side, so the full-resolution export processes <b>' + mp.toFixed(1) +
        ' megapixels</b>. That can take a few seconds, longer on a phone. The working-size download is instant.';
    } else {
      el.resultHint.innerHTML = 'This image is below the ' + MAX_DIM +
        ' px working limit, so working size and full resolution hold the same number of pixels.';
    }
    el.resultCaption.textContent = 'Working preview · ' + img.width + '×' + img.height;
  }

  function setResultBusy(on, text) {
    el.resultBusy.hidden = !on;
    if (text) el.resultBusyText.textContent = text;
    el.fullResPng.disabled = on;
    el.fullResJpg.disabled = on;
  }

  /** Re-run the recorded Python chain on the untouched original pixels. */
  async function buildFullRes(onProgress) {
    const full = state.fullCanvas;
    if (!full) throw new Error('The original pixels are not available for this image.');
    const base = full.getContext('2d').getImageData(0, 0, full.width, full.height);
    const second = state.secondFull
      ? state.secondFull.getContext('2d').getImageData(0, 0, state.secondFull.width, state.secondFull.height)
      : null;

    if (!PL.py.status().loaded) {
      await PL.py.ensure((p) => { if (onProgress) onProgress(p.label + ' ' + p.pct + '%'); });
    }

    let img = base;
    const chain = state.opChain.slice();
    for (let i = 0; i < chain.length; i++) {
      const step = chain[i];
      const op = PL.getOp(step.opId);
      if (!op) continue;
      if (onProgress) onProgress('Re-running ' + op.name + ' (' + (i + 1) + ' of ' + chain.length + ') at ' + base.width + '×' + base.height);
      const code = step.code || PL.py.render(op, step.params);
      const res = await PL.py.run({ code: code, image: step.fromOriginal ? base : img, second: second });
      if (res.error) throw new Error(op.name + ' failed: ' + firstLine(res.error));
      if (res.image) img = res.image;
      await nextFrame();
    }
    return img;
  }

  async function exportFullRes(format) {
    if (state.busyFull) return;
    if (!state.original || !state.current) { toast('Load an image first.', 'err'); return; }
    const info = state.fileInfo || {};
    const fullW = info.origW || state.current.width;
    const fullH = info.origH || state.current.height;
    const ops = state.opChain.length;

    state.busyFull = true;
    setResultBusy(true, 'Re-running ' + (ops ? ops + (ops === 1 ? ' operation' : ' operations') : 'the image') +
      ' at ' + fullW + '×' + fullH + '…');
    await nextFrame();
    await nextFrame();

    try {
      const img = await buildFullRes((text) => setResultBusy(true, text));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (format === 'jpg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.putImageData(img, 0, 0);
      const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.95));
      if (!blob) throw new Error('The browser could not encode the image.');
      const ext = format === 'jpg' ? 'jpg' : 'png';
      const opName = state.activeOp ? state.activeOp.id : 'image';
      const name = 'pixel-lab-' + opName + '-full-' + img.width + 'x' + img.height + '.' + ext;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast('Full resolution saved: ' + img.width + '×' + img.height + ' · ' + (blob.size / 1048576).toFixed(1) + ' MB', 'ok');
    } catch (err) {
      console.error(err);
      toast('Full-resolution export failed: ' + err.message, 'err');
    } finally {
      state.busyFull = false;
      setResultBusy(false);
    }
  }

  /* ------------------------------------------------ download */
  function download(format) {
    if (!state.current) { toast('Load an image first.', 'err'); return; }
    const img = state.current;
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (format === 'jpg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.putImageData(img, 0, 0);
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const ext = format === 'jpg' ? 'jpg' : 'png';
    const name = 'pixel-lab-' + (state.activeOp ? state.activeOp.id : 'image') + '-' + Date.now() + '.' + ext;
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Working-size ' + ext.toUpperCase() + ' saved at ' + img.width + '×' + img.height + ' (' + (blob.size / 1024).toFixed(0) + ' KB)', 'ok');
    }, mime, 0.92);
  }

  /* ------------------------------------------------ camera */
  let camStream = null;
  let camFacing = 'environment';        // 'environment' = back camera, 'user' = front camera
  let camBusy = false;

  function facingLabel(facing) {
    return facing === 'user' ? 'Front camera' : 'Back camera';
  }

  function camErrorMessage(err) {
    const map = {
      NotAllowedError: 'Camera permission was denied. Allow camera access in the browser settings and try again.',
      SecurityError: 'The browser blocked camera access on this page. Open the app over HTTPS (or localhost) and try again.',
      NotFoundError: 'No camera was found on this device.',
      DevicesNotFoundError: 'No camera was found on this device.',
      NotReadableError: 'The camera is already in use by another application.',
      TrackStartError: 'The camera is already in use by another application.',
      OverconstrainedError: 'This device does not offer the requested camera.'
    };
    return map[err && err.name] || ('Camera error: ' + (err && err.message ? err.message : 'unknown'));
  }

  async function openCamera() {
    el.cameraModal.hidden = false;
    el.camError.hidden = true;
    el.camShoot.disabled = true;
    el.camFacing.textContent = facingLabel(camFacing);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCamError('This browser does not expose a camera API. Camera capture needs HTTPS or localhost.');
      return;
    }
    if (!window.isSecureContext) {
      showCamError('Camera access requires a secure context. Open the app over HTTPS (or localhost) and try again.');
      return;
    }
    try {
      await startCamera(camFacing);
    } catch (err) {
      showCamError(camErrorMessage(err));
    }
  }

  /** Ask for the requested camera, then relax the constraint if the device has only one. */
  async function requestCamera(facing) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing } }, audio: false });
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) throw err;
      try {
        return await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false });
      } catch (err2) {
        if (err2 && (err2.name === 'NotAllowedError' || err2.name === 'SecurityError')) throw err2;
        return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
    }
  }

  async function startCamera(facing) {
    stopCameraStream();
    el.camShoot.disabled = true;
    el.camVideo.classList.toggle('mirror', facing === 'user');
    el.camFacing.textContent = facingLabel(facing);
    const stream = await requestCamera(facing);
    camStream = stream;
    el.camVideo.srcObject = stream;
    await el.camVideo.play();
    const track = stream.getVideoTracks()[0];
    const settings = track && track.getSettings ? track.getSettings() : null;
    camFacing = (settings && settings.facingMode) ? settings.facingMode : facing;
    el.camVideo.classList.toggle('mirror', camFacing === 'user');
    el.camFacing.textContent = facingLabel(camFacing);
    el.camShoot.disabled = false;
    el.camError.hidden = true;
  }

  function stopCameraStream() {
    if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
    el.camVideo.srcObject = null;
  }

  async function flipCamera() {
    if (camBusy) return;
    camBusy = true;
    el.camFlip.disabled = true;
    const previous = camFacing;
    const target = camFacing === 'user' ? 'environment' : 'user';
    try {
      await startCamera(target);
      toast(facingLabel(camFacing) + ' ready.', 'ok');
    } catch (err) {
      try { await startCamera(previous); } catch (_) { /* nothing left to fall back to */ }
      showCamError(camErrorMessage(err) + ' Kept the ' + facingLabel(previous).toLowerCase() + '.', !camStream);
    } finally {
      camBusy = false;
      el.camFlip.disabled = false;
    }
  }

  function showCamError(msg, blocking) {
    el.camError.hidden = false;
    el.camError.textContent = msg;
    if (blocking !== false) el.camShoot.disabled = true;
  }

  function closeCamera() {
    stopCameraStream();
    el.cameraModal.hidden = true;
  }

  function shoot() {
    const v = el.camVideo;
    if (!v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    setImage(data, {
      name: 'camera-' + (camFacing === 'user' ? 'front' : 'back') + '.png',
      size: 0, type: 'image/png', origW: c.width, origH: c.height, scaled: false,
      full: fullCanvasFrom(c, c.width, c.height)
    });
    const label = facingLabel(camFacing);
    closeCamera();
    toast('Captured from the ' + label.toLowerCase() + '.', 'ok');
  }

  /* ------------------------------------------------ PWA */
  let deferredPrompt = null;
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch((err) => {
        console.warn('Service worker registration failed:', err.message);
      });
    });
  }

  function setupInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      el.installBtn.hidden = false;
      el.installBtnLanding.hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      el.installBtn.hidden = true;
      el.installBtnLanding.hidden = true;
      toast('PIXEL LAB installed.', 'ok');
    });
    const doInstall = async () => {
      if (!deferredPrompt) {
        toast('Use your browser menu → “Install app” / “Add to Home Screen”.', 'ok');
        return;
      }
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') toast('Installing PIXEL LAB…', 'ok');
      deferredPrompt = null;
      el.installBtn.hidden = true;
      el.installBtnLanding.hidden = true;
    };
    el.installBtn.addEventListener('click', doInstall);
    el.installBtnLanding.addEventListener('click', doInstall);
    if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
      el.installBtn.hidden = true;
      el.installBtnLanding.hidden = true;
    }
  }

  /* ------------------------------------------------ theme */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('pl-theme', theme);
    const icon = theme === 'light' ? '☀' : '☾';
    if (el.themeBtn) el.themeBtn.textContent = icon;
    if (el.themeBtnLanding) el.themeBtnLanding.textContent = icon;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#eef2fa' : '#070b18');
    if (state.original) renderChartsIfAny();
  }
  function renderChartsIfAny() { /* charts redraw on next apply */ }
  function toggleTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  }

  /* ------------------------------------------------ screens */
  function showApp() {
    el.landing.hidden = true;
    el.app.hidden = false;
    document.body.style.overflow = '';
    window.scrollTo(0, 0);
    if (state.original) setTimeout(layout, 60);
  }

  function showLanding() {
    el.app.hidden = true;
    el.landing.hidden = false;
    document.body.style.overflow = '';
    window.scrollTo(0, 0);
  }

  function openSidebar() {
    el.sidebar.classList.add('open');
    el.scrim.hidden = false;
  }
  function closeSidebar() {
    el.sidebar.classList.remove('open');
    el.scrim.hidden = true;
  }

  /* ------------------------------------------------ toast */
  let toastTimer = null;
  function toast(msg, kind) {
    el.toast.textContent = msg;
    el.toast.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.className = 'toast'; }, 2800);
  }

  /* ------------------------------------------------ events */
  function wireEvents() {
    el.startBtn.addEventListener('click', showApp);
    el.homeBtn.addEventListener('click', showLanding);
    el.themeBtn.addEventListener('click', toggleTheme);
    el.themeBtnLanding.addEventListener('click', toggleTheme);
    el.pickBtn.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) loadImageFile(e.target.files[0]);
      e.target.value = '';
    });
    el.cameraBtn.addEventListener('click', openCamera);
    el.replaceBtn.addEventListener('click', () => el.fileInput.click());
    el.clearBtn.addEventListener('click', clearImage);
    el.camShoot.addEventListener('click', shoot);
    el.camFlip.addEventListener('click', flipCamera);
    el.camClose.addEventListener('click', closeCamera);
    el.camCancel.addEventListener('click', closeCamera);
    el.fullResPng.addEventListener('click', () => exportFullRes('png'));
    el.fullResJpg.addEventListener('click', () => exportFullRes('jpg'));
    el.applyBtn.addEventListener('click', applyActive);
    const syncVisibility = () => {
      if (state.activeOp) refreshVisibility(state.activeOp, paramStore(state.activeOp));
    };
    el.controls.addEventListener('input', syncVisibility);
    el.controls.addEventListener('change', syncVisibility);
    el.showCodeBtn.addEventListener('click', openCode);
    el.runToggle.addEventListener('click', () => {
      const collapsed = el.runPanel.classList.toggle('collapsed');
      el.runToggle.textContent = collapsed ? 'Show' : 'Hide';
      el.runToggle.setAttribute('aria-expanded', String(!collapsed));
    });
    el.collapseCodeBtn.addEventListener('click', closeCode);
    el.codeModal.addEventListener('click', (e) => { if (e.target === el.codeModal) closeCode(); });
    el.copyCodeBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(currentCode);
        toast('Python code copied.', 'ok');
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = currentCode; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
        toast('Python code copied.', 'ok');
      }
    });
    el.downloadCodeBtn.addEventListener('click', () => {
      const op = state.activeOp;
      const blob = new Blob([currentCode], { type: 'text/x-python' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = (op ? op.id : 'operation') + '.py';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    });
    el.eduTabs.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.eduTab = b.dataset.tab;
      renderEdu();
    });
    el.compareToggle.addEventListener('change', () => { state.compare = el.compareToggle.checked; updateCompare(); });
    el.baSlider.addEventListener('input', () => { state.baPos = Number(el.baSlider.value); updateCompare(); });
    el.zoomIn.addEventListener('click', () => { state.zoom = Math.min(6, state.zoom * 1.25); layout(); });
    el.zoomOut.addEventListener('click', () => { state.zoom = Math.max(0.1, state.zoom / 1.25); layout(); });
    el.zoomFit.addEventListener('click', () => { state.zoom = 1; layout(); });
    el.zoomReset.addEventListener('click', () => { state.zoom = 1; layout(); toast('Zoom reset to fit.'); });
    el.undoBtn.addEventListener('click', undo);
    el.resetOriginalBtn.addEventListener('click', resetToOriginal);
    el.resetBtn.addEventListener('click', () => {
      if (!state.original) { toast('Nothing to reset yet.'); return; }
      resetToOriginal();
      if (state.activeOp) selectOp(state.activeOp.id);
    });
    el.downloadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = el.downloadMenu.hidden;
      el.downloadMenu.hidden = !open;
      el.downloadBtn.setAttribute('aria-expanded', String(open));
    });
    el.downloadMenu.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      el.downloadMenu.hidden = true;
      download(b.dataset.fmt);
    });
    document.addEventListener('click', (e) => {
      if (!el.downloadMenu.hidden && !e.target.closest('.menu-wrap')) el.downloadMenu.hidden = true;
    });
    el.menuBtn.addEventListener('click', openSidebar);
    el.scrim.addEventListener('click', closeSidebar);
    el.closePanel.addEventListener('click', () => { window.scrollTo({ top: 0, behavior: 'smooth' }); });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (!el.app.hidden) { e.preventDefault(); undo(); }
      }
      if (e.key === 'Escape') {
        if (!el.codeModal.hidden) closeCode();
        if (!el.cameraModal.hidden) closeCamera();
        if (!el.downloadMenu.hidden) el.downloadMenu.hidden = true;
      }
    });

    // drag & drop
    const dz = el.viewer;
    ['dragenter', 'dragover'].forEach((evt) => dz.addEventListener(evt, (e) => {
      e.preventDefault();
      if (!el.dropzone.hidden) el.dropzone.classList.add('drag');
    }));
    ['dragleave', 'drop'].forEach((evt) => dz.addEventListener(evt, (e) => {
      e.preventDefault();
      el.dropzone.classList.remove('drag');
    }));
    dz.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadImageFile(f);
    });

    // before/after divider: draggable by hand (mouse, pen or touch), kept in sync with the slider
    const frame = el.canvasFrame;
    let dragging = false;
    const setFromClientX = (clientX) => {
      const rect = frame.getBoundingClientRect();
      if (!rect.width) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      state.baPos = Math.max(0, Math.min(100, pct));
      updateCompare();
    };
    const startDrag = (e) => {
      if (!state.compare || (e.button !== undefined && e.button > 0)) return;
      dragging = true;
      frame.classList.add('dragging');
      try { frame.setPointerCapture(e.pointerId); } catch (_) { /* older browsers */ }
      setFromClientX(e.clientX);
      e.preventDefault();
    };
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      frame.classList.remove('dragging');
      try { if (e && e.pointerId !== undefined) frame.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
    };
    el.baLine.addEventListener('pointerdown', startDrag);
    frame.addEventListener('pointerdown', (e) => {
      if (e.target === el.baLine || e.target.classList.contains('ba-knob')) return;
      startDrag(e);
    });
    frame.addEventListener('pointermove', (e) => { if (dragging) { setFromClientX(e.clientX); e.preventDefault(); } });
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);
    window.addEventListener('pointerup', endDrag);
    el.baLine.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowLeft') { state.baPos = Math.max(0, state.baPos - step); updateCompare(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { state.baPos = Math.min(100, state.baPos + step); updateCompare(); e.preventDefault(); }
      else if (e.key === 'Home') { state.baPos = 0; updateCompare(); e.preventDefault(); }
      else if (e.key === 'End') { state.baPos = 100; updateCompare(); e.preventDefault(); }
    });

    // ctrl + wheel zoom
    el.board.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      state.zoom = Math.max(0.1, Math.min(6, state.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
      layout();
    }, { passive: false });

    window.addEventListener('resize', () => { if (state.original && !el.app.hidden) layout(); });

    document.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.indexOf('image') === 0) {
          const f = item.getAsFile();
          if (f) { loadImageFile(f); toast('Image pasted from the clipboard.', 'ok'); }
          break;
        }
      }
    });

    setupInstall();
  }

  /* ------------------------------------------------ public api (used by the test harness) */
  function exposeApi() {
    PL.app = {
      state,
      selectOp,
      apply: applyActive,
      undo,
      resetToOriginal,
      download,
      loadImageFile,
      setImage,
      loadSecondImage,
      openCode,
      closeCode,
      clearImage,
      restoreCleared,
      buildFullRes,
      exportFullRes,
      updateResult,
      currentCode: () => currentCode,
      lastRun: () => lastRun,
      python: PL.py,
      runPanel: () => ({
        visible: !el.runPanel.hidden,
        title: el.runTitle.textContent,
        status: el.runStatus.textContent,
        time: el.runTime.textContent,
        console: el.runConsole.textContent,
        currentLine: runMarked,
        lines: runLines.length
      }),
      showApp,
      showLanding,
      setZoom: (z) => { state.zoom = z; layout(); },
      layout,
      paramsFor: (id) => state.params[id],
      ops: PL.OPS
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
