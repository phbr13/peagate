// Diagnóstico: mede como a transmissão está para cada pessoa e diz de onde vêm os travamentos.
// Fica só na memória. O relatório salvo não leva nomes nem IPs.
const DIAG_STEP = 2000;
const DIAG_MAX = 1800; // medições por pessoa: 1 hora
const WARM_UP = 10; // segundos em que a qualidade ainda está subindo
const MOVING = 10; // com menos fps que isso, a tela está quase parada e não dá para falar em travar
const diagnosis = new Map(); // ip -> { label, name, list }
let diagStart = 0, diagCapture = '?'; // guardada aqui porque o relatório pode ser salvo depois de parar

// ---------- medir ----------
// quem assiste manda os números dele junto com os sinais da conexão; vem da rede, então só passam números
const SEEN = ['fps', 'freezes', 'frozen', 'dropped', 'decode', 'delay', 'hidden'];
function noteSeen(pc, seen) {
  pc.seen = Object.fromEntries(SEEN.map(k => [k, Number.isFinite(seen[k]) ? Math.max(0, seen[k]) : 0]));
}
// endereços que só existem dentro de uma casa
const HOME_IP = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|f[cd]|fe[89ab])/i;
function pathOf(report, pair) {
  const mine = pair && report.get(pair.localCandidateId), other = pair && report.get(pair.remoteCandidateId);
  if (!mine || !other) return '?';
  const ips = [mine.address || '', other.address || ''].filter(ip => ip && !ip.endsWith('.local'));
  if (!ips.length) return '?';
  if (ips.some(ip => ip === '::1' || ip.startsWith('127.'))) return 'este mesmo PC';
  if (ips.some(viaRadmin)) return 'Radmin';
  const outside = ips.filter(ip => !HOME_IP.test(ip));
  // o Chrome esconde o endereço de quem só apareceu durante a ligação (prflx): pode estar em qualquer lugar.
  // Um nome .local é de alguém da mesma rede
  if (!outside.length) return other.address || other.candidateType === 'host' ? 'rede local' : 'direto (endereço oculto)';
  return outside.some(ip => ip.includes(':')) ? 'direto, por IPv6' : 'direto pela internet';
}
// Quem segura os Mbps agora. Só lê o que o speed.js já calculou.
const HOLD_NEAR = 0.9;
function holding(pc, target, room) {
  const s = pc.speed;
  if (!s || !pc.asked || !target) return '?';
  // no último nível do alívio, o pedido ao codificador é menor do que o resto permitiria
  if (pc.relief && relieved(pc.relief.level, sourceHeight()).kbps < pc.asked) return 'alívio';
  // o pedido ao codificador é o menor destes valores: escolhido, dividido entre as pessoas, limite do app e estimativa
  const own = Math.min(wantKbps(), s.wall || Infinity);
  if (target >= pc.asked * HOLD_NEAR && (pc.room || Infinity) >= own) {
    if (s.wall && s.wall <= wantKbps()) return 'limite';
    return wantKbps() < qp().kbps ? 'divisão' : '-';
  }
  // a estimativa encostada no teto dos degraus não é a internet: é o app que ainda não deixou subir
  return s.ceiling < ceilingFor(own) * HOLD_NEAR && room >= s.ceiling / 1000 * HOLD_NEAR ? 'degrau' : 'Chrome';
}
async function measure(id, pc) {
  const row = rows.get(id);
  if (!row || pc.connectionState !== 'connected') return;
  const report = await pc.getStats(), found = {};
  report.forEach(s => { if (s.kind === 'video' || s.type === 'transport') found[s.type] = s; });
  const out = found['outbound-rtp'], back = found['remote-inbound-rtp'], source = found['media-source'];
  const pair = found.transport && report.get(found.transport.selectedCandidatePairId);
  if (!out || peers.get(id) !== pc) return;

  const now = { ts: out.timestamp, bytes: out.bytesSent, frames: out.framesSent, sent: out.packetsSent, again: out.retransmittedPacketsSent, lost: back ? back.packetsLost : 0, encode: out.totalEncodeTime, encoded: out.framesEncoded };
  const was = pc.measured, seen = pc.seen;
  pc.measured = now;
  pc.seen = null;
  if (!was || now.ts <= was.ts) return;
  const room = pair && pair.availableOutgoingBitrate ? pair.availableOutgoingBitrate / 1000 : NaN, s = pc.speed || {};
  const d = k => now[k] - was[k], secs = d('ts') / 1000, codec = report.get(out.codecId);

  if (!diagnosis.has(row.ip)) diagnosis.set(row.ip, { label: 'Pessoa ' + (diagnosis.size + 1), list: [] });
  const person = diagnosis.get(row.ip);
  if (videoTrack()) diagCapture = videoTrack().own ? 'do Peagate' : 'do Chrome';
  person.name = row.name;
  const m = {
    at: Math.round((Date.now() - diagStart) / 1000), conn: pc.offerId,
    want: qp().kbps / 1000, mbps: d('bytes') * 8 / secs / 1e6, target: (out.targetBitrate || 0) / 1e6,
    source: source ? source.framesPerSecond || 0 : 0, fps: d('frames') / secs, height: out.frameHeight || 0,
    encode: d('encoded') ? d('encode') / d('encoded') * 1000 : 0, limit: out.qualityLimitationReason,
    room: room / 1000, wall: s.wall / 1000, floor: s.floor / 1000, holds: holding(pc, (out.targetBitrate || 0) / 1000, room),
    rtt: pair ? pair.currentRoundTripTime * 1000 : 0, loss: d('sent') > 0 ? Math.max(0, d('lost') / d('sent')) : 0, again: d('again'),
    path: pathOf(report, pair), took: pc.took / 1000, codec: codec ? codec.mimeType.slice(6) : '?', encoder: out.encoderImplementation || '?', seen,
    level: pc.relief.level
  };
  m.behind = isBehind(m);
  person.list.push(m);
  if (person.list.length > DIAG_MAX) person.list.shift();
  await relieve(pc, m, sourceHeight());
}
setInterval(async () => {
  if (!stream || !peers.size) return;
  await Promise.all([...peers].map(([id, pc]) => measure(id, pc).catch(() => {}))); // saiu no meio: tudo bem
  if (!pane('settings').hidden) showDiagnosis();
}, DIAG_STEP);
// o que o comeback.js decidiu, e por quê
function noteBack(ip, text) {
  const person = diagnosis.get(ip);
  if (person) (person.back ||= []).push(`${clock(Math.round((Date.now() - diagStart) / 1000))} ${text}`);
}
function resetDiagnosis() {
  diagnosis.clear();
  diagStart = Date.now();
}

// ---------- entender ----------
const median = list => list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : 0;
const BLAME = {
  net: 'A conexão entre vocês não deu conta: os dados se perderam ou demoraram a chegar.',
  sender: 'O PC de quem transmite não conseguiu preparar a imagem a tempo.',
  viewer: 'Os dados chegaram bem, mas o aparelho de quem assiste não conseguiu mostrar a tempo.',
  unknown: 'Não deu para saber a causa com certeza.'
};
// recent: a medição em que travou e as duas anteriores, porque a imagem trava um pouco depois da causa
function blame(recent, usualRtt) {
  const m = recent[recent.length - 1];
  if (recent.some(x => x.loss > 0.02 || x.again > 20 || x.rtt > usualRtt * 2 + 60)) return 'net';
  // com a conexão muito abaixo do pedido, o app envia menos quadros de propósito
  if (recent.some(x => x.target < x.want * 0.3)) return 'net';
  if (recent.some(x => x.limit === 'cpu' || x.source >= MOVING && x.fps < x.source * 0.7)) return 'sender';
  if (recent.some(x => x.behind)) return 'viewer';
  if (m.seen.dropped > m.seen.fps * 0.1 || m.seen.decode > 700 / m.fps) return 'viewer';
  return 'unknown';
}
function analyse({ list }) {
  const usualRtt = median(list.map(m => m.rtt)), steady = list.filter(m => m.at - list[0].at >= WARM_UP);
  const count = { net: 0, sender: 0, viewer: 0, unknown: 0 };
  let freezes = 0, frozen = 0;
  list.forEach((m, i) => {
    const before = list[i - 1];
    // com a tela parada, ou a página escondida, a imagem demorar a mudar é normal
    if (!m.seen || m.seen.hidden || m.fps < MOVING || !before || before.fps < MOVING) return;
    if (!m.seen.freezes) return;
    freezes += m.seen.freezes;
    frozen += m.seen.frozen;
    count[blame(list.slice(Math.max(0, i - 2), i + 1), usualRtt)]++;
  });
  const watched = list.filter(m => m.seen && !m.seen.hidden), behind = steady.filter(m => m.behind);
  const [cause] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  const slow = steady.filter(m => m.limit === 'bandwidth' && !m.level && m.target < m.want * 0.7);
  return {
    freezes, frozen, usualRtt, cause: freezes ? cause : null, watched: list.some(m => m.seen),
    slow: steady.length ? slow.length / steady.length : 0, reached: median(slow.map(m => m.target)),
    behind: watched.length ? behind.length / watched.length : 0, delay: Math.max(0, ...behind.map(m => m.seen.delay)) / 1000,
    eased: list.length ? list.filter(m => m.level).length / list.length : 0,
    again: new Set(list.map(m => m.conn)).size - 1
  };
}
const BEHIND_PART = 0.03; // menos que isso é um tropeço
const percent = part => `${Math.max(1, Math.round(part * 100))}%`;
const one = n => n.toFixed(1).replace('.', ',');
function conclusions(person) {
  const a = analyse(person), text = [];
  if (!a.watched) return ['Ainda sem números de quem assiste.'];
  text.push(a.freezes ? `${a.freezes === 1 ? 'Travou 1 vez' : `Travou ${a.freezes} vezes`}, ${one(a.frozen)} s no total. ${BLAME[a.cause]}` : a.behind > BEHIND_PART ? 'A imagem não chegou a congelar.' : 'Sem travamentos.');
  if (a.behind > BEHIND_PART) text.push(`O aparelho de quem assiste não acompanhou em ${percent(a.behind)} do tempo, e a imagem atrasou até ${one(a.delay)} s.`);
  if (a.eased) text.push(`Para ajudar, o app deixou a imagem mais leve só para essa pessoa em ${percent(a.eased)} do tempo.`);
  if (a.slow > 0.2) text.push(`A qualidade ficou abaixo da escolhida em ${percent(a.slow)} do tempo, porque a conexão só aguentou uns ${one(a.reached)} Mbps.`);
  if (a.again > 0) text.push(a.again === 1 ? 'A conexão foi refeita 1 vez.' : `A conexão foi refeita ${a.again} vezes.`);
  return text;
}

// cada vez que a ligação foi feita ou mudou de caminho
const clock = at => `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`;
const tookText = m => (Number.isFinite(m.took) ? `a ligação levou ${one(m.took)} s` : 'tempo da ligação desconhecido');
function paths({ list }) {
  return list.flatMap((m, i) => {
    const was = list[i - 1];
    if (!was || was.conn !== m.conn) return [`${clock(m.at)} ${m.path}, ${tookText(m)}`];
    return was.path === m.path ? [] : [`${clock(m.at)} mudou para ${m.path}`];
  });
}

// ---------- mostrar e salvar ----------
function showDiagnosis() {
  const people = [...diagnosis.values()];
  $('diagSave').disabled = !people.length;
  $('diagList').replaceChildren(...people.map(p => {
    const line = el('p', 'hint');
    const last = p.list[p.list.length - 1];
    line.append(el('strong', '', p.name), `: ${conclusions(p).join(' ')} Caminho: ${last.path} (${tookText(last)}).`);
    return line;
  }));
}
const RELIEF_NAMES = ['-', '720p', '5Mbps']; // os níveis do relief.js
const orDash = n => (n > 0 && Number.isFinite(n) ? one(n) : '-');
const COLUMNS = [
  ['tempo', m => clock(m.at)],
  ['Mbps', m => one(m.mbps)], ['alvo', m => one(m.target)], ['pedido', m => m.want],
  ['tela', m => Math.round(m.source)], ['envia', m => Math.round(m.fps)], ['mostra', m => m.seen ? Math.round(m.seen.fps) : '-'],
  ['altura', m => m.height], ['prepara', m => one(m.encode)], ['decodifica', m => m.seen ? one(m.seen.decode) : '-'],
  ['ida-volta', m => Math.round(m.rtt)], ['perda%', m => one(m.loss * 100)], ['reenvios', m => m.again],
  ['travou', m => m.seen && m.seen.freezes ? `${m.seen.freezes}x${one(m.seen.frozen)}s` : '-'], ['descartou', m => m.seen ? m.seen.dropped : '-'],
  ['espera', m => m.seen ? Math.round(m.seen.delay) : '-'], ['escondida', m => m.seen && m.seen.hidden ? 'sim' : '-'], ['limitado-por', m => m.limit],
  ['estimativa', m => orDash(m.room)], ['limite-app', m => orDash(m.wall)], ['piso', m => orDash(m.floor)], ['segura', m => m.holds || '?'],
  ['alívio', m => RELIEF_NAMES[m.level] || '-']
];
const table = list => [COLUMNS.map(([name]) => name), ...list.map(m => COLUMNS.map(([, value]) => String(value(m))))]
  .map(cells => cells.map((c, i) => c.padStart(COLUMNS[i][0].length + 2)).join('')).join('\r\n');

async function diagnosisReport() {
  const { current } = await getJson('/update').catch(() => ({})), q = qp();
  const text = [
    `Diagnóstico do Peagate ${current || ''}`.trim(), new Date(diagStart).toLocaleString('pt-BR'),
    `Ajustes: ${q.kbps / 1000} Mbps, ${q.fps} fps, resolução ${q.res || 'original'}, ${q.codec}, modo ${q.mode}`,
    `Técnicos: som ${q.audio / 1000} kbps, reserva ${q.buffer} ms, segurar qualidade ${q.hold ? 'sim' : 'não'}, caminho ${q.route}`,
    `Pessoas que assistiram: ${diagnosis.size}`, `Captura da tela: ${diagCapture}`, `Navegador interno: ${(navigator.userAgent.match(/Chrome\/\d+/) || ['?'])[0]}`
  ];
  for (const p of diagnosis.values()) {
    const last = p.list[p.list.length - 1];
    text.push('', `===== ${p.label} =====`, ...conclusions(p), `Caminho: ${last.path}. Formato: ${last.codec} (${last.encoder}). Ida e volta normal: ${Math.round(analyse(p).usualRtt)} ms.`, 'Caminhos usados:', ...paths(p).map(line => '  ' + line), ...(p.back ? ['Voltar do Radmin para o direto:', ...p.back.map(line => '  ' + line)] : []), '', table(p.list));
  }
  text.push('', 'tela, envia e mostra são quadros por segundo. prepara, decodifica, ida-volta e espera são milissegundos.',
    'estimativa (a internet, segundo o Chrome), limite-app e piso são Mbps. segura diz o que impede de enviar mais:',
    'Chrome (a estimativa dele), limite (o do app), degrau (o app ainda está subindo), divisão (entre as pessoas), alívio ou - (nada).',
    'alívio é a imagem mais leve para quem não acompanha: 720p (com 30 fps e até 10 Mbps) ou, se não bastar, 5Mbps.');
  return text.join('\r\n');
}
$('diagSave').onclick = async () => {
  const link = el('a'), pad = n => String(n).padStart(2, '0'), d = new Date();
  link.href = URL.createObjectURL(new Blob(['\ufeff' + await diagnosisReport()], { type: 'text/plain' }));
  link.download = `Peagate-diagnostico-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};
showDiagnosis();
