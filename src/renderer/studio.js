/* global drawNav, show, plural, listKinds, $, el, icon, setIcon, blend, clock, seconds, size, toast, morph, shapes, settings, tool, items, rows, keepOptions, mine, calm */
// The large preview beside the workbench: trimming and cropping a video, or resizing a picture.
const edits = new Map(); // id -> { from, to, box } for one video; everything else applies to every file
let openId = null;
let wanted = true; // false once someone goes back to the tools
let loaded = '';
let tried = false;

const editOf = (id) => { if (!edits.has(id)) edits.set(id, { from: 0, to: 0, box: null }); return edits.get(id); };
const current = () => { const i = items.get(openId); return i && i.tool === tool.id && i.media ? i : null; };
const choices = () => settings.options[tool.id];
const mediaUrl = (id, extra = '') => `morph-media://view/${id}${extra}`;

// A finished file can be made again once something about it has changed.
function touched(id) {
  if (mine().some((i) => i.state === 'done' && (!id || i.id === id))) morph.again(tool.id, id);
}

function syncStudio() {
  if (!tool.studio) openId = null;
  else if (!current()) { const next = mine().filter((i) => i.media).at(-1); openId = next ? next.id : null; }
  const item = current();
  const on = Boolean(tool.studio && wanted);
  document.body.classList.toggle('studio-on', on);
  document.querySelector('.library').inert = on;
  $('studio').inert = !on;
  for (const [id, row] of rows) row.classList.toggle('shown', on && id === openId);
  if (!on) $('clip').pause();
  if (tool.studio) $('studio').dataset.kind = tool.studio;
  $('studio').classList.toggle('empty', !item);
  if (item) drawStudio(item); else { unload(); drawEmpty(); }
  drawNav();
  drawScale();
}
// An editor's page before it has a file.
function drawEmpty() {
  if (!tool.studio || current()) return;
  const what = { image: 'a picture', video: 'a video', audio: 'a sound', privacy: 'a photo or video' }[tool.studio];
  const checking = mine().some((i) => i.state === 'scanning');
  $('studio-name').textContent = $('studio-name').title = tool.name;
  $('studio-sum').textContent = '';
  $('empty-title').textContent = checking ? 'Scanning for threats' : `Drop ${what} here`;
  $('empty-text').textContent = checking ? 'It opens as soon as it’s safe.' : `or click to choose. Takes ${tool.takes}.`;
}
function openStudio(id) { openId = id; wanted = true; syncStudio(); }
function leaveStudio() { if (wanted) { wanted = false; syncStudio(); } }

function unload() {
  loaded = '';
  stripTurn++;
  $('clip').pause();
  $('clip').removeAttribute('src');
  $('clip').load();
  $('still').removeAttribute('src');
  $('after').removeAttribute('src');
  $('report-look').removeAttribute('src');
  $('studio').classList.remove('comparing');
}

function drawStudio(item) {
  const video = tool.studio === 'video', audio = tool.studio === 'audio';
  $('studio-name').textContent = $('studio-name').title = item.name;
  if (loaded !== item.id) {
    unload();
    loaded = item.id;
    tried = false;
    $('stage').classList.remove('ready');
    $('stage-note').textContent = 'Opening preview';
    if (tool.studio === 'privacy') $('report-look').src = mediaUrl(item.id); else if (video) { $('clip').src = mediaUrl(item.id); $('strip').replaceChildren(); $('trim-reset').textContent = 'Whole video'; } else if (audio) { $('clip').src = mediaUrl(item.id); $('strip').replaceChildren(el('canvas', 'on')); $('trim-reset').textContent = 'Whole sound'; } else $('still').src = mediaUrl(item.id);
  }
  layout();
  if (video || audio) drawTrim();
}

/* ---------- Fitting the preview into the space ---------- */
function layout() {
  const item = current();
  if (!item) return;
  const { media } = item;
  if (tool.studio === 'privacy') { drawReport(item); return; }
  if (tool.studio === 'audio') {
    const { from, to } = editOf(item.id);
    $('clip').muted = false;
    $('studio-sum').textContent = `${short(media.duration)}  →  ${short((to || media.duration) - from)}`;
    drawWave(item);
    return;
  }
  const room = $('stage').getBoundingClientRect();
  if (!room.width) return;
  const fit = (w, h) => { const by = Math.min(room.width / w, room.height / h); return [w * by, h * by]; };
  const put = (node, w, h) => { node.style.width = `${w}px`; node.style.height = `${h}px`; };

  if (tool.studio === 'image') {
    // The outline is the size now; the picture is drawn at its new size beside it, to the same scale.
    const next = shapes.scaled(media, shapes.percentOf(choices()));
    if (compare(item)) {
      const [w, h] = fit(media.width, media.height);
      put($('frame'), w, h);
      lens.most = clamp((next.width / w) * 2, 2, 24);
      lookCloser();
      $('studio-sum').textContent = `${media.width} × ${media.height}  →  ${next.width} × ${next.height}  ·  Scroll to zoom`;
      drawScale();
      return;
    }
    const by = Math.min(room.width / Math.max(media.width, next.width), room.height / Math.max(media.height, next.height));
    put($('frame'), next.width * by, next.height * by);
    put($('was'), media.width * by, media.height * by);
    $('studio-sum').textContent = `${media.width} × ${media.height}  →  ${next.width} × ${next.height}`;
    drawScale();
    return;
  }
  const edit = editOf(item.id), o = choices();
  const { out, whole } = shapes.frame(media, o, edit.box);
  const [w, h] = whole ? fit(out.width, out.height) : fit(media.width, media.height);
  put($('frame'), w, h);
  $('frame').dataset.edges = whole ? o.edges : '';
  $('crop').hidden = whole;
  const box = edit.box || shapes.middle(media, o.shape);
  Object.assign($('crop').style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
  $('clip').muted = o.sound === 'remove';
  const long = (edit.to || media.duration) - edit.from;
  $('studio-sum').textContent = `${media.width} × ${media.height}  →  ${out.width} × ${out.height}${media.duration ? `  ·  ${short(long)}` : ''}`;
  if (whole) paintBackdrop();
}

/* ---------- What a file gives away ---------- */
function drawReport({ media, state }) {
  const { found, video } = media, o = choices(), done = state === 'done', what = video ? 'video' : 'photo';
  const stays = (id) => (id === 'when' && o.date === 'keep') || (id === 'name' && o.name === 'keep');
  const kept = found.filter((d) => stays(d.id)).length, going = found.length - kept;
  $('studio-sum').textContent = '';
  $('report-title').textContent = done ? (going ? `${plural(going, 'private detail')} removed` : 'Your clean copy is ready') : found.length ? `This ${what} gives away ${plural(found.length, 'thing')}` : `Nothing private found in this ${what}`;
  $('report-text').textContent = done ? `The ${video ? 'picture and sound are' : 'picture is'} exactly the same. Your original still has everything.` : found.length ? `Anyone you send it to can read this. What the ${what} shows isn’t checked.` : `What the ${what} shows isn’t checked.`;
  $('report-list').replaceChildren(...found.map((d) => {
    const stay = stays(d.id), card = el('li', `fact${stay ? ' stays' : ''}`), words = el('strong', '', d.value), fate = el('span', 'fate');
    words.title = d.value;
    fate.append(icon(stay ? 'alert' : done ? 'check' : 'close'), el('span', '', stay ? 'Stays in the copy' : done ? 'Removed' : 'Will be removed'));
    card.append(el('em', '', d.name), words, fate);
    return card;
  }));
}

// The sound as bars. Fades are drawn into it, so the shape on screen is the sound that gets saved.
function drawWave({ id, media }) {
  const c = $('strip').querySelector('canvas'), w = $('track').clientWidth, h = $('track').clientHeight;
  if (!c || !w || !h) return;
  const dots = devicePixelRatio || 1;
  c.width = Math.round(w * dots); c.height = Math.round(h * dots);
  const g = c.getContext('2d'), edit = editOf(id), end = edit.to || media.duration, { fade } = choices();
  g.scale(dots, dots);
  g.fillStyle = g.createLinearGradient(0, 0, w, 0);
  g.fillStyle = (() => { const l = g.createLinearGradient(0, 0, w, 0); l.addColorStop(0, '#7440ff'); l.addColorStop(1, '#b35cf8'); return l; })();
  const count = Math.max(1, Math.floor(w / 5)), { peaks } = media;
  g.beginPath();
  for (let i = 0; i < count; i++) {
    const a = Math.floor((i / count) * peaks.length), b = Math.max(a + 1, Math.floor(((i + 1) / count) * peaks.length));
    let top = 0;
    for (let n = a; n < b; n++) top = Math.max(top, peaks[n]);
    const at = ((i + 0.5) / count) * media.duration;
    if (at >= edit.from && at <= end) top *= shapes.loudness(at - edit.from, end - edit.from, fade);
    const tall = Math.max(3, (top / 100) * (h - 28));
    g.roundRect(i * (w / count) + 1, (h - tall) / 2, 3, tall, 1.5);
  }
  g.fill();
}

/* ---------- Before and after ---------- */
// Both pictures lie on top of each other and move as one; the divider decides how much of each shows.
const lens = { zoom: 1, x: 0, y: 0, cut: 50, most: 2 };
function compare(item) {
  const on = item.state === 'done' && item.compare;
  $('studio').classList.toggle('comparing', on);
  if (!on) { $('after').removeAttribute('src'); $('still').style.transform = ''; return false; }
  const src = mediaUrl(item.id, `?after=${item.outBytes}`);
  if ($('after').getAttribute('src') !== src) { $('after').src = src; Object.assign(lens, { zoom: 1, x: 0, y: 0, cut: 50 }); }
  return true;
}
function lookCloser() {
  const w = $('frame').clientWidth, h = $('frame').clientHeight;
  lens.zoom = clamp(lens.zoom, 1, lens.most);
  lens.x = clamp(lens.x, w - w * lens.zoom, 0); lens.y = clamp(lens.y, h - h * lens.zoom, 0);
  for (const id of ['still', 'after']) $(id).style.transform = `translate(${lens.x}px, ${lens.y}px) scale(${lens.zoom})`;
  $('frame').style.setProperty('--cut', `${lens.cut}%`);
  $('divider').setAttribute('aria-valuenow', Math.round(lens.cut));
}
function zoomAt(x, y, zoom) {
  const next = clamp(zoom, 1, lens.most), by = next / lens.zoom;
  lens.x = x - (x - lens.x) * by; lens.y = y - (y - lens.y) * by; lens.zoom = next;
  lookCloser();
}
function startCompare() {
  const comparing = () => $('studio').classList.contains('comparing');
  const at = (e) => { const r = $('frame').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r.width]; };
  $('frame').addEventListener('wheel', (e) => { if (!comparing()) return; e.preventDefault(); const [x, y] = at(e); zoomAt(x, y, lens.zoom * Math.exp(-e.deltaY / 400)); }, { passive: false });
  $('frame').addEventListener('dblclick', (e) => { if (!comparing()) return; const [x, y] = at(e); zoomAt(x, y, lens.zoom > 1.05 ? 1 : lens.most / 2); });
  $('frame').addEventListener('pointerdown', (e) => {
    if (!comparing() || e.button) return;
    e.preventDefault();
    const node = $('frame'), sliding = Boolean(e.target.closest('.divider')), [x0, y0, wide] = at(e), first = { ...lens };
    if (sliding) $('divider').focus({ preventScroll: true });
    node.setPointerCapture(e.pointerId);
    const move = (m) => { const [x, y] = at(m); if (sliding) lens.cut = clamp(first.cut + ((x - x0) / wide) * 100, 0, 100); else { lens.x = first.x + x - x0; lens.y = first.y + y - y0; } lookCloser(); };
    const end = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', move); node.removeEventListener('lostpointercapture', end); };
    node.addEventListener('pointermove', move); node.addEventListener('pointerup', move); node.addEventListener('lostpointercapture', end);
  });
  $('divider').onkeydown = (e) => { const by = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (by) { e.preventDefault(); lens.cut = clamp(lens.cut + by, 0, 100); lookCloser(); } };
}

/* ---------- Cropping ---------- */
function setBox(item, box) {
  const whole = box.w > 0.995 && box.h > 0.995;
  editOf(item.id).box = whole ? null : box;
  layout();
}
function startCrop(e) {
  const item = current();
  if (!item || e.button) return;
  e.preventDefault();
  $('crop').focus({ preventScroll: true });
  const corner = e.target.dataset.corner; // "nw", "ne", "sw", "se", or nothing to move the whole box
  const area = $('frame').getBoundingClientRect();
  const first = { ...(editOf(item.id).box || shapes.middle(item.media, choices().shape)) };
  const k = shapes.slope(item.media, choices().shape);
  const at = { x: e.clientX, y: e.clientY };
  $('crop').setPointerCapture(e.pointerId);
  $('crop').classList.add('held');
  const move = (m) => {
    const dx = (m.clientX - at.x) / area.width, dy = (m.clientY - at.y) / area.height;
    if (!corner) { setBox(item, { ...first, x: clamp(first.x + dx, 0, 1 - first.w), y: clamp(first.y + dy, 0, 1 - first.h) }); return; }
    // The opposite corner stays where it is.
    const left = corner.includes('w'), top = corner.includes('n');
    const ax = left ? first.x + first.w : first.x, ay = top ? first.y + first.h : first.y;
    const roomX = left ? ax : 1 - ax, roomY = top ? ay : 1 - ay;
    let w = clamp(first.w + (left ? -dx : dx), 0.08, roomX), h = clamp(first.h + (top ? -dy : dy), 0.08, roomY);
    if (k) { w = Math.min(Math.max(w, h * k), roomX, roomY * k); h = w / k; }
    setBox(item, { x: left ? ax - w : ax, y: top ? ay - h : ay, w, h });
  };
  const end = (u) => {
    if (u.type === 'pointerup') move(u);
    $('crop').classList.remove('held');
    $('crop').removeEventListener('pointermove', move);
    $('crop').removeEventListener('pointerup', end);
    $('crop').removeEventListener('pointercancel', end);
    touched(item.id);
  };
  $('crop').addEventListener('pointermove', move);
  $('crop').addEventListener('pointerup', end);
  $('crop').addEventListener('pointercancel', end);
}
const clamp = (v, low, high) => Math.min(Math.max(v, low), Math.max(low, high));

// Behind a video that doesn't fill its new shape: the same picture, soft and out of focus.
let painting = false;
function paintBackdrop() {
  if (painting) return;
  painting = true;
  const paint = () => {
    if ($('frame').dataset.edges !== 'blur' || !document.body.classList.contains('studio-on')) { painting = false; return; }
    const c = $('backdrop'), v = $('clip');
    const wide = c.clientWidth / Math.max(1, c.clientHeight);
    c.width = 96; c.height = Math.max(1, Math.round(96 / wide));
    if (v.videoWidth) {
      const by = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
      c.getContext('2d').drawImage(v, (c.width - v.videoWidth * by) / 2, (c.height - v.videoHeight * by) / 2, v.videoWidth * by, v.videoHeight * by);
    }
    setTimeout(() => requestAnimationFrame(paint), v.paused ? 160 : 30);
  };
  paint();
}

/* ---------- Trimming ---------- */
const short = (s) => clock(Math.round(s * 10) / 10);
const lasts = () => { const i = current(); return i ? i.media.duration : 0; };
const LEAST = 0.2;
function drawTrim() {
  const item = current(), total = lasts();
  if (!item) return;
  $('trim').hidden = !total;
  if (!total) return;
  const edit = editOf(item.id), end = edit.to || total;
  $('trim').style.setProperty('--from', edit.from / total);
  $('trim').style.setProperty('--to', end / total);
  for (const [node, value, name] of [[$('grip-from'), edit.from, 'Start'], [$('grip-to'), end, 'End']]) {
    node.setAttribute('aria-valuemin', 0); node.setAttribute('aria-valuemax', total); node.setAttribute('aria-valuenow', value);
    node.setAttribute('aria-valuetext', `${name} ${short(value)}`);
  }
  if (document.activeElement !== $('time-from')) $('time-from').value = short(edit.from);
  if (document.activeElement !== $('time-to')) $('time-to').value = short(end);
  $('trim-reset').classList.toggle('on', Boolean(edit.from || edit.to));
}
function setTrim(which, value, look = true) {
  const item = current(), total = lasts();
  if (!item || !total) return;
  const edit = editOf(item.id), end = edit.to || total;
  if (which === 'from') edit.from = clamp(value, 0, end - LEAST);
  else { const to = clamp(value, edit.from + LEAST, total); edit.to = to >= total - 0.02 ? 0 : to; }
  drawTrim();
  layout();
  if (look) seek(which === 'from' ? edit.from : Math.max(edit.from, (edit.to || total) - 0.05));
}
// Asking for a new moment before the last one has arrived only makes video stutter, so the newest waits.
let nextSeek = null;
function seek(time) {
  if ($('clip').seeking) { nextSeek = time; return; }
  $('clip').currentTime = time;
  $('trim').style.setProperty('--at', time / lasts());
}
function startGrip(e, which) {
  if (e.button) return;
  e.preventDefault();
  $('clip').pause();
  const node = e.currentTarget, track = $('track').getBoundingClientRect(), item = current();
  const off = e.clientX - (node.getBoundingClientRect().left + node.offsetWidth / 2); // where on the grip it was taken
  node.focus({ preventScroll: true });
  node.setPointerCapture(e.pointerId);
  const move = (m) => setTrim(which, ((m.clientX - off - track.left) / track.width) * lasts());
  const end = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', move); node.removeEventListener('lostpointercapture', end); touched(item.id); };
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', move); // a quick release still lands where it was let go
  node.addEventListener('lostpointercapture', end);
}
function play() {
  const item = current();
  if (!item || tool.studio === 'image' || !$('stage').classList.contains('ready')) return;
  if (!$('clip').paused) { $('clip').pause(); return; }
  const edit = editOf(item.id), end = edit.to || lasts();
  if ($('clip').currentTime < edit.from - 0.05 || $('clip').currentTime >= end - 0.06) $('clip').currentTime = edit.from;
  $('clip').play().catch(() => {});
}
function follow() {
  const item = current();
  if (!item || $('clip').paused) return;
  const edit = editOf(item.id), end = edit.to || lasts();
  if ($('clip').currentTime >= end) $('clip').currentTime = edit.from; // plays the kept part round and round
  $('trim').style.setProperty('--at', clamp($('clip').currentTime / lasts(), 0, 1));
  $('clip').volume = tool.studio === 'audio' ? shapes.loudness(clamp($('clip').currentTime - edit.from, 0, end - edit.from), end - edit.from, choices().fade) : 1;
  requestAnimationFrame(follow);
}
// Small pictures along the timeline, taken one by one by a second, silent player.
let stripTurn = 0;
async function drawStrip(src) {
  const turn = ++stripTurn, total = lasts(), v = el('video');
  if (!total) return;
  v.muted = true; v.preload = 'auto';
  const wait = (name) => new Promise((ok, no) => { const t = setTimeout(no, 6000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', no, { once: true }); });
  try {
    const first = wait('loadeddata'); v.src = src; await first;
    const count = Math.max(4, Math.min(16, Math.round($('track').clientWidth / (56 * (v.videoWidth / v.videoHeight)))));
    const cells = Array.from({ length: count }, () => { const c = el('canvas'); c.height = 112; c.width = Math.round(($('track').clientWidth / count) * 2); return c; });
    $('strip').replaceChildren(...cells);
    for (const [n, c] of cells.entries()) {
      const there = wait('seeked'); v.currentTime = ((n + 0.5) / count) * total; await there;
      if (turn !== stripTurn) return;
      const by = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
      c.getContext('2d').drawImage(v, (c.width - v.videoWidth * by) / 2, (c.height - v.videoHeight * by) / 2, v.videoWidth * by, v.videoHeight * by);
      c.classList.add('on');
    }
  } catch { /* the timeline works without pictures */ } finally { v.removeAttribute('src'); v.load(); }
}

/* ---------- Resizing a picture ---------- */
// The marks sit at equal distances, and the slider moves smoothly between them.
const MARKS = [10, 25, 50, 100, 200, 400];
const toPercent = (p) => {
  const at = (p / 1000) * (MARKS.length - 1), i = Math.min(MARKS.length - 2, Math.floor(at));
  const v = MARKS[i] * (MARKS[i + 1] / MARKS[i]) ** (at - i);
  return Math.abs(p - 600) < 10 ? 100 : Math.round(v);
};
const toPlace = (v) => {
  if (v <= MARKS[0]) return 0;
  const i = Math.min(MARKS.length - 2, MARKS.findLastIndex((m) => m <= v));
  return ((i + Math.log(v / MARKS[i]) / Math.log(MARKS[i + 1] / MARKS[i])) / (MARKS.length - 1)) * 1000;
};
const mega = ({ width, height }) => { const m = (width * height) / 1e6; return `${m < 0.1 ? m.toFixed(2) : m.toFixed(1)} MP`; };
// File sizes of pictures at their new size, measured once the slider rests.
const weights = new Map();
let weighTimer, asked = '';
function weight(item, next) {
  // With AI the exact size is only known afterwards; the same picture resized the usual way comes close.
  const o = choices(), { format } = o, percent = shapes.percentOf(o), ai = o.method === 'ai';
  if (ai && item.state === 'done' && item.compare) return ` · ${size(item.outBytes)}`;
  const key = `${item.id} ${next.width}x${next.height} ${format}`;
  if (weights.has(key)) { clearTimeout(weighTimer); asked = ''; return weights.get(key) ? ` · ${ai ? '~' : ''}${size(weights.get(key))}` : ''; }
  if (asked !== key) {
    asked = key;
    clearTimeout(weighTimer);
    weighTimer = setTimeout(async () => {
      const bytes = await morph.weigh(item.id, { method: 'plain', percent, format });
      if (asked !== key) return; // the slider has moved on
      weights.set(key, bytes);
      drawScale();
    }, 180);
  }
  return ' · …';
}
let scale = null; // the parts of the resize control that is on screen
function scaleField(box) {
  const side = (name) => { const b = el('div', 'fact'), words = el('strong'), more = el('span'); b.append(el('em', '', name), words, more); return { b, words, more }; };
  const now = side('Actual size'), next = side('New size');
  const facts = el('div', 'facts');
  facts.append(now.b, next.b);
  const range = el('input', 'range');
  Object.assign(range, { type: 'range', min: 0, max: 1000, step: 1 });
  range.setAttribute('aria-label', 'Size');
  range.oninput = () => setScale(toPercent(Number(range.value)));
  range.onchange = () => { keepOptions(); touched(); };
  // Arrow keys move by whole percents, which mean more than steps of the slider.
  range.onkeydown = (e) => { const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (by) { e.preventDefault(); setScale(Math.round(choices().percent) + by * (e.shiftKey ? 10 : 1)); keepOptions(); touched(); } };
  const marks = el('div', 'marks');
  for (const v of MARKS) { const b = el('button', '', `${v}%`); b.dataset.value = v; b.style.setProperty('--at', toPlace(v) / 1000); b.onclick = () => { setScale(v); keepOptions(); touched(); }; marks.append(b); }
  const exact = el('div', 'clip');
  const field = (name, key) => {
    const label = el('label', '', name), input = el('input');
    input.inputMode = 'numeric';
    input.onchange = () => {
      const item = current(), v = Number(input.value.replace(/[^\d.]/g, ''));
      if (item && v >= 1) setScale((v / item.media[key]) * 100); else if (item) toast('Write a size in pixels, like 1080.');
      drawScale(); keepOptions(); touched();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    label.append(input, el('span', '', 'px'));
    exact.append(label);
    return input;
  };
  scale = { box, now, next, range, marks, width: field('Width', 'width'), height: field('Height', 'height'), hint: box.querySelector('.option-head span:last-child') };
  box.append(facts, range, marks, exact);
}
function setScale(percent) {
  choices().percent = clamp(Math.round(percent * 1e4) / 1e4, 1, 400);
  drawScale();
  layout();
}
function drawScale() {
  if (tool.studio !== 'image' || !scale) return;
  const item = current(), ai = choices().method === 'ai', percent = shapes.percentOf(choices()), large = item && shapes.tooLarge(item.media, choices());
  scale.box.classList.toggle('fixed', ai);
  if (toPercent(Number(scale.range.value)) !== percent) scale.range.value = toPlace(percent); // left alone while it's being dragged
  scale.range.style.setProperty('--fill', `${toPlace(percent) / 10}%`);
  scale.range.setAttribute('aria-valuetext', `${Math.round(percent)} percent`);
  scale.hint.textContent = ai ? (item && item.state === 'done' && item.compare ? 'Drag the line to compare' : 'New detail is the AI’s best guess') : percent > 100 ? `${Math.round(percent)}%. Larger, but no new detail` : `${Math.round(percent)}%`;
  for (const b of scale.marks.children) b.setAttribute('aria-pressed', Math.abs(Number(b.dataset.value) - percent) < 0.5);
  const next = item && shapes.scaled(item.media, percent);
  scale.now.words.textContent = item ? `${item.media.width} × ${item.media.height}` : '–';
  scale.now.more.textContent = item ? `${mega(item.media)} · ${size(item.bytes)}` : 'Add a picture';
  scale.next.words.textContent = large ? 'Too large' : next ? `${next.width} × ${next.height}` : `${Math.round(percent)}%`;
  scale.next.more.textContent = large ? (choices().times === '4' ? 'Try 2x' : 'Already very big') : next ? mega(next) + weight(item, next) : 'of its size';
  for (const key of ['width', 'height']) { scale[key].disabled = !item; if (document.activeElement !== scale[key] || !item) scale[key].value = next ? next[key] : ''; }
}

/* ---------- Wiring ---------- */
function startStudio() {
  startCompare();
  $('studio-back').onclick = () => { leaveStudio(); show('all'); };
  $('crop').onpointerdown = startCrop;
  $('crop').onkeydown = (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const item = current();
    if (!step || !item) return;
    e.preventDefault();
    const box = editOf(item.id).box || shapes.middle(item.media, choices().shape), by = e.shiftKey ? 0.05 : 0.01;
    setBox(item, { ...box, x: clamp(box.x + step[0] * by, 0, 1 - box.w), y: clamp(box.y + step[1] * by, 0, 1 - box.h) });
    touched(item.id);
  };
  for (const which of ['from', 'to']) {
    const grip = $(`grip-${which}`), input = $(`time-${which}`);
    grip.onpointerdown = (e) => startGrip(e, which);
    grip.onkeydown = (e) => {
      const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key], item = current();
      if (!by || !item) return;
      e.preventDefault();
      setTrim(which, (which === 'from' ? editOf(item.id).from : editOf(item.id).to || lasts()) + by * (e.shiftKey ? 1 : 0.1));
      touched(item.id);
    };
    input.onchange = () => {
      const v = seconds(input.value);
      if (Number.isNaN(v)) toast('Write times like 0:05 or 1:30.'); else { setTrim(which, v); touched(openId); }
      input.blur(); drawTrim();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
  }
  $('trim-reset').onclick = () => { const item = current(); if (!item) return; Object.assign(editOf(item.id), { from: 0, to: 0 }); drawTrim(); layout(); touched(item.id); };
  $('track').onpointerdown = (e) => {
    if (e.target.closest('.grip') || e.button) return;
    const track = $('track').getBoundingClientRect();
    const go = (m) => seek(clamp((m.clientX - track.left) / track.width, 0, 0.999) * lasts());
    $('track').setPointerCapture(e.pointerId);
    go(e);
    $('track').onpointermove = go;
    $('track').onlostpointercapture = () => { $('track').onpointermove = null; };
  };
  $('play').onclick = play;
  addEventListener('keydown', (e) => {
    if (e.key === ' ' && document.body.classList.contains('studio-on') && !e.target.closest('input, button')) { e.preventDefault(); play(); }
  });

  const v = $('clip');
  const drawPlay = () => { setIcon($('play'), v.paused ? 'play' : 'pause'); $('play').title = v.paused ? 'Play' : 'Pause'; $('play').setAttribute('aria-label', $('play').title); };
  v.onplay = () => { drawPlay(); follow(); };
  v.onpause = drawPlay;
  v.onended = () => { const item = current(); if (item) { v.currentTime = editOf(item.id).from; v.play().catch(() => {}); } };
  v.onseeked = () => { if (nextSeek === null) return; const t = nextSeek; nextSeek = null; seek(t); };
  // Some videos can't be played by the window. Then MorphKit makes a small copy, just for looking at.
  const instead = async () => {
    const id = loaded;
    if (!id || !v.getAttribute('src')) return;
    const sorry = () => { if (tool.studio === 'audio') toast('This sound can’t be played here, but it can still be exported.'); else $('stage-note').textContent = 'This video can’t be previewed, but it can still be exported.'; };
    if (tried) { sorry(); return; }
    tried = true;
    $('stage').classList.remove('ready');
    $('stage-note').textContent = 'Preparing a preview';
    const ok = await morph.prepare(id);
    if (loaded !== id) return;
    if (ok) v.src = mediaUrl(id, '?copy'); else sorry();
  };
  v.onerror = instead;
  v.onloadeddata = () => {
    if (tool.studio === 'audio') {
      // Some sounds misreport their length, which would make the playhead drift. A fresh copy doesn't.
      if (!tried && !(Math.abs(v.duration - lasts()) < 0.5)) { instead(); return; }
      $('stage').classList.add('ready');
      seek(editOf(loaded).from);
      return;
    }
    if (!v.videoWidth || (!lasts() && !tried)) { instead(); return; }
    $('stage').classList.add('ready');
    layout(); drawTrim(); seek(editOf(loaded).from); drawStrip(v.src);
  };
  $('report-look').onload = () => { $('report').classList.add('seen'); };
  $('report-look').onerror = () => { $('report').classList.remove('seen'); };
  $('still').onload = () => { $('stage').classList.add('ready'); layout(); };
  $('still').onerror = () => { if ($('still').getAttribute('src')) $('stage-note').textContent = 'This picture can’t be previewed, but it can still be resized.'; };
  const watch = new ResizeObserver(layout);
  watch.observe($('stage')); watch.observe($('track'));
  drawPlay();
}
