// Onde estão o audiocap.exe e o videocap.exe. No app instalado o código fica dentro do app.asar,
// mas um .exe precisa estar fora dele para abrir.
const path = require('path');

module.exports = name => path.join(__dirname, '..', name).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
