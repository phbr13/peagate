// O vídeo não depende da conexão de sinais, e ninguém consegue abusar disso.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { joinAs, sleep, until, LAN_IP } = require('./helpers/app');
const { app, viewer, PEER, ROW, ID, button, frames, watching, stillSeeing, signalsOff, signalsOn, openViewer, reopen, begin } = require('./helpers/viewing');

before(() => begin(18900));
after(() => app.close?.());

// entra só pelos sinais, com a senha de retorno que for
async function rawJoin(data, host = LAN_IP) {
  const ws = new WebSocket(`ws://${host}:${app.port}/ws`), got = [];
  ws.on('message', m => got.push(JSON.parse(m))).on('error', () => {});
  await new Promise(resolve => ws.on('open', resolve));
  ws.send(JSON.stringify({ type: 'join', token: app.token, name: 'Teste', ...data }));
  await until(() => got.length, 'uma resposta');
  return { ws, type: got[0].type, back: !!got[0].back, got };
}

// ---- o vídeo continua ----
test('os sinais caem e o vídeo continua, sem aviso; na volta, é a mesma pessoa e a mesma ligação', async () => {
  await viewer.ev("window.blank = false; new MutationObserver(() => { if (!$('s').hidden) blank = true; }).observe($('s'), { attributes: true }); window.firstPc = pc; 1");
  await app.ev(`window.firstId = ${ID}; window.firstPeer = ${PEER}; 1`);
  for (let i = 0; i < 2; i++) { // duas quedas seguidas
    await signalsOff();
    await sleep(8000); // mais que o tempo dado a quem ficou sem vídeo
    await stillSeeing('a imagem continuar sem sinais');
    assert.deepEqual(await app.ev(`[rows.size, ${ID} === firstId, ${PEER} === firstPeer]`), [1, true, true]);
    await signalsOn();
    await app.until(`${ROW}.silent === false`, 15000);
    await stillSeeing('a imagem continuar depois da volta');
  }
  assert.deepEqual(await viewer.ev('[blank, pc === firstPc]'), [false, true]);
});
test('o relatório de quem assiste vai pelo canal direto, não pelos sinais', async () => {
  await viewer.ev('window.sent = []; { const send = WebSocket.prototype.send; WebSocket.prototype.send = function (t) { sent.push(t); return send.call(this, t); }; } 1');
  await app.ev(`${PEER}.seen = null; window.arrived = 0; { const own = noteSeen; noteSeen = (...a) => { arrived++; return own(...a); }; } 1`);
  await app.until('arrived >= 2', 15000);
  assert.equal(await viewer.ev("sent.some(t => t.includes('seen'))"), false);
});
test('se o outro lado some sem fechar a conexão, a página percebe e volta', async () => {
  await viewer.ev('window.mute = ws; ws.onmessage = () => {}; 1');
  await viewer.until('ws !== mute && ws.readyState === 1', 35000);
  await watching();
});
test('mudança que refaz a ligação espera os sinais, sem apagar a imagem', async () => {
  await signalsOff();
  await app.ev(`window.firstPeer = ${PEER}; $('qCodec').value = 'VP8'; qualityChanged(['qCodec']); 1`);
  await stillSeeing('a imagem continuar');
  assert.equal(await app.ev(`${PEER} === firstPeer`), true);
  await signalsOn();
  await app.until(`${PEER} !== firstPeer && ${PEER}.connectionState === 'connected'`, 20000);
  await watching();
  await app.ev("$('qCodec').value = 'H264'; qualityChanged(['qCodec']); 1");
  await sleep(1000);
  await watching();
});

// ---- alguém mal-intencionado ----
test('a página que ignora o corte também fica sem imagem', async () => {
  await signalsOff();
  await viewer.ev('onEnd = () => {}; drop = () => {}; window.kept = pc; 1');
  await app.ev(button('Tirar'));
  await app.until('rows.size === 0 && peers.size === 0');
  await sleep(1000);
  const start = await frames();
  await sleep(2000);
  assert.equal(await frames(), start);
  await reopen();
});
test('a senha de retorno não passa por cima das conferências', async () => {
  const ticket = await viewer.ev('ticket');
  assert.match(ticket, /^[0-9a-f]{32}$/);
  const tried = async (data, host) => { const r = await rawJoin(data, host); r.ws.close(); return r; };
  assert.equal((await tried({ ticket: 'f'.repeat(32) })).type, 'already-connected', 'senha inventada');
  for (const bad of [5, {}, [ticket], null, '']) assert.equal((await tried({ ticket: bad })).type, 'already-connected', JSON.stringify(bad));
  assert.equal((await tried({ ticket, token: 'errado' })).type, 'badtoken', 'sem o código do link');
  assert.equal((await tried({ ticket }, '127.0.0.1')).back, false, 'copiada em outro PC');
  await app.until('rows.size === 1');
  await app.ev(button('Tirar'));
  await app.until('rows.size === 0');
  assert.equal((await tried({ ticket })).type, 'kicked', 'senha de quem foi tirado');
  await reopen();
  const second = await viewer.ev('ticket');
  assert.notEqual(second, ticket);
  await app.ev(`${button('Bloquear')}; $('askYes').click()`);
  await app.until('rows.size === 0');
  assert.equal((await tried({ ticket: second })).type, 'banned');
  assert.equal((await tried({})).type, 'banned');
  await app.ev(`command('/unban', { ip: '${LAN_IP}' }).then(() => 1)`);
  await reopen();
});
for (const [name, send] of Object.entries({
  'texto sem sentido': "pc.talk.send('lixo')",
  'um comando inventado': "pc.talk.send(JSON.stringify({ type: 'live', start: true }))",
  'dados que não são texto': 'pc.talk.send(new Uint8Array(10))',
  'um recado enorme': "pc.talk.send(JSON.stringify({ seen: { fps: 1, x: 'a'.repeat(100000) } }))",
  'recados demais': 'for (let i = 0; i < 200; i++) pc.talk.send(JSON.stringify({ seen: { fps: 1 } }))'
})) {
  test(`canal direto, ${name}: a pessoa sai`, async () => {
    await viewer.ev(send + '; 1');
    await app.until('rows.size === 0 && peers.size === 0', 5000);
    assert.equal(await app.ev('!!stream'), true);
    await reopen();
  });
}
test('números estranhos no relatório não passam', async () => {
  await viewer.ev("pc.talk.send(JSON.stringify({ seen: { fps: 'x', delay: -5, decode: { a: 1 }, __proto__: null } })); 1");
  await sleep(300);
  const seen = await app.ev(`${PEER}.seen`);
  if (seen) assert.ok(Object.values(seen).every(n => Number.isFinite(n) && n >= 0));
  assert.equal(await app.ev('rows.size'), 1);
});
test('bloquear vale mesmo se a pessoa saiu e voltou com a pergunta aberta', async () => {
  await app.ev(button('Bloquear'));
  const old = await app.ev(ID);
  await viewer.ev('setTimeout(() => location.reload(), 50); 1');
  await app.until(`rows.size === 1 && ${ID} !== ${old} && ${PEER}?.connectionState === 'connected'`, 20000);
  await app.ev("$('askYes').click()");
  await app.until("rows.size === 0 && peers.size === 0 && !$('bannedBox').hidden", 5000);
  assert.equal((await rawJoin({})).type, 'banned');
  await app.ev(`command('/unban', { ip: '${LAN_IP}' }).then(() => 1)`);
  await reopen();
});
test('se o pedido de bloquear falha, o vídeo não volta sozinho e a pessoa fica sabendo', async () => {
  await app.ev(`window.realFetch = fetch; fetch = (url, o) => String(url).includes('/ban') && o ? Promise.resolve(new Response('', { status: 500 })) : realFetch(url, o);
    window.cutPeer = ${PEER}; $('toast').innerHTML = ''; ban('${LAN_IP}', 'Fulano'); 1`);
  await app.until("cutPeer.connectionState === 'closed' && $('toast').textContent.includes(TROUBLE)");
  await app.ev('startPeers(); 1');
  await sleep(500);
  assert.equal(await app.ev('peers.size'), 0);
  await app.ev('fetch = realFetch; 1');
  await reopen();
});
test('cortar fecha também a ligação que estava sendo preparada e as de teste', async () => {
  await app.ev(`window.all = [${PEER}]; { const P = RTCPeerConnection; RTCPeerConnection = function (...a) { const p = new P(...a); all.push(p); return p; }; window.RealPC = P; }
    startPeer(${ID}, ${PEER}); comparePaths(${ID}, ${PEER}).catch(() => {}); 1`);
  await sleep(2300); // o teste de caminhos abre as ligações depois de 2 s
  assert.ok(await app.ev('all.length') > 3);
  await app.ev(button('Tirar'));
  await sleep(300);
  assert.equal(await app.ev("all.every(p => p.connectionState === 'closed')"), true);
  await app.ev('RTCPeerConnection = RealPC; 1');
  await reopen();
});
test('sem sinais, mudar para "Só o Radmin" não deixa ninguém no caminho antigo', async () => {
  await signalsOff();
  await app.ev(`window.cutPeer = ${PEER}; $('qRoute').value = 'radmin'; qualityChanged(['qRoute']); 1`);
  assert.equal(await app.ev('cutPeer.connectionState'), 'closed');
  await app.until('rows.size === 0');
  await app.ev("$('qRoute').value = 'auto'; qualityChanged(['qRoute']); 1");
  await signalsOn();
  await watching();
});
test('na volta, o ajuste que ficou esperando vale, mesmo que a página diga que já trocou de caminho', async () => {
  await signalsOff();
  await app.ev(`window.firstPeer = ${PEER}; firstPeer.next = new RTCPeerConnection(); firstPeer.next.offerId = 77777; qualityChanged(['qAudio']); 1`);
  await viewer.ev('pc.offerId = 77777; 1'); // quem escolhe este número é a página
  await signalsOn();
  await app.until(`firstPeer.connectionState === 'closed' && firstPeer.next === null && ${PEER} && ${PEER}.offerId !== 77777`, 15000);
  await watching();
  await reopen();
});
test('caminhos do Radmin mandados sem parar não enchem a memória', async () => {
  const used = await app.ev(`(async () => { const pc = new EventTarget(); pc.iceConnectionState = 'checking'; chooseRoute(pc); let n = 0;
    for (let i = 0; i < 5000; i++) pc.route.offer({ candidate: 'candidate:1 1 udp 1 26.255.1.1 5000 typ host' }, () => n++);
    pc.iceConnectionState = 'disconnected'; pc.dispatchEvent(new Event('iceconnectionstatechange')); return n; })()`);
  assert.equal(used, 100);
});
test('pedir para refazer a ligação sem parar: a pessoa sai', async () => {
  await viewer.ev("for (let i = 0; i < 30; i++) tx({ type: 'signal', data: { n: 99999, ready: true } }); 1");
  await app.until('rows.size === 0 && peers.size === 0', 5000);
  await reopen();
});
test('quem assiste não consegue mandar vídeo nem abrir outro canal', async () => {
  assert.equal(await app.ev(`${PEER}.getTransceivers().every(t => t.direction === 'sendonly' && t.currentDirection !== 'recvonly' && t.currentDirection !== 'sendrecv')`), true);
  await viewer.ev("window.extra = pc.createDataChannel('comando'); extra.onopen = () => extra.send('iniciar'); 1");
  await app.until('rows.size === 0 && peers.size === 0', 5000);
  await reopen();
});
test('ninguém assiste sem aparecer na lista', async () => {
  await app.ev(`rows.get(${ID}).li.remove(); rows.delete(${ID}); 1`);
  await app.until('peers.size === 0', 3000);
  await app.ev('ws.close()');
  await sleep(1500);
  await watching();
});

// ---- quem saiu não fica na lista ----
test('fechou a página: sai da lista, com ou sem sinais', async () => {
  for (const silent of [false, true]) {
    if (silent) await signalsOff();
    const begin = Date.now();
    viewer.disconnect();
    await app.ev(`closeScreen('${LAN_IP}')`);
    await app.until('rows.size === 0 && peers.size === 0', 3000);
    assert.ok(Date.now() - begin < 3000);
    await openViewer();
  }
});
test('o PC de quem assiste some sem se despedir: sai da lista em alguns segundos', async () => {
  await signalsOff();
  await viewer.ev('pc.close(); 1'); // o vídeo também cai, e nenhum recado chega
  await app.until('rows.size === 0 && peers.size === 0', 20000);
  await reopen();
});
test('recarregou a página sem sinais: entra de novo, sem ficar repetido', async () => {
  await signalsOff();
  const old = await app.ev(ID);
  await viewer.ev("addEventListener('pagehide', e => e.stopImmediatePropagation(), true); setTimeout(() => location.reload(), 50); 1");
  await sleep(1000);
  await watching();
  assert.deepEqual(await app.ev(`[rows.size, ${ID} !== ${old}]`), [1, true]);
});
test('a conexão da janela cai com alguém sem sinais: ninguém fica vendo escondido', async () => {
  await signalsOff();
  await app.ev(`window.cutPeer = ${PEER}; ws.close(); 1`);
  await app.until("ws.readyState === 1 && cutPeer.connectionState === 'closed' && rows.size === 0");
  await signalsOn();
  await watching();
});
test('página antiga, de antes da atualização, continua funcionando', async () => {
  viewer.disconnect();
  await app.ev(`closeScreen('${LAN_IP}')`);
  await app.until('rows.size === 0');
  const old = await joinAs(app);
  const offer = await until(() => old.got.find(m => m.data?.sdp), 'chegar a oferta');
  old.send({ type: 'signal', data: { n: offer.data.n, seen: { fps: 30 } } });
  await app.until(`${PEER}.seen && ${PEER}.seen.fps === 30`);
  old.leave();
  await app.until('rows.size === 0');
  await openViewer();
});
test('nada quebrou no caminho', () => assert.deepEqual([app.reported('broke'), app.errors], [[], []]));
