// Imagem da tela. Quem captura é o videocap.exe, que entrega cada quadro pela placa de vídeo,
// sem passar pela memória. Daqui ele segue para a janela do app (preload.js e stream.js).
// Se algo falhar, a janela usa a captura do próprio Chrome.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ipcMain, screen, sharedTexture } = require('electron');
const sources = require('./sources');

const EXE = path.join(__dirname, '..', 'videocap.exe').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);

const running = new Map(); // número da captura -> processo
let nextId = 1;

function targetOf(src) {
  if (src.id.startsWith('window:')) return ['--janela=' + src.id.split(':')[1]];
  const display = screen.getAllDisplays().find(d => String(d.id) === src.display_id);
  if (!display) return null;
  const { x, y, width, height } = display.bounds;
  const p = screen.dipToScreenPoint({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) });
  return ['--x=' + p.x, '--y=' + p.y];
}

// devolve o número da captura, ou 0 se não der para usar
async function start(frame, fps) {
  if (!fs.existsSync(EXE)) return 0;
  const src = await sources.current(), target = src && targetOf(src);
  if (!target) return 0;
  const id = nextId++;
  const p = spawn(EXE, ['--pai=' + process.pid, '--fps=' + (Number(fps) || 60), ...target], { windowsHide: true });
  running.set(id, p);
  let rest = '';
  p.stdin.on('error', () => {}); // fechou antes de ler: tudo bem
  p.stdout.on('data', data => {
    const lines = (rest + data).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (line.startsWith('ACABOU')) { ended(true); continue; }
      const [, slot, handle, width, height] = line.trim().split(' ');
      deliver(frame, id, handle, { width: Number(width), height: Number(height) }, () => p.stdin.write(`R ${slot}\n`));
    }
  });
  p.stderr.on('data', d => { if (!/^OK/.test(d)) console.error('videocap:', String(d).trim()); });
  p.on('error', e => { console.error('videocap:', e.message); ended(false); });
  p.on('exit', () => ended(false));
  function ended(windowClosed) {
    // se já saiu da lista, fomos nós que encerramos
    if (running.delete(id) && !frame.isDestroyed()) frame.send('capture-ended', id, windowClosed);
  }
  return id;
}

function deliver(frame, id, handle, codedSize, release) {
  if (!running.has(id) || frame.isDestroyed()) return release();
  const ntHandle = Buffer.alloc(8);
  ntHandle.writeBigUInt64LE(BigInt('0x' + handle));
  try {
    const texture = sharedTexture.importSharedTexture({
      textureInfo: { codedSize, visibleRect: { x: 0, y: 0, ...codedSize }, pixelFormat: 'bgra', handle: { ntHandle }, timestamp: Math.round(performance.now() * 1000) },
      allReferencesReleased: release
    });
    // a janela demorou ou fechou: este quadro se perde, e vem outro logo depois
    sharedTexture.sendSharedTexture({ frame, importedSharedTexture: texture }, id).catch(() => {}).finally(() => texture.release());
  } catch (e) {
    console.error('videocap:', e.message);
    release();
  }
}

const tell = (id, text) => { const p = running.get(id); if (p) p.stdin.write(text + '\n'); return p; };
function stop(id) {
  if (tell(id, 'FIM')) running.delete(id);
}

// só a página do app pode pedir a captura; as telas dos amigos abrem dentro dela, em iframes
function listen(getWindow) {
  const isApp = e => { const w = getWindow(); return !!w && e.senderFrame === w.webContents.mainFrame; };
  ipcMain.handle('capture-start', (e, fps) => (isApp(e) ? start(e.senderFrame, fps) : 0));
  ipcMain.on('capture-stop', (e, id) => { if (isApp(e)) stop(id); });
  ipcMain.on('capture-fps', (e, id, fps) => { if (isApp(e) && Number(fps) > 0) tell(id, 'FPS ' + Number(fps)); });
}

// a janela recarregou ou travou: quem recebia os quadros não existe mais
const stopAll = () => [...running.keys()].forEach(stop);

module.exports = { listen, stopAll };
