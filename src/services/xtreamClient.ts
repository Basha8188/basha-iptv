import type { ChannelItem, PlaylistSource, SeriesEpisode } from '../types/iptv';
import { normalizeSearchText } from '../db/database';
import { fetchWithFallback } from './streamProxy';

interface XtreamCategory {
  category_id: string;
  category_name: string;
}

interface XtreamLiveStream {
  num?: number;
  name: string;
  stream_id: number;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string;
  tv_archive_duration?: number;
  is_adult?: string | number;
}

interface XtreamVodStream {
  name: string;
  stream_id: number;
  stream_icon?: string;
  rating?: string | number;
  category_id?: string;
  container_extension?: string;
  is_adult?: string | number;
}

interface XtreamSeriesStream {
  name: string;
  series_id: number;
  cover?: string;
  plot?: string;
  cast?: string;
  director?: string;
  rating?: string | number;
  releaseDate?: string;
  backdrop_path?: string[];
  category_id?: string;
}

function cleanBaseUrl(serverUrl: string): string {
  let base = serverUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) {
    base = `http://${base}`;
  }
  return base;
}

/**
 * Builds an Xtream Codes Timeshift / Catch-Up playback URL for a past EPG program.
 * Format: {base}/timeshift/{username}/{password}/{durationMin}/{YYYY-MM-DD:HH-mm}/{streamId}.ts
 */
export function buildXtreamCatchupUrl(params: {
  serverUrl: string;
  username: string;
  password: string;
  streamId: string | number;
  startMs: number;
  endMs: number;
}): string {
  const base = cleanBaseUrl(params.serverUrl);
  const durationMin = Math.max(5, Math.round((params.endMs - params.startMs) / 60000));
  const d = new Date(params.startMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const startStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`;
  return `${base}/timeshift/${encodeURIComponent(params.username)}/${encodeURIComponent(params.password)}/${durationMin}/${startStr}/${params.streamId}.ts`;
}

export async function syncXtreamPlaylist(
  params: {
    playlistId: string;
    serverUrl: string;
    username: string;
    password: string;
    useProxy: boolean;
    userAgent?: string;
  },
  onProgress?: (msg: string) => void
): Promise<{
  items: ChannelItem[];
  epgUrl: string;
  accountInfo: PlaylistSource['accountInfo'];
}> {
  const base = cleanBaseUrl(params.serverUrl);
  const authBase = `${base}/player_api.php?username=${encodeURIComponent(
    params.username
  )}&password=${encodeURIComponent(params.password)}`;

  onProgress?.('جاري التحقق من بيانات الاشتراك...');
  const authRes = await fetchWithFallback(authBase, params.useProxy, params.userAgent);
  if (!authRes.ok) {
    throw new Error(`فشل الاتصال بالسيرفر (${authRes.status})`);
  }
  const authJson = await authRes.json();
  if (!authJson?.user_info || String(authJson.user_info.auth) === '0') {
    throw new Error('بيانات الدخول غير صحيحة أو الاشتراك منتهي');
  }

  const uInfo = authJson.user_info;
  const accountInfo: PlaylistSource['accountInfo'] = {
    status: uInfo.status,
    expDate: uInfo.exp_date
      ? new Date(Number(uInfo.exp_date) * 1000).toLocaleDateString('ar-EG')
      : 'Unlimited',
    maxConnections: String(uInfo.max_connections ?? '1'),
    activeCons: String(uInfo.active_cons ?? '0'),
  };

  onProgress?.('جاري تحميل القنوات والأفلام والمسلسلات...');
  const [liveCats, liveStreams, vodCats, vodStreams, seriesCats, seriesStreams] =
    await Promise.all([
      fetchWithFallback(`${authBase}&action=get_live_categories`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchWithFallback(`${authBase}&action=get_live_streams`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchWithFallback(`${authBase}&action=get_vod_categories`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchWithFallback(`${authBase}&action=get_vod_streams`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchWithFallback(`${authBase}&action=get_series_categories`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetchWithFallback(`${authBase}&action=get_series`, params.useProxy, params.userAgent)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ]);

  if (![liveStreams, vodStreams, seriesStreams].some((value) => Array.isArray(value) && value.length > 0)) {
    throw new Error('الاشتراك اتصل بالسيرفر لكن لم يتم تحميل أي قنوات أو أفلام أو مسلسلات.');
  }

  const toMap = (arr: XtreamCategory[]) => {
    const m = new Map<string, string>();
    if (Array.isArray(arr)) {
      for (const c of arr) {
        m.set(String(c.category_id), c.category_name);
      }
    }
    return m;
  };

  const liveCatMap = toMap(liveCats);
  const vodCatMap = toMap(vodCats);
  const seriesCatMap = toMap(seriesCats);

  const items: ChannelItem[] = [];
  let chNum = 1;

  if (Array.isArray(liveStreams)) {
    for (const s of liveStreams as XtreamLiveStream[]) {
      const group = liveCatMap.get(String(s.category_id)) || 'Live TV';
      items.push({
        id: `${params.playlistId}_live_${s.stream_id}`,
        playlistId: params.playlistId,
        kind: 'live',
        name: s.name || `Channel ${s.stream_id}`,
        normalizedName: normalizeSearchText(s.name || ''),
        group,
        logo: s.stream_icon || undefined,
        url: `${base}/live/${encodeURIComponent(params.username)}/${encodeURIComponent(
          params.password
        )}/${s.stream_id}.m3u8`,
        tvgId: s.epg_channel_id || undefined,
        streamId: s.stream_id,
        catchupDays: s.tv_archive_duration ? Number(s.tv_archive_duration) : undefined,
        isAdult: String(s.is_adult) === '1' || /\b(adult|xxx|18\+)\b/i.test(group),
        channelNumber: chNum++,
      });
    }
  }

  if (Array.isArray(vodStreams)) {
    for (const v of vodStreams as XtreamVodStream[]) {
      const group = vodCatMap.get(String(v.category_id)) || 'Movies';
      const ext = v.container_extension || 'mp4';
      items.push({
        id: `${params.playlistId}_movie_${v.stream_id}`,
        playlistId: params.playlistId,
        kind: 'movie',
        name: v.name || `Movie ${v.stream_id}`,
        normalizedName: normalizeSearchText(v.name || ''),
        group,
        logo: v.stream_icon || undefined,
        url: `${base}/movie/${encodeURIComponent(params.username)}/${encodeURIComponent(
          params.password
        )}/${v.stream_id}.${ext}`,
        streamId: v.stream_id,
        containerExtension: ext,
        rating: v.rating ? String(v.rating) : undefined,
        isAdult: String(v.is_adult) === '1' || /\b(adult|xxx|18\+)\b/i.test(group),
      });
    }
  }

  if (Array.isArray(seriesStreams)) {
    for (const sr of seriesStreams as XtreamSeriesStream[]) {
      const group = seriesCatMap.get(String(sr.category_id)) || 'Series';
      items.push({
        id: `${params.playlistId}_series_${sr.series_id}`,
        playlistId: params.playlistId,
        kind: 'series',
        name: sr.name || `Series ${sr.series_id}`,
        normalizedName: normalizeSearchText(sr.name || ''),
        group,
        logo: sr.cover || undefined,
        backdrop: sr.backdrop_path?.[0] || sr.cover || undefined,
        url: '', // Episodes loaded dynamically
        streamId: sr.series_id,
        plot: sr.plot || undefined,
        cast: sr.cast || undefined,
        director: sr.director || undefined,
        rating: sr.rating ? String(sr.rating) : undefined,
        year: sr.releaseDate?.slice(0, 4),
      });
    }
  }

  const epgUrl = `${base}/xmltv.php?username=${encodeURIComponent(
    params.username
  )}&password=${encodeURIComponent(params.password)}`;

  return { items, epgUrl, accountInfo };
}

export async function fetchXtreamSeriesEpisodes(params: {
  serverUrl: string;
  username: string;
  password: string;
  seriesId: string | number;
  useProxy: boolean;
  userAgent?: string;
}): Promise<SeriesEpisode[]> {
  const base = cleanBaseUrl(params.serverUrl);
  const url = `${base}/player_api.php?username=${encodeURIComponent(
    params.username
  )}&password=${encodeURIComponent(params.password)}&action=get_series_info&series_id=${
    params.seriesId
  }`;

  const res = await fetchWithFallback(url, params.useProxy, params.userAgent);
  if (!res.ok) throw new Error('تعذر تحميل حلقات المسلسل');
  const data = await res.json();

  const episodes: SeriesEpisode[] = [];
  const seasonsObj = data?.episodes || {};
  for (const seasonKey of Object.keys(seasonsObj)) {
    const seasonList = seasonsObj[seasonKey];
    if (!Array.isArray(seasonList)) continue;
    for (const ep of seasonList) {
      const ext = ep.container_extension || 'mp4';
      episodes.push({
        id: String(ep.id),
        season: Number(seasonKey) || 1,
        episodeNum: Number(ep.episode_num) || 1,
        title: ep.title || `Episode ${ep.episode_num}`,
        url: `${base}/series/${encodeURIComponent(params.username)}/${encodeURIComponent(
          params.password
        )}/${ep.id}.${ext}`,
        duration: ep.info?.duration,
        plot: ep.info?.plot,
        thumbnail: ep.info?.movie_image,
      });
    }
  }

  return episodes.sort((a, b) => a.season - b.season || a.episodeNum - b.episodeNum);
}
