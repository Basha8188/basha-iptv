import { create } from 'zustand';
import { db, normalizeSearchText } from '../db/database';
import { buildDemoBundle, DEMO_PLAYLIST_ID } from '../services/demoData';
import { parseM3U } from '../services/m3uParser';
import { syncXtreamPlaylist } from '../services/xtreamClient';
import { syncStalkerPortal } from '../services/stalkerClient';
import { parseXmltv } from '../services/epgParser';
import { fetchWithFallback } from '../services/streamProxy';
import type {
  AppSettings,
  CastPayload,
  ChannelItem,
  EpgProgram,
  PlaylistSource,
  PlaylistTransferPayload,
  WatchHistoryItem,
} from '../types/iptv';

export type NavTab =
  | 'live'
  | 'movies'
  | 'series'
  | 'multiview'
  | 'epg'
  | 'favorites'
  | 'playlists'
  | 'settings';

const SETTINGS_KEY = 'basha_iptv_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  language: 'ar',
  layoutMode: 'auto',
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
  playerOpen: boolean;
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
  playChannel: (channel: ChannelItem, openModal?: boolean) => void;
  closePlayer: () => void;
  playCastPayload: (payload: CastPayload) => void;
  recordWatchProgress: (channel: ChannelItem, position: number, duration: number) => Promise<void>;

  // Multi-View
  setMultiViewSlot: (slotIndex: number, channel: ChannelItem | null) => void;
  setMultiViewLayout: (layout: '2x2' | '2x1' | '1+2') => void;
  setMultiViewActiveAudio: (index: number) => void;

  // Favorites
  toggleFavorite: (channelId: string) => Promise<void>;

  // Playlists
  addM3uUrlPlaylist: (name: string, url: string) => Promise<void>;
  addM3uFilePlaylist: (name: string, content: string) => Promise<void>;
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
  loadEpgFromUrl: (url: string) => Promise<number>;
  exportBackupJson: () => Promise<string>;
  importBackupJson: (json: string) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  activeTab: 'live',
  playlists: [],
  activePlaylistId: null,
  favoriteIds: new Set<string>(),
  history: [],
  epgPrograms: [],
  settings: loadSettings(),

  activeChannel: null,
  playerOpen: false,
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

    let playlists = await db.playlists.toArray();
    if (playlists.length === 0) {
      const demo = buildDemoBundle();
      await db.transaction('rw', db.playlists, db.channels, db.epg, async () => {
        await db.playlists.put(demo.playlist);
        await db.channels.bulkPut(demo.channels);
        await db.epg.bulkPut(demo.epg);
      });
      playlists = [demo.playlist];
    }

    const [favs, history, epgPrograms] = await Promise.all([
      db.favorites.toArray(),
      db.history.orderBy('updatedAt').reverse().limit(30).toArray(),
      db.epg.toArray(),
    ]);

    const activePlaylistId = playlists[0]?.id ?? null;

    // Pre-populate multi-view with first 2 demo live channels if empty
    let defaultMulti: (ChannelItem | null)[] = [null, null, null, null];
    if (activePlaylistId) {
      const firstLives = await db.channels
        .where('[playlistId+kind]')
        .equals([activePlaylistId, 'live'])
        .limit(4)
        .toArray();
      defaultMulti = [
        firstLives[0] ?? null,
        firstLives[1] ?? null,
        firstLives[2] ?? null,
        firstLives[3] ?? null,
      ];
    }

    set({
      initialized: true,
      playlists,
      activePlaylistId,
      favoriteIds: new Set(favs.map((f) => f.channelId)),
      history,
      epgPrograms,
      multiViewChannels: defaultMulti,
    });

    // Apply document direction for Arabic/English
    const lang = get().settings.language;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  setActivePlaylist: (id) => set({ activePlaylistId: id }),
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

  playChannel: (channel, openModal = true) => {
    const { settings, parentalUnlocked } = get();
    const isLocked =
      settings.parentalEnabled &&
      !parentalUnlocked &&
      (Boolean(channel.isAdult) || settings.hiddenGroups.includes(channel.group));

    if (isLocked) {
      set({ pendingProtectedChannel: channel });
      return;
    }
        if (openModal && window.BashaAndroid?.openNativePlayer && channel.url) {
      set({ activeChannel: channel, playerOpen: false });
      void get().recordWatchProgress(channel, 0, 0);
      window.BashaAndroid.openNativePlayer(
        channel.url,
        channel.name,
        settings.customUserAgent || 'BashaIPTV/2.0 (SmartTV; Android TV)'
      );
      return;
    }
    set({ activeChannel: channel, playerOpen: openModal });
    void get().recordWatchProgress(channel, 0, 0);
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
    const favs = new Set(get().favoriteIds);
    if (favs.has(channelId)) {
      favs.delete(channelId);
      await db.favorites.delete(channelId);
    } else {
      favs.add(channelId);
      await db.favorites.put({ channelId, addedAt: Date.now() });
    }
    set({ favoriteIds: favs });
  },

  addM3uUrlPlaylist: async (name, url) => {
    const { settings } = get();
    set({ syncStatus: 'جاري تحميل قائمة M3U...' });
    try {
      const res = await fetchWithFallback(url, settings.useProxy, settings.customUserAgent);
      if (!res.ok) throw new Error(`تعذر تحميل القائمة (${res.status})`);
      const text = await res.text();
      await get().addM3uFilePlaylist(name, text);
      // Save source URL on newly created playlist
      const latest = get().playlists[get().playlists.length - 1];
      if (latest) {
        await db.playlists.update(latest.id, { url });
        set({ playlists: await db.playlists.toArray() });
      }
    } finally {
      set({ syncStatus: null });
    }
  },

  addM3uFilePlaylist: async (name, content) => {
    set({ syncStatus: 'جاري تحليل القنوات وحفظها...' });
    try {
      const id = `m3u_${Date.now()}`;
      const { items, epgUrl } = parseM3U(content, id);
      if (items.length === 0) {
        throw new Error('لم يتم العثور على أي قنوات صالحة داخل الملف');
      }

      const playlist: PlaylistSource = {
        id,
        name: name.trim() || 'M3U Playlist',
        type: 'm3u',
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
    const id = `xtream_${Date.now()}`;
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
    const id = `stalker_${Date.now()}`;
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
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : 'فشل تفعيل القائمة المستقبلة');
    }
  },

  deletePlaylist: async (id) => {
    if (id === DEMO_PLAYLIST_ID && get().playlists.length <= 1) {
      get().showToast('لا يمكن حذف القائمة التجريبية الوحيدة');
      return;
    }
    await db.transaction('rw', db.playlists, db.channels, async () => {
      await db.playlists.delete(id);
      await db.channels.where('playlistId').equals(id).delete();
    });
    const playlists = await db.playlists.toArray();
    const nextActive =
      get().activePlaylistId === id ? playlists[0]?.id ?? null : get().activePlaylistId;
    set({ playlists, activePlaylistId: nextActive });
    get().showToast('تم حذف القائمة بنجاح');
  },

  loadEpgFromUrl: async (url) => {
    const { settings } = get();
    set({ syncStatus: 'جاري تحميل دليل البرامج (EPG)...' });
    try {
      const res = await fetchWithFallback(url, settings.useProxy, settings.customUserAgent);
      if (!res.ok) throw new Error(`تعذر تحميل ملف EPG (${res.status})`);
      const xml = await res.text();
      const programs = parseXmltv(xml);
      await db.transaction('rw', db.epg, async () => {
        await db.epg.clear();
        const CHUNK = 5000;
        for (let i = 0; i < programs.length; i += CHUNK) {
          await db.epg.bulkPut(programs.slice(i, i + CHUNK));
        }
      });
      set({ epgPrograms: programs });
      get().showToast(`تم تحديث ${programs.length.toLocaleString()} برنامج في دليل القنوات`);
      return programs.length;
    } finally {
      set({ syncStatus: null });
    }
  },

  exportBackupJson: async () => {
    const playlists = await db.playlists.toArray();
    const favorites = await db.favorites.toArray();
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: get().settings,
        playlists: playlists.filter((p) => p.type !== 'demo'),
        favorites,
      },
      null,
      2
    );
  },

  importBackupJson: async (json) => {
    const data = JSON.parse(json);
    if (data.settings) {
      get().updateSettings(data.settings);
    }
    if (Array.isArray(data.favorites)) {
      await db.favorites.bulkPut(data.favorites);
      const favs = await db.favorites.toArray();
      set({ favoriteIds: new Set(favs.map((f) => f.channelId)) });
    }
    get().showToast('تم استعادة الإعدادات والمفضلة بنجاح');
  },
}));
