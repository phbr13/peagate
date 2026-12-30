// A janela do app: avisos, predefinições, amigos no ar, relatório e telas pequenas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { openApp, until, sleep, LAN_IP } = require('./helpers/app');

const report = path.join(os.tmpdir(), `peagate-teste-${process.pid}.txt`);
let app;
before(async () => {
  const friends = { '26.255.0.1': { nickname: 'Pessoa Azul', mutual: true }, '26.255.0.2': { nickname: '' }, '26.255.0.3': { nickname: 'Um nome bem comprido de amigo só', mutual: true } };
  app = await openApp({ port: 18500, friends, env: { TEST_DOWNLOAD: report } });
  await app.cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  await app.ev("window.played = []; play = name => { played.push(name); }; prefs.notifyJoin = true; startPeer = async () => {}; 1");
});
after(async () => { await app?.close(); fs.rmSync(report, { force: true }); });

const fromServer = m => `ws.onmessage({ data: ${JSON.stringify(JSON.stringify(m))} });`;
const toasts = "[...document.querySelectorAll('.toast')].map(t => t.textContent).join('|')";

test('predefinições e ajustes finos combinam', async () => {
  await app.ev("$('preset').value = 'jogos'; $('preset').onchange()");
  assert.equal(await app.ev("$('qFps').value + ' ' + $('qBitrate').value"), '60 20000');
  await app.ev("$('qFps').value = '30'; $('qFps').onchange()");
  assert.equal(await app.ev("$('preset').value"), 'custom');
  await app.ev("$('qReset').click()");
  assert.equal(await app.ev("$('preset').value"), 'filmes');
});
test('avisa quem entra e quem sai, mas não quando a conexão só pisca', async () => {
  await app.ev(fromServer({ type: 'viewer-join', id: 1, name: 'Pessoa Azul', ip: '26.255.0.1', self: false }));
  assert.match(await app.ev(toasts), /Pessoa Azul entrou/);
  assert.equal(await app.ev('played.join()'), 'join');
  await app.ev('played.length = 0; ' + fromServer({ type: 'viewer-left', id: 1 }));
  await sleep(600);
  await app.ev(fromServer({ type: 'viewer-join', id: 2, name: 'Pessoa Azul', ip: '26.255.0.1', self: false }));
  await sleep(2600);
  assert.equal(await app.ev('played.length'), 0);
  await app.ev(fromServer({ type: 'viewer-left', id: 2 }));
  await app.until(`played.includes('leave') && ${toasts}.includes('Pessoa Azul saiu')`);
});
test('no máximo três avisos na tela, e eles somem', async () => {
  await app.ev("for (let i = 0; i < 6; i++) toast('aviso ' + i); 1");
  assert.equal(await app.ev("document.querySelectorAll('.toast').length"), 3);
  await app.until("document.querySelectorAll('.toast').length === 0");
});
test('você mesmo não pode se bloquear; os outros, sim', async () => {
  const buttons = id => app.ev(`rows.get(${id}).li.querySelectorAll('button').length`);
  await app.ev("addRow({ id: 3, ip: '127.0.0.1', name: 'Você', self: true }); addRow({ id: 4, ip: '26.9.9.9', name: 'Você', self: false })");
  assert.deepEqual([await buttons(3), await buttons(4)], [1, 2]);
  await app.ev('removeViewer(3); removeViewer(4)');
});
test('amigo no ar vai para o topo, e quem saiu antes do clique não dá erro', async () => {
  await app.ev("window.online = [{ ip: '26.255.0.3', name: 'x', link: 'http://26.255.0.3:8080/?t=1' }]; { const own = fetch; window.fetch = (u, o) => (u === '/online' ? Promise.resolve(new Response(JSON.stringify(online))) : own(u, o)); } switchTab('friends')");
  await app.until("$('friendList').firstChild.dataset.ip === '26.255.0.3' && !$('friendsLive').hidden");
  await app.ev("onlineByIp = {}; document.querySelector('.watch').onclick()");
  await app.until(`${toasts}.includes('parou de transmitir')`);
  await app.ev('online = []');
});
test('a lista de telas marca a atual', async () => {
  await app.ev("switchTab('share'); $('pickSource').click()");
  await app.until("document.querySelectorAll('.src.on').length === 1");
  await app.ev("$('picker').close()");
});
test('nada vaza para os lados em janelas pequenas, nos cinco visuais', async () => {
  const themes = await app.ev("[...document.querySelectorAll('[name=theme]')].map(r => r.value)");
  assert.equal(themes.length, 5);
  for (const width of [720, 960]) {
    await app.cmd('Emulation.setDeviceMetricsOverride', { width, height: 560, deviceScaleFactor: 1, mobile: false });
    for (const theme of themes) for (const tab of ['share', 'friends', 'settings', 'guide']) {
      const extra = await app.ev(`document.documentElement.dataset.theme = '${theme}'; switchTab('${tab}'); { const c = document.querySelector('.content'); c.scrollWidth - c.clientWidth; }`);
      assert.ok(extra <= 0, `${theme} ${tab} ${width}: ${extra}px`);
    }
  }
  await app.cmd('Emulation.clearDeviceMetricsOverride');
});

test('o botão de transmitir aparece inteiro na menor janela', async () => {
  await app.ev("switchTab('share')");
  for (const [width, height] of [[704, 500], [900, 500], [1160, 500]]) {
    await app.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const preset of await app.ev("[...$('preset').options].map(o => o.value).filter(v => v !== 'custom')")) {
      const bottom = await app.ev(`$('preset').value = '${preset}'; $('preset').onchange(); $('start').getBoundingClientRect().bottom`);
      assert.ok(bottom <= height, `${width}x${height} ${preset}: ${bottom}`);
    }
  }
  await app.cmd('Emulation.clearDeviceMetricsOverride');
});

test('o aviso de versão nova não esconde o fim da página', async () => {
  await app.cmd('Emulation.setDeviceMetricsOverride', { width: 704, height: 500, deviceScaleFactor: 1, mobile: false });
  await app.ev("clearTimeout(upTimer); showUpdate({ state: 'available', version: '9.0.0', current: '0.0.1', percent: 0, error: '' }); content.scrollTop = 1e6");
  const [end, notice] = await app.ev("[$('listEmpty').getBoundingClientRect().bottom, $('update').getBoundingClientRect().top]");
  assert.ok(end <= notice, `${end} > ${notice}`);
  await app.ev("showUpdate({ state: 'idle', current: '0.0.1', percent: 0, error: '' })");
  await app.cmd('Emulation.clearDeviceMetricsOverride');
});

// ---- quando algo falha ----
const cover = "document.querySelector('.cover')";
test('amigo que não responde: explica, e o botão tenta de novo', async () => {
  const port = 18590, link = `http://${LAN_IP}:${port}/?t=1`;
  await app.ev(`openScreen('26.255.0.1', '${link}')`);
  await app.until(`!${cover}.hidden && ${cover}.textContent.includes('Pessoa Azul não respondeu')`, 15000);
  const friend = http.createServer((_, res) => res.end('<title>x</title>'));
  await new Promise(r => friend.listen(port, LAN_IP, r));
  try {
    await app.ev(`${cover}.querySelector('button').click()`);
    await app.until(`${cover}.hidden`);
  } finally { friend.close(); friend.closeAllConnections(); }
  await app.ev("closeScreen('26.255.0.1')");
});
test('amigo que aceita a ligação e não diz nada também não deixa a tela preta', async () => {
  const mute = net.createServer(() => {});
  await new Promise(r => mute.listen(18591, LAN_IP, r));
  try {
    await app.ev(`openScreen('26.255.0.1', 'http://${LAN_IP}:18591/')`);
    assert.match(await app.ev(`${cover}.textContent`), /Conectando a Pessoa Azul/);
    await app.until(`${cover}.textContent.includes('não respondeu')`, 15000);
    await app.ev("closeScreen('26.255.0.1')");
  } finally { mute.close(); }
});
test('comando que não chega ao programa avisa e não finge que deu certo', async () => {
  const told = "document.querySelector('#toast').textContent.includes(TROUBLE)";
  const clear = "$('toast').replaceChildren()";
  await app.ev("window.realFetch = window.fetch; window.fetch = (u, o) => (o && o.method === 'POST' ? Promise.reject(new TypeError('x')) : realFetch(u, o)); 1");
  try {
    const before = await app.ev("$('sourceName').textContent");
    await app.ev(`${clear}; chooseSource({ id: 'x', name: 'Outra' })`);
    assert.deepEqual(await app.ev(`[${told}, $('sourceName').textContent]`), [true, before]);
    await app.ev(`${clear}; $('wlOnly').click()`);
    await app.until(`${told} && $('wlAll').checked`);
    await app.ev(`${clear}; $('newFriendIp').value = '26.255.0.8'; $('addFriend').click()`);
    await app.until(told);
    assert.equal(await app.ev("$('newFriendIp').value"), '26.255.0.8');
  } finally { await app.ev(`window.fetch = realFetch; $('newFriendIp').value = ''; ${clear}`); }
});
test('os erros aparecem em frases simples, com o detalhe ao parar o mouse', async () => {
  await app.ev("switchTab('share'); window.realCapture = capture; capture = async () => { throw new DOMException('Could not start video source', 'NotReadableError'); }; startStream()");
  await app.until('!starting');
  assert.deepEqual(await app.ev("[$('status').textContent === NO_CAPTURE, $('status').title]"), [true, 'NotReadableError: Could not start video source']);
  await app.ev('capture = realCapture; say(IDLE)');
  assert.equal(await app.ev("$('status').title"), '');
});

// ---- relatório do modo desenvolvedor ----
test('o relatório aponta a causa certa das travadas', async () => {
  // 20 medidas boas, com o que cada caso muda
  await app.ev(`window.samples = change => Array.from({ length: 20 }, (_, i) => {
    const c = change(i) || {};
    return { at: i * 2, conn: 1, want: 20, mbps: 19, target: 19, source: 60, fps: 58, height: 1080, encode: 8, limit: 'none', rtt: 20, loss: 0, again: 0, path: 'Radmin', codec: 'H264', encoder: 'x', ...c,
      seen: c.seen === null ? null : { fps: 57, freezes: 0, frozen: 0, dropped: 0, decode: 2, delay: 40, hidden: 0, ...c.seen } };
  }); 1`);
  const analyse = change => app.ev(`analyse({ list: samples(${change}) })`);
  const FROZE = 'seen: { freezes: 1, frozen: .5 }';
  const CAUSES = [
    ['tudo bem', 'i => 0', null],
    ['perda logo antes', 'i => i === 8 ? { loss: .1 } : i === 10 ? { seen: { freezes: 2, frozen: .9, dropped: 16 } } : 0', 'net'],
    ['atraso', `i => i > 9 && i < 13 ? { rtt: 400, ${FROZE} } : 0`, 'net'],
    ['poucos quadros de quem transmite', `i => i > 9 ? { fps: 25, ${FROZE} } : 0`, 'sender'],
    ['processador de quem transmite', `i => i > 9 ? { limit: 'cpu', ${FROZE} } : 0`, 'sender'],
    ['PC de quem assiste', 'i => i > 9 ? { seen: { freezes: 1, frozen: .5, decode: 30, fps: 30 } } : 0', 'viewer'],
    ['aparelho atrasado', 'i => i > 9 ? { behind: true, seen: { freezes: 1, frozen: .5, decode: 16, fps: 40 } } : 0', 'viewer'],
    ['sem pista, não inventa', `i => i > 9 ? { ${FROZE} } : 0`, 'unknown']
  ];
  for (const [name, change, cause] of CAUSES) assert.equal((await analyse(change)).cause, cause, name);
  assert.equal((await analyse(`i => ({ fps: 1, source: 1, ${FROZE} })`)).freezes, 0, 'tela parada não conta');
  assert.equal((await analyse('i => ({ seen: { freezes: 1, frozen: 1, hidden: 1 } })')).freezes, 0, 'página escondida não conta');
  assert.equal((await analyse('i => ({ seen: null })')).watched, false, 'sem números de quem assiste');
  assert.deepEqual(await app.ev("(() => { const f = {}; noteSeen(f, { fps: '<img>', freezes: -5, frozen: {}, x: 9, decode: '1e999' }); return f.seen; })()"),
    { fps: 0, freezes: 0, frozen: 0, dropped: 0, decode: 0, delay: 0, hidden: 0 });
});
test('o relatório avisa quando o aparelho não acompanhou, mesmo sem congelar', async () => {
  const text = await app.ev("conclusions({ list: samples(i => i > 9 ? { behind: true, level: 1, seen: { fps: 20, decode: 45, delay: 4000 } } : 0) }).join(' ')");
  assert.match(text, /^A imagem não chegou a congelar\. O aparelho de quem assiste não acompanhou em 50% do tempo, e a imagem atrasou até 4,0 s\. .*mais leve só para essa pessoa em 50% do tempo/);
  assert.equal(await app.ev('conclusions({ list: samples(i => 0) }).join()'), 'Sem travamentos.');
});
test('o relatório diz o que segura os Mbps', async () => {
  // room, wall e asked em kbps; ceiling em bps
  const holds = (pc, target, room) => app.ev(`holding(${pc}, ${target}, ${room})`);
  const pc = (wall, asked, room, ceiling = 'ceilingFor(qp().kbps)') => `{ asked: ${asked}, room: ${room}, speed: { wall: ${wall}, ceiling: ${ceiling} } }`;
  assert.equal(await holds(pc(0, 'qp().kbps', 90000), 'qp().kbps', 60000), '-', 'nada segura');
  assert.equal(await holds(pc(2000, 2000, 90000), 2000, 60000), 'limite');
  assert.equal(await holds(pc(2000, 2000, 90000), 100, 150), 'Chrome', 'o envio está bem abaixo do limite do app');
  assert.equal(await holds(pc(0, 1400, 1400), 1400, 1000), 'Chrome', 'o pedido já veio da estimativa');
  assert.equal(await holds(pc(0, 1400, 1400, 1000000), 1400, 1000), 'degrau');
  assert.equal(await holds("{ asked: 9000, speed: {}, relief: { level: 2 } }", 5000, 60000), 'alívio');
  assert.equal(await holds('{}', 100, 100), '?');
  const [head, line] = (await app.ev("table([{ ...samples(i => 0)[0], room: 1.26, wall: 0, floor: NaN, holds: 'Chrome' }])")).split('\r\n');
  assert.match(head, /estimativa +limite-app +piso +segura +alívio$/);
  assert.match(line, / 1,3 +- +- +Chrome +-$/);
});
test('o arquivo do relatório não leva nomes nem IPs', async () => {
  await app.ev(`diagStart = Date.now();
    diagnosis.set('26.1.2.3', { label: 'Pessoa 1', name: 'Pessoa Azul', list: samples(i => 0) });
    diagnosis.set('26.1.2.4', { label: 'Pessoa 2', name: 'Pessoa Verde', list: samples(i => ({ limit: 'bandwidth', target: 7 })) });
    showDiagnosis(); $('diagSave').disabled = false; $('diagSave').click()`);
  const text = await until(() => fs.existsSync(report) && fs.readFileSync(report, 'utf8'), 'salvar o relatório');
  assert.match(text, /Pessoa 2/);
  assert.doesNotMatch(text, /Pessoa Azul|Pessoa Verde|26\.1\./);
  await app.ev('resetDiagnosis(); showDiagnosis()');
  assert.equal(await app.ev("$('diagSave').disabled && !$('diagList').children.length"), true);
});
test('nada quebrou no caminho', () => assert.deepEqual([app.reported('broke'), app.errors], [[], []]));
