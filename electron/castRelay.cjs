const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function mediaUrl(value, base) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid media URL');
  return url;
}

function mimeType(value, kind) {
  const path = mediaUrl(value).pathname.toLowerCase();
  const types = {
    m3u8: 'application/x-mpegurl', mpd: 'application/dash+xml',
    ts: 'video/mp2t', mp4: 'video/mp4', m4v: 'video/mp4',
    mkv: 'video/x-matroska', webm: 'video/webm',
  };
  return types[path.split('.').pop()] || (kind === 'live' ? 'application/x-mpegurl' : 'video/mp4');
}

function createCastRelay() {
  const secret = crypto.randomBytes(32);
  const sign = (url, ua, expires) => crypto.createHmac('sha256', secret)
    .update(JSON.stringify([url, ua, expires])).digest('base64url');

  function createUrl(base, target, userAgent, expires = Date.now() + 43200000) {
    const url = mediaUrl(target).href;
    const ua = String(userAgent || 'BashaIPTV/2.0').trim().slice(0, 300);
    const params = new URLSearchParams({ url, ua, expires: String(expires), token: sign(url, ua, expires) });
    return base + '/media?' + params;
  }

  async function forward(req, res) {
    const requestUrl = new URL(req.url, 'http://localhost');
    const { url, ua, expires: expiry, token } = Object.fromEntries(requestUrl.searchParams);
    const expires = Number(expiry);
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    const expected = Buffer.from(sign(url, ua, expires));
    const received = Buffer.from(token || '');
    if (!Number.isFinite(expires) || expires < Date.now() || received.length !== expected.length
        || !crypto.timingSafeEqual(received, expected)) {
      res.writeHead(403).end();
      return;
    }

    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.once('close', onClose);
    const timeout = setTimeout(onClose, 15000);
    try {
      let target = mediaUrl(url);
      for (const key of ['_HLS_msn', '_HLS_part', '_HLS_skip']) {
        const value = requestUrl.searchParams.get(key);
        if (value && /^(\d+|YES|v2)$/.test(value)) target.searchParams.set(key, value);
      }
      const headers = { 'User-Agent': ua, 'Accept-Encoding': 'identity' };
      if (req.headers.range) headers.Range = req.headers.range;
      let upstream;
      for (let redirects = 0; redirects <= 5; redirects++) {
        upstream = await fetch(target, { method: req.method, headers, redirect: 'manual', signal: controller.signal });
        const location = upstream.headers.get('location');
        if (upstream.status < 300 || upstream.status >= 400 || !location) break;
        await upstream.body?.cancel();
        if (redirects === 5) throw new Error('Too many media redirects');
        target = mediaUrl(location, target);
      }

      const type = upstream.headers.get('content-type');
      const hls = upstream.ok && (/\.m3u8$/i.test(target.pathname) || /mpegurl/i.test(type || ''));
      if (hls && req.method === 'GET') {
        const chunks = [];
        let size = 0;
        for await (const chunk of upstream.body) {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) throw new Error('HLS manifest too large');
          chunks.push(chunk);
        }
        const text = Buffer.concat(chunks).toString('utf8');
        const proxy = (value) => {
          try { return createUrl('', mediaUrl(value, target).href, ua, expires); }
          catch { return value; }
        };
        const playlist = text.trimStart().startsWith('#EXTM3U') ? text.split(/\r?\n/).map(line => {
          const value = line.trim();
          if (!value) return line;
          if (value.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, uri) => 'URI="' + proxy(uri) + '"');
          return proxy(value);
        }).join('\n') : text;
        res.writeHead(upstream.status, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(playlist),
        }).end(playlist);
        return;
      }

      clearTimeout(timeout);
      const outgoing = {};
      for (const name of ['content-type', 'accept-ranges', 'content-range']) {
        if (upstream.headers.has(name)) outgoing[name] = upstream.headers.get(name);
      }
      if (!upstream.headers.has('content-encoding') && upstream.headers.has('content-length')) {
        outgoing['content-length'] = upstream.headers.get('content-length');
      }
      res.writeHead(upstream.status, outgoing);
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
      else res.end();
    } catch {
      if (!res.headersSent && !res.destroyed) res.writeHead(502).end();
      else if (!res.destroyed) res.destroy();
    } finally {
      clearTimeout(timeout);
      res.removeListener('close', onClose);
      controller.abort();
    }
  }

  return {
    mimeType, createUrl,
    handle(req, res) {
      if (req.url?.split('?')[0] !== '/media') return false;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      void forward(req, res).catch(() => { if (!res.headersSent) res.writeHead(400).end(); else res.destroy(); });
      return true;
    },
  };
}

module.exports = { createCastRelay };
