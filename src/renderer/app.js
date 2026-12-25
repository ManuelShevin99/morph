/* global morph, search, startStudio, syncStudio, openStudio, leaveStudio, scaleField, edits, touched, layout */
const $ = (id) => document.getElementById(id);
const el = (tag, className = '', text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  svg.classList.add('icon'); svg.setAttribute('aria-hidden', 'true'); use.setAttribute('href', `#i-${name}`); svg.append(use);
  return svg;
};
const setIcon = (button, name) => button.querySelector('use').setAttribute('href', `#i-${name}`);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const SPRING = 'cubic-bezier(.32, .72, 0, 1)';

let tools = [], categories = [], settings, tool;
let view = 'all';
let pending = null; // files dropped that the open converter can't take
const items = new Map(); // id -> latest news about a file
const rows = new Map(); // id -> its row
const cards = new Map();

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const size = (n) => (n < 1000 ? `${n} bytes` : n < 999500 ? `${Math.round(n / 1000)} KB` : n < 999.5e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const extension = (name) => (/\.[^.]+$/.exec(name) || [''])[0].toLowerCase();
const accepts = (t, file) => t.accept.includes(extension(file.name));
const mine = () => [...items.values()].filter((i) => i.tool === tool.id);
// An editor names its own work, and enlarging with AI is a different job from resizing.
const verbs = () => (tool.studio === 'image' && settings.options[tool.id].method === 'ai' ? ['Upscale', 'Upscaling'] : [tool.does || 'Convert', tool.doing || 'Converting']);
const busy = (i) => i.state === 'queued' || i.state === 'converting';

let toastTimer;
function toast(text, time = 3600) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), time);
}
// Swaps words with a short soft blend. Starting again mid-way is fine.
function blend(node, change) {
  change();
  if (!calm.matches) node.animate([{ opacity: 0, filter: 'blur(5px)', transform: 'translateY(5px)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 340, easing: SPRING });
}

/* ---------- Library ---------- */
function buildNav() {
  const plain = [{ id: 'all', name: 'All tools' }, ...categories], editors = tools.filter((t) => t.studio);
  for (const { id, name, studio } of [...plain, ...editors]) {
    if (id === editors[0].id) $('nav').append(el('h2', 'nav-label', 'Editors'));
    const b = el('button', 'nav-item');
    b.dataset.view = id;
    b.title = name;
    b.append(icon(id), el('span', '', name));
    if (!studio) b.append(el('b', '', id === 'all' ? tools.length : tools.filter((t) => t.category === id && !t.studio).length));
    b.setAttribute('aria-label', name);
    b.onclick = () => { $('search').value = ''; endPending(); if (studio) choose(id); else { leaveStudio(); show(id); } };
    $('nav').append(b);
  }
}
function buildCards() {
  for (const t of tools) {
    const card = el('button', 'card');
    const pair = el('span', 'pair');
    if (t.name) { card.classList.add('named'); pair.append(el('span', '', t.name)); } else pair.append(el('span', '', t.from), icon('arrow'), el('span', 'sr', 'to'), el('span', '', t.to));
    card.append(pair, el('small', '', t.about), el('i'));
    card.dataset.id = t.id;
    card.onclick = () => choose(t.id);
    cards.set(t.id, card);
  }
}

function show(id) { view = id; arrange(); }
// Marks where you are: an open editor, or a shelf of the library.
function drawNav() {
  const current = document.body.classList.contains('studio-on') ? tool.id : $('search').value.trim() || pending ? 'all' : view;
  for (const b of $('nav').querySelectorAll('.nav-item')) {
    const on = b.dataset.view === current;
    b.setAttribute('aria-current', on);
    if (on) $('nav').querySelector('.nav-pill').style.transform = `translateY(${b.offsetTop}px)`;
  }
}

// Puts the right cards on the shelves. Cards that stay glide to their new place; new ones fade in.
function arrange() {
  const text = $('search').value.trim();
  $('search').parentElement.classList.toggle('filled', Boolean(text));
  let pool = pending ? tools.filter((t) => pending.every((f) => accepts(t, f))) : tools;
  let shelves, title;
  if (text) {
    pool = search(pool, text);
    shelves = [{ list: pool }];
    title = pool.length ? plural(pool.length, 'result') : 'No results';
  } else if (pending) { shelves = [{ list: pool }]; title = 'Choose a format'; }
  else if (view === 'all') { shelves = [{ name: 'Editors', list: pool.filter((t) => t.studio) }, ...categories.map((c) => ({ name: c.name, list: pool.filter((t) => t.category === c.id && !t.studio) }))]; title = 'All tools'; }
  else { shelves = [{ list: pool.filter((t) => t.category === view && !t.studio) }]; title = categories.find((c) => c.id === view).name; }

  drawNav();
  if ($('title').textContent !== title) blend($('title'), () => { $('title').textContent = title; });

  // Where every card is on screen right now, even in the middle of moving.
  const before = new Map([...cards].filter(([, c]) => c.isConnected).map(([id, c]) => [id, c.getBoundingClientRect()]));
  const focused = document.activeElement;
  $('shelves').replaceChildren(...shelves.filter((s) => s.list.length).map((s) => {
    const shelf = el('section', 'shelf');
    const grid = el('div', 'cards');
    grid.append(...s.list.map((t) => cards.get(t.id)));
    if (s.name) shelf.append(el('h2', '', s.name));
    shelf.append(grid);
    return shelf;
  }));
  $('shelves').scrollTop = 0;
  if (focused && focused.classList.contains('card') && focused.isConnected) focused.focus({ preventScroll: true });
  const none = !pool.length;
  $('shelves').hidden = none;
  $('nothing').hidden = !none;
  if (none) $('nothing-title').textContent = `No converter for “${text.slice(0, 40)}”`;

  if (calm.matches) return;
  let fresh = 0;
  for (const s of shelves) for (const t of s.list) {
    const card = cards.get(t.id);
    card.getAnimations().forEach((a) => { if (a.id === 'move') a.cancel(); });
    const now = card.getBoundingClientRect(), was = before.get(t.id);
    if (was && was.width) {
      const x = was.left - now.left, y = was.top - now.top;
      if (Math.abs(x) + Math.abs(y) > 1) card.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { id: 'move', duration: 460, easing: SPRING });
    } else {
      card.animate([{ opacity: 0, transform: 'translateY(12px) scale(.97)' }, { opacity: 1, transform: 'none' }], { id: 'move', duration: 420, delay: Math.min(fresh++, 12) * 18, easing: SPRING, fill: 'backwards' });
    }
  }
}

/* ---------- Choosing a converter ---------- */
function choose(id, instant) {
  const next = tools.find((t) => t.id === id);
  const waiting = pending;
  if (waiting) { pending = null; $('pending').hidden = true; $('search').value = ''; arrange(); }
  if (next !== tool) {
    tool = next;
    for (const [key, card] of cards) card.setAttribute('aria-pressed', key === id);
    const draw = () => {
      $('bench-pair').classList.toggle('named', Boolean(tool.name));
      $('from').textContent = tool.name || tool.from;
      $('to').textContent = tool.to;
      $('about').textContent = tool.about;
    };
    if (instant) draw(); else { blend($('bench-title'), draw); blend($('options'), () => {}); }
    const back = tools.find((t) => t.from === tool.to && t.to === tool.from);
    $('swap').hidden = !back;
    if (back) { $('swap').title = `Switch to ${back.from} to ${back.to}`; $('swap').setAttribute('aria-label', $('swap').title); $('swap').onclick = () => choose(back.id); }
    $('picker').accept = tool.accept.join(',');
    const kinds = tool.takes || listKinds(tool.accept);
    $('bench').classList.toggle('editor', Boolean(tool.studio));
    $('drop-text').textContent = kinds === tool.from ? 'or click to choose them' : `or click to choose. Takes ${kinds}.`;
    drawOptions();
    $('files').replaceChildren();
    rows.clear();
    mine().forEach((i) => drawItem(i, true));
    drawBench();
    if (!instant) morph.set({ tool: tool.id });
  }
  if (!instant && tool.studio) { wanted = true; syncStudio(); } else if (tool.studio || document.body.classList.contains('studio-on')) syncStudio();
  if (waiting) add(waiting);
}
function listKinds(accept) {
  const names = [...new Set(accept.map((a) => ({ '.jpeg': 'JPG', '.jfif': 'JPG', '.tif': 'TIFF', '.mpeg': 'MPG', '.oga': 'OGG', '.asf': 'WMV', '.3g2': '3GP', '.heif': 'HEIC', '.m4v': 'MP4' }[a] || a.slice(1).toUpperCase())))];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
}

/* ---------- Options ---------- */
const keepOptions = () => morph.set({ tool: tool.id, options: settings.options[tool.id] });
function drawOptions() {
  const chosen = settings.options[tool.id];
  const fits = [], just = []; // options that are dimmed, or gone, depending on another
  const refit = () => { for (const [box, unless] of fits) { const off = Object.entries(unless).some(([k, v]) => chosen[k] === v); box.classList.toggle('off', off); box.inert = off; } for (const [box, only] of just) { const off = Object.entries(only).some(([k, v]) => chosen[k] !== v); if (box.hidden && !off && box.isConnected) blend(box, () => {}); box.hidden = off; } };
  $('options').replaceChildren(...tool.options.map((o) => {
    const box = el('div', o.half ? 'half' : '');
    if (o.unless) fits.push([box, o.unless]);
    if (o.only) just.push([box, o.only]);
    const head = el('div', 'option-head');
    const hint = el('span');
    head.append(el('span', '', o.name), hint);
    if (o.type === 'clip') { hint.textContent = 'Leave empty for the whole video'; box.append(head, clipFields(chosen)); return box; }
    if (o.type === 'scale') { box.append(head); scaleField(box); return box; }
    const bar = el('div', 'segments');
    bar.setAttribute('role', 'radiogroup');
    bar.setAttribute('aria-label', o.name);
    bar.style.setProperty('--count', o.choices.length);
    bar.append(el('span', 'thumb'));
    const pick = (i, byHand) => {
      bar.style.setProperty('--at', i);
      buttons.forEach((b, n) => { b.setAttribute('aria-checked', n === i); b.tabIndex = n === i ? 0 : -1; });
      const words = o.choices[i].hint || '';
      if (byHand && chosen[o.id] !== o.choices[i].id && tool.studio) {
        chosen[o.id] = o.choices[i].id;
        if (o.id === 'shape') for (const edit of edits.values()) edit.box = null; // each video starts from its middle again
        refit(); layout(); drawBench(); touched();
      }
      if (byHand) { chosen[o.id] = o.choices[i].id; keepOptions(); if (hint.textContent !== words) blend(hint, () => { hint.textContent = words; }); } else hint.textContent = words;
    };
    const buttons = o.choices.map((c, i) => {
      const b = el('button', '', c.name);
      b.setAttribute('role', 'radio');
      b.onclick = () => pick(i, true);
      b.onkeydown = (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const n = (i + step + buttons.length) % buttons.length;
        pick(n, true); buttons[n].focus();
      };
      return b;
    });
    bar.append(...buttons);
    pick(Math.max(0, o.choices.findIndex((c) => c.id === chosen[o.id])));
    box.append(head, bar);
    return box;
  }));
  refit();
}
// "1:05.5" and "65.5" both mean 65.5 seconds.
function seconds(text) {
  const t = text.trim();
  if (!t) return 0;
  return /^(\d+:){0,2}\d+([.,]\d+)?$/.test(t) ? t.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : NaN;
}
const clock = (s) => { const all = Math.round(s * 100) / 100, rest = Math.round((all % 60) * 100) / 100; return `${Math.floor(all / 60)}:${rest < 10 ? '0' : ''}${rest}`; };
function clipFields(chosen) {
  const box = el('div', 'clip');
  const field = (key, name, empty) => {
    const label = el('label', '', name);
    const input = el('input');
    input.placeholder = empty;
    input.value = chosen.clip[key] ? clock(chosen.clip[key]) : '';
    input.onchange = () => {
      const value = seconds(input.value);
      const other = chosen.clip[key === 'from' ? 'to' : 'from'];
      const wrong = Number.isNaN(value) ? 'Write times like 0:05 or 1:30.' : value && other && (key === 'from' ? value >= other : value <= other) ? 'The end has to come after the start.' : '';
      if (wrong) toast(wrong); else { chosen.clip[key] = value; keepOptions(); }
      input.value = chosen.clip[key] ? clock(chosen.clip[key]) : '';
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    label.append(input);
    return label;
  };
  box.append(field('from', 'From', 'Start'), field('to', 'To', 'End'));
  return box;
}

/* ---------- Files ---------- */
async function add(files) {
  if (!files.length) return;
  const { added, skipped } = await morph.add(tool.id, files);
  if (!added) toast(skipped ? `This tool needs ${tool.takes || listKinds(tool.accept)} files that aren’t already in the list.` : 'Nothing was added.');
  else if (skipped) toast(`${plural(skipped, 'file')} skipped. This tool takes ${tool.takes || listKinds(tool.accept)}.`);
}
// Files the open converter can't take aren't refused: the library shows what can take them.
function receive(files) {
  if (!files.length) return;
  if (files.some((f) => accepts(tool, f))) { endPending(); add(files); return; }
  if (!tools.some((t) => files.every((f) => accepts(t, f)))) {
    toast(files.length > 1 ? 'No converter takes all of these files together.' : `MorphKit can’t convert ${extension(files[0].name).slice(1).toUpperCase() || 'this kind of'} files yet.`);
    return;
  }
  leaveStudio();
  pending = files;
  $('search').value = '';
  $('pending-text').textContent = files.length > 1 ? `${files.length} files are waiting. Pick what they should become.` : `${files[0].name} is waiting. Pick what it should become.`;
  $('pending').hidden = false;
  arrange();
}
function endPending() {
  if (!pending) return;
  pending = null;
  $('pending').hidden = true;
  arrange();
}

function status(i) {
  switch (i.state) {
    case 'scanning': return 'Scanning for threats';
    case 'ready': return `${size(i.bytes)} · ${i.scanned ? 'Safe' : 'File type checked'}`;
    case 'queued': return 'Waiting its turn';
    case 'converting': return `${verbs()[1]} ${i.percent}%`;
    case 'done': return `${i.label ? `${i.label} · ${size(i.outBytes)}` : `${size(i.bytes)} to ${size(i.outBytes)}`}${i.elsewhere ? ` · in ${place(i.elsewhere)}` : ''}`;
    default: return i.error;
  }
}
const BADGE = { scanning: 'shield', ready: 'shield', queued: 'shield', done: 'check', failed: 'alert' };
function drawItem(item, still) {
  let row = rows.get(item.id);
  if (!row) {
    row = el('li', 'file');
    const outer = el('div'), inner = el('div', 'file-in'), badge = el('span', 'badge'), words = el('div', 'file-words');
    badge.append(icon('shield'));
    words.append(el('div', 'file-name', item.name), el('div', 'file-status'));
    const bar = el('div', 'bar');
    bar.append(el('span'));
    bar.hidden = true;
    words.append(bar);
    inner.append(badge, words, el('div', 'file-actions'));
    outer.append(inner);
    row.append(outer);
    row.querySelector('.file-name').title = item.name;
    if (tool.studio) inner.onclick = (e) => { if (!e.target.closest('.file-actions') && items.get(item.id)?.media) openStudio(item.id); };
    inner.ondragstart = (e) => { e.preventDefault(); morph.drag(item.id); };
    rows.set(item.id, row);
    $('files').append(row);
    if (!still) { row.classList.add('away'); row.getBoundingClientRect(); row.classList.remove('away'); }
  }
  const words = status(item);
  const line = row.querySelector('.file-status');
  if (row.dataset.state !== item.state) {
    row.dataset.state = item.state;
    row.querySelector('.file-in').draggable = item.state === 'done';
    row.querySelector('.file-in').title = item.state === 'done' ? 'Drag to any folder' : '';
    setIcon(row.querySelector('.badge'), item.state === 'converting' ? tool.category : BADGE[item.state]);
    if (still) line.textContent = words; else blend(line, () => { line.textContent = words; });
    line.title = item.state === 'failed' ? words : '';
    row.querySelector('.bar').hidden = item.state !== 'converting';
    const button = (name, label, work) => { const b = el('button'); b.append(icon(name)); b.title = label; b.setAttribute('aria-label', `${label}: ${item.name}`); b.onclick = work; return b; };
    const tell = async (promise) => { const problem = await promise; if (problem) toast(problem); };
    const edit = tool.studio && item.media && !busy(item) ? [button('edit', tool.studio === 'image' ? 'Show' : 'Edit', () => openStudio(item.id))] : [];
    row.querySelector('.file-actions').replaceChildren(...edit, ...(item.state === 'done'
      ? [button('open', 'Open', () => tell(morph.open(item.id))), button('folder', 'Show in folder', () => tell(morph.reveal(item.id)))]
      : busy(item) ? [button('close', 'Stop', () => morph.cancel(item.id))] : [button('close', 'Remove', () => morph.remove(item.id))]));
  } else line.textContent = words;
  row.querySelector('.bar span').style.transform = `translateX(${item.percent - 100}%)`;
}

function drawBench() {
  const list = mine();
  const count = (state) => list.filter((i) => i.state === state).length;
  const working = list.filter(busy), ready = count('ready'), scanning = count('scanning'), done = count('done');
  $('bench').classList.toggle('has-files', list.length > 0);
  $('drop-title').textContent = list.length ? 'Add more files' : `Drop ${tool.studio ? { image: 'pictures', video: 'videos', audio: 'audio files' }[tool.studio] : `${tool.from} files`} here`;
  const go = $('go');
  const [does, doing] = verbs();
  let text, action = '', side = '';
  if (working.length) {
    // Counts files already finished in this round, so the button never runs backwards.
    const round = [...working, ...list.filter((i) => i.state === 'done' && i.round === working[0].round)];
    const percent = Math.floor(round.reduce((sum, i) => sum + (i.state === 'done' ? 100 : i.percent), 0) / round.length);
    text = `${doing} ${percent}%`;
    go.style.setProperty('--done', percent);
    side = 'cancel';
  } else if (ready) { text = scanning ? `${does} ${plural(ready, 'file')}` : ready > 1 ? `${does} ${ready} files` : does; action = 'start'; if (done) side = 'clear'; }
  else if (scanning) text = 'Scanning for threats';
  else if (done) { text = 'Show in folder'; action = 'reveal'; side = 'clear'; }
  else text = does;
  if ($('go-text').textContent !== text) {
    const same = text.startsWith(doing) && $('go-text').textContent.startsWith(doing);
    if (same) $('go-text').textContent = text; else blend($('go-text'), () => { $('go-text').textContent = text; });
  }
  go.classList.toggle('busy', working.length > 0);
  if (!working.length) go.style.setProperty('--done', 0);
  go.classList.toggle('finished', action === 'reveal');
  // While converting, the button shows progress; the X beside it stops everything.
  go.disabled = !action && !working.length;
  go.dataset.action = action;
  go.setAttribute('aria-disabled', !action);
  $('side-action').parentElement.classList.toggle('split', Boolean(side));
  $('side-action').dataset.action = side;
  $('side-action').tabIndex = side ? 0 : -1;
  $('side-action').title = side === 'cancel' ? 'Stop converting' : 'Clear finished files';
  $('side-action').setAttribute('aria-label', $('side-action').title);
}
function drawCount(id) {
  const n = [...items.values()].filter((i) => i.tool === id && i.state !== 'done' && i.state !== 'failed').length;
  const chip = cards.get(id).querySelector('i');
  if (n) chip.textContent = n;
  chip.classList.toggle('on', n > 0);
}

let round = 0, told = '';
$('go').onclick = () => {
  const { action } = $('go').dataset;
  if (action === 'start') { round++; morph.start(tool.id, tool.studio && tool.studio !== 'image' ? Object.fromEntries(mine().map((i) => [i.id, edits.get(i.id)]).filter(([, e]) => e)) : undefined); }
  if (action === 'reveal') morph.reveal(mine().filter((i) => i.state === 'done').at(-1).id).then((problem) => { if (problem) toast(problem); });
};
$('side-action').onclick = () => {
  if ($('side-action').dataset.action === 'cancel') mine().filter(busy).forEach((i) => morph.cancel(i.id));
  else mine().filter((i) => i.state === 'done').forEach((i) => morph.remove(i.id));
};
morph.onItem((item) => {
  const old = items.get(item.id);
  if (item.elsewhere && !old?.elsewhere && told !== item.elsewhere) {
    told = item.elsewhere;
    toast(`${morph.mac ? 'Your Mac' : 'Windows'} protects the folder you chose, so MorphKit saved to ${place(item.elsewhere)}. Drag finished files from the list to wherever you want them.`, 9000);
  }
  items.set(item.id, { ...item, round: item.state === 'queued' ? round : old && old.round });
  if (item.tool === tool.id) {
    drawItem(item); drawBench();
    // A new file opens in the preview; news about the others leaves it alone.
    if (item.media && !(old && old.media)) openStudio(item.id); else if (item.media !== old?.media) syncStudio(); else if (tool.studio === 'image' && item.state !== old?.state) syncStudio(); else if (tool.studio) drawEmpty();
  }
  if (!old || old.state !== item.state) drawCount(item.tool);
});
morph.onRemoved((id) => {
  const item = items.get(id);
  if (!item) return;
  items.delete(id);
  const row = rows.get(id);
  rows.delete(id);
  if (row) { row.classList.add('away'); setTimeout(() => row.remove(), 420); }
  edits.delete(id);
  drawBench();
  drawCount(item.tool);
  if (item.tool === tool.id && tool.studio) syncStudio();
});

/* ---------- Dropping and picking ---------- */
$('drop').onclick = $('empty').onclick = () => $('picker').click();
new ResizeObserver(drawNav).observe($('nav'));
$('picker').onchange = () => { receive([...$('picker').files]); $('picker').value = ''; };
let over = null;
function hover(target) {
  if (over === target) return;
  if (over) over.classList.remove('over');
  over = target;
  if (over) over.classList.add('over');
}
addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!e.dataTransfer.types.includes('Files')) return;
  e.dataTransfer.dropEffect = 'copy';
  hover(e.target.closest('.card') || (e.target.closest('.studio.empty') ? $('empty') : $('bench')));
});
addEventListener('dragleave', (e) => { if (!e.relatedTarget) hover(null); });
addEventListener('drop', (e) => {
  e.preventDefault();
  const card = e.target.closest('.card');
  hover(null);
  const files = [...e.dataTransfer.files];
  if (card && files.length) { endPending(); choose(card.dataset.id); }
  receive(files);
});
$('pending-cancel').onclick = endPending;

/* ---------- Search, theme, folder ---------- */
$('search').oninput = arrange;
$('search').onkeydown = (e) => {
  if (e.key === 'Escape') { $('search').value = ''; arrange(); $('search').blur(); }
  if (e.key === 'Enter' && $('search').value.trim()) { const first = $('shelves').querySelector('.card'); if (first) first.click(); }
  if (e.key === 'ArrowDown') { const first = $('shelves').querySelector('.card'); if (first) { e.preventDefault(); first.focus(); } }
};
$('search-clear').onclick = () => { $('search').value = ''; arrange(); $('search').focus(); };
addEventListener('keydown', (e) => {
  const command = morph.mac ? e.metaKey : e.ctrlKey;
  if (command && e.key.toLowerCase() === 'k') { e.preventDefault(); leaveStudio(); $('search').focus(); $('search').select(); }
  if (command && e.key.toLowerCase() === 'o') { e.preventDefault(); $('picker').click(); }
  if (e.key === 'Escape' && pending) endPending();
});
function drawTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const other = settings.theme === 'dark' ? 'Light' : 'Dark';
  setIcon($('theme'), other === 'Light' ? 'sun' : 'moon');
  $('theme').querySelector('span').textContent = `${other} theme`;
  $('theme').title = `${other} theme`;
}
$('theme').onclick = () => {
  settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
  morph.set({ theme: settings.theme });
  if (calm.matches || !document.startViewTransition) drawTheme(); else document.startViewTransition(drawTheme).ready.catch(() => {}); // skipped when the window is hidden
};
const place = (folder) => folder.split(/[\\/]/).filter(Boolean).slice(-2).join(' › ');
function drawFolder(folder) {
  told = '';
  $('folder-name').textContent = place(folder);
  $('folder').title = folder;
}
$('folder').onclick = async () => drawFolder(await morph.chooseFolder());

(async () => {
  if (morph.mac) { document.documentElement.dataset.mac = ''; document.querySelector('.search kbd').textContent = '⌘ K'; }
  const start = await morph.init();
  ({ tools, categories, settings } = start);
  drawTheme();
  drawFolder(settings.folder);
  buildNav();
  buildCards();
  startStudio();
  start.items.forEach((i) => items.set(i.id, i));
  choose(settings.tool, true);
  arrange();
  document.body.dataset.ready = '1';
  const scanner = await morph.scanner();
  $('safety').classList.toggle('on', Boolean(scanner));
  $('safety').title = scanner ? `${scanner} scans every file you add` : 'File types are checked';
  $('safety-title').textContent = scanner ? 'Safety scan is on' : morph.mac ? 'File check is on' : 'Basic checks only';
  $('safety-text').textContent = scanner ? `${scanner} scans every file you add.` : morph.mac ? 'Fake files are blocked. Macs have no virus scanner MorphKit can use.' : 'No virus scanner answered, so only file types are checked.';
})();
