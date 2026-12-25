// The only doorway between the window and the rest of the app.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => { ipcRenderer.on(channel, (_e, value) => fn(value)); };

contextBridge.exposeInMainWorld('morph', {
  mac: process.platform === 'darwin',
  init: call('init'),
  scanner: call('scanner'),
  set: call('set'),
  chooseFolder: call('choose-folder'),
  // The window hands over files the person chose; only their location is passed on.
  add: (tool, files) => ipcRenderer.invoke('add', tool, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  start: call('start'),
  again: call('again'),
  prepare: call('prepare'),
  weigh: call('weigh'),
  cancel: call('cancel'),
  remove: call('remove'),
  open: call('open'),
  reveal: call('reveal'),
  drag: (id) => ipcRenderer.send('drag', id),
  onItem: on('item'),
  onRemoved: on('removed'),
});
