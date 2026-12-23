// Faz a imagem chegar rápido na qualidade escolhida.
// Sozinho, o WebRTC começa baixo e sobe menos de 1 Mbps por segundo. Mas, quando o teto da
// conexão aumenta, ele manda uma rajada curta para medir a internet e já pula para o que ela
// aguenta. Então o teto sobe em degraus, dobrando, e para assim que pacotes se perdem.
const SPEED_STEP = 700; // ms entre os degraus
const SPEED_REST = [10000, 60000]; // espera depois de uma perda: dobra até o máximo
const LOSS_LIMIT = 0.02;
const START_MAX = 6000; // kbps

const startKbps = () => Math.min(Math.round(qp().kbps * 0.6), START_MAX);
// espaço para o som e para os cabeçalhos dos pacotes
const ceilingFor = kbps => Math.round(kbps * 1250);

// o teto vai na resposta de quem assiste, que é reaplicada só deste lado
const withCeiling = (sdp, bps) => sdp.replace(/(m=video[\s\S]*?c=IN[^\r]*\r\n)/, `$1b=TIAS:${bps}\r\n`);
async function setCeiling(pc, bps) {
  pc.speed.ceiling = bps;
  await pc.setLocalDescription(await pc.createOffer());
  await pc.setRemoteDescription({ type: 'answer', sdp: withCeiling(pc.speed.answer, bps) });
}
async function applyAnswer(pc, sdp) {
  const ceiling = 2 * ceilingFor(startKbps());
  pc.speed = { answer: sdp, ceiling, sent: 0, lost: 0, rest: SPEED_REST[0], next: 0 };
  await pc.setRemoteDescription({ type: 'answer', sdp: withCeiling(sdp, ceiling) });
}

async function speedUp(pc) {
  const s = pc.speed, now = performance.now();
  if (!s || pc.connectionState !== 'connected' || pc.signalingState !== 'stable') return;
  let out, back;
  (await pc.getStats()).forEach(r => {
    if (r.kind !== 'video') return;
    if (r.type === 'outbound-rtp') out = r;
    if (r.type === 'remote-inbound-rtp') back = r;
  });
  if (!out || !out.targetBitrate) return;

  const sent = out.packetsSent - s.sent, lost = (back ? back.packetsLost : 0) - s.lost;
  s.sent = out.packetsSent;
  s.lost += lost;
  if (lost > sent * LOSS_LIMIT) {
    s.next = now + s.rest;
    s.rest = Math.min(s.rest * 2, SPEED_REST[1]);
  }
  const top = ceilingFor(qp().kbps);
  if (now < s.next || s.ceiling >= top && out.targetBitrate > qp().kbps * 800) return;
  // já no alto e ainda devagar: um tiquinho a mais basta para medir de novo
  const bps = s.ceiling < top ? Math.min(Math.max(out.targetBitrate, s.ceiling) * 2, top) : s.ceiling + 1000;
  if (s.ceiling >= top) s.next = now + SPEED_REST[0];
  await setCeiling(pc, bps);
}
setInterval(() => peers.forEach(pc => speedUp(pc).catch(() => {})), SPEED_STEP); // saiu no meio: tudo bem
