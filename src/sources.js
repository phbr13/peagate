// Monitores e janelas que podem ser transmitidos.
const { execFile } = require('child_process');
const { BrowserWindow, desktopCapturer, screen } = require('electron');
const exePath = require('./exe');

const TYPES = ['screen', 'window'];
const NO_THUMB = { width: 0, height: 0 };

// { id, name } do que foi escolhido (null = monitor principal). Vale só enquanto o app
// está aberto: os ids mudam a cada abertura e poderiam apontar para outra tela.
let chosen = null;

// Devolve a fonte escolhida, ou null se ela não existe mais. Nunca troca por outra
// tela sozinho: a pessoa transmitiria algo que não escolheu.
const isMain = s => s.display_id === String(screen.getPrimaryDisplay().id);
function pick(list) {
  if (chosen) return list.find(s => s.id === chosen.id) || null;
  const screens = list.filter(s => s.id.startsWith('screen:'));
  return screens.find(isMain) || screens[0] || null;
}

async function get(types, thumbnailSize = NO_THUMB) {
  try { return await desktopCapturer.getSources({ types, thumbnailSize }); }
  catch (e) { console.error('lista de telas:', e.message); return []; }
}

// Só procura no tipo escolhido: com as janelas junto, a foto de um monitor levava o dobro do tempo
const getChosen = async thumbnailSize => pick(await get([chosen ? chosen.id.split(':')[0] : 'screen'], thumbnailSize));

// Janelas que não interessam: avisos e sobreposições invisíveis de outros programas, e o próprio
// Peagate. Se não der para saber, mostra todas: melhor sobrar do que esconder um jogo.
const windowId = id => id.split(':')[1];
const overlays = () => new Promise(done => {
  execFile(exePath('videocap.exe'), ['--escondidas'], { timeout: 2000, windowsHide: true }, (e, out) => {
    if (e) console.error('janelas que não são programas:', e.message);
    done(e ? [] : out.trim().split(/\s+/));
  });
});
// "Monitor principal" é o nome que o botão mostra; o Windows chamaria de "Tela cheia"
function nameMonitors(list) {
  let n = 1;
  const only = list.length === 1;
  return new Map(list.map(s => [s.id, only || isMain(s) ? 'Monitor principal' : 'Monitor ' + ++n]));
}

// com o PC ocupado, o Windows às vezes devolve a foto vazia, que apareceria como imagem quebrada
function photo(src) {
  return src.thumbnail.isEmpty() ? undefined : src.thumbnail.toDataURL();
}

module.exports = {
  choose(id, name) { chosen = id ? { id: String(id), name: String(name || '') } : null; },
  current: () => getChosen(),
  // name null = monitor principal; available false = a janela escolhida foi fechada
  async describe(withThumb) {
    const src = await getChosen(withThumb ? { width: 960, height: 540 } : NO_THUMB);
    return { id: src && src.id, name: chosen && chosen.name, available: !!src, thumb: withThumb && src ? photo(src) : undefined };
  },
  async list() {
    const [all, others] = await Promise.all([get(TYPES, { width: 320, height: 180 }), overlays()]);
    const hidden = new Set([...others, ...BrowserWindow.getAllWindows().map(w => windowId(w.getMediaSourceId()))]);
    const monitors = nameMonitors(all.filter(s => s.id.startsWith('screen:')));
    return all.filter(s => monitors.has(s.id) || !hidden.has(windowId(s.id)))
      .map(s => ({ id: s.id, name: monitors.get(s.id) || s.name, screen: monitors.has(s.id), thumb: photo(s) }));
  }
};
