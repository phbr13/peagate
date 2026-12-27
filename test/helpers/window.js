// Uma janela qualquer, fora da tela, para os testes transmitirem. Obedece a pedidos HTTP simples.
const { app, BrowserWindow } = require('electron');
const http = require('http');

app.setPath('userData', process.env.TEST_DIR);
const PAGE = `<title>Janela de teste</title><body style="margin:0;background:red"><canvas id="c" width="900" height="600"></canvas>
<script>const g = c.getContext('2d'); let n = 0;
(function draw() { g.fillStyle = 'red'; g.fillRect(0, 0, 900, 600); g.fillStyle = 'white'; g.fillRect(n++ % 800, 0, 100, 60); requestAnimationFrame(draw); })();</script>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({
    title: 'Janela de teste', x: -5000, y: 0, width: 900, height: 600, frame: false, show: false, focusable: false,
    skipTaskbar: true, backgroundColor: '#ff0000', webPreferences: { backgroundThrottling: false }
  });
  await w.loadURL('data:text/html,' + encodeURIComponent(PAGE));
  const show = () => { w.showInactive(); w.setPosition(-5000, 0); };
  const ACTIONS = {
    '/minimize': () => w.minimize(),
    '/restore': () => { w.restore(); show(); },
    '/resize': () => w.setSize(700, 500),
    '/close': () => w.destroy(),
    // o que outros programas deixam por cima de tudo: aparece para o Windows, mas não é um programa
    '/overlay': () => new BrowserWindow({ title: 'Sobreposição', type: 'toolbar', x: -5000, y: 0, width: 300, height: 200, frame: false, focusable: false }).id
  };
  show();
  const server = http.createServer((req, res) => res.end(String(ACTIONS[req.url]() || '')));
  server.listen(0, '127.0.0.1', () => console.log('port ' + server.address().port));
});
app.on('window-all-closed', () => {});
