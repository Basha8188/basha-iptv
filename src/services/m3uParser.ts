import type { ChannelItem, MediaKind } from '../types/iptv';
import { normalizeSearchText } from '../db/database';

function extractAttr(line: string, attr: string): string | undefined {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i');
  const match = line.match(regex);
  return match?.[1]?.trim() || undefined;
}

function detectKind(url: string, group: string): MediaKind {
  const lowerUrl = url.toLowerCase();
  const lowerGroup = group.toLowerCase();

  if (
    lowerUrl.includes('/series/') ||
    /series|مسلسلات|tv shows|episodes|s\d{2}e\d{2}/i.test(lowerGroup)
  ) {
    return 'series';
  }
  if (
    lowerUrl.includes('/movie/') ||
    /\.(mp4|mkv|avi|mov|wmv)(\?|$)/i.test(lowerUrl) ||
    /movies|vod|أفلام|افلام|cinema|سينما/i.test(lowerGroup)
  ) {
    return 'movie';
  }
  return 'live';
}

export function parseM3U(content: string, playlistId: string, sourceUrl?: string): {
  items: ChannelItem[];
  epgUrl?: string;
} {
  const lines = content.split(/\r?\n/);
  const items: ChannelItem[] = [];
  let epgUrl: string | undefined;

  let currentMeta: {
    name: string;
    group: string;
    logo?: string;
    tvgId?: string;
    tvgName?: string;
    catchupDays?: number;
  } | null = null;

  let liveCounter = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      epgUrl =
        extractAttr(line, 'url-tvg') ||
        extractAttr(line, 'x-tvg-url') ||
        extractAttr(line, 'tvg-url');
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const commaIdx = line.match(/^((?:"[^"]*"|[^",])*),/)?.[1].length ?? -1;
      const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const tvgName = extractAttr(line, 'tvg-name');
      const tvgId = extractAttr(line, 'tvg-id');
      const logo = extractAttr(line, 'tvg-logo');
      const group = extractAttr(line, 'group-title') || 'General';
      const catchupStr = extractAttr(line, 'catchup-days');

      currentMeta = {
        name: rawName || tvgName || 'Unnamed Channel',
        group,
        logo,
        tvgId,
        tvgName,
        catchupDays: catchupStr ? Number(catchupStr) || undefined : undefined,
      };
      continue;
    }

    if (line.startsWith('#')) continue;

    if (currentMeta) {
      const url = resolveHttpUrl(line, sourceUrl);
      if (!url) {
        currentMeta = null;
        continue;
      }
      const kind = detectKind(url, currentMeta.group);
      const isAdult = /\b(adult|xxx|18\+|porn)\b/i.test(
        `${currentMeta.group} ${currentMeta.name}`
      );
      const idx = items.length + 1;
      items.push({
        id: `${playlistId}_${kind}_${idx}`,
        playlistId,
        kind,
        name: currentMeta.name,
        normalizedName: normalizeSearchText(currentMeta.name),
        group: currentMeta.group,
        logo: currentMeta.logo,
        url,
        tvgId: currentMeta.tvgId,
        tvgName: currentMeta.tvgName,
        catchupDays: currentMeta.catchupDays,
        isAdult,
        channelNumber: kind === 'live' ? liveCounter++ : undefined,
      });
      currentMeta = null;
    }
  }

  return { items, epgUrl: epgUrl ? resolveHttpUrl(epgUrl, sourceUrl) : undefined };
}

function resolveHttpUrl(value: string, base?: string): string | undefined {
  try {
    const url = new URL(value, base);
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
