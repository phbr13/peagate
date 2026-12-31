// Ponte entre o programa e a janela do app: a captura da tela e os ajustes salvos.
const { contextBridge, ipcRenderer, sharedTexture } = require('electron');

contextBridge.exposeInMainWorld('screenCapture', {
  start: fps => ipcRenderer.invoke('capture-start', fps),
  alive: () => ipcRenderer.invoke('capture-alive'),
  stop: id => ipcRenderer.send('capture-stop', id),
  setFps: (id, fps) => ipcRenderer.send('capture-fps', id, fps)
});
// lidos de uma vez, antes de a página desenhar, para o visual já abrir certo
contextBridge.exposeInMainWorld('savedSettings', {
  all: ipcRenderer.sendSync('settings-read'),
  save: (key, value) => ipcRenderer.send('settings-save', key, value)
});
sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }, id) => {
  const frame = importedSharedTexture.getVideoFrame();
  window.postMessage({ capture: id, frame }, location.origin, [frame]);
  importedSharedTexture.release();
});
ipcRenderer.on('capture-ended', (_, id, closed) => window.postMessage({ capture: id, ended: true, closed }, location.origin));
