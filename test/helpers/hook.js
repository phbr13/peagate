// Entra antes do main.js (electron -r) e prepara o app para os testes, sem mudar o código dele:
// janela fora da tela, Radmin simulado, e nada abre no navegador nem baixa arquivos de verdade.
const Module = require('module');
const net = require('net');
const os = require('os');

const { TEST_RADMIN_IP, TEST_DOWNLOAD, TEST_RESERVED_PORT, TEST_NO_IPV6 } = process.env;
const report = (what, detail) => console.error(`[test] ${what} ${detail}`);

process.on('uncaughtException', e => report('broke', e.message));
process.on('unhandledRejection', e => report('broke', e && e.message));

// ---- Radmin simulado: os testes dão o mesmo resultado com ele ligado, desligado ou sem instalar ----
const interfaces = os.networkInterfaces;
os.networkInterfaces = () => {
  const real = Object.entries(interfaces()).map(([name, list]) => [name, list.filter(i => !i.address.startsWith('26.'))]);
  return { ...Object.fromEntries(real), Radmin: [{ address: TEST_RADMIN_IP, family: 'IPv4', internal: false }] };
};

// ---- portas que o Windows recusaria ----
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, host, ...rest) {
  const code = String(port) === TEST_RESERVED_PORT ? 'EACCES' : TEST_NO_IPV6 && host === '::1' ? 'EADDRNOTAVAIL' : null;
  if (!code) return listen.call(this, port, host, ...rest);
  setImmediate(() => this.emit('error', Object.assign(new Error(code), { code })));
  return this;
};

// ---- Electron ----
const load = Module._load;
const electron = load('electron', module, false);
class TestWindow extends electron.BrowserWindow {
  constructor(options) { super({ ...options, x: -5000, y: 0, focusable: false, skipTaskbar: true }); }
}
const shell = { openExternal: async url => report('opened', url) };
const forTests = Object.create(electron, { BrowserWindow: { value: TestWindow }, shell: { value: shell } });
Module._load = (name, ...rest) => (name === 'electron' ? forTests : load(name, ...rest));

electron.app.whenReady().then(() => electron.session.defaultSession.on('will-download', (e, item) => {
  report('downloaded', item.getFilename());
  if (TEST_DOWNLOAD) item.setSavePath(TEST_DOWNLOAD); else e.preventDefault();
}));
