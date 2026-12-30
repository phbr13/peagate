// Volta do Radmin para o direto, só quando vale a pena.
// Depois de uma queda, a transmissão ficava no Radmin mesmo com o direto bom de novo: o Chrome prefere
// o Radmin, e procurar os caminhos outra vez na mesma ligação não mudava isso.
// Trocar custa 0,3 s de imagem parada, e cada nova queda do direto, uns 7 s. Por isso:
// 1. se o Radmin já entrega tudo que foi pedido, não há o que ganhar, e nada acontece;
// 2. o direto é testado antes só com dados, que não param a imagem, e precisa ganhar do Radmin;
// 3. a imagem do direto é preparada por trás, e quem assiste só troca quando ela já está chegando;
// 4. são no máximo BACK.swaps trocas por pessoa em cada transmissão.
const BACK = {
  wait: 20000, most: 600000, // ms no Radmin até testar; dobra a cada teste que falha e a cada nova queda
  swaps: 3, people: 3, // com mais gente que isso, o PC não aguenta preparar uma imagem a mais
  open: 6000, // ms para o direto responder
  watch: 15000, ping: 50, // engasgos de Wi-Fi vêm a cada 4 a 6 s: o teste precisa pegar mais de um
  loadAt: 5000, load: 3000 // no meio, manda mais do que o Radmin leva, para ver se cabe
};
const BACK_CHECK = 5000;
const wentDirect = new Map(); // ip -> { wait, next, swaps }: quem já esteve no direto nesta transmissão
let probing = false; // um teste por vez

async function currentPath(pc) {
  const report = await pc.getStats();
  let transport;
  report.forEach(s => { if (s.type === 'transport') transport = s; });
  return pathOf(report, transport && report.get(transport.selectedCandidatePairId));
}
// o que a ligação está levando agora; duas medidas dão os Mbps e a perda
async function carried(pc) {
  const m = { at: 0, bytes: 0, sent: 0, lost: 0, rtt: 0, target: 0, room: NaN };
  (await pc.getStats()).forEach(s => {
    if (s.type === 'outbound-rtp' && s.kind === 'video') Object.assign(m, { at: s.timestamp, bytes: s.bytesSent, sent: s.packetsSent, target: (s.targetBitrate || 0) / 1000 });
    if (s.type === 'remote-inbound-rtp' && s.kind === 'video') m.lost = s.packetsLost;
    if (s.type === 'candidate-pair' && s.nominated && s.availableOutgoingBitrate) Object.assign(m, { rtt: s.currentRoundTripTime * 1000, room: s.availableOutgoingBitrate / 1000 });
  });
  return m;
}
const lossOf = (a, b) => Math.max(0, b.lost - a.lost) / Math.max(1, b.sent - a.sent);
const kbpsOf = (a, b) => (b.bytes - a.bytes) * 8 / Math.max(1, b.at - a.at) * (1 - lossOf(a, b));

// radmin.before é a perda antes do teste: se ela subiu, as duas coisas juntas não cabem na internet
function isBetter(direct, radmin) {
  return !!direct && direct.loss <= 0.01 && direct.gap <= 300 && direct.kbps >= direct.asked * 0.95
    && direct.kbps > radmin.kbps * 1.1 && direct.rtt <= radmin.rtt + 20 && radmin.loss <= Math.max(0.02, radmin.before);
}

async function comeBack(id, pc, now = performance.now()) {
  if (qp().route !== 'auto' || pc.next || probing || pc.connectionState !== 'connected') return;
  const path = await currentPath(pc), { ip } = rows.get(id) || {};
  if (!ip || path === '?' || peers.get(id) !== pc) return;
  const d = wentDirect.get(ip);
  if (path !== 'Radmin') {
    if (d) d.next = 0; else wentDirect.set(ip, { wait: BACK.wait, next: 0, swaps: 0 });
    return;
  }
  // a página antiga, aberta desde antes de uma atualização, não sabe trocar
  if (!d || !pc.canSwap || d.swaps >= BACK.swaps) return;
  if (!d.next) {
    if (d.swaps) d.wait = Math.min(d.wait * 2, BACK.most); // voltou e caiu de novo
    d.next = now + d.wait;
  }
  if (now < d.next || probing || peers.size > BACK.people) return;
  const start = await carried(pc);
  if (holding(pc, start.target, start.room) === '-') return; // o Radmin está dando conta
  probing = true;
  try {
    if (await isDirectBetter(id, pc) && peers.get(id) === pc) return await swapToDirect(id, pc);
  } finally {
    probing = false;
    if (peers.get(id) === pc) {
      d.wait = Math.min(d.wait * 2, BACK.most);
      d.next = performance.now() + d.wait;
    }
  }
}

// ---------- o teste, só com dados ----------
async function isDirectBetter(id, pc) {
  const a = await carried(pc);
  await new Promise(r => setTimeout(r, 2000));
  const b = await carried(pc), usual = kbpsOf(a, b);
  const direct = await probeDirect(id, pc, Math.min(Math.max(usual * 1.3, 2000), 12000)).catch(() => null);
  dropProbe(pc);
  const c = await carried(pc);
  return isBetter(direct, { kbps: Math.max(usual, kbpsOf(b, c)), loss: lossOf(b, c), before: lossOf(a, b), rtt: c.rtt });
}
function dropProbe(pc) {
  if (pc.probe) pc.probe.close();
  pc.probe = null;
}
const waitFor = async (check, ms) => {
  for (const end = performance.now() + ms; performance.now() < end; await new Promise(r => setTimeout(r, 50))) if (await check()) return true;
  return false;
};
async function probeDirect(id, pc, asked) {
  dropProbe(pc);
  const servers = iceServers(), p = pc.probe = new RTCPeerConnection({ iceServers: servers }), n = p.offerId = ++offers;
  const send = data => tx({ type: 'signal', to: id, data: { n, probing: true, ...data } });
  // cada pacote vai uma vez só: o que se perder conta como perda. Quem assiste devolve o número dele
  const channel = p.createDataChannel('teste', { ordered: false, maxRetransmits: 0 });
  channel.binaryType = 'arraybuffer';
  p.onicecandidate = ({ candidate }) => { if (candidate && !isRadmin(candidate)) send({ ice: candidate }); };
  await p.setLocalDescription(await p.createOffer());
  send({ servers, sdp: { type: 'offer', sdp: withRoute(p.localDescription.sdp) } });
  if (!await waitFor(() => channel.readyState === 'open', BACK.open) || await currentPath(p) === 'Radmin') return null;

  const sent = new Map(), trips = [], SIZE = 1100, LOAD = 0x80000000; // o primeiro bit separa a carga dos pings
  let pings = 0, back = 0, loads = 0, loadBack = 0, gap = 0, last = performance.now();
  channel.onmessage = ({ data }) => {
    const seq = new DataView(data).getUint32(0), now = performance.now();
    if (seq >= LOAD) { loadBack++; return; }
    back++;
    trips.push(now - sent.get(seq));
    gap = Math.max(gap, now - last);
    last = now;
  };
  const packet = (seq, size) => { const bytes = new ArrayBuffer(size); new DataView(bytes).setUint32(0, seq); channel.send(bytes); };
  const begin = performance.now();
  for (let now = begin; now - begin < BACK.watch; now = performance.now()) {
    if (pc.probe !== p || channel.readyState !== 'open') return null;
    if (pings * BACK.ping <= now - begin) { sent.set(pings, now); packet(pings++, 32); }
    const loading = Math.min(now - begin - BACK.loadAt, BACK.load);
    while (loading > 0 && loads * SIZE * 8 < asked * loading) packet(LOAD + loads++, SIZE);
    await new Promise(r => setTimeout(r, 5));
  }
  await new Promise(r => setTimeout(r, 500));
  trips.sort((x, y) => x - y);
  return { loss: Math.max(1 - back / pings, 1 - loadBack / Math.max(1, loads)), gap: Math.max(gap, performance.now() - last - 500), rtt: trips[Math.floor(trips.length / 2)] || Infinity,
    kbps: loadBack * SIZE * 8 / BACK.load, asked };
}
function onProbeSignal(id, data) {
  const p = (peers.get(id) || {}).probe;
  if (!p || data.n !== p.offerId) return;
  if (data.sdp && typeof data.sdp.sdp === 'string') return p.setRemoteDescription({ type: 'answer', sdp: withRoute(data.sdp.sdp) }).catch(() => {});
  if (data.ice && typeof data.ice.candidate === 'string' && !isRadmin(data.ice)) p.addIceCandidate(data.ice).catch(() => {});
}

// ---------- a troca ----------
async function swapToDirect(id, pc) {
  await startPeer(id, pc);
  const { next } = pc, waiting = () => next && pc.next === next;
  const ready = await waitFor(() => !waiting() || next.connectionState === 'connected', BACK.open);
  if (!waiting()) return;
  if (!ready || await currentPath(next) === 'Radmin') return dropNext(pc);
  tx({ type: 'signal', to: id, data: { n: next.offerId, go: true } });
  await waitFor(() => !waiting(), BACK.open); // quem assiste avisa que trocou: useNext
  if (waiting()) dropNext(pc);
}
// quem assiste já está vendo a imagem da ligação nova
function useNext(id, old) {
  const pc = old.next, d = wentDirect.get((rows.get(id) || {}).ip);
  old.next = null;
  peers.set(id, pc);
  lastStats.delete(id);
  old.onconnectionstatechange = null;
  old.close();
  if (d) Object.assign(d, { swaps: d.swaps + 1, next: 0 });
  // a pessoa pode ter trocado de tela ou de ajuste enquanto a ligação era preparada
  const video = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
  if (video && video.sender.track !== videoTrack()) video.sender.replaceTrack(videoTrack()).catch(() => {});
  applyParams(pc);
}
setInterval(() => peers.forEach((pc, id) => { comeBack(id, pc).catch(() => {}); }), BACK_CHECK); // saiu no meio: tudo bem
