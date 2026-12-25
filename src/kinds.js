// Recognises files by their contents. Names can be wrong, and FFmpeg has to be told what it's opening.
const fs = require('node:fs');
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
// Pictures are often saved under the wrong picture extension. They convert just as well.
const PICTURES = new Set(['jpg', 'png', 'gif', 'webp', 'heic', 'avif', 'tiff', 'bmp']);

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

module.exports = { KINDS, sniff, kindOf, kindFits };
