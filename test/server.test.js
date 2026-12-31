// O que chega pela rede: porta ocupada, pedidos estranhos e a tela de um amigo mal-intencionado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const WebSocket = require('ws');
const { openApp, joinAs, sleep, until, LAN_IP } = require('./helpers/app');

let app;
before(async () => { app = await openApp({ port: 18100 }); });
after(() => app?.close());

// ---- porta ----
async function openWithBusyPort(host, port) {
  const other = http.createServer((_, res) => res.end('<title>OUTRO</title>'));
  await new Promise((resolve, reject) => other.on('error', reject).listen({ port, host, ipv6Only: host.includes(':') }, resolve));
  let second;
  try {
    second = await openApp({ port });
    assert.equal(second.port, port + 1);
    assert.equal(await second.ev('document.title'), 'Peagate');
  } finally {
    await second?.close();
    other.close();
  }
}
for (const [i, host] of ['127.0.0.1', '::1', '0.0.0.0'].entries()) {
  test(`porta ocupada em ${host}: usa a próxima`, () => openWithBusyPort(host, 18130 + i * 10));
}
test('porta reservada pelo Windows: usa a próxima', async () => {
  const second = await openApp({ port: 18170, env: { TEST_RESERVED_PORT: '18170' } });
  try { assert.equal(second.port, 18171); } finally { await second.close(); }
});
test('sem IPv6 no PC, abre do mesmo jeito', async () => {
  const second = await openApp({ port: 18180, env: { TEST_NO_IPV6: '1' } });
  try { assert.equal(second.port, 18180); } finally { await second.close(); }
});
test('o localhost responde pelos dois endereços', async () => {
  for (const host of ['127.0.0.1', '[::1]']) {
    const me = await (await fetch(`http://${host}:${app.port}/whoami`)).json();
    assert.equal(me.self, true, host);
  }
});

// ---- pedidos estranhos ----
test('pedidos e mensagens malformados não quebram o programa', async () => {
  const raw = net.connect(app.port, '127.0.0.1', () => raw.write('GET // HTTP/1.1\r\nHost: x\r\n\r\n'));
  raw.on('error', () => {});
  const open = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
    return ws.on('error', () => {});
  };
  const text = await open(), frame = await open();
  text.send('null');
  frame._socket.write(Buffer.from([0xff, 0x01, 0x00])); // quadro inválido
  await sleep(500);
  [raw, frame._socket, text._socket].forEach(s => s.destroy());
  assert.deepEqual(app.reported('broke'), []);
  assert.equal((await fetch(`http://localhost:${app.port}/host-info`)).status, 200);
});
test('nome que não é texto não quebra o programa', async () => {
  for (const name of [{ toString: 1 }, { toString: null, valueOf: null }, ['a'], 5]) {
    const v = await joinAs(app, name);
    await app.until("[...rows.values()].some(r => r.name === 'Visitante')");
    v.leave();
    await app.until('rows.size === 0');
  }
  assert.deepEqual(app.reported('broke'), []);
});
test('de fora, só as páginas de quem assiste', async () => {
  const status = path => fetch(`http://${LAN_IP}:${app.port}${path}`).then(r => r.status);
  assert.equal(await status('/'), 200);
  const block = await fetch(`http://${LAN_IP}:${app.port}/ban`, { method: 'POST', body: JSON.stringify({ ip: '26.255.9.9' }) });
  assert.equal(block.status, 404);
  assert.deepEqual(await app.ev("fetch('/banned').then(r => r.json())"), []);
  for (const path of ['/host.html', '/friends', '/host-info', '/js/base.js', '/package.json', '/..%2fpackage.json']) assert.equal(await status(path), 404, path);
});
test('sem o código certo do link, não entra', async () => {
  const v = await joinAs({ ...app, token: 'errado' });
  await sleep(500);
  assert.equal(v.got.some(m => m.type === 'joined'), false);
  assert.equal(await app.ev('rows.size'), 0);
  v.leave();
});
test('quem se chama "Você" pela rede não se passa por este PC', async () => {
  const v = await joinAs(app, 'Você');
  await app.until('rows.size === 1');
  assert.equal(await app.ev("[...rows.values()].map(r => r.name + ' ' + r.self).join()"), 'Você false');
  v.leave();
  await app.until('rows.size === 0');
});
test('resposta estranha de quem assiste não vira erro na tela', async () => {
  await app.ev('startStream()');
  await app.until('!!stream && !starting');
  const v = await joinAs(app);
  const offer = await until(() => v.got.find(m => m.data?.sdp), 'chegar a oferta de vídeo');
  await app.ev("say('limpo')");
  for (const data of [{ ice: { candidate: 5 } }, { ice: { candidate: 'x', sdpMid: { toString: 1 }, sdpMLineIndex: { valueOf: 1 } } }, { sdp: { type: 'answer' } }, { sdp: { type: 'answer', sdp: 'v=0' } }]) {
    v.send({ type: 'signal', data: { n: offer.data.n, ...data } });
    await sleep(300);
    assert.equal(await app.ev("$('status').textContent"), 'limpo', JSON.stringify(data));
  }
  v.leave();
  await app.until('rows.size === 0');
});

// ---- a conexão da janela com o programa ----
test('uma segunda janela não toma o lugar da primeira', async () => {
  const origin = `http://localhost:${app.port}`;
  const second = new WebSocket(`ws://localhost:${app.port}/ws?role=host`, { origin });
  second.on('error', () => {});
  await new Promise(r => second.on('close', r));
  const v = await joinAs(app);
  await app.until('rows.size === 1');
  v.leave();
  await app.until('rows.size === 0');
});
test('se a conexão cair, volta sozinha com quem está assistindo', async () => {
  const v = await joinAs(app);
  await app.until('rows.size === 1');
  await app.ev('ws.close()');
  await app.until('ws.readyState === 1 && rows.size === 1');
  v.leave();
  await app.ev('stopStream()');
});

// ---- a tela de um amigo ----
test('quem entra pelo link não digita o nome toda vez', async () => {
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  const page = await app.page('http://' + LAN_IP);
  await page.until("!$('join').hidden");
  assert.equal(await page.ev("$('nome').value"), '');
  await page.ev("$('nome').value = 'Pessoa Azul'; $('jform').requestSubmit()");
  await app.until("rows.size === 1 && [...rows.values()][0].name === 'Pessoa Azul'");
  await page.ev('setTimeout(() => location.reload(), 50)');
  await page.until("!$('join').hidden && $('nome').value === 'Pessoa Azul'");
  await app.ev(`closeScreen('${LAN_IP}')`);
  await app.until('rows.size === 0');
});
test('a página de um amigo não abre sites, não baixa e não abre o app dentro dela', async () => {
  const home = `http://localhost:${app.port}/host.html`;
  const PAGES = {
    '/': "<script>for (let i = 0; i < 3; i++) window.open('https://example.com/' + i); setTimeout(() => { location = '/file'; }, 500);</script>",
    '/navigate': `<script>location = '${home}'</script>`,
    '/inside': `<iframe src="${home}"></iframe>`
  };
  const opened = [];
  const bad = http.createServer((req, res) => {
    opened.push(req.url);
    if (req.url === '/file') { res.setHeader('Content-Disposition', 'attachment; filename=x.txt'); return res.end('x'); }
    res.setHeader('Content-Type', 'text/html');
    res.end(PAGES[req.url]);
  });
  await new Promise(r => bad.listen(0, LAN_IP, r));
  for (const [i, path] of Object.keys(PAGES).entries()) {
    // o amigo de mentira assiste pelo próprio app, então a contagem de janelas diz se abriu outra
    await app.ev(`openScreen('26.9.9.${i + 1}', 'http://${LAN_IP}:${bad.address().port}${path}')`);
  }
  await until(() => Object.keys(PAGES).every(p => opened.includes(p)) && opened.includes('/file'), 'as páginas abrirem');
  await sleep(2000);
  bad.close();
  bad.closeAllConnections();
  assert.deepEqual([app.reported('opened'), app.reported('downloaded')], [[], []]);
  const frames = await app.cmd('Page.getFrameTree');
  const all = f => [f.frame, ...(f.childFrames || []).flatMap(all)];
  const copies = all(frames.frameTree).slice(1).filter(f => f.url === home && !f.unreachableUrl);
  assert.deepEqual(copies, []);
});
test('links do app abrem no navegador só quando são sites', async () => {
  await app.ev("window.open('peagate-teste:abc'); window.open('https://example.com/'); 1");
  await until(() => app.reported('opened').length, 'abrir o site');
  assert.deepEqual(app.reported('opened'), ['https://example.com/']);
});
