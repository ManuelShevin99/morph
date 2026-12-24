// Downloads the large parts MorphKit needs (FFmpeg and the AI) into vendor/. They are too big to keep in the
// project itself. Every download must match the fingerprint written here, or it is thrown away.
//   node scripts/get-parts.mjs            parts for this computer
//   node scripts/get-parts.mjs mac-x64    parts for another one: win, mac-arm64 or mac-x64
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VENDOR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor');
const AI = 'https://qaihub-public-assets.s3.us-west-2.amazonaws.com/qai-hub-models/models';
const MAC = 'https://ffmpeg.martin-riedl.de/download/macos';
const FFMPEG = {
  win: { url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build.zip', sha256: 'f9a83be8f97b8989a223a15e4af234accd0842bacf7c126af5a3aae759785e48', take: ['ffmpeg.exe'] },
  'mac-arm64': { url: `${MAC}/arm64/1795207104_9.1/ffmpeg.zip`, sha256: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1', take: ['ffmpeg'] },
  'mac-x64': { url: `${MAC}/amd64/1795212433_9.1/ffmpeg.zip`, sha256: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e', take: ['ffmpeg'] },
};
const EVERYWHERE = [
  { to: 'ai/models', url: `${AI}/real_esrgan_x4plus/releases/v0.70.0/real_esrgan_x4plus-onnx-float.zip`, sha256: 'c3fa2805b924272fc881de98cfbbeb343e9d1192fa93f2b1dfe8753b9ab65018', take: ['real_esrgan_x4plus.onnx', 'real_esrgan_x4plus.data'] },
  { to: 'ai/models', url: `${AI}/real_esrgan_general_x4v3/releases/v0.70.0/real_esrgan_general_x4v3-onnx-float.zip`, sha256: 'b9201fd659b77335fcd746bde63d30a989c86a6f479744127a7678df806682c5', take: ['real_esrgan_general_x4v3.onnx', 'real_esrgan_general_x4v3.data'] },
  { to: 'ai/runtime', url: 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz', sha512: '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==',
    take: ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'] },
];

const here = process.platform === 'darwin' ? `mac-${process.arch}` : 'win';
const target = process.argv[2] || here;
if (!Object.hasOwn(FFMPEG, target)) { console.error(`Unknown computer "${target}". Choose ${Object.keys(FFMPEG).join(', ')}.`); process.exit(1); }

async function download(url) {
  for (let turn = 1; ; turn++) {
    try {
      const reply = await fetch(url);
      if (!reply.ok) throw new Error(`answered ${reply.status}`);
      return Buffer.from(await reply.arrayBuffer());
    } catch (e) {
      if (turn === 4) throw new Error(`Could not download ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, turn * 3000));
    }
  }
}
// Windows and macOS both come with a tar that also opens zip files.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

async function get({ to, url, sha256, sha512, take }) {
  const folder = path.join(VENDOR, to);
  if (take.every((name) => fs.existsSync(path.join(folder, name)))) { console.log(`have  ${to}: ${take.join(', ')}`); return; }
  console.log(`get   ${url}`);
  const data = await download(url);
  const [kind, form, want] = sha256 ? ['sha256', 'hex', sha256] : ['sha512', 'base64', sha512];
  if (crypto.createHash(kind).update(data).digest(form) !== want) throw new Error(`This download is not the expected file, so it was not used: ${url}`);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'morph-parts-'));
  try {
    fs.writeFileSync(path.join(temp, 'download'), data);
    fs.mkdirSync(path.join(temp, 'open'));
    execFileSync(TAR, ['-xf', path.join(temp, 'download'), '-C', path.join(temp, 'open')]);
    fs.mkdirSync(folder, { recursive: true });
    const inside = fs.readdirSync(path.join(temp, 'open'), { recursive: true });
    for (const name of take) {
      const found = inside.find((f) => path.basename(f) === name);
      if (!found) throw new Error(`${name} is missing from ${url}`);
      fs.copyFileSync(path.join(temp, 'open', found), path.join(folder, name));
      if (name === 'ffmpeg') fs.chmodSync(path.join(folder, name), 0o755);
    }
  } finally { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

await Promise.all([{ to: target, ...FFMPEG[target] }, ...EVERYWHERE].map(get));
console.log('All parts are ready.');
