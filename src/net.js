// Endereços de rede: quem é este PC, quem é do Radmin.
const os = require('os');

const clean = a => (a || '').replace('::ffff:', '');
const isLocal = a => ['127.0.0.1', '::1'].includes(clean(a));

function radminIp() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list)
      if (i.family === 'IPv4' && i.address.startsWith('26.')) return i.address;
  return null;
}
// 26.x.x.x com números de 0 a 255, menos o primeiro e o último, que são da rede inteira.
// A mesma regra vale na tela (ui/js/base.js)
const isRadminIp = ip => /^26(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(ip) && !['26.0.0.0', '26.255.255.255'].includes(ip);

// este mesmo PC, pelo localhost ou pelo próprio IP do Radmin
const isSelf = a => isLocal(a) || clean(a) === radminIp();

module.exports = { clean, isLocal, isSelf, isRadminIp, radminIp };
