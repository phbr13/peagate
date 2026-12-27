// Partes que dá para conferir sem abrir o app: link dos avisos, atualização e publicação.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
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
