export type PlaylistType = 'xtream' | 'm3u' | 'stalker' | 'demo';

export type MediaKind = 'live' | 'movie' | 'series';

export type LayoutMode = 'auto' | 'desktop' | 'tv' | 'mobile';

export type AspectRatioMode = 'contain' | 'cover' | 'fill' | '16:9' | '4:3';

export type ProfileMode = 'main' | 'kids';

export interface ProgramReminder {
  id: string;
  channelId: string;
  channelName: string;
  channelUrl: string;
  channelLogo?: string;
  programTitle: string;
  start: number;
  triggered?: boolean;
}

export interface PlaylistSource {
  id: string;
  name: string;
  type: PlaylistType;
  url?: string;
  username?: string;
  password?: string;
  macAddress?: string;
  epgUrl?: string;
  userAgent?: string;
  addedAt: number;
  lastSyncedAt?: number;
  channelCount: number;
  movieCount: number;
  seriesCount: number;
  accountInfo?: {
    status?: string;
    expDate?: string;
    maxConnections?: string;
    activeCons?: string;
  };
}

export interface ChannelItem {
  id: string;
  playlistId: string;
  kind: MediaKind;
  name: string;
  normalizedName: string;
  group: string;
  startPosition?: number;
  logo?: string;
  url: string;
  tvgId?: string;
  tvgName?: string;
  streamId?: string | number;
  containerExtension?: string;
  rating?: string;
  year?: string;
  plot?: string;
  cast?: string;
  director?: string;
  backdrop?: string;
  catchupDays?: number;
  isAdult?: boolean;
  channelNumber?: number;
}

export interface SeriesEpisode {
  id: string;
  season: number;
  episodeNum: number;
  title: string;
  url: string;
  duration?: string;
  plot?: string;
  thumbnail?: string;
}

export interface EpgProgram {
  id: string;
  channelId: string; // matches tvgId or channel name
  playlistId?: string;
  title: string;
  description?: string;
  start: number; // epoch ms
  end: number;   // epoch ms
  category?: string;
}

export interface WatchHistoryItem {
  channelId: string;
  playlistId: string;
  kind: MediaKind;
  name: string;
  logo?: string;
  url: string;
  group: string;
  position: number; // seconds
  duration: number; // seconds
  updatedAt: number;
}

export interface SubtitleSettings {
  enabled: boolean;
  fontSize: number; // px
  color: string;
  backgroundOpacity: number; // 0..1
  offsetSeconds: number;
}

export interface AppSettings {
  language: 'ar' | 'en';
  layoutMode: LayoutMode;
  profileMode?: ProfileMode;
  useProxy: boolean;
  customUserAgent: string;
  autoReconnect: boolean;
  lowLatencyMode: boolean;
  parentalPin: string;
  parentalEnabled: boolean;
  hiddenGroups: string[];
  aspectRatio: AspectRatioMode;
  subtitles: SubtitleSettings;
  companionCastTarget: string; // e.g. http://192.168.1.50:45890
}

export interface DlnaDevice {
  id: string;
  name: string;
  manufacturer: string;
  host: string;
  controlUrl: string;
  type: 'dlna' | 'cast';
}

export type GoogleCastCommand = 'play' | 'pause' | 'stop' | 'back' | 'forward';

export interface GoogleCastStatus {
  channelId?: string;
  device: string;
  title: string;
  phase: 'BUFFERING' | 'PLAYING' | 'PAUSED' | 'IDLE';
  canSeek: boolean;
  position: number;
}

export interface CastPayload {
  title: string;
  url: string;
  logo?: string;
  kind: MediaKind;
  position?: number;
}

export interface PlaylistTransferPayload {
  type: 'xtream' | 'm3u' | 'stalker';
  name?: string;
  url: string;
  username?: string;
  password?: string;
  macAddress?: string;
}

declare global {
  interface Window {
    BashaAndroid?: {
      isTelevision?: () => boolean;
      setNativeChannelQueue?: (queueJson: string, currentIndex: number) => void;
      openNativePlayer: (url: string, title: string, userAgent: string, kind: MediaKind, position: number, channelId: string) => void;
      setLandscape: (landscape: boolean) => void;
      discoverTvsAsync?: (callbackName: string) => void;
      castToDeviceAsync?: (
        type: 'cast' | 'dlna',
        targetIdOrControlUrl: string,
        streamUrl: string,
        title: string,
        kind: MediaKind,
        userAgent: string,
        position: number,
        callbackName: string
      ) => void;
      disconnectCast?: () => void;
    };
    bashaDesktop?: {
      isElectron: boolean;
      getLegacyStorage?: () => Promise<{
        settings?: string | null;
        activePlaylistId?: string | null;
        playlists?: PlaylistSource[];
        channels?: ChannelItem[];
        favorites?: Array<{ channelId: string; addedAt: number }>;
        history?: WatchHistoryItem[];
        epg?: EpgProgram[];
      } | null>;
      getDeviceInfo: () => Promise<{
        isElectron: boolean;
        hostname: string;
        ip: string;
        castPort: number;
        platform: string;
      }>;
      armReceiver?: () => Promise<{ code: string; ip: string; castPort: number }>;
      acknowledgePlaylist?: (id: string, ok: boolean) => Promise<void>;
      toggleFullscreen: () => Promise<boolean>;
      setFullscreen?: (flag: boolean) => Promise<boolean>;
      minimizeWindow?: () => Promise<void>;
      closeWindow?: () => Promise<void>;
      setAlwaysOnTop: (flag: boolean) => Promise<boolean>;
      discoverTvs?: () => Promise<DlnaDevice[]>;
      getStalkerJson?: (options: { url: string; mac: string; token?: string; userAgent?: string }) => Promise<unknown>;
      castToDlna?: (payload: CastPayload & { controlUrl: string; userAgent?: string }) => Promise<{ ok: boolean; canSeek: boolean }>;
      controlDlna?: (payload: { controlUrl: string; command: 'play' | 'pause' | 'stop' | 'back' | 'forward' }) => Promise<{ ok: boolean }>;
      castToGoogle?: (payload: CastPayload & { userAgent?: string; deviceId: string; channelId: string }) => Promise<GoogleCastStatus>;
      controlGoogleCast?: (command: GoogleCastCommand) => Promise<GoogleCastStatus | null>;
      getGoogleCastStatus?: () => Promise<GoogleCastStatus | null>;
      onGoogleCastStatus?: (callback: (status: GoogleCastStatus | null) => void) => () => void;
      onCastReceived: (cb: (payload: CastPayload) => void) => () => void;
      onPlaylistReceived?: (cb: (payload: PlaylistTransferPayload, id: string) => void) => () => void;
    };
    chrome?: {
      cast?: unknown;
    };
    cast?: {
      framework?: {
        CastContext?: {
          getInstance: () => {
            setOptions: (opts: Record<string, unknown>) => void;
            requestSession: () => Promise<void>;
            getCurrentSession: () => {
              loadMedia: (req: unknown) => Promise<void>;
            } | null;
          };
        };
      };
    };
  }
}
