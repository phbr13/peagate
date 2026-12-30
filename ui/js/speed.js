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

// O teto e o piso vão na resposta de quem assiste, que é reaplicada só deste lado. Eles valem para
// a conexão toda, mas vão na parte do som: na do vídeo, cada mudança religava o codificador da
// placa e a imagem parava por meio segundo.
function limited({ answer, ceiling, floor }) {
  const limits = `;x-google-min-bitrate=${floor};x-google-max-bitrate=${Math.round(ceiling / 1000)}`;
  return { type: 'answer', sdp: answer.replace(/a=fmtp:[^\r]*stereo=1[^\r]*/, line => line + limits) };
}
async function setLimits(pc, limits) {
  Object.assign(pc.speed, limits);
  await pc.setLocalDescription(await pc.createOffer());
  await pc.setRemoteDescription(limited(pc.speed));
}
async function applyAnswer(pc, sdp) {
  pc.speed = {
    answer: sdp, ceiling: 2 * ceilingFor(startKbps()), floor: 0, // o que está valendo
    sent: 0, lost: 0, rest: SPEED_REST[0], next: 0, // degraus do teto
    seen: [], rtts: [], measured: 0, flow: [], losing: false, best: 0, hold: 0, // piso
    wall: 0, rates: [], hitAt: -Infinity, patience: WALL_REST[0], wallNext: 0, wallStep: 0, tried: false, // limite
    hits: [], own: null, // perda que não depende do envio
    kbps: 0, tight: -Infinity // divisão entre as pessoas
  };
  await pc.setRemoteDescription(limited(pc.speed));
}

// Um engasgo de meio segundo no Wi-Fi faz o Chrome achar que a internet acabou: numa rede de
// 30 Mbps ele caía para menos de 1 e quase não voltava. O piso não deixa: é uma parte do que a
// conexão já provou que aguenta, e só cede se os pacotes se perderem ou se o atraso não passar.
const FLOOR_PART = 0.75;
const FLOOR_MIN = 1500; // kbps; com internet fraca o Chrome se ajusta melhor sozinho
const FLOOR_WINDOW = 4; // medições seguidas (uns 3 s)
const FLOOR_LOSS = 0.05;
const BIG_LOSS = 0.25; // a internet piorou mesmo: vale só o que chega agora
const LATE = 0.25; // segundos de atraso acima do normal
const FLOOR_REST = 6000; // ms sem subir o piso depois de um aperto
const LATE_COUNT = 3; // medidas novas seguidas; numa parada curta, o Chrome repete a mesma medida velha
function findFloor(s, out, back, now) {
  if (back.roundTripTimeMeasurements !== s.measured) {
    s.measured = back.roundTripTimeMeasurements;
    s.rtts = [...s.rtts, back.roundTripTime || 0].slice(-60);
  }
  s.seen.push({ t: out.timestamp, bytes: out.bytesSent, sent: out.packetsSent, lost: back.packetsLost });
  if (s.seen.length > 60) s.seen.shift();
  if (s.seen.length <= FLOOR_WINDOW) return s.floor;
  const z = s.seen[s.seen.length - 1], a = s.seen[s.seen.length - 1 - FLOOR_WINDOW];
  const lossOf = (from, to) => (to.lost - from.lost) / Math.max(1, to.sent - from.sent);
  const kbps = (z.bytes - a.bytes) * 8 / (z.t - a.t), loss = lossOf(a, z);
  // um soluço perde pacotes numa metade só; internet cheia perde nas duas
  const middle = s.seen[s.seen.length - 1 - FLOOR_WINDOW / 2];
  const losing = Math.min(lossOf(a, middle), lossOf(middle, z)) > FLOOR_LOSS;
  // o que chegou do outro lado; numa queda, vale o melhor dos últimos segundos
  const arrived = kbps * (1 - Math.max(loss, 0));
  s.flow = [...s.flow, arrived].slice(-FLOOR_WINDOW - 1);
  const normal = Math.min(...s.rtts);
  const late = s.rtts.length > LATE_COUNT && s.rtts.slice(-LATE_COUNT).every(x => x > normal + LATE);
  s.losing = lossOf(middle, z) > LOSS_LIMIT;
  if (losing || late) {
    s.kbps = loss > BIG_LOSS || late ? arrived : Math.max(...s.flow);
    s.tight = now;
    shareUpload(now);
    if (now < s.hold - FLOOR_REST + 1500) return s.floor; // acabou de baixar: espera fazer efeito
    s.hold = now + FLOOR_REST;
    s.best = Math.min(s.best || Infinity, s.kbps) * 0.7;
  } else if (now > s.hold && loss < LOSS_LIMIT) s.best = Math.max(s.best, kbps);
  else if (!s.best) s.best = arrived * 0.7; // o começo é turbulento, mas isto já chegou
  const floor = Math.round(Math.min(s.best, wantKbps()) * FLOOR_PART);
  return floor < FLOOR_MIN ? 0 : floor;
}

// ---------- lembrar do limite ----------
// O túnel do Radmin costuma aguentar uns 5 Mbps. O app subia até lá, perdia pacotes, travava, caía
// pela metade e subia de novo, a cada 15 s. Agora ele para um pouco antes de onde os pacotes se
// perderam, e só tenta passar depois de um tempo, que aumenta a cada tentativa que falha.
const WALL_PART = 0.85;
const WALL_DROP = 0.9; // recua no máximo isto por vez: a perda pode ser só um soluço do Wi-Fi
const WALL_OTHER = 0.6; // abaixo desta parte do limite, a perda teve outro motivo
const WALL_REST = [8000, 120000]; // ms até tentar passar do limite
const WALL_STEP = [4000, 1500]; // ms entre um aumento e outro, cada vez menores se der certo
const WALL_GROWTH = 1.15;
const WALL_MIN = 800; // kbps

// Uma conexão pode ter engasgos próprios, a cada 4 a 6 s, enviando muito ou pouco. O limite tomava
// cada um por excesso e só descia: entre duas casas, foi de 5 para 0,5 Mbps em 4 minutos.
// Então, se o envio caiu e a perda não, o limite é largado, e só volta se a perda passar do normal dela.
const HIT_WINDOW = 12000; // ms em que a perda é medida: pega dois engasgos ou mais
const HIT_COUNT = 6; // perdas seguidas: as três primeiras são comparadas com as três últimas
const HIT_LOWER = 0.92; // quanto o envio precisa ter caído para a comparação valer
const HIT_SAME = 0.7; // a perda precisa cair abaixo disto para o limite estar ajudando
const HIT_FORGET = 30000; // ms sem perdas: a conexão melhorou, e tudo recomeça
const OWN_MORE = 1.6; // perda acima disto, mais OWN_EXTRA, já não é só da conexão
const OWN_EXTRA = 0.015;
function recentLoss(s) {
  const z = s.seen[s.seen.length - 1], a = s.seen.find(x => x.t >= z.t - HIT_WINDOW);
  return { loss: Math.max(0, z.lost - a.lost) / Math.max(1, z.sent - a.sent), kbps: (z.bytes - a.bytes) * 8 / Math.max(1, z.t - a.t) };
}
// anota a perda de agora e diz se ela é da própria conexão, e não do que é enviado
function isOwnLoss(s) {
  const now = recentLoss(s);
  if (s.own !== null && now.loss <= s.own * OWN_MORE + OWN_EXTRA) return true;
  s.hits = [...s.hits, now].slice(-HIT_COUNT);
  if (s.hits.length < HIT_COUNT) return false;
  const mean = (list, key) => list.reduce((sum, h) => sum + h[key], 0) / list.length;
  const first = s.hits.slice(0, HIT_COUNT / 2), last = s.hits.slice(HIT_COUNT / 2);
  if (mean(last, 'kbps') > mean(first, 'kbps') * HIT_LOWER || mean(last, 'loss') < mean(first, 'loss') * HIT_SAME) return false;
  s.own = mean(last, 'loss');
  s.hits = [];
  s.wall = 0;
  s.next = 0; // o teto também pode subir já
  s.rest = SPEED_REST[0];
  return true;
}
function findWall(s, now) {
  if (!s.flow.length) return;
  if (now - s.hitAt > HIT_FORGET) { s.hits = []; s.own = null; }
  s.rates = [...s.rates, s.flow[s.flow.length - 1]].slice(-40);
  if (s.losing) {
    if (now - s.hitAt < 4000) return; // ainda é a mesma perda
    if (now - s.hitAt > 2 * WALL_REST[1]) s.patience = WALL_REST[0];
    s.hitAt = now;
    if (isOwnLoss(s)) return;
    // a conexão piorou por outro motivo: o limite continua valendo
    if (Math.max(...s.flow) < s.wall * WALL_OTHER) return;
    // o que passava bem até agora: três quartos das medições ficaram abaixo disto
    const usual = [...s.rates].sort((a, b) => a - b)[Math.floor(s.rates.length * 0.75)];
    s.wall = Math.max(Math.max(...s.flow, usual) * WALL_PART, s.wall * WALL_DROP, WALL_MIN);
    s.wallNext = now + s.patience;
    if (s.tried) s.patience = Math.min(s.patience * 2, WALL_REST[1]);
    s.tried = false;
    s.wallStep = WALL_STEP[0];
  } else if (s.wall && now > s.wallNext) {
    s.wall *= WALL_GROWTH;
    s.tried = true;
    s.wallNext = now + s.wallStep;
    s.wallStep = Math.max(s.wallStep / 2, WALL_STEP[1]);
    if (s.wall > qp().kbps) s.wall = 0;
  }
}
const limitKbps = pc => Math.min(wantKbps(), pc.speed && pc.speed.wall || Infinity);

// ---------- dividir a internet ----------
// Cada conexão disputa a internet sozinha, e uma pessoa acabava com quase tudo. Quando todas
// apertam ao mesmo tempo, o limite é o envio deste PC: aí ele é dividido em partes iguais.
// Se só uma aperta, o problema é a internet dela, e as outras não perdem nada.
const TOGETHER = 4000; // ms
const POOL_PART = 0.85;
const POOL_GROWTH = 1.02; // a cada SPEED_STEP
let pool = 0, poolAt = 0, poolUsed = 0; // kbps para todos juntos; 0 = sem limite
const wantKbps = () => (pool && peers.size > 1 ? Math.min(qp().kbps, pool / peers.size) : qp().kbps);
function shareUpload(now) {
  const all = [...peers.values()].map(pc => pc.speed);
  if (all.length < 2 || now - poolAt < TOGETHER || !all.every(s => s && now - s.tight < TOGETHER)) return;
  pool = all.reduce((sum, s) => sum + s.kbps, 0) * POOL_PART;
  poolAt = now;
}
function growUpload(now) {
  if (pool && now - poolAt > FLOOR_REST) pool *= POOL_GROWTH;
  if (peers.size < 2 || pool > qp().kbps * peers.size) pool = 0;
  if (Math.abs(pool - poolUsed) <= poolUsed * 0.05) return;
  poolUsed = pool;
  peers.forEach(pc => applyParams(pc));
}

// A placa de vídeo manda mais Mbps do que o pedido, às vezes quase o dobro, dependendo da imagem.
// Sem corrigir, ela passa do valor escolhido e, pior, entope uma internet justa.
// Então o exagero é medido (over) e descontado, tanto do valor escolhido quanto do que cabe (room).
const OVER_START = 1.5; // palpite até a primeira medição
const OVER_MAX = 2.5;
// quanto da internet estimada usar: sem perdas, um pouco além, porque a estimativa do Chrome só
// sobe se mais dados passarem; com perdas, um pouco menos
const ROOM_CLEAN = 1.4;
const ROOM_LOSING = 0.95;
async function holdBitrate(pc, out, pair) {
  const seen = pc.sent = [...(pc.sent || []), { ts: out.timestamp, bytes: out.bytesSent, target: out.targetBitrate / 1000 }].slice(-3);
  const targets = seen.map(x => x.target), low = Math.min(...targets), a = seen[0], z = seen[seen.length - 1];
  // se o pedido mudou agora, o codificador ainda está se acomodando
  if (seen.length === 3 && Math.max(...targets) < low * 1.25) {
    const over = (z.bytes - a.bytes) * 8 / (z.ts - a.ts) / ((a.target + seen[1].target) / 2);
    pc.over = Math.min(Math.max(((pc.over || OVER_START) + over) / 2, 1), OVER_MAX);
  }
  pc.room = pair && pair.availableOutgoingBitrate ? pair.availableOutgoingBitrate / 1000 * (pc.speed.losing ? ROOM_LOSING : ROOM_CLEAN) : Infinity;
  if (Math.abs(askKbps(pc) / pc.asked - 1) < 0.05) return;
  await applyParams(pc);
}
const askKbps = pc => Math.min(limitKbps(pc), pc.room || Infinity) / (pc.over || OVER_START);

// Depois de um aperto, o Chrome volta a aumentar a imagem um degrau a cada 10 s, mesmo com internet
// sobrando. Trocar por um instante o que ele deve preservar apaga os degraus de uma vez.
const GROW_PART = 0.7; // quanto dos Mbps escolhidos já precisa ter voltado...
const GROW_ENOUGH = 9000; // ...ou isto, em kbps, que já sustenta a imagem inteira
const GROW_WAIT = 3000; // ms seguidos assim
const GROW_REST = 10000;
async function growImage(pc, out, now) {
  const track = videoTrack(), full = track && (track.own ? track.own.height : track.getSettings().height);
  const recovered = out.targetBitrate / 1000 > Math.min(wantKbps() * GROW_PART, GROW_ENOUGH) / (pc.over || OVER_START) && !pc.speed.losing;
  if (!full || !recovered || out.frameHeight > full / encodingFor().scaleResolutionDownBy * 0.9) { pc.smallAt = 0; return; }
  pc.smallAt = pc.smallAt || now;
  if (now - pc.smallAt < GROW_WAIT) return;
  pc.smallAt = now + GROW_REST;
  await applyParams(pc, 'maintain-resolution');
  await applyParams(pc);
}

async function speedUp(pc) {
  const s = pc.speed, now = performance.now();
  if (!s || pc.connectionState !== 'connected' || pc.signalingState !== 'stable') return;
  let out, back, pair;
  (await pc.getStats()).forEach(r => {
    if (r.type === 'candidate-pair' && r.nominated) pair = r;
    if (r.kind !== 'video') return;
    if (r.type === 'outbound-rtp') out = r;
    if (r.type === 'remote-inbound-rtp') back = r;
  });
  if (!out || !out.targetBitrate) return;
  await holdBitrate(pc, out, pair);
  await growImage(pc, out, now);
  // refazer os limites custa um pouco, então só quando a diferença vale a pena
  const proven = back ? findFloor(s, out, back, now) : 0, floor = qp().hold ? Math.min(proven, Math.round(limitKbps(pc) * FLOOR_PART)) : 0;
  if (back) findWall(s, now);
  if (floor < s.floor * 0.85 || floor > s.floor * 1.2) await setLimits(pc, { floor });

  const sent = out.packetsSent - s.sent, lost = (back ? back.packetsLost : 0) - s.lost;
  s.sent = out.packetsSent;
  s.lost += lost;
  if (lost > sent * LOSS_LIMIT && s.own === null) { // a perda da própria conexão não segura o teto
    s.next = now + s.rest;
    s.rest = Math.min(s.rest * 2, SPEED_REST[1]);
  }
  const top = ceilingFor(limitKbps(pc));
  if (s.ceiling > top * 1.05) return setLimits(pc, { ceiling: top });
  if (now < s.next || s.ceiling >= top && out.targetBitrate > limitKbps(pc) / (pc.over || OVER_START) * 700) return;
  // já no alto e ainda devagar: um tiquinho a mais basta para medir de novo
  const bps = s.ceiling < top ? Math.min(Math.max(out.targetBitrate, s.ceiling) * 2, top) : s.ceiling + 1000;
  if (s.ceiling >= top) s.next = now + SPEED_REST[0];
  await setLimits(pc, { ceiling: bps });
}
setInterval(() => {
  peers.forEach(pc => speedUp(pc).catch(() => {})); // saiu no meio: tudo bem
  growUpload(performance.now());
}, SPEED_STEP);
