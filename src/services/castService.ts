import type { CastPayload } from '../types/iptv';

export interface CastResult {
  ok: boolean;
  method: 'chromecast' | 'remote-playback' | 'companion' | 'none';
  message: string;
}

/**
 * Casts an active stream to a TV or Desktop using the best available protocol:
 * 1. Google Cast (Chromecast / Android TV / Google TV)
 * 2. Browser Remote Playback API (AirPlay / Cast / Miracast)
 * 3. Basha Companion Cast (HTTP over LAN to Basha IPTV Desktop/TV receiver)
 */
export async function castToChromecast(payload: CastPayload): Promise<CastResult> {
  try {
    const castFramework = window.cast?.framework;
    const chromeCast = window.chrome?.cast as
      | {
          media?: {
            MediaInfo: new (url: string, contentType: string) => {
              metadata?: unknown;
            };
            LoadRequest: new (mediaInfo: unknown) => unknown;
            GenericMediaMetadata: new () => { title?: string; images?: unknown[] };
          };
          Image?: new (url: string) => unknown;
          AutoJoinPolicy?: { ORIGIN_SCOPED: string };
        }
      | undefined;

    if (!castFramework?.CastContext || !chromeCast?.media) {
      return {
        ok: false,
        method: 'chromecast',
        message: 'خدمة Chromecast غير متاحة في هذا المتصفح (افتح عبر Chrome أو تطبيق Android).',
      };
    }

    const ctx = castFramework.CastContext.getInstance();
    ctx.setOptions({
      receiverApplicationId: 'CC1AD845', // Default Media Receiver
      autoJoinPolicy: chromeCast.AutoJoinPolicy?.ORIGIN_SCOPED,
    });

    await ctx.requestSession();
    const session = ctx.getCurrentSession();
    if (!session) {
      return {
        ok: false,
        method: 'chromecast',
        message: 'لم يتم اختيار جهاز Chromecast.',
      };
    }

    const contentType = payload.url.includes('.m3u8')
      ? 'application/x-mpegurl'
      : 'video/mp4';
    const mediaInfo = new chromeCast.media.MediaInfo(payload.url, contentType);
    const meta = new chromeCast.media.GenericMediaMetadata();
    meta.title = payload.title;
    if (payload.logo && chromeCast.Image) {
      meta.images = [new chromeCast.Image(payload.logo)];
    }
    mediaInfo.metadata = meta;

    const req = new chromeCast.media.LoadRequest(mediaInfo);
    await session.loadMedia(req);

    return {
      ok: true,
      method: 'chromecast',
      message: `تم إرسال "${payload.title}" إلى التليفزيون عبر Chromecast!`,
    };
  } catch (err) {
    return {
      ok: false,
      method: 'chromecast',
      message: err instanceof Error ? err.message : 'تعذر الاتصال بجهاز Chromecast',
    };
  }
}

export async function castViaRemotePlayback(videoEl: HTMLVideoElement | null): Promise<CastResult> {
  if (!videoEl) {
    return { ok: false, method: 'remote-playback', message: 'لا يوجد فيديو قيد التشغيل حاليًا.' };
  }
  const remote = (
    videoEl as HTMLVideoElement & {
      remote?: { prompt?: () => Promise<void> };
      webkitShowPlaybackTargetPicker?: () => void;
    }
  ).remote;

  try {
    if (remote?.prompt) {
      await remote.prompt();
      return {
        ok: true,
        method: 'remote-playback',
        message: 'تم فتح قائمة أجهزة البث القريبة (Chromecast / Smart TV).',
      };
    }
    const safariEl = videoEl as HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
    };
    if (safariEl.webkitShowPlaybackTargetPicker) {
      safariEl.webkitShowPlaybackTargetPicker();
      return {
        ok: true,
        method: 'remote-playback',
        message: 'تم فتح قائمة AirPlay.',
      };
    }
    return {
      ok: false,
      method: 'remote-playback',
      message: 'البث المباشر (Remote Playback) غير مدعوم على هذا المتصفح.',
    };
  } catch (err) {
    return {
      ok: false,
      method: 'remote-playback',
      message: err instanceof Error ? err.message : 'تم إلغاء البث',
    };
  }
}

export async function castToCompanionReceiver(
  targetAddress: string,
  payload: CastPayload
): Promise<CastResult> {
  const clean = targetAddress.trim().replace(/\/+$/, '');
  const base = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
  try {
    const res = await fetch(`${base}/cast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`رفض الجهاز المستقبل (${res.status})`);
    return {
      ok: true,
      method: 'companion',
      message: `تم إرسال "${payload.title}" إلى جهاز Basha IPTV على ${base}`,
    };
  } catch (err) {
    return {
      ok: false,
      method: 'companion',
      message: `تعذر الوصول إلى ${base} — تأكد أن الجهازين على نفس شبكة Wi-Fi وأن Basha IPTV مفتوح.`,
    };
  }
}

export async function pingCompanionReceiver(targetAddress: string): Promise<{
  online: boolean;
  device?: string;
}> {
  const clean = targetAddress.trim().replace(/\/+$/, '');
  const base = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
  try {
    const res = await fetch(`${base}/ping`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { online: false };
    const data = await res.json();
    return { online: true, device: data.device || 'Basha Receiver' };
  } catch {
    return { online: false };
  }
}
