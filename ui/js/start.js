// Liga tudo. Vem por último: as outras partes já estão carregadas.

// sem o Radmin não há como os amigos chegarem: mostra como instalar e espera
// (o guia continua aberto para leitura, porque é ele que ensina a instalar)
let radmin = false, misses = 0;
const MAX_MISSES = 4; // conferências seguidas; menos que isso é só uma piscada
const LOST = 'O Radmin VPN desligou. Quem está ligado direto continua vendo. Os outros voltam sozinhos quando ele ligar.';
let beforeLost = ''; // o que a linha de estado dizia antes disso
function showGate() {
  // no ar ou assistindo, o portão não cobre a tela: a ligação pode voltar
  const open = radmin || !!stream || !pane('guide').hidden || !$('screens').hidden;
  show('gate', !open);
  $('app').classList.toggle('ready', open);
}
async function checkRadmin() {
  let on = false;
  try {
    const info = await getJson('/host-info');
    on = info.radmin;
    if (on) $('link').value = info.link;
  } catch {}
  misses = on ? 0 : misses + 1;
  if (!on && radmin && misses < MAX_MISSES) return;
  if (stream && radmin !== on) radminChanged(on);
  radmin = on;
  showGate();
  if (radmin) return;
  $('gatetxt').textContent = 'Conecte o Radmin VPN';
  show('gateHelp', true);
  show('getRadmin', true);
  show('gateGuide', true);
}
function radminChanged(on) {
  if (!on) {
    beforeLost = $('status').textContent;
    say(LOST);
    notify(LOST, () => switchTab('share'));
  } else if ($('status').textContent === LOST) say(beforeLost);
}
$('gateGuide').onclick = () => switchTab('guide');
$('getRadmin').onclick = $('guideRadmin').onclick = () => window.open('https://www.radmin-vpn.com/');

say(IDLE);
// o programa reabriu a janela depois de ela travar (main.js)
if (location.search === '?travou') {
  const text = 'O Peagate teve um problema e reabriu a janela. Se você estava transmitindo, comece de novo.';
  history.replaceState(null, '', location.pathname);
  say(text);
  notify(text, () => switchTab('share'));
}
connect();
checkRadmin();
refreshSource();
refreshStill();
loadBanned();
loadFriends().then(pollFriendsStatus);
pollUpdate();

setInterval(checkRadmin, 3000);
setInterval(pollFriendsStatus, 2500);
setInterval(pollStats, 2000);
