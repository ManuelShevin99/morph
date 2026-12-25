// Keeps converted files from giving away where someone was, which phone they used, or their name.
// Dates and song details stay. A file without such notes comes through exactly as it would have anyway.
const fs = require('node:fs');
const zlib = require('node:zlib');

/* ---------- Videos and sounds ---------- */
const PLACE = /location|gps|latitude|longitude|coordinates|(^|[._])xyz$/i;
const DEVICE = /^(make|model|manufacturer|serial(_?number)?|firmware|lens(_?model)?|camera.*|device.*)(-[a-z]{3})?$/i;
// Phones keep their own notes under these names. Only the ones about the video itself may stay.
const PHONE = /^com\.(android|samsung|apple\.quicktime)\.(?!(title|displayname|description|comment|keywords)$)/i;
const PERSON = /^(artist|author|owner)(-[a-z]{3})?$/i; // in music that's the band, so there it stays

// Finds the private notes among everything FFmpeg says about a file. -> "name=" for each, which empties it
function hiddenTags(log) {
  const names = [...log.matchAll(/^ +([^\s:=][^:=\r\n]{0,120}?) *: /gm)].map((m) => m[1]);
  const tags = [...new Set(names)].filter((n) => PLACE.test(n) || DEVICE.test(n) || PHONE.test(n) || PERSON.test(n)).slice(0, 200).map((n) => `${n}=`);
  // An iPhone's name for the date gives the iPhone away. If that's the only date, it moves to the usual name.
  const [, day, zone] = /^ +com\.apple\.quicktime\.creationdate *: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:?\d\d)/im.exec(log) || [];
  const date = day && !names.includes('creation_time') ? new Date(day + zone.replace(/(\d\d):?(\d\d)$/, '$1:$2')) : NaN;
  return date > 0 ? [...tags, `creation_time=${date.toISOString()}`] : tags;
}
// Tells FFmpeg to leave them out, whether they belong to the whole file or to one track.
const forget = (tags, music) => tags.filter((t) => !music || !PERSON.test(t.slice(0, -1))).flatMap((t) => ['-metadata', t, ...(t.endsWith('=') ? ['-metadata:s', t] : [])]);

/* ---------- Pictures ---------- */
// When a photo was taken, from the notes its camera wrote. -> "2026:12:20 15:30:12", or nothing
function dateIn(b) {
  const little = b.toString('latin1', 0, 2) === 'II';
  const u16 = (at) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at)), u32 = (at) => (little ? b.readUInt32LE(at) : b.readUInt32BE(at));
  const find = (list, tag) => { for (let i = 0, n = u16(list); i < n; i++) if (u16(list + 2 + i * 12) === tag) return u32(list + 10 + i * 12); return 0; };
  try {
    const main = u32(4), photo = find(main, 0x8769);
    for (const at of [photo && find(photo, 0x9003), find(main, 0x132)]) {
      const text = at ? b.toString('latin1', at, at + 19) : '';
      if (/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(text)) return text;
    }
  } catch { /* damaged notes */ }
  return '';
}
// Notes that say when the photo was taken and nothing else, or that say nothing at all.
function onlyDate(date) {
  const head = Buffer.from('MM\0*\0\0\0\x08', 'latin1');
  if (!date) return Buffer.concat([head, Buffer.alloc(6)]);
  const list = (tag, type, n, value) => { const b = Buffer.alloc(18); b.writeUInt16BE(1); b.writeUInt16BE(tag, 2); b.writeUInt16BE(type, 4); b.writeUInt32BE(n, 6); b.writeUInt32BE(value, 10); return b; };
  return Buffer.concat([head, list(0x8769, 4, 1, 26), list(0x9003, 2, 20, 44), Buffer.from(`${date}\0`, 'latin1')]);
}
// FFmpeg copies a camera's notes into PNG files, and into the PNG inside an icon. They are written over
// where they stand, so nothing in the file moves. A file without them is only read.
async function quietPng(file) {
  const found = await findNotes(file);
  if (!found) return;
  const { at, old } = found, notes = onlyDate(dateIn(old)), fresh = Buffer.alloc(old.length + 8);
  fresh.write('eXIf', 0, 'latin1');
  if (notes.length <= old.length) notes.copy(fresh, 4);
  fresh.writeUInt32BE(zlib.crc32(fresh.subarray(0, old.length + 4)), old.length + 4);
  // An antivirus may be looking at the new file, so a refusal gets a few more tries.
  for (const wait of [100, 300, 800, 0]) {
    try {
      const handle = await fs.promises.open(file, 'r+');
      try { await handle.write(fresh, 0, fresh.length, at + 4); } finally { await handle.close(); }
      return;
    } catch (e) {
      if (!wait || !/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}
async function findNotes(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const read = async (at, size) => { const b = Buffer.alloc(size); const { bytesRead } = await handle.read(b, 0, size, at); return b.subarray(0, bytesRead); };
    const start = await read(0, 22), png = (b) => b.toString('latin1', 1, 4) === 'PNG';
    let at = png(start) ? 0 : start.length === 22 ? start.readUInt32LE(18) : -1;
    if (at < 0 || !png(await read(at, 8))) return null;
    for (at += 8; ;) {
      const head = await read(at, 8);
      if (head.length < 8) return null;
      const size = head.readUInt32BE(0), type = head.toString('latin1', 4, 8);
      if (type === 'IEND') return null;
      if (type === 'eXIf') return { at, old: await read(at + 8, Math.min(size, (await handle.stat()).size - at - 12)) }; // there is only ever one
      at += size + 12;
    }
  } finally { await handle.close(); }
}
// A JPG goes into a PDF as it is, so its notes are blanked first, and anything hidden after the picture is
// left out. A picture built in some unexpected way is used unchanged.
function quietJpg(given) {
  const b = Buffer.from(given);
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 0xff) return given;
    const mark = b[at + 1];
    if (mark === 0xff) { at++; continue; }
    if (mark === 0xd9) return new Uint8Array(b.subarray(0, at + 2));
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd7)) { at += 2; continue; }
    let end = at + 2 + b.readUInt16BE(at + 2);
    if (end > b.length || end < at + 4) return given;
    const color = (mark === 0xe2 && b.toString('latin1', at + 4, at + 15) === 'ICC_PROFILE') || mark === 0xe0 || mark === 0xee;
    if (mark === 0xda) { // the picture itself, up to the next mark
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      if (end + 1 >= b.length) return new Uint8Array(b);
    } else if (mark === 0xfe || (mark >= 0xe0 && mark <= 0xef && !color)) b.fill(0, at + 4, end);
    at = end;
  }
  return new Uint8Array(b); // cut off before its end, but every note was seen
}

module.exports = { hiddenTags, forget, quietPng, quietJpg };
