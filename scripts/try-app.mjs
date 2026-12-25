// Starts the finished app, as someone who just downloaded it would, and uses it for real:
//   node scripts/try-app.mjs <path to the app's program> <folder for results> [project folder, to run from source]
// An installed Store app is given as store:<its id>, and is opened the way the Start menu does.
// Every kind of work is done once through the window. Any failure ends with exit code 1.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const { make, ff, describe, withNotes } = createRequire(import.meta.url)('../test/samples.js');
const [exe, given, source] = process.argv.slice(2);
const work = path.resolve(given), saves = process.env.SAVES || path.join(work, 'saves'), data = exe.startsWith('store:') ? path.join(process.env.APPDATA, 'MorphKit') : path.join(work, 'data'), samples = path.join(work, 'samples');
// With PROTECTED set, Windows has closed the save folder, and everything has to turn up in Downloads instead.
const spare = process.env.PROTECTED ? path.join(os.homedir(), 'Downloads', 'MorphKit') : '';
const found = () => [saves, spare].filter((d) => d && fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).map((x) => path.join(d, x)));
fs.rmSync(work, { recursive: true, force: true });
for (const d of [saves, data, samples]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ folder: saves, theme: 'dark', tool: 'mp4-gif' }));
const f = make(samples);
ff('-i', f('photo.jpg'), '-vf', 'scale=200:-2', f('small.jpg'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const port = 9300 + Math.floor(Math.random() * 600);
const store = exe.startsWith('store:');
const flags = [`--remote-debugging-port=${port}`, '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
const child = store ? openStore(exe.slice(6)) : spawn(exe, [...(source ? [path.resolve(source)] : []), `--user-data-dir=${data}`, ...flags], { stdio: ['ignore', 'pipe', 'pipe'] });
// A Store app is started by Windows, so all we get is its process number.
function openStore(id) {
  const pid = Number(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'open-store-app.ps1'), '-Id', id, '-Arguments', flags.join(' ')], { encoding: 'utf8' }).trim());
  const app = { pid, exitCode: null, signalCode: null, kill: () => process.kill(pid) };
  setInterval(() => { try { process.kill(pid, 0); } catch { if (app.exitCode === null) { app.exitCode = 0; if (!closing) { console.log('THE APP CLOSED BY ITSELF'); process.exit(1); } } } }, 250);
  return app;
}
let said = '';
if (!store) {
child.stdout.on('data', (d) => { said += d; }); child.stderr.on('data', (d) => { said += d; });
child.on('error', (e) => { console.log('THE APP COULD NOT START:', e.message); process.exit(1); });
child.on('exit', (code, signal) => { if (!closing) { console.log('THE APP CLOSED BY ITSELF', code, signal, said.slice(-2000)); process.exit(1); } });
}
let closing = false, stuck = false, ws, n = 0;
// Says where the app is stuck. macOS can look inside a running program and list what it is busy with.
function frozen(method) {
  if (stuck || closing) return;
  stuck = true;
  console.log('THE APP IS FROZEN at', method, said.slice(-1500));
  if (process.platform !== 'darwin') return;
  try { execFileSync('/usr/bin/sample', [String(child.pid), '1', '-mayDie', '-file', path.join(work, 'frozen.txt')], { timeout: 170000, stdio: 'ignore' }); console.log(fs.readFileSync(path.join(work, 'frozen.txt'), 'utf8').split('\n').slice(0, 130).join('\n')); } catch (e) { console.log('no report', e.message); }
}
const waiting = new Map();
const cdp = (method, params = {}) => new Promise((ok, no) => {
  const id = ++n, timer = setTimeout(() => { frozen(method); no(new Error(`no answer to ${method}`)); }, 30000);
  waiting.set(id, (m) => { clearTimeout(timer); if (m.error) no(new Error(m.error.message)); else ok(m.result); });
  ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`${expression.slice(0, 90)}: ${r.exceptionDetails.exception?.description}`);
  return r.result.value;
};
const until = async (expression, seconds, what) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) if (await ev(expression)) return; throw new Error(`waited too long for ${what}`); };
const shot = async (name) => { try { fs.writeFileSync(path.join(work, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64')); } catch (e) { console.log('no picture of', name, e.message); } };

try {
  let page;
  for (let i = 0; i < 150 && !page; i++) { await sleep(400); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page' && x.url.includes('renderer')); } catch { /* not open yet */ } }
  if (!page) throw new Error(`no window appeared. ${said.slice(-1500)}`);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no connection')); });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') problems.push(`window error: ${d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text}`);
  };
  await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('DOM.enable');
  await until("document.body.dataset.ready==='1'", 30, 'the window to be ready');
  await sleep(800); await shot('home');

  // tool, files, chosen options, and what the result must contain
  const jobs = [
    ['mp4-gif', ['clip.mp4'], { width: '320' }, /gif/], ['mov-mp4', ['iphone hdr.mov'], { quality: 'high' }, /h264/], ['mp4-webm', ['silent.mp4'], {}, /vp9/],
    ['mp4-mp3', ['clip.mp4'], {}, /mp3/], ['wav-flac', ['tone.wav'], {}, /flac/], ['crop-audio', ['beep.wav'], {}, /Audio/],
    ['heic-jpg', ['IMG_0001.HEIC'], {}, /400x512/], ['png-webp', ['see through.png'], {}, /webp/], ['svg-png', ['logo.svg'], {}, /png/], ['avif-jpg', ['new.avif'], {}, /400x300/],
    ['jpg-pdf', ['photo.jpg', 'sideways.jpg'], {}, null], ['pdf-png', ['PDF'], { dpi: '100' }, /png/],
    ['clean-privacy', ['private.jpg'], {}, /400x300/], ['clean-privacy', ['private.mp4'], {}, /h264/],
    ['edit-video', ['halves.mp4'], {}, /h264/], ['resize-image', ['photo.jpg'], { method: 'plain', percent: 50 }, /200x150/],
    ['resize-image', ['small.jpg'], { method: 'ai', times: '2', model: 'fast' }, /400x300/], ['resize-image', ['small.jpg'], { method: 'ai', times: '4', model: 'best' }, /800x600/],
  ];
  fs.copyFileSync(f('clip 100% %03d é.mp4'), f('clip.mp4'));
  fs.writeFileSync(f('private.jpg'), withNotes(fs.readFileSync(f('photo.jpg'))));
  ff('-i', f('halves.mp4'), '-c', 'copy', '-metadata', 'location=+06.9271+079.8612/', '-metadata', 'creation_time=2026-12-20T10:00:00Z', '-metadata', 'artist=Jane Tester', f('private.mp4'));
  for (const [tool, names, options, want] of jobs) {
    if (stuck) break;
    const began = Date.now(), before = new Set(found());
    try {
      await ev(`(async()=>{for(const i of [...items.values()])await morph.remove(i.id);choose(${JSON.stringify(tool)},true);Object.assign(settings.options[tool.id],${JSON.stringify(options)});await keepOptions();drawOptions()})()`);
      await until('items.size===0', 10, 'the list to empty');
      const paths = names.map((x) => (x === 'PDF' ? found().find((s) => s.endsWith('.pdf')) : f(x)));
      const { root } = await cdp('DOM.getDocument'), { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#picker' });
      await cdp('DOM.setFileInputFiles', { nodeId, files: paths });
      await until(`items.size===${names.length}&&[...items.values()].every(i=>/ready|failed/.test(i.state))`, 60, 'the files to be checked');
      if (tool === 'edit-video' || tool === 'resize-image') { await until("document.getElementById('stage').classList.contains('ready')", 40, 'the preview'); await sleep(400); }
      if (tool === 'clean-privacy') { await sleep(700); await shot(`${tool}${path.extname(names[0])}-before`); }
      await ev("document.getElementById('go').click()");
      await until("[...items.values()].every(i=>/done|failed/.test(i.state))", 240, 'the result');
      const bad = await ev("[...items.values()].map(i=>i.error).filter(Boolean).join('; ')");
      if (bad) throw new Error(bad);
      const made = found().filter((x) => !before.has(x) && !path.basename(x).startsWith('.')).map((x) => (fs.statSync(x).isDirectory() ? path.join(x, fs.readdirSync(x)[0]) : x));
      if (!made.length) throw new Error('nothing was saved');
      const elsewhere = await ev("[...items.values()].map(i=>i.elsewhere||'').at(-1)");
      if (Boolean(elsewhere) !== Boolean(spare)) throw new Error(`saved in ${elsewhere || 'the chosen folder'}`);
      if (elsewhere && tool === 'mp4-gif') { await sleep(500); await shot('saved-elsewhere');
        // The person can still put it in the closed folder themselves, by dragging it there.
        const at = JSON.parse(await ev("(()=>{const r=document.querySelector('.file-name').getBoundingClientRect(),s=devicePixelRatio;return JSON.stringify([Math.round((screenX+r.left+20)*s),Math.round((screenY+r.top+r.height/2)*s)])})()"));
        console.log('dragging from', at.join(','), execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'drag-out.ps1'), '-X', at[0], '-Y', at[1], '-Folder', saves], { encoding: 'utf8' }).trim());
        const arrived = fs.readdirSync(saves);
        console.log('in the closed folder now:', arrived.join(', ') || 'nothing');
        if (!arrived.includes(path.basename(made[0]))) problems.push('the finished file could not be dragged out');
      }
      if (want && !want.test(describe(made[0]))) throw new Error(`the result is wrong: ${describe(made[0]).slice(-400)}`);
      console.log('ok   ', tool, options.model ? `AI ${options.model} ${options.times}x` : '', `${Date.now() - began} ms`);
      if (/edit-video|resize-image|clean-privacy/.test(tool)) { await sleep(700); await shot(`${tool}${tool === 'clean-privacy' ? path.extname(names[0]) : ''}${options.model ? `-${options.model}` : ''}`); }
    } catch (e) { problems.push(`${tool}: ${e.message}`); console.log('FAIL ', tool, e.message); await shot(`failed-${tool}`); }
  }
  if (stuck) throw new Error('the app froze');
  // The smallest window, light: nothing may be cut off.
  await cdp('Page.bringToFront');
  await ev("document.getElementById('theme').click()");
  await cdp('Emulation.setDeviceMetricsOverride', { width: 980, height: 680, deviceScaleFactor: 1, mobile: false });
  const off = "Math.round(Math.abs(document.querySelector('.nav-pill').getBoundingClientRect().top-document.querySelector('.nav-item[aria-current=true]').getBoundingClientRect().top))";
  for (let i = 0; i < 6; i++) { await sleep(500); if (process.env.WATCH) console.log('highlight is off by', await ev(off)); }
  // A window covered by others stops drawing, and then this proves nothing.
  const seen = await ev('document.visibilityState');
  if (process.env.WATCH) console.log('window is', seen, 'in front', await ev('document.hasFocus()'));
  if (seen === 'visible' && await ev(off) > 1) problems.push('the sidebar highlight is in the wrong place after the window changed size');
  await shot('smallest');
  const cut = await ev("JSON.stringify([...document.querySelectorAll('.side *, .bench *')].filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&!e.closest('svg')&&e.getBoundingClientRect().width&&(e.getBoundingClientRect().right>innerWidth+1)).map(e=>e.id||e.className))");
  if (cut !== '[]') problems.push(`cut off in the smallest window: ${cut}`);
} catch (e) { problems.push(e.message); await shot('failed'); }

closing = true;
// Closing the window the normal way also proves the app can quit.
try { await ev('window.close()'); } catch { /* it closed before it could answer */ }
for (let i = 0; i < 40 && child.exitCode === null && child.signalCode === null; i++) await sleep(250);
if (child.exitCode === null && child.signalCode === null) { problems.push('the app did not quit'); child.kill('SIGKILL'); }
const upset = said.split('\n').filter((l) => /upscaler:|Uncaught|Unhandled/.test(l));
if (upset.length) console.log('the app said:\n' + upset.slice(0, 12).join('\n'));
console.log(problems.length ? `\n${problems.length} PROBLEM(S)\n${problems.join('\n')}` : '\nEverything worked.');
process.exit(problems.length ? 1 : 0);
