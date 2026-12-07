const dgram = require('node:dgram');
const http = require('node:http');
const https = require('node:https');

function fetchText(urlStr, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(urlStr);
      const client = u.protocol === 'https:' ? https : http;
      const req = client.get(u, { timeout: timeoutMs }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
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
  const m = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function findAvTransportControlUrl(xml, baseUrl) {
  const serviceBlocks = xml.match(/<service>[\s\S]*?<\/service>/gi) || [];
  for (const block of serviceBlocks) {
    if (/AVTransport/i.test(block)) {
      const ctrl = xmlTag(block, 'controlURL');
      if (ctrl) {
        try {
          return new URL(ctrl, baseUrl).toString();
        } catch {
          return ctrl;
        }
      }
    }
  }
  return null;
}

/**
 * Discovers DLNA / UPnP Smart TVs (Samsung, LG, Sony, Android TV, Hisense, etc.) on the local Wi-Fi.
 */
function discoverDlnaDevices(timeoutMs = 2600) {
  return new Promise((resolve) => {
    const locations = new Set();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    const searchPayloads = [
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n',
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n',
    ];

    socket.on('message', (msg) => {
      const text = msg.toString('utf8');
      const locMatch = text.match(/LOCATION:\s*(http[^\r\n]+)/i);
      if (locMatch && locMatch[1]) {
        locations.add(locMatch[1].trim());
      }
    });

    socket.on('error', () => {
      try {
        socket.close();
      } catch {}
      resolve([]);
    });

    socket.bind(() => {
      try {
        for (const payload of searchPayloads) {
          const buf = Buffer.from(payload);
          socket.send(buf, 0, buf.length, 1900, '239.255.255.250');
        }
      } catch {}

      setTimeout(async () => {
        try {
          socket.close();
        } catch {}

        const devices = [];
        const seenCtrl = new Set();

        await Promise.all(
          Array.from(locations).map(async (loc) => {
            try {
              const xml = await fetchText(loc, 2000);
              const controlUrl = findAvTransportControlUrl(xml, loc);
              if (!controlUrl || seenCtrl.has(controlUrl)) return;
              seenCtrl.add(controlUrl);

              const name = xmlTag(xml, 'friendlyName') || 'Smart TV';
              const manufacturer = xmlTag(xml, 'manufacturer') || 'DLNA TV';
              const host = new URL(loc).hostname;

              devices.push({
                id: controlUrl,
                name,
                manufacturer,
                host,
                controlUrl,
                type: 'dlna',
              });
            } catch {
              // ignore unreachable descriptor
            }
          })
        );

        resolve(devices);
      }, timeoutMs);
    });
  });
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

async function castUrlToDlna(controlUrl, streamUrl, title) {
  const safeTitle = escapeXml(title || 'Basha IPTV');
  const safeUrl = escapeXml(streamUrl);
  const didl = escapeXml(
    `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${safeTitle}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:video/mp4:*">${safeUrl}</res></item></DIDL-Lite>`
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

module.exports = { discoverDlnaDevices, castUrlToDlna };