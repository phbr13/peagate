// Barra lateral: troca de seção e telas de amigos abertas dentro do app.
const pane = name => document.querySelector(`.tabpane[data-tab=${name}]`);
const content = document.querySelector('.content');
const shareVisible = () => !content.hidden && !pane('share').hidden;

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  // a tela de um amigo ocupa o lugar do conteúdo normal
  const isScreen = name.startsWith('screen:');
  content.hidden = isScreen;
  show('screens', isScreen);
  document.querySelectorAll('.tabpane').forEach(s => { s.hidden = s.dataset.tab !== name; });
  document.querySelectorAll('.screenbox').forEach(f => { f.hidden = f.dataset.tab !== name; });
  showGate();
  showPreview();
  refreshOnAir();
  if (name === 'settings') showDiagnosis();
  if (name === 'share') { refreshStill(); pollStats(); }
}
document.querySelectorAll('.tab-btn').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

// ---------- telas abertas ----------
const CLOSE_ICON = '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const screenTabs = new Map(); // ip -> { key, row, tab, label, box, cover, frame, link, over, failed }
const friendName = ip => friendsMap[ip] || ip;
const refreshScreenLabels = () => screenTabs.forEach((s, ip) => { s.label.textContent = friendName(ip); });

// Sem resposta, o iframe ficava preto uns 20 s e depois branco. Por isso pergunta antes se o PC do
// amigo está lá, e só então abre a página. Qualquer resposta serve, então vale para todas as versões.
const ANSWER_TIME = 10000;
const answers = link => fetch(new URL('/icon.ico', link), { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(ANSWER_TIME) }).then(() => true, () => false);
const frameLoaded = frame => new Promise(done => {
  frame.addEventListener('load', () => done(true), { once: true });
  setTimeout(done, ANSWER_TIME, false);
});
async function loadScreen(ip, link) {
  const s = screenTabs.get(ip), name = friendName(ip), attempt = s.attempt = {};
  const current = () => s.attempt === attempt && screenTabs.get(ip) === s; // fechou, ou tentou de novo
  Object.assign(s, { link, over: false, failed: false });
  s.cover.hidden = false;
  s.cover.replaceChildren(el('h2', '', `Conectando a ${name}...`));
  let ok = await answers(link);
  if (!current()) return;
  if (ok) {
    s.frame.src = link;
    ok = await frameLoaded(s.frame);
    if (!current()) return;
  }
  s.failed = !ok;
  s.cover.hidden = ok;
  if (!ok) s.cover.replaceChildren(el('h2', '', name + ' não respondeu'),
    el('p', 'hint', 'O Peagate dessa pessoa pode ter fechado, ou o Radmin VPN de um de vocês está desligado.'),
    btn('Tentar de novo', () => loadScreen(ip, onlineByIp[ip] ? onlineByIp[ip].link : s.link), 'primary'));
}
function createScreen(ip) {
  const key = 'screen:' + ip;
  const row = el('div', 'tabrow'), label = el('span', 'tab-label', friendName(ip));
  const tab = btn('', () => switchTab(key), 'tab-btn');
  tab.dataset.tab = key;
  tab.append(label);
  const close = btn('', () => closeScreen(ip), 'tab-close quiet danger');
  close.title = 'Fechar tela';
  close.innerHTML = CLOSE_ICON;
  row.append(tab, close);
  $('screenTabs').append(row);

  const box = el('div', 'screenbox'), cover = el('div', 'cover'), frame = el('iframe', 'screenframe');
  box.dataset.tab = key;
  cover.setAttribute('role', 'status');
  // a página vem do PC do amigo: sem abrir janelas, baixar arquivos nem trocar a página do app
  frame.sandbox = 'allow-scripts allow-same-origin allow-forms';
  frame.allow = 'autoplay; fullscreen; picture-in-picture';
  box.append(frame, cover);
  $('screens').append(box);
  return { key, row, tab, label, box, cover, frame };
}
function openScreen(ip, link) {
  let s = screenTabs.get(ip);
  if (!s) {
    s = createScreen(ip);
    screenTabs.set(ip, s);
    loadScreen(ip, link);
    show('watching', true);
    play('enter');
  } else if (s.link !== link || s.over || s.failed) loadScreen(ip, link); // o amigo reabriu o Peagate, ou tirou você
  switchTab(s.key);
}
// a página do amigo conta quando acabou para você (true) ou quando está entrando de novo (false)
window.addEventListener('message', ({ source, data }) => {
  if (!data || typeof data.over !== 'boolean') return;
  for (const s of screenTabs.values()) if (s.frame.contentWindow === source) s.over = data.over;
});
function closeScreen(ip) {
  const s = screenTabs.get(ip);
  if (!s) return;
  s.box.remove();
  s.row.remove();
  screenTabs.delete(ip);
  play('exit');
  show('watching', screenTabs.size);
  if (s.tab.classList.contains('active')) switchTab('friends');
}
