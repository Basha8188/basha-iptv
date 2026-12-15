import type { ChannelItem } from '../types/iptv';
import { normalizeSearchText } from '../db/database';

const PAGE_SIZE = 120;

export function browseVod(items: ChannelItem[], selectedGroup: string | null, query: string) {
  const groups = new Map<string, { name: string; total: number; matches: number }>();
  const matching: ChannelItem[] = [];
  let totalMatches = 0;

  for (const item of items) {
    let group = groups.get(item.group);
    if (!group) {
      group = { name: item.group, total: 0, matches: 0 };
      groups.set(item.group, group);
    }
    group.total++;
    if (!query || (item.normalizedName || normalizeSearchText(item.name)).includes(query)) {
      group.matches++;
      totalMatches++;
      if (selectedGroup === null || group.name === selectedGroup) matching.push(item);
    }
  }
  return { groups: Array.from(groups.values()), matching, totalMatches };
}

export function getVodPage(items: ChannelItem[], page: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const pageNumber = Math.min(Math.max(1, page), totalPages);
  const start = (pageNumber - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, items.length);
  return { totalPages, pageNumber, start, end, visible: items.slice(start, end) };
}
