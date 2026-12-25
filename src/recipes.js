// Turns "this file, this tool, these choices" into instructions for FFmpeg.

const { frame, scaled, fadeTime, percentOf } = require('./renderer/shape');

// Reads what FFmpeg prints about a file.
function parseProbe(text) {
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  const info = { duration: time ? time[1] * 3600 + time[2] * 60 + +time[3] : 0, video: null, audio: null, subs: [], cover: null };
  let videoIndex = -1, subIndex = -1, last = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Stream #0:\d+.*?: (Video|Audio|Subtitle): (\w+)(.*)$/.exec(line);
    if (!m) {
      // Phones film sideways and add a note to turn the picture. FFmpeg turns it, so the sides swap.
      const turn = /display ?matrix: rotation of (-?[\d.]+) degrees/i.exec(line);
      if (turn && last && Math.round(Math.abs(turn[1])) % 180 === 90) [last.width, last.height, last.shownWidth, last.shownHeight] = [last.height, last.width, last.shownHeight, last.shownWidth];
      continue;
    }
    const [, type, codec, rest] = m;
    last = null;
    if (type === 'Video') {
      videoIndex++;
      if (/\(attached pic\)/.test(rest)) { info.cover ||= { index: videoIndex, codec }; continue; }
      if (info.video) continue;
      const size = /, (\d{2,5})x(\d{2,5})/.exec(rest);
      info.video = {
        index: videoIndex, codec, width: size ? +size[1] : 0, height: size ? +size[2] : 0,
        plain: /yuvj?420p\b(?!\d)/.test(rest), // the 8-bit format every player understands
        hdr: /smpte2084|arib-std-b67/.test(rest),
      };
      // DVDs and camcorders store squeezed pixels; this is the size people see.
      const sar = /SAR (\d+):(\d+)/.exec(rest);
      last = info.video;
      last.shownWidth = sar && +sar[1] && +sar[2] ? Math.round((last.width * sar[1]) / sar[2]) : last.width;
      last.shownHeight = last.height;
    } else if (type === 'Audio') info.audio ||= { codec, rate: +(/(\d+) kb\/s/.exec(rest) || [])[1] || 0 };
    else { subIndex++; if (/^(subrip|ass|ssa|webvtt|mov_text)$/.test(codec)) info.subs.push(subIndex); }
  }
  return info;
}

// Phones film in HDR; squeezed into normal video without this, colors look gray and washed out.
const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';
const even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';

function videoFilters(info, size) {
  const filters = info.video.hdr ? [TONEMAP] : [];
  // DVDs and camcorders store half-pictures; without this, movement shows comb-like lines.
  if (/^mpeg2/.test(info.video.codec)) filters.unshift('bwdif=deint=interlaced');
  // "720p" limits the short side, so upright phone videos are treated fairly, and never enlarges.
  const limit = Number(size) || 0;
  const { width, height } = info.video;
  const shrink = limit && Math.min(width, height) > limit;
  if (shrink) filters.push(width >= height ? `scale=-2:${limit}:flags=lanczos` : `scale=${limit}:-2:flags=lanczos`);
  else filters.push(even);
  return { filters: filters.join(','), shrink };
}

function toVideo(info, tool, o) {
  const { filters, shrink } = videoFilters(info, o.size);
  const args = ['-map', `0:v:${info.video.index}`, '-map', '0:a:0?'];
  if (tool.to === 'WEBM') {
    return [...args, '-vf', filters, '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-crf', o.quality === 'small' ? '38' : '30', '-b:v', '0',
      '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-ac', '2', '-b:a', o.quality === 'small' ? '96k' : '160k', '-sn', '-dn'];
  }
  if (tool.to === 'AVI') {
    return [...args, '-vf', filters, '-pix_fmt', 'yuv420p', '-c:v', 'mpeg4', '-vtag', 'xvid', '-q:v', o.quality === 'small' ? '7' : '2',
      '-c:a', 'libmp3lame', '-b:a', o.quality === 'small' ? '128k' : '256k', '-sn', '-dn'];
  }
  const mkv = tool.to === 'MKV';
  for (const i of info.subs) args.push('-map', `0:s:${i}`);
  const copyable = info.video.codec === 'h264' ? info.video.plain : info.video.codec === 'hevc';
  if (o.quality === 'original' && !shrink && copyable) {
    args.push('-c:v', 'copy');
    if (info.video.codec === 'hevc' && !mkv) args.push('-tag:v', 'hvc1'); // the name Apple players look for
  } else {
    args.push('-vf', filters, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', { original: '16', high: '19', small: '27' }[o.quality]);
  }
  if (info.audio) args.push(...(o.quality !== 'small' && info.audio.codec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', o.quality === 'small' ? '128k' : '256k']));
  if (info.subs.length) args.push('-c:s', mkv ? 'srt' : 'mov_text');
  return [...args, '-dn', '-map_metadata', '0', ...(mkv ? [] : ['-movflags', '+faststart'])];
}

// Trim, crop, reshape and mute, in one go.
function toEdit(info, o, edit) {
  const v = info.video;
  const media = { width: v.shownWidth, height: v.shownHeight };
  const { crop, out, whole, cut } = frame(media, o, edit.box);
  const end = edit.to || info.duration;
  const trimmed = edit.from > 0 || edit.to > 0;
  const before = edit.from ? ['-ss', String(edit.from)] : [];
  if (edit.to) before.push('-t', String(edit.to - edit.from));
  const args = ['-map', `0:v:${v.index}`];
  const resized = out.width !== crop.w || out.height !== crop.h;
  const copyable = v.codec === 'h264' ? v.plain : v.codec === 'hevc';
  if (!whole && !cut && !resized && !trimmed && o.quality === 'high' && copyable) {
    args.push('-c:v', 'copy', ...(v.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])); // only the sound changes, so the picture stays exact
  } else {
    const start = [];
    if (/^mpeg2/.test(v.codec)) start.push('bwdif=deint=interlaced');
    if (v.hdr) start.push(TONEMAP);
    if (v.shownWidth !== v.width || v.shownHeight !== v.height) start.push(`scale=${media.width}:${media.height}:flags=lanczos`);
    start.push('setsar=1');
    const { width: w, height: h } = out;
    const inside = `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`;
    let draw;
    if (!whole) draw = [...start, `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`, ...(resized ? [`scale=${w}:${h}:flags=lanczos`] : [])].join(',');
    else if (o.edges === 'black') draw = [...start, inside, `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`].join(',');
    else {
      // Blurring a small copy looks the same as blurring the full picture, and is many times faster.
      const small = [w, h].map((n) => Math.max(16, Math.round(n / 8) * 2));
      draw = `${start.join(',')},split[a][b];[a]scale=${small[0]}:${small[1]}:force_original_aspect_ratio=increase,crop=${small[0]}:${small[1]},gblur=sigma=${Math.max(4, Math.round(Math.min(...small) / 22))},eq=brightness=-0.06,scale=${w}:${h}:flags=bicubic[back];[b]${inside}[front];[back][front]overlay=(W-w)/2:(H-h)/2`;
    }
    args.push('-vf', `${draw},setsar=1`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', o.quality === 'small' ? '27' : '18');
  }
  if (info.audio && o.sound !== 'remove') args.push('-map', '0:a:0', ...(!trimmed && o.quality === 'high' && info.audio.codec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', o.quality === 'small' ? '128k' : '256k']));
  return { before, seconds: Math.max(0, end - edit.from), args: [...args, '-sn', '-dn', '-map_metadata', '0', '-movflags', '+faststart'] };
}

// A small, simple copy for the preview, when the window can't play the original.
function toLook(info, sound) {
  if (sound) return ['-map', '0:a:0', '-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-vn', '-sn', '-dn', '-movflags', '+faststart'];
  const v = info.video, by = Math.min(1, 540 / Math.min(v.shownWidth, v.shownHeight));
  const side = (n) => Math.max(2, Math.round((n * by) / 2) * 2);
  return ['-map', `0:v:${v.index}`, '-map', '0:a:0?', '-vf', `${v.hdr ? TONEMAP + ',' : ''}scale=${side(v.shownWidth)}:${side(v.shownHeight)},setsar=1`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-g', '15', '-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-sn', '-dn', '-movflags', '+faststart'];
}

function toAudio(info, tool, o) {
  const args = ['-map', '0:a:0'];
  const rest = ['-map_metadata', '0', '-sn', '-dn'];
  if (tool.to === 'WAV') return [...args, '-c:a', `pcm_s${o.depth}le`, ...rest];
  if (tool.to === 'FLAC') return [...args, '-c:a', 'flac', '-compression_level', '8', ...rest];
  if (tool.to === 'OGG') return [...args, '-c:a', 'libvorbis', '-q:a', o.level, ...rest];
  // MP3 and M4A can also carry the album cover.
  const cover = info.cover && /^(mjpeg|png)$/.test(info.cover.codec);
  if (cover) args.push('-map', `0:v:${info.cover.index}`, '-c:v', 'copy', '-disposition:v', 'attached_pic');
  if (tool.to === 'M4A') return [...args, '-c:a', 'aac', '-b:a', `${o.bitrate}k`, '-movflags', '+faststart', ...rest];
  return [...args, '-c:a', 'libmp3lame', '-b:a', `${o.bitrate}k`, '-id3v2_version', '3', ...rest];
}

const JPG_QUALITY = { best: ['-q:v', '1', '-qmin', '1'], high: ['-q:v', '3'], small: ['-q:v', '8'] };
// See-through areas become white, the way people expect, instead of black.
const ON_WHITE = 'format=rgba,split[a][b];[a]lutrgb=r=255:g=255:b=255:a=255[w];[w][b]overlay=format=gbrp,format=';
function toPicture(tool, o, kind) {
  if (tool.to === 'JPG') {
    const pixels = o.quality === 'best' ? 'yuvj444p' : 'yuvj420p';
    // FFmpeg joins the tiles of an iPhone photo itself, and accepts no other filter while doing so.
    return ['-frames:v', '1', ...(kind === 'heic' || kind === 'avif' ? ['-pix_fmt', pixels] : ['-vf', ON_WHITE + pixels]), ...JPG_QUALITY[o.quality]];
  }
  if (tool.to === 'WEBP') return ['-frames:v', '1', '-c:v', 'libwebp', ...(o.quality === 'lossless' ? ['-lossless', '1', '-pix_fmt', 'bgra'] : ['-quality', o.quality === 'small' ? '65' : '88'])];
  if (tool.to === 'ICO') {
    // One icon file holds several sizes. Older programs only understand PNG at 256, so the rest are bitmaps.
    const sizes = [256, 128, 64, 48, 32, 16];
    const square = 'format=rgba,scale=256:256:force_original_aspect_ratio=decrease:flags=lanczos,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=black@0';
    const parts = sizes.map((s, i) => `[p${i}]scale=${s}:${s}:flags=lanczos,format=${i ? 'bgra' : 'rgba'}[o${i}]`);
    return ['-filter_complex', `[0:v]${square},split=${sizes.length}${sizes.map((_, i) => `[p${i}]`).join('')};${parts.join(';')}`,
      ...sizes.flatMap((_, i) => ['-map', `[o${i}]`, `-c:v:${i}`, i ? 'bmp' : 'png']), '-frames:v', '1'];
  }
  return ['-frames:v', '1'];
}

// Pictures keep their type unless another is chosen. MorphKit can read HEIC and AVIF but saves them as JPG.
const resizedType = (kind, o) => (o.format !== 'same' ? o.format : ['heic', 'avif', 'gif'].includes(kind) ? 'jpg' : kind);
function toSize(media, o, type) {
  const { width, height } = scaled(media, percentOf(o));
  const resize = `scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int`;
  if (type === 'jpg') return ['-frames:v', '1', '-vf', `${resize},${ON_WHITE}yuvj444p`, ...JPG_QUALITY.best];
  if (type === 'webp') return ['-frames:v', '1', '-vf', resize, '-c:v', 'libwebp', '-quality', '92'];
  if (type === 'bmp') return ['-frames:v', '1', '-vf', resize, '-pix_fmt', 'bgr24'];
  return ['-frames:v', '1', '-vf', resize];
}

// The AI returns plain color. If the picture was see-through, that part is enlarged the usual way and put back.
function fromPixels({ width, height }, type, seeThrough) {
  const end = { jpg: `${ON_WHITE}yuvj444p`, bmp: 'format=bgr24' }[type] || (seeThrough ? 'format=rgba' : 'format=rgb24');
  const draw = seeThrough ? `[1:v]format=rgba,alphaextract,scale=${width}:${height}:flags=lanczos[mask];[0:v][mask]alphamerge,${end}` : `[0:v]${end}`;
  return ['-filter_complex', draw, '-frames:v', '1', ...(type === 'jpg' ? JPG_QUALITY.best : type === 'webp' ? ['-c:v', 'libwebp', '-quality', '92'] : [])];
}

// Sounds keep their type unless another is chosen. MorphKit can read WMA but saves it as MP3.
const croppedType = (info, o) => (o.format !== 'same' ? o.format : { mp3: 'mp3', aac: 'm4a', alac: 'm4a', flac: 'flac', vorbis: 'ogg', opus: 'opus' }[info.audio.codec] || (/^pcm_/.test(info.audio.codec) ? 'wav' : 'mp3'));
// media.duration was counted from the sound itself, which some files report wrongly.
function toCrop(info, o, edit, type, media) {
  const { codec, rate } = info.audio;
  const end = Math.min(edit.to || media.duration, media.duration), length = end - edit.from;
  const filters = [`atrim=start=${edit.from}:end=${end}`, 'asetpts=PTS-STARTPTS'], fade = fadeTime(length);
  if (o.fade === 'in' || o.fade === 'both') filters.push(`afade=t=in:d=${fade}`);
  if (o.fade === 'out' || o.fade === 'both') filters.push(`afade=t=out:st=${length - fade}:d=${fade}`);
  const args = ['-map', '0:a:0', '-af', filters.join(',')];
  if ((type === 'mp3' || type === 'm4a') && info.cover && /^(mjpeg|png)$/.test(info.cover.codec)) args.push('-map', `0:v:${info.cover.index}`, '-c:v', 'copy', '-disposition:v', 'attached_pic');
  // Saving again always loses a little, so it uses one step more than the original had.
  const kbps = `${rate > 0 && rate < 1000 ? [128, 192, 256, 320].find((r) => r >= rate * 1.2) || 320 : 256}k`;
  const lossless = /^(pcm_|flac|alac)/.test(codec);
  const save = {
    mp3: ['-c:a', 'libmp3lame', '-b:a', lossless ? '320k' : kbps, '-id3v2_version', '3'],
    m4a: [...(codec === 'alac' && o.format === 'same' ? ['-c:a', 'alac'] : ['-c:a', 'aac', '-b:a', lossless ? '256k' : kbps]), '-movflags', '+faststart'],
    wav: ['-c:a', /^pcm_(s16|s24|s32|f32)le$/.test(codec) ? codec : codec === 'flac' || codec === 'alac' ? 'pcm_s24le' : 'pcm_s16le'],
    flac: ['-c:a', 'flac', '-compression_level', '8'], ogg: ['-c:a', 'libvorbis', '-q:a', '7'], opus: ['-c:a', 'libopus', '-b:a', '160k'],
  }[type];
  return { length, args: [...args, ...save, '-map_metadata', '0', '-sn', '-dn'] };
}

// A GIF needs two runs: the first picks the best 256 colors, the second draws with them.
function toGif(info, o, palette) {
  const clip = o.clip || { from: 0, to: 0 };
  const before = clip.from ? ['-ss', String(clip.from)] : [];
  if (clip.to) before.push('-t', String(clip.to - clip.from));
  const width = Number(o.width) && Number(o.width) < info.video.width ? `,scale=${o.width}:-2:flags=lanczos` : '';
  const draw = `${info.video.hdr ? TONEMAP + ',' : ''}fps=${o.fps}${width}`;
  const end = clip.to || info.duration;
  return {
    before, seconds: Math.max(0, Math.min(end, info.duration || end) - clip.from),
    first: ['-map', `0:v:${info.video.index}`, '-vf', `${draw},palettegen=stats_mode=diff`, '-frames:v', '1', palette],
    second: ['-i', palette, '-lavfi', `[0:v:${info.video.index}]${draw}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0'],
  };
}

// FFmpeg's own words are for engineers; these are for everyone else.
function explain(log) {
  if (/No space left|ENOSPC/i.test(log)) return 'Your disk is full. Free up some space, then try again.';
  if (/Permission denied|EACCES|EPERM|ENOENT/i.test(log)) return 'MorphKit was stopped from saving in this folder. Choose a different one, or allow MorphKit in your antivirus or ransomware protection.';
  if (/EBUSY|being used by another process/i.test(log)) return 'Another program is using this file. Close it there, then try again.';
  if (/password|protected/i.test(log)) return 'This PDF has a password. Remove the password, then try again.';
  if (/Invalid data|moov atom not found|could not find codec|End of file|corrupt/i.test(log)) return 'This file is damaged or incomplete, so it can’t be converted.';
  return 'This file couldn’t be converted. It may use a format MorphKit doesn’t know.';
}

module.exports = { fromPixels, toCrop, croppedType, toEdit, toLook, toSize, resizedType, parseProbe, toVideo, toAudio, toPicture, toGif, explain };
