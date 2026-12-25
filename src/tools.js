// Every converter in the app. The window draws itself from this list and the engine obeys it,
// so adding a tool here is enough to make it appear, be searchable and accept files.
const CATEGORIES = [
  { id: 'video', name: 'Video' },
  { id: 'audio', name: 'Audio' },
  { id: 'image', name: 'Image' },
  { id: 'document', name: 'Documents' },
];

const choice = (id, name, hint) => ({ id, name, hint });

const VIDEO = [
  { id: 'quality', name: 'Quality', choices: [
    choice('original', 'Original', 'Keeps the exact picture when it can. Fastest.'),
    choice('high', 'High', 'Looks the same and plays on nearly everything.'),
    choice('small', 'Small file', 'Much smaller, with slightly softer detail.'),
  ] },
  { id: 'size', name: 'Resolution', choices: [
    choice('same', 'Same'), choice('1080', '1080p'), choice('720', '720p'),
  ] },
];
const WEBM = [
  { id: 'quality', name: 'Quality', choices: [
    choice('high', 'High', 'Looks close to the original.'),
    choice('small', 'Small file', 'Best for web pages.'),
  ] },
  VIDEO[1],
];
const MP3 = [{ id: 'bitrate', name: 'Sound quality', choices: [
  choice('320', 'Best', '320 kbps. The highest MP3 allows.'),
  choice('192', 'Standard', '192 kbps. Great for music.'),
  choice('128', 'Small file', '128 kbps. Fine for speech.'),
] }];
const M4A = [{ id: 'bitrate', name: 'Sound quality', choices: [
  choice('256', 'Best', '256 kbps. As good as music stores sell.'),
  choice('192', 'Standard', '192 kbps. Great for music.'),
  choice('96', 'Small file', '96 kbps. Fine for speech.'),
] }];
const OGG = [{ id: 'level', name: 'Sound quality', choices: [
  choice('8', 'Best', 'About 256 kbps.'), choice('5', 'Standard', 'About 160 kbps.'), choice('2', 'Small file', 'About 96 kbps.'),
] }];
const SVG = [{ id: 'side', name: 'Longest side', choices: [
  choice('same', 'Same', 'The size saved in the file.'), choice('1024', '1024', 'Pixels. Good for screens.'),
  choice('2048', '2048', 'Pixels. Sharp on any screen.'), choice('4096', '4096', 'Pixels. Good for print.'),
] }];
const WAV = [{ id: 'depth', name: 'Sound quality', choices: [
  choice('16', 'CD', '16-bit. Works in every program.'),
  choice('24', 'Studio', '24-bit. For editing and mixing.'),
] }];
const JPG = [{ id: 'quality', name: 'Quality', choices: [
  choice('best', 'Best', 'No visible change.'),
  choice('high', 'High', 'A good balance for sharing.'),
  choice('small', 'Small file', 'Quick to upload and send.'),
] }];
const WEBP = [{ id: 'quality', name: 'Quality', choices: [
  choice('lossless', 'Exact', 'Every pixel stays the same.'),
  choice('high', 'High', 'Looks the same, far smaller.'),
  choice('small', 'Small file', 'Best for web pages.'),
] }];
const GIF = [
  { id: 'width', name: 'Width', choices: [
    choice('320', '320'), choice('480', '480'), choice('720', '720'), choice('same', 'Same'),
  ] },
  { id: 'fps', name: 'Smoothness', choices: [
    choice('10', '10 fps', 'Smallest file.'), choice('15', '15 fps', 'A good balance.'), choice('25', '25 fps', 'Smoothest, and the largest file.'),
  ] },
  { id: 'clip', name: 'Part to use', type: 'clip' },
];
const TO_PDF = [
  { id: 'pages', name: 'Files', choices: [
    choice('one', 'One PDF', 'One picture per page, in this order.'),
    choice('each', 'One each', 'A PDF for every picture.'),
  ] },
  { id: 'paper', name: 'Page size', choices: [choice('fit', 'Fit picture'), choice('a4', 'A4')] },
];
const PDF_JPG = [{ id: 'dpi', name: 'Sharpness', choices: [
  choice('100', 'Screen', '100 dpi. Quick to share.'),
  choice('200', 'High', '200 dpi. Crisp text.'),
  choice('300', 'Print', '300 dpi. Largest files.'),
] }];

// Quick video editor. Trimming and the crop box belong to each video, so they travel separately.
const EDIT = [
  { id: 'shape', name: 'Shape', choices: [
    choice('same', 'Original', 'Drag the corners to crop'), choice('16:9', '16:9', 'YouTube and TV'), choice('9:16', '9:16', 'TikTok, Reels and Shorts'),
    choice('4:5', '4:5', 'Instagram posts'), choice('5:4', '5:4', 'Classic photo shape'), choice('1:1', '1:1', 'Square posts'),
  ] },
  { id: 'edges', name: 'To fit that shape', unless: { shape: 'same' }, choices: [
    choice('fill', 'Crop', 'Drag the frame to choose what stays'), choice('blur', 'Blur edges', 'Nothing is cut off'), choice('black', 'Black bars', 'Nothing is cut off'),
  ] },
  { id: 'sound', name: 'Sound', half: true, choices: [choice('keep', 'Keep'), choice('remove', 'Remove')] },
  { id: 'quality', name: 'Quality', half: true, choices: [choice('high', 'High'), choice('small', 'Small file')] },
  VIDEO[1],
];
const CROP = [
  { id: 'fade', name: 'Fade', choices: [
    choice('none', 'None', 'Starts and stops at once'), choice('in', 'In', 'Starts softly'), choice('out', 'Out', 'Ends softly'), choice('both', 'Both', 'Soft at both ends'),
  ] },
  { id: 'format', name: 'Save as', choices: [choice('same', 'Same type'), choice('mp3', 'MP3'), choice('wav', 'WAV'), choice('m4a', 'M4A')] },
];
const RESIZE = [
  { id: 'method', name: 'Method', choices: [choice('plain', 'Resize', 'Any size, right away'), choice('ai', 'AI upscale', 'Adds detail to small or blurry pictures')] },
  { id: 'times', name: 'Enlarge', half: true, only: { method: 'ai' }, choices: [choice('2', '2x'), choice('4', '4x')] },
  { id: 'model', name: 'Quality', half: true, only: { method: 'ai' }, choices: [choice('best', 'Best'), choice('fast', 'Fast')] },
  { id: 'percent', name: 'Size', type: 'scale' },
  { id: 'format', name: 'Save as', choices: [choice('same', 'Same type'), choice('jpg', 'JPG'), choice('png', 'PNG'), choice('webp', 'WEBP')] },
];
const PRIVACY = [
  { id: 'date', name: 'Date', half: true, choices: [choice('remove', 'Remove'), choice('keep', 'Keep')] },
  { id: 'name', name: 'File name', half: true, choices: [choice('keep', 'Keep'), choice('new', 'New')] },
];

// id is always from-to; accept lists what may be dropped on it; preset is the starting choice.
const tool = (category, from, to, about, accept, options, preset, words = '') => ({
  id: `${from}-${to}`.toLowerCase(), category, from, to, about, accept, options, preset, words,
});
// Tools that change a file rather than convert it have a name, verbs, and a large preview (studio).
const editor = (id, name, does, doing, studio, takes, ...rest) => ({ ...tool(...rest), id, name, does, doing, studio, takes });
const EXACT = { quality: 'high', size: 'same' };
const STILL = { quality: 'original', size: 'same' };

const TOOLS = [
  editor('edit-video', 'Video editor', 'Export', 'Exporting', 'video', 'most videos',
    'video', 'Edit', 'MP4', 'Trim, crop, mute or change shape', ['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.wmv', '.flv', '.mpg', '.mpeg', '.3gp', '.3g2'],
    EDIT, { shape: 'same', edges: 'fill', sound: 'keep', quality: 'high', size: 'same' },
    'editor trim trimmer cut shorten crop cropper resize resizer resolution ratio aspect mute silent remove audio 16 9 4 5 1 vertical square tiktok reels shorts instagram youtube animator quick'),
  tool('video', 'MP4', 'GIF', 'Loop a clip anywhere', ['.mp4', '.m4v'], GIF, { width: '480', fps: '15', clip: { from: 0, to: 0 } }, 'animated animation meme loop'),
  tool('video', 'MOV', 'MP4', 'iPhone and Mac clips for any device', ['.mov'], VIDEO, STILL, 'iphone apple quicktime prores'),
  tool('video', 'MP4', 'MOV', 'Ready for Final Cut and QuickTime', ['.mp4', '.m4v'], VIDEO, STILL, 'apple mac quicktime final cut editing'),
  tool('video', 'MKV', 'MP4', 'Play it on phones and TVs', ['.mkv'], VIDEO, STILL, 'matroska movie film tv'),
  tool('video', 'AVI', 'MP4', 'Bring older videos up to date', ['.avi'], VIDEO, { quality: 'high', size: 'same' }, 'old camera divx xvid'),
  tool('video', 'WEBM', 'MP4', 'Web videos that open anywhere', ['.webm'], VIDEO, { quality: 'high', size: 'same' }, 'web browser vp9 screen recording'),
  tool('video', 'MP4', 'WEBM', 'Lighter video for websites', ['.mp4', '.m4v'], WEBM, { quality: 'high', size: 'same' }, 'web browser vp9 html'),
  tool('video', 'GIF', 'MP4', 'Smaller and sharper than a GIF', ['.gif'], [WEBM[0]], { quality: 'high' }, 'animated animation instagram'),
  tool('video', 'MOV', 'GIF', 'Loop an iPhone or screen clip', ['.mov'], GIF, { width: '480', fps: '15', clip: { from: 0, to: 0 } }, 'animated animation meme iphone apple'),
  tool('video', 'WEBM', 'GIF', 'Loop a web clip anywhere', ['.webm'], GIF, { width: '480', fps: '15', clip: { from: 0, to: 0 } }, 'animated animation meme sticker'),
  tool('video', 'MP4', 'MKV', 'Same picture, in an open format', ['.mp4', '.m4v'], VIDEO, STILL, 'matroska movie film'),
  tool('video', 'MP4', 'AVI', 'For older players and editors', ['.mp4', '.m4v'], WEBM, EXACT, 'old player tv xvid divx'),
  tool('video', 'WMV', 'MP4', 'Windows videos for any device', ['.wmv', '.asf'], VIDEO, EXACT, 'windows media movie maker old'),
  tool('video', 'FLV', 'MP4', 'Rescue old Flash videos', ['.flv'], VIDEO, EXACT, 'flash stream obs old'),
  tool('video', 'MPG', 'MP4', 'DVD-era videos, made playable', ['.mpg', '.mpeg', '.vob'], VIDEO, EXACT, 'mpeg dvd vob camcorder old'),
  tool('video', '3GP', 'MP4', 'Clips from older phones', ['.3gp', '.3g2'], VIDEO, EXACT, 'phone nokia mobile old'),

  editor('crop-audio', 'Audio cropper', 'Export', 'Exporting', 'audio', 'MP3, WAV, M4A and more',
    'audio', 'Crop', 'Audio', 'Keep just the part you want', ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wma'],
    CROP, { fade: 'none', format: 'same' },
    'cropper cropping trim trimmer cut cutter shorten clip song music sound voice recording ringtone fade mp3 wav m4a'),
  tool('audio', 'MP4', 'MP3', 'Pull the sound out of a video', ['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi'], MP3, { bitrate: '192' }, 'extract sound music song audio from video'),
  tool('audio', 'WAV', 'MP3', 'Shrink recordings for sharing', ['.wav'], MP3, { bitrate: '320' }, 'recording voice compress music song'),
  tool('audio', 'MP3', 'WAV', 'Uncompressed, for editing', ['.mp3'], WAV, { depth: '16' }, 'editing daw music song'),
  tool('audio', 'M4A', 'MP3', 'Voice memos and Apple Music files', ['.m4a', '.aac'], MP3, { bitrate: '192' }, 'iphone voice memo aac apple music song'),
  tool('audio', 'FLAC', 'MP3', 'Lossless albums, made portable', ['.flac'], MP3, { bitrate: '320' }, 'lossless hifi music song'),
  tool('audio', 'OGG', 'MP3', 'Game and web sounds, made portable', ['.ogg', '.oga'], MP3, { bitrate: '192' }, 'vorbis game music song'),
  tool('audio', 'OPUS', 'MP3', 'WhatsApp and Telegram voice messages', ['.opus', '.ogg', '.oga'], MP3, { bitrate: '192' }, 'whatsapp telegram voice message note'),
  tool('audio', 'WMA', 'MP3', 'Windows music for any device', ['.wma'], MP3, { bitrate: '192' }, 'windows media player music song old'),
  tool('audio', 'MP4', 'WAV', 'Uncompressed sound from a video', ['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi'], WAV, { depth: '16' }, 'extract sound audio from video editing daw'),
  tool('audio', 'WAV', 'FLAC', 'Half the size, nothing lost', ['.wav'], [], {}, 'lossless hifi compress music'),
  tool('audio', 'FLAC', 'WAV', 'Lossless, ready for editing', ['.flac'], WAV, { depth: '16' }, 'lossless editing daw music'),
  tool('audio', 'MP3', 'M4A', 'For iPhone and Apple Music', ['.mp3'], M4A, { bitrate: '256' }, 'iphone aac apple music song'),
  tool('audio', 'MP3', 'OGG', 'For games and websites', ['.mp3'], OGG, { level: '5' }, 'vorbis game engine unity godot sound'),

  tool('image', 'PNG', 'JPG', 'Smaller pictures for sharing', ['.png'], JPG, { quality: 'best' }, 'jpeg photo picture screenshot compress'),
  tool('image', 'JPG', 'PNG', 'No more quality loss when editing', ['.jpg', '.jpeg', '.jfif'], [], {}, 'jpeg photo picture lossless'),
  tool('image', 'HEIC', 'JPG', 'iPhone photos that open anywhere', ['.heic', '.heif'], JPG, { quality: 'best' }, 'iphone apple photo picture jpeg heif'),
  tool('image', 'WEBP', 'PNG', 'Saved web pictures, usable again', ['.webp'], [], {}, 'web photo picture browser google'),
  tool('image', 'PNG', 'WEBP', 'Faster pictures for websites', ['.png'], WEBP, { quality: 'high' }, 'web photo picture compress'),
  tool('image', 'SVG', 'PNG', 'Vector art at any size', ['.svg'], SVG, { side: '2048' }, 'vector logo icon illustrator picture'),
  tool('image', 'PSD', 'PNG', 'See Photoshop files without Photoshop', ['.psd'], [], {}, 'photoshop adobe picture design layers'),
  tool('image', 'PNG', 'ICO', 'Icons for Windows and websites', ['.png'], [], {}, 'icon favicon windows logo'),
  tool('image', 'WEBP', 'JPG', 'Web pictures that open anywhere', ['.webp'], JPG, { quality: 'best' }, 'web photo picture browser google jpeg'),
  tool('image', 'JPG', 'WEBP', 'Lighter photos for websites', ['.jpg', '.jpeg', '.jfif'], WEBP, { quality: 'high' }, 'web photo picture compress jpeg'),
  tool('image', 'HEIC', 'PNG', 'iPhone photos, ready for editing', ['.heic', '.heif'], [], {}, 'iphone apple photo picture heif'),
  tool('image', 'AVIF', 'JPG', 'New web pictures that open anywhere', ['.avif'], JPG, { quality: 'best' }, 'web photo picture browser jpeg'),
  tool('image', 'TIFF', 'JPG', 'Scans and prints, easy to share', ['.tif', '.tiff'], JPG, { quality: 'best' }, 'tif print photo picture jpeg'),
  tool('image', 'BMP', 'PNG', 'Same picture, far smaller', ['.bmp'], [], {}, 'bitmap paint windows picture'),

  editor('resize-image', 'Image resizer', 'Resize', 'Resizing', 'image', 'JPG, PNG, HEIC and more',
    'image', 'Resize', 'Image', 'Resize a picture, or upscale it with AI', ['.jpg', '.jpeg', '.jfif', '.png', '.webp', '.heic', '.heif', '.avif', '.tif', '.tiff', '.bmp'],
    RESIZE, { method: 'plain', times: '4', model: 'best', percent: 50, format: 'same' },
    'resizer resolution pixels dimensions scale bigger smaller larger enlarge reduce increase shrink upscale upscaler upscaling ai 2x 4x enhance sharpen pixelated blurry quality compress photo picture jpg png'),
  editor('clean-privacy', 'Privacy cleaner', 'Clean', 'Cleaning', 'privacy', 'JPG, PNG, WEBP, HEIC, AVIF, MP4 and MOV',
    'image', 'Clean', 'Privacy', 'See what a photo or video gives away, and remove it', ['.jpg', '.jpeg', '.jfif', '.png', '.webp', '.heic', '.heif', '.avif', '.mp4', '.m4v', '.mov', '.3gp', '.3g2'],
    PRIVACY, { date: 'remove', name: 'keep' },
    'cleaner cleaning private metadata exif gps location place address date camera phone hidden data info details remove strip delete erase anonymous anonymize safe share photo picture video iphone xmp iptc c2pa prompt'),
  tool('document', 'JPG', 'PDF', 'Turn photos and scans into one file', ['.jpg', '.jpeg', '.jfif', '.png', '.webp', '.heic', '.heif'], TO_PDF, { pages: 'one', paper: 'fit' }, 'jpeg png image picture photo scan combine merge document'),
  tool('document', 'PDF', 'JPG', 'Save every page as a picture', ['.pdf'], PDF_JPG, { dpi: '200' }, 'jpeg image picture pages export document'),
  tool('document', 'PNG', 'PDF', 'Screenshots and designs in one file', ['.png'], TO_PDF, { pages: 'one', paper: 'fit' }, 'image picture screenshot combine merge document'),
  tool('document', 'HEIC', 'PDF', 'iPhone photos in one document', ['.heic', '.heif'], TO_PDF, { pages: 'one', paper: 'fit' }, 'iphone apple photo picture scan combine merge document'),
  tool('document', 'PDF', 'PNG', 'Pages as crisp, exact pictures', ['.pdf'], PDF_JPG, { dpi: '200' }, 'image picture pages export document'),
];

const byId = new Map(TOOLS.map((t) => [t.id, t]));

// Keeps only choices the tool really offers; anything else falls back to its preset.
function cleanOptions(tool, given) {
  const out = {};
  for (const option of tool.options) {
    const value = given && typeof given === 'object' ? given[option.id] : undefined;
    if (option.type === 'clip') {
      const time = (v) => (Number.isFinite(v) && v >= 0 && v < 360000 ? Math.round(v * 100) / 100 : 0);
      const clip = { from: time(value && value.from), to: time(value && value.to) };
      out[option.id] = clip.to && clip.to <= clip.from ? { from: clip.from, to: 0 } : clip;
    } else if (option.type === 'scale') out[option.id] = Number.isFinite(value) ? Math.min(400, Math.max(1, value)) : tool.preset[option.id];
    else out[option.id] = option.choices.some((c) => c.id === value) ? value : tool.preset[option.id];
  }
  return out;
}

// What was done to one video: the part to keep and the crop box, as parts of the picture from 0 to 1.
function cleanEdit(given) {
  const g = given && typeof given === 'object' ? given : {};
  const time = (v) => (Number.isFinite(v) && v > 0 && v < 360000 ? v : 0);
  const edit = { from: time(g.from), to: time(g.to), box: null };
  if (edit.to && edit.to <= edit.from) edit.to = 0;
  const b = g.box;
  if (b && [b.x, b.y, b.w, b.h].every((v) => Number.isFinite(v) && v >= -1e-6 && v <= 1) && b.w > 0.01 && b.h > 0.01 && b.x + b.w < 1.001 && b.y + b.h < 1.001) edit.box = { x: Math.max(0, b.x), y: Math.max(0, b.y), w: b.w, h: b.h };
  return edit;
}

module.exports = { cleanEdit, CATEGORIES, TOOLS, byId, cleanOptions };
