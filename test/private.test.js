// Plants private details in files, converts them, and checks what the new files still say.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine } = require('../src/engine');
const { hiddenTags, forget, quietJpg } = require('../src/private');
const { ff, FFMPEG } = require('./samples');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'morph-private-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const f = (name) => path.join(dir, name);
const SECRETS = /Jane|iPhone|Pixel|06\.9271|Apple|com\.android/i;

// Camera notes: phone, name, and when the photo was taken.
function notes() {
  const n16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; }, n32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
  const list = (start, rows) => {
    let spare = start + 6 + rows.length * 12; const after = [];
    const lines = rows.map(([tag, value]) => {
      if (typeof value === 'number') return Buffer.concat([n16(tag), n16(4), n32(1), n32(value)]);
      const text = Buffer.from(`${value}\0`), at = spare; after.push(text); spare += text.length;
      return Buffer.concat([n16(tag), n16(2), n32(text.length), n32(at)]);
    });
    return Buffer.concat([n16(rows.length), ...lines, n32(0), ...after]);
  };
  const main = (photo) => list(8, [[0x10f, 'Apple'], [0x110, 'iPhone 17 Pro'], [0x13b, 'Jane Tester'], [0x8769, photo]]);
  const at = 8 + main(0).length;
  return Buffer.concat([Buffer.from('MM\0*\0\0\0\x08', 'latin1'), main(at), list(at, [[0x9003, '2026:12:20 15:30:12']])]);
}
const part = (mark, body) => { const size = Buffer.alloc(2); size.writeUInt16BE(body.length + 2); return Buffer.concat([Buffer.from([0xff, mark]), size, body]); };

async function convert(tool, name, options = {}) {
  const engine = new Engine({ ffmpeg: FFMPEG, looks: f(`looks-${tool}-${name}`) }), out = f(`${tool} ${name}`);
  const state = (want) => new Promise((ok, no) => engine.on('item', (i) => { if (i.state === want) ok(i); else if (i.state === 'failed') no(new Error(i.error)); }));
  try {
    const ready = state('ready'); assert.equal(engine.add(tool, [f(name)]).added, 1); await ready;
    const done = state('done'); engine.start(tool, options, out); await done;
  } finally { engine.shutdown(); }
  return path.join(out, fs.readdirSync(out).find((x) => !x.startsWith('.')));
}
const says = (file) => String(spawnSync(FFMPEG, ['-hide_banner', '-i', file], { windowsHide: true }).stderr);
const pixels = (file) => String(spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 'md5', '-'], { windowsHide: true }).stdout);

ff('-f', 'lavfi', '-i', 'testsrc2=s=160x120', '-frames:v', '1', '-q:v', '2', f('plain.jpg'));
const plain = fs.readFileSync(f('plain.jpg'));
const private_ = [part(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), notes()])), part(0xfe, Buffer.from('Jane was here'))];
fs.writeFileSync(f('phone.jpg'), Buffer.concat([plain.subarray(0, 2), ...private_, plain.subarray(2), Buffer.from('a hidden video of Jane')]));
ff('-f', 'lavfi', '-i', 'testsrc2=s=160x120:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', 'use_metadata_tags',
  ...Object.entries({ title: 'Holiday', artist: 'Jane Tester', location: '+06.9271+079.8612/', make: 'Apple', model: 'iPhone 17 Pro', 'com.apple.quicktime.location.ISO6709': '+06.9271+079.8612/', 'com.android.model': 'Pixel 11', 'com.apple.quicktime.creationdate': '2026-12-20T15:30:00+0530' }).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), f('phone.mp4'));

for (const [tool, options] of [['mp4-mkv'], ['mp4-mov'], ['mp4-webm'], ['mp4-avi'], ['edit-video', { sound: 'remove' }]]) {
  test(`${tool}: a phone's notes stay behind, the title and picture don't`, async () => {
    const made = await convert(tool, 'phone.mp4', options);
    assert.doesNotMatch(says(made), SECRETS);
    assert.doesNotMatch(fs.readFileSync(made, 'latin1'), SECRETS);
    assert.match(says(made), /Holiday/);
    if (tool === 'mp4-mkv') assert.match(says(made), /creation_time *: 2026-12-20T10:00:00/i, 'the date is kept');
  });
}
test('music keeps its artist, but not a place', async () => {
  ff('-f', 'lavfi', '-i', 'sine=d=1', '-metadata', 'artist=The Band', '-metadata', 'album=Record', '-metadata', 'location=+06.9271+079.8612/', f('song.flac'));
  for (const tool of ['flac-mp3', 'crop-audio']) {
    const text = says(await convert(tool, 'song.flac'));
    assert.match(text, /The Band/); assert.match(text, /Record/); assert.doesNotMatch(text, /06\.9271/);
  }
});
test('photos: PNG keeps only the date, and icons and PDFs keep nothing', async () => {
  const png = await convert('jpg-png', 'phone.jpg'), bytes = fs.readFileSync(png, 'latin1');
  assert.doesNotMatch(bytes, SECRETS);
  assert.match(bytes, /2026:12:20 15:30:12/);
  assert.equal(pixels(png), pixels(await convert('jpg-png', 'plain.jpg')), 'the picture is the same');
  fs.writeFileSync(f('phone.png'), Buffer.concat([fs.readFileSync(png)]));
  assert.doesNotMatch(fs.readFileSync(await convert('png-ico', 'phone.png'), 'latin1'), SECRETS);
  const pdf = fs.readFileSync(await convert('jpg-pdf', 'phone.jpg'), 'latin1');
  assert.doesNotMatch(pdf, SECRETS);
  assert.ok(pdf.includes(plain.subarray(-2000).toString('latin1')), 'the photo goes in without being squeezed again');
});
test('files without private notes are left exactly alone', () => {
  assert.deepEqual(hiddenTags('  Metadata:\n    title           : My location: home\n    artist-sort     : x\n    creation_time   : 2026\n  Stream #0:0: Video: h264, 160x120\n      handler_name    : VideoHandler\n'), []);
  assert.deepEqual(forget([]), []);
  assert.deepEqual(forget(['location=', 'artist='], true), ['-metadata', 'location=', '-metadata:s', 'location=']);
  assert.ok(Buffer.from(quietJpg(plain)).equals(quietJpg(quietJpg(plain))));
  const odd = Buffer.concat([plain.subarray(0, 2), Buffer.from('not a picture at all')]);
  assert.equal(quietJpg(odd), odd);
});
test('damaged pictures never crash it', () => {
  const whole = fs.readFileSync(f('phone.jpg'));
  let seed = 7; const random = (max) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let i = 0; i < 300; i++) {
    const b = Buffer.from(i % 2 ? whole : whole.subarray(0, random(whole.length)));
    for (let k = 0; k < 6 && b.length; k++) b[random(Math.min(b.length, 1500))] = random(256);
    quietJpg(b);
  }
});
