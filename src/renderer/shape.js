// The sums behind resizing and cropping. The window previews with them and the engine exports with
// them, so what is shown is what gets made.
(function (root) {
  const RATIOS = { '16:9': [16, 9], '9:16': [9, 16], '4:5': [4, 5], '5:4': [5, 4], '1:1': [1, 1] };
  const LONGEST = 12000; // enlarging stops here, before files become too big to open
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);

  // A picture at a percentage of its size.
  function scaled({ width, height }, percent) {
    const long = Math.max(width, height);
    const by = percent > 100 ? Math.min(percent / 100, Math.max(1, LONGEST / long)) : percent / 100;
    return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
  }

  // What the choices mean as a percentage, and whether AI would make it larger than files can sensibly be.
  const percentOf = (o) => (o.method === 'ai' ? Number(o.times) * 100 : o.percent);
  const tooLarge = ({ width, height }, o) => o.method === 'ai' && Math.max(width, height) * Number(o.times) > LONGEST;

  // The width of a box compared to its height, when both are written as parts of the video (0 to 1).
  const slope = ({ width, height }, shape) => (RATIOS[shape] ? (RATIOS[shape][0] / RATIOS[shape][1]) / (width / height) : 0);

  // The largest box of that shape, in the middle.
  function middle(media, shape) {
    const k = slope(media, shape);
    if (!k) return { x: 0, y: 0, w: 1, h: 1 };
    const w = Math.min(1, k), h = Math.min(1, 1 / k);
    return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }

  // -> which pixels to keep, and the size of the finished video.
  function frame(media, { shape, edges, size }, box) {
    const { width, height } = media;
    const ratio = RATIOS[shape];
    const whole = Boolean(ratio) && edges !== 'fill'; // nothing is cut; the gaps are filled instead
    const part = whole ? middle(media) : box || middle(media, shape);
    const w = Math.min(even(part.w * width), Math.floor(width / 2) * 2), h = Math.min(even(part.h * height), Math.floor(height / 2) * 2);
    const crop = { w, h, x: Math.max(0, Math.min(Math.round(part.x * width), width - w)), y: Math.max(0, Math.min(Math.round(part.y * height), height - h)) };
    const limit = Number(size) || 0, short = Math.min(w, h);
    let out;
    if (ratio) {
      // A chosen shape at 1080p is always the exact size that sites ask for, such as 1080 x 1920.
      const [a, b] = ratio, side = limit || short;
      out = a <= b ? { width: even(side), height: even((side * b) / a) } : { width: even((side * a) / b), height: even(side) };
    } else {
      const by = limit && short > limit ? limit / short : 1;
      out = { width: even(w * by), height: even(h * by) };
    }
    return { crop, out, whole, cut: w < Math.floor(width / 2) * 2 || h < Math.floor(height / 2) * 2 };
  }

  // How long a fade lasts in a sound of this length, and how loud it is at any moment (0 to 1).
  const fadeTime = (length) => Math.min(2, length / 3);
  function loudness(at, length, fade) {
    const long = fadeTime(length);
    const start = fade === 'in' || fade === 'both' ? at / long : 1, end = fade === 'out' || fade === 'both' ? (length - at) / long : 1;
    return Math.max(0, Math.min(1, start, end));
  }

  const all = { percentOf, tooLarge, fadeTime, loudness, RATIOS, scaled, slope, middle, frame };
  if (typeof module !== 'undefined') module.exports = all; else root.shapes = all;
})(globalThis);
