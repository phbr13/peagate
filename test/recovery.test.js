// O que acontece quando algo falha no meio: Radmin, janela, som e recarregamento.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, joinAs, sleep, until } = require('./helpers/app');

const status = "$('status').textContent";
const goLive = async app => { await app.ev('startStream()'); await app.until('!!stream && !starting'); };
// o app confere o Radmin por /host-info a cada 3 s
const breakRadmin = "window.missing = 0; { const own = fetch; window.fetch = (u, o) => (u === '/host-info' && missing-- > 0 ? Promise.reject(new Error('caiu')) : own(u, o)); } 1";

test('uma piscada do Radmin não faz nada; desligado, avisa e continua no ar', async () => {
  const app = await openApp({ port: 18300 });
  try {
    await app.ev(breakRadmin);
    await goLive(app);
    const before = await app.ev(status);
    await app.ev('missing = 1');
    await app.until('missing === 0', 5000);
    await sleep(200);
    assert.equal(await app.ev(`!!stream && $('gate').hidden && ${status}`), before);
    await app.ev('missing = 1000');
    await app.until(`${status} === LOST`, 20000);
    assert.equal(await app.ev("!!stream && $('gate').hidden"), true);
    await app.ev('missing = 0');
    await app.until(`${status} === ${JSON.stringify(before)}`);
    await app.ev('missing = 1000');
    await app.until(`${status} === LOST`, 20000);
    await app.ev('stopStream()');
    assert.equal(await app.ev("$('gate').hidden"), false);
    await app.ev("switchTab('guide')"); // o Guia ensina a instalar o Radmin, então fica aberto
    assert.equal(await app.ev("$('gate').hidden"), true);
  } finally { await app.close(); }
});
test('recarregar a janela encerra a captura e mantém quem entrou no meio', async () => {
  const app = await openApp({ port: 18310 });
  try {
    await goLive(app);
    assert.equal(app.children('videocap.exe').length, 1);
    await app.cmd('Page.reload');
    const viewer = await until(async () => {
      const v = await joinAs(app).catch(() => null);
      if (!v) return null;
      await sleep(300);
      if (v.got.some(m => m.type === 'joined')) return v;
      v.leave();
      return null;
    }, 'alguém entrar durante o recarregamento');
    await app.until('ws.readyState === 1 && rows.size === 1');
    viewer.leave();
    await until(() => app.children('videocap.exe').length === 0, 'a captura fechar');
  } finally { await app.close(); }
});
test('a janela travou: abre de novo, explica e transmite outra vez', async () => {
  const app = await openApp({ port: 18320 });
  try {
    await goLive(app);
    app.cmd('Page.crash');
    await sleep(1000);
    app.disconnect();
    await app.attach();
    assert.match(await app.ev(status), /teve um problema/);
    assert.equal(await app.ev('location.search'), '');
    await goLive(app);
  } finally { await app.close(); }
});
test('o som caiu: volta sozinho, e desiste depois de algumas tentativas', async () => {
  const app = await openApp({ port: 18330, sound: true });
  const audiocap = () => app.children('audiocap.exe')[0];
  try {
    await goLive(app);
    let last = await until(audiocap, 'o som ligar');
    const killAndWait = async () => {
      process.kill(last);
      const old = last;
      last = await until(() => { const now = audiocap(); return now !== old && now; }, 'o som voltar');
    };
    for (let i = 0; i < 3; i++) await killAndWait();
    process.kill(last);
    await app.until(`${status}.includes('o som não funcionou')`);
    assert.equal(audiocap(), undefined);
    // parar logo depois de uma queda não pode ligar o som de novo
    await app.ev('stopStream()');
    await goLive(app);
    process.kill(await until(audiocap, 'o som ligar'));
    await app.ev('stopStream()');
    await sleep(2000);
    assert.equal(audiocap(), undefined);
  } finally { await app.close(); }
});
