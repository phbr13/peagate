// Seção Transmitir: começar, parar, escolher a tela e a prévia.
const IDLE = 'Você não está transmitindo, então ninguém vê a sua tela.';
let stream = null, starting = false;

// ---------- começar e parar ----------

async function startStream() {
  if (stream || starting) return;
  starting = true;
  say('Começando...');
  let s = null;
  try {
    s = stream = await capture();
    videoTrack().onended = stopStream;
    applyTrackHints();
    const audioError = $('audio').checked ? await addAudio(s) : '';
    if (stream !== s) return; // parou enquanto ainda começava
    resetDiagnosis();
    reliefs.clear();
    wentDirect.clear();
    setLive(true);
    play('start');
    tx({ type: 'live' });
    say(s.getAudioTracks().length ? 'Você está no ar. Ligando o som...' : audioError ? SOUND_FAILED : NO_SOUND, audioError);
    startPeers();
  } catch (e) {
    if (s) stopTracks(s);
    stream = null;
    stopAudio();
    await explainFailure(e);
  } finally { starting = false; }
}
// sem o som, a transmissão segue mesmo assim; devolve o motivo
async function addAudio(s) {
  audioLog = '';
  try { s.addTrack(await startAudio()); return ''; }
  catch (e) {
    if (stream === s) stopAudio();
    return `${e.name}: ${e.message}`;
  }
}
const NO_CAPTURE = 'Não foi possível capturar a tela. Escolha outra tela ou janela e tente de novo.';
async function explainFailure(e) {
  const src = await refreshSource().catch(() => null);
  if (!src || !src.name || src.available) return say(NO_CAPTURE, `${e.name}: ${e.message}`);
  // o Windows não lista janelas minimizadas. A escolha continua: trocar sozinho para o monitor
  // mostraria a tela inteira a quem clicasse de novo sem ler
  say(`Não encontrei "${src.name}". Se ela estiver minimizada, abra e comece de novo. Se foi fechada, escolha outra.`);
}

function stopStream() {
  if (!stream) return;
  stopTracks(stream);
  stream = null;
  stopAudio();
  [...peers.keys()].forEach(id => closePeer(id, 'stopped'));
  tx({ type: 'stopped' });
  rows.forEach((r, id) => { if (r.silent) gone(id); }); // só tinham o vídeo
  setLive(false);
  play('stop');
  say(IDLE);
  refreshStill();
}
$('start').onclick = () => (stream ? stopStream() : startStream());
$('onairStop').onclick = stopStream;

function setLive(live) {
  $('start').textContent = live ? 'Parar transmissão' : 'Começar a transmitir';
  document.body.classList.toggle('live', live);
  // no ar, a chave liga e desliga o som na hora; se começou sem som, só na próxima
  $('audio').disabled = live && !stream.getAudioTracks().length;
  showPreview();
  refreshViewers();
  showGate();
}

// ---------- prévia ----------
// só desenha quando está à vista
function showPreview() {
  const v = $('preview'), on = !!stream && prefs.preview && shareVisible() && !document.hidden;
  show('noPreview', stream && !prefs.preview);
  show('still', !stream);
  v.hidden = !on;
  if (!on) v.srcObject = null;
  else if (!v.srcObject || v.srcObject.getVideoTracks()[0] !== videoTrack()) v.srcObject = new MediaStream([videoTrack()]);
  paceCapture();
}
// com um jogo em tela cheia por cima, desenhar a prévia seria peso à toa
document.addEventListener('visibilitychange', showPreview);
// imagem parada, atrás das grades, do que vai ser transmitido
const STILL_FRESH = 5000; // ms; tirar a foto pesa, e quem alterna entre janelas volta várias vezes
let stillAt = 0;
async function refreshStill() {
  if (stream || !shareVisible() || Date.now() - stillAt < STILL_FRESH) return;
  const at = stillAt = Date.now();
  const { thumb } = await getJson('/source?thumb=1').catch(() => ({}));
  if (at !== stillAt) return; // escolheu outra tela enquanto esta foto chegava
  if (!thumb) stillAt = 0;
  if (thumb) $('still').src = thumb; else $('still').removeAttribute('src');
}
window.addEventListener('focus', refreshStill);

// grades do portão: descem quando está parado, sobem quando entra no ar
{
  const xs = Array.from({ length: 10 }, (_, i) => 8 + i * 16);
  const path = (f, attrs) => `<path ${attrs} d="${f}"/>`;
  const vertical = xs.map(x => `M${x} 0V80`).join(''), horizontal = [10, 32, 54, 76].map(y => `M0 ${y}H160`).join('');
  const shine = xs.map(x => `M${x - 1} 0V80`).join(''), tips = xs.map(x => `M${x - 2.4} 79h4.8L${x} 90z`).join('');
  $('bars').innerHTML = path(horizontal, 'fill="none" stroke="var(--bar)" stroke-width="1.8"')
    + path(vertical, 'fill="none" stroke="var(--bar)" stroke-width="2.6"')
    + path(shine, 'fill="none" stroke="var(--stone)" stroke-width=".5"')
    + path(tips, 'fill="var(--bar)"');
}

// ---------- escolher monitor ou janela ----------
// quem sabe o que vai ser transmitido é o programa; o botão só mostra
async function refreshSource() {
  const s = await getJson('/source');
  $('sourceName').textContent = s.name || 'Monitor principal';
  return s;
}
async function chooseSource(s) {
  const r = await command('/source', { id: s.id, name: s.name });
  $('picker').close();
  if (!r) return;
  $('sourceName').textContent = s.name;
  if (stream) switchSource().catch(e => say(NO_SWITCH, `${e.name}: ${e.message}`));
  else { stillAt = 0; refreshStill(); }
}
function sourceCard(s) {
  const b = btn('', () => chooseSource(s), 'src' + (s.chosen ? ' on' : ''));
  const img = el('img'), name = el('span', '', s.name || 'Tela');
  if (s.thumb) img.src = s.thumb;
  img.alt = '';
  name.title = s.name;
  b.append(img, name);
  return b;
}
$('pickClose').onclick = () => $('picker').close();
$('pickSource').onclick = async () => {
  const grid = $('pickGrid');
  grid.textContent = 'Procurando telas e janelas...';
  $('picker').showModal();
  const list = await getJson('/sources').catch(() => []);
  grid.textContent = list.length ? '' : 'Não foi possível listar as telas. Feche esta janela e tente de novo.';
  for (const [title, items] of [['Monitores', list.filter(s => s.screen)], ['Janelas abertas', list.filter(s => !s.screen)]]) {
    if (!items.length) continue;
    const cards = el('div', 'grid');
    cards.append(...items.map(s => sourceCard(s)));
    grid.append(el('h3', '', title), cards);
  }
};
// troca o que está sendo transmitido sem derrubar quem está assistindo
const NO_SWITCH = 'Não foi possível trocar. Os seus amigos continuam vendo a tela de antes.';
async function switchSource() {
  const fresh = await capture(), old = videoTrack();
  if (!stream) return stopTracks(fresh); // parou enquanto trocava
  const changed = useTrack(fresh.getVideoTracks()[0]);
  stopTracks(new MediaStream([old]));
  await changed;
}
async function useTrack(track) {
  const old = videoTrack();
  old.onended = null;
  stream.removeTrack(old);
  stream.addTrack(track);
  track.onended = stopStream;
  showPreview();
  applyTrackHints();
  for (const pc of peers.values()) {
    const video = pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
    if (!video) continue;
    await video.sender.replaceTrack(track);
    applyParams(pc);
  }
}
