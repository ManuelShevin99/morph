const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Menu, session, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Engine, sweep } = require('./engine');
const { Guard, KINDS } = require('./guard');
const { drawSvg } = require('./svg');
const { Upscaler, SCHEME } = require('./upscale');
const { CATEGORIES, TOOLS, byId, cleanOptions } = require('./tools');

const ROOT = path.join(__dirname, '..');
const MAC = process.platform === 'darwin';
// Only used when run from the project folder; the packaged app carries its icon inside.
const iconFile = () => path.join(ROOT, 'build', fs.readdirSync(path.join(ROOT, 'build')).find((f) => /^morph-.*\.ico$/.test(f)) || 'morph.ico');
const guard = new Guard();
let win, engine, upscaler, dragIcon;
let settings = { theme: 'dark', folder: '', tool: 'mp4-gif', options: {} };

// Previews reach the window through this address only, and only for files that passed the scan.
protocol.registerSchemesAsPrivileged([{ scheme: 'morph-media', privileges: { standard: true, secure: true, stream: true } },
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  let saved = {};
  // Up to version 1.5.0 the app was called Morph and kept its settings under that name.
  for (const file of [settingsFile(), path.join(app.getPath('appData'), 'Morph', 'settings.json')]) {
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; break; } catch { /* first run */ }
  }
  if (saved.theme === 'light' || saved.theme === 'dark') settings.theme = saved.theme;
  if (typeof saved.folder === 'string') settings.folder = saved.folder;
  if (byId.has(saved.tool)) settings.tool = saved.tool;
  for (const tool of TOOLS) settings.options[tool.id] = cleanOptions(tool, saved.options && saved.options[tool.id]);
}
function saveSettings() {
  // Write beside, then swap, so a crash can't leave half a file.
  try { fs.writeFileSync(settingsFile() + '.new', JSON.stringify(settings)); fs.renameSync(settingsFile() + '.new', settingsFile()); } catch (e) { console.error(e); }
}
// Windows' ransomware protection covers Documents, Pictures, Desktop and others, but not these.
const spares = () => [path.join(app.getPath('downloads'), 'MorphKit'), path.join(app.getPath('home'), 'MorphKit')];
const folder = () => (settings.folder && fs.existsSync(settings.folder) ? settings.folder : spares()[0]);
const publicSettings = () => ({ ...settings, folder: folder() });
const send = (channel, value) => { if (win && !win.isDestroyed()) win.webContents.send(channel, value); };

function start() {
  // The Store gives its apps an id of their own.
  if (!MAC && !process.windowsStore) app.setAppUserModelId('app.morph.converter');
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  // MorphKit works entirely on this computer, so its window is never allowed online.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, done) => done({ cancel: true }));
  loadSettings();
  nativeTheme.themeSource = settings.theme;
  for (const f of new Set([folder(), ...spares()])) sweep(f);
  app.getFileIcon(process.execPath).then((icon) => { dragIcon = icon; }).catch(() => {});

  const bin = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(ROOT, 'vendor', MAC ? `mac-${process.arch}` : 'win');
  const looks = path.join(app.getPath('userData'), 'previews');
  fs.rmSync(looks, { recursive: true, force: true, maxRetries: 3 }); // left by a crash or power cut
  upscaler = new Upscaler(app.isPackaged ? path.join(process.resourcesPath, 'ai') : path.join(ROOT, 'vendor', 'ai'));
  engine = new Engine({ ffmpeg: path.join(bin, MAC ? 'ffmpeg' : 'ffmpeg.exe'), guard, drawSvg, looks, upscaler, spares: spares() });
  protocol.handle('morph-media', serveLook);
  let busy = false;
  engine.on('item', (item) => {
    send('item', item);
    const active = engine.active();
    if (win && !win.isDestroyed()) {
      // Not on a Mac: drawing on the Dock icon can hang, and the whole app with it.
      if (!MAC) win.setProgressBar(active.length ? active.reduce((sum, i) => sum + i.percent, 0) / active.length / 100 : -1);
      if (busy && !active.length && !win.isFocused()) win.flashFrame(true);
    }
    busy = active.length > 0;
  });
  engine.on('removed', (id) => send('removed', id));
  // On a Mac, copy, paste, hide and quit only work through the menu bar.
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  createWindow();
}

// Sends a preview in the pieces the player asks for, so jumping around in a long video is instant.
async function serveLook(request) {
  const url = new URL(request.url), file = engine.lookOf(url.pathname.slice(1), url.searchParams.has('after'));
  const none = (status) => new Response(null, { status });
  if (!file) return none(404);
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
    let from = 0, to = size - 1;
    if (range && range[1]) { from = Number(range[1]); if (range[2]) to = Math.min(to, Number(range[2])); } else if (range && range[2]) from = Math.max(0, size - Number(range[2]));
    if (from > to) { await handle.close(); return none(416); }
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webm': 'video/webm', '.mkv': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg' }[path.extname(file).toLowerCase()] || 'video/mp4';
    const headers = { 'Content-Type': type, 'Content-Length': String(to - from + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (range) headers['Content-Range'] = `bytes ${from}-${to}/${size}`;
    let at = from;
    const body = new ReadableStream({
      async pull(out) {
        const { bytesRead, buffer } = await handle.read(Buffer.alloc(Math.min(262144, to - at + 1)), 0, null, at);
        at += bytesRead;
        if (bytesRead) out.enqueue(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead));
        if (!bytesRead || at > to) { out.close(); await handle.close(); }
      },
      cancel: () => handle.close(),
    });
    return new Response(body, { status: range ? 206 : 200, headers });
  } catch { if (handle) handle.close().catch(() => {}); return none(404); }
}

const overlay = () => ({ color: '#00000000', symbolColor: settings.theme === 'dark' ? '#f5f4f8' : '#131118', height: 44 });
function createWindow() {
  win = new BrowserWindow({
    width: 1340, height: 860, minWidth: 980, minHeight: 680, show: false, title: 'MorphKit',
    icon: app.isPackaged || MAC ? undefined : iconFile(),
    backgroundColor: settings.theme === 'dark' ? '#0a090d' : '#e9e7ee',
    titleBarStyle: 'hidden', ...(MAC ? { trafficLightPosition: { x: 22, y: 18 } } : { titleBarOverlay: overlay() }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (!app.isPackaged && !MAC) {
    // Run from the project folder, the taskbar would otherwise show Electron's icon.
    win.setAppDetails({
      // Windows also remembers icons by this id, so a new icon needs a new id.
      appId: `app.morph.converter.${path.basename(iconFile(), '.ico')}`, appIconPath: iconFile(), appIconIndex: 0,
      relaunchCommand: `"${process.execPath}" "${ROOT}"`, relaunchDisplayName: 'MorphKit',
    });
  }
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => app.quit());
  win.on('focus', () => win.flashFrame(false));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!engine.active().length) return;
    const answer = dialog.showMessageBoxSync(win, {
      type: 'question', message: 'Stop converting and quit?', detail: 'Files that haven’t finished will not be saved. Your originals are safe.',
      buttons: ['Keep Converting', 'Quit'], defaultId: 0, cancelId: 0,
    });
    if (answer === 0) e.preventDefault();
  });
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (engine) { engine.shutdown(); upscaler.close(); } });

/* ---------- Requests from the window ---------- */
const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

handle('init', () => ({ categories: CATEGORIES, tools: TOOLS, settings: publicSettings(), items: [...engine.items.values()].map((i) => engine.view(i)) }));
handle('scanner', () => guard.scanner());
handle('set', ({ theme, tool, options } = {}) => {
  if (theme === 'light' || theme === 'dark') { settings.theme = theme; nativeTheme.themeSource = theme; if (!MAC) win.setTitleBarOverlay(overlay()); }
  if (byId.has(tool)) { settings.tool = tool; if (options) settings.options[tool] = cleanOptions(byId.get(tool), options); }
  saveSettings();
});
handle('choose-folder', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Save converted files to', defaultPath: folder(), properties: ['openDirectory', 'createDirectory'] });
  if (!result.canceled && result.filePaths[0]) { settings.folder = result.filePaths[0]; saveSettings(); }
  return folder();
});
handle('add', (tool, files) => (Array.isArray(files) ? engine.add(tool, files.filter((f) => typeof f === 'string' && path.isAbsolute(f)).slice(0, 500)) : { added: 0, skipped: 0 }));
handle('start', (tool, edits) => (byId.has(tool) ? engine.start(tool, settings.options[tool], folder(), edits) : 0));
handle('again', (tool, id) => engine.again(tool, id));
handle('weigh', (id, options) => engine.weigh(id, options));
handle('prepare', (id) => engine.prepare(id));
handle('cancel', (id) => engine.cancel(id));
handle('remove', (id) => engine.remove(id));

// Only ever opens things MorphKit made, and only if they are media.
function output(id) {
  const item = engine.items.get(id);
  if (!item || !item.output || !fs.existsSync(item.output)) return null;
  return fs.statSync(item.output).isDirectory() || Object.hasOwn(KINDS, path.extname(item.output).toLowerCase()) ? item.output : null;
}
const MISSING = 'This file has been moved or deleted.';
handle('open', (id) => { const file = output(id); return file ? shell.openPath(file) : MISSING; });
// A finished file can be dragged out to anywhere. The folder it's dropped on does the copying.
ipcMain.on('drag', (e, id) => { const file = output(id); if (file && dragIcon) e.sender.startDrag({ file, icon: dragIcon }); });
handle('reveal', (id) => { const file = output(id); if (!file) return MISSING; shell.showItemInFolder(file); return ''; });
