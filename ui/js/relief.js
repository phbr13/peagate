// Deixa a imagem mais leve só para quem não está acompanhando.
// Num celular, com a internet perfeita, abrir cada quadro passou de 9 para 45 ms depois de um minuto:
// ele mostrava 22 dos 51 quadros por segundo, e a imagem atrasou até 8 s. Em 720p a 30, acompanhou.
// Tudo cai junto: só com menos quadros, ainda em 1080p, ele levava 45 ms em cada um e afundava igual.
// Em 720p, cada quadro levou 16 ms com mais de 18 Mbps e 11 com 10 a 14. Com 10, não fica granulado.
const RELIEF_LEVELS = [{}, { fps: 30, height: 720, kbps: 10000 }, { fps: 30, height: 720, kbps: 5000 }];
const RELIEF = {
  settle: 5000, // ms até valer medir de novo: os quadros que já tinham saído ainda estão chegando
  window: 3, enough: 2, // atrasou em 2 das últimas 3 medições (uma a cada 2 s)
  rest: [180000, 1800000], // ms bem até tentar melhorar: dobra a cada tentativa que falha
  doubt: 10000, trySettle: 2000, // ms: no começo de uma tentativa, o primeiro sinal de cansaço já basta
  trial: 180000 // ms na imagem inteira para a melhora valer: aquele celular só cansou depois de 1 minuto
};
const BUSY = 0.9; // parte do tempo que o aparelho passa abrindo quadros; perto de 1, não sobra nada
const BUSY_FREE = 0.6; // abaixo disto dá para tentar melhorar
const SHOWN_PART = 0.8;
const BEHIND_DELAY = 500; // ms além da reserva escolhida
const RELIEF_MOVING = 10; // com menos quadros que isso, a tela está quase parada

const reliefs = new Map(); // ip -> como a pessoa está; continua valendo se ela sair e voltar
function reliefFor(ip) {
  if (!reliefs.has(ip)) reliefs.set(ip, { level: 0, recent: [], badAt: 0, changedAt: 0, waitUntil: 0, tried: false, rest: RELIEF.rest[0] });
  const r = reliefs.get(ip);
  r.recent = [];
  r.waitUntil = performance.now() + RELIEF.settle; // o começo da conexão é turbulento
  return r;
}
// o que vale em cada nível, sem nunca passar do que foi escolhido nos ajustes
function relieved(level, height) {
  const { fps, res, kbps } = qp(), l = RELIEF_LEVELS[level];
  return { fps: Math.min(fps, l.fps || Infinity), height: Math.min(res || Infinity, height, l.height || Infinity), kbps: Math.min(kbps, l.kbps || Infinity) };
}
// pula os níveis que não mudam nada: quem já transmite a 30 vai direto para o tamanho
function nextLevel(level, step, height) {
  const key = l => JSON.stringify(relieved(l, height)), now = key(level);
  for (let l = level + step; RELIEF_LEVELS[l]; l += step) if (key(l) !== now) return l;
  return level;
}

const busyPart = m => m.seen.decode * m.fps / 1000;
// O tempo de abrir sozinho não basta: alguns aparelhos abrem vários quadros juntos e acompanham bem.
// E o atraso sozinho pode ser da internet.
const isBehind = m => !!m.seen && !m.seen.hidden && m.fps >= RELIEF_MOVING && busyPart(m) > BUSY
  && (m.seen.fps < m.fps * SHOWN_PART || m.seen.delay > qp().buffer + BEHIND_DELAY);

// m: a medição desta pessoa, que o diagnóstico já faz a cada 2 s
async function relieve(pc, m, height, now = performance.now()) {
  const r = pc.relief;
  if (!r || !m.seen || m.seen.hidden || m.fps < RELIEF_MOVING || now < r.waitUntil) return;
  const behind = isBehind(m);
  r.recent = [...r.recent, behind].slice(-RELIEF.window);
  if (behind) r.badAt = now;
  const change = async (level, tried) => {
    Object.assign(r, { level, tried, recent: [], changedAt: now, waitUntil: now + (tried ? RELIEF.trySettle : RELIEF.settle) });
    pc.smallAt = 0; // o growImage volta a cuidar do tamanho
    await applyParams(pc);
  };
  // esperar o atraso aparecer custava 10 s de imagem ruim a cada tentativa
  const doubtful = r.tried && now - r.changedAt < RELIEF.doubt && busyPart(m) > BUSY;
  if (doubtful || r.recent.filter(Boolean).length >= RELIEF.enough) {
    const level = nextLevel(r.level, 1, height);
    if (level === r.level) return; // já está no mais leve
    if (r.tried) r.rest = Math.min(r.rest * 2, RELIEF.rest[1]);
    return change(level, false);
  }
  if (!r.level) {
    if (r.tried && now - r.changedAt > RELIEF.trial) Object.assign(r, { tried: false, rest: RELIEF.rest[0] });
    return;
  }
  if (now - Math.max(r.badAt, r.changedAt) < r.rest || busyPart(m) > BUSY_FREE) return;
  const better = nextLevel(r.level, -1, height);
  await change(better === r.level ? 0 : better, true); // os ajustes mudaram e já não há o que aliviar
}
