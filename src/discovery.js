// Descobre quais amigos estão transmitindo.
// Enquanto o Peagate está aberto, cada PC manda um aviso (UDP) direto para o IP de cada
// amigo, contando se está no ar. O aviso leva o link com o token, por isso nunca vai para
// a rede toda. Receber o aviso de um amigo também confirma que a amizade é dos dois lados.
const dgram = require('dgram');
const os = require('os');
const { radminIp, isRadminIp } = require('./net');
const { state, inviteLink } = require('./state');
const store = require('./store');

const PORT = 45899;
const ANNOUNCE_EVERY = 2500;
const FORGET_AFTER = 8000; // sem aviso por esse tempo = fechou o app
const SILENT = !!process.env.PEAGATE_NO_ANNOUNCE;

const peers = new Map(); // ip -> { link, live, ts }
let socket = null, timer = null;

// ---- receber ----
// o link abre dentro do app: só aceita se apontar para o próprio amigo. Conferir só o começo do
// texto não basta: "http://26.1.2.3:80@outro.com" abre o outro.com
function isFrom(link, address) {
  const url = URL.canParse(link) && new URL(link);
  return !!url && url.protocol === 'http:' && url.hostname === address && !url.username && !url.password;
}
function onAnnounce(msg, { address }) {
  const me = radminIp(), friend = store.friend(address);
  if (!friend || address === me) return; // só interessa quem está na nossa lista
  let d;
  try { d = JSON.parse(msg.toString()); } catch { return; }
  if (!d || d.type !== 'peagate') return;
  const link = typeof d.link === 'string' ? d.link : '', live = !!d.live && isFrom(link, address);
  peers.set(address, { link, live, ts: Date.now() });
  const mutual = Array.isArray(d.friends) && d.friends.includes(me);
  if (friend.mutual !== mutual) store.setFriend(address, { mutual });
}
function listen() {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  s.on('message', onAnnounce);
  s.on('error', e => console.error('avisos dos amigos:', e.message));
  s.bind(PORT);
}

// ---- mandar ----
// "friends" leva só o IP de quem recebe, o que basta para confirmar a amizade
function announceTo(ip, isFriend = true) {
  if (!socket || !isRadminIp(ip)) return; // listas antigas podem ter qualquer texto
  // quem está fora da whitelist continua amigo, mas não sabe que estamos no ar nem recebe o link
  const allowed = isFriend && store.canWatch(ip);
  const msg = { type: 'peagate', name: os.hostname(), link: allowed ? inviteLink() : '', live: allowed && state.live, friends: isFriend ? [ip] : [] };
  socket.send(JSON.stringify(msg), PORT, ip, () => {});
}
const announceAll = () => Object.keys(store.friends()).forEach(ip => announceTo(ip));

function startAnnouncing(ip) {
  const s = dgram.createSocket('udp4');
  s.on('error', () => { if (socket === s) stop(); else s.close(); });
  s.bind(0, ip, () => {
    socket = s;
    announceAll();
    timer = setInterval(announceAll, ANNOUNCE_EVERY);
  });
}
function stop() {
  clearInterval(timer);
  if (socket) socket.close();
  socket = timer = null;
}

// acompanha o Radmin ligando e desligando, e esquece quem parou de avisar
function refresh() {
  const ip = radminIp(), old = Date.now() - FORGET_AFTER;
  if (ip && !socket && !SILENT) startAnnouncing(ip);
  else if (!ip && socket) stop();
  for (const [peer, v] of peers) if (v.ts < old) peers.delete(peer);
}

module.exports = {
  start() { listen(); refresh(); setInterval(refresh, 3000); },
  stop, announceTo, announceAll,
  forget: ip => peers.delete(ip),
  online: () => [...peers].filter(([, v]) => v.live).map(([ip, v]) => ({ ip, link: v.link }))
};
