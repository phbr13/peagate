// A imagem: monitor, janela, troca, reserva do Chrome e a foto atrás das grades.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, openWindow, sleep, until } = require('./helpers/app');

let app, win;
before(async () => { [app, win] = await Promise.all([openApp({ port: 18400 }), openWindow()]); });
after(() => Promise.all([app?.close(), win?.close()]));

const captures = () => app.children('videocap.exe').length;
const find = test => app.ev(`getJson('/sources').then(l => { const s = l.find(${test}); return { id: s.id, name: s.name }; })`);
const choose = source => app.ev(`chooseSource(${JSON.stringify(source)})`);
let winSource;
const chooseWindow = async () => choose(winSource ||= await find(`s => s.name === '${win.name}'`));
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

test('a lista tem os programas, sem sobreposições nem o próprio Peagate', async () => {
  await app.ev("document.title = 'Peagate do teste'"); // para não confundir com o instalado, se estiver aberto
  await win.tell('overlay');
  await sleep(500);
  const list = await app.ev("getJson('/sources').then(l => l.map(s => [s.name, s.screen]))"), names = list.map(([name]) => name);
  assert.ok(names.includes(win.name));
  assert.ok(!names.includes('Sobreposição'));
  assert.equal(names.filter(name => name === 'Peagate do teste').length, 0);
  assert.equal(list.filter(([, screen]) => screen)[0][0], await app.ev("$('sourceName').textContent"), 'o mesmo nome no botão e na lista');
});
// uma janela aberta que não responde faz o Windows levar 3 s em cada foto: nada aqui conta segundos
test('a foto mostra a tela escolhida, mesmo se outra chegar atrasada', async () => {
  const monitor = await find('s => s.screen');
  await chooseWindow();
  // com o PC ocupado, a foto pode vir vazia: pede de novo, como ao voltar para o app
  await app.until(`refreshStill().then(() => ${stillIsWindow})`, 20000);
  await app.ev("window.asked = 0; window.photos = 0; window.hold = true; { const own = fetch; window.fetch = async (u, o) => { if (String(u).includes('thumb')) asked++; const r = await own(u, o); if (String(u).includes('thumb')) { const wait = hold; hold = false; if (wait) await new Promise(done => { window.release = done; }); photos++; } return r; }; } 1");
  await choose(monitor);
  await app.until('!!window.release'); // a foto do monitor está pronta, mas ainda não chegou
  await chooseWindow();
  await app.until('photos === 1', 20000);
  await app.ev('release()');
  await app.until('photos === 2');
  await sleep(300);
  assert.equal(await app.ev(stillIsWindow), true);
});
test('voltar várias vezes seguidas para o app tira uma foto só', async () => {
  await app.ev('stillAt = 0; asked = 0');
  for (let i = 0; i < 5; i++) { await app.ev("window.dispatchEvent(new Event('focus')); 1"); await sleep(200); }
  assert.equal(await app.ev('asked'), 1);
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
test('para transmitir o monitor, não precisa listar as telas', async () => {
  await sleep(500);
  const listed = app.reported('listed').length;
  await app.ev('stillAt = Date.now(); stopStream(); startStream()');
  await app.until('!!videoTrack()?.own');
  await app.ev("refreshSource().then(() => 1)");
  assert.equal(app.reported('listed').slice(listed).filter(types => types === 'screen').length, 0, 'com uma janela travada no PC, a lista para o app por 3 s');
});
test('com o programa parado por 4 s, continua na captura boa', async () => {
  await app.ev("console.log('[test] busy 4000')");
  await sleep(6500);
  assert.equal(await app.ev('ownCapture && !!videoTrack()?.own'), true);
  assert.ok((await frames()).fps > 1);
});
test('se o videocap parar de mandar imagem, a captura do Chrome assume', async () => {
  await app.ev('captures.values().next().value.onFrame = f => f.close(); 1');
  await app.until("!!stream && !videoTrack().own && videoTrack().readyState === 'live'", 15000);
  await app.ev('stopStream(); ownCapture = true; startStream()');
  await app.until('!!videoTrack()?.own');
});
test('se o videocap quebrar, a captura do Chrome assume', async () => {
  await until(() => captures() === 1, 'a captura anterior fechar');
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
