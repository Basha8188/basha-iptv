import type { ChannelItem } from '../types/iptv';
import { normalizeSearchText } from '../db/database';
import { fetchWithFallback } from './streamProxy';

function normalizePortalUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (u.endsWith('/c')) u = u.slice(0, -2);
  return u;
}

function getStalkerEndpoint(base: string): string {
  if (base.endsWith('.php')) return base;
  return `${base}/portal.php`;
}

async function stalkerRequest(params: {
  portalUrl: string;
  mac: string;
  token?: string;
  query: Record<string, string>;
  useProxy: boolean;
  userAgent?: string;
}): Promise<Record<string, unknown>> {
  const base = normalizePortalUrl(params.portalUrl);
  const endpoint = getStalkerEndpoint(base);
  const qs = new URLSearchParams({
    ...params.query,
    JsHttpRequest: '1-xml',
  });
  // Pass MAC & Bearer token as query hints so our proxy can forward Cookie/Authorization cleanly
  const fullUrl = `${endpoint}?${qs.toString()}`;
  const proxyUrl =
    params.useProxy && !window.bashaDesktop?.isElectron
      ? `/api/proxy?url=${encodeURIComponent(fullUrl)}&mac=${encodeURIComponent(params.mac)}${
          params.token ? `&token=${encodeURIComponent(params.token)}` : ''
        }${params.userAgent ? `&ua=${encodeURIComponent(params.userAgent)}` : ''}`
      : fullUrl;

  const headers: Record<string, string> = {};
  if (params.token && window.bashaDesktop?.isElectron) {
    headers['Authorization'] = `Bearer ${params.token}`;
  }

  const res =
    proxyUrl.startsWith('/api/proxy')
      ? await fetch(proxyUrl)
      : await fetchWithFallback(fullUrl, params.useProxy, params.userAgent);

  if (!res.ok) {
    throw new Error(`فشل الاتصال ببورتال Stalker (${res.status})`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('استجابة غير صالحة من سيرفر Stalker Portal');
  }
}

export async function syncStalkerPortal(
  params: {
    playlistId: string;
    portalUrl: string;
    macAddress: string;
    useProxy: boolean;
    userAgent?: string;
  },
  onProgress?: (msg: string) => void
): Promise<{
  items: ChannelItem[];
  token: string;
}> {
  const mac = params.macAddress.trim().toUpperCase();
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) {
    throw new Error('صيغة MAC Address غير صحيحة (مثال: 00:1A:79:12:34:56)');
  }

  onProgress?.('جاري المصادقة مع Stalker Portal (Handshake)...');
  const handshake = await stalkerRequest({
    portalUrl: params.portalUrl,
    mac,
    query: { type: 'stb', action: 'handshake', token: '', prehash: '0' },
    useProxy: params.useProxy,
    userAgent: params.userAgent,
  });

  const jsObj = (handshake.js || {}) as Record<string, unknown>;
  const token = String(jsObj.token || '');
  if (!token) {
    throw new Error('تعذر الحصول على Token من السيرفر — تأكد من صحة رابط البورتال و MAC Address');
  }

  onProgress?.('جاري جلب التصنيفات والقنوات من البورتال...');
  const [genresRes, channelsRes] = await Promise.all([
    stalkerRequest({
      portalUrl: params.portalUrl,
      mac,
      token,
      query: { type: 'itv', action: 'get_genres' },
      useProxy: params.useProxy,
      userAgent: params.userAgent,
    }).catch(() => ({ js: [] })),
    stalkerRequest({
      portalUrl: params.portalUrl,
      mac,
      token,
      query: { type: 'itv', action: 'get_all_channels' },
      useProxy: params.useProxy,
      userAgent: params.userAgent,
    }),
  ]);

  const genreMap = new Map<string, string>();
  const rawGenres = (genresRes.js || []) as Array<{ id?: string; title?: string }>;
  if (Array.isArray(rawGenres)) {
    for (const g of rawGenres) {
      if (g.id && g.title) genreMap.set(String(g.id), g.title);
    }
  }

  const rawData =
    ((channelsRes.js as { data?: unknown[] })?.data as Array<Record<string, unknown>>) ||
    (Array.isArray(channelsRes.js) ? (channelsRes.js as Array<Record<string, unknown>>) : []);

  const items: ChannelItem[] = [];
  let chNum = 1;

  for (const ch of rawData) {
    const name = String(ch.name || `Channel ${chNum}`);
    const cmd = String(ch.cmd || '');
    // Extract direct http URL from cmd (often "ffmpeg http://...")
    const urlMatch = cmd.match(/https?:\/\/\S+/i);
    const streamUrl = urlMatch ? urlMatch[0] : cmd;
    if (!streamUrl) continue;

    const group = genreMap.get(String(ch.tv_genre_id || '')) || 'Stalker Live';
    const isAdult = /\b(adult|xxx|18\+|porn)\b/i.test(`${group} ${name}`);

    items.push({
      id: `${params.playlistId}_stalker_${ch.id || chNum}`,
      playlistId: params.playlistId,
      kind: 'live',
      name,
      normalizedName: normalizeSearchText(name),
      group,
      logo: ch.logo ? String(ch.logo) : undefined,
      url: streamUrl,
      streamId: String(ch.id || chNum),
      isAdult,
      channelNumber: chNum++,
    });
  }

  if (items.length === 0) {
    throw new Error('تم الاتصال بالبورتال بنجاح لكن لم يتم العثور على قنوات متاحة لهذا الـ MAC');
  }

  return { items, token };
}
