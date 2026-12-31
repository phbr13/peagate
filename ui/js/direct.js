// O canal direto com cada pessoa e o que acontece quando só a conexão de sinais cai.
// O vídeo não depende dos sinais: se eles caírem, quem assiste continua vendo. Por isso, quem manda
// no corte é este PC: ele fecha a ligação na hora, sem esperar o outro lado (removeViewer e closePeer).

// ---------- o canal ----------
// Leva para lá o motivo do corte, e traz só dois tipos de recado: como a imagem está chegando e a despedida.
const TALK = { size: 1000, count: 60, time: 10000 }; // o normal são 5 recados a cada 10 s
function openTalk(id, pc) {
  const talk = pc.talk = pc.createDataChannel('avisos');
  pc.ondatachannel = () => kick(id); // a nossa página nunca abre outro
  let since = 0, count = 0;
  talk.onmessage = ({ data }) => {
    const now = performance.now();
    if (now - since > TALK.time) { since = now; count = 0; }
    count++;
    let m = null;
    if (typeof data === 'string' && data.length <= TALK.size) try { m = JSON.parse(data); } catch {}
    // vem da rede: exagerou ou mandou o que não existe, sai
    const known = !!m && typeof m === 'object' && (m.bye === true || !!m.seen && typeof m.seen === 'object');
    if (!known || count > TALK.count) { talk.onmessage = null; return kick(id); }
    if (m.bye) { if (peers.get(id) === pc) gone(id); } else noteSeen(pc, m.seen);
  };
}
// conta o motivo pelo canal; quem corta de verdade é o close() que vem em seguida
function lastWord(pc, why) {
  try { if (why && pc.talk && pc.talk.readyState === 'open') pc.talk.send(JSON.stringify({ end: why })); } catch {}
}

// ---------- sem sinais ----------
// silent: a pessoa está sem sinais, só com o vídeo. okAt: a última vez em que o vídeo dela estava bem
const SILENT_TIME = 6000; // ms sem vídeo e sem sinais até sair da lista; o Chrome leva uns 5 s para notar a queda
const hasVideo = id => peers.has(id) && peers.get(id).connectionState === 'connected';
const gone = id => tx({ type: 'gone', id }); // o programa tira da lista e responde com viewer-left
function wentSilent({ id }) {
  const r = rows.get(id);
  if (!r || !hasVideo(id)) return gone(id);
  Object.assign(r, { silent: true, okAt: performance.now() });
}
// os sinais voltaram; n é a ligação que a página ainda tem
function cameBack({ id, n }) {
  const r = rows.get(id), pc = peers.get(id);
  if (!r) return;
  const redo = r.redo;
  r.silent = r.redo = false;
  if (!stream) return tx({ type: 'signal', to: id, data: { end: 'stopped' } });
  if (redo) return startPeer(id);
  if (pc && pc.next && pc.next.offerId === n) return useNext(id, pc); // trocou de caminho bem na queda
  if (!hasVideo(id) || pc.offerId !== n) return remake(id);
  tx({ type: 'signal', to: id, data: { n, buffer: qp().buffer } });
}
// refazer a ligação a pedido do outro lado pesa neste PC: quem insiste demais sai
const REMAKE = { count: 10, time: 10000 };
const remakes = new Map(); // ip -> quando; por IP, para sair e voltar não zerar a conta
function remake(id) {
  const r = rows.get(id), now = performance.now();
  if (!r) return;
  const times = [...(remakes.get(r.ip) || []).filter(t => now - t < REMAKE.time), now];
  remakes.set(r.ip, times);
  return times.length > REMAKE.count ? kick(id) : startPeer(id);
}
setInterval(() => {
  const now = performance.now();
  rows.forEach((r, id) => {
    if (!r.silent) return;
    if (hasVideo(id)) r.okAt = now; else if (now - r.okAt > SILENT_TIME) gone(id);
  });
  // ninguém assiste sem aparecer na lista
  peers.forEach((_, id) => { if (!rows.has(id)) closePeer(id); });
}, 1000);
