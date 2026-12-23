// Amigos e whitelist: ficam na memória e são gravados na pasta de dados do usuário.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { isSelf } = require('./net');

const file = name => path.join(app.getPath('userData'), name);
const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'));
// grava em outro arquivo e troca, para nunca deixar a lista pela metade
function write(name, data) {
  fs.writeFileSync(file(name) + '.tmp', JSON.stringify(data));
  fs.renameSync(file(name) + '.tmp', file(name));
}

// ---- amigos: ip -> { nickname, mutual } ----
// "mutual" só fica true quando o amigo também tem o nosso IP na lista dele
// (confirmado pelo aviso que ele manda pela rede).
let friends = {};
function loadFriends() {
  try {
    // versões antigas guardavam só o apelido
    return Object.fromEntries(Object.entries(read('friends.json')).map(([ip, v]) =>
      [ip, typeof v === 'string' ? { nickname: v, mutual: false } : { nickname: v.nickname || '', mutual: !!v.mutual }]));
  } catch { return {}; }
}
function setFriend(ip, change) {
  friends[ip] = { nickname: '', mutual: false, ...friends[ip], ...change };
  saveFriends();
}
function removeFriend(ip) {
  delete friends[ip];
  saveFriends();
}
function saveFriends() {
  try { write('friends.json', friends); } catch (e) { console.error('amigos não foram salvos:', e.message); }
}

// ---- whitelist: quando ativa, só os amigos marcados podem assistir ----
let whitelist = { enabled: false, ips: [] };
function loadWhitelist() {
  try {
    const w = read('whitelist.json');
    return { enabled: w.enabled !== false, ips: Array.isArray(w.ips) ? w.ips : [] };
  } catch (e) {
    // sem arquivo = nunca foi usada; arquivo ilegível = na dúvida, não libera ninguém
    return { enabled: e.code !== 'ENOENT', ips: [] };
  }
}
const canWatch = ip => isSelf(ip) || !whitelist.enabled || whitelist.ips.includes(ip);

module.exports = {
  // depois que o Electron já sabe qual é a pasta de dados
  load() { friends = loadFriends(); whitelist = loadWhitelist(); },
  friends: () => friends,
  friend: ip => (Object.hasOwn(friends, ip) ? friends[ip] : null),
  setFriend, removeFriend,
  whitelist: () => whitelist,
  setWhitelist(w) { whitelist = w; }, // vale na hora
  saveWhitelist() { write('whitelist.json', whitelist); }, // dá erro se não conseguir gravar
  canWatch
};
