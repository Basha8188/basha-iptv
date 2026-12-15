import type { FavoriteRecord } from '../db/database';
import type { AppSettings, ChannelItem, PlaylistSource, WatchHistoryItem } from '../types/iptv';

interface BackupData {
  version: 1 | 2;
  settings?: Partial<AppSettings>;
  playlists: PlaylistSource[];
  channels: ChannelItem[];
  favorites: FavoriteRecord[];
  history: WatchHistoryItem[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keyIterations = 600_000;

const encodeBytes = (bytes: Uint8Array) => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
};
const decodeBytes = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!crypto.subtle) throw new Error('التشفير يحتاج التطبيق أو صفحة HTTPS.');
  const source = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: keyIterations, hash: 'SHA-256' },
    source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function sealBackup(data: BackupData, password: string): Promise<string> {
  if (password.length < 8) throw new Error('اكتب كلمة مرور للنسخة من ٨ أحرف على الأقل.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data)));
  return JSON.stringify({ format: 'basha-iptv-encrypted-v2', salt: encodeBytes(salt), iv: encodeBytes(iv), data: encodeBytes(new Uint8Array(bytes)) });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function mediaKind(value: unknown): boolean {
  return value === 'live' || value === 'movie' || value === 'series';
}

function httpUrl(value: unknown): boolean {
  if (!text(value)) return false;
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

function validateSettings(value: unknown): void {
  if (!record(value)) throw new Error('Invalid settings');
  const isValid = (key: string, predicate: (entry: unknown) => boolean) =>
    !(key in value) || predicate(value[key]);
  const oneOf = (...options: unknown[]) => (entry: unknown) => options.includes(entry);
  if (!isValid('language', oneOf('ar', 'en')) || !isValid('layoutMode', oneOf('auto', 'desktop', 'mobile', 'tv'))
      || !isValid('aspectRatio', oneOf('contain', 'cover', 'fill', '16:9', '4:3'))
      || !['useProxy', 'autoReconnect', 'lowLatencyMode', 'parentalEnabled'].every(key => isValid(key, entry => typeof entry === 'boolean'))
      || !['customUserAgent', 'parentalPin', 'companionCastTarget'].every(key => isValid(key, entry => typeof entry === 'string'))
      || !isValid('hiddenGroups', entry => Array.isArray(entry) && entry.every(text))
      || !isValid('subtitles', entry => record(entry) && (entry.enabled === undefined || typeof entry.enabled === 'boolean')
        && (entry.color === undefined || typeof entry.color === 'string')
        && ['fontSize', 'backgroundOpacity', 'offsetSeconds'].every(key => entry[key] === undefined || Number.isFinite(entry[key])))) {
    throw new Error('Invalid settings');
  }
}

export async function openBackup(json: string, password: string): Promise<BackupData> {
  let value: unknown = JSON.parse(json);
  if (!record(value)) throw new Error('Invalid backup');
  if (value.format === 'basha-iptv-encrypted-v2') {
    if (!text(value.salt) || !text(value.iv) || !text(value.data)) throw new Error('Invalid encrypted backup');
    const salt = decodeBytes(value.salt);
    const iv = decodeBytes(value.iv);
    if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid encryption parameters');
    const key = await deriveKey(password, salt);
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, decodeBytes(value.data));
    value = JSON.parse(decoder.decode(clear));
  }
  if (!record(value) || (value.version !== 1 && value.version !== 2)) throw new Error('Unsupported backup');
  const { version, settings, favorites } = value;
  if (settings !== undefined) validateSettings(settings);
  if (!Array.isArray(favorites) || favorites.some(item => !record(item) || !text(item.channelId) || !Number.isFinite(item.addedAt))) {
    throw new Error('Invalid favorites');
  }
  const data: BackupData = { version, settings: settings as Partial<AppSettings>, favorites, playlists: [], channels: [], history: [] };
  if (version === 1) return data;
  const { playlists, channels, history } = value;
  if (!Array.isArray(playlists) || playlists.some(item => !record(item) || !text(item.id) || !text(item.name)
      || !['xtream', 'm3u', 'stalker', 'demo'].includes(String(item.type))
      || ![item.channelCount, item.movieCount, item.seriesCount].every(Number.isFinite))) throw new Error('Invalid playlists');
  const ids = new Set(playlists.map(item => item.id));
  if (!Array.isArray(channels) || channels.some(item => !record(item) || !text(item.id) || !ids.has(item.playlistId) || !text(item.name)
      || !text(item.normalizedName) || typeof item.group !== 'string' || !mediaKind(item.kind)
      || !(httpUrl(item.url) || item.kind === 'series' && item.url === ''))) throw new Error('Invalid channels');
  if (!Array.isArray(history) || history.some(item => !record(item) || !text(item.channelId) || !text(item.playlistId)
      || !mediaKind(item.kind) || !httpUrl(item.url) || ![item.position, item.duration, item.updatedAt].every(Number.isFinite))) {
    throw new Error('Invalid history');
  }
  return { ...data, playlists, channels, history };
}
