// A imagem: monitor, janela, troca, reserva do Chrome e a foto atrás das grades.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openWindow, sleep, until } = require('./helpers/app');

let app, win;
before(async () => { [app, win] = await Promise.all([openApp({ port: 18400 }), openWindow()]); });
after(() => Promise.all([app?.close(), win?.close()]));

const captures = () => app.children('videocap.exe').length;
const choose = test => app.ev(`getJson('/sources').then(l => { const s = l.find(${test}); return chooseSource({ id: s.id, name: s.name }); })`);
const chooseWindow = () => choose(`s => s.name === '${win.name}'`);
const chooseMonitor = () => app.ev("post('/source', {}).then(refreshSource)");
// conta os quadros que chegam em 2 s e o tamanho do último
const frames = () => app.ev(`(async () => {
  const reader = new MediaStreamTrackProcessor({ track: videoTrack().clone() }).readable.getReader();
  const start = performance.now();
  let count = 0, width = 0, height = 0;
  while (performance.now() - start < 2000) {
    const r = await Promise.race([reader.read(), new Promise(r => setTimeout(r, 1500))]);
    if (!r || r.done) break;
    count++;
    ({ displayWidth: width, displayHeight: height } = r.value);
    r.value.close();
  }
  reader.cancel();
  return { fps: count / (performance.now() - start) * 1000, width, height };
})()`);
// a janela de teste é vermelha: a cor do meio diz o que a foto mostra
const stillIsWindow = `(async () => {
  if (!$('still').src) return false;
  const photo = await createImageBitmap(await (await fetch($('still').src)).blob()), c = document.createElement('canvas').getContext('2d');
  c.drawImage(photo, photo.width / 2, photo.height / 2, 1, 1, 0, 0, 1, 1);
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
  return r > 200 && g < 60 && b < 60;
})()`;

test('a foto mostra a tela escolhida, mesmo se outra chegar atrasada', async () => {
  await chooseWindow();
  await app.until(stillIsWindow);
  await app.ev("window.photos = 0; window.late = 0; { const own = fetch; window.fetch = async (u, o) => { const r = await own(u, o); if (String(u).includes('thumb')) { photos++; const wait = late; late = 0; await new Promise(done => setTimeout(done, wait)); } return r; }; } 1");
  await app.ev('late = 1500');
  await choose('s => s.screen');
  await until(() => app.ev('photos === 1'), 'a foto do monitor');
  await chooseWindow();
  await sleep(2500);
  assert.equal(await app.ev(stillIsWindow), true);
});
test('voltar várias vezes seguidas para o app tira uma foto só', async () => {
  await app.ev('stillAt = 0; photos = 0');
  for (let i = 0; i < 5; i++) { await app.ev("window.dispatchEvent(new Event('focus')); 1"); await sleep(200); }
  await sleep(800);
  assert.equal(await app.ev('photos'), 1);
});
test('janela minimizada: mantém a escolha e explica, sem mostrar o monitor', async () => {
  await win.tell('minimize');
  await sleep(500);
  for (let i = 0; i < 2; i++) {
    await app.ev('startStream()');
    assert.equal(await app.ev("!stream && $('sourceName').textContent"), win.name);
    assert.match(await app.ev("$('status').textContent"), /minimizada/);
  }
  await win.tell('restore');
  await sleep(500);
});
test('transmite a janela e acompanha a mudança de tamanho', async () => {
  await app.ev('startStream()');
  await app.until('!!videoTrack()?.own');
  let f = await frames();
  assert.ok(f.fps > 20 && Math.abs(f.width - 900) < 10, JSON.stringify(f));
  await win.tell('resize');
  await sleep(1000);
  f = await frames();
  assert.ok(f.fps > 20 && Math.abs(f.width - 700) < 20, JSON.stringify(f));
});
test('trocar para o monitor no ar fecha a captura antiga', async () => {
  await chooseMonitor();
  await app.ev('switchSource()');
  const f = await frames();
  assert.ok(f.width > 900 && f.fps > 1, JSON.stringify(f)); // com a tela parada, chegam poucos quadros
  await until(() => captures() === 1, 'sobrar uma captura');
});
test('se o videocap quebrar, a captura do Chrome assume', async () => {
  process.kill(app.children('videocap.exe')[0]);
  await app.until("!!stream && !videoTrack().own && videoTrack().readyState === 'live'");
  await app.ev('stopStream(); ownCapture = true');
});
test('fechar a janela transmitida encerra a transmissão', async () => {
  await chooseWindow();
  await app.ev('startStream()');
  await app.until('!!videoTrack()?.own');
  await win.tell('close');
  await app.until('!stream');
  await chooseMonitor();
});
test('ligar e desligar várias vezes não deixa captura sobrando', async () => {
  for (let i = 0; i < 4; i++) { await app.ev('startStream()'); await sleep(200); await app.ev('stopStream()'); }
  await until(() => captures() === 0, 'fechar todas as capturas');
  assert.deepEqual(app.reported('broke'), []);
});
