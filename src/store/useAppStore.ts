import { create } from 'zustand';
import { db, normalizeSearchText } from '../db/database';
import { buildDemoBundle, DEMO_PLAYLIST_ID } from '../services/demoData';
import { parseM3U } from '../services/m3uParser';
import { syncXtreamPlaylist } from '../services/xtreamClient';
import { syncStalkerPortal } from '../services/stalkerClient';
import { parseXmltv } from '../services/epgParser';
import { sealBackup, openBackup } from '../services/backup';
import { fetchWithFallback } from '../services/streamProxy';
import type {
  AppSettings,
  CastPayload,
  ChannelItem,
  EpgProgram,
  PlaylistSource,
  PlaylistTransferPayload,
  ProgramReminder,
  WatchHistoryItem,
} from '../types/iptv';

export type NavTab =
  | 'home'
  | 'live'
  | 'movies'
  | 'series'
  | 'multiview'
  | 'epg'
  | 'favorites'
  | 'playlists'
  | 'settings';

const SETTINGS_KEY = 'basha_iptv_settings_v1';
const REMINDERS_KEY = 'basha_iptv_reminders_v1';
const LEGACY_MIGRATION_KEY = 'basha-electron-origin-migrated';
let legacyMigration: Promise<void> | undefined;

const DEFAULT_SETTINGS: AppSettings = {
  language: 'ar',
  layoutMode: 'auto',
  profileMode: 'main',
  useProxy: true,
  customUserAgent: 'BashaIPTV/1.0 (SmartTV; Android TV)',
  autoReconnect: true,
  lowLatencyMode: false,
  parentalPin: '0000',
  parentalEnabled: false,
  hiddenGroups: [],
  aspectRatio: 'contain',
  subtitles: {
    enabled: true,
    fontSize: 22,
    color: '#ffffff',
    backgroundOpacity: 0.65,
    offsetSeconds: 0,
  },
  companionCastTarget: '',
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      subtitles: { ...DEFAULT_SETTINGS.subtitles, ...(parsed.subtitles || {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function persistSettings(settings: AppSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

function loadReminders(): ProgramReminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistReminders(reminders: ProgramReminder[]) {
  try {
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(reminders));
  } catch {
    // ignore storage quota errors
  }
}

interface AppState {
  initialized: boolean;
  activeTab: NavTab;
  playlists: PlaylistSource[];
  activePlaylistId: string | null;
  favoriteIds: Set<string>;
  history: WatchHistoryItem[];
  epgPrograms: EpgProgram[];
  settings: AppSettings;

  // Player state
  activeChannel: ChannelItem | null;
  playbackQueue: ChannelItem[];
  playerOpen: boolean;
  reminders: ProgramReminder[];
  multiViewChannels: (ChannelItem | null)[];
  multiViewLayout: '2x2' | '2x1' | '1+2';
  multiViewActiveAudioIndex: number;

  // Global search & modals
  globalSearch: string;
  castModalOpen: boolean;
  qrModalOpen: boolean;
  addPlaylistModalOpen: boolean;
  syncStatus: string | null;
  toastMessage: string | null;

  // Parental Control runtime state
  parentalUnlocked: boolean;
  pendingProtectedChannel: ChannelItem | null;

  // Actions
  init: () => Promise<void>;
  setActiveTab: (tab: NavTab) => void;
  setActivePlaylist: (id: string) => void;
  setGlobalSearch: (q: string) => void;
  setCastModalOpen: (open: boolean) => void;
  setQrModalOpen: (open: boolean) => void;
  setAddPlaylistModalOpen: (open: boolean) => void;
  showToast: (msg: string) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  unlockParental: (pin: string) => boolean;
  lockParental: () => void;
  clearPendingProtectedChannel: () => void;
  toggleHiddenGroup: (group: string) => void;

  // Playback
  playChannel: (channel: ChannelItem, openModal?: boolean, queue?: ChannelItem[]) => void;
  closePlayer: () => void;
  playCastPayload: (payload: CastPayload) => void;
  recordWatchProgress: (channel: ChannelItem, position: number, duration: number) => Promise<void>;
  toggleReminder: (reminder: ProgramReminder) => void;
  removeReminder: (id: string) => void;
  markReminderTriggered: (id: string) => void;

  // Multi-View
  setMultiViewSlot: (slotIndex: number, channel: ChannelItem | null) => void;
  setMultiViewLayout: (layout: '2x2' | '2x1' | '1+2') => void;
  setMultiViewActiveAudio: (index: number) => void;

  // Favorites
  toggleFavorite: (channelId: string) => Promise<void>;

  // Playlists
  addM3uUrlPlaylist: (name: string, url: string) => Promise<void>;
  addM3uFilePlaylist: (name: string, content: string, sourceUrl?: string, resolvedUrl?: string) => Promise<void>;
  addXtreamPlaylist: (params: {
    name: string;
    serverUrl: string;
    username: string;
    password: string;
  }) => Promise<void>;
  addStalkerPlaylist: (params: {
    name: string;
    portalUrl: string;
    macAddress: string;
  }) => Promise<void>;
  handleTransferredPlaylist: (payload: PlaylistTransferPayload) => Promise<void>;
  deletePlaylist: (id: string) => Promise<void>;
  refreshPlaylist: (id: string) => Promise<void>;
  loadEpgFromUrl: (url: string, playlistId: string) => Promise<number>;
  exportBackupJson: (password: string) => Promise<string>;
  importBackupJson: (json: string, password: string) => Promise<void>;
}

async function migrateLegacyStorage() {
  if (location.protocol !== 'basha:' || localStorage.getItem(LEGACY_MIGRATION_KEY)) return;
  const old = await window.bashaDesktop?.getLegacyStorage?.();
  if (!old) return;
  await db.transaction('rw', db.playlists, db.channels, db.favorites, db.history, db.epg, async () => {
    if (await db.playlists.count()) return;
    await db.playlists.bulkPut(old.playlists ?? []);
    await db.channels.bulkPut(old.channels ?? []);
    await db.favorites.bulkPut(old.favorites ?? []);
    await db.history.bulkPut(old.history ?? []);
    await db.epg.bulkPut(old.epg ?? []);
  });
  if (old.settings && !localStorage.getItem(SETTINGS_KEY)) localStorage.setItem(SETTINGS_KEY, old.settings);
  if (old.activePlaylistId && !localStorage.getItem('basha-active-playlist')) {
    localStorage.setItem('basha-active-playlist', old.activePlaylistId);
  }
  localStorage.setItem(LEGACY_MIGRATION_KEY, '1');
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  activeTab: 'home',
  playlists: [],
  activePlaylistId: null,
  favoriteIds: new Set<string>(),
  history: [],
  epgPrograms: [],
  settings: loadSettings(),

  activeChannel: null,
  playbackQueue: [],
  playerOpen: false,
  reminders: loadReminders(),
  multiViewChannels: [null, null, null, null],
  multiViewLayout: '2x2',
  multiViewActiveAudioIndex: 0,

  globalSearch: '',
  castModalOpen: false,
  qrModalOpen: false,
  addPlaylistModalOpen: false,
  syncStatus: null,
  toastMessage: null,

  parentalUnlocked: false,
  pendingProtectedChannel: null,

  init: async () => {
    if (get().initialized) return;

    legacyMigration ??= migrateLegacyStorage().catch(() => {
      legacyMigration = undefined;
      get().showToast('تعذر استيراد بيانات نسخة Windows السابقة.');
    });
    await legacyMigration;
    set({ settings: loadSettings() });
    let playlists = await db.playlists.toArray();
    if (playlists.length === 0) {
      const demo = buildDemoBundle();
      await db.transaction('rw', db.playlists, db.channels, db.epg, async () => {
        await db.playlists.put(demo.playlist);
        await db.channels.bulkPut(demo.channels);
        await db.epg.bulkPut(demo.epg.map(program => ({ ...program, playlistId: demo.playlist.id })));
      });
      playlists = [demo.playlist];
    }

    const [favs, history, epgPrograms] = await Promise.all([
      db.favorites.toArray(),
      db.history.orderBy('updatedAt').reverse().limit(30).toArray(),
      db.epg.toArray(),
    ]);

    let remembered: string | null = null;
    try { remembered = localStorage.getItem('basha-active-playlist'); } catch { /* Storage can be disabled. */ }
    const activePlaylistId = playlists.find(playlist => playlist.id === remembered)?.id ?? playlists[0]?.id ?? null;

    set({
      initialized: true,
      playlists,
      activePlaylistId,
      favoriteIds: new Set(favs.map((f) => f.channelId)),
      history,
      epgPrograms,
    });

    // Apply document direction for Arabic/English
    const lang = get().settings.language;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  setActivePlaylist: id => {
    try { localStorage.setItem('basha-active-playlist', id); } catch { /* Use session selection. */ }
    set({ activePlaylistId: id });
  },
  setGlobalSearch: (q) => set({ globalSearch: q }),
  setCastModalOpen: (open) => set({ castModalOpen: open }),
  setQrModalOpen: (open) => set({ qrModalOpen: open }),
  setAddPlaylistModalOpen: (open) => set({ addPlaylistModalOpen: open }),

  unlockParental: (pin) => {
    if (pin === get().settings.parentalPin) {
      const pending = get().pendingProtectedChannel;
      set({ parentalUnlocked: true, pendingProtectedChannel: null });
      get().showToast('تم فتح القفل الأبوي لهذه الجلسة');
      if (pending) {
        set({ activeChannel: pending, playerOpen: true });
        void get().recordWatchProgress(pending, 0, 0);
      }
      return true;
    }
    return false;
  },

  lockParental: () => {
    set({ parentalUnlocked: false });
    get().showToast('تم إعادة تفعيل القفل الأبوي');
  },

  clearPendingProtectedChannel: () => set({ pendingProtectedChannel: null }),

  toggleHiddenGroup: (group) => {
    const current = get().settings.hiddenGroups;
    const next = current.includes(group)
      ? current.filter((g) => g !== group)
      : [...current, group];
    get().updateSettings({ hiddenGroups: next });
  },

  showToast: (msg) => {
    set({ toastMessage: msg });
    setTimeout(() => {
      if (get().toastMessage === msg) {
        set({ toastMessage: null });
      }
    }, 3500);
  },

  updateSettings: (partial) => {
    const next: AppSettings = {
      ...get().settings,
      ...partial,
      subtitles: {
        ...get().settings.subtitles,
        ...(partial.subtitles || {}),
      },
    };
    persistSettings(next);
    document.documentElement.lang = next.language;
    document.documentElement.dir = next.language === 'ar' ? 'rtl' : 'ltr';
    set({ settings: next });
  },

  playChannel: (channel, openModal = true, queue) => {
    const { settings, parentalUnlocked } = get();
    const isKidsProfile = settings.profileMode === 'kids';
    const isLocked =
      (isKidsProfile && Boolean(channel.isAdult)) ||
      (settings.parentalEnabled &&
        !parentalUnlocked &&
        (Boolean(channel.isAdult) || settings.hiddenGroups.includes(channel.group)));

    if (isLocked) {
      set({ pendingProtectedChannel: channel });
      return;
    }
    const nextQueue = queue && queue.length > 0 ? queue : get().playbackQueue;
    const resumePosition = channel.kind === 'live' ? 0 : get().history.find((item) => item.channelId === channel.id)?.position ?? 0;
    if (openModal && window.BashaAndroid?.openNativePlayer && channel.url) {
      set({ activeChannel: channel, playbackQueue: nextQueue, playerOpen: false });
      if (!resumePosition) void get().recordWatchProgress(channel, 0, 0);
      if (window.BashaAndroid.setNativeChannelQueue && nextQueue.length > 1) {
        const idx = Math.max(0, nextQueue.findIndex((c) => c.id === channel.id));
        const start = Math.max(0, idx - 30);
        const slice = nextQueue.slice(start, start + 80);
        const compactQueue = slice.map((c) => ({
          id: c.id,
          name: c.name,
          url: c.url,
          kind: c.kind,
          group: c.group,
        }));
        try {
          window.BashaAndroid.setNativeChannelQueue(JSON.stringify(compactQueue), idx - start);
        } catch {
          // ignore bridge serialization issues
        }
      }
      window.BashaAndroid.openNativePlayer(
        channel.url,
        channel.name,
        settings.customUserAgent || 'BashaIPTV/2.0 (SmartTV; Android TV)',
        channel.kind,
        resumePosition,
        channel.id
      );
      return;
    }
    set({ activeChannel: channel, playbackQueue: nextQueue, playerOpen: openModal });
    if (!resumePosition) void get().recordWatchProgress(channel, 0, 0);
  },

  toggleReminder: (reminder) => {
    const existing = get().reminders.find((r) => r.id === reminder.id);
    const next = existing
      ? get().reminders.filter((r) => r.id !== reminder.id)
      : [...get().reminders, reminder].sort((a, b) => a.start - b.start);
    persistReminders(next);
    set({ reminders: next });
    get().showToast(existing ? 'تم إلغاء التذكير' : `تم ضبط تذكير لـ "${reminder.programTitle}"`);
  },

  removeReminder: (id) => {
    const next = get().reminders.filter((r) => r.id !== id);
    persistReminders(next);
    set({ reminders: next });
  },

  markReminderTriggered: (id) => {
    const next = get().reminders.map((r) => (r.id === id ? { ...r, triggered: true } : r));
    persistReminders(next);
    set({ reminders: next });
  },

  closePlayer: () => set({ playerOpen: false }),

  playCastPayload: (payload) => {
    const synthetic: ChannelItem = {
      id: `cast_${Date.now()}`,
      playlistId: 'cast',
      kind: payload.kind || 'live',
      name: payload.title || 'Casted Stream',
      normalizedName: normalizeSearchText(payload.title || 'Casted Stream'),
      group: 'Companion Cast',
      logo: payload.logo,
      url: payload.url,
      startPosition: payload.kind !== 'live' ? payload.position : undefined,
    };
    set({ activeChannel: synthetic, playerOpen: true });
    get().showToast(`تم استقبال البث: ${synthetic.name}`);
  },

  recordWatchProgress: async (channel, position, duration) => {
    const item: WatchHistoryItem = {
      channelId: channel.id,
      playlistId: channel.playlistId,
      kind: channel.kind,
      name: channel.name,
      logo: channel.logo,
      url: channel.url,
      group: channel.group,
      position,
      duration,
      updatedAt: Date.now(),
    };
    await db.history.put(item);
    const history = await db.history.orderBy('updatedAt').reverse().limit(30).toArray();
    set({ history });
  },

  setMultiViewSlot: (slotIndex, channel) => {
    const next = [...get().multiViewChannels];
    next[slotIndex] = channel;
    set({ multiViewChannels: next });
  },

  setMultiViewLayout: (layout) => set({ multiViewLayout: layout }),
  setMultiViewActiveAudio: (index) => set({ multiViewActiveAudioIndex: index }),

  toggleFavorite: async (channelId) => {
    const added = await db.transaction('rw', db.favorites, async () => {
      const existing = await db.favorites.get(channelId);
      if (existing) await db.favorites.delete(channelId);
      else await db.favorites.add({ channelId, addedAt: Date.now() });
      return !existing;
    });
    set(state => {
      const favoriteIds = new Set(state.favoriteIds);
      if (added) favoriteIds.add(channelId);
      else favoriteIds.delete(channelId);
      return { favoriteIds };
    });
  },

  addM3uUrlPlaylist: async (name, url) => {
    const { settings } = get();
    set({ syncStatus: 'جاري تحميل قائمة M3U...' });
    try {
      const res = await fetchWithFallback(url, settings.useProxy, settings.customUserAgent);
      if (!res.ok) throw new Error(`تعذر تحميل القائمة (${res.status})`);
      const text = await res.text();
      await get().addM3uFilePlaylist(name, text, url, res.headers.get('x-iptv-source-url') || (res.url === url ? res.url : undefined));
    } finally {
      set({ syncStatus: null });
    }
  },

  addM3uFilePlaylist: async (name, content, sourceUrl, resolvedUrl) => {
    set({ syncStatus: 'جاري تحليل القنوات وحفظها...' });
    try {
      const id = `m3u_${crypto.randomUUID()}`;
      const { items, epgUrl } = parseM3U(content, id, resolvedUrl ?? sourceUrl);
      if (items.length === 0) {
        throw new Error('لم يتم العثور على أي قنوات صالحة داخل الملف');
      }

      const playlist: PlaylistSource = {
        id,
        name: name.trim() || 'M3U Playlist',
        type: 'm3u',
        url: sourceUrl,
        epgUrl,
        addedAt: Date.now(),
        lastSyncedAt: Date.now(),
        channelCount: items.filter((i) => i.kind === 'live').length,
        movieCount: items.filter((i) => i.kind === 'movie').length,
        seriesCount: items.filter((i) => i.kind === 'series').length,
      };

      await db.transaction('rw', db.playlists, db.channels, async () => {
        await db.playlists.put(playlist);
        // Chunked bulkPut for huge playlists (50k+ items)
        const CHUNK = 5000;
        for (let i = 0; i < items.length; i += CHUNK) {
          await db.channels.bulkPut(items.slice(i, i + CHUNK));
        }
      });

      const playlists = await db.playlists.toArray();
      set({ playlists, activePlaylistId: id });
      get().showToast(`تمت إضافة ${items.length.toLocaleString()} عنصر بنجاح!`);
    } finally {
      set({ syncStatus: null });
    }
  },

  addXtreamPlaylist: async ({ name, serverUrl, username, password }) => {
    const { settings } = get();
    const id = `xtream_${crypto.randomUUID()}`;
    set({ syncStatus: 'جاري الاتصال بسيرفر Xtream Codes...' });
    try {
      const { items, epgUrl, accountInfo } = await syncXtreamPlaylist(
        {
          playlistId: id,
          serverUrl,
          username,
          password,
          useProxy: settings.useProxy,
          userAgent: settings.customUserAgent,
        },
        (msg) => set({ syncStatus: msg })
      );

      const playlist: PlaylistSource = {
        id,
        name: name.trim() || 'Xtream Subscription',
        type: 'xtream',
        url: serverUrl.trim(),
        username: username.trim(),
        password: password.trim(),
        epgUrl,
        addedAt: Date.now(),
        lastSyncedAt: Date.now(),
        channelCount: items.filter((i) => i.kind === 'live').length,
        movieCount: items.filter((i) => i.kind === 'movie').length,
        seriesCount: items.filter((i) => i.kind === 'series').length,
        accountInfo,
      };

      await db.transaction('rw', db.playlists, db.channels, async () => {
        await db.playlists.put(playlist);
        const CHUNK = 5000;
        for (let i = 0; i < items.length; i += CHUNK) {
          await db.channels.bulkPut(items.slice(i, i + CHUNK));
        }
      });

      const playlists = await db.playlists.toArray();
      set({ playlists, activePlaylistId: id });
      get().showToast(`تم تفعيل اشتراك Xtream (${items.length.toLocaleString()} عنصر)`);
    } finally {
      set({ syncStatus: null });
    }
  },

  addStalkerPlaylist: async ({ name, portalUrl, macAddress }) => {
    const { settings } = get();
    const id = `stalker_${crypto.randomUUID()}`;
    set({ syncStatus: 'جاري الاتصال ببورتال Stalker...' });
    try {
      const { items } = await syncStalkerPortal(
        {
          playlistId: id,
          portalUrl,
          macAddress,
          useProxy: settings.useProxy,
          userAgent: settings.customUserAgent,
        },
        (msg) => set({ syncStatus: msg })
      );

      const playlist: PlaylistSource = {
        id,
        name: name.trim() || 'Stalker Portal',
        type: 'stalker',
        url: portalUrl.trim(),
        macAddress: macAddress.trim().toUpperCase(),
        addedAt: Date.now(),
        lastSyncedAt: Date.now(),
        channelCount: items.filter((i) => i.kind === 'live').length,
        movieCount: items.filter((i) => i.kind === 'movie').length,
        seriesCount: items.filter((i) => i.kind === 'series').length,
      };

      await db.transaction('rw', db.playlists, db.channels, async () => {
        await db.playlists.put(playlist);
        const CHUNK = 5000;
        for (let i = 0; i < items.length; i += CHUNK) {
          await db.channels.bulkPut(items.slice(i, i + CHUNK));
        }
      });

      const playlists = await db.playlists.toArray();
      set({ playlists, activePlaylistId: id });
      get().showToast(`تم تفعيل Stalker Portal (${items.length.toLocaleString()} قناة)`);
    } finally {
      set({ syncStatus: null });
    }
  },

  handleTransferredPlaylist: async (payload) => {
    get().showToast(`تم استقبال قائمة جديدة من الموبايل: ${payload.name || payload.type}`);
    try {
      if (payload.type === 'xtream' && payload.username && payload.password) {
        await get().addXtreamPlaylist({
          name: payload.name || 'اشتراك من الموبايل',
          serverUrl: payload.url,
          username: payload.username,
          password: payload.password,
        });
      } else if (payload.type === 'stalker' && payload.macAddress) {
        await get().addStalkerPlaylist({
          name: payload.name || 'Stalker من الموبايل',
          portalUrl: payload.url,
          macAddress: payload.macAddress,
        });
      } else if (payload.url) {
        await get().addM3uUrlPlaylist(payload.name || 'M3U من الموبايل', payload.url);
      } else {
        throw new Error('بيانات القائمة غير مكتملة');
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'فشل تفعيل القائمة المستقبلة');
      throw err;
    }
  },

  deletePlaylist: async (id) => {
    if (id === DEMO_PLAYLIST_ID && get().playlists.length <= 1) {
      get().showToast('لا يمكن حذف القائمة التجريبية الوحيدة');
      return;
    }
    await db.transaction('rw', db.playlists, db.channels, db.favorites, db.history, db.epg, async () => {
      const channelIds = await db.channels.where('playlistId').equals(id).primaryKeys();
      const watchedIds = await db.history.where('playlistId').equals(id).primaryKeys();
      await db.favorites.bulkDelete([...channelIds, ...watchedIds]);
      await db.history.bulkDelete(watchedIds);
      await db.epg.where('playlistId').equals(id).delete();
      await db.playlists.delete(id);
      await db.channels.where('playlistId').equals(id).delete();
    });
    const playlists = await db.playlists.toArray();
    const nextActive =
      get().activePlaylistId === id ? playlists[0]?.id ?? null : get().activePlaylistId;
    const current = get();
    set({
      playlists, activePlaylistId: nextActive,
      favoriteIds: new Set(await db.favorites.toCollection().primaryKeys()),
      history: current.history.filter(item => item.playlistId !== id),
      epgPrograms: current.epgPrograms.filter(program => program.playlistId !== id),
      multiViewChannels: current.multiViewChannels.map(item => item?.playlistId === id ? null : item),
      ...(current.activeChannel?.playlistId === id && { activeChannel: null, playerOpen: false }),
    });
    get().showToast('تم حذف القائمة بنجاح');
  },

  refreshPlaylist: async (id) => {
    const { settings } = get();
    const playlist = await db.playlists.get(id);
    if (!playlist?.url) throw new Error('القائمة لا تخص رابطًا يمكن تحديثه.');
    set({ syncStatus: 'جاري تحديث القائمة...' });
    try {
      const params = { playlistId: id, useProxy: settings.useProxy, userAgent: settings.customUserAgent };
      let items: ChannelItem[];
      let epgUrl = playlist.epgUrl;
      let accountInfo = playlist.accountInfo;
      if (playlist.type === 'xtream' && playlist.username && playlist.password) {
        ({ items, epgUrl, accountInfo } = await syncXtreamPlaylist({
          ...params, serverUrl: playlist.url, username: playlist.username, password: playlist.password,
        }));
      } else if (playlist.type === 'stalker' && playlist.macAddress) {
        ({ items } = await syncStalkerPortal({ ...params, portalUrl: playlist.url, macAddress: playlist.macAddress }));
      } else if (playlist.type === 'm3u') {
        const res = await fetchWithFallback(playlist.url, settings.useProxy, settings.customUserAgent);
        if (!res.ok) throw new Error(`تعذر تحديث القائمة (${res.status})`);
        const fresh = parseM3U(await res.text(), id, res.headers.get('x-iptv-source-url') || playlist.url);
        ({ items } = fresh);
        epgUrl = fresh.epgUrl ?? epgUrl;
      } else {
        throw new Error('بيانات الاشتراك غير مكتملة.');
      }
      if (!items.length) throw new Error('القائمة الجديدة فارغة.');
      const counts = { live: 0, movie: 0, series: 0 };
      for (const item of items) counts[item.kind]++;
      await db.transaction('rw', db.playlists, db.channels, async () => {
        if (!await db.playlists.get(id)) throw new Error('القائمة اتحذفت أثناء التحديث.');
        const existing = await db.channels.where('playlistId').equals(id).toArray();
        if (playlist.type === 'm3u') {
          const key = (item: ChannelItem) => JSON.stringify([item.kind, item.tvgId || item.url, item.name]);
          const byKey = new Map<string, string[]>();
          for (const item of existing) {
            const itemKey = key(item);
            const list = byKey.get(itemKey) ?? [];
            list.push(item.id);
            byKey.set(itemKey, list);
          }
          for (const item of items) item.id = byKey.get(key(item))?.shift() ?? `${id}_${crypto.randomUUID()}`;
        }
        const incomingIds = new Set(items.map(item => item.id));
        await db.channels.bulkDelete(existing.filter(item => !incomingIds.has(item.id)).map(item => item.id));
        await db.channels.bulkPut(items);
        await db.playlists.update(id, {
          epgUrl, accountInfo, lastSyncedAt: Date.now(), channelCount: counts.live,
          movieCount: counts.movie, seriesCount: counts.series,
        });
      });
      set({ playlists: await db.playlists.toArray() });
      get().showToast('تم تحديث القائمة');
    } finally {
      set({ syncStatus: null });
    }
  },

  loadEpgFromUrl: async (url, playlistId) => {
    const { settings } = get();
    set({ syncStatus: 'جاري تحميل دليل البرامج (EPG)...' });
    try {
      const res = await fetchWithFallback(url, settings.useProxy, settings.customUserAgent);
      if (!res.ok) throw new Error(`تعذر تحميل ملف EPG (${res.status})`);
      const xml = await res.text();
      const programs = parseXmltv(xml).map(program => ({ ...program, playlistId, id: `${playlistId}:${program.id}` }));
      if (!programs.length) throw new Error('الدليل لا يحتوي على برامج حديثة صالحة.');
      await db.transaction('rw', db.epg, db.playlists, async () => {
        if (!await db.playlists.get(playlistId)) throw new Error('القائمة غير متاحة.');
        await db.epg.where('playlistId').equals(playlistId).delete();
        await db.playlists.update(playlistId, { epgUrl: url });
        const CHUNK = 5000;
        for (let i = 0; i < programs.length; i += CHUNK) {
          await db.epg.bulkPut(programs.slice(i, i + CHUNK));
        }
      });
      set({ epgPrograms: await db.epg.toArray(), playlists: await db.playlists.toArray() });
      get().showToast(`تم تحديث ${programs.length.toLocaleString()} برنامج في دليل القنوات`);
      return programs.length;
    } finally {
      set({ syncStatus: null });
    }
  },

  exportBackupJson: async (password) => {
    const data = await db.transaction('r', db.playlists, db.channels, db.favorites, db.history, async () => ({
      version: 2 as const,
      settings: get().settings,
      playlists: await db.playlists.toArray(),
      channels: await db.channels.toArray(),
      favorites: await db.favorites.toArray(),
      history: await db.history.toArray(),
    }));
    return sealBackup(data, password);
  },

  importBackupJson: async (json, password) => {
    const data = await openBackup(json, password);
    const playlists = data.playlists;
    const channels = data.channels;
    const favorites = data.favorites;
    const history = data.history;
    await db.transaction('rw', db.playlists, db.channels, db.favorites, db.history, async () => {
      if (data.version === 2) {
        await db.playlists.bulkPut(playlists);
        await db.channels.bulkPut(channels);
        await db.history.bulkPut(history);
      }
      const channelIds = new Set(await db.channels.toCollection().primaryKeys());
      const historyIds = new Set(await db.history.toCollection().primaryKeys());
      await db.favorites.bulkPut(favorites.filter(item => channelIds.has(item.channelId) || historyIds.has(item.channelId)));
    });
    if (data.settings) get().updateSettings(data.settings);
    const restoredPlaylists = await db.playlists.toArray();
    set({
      playlists: restoredPlaylists,
      activePlaylistId: get().activePlaylistId ?? restoredPlaylists[0]?.id ?? null,
      favoriteIds: new Set(await db.favorites.toCollection().primaryKeys()),
      history: await db.history.orderBy('updatedAt').reverse().limit(30).toArray(),
    });
    get().showToast(data.version === 2 ? 'تمت استعادة النسخة الاحتياطية' : 'تم استيراد الإعدادات والمفضلة المرتبطة بالقوائم الموجودة');
  },
}));
