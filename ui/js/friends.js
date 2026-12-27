// Seção Amigos: a lista, quem está no ar, os bloqueados e quem pode entrar.
let friendsMap = {}; // ip -> apelido
let friendMutual = {}; // ip -> true quando os dois lados se adicionaram
let onlineByIp = {}; // ip -> { ip, link } de quem está transmitindo
let wasLive = null; // quem estava no ar na última leitura
const isLive = ip => !!(friendMutual[ip] && onlineByIp[ip]);

function watchFriend(ip) {
  if (onlineByIp[ip]) return openScreen(ip, onlineByIp[ip].link);
  toast(friendName(ip) + ' parou de transmitir.'); // parou entre o aviso e o clique
}

// ---------- lista ----------
let toldDamaged = false;
// muda a lista e conta se não deu para gravar; devolve se a mudança vale agora
async function changeFriend(action, body) {
  const r = await command('/friends/' + action, body);
  if (r && !r.ok) toast(NOT_SAVED);
  return !!r;
}
async function loadFriends() {
  const { friends, damaged } = await getJson('/friends');
  if (damaged && !toldDamaged) toast('Parte da sua lista de amigos estava com defeito. Confira se falta alguém.');
  toldDamaged = true;
  friendsMap = Object.fromEntries(friends.map(f => [f.ip, f.nickname]));
  friendMutual = Object.fromEntries(friends.map(f => [f.ip, f.mutual]));
  $('friendList').replaceChildren(...friends.map(f => {
    const li = el('li');
    li.dataset.ip = f.ip;
    renderFriendView(li, f);
    return li;
  }));
  show('friendEmpty', !friends.length);
  refreshScreenLabels();
  paintFriends();
  renderWhitelist(await getJson('/whitelist'));
}
function renderFriendView(li, f) {
  const name = f.nickname || f.ip;
  const watch = btn('Assistir', () => watchFriend(f.ip), 'primary sm watch');
  watch.hidden = true;
  li.replaceChildren(nameBlock(name, f.ip, el('small', 'fstatus')), watch,
    btn(f.nickname ? 'Renomear' : 'Dar um nome', () => renderFriendEdit(li, f), 'quiet sm'),
    btn('Remover', async () => {
      if (!await ask(`Remover ${name} dos seus amigos?`, 'Remover')) return;
      if (await changeFriend('remove', { ip: f.ip })) loadFriends();
    }, 'quiet danger sm'));
}
function renderFriendEdit(li, f) {
  const input = el('input');
  Object.assign(input, { type: 'text', maxLength: 30, value: f.nickname || '', placeholder: 'Nome para ' + f.ip, ariaLabel: 'Nome para ' + f.ip });
  const save = btn('Salvar', async () => {
    if (await changeFriend('nickname', { ip: f.ip, nickname: input.value.trim() })) loadFriends();
  }, 'primary sm');
  input.onkeydown = e => {
    if (e.key === 'Enter') save.click();
    if (e.key === 'Escape') loadFriends();
  };
  li.replaceChildren(input, save, btn('Cancelar', loadFriends, 'quiet sm'));
  input.focus();
}
function paintFriends() {
  const ul = $('friendList');
  for (const li of ul.children) {
    const status = li.querySelector('.fstatus'), { ip } = li.dataset, live = isLive(ip);
    if (!status) continue; // em edição, pula
    status.textContent = live ? 'Transmitindo agora' : friendMutual[ip] ? 'Não está transmitindo' : 'Falta essa pessoa adicionar você também';
    li.classList.toggle('on', live);
    li.querySelector('.watch').hidden = !live;
  }
  // quem está no ar vem primeiro; só mexe se a ordem mudou e ninguém está digitando
  if (ul.contains(document.activeElement)) return;
  const now = [...ul.children], on = li => li.classList.contains('on');
  const want = [...now.filter(on), ...now.filter(li => !on(li))];
  if (want.some((li, i) => li !== now[i])) ul.append(...want);
}

// ---------- quem está no ar ----------
async function pollFriendsStatus() {
  try {
    const [{ ownIp, friends }, online] = await Promise.all([getJson('/friends'), getJson('/online')]);
    $('ownip').value = ownIp || '';
    friendMutual = Object.fromEntries(friends.map(f => [f.ip, f.mutual]));
    onlineByIp = Object.fromEntries(online.map(p => [p.ip, p]));
  } catch { onlineByIp = {}; }

  paintFriends();
  const live = Object.keys(friendMutual).filter(isLive);
  show('friendsLive', live.length);
  $('friendsLive').textContent = live.length + ' no ar';
  // na primeira leitura só anota quem já estava no ar
  if (wasLive && prefs.notifyFriend) live.filter(ip => !wasLive.includes(ip)).forEach(ip => {
    play('friend');
    notify(friendName(ip) + ' começou a transmitir.', () => watchFriend(ip));
  });
  wasLive = live;
}

// ---------- adicionar ----------
const ADD_HINT = $('addHint').textContent;
let addTimer = null;
function addHint(text, warn) {
  $('addHint').textContent = text;
  $('addHint').classList.toggle('warn', warn);
}
function addWarn(text) {
  addHint(text, true);
  clearTimeout(addTimer);
  addTimer = setTimeout(addHint, 4000, ADD_HINT, false);
}
$('addFriend').onclick = async () => {
  const input = $('newFriendIp'), ip = input.value.trim();
  if (!ip) return input.focus();
  if (ip === $('ownip').value) return addWarn('Esse é você mesmo, que solitário.');
  if (!isRadminIp(ip)) return addWarn('Os IPs do Radmin começam com 26, como 26.10.20.30. Confira os números.');
  if (ip in friendsMap) return addWarn('Esse amigo já está na sua lista.');
  if (!await changeFriend('add', { ip })) return;
  input.value = '';
  await loadFriends();
  const li = document.querySelector(`#friendList li[data-ip="${ip}"]`);
  if (li) renderFriendEdit(li, { ip, nickname: '' }); // já pergunta o nome
};
$('newFriendIp').onkeydown = e => { if (e.key === 'Enter') $('addFriend').click(); };

// ---------- bloqueados ----------
async function loadBanned() {
  const list = await getJson('/banned');
  show('bannedBox', list.length);
  $('bannedList').replaceChildren(...list.map(({ ip, name }) => {
    const li = el('li');
    li.append(nameBlock(name, ip, el('small', '', ip)), btn('Desbloquear', async () => {
      if (!await command('/unban', { ip })) return;
      loadBanned();
      toast(name + ' pode entrar de novo.');
    }, 'sm'));
    return li;
  }));
}

// ---------- quem pode entrar (o bloqueio de verdade acontece no programa) ----------
function whitelistHint(enabled, friends, allowed) {
  if (!enabled || allowed) return '';
  return friends ? 'Marque os amigos que podem entrar. Enquanto não marcar ninguém, ninguém entra.'
    : 'Para escolher, você precisa ter amigos adicionados. Por enquanto, ninguém consegue entrar.';
}
let whitelist = { enabled: true, ips: [] }; // a última que o programa confirmou
function renderWhitelist(w) {
  whitelist = w;
  const ips = Object.keys(friendsMap);
  $('wlOnly').checked = w.enabled;
  $('wlAll').checked = !w.enabled;
  show('wlList', w.enabled && ips.length);
  $('wlList').replaceChildren(...ips.map(ip => {
    const label = el('label'), check = el('input');
    label.title = ip;
    check.type = 'checkbox';
    check.checked = w.ips.includes(ip);
    check.onchange = () => setWhitelist({ ip, allowed: check.checked });
    label.append(check, el('span', '', friendName(ip)));
    return label;
  }));
  const hint = whitelistHint(w.enabled, ips.length, ips.filter(ip => w.ips.includes(ip)).length);
  $('wlHint').textContent = hint;
  show('wlHint', hint);
}
async function setWhitelist(change) {
  // redesenhar a lista tiraria o foco e a rolagem de quem está marcando vários
  const list = $('wlList'), checks = () => [...list.querySelectorAll('input')];
  const top = list.scrollTop, i = checks().indexOf(document.activeElement);
  const r = await command('/whitelist', change);
  renderWhitelist(r ? await r.json() : whitelist); // falhou: volta a mostrar o que está valendo
  list.scrollTop = top;
  if (i >= 0) checks()[i].focus({ preventScroll: true });
  if (r && !r.ok) toast(NOT_SAVED);
}
$('wlOnly').onchange = () => setWhitelist({ enabled: true });
$('wlAll').onchange = () => setWhitelist({ enabled: false });
