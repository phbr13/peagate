// Captura da tela: devolve um MediaStream com o vídeo.
// O caminho normal é o videocap.exe. A captura do Chrome fica de reserva: ela perde quadros
// (num monitor de 75 Hz, 60 fps viram 37), mas funciona em qualquer PC.
const FIRST_FRAME = 4000; // ms até desistir do videocap
const MAX_QUEUE = 2; // quadros à espera; mais que isso só aumentaria o atraso
const STUCK = 400; // ms sem andar até trocar a esteira por onde os quadros passam
const MAX_RENEWALS = 5; // trocas seguidas sem resultado: usa a captura do Chrome
const CHECK = 100; // ms entre as conferências
const MAX_SILENCE = 25; // conferências sem quadro novo; com a tela parada vêm 5 por segundo
const GRACE = 1000; // ms para chegar um quadro depois que o programa volta a responder
const captures = new Map(); // número da captura -> { onFrame, onEnd }
const CAN_CAPTURE = 'screenCapture' in window && 'MediaStreamTrackGenerator' in window;
let ownCapture = CAN_CAPTURE; // vira false se quebrar; escolher a captura de novo tenta outra vez

// Na primeira conexão, o Chrome leva 1 s para descobrir o que a placa de vídeo sabe comprimir, e
// os quadros que passam nessa hora travam para sempre. Por isso ele descobre logo ao abrir o app.
// Perguntar assim não congela a janela; criar uma conexão de teste congelaria.
const encoderReady = (async () => VideoEncoder.isConfigSupported({
  codec: 'avc1.640028', width: 1920, height: 1080, hardwareAcceleration: 'prefer-hardware'
}))().catch(() => {});

window.addEventListener('message', ({ source, data }) => {
  if (source !== window || !data || !data.capture) return; // os amigos, nos iframes, também podem mandar mensagens
  const c = captures.get(data.capture);
  if (data.frame) c ? c.onFrame(data.frame) : data.frame.close();
  else if (c) c.onEnd(data.closed);
});

async function capture() {
  if (ownCapture && qp().capture === 'own') {
    const s = await captureOwn(qp().fps).catch(() => null);
    if (s) return s;
  }
  const { fps } = qp();
  return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: fps, max: fps }, width: { max: 3840 }, height: { max: 2160 } }, audio: false });
}

async function captureOwn(fps) {
  await encoderReady;
  const id = await screenCapture.start(fps);
  if (!id) return null;
  let track, writer, queue, moved, renewals = 0, silence = 0, asked = false;
  const openTrack = own => {
    track = new MediaStreamTrackGenerator({ kind: 'video' });
    writer = track.writable.getWriter();
    queue = 0;
    moved = performance.now();
    track.own = own;
  };
  // o que os outros arquivos usam no lugar de getSettings, applyConstraints e onended
  openTrack({ height: 0, setFps: n => screenCapture.setFps(id, n), release() { clearInterval(watch); captures.delete(id); screenCapture.stop(id); } });
  const watch = setInterval(unstick, CHECK);
  const first = new Promise(resolve => captures.set(id, {
    onFrame(frame) {
      silence = 0;
      asked = false;
      track.own.height = frame.displayHeight;
      resolve(true);
      if (queue >= MAX_QUEUE) return frame.close();
      if (!queue++) moved = performance.now();
      const mine = track;
      writer.write(frame).catch(() => frame.close()).finally(() => {
        if (mine !== track) return;
        queue--;
        moved = performance.now();
        renewals = 0;
      });
    },
    onEnd(closed) {
      clearInterval(watch);
      captures.delete(id);
      resolve(false);
      if (track !== videoTrack()) return;
      if (closed) return stopStream();
      giveUp(); // o videocap quebrou no meio
    }
  }));
  // rede de segurança: a esteira presa não volta mais, então troca por outra sem parar a captura
  function unstick() {
    if (track !== videoTrack()) return;
    if (++silence > MAX_SILENCE) return asked ? giveUp() : askProgram();
    if (!queue || performance.now() - moved < STUCK) return;
    if (++renewals > MAX_RENEWALS) return giveUp();
    const old = track;
    openTrack(old.own);
    useTrack(track).catch(() => {});
    old.stop();
  }
  // Com uma janela travada no PC, listar as telas para o programa por 3 s, e nenhum quadro passa.
  // Isso não é defeito da captura: só desiste se, com ele respondendo, a imagem ainda não vier
  async function askProgram() {
    asked = true;
    silence = -Infinity;
    await screenCapture.alive();
    if (asked) silence = MAX_SILENCE - GRACE / CHECK;
  }
  function giveUp() { // continua com a captura do Chrome
    clearInterval(watch);
    ownCapture = false;
    switchSource().catch(() => stopStream());
  }
  const within = ms => Promise.race([first, new Promise(r => setTimeout(r, ms, null))]); // null: ainda nada
  let ok = await within(FIRST_FRAME);
  if (ok === null) ok = await screenCapture.alive().then(() => within(GRACE));
  if (ok) return new MediaStream([track]);
  track.own.release();
  track.stop();
  return null;
}
const stopTracks = s => s.getTracks().forEach(t => { t.stop(); if (t.own) t.own.release(); });
