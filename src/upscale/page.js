// Runs the AI inside a hidden window with no internet and no access to files. The picture arrives as
// plain pixels, is enlarged one small tile at a time, and goes back as plain pixels.
import * as ort from './runtime/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = new URL('./runtime/', location.href).href;
ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(8, Math.floor(navigator.hardwareConcurrency / 2))) : 1;
ort.env.logLevel = 'error';

const TILE = 128, UP = 4; // the models take 128 x 128 pixels and return 512 x 512
const EDGE = 10; // tiles overlap by this much on every side, so no seams show
const STEP = TILE - EDGE * 2;
const FILES = { best: 'real_esrgan_x4plus', fast: 'real_esrgan_general_x4v3' }; // the .onnx files name their .data files
const sessions = new Map();

async function open(model, slow) {
  const key = `${model}${slow ? ' slow' : ''}`;
  if (sessions.has(key)) return sessions.get(key);
  const get = async (file) => { const r = await fetch(`./models/${file}`); if (!r.ok) throw new Error(`missing ${file}`); return new Uint8Array(await r.arrayBuffer()); };
  const [graph, data] = await Promise.all([get(`${FILES[model]}.onnx`), get(`${FILES[model]}.data`)]);
  let gpu = null;
  if (!slow) try { gpu = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); } catch { /* no usable graphics card */ }
  const start = (executionProviders) => ort.InferenceSession.create(graph, { executionProviders, externalData: [{ path: `${FILES[model]}.data`, data }], graphOptimizationLevel: 'all' });
  let session, on = 'processor';
  if (gpu) try { session = await start(['webgpu']); on = 'graphics'; } catch (e) { console.warn('graphics card refused', String(e)); }
  session ||= await start(['wasm']);
  const ready = { session, on };
  sessions.set(key, ready);
  return ready;
}

// width x height pixels, three bytes each. times is 2 or 4.
async function upscale({ job, model, width, height, times, slow }) {
  const reply = await fetch(`./in/${job}`);
  if (!reply.ok) throw new Error('no picture');
  const source = new Uint8Array(await reply.arrayBuffer());
  const { session, on } = await open(model, slow);
  const input = new Float32Array(3 * TILE * TILE), area = TILE * TILE;
  const across = Math.ceil(width / STEP), down = Math.ceil(height / STEP);
  const half = UP / times; // 1 for 4x; 2 for 2x, where every four pixels become one
  let done = 0;
  for (let ty = 0; ty < down; ty++) {
    const y0 = ty * STEP, rows = Math.min(STEP, height - y0);
    const strip = new Uint8Array(width * times * rows * times * 3);
    for (let tx = 0; tx < across; tx++) {
      const x0 = tx * STEP, cols = Math.min(STEP, width - x0);
      // Past the picture's edge, the outermost pixels are mirrored back in.
      const mirror = (n, size) => { if (size === 1) return 0; const span = 2 * size - 2; const m = ((n % span) + span) % span; return m < size ? m : span - m; };
      for (let y = 0; y < TILE; y++) {
        const row = mirror(y0 - EDGE + y, height) * width;
        for (let x = 0; x < TILE; x++) {
          const from = (row + mirror(x0 - EDGE + x, width)) * 3, to = y * TILE + x;
          input[to] = source[from] / 255; input[to + area] = source[from + 1] / 255; input[to + area * 2] = source[from + 2] / 255;
        }
      }
      const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, TILE, TILE]) });
      const output = result[session.outputNames[0]], big = output.data ?? await output.getData();
      const wide = TILE * UP, plane = wide * wide, share = 255 / (half * half);
      for (let y = 0; y < rows * times; y++) for (let x = 0; x < cols * times; x++) {
        const to = (y * width * times + x0 * times + x) * 3;
        const at = (EDGE * UP + y * half) * wide + EDGE * UP + x * half;
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let j = 0; j < half; j++) for (let i = 0; i < half; i++) { const v = big[c * plane + at + j * wide + i]; sum += v < 0 ? 0 : v > 1 ? 1 : v; }
          strip[to + c] = sum * share + 0.5;
        }
      }
      output.dispose?.();
      done++;
      const answer = await fetch(`./progress/${job}/${done}/${across * down}`, { method: 'POST' });
      if (!answer.ok) throw new Error('cancelled');
    }
    const kept = await fetch(`./out/${job}`, { method: 'POST', body: strip });
    if (!kept.ok) throw new Error('cancelled');
  }
  return { on };
}
// A cancelled job still finishes the tile it is on, and the AI can only do one thing at a time.
let last = Promise.resolve();
globalThis.upscale = (options) => { const mine = last.then(() => upscale(options)); last = mine.catch(() => {}); return mine; };
