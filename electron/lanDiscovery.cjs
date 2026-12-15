const dgram = require('node:dgram');
const os = require('node:os');

function localIPv4Addresses() {
  return [...new Set(Object.values(os.networkInterfaces()).flat()
    .filter(entry => entry?.family === 'IPv4' && !entry.internal)
    .map(entry => entry.address))];
}

function multicastSearch({ addresses = localIPv4Addresses(), group, port, packets, timeoutMs, onReply }) {
  return Promise.all((addresses.length ? addresses : ['0.0.0.0']).map(address => new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    let repeat;
    let finished = false;
    const deadline = setTimeout(finish, timeoutMs);

    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      clearTimeout(repeat);
      try { socket.close(); } catch { /* Socket failed before binding. */ }
      resolve();
    }

    function send() {
      for (const packet of packets) socket.send(packet, port, group, error => {
        if (error) finish();
      });
    }

    socket.on('error', finish);
    socket.on('message', (packet, remote) => onReply(packet, remote, address));
    socket.bind({ address, port: 0 }, () => {
      try {
        if (address !== '0.0.0.0') socket.setMulticastInterface(address);
        send();
        repeat = setTimeout(send, 350);
      } catch {
        finish();
      }
    });
  })));
}

module.exports = { localIPv4Addresses, multicastSearch };
