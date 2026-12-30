// Peagate: abre a janela e liga as partes do programa. Cada parte tem seu arquivo em src/,
// e o que aparece na tela está em ui/.
const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');

// Deixa o WebRTC usar o IP real (o do Radmin) em vez de nomes .local
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// O codificador da placa de vídeo passa um pouco dos Mbps pedidos e, para compensar, o Chrome
// joga quadros fora: numa imagem de jogo, 30 fps viravam 17. Quem segura os Mbps é o speed.js.
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-FrameDropper/Disabled/');
// Com um jogo por cima, o Chrome dava à janela escondida a menor prioridade do Windows e atrasava
// os relógios dela. É por ela que a transmissão passa.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// Opções de desenvolvimento, para testar uma segunda cópia sem atrapalhar a que está aberta:
// PEAGATE_PORT=8081  PEAGATE_NO_ANNOUNCE=1  PEAGATE_USERDATA=C:\pasta\de\teste
if (process.env.PEAGATE_USERDATA) app.setPath('userData', process.env.PEAGATE_USERDATA);
// O Chrome cria esta pasta na primeira abertura. Visto antes de ele começar, diz se o app já foi usado aqui
const usedBefore = fs.existsSync(path.join(app.getPath('userData'), 'Local Storage'));

const { state } = require('./src/state');
const store = require('./src/store');
const discovery = require('./src/discovery');
const sources = require('./src/sources');
const audiocap = require('./src/audiocap');
const videocap = require('./src/videocap');
const server = require('./src/server');
const updater = require('./src/updater');
const place = require('./src/window');

let win = null;
// pedido feito pela página do app; as telas dos amigos abrem dentro dela, em iframes
const isApp = e => !!win && e.senderFrame === win.webContents.mainFrame;

// links que abririam outra janela vão para o navegador, e só se forem sites: a página do
// amigo roda aqui dentro e não pode abrir programas ou arquivos deste PC
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}
function openWindow() {
  win = new BrowserWindow({ ...place.options(), minWidth: 720, minHeight: 540, autoHideMenuBar: true, backgroundColor: '#111112', icon: path.join(__dirname, 'icon.ico'), webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  const home = `http://localhost:${state.port}/host.html`;
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  // e também não pode trocar a página do app por outra
  win.webContents.on('will-navigate', e => { if (e.url !== home) e.preventDefault(); });
  win.webContents.on('did-navigate', videocap.stopAll);
  win.webContents.on('render-process-gone', (_, { reason }) => {
    if (reason !== 'clean-exit') reopen(home, reason);
  });
  place.follow(win);
  // o F11 tira só a janela da tela cheia: a tela do amigo continuava por cima do menu, sem saída
  win.on('leave-full-screen', () => {
    if (win.isFullScreen()) return; // já voltou para ela
    win.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
  });
  win.on('close', confirmClose);
  win.loadURL(home);
}
// fechar no ar deixaria todo mundo sem imagem por um clique errado. A atualização já avisou antes
let asking = false;
const wantsQuestion = () => (store.settings().prefs || {}).confirmClose !== false; // Configurações
async function confirmClose(e) {
  if (!state.live || updater.status.state === 'installing' || !wantsQuestion()) return;
  e.preventDefault();
  if (asking) return;
  asking = true;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'Peagate', message: 'Você está transmitindo. Quer fechar mesmo assim?',
    detail: 'Seus amigos vão parar de ver a sua tela. Dá para desligar esta pergunta em Configurações.', buttons: ['Fechar', 'Continuar transmitindo'], defaultId: 1, cancelId: 1, noLink: true
  });
  asking = false;
  if (response === 0) win.destroy(); // sem passar por aqui de novo
}
// a janela travou (falha da placa de vídeo, falta de memória): abre de novo, mas não sem fim
const MAX_CRASHES = 3, CRASH_TIME = 60000;
let crashes = [];
function reopen(home, reason) {
  console.error('a janela travou:', reason);
  crashes = [...crashes.filter(t => Date.now() - t < CRASH_TIME), Date.now()];
  if (crashes.length <= MAX_CRASHES) return win.loadURL(home + '?travou');
  dialog.showErrorBox('Peagate', 'O Peagate travou várias vezes seguidas e vai fechar. Tente abrir de novo.');
  app.quit();
}

function start() {
  if (app.isPackaged) app.setAppUserModelId('com.phbr13.peagate'); // identifica as notificações no Windows
  session.defaultSession.setDisplayMediaRequestHandler(async (req, callback) => {
    const video = await sources.current();
    callback(video ? { video } : null); // null = recusa
  });
  // a página do amigo só pode usar a tela cheia; sem isto, ela conseguia até abrir programas
  session.defaultSession.setPermissionRequestHandler((_, permission, callback, { isMainFrame }) =>
    callback(permission === 'fullscreen' || isMainFrame && permission !== 'openExternal'));
  videocap.listen(isApp);
  store.load();
  ipcMain.on('settings-read', e => { e.returnValue = isApp(e) ? { ...store.settings(), used: usedBefore } : {}; });
  ipcMain.on('settings-save', (e, key, value) => { if (isApp(e)) store.saveSetting(key, value); });
  discovery.start();
  updater.start();
  server.start(openWindow, e => {
    dialog.showErrorBox('Peagate', 'Não foi possível abrir a porta de rede: ' + e.message);
    app.quit();
  });
}

if (app.requestSingleInstanceLock()) app.whenReady().then(start);
else app.quit();

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { audiocap.stop(); discovery.stop(); });
