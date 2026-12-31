// Vídeo: ajustes de qualidade e a conexão (WebRTC) com cada pessoa que assiste.
// ---------- ajustes ----------
// predefinições: o caminho simples; os ajustes finos ficam no modo desenvolvedor
// A reserva só entra em Filmes: numa rede com engasgos, 1 s baixou de 7 para 0,6 travadas por minuto.
// Num jogo ao vivo, esse atraso atrapalharia a conversa.
const PRESETS = {
  jogos: ['Jogos', { qBitrate: '20000', qFps: '60', qMode: 'motion', qRes: '1080', qBuffer: '0' }, 'Movimento suave, com 60 quadros por segundo.'],
  filmes: ['Filmes e vídeos', { qBitrate: '10000', qFps: '30', qMode: 'auto', qRes: '0', qBuffer: '1000' }, 'Imagem bonita e leve. Ela chega 1 segundo depois, para travar menos.'],
  textos: ['Programas e textos', { qBitrate: '10000', qFps: '30', qMode: 'detail', qRes: '0', qBuffer: '0' }, 'Letras sempre nítidas, mesmo que o movimento fique menos suave.'],
  leve: ['Internet lenta', { qBitrate: '3000', qFps: '30', qMode: 'auto', qRes: '720', qBuffer: '0' }, 'Gasta pouca internet e pesa menos no PC.'],
  maxima: ['Máxima', { qBitrate: '40000', qFps: '60', qMode: 'auto', qRes: '0', qBuffer: '0' }, 'Para quem está na mesma casa que você ou quando a internet dos dois é muito boa.']
};
// quem instala agora começa em Jogos
const Q_DEFAULT = { ...PRESETS.jogos[1], qCodec: 'H264', qAudio: '128', qHold: '1', qRoute: 'auto', qCapture: 'own' };
// até a 0.6.0, era Filmes: quem já usava o app e nunca escolheu continua nela
const Q_BEFORE = { ...Q_DEFAULT, ...PRESETS.filmes[1] };
const Q_IDS = Object.keys(Q_DEFAULT);
{
  const saved = loadSaved('quality'), first = window.savedSettings && !savedSettings.all.used && !Object.keys(saved).length;
  const start = first ? Q_DEFAULT : Q_BEFORE;
  Q_IDS.forEach(k => {
    $(k).value = saved[k] || start[k];
    if (!$(k).value) $(k).value = start[k]; // opção que não existe mais
  });
}
const qp = () => ({
  kbps: Number($('qBitrate').value), fps: Number($('qFps').value),
  mode: $('qMode').value, res: Number($('qRes').value), codec: $('qCodec').value,
  audio: Number($('qAudio').value) * 1000, buffer: Number($('qBuffer').value), hold: $('qHold').value === '1',
  route: $('qRoute').value, capture: $('qCapture').value
});

const CUSTOM_HINT = 'Os ajustes que você já usava ou escolheu no modo desenvolvedor.';
const customOption = new Option('Personalizada', 'custom');
$('preset').append(...Object.entries(PRESETS).map(([k, [name]]) => new Option(name, k)), customOption);
function refreshPreset() {
  const hit = Object.entries(PRESETS).find(([, [, v]]) => Object.keys(v).every(k => $(k).value === v[k]));
  customOption.hidden = !!hit && !prefs.dev;
  $('preset').value = hit ? hit[0] : 'custom';
  $('presetHint').textContent = hit ? hit[1][2] : CUSTOM_HINT;
}
// Até a 0.6.0, a reserva não fazia parte da predefinição. Quem já tinha uma escolhida continua nela,
// com a reserva nova, em vez de virar Personalizada. Só uma vez: depois, vale o que a pessoa escolher.
const Q_VERSION = 2;
function oldReserve(saved) {
  const old = { ...Q_BEFORE, qBuffer: '0', ...saved };
  const hit = Object.values(PRESETS).find(([, v]) => Object.keys(v).every(k => k === 'qBuffer' || old[k] === v[k]));
  return hit ? hit[1].qBuffer : old.qBuffer;
}
{
  const saved = loadSaved('quality');
  if (Object.keys(saved).length && saved.version !== Q_VERSION) $('qBuffer').value = oldReserve(saved);
  // grava também a primeira escolha: sem isso, na segunda abertura ninguém mais seria novo
  if (saved.version !== Q_VERSION) saveQuality();
}
refreshPreset();
$('preset').onchange = () => {
  const p = PRESETS[$('preset').value];
  if (p) return setQuality(p[1]);
  refreshPreset();
  switchTab('settings');
  $('dev').scrollIntoView();
};
$('qReset').onclick = () => { setQuality(Q_DEFAULT); toast('Ajustes de volta ao padrão.'); };
Q_IDS.forEach(k => { $(k).onchange = () => qualityChanged([k]); });

function setQuality(v) {
  const changed = Object.keys(v).filter(k => $(k).value !== v[k]);
  changed.forEach(k => { $(k).value = v[k]; });
  qualityChanged(changed);
}
const RECONNECT = ['qCodec', 'qAudio', 'qRoute']; // só mudam refazendo a conexão
function saveQuality() {
  saveSettings('quality', { ...Object.fromEntries(Q_IDS.map(k => [k, $(k).value])), version: Q_VERSION });
}
function qualityChanged(changed) {
  if (changed.includes('qCapture')) ownCapture = CAN_CAPTURE;
  saveQuality();
  refreshPreset();
  if (!stream) return;
  applyTrackHints();
  if (changed.includes('qCapture')) switchSource().catch(e => say(NO_SWITCH, `${e.name}: ${e.message}`));
  // escolher o caminho pode ser por privacidade: quem está sem sinais não espera, sai e volta pelo caminho certo
  if (changed.includes('qRoute')) rows.forEach((r, id) => { if (r.silent) { closePeer(id); gone(id); } });
  if (changed.some(k => RECONNECT.includes(k))) return startPeers();
  peers.forEach(pc => applyParams(pc));
  if (changed.includes('qBuffer')) peers.forEach((pc, to) => tx({ type: 'signal', to, data: { n: pc.offerId, buffer: qp().buffer } }));
}

// ---------- o que vai em cada conexão ----------
const videoTrack = () => stream && stream.getVideoTracks()[0];
function applyTrackHints() {
  const t = videoTrack();
  if (!t) return;
  const { fps, mode } = qp();
  t.contentHint = mode === 'auto' ? '' : mode;
  if (t.own) paceCapture();
  else t.applyConstraints({ frameRate: { ideal: fps, max: fps } }).catch(() => {});
}
// Capturar a tela tira um pouco de fps do jogo, então sem ninguém assistindo quase não captura
const IDLE_FPS = 5, PREVIEW_FPS = 30;
function paceCapture() {
  const t = videoTrack(), { fps } = qp();
  if (t && t.own) t.own.setFps(peers.size ? fps : $('preview').hidden ? IDLE_FPS : Math.min(fps, PREVIEW_FPS));
}
function sourceHeight() {
  const t = videoTrack();
  return (t && (t.own ? t.own.height : t.getSettings().height)) || 1080;
}
// relief: o alívio de quem não está acompanhando (relief.js)
function encodingFor(pc, relief = pc && pc.relief) {
  const h = sourceHeight(), most = relieved(relief ? relief.level : 0, h);
  return {
    maxBitrate: Math.round(Math.min(pc ? pc.asked = askKbps(pc) : wantKbps(), most.kbps) * 1000), maxFramerate: most.fps,
    scaleResolutionDownBy: h / most.height,
    priority: 'high', networkPriority: 'high'
  };
}
const DEGRADATION = { detail: 'maintain-resolution', motion: 'maintain-framerate', auto: 'balanced' };
async function applyParams(pc, keep = DEGRADATION[qp().mode]) {
  for (const s of pc.getSenders()) {
    if (!s.track) continue;
    const p = s.getParameters();
    if (!p.encodings || !p.encodings.length) continue; // ainda não negociado
    if (s.track.kind === 'video') {
      Object.assign(p.encodings[0], encodingFor(pc));
      p.degradationPreference = keep;
    } else {
      Object.assign(p.encodings[0], { maxBitrate: qp().audio, priority: 'high' });
    }
    try { await s.setParameters(p); }
    catch { delete p.degradationPreference; await s.setParameters(p).catch(() => {}); }
  }
}
function setCodec(transceiver) {
  const { codec } = qp();
  const isWanted = c => c.mimeType.toLowerCase() === 'video/' + codec.toLowerCase();
  // o Chromium do Electron valida a lista contra os codecs de *recepção*;
  // versões mais novas aceitam a de envio. Tenta as duas.
  for (const side of [RTCRtpReceiver, RTCRtpSender]) {
    const { codecs } = side.getCapabilities('video');
    if (!codecs.some(isWanted)) continue; // não suportado: deixa o padrão
    // no H.264, o perfil High (64...) dá uma imagem melhor com os mesmos Mbps
    const isHigh = c => /profile-level-id=64/.test(c.sdpFmtpLine);
    const wanted = codecs.filter(isWanted).sort((a, b) => isHigh(b) - isHigh(a));
    try { return transceiver.setCodecPreferences([...wanted, ...codecs.filter(c => !isWanted(c))]); } catch {}
  }
}
// Ajusta a resposta do espectador antes de aplicar:
// - Opus estéreo a 128 kbps (o padrão costuma ser mono e ~32 kbps)
// - bitrate inicial alto no vídeo, senão o Chrome começa em ~300 kbps (speed.js faz o resto)
function mungeAnswer(sdp) {
  const lines = sdp.split('\r\n');
  const addFmtp = (pt, after, extra) => {
    const i = lines.findIndex(l => l.startsWith(`a=fmtp:${pt} `));
    if (i < 0) lines.splice(after + 1, 0, `a=fmtp:${pt} ${extra}`);
    else if (!lines[i].includes(extra.split('=')[0])) lines[i] += ';' + extra;
  };
  for (let i = 0; i < lines.length; i++) {
    const m = /^a=rtpmap:(\d+) ([\w-]+)\//.exec(lines[i]);
    if (!m) continue;
    const name = m[2].toLowerCase();
    if (name === 'opus') addFmtp(m[1], i, `stereo=1;sprop-stereo=1;maxaveragebitrate=${qp().audio}`);
    else if (['h264', 'h265', 'vp8', 'vp9', 'av1'].includes(name)) addFmtp(m[1], i, `x-google-start-bitrate=${startKbps()}`);
  }
  return lines.join('\r\n');
}

// ---------- conexões ----------
const peers = new Map(); // id -> RTCPeerConnection
// Cada conexão tem um número, que volta em todas as respostas: refazendo rápido, uma
// resposta atrasada da conexão anterior estragaria a nova.
let offers = 0;

// why: o que a página de quem assiste vai dizer; vazio quando a ligação só está sendo refeita
function closePeer(id, why = '') {
  const pc = peers.get(id);
  if (!pc) return;
  lastWord(pc, why);
  dropNext(pc);
  dropProbe(pc);
  pc.onconnectionstatechange = null;
  pc.close();
  peers.delete(id);
  lastStats.delete(id);
  paceCapture();
}
const startPeers = () => rows.forEach((_, id) => startPeer(id));
// a ligação por trás (comeback.js) que não vingou, ou que não serve mais
function dropNext(pc) {
  if (!pc.next) return;
  pc.next.onconnectionstatechange = null;
  pc.next.close();
  pc.next = null;
}
// behind: prepara outra ligação, só pelo direto, sem mexer na que está valendo
async function startPeer(id, behind = null) {
  if (rows.get(id).out) return; // está saindo: nada devolve o vídeo
  // sem sinais, a oferta não chegaria e a pessoa perderia a imagem que ainda tem: fica para a volta deles
  if (rows.get(id).silent) { if (!behind) rows.get(id).redo = true; return; }
  if (behind) dropNext(behind); else closePeer(id);
  const servers = iceServers(), pc = new RTCPeerConnection({ iceServers: servers }), n = pc.offerId = ++offers;
  pc.relief = reliefFor(rows.get(id).ip);
  if (behind) behind.next = pc; else peers.set(id, pc);
  paceCapture();
  openTalk(id, pc);
  const current = () => peers.get(id) === pc || !!behind && peers.get(id) === behind && behind.next === pc;
  chooseRoute(pc);
  setCodec(pc.addTransceiver(videoTrack(), { direction: 'sendonly', streams: [stream], sendEncodings: [encodingFor(null, pc.relief)] }));
  // o som vai em outro grupo para o Chrome não sincronizar: ele demora muito, e a página de quem assiste faz melhor
  stream.getAudioTracks().forEach(t => pc.addTransceiver(t, { direction: 'sendonly', streams: [new MediaStream([t])], sendEncodings: [{ maxBitrate: qp().audio, priority: 'high' }] }));
  const sound = stream.getAudioTracks().length > 0;
  if (!sound) pc.addTransceiver('audio', { direction: 'sendonly' }); // vazio, só para levar os limites (speed.js)
  pc.onicecandidate = ({ candidate: ice }) => {
    if (ice) pc.route.offer(ice, () => { if (current()) tx({ type: 'signal', to: id, data: { n, ice } }); });
  };
  // se a conexão cair de vez, refaz sozinho
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') setTimeout(() => {
      if (peers.get(id) === pc) startPeer(id); else if (current()) dropNext(behind);
    }, 1000);
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    if (current()) tx({ type: 'signal', to: id, data: { n, sound, servers, behind: !!behind, buffer: qp().buffer, sdp: { type: 'offer', sdp: withRoute(pc.localDescription.sdp) } } });
  } catch (e) { if (current()) throw e; } // a pessoa saiu ou a conexão foi refeita: tudo bem
}
async function onSignal({ from, data }) {
  if (data && data.probing) return onProbeSignal(from, data);
  const main = peers.get(from);
  const pc = main && data && [main, main.next].find(x => x && x.offerId === data.n);
  if (main && data && data.ready && !pc) return remake(from); // trocou bem na hora em que desistimos dela
  if (!pc) return;
  if (data.ready) return pc !== main && useNext(from, main);
  if (data.seen) return noteSeen(pc, data.seen);
  // vem da rede: o que não tem o formato certo é ignorado
  if (data.ice) {
    const { candidate, sdpMid, sdpMLineIndex } = data.ice;
    const ice = { candidate, sdpMid: typeof sdpMid === 'string' ? sdpMid.slice(0, 20) : null, sdpMLineIndex: Number.isInteger(sdpMLineIndex) ? sdpMLineIndex : 0 };
    return typeof candidate === 'string' && candidate.length < 1000 && pc.route.offer(ice, () => pc.addIceCandidate(ice).catch(() => {}));
  }
  if (!data.sdp || typeof data.sdp.sdp !== 'string') return;
  try {
    pc.canSwap = !!data.canSwap;
    pc.answeredAt = performance.now();
    await applyAnswer(pc, mungeAnswer(withRoute(data.sdp.sdp)));
    if (pc === main) pc.route.answered(); // a de trás é só pelo direto
    await applyParams(pc);
  } catch (e) { console.error('resposta de quem assiste:', e.message); } // saiu no meio, ou mandou algo inválido
}

// ---------- estatísticas por espectador ----------
const lastStats = new Map(); // id -> { bytes, ts }
const LIMITS = { bandwidth: 'Internet lenta', cpu: 'Seu PC está sobrecarregado' };

async function pollStats() {
  if (!peers.size) return;
  // o tamanho da fonte pode mudar (trocou de janela, janela redimensionada):
  // recalcula a redução de resolução e corrige se mudou
  for (const pc of peers.values()) {
    const wantScale = encodingFor(null, pc.relief).scaleResolutionDownBy;
    // menor de propósito: o growImage não deve tentar aumentar
    if (pc.relief.level && wantScale > encodingFor().scaleResolutionDownBy) pc.smallAt = Infinity;
    const s = pc.getSenders().find(x => x.track && x.track.kind === 'video');
    const [e] = (s && s.getParameters().encodings) || [];
    if (e && Math.abs((e.scaleResolutionDownBy || 1) - wantScale) > 0.01) applyParams(pc);
  }
  if (!shareVisible()) return; // ninguém está vendo os números
  await Promise.all([...peers].map(([id, pc]) => showStats(id, pc).catch(() => {})));
}
async function showStats(id, pc) {
  const report = await pc.getStats(), row = rows.get(id);
  if (!row || peers.get(id) !== pc) return;
  let out = null;
  report.forEach(s => { if (s.type === 'outbound-rtp' && s.kind === 'video') out = s; });
  if (!out) { row.stats.textContent = ''; return; }

  const prev = lastStats.get(id), ms = prev ? out.timestamp - prev.ts : 0;
  lastStats.set(id, { bytes: out.bytesSent, ts: out.timestamp });
  const mbps = ms > 0 ? (out.bytesSent - prev.bytes) * 8 / ms / 1000 : 0;
  const parts = [
    out.frameWidth && `${out.frameWidth}×${out.frameHeight}`,
    out.framesPerSecond && `${Math.round(out.framesPerSecond)} fps`,
    `${mbps.toFixed(1).replace('.', ',')} Mbps`
  ].filter(Boolean);
  const limit = LIMITS[out.qualityLimitationReason], codec = report.get(out.codecId);
  row.stats.textContent = limit || parts.join(', ');
  // detalhes técnicos ao parar o mouse
  row.stats.title = [limit && 'A qualidade baixou para a transmissão não travar', pc.relief.level && 'Imagem mais leve, porque o aparelho desta pessoa não estava acompanhando', ...parts, codec && codec.mimeType.replace('video/', ''), out.encoderImplementation].filter(Boolean).join(', ');
}
