// Partes que dá para conferir sem abrir o app: link dos avisos, atualização e publicação.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, tempDir, removeDir, writeJson } = require('./helpers/app');

// pega uma função pelo nome no arquivo, porque só o programa a usa
function pull(file, name, ...globals) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
  const [code] = source.match(new RegExp(`^function ${name}\\([\\s\\S]*?\\n}`, 'm'));
  return (...values) => new Function(...globals, `${code}; return ${name};`)(...values);
}

test('o link de um amigo só vale se apontar para o próprio amigo', () => {
  const isFrom = pull('src/discovery.js', 'isFrom')(), ip = '26.1.2.3';
  assert.equal(isFrom('http://26.1.2.3:8080/?t=ab', ip), true);
  for (const link of ['http://26.1.2.3:80@outro.com/', 'http://26.1.2.3:80:x@26.1.2.3/', 'http://26.1.2.4:1/', 'https://26.1.2.3/', 'javascript:1', '']) {
    assert.equal(isFrom(link, ip), false, link);
  }
});
test('falha na atualização explica o que houve e deixa tentar de novo', () => {
  const after = status => { pull('src/updater.js', 'fail', 'status', 'console')(status, { error() {} })(new Error('x')); return status; };
  assert.equal(after({ state: 'checking', version: '9.0.0' }).state, 'available');
  assert.match(after({ state: 'downloading', version: '9.0.0' }).error, /Não foi possível baixar/);
  assert.match(after({ state: 'checking', version: '' }).error, /Não foi possível verificar/);
});

test('a janela volta ao lugar, mas nunca fora dos monitores', () => {
  const { fit } = require('../src/window');
  const one = [{ x: 0, y: 0, width: 1920, height: 1040 }], two = [...one, { x: 1920, y: 0, width: 1280, height: 984 }];
  const place = { x: 2000, y: 50, width: 1000, height: 700 };
  assert.deepEqual(fit(place, two), place);
  assert.deepEqual(fit(place, one), { width: 1000, height: 700 }, 'o segundo monitor foi desligado');
  assert.deepEqual(fit({ x: 0, y: 0, width: 3000, height: 2000 }, one), { x: 0, y: 0, width: 1920, height: 1040 }, 'o monitor ficou menor');
  assert.deepEqual(fit({ x: 100, y: -500, width: 800, height: 600 }, one), { width: 800, height: 600 }, 'sem a barra de título à vista');
  for (const bad of [undefined, {}, { x: 1, y: 1, width: 'a', height: null }]) assert.deepEqual(fit(bad, one), { width: 1180, height: 800 });
});
test('cada monitor tem um nome, e o principal é o mesmo do botão', () => {
  const names = pull('src/sources.js', 'nameMonitors', 'isMain')(s => s.main);
  assert.deepEqual([...names([{ id: 'a' }]).values()], ['Monitor principal']);
  assert.deepEqual([...names([{ id: 'a' }, { id: 'b', main: true }, { id: 'c' }]).values()], ['Monitor 2', 'Monitor principal', 'Monitor 3']);
});
test('foto que veio vazia conta como sem foto', () => {
  const photo = pull('src/sources.js', 'photo')(), of = empty => ({ thumbnail: { isEmpty: () => empty, toDataURL: () => 'data:image/png;base64,' + (empty ? '' : 'x') } });
  assert.deepEqual([photo(of(true)), photo(of(false))], [undefined, 'data:image/png;base64,x']);
});

test('a conferência antes de publicar barra o que daria errado', async t => {
  const dir = tempDir(), mine = path.join(dir, 'meu'), origin = path.join(dir, 'github'), friend = path.join(dir, 'colaborador');
  t.after(() => removeDir(dir));
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const setVersion = version => writeJson(mine, 'package.json', { version });
  const commit = (cwd, message) => { git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', message); };
  const expect = (code, text) => {
    const r = spawnSync(process.execPath, ['build/check-release.js'], { cwd: mine, encoding: 'utf8' });
    assert.equal(r.status, code, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, text);
  };

  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '-q', origin, mine);
  git(mine, 'checkout', '-q', '-B', 'main');
  fs.mkdirSync(path.join(mine, 'build'));
  fs.copyFileSync(path.join(ROOT, 'build', 'check-release.js'), path.join(mine, 'build', 'check-release.js'));
  setVersion('0.9.0');
  commit(mine, 'a');
  git(mine, 'tag', 'v0.9.0');
  git(mine, 'push', '-q', 'origin', 'main', 'v0.9.0');

  await t.test('número repetido', () => expect(1, /0\.9\.0 já foi publicada/));
  await t.test('número menor', () => { setVersion('0.8.9'); commit(mine, 'b'); git(mine, 'push', '-q', 'origin', 'main'); expect(1, /já foi publicada/); });
  await t.test('mudança sem commit', () => { setVersion('0.10.0'); expect(1, /sem commit/); });
  await t.test('commit sem push', () => { commit(mine, 'c'); expect(1, /diferente da do GitHub/); });
  await t.test('tudo certo', () => { git(mine, 'push', '-q', 'origin', 'main'); expect(0, /publicar a versão 0\.10\.0/); });
  await t.test('outra branch', () => { git(mine, 'switch', '-qc', 'outra'); expect(1, /não está na main/); git(mine, 'switch', '-q', 'main'); });
  await t.test('o colaborador enviou algo novo', () => {
    git(dir, 'clone', '-q', origin, friend);
    fs.writeFileSync(path.join(friend, 'x.txt'), 'x');
    commit(friend, 'd');
    git(friend, 'push', '-q', 'origin', 'main');
    expect(1, /diferente da do GitHub/);
  });
  await t.test('sem falar com o GitHub', () => { git(mine, 'remote', 'set-url', 'origin', path.join(dir, 'nada')); expect(1, /Não consegui falar/); });
});

// ---- limite dos Mbps (ui/js/speed.js) ----
// roda as contas de verdade contra uma rede calculada, medindo a cada 0,7 s por 5 minutos.
// capacity: kbps que passam; hiccups: engasgos próprios da conexão, a cada 4 a 6 s
function sendOver({ capacity = Infinity, hiccups = false }) {
  const page = vm.createContext({ performance, setInterval() {}, qp: () => ({ kbps: 20000 }), peers: new Map() });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui/js/speed.js'), 'utf8'), page);
  const { findFloor, findWall } = vm.runInContext('({ findFloor, findWall })', page);
  const s = { floor: 0, seen: [], rtts: [], measured: 0, flow: [], losing: false, best: 0, hold: 0, wall: 0, rates: [], hitAt: -Infinity, patience: 8000, wallNext: 0, wallStep: 0, tried: false, hits: [], own: null };
  let seed = 11, bytes = 0, sent = 0, lost = 0, next = 4000, rate = 6000;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, rates = [];
  for (let t = 700; t < 300000; t += 700) {
    rate = Math.min(rate * 1.15, s.wall || Infinity, 20000);
    const kbps = rate * (0.92 + random() * 0.16), packets = kbps * 0.7 / 8 / 1.2;
    let loss = Math.max(0, 1 - capacity / kbps);
    if (hiccups && t > next) { loss = Math.min(1, loss + 0.15 + random() * 0.15); next = t + 4000 + random() * 2000; }
    bytes += kbps * 87.5; sent += packets; lost += packets * loss;
    findFloor(s, { timestamp: t, bytesSent: bytes, packetsSent: sent }, { roundTripTimeMeasurements: t, roundTripTime: 0.04, packetsLost: lost }, t);
    findWall(s, t);
    rates.push(rate);
  }
  const last = rates.slice(-170); // os dois últimos minutos
  return { mean: last.reduce((a, b) => a + b) / last.length, max: Math.max(...last) };
}
test('engasgos da própria conexão não derrubam a qualidade com o tempo', () => {
  const good = sendOver({ hiccups: true });
  assert.ok(good.mean > 15000, `com folga: ${good.mean}`);
  const weak = sendOver({ hiccups: true, capacity: 5000 });
  assert.ok(weak.mean > 3500 && weak.mean < 5500, `fraca e com engasgos: ${weak.mean}`);
});
test('em internet fraca, o limite continua segurando', () => {
  for (const capacity of [3000, 5000]) {
    const { mean, max } = sendOver({ capacity });
    assert.ok(mean > capacity * 0.8 && mean < capacity && max < capacity * 1.25, `${capacity}: média ${mean}, máximo ${max}`);
  }
});

// ---- aparelho que não acompanha (ui/js/relief.js) ----
// Um aparelho de mentira: cost(minutos) é quantos ms ele leva para abrir um quadro em 1080p.
// O que não dá tempo de mostrar vira atraso, como no celular em que medimos.
async function watchWith({ cost, minutes = 10, network = false, settings = {} }) {
  let now = 0;
  const page = vm.createContext({ performance: { now: () => now }, applyParams: async () => {}, qp: () => ({ fps: 60, res: 1080, kbps: 20000, buffer: 0, ...settings }) });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui/js/relief.js'), 'utf8'), page);
  const { reliefFor, relieve, relieved } = vm.runInContext('({ reliefFor, relieve, relieved })', page);
  const pc = { relief: reliefFor('26.255.0.5') }, levels = [];
  let delay = 30, changes = 0;
  for (; now < minutes * 60000; now += 2000) {
    const sent = relieved(pc.relief.level, 1080), decode = cost(now / 60000) * (sent.height / 1080) ** 2;
    const shown = Math.min(sent.fps, 1000 / decode);
    // o Chrome desiste do que ficou para trás e pula para o ao vivo
    delay = network ? 3000 : shown < sent.fps ? delay + 2000 * (1 - shown / sent.fps) : 30;
    if (delay > 6000) delay = 200;
    const was = pc.relief.level;
    await relieve(pc, { fps: sent.fps, seen: { fps: network ? 15 : shown, decode, delay, hidden: 0 } }, 1080);
    if (pc.relief.level !== was) changes++;
    levels.push(pc.relief.level);
  }
  return { levels, changes, last: levels[levels.length - 1] };
}
test('aparelho que cansa é aliviado em segundos e não fica no sobe e desce', async () => {
  const { levels, changes, last } = await watchWith({ cost: min => (min < 1 ? 9 : 45), minutes: 20 });
  assert.deepEqual([...new Set(levels.slice(0, 30))], [0], 'enquanto acompanha, nada muda');
  const full = levels.slice(30).filter(l => !l).length * 2;
  assert.equal(levels[30 + 4], 1, `alivia em até 8 s: ${levels.slice(30, 40)}`);
  assert.ok(last >= 1 && changes <= 7 && full <= 24, `${changes} mudanças e ${full} s sem alívio, em 19 minutos cansado`);
});
test('aparelho bom, internet ruim ou descanso: a imagem inteira', async () => {
  assert.equal((await watchWith({ cost: () => 9 })).changes, 0, 'aparelho bom');
  assert.equal((await watchWith({ cost: () => 4, network: true })).changes, 0, 'o atraso é da internet');
  assert.equal((await watchWith({ cost: min => (min < 3 ? 45 : 6) })).last, 0, 'o aparelho descansou');
});
test('o alívio não passa do que foi escolhido nem repete níveis iguais', async () => {
  const { levels } = await watchWith({ cost: () => 200, settings: { fps: 30, res: 720, kbps: 3000 } });
  assert.deepEqual([...new Set(levels)], [0], 'já estava no mais leve');
  const lean = await watchWith({ cost: () => 200, settings: { fps: 30, res: 720, kbps: 10000 } });
  assert.ok(!lean.levels.includes(1) && lean.levels.includes(2), 'já estava igual ao primeiro nível: vai direto ao segundo');
});
