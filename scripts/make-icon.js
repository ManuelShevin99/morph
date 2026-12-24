// Turns build/icon.svg into every icon file the app needs: electron scripts/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const build = path.join(__dirname, '..', 'build');
const svg = fs.readFileSync(path.join(build, 'icon.svg')).toString('base64');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

// Older Windows software only understands PNG at 256 px, so smaller sizes are stored as plain bitmaps.
function bitmap(size, rgba) {
  const head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0);
  head.writeInt32LE(size, 4);
  head.writeInt32LE(size * 2, 8); // the picture plus its (empty) mask
  head.writeUInt16LE(1, 12);
  head.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4; // rows run bottom to top, colors as BGRA
      const to = (y * size + x) * 4;
      pixels[to] = rgba[from + 2]; pixels[to + 1] = rgba[from + 1]; pixels[to + 2] = rgba[from]; pixels[to + 3] = rgba[from + 3];
    }
  }
  return Buffer.concat([head, pixels, Buffer.alloc(Math.ceil(size / 32) * 4 * size)]);
}

// A Windows .ico is a small table of contents followed by the images.
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    head[at] = head[at + 1] = size % 256; // 0 means 256
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.data)]);
}

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadURL('about:blank');
  // margin is the empty space on each side, as a share of the full size
  const draw = async (size, margin = 0, raw = false, width = size) => {
    const data = await win.webContents.executeJavaScript(`new Promise((ok, no) => {
      const i = new Image(); i.onerror = () => no(new Error('icon.svg could not be drawn'));
      i.onload = () => {
        const c = document.createElement('canvas'); c.width = ${width}; c.height = ${size};
        const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
        const m = ${size * margin}; x.drawImage(i, m + ${(width - size) / 2}, m, ${size} - 2 * m, ${size} - 2 * m);
        if (!${raw}) return ok(c.toDataURL('image/png'));
        let text = ''; for (const v of x.getImageData(0, 0, ${size}, ${size}).data) text += String.fromCharCode(v);
        ok(',' + btoa(text));
      };
      i.src = 'data:image/svg+xml;base64,${svg}';
    })`);
    return Buffer.from(data.split(',')[1], 'base64');
  };
  fs.writeFileSync(path.join(build, 'icon.png'), await draw(1024));
  fs.writeFileSync(path.join(build, 'icon-mac.png'), await draw(1024, 0.098)); // Mac icons have space around them
  const images = [];
  for (const size of SIZES) images.push({ size, data: size === 256 ? await draw(size) : bitmap(size, await draw(size, 0, true)) });
  const icon = ico(images);
  fs.writeFileSync(path.join(build, 'morph.ico'), icon);
  // Windows remembers icons by file name, so each design also gets a name of its own.
  for (const f of fs.readdirSync(build)) if (/^morph-[0-9a-f]{8}\.ico$/.test(f)) fs.rmSync(path.join(build, f));
  fs.writeFileSync(path.join(build, `morph-${require('node:crypto').createHash('sha256').update(icon).digest('hex').slice(0, 8)}.ico`), icon);
  // Pictures for the Microsoft Store version: tiles, and taskbar icons without a coloured plate behind them.
  const store = path.join(build, 'appx'), save = async (name, ...how) => fs.writeFileSync(path.join(store, `${name}.png`), await draw(...how));
  fs.mkdirSync(store, { recursive: true });
  await save('StoreLogo', 50); await save('StoreLogo.scale-200', 100);
  await save('Square44x44Logo', 44); await save('Square44x44Logo.scale-200', 88);
  await save('Square150x150Logo', 150, 0.2); await save('Square150x150Logo.scale-200', 300, 0.2);
  await save('Wide310x150Logo', 150, 0.2, false, 310); await save('Wide310x150Logo.scale-200', 300, 0.2, false, 620);
  for (const size of [16, 24, 32, 48, 256]) for (const kind of ['', '_altform-unplated', '_altform-lightunplated']) await save(`Square44x44Logo.targetsize-${size}${kind}`, size);
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
