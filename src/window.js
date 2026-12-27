// O tamanho e o lugar da janela, de uma abertura para a outra.
const { screen } = require('electron');
const store = require('./store');

const FIRST = { width: 1180, height: 800 };
const GRAB = 100; // o quanto da barra de título precisa estar à vista para dar para puxar a janela

// O monitor pode ter mudado ou sido desligado: sem um lugar à vista, o Windows escolhe
function fit(saved, areas) {
  const { x, y, width, height } = saved || {};
  if (![x, y, width, height].every(Number.isFinite)) return { ...FIRST };
  const area = areas.find(a => x + width >= a.x + GRAB && x <= a.x + a.width - GRAB && y >= a.y - 10 && y <= a.y + a.height - GRAB);
  const { width: w, height: h } = area || areas[0];
  const size = { width: Math.min(width, w), height: Math.min(height, h) };
  return area ? { x, y, ...size } : size;
}

module.exports = {
  fit,
  options: () => fit(store.windowPlace(), screen.getAllDisplays().map(d => d.workArea)),
  follow(win) {
    const saved = store.windowPlace();
    if (saved && saved.maximized === true) win.maximize();
    win.on('close', () => store.saveWindowPlace({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  }
};
