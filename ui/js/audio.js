// Som do PC: o audiocap.exe captura, o programa repassa e aqui vira uma faixa da transmissão.
// O som chega aos poucos e passa por uma fila. Se ela só enchesse, qualquer engasgo viraria atraso
// até o fim da transmissão (medimos 200 ms). Então, a cada 2 s, o que sobrou nela o tempo todo sai:
// se for muito, com um corte; se for pouco, tocando 0,5% mais rápido, o que ninguém percebe.
const WORKLET = `
const START = 960, SPARE = 480, CUT = 2400, LONG = 9600, CHECK = 96000; // amostras; 48 = 1 ms
class PCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = []; this.n = 0; this.cur = null; this.pos = 0;
    this.on = false; this.low = Infinity; this.seen = 0; this.faster = 0; this.part = 0;
    this.port.onmessage = e => {
      const d = new Int16Array(e.data);
      this.q.push(d); this.n += d.length / 2;
      if (this.n > LONG) this.skip(this.n - START);
    };
  }
  // anda uma amostra; false = a fila acabou
  step() {
    if (this.cur) { this.pos += 2; this.n--; }
    while (!this.cur || this.pos >= this.cur.length) {
      this.cur = this.q.shift() || null; this.pos = 0;
      if (!this.cur) { this.n = 0; return false; }
    }
    return true;
  }
  skip(count) {
    while (count-- > 0 && this.step());
    this.low = Infinity;
  }
  check() {
    const extra = this.low - SPARE;
    if (extra > CUT) this.skip(extra);
    this.faster = extra > SPARE / 2 && extra <= CUT ? 0.005 : 0;
    this.low = Infinity; this.seen = 0;
  }
  process(inputs, [[L, R]]) {
    if (!this.on && this.n >= START) this.on = this.cur ? true : this.step(); // folga contra engasgos
    for (let i = 0; i < L.length && this.on; i++) {
      L[i] = this.cur[this.pos] / 32768;
      R[i] = this.cur[this.pos + 1] / 32768;
      this.part += this.faster;
      if (this.part >= 1) { this.part--; this.on = this.step(); }
      if (this.on) this.on = this.step();
    }
    this.low = Math.min(this.low, this.n);
    this.seen += L.length;
    if (this.seen >= CHECK) this.check();
    return true;
  }
}
registerProcessor('pcm', PCM);`;
const WORKLET_URL = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));

const WITH_SOUND = 'Você está no ar, com som.', NO_SOUND = 'Você está no ar, sem som.';
let actx = null, audioNode = null;
let audioLog = '', audioMsg = WITH_SOUND;

const startCapture = () => tx({ type: 'audio-start', discord: prefs.discord });

async function startAudio() {
  const ctx = actx = new AudioContext({ sampleRate: 48000 });
  await ctx.resume();
  await ctx.audioWorklet.addModule(WORKLET_URL);
  if (actx !== ctx) throw new Error('a transmissão parou antes de começar');
  audioNode = new AudioWorkletNode(ctx, 'pcm', { numberOfInputs: 0, outputChannelCount: [2] });
  const dest = ctx.createMediaStreamDestination();
  audioNode.connect(dest);
  startCapture();
  return dest.stream.getAudioTracks()[0];
}
function stopAudio() {
  if (!actx) return;
  tx({ type: 'audio-stop' });
  if (audioNode) audioNode.disconnect();
  actx.close();
  actx = audioNode = null;
}

// o que o audiocap conta: "OK discord=..." quando começou, "ERR"/"EXIT" quando falhou
function onAudioInfo(text) {
  if (!stream) return;
  const ok = /OK discord=(\S+)/.exec(text);
  if (ok) {
    audioLog = $('status').title = '';
    // "sistema": o Windows não deixou separar o Discord
    audioMsg = ok[1] === 'sistema' && !prefs.discord ? 'Você está no ar, mas o áudio do Discord está indo junto.' : WITH_SOUND;
    say($('audio').checked ? audioMsg : NO_SOUND);
  } else if (/ERR|EXIT/.test(text)) {
    audioLog = [audioLog, text.trim().replace(/\s*\n\s*/g, ' | ')].filter(Boolean).join(' | ');
    say('Você está no ar, mas o som não funcionou. Pare e comece de novo para tentar outra vez.');
    $('status').title = audioLog; // detalhe técnico ao parar o mouse
  }
}

$('audio').checked = prefs.audio;
$('audio').onchange = () => {
  const on = $('audio').checked;
  setPref('audio', on);
  if (!stream) return;
  stream.getAudioTracks().forEach(t => { t.enabled = on; });
  say(on ? audioMsg : NO_SOUND);
};
