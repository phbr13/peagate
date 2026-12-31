// Servidor local: entrega as páginas, atende a janela do app e liga quem transmite
// a quem assiste. O vídeo não passa por aqui, vai direto de um PC para o outro (WebRTC).
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { clean, isLocal, isSelf, radminIp, isRadminIp } = require('./net');
const { state, inviteLink } = require('./state');
const store = require('./store');
const discovery = require('./discovery');
const sources = require('./sources');
const audiocap = require('./audiocap');
const updater = require('./updater');

const ROOT = path.join(__dirname, '..');
const LAST_PORT = state.port + 20;
const HEARTBEAT = 10000;

// ws fica null quando os sinais da pessoa caem e o vídeo dela continua (ui/js/direct.js)
const viewers = new Map(); // id -> { ws, ip, name, self, ticket }
const kicked = new Set(); // senhas de retorno de quem foi tirado: a página não volta sozinha
const MAX_KICKED = 500;
const banned = new Map(); // ip -> nome, até fechar o app
let host = null; // conexão da janela do app
let nextId = 1;

// Pedido feito pela própria janela do app. Sites abertos no navegador e a página do
// amigo (iframe) também alcançam o localhost, então confere o endereço e a origem.
function isApp(req) {
  const own = `localhost:${state.port}`, { origin } = req.headers;
  return isLocal(req.socket.remoteAddress) && req.headers.host === own && (!origin || origin === `http://${own}`);
}
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
// o que chega pela rede pode ser qualquer coisa: sempre devolve um objeto
function parse(raw) {
  try {
    const m = JSON.parse(raw);
    return m && typeof m === 'object' ? m : {};
  } catch { return {}; }
}

// ---- páginas e arquivos ----
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.ogg': 'audio/ogg' };
const filesIn = (dir, url) => fs.readdirSync(path.join(ROOT, dir)).map(f => [`${url}/${f}`, `${dir}/${f}`]);
const PUBLIC_FILES = new Map([['/', 'ui/viewer.html'], ['/logo.png', 'logo.png'], ['/icon.ico', 'icon.ico']]);
const APP_FILES = new Map([['/host.html', 'ui/host.html'], ['/host.css', 'ui/host.css'], ...filesIn('ui/js', '/js'), ...filesIn('sounds', '/sounds'), ...filesIn('docs', '/docs')]);

// ---- pedidos da janela do app ----
function changeWhitelist(w) {
  store.setWhitelist(w);
  // tira quem já estava assistindo e perdeu o acesso, e atualiza o status nos amigos
  viewers.forEach((v, id) => { if (!v.self && !store.canWatch(v.ip)) cut(id, 'notallowed'); });
  discovery.announceAll();
  store.saveWhitelist();
}
const ipFrom = body => String(body.ip || '').trim();
// quem já está na lista continua valendo, mesmo com um IP que hoje não seria aceito
function changeFriend(res, ip, change) {
  if (!store.friend(ip) && !isRadminIp(ip)) res.statusCode = 400;
  else if (!store.setFriend(ip, change)) res.statusCode = 500;
}

const API = {
  'GET /host-info': () => ({ link: inviteLink(), radmin: !!radminIp() }),

  'GET /sources': () => sources.list(),
  'GET /source': (_, res, query) => sources.describe(query.has('thumb')),
  'POST /source': body => { sources.choose(body.id, body.name); },

  'GET /update': () => updater.status,
  'POST /update': body => {
    if (body.action === 'check') updater.check();
    if (body.action === 'install') updater.install();
    return updater.status;
  },

  'GET /online': () => discovery.online(),
  'GET /friends': () => ({ ownIp: radminIp(), damaged: store.friendsDamaged(), friends: Object.entries(store.friends()).map(([ip, f]) => ({ ip, ...f })) }),
  'POST /friends/add': (body, res) => changeFriend(res, ipFrom(body), {}),
  'POST /friends/nickname': (body, res) => changeFriend(res, ipFrom(body), { nickname: String(body.nickname || '').slice(0, 30) }),
  'POST /friends/remove': (body, res) => {
    const ip = ipFrom(body), w = store.whitelist(), left = { ...w, ips: w.ips.filter(x => x !== ip) };
    store.setWhitelist(left);
    // sai na hora, mesmo quando qualquer pessoa com o link pode assistir. Antes de tudo, para nada impedir
    viewers.forEach((v, id) => { if (v.ip === ip && !v.self) cut(id, w.enabled ? 'notallowed' : 'kicked'); });
    if (!store.removeFriend(ip)) res.statusCode = 500;
    discovery.forget(ip);
    discovery.announceTo(ip, false);
    changeWhitelist(left);
  },

  'GET /banned': () => [...banned].map(([ip, name]) => ({ ip, name })),
  // vale para o IP, e não para a entrada: a pessoa pode ter saído e voltado enquanto a pergunta estava aberta
  'POST /ban': body => {
    const ip = ipFrom(body);
    if (!ip) return;
    banned.set(ip, String(body.name || ip));
    viewers.forEach((v, id) => { if (v.ip === ip && !v.self) cut(id, 'banned'); });
  },
  'POST /unban': body => { banned.delete(ipFrom(body)); },

  'GET /whitelist': () => store.whitelist(),
  'POST /whitelist': (body, res) => {
    const w = { ...store.whitelist() };
    if (typeof body.enabled === 'boolean') w.enabled = body.enabled;
    if (typeof body.ip === 'string' && store.friend(body.ip)) {
      w.ips = w.ips.filter(x => x !== body.ip);
      if (body.allowed === true) w.ips.push(body.ip);
    }
    try { changeWhitelist(w); }
    catch (e) { console.error('whitelist não foi salva:', e.message); res.statusCode = 500; }
    return store.whitelist();
  }
};

async function readBody(req) {
  let data = '';
  for await (const chunk of req) data += chunk;
  return parse(data);
}
function json(res, data = { ok: true }) {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}
async function answer(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  if (p === '/whoami') {
    const from = clean(req.socket.remoteAddress), friend = store.friend(from);
    return json(res, { self: isSelf(from), nickname: friend ? friend.nickname : '' });
  }
  const inApp = isApp(req);
  const action = inApp && API[`${req.method} ${p}`];
  if (action) return json(res, await action(req.method === 'POST' ? await readBody(req) : {}, res, url.searchParams));

  const f = PUBLIC_FILES.get(p) || (inApp && APP_FILES.get(p));
  if (!f) { res.statusCode = 404; return res.end('404'); }
  const data = await fs.promises.readFile(path.join(ROOT, f));
  res.setHeader('Content-Type', TYPES[path.extname(f)]);
  res.setHeader('Cache-Control', 'no-store');
  // a página do amigo roda aqui dentro e não pode abrir uma cópia do app dentro dela
  if (f === 'ui/host.html') res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.end(data);
}
const server = http.createServer((req, res) => {
  answer(req, res).catch(e => {
    console.error('pedido', req.method, req.url, e.message);
    res.statusCode = e.code === 'ERR_INVALID_URL' ? 400 : 500;
    if (!res.writableEnded) json(res, { ok: false });
  });
});

// ---- conexões: a janela do app (host) e quem assiste ----
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });

// derruba conexões mortas (rede caiu sem fechar), senão quem volta recebe
// "already-connected" por causa da conexão fantasma
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws === host) continue; // é este mesmo PC
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, HEARTBEAT);

// O único caminho para tirar alguém. Avisa a janela, que fecha o vídeo, mesmo que a pessoa esteja sem sinais
function cut(id, why = '') {
  const v = viewers.get(id);
  if (!v) return;
  viewers.delete(id);
  send(host, { type: 'viewer-left', id, why });
  if (why === 'kicked') {
    kicked.add(v.ticket);
    if (kicked.size > MAX_KICKED) kicked.delete(kicked.values().next().value);
  }
  if (!v.ws) return;
  if (why) send(v.ws, { type: why });
  v.ws.close();
}

function setLive(live) {
  state.live = live;
  discovery.announceAll(); // os amigos ficam sabendo na hora
}
function hostGone() {
  host = null;
  audiocap.stop();
  setLive(false);
  // sem a janela não há vídeo: quem estava só com ele saiu, e os outros tentam voltar sozinhos
  viewers.forEach((v, id) => { if (v.ws) send(v.ws, { type: 'ended' }); else viewers.delete(id); });
}

const HOST_MESSAGES = {
  'audio-start': m => audiocap.start(m.discord === true,
    pcm => { if (host && host.readyState === 1) host.send(pcm); },
    text => send(host, { type: 'audio-info', text })),
  'audio-stop': () => audiocap.stop(),
  live: () => setLive(true),
  stopped: () => {
    setLive(false);
    viewers.forEach(v => send(v.ws, { type: 'stopped' }));
  },
  signal: m => {
    const v = viewers.get(m.to);
    if (v) send(v.ws, { type: 'signal', data: m.data });
  },
  kick: m => {
    if (viewers.has(m.id)) cut(m.id, 'kicked');
  },
  gone: m => cut(m.id) // sem sinais e sem vídeo, ou se despediu
};
function onHost(ws) {
  // só existe uma janela. Se a página recarregou antes de a conexão antiga cair, ela tenta de novo
  if (host) return ws.close();
  host = ws;
  viewers.forEach((v, id) => send(ws, { type: 'viewer-join', id, name: v.name, ip: v.ip, self: v.self }));
  ws.on('message', raw => {
    const m = parse(raw);
    if (host === ws && Object.hasOwn(HOST_MESSAGES, m.type)) HOST_MESSAGES[m.type](m);
  });
  ws.on('close', () => { if (host === ws) hostGone(); });
}

const PAGE_CLOSED = 1001; // o navegador fechou a página ou foi para outra
// motivo para não deixar entrar, ou null
function refusal(m, ip) {
  if (m.token !== state.token) return 'badtoken';
  if (banned.has(ip)) return 'banned';
  if (!store.canWatch(ip)) return 'notallowed';
  return null;
}
function viewerName(ip, given) {
  if (isSelf(ip)) return 'Você';
  const friend = store.friend(ip);
  // vem da rede: String() de um objeto qualquer pode dar erro e abrir um aviso no PC de quem transmite
  return (friend && friend.nickname) || (typeof given === 'string' ? given : '').trim().slice(0, 30) || 'Visitante';
}
// a mesma página voltando: a senha de retorno só existe na memória dela e na nossa
function returning(ticket, ip) {
  if (typeof ticket !== 'string') return null;
  for (const [id, v] of viewers) if (v.ticket === ticket && v.ip === ip) return id;
  return null;
}
function onViewer(ws, ip) {
  let id = null, left = false;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => {
    const m = parse(raw);
    if (m.type === 'ping') return send(ws, { type: 'pong' }); // a página confere se ainda estamos aqui
    if (id && (!viewers.has(id) || viewers.get(id).ws !== ws)) return; // já foi tirado, ou voltou por outra
    if (m.type === 'leave') { left = true; return; }
    if (m.type === 'signal' && id) return send(host, { type: 'signal', from: id, data: m.data });
    if (m.type !== 'join' || id) return;
    const old = [...viewers].find(([, v]) => v.ip === ip), back = returning(m.ticket, ip);
    // quem volta passa pelas mesmas conferências de quem entra
    const no = refusal(m, ip) || kicked.has(m.ticket) && 'kicked' || old && old[1].ws && back === null && 'already-connected';
    if (no) { send(ws, { type: no }); return ws.close(); }
    if (back !== null) {
      const v = viewers.get(back), before = v.ws;
      id = back;
      v.ws = ws;
      if (before) before.terminate();
      send(ws, { type: 'joined', back: true, ticket: v.ticket });
      return send(host, { type: 'viewer-back', id, n: m.n });
    }
    if (old) cut(old[0]); // recarregou a página enquanto estava sem sinais
    id = nextId++;
    const v = { ws, ip, name: viewerName(ip, m.name), self: isSelf(ip), ticket: crypto.randomBytes(16).toString('hex') };
    viewers.set(id, v);
    send(host, { type: 'viewer-join', id, name: v.name, ip, self: v.self });
    send(ws, { type: 'joined', ticket: v.ticket });
  });
  ws.on('close', code => {
    const v = viewers.get(id);
    if (!v || v.ws !== ws) return; // já saiu, ou voltou por outra conexão
    v.ws = null;
    if (left || code === PAGE_CLOSED || !host) return cut(id);
    send(host, { type: 'viewer-silent', id }); // a janela sabe se o vídeo continua
  });
}
wss.on('connection', (ws, req) => {
  ws.on('error', () => {}); // dados inválidos: o "close" vem em seguida
  if (!req.url.endsWith('?role=host')) return onViewer(ws, clean(req.socket.remoteAddress));
  if (isApp(req)) onHost(ws); else ws.close();
});

// ---- abrir a porta ----
// O Windows deixa outro programa usar a mesma porta só no localhost, e a nossa janela abriria a
// página dele. Por isso o localhost também é reservado, e tudo que chega ali vai para o servidor.
const LOCALHOST = ['127.0.0.1', '::1'];
const TAKEN = ['EADDRINUSE', 'EACCES']; // em uso, ou reservada pelo Windows
const NO_ADDRESS = ['EADDRNOTAVAIL', 'EAFNOSUPPORT']; // IPv6 desligado neste PC

const listen = (s, host) => new Promise((resolve, reject) => {
  s.once('error', reject);
  s.listen(state.port, host, () => { s.off('error', reject); resolve(); });
});
async function openPort() {
  const open = [];
  try {
    await listen(server, '0.0.0.0');
    open.push(server);
    for (const host of LOCALHOST) {
      const s = net.createServer(socket => server.emit('connection', socket));
      try { await listen(s, host); } catch (e) { if (NO_ADDRESS.includes(e.code)) continue; throw e; }
      open.push(s);
    }
  } catch (e) {
    open.forEach(s => s.close());
    if (!TAKEN.includes(e.code) || state.port >= LAST_PORT) throw e;
    state.port++;
    return openPort();
  }
  open.forEach(s => s.on('error', e => console.error('servidor:', e.message)));
}
function start(onReady, onFail) {
  wss.on('error', () => {}); // repassa os erros do servidor, tratados em openPort
  openPort().then(onReady, onFail);
}

module.exports = { start };
