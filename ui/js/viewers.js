// Quem está assistindo: a lista e os avisos de quem entra e sai.
const WAITING = 'Esperando você começar';
const rows = new Map(); // id -> { li, stats, ip, name, self, out, silent }; self = é este mesmo PC; silent: direct.js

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
// o vídeo para já, antes de o programa responder
function kick(id) {
  if (rows.has(id)) rows.get(id).out = true; // foi de propósito: avisa sem esperar
  closePeer(id, 'kicked');
  tx({ type: 'kick', id });
}
async function ban(ip, name) {
  rows.forEach((r, id) => {
    if (r.ip !== ip || r.self) return;
    r.out = true;
    closePeer(id, 'banned');
  });
  const r = await command('/ban', { ip, name }); // pela conexão da janela, um pedido perdido passaria calado
  if (r && !r.ok) toast(TROUBLE);
  loadBanned();
}
function addRow({ id, ip, name, self }) {
  const li = el('li', 'viewer'), stats = el('small', 'stats'), acts = el('div', 'acts');
  const out = btn('Tirar', () => kick(id), 'quiet danger sm');
  out.title = 'A pessoa sai, mas pode voltar pelo link';
  acts.append(out);
  if (!self) acts.append(btn('Bloquear', async () => {
    if (!await ask(`Bloquear ${name}? Essa pessoa sai agora e não consegue voltar. Se mudar de ideia, é só desbloquear em Amigos.`, 'Bloquear')) return;
    ban(ip, name);
  }, 'quiet danger sm'));
  li.append(nameBlock(name, ip, stats), acts);
  $('list').append(li);
  rows.set(id, { li, stats, ip, name, self, out: false });
  if (stream) startPeer(id);
  refreshViewers();
}
// o único caminho para sair da lista, e ele sempre fecha o vídeo
function removeViewer(id, why) {
  closePeer(id, why);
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
