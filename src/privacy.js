// Finds the private details hidden in a photo or video and makes a copy without them.
// The picture and sound are never decoded or squeezed again, so nothing about them changes. What stays is
// decided by a list of parts a file needs in order to look and sound right; everything else goes.
const fs = require('node:fs');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Found, readExif, plainExif, readXmp, readIptc, day, spot } = require('./details');

const PICTURE_LIMIT = 5e8, NOTES_LIMIT = 2.5e8;
const corrupt = () => new Error('corrupt');
const megabytes = (n) => (n >= 1e5 ? ` (${(n / 1e6).toFixed(1)} MB)` : '');
const blank = (b) => b.every((v) => v === 0);

// Whatever follows the end of a picture is invisible in every viewer, and still travels with the file.
function readTail(tail, found) {
  if (!tail.length || blank(tail)) return;
  if (tail.includes('ftyp')) found.add('extra', `A short video inside the photo${megabytes(tail.length)}`);
  else if (tail.includes(Buffer.from([0xff, 0xd8, 0xff]))) found.add('extra', `A second picture${megabytes(tail.length)}`);
  else found.add('extra', `Data after the end of the picture, which can include parts that were cropped away${megabytes(tail.length)}`);
}

/* ---------- JPG ---------- */
function openJpg(b, found) {
  const starts = (body, text) => body.toString('latin1', 0, text.length) === text;
  const keep = [b.subarray(0, 2)];
  let orientation = 1, at = 2, ended = false;
  while (at + 2 <= b.length) {
    if (b[at] !== 0xff) throw corrupt();
    while (b[at + 1] === 0xff) at++; // padding
    const mark = b[at + 1];
    if (mark === 0xd9) { keep.push(b.subarray(at, at + 2)); at += 2; ended = true; break; }
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd7)) { keep.push(b.subarray(at, at + 2)); at += 2; continue; }
    if (at + 4 > b.length) throw corrupt();
    let end = at + 2 + b.readUInt16BE(at + 2);
    if (end > b.length || end < at + 4) throw corrupt();
    const body = b.subarray(at + 4, end);
    if (mark === 0xda) { // the picture itself, up to the next mark
      for (;;) { end = b.indexOf(0xff, end); if (end < 0 || end + 1 >= b.length) { end = b.length; break; } if (b[end + 1] === 0 || (b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7)) end += 2; else if (b[end + 1] === 0xff) end++; else break; }
      keep.push(b.subarray(at, end));
    } else if (mark === 0xe0 && starts(body, 'JFIF\0') && body.length >= 14) { // without the little picture it may carry
      keep.push(Buffer.from([0xff, 0xe0, 0, 16]), body.subarray(0, 12), Buffer.from([0, 0]));
      if (body[12] && body[13]) found.add('extra', 'A small copy of the picture');
    } else if ((mark === 0xe2 && starts(body, 'ICC_PROFILE\0')) || (mark === 0xee && starts(body, 'Adobe'))) keep.push(b.subarray(at, end)); // colors
    else if (mark === 0xe1 && starts(body, 'Exif\0')) orientation = Math.max(orientation, readExif(body.subarray(6), found));
    else if (mark === 0xe1 && starts(body, 'http://ns.adobe.com/xap/1.0/\0')) readXmp(body.subarray(29), found);
    else if (mark === 0xed) readIptc(body, found);
    else if (mark === 0xeb) found.add('origin', 'A record of how the picture was made and edited');
    else if (mark === 0xfe) found.add(/^(Lavc|CREATOR:)/.test(body.toString('latin1', 0, 8)) ? 'app' : 'words', body.toString('utf8')); // some apps sign here
    else if (mark < 0xe0 || mark > 0xef) keep.push(b.subarray(at, end));
    at = end;
  }
  if (!ended && !keep.some((k) => k[1] === 0xda)) throw corrupt();
  readTail(b.subarray(at), found);
  return (o) => {
    const date = o.date === 'keep' ? found.date : '';
    if (orientation === 1 && !date) return Buffer.concat(keep);
    const exif = Buffer.concat([Buffer.from('Exif\0\0'), plainExif({ orientation, date })]), head = Buffer.from([0xff, 0xe1, 0, 0]);
    head.writeUInt16BE(exif.length + 2, 2);
    return Buffer.concat([keep[0], head, exif, ...keep.slice(1)]);
  };
}

/* ---------- PNG ---------- */
const PNG_NEEDS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'mDCv', 'cLLi', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT']);
const AI_NOTES = /^(parameters|prompt|workflow|invokeai_metadata|sd-metadata|dream|generation_data|negative_prompt)$/i;
function chunk(type, body) {
  const b = Buffer.alloc(body.length + 12);
  b.writeUInt32BE(body.length); b.write(type, 4, 'latin1'); body.copy(b, 8);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + body.length)), 8 + body.length);
  return b;
}
function pngText(type, body) {
  const cut = body.indexOf(0);
  if (cut < 0) return ['', ''];
  const word = body.toString('latin1', 0, cut);
  const open = (z) => { try { return zlib.inflateSync(z, { maxOutputLength: 4e6 }); } catch { return Buffer.from('Packed text'); } };
  if (type === 'tEXt') return [word, body.toString('latin1', cut + 1)];
  if (type === 'zTXt') return [word, open(body.subarray(cut + 2)).toString('latin1')];
  const lang = body.indexOf(0, cut + 3), key = lang < 0 ? -1 : body.indexOf(0, lang + 1);
  if (key < 0) return [word, ''];
  return [word, (body[cut + 1] ? open(body.subarray(key + 1)) : body.subarray(key + 1)).toString('utf8')];
}
function openPng(b, found) {
  const keep = [b.subarray(0, 8)];
  let orientation = 1, at = 8, ended = false;
  while (at + 12 <= b.length && !ended) {
    const end = at + 12 + b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8);
    if (end > b.length) throw corrupt();
    const body = b.subarray(at + 8, end - 4);
    if (PNG_NEEDS.has(type)) keep.push(b.subarray(at, end));
    else if (type === 'eXIf') orientation = readExif(body, found);
    else if (type === 'tIME') { if (body.length >= 7) found.when(`${body.readUInt16BE(0)}-${[body[2], body[3]].map((n) => String(n).padStart(2, '0')).join('-')}T${[body[4], body[5]].map((n) => String(n).padStart(2, '0')).join(':')}`); } else if (/^(tEXt|zTXt|iTXt)$/.test(type)) {
      const [word, text] = pngText(type, body);
      if (word === 'XML:com.adobe.xmp') readXmp(Buffer.from(text), found);
      else if (/^Raw profile type/i.test(word)) found.add('other', 'Notes from an editing app');
      else found.add(AI_NOTES.test(word) ? 'prompt' : /^(author|artist|copyright)$/i.test(word) ? 'person' : /^(software|creator tool)$/i.test(word) ? 'app' : /creat|time|date/i.test(word) && day(text) ? 'when' : 'words', /creat|time|date/i.test(word) && day(text) ? day(text) : text || word);
    } else if (type === 'caBX') found.add('origin', 'A record of how the picture was made and edited');
    else found.add('other', 'Notes from an app');
    at = end;
    ended = type === 'IEND';
  }
  if (!ended) throw corrupt();
  readTail(b.subarray(at), found);
  return (o) => {
    const date = o.date === 'keep' ? found.date : '';
    return Buffer.concat(orientation === 1 && !date ? keep : [keep[0], keep[1], chunk('eXIf', plainExif({ orientation, date })), ...keep.slice(2)]);
  };
}

/* ---------- WEBP ---------- */
const WEBP_NEEDS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ANIM', 'ANMF', 'ALPH', 'ICCP']);
function openWebp(b, found) {
  const keep = [], stop = Math.min(b.length, 8 + b.readUInt32LE(4));
  let orientation = 1, large = null, at = 12;
  while (at + 8 <= stop) {
    const type = b.toString('latin1', at, at + 4), end = at + 8 + b.readUInt32LE(at + 4), next = end + (end & 1);
    if (end > stop) throw corrupt();
    const body = b.subarray(at + 8, end);
    if (type === 'VP8X') { large = Buffer.from(b.subarray(at, next)); keep.push(large); } else if (WEBP_NEEDS.has(type)) keep.push(b.subarray(at, Math.min(next, b.length)));
    else if (type === 'EXIF') orientation = readExif(body.toString('latin1', 0, 4) === 'Exif' ? body.subarray(6) : body, found);
    else if (type === 'XMP ') readXmp(body, found);
    else if (type === 'C2PA') found.add('origin', 'A record of how the picture was made and edited');
    else found.add('other', 'Notes from an app');
    at = next;
  }
  if (!keep.length) throw corrupt();
  readTail(b.subarray(Math.min(b.length, stop)), found);
  return (o) => {
    const date = o.date === 'keep' ? found.date : '', parts = [...keep];
    if (large) large[8] &= ~0x0c; // "has EXIF" and "has XMP"
    if (large && (orientation !== 1 || date)) {
      const exif = plainExif({ orientation, date }), head = Buffer.from('EXIF\0\0\0\0', 'latin1');
      head.writeUInt32LE(exif.length, 4);
      large[8] |= 0x08;
      parts.push(head, exif, Buffer.alloc(exif.length & 1));
    }
    const out = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), ...parts]);
    out.writeUInt32LE(out.length - 8, 4);
    return out;
  };
}

/* ---------- MP4, MOV, HEIC and AVIF: boxes inside boxes ---------- */
// These files are full of notes on where in the file things are, so nothing in them may move. Private
// parts are overwritten with zeros where they stand, and their boxes renamed to "free", meaning unused.
function boxes(b, from, to) {
  const list = [];
  for (let at = from; at + 8 <= to;) {
    let size = b.readUInt32BE(at), head = 8;
    if (size === 0 && blank(b.subarray(at, to))) break; // some lists end in zeros
    if (size === 1 && at + 16 <= to) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; } else if (size === 0) size = to - at;
    if (size < head || at + size > to) throw corrupt();
    list.push({ type: b.toString('latin1', at + 4, at + 8), at, body: at + head, end: at + size });
    at += size;
  }
  return list;
}
const FILE_NEEDS = new Set(['ftyp', 'styp', 'moov', 'moof', 'mfra', 'mdat', 'sidx', 'ssix', 'free', 'skip', 'wide', 'pdin']);
const MOVIE_NEEDS = new Set(['mvhd', 'trak', 'mvex', 'iods', 'free', 'skip', 'wide']);
const TRACK_NEEDS = new Set(['tkhd', 'tapt', 'clip', 'matt', 'edts', 'tref', 'trgr', 'load', 'imap', 'mdia', 'free', 'skip', 'wide']);
const MEDIA_NEEDS = new Set(['mdhd', 'hdlr', 'elng', 'minf', 'free', 'skip', 'wide']);
const NOTES = { '\xa9mak': 'device', '\xa9mod': 'device', '\xa9swr': 'app', '\xa9too': 'app', '\xa9nam': 'words', '\xa9cmt': 'words', '\xa9des': 'words', desc: 'words', titl: 'words', dscp: 'words', '\xa9inf': 'words', '\xa9ART': 'person', '\xa9aut': 'person', '\xa9cpy': 'person', cprt: 'person', auth: 'person', perf: 'person' };
const KEYS = [[/location\.iso6709$/i, 'place'], [/location/i, 'place'], [/creationdate$/i, 'when'], [/(make|model|manufacturer|lens)/i, 'device'], [/serial/i, 'serial'], [/software$|encoder$/i, 'app'], [/(author|artist|copyright|\.user)/i, 'person'], [/(title|comment|description|displayname|keywords)$/i, 'words']];

function readNote(id, text, found) {
  if (id === 'place') {
    const m = /^\s*([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(text); // "+06.9271+079.8612/"
    found.add('place', (m && spot(+m[1], +m[2])) || (/[a-z]/i.test(text) ? text : 'Location notes'));
  } else if (id === 'when') found.when(text); else found.add(id, text);
}
// Lists of notes come in three styles: QuickTime's, Apple's newer one with named keys, and the phone makers' own.
function readNotes(b, box, found) {
  const before = found.count;
  let odd = 0;
  const value = (from, to) => { const d = boxes(b, from, to).find((x) => x.type === 'data'); return d && d.end - d.body > 8 ? b.toString('utf8', d.body + 8, d.end) : ''; };
  try {
    if (box.type === 'meta') {
      const inside = boxes(b, b.toString('latin1', box.body + 4, box.body + 8) === 'hdlr' ? box.body : box.body + 4, box.end);
      const keys = inside.find((x) => x.type === 'keys'), list = inside.find((x) => x.type === 'ilst'), names = [];
      if (keys) for (let at = keys.body + 8; at + 8 <= keys.end;) { const size = b.readUInt32BE(at); if (size < 8 || at + size > keys.end) break; names.push(b.toString('utf8', at + 8, at + size)); at += size; }
      if (list) for (const note of boxes(b, list.body, list.end)) {
        const name = keys ? names[b.readUInt32BE(note.at + 4) - 1] || '' : '', id = keys ? (KEYS.find(([like]) => like.test(name)) || [])[1] : note.type === '\xa9day' ? 'when' : NOTES[note.type];
        if (id) readNote(id, value(note.body, note.end), found); else odd++;
      }
    } else {
      for (const note of boxes(b, box.body, box.end)) {
        const { type } = note;
        if (type === 'meta') readNotes(b, note, found);
        else if (type === '\xa9xyz') readNote('place', b.toString('utf8', note.body + 4, note.end), found);
        else if (type === 'loci' && note.end - note.body > 16) {
          const at = b.indexOf(0, note.body + 6) + 2; // after the place's name and its role
          if (at > 1 && at + 8 <= note.end) found.add('place', spot(b.readInt32BE(at + 4) / 65536, b.readInt32BE(at) / 65536) || 'Location notes');
        } else if (type === '\xa9day') readNote('when', b.toString('utf8', note.body + 4, note.end), found);
        else if (NOTES[type]) readNote(NOTES[type], type[0] === '\xa9' ? b.toString('utf8', note.body + 4, note.end) : b.toString('utf8', note.body + 6, note.end), found);
        else if (!/^(free|skip|name|hnti|hinf)$/.test(type)) odd++;
      }
    }
  } catch { odd++; } // notes nobody can read are still removed
  if (odd && found.count === before) found.add('other', 'Notes from the camera or an app');
}

// Where a track keeps its samples in the file.
function samples(b, table) {
  const parts = new Map(boxes(b, table.body, table.end).map((x) => [x.type, x]));
  const sizes = parts.get('stsz'), groups = parts.get('stsc'), places = parts.get('stco') || parts.get('co64');
  if (!sizes || !groups || !places) throw corrupt();
  const wide = places.type === 'co64', same = b.readUInt32BE(sizes.body + 4), count = b.readUInt32BE(sizes.body + 8), chunks = b.readUInt32BE(places.body + 4), rows = b.readUInt32BE(groups.body + 4);
  if (places.body + 8 + chunks * (wide ? 8 : 4) > places.end || groups.body + 8 + rows * 12 > groups.end || (!same && sizes.body + 12 + count * 4 > sizes.end)) throw corrupt();
  const out = [];
  for (let c = 0, row = 0, n = 0; c < chunks && n < count; c++) {
    while (row + 1 < rows && b.readUInt32BE(groups.body + 8 + (row + 1) * 12) <= c + 1) row++;
    const at = wide ? Number(b.readBigUInt64BE(places.body + 8 + c * 8)) : b.readUInt32BE(places.body + 8 + c * 4);
    let size = 0;
    for (let i = b.readUInt32BE(groups.body + 12 + row * 12); i > 0 && n < count; i--, n++) size += same || b.readUInt32BE(sizes.body + 12 + n * 4);
    if (size) out.push({ at, size });
  }
  return out;
}

// Works out which bytes to overwrite. -> { patches: [{ at, size | data, date }], end }
// "date" marks the ones left alone when the date is to be kept.
async function openBoxes(handle, length, kind, found) {
  const patches = [], picture = kind === 'heic' || kind === 'avif';
  const read = async (at, size) => { const b = Buffer.alloc(size); const { bytesRead } = await handle.read(b, 0, size, at); return b.subarray(0, bytesRead); };
  const wipe = (at, size, date) => { if (size > 0) patches.push({ at, size, date }); };
  const drop = (box, base = 0) => { patches.push({ at: base + box.at + 4, data: Buffer.from('free') }); wipe(base + box.body, box.end - box.body); };

  const top = [];
  let end = 0;
  while (end + 8 <= length) {
    const h = await read(end, 16), type = h.toString('latin1', 4, 8);
    let size = h.readUInt32BE(0), head = 8;
    if (size === 1 && h.length === 16) { size = Number(h.readBigUInt64BE(8)); head = 16; } else if (size === 0) size = length - end;
    if (!/^[\x20-\x7e\xa9]{4}$/.test(type) || size < head) break;
    if (end + size > length) { if (type !== 'mdat') break; size = length - end; } // a recording that was cut off
    top.push({ type, at: end, body: end + head, end: end + size });
    end += size;
  }
  if (end < length) readTail(await read(end, Math.min(length - end, 4e6)), found);

  for (const box of top) {
    if (FILE_NEEDS.has(box.type) || (picture && box.type === 'meta')) continue;
    if (box.type === 'mpvd') found.add('extra', `A short video inside the photo${megabytes(box.end - box.at)}`);
    else {
      const start = await read(box.body, Math.min(box.end - box.body, 4096));
      if (start.includes('<x:xmpmeta') || start.includes('<?xpacket')) readXmp(await read(box.body, Math.min(box.end - box.body, 4e6)), found);
      else if (start.includes('c2pa') || start.includes('jumb')) found.add('origin', 'A record of how it was made and edited');
      else if (!blank(start)) found.add('other', 'Notes from the camera or an app');
    }
    drop(box);
  }
  // Unused parts can still hold what an app meant to erase.
  for (const box of top) if (/^(free|skip|wide)$/.test(box.type)) wipe(box.body, box.end - box.body);

  const load = async (box) => { if (box.end - box.at > NOTES_LIMIT) throw corrupt(); return read(box.at, box.end - box.at); };
  const pieces = top.some((x) => x.type === 'moof');
  for (const box of top) {
    if (box.type === 'moov') await openMovie(await load(box), box, { read, wipe, drop, patches, found, pieces });
    if (box.type === 'meta' && picture) await openItems(await load(box), box, { read, patches, found });
  }
  while (top.length && !FILE_NEEDS.has(top.at(-1).type) && !(picture && top.at(-1).type === 'meta')) end = top.pop().at; // nothing after this is needed
  if (!top.some((x) => x.type === (picture ? 'meta' : 'moov'))) throw corrupt();
  return { patches, end };
}

async function openMovie(b, { at: base, body }, { read, wipe, drop, patches, found, pieces }) {
  const inside = boxes(b, body - base, b.length);
  if (inside.some((x) => x.type === 'cmov')) throw corrupt(); // packed the way 1990s QuickTime did
  const sweep = (list, needs) => { for (const x of list) if (!needs.has(x.type)) { if (x.type === 'udta' || x.type === 'meta') readNotes(b, x, found); else if (!blank(b.subarray(x.body, x.end))) found.add('other', 'Notes from the camera or an app'); drop(x, base); } else if (/^(free|skip|wide)$/.test(x.type)) wipe(base + x.body, x.end - x.body); };
  // Made and changed: seconds since 1904, right after the version. Zero means "not known".
  const clock = (x) => {
    const wide = b[x.body] === 1, made = wide ? Number(b.readBigUInt64BE(x.body + 4)) : b.readUInt32BE(x.body + 4), changed = wide ? Number(b.readBigUInt64BE(x.body + 12)) : b.readUInt32BE(x.body + 8);
    const unix = ((made || changed) - 2082844800) * 1000;
    if (made || changed) found.add('when', unix > 0 && unix < 4e12 ? `${day(new Date(unix).toISOString())} UTC` : 'Recording time');
    wipe(base + x.body + 4, wide ? 16 : 8, true);
    // The date may only be in the notes that go. Then the movie's own clock takes it over, if it stays.
    if (x.type === 'mvhd' && !made && !wide && found.moment > 0 && found.moment < 2.2e12) { const data = Buffer.alloc(4); data.writeUInt32BE(Math.floor(found.moment / 1000) + 2082844800); patches.push({ at: base + x.body + 4, data, only: 'keep' }); }
  };
  sweep(inside, MOVIE_NEEDS);
  for (const x of inside) if (x.type === 'mvhd') clock(x);
  for (const track of inside.filter((x) => x.type === 'trak')) {
    const parts = boxes(b, track.body, track.end), media = parts.find((x) => x.type === 'mdia');
    if (!media) throw corrupt();
    const inner = boxes(b, media.body, media.end), info = inner.find((x) => x.type === 'minf'), handler = inner.find((x) => x.type === 'hdlr');
    if (!info || !handler) throw corrupt();
    const deeper = boxes(b, info.body, info.end), table = deeper.find((x) => x.type === 'stbl');
    const list = table && boxes(b, table.body, table.end).find((x) => x.type === 'stsd');
    const role = b.toString('latin1', handler.body + 8, handler.body + 12), format = list && list.end - list.body >= 16 ? b.toString('latin1', list.body + 12, list.body + 16) : '';
    sweep(parts, TRACK_NEEDS); sweep(inner, MEDIA_NEEDS);
    for (const x of [...parts, ...inner]) if (x.type === 'tkhd' || x.type === 'mdhd') clock(x);

    // Action cameras and drones record their position, second by second, as a track of its own.
    let secret = /^(meta|camm)$/.test(role) || /^(gpmd|camm|mebx|mett|metx|rtmd|djmd|dbgi)$/.test(format), places = null;
    if (!secret && /^(sbtl|text|subt)$/.test(role) && table && !pieces) { // some drones hide it in the subtitles
      places = samples(b, table);
      const start = Buffer.concat(await Promise.all(places.slice(0, 3).map((p) => read(p.at, Math.min(p.size, 4096)))));
      secret = /\bGPS\b|\[?latitude|\blongitude|\bF\/[\d.]+, SS /i.test(start.toString('utf8'));
    }
    if (secret) {
      if (pieces) throw corrupt(); // its samples are spread out in ways that aren't followed here
      places ||= table ? samples(b, table) : [];
      const start = Buffer.concat(await Promise.all(places.slice(0, 40).map((p) => read(p.at, Math.min(p.size, 65536)))));
      if (/GPS[59U]|latitude|\bGPS\b/i.test(start.toString('latin1'))) found.add('place', 'The route, recorded along with the video');
      else found.add('other', 'Sensor data recorded along with the video');
      for (const p of places) wipe(p.at, p.size);
      drop(track, base);
      continue;
    }
    if (format === 'tmcd' && table && !pieces) { // many cameras count from the time of day
      places = samples(b, table);
      const start = places.length ? await read(places[0].at, Math.min(4, places[0].size)) : Buffer.alloc(0);
      if (!blank(start)) found.add('when', 'Timecode');
      for (const p of places) wipe(p.at, p.size, true);
    }
    // Camera makers sign the tracks: "GoPro AVC", "DJI.AVC".
    for (const x of [handler, ...deeper.filter((d) => d.type === 'hdlr')]) wipe(base + x.body + 24, x.end - x.body - 24);
    if (role === 'vide' && list && list.end - list.body >= 8 + 82) wipe(base + list.body + 8 + 50, 32);
  }
}

// HEIC and AVIF keep their notes as numbered items, next to the picture's own.
async function openItems(b, { at: base, body }, { read, patches, found }) {
  const inside = boxes(b, body - base + 4, b.length), get = (type) => inside.find((x) => x.type === type);
  const names = get('iinf'), where = get('iloc'), near = get('idat');
  if (!names || !where) throw corrupt();
  const items = new Map();
  for (const x of boxes(b, names.body + (b[names.body] ? 8 : 6), names.end)) {
    if (x.type !== 'infe' || b[x.body] < 2) continue;
    const wide = b[x.body] > 2, at = x.body + 4, type = b.toString('latin1', at + (wide ? 6 : 4), at + (wide ? 10 : 8));
    items.set(wide ? b.readUInt32BE(at) : b.readUInt16BE(at), type);
  }
  const version = b[where.body];
  let at = where.body + 4;
  const take = (n) => { if (!n) return 0; if (at + n > where.end || !(n === 2 || n === 4 || n === 8)) throw corrupt(); const v = n === 8 ? Number(b.readBigUInt64BE(at)) : b.readUIntBE(at, n); at += n; return v; };
  const sizes = take(2), [far, long, start, index] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version ? sizes & 15 : 0];
  for (let left = take(version < 2 ? 2 : 4); left > 0; left--) {
    const type = items.get(take(version < 2 ? 2 : 4)), way = version ? take(2) & 15 : 0;
    take(2);
    const from = take(start), parts = [];
    for (let n = take(2); n > 0; n--) { take(index); const offset = take(far), size = take(long); parts.push({ at: from + offset + (way === 1 && near ? base + near.body : 0), size }); }
    if (type !== 'Exif' && type !== 'mime') continue;
    if (way > 1 || (way === 1 && !near)) throw corrupt();
    const all = parts.reduce((sum, p) => sum + p.size, 0);
    if (all > NOTES_LIMIT) throw corrupt();
    const old = Buffer.concat(await Promise.all(parts.map((p) => read(p.at, p.size))));
    let fresh = Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>'), dated = null;
    if (type === 'Exif') {
      if (old.length > 4) readExif(old.subarray(4 + old.readUInt32BE(0)), found);
      // The picture says which way up it goes by itself, so only the date can matter here.
      const plain = (date) => Buffer.concat([Buffer.alloc(4), plainExif({ date })]);
      fresh = plain('');
      if (found.date) dated = plain(found.date);
    } else if (!/<x:xmpmeta[^>]*\/>\s*$/.test(old.toString('utf8')) && !blank(old)) readXmp(old, found);
    const put = (data, only) => {
      const whole = Buffer.alloc(all, type === 'mime' ? ' ' : 0);
      if (data.length <= all) data.copy(whole);
      let used = 0;
      for (const p of parts) { patches.push({ at: p.at, data: whole.subarray(used, used + p.size), only }); used += p.size; }
    };
    put(fresh); if (dated && dated.length <= all) put(dated, 'keep');
  }
}

/* ---------- Doorways ---------- */
const PICTURES = { jpg: openJpg, png: openPng, webp: openWebp };

async function open(file, kind) {
  const found = new Found(), { size } = await fs.promises.stat(file);
  if (PICTURES[kind]) {
    if (size > PICTURE_LIMIT) throw corrupt();
    return { found, make: PICTURES[kind](await fs.promises.readFile(file), found) };
  }
  const handle = await fs.promises.open(file, 'r');
  try { return { found, plan: await openBoxes(handle, size, kind, found) }; } finally { await handle.close(); }
}

// -> [{ id, name, value }]
const inspect = async (file, kind) => (await open(file, kind)).found.list();

// Makes the clean copy, then reads it again: it must really have nothing left to say.
async function clean(file, kind, out, options, { signal, onPercent = () => {} } = {}) {
  const { make, plan } = await open(file, kind);
  if (make) await fs.promises.writeFile(out, make(options));
  else {
    await copy(file, out, signal, (p) => onPercent(p * 0.8));
    const handle = await fs.promises.open(out, 'r+');
    try {
      const zeros = Buffer.alloc(1 << 20);
      for (const p of plan.patches) {
        if (signal) signal.throwIfAborted();
        if ((p.date && options.date === 'keep') || (p.only && p.only !== options.date)) continue;
        if (p.data) await handle.write(p.data, 0, p.data.length, p.at);
        else for (let done = 0; done < p.size && p.at + done < plan.end;) { const n = Math.min(zeros.length, p.size - done, plan.end - p.at - done); await handle.write(zeros, 0, n, p.at + done); done += n; }
      }
      await handle.truncate(plan.end);
    } finally { await handle.close(); }
  }
  onPercent(90);
  return (await inspect(out, kind)).filter((d) => !(d.id === 'when' && options.date === 'keep'));
}
// Many disks can copy a large file instantly. Otherwise it's copied piece by piece, so it can be stopped.
async function copy(file, out, signal, onPercent) {
  try { await fs.promises.copyFile(file, out, fs.constants.COPYFILE_FICLONE_FORCE); await fs.promises.chmod(out, 0o600); return; } catch { /* not this disk */ }
  const { size } = await fs.promises.stat(file);
  let done = 0;
  const source = fs.createReadStream(file, { highWaterMark: 1 << 20 });
  source.on('data', (d) => { done += d.length; onPercent((done / size) * 100); });
  await pipeline(source, fs.createWriteStream(out), { signal });
}

module.exports = { inspect, clean };
