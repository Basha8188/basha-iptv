const { multicastSearch } = require('./lanDiscovery.cjs');

const service = '_googlecast._tcp.local';
const query = Buffer.concat([
  Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
  ...service.split('.').map(label => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
  Buffer.from([0, 0, 12, 128, 1]), // PTR with requested unicast response.
]);

function readName(packet, offset) {
  const labels = [];
  let end;
  const seen = new Set();
  while (offset < packet.length && !seen.has(offset)) {
    seen.add(offset);
    const length = packet[offset++];
    if (length === 0) return { name: labels.join('.'), end: end ?? offset };
    if ((length & 0xc0) === 0xc0) {
      if (offset >= packet.length) break;
      end ??= offset + 1;
      offset = (length & 0x3f) * 256 + packet[offset];
    } else {
      if (length > 63 || offset + length > packet.length) break;
      labels.push(packet.toString('utf8', offset, offset + length));
      offset += length;
    }
  }
  throw new Error('Invalid mDNS name');
}

function parseCastAnnouncements(packet) {
  if (packet.length < 12 || (packet[2] & 0x80) === 0) return [];
  const devices = new Map();
  const friendlyNames = new Map();
  const ports = new Map();
  try {
    let offset = 12;
    for (let i = 0, count = packet.readUInt16BE(4); i < count; i++) {
      offset = readName(packet, offset).end + 4;
    }
    const count = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10);
    for (let i = 0; i < count && offset < packet.length; i++) {
      const { name, end } = readName(packet, offset);
      const type = packet.readUInt16BE(end);
      const start = end + 10;
      offset = start + packet.readUInt16BE(end + 8);
      if (offset > packet.length) break;
      const owner = name.toLowerCase();
      if (type === 12 && owner === service) {
        const instance = readName(packet, start).name;
        if (instance.toLowerCase().endsWith('.' + service)) devices.set(instance.toLowerCase(), instance);
      } else if (type === 33 && owner.endsWith('.' + service) && offset >= start + 7) {
        const port = packet.readUInt16BE(start + 4);
        if (port) ports.set(owner, port);
      } else if (type === 16 && owner.endsWith('.' + service)) {
        devices.set(owner, name);
        for (let cursor = start; cursor < offset;) {
          const length = packet[cursor++];
          if (cursor + length > offset) break;
          const value = packet.toString('utf8', cursor, cursor + length);
          if (value.startsWith('fn=') && value.length > 3) friendlyNames.set(owner, value.slice(3));
          cursor += length;
        }
      }
    }
    return [...devices].map(([key, name]) => ({
      id: 'google-cast:' + key,
      name: friendlyNames.get(key) || name.slice(0, -(service.length + 1)),
      hasFriendlyName: friendlyNames.has(key),
      ...(ports.has(key) && { port: ports.get(key) }),
    }));
  } catch {
    return [];
  }
}

async function discoverGoogleCastDevices(timeoutMs = 3600) {
  const devices = new Map();
  await multicastSearch({
    group: '224.0.0.251', port: 5353, packets: [query], timeoutMs,
    onReply(packet, remote, localAddress) {
      for (const device of parseCastAnnouncements(packet)) {
        const existing = devices.get(device.id);
        devices.set(device.id, {
          ...existing, ...device,
          ...(existing?.hasFriendlyName && !device.hasFriendlyName && {
            name: existing.name, hasFriendlyName: true,
          }), type: 'cast', controlUrl: '', manufacturer: 'Google Cast',
          host: remote.address, localAddress,
        });
      }
    },
  });
  return [...devices.values()];
}

module.exports = { discoverGoogleCastDevices, parseCastAnnouncements };
