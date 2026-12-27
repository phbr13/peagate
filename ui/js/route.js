// Por onde a imagem vai. O Radmin às vezes passa por um servidor na internet, mesmo entre dois PCs
// da mesma casa: medimos 35 ms e paradas de até 2 s, contra 6 ms pelo caminho direto. E o Chrome
// prefere o Radmin, porque ele se apresenta como uma placa de rede a cabo.
// Então os caminhos diretos vão primeiro. O Radmin só entra se nenhum deles funcionar.
// No modo desenvolvedor dá para forçar um só: 'direct' nunca usa o Radmin, e 'radmin' só usa ele.
const DIRECT_FIRST = 1500; // ms, contados desde a resposta de quem assiste
const viaRadmin = ip => isRadminIp(ip) || /^fdfd:/i.test(ip); // o Radmin também tem um IPv6
const isRadmin = c => viaRadmin(((c && c.candidate) || '').split(' ')[4] || '');
// os caminhos que já vêm na oferta e na resposta; os do Radmin sempre chegam separados também
const withRoute = sdp => sdp.replace(/a=(candidate:[^\r\n]*)\r\n/gi, (line, candidate) => (isRadmin({ candidate }) === (qp().route === 'radmin') ? line : ''));

function chooseRoute(pc) {
  const { route } = qp();
  if (route !== 'auto') {
    const fits = candidate => isRadmin(candidate) === (route === 'radmin');
    pc.route = { offer: (candidate, use) => { if (fits(candidate)) use(); }, answered() {} };
    return;
  }
  let held = []; // o que fazer com cada caminho do Radmin; null = já liberou
  const release = () => { const all = held || []; held = null; all.forEach(use => use()); };
  pc.route = {
    offer: (candidate, use) => (held && isRadmin(candidate) ? held.push(use) : use()),
    answered: () => setTimeout(() => {
      if (!['connected', 'completed'].includes(pc.iceConnectionState)) release();
    }, DIRECT_FIRST)
  };
  // o caminho direto caiu no meio: o Radmin assume
  pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'disconnected') release(); });
}
