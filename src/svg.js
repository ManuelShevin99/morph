// Draws vector art in a hidden window that has no internet, no files and no scripts of its own.
// As a picture (rather than a page), an SVG can't run code or fetch anything either.
const { BrowserWindow, session } = require('electron');

async function drawSvg(bytes, side, signal) {
  const sealed = session.fromPartition('svg');
  sealed.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data:|about:)/.test(d.url) }));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, session: sealed } });
  let timer, stop;
  try {
    const drawing = (async () => {
      await win.loadURL('about:blank');
      return win.webContents.executeJavaScript(`new Promise((ok, no) => {
        const i = new Image();
        i.onerror = () => no(new Error('corrupt'));
        i.onload = () => {
          const w = i.naturalWidth || 1024, h = i.naturalHeight || 1024;
          const scale = Math.min((${Number(side) || 0} || Math.max(w, h)), 8192) / Math.max(w, h);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
          c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/png'));
        };
        i.src = 'data:image/svg+xml;base64,${bytes.toString('base64')}';
      })`);
    })();
    const url = await Promise.race([drawing, new Promise((_, no) => {
      timer = setTimeout(() => no(new Error('corrupt')), 60000); // a drawing built to never finish
      stop = () => no(new Error('cancelled'));
      signal.addEventListener('abort', stop, { once: true });
    })]);
    return Buffer.from(url.split(',')[1], 'base64');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    win.destroy();
  }
}

module.exports = { drawSvg };
