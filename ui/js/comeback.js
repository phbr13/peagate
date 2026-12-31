// Volta do Radmin para o direto, só quando vale a pena.
// Depois de uma queda, a transmissão ficava no Radmin mesmo com o direto bom de novo: o Chrome prefere
// o Radmin, e procurar os caminhos outra vez na mesma ligação não mudava isso.
// Trocar custa 0,3 s de imagem parada, e cada nova queda do direto, uns 7 s. Por isso:
// 1. se o Radmin já entrega tudo que foi pedido, não há o que ganhar, e nada acontece;
// 2. os dois caminhos são medidos juntos, só com dados, que não param a imagem, e o direto precisa ganhar;
// 3. a imagem do direto é preparada por trás, e quem assiste só troca quando ela já está chegando;
// 4. são no máximo BACK.swaps trocas por pessoa em cada transmissão.
const BACK = {
  wait: 20000, most: 180000, // ms no Radmin até testar; aumenta a cada teste sem troca e a cada nova queda
  swaps: 3, people: 3, // com mais gente que isso, o PC não aguenta preparar uma imagem a mais
  open: 6000, // ms para uma ligação de teste abrir
  watch: 15000, ping: 50, // engasgos de Wi-Fi vêm a cada 4 a 6 s: o teste precisa pegar mais de um
  loadAt: 5000, load: 3000, // no meio, manda mais do que o Radmin leva, para ver se cabe
  // O Chrome freia cada ligação de dados quando algo se perde, o que não acontece com o vídeo. Com tudo
  // em uma só, 50 ms de distância e 1% de perda pareciam 37%, e nenhum direto entre casas ganhava
  loaders: 6,
  stuck: 200 // ms sem resposta que já contam como engasgo
};
const BACK_CHECK = 5000;
const wentDirect = new Map(); // ip -> { wait, next, swaps, said }: quem já esteve no direto nesta transmissão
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

// Por que não trocar; vazio quando o direto é melhor. O Radmin também engasga, então nada aqui exige um
// direto perfeito: ele precisa levar mais dados sem travar mais. As folgas são o acaso de uma medida curta
function whyNot(direct, radmin) {
  if (!direct) return 'o direto não respondeu';
  if (!radmin) return 'não deu para medir o Radmin';
  if (direct.kbps <= radmin.kbps * 1.1) return 'o direto não leva mais dados';
  if (direct.stuck > radmin.stuck + 300) return 'o direto engasga mais';
  if (direct.loss > Math.max(0.03, radmin.loss)) return 'o direto perde dados demais';
  if (direct.rtt > radmin.rtt + 40) return 'o direto atrasa mais';
  return '';
}

async function comeBack(id, pc, now = performance.now()) {
  if (qp().route !== 'auto' || pc.next || probing || pc.connectionState !== 'connected' || (rows.get(id) || {}).silent) return;
  const path = await currentPath(pc), { ip } = rows.get(id) || {};
  if (!ip || path === '?' || peers.get(id) !== pc) return;
  const d = wentDirect.get(ip);
  if (path !== 'Radmin') {
    if (d) d.next = 0; else wentDirect.set(ip, { wait: BACK.wait, next: 0, swaps: 0 });
    return;
  }
  // sai no relatório; uma vez só, enquanto o motivo for o mesmo
  const stay = why => { if (d.said !== why) noteBack(ip, why); d.said = why; };
  if (!d) return;
  // a página antiga, aberta desde antes de uma atualização, não sabe trocar
  if (!pc.canSwap) return stay('não testou: a página de quem assiste é antiga');
  if (d.swaps >= BACK.swaps) return stay(`não testou: já voltou ${BACK.swaps} vezes`);
  if (!d.next) {
    if (d.swaps) d.wait = Math.min(d.wait * 2, BACK.most); // voltou e caiu de novo
    d.next = now + d.wait;
  }
  if (now < d.next || probing) return;
  if (peers.size > BACK.people) return stay('não testou: gente demais assistindo');
  const start = await carried(pc);
  if (holding(pc, start.target, start.room) === '-') return stay('não testou: o Radmin está dando conta');
  probing = true;
  let slower = 2;
  try {
    const { direct, radmin } = await comparePaths(id, pc), why = whyNot(direct, radmin);
    if (peers.get(id) !== pc) return;
    if (!direct) slower = 1.5; // quase não custa nada: tenta de novo mais cedo
    d.said = '';
    noteBack(ip, `${why ? 'ficou no Radmin: ' + why : 'o direto está melhor, trocando'}${lineText('direto', direct)}${lineText('Radmin', radmin)}`);
    if (!why) {
      await swapToDirect(id, pc);
      if (peers.get(id) === pc) noteBack(ip, 'a troca não terminou, ficou no Radmin');
    }
  } finally {
    probing = false;
    if (peers.get(id) === pc) {
      d.wait = Math.min(d.wait * slower, BACK.most);
      d.next = performance.now() + d.wait;
    }
  }
}
const lineText = (name, m) => (m ? `; ${name}: ${(m.kbps / 1000).toFixed(1).replace('.', ',')} Mbps, engasgos ${Math.round(m.stuck)} ms, perda ${(m.loss * 100).toFixed(1).replace('.', ',')}%, ida e volta ${Math.round(m.rtt)} ms` : '');

// ---------- o teste, só com dados ----------
async function comparePaths(id, pc) {
  dropProbe(pc);
  const probes = pc.probes = [];
  try {
    const a = await carried(pc);
    await new Promise(r => setTimeout(r, 2000));
    const b = await carried(pc), usual = kbpsOf(a, b);
    if (pc.probes !== probes || peers.get(id) !== pc) return { direct: null, radmin: null }; // saiu enquanto isso
    // uma ligação em cada caminho só para os engasgos, e as outras para a carga
    const [direct, radmin, ...loaders] = await Promise.all([false, true, ...Array(BACK.loaders).fill(false)].map(radmin => openLine(id, probes, radmin).catch(() => null)));
    if (!direct || !loaders.every(Boolean)) return { direct: null, radmin: null };
    const [mine, theirs, kbps] = await Promise.all([pingLine(direct), radmin && pingLine(radmin), loadLines(loaders, Math.min(Math.max(usual * 2, 2000), 12000))]);
    const c = await carried(pc);
    return { direct: mine && { ...mine, kbps }, radmin: theirs && { ...theirs, kbps: Math.max(usual, kbpsOf(b, c)) } };
  } finally { if (pc.probes === probes) dropProbe(pc); }
}
function dropProbe(pc) {
  (pc.probes || []).forEach(p => p.close());
  pc.probes = null;
}
const waitFor = async (check, ms) => {
  for (const end = performance.now() + ms; performance.now() < end; await new Promise(r => setTimeout(r, 50))) if (await check()) return true;
  return false;
};
// uma ligação só de dados, por um caminho só; null se ela não abrir
async function openLine(id, probes, radmin) {
  const servers = radmin ? [] : iceServers(), p = new RTCPeerConnection({ iceServers: servers }), n = p.offerId = ++offers;
  probes.push(p);
  p.radmin = radmin;
  const send = data => tx({ type: 'signal', to: id, data: { n, probing: true, ...data } });
  // cada pacote vai uma vez só: o que se perder conta como perda. Quem assiste devolve o número dele
  const channel = p.createDataChannel('teste', { ordered: false, maxRetransmits: 0 });
  channel.binaryType = 'arraybuffer';
  p.onicecandidate = ({ candidate }) => { if (candidate && isRadmin(candidate) === radmin) send({ ice: candidate }); };
  await p.setLocalDescription(await p.createOffer());
  send({ servers, sdp: { type: 'offer', sdp: withRoute(p.localDescription.sdp, radmin) } });
  if (!await waitFor(() => channel.readyState === 'open' || p.connectionState === 'closed', BACK.open) || channel.readyState !== 'open') return null;
  return (await currentPath(p) === 'Radmin') === radmin ? channel : null;
}
const packet = (channel, seq, size) => { const bytes = new ArrayBuffer(size); new DataView(bytes).setUint32(0, seq); channel.send(bytes); };
// perda, engasgos e ida e volta; null se a ligação cair
async function pingLine(channel) {
  const sent = [], trips = [], begin = performance.now();
  let last = begin, stuck = 0;
  const pause = now => { if (now - last > BACK.stuck) stuck += now - last; last = now; };
  channel.onmessage = ({ data }) => {
    const now = performance.now();
    if (!(data instanceof ArrayBuffer) || data.byteLength !== 4 || trips.length >= sent.length) return; // vem da rede
    trips.push(now - sent[new DataView(data).getUint32(0)]);
    pause(now);
  };
  for (let now = begin; now - begin < BACK.watch; now = performance.now()) {
    if (channel.readyState !== 'open') return null;
    if (sent.length * BACK.ping <= now - begin) packet(channel, sent.push(now) - 1, 32);
    await new Promise(r => setTimeout(r, 5));
  }
  await new Promise(r => setTimeout(r, 500));
  if (performance.now() - last > 500 + BACK.stuck) pause(performance.now() - 500); // calou no fim
  trips.sort((x, y) => x - y);
  return { loss: 1 - trips.length / sent.length, stuck, rtt: trips[Math.floor(trips.length / 2)] || Infinity };
}
// quantos kbps chegam, mandando os pedidos
async function loadLines(channels, asked) {
  await new Promise(r => setTimeout(r, BACK.loadAt));
  const SIZE = 1100, begin = performance.now();
  let count = 0, back = 0, last = begin;
  channels.forEach(c => { c.onmessage = () => { back++; last = performance.now(); }; });
  for (let t = 0; t < BACK.load; t = performance.now() - begin) {
    while (count * SIZE * 8 < asked * t) {
      const channel = channels[count % channels.length];
      if (channel.readyState !== 'open') return 0;
      packet(channel, count++, SIZE);
    }
    await new Promise(r => setTimeout(r, 5));
  }
  await new Promise(r => setTimeout(r, 2000)); // o que não coube na hora chega depois, e conta como mais lento
  return back * SIZE * 8 / Math.max(BACK.load, last - begin);
}
function onProbeSignal(id, data) {
  const p = ((peers.get(id) || {}).probes || []).find(x => x.offerId === data.n);
  if (!p) return;
  if (data.sdp && typeof data.sdp.sdp === 'string') return p.setRemoteDescription({ type: 'answer', sdp: withRoute(data.sdp.sdp, p.radmin) }).catch(() => {});
  if (data.ice && typeof data.ice.candidate === 'string' && isRadmin(data.ice) === p.radmin) p.addIceCandidate(data.ice).catch(() => {});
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
