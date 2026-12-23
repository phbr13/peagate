// O que as partes do programa compartilham enquanto o app está aberto.
const crypto = require('crypto');
const { radminIp } = require('./net');

const state = {
  port: Number(process.env.PEAGATE_PORT) || 8080, // se estiver ocupada, tenta as seguintes
  token: crypto.randomBytes(4).toString('hex'), // vai no link de convite; muda a cada abertura
  live: false // está transmitindo?
};

const inviteLink = () => `http://${radminIp() || 'SEU-IP-RADMIN'}:${state.port}/?t=${state.token}`;

module.exports = { state, inviteLink };
