// Monitores e janelas que podem ser transmitidos.
const { desktopCapturer, screen } = require('electron');

const TYPES = ['screen', 'window'];
const NO_THUMB = { width: 0, height: 0 };

// { id, name } do que foi escolhido (null = monitor principal). Vale só enquanto o app
// está aberto: os ids mudam a cada abertura e poderiam apontar para outra tela.
let chosen = null;

// Devolve a fonte escolhida, ou null se ela não existe mais. Nunca troca por outra
// tela sozinho: a pessoa transmitiria algo que não escolheu.
function pick(list) {
  if (chosen) return list.find(s => s.id === chosen.id) || null;
  const main = String(screen.getPrimaryDisplay().id);
  const screens = list.filter(s => s.id.startsWith('screen:'));
  return screens.find(s => s.display_id === main) || screens[0] || null;
}

async function get(thumbnailSize = NO_THUMB) {
  try { return await desktopCapturer.getSources({ types: TYPES, thumbnailSize }); }
  catch (e) { console.error('lista de telas:', e.message); return []; }
}

module.exports = {
  choose(id, name) { chosen = id ? { id: String(id), name: String(name || '') } : null; },
  current: async () => pick(await get()),
  // name null = monitor principal; available false = a janela escolhida foi fechada
  async describe(withThumb) {
    const src = pick(await get(withThumb ? { width: 960, height: 540 } : NO_THUMB));
    return { id: src && src.id, name: chosen && chosen.name, available: !!src, thumb: withThumb && src ? src.thumbnail.toDataURL() : undefined };
  },
  async list() {
    const all = await get({ width: 320, height: 180 });
    return all.map(s => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: s.thumbnail.toDataURL() }));
  }
};
