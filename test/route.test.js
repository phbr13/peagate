// O caminho da imagem: STUN dos dois lados, espera do Radmin e o que o diagnóstico mostra.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('dgram');
const { openApp, LAN_IP, sleep } = require('./helpers/app');

const OUTSIDE = '203.0.113.7'; // endereço de exemplo, que não existe na internet
let app, stun, asked = 0;
// um servidor STUN de mentira: diz que o endereço de todos é o OUTSIDE
function answerStun(m, from) {
  if (m.readUInt16BE(0) !== 1) return;
  asked++;
  const head = Buffer.from(m.subarray(0, 20)), body = Buffer.alloc(12);
  head.writeUInt16BE(0x0101, 0);
  head.writeUInt16BE(12, 2);
  body.writeUInt16BE(0x0020, 0);
  body.writeUInt16BE(8, 2);
  body[5] = 1;
  body.writeUInt16BE(from.port ^ 0x2112, 6);
  OUTSIDE.split('.').forEach((n, i) => { body[8 + i] = Number(n) ^ m[4 + i]; });
  stun.send(Buffer.concat([head, body]), from.port, from.address);
}
const server = port => `STUN.splice(0, 9, { urls: 'stun:${LAN_IP}:${port}' })`;
// guarda os caminhos que cada lado ofereceu
const SPY = `window.mine = []; window.theirs = [];
  { const send = WebSocket.prototype.send; WebSocket.prototype.send = function (t) { const m = JSON.parse(t); if (m.data && m.data.ice) mine.push(m.data.ice.candidate); if (m.data && m.data.servers) window.servers = m.data.servers.length; return send.call(this, t); };
    const own = onSignal; onSignal = m => { if (m.data.ice) theirs.push(m.data.ice.candidate); return own(m); }; } 1`;
const connected = "[...peers.values()].some(pc => pc.connectionState === 'connected' && Number.isFinite(pc.took))";

before(async () => {
  stun = dgram.createSocket('udp4').on('message', answerStun).on('error', () => {});
  await new Promise(resolve => stun.bind(0, LAN_IP, resolve));
  app = await openApp({ port: 18700, friends: { [LAN_IP]: { nickname: 'Fulano', mutual: true } } });
  await app.ev(server(stun.address().port));
  await app.ev(SPY);
});
after(() => { stun.close(); return app?.close(); });

test('os dois lados descobrem e oferecem o endereço da internet', async () => {
  await app.ev("$('start').click()");
  await app.until('!!stream');
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  await app.until(connected, 20000);
  for (const side of ['mine', 'theirs']) await app.until(`${side}.some(c => c.includes('${OUTSIDE}') && c.includes('srflx'))`);
});
test('o diagnóstico mostra o caminho e o tempo de cada pessoa', async () => {
  await app.ev("switchTab('settings')");
  await app.until("/Caminho: .+ \\(a ligação levou \\d+,\\d s\\)/.test($('diagList').textContent)");
  const last = await app.ev("(() => { const m = [...diagnosis.values()][0].list.at(-1); return [m.room > 0, m.wall >= 0, m.floor >= 0, m.holds]; })()");
  assert.deepEqual(last.slice(0, 3), [true, true, true]);
  assert.match(last[3], /^(Chrome|limite|degrau|-)$/);
});
test('em "Só o Radmin", ninguém pergunta aos servidores', async () => {
  await sleep(1000); // perguntas da conexão anterior que ainda estejam no ar
  await app.ev("closePeer([...peers.keys()][0]); $('qRoute').value = 'radmin'; mine.length = theirs.length = 0; 1");
  await sleep(300);
  asked = 0;
  await app.ev('startPeers()');
  await app.until('window.servers === 0');
  await sleep(1500);
  assert.equal(asked, 0);
  assert.equal(await app.ev(`[...mine, ...theirs].some(c => c.includes('${OUTSIDE}'))`), false);
});
test('com os servidores STUN fora do ar, a transmissão funciona do mesmo jeito', async () => {
  await app.ev(`${server(9)}; $('qRoute').value = 'auto'; startPeers()`);
  await app.until(connected, 20000);
});

// ---- a ordem dos caminhos, sem rede ----
const FAKE = `window.fakePc = state => { const pc = new EventTarget(); pc.iceConnectionState = state; chooseRoute(pc); return pc; };
  window.route = pc => { const used = []; for (const [name, ip] of [['radmin', '26.255.1.1'], ['casa', '192.168.0.9'], ['internet', '${OUTSIDE}']])
    pc.route.offer({ candidate: 'candidate:1 1 udp 1 ' + ip + ' 5000 typ host' }, () => used.push(name)); return used; }; 1`;
test('o endereço da internet vai na hora, e o Radmin só depois da espera', async () => {
  await app.ev(FAKE);
  assert.deepEqual(await app.ev('(async () => { const pc = fakePc("checking"), used = route(pc); pc.route.answered(); await new Promise(r => setTimeout(r, DIRECT_FIRST - 700)); const early = [...used]; await new Promise(r => setTimeout(r, 1200)); return [early, used]; })()'),
    [['casa', 'internet'], ['casa', 'internet', 'radmin']]);
});
test('ligado direto, o Radmin não entra; se o direto cair, entra', async () => {
  assert.deepEqual(await app.ev('(async () => { const pc = fakePc("connected"), used = route(pc); pc.route.answered(); await new Promise(r => setTimeout(r, DIRECT_FIRST + 500)); const before = [...used]; pc.iceConnectionState = "disconnected"; pc.dispatchEvent(new Event("iceconnectionstatechange")); return [before, used]; })()'),
    [['casa', 'internet'], ['casa', 'internet', 'radmin']]);
});
test('cada caminho tem o nome certo', async () => {
  const name = (mine, other, type) => app.ev(`pathOf(new Map([['a', { address: '${mine}' }], ['b', { address: '${other}', candidateType: '${type}' }]]), { localCandidateId: 'a', remoteCandidateId: 'b' })`);
  for (const [mine, other, path, type = 'host'] of [
    ['192.168.0.2', '192.168.0.3', 'rede local'], ['192.168.0.2', '', 'rede local'], ['192.168.0.2', 'abc.local', 'rede local'], ['192.168.0.2', '192.168.0.3', 'rede local', 'prflx'],
    ['192.168.0.2', '', 'direto (endereço oculto)', 'prflx'], [OUTSIDE, '', 'direto pela internet', 'prflx'], ['192.168.0.2', OUTSIDE, 'direto pela internet', 'prflx'], ['26.255.1.1', '', 'Radmin', 'prflx'],
    ['10.0.0.2', '172.20.0.1', 'rede local'], ['fd12::1', 'fd12::2', 'rede local'],
    ['192.168.0.2', OUTSIDE, 'direto pela internet'], [OUTSIDE, '', 'direto pela internet'], ['172.32.0.1', OUTSIDE, 'direto pela internet'],
    ['2001:db8::1', '2001:db8::2', 'direto, por IPv6'], ['26.255.1.1', '26.255.1.2', 'Radmin'], ['192.168.0.2', '26.255.1.2', 'Radmin'], ['fdfd::1', 'fdfd::2', 'Radmin'], ['', '', '?']
  ]) assert.equal(await name(mine, other, type), path, `${mine} com ${other}`);
});
test('o relatório conta cada ligação e cada troca de caminho', async () => {
  assert.deepEqual(await app.ev(`paths({ list: [
    { at: 2, conn: 1, path: 'direto pela internet', took: .42 }, { at: 4, conn: 1, path: 'direto pela internet', took: .42 },
    { at: 70, conn: 1, path: 'Radmin', took: .42 }, { at: 90, conn: 2, path: 'Radmin', took: 3.21 }] })`),
  ['0:02 direto pela internet, a ligação levou 0,4 s', '1:10 mudou para Radmin', '1:30 Radmin, a ligação levou 3,2 s']);
});
// ---- voltar do Radmin para o direto; o caminho é simulado, e o resto é de verdade ----
const first = '[...peers.values()][0]', peerId = '[...peers.keys()][0]', state = '[...wentDirect.values()][0]';
const seePath = path => app.ev(`currentPath = async pc => (pc === ${first} ? '${path}' : pc.radmin ? 'Radmin' : 'rede local'); 1`);
const check = () => app.ev(`comeBack(${peerId}, ${first}).then(() => 1)`);
const retryNow = () => app.ev(`Object.assign(${state}, { wait: 1000, next: 1 }); 1`);
test('o direto precisa levar mais sem travar mais, e não precisa ser perfeito', async () => {
  const why = (direct, radmin) => app.ev(`whyNot(${JSON.stringify(direct && { kbps: 7000, stuck: 0, loss: 0, rtt: 50, ...direct })}, ${JSON.stringify(radmin && { kbps: 3500, stuck: 0, loss: 0, rtt: 39, ...radmin })})`);
  assert.equal(await why({}, {}), '');
  assert.equal(await why({ loss: 0.02, stuck: 250 }, {}), '', 'uma internet comum');
  assert.equal(await why({ stuck: 1500 }, { stuck: 2000 }), '', 'os dois engasgam, o Radmin mais');
  for (const [d, r, text] of [[null, {}, /não respondeu/], [{}, null, /medir o Radmin/], [{ kbps: 3700 }, {}, /não leva mais/], [{ stuck: 700 }, {}, /engasga/],
    [{ stuck: 2500 }, { stuck: 2000 }, /engasga/], [{ loss: 0.05 }, {}, /perde/], [{ rtt: 110 }, {}, /atrasa/]]) assert.match(await why(d, r), text);
});
test('sem motivo para trocar, nem testa', async () => {
  await app.until(connected, 20000);
  await app.ev(`Object.assign(BACK, { wait: 0, watch: 2000, loadAt: 500, load: 800, open: 3000 }); window.tests = 0; window.held = 'Chrome'; holding = () => held;
    const compare = comparePaths; comparePaths = (...a) => { tests++; return compare(...a); }; wentDirect.clear(); 1`);
  await seePath('Radmin');
  await check(); // nunca esteve no direto
  await seePath('rede local');
  await check();
  await seePath('Radmin');
  await app.ev(`${first}.canSwap = false; 1`); // página antiga
  await check();
  await app.ev(`${first}.canSwap = true; held = '-'; 1`); // o Radmin já entrega tudo
  await check();
  await app.ev("held = 'Chrome'; BACK.people = 0; 1"); // gente demais para o PC
  await check();
  await app.ev(`BACK.people = 3; ${state}.swaps = BACK.swaps; 1`); // já trocou o máximo
  await check();
  assert.equal(await app.ev('tests'), 0);
  await app.ev(`${state}.swaps = 0; 1`);
});
test('com o direto pior, fica no Radmin, não mexe na imagem e espera mais', async () => {
  await app.ev(`window.old = ${first}; window.found = null; whyNot = d => { found = d; return 'motivo do teste'; }; 1`);
  await retryNow();
  await check();
  const [same, next, wait, found] = await app.ev(`[${first} === old, !!old.next || !!old.probes, ${state}.wait, found]`);
  assert.deepEqual([same, next, wait], [true, false, 2000]);
  assert.ok(found && found.loss < 0.05 && found.kbps > 1000 && found.rtt < 100, JSON.stringify(found)); // o teste de dados mediu de verdade
  assert.match(await app.ev('diagnosisReport()'), /Voltar do Radmin para o direto:[^]*já voltou 3 vezes[^]*ficou no Radmin: motivo do teste; direto: [\d,]+ Mbps/);
});
test('com o direto melhor, troca e a imagem continua', async () => {
  const viewer = await app.page('http://' + LAN_IP);
  await viewer.until('v.videoWidth > 0');
  await viewer.ev("window.before = pc; window.blank = false; new MutationObserver(() => { if (!$('s').hidden) blank = true; }).observe($('s'), { attributes: true }); 1");
  await app.ev(`whyNot = () => ''; window.old = ${first}; 1`);
  await retryNow();
  await check();
  assert.deepEqual(await app.ev(`[${first} !== old, old.connectionState, ${state}.swaps]`), [true, 'closed', 1]);
  await seePath('rede local');
  await viewer.until("pc !== before && before.connectionState === 'closed' && !next && v.videoWidth > 0");
  const frames = 'v.getVideoPlaybackQuality().totalVideoFrames', start = await viewer.ev(frames);
  await viewer.until(`${frames} > ${start}`);
  assert.equal(await viewer.ev('blank'), false, 'nenhum aviso cobriu a imagem');
  viewer.disconnect();
});
test('caindo sem parar, troca no máximo 3 vezes por transmissão', async () => {
  for (let i = 0; i < 4; i++) {
    await seePath('Radmin');
    await retryNow();
    await check();
    await seePath('rede local');
    await check();
  }
  assert.equal(await app.ev(`${state}.swaps`), 3);
});
test('se a pessoa trocar bem na hora em que o app desistiu, a ligação é refeita', async () => {
  const viewer = await app.page('http://' + LAN_IP);
  await app.ev(`window.old = ${first}; 1`);
  await viewer.ev("tx({ type: 'signal', data: { n: 99999, ready: true } }); 1");
  await app.until(`${first} !== old && ${connected}`, 20000);
  viewer.disconnect();
});
test('nada quebrou no caminho', () => assert.deepEqual([app.reported('broke'), app.errors], [[], []]));
