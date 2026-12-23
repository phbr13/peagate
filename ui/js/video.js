// Vídeo: ajustes de qualidade e a conexão (WebRTC) com cada pessoa que assiste.
const AUDIO_BITRATE = 128000;

// ---------- ajustes ----------
const Q_DEFAULT = { qBitrate: '10000', qFps: '30', qMode: 'auto', qRes: '0', qCodec: 'H264' };
const Q_IDS = Object.keys(Q_DEFAULT);
{
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('peagate-quality')) || {}; } catch {}
  Q_IDS.forEach(k => {
    $(k).value = saved[k] || Q_DEFAULT[k];
    if (!$(k).value) $(k).value = Q_DEFAULT[k]; // opção que não existe mais
  });
}
const qp = () => ({
  kbps: Number($('qBitrate').value), fps: Number($('qFps').value),
  mode: $('qMode').value, res: Number($('qRes').value), codec: $('qCodec').value
});

// predefinições: o caminho simples; os ajustes finos ficam em Configurações
const PRESETS = {
  leve: ['Leve', { qBitrate: '3000', qFps: '30', qMode: 'auto', qRes: '720' }],
  media: ['Equilibrada', { qBitrate: '6000', qFps: '30', qMode: 'auto', qRes: '1080' }],
  alta: ['Alta', { qBitrate: '10000', qFps: '30', qMode: 'auto', qRes: '0' }],
  jogos: ['Jogos (60 fps)', { qBitrate: '20000', qFps: '60', qMode: 'motion', qRes: '1080' }],
  maxima: ['Máxima (60 fps)', { qBitrate: '40000', qFps: '60', qMode: 'auto', qRes: '0' }]
};
$('preset').append(...Object.entries(PRESETS).map(([k, [name]]) => new Option(name, k)), new Option('Personalizada...', 'custom'));
function refreshPreset() {
  const hit = Object.entries(PRESETS).find(([, [, v]]) => Object.keys(v).every(k => $(k).value === v[k]));
  $('preset').value = hit ? hit[0] : 'custom';
}
refreshPreset();
$('preset').onchange = () => {
  const p = PRESETS[$('preset').value];
  if (p) return setQuality(p[1]);
  refreshPreset();
  switchTab('settings');
};
$('qReset').onclick = () => { setQuality(Q_DEFAULT); toast('Vídeo de volta ao padrão.'); };
Q_IDS.forEach(k => { $(k).onchange = () => qualityChanged(k === 'qCodec'); });

function setQuality(v) {
  const codec = $('qCodec').value;
  Object.entries(v).forEach(([k, x]) => { $(k).value = x; });
  qualityChanged($('qCodec').value !== codec);
}
function qualityChanged(codecChanged) {
  localStorage.setItem('peagate-quality', JSON.stringify(Object.fromEntries(Q_IDS.map(k => [k, $(k).value]))));
  refreshPreset();
  if (!stream) return;
  applyTrackHints();
  if (codecChanged) startPeers(); // o formato só muda refazendo a conexão
  else peers.forEach(applyParams);
}

// ---------- o que vai em cada conexão ----------
const videoTrack = () => stream && stream.getVideoTracks()[0];
function applyTrackHints() {
  const t = videoTrack();
  if (!t) return;
  const { fps, mode } = qp();
  t.contentHint = mode === 'auto' ? '' : mode;
  t.applyConstraints({ frameRate: { ideal: fps, max: fps } }).catch(() => {});
}
function encodingFor() {
  const { kbps, fps, res } = qp();
  const h = (videoTrack() && videoTrack().getSettings().height) || 1080;
  return {
    maxBitrate: kbps * 1000, maxFramerate: fps,
    scaleResolutionDownBy: res && h > res ? h / res : 1,
    priority: 'high', networkPriority: 'high'
  };
}
const DEGRADATION = { detail: 'maintain-resolution', motion: 'maintain-framerate', auto: 'balanced' };
async function applyParams(pc) {
  for (const s of pc.getSenders()) {
    if (!s.track) continue;
    const p = s.getParameters();
    if (!p.encodings || !p.encodings.length) continue; // ainda não negociado
    if (s.track.kind === 'video') {
      Object.assign(p.encodings[0], encodingFor());
      p.degradationPreference = DEGRADATION[qp().mode];
    } else {
      Object.assign(p.encodings[0], { maxBitrate: AUDIO_BITRATE, priority: 'high' });
    }
    try { await s.setParameters(p); }
    catch { delete p.degradationPreference; await s.setParameters(p).catch(() => {}); }
  }
}
function setCodec(transceiver) {
  const { codec } = qp();
  if (codec === 'auto') return;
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
    if (name === 'opus') addFmtp(m[1], i, `stereo=1;sprop-stereo=1;maxaveragebitrate=${AUDIO_BITRATE}`);
    else if (['h264', 'h265', 'vp8', 'vp9', 'av1'].includes(name)) addFmtp(m[1], i, `x-google-start-bitrate=${startKbps()}`);
  }
  return lines.join('\r\n');
}

// ---------- conexões ----------
const peers = new Map(); // id -> RTCPeerConnection
// Cada conexão tem um número, que volta em todas as respostas: refazendo rápido, uma
// resposta atrasada da conexão anterior estragaria a nova.
let offers = 0;

function closePeer(id) {
  const pc = peers.get(id);
  if (!pc) return;
  pc.onconnectionstatechange = null;
  pc.close();
  peers.delete(id);
  lastStats.delete(id);
}
const startPeers = () => rows.forEach((_, id) => startPeer(id));
async function startPeer(id) {
  closePeer(id);
  const pc = new RTCPeerConnection({ iceServers: [] }), n = pc.offerId = ++offers;
  peers.set(id, pc);
  const current = () => peers.get(id) === pc;
  setCodec(pc.addTransceiver(videoTrack(), { direction: 'sendonly', streams: [stream], sendEncodings: [encodingFor()] }));
  stream.getAudioTracks().forEach(t => pc.addTransceiver(t, { direction: 'sendonly', streams: [stream], sendEncodings: [{ maxBitrate: AUDIO_BITRATE, priority: 'high' }] }));
  pc.onicecandidate = e => { if (e.candidate && current()) tx({ type: 'signal', to: id, data: { n, ice: e.candidate } }); };
  // se a conexão cair de vez, refaz sozinho
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') setTimeout(() => { if (current()) startPeer(id); }, 1000);
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    if (current()) tx({ type: 'signal', to: id, data: { n, sdp: pc.localDescription } });
  } catch (e) { if (current()) throw e; } // a pessoa saiu ou a conexão foi refeita: tudo bem
}
async function onSignal({ from, data }) {
  const pc = peers.get(from);
  if (!pc || !data || data.n !== pc.offerId) return;
  if (data.ice) return pc.addIceCandidate(data.ice).catch(() => {});
  if (!data.sdp) return;
  try {
    await applyAnswer(pc, mungeAnswer(data.sdp.sdp));
    await applyParams(pc);
  } catch (e) { if (peers.get(from) === pc) throw e; }
}

// ---------- estatísticas por espectador ----------
const lastStats = new Map(); // id -> { bytes, ts }
const LIMITS = { bandwidth: 'Internet lenta', cpu: 'Seu PC está sobrecarregado' };

async function pollStats() {
  if (!peers.size) return;
  // o tamanho da fonte pode mudar (trocou de janela, janela redimensionada):
  // recalcula a redução de resolução e corrige se mudou
  const wantScale = encodingFor().scaleResolutionDownBy;
  for (const pc of peers.values()) {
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
    `${mbps.toFixed(1)} Mbps`
  ].filter(Boolean);
  const limit = LIMITS[out.qualityLimitationReason], codec = report.get(out.codecId);
  row.stats.textContent = limit || parts.join(', ');
  // detalhes técnicos ao parar o mouse
  row.stats.title = [limit && 'A qualidade baixou para a transmissão não travar', ...parts, codec && codec.mimeType.replace('video/', ''), out.encoderImplementation].filter(Boolean).join(', ');
}
