// Ponte entre o programa e a janela do app: só o que a captura da tela precisa.
const { contextBridge, ipcRenderer, sharedTexture } = require('electron');

contextBridge.exposeInMainWorld('screenCapture', {
  start: fps => ipcRenderer.invoke('capture-start', fps),
  stop: id => ipcRenderer.send('capture-stop', id),
  setFps: (id, fps) => ipcRenderer.send('capture-fps', id, fps)
});
sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }, id) => {
  const frame = importedSharedTexture.getVideoFrame();
  window.postMessage({ capture: id, frame }, location.origin, [frame]);
  importedSharedTexture.release();
});
ipcRenderer.on('capture-ended', (_, id, closed) => window.postMessage({ capture: id, ended: true, closed }, location.origin));
