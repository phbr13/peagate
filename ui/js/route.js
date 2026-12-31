// Por onde a imagem vai. O Radmin às vezes passa por um servidor na internet, mesmo entre dois PCs
// da mesma casa: medimos 35 ms e paradas de até 2 s, contra 6 ms pelo caminho direto. E o Chrome
// prefere o Radmin, porque ele se apresenta como uma placa de rede a cabo.
// Então os caminhos diretos vão primeiro. O Radmin só entra se nenhum deles funcionar.
// No modo desenvolvedor dá para forçar um só: 'direct' nunca usa o Radmin, e 'radmin' só usa ele.
const MAX_HELD = 100; // caminhos do Radmin guardados por pessoa; o normal são uns 5, e eles vêm da rede
const DIRECT_FIRST = 3000; // ms, contados desde a resposta de quem assiste
// Entre casas diferentes, cada PC precisa saber o próprio endereço na internet para se ligar direto.
// Estes servidores só respondem isso: a imagem não passa por eles. O Chrome pergunta aos dois juntos.
const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
const iceServers = () => (qp().route === 'radmin' ? [] : STUN);
const viaRadmin = ip => isRadminIp(ip) || /^fdfd:/i.test(ip); // o Radmin também tem um IPv6
const isRadmin = c => viaRadmin(((c && c.candidate) || '').split(' ')[4] || '');
// os caminhos que já vêm na oferta e na resposta; os do Radmin sempre chegam separados também
const withRoute = (sdp, radmin = qp().route === 'radmin') => sdp.replace(/a=(candidate:[^\r\n]*)\r\n/gi, (line, candidate) => (isRadmin({ candidate }) === radmin ? line : ''));

function chooseRoute(pc) {
  const { route } = qp();
  // quanto a ligação levou desde a resposta, para o diagnóstico; é o que decide o DIRECT_FIRST
  pc.addEventListener('iceconnectionstatechange', () => {
    if (pc.took === undefined && ['connected', 'completed'].includes(pc.iceConnectionState)) pc.took = performance.now() - pc.answeredAt;
  });
  if (route !== 'auto') {
    const fits = candidate => isRadmin(candidate) === (route === 'radmin');
    pc.route = { offer: (candidate, use) => { if (fits(candidate)) use(); }, answered() {} };
    return;
  }
  let held = []; // o que fazer com cada caminho do Radmin; null = já liberou
  const release = () => { const all = held || []; held = null; all.forEach(use => use()); };
  pc.route = {
    offer: (candidate, use) => { if (!held || !isRadmin(candidate)) use(); else if (held.length < MAX_HELD) held.push(use); },
    answered: () => setTimeout(() => {
      if (!['connected', 'completed'].includes(pc.iceConnectionState)) release();
    }, DIRECT_FIRST)
  };
  // o caminho direto caiu no meio: o Radmin assume
  pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'disconnected') release(); });
}
