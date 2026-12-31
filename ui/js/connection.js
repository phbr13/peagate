// A conexão da janela com o programa (src/server.js): quem entra e sai, os sinais de vídeo e o som do PC.
let ws = null;
const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

const ON_MESSAGE = {
  'viewer-join': m => { addRow(m); viewerCame(m); },
  'viewer-left': m => { viewerGone(rows.get(m.id)); removeViewer(m.id, m.why); },
  'viewer-silent': m => wentSilent(m),
  'viewer-back': m => cameBack(m),
  'audio-info': m => onAudioInfo(m.text),
  signal: m => onSignal(m)
};
function connect() {
  ws = new WebSocket(`ws://${location.host}/ws?role=host`);
  ws.binaryType = 'arraybuffer';
  ws.onmessage = e => {
    if (typeof e.data !== 'string') { // som do PC
      if (audioNode) audioNode.port.postMessage(e.data, [e.data]);
      return;
    }
    const m = JSON.parse(e.data);
    return ON_MESSAGE[m.type](m);
  };
  ws.onopen = () => {
    if (!stream) return;
    tx({ type: 'live' }); // voltou de uma queda no meio da transmissão
    if (audioNode) startCapture();
  };
  // quem assistia volta sozinho em seguida e entra na lista de novo
  ws.onclose = () => {
    rows.forEach((r, id) => { viewerGone(r); removeViewer(id); });
    setTimeout(connect, 500);
  };
}
