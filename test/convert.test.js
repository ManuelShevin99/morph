// Runs every converter on real files, start to finish.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine } = require('../src/engine');
const { Guard, sniff } = require('../src/guard');
const { TOOLS, cleanEdit } = require('../src/tools');
const { scaled, frame } = require('../src/renderer/shape');
const { parseProbe } = require('../src/recipes');
const { FFMPEG, ff, make, pixel, describe } = require('./samples');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'morph-test-'));
const f = make(dir);
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// Real antivirus scans have their own test; here only the file-type check runs.
const guard = new Guard({ platform: 'none' });
let run = 0;
async function convert(tool, names, options = {}, during, edit) {
  const engine = new Engine({ ffmpeg: FFMPEG, guard, drawSvg: async () => fs.readFileSync(f('see through.png')) });
  const out = path.join(dir, `out-${++run}`);
  const settled = (states) => new Promise((resolve) => {
    const look = () => { const all = [...engine.items.values()]; if (all.every((i) => states.includes(i.state))) { engine.off('item', look); resolve(all); } };
    engine.on('item', look); look();
  });
  engine.add(tool, names.map(f));
  await settled(['ready', 'failed']);
  const edits = edit && Object.fromEntries([...engine.items.keys()].map((id) => [id, edit]));
  if (engine.start(tool, options, out, edits)) { if (during) during(engine); await settled(['done', 'failed', 'ready']); }
  // Tidying up happens in the background and can wait for Windows to let go of a file.
  const tidy = () => !fs.existsSync(out) || !fs.readdirSync(out).some((n) => n.startsWith('.morph'));
  for (let i = 0; i < 40 && (i < 1 || !tidy()); i++) await new Promise((r) => setTimeout(r, 150));
  engine.shutdown();
  assert.equal(fs.existsSync(engine.looks), false, 'no previews left behind');
  const files = fs.existsSync(out) ? fs.readdirSync(out, { recursive: true }).filter((n) => fs.statSync(path.join(out, n)).isFile()).map((n) => path.join(out, n)) : [];
  if (fs.existsSync(out)) assert.deepEqual(fs.readdirSync(out).filter((n) => n.startsWith('.morph')), [], 'nothing left behind');
  return { items: [...engine.items.values()], files, info: files[0] ? parseProbe(describe(files[0])) : null, text: files[0] ? describe(files[0]) : '' };
}
const ok = (r, count = 1) => { assert.deepEqual(r.items.map((i) => i.error || i.state), r.items.map(() => 'done')); assert.equal(r.files.length, count); };
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);
const color = (file, x, y, want) => pixel(file, x, y).forEach((v, i) => near(v, want[i], 12));

const parallel = { concurrency: 6 };
test('every converter', parallel, async (t) => {
  const done = new Set();
  const job = (id, name, work) => { done.add(id); return t.test(`${id}: ${name}`, work); };
  await Promise.all([
    job('mp4-gif', 'size, speed and chosen part', async () => {
      const r = await convert('mp4-gif', ['clip 100% %03d é.mp4'], { width: '320', fps: '10', clip: { from: 1, to: 2 } });
      ok(r); assert.equal(r.info.video.width, 320); near(r.info.duration, 1, 0.15);
      assert.equal(path.basename(r.files[0]), 'clip 100% %03d é.gif');
    }),
    job('mov-mp4', 'copies exactly when it can', async () => {
      const r = await convert('mov-mp4', ['clip.mov'], { quality: 'original' });
      ok(r); assert.equal(r.info.video.codec, 'h264'); near(r.info.duration, 3, 0.1); assert.ok(r.info.audio);
      near(fs.statSync(r.files[0]).size, fs.statSync(f('clip.mov')).size, 3000);
    }),
    job('mov-mp4', 'ProRes with odd dimensions', async () => { const r = await convert('mov-mp4', ['odd prores.mov']); ok(r); assert.deepEqual([r.info.video.codec, r.info.video.width, r.info.video.height], ['h264', 360, 202]); }),
    job('mov-mp4', 'upright HDR phone clip', async () => { const r = await convert('mov-mp4', ['iphone hdr.mov'], { quality: 'high', size: '720' }); ok(r); assert.deepEqual([r.info.video.width, r.info.video.height, r.info.video.hdr, r.info.video.plain], [720, 1280, false, true]); }),
    job('mov-mp4', 'HEVC kept as it is', async () => { const r = await convert('mov-mp4', ['iphone hdr.mov']); ok(r); assert.equal(r.info.video.codec, 'hevc'); assert.match(r.text, /hvc1/); }),
    job('mp4-mov', 'plays in QuickTime', async () => { const r = await convert('mp4-mov', ['clip 100% %03d é.mp4']); ok(r); assert.match(r.text, /major_brand\s*: qt/); assert.ok(r.info.audio); }),
    job('mkv-mp4', 'keeps subtitles', async () => { const r = await convert('mkv-mp4', ['movie.mkv']); ok(r); assert.equal(r.info.audio.codec, 'aac'); assert.equal(r.info.subs.length, 1); }),
    job('avi-mp4', 'updates the format', async () => { const r = await convert('avi-mp4', ['old.avi']); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec], ['h264', 'aac']); }),
    job('webm-mp4', 'updates the format', async () => { const r = await convert('webm-mp4', ['web.webm'], { quality: 'small', size: 'same' }); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec], ['h264', 'aac']); }),
    job('mp4-webm', 'video and sound', async () => { const r = await convert('mp4-webm', ['clip 100% %03d é.mp4']); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec], ['vp9', 'opus']); }),
    job('gif-mp4', 'odd dimensions', async () => { const r = await convert('gif-mp4', ['loop.gif']); ok(r); assert.deepEqual([r.info.video.codec, r.info.video.width], ['h264', 200]); near(r.info.duration, 2, 0.2); }),

    job('mp4-mp3', 'three videos at once', async () => { const r = await convert('mp4-mp3', ['clip 100% %03d é.mp4', 'movie.mkv', 'old.avi']); ok(r, 3); near(r.info.duration, 3, 0.2); assert.match(r.text, /192 kb\/s/); }),
    job('mp4-mp3', 'explains silent videos', async () => { const r = await convert('mp4-mp3', ['silent.mp4']); assert.equal(r.items[0].error, 'There’s no sound in this file.'); assert.equal(r.files.length, 0); }),
    job('wav-mp3', 'best quality', async () => { const r = await convert('wav-mp3', ['tone.wav']); ok(r); assert.match(r.text, /320 kb\/s/); }),
    job('mp3-wav', 'studio depth', async () => { const r = await convert('mp3-wav', ['tone.mp3'], { depth: '24' }); ok(r); assert.match(r.text, /pcm_s24le/); }),
    job('m4a-mp3', 'voice memo', async () => { ok(await convert('m4a-mp3', ['memo.m4a'])); }),
    job('flac-mp3', 'album', async () => { ok(await convert('flac-mp3', ['album.flac'])); }),

    job('png-jpg', 'see-through becomes white', async () => { const r = await convert('png-jpg', ['see through.png']); ok(r); color(r.files[0], 50, 50, [255, 255, 255]); }),
    job('png-jpg', 'colors stay true, odd names work', async () => { const r = await convert('png-jpg', ['shot 50%d.png']); ok(r); color(r.files[0], 380, 40, pixel(f('shot 50%d.png'), 380, 40)); assert.equal(path.basename(r.files[0]), 'shot 50%d.jpg'); }),
    job('jpg-png', 'turns sideways photos upright', async () => { const r = await convert('jpg-png', ['sideways.jpg']); ok(r); assert.deepEqual([r.info.video.width, r.info.video.height], [300, 400]); }),
    job('jpg-png', 'a WEBP saved as .jpg', async () => { const r = await convert('jpg-png', ['really webp.jpg']); ok(r); assert.equal(r.info.video.width, 400); }),
    job('heic-jpg', 'joins the tiles and turns them upright', async () => {
      const r = await convert('heic-jpg', ['IMG_0001.HEIC']);
      ok(r); assert.deepEqual([r.info.video.width, r.info.video.height], [400, 512]);
      color(r.files[0], 40, 100, [0, 0, 255]); color(r.files[0], 300, 100, [255, 0, 0]); color(r.files[0], 40, 400, [255, 255, 255]); color(r.files[0], 300, 400, [0, 255, 0]);
    }),
    job('webp-png', 'picture', async () => { const r = await convert('webp-png', ['web.webp']); ok(r); assert.equal(r.info.video.width, 400); }),
    job('png-webp', 'exact keeps every pixel', async () => { const r = await convert('png-webp', ['shot 50%d.png'], { quality: 'lossless' }); ok(r); assert.deepEqual(pixel(r.files[0], 211, 97), pixel(f('shot 50%d.png'), 211, 97)); }),

    job('jpg-pdf', 'one PDF, then back to pictures', async () => {
      const r = await convert('jpg-pdf', ['photo.jpg', 'sideways.jpg', 'shot 50%d.png', 'web.webp', 'IMG_0001.HEIC']);
      ok(r); assert.equal(path.basename(r.files[0]), 'photo.pdf');
      fs.copyFileSync(r.files[0], f('made.pdf'));
      const back = await convert('pdf-jpg', ['made.pdf'], { dpi: '100' });
      ok(back, 5);
      const sizes = back.files.map((file) => { const { width, height } = parseProbe(describe(file)).video; return width > height ? 'wide' : 'tall'; });
      assert.deepEqual(sizes, ['wide', 'tall', 'wide', 'wide', 'tall']);
      const [w, h] = [parseProbe(describe(back.files[4])).video.width, parseProbe(describe(back.files[4])).video.height];
      color(back.files[4], Math.round(w * 0.1), Math.round(h * 0.2), [0, 0, 255]);
    }),
    job('jpg-pdf', 'one each, A4', async () => {
      const r = await convert('jpg-pdf', ['photo.jpg', 'shot 50%d.png'], { pages: 'each', paper: 'a4' });
      ok(r, 2);
      fs.copyFileSync(r.files[0], f('single.pdf'));
      const back = await convert('pdf-jpg', ['single.pdf'], { dpi: '100' });
      ok(back); near(back.info.video.width, 1169, 2); near(back.info.video.height, 827, 2);
    }),
    job('mov-gif', 'iPhone clip', async () => { const r = await convert('mov-gif', ['iphone hdr.mov'], { width: '320', fps: '10' }); ok(r); assert.equal(r.info.video.width, 320); }),
    job('webm-gif', 'web clip', async () => { const r = await convert('webm-gif', ['web.webm']); ok(r); near(r.info.duration, 3, 0.2); }),
    job('mp4-mkv', 'exact copy', async () => { const r = await convert('mp4-mkv', ['clip 100% %03d é.mp4']); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec], ['h264', 'aac']); }),
    job('mp4-avi', 'older players', async () => { const r = await convert('mp4-avi', ['clip 100% %03d é.mp4']); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec], ['mpeg4', 'mp3']); }),
    ...[['wmv-mp4', 'win.wmv'], ['flv-mp4', 'flash.flv'], ['mpg-mp4', 'dvd.mpg'], ['3gp-mp4', 'phone.3gp']].map(([id, file]) => job(id, 'old format', async () => {
      const r = await convert(id, [file]); ok(r); assert.deepEqual([r.info.video.codec, r.info.audio.codec, r.info.video.width], ['h264', 'aac', 352]); near(r.info.duration, 2, 0.25);
    })),
    ...[['ogg-mp3', 'game.ogg', 'mp3'], ['opus-mp3', 'voice.opus', 'mp3'], ['wma-mp3', 'song.wma', 'mp3'], ['mp4-wav', 'movie.mkv', 'pcm_s16le'], ['wav-flac', 'tone.wav', 'flac'], ['flac-wav', 'album.flac', 'pcm_s16le'], ['mp3-m4a', 'tone.mp3', 'aac'], ['mp3-ogg', 'tone.mp3', 'vorbis']].map(([id, file, codec]) => job(id, codec, async () => {
      const r = await convert(id, [file]); ok(r); assert.equal(r.info.audio.codec, codec); near(r.info.duration, 3, 0.2);
    })),
    ...[['webp-jpg', 'web.webp'], ['jpg-webp', 'photo.jpg'], ['avif-jpg', 'new.avif'], ['tiff-jpg', 'scan.tif'], ['bmp-png', 'paint.bmp']].map(([id, file]) => job(id, 'colors stay true', async () => {
      const r = await convert(id, [file]); ok(r); assert.deepEqual([r.info.video.width, r.info.video.height], [400, 300]); color(r.files[0], 385, 40, pixel(f('shot 50%d.png'), 385, 40));
    })),
    job('heic-png', 'joined and upright', async () => { const r = await convert('heic-png', ['IMG_0001.HEIC']); ok(r); color(r.files[0], 40, 100, [0, 0, 255]); color(r.files[0], 300, 400, [0, 255, 0]); }),
    job('psd-png', 'Photoshop', async () => { const r = await convert('psd-png', ['art.psd']); ok(r); assert.equal(r.info.video.width, 40); color(r.files[0], 20, 15, [255, 128, 0]); }),
    job('png-ico', 'six sizes', async () => {
      const r = await convert('png-ico', ['shot 50%d.png']); ok(r);
      const b = fs.readFileSync(r.files[0]);
      assert.deepEqual(Array.from({ length: b.readUInt16LE(4) }, (_, i) => b[6 + i * 16]), [0, 128, 64, 48, 32, 16]);
      assert.deepEqual([b.readUInt32BE(b.readUInt32LE(18)), b.readUInt32LE(b.readUInt32LE(34))], [0x89504e47, 40]);
    }),
    job('svg-png', 'safety and saving (drawing is checked in the app)', async () => { ok(await convert('svg-png', ['logo.svg'])); assert.equal((await convert('svg-png', ['page.svg'])).items[0].blocked, true); }),
    job('png-pdf', 'one PDF', async () => { ok(await convert('png-pdf', ['shot 50%d.png', 'see through.png'])); }),
    job('heic-pdf', 'one PDF, then exact pictures', async () => {
      const r = await convert('heic-pdf', ['IMG_0001.HEIC']); ok(r);
      fs.copyFileSync(r.files[0], f('heic.pdf'));
    }),
    job('pdf-png', 'pages', async () => {
      const made = await convert('png-pdf', ['shot 50%d.png']); ok(made); fs.copyFileSync(made.files[0], f('shot.pdf'));
      const r = await convert('pdf-png', ['shot.pdf'], { dpi: '100' }); ok(r); assert.match(r.files[0], /png$/); near(r.info.video.width, 417, 2);
    }),
    job('edit-video', 'trims, crops and mutes in one go', async () => {
      const r = await convert('edit-video', ['halves.mp4'], { sound: 'remove' }, null, { from: 0.5, to: 2, box: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } });
      ok(r); assert.deepEqual([r.info.video.width, r.info.video.height, r.info.audio], [320, 180, null]); near(r.info.duration, 1.5, 0.08);
      color(r.files[0], 6, 90, [0, 0, 255]); assert.equal(path.basename(r.files[0]), 'halves (edited).mp4');
    }),
    job('edit-video', 'removing sound keeps the picture exact', async () => {
      const r = await convert('edit-video', ['halves.mp4'], { sound: 'remove' });
      ok(r); assert.equal(r.info.audio, null); near(r.info.duration, 3, 0.1);
      const frames = (file) => require('node:child_process').execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'md5', '-'], { windowsHide: true }).toString();
      assert.equal(frames(r.files[0]), frames(f('halves.mp4')));
    }),
    ...[['16:9', 1920, 1080], ['9:16', 1080, 1920], ['4:5', 1080, 1350], ['5:4', 1350, 1080], ['1:1', 1080, 1080]].map(([shape, w, h]) => job('edit-video', shape, async () => {
      for (const edges of ['fill', 'blur', 'black']) {
        const r = await convert('edit-video', ['halves.mp4'], { shape, edges, size: '1080' }, null, { from: 0, to: 0.4 });
        ok(r); assert.deepEqual([r.info.video.width, r.info.video.height, r.info.audio.codec], [w, h, 'aac'], edges);
        color(r.files[0], w / 2 - 40, h / 2, [255, 0, 0]); color(r.files[0], w / 2 + 40, h / 2, [0, 0, 255]);
        if (shape === '9:16' && edges === 'black') color(r.files[0], 20, 20, [0, 0, 0]);
        if (shape === '9:16' && edges === 'blur') assert.ok(pixel(r.files[0], 20, 20)[0] > 150, 'the edges show the video, softly');
      }
    })),
    job('edit-video', 'phone clips filmed sideways', async () => {
      const r = await convert('edit-video', ['upright.mov'], { shape: '4:5' });
      ok(r); assert.deepEqual([r.items[0].media.width, r.items[0].media.height], [360, 640]);
      assert.deepEqual([r.info.video.width, r.info.video.height], [360, 450]);
      const top = pixel(r.files[0], 180, 10), low = pixel(r.files[0], 180, 440);
      assert.ok(Math.abs(top[0] - low[0]) > 200, 'one color above the other');
    }),
    job('edit-video', 'squeezed DVD pixels, HDR and other formats', async () => {
      const dvd = await convert('edit-video', ['wide dvd.mpg']); ok(dvd); assert.deepEqual([dvd.info.video.width, dvd.info.video.height], [1024, 576]);
      const hdr = await convert('edit-video', ['iphone hdr.mov'], { shape: '1:1', edges: 'blur' }); ok(hdr); assert.deepEqual([hdr.info.video.width, hdr.info.video.height, hdr.info.video.hdr, hdr.info.video.plain], [1080, 1080, false, true]);
      const r = await convert('edit-video', ['movie.mkv', 'web.webm', 'old.avi', 'win.wmv', 'flash.flv', 'phone.3gp'], { quality: 'small' }, null, { from: 0.3, to: 1.3 }); ok(r, 6); near(r.info.duration, 1, 0.12);
    }),
    job('edit-video', 'a preview for videos the window can’t play', async () => {
      const engine = new Engine({ ffmpeg: FFMPEG, guard });
      const ready = new Promise((resolve) => engine.on('item', (i) => i.state === 'ready' && resolve(i)));
      engine.add('edit-video', [f('old.avi')]);
      const { id } = await ready;
      assert.equal(await engine.prepare(id), true);
      assert.match(describe(engine.lookOf(id)), /h264/); assert.notEqual(engine.lookOf(id), f('old.avi'));
      engine.shutdown(); assert.equal(fs.existsSync(engine.looks), false);
    }),
    job('edit-video', 'refuses sound-only and disguised files', async () => {
      fs.copyFileSync(f('memo.m4a'), f('sound only.mp4'));
      const r = await convert('edit-video', ['sound only.mp4', 'virus.mp4']);
      assert.match(r.items[0].error, /only sound/); assert.equal(r.items[1].blocked, true); assert.equal(r.items[1].media, undefined);
    }),
    ...[['photo.jpg', 'jpg'], ['shot 50%d.png', 'png'], ['web.webp', 'webp'], ['scan.tif', 'tiff'], ['paint.bmp', 'bmp'], ['new.avif', 'jpg']].map(([file, type]) => job('resize-image', type + ' smaller and larger', async () => {
      for (const [percent, w, h] of [[25, 100, 75], [250, 1000, 750]]) {
        const r = await convert('resize-image', [file], { percent });
        ok(r); assert.deepEqual([r.items[0].media, r.info.video.width, r.info.video.height], [{ width: 400, height: 300 }, w, h]);
        assert.equal(path.extname(r.files[0]), '.' + type); assert.match(r.files[0], new RegExp(`\\(${w}x${h}\\)`));
      }
    })),
    job('resize-image', 'sideways and iPhone photos', async () => {
      const r = await convert('resize-image', ['sideways.jpg'], { percent: 50 }); ok(r); assert.deepEqual([r.items[0].media, r.info.video.width, r.info.video.height], [{ width: 300, height: 400 }, 150, 200]);
      const h = await convert('resize-image', ['IMG_0001.HEIC'], { percent: 50 }); ok(h); assert.deepEqual([h.items[0].media, h.info.video.width, h.info.video.height], [{ width: 400, height: 512 }, 200, 256]);
      color(h.files[0], 20, 50, [0, 0, 255]); color(h.files[0], 150, 200, [0, 255, 0]);
    }),
    job('resize-image', 'see-through stays see-through, or turns white in a JPG', async () => {
      const r = await convert('resize-image', ['see through.png'], { percent: 50 }); ok(r); assert.match(r.text, /rgba/);
      const j = await convert('resize-image', ['see through.png'], { percent: 50, format: 'jpg' }); ok(j); color(j.files[0], 20, 20, [255, 255, 255]);
      const b = await convert('resize-image', ['page.png']); assert.equal(b.items[0].blocked, true);
    }),
    ...[['beep.wav', 'wav', 'pcm_s24le'], ['tone.mp3', 'mp3', 'mp3'], ['memo.m4a', 'm4a', 'aac'], ['raw.aac', 'm4a', 'aac'], ['apple.m4a', 'm4a', 'alac'], ['album.flac', 'flac', 'flac'], ['game.ogg', 'ogg', 'vorbis'], ['voice.opus', 'opus', 'opus'], ['song.wma', 'mp3', 'mp3']].map(([file, type, codec]) => job('crop-audio', `${file} keeps its type`, async () => {
      const r = await convert('crop-audio', [file], {}, null, { from: 0.75, to: 2.25 });
      ok(r); assert.equal(path.extname(r.files[0]), '.' + type); assert.equal(r.info.audio.codec, codec); near(r.info.duration, 1.5, 0.08); near(r.items[0].media.duration, 3, 0.12);
      assert.match(path.basename(r.files[0]), /\(cropped\)/);
    })),
    job('crop-audio', 'keeps exactly the chosen part, with fades', async () => {
      const loud = (file, at) => { const b = require('node:child_process').execFileSync(FFMPEG, ['-v', 'error', '-ss', String(at), '-t', '0.05', '-i', file, '-ac', '1', '-f', 's16le', '-'], { windowsHide: true }); let top = 0; for (let i = 0; i + 1 < b.length; i += 2) top = Math.max(top, Math.abs(b.readInt16LE(i))); return top; };
      const r = await convert('crop-audio', ['beep.wav'], {}, null, { from: 0.9, to: 2.1 });
      ok(r); assert.deepEqual([loud(r.files[0], 0.02) < 50, loud(r.files[0], 0.15) > 20000, loud(r.files[0], 1.0) > 20000, loud(r.files[0], 1.13) < 50], [true, true, true, true]);
      const { peaks } = r.items[0].media; assert.ok(peaks[20] < 3 && peaks[Math.floor(peaks.length / 2)] > 95, 'the drawing matches the sound');
      const s = await convert('crop-audio', ['beep.wav'], { fade: 'both', format: 'mp3' }, null, { from: 1, to: 2 });
      ok(s); assert.equal(s.info.audio.codec, 'mp3'); assert.ok(loud(s.files[0], 0.05) < 9000 && loud(s.files[0], 0.5) > 20000 && loud(s.files[0], 0.93) < 9000);
    }),
    job('crop-audio', 'album covers stay, silent and disguised files don’t', async () => {
      const r = await convert('crop-audio', ['beep cover.mp3'], {}, null, { from: 1, to: 2 }); ok(r); assert.ok(r.info.cover); near(r.info.duration, 1, 0.08);
      fs.copyFileSync(f('silent.mp4'), f('no sound.m4a')); fs.copyFileSync(f('virus.mp4'), f('virus.mp3'));
      const b = await convert('crop-audio', ['no sound.m4a', 'virus.mp3']); assert.equal(b.items[0].error, 'There’s no sound in this file.'); assert.equal(b.items[1].blocked, true);
      const c = await convert('crop-audio', ['tone.mp3'], {}, null, { from: 60, to: 0 }); assert.match(c.items[0].error, /past the end/);
    }),
    job('pdf-jpg', 'explains a damaged PDF', async () => { fs.writeFileSync(f('bad.pdf'), '%PDF-1.7\nnothing here'); const r = await convert('pdf-jpg', ['bad.pdf']); assert.match(r.items[0].error, /damaged/); }),
  ]);
  assert.deepEqual(TOOLS.map((x) => x.id).filter((id) => !done.has(id)), [], 'every tool is tested');
  assert.equal(TOOLS.length, 51);
  assert.equal(new Set(TOOLS.map((x) => x.id)).size, 51);
});

test('sizes and edits are always possible ones', () => {
  assert.deepEqual(scaled({ width: 4000, height: 3000 }, 50), { width: 2000, height: 1500 });
  assert.deepEqual(scaled({ width: 6000, height: 4000 }, 400), { width: 12000, height: 8000 });
  assert.deepEqual(scaled({ width: 20000, height: 10 }, 400), { width: 20000, height: 10 });
  assert.deepEqual(scaled({ width: 3, height: 2 }, 1), { width: 1, height: 1 });
  for (const [width, height] of [[1921, 1081], [361, 203], [64, 2000], [3840, 2160]]) for (const shape of ['same', '16:9', '9:16', '4:5', '5:4', '1:1']) for (const size of ['same', '720']) {
    const { crop, out } = frame({ width, height }, { shape, edges: 'fill', size }, null);
    assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.w <= width && crop.y + crop.h <= height, `${width}x${height} ${shape}`);
    assert.ok([crop.w, crop.h, out.width, out.height].every((n) => n >= 2 && n % 2 === 0));
  }
  const nothing = { from: 0, to: 0, box: null };
  for (const wrong of [null, 'x', { from: -1, to: 'a' }, { from: 5, to: Infinity, box: 1 }]) assert.deepEqual({ ...cleanEdit(wrong), from: 0 }, nothing);
  for (const box of [{ x: 0.9, y: 0, w: 0.5, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: '0', y: 0, w: 1, h: 1 }]) assert.equal(cleanEdit({ box }).box, null);
});

test('the size shown for a resized picture is the size it gets', async () => {
  for (const [name, options] of [['photo.jpg', { percent: 50, format: 'same' }], ['shot 50%d.png', { percent: 200, format: 'same' }], ['photo.jpg', { percent: 75, format: 'webp' }], ['IMG_0001.HEIC', { percent: 50, format: 'same' }]]) {
    const engine = new Engine({ ffmpeg: FFMPEG, guard }), out = path.join(dir, `weigh-${name}-${options.format}`);
    const wait = (state) => new Promise((resolve, reject) => engine.on('item', (i) => (i.state === state ? resolve(i) : i.state === 'failed' && reject(new Error(i.error)))));
    let next = wait('ready'); engine.add('resize-image', [f(name)]); const { id } = await next;
    const old = engine.weigh(id, { percent: 300, format: 'png' }), bytes = await engine.weigh(id, options);
    assert.equal(await old, 0, 'an older question is dropped');
    next = wait('done'); engine.start('resize-image', options, out);
    assert.equal((await next).outBytes, bytes, name); assert.ok(bytes > 100);
    assert.equal(await engine.weigh('nope', options), 0);
    engine.items.get(id).stamp = 'changed'; assert.equal(await engine.weigh(id, options), 0, 'a changed file stays closed');
    engine.shutdown();
  }
});

// The real AI needs the app's window and is checked there. This stand-in repeats pixels, which proves everything around it.
const plainUpscaler = { available: () => true, run: async ({ input, output, width, height, times, onPercent }) => {
  const a = fs.readFileSync(input), b = Buffer.alloc(a.length * times * times);
  assert.equal(a.length, width * height * 3);
  for (let y = 0; y < height * times; y++) for (let x = 0; x < width * times; x++) a.copy(b, (y * width * times + x) * 3, (Math.floor(y / times) * width + Math.floor(x / times)) * 3, (Math.floor(y / times) * width + Math.floor(x / times)) * 3 + 3);
  fs.writeFileSync(output, b); onPercent(100);
} };
test('AI upscaling keeps colors, direction, see-through parts and file type', async () => {
  ff('-f', 'lavfi', '-i', 'color=red:s=60x40,format=rgba,geq=r=255:g=0:b=0:a=if(lt(X\\,30)\\,0\\,255)', '-frames:v', '1', f('half.png'));
  const go = async (name, options, upscaler = plainUpscaler) => {
    const engine = new Engine({ ffmpeg: FFMPEG, guard, upscaler }), out = fs.mkdtempSync(path.join(dir, 'ai-'));
    const wait = (states) => new Promise((resolve) => engine.on('item', (i) => states.includes(i.state) && resolve(i)));
    let next = wait(['ready', 'failed']); engine.add('resize-image', [f(name)]); await next;
    next = wait(['done', 'failed']); engine.start('resize-image', { method: 'ai', times: '4', ...options }, out);
    const item = await next, file = fs.readdirSync(out).filter((n) => !n.startsWith('.')).map((n) => path.join(out, n))[0];
    const look = engine.lookOf(item.id, true), text = file ? describe(file) : '', kept = Boolean(look && fs.existsSync(look));
    engine.shutdown();
    return { item, file, text, kept, video: file && parseProbe(text).video };
  };
  for (const [name, options, w, h, ext] of [['photo.jpg', {}, 1600, 1200, '.jpg'], ['photo.jpg', { times: '2', format: 'webp' }, 800, 600, '.webp'], ['sideways.jpg', { times: '2' }, 600, 800, '.jpg'], ['web.webp', {}, 1600, 1200, '.webp'], ['paint.bmp', { times: '2' }, 800, 600, '.bmp'], ['scan.tif', { times: '2' }, 800, 600, '.tiff'], ['new.avif', { times: '2' }, 800, 600, '.jpg'], ['IMG_0001.HEIC', { times: '2' }, 800, 1024, '.jpg']]) {
    const r = await go(name, options);
    assert.equal(r.item.error || r.item.state, 'done', name); assert.deepEqual([r.video.width, r.video.height, path.extname(r.file)], [w, h, ext], name); assert.ok(r.kept && r.item.compare, 'has something to compare');
    if (name === 'photo.jpg') color(r.file, Math.round(w * 0.96), Math.round(h * 0.13), pixel(f('photo.jpg'), 384, 39));
    if (name === 'IMG_0001.HEIC') { color(r.file, 80, 200, [0, 0, 255]); color(r.file, 600, 800, [0, 255, 0]); }
  }
  const half = await go('half.png', {}); assert.match(half.text, /rgba/);
  const flat = await go('half.png', { format: 'jpg' }); color(flat.file, 20, 80, [255, 255, 255]); color(flat.file, 200, 80, [254, 0, 0]);
  ff('-f', 'lavfi', '-i', 'color=red:s=3200x40', '-frames:v', '1', f('long.png'));
  const long = await go('long.png', {}); assert.match(long.item.error, /too large for 4x. Try 2x/);
  assert.equal((await go('long.png', { times: '2' })).video.width, 6400);
  assert.match((await go('photo.jpg', {}, { available: () => false })).item.error, /missing/);
  assert.match((await go('photo.jpg', {}, { available: () => true, run: async () => { throw new Error('gone'); } })).item.error, /couldn’t be converted/);
});

test('a finished file can be edited again without losing the first result', async () => {
  const engine = new Engine({ ffmpeg: FFMPEG, guard }), out = path.join(dir, 'again');
  const wait = (state) => new Promise((resolve) => { const on = (i) => { if (i.state === state) { engine.off('item', on); resolve(i); } }; engine.on('item', on); });
  let next = wait('ready'); engine.add('resize-image', [f('photo.jpg')]); await next;
  for (const percent of [50, 50, 75]) { next = wait('done'); engine.start('resize-image', { percent }, out); await next; engine.again('resize-image'); }
  engine.shutdown();
  assert.equal(fs.readdirSync(out).filter((n) => /jpg$/.test(n)).length, 3);
});

test('refuses disguised files', async () => {
  const r = await convert('mp4-gif', ['virus.mp4', 'playlist.mp4']);
  assert.deepEqual(r.items.map((i) => [i.state, i.blocked]), [['failed', true], ['failed', true]]);
  assert.equal((await convert('png-jpg', ['page.png'])).items[0].blocked, true);
  assert.equal((await convert('mp4-gif', ['photo.jpg'])).items.length, 0, 'wrong kind is not added');
  assert.match((await convert('mp4-gif', ['broken.mp4'])).items[0].error, /damaged/);
});

test('cancel stops the work and leaves nothing behind', async () => {
  const r = await convert('mp4-webm', ['clip 100% %03d é.mp4', 'silent.mp4'], {}, (engine) => setTimeout(() => engine.items.forEach((i) => engine.cancel(i.id)), 150));
  assert.deepEqual(r.items.map((i) => i.state), ['ready', 'ready']);
  assert.equal(r.files.length, 0);
});

test('a file that changes after its scan is scanned again', async () => {
  fs.copyFileSync(f('silent.mp4'), f('swap.mp4'));
  const engine = new Engine({ ffmpeg: FFMPEG, guard });
  const wait = (state) => new Promise((resolve) => engine.on('item', (i) => i.state === state && resolve(i)));
  engine.add('mp4-mov', [f('swap.mp4')]);
  await wait('ready');
  fs.copyFileSync(f('virus.mp4'), f('swap.mp4'));
  engine.start('mp4-mov', {}, path.join(dir, 'swap-out'));
  assert.equal((await wait('failed')).blocked, true);
});

test('Defender really scans, and its answers are understood', async () => {
  const real = new Guard();
  if (await real.scanner()) assert.deepEqual(await real.check(f('photo.jpg')), { ok: true, scanned: true, kind: 'jpg' });
  const fake = (code, out) => { const g = new Guard({ platform: 'win32', tool: process.execPath }); g.exec = async (x) => (/morph-check/.test(x) ? { code: 0, out: '' } : { code, out }); return g.check(f('photo.jpg')); };
  assert.equal((await fake(2, 'found 1 threats')).blocked, true);
  assert.deepEqual([(await fake(2, 'hr = 0x80508007')).ok, (await fake(-1, '')).ok], [false, false]);
  assert.equal(sniff(Buffer.from('MZ' + ' '.repeat(20))), null);
});

// Runs one PNG to JPG conversion and returns the finished file entry. before() runs once the scan has passed.
async function save(out, { ffmpeg = FFMPEG, spares, change = () => {}, before = () => {}, tool = 'png-jpg', source = f('see through.png') } = {}) {
  const engine = new Engine({ ffmpeg, guard, spares });
  change(engine);
  const wait = (...states) => new Promise((resolve) => engine.on('item', (i) => states.includes(i.state) && resolve(i)));
  const scanned = wait('ready', 'failed');
  engine.add(tool, [source]);
  await scanned; await before();
  const finished = wait('done', 'failed');
  engine.start(tool, {}, out);
  const item = await finished;
  engine.shutdown();
  return item;
}
const REFUSAL = () => Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });

test('saves where only MorphKit itself may write, not FFmpeg', async () => {
  const out = path.join(dir, 'ffmpeg not allowed');
  const item = await save(out, { change: (engine) => {
    const run = engine.ffmpegRun.bind(engine);
    engine.ffmpegRun = (args, o) => (args.at(-1).startsWith(out) ? Promise.reject(new Error('out.jpg: Permission denied')) : run(args, o));
  } });
  assert.equal(item.error || item.state, 'done');
  assert.equal(sniff(fs.readFileSync(path.join(out, 'see through.jpg'))), 'jpg');
});

test('makes PDF pages where only MorphKit itself may write', async (t) => {
  const out = path.join(dir, 'pdf reader not allowed'), real = fs.mkdtempSync;
  // The first working folder vanishes, which is how protected folders look to the PDF reader.
  let first = true;
  t.mock.method(fs, 'mkdtempSync', (...a) => { const made = real(...a); if (first && made.startsWith(out)) { first = false; fs.rmdirSync(made); } return made; });
  const made = await convert('jpg-pdf', ['photo.jpg']);
  const item = await save(out, { tool: 'pdf-png', source: made.files[0] });
  assert.equal(item.error || item.state, 'done');
  assert.equal(first, false);
});

test('saves while another program holds on to the new file', async (t) => {
  const real = fs.promises.rename;
  let refusals = 2;
  t.mock.method(fs.promises, 'rename', (...a) => (refusals-- > 0 ? Promise.reject(REFUSAL()) : real(...a)));
  const out = path.join(dir, 'held');
  assert.equal((await save(out)).state, 'done');
  refusals = Infinity; // nothing may ever be moved here
  assert.equal((await save(out)).state, 'done');
  const files = fs.readdirSync(out).filter((n) => !n.startsWith('.')).sort();
  assert.deepEqual(files, ['see through 2.jpg', 'see through.jpg']);
  for (const n of files) assert.equal(sniff(fs.readFileSync(path.join(out, n))), 'jpg');
});

test('a folder closed to MorphKit never costs anyone their file', async (t) => {
  const closed = path.join(dir, 'protected'), spare = path.join(dir, 'spare'), second = path.join(dir, 'second spare');
  const jpgs = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => n.endsWith('.jpg')) : []);
  fs.mkdirSync(closed);
  // Refused at the door, the way ransomware protection does it.
  const make = fs.mkdtempSync;
  const door = t.mock.method(fs, 'mkdtempSync', (p, ...a) => { if (p.startsWith(closed)) throw REFUSAL(); return make(p, ...a); });
  let item = await save(closed, { spares: [spare, second] });
  assert.deepEqual([item.error || item.state, item.elsewhere], ['done', spare]);
  assert.deepEqual([jpgs(closed), jpgs(spare)], [[], ['see through.jpg']]);
  door.mock.restore();
  // Refused only when the finished file arrives, and the first spare folder is closed as well.
  const open = fs.openSync;
  const slot = t.mock.method(fs, 'openSync', (p, ...a) => { if (String(p).startsWith(closed) || String(p).startsWith(spare)) throw REFUSAL(); return open(p, ...a); });
  item = await save(closed, { spares: [spare, second] });
  assert.deepEqual([item.error || item.state, item.elsewhere, jpgs(second)], ['done', second, ['see through.jpg']]);
  // With nowhere left, it says so.
  assert.match((await save(closed, { spares: [spare] })).error, /saving in this folder/);
  slot.mock.restore();
  item = await save(closed, { spares: [spare] });
  assert.deepEqual([item.state, item.elsewhere, jpgs(closed)], ['done', '', ['see through.jpg']], 'the chosen folder comes first');
});

test('says what was really refused', async (t) => {
  // A program that is not there fails to start the same way as one an antivirus has stopped.
  assert.match((await save(path.join(dir, 'no start'), { ffmpeg: path.join(dir, 'gone', 'ffmpeg.exe') })).error, /stopped from starting/);
  // Test computers may have rights that open any folder, so this refusal is a made-up one.
  const door = t.mock.method(fs, 'mkdtempSync', () => { throw REFUSAL(); });
  assert.match((await save(path.join(dir, 'closed'))).error, /saving in this folder/);
  door.mock.restore();
  if (process.platform !== 'win32') return;
  const me = execFileSync('whoami', { encoding: 'utf8' }).trim(), icacls = (...a) => execFileSync('icacls', a, { stdio: 'ignore' });
  const locked = f('locked.png');
  fs.copyFileSync(f('see through.png'), locked);
  try {
    assert.match((await save(path.join(dir, 'unread'), { source: locked, before: () => icacls(locked, '/deny', `${me}:(RD)`) })).error, /open the original/);
    fs.writeFileSync(f('half.png'), fs.readFileSync(f('see through.png')));
    const half = t.mock.method(fs.promises, 'copyFile', () => Promise.reject(REFUSAL()));
    assert.match((await save(path.join(dir, 'half'), { source: f('half.png') })).error, /open the original/);
    half.mock.restore();
  } finally { icacls(locked, '/reset'); }
});
