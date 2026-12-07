/* Minimal Chrome DevTools Protocol driver (no npm deps).
   Usage: import { launch, openPage } from './cdp.mjs'
*/
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';

export async function launch(opts = {}) {
  const port = opts.port || 9222;
  const profile = opts.profile || '/tmp/cdp-profile-' + port;
  fs.rmSync(profile, { recursive: true, force: true });
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profile,
    '--window-size=1440,900',
    'about:blank'
  ];
  const proc = spawn(opts.chrome || 'google-chrome', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  proc.stderr.on('data', (d) => { err += d.toString(); });
  // wait for the debugging endpoint
  let version = null;
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) { version = await res.json(); break; }
    } catch (_) { /* not up yet */ }
    await sleep(150);
  }
  if (!version) { proc.kill('SIGKILL'); throw new Error('Chrome did not start: ' + err.slice(-800)); }
  return { proc, port, version, wsUrl: version.webSocketDebuggerUrl };
}

class Conn {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message + ' ' + JSON.stringify(msg.error.data || '')));
        else resolve(msg.result);
      } else if (msg.method) {
        const list = this.handlers.get(msg.method) || [];
        for (const fn of list) fn(msg.params, msg.sessionId);
      }
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
      }, 180000);
    });
  }
}

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error('ws error')), { once: true });
  });
  return new Conn(ws);
}

/** Open a page target and return a small page object with evaluate/screenshot/logs. */
export async function openPage(conn, url, opts = {}) {
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const logs = [];
  const errors = [];
  conn.on('Runtime.consoleAPICalled', (p, sid) => {
    if (sid !== sessionId) return;
    const text = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : (a.description || a.type))).join(' ');
    logs.push({ type: p.type, text, at: Date.now() });
  }, sessionId);
  conn.on('Runtime.exceptionThrown', (p, sid) => {
    if (sid !== sessionId) return;
    const d = p.exceptionDetails;
    errors.push({ text: (d.exception && (d.exception.description || d.exception.value)) || d.text, url: d.url, line: d.lineNumber });
  });
  conn.on('Log.entryAdded', (p, sid) => {
    if (sid !== sessionId) return;
    if (p.entry.level === 'error' || p.entry.level === 'warning') logs.push({ type: 'log-' + p.entry.level, text: p.entry.text, at: Date.now() });
  });
  await conn.send('Runtime.enable', {}, sessionId);
  await conn.send('Log.enable', {}, sessionId);
  await conn.send('Page.enable', {}, sessionId);
  if (opts.viewport) {
    await conn.send('Emulation.setDeviceMetricsOverride', {
      width: opts.viewport.width, height: opts.viewport.height, deviceScaleFactor: opts.viewport.dpr || 1, mobile: !!opts.viewport.mobile
    }, sessionId);
  }
  if (url) {
    const loaded = new Promise((res) => conn.on('Page.loadEventFired', (p, sid) => { if (sid === sessionId) res(); }));
    await conn.send('Page.navigate', { url }, sessionId);
    await Promise.race([loaded, sleep(30000)]);
  }

  const page = {
    sessionId,
    logs,
    errors,
    consoleErrors: () => errors.concat(logs.filter((l) => l.type === 'error' || l.type === 'log-error')),
    async evaluate(expr, { awaitPromise = true, returnByValue = true } = {}) {
      const r = await conn.send('Runtime.evaluate', {
        expression: expr, awaitPromise, returnByValue, userGesture: true
      }, sessionId);
      if (r.exceptionDetails) {
        throw new Error('evaluate failed: ' + ((r.exceptionDetails.exception && (r.exceptionDetails.exception.description || r.exceptionDetails.exception.value)) || r.exceptionDetails.text));
      }
      return r.result.value;
    },
    async waitFor(expr, { timeout = 60000, interval = 200, label = expr } = {}) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        let v;
        try { v = await page.evaluate(expr); } catch (_) { v = undefined; }
        if (v) return v;
        await sleep(interval);
      }
      throw new Error('waitFor timed out: ' + label);
    },
    async screenshot(path, opts2 = {}) {
      const r = await conn.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!opts2.full }, sessionId);
      fs.writeFileSync(path, Buffer.from(r.data, 'base64'));
      return path;
    },
    async setViewport(width, height, mobile = false, dpr = 1) {
      await conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile }, sessionId);
    },
    async close() {
      try { await Promise.race([conn.send('Target.closeTarget', { targetId }), sleep(1000)]); } catch (_) { /* already gone */ }
    }
  };
  return page;
}

export async function launchAndOpen(url, opts = {}) {
  const b = await launch(opts);
  const conn = await connect(b.wsUrl);
  const page = await openPage(conn, url, opts);
  return {
    ...b, conn, page,
    async stop() {
      try { page && (await page.close()); } catch (_) { /* ignore */ }
      try { conn.ws.close(); } catch (_) { /* ignore */ }
      try { b.proc.kill('SIGKILL'); } catch (_) { /* ignore */ }
    }
  };
}

export { sleep };
