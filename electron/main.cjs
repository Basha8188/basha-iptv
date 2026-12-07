const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { discoverDlnaDevices, castUrlToDlna } = require('./dlna.cjs');

let mainWindow = null;
let castServer = null;
const CAST_PORT = 45890;

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function startCompanionCastServer() {
  if (castServer) return;
  castServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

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

    if (req.url && req.url.startsWith('/chromecast')) {
      const u = new URL(req.url, 'http://localhost');
      const streamUrl = u.searchParams.get('url') || '';
      const title = u.searchParams.get('title') || 'Basha IPTV';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Basha IPTV — Chromecast</title>
<script src="https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1"></script>
<style>body{margin:0;background:#07080d;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
.box{max-width:460px;width:100%;background:#111422;border:1px solid rgba(255,255,255,.12);border-radius:24px;padding:24px;text-align:center}
h2{margin:0 0 8px;color:#c4b5fd}p{font-size:13px;color:#94a3b8}
button{margin-top:16px;padding:13px 24px;border:0;border-radius:14px;background:linear-gradient(90deg,#7c3aed,#c026d3);color:#fff;font-weight:700;font-size:15px;cursor:pointer;width:100%}
#st{margin-top:12px;font-size:13px;color:#6ee7b7}</style></head><body><div class="box">
<h2>Basha IPTV — إرسال عبر Chromecast</h2>
<p>${title.replace(/</g, '&lt;')}</p>
<button onclick="startCast()">اختر جهاز Chromecast / Android TV</button>
<div id="st">افتح هذه الصفحة في متصفح Google Chrome ثم اضغط الزر أعلاه.</div>
</div><script>
const STREAM_URL = ${JSON.stringify(streamUrl)};
const TITLE = ${JSON.stringify(title)};
window['__onGCastApiAvailable'] = function(isAvailable) {
  if (isAvailable) {
    cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
    });
    document.getElementById('st').textContent = 'Chromecast جاهز! اضغط الزر لاختيار الشاشة.';
  }
};
async function startCast() {
  try {
    const ctx = cast.framework.CastContext.getInstance();
    await ctx.requestSession();
    const session = ctx.getCurrentSession();
    const ct = STREAM_URL.includes('.m3u8') ? 'application/x-mpegurl' : 'video/mp4';
    const mediaInfo = new chrome.cast.media.MediaInfo(STREAM_URL, ct);
    const meta = new chrome.cast.media.GenericMediaMetadata();
    meta.title = TITLE;
    mediaInfo.metadata = meta;
    await session.loadMedia(new chrome.cast.media.LoadRequest(mediaInfo));
    document.getElementById('st').textContent = 'تم الإرسال للشاشة بنجاح!';
  } catch (e) {
    document.getElementById('st').textContent = 'تأكد أنك فاتح في Chrome وأن الشاشة على نفس الواي فاي: ' + (e.message || e);
  }
}
</script></body></html>`);
      return;
    }

    if (req.url === '/pair' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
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
async function send(){var b={type:type.value,name:name.value,url:url.value,username:u.value,password:p.value,macAddress:mac.value};
var r=await fetch('/transfer-playlist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
msg.textContent=r.ok?'تم الإرسال بنجاح! جاري التفعيل على الشاشة...':'حدث خطأ أثناء الإرسال';}
</script></body></html>`);
      return;
    }

    if (req.url === '/transfer-playlist' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('basha:playlist-received', payload);
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid playlist payload' }));
        }
      });
      return;
    }

    if (req.url === '/cast' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('basha:cast-received', payload);
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid cast payload' }));
        }
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  castServer.listen(CAST_PORT, '0.0.0.0');
  castServer.on('error', () => {});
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
      webSecurity: false,
    },
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    delete headers['access-control-allow-origin'];
    delete headers['Access-Control-Allow-Origin'];
    headers['Access-Control-Allow-Origin'] = ['*'];
    headers['Access-Control-Allow-Headers'] = ['*'];
    callback({ responseHeaders: headers });
  });

  const isDev = !app.isPackaged;
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  startCompanionCastServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (castServer) castServer.close();
  if (process.platform !== 'darwin') app.quit();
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
ipcMain.handle('basha:discover-tvs', async () => {
  return await discoverDlnaDevices(2600);
});

ipcMain.handle('basha:cast-dlna', async (_e, { controlUrl, url, title }) => {
  return await castUrlToDlna(controlUrl, url, title);
});

ipcMain.handle('basha:open-chrome-cast', async (_e, { url, title }) => {
  const castPage = `http://127.0.0.1:${CAST_PORT}/chromecast?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title || 'Basha IPTV')}`;
  await shell.openExternal(castPage);
  return { ok: true, url: castPage };
});