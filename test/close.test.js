// Fechar a janela: no meio da transmissão, o app pergunta antes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, sleep, readJson } = require('./helpers/app');

test('no ar, fechar pergunta antes, e continuar não derruba a transmissão', async () => {
  const app = await openApp({ port: 18600, env: { TEST_ANSWERS: '1,0' } });
  try {
    await app.ev('startStream()');
    await app.until('!!stream && !starting');
    await sleep(300); // o programa ficar sabendo
    app.clickClose();
    await sleep(1000);
    assert.equal(await app.ev('!!stream && ws.readyState === 1'), true);
    assert.deepEqual(app.reported('asked'), ['Você está transmitindo. Quer fechar mesmo assim?']);
    const [videocap] = app.children('videocap.exe');
    app.clickClose();
    assert.equal(await Promise.race([app.done.then(() => 'fechou'), sleep(8000)]), 'fechou');
    assert.equal(app.reported('asked').length, 2);
    await sleep(500);
    if (videocap) assert.throws(() => process.kill(videocap, 0), 'o videocap ficou aberto');
  } finally { await app.close(); }
});
test('com a pergunta desligada em Configurações, fecha direto mesmo no ar', async () => {
  const app = await openApp({ port: 18620 });
  try {
    await app.ev("document.querySelector('[data-pref=confirmClose]').click(); startStream()");
    await app.until('!!stream && !starting');
    await sleep(300);
    app.clickClose();
    assert.equal(await Promise.race([app.done.then(() => 'fechou'), sleep(8000)]), 'fechou');
    assert.deepEqual(app.reported('asked'), []);
    assert.equal(readJson(app.dir, 'settings.json').prefs.confirmClose, false);
  } finally { await app.close(); }
});
test('sem transmitir, fecha direto', async () => {
  const app = await openApp({ port: 18610 });
  try {
    app.clickClose();
    assert.equal(await Promise.race([app.done.then(() => 'fechou'), sleep(8000)]), 'fechou');
    assert.deepEqual(app.reported('asked'), []);
  } finally { await app.close(); }
});
