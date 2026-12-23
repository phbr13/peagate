// Sons dos avisos: um arquivo por tipo, na pasta sounds. Todos saem das mesmas duas
// notas gravadas. Subir = chegar ou começar; descer = sair ou parar.
const SOUND_VOL = 1; // acima de 1, dois sons juntos poderiam distorcer
const SAME_SOUND_GAP = 250; // ms: vários de uma vez tocam um só
const sounds = {};
for (const name of ['join', 'leave', 'friend', 'enter', 'exit', 'start', 'stop']) {
  fetch(`/sounds/${name}.ogg`).then(r => r.arrayBuffer())
    .then(b => new OfflineAudioContext(1, 1, 48000).decodeAudioData(b))
    .then(b => { sounds[name] = b; }).catch(() => {}); // sem o arquivo, o aviso só fica mudo
}

function playSound(ctx, name) {
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = sounds[name];
  g.gain.value = SOUND_VOL;
  s.connect(g).connect(ctx.destination);
  s.start();
}

const sndLast = {}; // nome -> quando tocou
let sndCtx = null, sndIdle = null;
function play(name) {
  const now = performance.now();
  if (!prefs.sounds || !sounds[name] || now - (sndLast[name] ?? -Infinity) < SAME_SOUND_GAP) return;
  sndLast[name] = now;
  sndCtx = sndCtx || new AudioContext();
  clearTimeout(sndIdle);
  sndCtx.resume().then(() => playSound(sndCtx, name)).catch(() => {});
  sndIdle = setTimeout(() => sndCtx.suspend(), 3000); // parado, não gasta nada
}
