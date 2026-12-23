const test = require('node:test');
const assert = require('node:assert/strict');
const { search } = require('../src/renderer/search');
const { TOOLS, cleanOptions, byId } = require('../src/tools');

const ids = (text) => search(TOOLS, text).map((t) => t.id);

test('finds a converter however it is asked for', () => {
  for (const [text, first] of [
    ['mov to mp4', 'mov-mp4'], ['MP4 MOV', 'mp4-mov'], ['mp4 to gif', 'mp4-gif'], ['.jpeg to png', 'jpg-png'], ['png jpeg', 'png-jpg'],
    ['convert my mp4 to mp3', 'mp4-mp3'], ['iphone photo', 'heic-jpg'], ['voice memo', 'm4a-mp3'], ['heif', 'heic-jpg'], ['pdf to jpg', 'pdf-jpg'],
    ['jpg pdf', 'jpg-pdf'], ['flac', 'flac-mp3'], ['mkv', 'mkv-mp4'], ['meme', 'mp4-gif'], ['mp4>webm', 'mp4-webm'], ['scan', 'jpg-pdf'],
    ['whatsapp voice', 'opus-mp3'], ['favicon', 'png-ico'], ['photoshop', 'psd-png'], ['tif to jpg', 'tiff-jpg'], ['mpeg', 'mpg-mp4'], ['logo', 'svg-png'], ['png pdf', 'png-pdf'],
    ['upscale', 'resize-image'], ['image upscaler', 'resize-image'], ['4x', 'resize-image'], ['pixelated photo', 'resize-image'], ['ai', 'resize-image'],
    ['crop audio', 'crop-audio'], ['trim song', 'crop-audio'], ['audio cropper', 'crop-audio'], ['cut mp3', 'crop-audio'], ['ringtone', 'crop-audio'], ['video editor', 'edit-video'], ['image resizer', 'resize-image'],
    ['trim video', 'edit-video'], ['crop video', 'edit-video'], ['remove audio', 'edit-video'], ['9:16', 'edit-video'], ['mute', 'edit-video'], ['resize image', 'resize-image'], ['image resolution', 'resize-image'], ['resize video', 'edit-video'], ['edit', 'edit-video'],
  ]) assert.equal(ids(text)[0], first, text);
});
test('narrows while typing, and says so when nothing fits', () => {
  assert.equal(ids('').length, TOOLS.length);
  assert.ok(ids('m').length > 5);
  assert.deepEqual(ids('docx'), []);
  assert.deepEqual(ids('mov to mp4'), ['mov-mp4', 'mp4-mov']);
  assert.deepEqual(ids('???'), []);
  assert.equal(ids('video').length >= 8, true);
});
test('only accepts choices a tool really offers', () => {
  const gif = byId.get('mp4-gif');
  assert.deepEqual(cleanOptions(gif, { width: '9999', fps: '25', clip: { from: 5, to: 2 }, evil: 1 }), { width: '480', fps: '25', clip: { from: 5, to: 0 } });
  assert.deepEqual(cleanOptions(gif, null), gif.preset);
});
