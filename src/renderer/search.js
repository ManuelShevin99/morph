// Finds converters the way people ask for them: "mov to mp4", "jpeg", "iphone photo", "song from video".
(function (root) {
  const FILLER = new Set(['to', 'into', 'from', 'in', 'as', 'a', 'an', 'the', 'my', 'of', 'for', 'convert', 'converter', 'converting', 'change', 'turn', 'file', 'files', 'format']);
  const SAME = { jpeg: 'jpg', heif: 'heic', tif: 'tiff', mpeg: 'mpg', aac: 'm4a', quicktime: 'mov', photos: 'photo', pictures: 'picture', images: 'image', videos: 'video', songs: 'song' };

  const words = (text) => String(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => SAME[w] || w);

  function score(tool, asked, formats) {
    const from = tool.from.toLowerCase(), to = tool.to.toLowerCase();
    const extra = words(`${tool.words} ${tool.about} ${tool.category}`);
    let total = 0;
    for (const [i, word] of asked.entries()) {
      const last = i === asked.length - 1;
      let best = 0;
      // The first format named is usually the one people have; the last is the one they want.
      if (from.startsWith(word)) best = (from === word ? 60 : 40) + (i === 0 ? 20 : 0);
      if (to.startsWith(word)) best = Math.max(best, (to === word ? 55 : 35) + (last && asked.length > 1 ? 30 : 0));
      if (!best) best = extra.includes(word) ? 25 : word.length > 1 && !formats.has(word) && extra.some((w) => w.startsWith(word)) ? 15 : 0;
      if (!best) return 0; // every word has to mean something
      total += best;
    }
    return total - (tool.name ? 1 : 0); // on a tie, a plain converter comes first
  }

  function search(tools, text) {
    const all = words(text);
    const asked = all.filter((w) => !FILLER.has(w));
    if (!asked.length) return all.length || !String(text).trim() ? [...tools] : [];
    const formats = new Set(tools.flatMap((t) => [t.from.toLowerCase(), t.to.toLowerCase()])); // so "mov" doesn't find "movie"
    return tools.map((tool, i) => ({ tool, i, s: score(tool, asked, formats) })).filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.tool);
  }

  if (typeof module !== 'undefined') module.exports = { search }; else root.search = search;
})(globalThis);
