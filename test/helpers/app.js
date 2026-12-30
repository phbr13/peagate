// Abre o app de verdade, sempre mudo e fora da tela, e conversa com a janela dele.
const { after } = require('node:test');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron'); // fora do Electron, é o caminho do electron.exe
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..', '..');
const RADMIN_IP = '26.255.9.9'; // o "nosso" IP do Radmin nos testes
// quem assiste chega pela rede local, porque o localhost conta como este mesmo PC
const LAN_IP = Object.values(os.networkInterfaces()).flat()
  .filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('26.')).map(i => i.address)[0];

const sleep = ms => new Promise(r => setTimeout(r, ms));
// espera em vez de contar segundos: um PC lento só demora mais
async function until(check, what, ms = 12000) {
  const end = Date.now() + ms;
  let last;
  do {
    try { last = await check(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(100);
  } while (Date.now() < end);
  throw new Error(`Esperei ${ms / 1000} s e não aconteceu: ${what} (último valor: ${last})`);
}

// ---- o que cada arquivo de teste abriu ----
// um teste que falha no meio não pode deixar o app nem pastas para trás
const programs = new Set(), dirs = new Set();
function start(...args) {
  const child = spawn(electron, ...args);
  child.done = new Promise(resolve => child.on('exit', () => { programs.delete(child); resolve(); }));
  programs.add(child);
  return child;
}
const killAll = () => programs.forEach(child => child.kill());
process.on('exit', killAll);
after(async () => {
  const closing = [...programs].map(child => child.done);
  killAll();
  await Promise.race([Promise.all(closing), sleep(5000)]);
  dirs.forEach(removeDir);
});

// ---- pastas ----
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peagate-teste-'));
  dirs.add(dir);
  return dir;
}
function removeDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); dirs.delete(dir); } catch {}
}
const writeJson = (dir, name, data) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

// ---- uma página do app (a janela, ou a tela de um amigo dentro dela) ----
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
  const waiting = new Map(), errors = [];
  let n = 0;
  ws.on('error', () => {});
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
    waiting.get(m.id)?.(m.result || {});
  });
  const cmd = (method, params = {}) => new Promise(resolve => {
    waiting.set(++n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  // roda um código na página e devolve o resultado
  async function ev(expression) {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result?.value;
  }
  await cmd('Runtime.enable');
  return { cmd, ev, errors, until: (expression, ms) => until(() => ev(expression), expression, ms), disconnect: () => ws.terminate() };
}

// ---- o app ----
// dir: pasta de dados, para abrir duas vezes com a mesma; friends: conteúdo do friends.json;
// sound: transmitir com o som do PC
async function openApp({ port, dir, friends, sound = false, env = {} }) {
  const data = dir || tempDir();
  if (friends) writeJson(data, 'friends.json', friends);
  const child = start(['-r', path.join(__dirname, 'hook.js'), ROOT, '--mute-audio', '--remote-debugging-port=0',
    '--host-resolver-rules=MAP stun.* ~NOTFOUND', // nenhum teste pergunta o endereço deste PC na internet
    '--disable-backgrounding-occluded-windows'], { // fora da tela, o Chrome pararia de desenhar
    env: { ...process.env, PEAGATE_PORT: String(port), PEAGATE_USERDATA: data, PEAGATE_NO_ANNOUNCE: '1', TEST_RADMIN_IP: RADMIN_IP, ...env },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let log = '';
  child.stderr.on('data', d => { log += d; });
  const app = { pid: child.pid, dir: data, done: child.done };

  async function pages() {
    const debug = /DevTools listening on ws:\/\/([^/]+)/.exec(log);
    return debug ? (await fetch(`http://${debug[1]}/json`)).json() : [];
  }
  app.page = async start => connect(await until(async () => (await pages()).find(p => p.url.startsWith(start)), 'abrir ' + start));
  // o que o hook.js anotou: 'opened', 'downloaded', 'asked' e 'broke'
  app.reported = what => [...log.matchAll(new RegExp(`\\[test\\] ${what} (.*)`, 'g'))].map(m => m[1].trim());
  app.attach = async () => {
    const target = await until(async () => (await pages()).find(p => /^http:\/\/localhost:\d+\/host\.html/.test(p.url)), 'a janela abrir', 30000);
    app.port = Number(new URL(target.url).port);
    Object.assign(app, await connect(target));
    await app.until("typeof radmin !== 'undefined' && radmin && ws.readyState === 1 && !!$('link').value");
    await app.ev("prefs.sounds = false; prefs.notifyJoin = false; $('audio').checked = " + sound);
    app.token = new URL(await app.ev("$('link').value")).searchParams.get('t');
  };
  app.link = () => `http://${LAN_IP}:${app.port}/?t=${app.token}`;
  // programas que este app abriu; os de outro Peagate aberto no PC não contam
  app.children = name => execFileSync('powershell', ['-NoProfile', '-Command',
    `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${child.pid} and Name='${name}'").ProcessId`]).toString().trim().split(/\s+/).filter(Boolean).map(Number);
  // sem /f, o Windows pede para a janela fechar, como no X dela
  app.clickClose = () => execFileSync('taskkill', ['/pid', String(child.pid)], { stdio: 'ignore' });
  // fecha como a pessoa fecharia, para o que está guardado chegar ao disco
  app.quit = async () => {
    app.cmd?.('Browser.close');
    await Promise.race([child.done, sleep(6000)]);
    app.kill();
  };
  app.kill = () => { app.disconnect?.(); child.kill(); };
  app.close = async () => { app.kill(); await child.done; removeDir(data); };

  try { await app.attach(); } catch (e) { app.kill(); throw new Error(e.message + '\n' + log, { cause: e }); }
  return app;
}

// ---- quem assiste, só pela conexão, sem página ----
async function joinAs(app, name = 'Teste', host = LAN_IP) {
  const ws = new WebSocket(`ws://${host}:${app.port}/ws`), got = [];
  ws.on('message', m => got.push(JSON.parse(m)));
  await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
  ws.on('error', () => {});
  ws.send(JSON.stringify({ type: 'join', token: app.token, name }));
  return { ws, got, send: m => ws.send(typeof m === 'string' ? m : JSON.stringify(m)), leave: () => ws.close() };
}

// ---- uma janela para transmitir ----
async function openWindow() {
  const dir = tempDir();
  const child = start([path.join(__dirname, 'window.js')], { env: { ...process.env, TEST_DIR: dir }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  const port = await until(() => /port (\d+)/.exec(out)?.[1], 'a janela de teste abrir', 20000);
  const tell = action => fetch(`http://127.0.0.1:${port}/${action}`).then(r => r.text());
  return { name: 'Janela de teste', tell, close: async () => { child.kill(); await child.done; removeDir(dir); } };
}

module.exports = { ROOT, RADMIN_IP, LAN_IP, sleep, until, tempDir, removeDir, writeJson, readJson, openApp, joinAs, openWindow };
