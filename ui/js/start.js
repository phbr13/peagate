// Liga tudo. Vem por último: as outras partes já estão carregadas.

// sem o Radmin não há como os amigos chegarem: mostra como instalar e espera
// (o guia continua aberto para leitura, porque é ele que ensina a instalar)
let radmin = false;
function showGate() {
  const open = radmin || !pane('guide').hidden;
  show('gate', !open);
  $('app').classList.toggle('ready', open);
}
async function checkRadmin() {
  let on = false;
  try {
    const info = await getJson('/host-info');
    $('link').value = info.link;
    on = info.radmin;
  } catch {}
  radmin = on;
  showGate();
  if (radmin) return;
  $('gatetxt').textContent = 'Conecte o Radmin VPN';
  show('gateHelp', true);
  show('getRadmin', true);
  show('gateGuide', true);
  stopStream();
}
$('gateGuide').onclick = () => switchTab('guide');
$('getRadmin').onclick = $('guideRadmin').onclick = () => window.open('https://www.radmin-vpn.com/');

say(IDLE);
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
