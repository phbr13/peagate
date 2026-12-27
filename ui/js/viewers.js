// Quem está assistindo, e a conexão da janela com o programa (src/server.js).
const WAITING = 'Esperando você começar';
const rows = new Map(); // id -> { li, stats, ip, name, self, out }; self = é este mesmo PC

// ---------- conexão com o programa ----------
let ws = null;
const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

const ON_MESSAGE = {
  'viewer-join': m => { addRow(m); viewerCame(m); },
  'viewer-left': m => { viewerGone(rows.get(m.id)); removeViewer(m.id); },
  'audio-info': m => onAudioInfo(m.text),
  signal: m => onSignal(m)
};
function connect() {
  ws = new WebSocket(`ws://${location.host}/ws?role=host`);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = e => {
    if (typeof e.data !== 'string') { // som do PC
      if (audioNode) audioNode.port.postMessage(e.data, [e.data]);
      return;
    }
    const m = JSON.parse(e.data);
    return ON_MESSAGE[m.type](m);
  };
  ws.onopen = () => {
    if (!stream) return;
    tx({ type: 'live' }); // voltou de uma queda no meio da transmissão
    if (audioNode) startCapture();
  };
  // quem assistia volta sozinho em seguida e entra na lista de novo
  ws.onclose = () => {
    rows.forEach((r, id) => { viewerGone(r); removeViewer(id); });
    setTimeout(connect, 500);
  };
}

// ---------- avisos de entrada e saída ----------
// Se a conexão de alguém pisca, a pessoa sai e volta em seguida: nesse caso não avisa nada
const BLINK = 2500;
const leaving = new Map(); // ip -> timer
function viewerCame(m) {
  if (leaving.has(m.ip)) {
    clearTimeout(leaving.get(m.ip));
    leaving.delete(m.ip);
    return;
  }
  if (!prefs.notifyJoin || m.self) return;
  play('join');
  notify(m.name + ' entrou na sua transmissão.', () => switchTab('share'));
}
function viewerGone(r) {
  if (!r || !prefs.notifyJoin || r.self) return;
  clearTimeout(leaving.get(r.ip));
  leaving.set(r.ip, setTimeout(() => {
    leaving.delete(r.ip);
    play('leave');
    if (document.hasFocus()) toast(r.name + ' saiu da sua transmissão.'); // em segundo plano, só o som
  }, r.out ? 0 : BLINK));
}

// ---------- lista ----------
function kick(id, ban) {
  if (rows.has(id)) rows.get(id).out = true; // foi de propósito: avisa sem esperar
  tx({ type: 'kick', id, ban });
}
function addRow({ id, ip, name, self }) {
  const li = el('li', 'viewer'), stats = el('small', 'stats'), acts = el('div', 'acts');
  const out = btn('Tirar', () => kick(id, false), 'quiet danger sm');
  out.title = 'A pessoa sai, mas pode voltar pelo link';
  acts.append(out);
  if (!self) acts.append(btn('Bloquear', async () => {
    if (!await ask(`Bloquear ${name}? Essa pessoa sai agora e não consegue voltar. Se mudar de ideia, é só desbloquear em Amigos.`, 'Bloquear')) return;
    kick(id, true);
    setTimeout(loadBanned, 300);
  }, 'quiet danger sm'));
  li.append(nameBlock(name, ip, stats), acts);
  $('list').append(li);
  rows.set(id, { li, stats, ip, name, self, out: false });
  if (stream) startPeer(id);
  refreshViewers();
}
function removeViewer(id) {
  closePeer(id);
  if (rows.has(id)) rows.get(id).li.remove();
  rows.delete(id);
  refreshViewers();
}
function refreshViewers() {
  show('listEmpty', !rows.size);
  $('listTitle').textContent = 'Assistindo agora' + (rows.size ? ` (${rows.size})` : '');
  if (!stream) rows.forEach(r => { r.stats.textContent = WAITING; r.stats.title = ''; });
  refreshOnAir();
}
// lembrete de que está no ar, para quando a pessoa está em outra seção
function refreshOnAir() {
  show('onair', stream && !shareVisible());
  $('onairTxt').textContent = `No ar, ${rows.size} assistindo`;
}
