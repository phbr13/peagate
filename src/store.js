// Amigos, whitelist e ajustes da janela: ficam na memória e são gravados na pasta de dados do usuário.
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
let friendsDamaged = false; // o arquivo tinha algo que não deu para ler
let friendsLocked = false; // e nem copiar: melhor não gravar por cima
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
function loadFriends() {
  const list = {};
  try {
    const data = read('friends.json');
    if (!isObject(data)) throw new Error('não é uma lista');
    for (const [ip, v] of Object.entries(data)) {
      // versões antigas guardavam só o apelido
      const f = typeof v === 'string' ? { nickname: v } : v;
      if (isObject(f)) list[ip] = { nickname: typeof f.nickname === 'string' ? f.nickname : '', mutual: !!f.mutual };
      else friendsDamaged = true; // só este se perde, não a lista toda
    }
  } catch (e) { friendsDamaged = e.code !== 'ENOENT'; } // sem arquivo = ainda não tem amigos
  // a próxima mudança grava por cima, então o original fica guardado ao lado
  if (friendsDamaged) {
    try { fs.copyFileSync(file('friends.json'), file('friends-copia.json')); }
    catch (e) { friendsLocked = true; console.error('lista de amigos sem cópia:', e.message); }
  }
  return list;
}
// as duas devolvem se deu para gravar
function setFriend(ip, change) {
  friends[ip] = { nickname: '', mutual: false, ...friends[ip], ...change };
  return saveFriends();
}
function removeFriend(ip) {
  delete friends[ip];
  return saveFriends();
}
function saveFriends() {
  try {
    if (friendsLocked) throw new Error('o arquivo antigo não pôde ser lido nem copiado');
    write('friends.json', friends);
    return true;
  } catch (e) { console.error('amigos não foram salvos:', e.message); return false; }
}

// ---- ajustes da janela: 'prefs' e 'quality', que são da página, e 'window', o lugar dela ----
// O localStorage depende da porta: com a 8080 ocupada, tudo voltava ao padrão.
let settings = {};
function loadSettings() {
  try {
    const { prefs, quality, window } = read('settings.json');
    return { ...isObject(prefs) && { prefs }, ...isObject(quality) && { quality }, ...isObject(window) && { window } };
  } catch { return {}; } // a janela usa o que tem no localStorage
}
function saveSetting(key, value) {
  if (['prefs', 'quality'].includes(key) && isObject(value)) keep(key, value);
}
function keep(key, value) {
  settings[key] = value;
  try { write('settings.json', settings); } catch (e) { console.error('ajustes não foram salvos:', e.message); }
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
  load() { friends = loadFriends(); whitelist = loadWhitelist(); settings = loadSettings(); },
  friends: () => friends,
  friend: ip => (Object.hasOwn(friends, ip) ? friends[ip] : null),
  friendsDamaged: () => friendsDamaged,
  setFriend, removeFriend,
  settings: () => settings,
  saveSetting,
  windowPlace: () => settings.window,
  saveWindowPlace: place => keep('window', place),
  whitelist: () => whitelist,
  setWhitelist(w) { whitelist = w; }, // vale na hora
  saveWhitelist() { write('whitelist.json', whitelist); }, // dá erro se não conseguir gravar
  canWatch
};
