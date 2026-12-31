// Um app transmitindo e um amigo assistindo de verdade, com um jeito de derrubar só a conexão de sinais dele.
const { until, openApp, LAN_IP } = require('./app');

let app, viewer; // cada arquivo de teste roda em um processo só dele
const FRIEND = { [LAN_IP]: { nickname: 'Fulano', mutual: true } };
const PEER = '[...peers.values()][0]', ROW = '[...rows.values()][0]', ID = '[...rows.keys()][0]';
const frames = () => viewer.ev('v.srcObject ? v.getVideoPlaybackQuality().totalVideoFrames : -1');
async function watching() {
  await viewer.until("pc && pc.connectionState === 'connected' && pc.talk && pc.talk.readyState === 'open' && v.videoWidth > 0 && ws.readyState === 1 && $('s').hidden", 20000);
  await app.until('rows.size === 1 && peers.size === 1');
}
async function stillSeeing(what) {
  const start = await frames();
  await until(async () => await frames() > start + 3, what);
}
// os sinais caem e não voltam até signalsOn; o vídeo não é tocado
async function signalsOff() {
  await viewer.ev(`window.RealWS = window.RealWS || WebSocket;
    WebSocket = function () { this.readyState = 0; this.close = () => {}; setTimeout(() => this.onclose && this.onclose(), 50); }; ws.close(); 1`);
  await app.until(`${ROW}.silent === true`);
}
const signalsOn = () => viewer.ev('WebSocket = RealWS; 1');
async function openViewer() {
  await app.ev(`openScreen('${LAN_IP}', '${app.link()}')`);
  viewer = await app.page('http://' + LAN_IP);
  await watching();
}
async function reopen() {
  viewer.disconnect();
  await app.ev(`closeScreen('${LAN_IP}')`);
  await app.until('rows.size === 0 && peers.size === 0');
  await openViewer();
}
let port = 0;
async function freshApp() {
  viewer?.disconnect();
  await app?.close();
  app = await openApp({ port: port++, friends: FRIEND });
  await app.ev("$('start').click()");
  await app.until('!!stream && !starting');
  await openViewer();
}
// app e viewer mudam quando são reabertos: estes dois sempre apontam para os de agora
const now = get => new Proxy({}, { get: (_, key) => get()?.[key] });
const button = text => `[...document.querySelectorAll('.viewer button')].find(b => b.textContent === '${text}').click()`;
module.exports = {
  app: now(() => app), viewer: now(() => viewer), PEER, ROW, ID, button,
  frames, watching, stillSeeing, signalsOff, signalsOn, openViewer, reopen, freshApp,
  begin: first => { port = first; return freshApp(); }
};
