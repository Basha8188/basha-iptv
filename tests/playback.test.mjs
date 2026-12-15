import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { createServer as createViteServer } from 'vite';
import castRelay from '../electron/castRelay.cjs';
import dlna from '../electron/dlna.cjs';
import googleCast from '../electron/googleCastDiscovery.cjs';
import googleCastSender from '../electron/googleCastSender.cjs';

async function listen(t, handler) {
  const server = createServer((req, res) => {
    Promise.resolve().then(() => handler(req, res)).catch(error => {
      t.diagnostic(String(error));
      res.writeHead(500).end();
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

async function loadModules(t) {
  const vite = await createViteServer({
    configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  });
  t.after(() => vite.close());
  return vite;
}

test('the native Windows sender loads a receiver and controls the session directly', async () => {
  const sent = [];
  const player = new EventEmitter();
  let state = { mediaSessionId: 17, playerState: 'PLAYING', currentTime: 33,
    supportedMediaCommands: 3, media: { contentId: 'http://127.0.0.1/movie.mp4', duration: 180 } };
  player.media = {
    request(command, done) {
      sent.push(command);
      if (command.type === 'PAUSE') state = { ...state, playerState: 'PAUSED' };
      if (command.type === 'SEEK') state = { ...state, currentTime: command.currentTime };
      if (command.type === 'STOP') state = { ...state, playerState: 'IDLE', idleReason: 'CANCELLED' };
      done(null, { type: 'MEDIA_STATUS', status: [state] });
    },
  };
  class Client extends EventEmitter {
    connect(endpoint, done) { assert.equal(endpoint.host, '127.0.0.1'); done(); }
    getSessions(done) { done(null, []); }
    launch(receiver, done) { assert.equal(receiver.APP_ID, 'CC1AD845'); done(null, player); }
    close() {}
  }
  const captured = [];
  const sender = googleCastSender.createGoogleCastSender(value => captured.push(value), {
    Client, DefaultMediaReceiver: { APP_ID: 'CC1AD845' },
  });
  await sender.playOn({ host: '127.0.0.1', name: 'TV' },
    { url: state.media.contentId, mime: 'video/mp4' }, { title: 'Movie', kind: 'movie', position: 33 });
  assert.equal(sent[0].currentTime, 33);
  assert.equal(sent[0].media.streamType, 'BUFFERED');
  assert.equal(sender.getStatus().phase, 'PLAYING');
  assert.equal((await sender.control('pause')).phase, 'PAUSED');
  assert.equal((await sender.control('forward')).position, 43);
  assert.equal(sent.find(command => command.type === 'SEEK').mediaSessionId, 17);
  await sender.control('stop');
  assert.equal(captured.at(-1), null);
});

test('Windows discovery reads a Google Cast PTR answer and friendly name', () => {
  const encodedName = name => Buffer.concat([
    ...name.split('.').map(part => Buffer.concat([Buffer.from([part.length]), Buffer.from(part)])),
    Buffer.from([0]),
  ]);
  const service = encodedName('_googlecast._tcp.local');
  const record = (owner, type, data) => {
    const header = Buffer.alloc(10);
    header.writeUInt16BE(type, 0);
    header.writeUInt16BE(1, 2);
    header.writeUInt16BE(data.length, 8);
    return Buffer.concat([owner, header, data]);
  };
  const instance = Buffer.concat([Buffer.from([7]), Buffer.from('TV-1234'), Buffer.from([0xc0, 12])]);
  const ptr = record(service, 12, instance);
  const friendlyName = Buffer.from('fn=Living Room TV');
  const txt = record(instance, 16, Buffer.concat([Buffer.from([friendlyName.length]), friendlyName]));
  const response = Buffer.concat([Buffer.from([0, 0, 0x84, 0, 0, 0, 0, 2, 0, 0, 0, 0]), ptr, txt]);
  assert.deepEqual(googleCast.parseCastAnnouncements(response), [
    { id: 'google-cast:tv-1234._googlecast._tcp.local', name: 'Living Room TV', hasFriendlyName: true },
  ]);
  assert.deepEqual(googleCast.parseCastAnnouncements(response.subarray(0, 20)), []);
});

test('DLNA discovery reads a namespaced UPnP renderer and its control URL', () => {
  const location = 'http://192.168.1.24:9197/device.xml';
  assert.equal(dlna.readSsdpLocation(Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: ' + location + '\r\n'), '192.168.1.24'), location);
  const description = '<d:root><d:friendlyName>Room &amp; TV</d:friendlyName><d:service>' +
    '<d:serviceType>urn:schemas-upnp-org:service:AVTransport:2</d:serviceType>' +
    '<d:controlURL>/upnp/av</d:controlURL></d:service></d:root>';
  assert.deepEqual(dlna.readRendererDescription(description, location), {
    controlUrl: 'http://192.168.1.24:9197/upnp/av', name: 'Room & TV', manufacturer: 'DLNA',
  });
});

test('a receiver loads redirected HLS media, keys and segments through the sender', async t => {
  const seen = [];
  const origin = await listen(t, (req, res) => {
    seen.push({ path: req.url, ua: req.headers['user-agent'] });
    if (req.url === '/start.m3u8') return res.writeHead(302, { Location: '/live/index.m3u8' }).end();
    if (req.url.startsWith('/live/index.m3u8')) {
      return res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
        .end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="enc.bin"\n#EXTINF:4,\nvideo.ts\n');
    }
    res.end(req.url.endsWith('enc.bin') ? 'key' : 'segment');
  });
  const relay = castRelay.createCastRelay();
  const sender = await listen(t, (req, res) => relay.handle(req, res));
  const response = await fetch(relay.createUrl(sender, origin + '/start.m3u8', 'IPTV test'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const playlist = await response.text();
  const key = playlist.match(/URI="([^"]+)"/)[1];
  const segment = playlist.split('\n').find(line => line.startsWith('/media?'));
  assert.equal(await (await fetch(sender + key)).text(), 'key');
  assert.equal(await (await fetch(sender + segment)).text(), 'segment');
  assert.deepEqual(seen.map(r => r.path), ['/start.m3u8', '/live/index.m3u8', '/live/enc.bin', '/live/video.ts']);
  assert.ok(seen.every(r => r.ua === 'IPTV test'));
});

test('DLNA loads relayed video and forwards byte ranges and playback commands', async t => {
  const origin = await listen(t, (req, res) => {
    assert.equal(req.headers.range, 'bytes=1-2');
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 1-2/4', 'Content-Length': 2 }).end('bc');
  });
  const relay = castRelay.createCastRelay();
  const sender = await listen(t, (req, res) => relay.handle(req, res));
  const video = relay.createUrl(sender, origin + '/title.mp4');
  const commands = [];
  const tv = await listen(t, async (req, res) => {
    const action = req.headers.soapaction.split('#')[1].replace('"', '');
    let envelope = '';
    for await (const chunk of req) envelope += chunk;
    commands.push(action);
    if (action === 'SetAVTransportURI') {
      const url = envelope.match(/<CurrentURI>(.*?)<\/CurrentURI>/)[1].replaceAll('&amp;', '&');
      const media = await fetch(url, { headers: { Range: 'bytes=1-2' } });
      assert.equal(media.status, 206);
      assert.equal(media.headers.get('content-range'), 'bytes 1-2/4');
      assert.equal(await media.text(), 'bc');
    }
    if (action === 'Seek') assert.match(envelope, /<Target>00:00:35<\/Target>/);
    res.end(action === 'GetPositionInfo' ? '<RelTime>00:00:25</RelTime>'
      : action === 'GetCurrentTransportActions' ? '<Actions>Play,Pause,Seek</Actions>' : 'OK');
  });
  await dlna.castUrlToDlna(tv, video, 'Film', 'video/mp4');
  assert.equal(await dlna.supportsDlnaSeek(tv), true);
  await dlna.controlDlna(tv, 'pause');
  await dlna.controlDlna(tv, 'forward');
  assert.deepEqual(commands, ['SetAVTransportURI', 'Play', 'GetCurrentTransportActions', 'Pause', 'GetPositionInfo', 'Seek']);
});

test('a large VOD library distinguishes search matches, category counts, and page ranges', async t => {
  const vite = await loadModules(t);
  const { browseVod, getVodPage } = await vite.ssrLoadModule('/src/services/vodBrowse.ts');
  const { normalizeSearchText } = await vite.ssrLoadModule('/src/db/database.ts');
  const catalog = Array.from({ length: 18220 }, (_, index) => ({
    id: String(index),
    group: index < 10000 ? 'Arabic' : 'International',
    name: index === 17 || index === 10023 ? 'البَطَل' : 'Film ' + index,
    normalizedName: index === 17 || index === 10023 ? 'البطل' : 'film ' + index,
  }));
  const searched = browseVod(catalog, 'Arabic', normalizeSearchText('بطل'));
  assert.equal(searched.totalMatches, 2);
  assert.equal(searched.matching.length, 1);
  assert.deepEqual(searched.groups, [
    { name: 'Arabic', total: 10000, matches: 1 },
    { name: 'International', total: 8220, matches: 1 },
  ]);
  const cleared = browseVod(catalog, null, '');
  const initial = getVodPage(cleared.matching, 1);
  const final = getVodPage(cleared.matching, initial.totalPages);
  assert.equal(initial.visible.length, 120);
  assert.equal(final.totalPages, 152);
  assert.equal(final.start, 18120);
  assert.equal(final.end, 18220);
  assert.equal(final.visible.at(-1).id, '18219');
});

test('M3U preserves commas and resolves relative media and EPG URLs', async t => {
  const vite = await loadModules(t);
  const { parseM3U } = await vite.ssrLoadModule('/src/services/m3uParser.ts');
  const result = parseM3U(
    '#EXTM3U x-tvg-url="guide.xml"\n#EXTINF:-1 group-title="Kids, News",World, Local\nstreams/live.m3u8',
    'fixture', 'https://fixture.invalid/iptv/list.m3u',
  );
  assert.equal(result.items[0].name, 'World, Local');
  assert.equal(result.items[0].group, 'Kids, News');
  assert.equal(result.items[0].url, 'https://fixture.invalid/iptv/streams/live.m3u8');
  assert.equal(result.epgUrl, 'https://fixture.invalid/iptv/guide.xml');
});

test('Xtream reports failure if account validation succeeds but the catalog cannot load', async t => {
  const vite = await loadModules(t);
  const { syncXtreamPlaylist } = await vite.ssrLoadModule('/src/services/xtreamClient.ts');
  t.mock.method(globalThis, 'fetch', async url => new URL(url).searchParams.has('action')
    ? new Response('', { status: 503 })
    : Response.json({ user_info: { auth: 1 } }));
  const previousWindow = globalThis.window;
  globalThis.window = { bashaDesktop: { isElectron: true } };
  t.after(() => { globalThis.window = previousWindow; });
  await assert.rejects(syncXtreamPlaylist({
    playlistId: 'fixture', serverUrl: 'https://fixture.invalid', username: 'user', password: 'password', useProxy: false,
  }), /لم يتم تحميل/);
});

test('a password-protected backup round-trips playlists and favorites', async t => {
  const vite = await loadModules(t);
  const { sealBackup, openBackup } = await vite.ssrLoadModule('/src/services/backup.ts');
  const data = {
    version: 2,
    playlists: [{ id: 'playlist', type: 'm3u', name: 'My playlist', channelCount: 1, movieCount: 0, seriesCount: 0 }],
    channels: [{
      id: 'channel', playlistId: 'playlist', kind: 'live', name: 'One',
      normalizedName: 'one', group: 'News', url: 'https://fixture.invalid/iptv/live.m3u8',
    }],
    favorites: [{ channelId: 'channel', addedAt: 1 }],
    history: [],
  };
  const backup = await sealBackup(data, 'my example password');
  assert.ok(!backup.includes('fixture.invalid'));
  const restore = await openBackup(backup, 'my example password');
  assert.deepEqual(restore.playlists, data.playlists);
  assert.deepEqual(restore.channels, data.channels);
  assert.deepEqual(restore.favorites, data.favorites);
  await assert.rejects(openBackup(backup, 'wrong password'));
});
