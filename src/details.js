// Reads what the hidden notes in a photo or video say about people: where, when, with what, and by whom.
// Everything here comes from files made elsewhere, so every length and position is checked before use.

const HIDDEN = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
const tidy = (text) => { const t = String(text).replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(); return t.length > 160 ? `${t.slice(0, 159)}…` : t; };

// What each kind of detail is called, in the order people care about.
const NAMES = {
  place: 'Place', when: 'Date and time', device: 'Camera or phone', serial: 'Serial number', person: 'People', app: 'App used',
  prompt: 'AI prompt', words: 'Title and notes', origin: 'Content Credentials', extra: 'Hidden extras', other: 'Other notes', name: 'File name',
};

// Collects details, so the same fact written in three places is shown once.
class Found {
  constructor() { this.all = new Map(); this.count = 0; this.date = ''; }
  add(id, value) {
    const text = tidy(value);
    if (!text) return;
    this.count++; // repeats too, so a note is only called unreadable when nothing in it was understood
    const seen = this.all.get(id) || this.all.set(id, []).get(id);
    if (!seen.some((s) => s.toLowerCase() === text.toLowerCase())) seen.push(text);
  }
  // Also remembers the first full date, for copies that keep it.
  when(text) {
    this.add('when', day(text));
    const m = /^\s*(\d{4})[:-](\d\d)[:-](\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/.exec(text);
    if (m && day(text) && !this.date) { this.date = `${m[1]}:${m[2]}:${m[3]} ${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`; this.moment = Date.parse(text); }
  }
  list() { return Object.keys(NAMES).filter((id) => this.all.has(id)).map((id) => ({ id, name: NAMES[id], value: this.all.get(id).slice(0, 4).join(' · ') })); }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026:12:20 15:30:12" and "2026-12-20T15:30:12+0530" -> "20 Dec 2026, 15:30"
function day(text) {
  const m = /^\s*(\d{4})[:-](\d\d)[:-](\d\d)(?:[T ](\d\d):(\d\d))?/.exec(text);
  if (!m || !+m[1] || !MONTHS[m[2] - 1]) return '';
  return `${+m[3]} ${MONTHS[m[2] - 1]} ${m[1]}${m[4] ? `, ${m[4]}:${m[5]}` : ''}`;
}
const spot = (lat, lon) => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : '');

/* ---------- EXIF: written by cameras and phones ---------- */
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
// Adds what it finds. -> which way up the picture goes, from 1 to 8
function readExif(b, found) {
  if (!b || b.length < 14) return 1;
  const order = b.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return 1;
  const little = order === 'II';
  const u16 = (at) => (at + 2 <= b.length ? (little ? b.readUInt16LE(at) : b.readUInt16BE(at)) : 0);
  const u32 = (at) => (at + 4 <= b.length ? (little ? b.readUInt32LE(at) : b.readUInt32BE(at)) : 0);
  const table = (at) => {
    const tags = new Map();
    if (!at || at + 2 > b.length) return tags;
    const count = u16(at);
    for (let i = 0; i < count; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > b.length) break;
      const type = u16(e + 2), n = u32(e + 4), bytes = (SIZES[type] || 0) * n;
      const where = bytes > 4 ? u32(e + 8) : e + 8;
      if (bytes && where + bytes <= b.length) tags.set(u16(e), { type, n, at: where, bytes });
    }
    return tags;
  };
  const text = (t) => (t ? b.toString('utf8', t.at, t.at + t.bytes).split('\0')[0] : '');
  const wide = (t) => (t ? b.toString('utf16le', t.at, t.at + (t.bytes & ~1)) : ''); // Windows writes its own tags this way
  const number = (t) => (t ? (t.type === 3 ? u16(t.at) : u32(t.at)) : 0);
  const parts = (t) => (t && t.type === 5 ? Array.from({ length: Math.min(3, t.n) }, (_, i) => u32(t.at + i * 8) / (u32(t.at + i * 8 + 4) || NaN)) : []);

  const main = table(u32(4)), photo = table(number(main.get(0x8769))), gps = table(number(main.get(0x8825)));
  const turn = number(main.get(0x112));

  const degrees = (t, side) => { const [d, m = 0, s = 0] = parts(t); return (d + (m || 0) / 60 + (s || 0) / 3600) * (/^[SW]/i.test(text(side)) ? -1 : 1); };
  const place = spot(degrees(gps.get(2), gps.get(1)), degrees(gps.get(4), gps.get(3)));
  if (place) found.add('place', place);
  else if (gps.has(2) || gps.has(4) || gps.has(27) || gps.has(28)) found.add('place', 'Location notes');

  const taken = [photo.get(0x9003), photo.get(0x9004), main.get(0x132)].map(text).find((t) => day(t));
  if (taken) found.when(taken);
  const maker = tidy(text(main.get(0x10f))), model = tidy(text(main.get(0x110)));
  found.add('device', model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`);
  found.add('device', text(photo.get(0xa434)));
  for (const tag of [0xa431, 0xa435]) found.add('serial', text(photo.get(tag)));
  for (const tag of [0x13b, 0x8298]) found.add('person', text(main.get(tag)));
  found.add('person', text(photo.get(0xa430)));
  found.add('person', wide(main.get(0x9c9d)));
  found.add('app', text(main.get(0x131)));
  found.add('app', text(main.get(0x13c)));
  found.add('words', text(main.get(0x10e)));
  for (const tag of [0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f]) found.add('words', wide(main.get(tag)));
  const note = photo.get(0x9286);
  if (note && note.bytes > 8) {
    const code = b.toString('latin1', note.at, note.at + 8), body = b.subarray(note.at + 8, note.at + note.bytes);
    found.add('words', code.startsWith('UNICODE') ? (little ? body : Buffer.from(body.subarray(0, body.length & ~1)).swap16()).toString('utf16le') : body.toString('utf8'));
  }
  if (photo.has(0x927c)) found.add('other', 'The camera maker’s own notes');
  if (photo.has(0x829a) || photo.has(0x829d) || photo.has(0x920a)) found.add('other', 'Camera settings');
  if (table(u32(u32(4) + 2 + u16(u32(4)) * 12)).has(0x201)) // the second table describes the little picture
    found.add('extra', 'A small copy of the picture, which may be from before it was edited');
  return turn >= 1 && turn <= 8 ? turn : 1;
}
// The only notes a cleaned picture needs: which way up it goes, and its date if that was asked for.
function plainExif({ orientation = 1, date = '' }) {
  const entry = (tag, type, n, value) => { const e = Buffer.alloc(12); e.writeUInt16BE(tag); e.writeUInt16BE(type, 2); e.writeUInt32BE(n, 4); if (type === 3) e.writeUInt16BE(value, 8); else e.writeUInt32BE(value, 8); return e; };
  const count = (n) => Buffer.from([0, n]), end = Buffer.alloc(4);
  const head = Buffer.from('MM\0*\0\0\0\x08', 'latin1');
  if (!/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(date)) return Buffer.concat([head, count(1), entry(0x112, 3, 1, orientation), end]);
  return Buffer.concat([head, count(2), entry(0x112, 3, 1, orientation), entry(0x8769, 4, 1, 38), end, count(1), entry(0x9003, 2, 20, 56), end, Buffer.from(`${date}\0`, 'latin1')]);
}

/* ---------- XMP: written by editing apps ---------- */
function readXmp(b, found) {
  const text = b.toString('utf8');
  const before = found.count;
  const plain = (t) => t.replace(/<[^>]*>/g, ' ').replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' })[n]);
  const get = (name) => {
    const at = text.indexOf(`${name}="`);
    if (at >= 0) { const from = at + name.length + 2, to = text.indexOf('"', from); return to < 0 ? '' : plain(text.slice(from, Math.min(to, from + 2000))); }
    const open = text.indexOf(`<${name}>`), close = open < 0 ? -1 : text.indexOf(`</${name}>`, open);
    return close < 0 ? '' : plain(text.slice(open + name.length + 2, Math.min(close, open + 4000)));
  };
  // "6,55.626N" is degrees and minutes.
  const degrees = (t) => { const m = /^\s*(\d+),([\d.]+)(?:,([\d.]+))?([NSEW])/.exec(t); return m ? (+m[1] + m[2] / 60 + (m[3] || 0) / 3600) * (/[SW]/.test(m[4]) ? -1 : 1) : NaN; };
  found.add('place', spot(degrees(get('exif:GPSLatitude')), degrees(get('exif:GPSLongitude'))));
  found.add('place', ['Iptc4xmpCore:Location', 'photoshop:City', 'photoshop:State', 'photoshop:Country'].map(get).filter((t) => t.trim()).join(', '));
  found.when(['exif:DateTimeOriginal', 'photoshop:DateCreated', 'xmp:CreateDate'].map(get).find((t) => day(t)) || '');
  found.add('person', get('dc:creator')); found.add('person', get('dc:rights')); found.add('person', get('mwg-rs:Name'));
  found.add('person', get('Iptc4xmpExt:PersonInImage'));
  found.add('serial', get('aux:SerialNumber'));
  found.add('app', get('xmp:CreatorTool'));
  found.add('words', get('dc:title')); found.add('words', get('dc:description')); found.add('words', get('dc:subject'));
  if (found.count === before) found.add('other', 'Notes from an editing app');
}

/* ---------- IPTC: written by photo agencies and older apps ---------- */
function readIptc(b, found) {
  const kinds = { 5: 'words', 25: 'words', 80: 'person', 90: 'place', 92: 'place', 95: 'place', 101: 'place', 105: 'words', 110: 'person', 116: 'person', 120: 'words' };
  for (let at = b.indexOf(Buffer.from([0x1c, 2])); at >= 0 && at + 5 <= b.length && b[at] === 0x1c;) {
    const length = b.readUInt16BE(at + 3);
    if (at + 5 + length > b.length) break;
    if (b[at + 1] === 2 && kinds[b[at + 2]]) found.add(kinds[b[at + 2]], b.toString('utf8', at + 5, at + 5 + length));
    at += 5 + length;
  }
}

// Phones and messengers write the date into the name itself: IMG_20261220_153012, Screenshot 2026-12-20 at…
function dateInName(name) {
  const m = /(?<!\d)((?:19|20)\d\d)([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/.exec(name);
  return m ? day(`${m[1]}-${m[3]}-${m[4]}`) : '';
}

module.exports = { Found, readExif, plainExif, readXmp, readIptc, dateInName, day, spot };
