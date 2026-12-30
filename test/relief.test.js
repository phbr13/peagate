// O alívio para quem não acompanha: a imagem fica mais leve só para essa pessoa, e volta quando dá.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, LAN_IP } = require('./helpers/app');

let app, viewer;
const PC = '[...peers.values()][0]', level = `${PC}.relief.level`;
const encoding = `${PC}.getSenders().find(s => s.track && s.track.kind === 'video').getParameters().encodings[0]`;
// medidas de um aparelho, várias vezes por segundo em vez de a cada 2 s
const device = seen => `clearInterval(window.device); window.device = setInterval(() => relieve(${PC}, { fps: 50, seen: ${JSON.stringify({ hidden: 0, ...seen })} }, sourceHeight()), 200); 1`;
const SLOW = device({ fps: 20, decode: 45, delay: 3000 }), FAST = device({ fps: 50, decode: 4, delay: 30 });

before(async () => {
  app = await openApp({ port: 18800, friends: { [LAN_IP]: { nickname: 'Fulano', mutual: true } } });
  await app.ev('setQuality(PRESETS.jogos[1]); Object.assign(RELIEF, { settle: 500, trySettle: 500, rest: [2000, 60000] }); 1');
  await app.ev("$('start').click()");
  await app.until('!!stream');
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  viewer = await app.page('http://' + LAN_IP);
  await viewer.until('v.videoWidth > 0', 20000);
});
after(() => app?.close());

test('quem não acompanha recebe a imagem mais leve', async () => {
  assert.equal(await app.ev(level), 0);
  await app.ev(SLOW);
  await app.until(`${level} === 2`, 15000);
  await app.ev('clearInterval(device)');
  const sent = await app.ev(encoding);
  assert.equal(sent.maxFramerate, 30);
  assert.ok(sent.maxBitrate <= 5000000, `${sent.maxBitrate}`);
  await viewer.until('v.videoHeight > 0 && v.videoHeight <= 720', 15000);
});
test('os outros continuam com a imagem inteira', async () => {
  const [eased, normal] = await app.ev(`[encodingFor(null, ${PC}.relief), encodingFor(null, reliefFor('26.255.0.7'))]`);
  assert.deepEqual([eased.maxFramerate, normal.maxFramerate], [30, 60]);
  assert.ok(eased.scaleResolutionDownBy >= normal.scaleResolutionDownBy && normal.maxBitrate === 20000000);
});
test('o controle dos Mbps não tenta aumentar a imagem de volta', async () => {
  if (await app.ev('sourceHeight() <= 720')) return; // monitor pequeno: não há o que diminuir
  await app.ev('pollStats()');
  assert.equal(await app.ev(`${PC}.smallAt === Infinity`), true);
});
test('sair e voltar não recomeça do pesado', async () => {
  await app.ev('startPeers()');
  await app.until(`${PC}.connectionState === 'connected'`, 20000);
  assert.deepEqual(await app.ev(`[${level}, ${encoding}.maxFramerate]`), [2, 30]);
});
test('quando o aparelho folga, a imagem volta', async () => {
  await app.ev(FAST);
  await app.until(`${level} === 0`, 20000);
  await app.ev('clearInterval(device)');
  assert.equal(await app.ev(`${encoding}.maxFramerate`), 60);
  await viewer.until(`v.videoHeight === ${await app.ev('Math.min(sourceHeight(), 1080)')}`, 20000);
});
test('as medições de verdade chegam ao alívio', async () => {
  await app.ev('window.checked = 0; { const own = relieve; relieve = (pc, m, h) => { if (m.seen && m.level === 0 && m.behind === false && h > 0) checked++; return own(pc, m, h); }; } 1');
  await app.until('checked > 0', 15000);
});
test('nenhum erro nas páginas', () => {
  assert.deepEqual([...app.errors, ...viewer.errors], []);
});
