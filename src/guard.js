// The safety check, shared in spirit with Glide. No file is opened by a converter until:
// 1. its own bytes show it really is the kind of media its name claims,
// 2. on Windows, Microsoft Defender finds no threat in it. (macOS offers apps no scanner to ask.)
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Extension -> what the contents must look like.
const KINDS = {
  '.mp4': 'mp4', '.m4v': 'mp4', '.mov': 'mp4', '.m4a': 'mp4', '.mkv': 'mkv', '.webm': 'mkv', '.avi': 'avi',
  '.mp3': 'mpa', '.aac': 'mpa', '.wav': 'wav', '.flac': 'flac',
  '.jpg': 'jpg', '.jpeg': 'jpg', '.jfif': 'jpg', '.png': 'png', '.gif': 'gif', '.webp': 'webp', '.heic': 'heic', '.heif': 'heic',
  '.avif': 'avif', '.tif': 'tiff', '.tiff': 'tiff', '.bmp': 'bmp', '.ico': 'ico', '.psd': 'psd', '.svg': 'svg',
  '.3gp': 'mp4', '.3g2': 'mp4', '.wmv': 'asf', '.asf': 'asf', '.wma': 'asf', '.flv': 'flv', '.mpg': 'mpg', '.mpeg': 'mpg', '.vob': 'mpg',
  '.ogg': 'ogg', '.oga': 'ogg', '.opus': 'ogg',
  '.pdf': 'pdf',
};
// Pictures are often saved under the wrong picture extension. That's harmless, so it's allowed.
const PICTURES = new Set(['jpg', 'png', 'gif', 'webp', 'heic', 'avif', 'tiff', 'bmp']);

const BLOCKED = 'Blocked. Your antivirus found a threat in this file.';
const FAKE = 'Blocked. This file isn’t what its name says it is.';
const UNSURE = 'The safety scan couldn’t finish. Remove the file and add it again.';

function sniff(b) {
  const text = (from, to) => b.toString('latin1', from, to);
  if (b.length < 12) return null;
  if (text(4, 8) === 'ftyp') {
    const brand = text(8, 12);
    if (/^(heic|heix|heim|heis|mif1)$/.test(brand)) return 'heic';
    return /^(avif|avis)$/.test(brand) ? 'avif' : 'mp4';
  }
  if (/^(moov|mdat|wide|free|skip)$/.test(text(4, 8))) return 'mp4';
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'mkv';
  if (text(0, 4) === 'fLaC') return 'flac';
  if (/^(RIFF|RF64)$/.test(text(0, 4))) return { 'WAVE': 'wav', 'AVI ': 'avi', 'WEBP': 'webp' }[text(8, 12)] || null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (text(0, 4) === 'GIF8') return 'gif';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 3) === 'FLV') return 'flv';
  if (text(0, 4) === '8BPS') return 'psd';
  if (/^(II\*\0|MM\0\*)$/.test(text(0, 4))) return 'tiff';
  if (text(0, 2) === 'BM' && b.readUInt32LE(6) === 0) return 'bmp';
  if (b.readUInt32BE(0) === 0x00000100 && b.readUInt16LE(4) > 0) return 'ico';
  if (b.readUInt32BE(0) === 0x3026b275) return 'asf';
  if (b.readUInt32BE(0) === 0x1ba || b.readUInt32BE(0) === 0x1b3) return 'mpg';
  // Only an <svg> tag may come first (after notes and declarations), so a web page can't pass as a picture.
  if (/^\uFEFF?\s*(<\?[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE\s+svg[^>[]*(\[[^\]]*\]\s*)?>\s*)*<svg[\s>]/i.test(b.toString('utf8'))) return 'svg';
  if (text(0, 1024).includes('%PDF-')) return 'pdf';
  if (text(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mpa';
  return null;
}

async function kindOf(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(16384), 0, 16384, 0);
    return sniff(buffer.subarray(0, bytesRead));
  } finally { await handle.close(); }
}

function kindFits(file, kind) {
  const want = KINDS[path.extname(file).toLowerCase()];
  return Boolean(want && kind) && (kind === want || (PICTURES.has(want) && PICTURES.has(kind)));
}

class Guard {
  constructor({ platform = process.platform, tool } = {}) {
    this.tool = tool || path.join(process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe');
    this.possible = platform === 'win32';
    this.probing = null;
  }

  // Exit code 0 means no threats; anything else is a threat or a failed scan.
  exec(target, signal) {
    return new Promise((resolve) => {
      execFile(this.tool, ['-Scan', '-ScanType', '3', '-File', target, '-DisableRemediation'], { windowsHide: true, timeout: 600000, maxBuffer: 1e7, signal },
        (err, out, errOut) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: `${out}${errOut}` }));
    });
  }

  // With another antivirus installed, Defender may be off. Try it on a harmless file first.
  scanner() {
    if (!this.possible || !fs.existsSync(this.tool)) return Promise.resolve('');
    this.probing ||= (async () => {
      const probe = path.join(os.tmpdir(), `morph-check-${process.pid}-${Date.now()}.txt`);
      try {
        await fs.promises.writeFile(probe, 'MorphKit safety check');
        if ((await this.exec(probe)).code === 0) return 'Microsoft Defender';
      } catch { /* treated as off */ } finally { fs.promises.rm(probe, { force: true }).catch(() => {}); }
      this.probing = null; // it may only be busy, so ask again next time
      return '';
    })();
    return this.probing;
  }

  // -> { ok, scanned, kind } or { ok: false, blocked, error }
  async check(file, signal) {
    const bad = (error, blocked) => ({ ok: false, error, blocked });
    try {
      const kind = await kindOf(file);
      if (!kindFits(file, kind)) return bad(FAKE, true);
      if (!(await this.scanner())) return { ok: true, scanned: false, kind };
      const { code, out } = await this.exec(file, signal);
      // A file that has vanished was taken away by the antivirus watching in the background.
      if (!fs.existsSync(file)) return bad(BLOCKED, true);
      if (code === 0) return { ok: true, scanned: true, kind };
      return code < 0 || /0x[0-9a-f]{8}/i.test(out) ? bad(UNSURE, false) : bad(BLOCKED, true);
    } catch (e) {
      return e.code === 'ENOENT' ? bad('This file has been moved or deleted.', false) : bad(UNSURE, false);
    }
  }
}

module.exports = { Guard, KINDS, BLOCKED, FAKE, UNSURE, sniff, kindOf, kindFits };
