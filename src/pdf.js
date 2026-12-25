// PDF work: pictures into a PDF (in a separate thread), and PDF pages into pictures
// (with the PDF reader built into Windows or macOS).
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { quietJpg } = require('./private');

const A4 = [595.28, 841.89];

async function build({ pictures, output, paper }) {
  const { PDFDocument } = require('./vendor/pdf-lib.min.js');
  const doc = await PDFDocument.create();
  doc.setCreator('MorphKit');
  for (const [i, file] of pictures.entries()) {
    const bytes = new Uint8Array(fs.readFileSync(file)); // pdf-lib needs memory of its own
    const image = bytes[0] === 0xff ? await doc.embedJpg(quietJpg(bytes)) : await doc.embedPng(bytes);
    if (paper === 'a4') {
      const [w, h] = image.width > image.height ? [A4[1], A4[0]] : A4;
      const fit = image.scaleToFit(w - 48, h - 48);
      doc.addPage([w, h]).drawImage(image, { x: (w - fit.width) / 2, y: (h - fit.height) / 2, ...fit });
    } else {
      // PDF pages can't be longer than 14,400 points.
      const fit = image.scale(Math.min(0.75, 14400 / Math.max(image.width, image.height)));
      doc.addPage([fit.width, fit.height]).drawImage(image, { x: 0, y: 0, ...fit });
    }
    await doc.flush();
    parentPort.postMessage({ percent: ((i + 1) / pictures.length) * 90 });
  }
  fs.writeFileSync(output, await doc.save());
}
if (!isMainThread && workerData && workerData.morphPdf) build(workerData.morphPdf).then(() => parentPort.postMessage({ done: true }));

function picturesToPdf(work, { signal, onPercent }) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { morphPdf: work } });
    const stop = () => { worker.terminate(); reject(new Error('cancelled')); };
    signal.addEventListener('abort', stop, { once: true });
    worker.on('message', (m) => { if (m.done) resolve(); else onPercent(m.percent); });
    worker.on('error', reject);
    worker.on('exit', () => { signal.removeEventListener('abort', stop); reject(new Error('PDF worker stopped')); });
  });
}

// Which way up a photo was taken: 1 is upright. Cameras store this beside the picture, and PDFs ignore it.
function orientation(b) {
  let at = 2;
  while (at + 10 < b.length && b[at] === 0xff) {
    const size = b.readUInt16BE(at + 2);
    if (b[at + 1] === 0xe1 && b.toString('latin1', at + 4, at + 8) === 'Exif') {
      const tiff = at + 10;
      const little = b[tiff] === 0x49;
      const u16 = (i) => (i + 2 > b.length ? 0 : little ? b.readUInt16LE(i) : b.readUInt16BE(i));
      const u32 = (i) => (i + 4 > b.length ? 0 : little ? b.readUInt32LE(i) : b.readUInt32BE(i));
      const list = tiff + u32(tiff + 4);
      for (let i = 0; i < u16(list); i++) if (u16(list + 2 + i * 12) === 0x112) return u16(list + 10 + i * 12) || 1;
      return 1;
    }
    if (b[at + 1] === 0xda) break;
    at += 2 + size;
  }
  return 1;
}

// Runs in Windows PowerShell because that's where Windows offers its PDF reader.
// The file names travel as environment values, so nothing in a name can act as a command.
const RENDER = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null=[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$ext=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$op=($ext | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$act=($ext | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Get-Result($o,$type){ $t=$op.MakeGenericMethod($type).Invoke($null,@($o)); $t.GetAwaiter().GetResult() }
$file=Get-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:MORPH_PDF)) ([Windows.Storage.StorageFile])
try { $doc=Get-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument]) }
catch { $why='corrupt'; if ($_.Exception.ToString() -match '0x8007052B|password') { $why='password' }; [Console]::Out.WriteLine("why $why"); exit 1 }
[Console]::Out.WriteLine("pages $($doc.PageCount)")
$dpi=[double]$env:MORPH_DPI
for($i=0;$i -lt $doc.PageCount;$i++){
  $page=$doc.GetPage($i)
  $opt=New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $scale=[Math]::Min($dpi/96, 12000/[Math]::Max($page.Size.Width,$page.Size.Height))
  $opt.DestinationWidth=[uint32][Math]::Max(1,[Math]::Round($page.Size.Width*$scale))
  $opt.DestinationHeight=[uint32][Math]::Max(1,[Math]::Round($page.Size.Height*$scale))
  $mem=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $act.Invoke($null,@($page.RenderToStreamAsync($mem,$opt))).GetAwaiter().GetResult()
  $in=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($mem.GetInputStreamAt(0))
  $out=[IO.File]::Create([IO.Path]::Combine($env:MORPH_OUT,"$($i+1).png"))
  $in.CopyTo($out); $out.Dispose(); $in.Dispose(); $mem.Dispose(); $page.Dispose()
  [Console]::Out.WriteLine("page $($i+1)")
}
`;

// The same job on a Mac, in the scripting language that comes with macOS. It talks back in the same words.
const RENDER_MAC = `
ObjC.import('AppKit'); ObjC.import('Quartz');
function run() {
  const given = $.NSProcessInfo.processInfo.environment;
  const get = (name) => ObjC.unwrap(given.objectForKey(name));
  const say = (text) => $.NSFileHandle.fileHandleWithStandardOutput.writeData($(text + '\\n').dataUsingEncoding($.NSUTF8StringEncoding));
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(get('MORPH_PDF')));
  if (doc.isNil() || Number(doc.pageCount) === 0) { say('why corrupt'); return; }
  if (doc.isLocked) { say('why password'); return; }
  const count = Number(doc.pageCount);
  say('pages ' + count);
  for (let i = 0; i < count; i++) {
    const page = doc.pageAtIndex(i), box = page.boundsForBox($.kPDFDisplayBoxCropBox);
    const turned = Math.abs(Number(page.rotation)) % 180 === 90;
    const w = turned ? box.size.height : box.size.width, h = turned ? box.size.width : box.size.height;
    const scale = Math.min(Number(get('MORPH_DPI')) / 72, 12000 / Math.max(w, h));
    const wide = Math.max(1, Math.round(w * scale)), high = Math.max(1, Math.round(h * scale));
    const picture = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, wide, high, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    const context = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(picture), draw = context.CGContext;
    $.NSGraphicsContext.setCurrentContext(context);
    $.NSColor.whiteColor.set;
    $.NSRectFill($.NSMakeRect(0, 0, wide, high));
    $.CGContextScaleCTM(draw, wide / w, high / h);
    page.drawWithBoxToContext($.kPDFDisplayBoxCropBox, draw);
    context.flushGraphics;
    const png = picture.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
    if (!png.writeToFileAtomically(get('MORPH_OUT') + '/' + (i + 1) + '.png', true)) throw new Error('could not write page ' + (i + 1));
    say('page ' + (i + 1));
  }
}
`;

function pdfToPictures(file, folder, dpi, { signal, onPage }) {
  return new Promise((resolve, reject) => {
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const mac = process.platform === 'darwin';
    const [program, args] = mac ? ['/usr/bin/osascript', ['-l', 'JavaScript', '-']] : [shell, ['-NoProfile', '-NonInteractive', '-Command', '& ([scriptblock]::Create([Console]::In.ReadToEnd()))']];
    const child = spawn(program, args,
      { windowsHide: true, signal, env: { ...process.env, MORPH_PDF: file, MORPH_OUT: folder, MORPH_DPI: String(dpi) } });
    let total = 0, finished = 0, text = '', errors = '', why = '';
    child.stdout.on('data', (d) => {
      text += d;
      const lines = text.split(/\r?\n/);
      text = lines.pop();
      for (const line of lines) {
        const [word, n] = line.split(' ');
        if (word === 'why') why = n;
        if (word === 'pages') total = +n;
        if (word === 'page') { finished = +n; onPage(finished, total); }
      }
    });
    child.stderr.on('data', (d) => { errors = (errors + d).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 && total && finished === total ? resolve(total) : reject(new Error(why || 'PDF reader stopped: ' + errors.slice(-300)))));
    child.stdin.on('error', () => {});
    child.stdin.end(mac ? RENDER_MAC : RENDER);
  });
}

module.exports = { picturesToPdf, pdfToPictures, orientation };
