// Peças usadas por todas as seções: atalhos, preferências, avisos e confirmações.
const $ = id => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };

function el(tag, className = '', text = '') {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}
function btn(text, onclick, className) {
  const b = el('button', className, text);
  b.onclick = onclick;
  return b;
}
// nome em destaque com uma linha menor embaixo
function nameBlock(name, title, small) {
  const who = el('div', 'who'), strong = el('strong', '', name);
  strong.title = title;
  who.append(strong, small);
  return who;
}

const getJson = url => fetch(url).then(r => r.json());
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Manda um comando ao programa. Sem isto, uma falha parecia um botão que não funciona.
// Devolve a resposta, ou null se o comando nem chegou
const TROUBLE = 'Algo não funcionou. Tente de novo. Se continuar, feche e abra o Peagate.';
async function command(url, body) {
  const r = await post(url, body).catch(() => null);
  if (!r) toast(TROUBLE);
  return r;
}
const NOT_SAVED = 'Vale agora, mas não foi possível salvar para a próxima vez.';

// 26.x.x.x com números de 0 a 255; a mesma regra do programa (src/net.js)
const isRadminIp = ip => /^26(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(ip) && !['26.0.0.0', '26.255.255.255'].includes(ip);

// linha de estado ao lado do botão de transmitir
// detail: o motivo técnico, que aparece ao parar o mouse
const say = (text, detail = '') => { $('status').textContent = text; $('status').title = detail; };
const sayTrouble = detail => { say(TROUBLE, detail); if (!shareVisible()) toast(TROUBLE); };
window.onerror = m => sayTrouble(m);
window.onunhandledrejection = e => sayTrouble(String(e.reason && e.reason.message || e.reason));

// ---------- preferências ----------
const prefs = { theme: 'padrao', audio: true, discord: false, preview: true, notifyJoin: true, notifyFriend: true, sounds: true, confirmClose: true, anim: true, dev: false };
Object.assign(prefs, loadSaved('prefs')); // loadSaved e saveSettings: no host.html
function setPref(k, v) {
  prefs[k] = v;
  saveSettings('prefs', prefs);
}
const applyAnim = () => { document.documentElement.dataset.anim = prefs.anim ? 'on' : 'off'; };
applyAnim();
const showDev = () => show('dev', prefs.dev);
showDev();

// o que cada chave de Configurações faz na hora, além de salvar
const ON_PREF = {
  dev: () => { showDev(); refreshPreset(); },
  preview: () => showPreview(),
  sounds: () => play('friend'), // amostra ao ligar
  discord: () => { if (audioNode) startCapture(); }, // no ar: troca sem parar
  anim: on => { applyAnim(); toast(on ? 'Os avisos vão aparecer assim.' : 'Os avisos vão aparecer sem animação.'); }
};
document.querySelectorAll('[data-pref]').forEach(c => {
  const k = c.dataset.pref;
  c.checked = prefs[k];
  c.onchange = () => {
    setPref(k, c.checked);
    if (ON_PREF[k]) ON_PREF[k](c.checked);
  };
});
document.querySelectorAll('[name=theme]').forEach(r => {
  r.checked = r.value === prefs.theme;
  r.onchange = () => { document.documentElement.dataset.theme = r.value; setPref('theme', r.value); };
});

// ---------- avisos ----------
// até 3 empilhados; cada um some sozinho
function toast(text) {
  const t = el('div', 'toast', text);
  $('toast').append(t);
  setTimeout(() => {
    t.classList.add('sai');
    setTimeout(() => t.remove(), 150);
  }, 3000);
  if ($('toast').children.length > 3) $('toast').firstChild.remove();
}
// com o Peagate na frente basta um aviso discreto; senão, usa a notificação do Windows
function notify(text, onclick) {
  if (document.hasFocus()) return toast(text);
  const n = new Notification('Peagate', { body: text, icon: '/icon.ico', silent: true }); // o som é o nosso
  n.onclick = () => { window.focus(); onclick(); };
}

// ---------- confirmações ----------
function ask(text, yes) {
  const d = $('ask');
  $('askText').textContent = text;
  $('askYes').textContent = yes;
  d.returnValue = '';
  d.showModal();
  return new Promise(r => { d.onclose = () => r(d.returnValue === 'yes'); });
}
$('askYes').onclick = () => $('ask').close('yes');
$('askNo').onclick = () => $('ask').close();

// ---------- copiar ----------
function copyButton(button, input) {
  button.onclick = async () => {
    try { await navigator.clipboard.writeText(input.value); }
    catch { input.select(); document.execCommand('copy'); }
    button.textContent = 'Copiado';
    setTimeout(() => { button.textContent = 'Copiar'; }, 1800);
  };
}
copyButton($('copy'), $('link'));
copyButton($('copyip'), $('ownip'));
