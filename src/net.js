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
const isRadminIp = ip => /^26(\.\d{1,3}){3}$/.test(ip) && !ip.endsWith('.255');

// este mesmo PC, pelo localhost ou pelo próprio IP do Radmin
const isSelf = a => isLocal(a) || clean(a) === radminIp();

module.exports = { clean, isLocal, isSelf, isRadminIp, radminIp };
