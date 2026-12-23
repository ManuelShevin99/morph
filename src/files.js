// Naming files and moving finished ones into place.
const fs = require('node:fs');
const path = require('node:path');

// Invisible marks that reverse text can make "gpj.exe" read as "exe.jpg".
const HIDDEN = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const safeName = (text) => String(text).replace(HIDDEN, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  .replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1 file') || 'Untitled';

function freePath(dir, name, ext) {
  let candidate = path.join(dir, name + ext);
  for (let n = 2; fs.existsSync(candidate); n++) candidate = path.join(dir, `${name} ${n}${ext}`);
  return candidate;
}

// Moves a checked file into a folder without ever replacing something already there.
async function place(file, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(file);
  const target = freePath(dir, (name || path.basename(file, ext)).replace(HIDDEN, ''), ext);
  fs.closeSync(fs.openSync(target, 'wx')); // claims the name
  try {
    try { await fs.promises.rename(file, target); } catch (e) {
      if (e.code !== 'EXDEV') throw e;
      await fs.promises.copyFile(file, target); // a different drive
      await fs.promises.rm(file, { force: true });
    }
  } catch (e) {
    fs.rmSync(target, { force: true });
    throw e;
  }
  return target;
}

module.exports = { safeName, freePath, place };
