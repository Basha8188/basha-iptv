import Dexie, { type Table } from 'dexie';
import type {
  ChannelItem,
  EpgProgram,
  PlaylistSource,
  WatchHistoryItem,
} from '../types/iptv';

export interface FavoriteRecord {
  channelId: string;
  addedAt: number;
}

export class BashaIptvDatabase extends Dexie {
  playlists!: Table<PlaylistSource, string>;
  channels!: Table<ChannelItem, string>;
  favorites!: Table<FavoriteRecord, string>;
  history!: Table<WatchHistoryItem, string>;
  epg!: Table<EpgProgram, string>;

  constructor() {
    super('BashaIPTV_DB_v1');
    this.version(1).stores({
      playlists: 'id, name, type, addedAt',
      channels: 'id, playlistId, kind, group, [playlistId+kind], [playlistId+kind+group], tvgId, normalizedName',
      favorites: 'channelId, addedAt',
      history: 'channelId, playlistId, kind, updatedAt',
      epg: 'id, channelId, start, end, [channelId+start]',
    });
    this.version(2).stores({
      epg: 'id, playlistId, channelId, start, end, [channelId+start]',
    });
  }
}

export const db = new BashaIptvDatabase();

/**
 * Normalize Arabic and Latin text for ultra-fast fuzzy search.
 * Unifies Alef variants (أ/إ/آ -> ا), Teh Marbuta (ة -> ه), Alef Maksura (ى -> ي),
 * removes Arabic tashkeel (diacritics) and tatweel.
 */
export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}
