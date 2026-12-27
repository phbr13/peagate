// Roda antes de publicar (npm run release). O instalador sai desta pasta, mas a marca da versão
// no GitHub vai sobre a main de lá: os dois precisam ser o mesmo código.
const { execFileSync } = require('child_process');
const { version } = require('../package.json');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function stop(text) {
  console.error('\nNada foi publicado. ' + text + '\n');
  process.exit(1);
}
const parts = v => v.split('.').map(Number);
const newer = (a, b) => {
  const x = parts(a), y = parts(b), i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};

if (git('branch', '--show-current') !== 'main') stop('Você não está na main. Faça o merge e volte para ela: git switch main');
if (git('status', '--porcelain')) stop('Há mudanças sem commit. Veja quais são: git status');

let tags;
try {
  git('fetch', 'origin', 'main');
  tags = git('ls-remote', '--tags', 'origin');
} catch { stop('Não consegui falar com o GitHub. Confira a internet e tente de novo.'); }
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) stop('A sua main está diferente da do GitHub. Rode git pull e, se ainda houver algo seu para enviar, git push.');

const published = [...tags.matchAll(/refs\/tags\/v(\d+\.\d+\.\d+)$/gm)].map(m => m[1]);
const last = published.reduce((a, b) => (newer(b, a) ? b : a), '0.0.0');
if (!newer(version, last)) stop(`O número desta versão é ${version}, e a ${last} já foi publicada. Use um número maior, senão ninguém é avisado.`);

console.log(`Tudo certo para publicar a versão ${version}.`);
