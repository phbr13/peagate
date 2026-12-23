const { app, BrowserWindow, desktopCapturer, dialog, screen, session, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const updater = require('./updater');

// Deixa o WebRTC usar o IP real (o do Radmin) em vez de nomes .local
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// Opções de desenvolvimento (pra testar uma segunda cópia sem atrapalhar a que está aberta):
// PEAGATE_PORT=8081  PEAGATE_NO_ANNOUNCE=1  PEAGATE_USERDATA=C:\pasta\de\teste
if (process.env.PEAGATE_USERDATA) app.setPath('userData', process.env.PEAGATE_USERDATA);
const NO_ANNOUNCE = !!process.env.PEAGATE_NO_ANNOUNCE;
let PORT = Number(process.env.PEAGATE_PORT) || 8080; // se estiver ocupada, tenta as seguintes
const DISCOVERY_PORT = 45899;
const TOKEN = crypto.randomBytes(4).toString('hex');
const clean = a => (a || '').replace('::ffff:', '');
const isLocal = a => ['127.0.0.1', '::1'].includes(clean(a));
// Pedido feito pela própria janela do app. Sites abertos no navegador e a página do
// amigo (iframe) também alcançam o localhost, então confere o endereço e a origem.
const isApp = req => {
  const own = `localhost:${PORT}`, o = req.headers.origin;
  return isLocal(req.socket.remoteAddress) && req.headers.host === own && (!o || o === `http://${own}`);
};
const isSelf = a => isLocal(a) || (!!radminIp() && clean(a) === radminIp());
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const parse = raw => { try { return JSON.parse(raw); } catch { return {}; } };

function radminIp() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list)
      if (i.family === 'IPv4' && i.address.startsWith('26.')) return i.address;
  return null;
}
const isRadminIp = ip => /^26(\.\d{1,3}){3}$/.test(ip) && !ip.endsWith('.255');
function inviteLink() {
  return `http://${radminIp() || 'SEU-IP-RADMIN'}:${PORT}/?t=${TOKEN}`;
}

// ---- amigos: apelidos por IP, salvos por usuário do Windows ----
// cada amigo guarda {nickname, mutual}; "mutual" só fica true quando o
// próprio amigo também tem o nosso IP na lista dele (confirmado pelo anúncio UDP).
function friendsPath() { return path.join(app.getPath('userData'), 'friends.json'); }
function loadFriends() {
  try {
    const raw = JSON.parse(fs.readFileSync(friendsPath(), 'utf8'));
    const out = {};
    for (const [ip, v] of Object.entries(raw)) {
      out[ip] = typeof v === 'string' ? { nickname: v, mutual: false } : { nickname: v.nickname || '', mutual: !!v.mutual };
    }
    return out;
  } catch { return {}; }
}
function saveFriends(obj) { try { fs.writeFileSync(friendsPath(), JSON.stringify(obj)); } catch {} }

// ---- whitelist: quando ativa, só os amigos marcados podem assistir ----
function whitelistPath() { return path.join(app.getPath('userData'), 'whitelist.json'); }
function loadWhitelist() {
  try {
    const w = JSON.parse(fs.readFileSync(whitelistPath(), 'utf8'));
    return { enabled: w.enabled !== false, ips: Array.isArray(w.ips) ? w.ips : [] };
  } catch (e) {
    // sem arquivo = nunca foi usada; arquivo ilegível = na dúvida, não libera ninguém
    return { enabled: e.code !== 'ENOENT', ips: [] };
  }
}
let whitelist = null; // carregada no whenReady, depois que a pasta de dados está definida
function saveWhitelist(w) {
  whitelist = w;
  // tira quem já estava assistindo e perdeu o acesso, e atualiza o status nos amigos
  for (const v of viewers.values()) if (!canWatch(v.ip)) { send(v.ws, { type: 'notallowed' }); v.ws.close(); }
  announceAll();
  // grava em outro arquivo e troca, pra nunca deixar a lista pela metade
  fs.writeFileSync(whitelistPath() + '.tmp', JSON.stringify(w));
  fs.renameSync(whitelistPath() + '.tmp', whitelistPath());
}
const canWatch = ip => isSelf(ip) || !whitelist.enabled || whitelist.ips.includes(ip);

function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

// ---- descobrir outras telas Peagate ligadas na mesma rede Radmin ----
// Enquanto o Peagate está aberto, cada instância manda um aviso (UDP) direto pro
// IP de cada amigo, contando se está transmitindo (live). O aviso leva o link com
// o token, por isso nunca vai pra rede toda. Receber o aviso de um amigo confirma
// que a amizade é mútua e permite mostrar "Transmitindo"/"Offline" na aba Amigos.
const peers = new Map(); // ip -> {name, link, live, ts}
let discoverySocket = null, announceSocket = null, announceTimer = null;
let isLive = false;
// {id, name} do monitor/janela escolhido (null = monitor principal). Vale só enquanto
// o app está aberto: os ids mudam entre execuções e poderiam apontar pra outra tela.
let chosenSource = null;

// Devolve a fonte escolhida, ou null se ela não existe mais. Nunca troca por outra
// tela sozinho: a pessoa transmitiria algo que não escolheu.
function pickSource(list) {
  if (chosenSource) return list.find(s => s.id === chosenSource.id) || null;
  const main = String(screen.getPrimaryDisplay().id);
  const screens = list.filter(s => s.id.startsWith('screen:'));
  return screens.find(s => s.display_id === main) || screens[0] || null;
}

function startDiscoveryListener() {
  try {
    discoverySocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    discoverySocket.on('message', (msg, rinfo) => {
      try {
        const d = JSON.parse(msg.toString());
        if (d.type !== 'peagate' || rinfo.address === radminIp()) return;
        const f = loadFriends();
        if (!f[rinfo.address]) return; // só interessa quem está na nossa lista
        // o link abre dentro do app: só aceita se apontar pro próprio amigo
        const link = String(d.link || '');
        const live = !!d.live && link.startsWith(`http://${rinfo.address}:`);
        peers.set(rinfo.address, { name: d.name, link, live, ts: Date.now() });
        // atualiza se esse amigo também nos tem adicionado (mútuo)
        const mutual = Array.isArray(d.friends) && d.friends.includes(radminIp());
        if (f[rinfo.address].mutual !== mutual) { f[rinfo.address].mutual = mutual; saveFriends(f); }
      } catch {}
    });
    discoverySocket.on('error', () => {});
    discoverySocket.bind(DISCOVERY_PORT);
  } catch {}
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, v] of peers) if (now - v.ts > 8000) peers.delete(ip);
}, 3000);

// "friends" leva só o IP de quem recebe, o que basta pra confirmar a amizade
function announceTo(ip, isFriend = true) {
  if (!announceSocket) return;
  // quem está fora da whitelist continua amigo, mas vê "Offline" e não recebe o link
  const allowed = isFriend && canWatch(ip);
  const msg = { type: 'peagate', name: os.hostname(), link: allowed ? inviteLink() : '', live: allowed && isLive, friends: isFriend ? [ip] : [] };
  try { announceSocket.send(JSON.stringify(msg), DISCOVERY_PORT, ip, () => {}); } catch {}
}
// listas antigas podem ter qualquer texto; só manda pra IPs do Radmin
function announceAll() { Object.keys(loadFriends()).filter(isRadminIp).forEach(f => announceTo(f)); }
function startAnnouncing() {
  stopAnnouncing();
  if (NO_ANNOUNCE) return;
  const ip = radminIp();
  if (!ip) return;
  try {
    announceSocket = dgram.createSocket('udp4');
    announceSocket.on('error', stopAnnouncing);
    announceSocket.bind(0, ip, () => {
      announceAll();
      announceTimer = setInterval(announceAll, 2500);
    });
  } catch {}
}
function stopAnnouncing() {
  if (announceTimer) clearInterval(announceTimer);
  announceTimer = null;
  if (announceSocket) { try { announceSocket.close(); } catch {} announceSocket = null; }
}
// mantém o anúncio ativo sempre que o Radmin estiver disponível, mesmo sem transmitir
setInterval(() => {
  const ip = radminIp();
  if (ip && !announceSocket) startAnnouncing();
  else if (!ip && announceSocket) stopAnnouncing();
}, 3000);

const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const local = isApp(req);

  if (p === '/whoami') {
    const f = loadFriends()[clean(req.socket.remoteAddress)];
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ self: isSelf(req.socket.remoteAddress), nickname: (f && f.nickname) || '' }));
  }
  if (p === '/host-info' && local) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ link: inviteLink(), radmin: !!radminIp() }));
  }
  if (p === '/sources' && local) {
    // lista monitores e janelas (com miniatura) pro host escolher o que transmitir
    try {
      const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(list.map(s => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.toDataURL() }))));
    } catch { res.statusCode = 500; return res.end('[]'); }
  }
  if (p === '/source' && local && req.method === 'POST') {
    const body = await readBody(req);
    chosenSource = body.id ? { id: String(body.id), name: String(body.name || '') } : null;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  }
  if (p === '/source' && local) {
    // name null = monitor principal; available false = a janela escolhida foi fechada
    const thumb = req.url.endsWith('?thumb=1');
    const list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: thumb ? { width: 960, height: 540 } : { width: 0, height: 0 } }).catch(() => []);
    const src = pickSource(list);
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ id: src && src.id, name: chosenSource && chosenSource.name, available: !!src, thumb: thumb && src ? src.thumbnail.toDataURL() : undefined }));
  }
  if (p === '/update' && local) {
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (body.action === 'check') updater.check();
      if (body.action === 'install') updater.install();
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(updater.status));
  }
  if (p === '/online' && local) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify([...peers.entries()].filter(([, v]) => v.live).map(([ip, v]) => ({ ip, name: v.name, link: v.link }))));
  }
  if (p === '/friends' && local && req.method === 'GET') {
    const f = loadFriends();
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ownIp: radminIp(), friends: Object.entries(f).map(([ip, v]) => ({ ip, nickname: v.nickname, mutual: !!v.mutual })) }));
  }
  if (p === '/friends/add' && local && req.method === 'POST') {
    const body = await readBody(req);
    const ip = String(body.ip || '').trim();
    if (ip) { const f = loadFriends(); if (!(ip in f)) f[ip] = { nickname: '', mutual: false }; saveFriends(f); }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  }
  if (p === '/friends/nickname' && local && req.method === 'POST') {
    const body = await readBody(req);
    const ip = String(body.ip || '').trim();
    const nickname = String(body.nickname || '').slice(0, 30);
    if (ip) { const f = loadFriends(); f[ip] = { ...(f[ip] || { mutual: false }), nickname }; saveFriends(f); }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  }
  if (p === '/friends/remove' && local && req.method === 'POST') {
    const body = await readBody(req);
    const ip = String(body.ip || '').trim();
    if (ip) { const f = loadFriends(); delete f[ip]; saveFriends(f); peers.delete(ip); if (isRadminIp(ip)) announceTo(ip, false); saveWhitelist({ ...whitelist, ips: whitelist.ips.filter(x => x !== ip) }); }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  }

  if (p === '/banned' && local) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify([...banned].map(([ip, name]) => ({ ip, name }))));
  }
  if (p === '/unban' && local && req.method === 'POST') {
    banned.delete(String((await readBody(req)).ip));
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true }));
  }
  if (p === '/whitelist' && local) {
    if (req.method === 'POST') {
      const body = await readBody(req);
      const w = { enabled: whitelist.enabled, ips: [...whitelist.ips] };
      if (typeof body.enabled === 'boolean') w.enabled = body.enabled;
      if (typeof body.ip === 'string' && body.ip in loadFriends()) {
        w.ips = w.ips.filter(x => x !== body.ip);
        if (body.allowed === true) w.ips.push(body.ip);
      }
      try { saveWhitelist(w); } catch (e) { console.error('whitelist não foi salva:', e.message); res.statusCode = 500; }
    }
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(whitelist));
  }

  const FILES = {
    '/': ['viewer.html', 'text/html; charset=utf-8'],
    '/host.html': local && ['host.html', 'text/html; charset=utf-8'],
    '/logo.png': ['logo.png', 'image/png'],
    '/icon.ico': ['icon.ico', 'image/x-icon'],
    ...Object.fromEntries(['join', 'leave', 'friend', 'enter', 'exit', 'start', 'stop'].map(n => [`/sounds/${n}.ogg`, local && [`sounds/${n}.ogg`, 'audio/ogg']]))
  };
  const f = FILES[p];
  if (!f) { res.statusCode = 404; return res.end('404'); }
  res.setHeader('Content-Type', f[1]);
  res.setHeader('Cache-Control', 'no-store');
  res.end(fs.readFileSync(path.join(__dirname, f[0])));
});

let host = null;
let nextId = 1;
const viewers = new Map();
const banned = new Map(); // ip -> nome, até fechar o app
const wss = new WebSocketServer({ server, path: '/ws' });

// heartbeat: derruba conexões mortas (rede caiu sem fechar o socket), senão
// o espectador que volta recebe "already-connected" por causa da conexão fantasma
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.alive === false) return ws.terminate();
    ws.alive = false;
    try { ws.ping(); } catch {}
  });
}, 10000);
wss.on('connection', ws => { ws.alive = true; ws.on('pong', () => { ws.alive = true; }); });

// ---- captura de áudio sem o Discord e sem o próprio Peagate (audiocap.exe) ----
let cap = null;
function stopCapture() { if (cap) { cap.kill(); cap = null; } }
function startCapture(withDiscord) {
  stopCapture();
  // no app instalado o código fica dentro do app.asar, mas um .exe precisa estar fora dele
  const exe = path.join(__dirname, 'audiocap.exe').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  if (!fs.existsSync(exe)) return send(host, { type: 'audio-info', text: 'ERR audiocap.exe não encontrado na pasta do Peagate' });
  const p = spawn(exe, ['--app=' + process.pid, ...(withDiscord ? ['--com-discord'] : [])], { windowsHide: true });
  cap = p;
  let carry = Buffer.alloc(0);
  p.stdout.on('data', chunk => {
    const b = Buffer.concat([carry, chunk]);
    const n = b.length - (b.length % 4);
    carry = b.subarray(n);
    if (n && host && host.readyState === 1) host.send(b.subarray(0, n));
  });
  p.stderr.on('data', d => cap === p && send(host, { type: 'audio-info', text: d.toString() }));
  p.on('error', e => send(host, { type: 'audio-info', text: 'ERR ' + e.message }));
  p.on('exit', code => {
    if (cap !== p) return; // nós mesmos encerramos
    cap = null;
    if (code === 3) return startCapture(withDiscord); // o Discord abriu agora: recomeça sem ele
    send(host, { type: 'audio-info', text: 'EXIT código ' + code });
  });
}

wss.on('connection', (ws, req) => {
  const ip = clean(req.socket.remoteAddress);
  const role = new URL(req.url, 'http://x').searchParams.get('role');

  if (role === 'host') {
    if (!isApp(req)) return ws.close();
    host = ws;
    ws.on('message', raw => {
      const m = parse(raw);
      if (m.type === 'audio-start') return startCapture(m.discord === true);
      if (m.type === 'audio-stop') return stopCapture();
      if (m.type === 'live') { isLive = true; return; }
      if (m.type === 'stopped') { isLive = false; return viewers.forEach(v => send(v.ws, { type: 'stopped' })); }
      const v = viewers.get(m.id || m.to);
      if (!v) return;
      if (m.type === 'signal') send(v.ws, { type: 'signal', data: m.data });
      if (m.type === 'kick') {
        if (m.ban) banned.set(v.ip, v.name);
        send(v.ws, { type: m.ban ? 'banned' : 'kicked' });
        v.ws.close();
      }
    });
    ws.on('close', () => {
      stopCapture();
      isLive = false;
      stopAnnouncing();
      viewers.forEach(v => send(v.ws, { type: 'ended' }));
      host = null;
    });
    return;
  }

  let id = null;
  ws.on('message', raw => {
    const m = parse(raw);
    if (m.type === 'join' && !id) {
      if (m.token !== TOKEN) { send(ws, { type: 'badtoken' }); return ws.close(); }
      if (banned.has(ip)) { send(ws, { type: 'banned' }); return ws.close(); }
      if (!canWatch(ip)) { send(ws, { type: 'notallowed' }); return ws.close(); }
      for (const v of viewers.values()) {
        if (v.ip === ip) { send(ws, { type: 'already-connected' }); return ws.close(); }
      }
      id = nextId++;
      const nick = (loadFriends()[ip] || {}).nickname;
      const name = isSelf(ip) ? 'Você' : (nick || String(m.name || 'Visitante').trim().slice(0, 30) || 'Visitante');
      viewers.set(id, { ws, ip, name });
      send(host, { type: 'viewer-join', id, name, ip });
      send(ws, { type: 'joined' });
    } else if (m.type === 'signal' && id) {
      send(host, { type: 'signal', from: id, data: m.data });
    }
  });
  ws.on('close', () => {
    if (id) { viewers.delete(id); send(host, { type: 'viewer-left', id }); }
  });
});

let win = null;
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  whitelist = loadWhitelist();
  if (app.isPackaged) app.setAppUserModelId('com.phbr13.peagate'); // identifica as notificações no Windows
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
    desktopCapturer.getSources({ types: ['screen', 'window'] })
      .catch(err => { console.error('getSources falhou:', err); return []; })
      .then(s => { const video = pickSource(s); cb(video ? { video } : null); }); // null = recusa
  });
  startDiscoveryListener();
  startAnnouncing();
  const firstPort = PORT;
  // o wss repassa os erros do servidor; sem ouvinte, porta ocupada derrubaria o app
  wss.on('error', () => {});
  server.on('error', e => {
    if (e.code === 'EADDRINUSE' && PORT < firstPort + 20) return server.listen(++PORT, '0.0.0.0');
    dialog.showErrorBox('Peagate', 'Não foi possível abrir a porta de rede: ' + e.message);
    app.quit();
  });
  updater.start();
  server.listen(PORT, '0.0.0.0', () => {
    const w = win = new BrowserWindow({ width: 1180, height: 800, minWidth: 720, minHeight: 540, autoHideMenuBar: true, backgroundColor: '#111112', icon: path.join(__dirname, 'icon.ico') });
    // A tela do amigo agora abre numa aba dentro do app (iframe). Se algum link
    // tentar abrir uma janela nova, ele vai pro navegador padrão do Windows.
    w.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
    w.loadURL(`http://localhost:${PORT}/host.html`);
  });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { stopCapture(); stopAnnouncing(); });
