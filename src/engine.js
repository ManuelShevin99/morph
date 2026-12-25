// Keeps the list of files: looks at each one as it arrives, converts it when asked, and saves the result.
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { byId, cleanOptions, cleanEdit } = require('./tools');
const { scaled, percentOf, tooLarge } = require('./renderer/shape');
const { kindOf, kindFits, KINDS } = require('./kinds');
const { place, freePath, safeName } = require('./files');
const { parseProbe, toVideo, toAudio, toPicture, toGif, toEdit, fromPixels, toCrop, croppedType, toLook, toSize, resizedType, explain } = require('./recipes');
const { inspect, clean } = require('./privacy');
const { dateInName } = require('./details');
const { picturesToPdf, pdfToPictures, orientation } = require('./pdf');

const HOLD = '.morph-';
const HELD = /^.*[\\/](\.morph-|in-|weigh-)[A-Za-z0-9]{6}[\\/]/; // the folders MorphKit works in
const BUSY = new Set(['queued', 'converting']);
// Refuses playlists and anything else that could point FFmpeg at other files or the internet.
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,gif,mp3,aac,wav,flac,ogg,asf,flv,mpeg,mpegvideo,png_pipe,tiff_pipe,bmp_pipe,psd_pipe,jpeg_pipe,webp_pipe,webp_anim,image2'];

class Problem extends Error {} // its message is already written for people

// What programs say when a folder is closed to them. Some protection makes the folder seem to be missing.
const REFUSED = /Permission denied|EACCES|EPERM|No such file|PDF reader stopped/i;
// FFmpeg, or Windows' own PDF reader, was stopped before it could begin. That has nothing to do with the folder.
const startFailed = (e) => /^spawn/.test(e.syscall || '');
const NOT_STARTED = 'A part of MorphKit was stopped from starting, most likely by your antivirus. Allow MorphKit there, then try again.';
const clear = (hold) => { if (hold) fs.rm(hold, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {}); };
const GONE = 'This file has been moved or deleted.';
const CLOSED = 'MorphKit isn’t allowed to open the original file. Copy it to another folder, then add the copy.';
async function readable(file) {
  try { await (await fs.promises.open(file, 'r')).close(); } catch (e) {
    if (e.code === 'ENOENT') throw new Problem(GONE);
    throw REFUSED.test(e.code) ? new Problem(CLOSED) : e;
  }
}

class Engine extends EventEmitter {
  // drawSvg(bytes, longest side) -> PNG bytes. Vector art is drawn by the app's own sealed-off window.
  // looks: a private folder for preview copies, emptied when the app closes.
  // spares: where files go when the chosen folder is closed to MorphKit, best first.
  constructor({ ffmpeg, drawSvg, looks, upscaler, spares = [] }) {
    super();
    this.spares = spares;
    this.refused = new Map(); // folder -> when it last turned MorphKit away
    this.upscaler = upscaler; // enlarges pictures with AI; see src/upscale
    this.looks = looks || path.join(os.tmpdir(), `morph-looks-${process.pid}-${crypto.randomUUID().slice(0, 8)}`);
    this.ffmpeg = ffmpeg;
    this.drawSvg = drawSvg;
    this.items = new Map();
    this.arrivals = [];
    this.opening = 0;
    this.work = []; // conversions waiting for a turn
    this.running = { heavy: 0, light: 0 };
  }

  view(item) {
    const { id, tool, name, bytes, state, percent, error, outBytes, label, media, after, elsewhere } = item;
    return { id, tool, name, bytes, state, percent, error, outBytes, label, media, elsewhere, compare: Boolean(after) };
  }
  change(item, values) {
    if (this.items.get(item.id) !== item) return;
    Object.assign(item, values);
    this.emit('item', this.view(item));
  }

  /* ---------- Adding ---------- */
  // -> { added, skipped }
  add(toolId, files) {
    const tool = byId.get(toolId);
    let added = 0;
    if (!tool) return { added, skipped: files.length };
    const present = new Set([...this.items.values()].filter((i) => i.tool === toolId && i.state !== 'done').map((i) => i.path.toLowerCase()));
    for (const file of files) {
      let stat = null;
      try { stat = fs.statSync(file); } catch { /* gone */ }
      if (!stat || !stat.isFile() || !tool.accept.includes(path.extname(file).toLowerCase()) || present.has(file.toLowerCase())) continue;
      present.add(file.toLowerCase());
      const item = { id: crypto.randomUUID(), tool: toolId, path: file, name: path.basename(file), bytes: stat.size, state: 'opening', percent: 0, stop: new AbortController() };
      this.items.set(item.id, item);
      this.arrivals.push(item);
      added++;
      this.emit('item', this.view(item));
    }
    this.pumpArrivals();
    return { added, skipped: files.length - added };
  }
  pumpArrivals() {
    while (this.opening < 3 && this.arrivals.length) {
      const item = this.arrivals.shift();
      if (item.stop.signal.aborted) continue;
      this.opening++;
      this.look(item).then((ok) => { if (ok) this.change(item, { state: 'ready' }); })
        .finally(() => { this.opening--; this.pumpArrivals(); });
    }
  }
  // Finds out what the file really is, and for editors how large and how long.
  async look(item) {
    const mark = await stamp(item.path);
    try {
      const kind = await kindOf(item.path).catch((e) => { throw e.code === 'ENOENT' ? new Problem(GONE) : REFUSED.test(e.code) ? new Problem(CLOSED) : e; });
      if (!kindFits(item.path, kind)) throw new Problem(`This file isn’t really ${path.extname(item.path).slice(1).toUpperCase()}, so it can’t be converted.`);
      item.kind = kind;
      item.stamp = mark;
      const { studio } = byId.get(item.tool);
      if (!studio) return !item.stop.signal.aborted;
      item.media = await this.measure(item, studio);
      return !item.stop.signal.aborted;
    } catch (e) {
      if (item.stop.signal.aborted) return false;
      item.kind = null; // nothing to try again: the file itself is the trouble
      this.change(item, { state: 'failed', error: e instanceof Problem ? e.message : startFailed(e) ? NOT_STARTED : explain(e.message) });
      return false;
    }
  }
  // Editors show a file's true size before anything is chosen. 
  async measure(item, studio) {
    if (studio === 'video') {
      const info = await this.probe(item.path, item);
      if (!info.video || !info.video.width) throw new Problem('There’s no picture in this file, only sound.');
      return { width: info.video.shownWidth, height: info.video.shownHeight, duration: info.duration, sound: Boolean(info.audio) };
    }
    if (studio === 'audio') {
      const info = await this.probe(item.path, item);
      if (!info.audio) throw new Problem('There’s no sound in this file.');
      return this.listen(item.path, item.stop);
    }
    if (studio === 'privacy') {
      const found = await inspect(item.path, item.kind), dated = dateInName(item.name);
      if (dated) found.push({ id: 'name', name: 'File name', value: `Contains the date ${dated}` });
      await this.glance(item);
      return { found, video: item.kind === 'mp4' };
    }
    fs.mkdirSync(this.looks, { recursive: true });
    const hold = fs.mkdtempSync(path.join(this.looks, 'in-'));
    try {
      const source = await copyIn(item, hold, 0);
      item.look = path.join(this.looks, `${item.id}.png`);
      const heic = item.kind === 'heic';
      // iPhone photos arrive in tiles, which FFmpeg can join or shrink, but not both at once.
      const { log } = await this.ffmpegRun([...input(item, source), '-frames:v', '1', ...(heic ? [] : ['-vf', "scale='min(3000,iw)':-1"]), item.look], { stop: item, probe: true });
      if (!fs.existsSync(item.look)) throw new Error(log);
      const [head, tail] = log.split(/^Output #0/m);
      const seen = (text) => { const m = /Stream #\d+:\d+.*?Video:.*?, (\d{1,6})x(\d{1,6})/.exec(text || ''); if (!m) throw new Error('corrupt'); return { width: +m[1], height: +m[2] }; };
      const look = seen(tail);
      if (heic) return look;
      const full = seen(head);
      // A photo taken sideways is turned while it's read, so its sides swap.
      const { width: w, height: h } = full, { width: a, height: b } = look;
      return Math.abs(a / b - w / h) <= Math.abs(a / b - h / w) && !(w === h) ? full : { width: h, height: w };
    } finally { fs.rm(hold, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {}); }
  }
  // A small picture of the file, to recognize it by. It can be cleaned without one.
  async glance(item) {
    fs.mkdirSync(this.looks, { recursive: true });
    const hold = fs.mkdtempSync(path.join(this.looks, 'in-')), look = path.join(this.looks, `${item.id}.png`);
    try {
      const video = item.kind === 'mp4', source = video ? item.path : await copyIn(item, hold, 0);
      // iPhone photos arrive in tiles, which FFmpeg can't join and shrink at once.
      await this.ffmpegRun([...input(item, source), '-frames:v', '1', ...(item.kind === 'heic' ? [] : ['-vf', "scale='min(1200,iw)':-1"]), look], { stop: item });
      item.look = look;
    } catch (e) { if (!item.stop.signal.aborted) console.error(String(e.message).slice(-400)); fs.rm(look, { force: true }, () => {}); } finally { fs.rm(hold, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {}); }
  }
  // Listens to the whole sound once: its true length, and how loud each moment is, for drawing.
  listen(file, stop) {
    const RATE = 8000, STEP = 80;
    return new Promise((resolve, reject) => {
      const child = spawn(this.ffmpeg, ['-v', 'error', '-nostdin', ...SAFE_INPUT, '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: stop.signal });
      let log = '', left = Buffer.alloc(0), count = 0, top = 0; const tops = [];
      child.stdout.on('data', (d) => {
        const b = left.length ? Buffer.concat([left, d]) : d, even = b.length & ~1;
        for (let i = 0; i < even; i += 2) { const v = Math.abs(b.readInt16LE(i)); if (v > top) top = v; if (++count % STEP === 0) { tops.push(top); top = 0; } }
        left = Buffer.from(b.subarray(even));
      });
      child.stderr.on('data', (d) => { log = (log + d).slice(-20000); });
      child.on('error', reject);
      child.on('close', () => {
        if (count < STEP) { reject(new Error(log || 'corrupt')); return; }
        const bars = Math.min(800, tops.length), sums = Array.from({ length: bars }, () => 0);
        tops.forEach((v, i) => { const at = Math.floor((i / tops.length) * bars); if (v > sums[at]) sums[at] = v; });
        const most = sums.reduce((a, b) => Math.max(a, b), 1);
        resolve({ duration: count / RATE, peaks: sums.map((v) => Math.round((v / most) * 100)) });
      });
    });
  }
  async resize(item, options, hold, stop, halfway = () => {}) {
    const type = resizedType(item.kind, options), made = path.join(hold, `out.${type}`);
    let source = await copyIn(item, hold, 0);
    if (item.kind === 'heic') { // joined first, then resized
      const flat = path.join(hold, 'flat.png');
      await this.ffmpegRun([...input(item, source), '-frames:v', '1', flat], { stop });
      source = flat;
    }
    halfway();
    await this.ffmpegRun([...input(item, source), ...toSize(item.media, options, type), made], { stop });
    return made;
  }
  async enlarge(item, options, hold, stop, report) {
    if (tooLarge(item.media, options)) throw new Problem(`This picture is already too large for ${options.times}x.${options.times === '4' ? ' Try 2x.' : ''}`);
    if (!this.upscaler || !this.upscaler.available()) throw new Problem('The AI upscaler is missing. Download MorphKit again to get it back.');
    const { width, height } = item.media, times = Number(options.times), big = { width: width * times, height: height * times };
    const type = resizedType(item.kind, options), made = path.join(hold, `out.${type}`), before = path.join(hold, 'before.raw'), after = path.join(hold, 'after.raw');
    const source = await copyIn(item, hold, 0);
    const { log } = await this.ffmpegRun([...input(item, source), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', before], { stop, probe: true });
    if (!fs.existsSync(before) || fs.statSync(before).size !== width * height * 3) throw new Error(log);
    const seeThrough = item.kind !== 'heic' && /Stream #0:\d+.*?Video:.*?\b(rgba|bgra|argb|abgr|ya8|ya16\w*|rgba64\w*|yuva\w+|gbrap\w*|pal8)\b/.test(log.split(/^Output #0/m)[0]);
    await this.upscaler.run({ input: before, output: after, width, height, times, model: options.model, signal: stop.signal, onPercent: (p) => report(p * 0.95) });
    await this.ffmpegRun(['-protocol_whitelist', 'file', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${big.width}x${big.height}`, '-i', after, ...(seeThrough ? input(item, source) : []), ...fromPixels(big, type, seeThrough), made], { stop });
    // A copy for comparing on screen.
    fs.mkdirSync(this.looks, { recursive: true });
    const look = path.join(this.looks, `${item.id}-after.${seeThrough ? 'png' : 'jpg'}`);
    await this.ffmpegRun([...SAFE_INPUT, '-i', made, '-frames:v', '1', '-vf', `scale='min(6000,iw)':-1`, ...(seeThrough ? [] : ['-q:v', '2']), look], { stop });
    item.after = look;
    return made;
  }
  // How big the resized picture will be, found by really making it. Only the newest question matters.
  // -> bytes, or 0 when there is no answer.
  async weigh(id, given) {
    if (this.weighing) this.weighing.abort();
    const item = this.items.get(id), stop = this.weighing = new AbortController();
    if (!item || !item.media || byId.get(item.tool).studio !== 'image') return 0;
    let hold;
    try {
      if ((await stamp(item.path)) !== item.stamp) return 0; // changed since it was added
      fs.mkdirSync(this.looks, { recursive: true });
      hold = fs.mkdtempSync(path.join(this.looks, 'weigh-'));
      stop.signal.throwIfAborted();
      const made = await this.resize(item, cleanOptions(byId.get(item.tool), given), hold, stop);
      return (await fs.promises.stat(made)).size;
    } catch (e) { if (!stop.signal.aborted) console.error(String(e.message).slice(-400)); return 0; } finally {
      if (hold) fs.rm(hold, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {});
    }
  }
  // Makes a copy the window can play. -> true when there is one.
  async prepare(id) {
    const item = this.items.get(id);
    if (!item || !item.media || !/^(video|audio)$/.test(byId.get(item.tool).studio)) return false;
    const sound = byId.get(item.tool).studio === 'audio';
    item.preparing ||= (async () => {
      const file = path.join(this.looks, `${id}.${sound ? 'm4a' : 'mp4'}`);
      item.lookStop = new AbortController();
      const stop = { signal: item.lookStop.signal };
      try {
        fs.mkdirSync(this.looks, { recursive: true });
        await this.ffmpegRun([...SAFE_INPUT, '-i', item.path, ...toLook(await this.probe(item.path, stop), sound), file], { stop });
        item.look = file;
        // Screen recordings often don't say how long they are; the copy does.
        if (!item.media.duration) this.change(item, { media: { ...item.media, duration: (await this.probe(file, stop)).duration } });
        return true;
      } catch (e) { if (!stop.signal.aborted) console.error(String(e.message).slice(-600)); fs.rm(file, { force: true, maxRetries: 5, retryDelay: 200 }, () => {}); return false; }
    })();
    return item.preparing;
  }
  // The file behind a preview.
  lookOf(id, after) {
    const item = this.items.get(id);
    if (!item || !item.media) return null;
    if (after) return item.after || null;
    return item.look || (/^(video|audio)$/.test(byId.get(item.tool).studio) ? item.path : null);
  }

  /* ---------- Converting ---------- */
  start(toolId, options, folder, edits) {
    const tool = byId.get(toolId);
    if (!tool) return 0;
    const items = [...this.items.values()].filter((i) => i.tool === toolId && (i.state === 'ready' || (i.state === 'failed' && i.kind)));
    for (const item of items) item.edit = cleanEdit(edits && Object.hasOwn(edits, item.id) ? edits[item.id] : null);
    if (!items.length) return 0;
    const chosen = cleanOptions(tool, options);
    const groups = tool.to === 'PDF' && chosen.pages === 'one' ? [items] : items.map((i) => [i]);
    for (const group of groups) {
      const stop = new AbortController();
      for (const item of group) { item.stop = stop; item.group = group; this.change(item, { state: 'queued', percent: 0, error: '' }); }
      this.work.push({ tool, options: chosen, folder, items: group, stop });
    }
    this.pump();
    return items.length;
  }
  pump() {
    // One video at a time: each already uses the whole processor. Everything else can overlap.
    for (let i = 0; i < this.work.length;) {
      const lane = this.work[i].tool.category === 'video' || this.work[i].options.method === 'ai' ? 'heavy' : 'light';
      if (this.running[lane] >= (lane === 'heavy' ? 1 : 3)) { i++; continue; }
      const [job] = this.work.splice(i, 1);
      if (job.stop.signal.aborted) continue;
      this.running[lane]++;
      this.run(job).finally(() => { this.running[lane]--; this.pump(); });
    }
  }
  async run(job) {
    const { items, tool, options, stop } = job;
    const all = (values) => items.forEach((i) => this.change(i, values));
    let hold;
    try {
      all({ state: 'converting', percent: 0 });
      // If the file has changed since it was added, it is looked at again.
      for (const item of items) if ((await stamp(item.path)) !== item.stamp && !(await this.look(item))) throw new Problem(item.error);
      stop.signal.throwIfAborted();
      for (const item of items) await readable(item.path);
      const report = (percent) => { const p = Math.min(99, Math.floor(percent)); if (p > items[0].percent) all({ percent: p }); };
      const enter = (parent) => { fs.mkdirSync(parent, { recursive: true }); hold = fs.mkdtempSync(path.join(parent, HOLD)); };
      // Windows can close a folder to apps it doesn't know. That must never cost anyone their file, or
      // send them looking through settings: the next folder is used, and the window says which.
      const homes = this.homes(job.folder);
      while (!hold) {
        try { enter(homes[0]); } catch (e) { this.turnedAway(homes, e); }
      }
      let made;
      try { made = await this.convert({ ...job, hold, report }); } catch (e) {
        if (stop.signal.aborted || e instanceof Problem || startFailed(e) || !REFUSED.test(`${e.code || ''} ${e.message}`)) throw e;
        // Ransomware protection may trust MorphKit in this folder but not FFmpeg. So the work is done in
        // MorphKit's own folder instead, and only the finished file goes to the chosen one.
        console.error(String(e.message).slice(-500));
        clear(hold);
        enter(this.looks);
        made = await this.convert({ ...job, hold, report });
      }
      stop.signal.throwIfAborted();
      // The result must really be what was asked for before it's saved.
      const made0 = path.extname(made[0]).slice(1);
      const want = tool.studio === 'privacy' ? items[0].kind : tool.studio === 'image' ? made0 : tool.studio === 'audio' ? { mp3: 'mpa', m4a: 'mp4', opus: 'ogg' }[made0] || made0 : { MP4: 'mp4', MOV: 'mp4', WEBM: 'mkv', MKV: 'mkv', MP3: 'mpa', M4A: 'mp4' }[tool.to] || tool.to.toLowerCase();
      for (const file of made) if ((await kindOf(file)) !== want) throw new Error('corrupt');
      const ending = !tool.studio ? '' : tool.studio === 'video' ? ' (edited)' : tool.studio === 'audio' ? ' (cropped)' : tool.studio === 'privacy' ? ' (clean)' : ` (${items[0].newSize})`;
      // A new name says nothing about when or where the file was made.
      const base = options.name === 'new' ? `${items[0].media.video ? 'Video' : 'Photo'} ${crypto.randomBytes(4).toString('hex')}` : safeName(path.basename(items[0].path, path.extname(items[0].path))) + ending;
      const outBytes = made.reduce((sum, f) => sum + fs.statSync(f).size, 0);
      let output;
      while (!output) {
        let moved = 0;
        try {
          const target = made.length === 1 ? await place(made[0], homes[0], base) : freePath(homes[0], base, '');
          if (made.length > 1) for (const file of made) { await place(file, target, ''); moved++; }
          output = target;
        } catch (e) {
          if (moved) throw e; // some pages are already there
          this.turnedAway(homes, e);
        }
      }
      items.forEach((i) => { i.output = output; i.elsewhere = homes[0] === job.folder ? '' : homes[0]; });
      items.forEach((i, n) => this.change(i, {
        state: 'done', percent: 100, outBytes,
        label: made.length > 1 ? `${made.length} pictures` : items.length > 1 ? `Page ${n + 1} of ${items.length}` : i.newSize ? i.newSize.replace('x', ' × ') : tool.studio === 'privacy' ? 'Clean' : '',
      }));
    } catch (e) {
      if (stop.signal.aborted) all({ state: 'ready', percent: 0 });
      else {
        if (!(e instanceof Problem)) console.error(String(e.message || e).slice(-1500));
        const failed = items.find((i) => i.state === 'failed');
        const error = e instanceof Problem ? e.message : startFailed(e) ? NOT_STARTED : explain(`${e.code || ''} ${e.message}`);
        items.forEach((i) => { if (i !== failed) this.change(i, { state: failed ? 'ready' : 'failed', percent: 0, error: failed ? '' : error }); });
      }
    } finally {
      clear(hold);
    }
  }

  // The chosen folder, then the spare ones. A folder that said no is left alone for a minute, so that
  // a long list of files doesn't bring a warning from Windows for each.
  homes(folder) {
    const homes = [...new Set([folder, ...this.spares])];
    const open = homes.filter((h) => !(Date.now() - this.refused.get(h) < 60000));
    return open.length ? open : homes;
  }
  // Moves on to the next folder, or gives up when there is none or another folder wouldn't help.
  turnedAway(homes, e) {
    if (homes.length < 2 || e.code === 'ENOSPC') throw e;
    console.error(String(e.message).slice(-500));
    this.refused.set(homes.shift(), Date.now());
  }

  // Makes the new files inside the holding folder and returns where they are.
  async convert({ tool, options, items, hold, report, stop }) {
    const ext = '.' + tool.to.toLowerCase();
    const out = path.join(hold, 'out' + ext);
    const [item] = items;
    if (tool.from === 'PDF') {
      let pages = 0;
      await pdfToPictures(item.path, hold, options.dpi, { signal: stop.signal, onPage: (n, total) => { pages = total; report((n / total) * 70); } });
      const made = [];
      const digits = String(pages).length;
      for (let n = 1; n <= pages; n++) {
        const file = path.join(hold, `Page ${String(n).padStart(digits, '0')}${ext}`);
        const page = path.join(hold, `${n}.png`);
        if (tool.to === 'PNG') fs.renameSync(page, file);
        else { await this.ffmpegRun([...SAFE_INPUT, '-i', page, ...toPicture(tool, { quality: 'best' }), file], { stop }); fs.rmSync(page); }
        made.push(file);
        report(70 + (n / pages) * 30);
      }
      return made;
    }
    if (tool.to === 'PDF') {
      const pictures = [];
      for (const [n, one] of items.entries()) {
        // Most pictures go in untouched. Sideways photos, WEBP and HEIC are redrawn first.
        const untouched = one.kind === 'png' || (one.kind === 'jpg' && orientation(fs.readFileSync(one.path)) === 1);
        if (untouched) pictures.push(one.path);
        else {
          const source = await copyIn(one, hold, n);
          const flat = path.join(hold, `flat-${n}.${one.kind === 'webp' ? 'png' : 'jpg'}`);
          await this.ffmpegRun([...input(one, source), ...(one.kind === 'webp' ? ['-frames:v', '1'] : toPicture({ to: 'JPG' }, { quality: 'best' }, one.kind)), flat], { stop });
          pictures.push(flat);
        }
        report(((n + 1) / items.length) * 40);
      }
      await picturesToPdf({ pictures, output: out, paper: options.paper }, { signal: stop.signal, onPercent: (p) => report(40 + p * 0.6) });
      return [out];
    }
    if (tool.from === 'SVG') {
      if (item.bytes > 3e7) throw new Problem('This drawing is too large to convert.');
      report(20);
      await fs.promises.writeFile(out, await this.drawSvg(await fs.promises.readFile(item.path), Number(options.side) || 0, stop.signal));
      return [out];
    }
    if (tool.studio === 'privacy') {
      const own = path.extname(item.path).toLowerCase(), made = path.join(hold, `out${KINDS[own] === item.kind ? own : `.${item.kind}`}`);
      const left = await clean(item.path, item.kind, made, options, { signal: stop.signal, onPercent: report });
      if (left.length) throw new Problem('Some private details couldn’t be removed, so nothing was saved.');
      return [made];
    }
    if (tool.studio === 'image') {
      dropAfter(item);
      const made = options.method === 'ai' ? await this.enlarge(item, options, hold, stop, report) : await this.resize(item, options, hold, stop, () => report(40));
      const { width, height } = scaled(item.media, percentOf(options));
      item.newSize = `${width}x${height}`;
      return [made];
    }
    if (tool.category === 'image') {
      const source = await copyIn(item, hold, 0);
      await this.ffmpegRun([...input(item, source), ...toPicture(tool, options, item.kind), out], { stop });
      return [out];
    }

    const info = await this.probe(item.path, stop);
    if (tool.studio === 'audio') {
      if (item.edit.from >= item.media.duration) throw new Problem('The start time is past the end of this sound.');
      const type = croppedType(info, options), made = path.join(hold, `out.${type}`);
      const { args, length } = toCrop(info, options, item.edit, type, item.media);
      await this.ffmpegRun([...SAFE_INPUT, '-i', item.path, ...args, made], { stop, seconds: length, report });
      return [made];
    }
    if (tool.category === 'audio') {
      if (!info.audio) throw new Problem('There’s no sound in this file.');
      await this.ffmpegRun([...SAFE_INPUT, '-i', item.path, ...toAudio(info, tool, options), out], { stop, seconds: info.duration, report });
      return [out];
    }
    if (!info.video) throw new Problem('There’s no picture in this file, only sound.');
    if (tool.studio === 'video') {
      if (info.duration && item.edit.from >= info.duration) throw new Problem('The start time is past the end of this video.');
      const { before, args, seconds } = toEdit(info, options, item.edit);
      await this.ffmpegRun([...before, ...SAFE_INPUT, '-i', item.path, ...args, out], { stop, seconds: seconds || item.media.duration, report });
      return [out];
    }
    if (tool.to === 'GIF') {
      const palette = path.join(hold, 'palette.png');
      const { before, first, second, seconds } = toGif(info, options, palette);
      if (info.duration && options.clip.from >= info.duration) throw new Problem('The start time is past the end of this video.');
      await this.ffmpegRun([...before, ...SAFE_INPUT, '-i', item.path, ...first], { stop, seconds, report: (p) => report(p * 0.4) });
      report(40);
      await this.ffmpegRun([...before, ...SAFE_INPUT, '-i', item.path, ...second, out], { stop, seconds, report: (p) => report(40 + p * 0.6) });
      return [out];
    }
    await this.ffmpegRun([...SAFE_INPUT, '-i', item.path, ...toVideo(info, tool, options), out], { stop, seconds: info.duration, report });
    return [out];
  }

  async probe(file, stop) {
    const { log } = await this.ffmpegRun([...SAFE_INPUT, '-i', file], { stop, probe: true });
    const info = parseProbe(log);
    if (!info.video && !info.audio) throw new Error(log);
    return info;
  }
  ffmpegRun(args, { stop, seconds, report, probe }) {
    return new Promise((resolve, reject) => {
      const start = probe ? ['-hide_banner'] : ['-v', 'error', '-nostats', '-progress', 'pipe:1'];
      // FFmpeg reads "%d" in a picture's path as a pattern, and a folder may be called anything. So it
      // works from inside the holding folder, where every name is MorphKit's own.
      const inside = args.map((a) => HELD.exec(a)).find(Boolean);
      if (inside) args = args.map((a) => (a.startsWith(inside[0]) ? a.slice(inside[0].length) : a));
      const child = spawn(this.ffmpeg, [...start, '-nostdin', '-y', ...args], { cwd: inside ? inside[0] : undefined, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: stop.signal || stop.stop.signal });
      let log = '';
      child.stdout.on('data', (d) => {
        const times = [...String(d).matchAll(/out_time_us=(\d+)/g)];
        if (times.length && seconds && report) report((times.at(-1)[1] / 1e6 / seconds) * 100);
      });
      child.stderr.on('data', (d) => { log = (log + d).slice(-20000); });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 || probe ? resolve({ log }) : reject(new Error(log || `FFmpeg stopped (${code})`))));
    });
  }

  /* ---------- Cancelling and tidying ---------- */
  // Stops one file, or everything a tool is doing. Files go back to being ready.
  cancel(id) {
    const item = this.items.get(id);
    if (!item || !BUSY.has(item.state)) return;
    const waiting = item.state === 'queued';
    item.stop.abort();
    if (waiting) item.group.forEach((i) => this.change(i, { state: 'ready', percent: 0 }));
  }
  // Something about a finished file was changed, so it can be made again. The first result is kept.
  again(toolId, id) {
    for (const item of this.items.values()) if (item.tool === toolId && item.state === 'done' && item.media && (!id || item.id === id)) this.change(item, { state: 'ready', percent: 0, label: '', elsewhere: '' });
  }
  remove(id) {
    const item = this.items.get(id);
    if (!item || BUSY.has(item.state)) return false;
    item.stop.abort();
    if (item.lookStop) item.lookStop.abort();
    dropAfter(item);
    if (item.look) fs.rm(item.look, { force: true, maxRetries: 10, retryDelay: 300 }, () => {});
    this.items.delete(id);
    this.emit('removed', id);
    return true;
  }
  active() { return [...this.items.values()].filter((i) => BUSY.has(i.state)); }
  shutdown() {
    if (this.weighing) this.weighing.abort();
    for (const item of this.items.values()) { item.stop.abort(); if (item.lookStop) item.lookStop.abort(); }
    try { fs.rmSync(this.looks, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* cleared at the next start */ }
  }
}

const stamp = async (file) => { try { const s = await fs.promises.stat(file); return `${s.size}-${s.mtimeMs}`; } catch { return 'gone'; } };

// Pictures are copied under a plain name first: FFmpeg reads "%" in a picture's name as a pattern.
async function copyIn(item, hold, n) {
  const copy = path.join(hold, `in-${n}.${item.kind}`);
  try { await fs.promises.copyFile(item.path, copy); } catch (e) { throw REFUSED.test(e.code) ? new Problem(CLOSED) : e; }
  return copy;
}
function dropAfter(item) { if (item.after) fs.rm(item.after, { force: true, maxRetries: 5, retryDelay: 200 }, () => {}); item.after = null; }
const input = (item, source) => [...SAFE_INPUT, '-i', source];

// Holding folders are normally removed right away; these are ones left by a crash or power cut.
function sweep(folder) {
  try {
    for (const name of fs.readdirSync(folder)) if (/^\.morph-[A-Za-z0-9]{6}$/.test(name)) fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  } catch { /* no folder yet */ }
}

module.exports = { Engine, sweep };
