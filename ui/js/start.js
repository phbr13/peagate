// Liga tudo. Vem por último: as outras partes já estão carregadas.

// sem o Radmin não há como os amigos chegarem: mostra como instalar e espera
async function checkRadmin() {
  let radmin = false;
  try {
    const info = await getJson('/host-info');
    $('link').value = info.link;
    radmin = info.radmin;
  } catch {}
  show('gate', !radmin);
  $('app').classList.toggle('ready', radmin);
  if (radmin) return;
  $('gatetxt').textContent = 'Conecte o Radmin VPN';
  show('gateHelp', true);
  show('getRadmin', true);
  stopStream();
}
$('getRadmin').onclick = () => window.open('https://www.radmin-vpn.com/');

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
