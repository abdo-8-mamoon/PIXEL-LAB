/* ============================================================
   PIXEL LAB — python-engine.js
   The processing engine. Every one of the 19 operations is
   Python: the studio hands the current pixels to Pyodide, runs
   the exact text that SHOW CODE displays, and draws the array
   that comes back.

   Loading is lazy (first Apply) and happens once. The runtime,
   numpy and opencv-python are fetched from the Pyodide CDN with
   byte-accurate progress, then served from the browser cache.
   ============================================================ */
window.PL = window.PL || {};

(function () {
  'use strict';

  const VERSION = '0.27.7';
  const BASE = 'https://cdn.jsdelivr.net/pyodide/v' + VERSION + '/full/';
  const PACKAGES = ['numpy', 'opencv-python'];

  const state = {
    py: null,
    loading: null,
    loaded: false,
    loadMs: 0,
    loadError: null,
    templates: null,
    templatesPromise: null,
    lastRunMs: 0
  };

  const output = [];          // stdout / stderr collected during a run

  /* ---------------------------------------------------------- python side */
  /* One small harness class. It is not an algorithm: it splits the shown
     code into top-level statements so the UI can show progress, keeps the
     globals, packs the result back into RGBA for the canvas, and turns a
     traceback into plain text. */
  const RUNNER = `
import ast, json, sys, traceback
import numpy as np

def _bytes_of(buf):
    """A JavaScript Uint8Array arrives as a JsProxy; turn it into real bytes."""
    if isinstance(buf, (bytes, bytearray, memoryview)):
        return bytes(buf)
    if hasattr(buf, "to_py"):
        return buf.to_py()
    return buf.to_bytes() if hasattr(buf, "to_bytes") else bytes(buf)

class PixelLabRun:
    def __init__(self):
        self.g = {}
        self.steps = []
        self.error = None
        self.error_line = None

    def prepare(self, src):
        tree = ast.parse(src, "<pixel-lab>")
        self.steps = []
        for node in tree.body:
            code = compile(ast.Module(body=[node], type_ignores=[]), "<pixel-lab>", "exec")
            self.steps.append((node.lineno, getattr(node, "end_lineno", node.lineno), code))
        return len(self.steps)

    def set_image(self, buf, w, h):
        rgba = np.frombuffer(_bytes_of(buf), dtype=np.uint8).reshape(h, w, 4)
        self.g["img"] = np.ascontiguousarray(rgba[:, :, 2::-1])   # RGBA -> BGR
        return list(self.g["img"].shape)

    def set_second(self, buf, w, h):
        rgba = np.frombuffer(_bytes_of(buf), dtype=np.uint8).reshape(h, w, 4)
        self.g["second"] = np.ascontiguousarray(rgba[:, :, 2::-1])
        return list(self.g["second"].shape)

    def step(self, i):
        lineno = self.steps[i][0]
        try:
            exec(self.steps[i][2], self.g)
            return 0
        except BaseException:
            tb = sys.exc_info()[2]
            line = 0
            while tb is not None:
                if tb.tb_frame.f_code.co_filename == "<pixel-lab>":
                    line = tb.tb_lineno
                tb = tb.tb_next
            self.error = traceback.format_exc()
            self.error_line = line or lineno
            return self.error_line

    def pack(self):
        res = self.g.get("result")
        if res is None:
            return None
        res = np.asarray(res)
        if res.ndim == 2:
            res = np.repeat(res[:, :, None], 3, axis=2)
        if res.dtype != np.uint8:
            res = np.clip(res, 0, 255).astype(np.uint8)
        rgba = np.empty((res.shape[0], res.shape[1], 4), dtype=np.uint8)
        rgba[:, :, :3] = res[:, :, ::-1]                        # BGR -> RGBA
        rgba[:, :, 3] = 255
        self._rgba = np.ascontiguousarray(rgba)
        return self._rgba

    def shape(self):
        res = self.g.get("result")
        if res is None:
            return [0, 0]
        return [int(res.shape[1]), int(res.shape[0])]

    def payload(self):
        info = self.g.get("info")
        hists = self.g.get("hists")
        return json.dumps({"info": info, "hists": hists})

    def cleanup(self):
        self.g.clear()
        self.steps = []

def gray_hist(buf, w, h):
    """256-bin histogram of the grayscale intensity, used for the before/after charts."""
    import cv2
    rgba = np.frombuffer(_bytes_of(buf), dtype=np.uint8).reshape(h, w, 4)
    bgr = np.ascontiguousarray(rgba[:, :, 2::-1])
    hist = cv2.calcHist([cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)], [0], None, [256], [0, 256])
    return hist.ravel().tolist()
`;

  /* ---------------------------------------------------------- helpers */
  const nextFrame = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not download ' + src));
      document.head.appendChild(s);
    });
  }

  /** Fetch a URL and report real byte progress. */
  async function fetchStreamed(url, onBytes) {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
    const total = Number(res.headers.get('content-length') || 0);
    if (!res.body || !total) {
      const buf = await res.arrayBuffer();
      onBytes(buf.byteLength, buf.byteLength);
      return;
    }
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      onBytes(got, total);
    }
  }

  async function headSize(url) {
    try {
      const r = await fetch(url, { method: 'HEAD' });
      return Number(r.headers.get('content-length') || 0);
    } catch (_) { return 0; }
  }

  /** Everything Pyodide will need, with sizes, so the progress bar is real. */
  async function plan() {
    const lock = await (await fetch(BASE + 'pyodide-lock.json')).json();
    const pkgs = lock.packages || {};
    const core = ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip'];
    const wheels = [];
    const seen = new Set();
    const want = PACKAGES.slice();
    while (want.length) {
      const name = want.shift();
      const p = pkgs[name];
      if (!p || seen.has(p.file_name)) continue;
      seen.add(p.file_name);
      wheels.push(p.file_name);
      (p.depends || []).forEach((d) => want.push(d));
    }
    const files = core.concat(wheels);
    const sizes = await Promise.all(files.map(async (f) => {
      const byName = Object.values(pkgs).find((p) => p.file_name === f);
      const known = byName && byName.file_size ? Number(byName.file_size) : 0;
      return known || (await headSize(BASE + f));
    }));
    return files.map((f, i) => ({ url: BASE + f, name: f, size: sizes[i] }));
  }

  /* ---------------------------------------------------------- loading */
  /**
   * Load Pyodide once. onProgress({pct, label, detail}) gets honest,
   * byte-based numbers for the download and plain stage labels after it.
   */
  function ensure(onProgress) {
    if (state.loaded) return Promise.resolve(state.py);
    if (state.loading) return state.loading;

    const report = (pct, label, detail) => { if (onProgress) onProgress({ pct, label, detail }); };

    const boot = (async () => {
      const t0 = performance.now();
      report(2, 'Loading Python…', 'planning the download');
      const files = await plan();
      const totalBytes = files.reduce((a, f) => a + f.size, 0) || 1;
      let doneBytes = 0;
      const mb = (n) => Math.round((n / 1048576) * 10) / 10;

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        await fetchStreamed(f.url, (got) => {
          const pct = Math.min(48, Math.round(((doneBytes + got) / totalBytes) * 48));
          report(pct, 'Loading Python…', 'downloading ' + shortName(f.name) + ' · ' +
            mb(doneBytes + got) + ' of ' + mb(totalBytes) + ' MB');
        });
        doneBytes += f.size || 0;
      }

      report(52, 'Starting Python…', 'booting the WebAssembly runtime');
      await loadScript(BASE + 'pyodide.js');
      const py = await loadPyodide({ indexURL: BASE });

      report(72, 'Loading Python…', 'installing numpy and opencv-python');
      py.setStdout({ batched: (s) => { output.push(s); } });
      py.setStderr({ batched: (s) => { output.push(s); } });
      await py.loadPackage(PACKAGES);

      report(94, 'Starting Python…', 'preparing the runner');
      py.runPython(RUNNER);
      state.py = py;
      state.loaded = true;
      state.loadMs = performance.now() - t0;
      report(100, 'Python ready', 'loaded in ' + (state.loadMs / 1000).toFixed(1) + ' s');
      return py;
    })();

    state.loading = boot.catch((err) => {
      state.loading = null;
      state.loadError = err;
      throw new Error(friendlyLoadError(err));
    });
    return state.loading;
  }

  function shortName(f) {
    return f.replace(/-cp312-cp312-pyodide_2024_0_wasm32\.whl$/, '').replace(/\.whl$/, '');
  }

  function friendlyLoadError(err) {
    const msg = String((err && err.message) || err);
    if (navigator.onLine === false || /Failed to fetch|NetworkError|Load failed|HTTP 5\d\d/i.test(msg)) {
      return 'Python could not be loaded. It is downloaded once from the Pyodide CDN and then cached by the browser, ' +
        'so this first run needs a connection. Check the connection and press Apply again.';
    }
    return 'Python could not start: ' + msg;
  }

  /* ---------------------------------------------------------- templates */
  function loadTemplates() {
    if (state.templates) return Promise.resolve(state.templates);
    if (state.templatesPromise) return state.templatesPromise;
    state.templatesPromise = fetch('python/op_code.json')
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' for python/op_code.json');
        return r.json();
      })
      .then((json) => { state.templates = json; return json; })
      .catch((err) => { state.templatesPromise = null; throw err; });
    return state.templatesPromise;
  }

  function fmtValue(value, spec) {
    if (spec === 'b') return value ? 'True' : 'False';
    if (spec === 's') return JSON.stringify(String(value));
    if (spec === 'raw') return String(value);
    if (spec === 'd') return String(Math.round(Number(value)));
    const m = /^\.(\d)f$/.exec(spec || '');
    if (m) return Number(value).toFixed(Number(m[1]));
    return String(value);
  }

  /** The exact text that will be executed, with the current parameters in it. */
  function render(op, params) {
    if (!state.templates) throw new Error('The Python templates are still loading. Try again in a moment.');
    const entry = state.templates.ops[op.pyKey || op.id];
    if (!entry) throw new Error('No Python source for ' + op.id);
    let tpl = entry.code;
    if (entry.variants) {
      const variant = op.pyVariant ? op.pyVariant(params) : null;
      tpl = entry.variants[variant];
      if (!tpl) throw new Error('No Python variant "' + variant + '" for ' + op.id);
    }
    const vars = Object.assign({}, params, op.pyVars ? op.pyVars(params) : {});
    return tpl.join('\n').replace(/\{\{(\w+)(?::([\w.]+))?\}\}/g, (m, key, spec) => {
      if (!(key in vars)) throw new Error('Missing parameter "' + key + '" for ' + op.id);
      return fmtValue(vars[key], spec);
    });
  }

  /* ---------------------------------------------------------- running */
  /**
   * Run one snippet on one image.
   *   image, second : ImageData
   *   onStep({index, total, line, endLine, ms})  after each top-level statement
   *   onStdout(line)                             for each print
   * Returns {image, width, height, info, hists, ms, output, error, errorLine, traceback}
   */
  async function run(opts) {
    const py = state.py;
    if (!py) throw new Error('Python is not loaded yet.');
    const code = opts.code;
    const image = opts.image;
    const second = opts.second || null;
    const t0 = performance.now();
    output.length = 0;
    flushed = 0;

    const tPrep = performance.now();
    py.runPython('pl_run = PixelLabRun()');
    py.globals.set('pl_src', code);
    const total = py.runPython('pl_run.prepare(pl_src)');
    const lines = JSON.parse(py.runPython('json.dumps([l for l, e, c in pl_run.steps])'));

    const tTransfer = performance.now();
    py.globals.set('pl_buf', new Uint8Array(image.data.buffer));
    py.globals.set('pl_w', image.width);
    py.globals.set('pl_h', image.height);
    py.runPython('pl_run.set_image(pl_buf, pl_w, pl_h); pl_buf = None');
    if (second) {
      py.globals.set('pl_buf2', new Uint8Array(second.data.buffer));
      py.globals.set('pl_w2', second.width);
      py.globals.set('pl_h2', second.height);
      py.runPython('pl_run.set_second(pl_buf2, pl_w2, pl_h2); pl_buf2 = None');
    }

    const tSteps = performance.now();
    let errorLine = 0;
    let tracebackText = '';
    let steps = 0;
    for (let i = 0; i < total; i++) {
      const started = performance.now();
      const failed = py.runPython('pl_run.step(' + i + ')');
      steps = i + 1;
      if (failed) {
        errorLine = failed;
        tracebackText = py.runPython('pl_run.error or ""');
        break;
      }
      if (opts.onStep) {
        opts.onStep({
          index: i + 1, total, line: lines[i], ms: performance.now() - started,
          nextLine: i + 1 < total ? lines[i + 1] : null
        });
      }
      if (opts.onStdout) { flushStdout(opts.onStdout); }
      await nextFrame();
    }

    const tPack = performance.now();
    let tPackShape = 0, tPackPython = 0, tPackCopy = 0;
    let result = null;
    let width = 0;
    let height = 0;
    if (!errorLine) {
      const tShape = performance.now();
      const shape = py.runPython('pl_run.shape()').toJs();
      width = shape[0]; height = shape[1];
      const tPyPack = performance.now();
      if (width && height) {
        const proxy = py.runPython('pl_run.pack()');
        const tCopy = performance.now();
        const buffer = proxy.getBuffer('u8');
        const clamped = new Uint8ClampedArray(buffer.data.length);
        clamped.set(buffer.data);
        buffer.release();
        proxy.destroy();
        result = new ImageData(clamped, width, height);
        tPackCopy = Math.round(performance.now() - tCopy);
        tPackPython = Math.round(tCopy - tPyPack);
      }
      tPackShape = Math.round(tPyPack - tShape);
    }
    const payload = errorLine ? { info: null, hists: null } : JSON.parse(py.runPython('pl_run.payload()'));
    py.runPython('pl_run.cleanup(); pl_src = None');
    const ms = performance.now() - t0;
    state.lastRunMs = ms;
    const text = output.slice();
    if (opts.onStdout) flushStdout(opts.onStdout);

    return {
      image: result, width, height,
      info: payload.info, hists: payload.hists,
      timings: {
        prepare: Math.round(tTransfer - tPrep),
        transfer: Math.round(tSteps - tTransfer),
        steps: Math.round(tPack - tSteps),
        pack: Math.round(performance.now() - tPack),
        shape: tPackShape, packPython: tPackPython, packCopy: tPackCopy
      },
      ms, steps, output: text,
      error: errorLine ? tracebackText : null,
      errorLine: errorLine || 0
    };
  }

  let flushed = 0;
  function flushStdout(sink) {
    while (flushed < output.length) {
      const line = output[flushed++];
      sink(line);
    }
  }
  function resetStdout() { flushed = 0; output.length = 0; }

  /** 256-bin grayscale histogram of an ImageData (a chart measurement, not an operation). */
  function grayHistogram(image) {
    const py = state.py;
    if (!py) return Promise.reject(new Error('Python is not loaded yet.'));
    py.globals.set('pl_hist_buf', new Uint8Array(image.data.buffer));
    py.globals.set('pl_hist_w', image.width);
    py.globals.set('pl_hist_h', image.height);
    const arr = py.runPython('gray_hist(pl_hist_buf, pl_hist_w, pl_hist_h)');
    const bins = arr.toJs();
    py.globals.set('pl_hist_buf', undefined);
    return Promise.resolve(bins);
  }

  PL.py = {
    version: VERSION,
    base: BASE,
    packages: PACKAGES,
    ensure,
    loadTemplates,
    render,
    grayHistogram,
    run: async (opts) => { resetStdout(); return run(opts); },
    friendlyLoadError,
    status: () => ({
      loaded: state.loaded,
      loading: !!state.loading,
      loadMs: Math.round(state.loadMs),
      lastRunMs: Math.round(state.lastRunMs),
      error: state.loadError ? String(state.loadError.message || state.loadError) : null,
      templates: !!state.templates
    })
  };
})();
