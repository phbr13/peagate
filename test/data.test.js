// O que fica guardado: ajustes, amigos e quem pode assistir.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openApp, tempDir, removeDir, writeJson, readJson, until } = require('./helpers/app');

const LOOK = "[document.documentElement.dataset.theme, prefs.theme, prefs.sounds, $('qBitrate').value].join()";
const CHANGED = 'verde,verde,false,3000';
const change = app => app.ev("setPref('theme', 'verde'); setPref('sounds', false); $('qBitrate').value = '3000'; $('qBitrate').onchange()");
// openApp desliga os sons só na memória, então o que vale aqui é o que está guardado
async function lookAfter(port, dir) {
  const app = await openApp({ port, dir });
  const look = await app.ev(LOOK);
  return { app, look };
}

test('os ajustes continuam quando a porta muda', async () => {
  const dir = tempDir();
  let app = await openApp({ port: 18200, dir });
  await change(app);
  await app.quit();
  let look;
  ({ app, look } = await lookAfter(18201, dir));
  assert.equal(look, CHANGED);
  await app.ev("$('qBitrate').value = '20000'; $('qBitrate').onchange()");
  await app.quit();
  ({ app, look } = await lookAfter(18200, dir));
  assert.equal(look, CHANGED.replace('3000', '20000'));
  await app.quit();
  // arquivo estragado: vale a cópia da janela
  writeJson(dir, 'settings.json', '{estragado');
  ({ app, look } = await lookAfter(18200, dir));
  assert.equal(look, CHANGED.replace('3000', '20000'));
  await app.quit();
  removeDir(dir);
});
test('a janela abre do tamanho em que foi fechada', async () => {
  const dir = tempDir();
  const window = { x: 10, y: 10, width: 900, height: 640, maximized: true };
  writeJson(dir, 'settings.json', { prefs: { theme: 'verde' }, window });
  const app = await openApp({ port: 18205, dir });
  assert.deepEqual([app.reported('window'), app.reported('maximized').length], [['[900,640]'], 1]);
  app.clickClose();
  await app.done;
  const after = readJson(dir, 'settings.json');
  assert.deepEqual([after.window.width, after.window.height, after.window.maximized, after.prefs.theme], [900, 640, false, 'verde']);
  removeDir(dir);
});
test('quem vem da 0.5.0 ou anterior não perde os ajustes', async () => {
  const dir = tempDir();
  let app = await openApp({ port: 18210, dir }), look;
  await change(app);
  await app.quit();
  fs.unlinkSync(path.join(dir, 'settings.json')); // até a 0.5.0 só existia o localStorage
  ({ app, look } = await lookAfter(18210, dir));
  assert.equal(look, CHANGED);
  await app.quit();
  ({ app, look } = await lookAfter(18211, dir));
  assert.equal(look, CHANGED);
  await app.quit();
  removeDir(dir);
});

const add = ip => `$('newFriendIp').value = '${ip}'; $('addFriend').click()`;
const row = (ip, text) => `[...document.querySelectorAll('#friendList li[data-ip="${ip}"] button')].find(b => b.textContent === '${text}').click()`;
const catchToasts = "window.toasts = []; { const own = toast; toast = t => { toasts.push(t); own(t); }; } 1";

test('um registro com defeito não apaga os outros amigos', async () => {
  const friends = { '26.255.0.1': { nickname: 'Pessoa Azul', mutual: true }, '26.255.0.2': null, '26.255.0.3': 'Pessoa Verde', '26.255.0.4': { nickname: {}, mutual: 1 } };
  const app = await openApp({ port: 18220, friends });
  try {
    assert.deepEqual(await app.ev('friendsMap'), { '26.255.0.1': 'Pessoa Azul', '26.255.0.3': 'Pessoa Verde', '26.255.0.4': '' });
    await app.ev(add('26.255.0.9'));
    await until(() => '26.255.0.9' in readJson(app.dir, 'friends.json'), 'gravar o amigo novo');
    assert.deepEqual(Object.keys(readJson(app.dir, 'friends.json')), ['26.255.0.1', '26.255.0.3', '26.255.0.4', '26.255.0.9']);
    assert.deepEqual(readJson(app.dir, 'friends-copia.json'), friends);
  } finally { await app.close(); }
});
test('se o disco recusar, o app avisa e continua funcionando', async () => {
  const app = await openApp({ port: 18230, friends: {} });
  const warned = 'toasts.includes(NOT_SAVED)';
  try {
    await app.ev(catchToasts);
    const blocker = path.join(app.dir, 'friends.json.tmp');
    fs.mkdirSync(blocker); // uma pasta no lugar do arquivo faz a gravação falhar
    await app.ev(add('26.255.0.10'));
    await app.until(`${warned} && !!document.querySelector('#friendList input')`);
    await app.ev(`toasts.length = 0; document.querySelector('#friendList input').value = 'Nome Novo'; ${row('26.255.0.10', 'Salvar')}`);
    await app.until(`${warned} && friendsMap['26.255.0.10'] === 'Nome Novo'`);
    await app.ev(`toasts.length = 0; ask = async () => true; ${row('26.255.0.10', 'Remover')}`);
    await app.until(`${warned} && !('26.255.0.10' in friendsMap)`);
    fs.rmdirSync(blocker);
    await app.ev('toasts.length = 0; ' + add('26.255.0.11'));
    await app.until("'26.255.0.11' in friendsMap");
    assert.equal(await app.ev('toasts.length'), 0);
    assert.ok('26.255.0.11' in readJson(app.dir, 'friends.json'));
  } finally { await app.close(); }
});
test('lista de quem pode assistir ilegível não libera ninguém', async () => {
  const dir = tempDir();
  writeJson(dir, 'whitelist.json', '{estragado');
  const app = await openApp({ port: 18240, dir });
  try { assert.deepEqual(await app.ev("getJson('/whitelist')"), { enabled: true, ips: [] }); } finally { await app.close(); }
});
test('só aceita IPs que existem no Radmin', async () => {
  const old = '26.999.1.1'; // salvo por uma versão antiga: continua, e dá para mudar e remover
  const app = await openApp({ port: 18250, friends: { [old]: { nickname: 'Antigo' } } });
  const inList = ip => `getJson('/friends').then(x => x.friends.some(f => f.ip === '${ip}'))`;
  try {
    await app.ev("switchTab('friends')"); // com a seção escondida, o campo do nome não recebe o foco
    for (const ip of ['26.999.999.999', '26.256.0.1', '26.255.255.255', '26.0.0.0', '26.1.2', '26.01.2.3', '127.0.0.1', '26.1.2.3.4']) {
      await app.ev(add(ip));
      assert.ok(await app.ev("$('addHint').classList.contains('warn')"), ip);
      assert.equal(await app.ev(`post('/friends/add', { ip: '${ip}' }).then(r => r.status)`), 400, ip);
      assert.equal(await app.ev(inList(ip)), false, ip);
    }
    for (const ip of ['26.1.2.255', '26.10.20.30']) {
      await app.ev(add(ip));
      await app.until(`document.activeElement.getAttribute('aria-label') === 'Nome para ${ip}'`);
    }
    assert.equal(await app.ev(`post('/friends/nickname', { ip: '${old}', nickname: 'Novo' }).then(r => r.status)`), 200);
    assert.equal(await app.ev(`post('/friends/remove', { ip: '${old}' }).then(() => ${inList(old)})`), false);
  } finally { await app.close(); }
});

// ---- a reserva de 1 segundo, só em Filmes e vídeos ----
const FILMES = { qBitrate: '10000', qFps: '30', qMode: 'auto', qRes: '0' };
const CHOICE = "[$('preset').value, $('qBuffer').value].join()";
test('quem já usava uma qualidade continua nela, com a reserva certa', async () => {
  const dir = tempDir();
  writeJson(dir, 'settings.json', { quality: { ...FILMES, qCodec: 'H264', qAudio: '128', qBuffer: '0', qHold: '1', qRoute: 'auto', qCapture: 'own' } });
  let app = await openApp({ port: 18230, dir });
  assert.equal(await app.ev(CHOICE), 'filmes,1000');
  assert.match(await app.ev("$('presetHint').textContent"), /1 segundo depois/);
  const old = saved => app.ev(`oldReserve(${JSON.stringify(saved)})`);
  const jogos = { qBitrate: '20000', qFps: '60', qMode: 'motion', qRes: '1080' };
  assert.equal(await old({ ...FILMES, qBuffer: '500' }), '1000'); // também aparecia como Filmes
  assert.equal(await old(jogos), '0'); // de antes de existir a reserva
  assert.equal(await old({ ...jogos, qBuffer: '1000' }), '0');
  assert.equal(await old({ ...jogos, qRes: '720', qBuffer: '500' }), '500'); // Personalizada: não mexe
  // depois de atualizar, a escolha da pessoa vale, inclusive a reserva automática em Filmes
  await app.ev("$('qBuffer').value = '0'; $('qBuffer').onchange()");
  assert.equal(await app.ev(CHOICE), 'custom,0');
  await app.quit();
  app = await openApp({ port: 18230, dir });
  assert.equal(await app.ev(CHOICE), 'custom,0');
  // cada qualidade traz a sua reserva
  const all = await app.ev("Object.keys(PRESETS).map(k => { $('preset').value = k; $('preset').onchange(); return [$('preset').value, $('qBuffer').value].join(); })");
  assert.deepEqual(all, ['jogos,0', 'filmes,1000', 'textos,0', 'leve,0', 'maxima,0']);
  await app.quit();
  removeDir(dir);
});
test('quem instala agora começa em Jogos, e continua nele', async () => {
  const dir = tempDir();
  let app = await openApp({ port: 18240, dir });
  assert.equal(await app.ev(CHOICE), 'jogos,0');
  await app.quit();
  app = await openApp({ port: 18240, dir }); // na segunda vez, não pode parecer alguém de uma versão antiga
  assert.equal(await app.ev(CHOICE), 'jogos,0');
  await app.ev("$('qBitrate').value = '3000'; $('qBitrate').onchange(); $('qReset').click()");
  assert.equal(await app.ev(CHOICE), 'jogos,0');
  await app.quit();
  removeDir(dir);
});
test('quem já usava o app e nunca escolheu a qualidade continua em Filmes e vídeos', async () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'Local Storage')); // o que sobra de qualquer versão que já abriu
  const app = await openApp({ port: 18240, dir });
  assert.equal(await app.ev(CHOICE), 'filmes,1000');
  await app.quit();
  removeDir(dir);
});
