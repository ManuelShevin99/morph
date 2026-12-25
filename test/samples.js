// Makes small files of every kind to convert, so tests never depend on anyone's own files.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const FFMPEG = path.join(__dirname, '..', 'vendor', ...(process.platform === 'darwin' ? [`mac-${process.arch}`, 'ffmpeg'] : ['win', 'ffmpeg.exe']));
const ff = (...args) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { windowsHide: true });

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : p))); return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]); };
const full = (type, version, ...parts) => box(type, Buffer.from([version, 0, 0, 0]), ...parts);

// An iPhone-style photo: four HEVC tiles joined by a grid, stored sideways with a "turn me" note.
// Tiles are red, green / blue, white. Once turned upright (90 degrees clockwise): blue, red / white, green.
function heic(dir, target) {
  let config; const tiles = [];
  for (const color of ['red', 'lime', 'blue', 'white']) {
    const mp4 = path.join(dir, 'tile.mp4');
    ff('-f', 'lavfi', '-i', `color=${color}:s=256x256`, '-frames:v', '1', '-c:v', 'libx265', '-x265-params', 'log-level=none:info=0', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', mp4);
    const b = fs.readFileSync(mp4);
    const at = b.indexOf('hvcC') - 4; config = b.subarray(at, at + b.readUInt32BE(at));
    const data = b.indexOf('mdat'); tiles.push(b.subarray(data + 4, data - 4 + b.readUInt32BE(data - 4)));
    fs.rmSync(mp4);
  }
  const grid = Buffer.concat([Buffer.from([0, 0, 1, 1]), u16(512), u16(400)]);
  const datas = [...tiles, grid];
  const ftyp = box('ftyp', 'heic', u32(0), 'mif1heic');
  const meta = (start) => {
    let offset = start;
    const places = datas.map((d, i) => { const p = Buffer.concat([u16(i + 1), u16(0), u16(1), u32(offset), u32(d.length)]); offset += d.length; return p; });
    return full('meta', 0,
      full('hdlr', 0, u32(0), 'pict', Buffer.alloc(12), '\0'),
      full('pitm', 0, u16(5)),
      full('iloc', 0, Buffer.from([0x44, 0]), u16(5), ...places),
      full('iinf', 0, u16(5), ...datas.map((_, i) => full('infe', 2, u16(i + 1), u16(0), i === 4 ? 'grid' : 'hvc1', '\0'))),
      full('iref', 0, box('dimg', u16(5), u16(4), u16(1), u16(2), u16(3), u16(4))),
      box('iprp',
        box('ipco', config, full('ispe', 0, u32(256), u32(256)), full('ispe', 0, u32(512), u32(400)), box('irot', Buffer.from([3]))),
        full('ipma', 0, u32(5), ...[1, 2, 3, 4].map((id) => Buffer.concat([u16(id), Buffer.from([2, 0x81, 2])])), u16(5), Buffer.from([2, 3, 0x84]))));
  };
  const head = ftyp.length + meta(0).length + 8;
  fs.writeFileSync(target, Buffer.concat([ftyp, meta(head), box('mdat', ...datas)]));
}

// Adds a "this photo is sideways" note to a JPG, as a camera would.
function sideways(from, to) {
  const b = fs.readFileSync(from);
  const tiff = Buffer.concat([Buffer.from('MM\0*'), u32(8), u16(1), u16(0x112), u16(3), u32(1), u16(6), u16(0), u32(0)]);
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  fs.writeFileSync(to, Buffer.concat([b.subarray(0, 2), Buffer.from([0xff, 0xe1]), u16(exif.length + 2), exif, b.subarray(2)]));
}

// Notes like a phone's: place, date, phone, serial number and name, with each one easy to search for.
function exif() {
  const data = []; let at = 0;
  const table = (entries, start, next = 0) => {
    const size = 2 + entries.length * 12 + 4, rows = [u16(entries.length)], extra = [];
    let spare = start + size;
    for (const [tag, type, n, value] of entries) {
      const v = Buffer.isBuffer(value) ? value : Buffer.from(value, 'latin1');
      if (v.length <= 4) rows.push(u16(tag), u16(type), u32(n), Buffer.concat([v, Buffer.alloc(4 - v.length)]));
      else { rows.push(u16(tag), u16(type), u32(n), u32(spare)); extra.push(v); spare += v.length; }
    }
    data.push(Buffer.concat([...rows, u32(next), ...extra])); at = spare;
  };
  const words = (tag, text) => [tag, 2, text.length + 1, `${text}\0`], parts = (...n) => Buffer.concat(n.flatMap((v) => [u32(v), u32(1)]));
  const main = (photo, gps) => [words(0x10f, 'Apple'), words(0x110, 'iPhone 17 Pro'), [0x112, 3, 1, u16(6)], words(0x13b, 'Jane Tester'), [0x8769, 4, 1, u32(photo)], [0x8825, 4, 1, u32(gps)]];
  const photo = [words(0x9003, '2026:12:20 15:30:12'), words(0xa431, 'SN12345678')], gps = [words(1, 'S'), [2, 5, 3, parts(6, 55, 30)], words(3, 'E'), [4, 5, 3, parts(79, 51, 36)]];
  table(main(0, 0), 8); const second = at; table(photo, second); const third = at; data.length = 0;
  table(main(second, third), 8); table(photo, second); table(gps, third);
  return Buffer.concat([Buffer.from('MM\0*'), u32(8), ...data]);
}
// Puts those notes into a JPG.
function withNotes(jpg) {
  const body = Buffer.concat([Buffer.from('Exif\0\0'), exif()]);
  return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1]), u16(body.length + 2), body, jpg.subarray(2)]);
}

function make(dir) {
  const f = (name) => path.join(dir, name);
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3'];
  const sound = ['-f', 'lavfi', '-i', 'sine=440:d=3'];
  const h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'];
  ff(...picture, ...sound, ...h264, f('clip 100% %03d é.mp4'));
  ff('-i', f('clip 100% %03d é.mp4'), '-c', 'copy', f('clip.mov'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=361x203:r=30:d=1', '-c:v', 'prores_ks', '-pix_fmt', 'yuv422p10le', f('odd prores.mov'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=1', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', 'log-level=none:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-tag:v', 'hvc1',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', f('iphone hdr.mov'));
  fs.writeFileSync(f('s.srt'), '1\n00:00:00,500 --> 00:00:02,000\nHello\n');
  ff(...picture, ...sound, '-i', f('s.srt'), '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'flac', '-c:s', 'srt', f('movie.mkv'));
  ff(...picture, ...sound, '-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame', f('old.avi'));
  ff(...picture, ...sound, '-c:v', 'libvpx-vp9', '-cpu-used', '8', '-deadline', 'realtime', '-c:a', 'libopus', f('web.webm'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=201x151:r=10:d=2', f('loop.gif'));
  ff(...picture, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('silent.mp4'));
  ff(...sound, f('tone.wav')); ff(...sound, f('tone.mp3')); ff(...sound, '-c:a', 'aac', f('memo.m4a')); ff(...sound, f('album.flac'));
  ff('-f', 'lavfi', '-i', 'color=red:s=200x100,format=rgba,colorchannelmixer=aa=0', '-frames:v', '1', f('see through.png'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=400x300', '-frames:v', '1', f('shot.png'));
  fs.renameSync(f('shot.png'), f('shot 50%d.png'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=400x300', '-frames:v', '1', '-q:v', '2', f('photo.jpg'));
  sideways(f('photo.jpg'), f('sideways.jpg'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=400x300', '-frames:v', '1', '-c:v', 'libwebp', f('web.webp'));
  fs.copyFileSync(f('web.webp'), f('really webp.jpg'));
  heic(dir, f('IMG_0001.HEIC'));
  const small = ['-f', 'lavfi', '-i', 'testsrc2=s=352x288:r=25:d=2'];
  ff(...small, ...sound, '-shortest', '-c:v', 'wmv2', '-c:a', 'wmav2', f('win.wmv'));
  ff(...small, ...sound, '-shortest', '-c:v', 'flv', '-c:a', 'libmp3lame', '-ar', '44100', f('flash.flv'));
  ff(...small, ...sound, '-shortest', '-c:v', 'mpeg2video', '-flags', '+ildct+ilme', '-c:a', 'mp2', f('dvd.mpg'));
  ff(...small, ...sound, '-shortest', '-c:v', 'h263', '-c:a', 'aac', f('phone.3gp'));
  ff(...sound, '-c:a', 'libvorbis', f('game.ogg')); ff(...sound, '-c:a', 'libopus', f('voice.opus')); ff(...sound, '-c:a', 'wmav2', f('song.wma'));
  const still = ['-f', 'lavfi', '-i', 'testsrc2=s=400x300', '-frames:v', '1'];
  ff(...still, '-c:v', 'libaom-av1', '-cpu-used', '8', f('new.avif')); ff(...still, f('scan.tif')); ff(...still, f('paint.bmp'));
  // The smallest real Photoshop file: 40 x 30, plain orange.
  const layer = (v) => Buffer.alloc(1200, v);
  fs.writeFileSync(f('art.psd'), Buffer.concat([Buffer.from('8BPS'), u16(1), Buffer.alloc(6), u16(3), u32(30), u32(40), u16(8), u16(3), u32(0), u32(0), u32(0), u16(0), layer(255), layer(128), layer(0)]));
  const svg = (inside) => `<?xml version="1.0"?>\n<!-- drawn by hand -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${inside}</svg>`;
  fs.writeFileSync(f('logo.svg'), svg('<rect width="100" height="100" fill="#8040ff"/>'));
  fs.writeFileSync(f('sneaky.svg'), svg('<script>fetch("http://127.0.0.1:9/")</script><image href="http://127.0.0.1:9/a.png" width="9" height="9"/><rect width="200" height="100" fill="red"/>'));
  fs.writeFileSync(f('page.svg'), '<html><svg></svg></html>');
  // Left half red, right half blue, so cropping can be proven.
  ff('-f', 'lavfi', '-i', 'color=red:s=320x360:r=30:d=3', '-f', 'lavfi', '-i', 'color=blue:s=320x360:r=30:d=3', ...sound, '-filter_complex', '[0][1]hstack[v]', '-map', '[v]', '-map', '2:a', ...h264, f('halves.mp4'));
  ff('-display_rotation', '90', '-i', f('halves.mp4'), '-c', 'copy', f('upright.mov')); // filmed sideways, as phones do
  ff('-i', f('halves.mp4'), '-vf', 'scale=720:576,setsar=16/11', '-c:v', 'mpeg2video', '-c:a', 'mp2', f('wide dvd.mpg'));
  // Silence, then a loud tone, then silence, so a crop can be proven by ear.
  ff('-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,2),0.8*sin(2*PI*440*t),0)':s=44100:d=3", '-c:a', 'pcm_s24le', f('beep.wav'));
  ff('-i', f('beep.wav'), '-i', f('photo.jpg'), '-map', '0', '-map', '1', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-b:a', '128k', f('beep cover.mp3'));
  ff('-i', f('beep.wav'), '-c:a', 'aac', f('raw.aac')); ff('-i', f('beep.wav'), '-c:a', 'alac', f('apple.m4a'));
  // Things that must be refused.
  fs.writeFileSync(f('virus.mp4'), Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000)]));
  fs.writeFileSync(f('playlist.mp4'), '#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1/x.ts\n');
  fs.writeFileSync(f('page.png'), '<html><script>alert(1)</script></html>');
  fs.writeFileSync(f('broken.mp4'), fs.readFileSync(f('silent.mp4')).subarray(0, 3000));
  return f;
}

// The color at a point of a picture, to prove pictures come out right and not just come out.
function pixel(file, x, y) {
  const copy = file + '.look' + path.extname(file);
  fs.copyFileSync(file, copy);
  try { return [...execFileSync(FFMPEG, ['-v', 'error', '-i', copy, '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true })]; } finally { fs.rmSync(copy); }
}
function describe(file) {
  try { execFileSync(FFMPEG, ['-hide_banner', '-i', file], { stdio: 'pipe', windowsHide: true }); } catch (e) { return String(e.stderr); }
  return '';
}

module.exports = { ff, FFMPEG, make, pixel, describe, exif, withNotes, box, full, u16, u32 };
