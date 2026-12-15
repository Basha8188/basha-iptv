const { isIPv4 } = require('node:net');
const { setTimeout: wait } = require('node:timers/promises');
const cast = require('castv2-client');

function request(start, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
    const done = (error, answer) => {
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(answer);
    };
    try { start(done); } catch (error) { done(error); }
  });
}

function createGoogleCastSender(onStatus, { Client, DefaultMediaReceiver } = cast) {
  let active;
  let operation = false;

  function close(session) {
    if (active !== session) return;
    active = undefined;
    try { session.client.close(); } catch { /* The transport may already be closed. */ }
    if (session.status) onStatus(null);
  }

  function snapshot(session, status) {
    if (!status || active !== session) return;
    if (status.media?.contentId && status.media.contentId !== session.url) return;
    if (!session.mediaSessionId && status.playerState === 'IDLE' && !status.idleReason) return;
    session.mediaSessionId = status.mediaSessionId ?? session.mediaSessionId;
    session.status = {
      channelId: session.channelId,
      device: session.device.name,
      title: session.title,
      phase: status.playerState || 'BUFFERING',
      canSeek: !session.live && Boolean(status.supportedMediaCommands & 2),
      position: Number(status.currentTime) || 0,
    };
    session.lastPosition = Number(status.currentTime) || 0;
    session.duration = status.media?.duration ?? session.duration;
    session.liveRange = status.liveSeekableRange;
    session.idleReason = status.idleReason;
    onStatus(session.status.phase === 'IDLE' ? null : session.status);
  }

  async function mediaRequest(session, message, timeout = 6500) {
    const response = await request(done => session.player.media.request(message, done), timeout,
      'الشاشة لم ترد على أمر البث.');
    if (active !== session) throw new Error('اتصال الشاشة اتقفل.');
    if (response.type !== 'MEDIA_STATUS') throw new Error('الشاشة رفضت طلب تشغيل الفيديو.');
    if (response.status?.length) snapshot(session, response.status[0]);
    return response.status?.[0];
  }

  async function playOn(device, media, payload) {
    if (operation) throw new Error('جاري إرسال فيديو إلى الشاشة.');
    if (!isIPv4(device.host)) throw new Error('تعذر تحديد عنوان جهاز Google Cast.');
    operation = true;
    if (active) close(active);
    const client = new Client();
    const session = {
      client, device, url: media.url, title: String(payload.title || 'Basha IPTV').slice(0, 300),
      live: payload.kind === 'live', channelId: payload.channelId,
    };
    active = session;
    client.on('error', () => close(session));
    client.client?.on('close', () => close(session));
    try {
      await request(done => {
        client.once('error', done);
        client.connect({ host: device.host, port: device.port || 8009,
          localAddress: device.localAddress === '0.0.0.0' ? undefined : device.localAddress }, () => {
          client.removeListener('error', done);
          done();
        });
      }, 6000, 'تعذر الاتصال بجهاز Google Cast على الشبكة.');
      const sessions = await request(done => client.getSessions(done), 6000, 'الشاشة لم ترد على الاستعلام.');
      const existing = sessions?.find(item => item.appId === DefaultMediaReceiver.APP_ID);
      session.player = await request(done => {
        if (existing) client.join(existing, DefaultMediaReceiver, done);
        else client.launch(DefaultMediaReceiver, done);
      }, 12000, 'تعذر فتح مشغّل Google Cast على الشاشة.');
      session.player.on('status', status => snapshot(session, status));
      session.player.once('close', () => close(session));
      const info = {
        contentId: media.url, contentType: media.mime, streamType: session.live ? 'LIVE' : 'BUFFERED',
        metadata: { metadataType: 0, title: session.title },
      };
      const load = { type: 'LOAD', media: info, autoplay: true };
      if (!session.live) load.currentTime = Math.max(0, Number(payload.position) || 0);
      await mediaRequest(session, load, 14000);

      const deadline = Date.now() + 17000;
      while (active === session && Date.now() < deadline) {
        if (['PLAYING', 'PAUSED'].includes(session.status?.phase)) return session.status;
        if (session.idleReason === 'ERROR') throw new Error('الشاشة اتصلت لكن تعذر عليها تشغيل الفيديو.');
        await wait(600);
        await mediaRequest(session, { type: 'GET_STATUS' });
      }
      throw new Error('الشاشة اتصلت لكن لم تؤكد بدء تشغيل الفيديو.');
    } catch (error) {
      close(session);
      throw error;
    } finally {
      operation = false;
    }
  }

  async function control(command) {
    const session = active;
    if (!session?.mediaSessionId || !session.player) throw new Error('اتصال الشاشة غير متاح.');
    if (!['play', 'pause', 'stop', 'back', 'forward'].includes(command)) throw new Error('أمر تشغيل غير صالح.');
    let message = { type: command.toUpperCase(), mediaSessionId: session.mediaSessionId };
    if (command === 'back' || command === 'forward') {
      if (session.live) throw new Error('البث المباشر لا يدعم التقديم والرجوع.');
      await mediaRequest(session, { type: 'GET_STATUS' });
      if (!session.status?.canSeek) throw new Error('الفيديو على الشاشة لا يدعم التقديم والرجوع.');
      const position = Math.max(0, session.lastPosition + (command === 'back' ? -10 : 10));
      message = { ...message, type: 'SEEK',
        currentTime: Number.isFinite(session.duration) ? Math.min(session.duration, position) : position };
    } else if (command === 'play' && session.live && Number.isFinite(session.liveRange?.end)) {
      message = { ...message, type: 'SEEK',
        currentTime: Math.max(session.liveRange.start || 0, session.liveRange.end - 2),
        resumeState: 'PLAYBACK_START' };
    }
    await mediaRequest(session, message);
    if (command === 'stop') close(session);
    return command === 'stop' ? null : session.status;
  }

  return { playOn, control, getStatus: () => active?.status ?? null };
}

module.exports = { createGoogleCastSender };
