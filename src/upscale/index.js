// Enlarges pictures with AI, entirely on this computer. The AI runs in a hidden, sandboxed window that
// can only reach this file's own little set of addresses: the AI itself, and pixels in and out.
const { BrowserWindow, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SCHEME = 'morph-ai';
const PAGE = { 'page.html': 'text/html', 'page.js': 'text/javascript' };
const TYPE = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const STALL = 120000; // a graphics card that shows no progress for this long is given up on
const REST = 90000; // closes the window, and frees its memory, after this long without work

class Upscaler {
  constructor(folder) {
    this.folder = folder; // holds runtime/ and models/
    this.jobs = new Map();
    this.last = Promise.resolve();
  }
  available() { return fs.existsSync(path.join(this.folder, 'runtime')) && fs.existsSync(path.join(this.folder, 'models')); }

  async serve(request) {
    const none = (status) => new Response(null, { status });
    const [kind, name, done, total] = new URL(request.url).pathname.split('/').filter(Boolean);
    const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
    try {
      if (request.method === 'GET' && Object.hasOwn(PAGE, kind) && !name) return new Response(await fs.promises.readFile(path.join(__dirname, kind)), { headers: { ...headers, 'Content-Type': PAGE[kind] } });
      if (request.method === 'GET' && (kind === 'runtime' || kind === 'models') && /^[\w-]+(\.[\w-]+)*$/.test(name || '')) {
        return new Response(await fs.promises.readFile(path.join(this.folder, kind, name)), { headers: { ...headers, 'Content-Type': TYPE[path.extname(name)] || 'application/octet-stream' } });
      }
      const job = this.jobs.get(name);
      if (!job || job.signal.aborted) return none(410);
      if (kind === 'in' && request.method === 'GET') return new Response(await fs.promises.readFile(job.input), { headers });
      if (kind === 'progress') { job.onPercent((Number(done) / Number(total)) * 100); return new Response('ok', { headers }); }
      if (kind === 'out' && request.method === 'POST') { await job.output.write(Buffer.from(await request.arrayBuffer())); return new Response('ok', { headers }); }
    } catch (e) { console.error(String(e.message)); return none(404); }
    return none(404);
  }

  async window() {
    clearTimeout(this.timer);
    if (this.win && !this.win.isDestroyed()) return this.win;
    const sealed = session.fromPartition('upscale');
    if (!this.sealed) {
      this.sealed = sealed;
      sealed.protocol.handle(SCHEME, (r) => this.serve(r));
      sealed.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
      sealed.webRequest.onBeforeRequest((d, go) => go({ cancel: !/^(morph-ai:|blob:|devtools:)/.test(d.url) }));
    }
    const win = this.win = new BrowserWindow({ show: false, width: 200, height: 200, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, session: sealed } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') if (!/powerPreference/.test(e.message)) console.error('upscaler:', String(e.message).slice(0, 300)); });
    await win.loadURL(`${SCHEME}://app/page.html`);
    return win;
  }

  // Reads width x height RGB pixels from input and writes them, times larger, to output. One at a time.
  run(options) {
    const mine = this.last.then(() => this.work(options)).catch((e) => {
      if (options.signal.aborted) throw e;
      // Some graphics cards give up on long work. The processor is slower but always manages.
      console.error('upscaler: trying again without the graphics card.', String(e.message).slice(0, 300));
      this.close();
      return this.work({ ...options, slow: true });
    });
    this.last = mine.catch(() => {});
    return mine;
  }
  async work({ input, output, width, height, times, model, signal, onPercent = () => {}, slow = false }) {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    let stop, crash, win, watch;
    try {
      this.jobs.set(id, { input, signal, onPercent, output: await fs.promises.open(output, 'w') });
      win = await this.window();
      const ended = new Promise((_, no) => {
        const alive = () => { clearTimeout(watch); if (!slow) watch = setTimeout(() => no(new Error('no progress')), STALL); };
        this.jobs.get(id).onPercent = (p) => { alive(); onPercent(p); }; alive();
        stop = () => no(new Error('cancelled')); signal.addEventListener('abort', stop, { once: true });
        crash = () => { this.win = null; no(new Error('The upscaler stopped')); }; win.webContents.once('render-process-gone', crash);
      });
      signal.throwIfAborted();
      return await Promise.race([win.webContents.executeJavaScript(`upscale(${JSON.stringify({ job: id, model, width, height, times, slow })})`), ended]);
    } finally {
      clearTimeout(watch);
      signal.removeEventListener('abort', stop);
      if (win && !win.isDestroyed()) win.webContents.off('render-process-gone', crash);
      const job = this.jobs.get(id);
      this.jobs.delete(id);
      if (job) await job.output.close();
      this.timer = setTimeout(() => this.close(), REST);
    }
  }
  close() {
    clearTimeout(this.timer);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }
}

module.exports = { Upscaler, SCHEME };
