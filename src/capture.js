// Som do PC, sem o Discord e sem o próprio Peagate. Quem captura é o audiocap.exe,
// que entrega o som cru (PCM 16 bits, 48 kHz, estéreo) pela saída padrão.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// no app instalado o código fica dentro do app.asar, mas um .exe precisa estar fora dele
const EXE = path.join(__dirname, '..', 'audiocap.exe').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const FRAME = 4; // bytes por amostra: 2 canais de 16 bits
const DISCORD_OPENED = 3; // código de saída combinado com o audiocap.cpp

const RETRIES = 3; // vezes que tenta de novo se ele quebrar
const RETRY_WAIT = 1000;
const STABLE = 30000; // funcionou por esse tempo: a contagem recomeça

let proc = null, retry = null;

function stop() {
  clearTimeout(retry);
  if (proc) proc.kill();
  proc = null;
}

// onData recebe o som; onInfo, os textos de estado do audiocap
function start(withDiscord, onData, onInfo, tries = 0) {
  stop();
  if (!fs.existsSync(EXE)) return onInfo('ERR audiocap.exe não encontrado na pasta do Peagate');
  const p = proc = spawn(EXE, ['--app=' + process.pid, ...(withDiscord ? ['--com-discord'] : [])], { windowsHide: true });
  const began = Date.now();
  let rest = Buffer.alloc(0);
  p.stdout.on('data', chunk => {
    if (proc !== p) return;
    const b = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const n = b.length - (b.length % FRAME);
    rest = b.subarray(n);
    if (n) onData(b.subarray(0, n));
  });
  p.stderr.on('data', d => { if (proc === p) onInfo(d.toString()); });
  p.on('error', e => { if (proc === p) onInfo('ERR ' + e.message); });
  p.on('exit', code => {
    if (proc !== p) return; // nós mesmos encerramos
    proc = null;
    if (code === DISCORD_OPENED) return start(withDiscord, onData, onInfo); // recomeça já sem ele
    const used = Date.now() - began > STABLE ? 0 : tries;
    if (used < RETRIES) retry = setTimeout(start, RETRY_WAIT, withDiscord, onData, onInfo, used + 1);
    else onInfo('EXIT código ' + code);
  });
}

module.exports = { start, stop };
