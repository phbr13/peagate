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
  document.querySelectorAll('.screenframe').forEach(f => { f.hidden = f.dataset.tab !== name; });
  showGate();
  showPreview();
  refreshOnAir();
  if (name === 'settings') showDiagnosis();
  if (name === 'share') { refreshStill(); pollStats(); }
}
document.querySelectorAll('.tab-btn').forEach(b => { b.onclick = () => switchTab(b.dataset.tab); });

// ---------- telas abertas ----------
const CLOSE_ICON = '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const screenTabs = new Map(); // ip -> { key, row, tab, label, frame, link }
const friendName = ip => friendsMap[ip] || ip;
const refreshScreenLabels = () => screenTabs.forEach((s, ip) => { s.label.textContent = friendName(ip); });

function createScreen(ip, link) {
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

  const frame = el('iframe', 'screenframe');
  frame.dataset.tab = key;
  // a página vem do PC do amigo: sem abrir janelas, baixar arquivos nem trocar a página do app
  frame.sandbox = 'allow-scripts allow-same-origin allow-forms';
  frame.allow = 'autoplay; fullscreen; picture-in-picture';
  frame.src = link;
  $('screens').append(frame);
  return { key, row, tab, label, frame, link };
}
function openScreen(ip, link) {
  let s = screenTabs.get(ip);
  if (!s) {
    s = createScreen(ip, link);
    screenTabs.set(ip, s);
    show('watching', true);
    play('enter');
  } else if (s.link !== link || s.over) { // o amigo reabriu o Peagate, ou tirou você
    s.over = false;
    s.link = s.frame.src = link;
  }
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
  s.frame.remove();
  s.row.remove();
  screenTabs.delete(ip);
  play('exit');
  show('watching', screenTabs.size);
  if (s.tab.classList.contains('active')) switchTab('friends');
}
