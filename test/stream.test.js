// Transmitir e assistir: o caminho principal, do botão até a imagem no amigo.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, sleep, LAN_IP } = require('./helpers/app');

let app, viewer;
const button = text => `[...document.querySelectorAll('.viewer button')].find(b => b.textContent === '${text}').click()`;
before(async () => { app = await openApp({ port: 18000, sound: true, friends: { [LAN_IP]: { nickname: 'Fulano', mutual: true } } }); });
after(() => app?.close());

test('começa parado e avisa que ninguém vê', async () => {
  assert.equal(await app.ev("$('status').textContent === IDLE && !stream"), true);
});
test('dois cliques em começar abrem uma captura só', async () => {
  await app.ev("window.starts = 0; { const own = captureOwn; captureOwn = fps => { starts++; return own(fps); }; } $('start').click(); $('start').click()");
  await app.until("!!stream && document.body.classList.contains('live')");
  assert.equal(await app.ev('starts'), 1);
  await app.until("$('preview').videoWidth > 0 && !$('preview').hidden");
});
test('o amigo recebe a imagem', async () => {
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  viewer = await app.page('http://' + LAN_IP);
  await viewer.until("v.videoWidth > 0 && $('s').hidden && !$('bar').hidden", 20000);
  assert.equal(await app.ev('rows.size'), 1);
});
test('em Filmes, a imagem e o som esperam 1 segundo; em Jogos, não', async () => {
  await app.ev("$('preset').value = 'filmes'; $('preset').onchange()");
  await viewer.until('pc.reserve === 1000');
  await app.ev("$('preset').value = 'jogos'; $('preset').onchange()");
  await viewer.until('pc.reserve === 0');
  await app.ev("$('preset').value = 'filmes'; $('preset').onchange()");
  await viewer.until('pc.reserve === 1000');
});
test('volume, mudo e janela flutuante', async () => {
  await viewer.until("!$('vol').hidden && !!gain");
  await viewer.ev("$('mute').click()");
  assert.equal(await viewer.ev("JSON.stringify([gain.gain.value, $('pct').textContent, muted])"), '[0,"Mudo",true]');
  await viewer.ev("$('slider').value = 200; $('slider').oninput()");
  assert.equal(await viewer.ev('gain.gain.value'), 2);
  assert.equal(await viewer.ev('document.fullscreenEnabled'), true);
  await viewer.ev('v.requestPictureInPicture().then(() => document.exitPictureInPicture())');
});
test('fora da seção, a prévia para e o lembrete aparece', async () => {
  assert.equal(await app.ev("$('preview').srcObject === null && !$('onair').hidden"), true);
});
test('trocar de formato várias vezes não derruba quem assiste', async () => {
  await app.ev("for (const c of ['VP8', 'VP9', 'H264', 'VP8']) { $('qCodec').value = c; qualityChanged(['qCodec']); } 1");
  await sleep(3000); // as trocas terminam depois do clique
  await viewer.until("pc && pc.connectionState === 'connected' && v.videoWidth > 0", 20000);
  const time = await viewer.ev('v.currentTime');
  await viewer.until(`v.currentTime > ${time}`);
});
test('assistindo, clicar em Assistir não recarrega', async () => {
  await app.ev("window.loads = 0; document.querySelector('.screenframe').addEventListener('load', () => loads++); 1");
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  await sleep(700);
  assert.equal(await app.ev('loads'), 0);
});
// ---- tela cheia: quem assiste nunca fica preso nela ----
const FULL = '!!document.fullscreenElement';
const goFull = async () => {
  await sleep(800); // a janela leva um instante para mudar de tamanho
  await viewer.ev("$('fs').click()");
  await viewer.until(FULL);
  await sleep(800);
  assert.equal(await app.ev(FULL), true);
};
const free = () => Promise.all([viewer.until('!document.fullscreenElement'), app.until('!document.fullscreenElement')]);
test('com o F11, a tela do amigo também sai da tela cheia', async () => {
  await goFull();
  await app.ev("console.log('[test] f11')");
  await free();
});
test('numa queda, a tela cheia continua, com um botão e o F para sair', async () => {
  for (const leave of ["$('leave').click()", "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' }))"]) {
    await goFull();
    await viewer.ev('pc.close(); ws.close()');
    await viewer.until("!$('s').hidden && $('bar').hidden");
    assert.equal(await viewer.ev(`${FULL} && $('leave').getBoundingClientRect().height > 0`), true);
    await viewer.ev(leave);
    await free();
    await viewer.until("$('leave').hidden");
    await viewer.until("v.videoWidth > 0 && !$('bar').hidden", 20000);
  }
});
test('quando a transmissão para, sai da tela cheia sozinho', async () => {
  await goFull();
  await app.ev('stopStream()');
  await free();
  assert.match(await viewer.ev("$('stxt').textContent"), /^A transmissão parou/);
  await app.ev("$('start').click()");
  await viewer.until("v.videoWidth > 0 && !$('bar').hidden", 20000);
});
test('tirado, volta pelo botão Entrar de novo e pelo Assistir', async () => {
  await app.ev("switchTab('share')");
  await app.ev(button('Tirar'));
  await viewer.until("!$('again').hidden && !$('s').hidden");
  await app.until('rows.size === 0'); // o aviso chega à janela um instante depois
  await viewer.ev("$('again').click()");
  await app.until('rows.size === 1');
  await app.ev(button('Tirar'));
  await app.until('rows.size === 0 && [...screenTabs.values()][0].over === true');
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  await app.until('rows.size === 1');
});
test('só convidados: quem não está marcado sai, e volta quando for marcado', async () => {
  await app.ev("switchTab('share'); $('wlOnly').click()");
  await app.until('rows.size === 0');
  await app.until("!!$('wlList').querySelector('input')");
  await app.ev("$('wlList').querySelector('input').click()");
  await app.until('rows.size === 1', 15000);
});
test('bloquear pede confirmação, e o bloqueado não tem botão para voltar', async () => {
  await app.ev(button('Bloquear'));
  await app.until("$('ask').open");
  await app.ev("$('askYes').click()");
  await app.until("rows.size === 0 && !$('bannedBox').hidden");
  viewer = await app.page('http://' + LAN_IP);
  await viewer.until("$('again').hidden && $('stxt').textContent.includes('bloqueado')");
  await app.ev("$('bannedList').querySelector('button').click()");
  await app.until("$('bannedBox').hidden");
});
test('bloquear vale mesmo se a pessoa saiu e voltou com a pergunta aberta', async () => {
  viewer = await app.page('http://' + LAN_IP);
  await viewer.ev('setTimeout(() => location.reload(), 50); 1');
  await app.until("rows.size === 1 && [...peers.values()][0]?.connectionState === 'connected'", 20000);
  const old = await app.ev('[...rows.keys()][0]');
  await app.ev(button('Bloquear'));
  await (await app.page('http://' + LAN_IP)).ev('setTimeout(() => location.reload(), 50); 1');
  await app.until(`rows.size === 1 && [...rows.keys()][0] !== ${old}`, 20000);
  await app.ev("$('askYes').click()");
  await app.until("rows.size === 0 && peers.size === 0 && !$('bannedBox').hidden");
  await sleep(2000);
  assert.equal(await app.ev('rows.size'), 0);
  await app.ev("$('bannedList').querySelector('button').click()");
  await app.until("$('bannedBox').hidden");
});
test('remover um amigo tira ele na hora, mesmo com qualquer pessoa podendo entrar', async () => {
  await app.ev('setWhitelist({ enabled: false }).then(() => 1)');
  viewer = await app.page('http://' + LAN_IP);
  await viewer.ev('location.reload(); 1').catch(() => {});
  const seeing = "rows.size === 1 && [...peers.values()][0]?.connectionState === 'connected'";
  await app.until(seeing, 20000);
  await sleep(2000); // a página já recarregou, e é a de agora que precisa sair
  await app.until(seeing);
  await app.ev(`window.cutPeer = [...peers.values()][0]; changeFriend('remove', { ip: '${LAN_IP}' }); 1`);
  await app.until("cutPeer.connectionState === 'closed' && rows.size === 0", 3000);
  await sleep(2000);
  assert.equal(await app.ev('rows.size'), 0);
});
test('parar volta tudo ao começo', async () => {
  await app.ev("$('start').click()");
  await app.until("!stream && !$('still').hidden && $('status').textContent === IDLE");
});
test('parar enquanto ainda começa', async () => {
  await app.ev('startStream(); new Promise(r => { const t = setInterval(() => { if (stream) { clearInterval(t); stopStream(); r(1); } }, 1); })');
  await app.until("!starting && !stream && !document.body.classList.contains('live') && !actx && $('status').textContent === IDLE");
});
test('se o som falhar ao começar, ainda dá para parar', async () => {
  await app.ev("window.worklet = AudioWorkletNode; AudioWorkletNode = function () { throw new Error('teste'); }; $('audio').checked = true; startStream()");
  await app.until('!!stream && !starting');
  await app.ev("AudioWorkletNode = worklet; $('audio').checked = false; stopStream()");
  assert.equal(await app.ev("!stream && !actx && !document.body.classList.contains('live')"), true);
});
test('nada quebrou no caminho', () => assert.deepEqual([app.reported('broke'), app.errors], [[], []]));
