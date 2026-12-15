import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import http from 'node:http';
import https from 'node:https';

/**
 * Built-in IPTV CORS proxy for dev & preview modes.
 * Allows M3U, Xtream Codes API, XMLTV EPG, HLS (.m3u8), and MPEG-TS (.ts) streams
 * to load cleanly in browsers without CORS errors.
 */
function iptvProxyPlugin(): Plugin {
  const handleProxy = (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => {
    if (req.url?.split('?')[0] !== '/api/proxy') {
      next();
      return;
    }

    if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && !['http', 'https'].some(scheme => req.headers.origin === `${scheme}://${req.headers.host}`))) {
      res.writeHead(403).end();
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method || '')) {
      res.writeHead(405).end();
      return;
    }

    try {
      const parsed = new URL(req.url, 'http://localhost');
      const targetUrl = parsed.searchParams.get('url');
      const customUa = parsed.searchParams.get('ua') || 'BashaIPTV/1.0 (SmartTV; Android TV)';
      const stalkerMac = parsed.searchParams.get('mac');
      const stalkerToken = parsed.searchParams.get('token');
      if (!targetUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing url parameter' }));
        return;
      }

      const original = new URL(targetUrl);
      for (const key of ['_HLS_msn', '_HLS_part', '_HLS_skip']) {
        const value = parsed.searchParams.get(key);
        if (value && /^(\d+|YES|v2)$/.test(value)) original.searchParams.set(key, value);
      }
      const forwardRequest = (urlStr: string, redirectsLeft = 5) => {
        const target = new URL(urlStr);
        if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
          res.writeHead(400).end();
          return;
        }
        const client = target.protocol === 'https:' ? https : http;
        const headers: Record<string, string> = {
          'User-Agent': customUa,
          Accept: '*/*',
        };
        if (stalkerMac && original.origin === target.origin) {
          headers.Cookie = `mac=${encodeURIComponent(stalkerMac)}; stb_lang=en; timezone=UTC`;
        }
        if (stalkerToken && original.origin === target.origin) {
          headers.Authorization = `Bearer ${stalkerToken}`;
        }
        if (req.headers.range) {
          headers.Range = String(req.headers.range);
        }

        const proxyReq = client.request(
          target,
          {
            method: req.method || 'GET',
            headers,
            timeout: 15000,
          },
          (proxyRes) => {
            const status = proxyRes.statusCode || 200;
            if (status >= 300 && status < 400 && proxyRes.headers.location && redirectsLeft > 0) {
              const nextUrl = new URL(proxyRes.headers.location, target).toString();
              proxyRes.resume();
              forwardRequest(nextUrl, redirectsLeft - 1);
              return;
            }

            const outHeaders: Record<string, string | string[]> = {
              'X-IPTV-Source-Url': target.href,
            };

            const contentType = proxyRes.headers['content-type'] || '';
            if (contentType) outHeaders['Content-Type'] = contentType;
            if (proxyRes.headers['content-length']) {
              outHeaders['Content-Length'] = proxyRes.headers['content-length'];
            }
            if (proxyRes.headers['content-range']) {
              outHeaders['Content-Range'] = proxyRes.headers['content-range'];
            }
            if (proxyRes.headers['accept-ranges']) {
              outHeaders['Accept-Ranges'] = proxyRes.headers['accept-ranges'];
            }

            const isM3u8 =
              target.pathname.toLowerCase().endsWith('.m3u8') ||
              contentType.toLowerCase().includes('mpegurl');

            if (isM3u8 && parsed.searchParams.get('raw') !== '1' && req.method === 'GET') {
              const chunks: Buffer[] = [];
              let bytes = 0;
              proxyRes.on('data', (chunk: Buffer) => {
                bytes += chunk.length;
                if (bytes > 4 * 1024 * 1024) {
                  proxyRes.destroy();
                  if (!res.headersSent) res.writeHead(502).end('HLS manifest too large');
                  return;
                }
                chunks.push(chunk);
              });
              proxyRes.on('end', () => {
                const body = Buffer.concat(chunks).toString('utf-8');
                const rewritten = body
                  .split(/\r?\n/)
                  .map((line) => {
                    const trimmed = line.trim();
                    if (!trimmed) return line;
                    if (trimmed.startsWith('#')) {
                      return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
                        try {
                          const abs = new URL(uri, target).toString();
                          return `URI="/api/proxy?url=${encodeURIComponent(abs)}&ua=${encodeURIComponent(customUa)}"`;
                        } catch { return _m; }
                      });
                    }
                    try {
                      const abs = new URL(trimmed, target).toString();
                      return `/api/proxy?url=${encodeURIComponent(abs)}&ua=${encodeURIComponent(customUa)}`;
                    } catch {
                      return line;
                    }
                  })
                  .join('\n');

                delete outHeaders['Content-Length'];
                outHeaders['Content-Type'] = 'application/vnd.apple.mpegurl; charset=utf-8';
                res.writeHead(status, outHeaders);
                res.end(rewritten);
              });
              return;
            }

            res.writeHead(status, outHeaders);
            proxyRes.pipe(res);
          }
        );

        proxyReq.on('error', (err) => {
          if (!res.headersSent) {
            res.writeHead(502, {
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*',
            });
            res.end(JSON.stringify({ error: err.message }));
          }
        });

        proxyReq.once('timeout', () => proxyReq.destroy(new Error('Upstream timeout')));
        res.once('close', () => proxyReq.destroy());

        proxyReq.end();
      };

      forwardRequest(original.href);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid URL' }));
    }
  };

  return {
    name: 'basha-iptv-proxy',
    configureServer(server) {
      server.middlewares.use(handleProxy);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleProxy);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), iptvProxyPlugin()],
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'zustand'],
          'vendor-media': ['hls.js', 'mpegts.js'],
          'vendor-data': ['dexie', 'qrcode'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
  preview: { host: '127.0.0.1' },
});
