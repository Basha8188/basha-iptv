const { app, BrowserWindow, ipcMain, session, shell, protocol, net } = require('electron');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { discoverDlnaDevices, castUrlToDlna, controlDlna, supportsDlnaSeek } = require('./dlna.cjs');
const { createCastRelay } = require('./castRelay.cjs');
const { discoverGoogleCastDevices } = require('./googleCastDiscovery.cjs');
const { createGoogleCastSender } = require('./googleCastSender.cjs');
const crypto = require('node:crypto');

let mainWindow = null;
let castServer = null;
const CAST_PORT = 45890;
const relay = createCastRelay();
const googleCastSender = createGoogleCastSender(status => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('basha:google-cast-status', status);
});
let discoveredTvs = new Map();
let pairing = null;
const transfers = new Map();
const appDirectory = path.join(__dirname, '../dist');
let legacySnapshot;
protocol.registerSchemesAsPrivileged([{ scheme: 'basha', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  const names = Object.keys(interfaces).sort((a, b) => Number(/virtual|vpn|hyper-v|vmware|wsl|tun|tap/i.test(a)) - Number(/virtual|vpn|hyper-v|vmware|wsl|tun|tap/i.test(b)));
  for (const name of names) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

async function readPayload(req) {
  const buffers = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 16384) throw new Error('Request body too large');
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

function verifyPairing(req) {
  if (!pairing || Date.now() > pairing.expires || pairing.failures >= 12) return false;
  const supplied = Buffer.from(String(req.headers['x-basha-code'] ?? ''));
  const expected = Buffer.from(pairing.code);
  const valid = supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  if (!valid) pairing.failures++;
  return valid;
}

function validatePayload(value, cast) {
  if (!value || typeof value !== 'object' || typeof value.url !== 'string') throw new Error('Missing URL');
  const url = new URL(value.url);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
  if (cast) {
    if (!['live', 'movie', 'series'].includes(value.kind) || typeof value.title !== 'string') throw new Error('Invalid cast');
    return {
      url: url.href, title: value.title.slice(0, 300), kind: value.kind,
      position: Number.isFinite(value.position) && value.position >= 0 ? value.position : 0,
    };
  }
  const { type, username, password, macAddress } = value;
  if (!['m3u', 'xtream', 'stalker'].includes(type)
      || (type === 'xtream' && (typeof username !== 'string' || !username || typeof password !== 'string' || !password))
      || (type === 'stalker' && (typeof macAddress !== 'string' || !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(macAddress)))) {
    throw new Error('Invalid playlist');
  }
  return { url: url.href, type, username, password, macAddress, name: String(value.name ?? '').slice(0, 300) };
}

async function receiveCompanion(req, res, cast) {
  if (!verifyPairing(req)) { res.writeHead(403).end(); return; }
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) {
    res.writeHead(503).end();
    return;
  }
  let payload;
  try {
    payload = validatePayload(await readPayload(req), cast);
  } catch {
    if (!res.destroyed) res.writeHead(400).end();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) { res.writeHead(503).end(); return; }
  if (cast) {
    mainWindow.webContents.send('basha:cast-received', payload);
    res.writeHead(202).end();
  } else {
    if (transfers.size >= 2) { res.writeHead(429).end(); return; }
    const id = crypto.randomUUID();
    const confirmed = new Promise(resolve => {
      const timer = setTimeout(() => { transfers.delete(id); resolve(504); }, 70000);
      transfers.set(id, ok => {
        clearTimeout(timer);
        transfers.delete(id);
        resolve(ok ? 200 : 422);
      });
    });
    mainWindow.webContents.send('basha:playlist-received', payload, id);
    res.writeHead(await confirmed).end();
  }
}

function startCompanionCastServer() {
  if (castServer) return;
  castServer = http.createServer((req, res) => {
    if (relay.handle(req, res)) return;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Basha-Code');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          app: 'Basha IPTV',
          device: os.hostname(),
          platform: process.platform,
          version: app.getVersion(),
        })
      );
      return;
    }

    if (req.url === '/pair' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Basha IPTV — إرسال اشتراك للتليفزيون</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#07080d;color:#f1f5f9;padding:20px;display:flex;justify-content:center}
.card{width:100%;max-width:420px;background:#111422;border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:22px}
h1{font-size:20px;margin:0 0 6px;color:#c4b5fd}p{font-size:13px;color:#94a3b8;margin:0 0 16px}
label{display:block;font-size:12px;margin:10px 0 4px;color:#cbd5e1}
input,select{width:100%;box-sizing:border-box;padding:11px;border-radius:12px;border:1px solid rgba(255,255,255,.15);background:#07080d;color:#fff;font-size:14px}
button{width:100%;margin-top:16px;padding:13px;border:0;border-radius:14px;background:linear-gradient(90deg,#7c3aed,#c026d3);color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.msg{margin-top:12px;font-size:13px;color:#6ee7b7;text-align:center}
</style></head><body><div class="card">
<h1>Basha IPTV — نقل سريع</h1>
<p>أدخل بيانات اشتراكك من الموبايل وسيتم إضافتها فورًا على الشاشة.</p>
<label>نوع الاشتراك</label>
<select id="type" onchange="toggle()"><option value="xtream">Xtream Codes API</option><option value="m3u">رابط M3U / M3U8</option><option value="stalker">Stalker Portal (MAC)</option></select>
<label>اسم القائمة</label><input id="name" placeholder="مثال: اشتراك البيت"/>
<label>الرابط (Server / M3U / Portal URL)</label><input id="url" dir="ltr" placeholder="http://..."/>
<div id="xt"><label>Username</label><input id="u" dir="ltr"/><label>Password</label><input id="p" type="password" dir="ltr"/></div>
<div id="st" style="display:none"><label>MAC Address</label><input id="mac" dir="ltr" placeholder="00:1A:79:12:34:56"/></div>
<button onclick="send()">إرسال الآن للتليفزيون / اللاب</button>
<div class="msg" id="msg"></div>
</div><script>
function toggle(){var t=document.getElementById('type').value;document.getElementById('xt').style.display=t==='xtream'?'block':'none';document.getElementById('st').style.display=t==='stalker'?'block':'none';}
async function send(){
  const field = (id) => document.getElementById(id);
  const b = {type:field('type').value,name:field('name').value,url:field('url').value,
    username:field('u').value,password:field('p').value,macAddress:field('mac').value};
  field('msg').textContent = 'جاري تفعيل القائمة…';
  try {
    const code = new URLSearchParams(location.hash.slice(1)).get('code') || '';
    const r = await fetch('/transfer-playlist',{method:'POST',headers:{'Content-Type':'application/json','X-Basha-Code':code},body:JSON.stringify(b)});
    field('msg').textContent = r.ok ? 'تمت إضافة القائمة' : r.status === 403
      ? 'رمز الاقتران منتهي أو غير صحيح. افتح QR جديد.' : 'تعذر إضافة القائمة. راجع البيانات وحالة السيرفر.';
  } catch { field('msg').textContent = 'تعذر الاتصال بالتطبيق المستقبل.'; }
}
</script></body></html>`);
      return;
    }

    if (req.method === 'POST' && ['/transfer-playlist', '/cast'].includes(req.url)) {
      void receiveCompanion(req, res, req.url === '/cast').catch(() => {
        if (!res.headersSent && !res.destroyed) res.writeHead(500).end();
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  castServer.listen(CAST_PORT, '0.0.0.0');
  castServer.on('error', () => {});
}

function registerAppProtocol() {
  protocol.handle('basha', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response(null, { status: 404 });
    try {
      const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const file = path.resolve(appDirectory, '.' + requested);
      const relative = path.relative(appDirectory, file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return new Response(null, { status: 404 });
      const response = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src * data: blob:; media-src * blob: data:; connect-src *; worker-src 'self' blob:; object-src 'none'; frame-src 'none'");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

async function readLegacyStorage() {
  const legacy = new BrowserWindow({
    show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await legacy.loadFile(path.join(appDirectory, 'legacy-storage.html'));
    return await legacy.webContents.executeJavaScript(`
      (async () => {
        const name = 'BashaIPTV_DB_v1';
        const settings = localStorage.getItem('basha_iptv_settings_v1');
        const activePlaylistId = localStorage.getItem('basha-active-playlist');
        const snapshot = { settings, activePlaylistId };
        if (!(await indexedDB.databases()).some(db => db.name === name)) return snapshot;
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const stores = Array.from(db.objectStoreNames).filter(store =>
            ['playlists', 'channels', 'favorites', 'history', 'epg'].includes(store)
          );
          if (!stores.length) return snapshot;
          const transaction = db.transaction(stores, 'readonly');
          await Promise.all(stores.map(store => new Promise((resolve, reject) => {
            const request = transaction.objectStore(store).getAll();
            request.onsuccess = () => { snapshot[store] = request.result; resolve(); };
            request.onerror = () => reject(request.error);
          })));
          return snapshot;
        } finally {
          db.close();
        }
      })()
    `);
  } finally {
    legacy.destroy();
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#07080d',
    title: 'Basha IPTV',
    icon: path.join(__dirname, '../build/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: true,
      sandbox: true,
    },
  });

  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (details.webContentsId !== mainWindow?.webContents.id || !['xhr', 'media', 'image'].includes(details.resourceType)) {
      callback({});
      return;
    }
    const headers = { ...details.responseHeaders };
    delete headers['access-control-allow-origin'];
    delete headers['Access-Control-Allow-Origin'];
    headers['Access-Control-Allow-Origin'] = ['*'];
    headers['Access-Control-Allow-Headers'] = ['*'];
    callback({ responseHeaders: headers });
  });

  const isDev = !app.isPackaged;
  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadURL('basha://app/index.html');
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  registerAppProtocol();
  startCompanionCastServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    castServer?.close();
    app.quit();
  }
});

ipcMain.handle('basha:arm-receiver', (event) => {
  trustCastCaller(event);
  if (!pairing || Date.now() >= pairing.expires || pairing.failures >= 12) {
    pairing = { code: String(crypto.randomInt(10000000, 100000000)), expires: Date.now() + 10 * 60 * 1000, failures: 0 };
  }
  return { code: pairing.code, ip: getLocalIp(), castPort: CAST_PORT };
});

ipcMain.handle('basha:playlist-result', (event, { id, ok }) => {
  trustCastCaller(event);
  transfers.get(id)?.(Boolean(ok));
});

ipcMain.handle('basha:get-device-info', () => ({
  isElectron: true,
  hostname: os.hostname(),
  ip: getLocalIp(),
  castPort: CAST_PORT,
  platform: process.platform,
}));

ipcMain.handle('basha:toggle-fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

ipcMain.handle('basha:set-always-on-top', (_e, flag) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(Boolean(flag));
  return Boolean(flag);
});

ipcMain.handle('basha:set-fullscreen', (_e, flag) => {
  if (!mainWindow) return false;
  mainWindow.setFullScreen(Boolean(flag));
  return Boolean(flag);
});

ipcMain.handle('basha:minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('basha:close-window', () => {
  if (mainWindow) mainWindow.close();
});
function trustCastCaller(event) {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame
      || event.senderFrame.url !== mainWindow.webContents.getURL()) throw new Error('Invalid cast caller');
}

function receiverMedia(payload, device) {
  const mime = relay.mimeType(payload.url, payload.kind);
  const address = device?.localAddress && device.localAddress !== '0.0.0.0'
    ? device.localAddress : getLocalIp();
  const url = mime === 'application/dash+xml' ? payload.url
    : relay.createUrl(`http://${address}:${CAST_PORT}`, payload.url, payload.userAgent);
  return { url, mime };
}

ipcMain.handle('basha:legacy-storage', (event) => {
  trustCastCaller(event);
  if (!app.isPackaged) return null;
  legacySnapshot ??= readLegacyStorage().catch(error => { legacySnapshot = undefined; throw error; });
  return legacySnapshot;
});

ipcMain.handle('basha:stalker-json', async (event, { url, mac, token, userAgent }) => {
  trustCastCaller(event);
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || !/\.php$/i.test(target.pathname)
      || !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(mac)) throw new Error('Invalid Stalker portal');
  const headers = { 'User-Agent': userAgent || 'BashaIPTV/2.0', Cookie: `mac=${encodeURIComponent(mac)}; stb_lang=en; timezone=UTC` };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(target, { headers, redirect: 'manual', signal: AbortSignal.timeout(25000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Stalker returned HTTP ${response.status}`);
  }
  return response.json();
});

ipcMain.handle('basha:discover-tvs', async (event) => {
  trustCastCaller(event);
  const [dlna, googleCast] = await Promise.all([discoverDlnaDevices(), discoverGoogleCastDevices()]);
  const devices = [...googleCast, ...dlna];
  for (const device of devices) discoveredTvs.set(device.controlUrl || device.id, device);
  return devices;
});

ipcMain.handle('basha:cast-dlna', async (event, payload) => {
  trustCastCaller(event);
  if (!discoveredTvs.has(payload.controlUrl)) throw new Error('أعد البحث عن الشاشة أولاً');
  const media = receiverMedia(payload, discoveredTvs.get(payload.controlUrl));
  await castUrlToDlna(payload.controlUrl, media.url, payload.title, media.mime);
  return { ok: true, canSeek: payload.kind !== 'live' && await supportsDlnaSeek(payload.controlUrl) };
});

ipcMain.handle('basha:control-dlna', async (event, { controlUrl, command }) => {
  trustCastCaller(event);
  if (!discoveredTvs.has(controlUrl)) throw new Error('أعد البحث عن الشاشة أولاً');
  return controlDlna(controlUrl, command);
});

ipcMain.handle('basha:cast-google', async (event, payload) => {
  trustCastCaller(event);
  const device = discoveredTvs.get(payload.deviceId);
  if (device?.type !== 'cast') throw new Error('أعد البحث عن جهاز Google Cast.');
  const media = receiverMedia(payload, device);
  if (['video/mp2t', 'video/x-matroska'].includes(media.mime)) {
    throw new Error('الصيغة دي تحتاج رابط HLS أو MP4 على Google Cast.');
  }
  return googleCastSender.playOn(device, media, payload);
});

ipcMain.handle('basha:google-cast-control', (event, command) => {
  trustCastCaller(event);
  return googleCastSender.control(command);
});

ipcMain.handle('basha:google-cast-get-status', event => {
  trustCastCaller(event);
  return googleCastSender.getStatus();
});
