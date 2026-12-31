// Quem perde o acesso para de ver na hora, de todas as formas, com ou sem a conexão de sinais.
// Criou uma forma nova de perder o acesso? Ela entra em CUTS.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sleep, LAN_IP } = require('./helpers/app');
const { app, viewer, PEER, button, watching, signalsOff, signalsOn, reopen, freshApp, begin } = require('./helpers/viewing');

before(() => begin(18950));
after(() => app.close?.());

const CUTS = {
  'tirar': { cut: button('Tirar'), says: /tirado/, final: true },
  'bloquear': { cut: `${button('Bloquear')}; $('askYes').click()`, says: /bloqueado/, final: true, undo: `command('/unban', { ip: '${LAN_IP}' })` },
  'parar a transmissão': { cut: "$('start').click()", says: /parou/, undo: "$('start').click()" },
  'desmarcar na lista': { setup: `setWhitelist({ enabled: true, ip: '${LAN_IP}', allowed: true })`, cut: `setWhitelist({ ip: '${LAN_IP}', allowed: false })`, says: /convidados/, undo: 'setWhitelist({ enabled: false })' },
  'ligar "Só quem eu escolher"': { cut: 'setWhitelist({ enabled: true })', says: /convidados/, undo: 'setWhitelist({ enabled: false })' },
  'remover um amigo marcado': { setup: `setWhitelist({ enabled: true, ip: '${LAN_IP}', allowed: true })`, cut: `changeFriend('remove', { ip: '${LAN_IP}' })`, says: /convidados/, fresh: true },
  'remover um amigo, com qualquer pessoa podendo entrar': { cut: `changeFriend('remove', { ip: '${LAN_IP}' })`, says: /tirado/, fresh: true }
};
for (const [name, { setup, cut, says, final, undo, fresh }] of Object.entries(CUTS)) {
  for (const silent of [false, true]) {
    test(`${name}: corta na hora, ${silent ? 'sem' : 'com'} sinais`, async () => {
      if (setup) await app.ev(`Promise.resolve(${setup}).then(() => 1)`);
      if (silent) await signalsOff();
      await app.ev(`window.cutPeer = ${PEER}; window.cutAt = performance.now(); window.cutTook = 0;
        { const t = setInterval(() => { if (cutPeer.connectionState === 'closed') { cutTook = performance.now() - cutAt; clearInterval(t); } }, 5); } ${cut}; 1`);
      await app.until('cutTook > 0', 3000);
      assert.ok(await app.ev('cutTook') < 1000, `levou ${await app.ev('cutTook')} ms`);
      await viewer.until(`!v.srcObject && !pc && ${says}.test($('stxt').textContent)`, 3000);
      if (silent || name !== 'parar a transmissão') await app.until('rows.size === 0');
      assert.equal(await app.ev('peers.size'), 0);
      if (silent) await signalsOn();
      // a página não volta sozinha para quem não pode mais ver
      await sleep(3000);
      assert.equal(await viewer.ev('!v.srcObject'), true);
      assert.equal(await app.ev('peers.size'), 0);
      if (undo) await app.ev(`Promise.resolve(${undo}).then(() => 1)`);
      if (fresh) await freshApp(); // um IP que não é do Radmin não pode ser adicionado de novo
      else if (final) await reopen(); else await watching();
    });
  }
}

test('sem conseguir gravar as listas, remover um amigo corta do mesmo jeito', async () => {
  const dir = app.dir;
  for (const name of ['friends.json.tmp', 'whitelist.json.tmp']) fs.mkdirSync(path.join(dir, name)); // o app grava primeiro nestes
  await app.ev(`setWhitelist({ enabled: true, ip: '${LAN_IP}', allowed: true }).then(() => 1)`);
  await app.ev(`window.cutPeer = ${PEER}; changeFriend('remove', { ip: '${LAN_IP}' }); 1`);
  await app.until("cutPeer.connectionState === 'closed' && rows.size === 0", 3000);
  await sleep(6000); // a página insiste a cada 5 s
  assert.equal(await app.ev('rows.size'), 0);
});
test('nada quebrou no caminho', () => assert.deepEqual([app.reported('broke'), app.errors], [[], []]));
