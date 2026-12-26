// Avisa quando há versão nova nas Releases do GitHub. Nada é baixado nem
// instalado sem a pessoa clicar em "Atualizar agora".
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const CHECK_EVERY = 4 * 60 * 60 * 1000;
// state: disabled | idle | checking | available | downloading | installing | error
const status = { state: 'disabled', current: app.getVersion(), version: '', percent: 0, error: '' };
let autoUpdater = null;

function fail(e) {
  console.error('atualização:', e && e.message);
  // com uma versão já encontrada, volta a oferecer; só reclama se era ela que estava baixando
  const checking = status.state === 'checking';
  status.error = !checking ? 'Não foi possível baixar a atualização.' : status.version ? '' : 'Não foi possível verificar atualizações.';
  status.state = status.version ? 'available' : 'error';
}

function check() {
  if (!autoUpdater || ['checking', 'downloading', 'installing'].includes(status.state)) return;
  status.state = 'checking';
  status.error = '';
  autoUpdater.checkForUpdates().catch(() => {}); // o erro chega pelo evento 'error'
}

function install() {
  if (!autoUpdater || status.state !== 'available') return;
  status.state = 'downloading';
  status.percent = 0;
  status.error = '';
  autoUpdater.downloadUpdate().catch(() => {});
}

function start() {
  // só a versão instalada tem este arquivo; a cópia portátil e o "npm start" não se atualizam
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', i => { status.version = i.version; status.state = 'available'; });
  autoUpdater.on('update-not-available', () => { status.version = ''; status.state = 'idle'; });
  autoUpdater.on('download-progress', p => { status.percent = Math.round(p.percent); });
  autoUpdater.on('update-downloaded', () => {
    status.state = 'installing';
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500); // instala em silêncio e reabre
  });
  autoUpdater.on('error', fail);
  status.state = 'idle';
  check();
  setInterval(check, CHECK_EVERY);
}

module.exports = { status, start, check, install };
