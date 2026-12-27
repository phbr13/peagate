// Aviso de versão nova. Só instala se a pessoa quiser.
let upDismissed = ''; // versão que a pessoa deixou para depois
let upManual = false; // clicou para verificar: aí vale contar que não há nada novo

function versionNote(state) {
  switch (state) {
    case 'disabled': return '';
    case 'checking': return '. Verificando...';
    case 'available': return '. Atualização disponível';
    case 'idle': return upManual ? '. Você já tem a mais recente' : '. Verificar atualizações';
    case 'error': return upManual ? '. Não deu para verificar' : '. Verificar atualizações';
    default: return '. Atualizando...';
  }
}
function updateText(u) {
  if (u.state === 'installing') return 'Instalando. O Peagate vai fechar e abrir sozinho.';
  if (u.state === 'downloading') return `Baixando... ${u.percent}%`;
  if (u.error) return u.error + ' Tente de novo.';
  return `Você está na ${u.current}. ` + (stream ? 'Atualizar encerra a sua transmissão.' : 'O app reabre sozinho no final.');
}
function showUpdate(u) {
  const available = u.state === 'available', busy = ['downloading', 'installing'].includes(u.state);
  const v = $('version');
  v.disabled = !available && u.state !== 'idle' && u.state !== 'error';
  v.classList.toggle('has', available);
  v.textContent = 'Versão ' + u.current + versionNote(u.state);
  v.onclick = () => {
    if (!available) { upManual = true; return updateAction('check'); }
    upDismissed = '';
    showUpdate(u);
  };

  show('update', busy || (available && upDismissed !== u.version));
  $('upTitle').textContent = busy ? 'Atualizando para a versão ' + u.version : `Versão ${u.version} disponível`;
  $('upText').textContent = updateText(u);
  show('upBar', busy);
  $('upBar').value = u.state === 'installing' ? 100 : u.percent;
  show('upBtns', !busy);
  $('upNo').onclick = () => { upDismissed = u.version; showUpdate(u); };
}

// de segundo em segundo só enquanto algo está acontecendo
let upTimer = null;
function onUpdate(u) {
  showUpdate(u);
  clearTimeout(upTimer);
  upTimer = setTimeout(pollUpdate, ['checking', 'downloading', 'installing'].includes(u.state) ? 1000 : 5000);
}
const pollUpdate = () => getJson('/update').then(onUpdate).catch(() => { upTimer = setTimeout(pollUpdate, 5000); });
async function updateAction(action) {
  const r = await command('/update', { action });
  if (r) onUpdate(await r.json());
}
$('upYes').onclick = () => updateAction('install');
