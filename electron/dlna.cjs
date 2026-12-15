const { multicastSearch } = require('./lanDiscovery.cjs');
const http = require('node:http');
const https = require('node:https');

function fetchText(urlStr, timeoutMs = 2500, localAddress) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(urlStr);
      const client = u.protocol === 'https:' ? https : http;
      const req = client.get(u, { timeout: timeoutMs, localAddress }, (res) => {
        if (res.statusCode !== 200) { res.resume(); reject(new Error('Invalid DLNA description response')); return; }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          data += chunk;
          if (data.length > 256 * 1024) req.destroy(new Error('DLNA description too large'));
        });
        res.on('error', reject);
        res.on('end', () => resolve(data));
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('timeout'));
      });
    } catch (e) {
      reject(e);
    }
  });
}

function xmlTag(xml, tag) {
  const name = '(?:[\\w.-]+:)?' + tag;
  return xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([^<]+)</' + name + '\\s*>', 'i'))?.[1].trim() || '';
}

function readRendererDescription(xml, location) {
  const base = new URL(location);
  const announcedBase = xmlTag(xml, 'URLBase');
  if (announcedBase) {
    const candidate = new URL(announcedBase, base);
    if (candidate.origin === base.origin) base.pathname = candidate.pathname;
  }
  const services = xml.match(/<(?:[\w.-]+:)?service(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w.-]+:)?service\s*>/gi) || [];
  for (const service of services) {
    if (!/^urn:schemas-upnp-org:service:AVTransport:\d+$/i.test(xmlTag(service, 'serviceType'))) continue;
    const control = xmlTag(service, 'controlURL').replaceAll('&amp;', '&');
    if (!control) continue;
    const url = new URL(control, base);
    if (url.hostname !== base.hostname || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
    return {
      controlUrl: url.href,
      name: xmlTag(xml, 'friendlyName').replaceAll('&amp;', '&') || 'Smart TV',
      manufacturer: xmlTag(xml, 'manufacturer') || 'DLNA',
    };
  }
  return null;
}

function readSsdpLocation(packet, remoteAddress) {
  const location = packet.toString('utf8').match(/^location:[ \t]*(\S+)/im)?.[1];
  if (!location) return null;
  try {
    const url = new URL(location);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (url.hostname !== remoteAddress) {
      if (/^[0-9.]+$/.test(url.hostname) || url.hostname.startsWith('[')) return null;
      url.hostname = remoteAddress;
    }
    return url.href;
  } catch {
    return null;
  }
}

async function discoverDlnaDevices(timeoutMs = 3600) {
  const locations = new Map();
  const targets = [
    'urn:schemas-upnp-org:device:MediaRenderer:1',
    'urn:schemas-upnp-org:service:AVTransport:1',
    'ssdp:all',
  ];
  const packets = targets.map(target => Buffer.from([
    'M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
    'ST: ' + target, '', '',
  ].join('\r\n')));

  await multicastSearch({
    group: '239.255.255.250', port: 1900, packets, timeoutMs,
    onReply(packet, remote, localAddress) {
      const location = readSsdpLocation(packet, remote.address);
      if (location && !locations.has(location) && locations.size < 32) {
        locations.set(location, { host: remote.address, localAddress });
      }
    },
  });

  const replies = await Promise.all([...locations].map(async ([location, device]) => {
    try {
      const address = device.localAddress === '0.0.0.0' ? undefined : device.localAddress;
      const xml = await fetchText(location, 2000, address);
      const renderer = readRendererDescription(xml, location);
      return renderer && { ...device, ...renderer, type: 'dlna', id: renderer.controlUrl };
    } catch {
      return null;
    }
  }));
  return [...new Map(replies.filter(Boolean).map(device => [device.id, device])).values()];
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function soapPost(controlUrl, action, bodyXml) {
  return new Promise((resolve, reject) => {
    const u = new URL(controlUrl);
    const client = u.protocol === 'https:' ? https : http;
    const envelope = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>${bodyXml}</s:Body>
</s:Envelope>`;

    const req = client.request(
      u,
      {
        method: 'POST',
        timeout: 5000,
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          'Content-Length': Buffer.byteLength(envelope),
          SOAPACTION: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"`,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`TV returned HTTP ${res.statusCode}`));
          }
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('انتهت مهلة الاتصال بالشاشة'));
    });
    req.write(envelope);
    req.end();
  });
}

async function castUrlToDlna(controlUrl, streamUrl, title, mime) {
  const safeTitle = escapeXml(title || 'Basha IPTV');
  const safeUrl = escapeXml(streamUrl);
  const didl = escapeXml(
    `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${safeTitle}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${mime}:*">${safeUrl}</res></item></DIDL-Lite>`
  );

  await soapPost(
    controlUrl,
    'SetAVTransportURI',
    `<u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><CurrentURI>${safeUrl}</CurrentURI><CurrentURIMetaData>${didl}</CurrentURIMetaData></u:SetAVTransportURI>`
  );

  await soapPost(
    controlUrl,
    'Play',
    `<u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>`
  );

  return { ok: true };
}

async function avAction(controlUrl, action, args = '') {
  return soapPost(controlUrl, action,
    `<u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID>${args}</u:${action}>`);
}

async function supportsDlnaSeek(controlUrl) {
  try {
    const status = await avAction(controlUrl, 'GetCurrentTransportActions');
    return /(?:^|[\s,])Seek(?:$|[\s,])/i.test(xmlTag(status, 'Actions') || '');
  } catch {
    return false;
  }
}

async function controlDlna(controlUrl, command) {
  if (command === 'play') await avAction(controlUrl, 'Play', '<Speed>1</Speed>');
  else if (command === 'pause') await avAction(controlUrl, 'Pause');
  else if (command === 'stop') await avAction(controlUrl, 'Stop');
  else if (command === 'back' || command === 'forward') {
    const position = xmlTag(await avAction(controlUrl, 'GetPositionInfo'), 'RelTime');
    if (!/^\d+:\d{2}:\d{2}(?:\.\d+)?$/.test(position || '')) throw new Error('الشاشة لا تدعم التقديم أو الرجوع');
    const [h, m, s] = position.split(':').map(Number);
    const time = Math.max(0, Math.floor(h * 3600 + m * 60 + s) + (command === 'back' ? -10 : 10));
    const target = [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
      .map(v => String(v).padStart(2, '0')).join(':');
    await avAction(controlUrl, 'Seek', `<Unit>REL_TIME</Unit><Target>${target}</Target>`);
  } else throw new Error('أمر غير مدعوم');
  return { ok: true };
}

module.exports = { discoverDlnaDevices, castUrlToDlna, controlDlna, supportsDlnaSeek, readRendererDescription, readSsdpLocation };