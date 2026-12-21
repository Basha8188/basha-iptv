import React, { useEffect, useRef, useState, useCallback } from 'react';
import type Hls from 'hls.js';
import type mpegts from 'mpegts.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Cast,
  PictureInPicture2,
  Settings2,
  Subtitles,
  Camera,
  Activity,
  RotateCcw,
  RotateCw,
  X,
  ListVideo,
  Heart,
  Monitor,
  AlertTriangle,
  Loader2,
  Sparkles,
  Check,
} from 'lucide-react';
import type { AspectRatioMode, ChannelItem } from '../types/iptv';
import { useAppStore } from '../store/useAppStore';
import { db } from '../db/database';
import { isCapacitorNative, resolveStreamUrl } from '../services/streamProxy';
import { loadSubtitleFileAsVttUrl } from '../services/subtitleUtils';

const SEEK_SECONDS = 10;

function SeekIcon({ forward }: { forward: boolean }) {
  const Arrow = forward ? RotateCw : RotateCcw;
  return (
    <span aria-hidden="true" className="relative grid h-6 w-6 place-items-center">
      <Arrow className="absolute inset-0 h-full w-full" />
      <span className="mt-0.5 text-[8px] font-bold leading-none">{SEEK_SECONDS}</span>
    </span>
  );
}

interface VideoPlayerProps {
  channel: ChannelItem;
  compact?: boolean;
  mutedOverride?: boolean;
  castPreview?: boolean;
  onClose?: () => void;
  onExpand?: () => void;
  channelList?: ChannelItem[];
  onSelectChannel?: (ch: ChannelItem) => void;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
}

interface QualityLevel {
  index: number;
  height: number;
  label: string;
  bitrate: number;
}

interface AudioTrackItem {
  index: number;
  name: string;
}

type PictureMode = 'normal' | 'cinema' | 'vivid';

const ASPECT_MODES: AspectRatioMode[] = ['contain', 'cover', 'fill', '16:9', '4:3'];

function getResolutionBadge(height: number): string | null {
  if (height >= 2000) return '4K UHD';
  if (height >= 1400) return '2K';
  if (height >= 1000) return '1080p FHD';
  if (height >= 700) return '720p HD';
  if (height >= 400) return '480p SD';
  return null;
}

/**
 * Strips quality tags (4K, UHD, FHD, HD, SD, LOW, HEVC, H265, VIP, RAW)
 * to find sibling quality versions of the same channel in the user's IPTV playlist.
 */
function stripQualityTags(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(4k|uhd|fhd|full\s*hd|hd|sd|low|hevc|h\.?265|h\.?264|raw|vip|60fps|50fps|hdr|hq)\b/gi, '')
    .replace(/[\[\]()|•\-_:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractQualityTag(name: string): string {
  const m = name.match(/\b(4K|UHD|FHD|Full\s*HD|HD|SD|LOW|HEVC|H265|RAW)\b/i);
  return m ? m[1].toUpperCase() : 'STD';
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  channel,
  compact = false,
  mutedOverride,
  castPreview = false,
  onClose,
  onExpand,
  channelList = [],
  onSelectChannel,
  onVideoRef,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const favoriteIds = useAppStore((s) => s.favoriteIds);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const setCastModalOpen = useAppStore((s) => s.setCastModalOpen);
  const showToast = useAppStore((s) => s.showToast);
  const recordWatchProgress = useAppStore((s) => s.recordWatchProgress);

  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(Boolean(mutedOverride));
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [canSeek, setCanSeek] = useState(false);
  const restoredChannel = useRef<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLandscape, setIsLandscape] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showZapper, setShowZapper] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [pictureMode, setPictureMode] = useState<PictureMode>('normal');
  const [autoNextDismissed, setAutoNextDismissed] = useState(false);

  const nextEpisode = React.useMemo(() => {
    if (compact || channel.kind !== 'series' || channelList.length < 2) return null;
    const idx = channelList.findIndex((c) => c.id === channel.id);
    return idx >= 0 && idx + 1 < channelList.length ? channelList[idx + 1] : null;
  }, [compact, channel.id, channel.kind, channelList]);

  useEffect(() => {
    setAutoNextDismissed(false);
  }, [channel.id]);

  const remainingSec = duration > 60 ? Math.max(0, Math.ceil(duration - currentTime)) : Infinity;
  const showAutoNext =
    Boolean(nextEpisode) && !autoNextDismissed && remainingSec <= 15 && remainingSec > 0;

  useEffect(() => {
    if (!nextEpisode || autoNextDismissed || !onSelectChannel) return;
    if (duration > 60 && duration - currentTime <= 0.8 && currentTime > 30) {
      onSelectChannel(nextEpisode);
    }
  }, [nextEpisode, autoNextDismissed, onSelectChannel, duration, currentTime]);

  const [qualities, setQualities] = useState<QualityLevel[]>([]);
  const [currentQuality, setCurrentQuality] = useState(-1); // -1 = Auto
  const [siblingVariants, setSiblingVariants] = useState<ChannelItem[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackItem[]>([]);
  const [currentAudio, setCurrentAudio] = useState(0);
  const [externalSubUrl, setExternalSubUrl] = useState<string | null>(null);

  const [stats, setStats] = useState({
    engine: 'Native',
    resolution: '—',
    videoHeight: 0,
    bitrateKbps: 0,
    bufferSec: 0,
    droppedFrames: 0,
  });

  const isFav = favoriteIds.has(channel.id);

  // Discover real sibling quality channels in the user's playlist (e.g., 4K / FHD / HD / SD)
  useEffect(() => {
    if (compact || !channel.playlistId) return;
    const baseName = stripQualityTags(channel.name);
    if (!baseName || baseName.length < 3) {
      setSiblingVariants([]);
      return;
    }

    let cancelled = false;
    db.channels
      .where('[playlistId+kind]')
      .equals([channel.playlistId, channel.kind])
      .toArray()
      .then((all) => {
        if (cancelled) return;
        const matches = all.filter((item) => stripQualityTags(item.name) === baseName);
        if (matches.length > 1) {
          setSiblingVariants(matches.slice(0, 8));
        } else {
          setSiblingVariants([]);
        }
      })
      .catch(() => setSiblingVariants([]));

    return () => {
      cancelled = true;
    };
  }, [channel.id, channel.name, channel.playlistId, channel.kind, compact]);

  useEffect(() => {
    onVideoRef?.(videoRef.current);
    return () => onVideoRef?.(null);
  }, [onVideoRef]);

  useEffect(() => {
    if (mutedOverride !== undefined) {
      setMuted(mutedOverride);
      if (videoRef.current) videoRef.current.muted = mutedOverride;
    }
  }, [mutedOverride]);

  // Auto-Landscape + Fullscreen on Mobile when opening full player
  useEffect(() => {
    if (compact) return;
    const isMobileDevice =
      isCapacitorNative() ||
      (typeof window !== 'undefined' &&
        (window.innerWidth < 900 || /Android|iPhone|iPad/i.test(navigator.userAgent)));

    if (!isMobileDevice) return;

    const enterMobileLandscape = async () => {
      window.BashaAndroid?.setLandscape?.(true);
      try {
        if (containerRef.current && !document.fullscreenElement) {
          await containerRef.current.requestFullscreen?.();
          setIsFullscreen(true);
        }
      } catch {
        // ignore
      }
      try {
        const ori = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>;
        };
        await ori?.lock?.('landscape');
        setIsLandscape(true);
      } catch {
        // ignore
      }
    };

    void enterMobileLandscape();

    return () => {
      try {
        window.BashaAndroid?.setLandscape?.(false);
        screen.orientation?.unlock?.();
      } catch {
        // ignore
      }
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    };
  }, [compact]);

  const handleClosePlayer = async () => {
    // Always exit OS fullscreen cleanly when closing the video player so window buttons are visible!
    if (window.bashaDesktop?.setFullscreen) {
      await window.bashaDesktop.setFullscreen(false);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen?.().catch(() => {});
    }
    onClose?.();
  };

  const toggleOrientation = async () => {
    const ori = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
    };
    try {
      if (isLandscape) {
        await ori?.lock?.('portrait');
        setIsLandscape(false);
        showToast('تم التحويل للوضع الرأسي');
      } else {
        await ori?.lock?.('landscape');
        setIsLandscape(true);
        showToast('تم التحويل للوضع العرضي');
      }
    } catch {
      await toggleFullscreen();
    }
  };

  const cleanupEngines = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mpegtsRef.current) {
      try {
        mpegtsRef.current.pause();
        mpegtsRef.current.unload();
        mpegtsRef.current.detachMediaElement();
        mpegtsRef.current.destroy();
      } catch {
        // ignore
      }
      mpegtsRef.current = null;
    }
  }, []);

  const playNativeDirect = useCallback(
    (video: HTMLVideoElement, url: string, label: string) => {
      cleanupEngines();
      setStats((s) => ({ ...s, engine: label }));
      video.src = url;
      video.load();
      video.play().catch(() => setPlaying(false));
    },
    [cleanupEngines]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel.url) return;

    cleanupEngines();
    setErrorMsg(null);
    setBuffering(true);
    setQualities([]);
    setCurrentQuality(-1);
    setAudioTracks([]);

    const resolvedUrl = resolveStreamUrl(
      channel.url,
      settings.useProxy,
      settings.customUserAgent
    );
    const lowerRaw = channel.url.split(/[?#]/, 1)[0].toLowerCase();
    const onAndroidNative = isCapacitorNative();

    const isDirectVodFile = /\.(mp4|mkv|webm|mov|m4v|avi)(\?|$)/i.test(lowerRaw);
    const isHls =
      !isDirectVodFile &&
      (lowerRaw.includes('.m3u8') ||
        lowerRaw.includes('/hls/') ||
        (channel.kind === 'live' && !lowerRaw.endsWith('.ts')));
    const isMpegTs = lowerRaw.endsWith('.ts');

    if (
      isDirectVodFile ||
      (onAndroidNative && channel.kind !== 'live' && !lowerRaw.includes('.m3u8'))
    ) {
      playNativeDirect(video, resolvedUrl, 'Native Hardware Player');
      return () => cleanupEngines();
    }

    let cancelled = false;
    const loadEngine = async () => {
      const [hlsModule, tsModule] = await Promise.all([
        isHls ? import('hls.js') : null,
        isMpegTs ? import('mpegts.js') : null,
      ]);
      if (cancelled) return;
      const Hls = hlsModule?.default;
      const mpegts = tsModule?.default;
      if (Hls?.isSupported()) {
        setStats((s) => ({ ...s, engine: 'HLS.js (Pro ABR)' }));
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: settings.lowLatencyMode || channel.kind === 'live',
          ...(channel.kind === 'live' && { maxLiveSyncPlaybackRate: 1.12 }),
          startLevel: -1,
          abrEwmaDefaultEstimate: 20_000_000,
          capLevelToPlayerSize: false,
          backBufferLength: 30,
          maxBufferLength: 45,
          maxMaxBufferLength: 90,
          manifestLoadingMaxRetry: 3,
          levelLoadingMaxRetry: 3,
          fragLoadingMaxRetry: 3,
        });
        hlsRef.current = hls;
        hls.loadSource(resolvedUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          const levels: QualityLevel[] = data.levels
            .map((lvl, idx) => ({
              index: idx,
              height: lvl.height || 0,
              label:
                lvl.height >= 2000
                  ? '4K UHD (2160p)'
                  : lvl.height >= 1400
                    ? '2K (1440p)'
                    : lvl.height
                      ? `${lvl.height}p`
                      : `${Math.round(lvl.bitrate / 1000)} kbps`,
              bitrate: lvl.bitrate,
            }))
            .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);

          setQualities(levels);
          video.play().catch(() => setPlaying(false));
        });

        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
          setAudioTracks(
            data.audioTracks.map((t, idx) => ({
              index: idx,
              name: t.name || t.lang || `Audio ${idx + 1}`,
            }))
          );
        });

        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          const lvl = hls.levels[data.level];
          if (lvl) {
            setStats((s) => ({
              ...s,
              bitrateKbps: Math.round(lvl.bitrate / 1000),
            }));
          }
        });

        let reconnectAttempts = 0;
        hls.on(Hls.Events.FRAG_BUFFERED, () => { reconnectAttempts = 0; });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (onAndroidNative || data.response?.code === 0) {
              playNativeDirect(video, resolvedUrl, 'Native Fallback');
              return;
            }
            if (settings.autoReconnect && reconnectAttempts++ < 2) {
              hls.startLoad();
              return;
            }
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && reconnectAttempts++ < 2) {
            hls.recoverMediaError();
            return;
          }
          setErrorMsg(`تعذر تشغيل البث (${data.details})`);
          setBuffering(false);
        });
      } else if (mpegts?.isSupported()) {
        setStats((s) => ({ ...s, engine: 'MPEG-TS Live' }));
        const player = mpegts.createPlayer(
          {
            type: 'mpegts',
            isLive: channel.kind === 'live',
            url: resolvedUrl,
          },
          {
            enableWorker: true,
            liveBufferLatencyChasing: settings.lowLatencyMode || channel.kind === 'live',
          }
        );
        mpegtsRef.current = player;
        player.attachMediaElement(video);
        player.load();
        Promise.resolve(player.play()).catch(() => setPlaying(false));
        player.on(mpegts.Events.ERROR, () => {
          playNativeDirect(video, resolvedUrl, 'Native TS Fallback');
        });
      } else {
        playNativeDirect(video, resolvedUrl, 'Native HTML5');
      }

    };
    void loadEngine().catch(() => {
      if (!cancelled) playNativeDirect(video, resolvedUrl, 'Native HTML5');
    });
    return () => {
      cancelled = true;
      cleanupEngines();
    };
  }, [
    channel.url,
    channel.kind,
    settings.useProxy,
    settings.customUserAgent,
    settings.lowLatencyMode,
    settings.autoReconnect,
    retryCount,
    cleanupEngines,
    playNativeDirect,
  ]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video) return;
      const buffered =
        video.buffered.length > 0
          ? Math.max(0, video.buffered.end(video.buffered.length - 1) - video.currentTime)
          : 0;
      const q = video.getVideoPlaybackQuality?.();
      setStats((prev) => ({
        ...prev,
        resolution:
          video.videoWidth && video.videoHeight
            ? `${video.videoWidth}×${video.videoHeight}`
            : prev.resolution,
        videoHeight: video.videoHeight || prev.videoHeight,
        bufferSec: Number(buffered.toFixed(1)),
        droppedFrames: q?.droppedVideoFrames ?? prev.droppedFrames,
      }));

      if (channel.kind !== 'live' && video.currentTime > 5 && video.duration > 0) {
        void recordWatchProgress(channel, video.currentTime, video.duration);
      }
    }, 2000);
    return () => window.clearInterval(interval);
  }, [channel, recordWatchProgress]);

  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!compact) {
      hideTimerRef.current = window.setTimeout(() => {
        if (!showSettingsMenu && !showZapper) setShowControls(false);
      }, 3800);
    }
  }, [compact, showSettingsMenu, showZapper]);

  const seekBy = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!canSeek || !video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + seconds));
    bumpControls();
  }, [canSeek, bumpControls]);

  useEffect(() => {
    if (compact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || (e.key === ' ' && target?.closest('button'))) return;
      const video = videoRef.current;
      if (!video) return;

      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault();
          if (video.paused) video.play();
          else video.pause();
          bumpControls();
          break;
        case 'f':
        case 'F':
        case 'F11':
          e.preventDefault();
          void toggleFullscreen();
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          video.muted = !video.muted;
          setMuted(video.muted);
          break;
        case 'ArrowRight':
          if (canSeek) {
            e.preventDefault();
            seekBy(SEEK_SECONDS);
          } else bumpControls();
          break;
        case 'ArrowLeft':
          if (canSeek) {
            e.preventDefault();
            seekBy(-SEEK_SECONDS);
          } else bumpControls();
          break;
        case 'Escape':
          if (showZapper) setShowZapper(false);
          else if (showSettingsMenu) setShowSettingsMenu(false);
          else void handleClosePlayer();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact, canSeek, showZapper, showSettingsMenu, bumpControls, seekBy]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (channel.kind === 'live') {
        const livePosition = hlsRef.current?.liveSyncPosition;
        if (livePosition != null && livePosition - video.currentTime > 3) video.currentTime = livePosition;
        else if (livePosition == null && video.seekable.length > 0) {
          const end = video.seekable.end(video.seekable.length - 1);
          if (Number.isFinite(end) && end - video.currentTime > 5) video.currentTime = end - 2;
        }
      }
      video.play().catch(() => {});
    } else video.pause();
  };

  const toggleFullscreen = async () => {
    if (window.bashaDesktop?.toggleFullscreen) {
      const next = await window.bashaDesktop.toggleFullscreen();
      setIsFullscreen(next);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
      } else {
        showToast('وضع صورة داخل صورة (PiP) غير مدعوم على هذا المتصفح');
      }
    } catch {
      showToast('تعذر تفعيل وضع PiP');
    }
  };

  const takeScreenshot = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `BashaIPTV_${channel.name.replace(/\W+/g, '_')}.png`;
      a.click();
      showToast('تم حفظ لقطة الشاشة بنجاح!');
    } catch {
      showToast('تعذر التقاط لقطة الشاشة بسبب حماية البث');
    }
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = await loadSubtitleFileAsVttUrl(file);
    setExternalSubUrl(url);
    showToast(`تم تحميل الترجمة: ${file.name}`);
  };

  const cycleAspectRatio = () => {
    const idx = ASPECT_MODES.indexOf(settings.aspectRatio);
    const next = ASPECT_MODES[(idx + 1) % ASPECT_MODES.length];
    updateSettings({ aspectRatio: next });
    showToast(`أبعاد الشاشة: ${next.toUpperCase()}`);
  };

  const videoObjectFitClass =
    settings.aspectRatio === 'cover'
      ? 'object-cover'
      : settings.aspectRatio === 'fill'
        ? 'object-fill'
        : 'object-contain';

  const pictureFilterStyle: React.CSSProperties =
    pictureMode === 'vivid'
      ? { filter: 'contrast(1.14) saturate(1.22) brightness(1.04)' }
      : pictureMode === 'cinema'
        ? { filter: 'contrast(1.08) saturate(1.06) brightness(0.97)' }
        : {};

  const formatTime = (sec: number) => {
    if (!Number.isFinite(sec) || sec <= 0) return '00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const resBadge = getResolutionBadge(stats.videoHeight);

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      onClick={() => compact && onExpand?.()}
      className="relative w-full h-full bg-black overflow-hidden select-none group"
    >
      <video
        ref={videoRef}
        style={pictureFilterStyle}
        className={`w-full h-full ${videoObjectFitClass} transition-all`}
        playsInline
        autoPlay
        muted={muted || castPreview}
        onPlay={() => {
          setPlaying(true);
          setBuffering(false);
        }}
        onPause={(e) => {
          setPlaying(false);
          const video = e.currentTarget;
          if (!compact && canSeek && video.currentTime > 0) {
            void recordWatchProgress(channel, video.currentTime, video.duration);
          }
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const video = e.currentTarget;
          setDuration(video.duration);
          setCanSeek(channel.kind !== 'live' && Number.isFinite(video.duration) && video.seekable.length > 0);
        }}
        onProgress={(e) => {
          const video = e.currentTarget;
          const seekable = channel.kind !== 'live' && video.seekable.length > 0 && Number.isFinite(video.duration);
          setCanSeek(seekable);
          if (!compact && seekable && restoredChannel.current !== channel.id) {
            restoredChannel.current = channel.id;
            const position = channel.startPosition ?? useAppStore.getState().history.find(item => item.channelId === channel.id)?.position;
            if (position && position < video.duration - 2) video.currentTime = position;
          }
        }}
        onEmptied={() => setCanSeek(false)}
        onError={() => {
          if (!hlsRef.current && !mpegtsRef.current) {
            setErrorMsg('تعذر تشغيل هذا الرابط. جرّب إعادة المحاولة أو تأكد من اتصال الإنترنت.');
            setBuffering(false);
          }
        }}
      >
        {externalSubUrl && (
          <track
            kind="subtitles"
            src={externalSubUrl}
            srcLang="ar"
            label="External Subtitle"
            default
          />
        )}
      </video>

      {buffering && !errorMsg && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
          <div className={`flex flex-col items-center gap-2 ${!compact && showControls ? '-translate-y-16' : ''}`}>
            <Loader2 className="w-10 h-10 text-violet-400 animate-spin" />
            {!compact && <span className="text-xs text-slate-300">جاري تحميل البث...</span>}
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-4 text-center z-20">
          <div className="max-w-sm space-y-3">
            <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
            <p className="text-sm text-slate-200">{errorMsg}</p>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setRetryCount((c) => c + 1);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition"
            >
              <RotateCcw className="w-4 h-4" />
              إعادة المحاولة
            </button>
            <a href={isCapacitorNative() ? `intent://${channel.url.replace(/^https?:\/\//i, '')}#Intent;scheme=${channel.url.startsWith('https') ? 'https' : 'http'};type=video/*;end` : channel.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-sm font-semibold transition ms-2">فتح في مشغل خارجي (VLC)</a>
          </div>
        </div>
      )}

      {showStats && !compact && (
        <div className="absolute top-16 left-4 z-20 rounded-xl bg-black/75 border border-white/10 px-3.5 py-2.5 text-xs font-mono text-emerald-300 space-y-1 backdrop-blur-md">
          <div>ENGINE: {stats.engine}</div>
          <div>RES: {stats.resolution}</div>
          <div>BITRATE: {stats.bitrateKbps ? `${stats.bitrateKbps} kbps` : 'Source'}</div>
          <div>BUFFER: {stats.bufferSec}s</div>
          <div>DROPPED: {stats.droppedFrames}</div>
        </div>
      )}

      {compact && (
        <div className="absolute top-0 inset-x-0 p-2.5 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
            <span className="text-xs font-bold text-white truncate">{channel.name}</span>
          </div>
          <div dir="ltr" className="flex shrink-0 items-center gap-1" onClick={event => event.stopPropagation()}>
            {canSeek && (
              <button aria-label="رجوع ١٠ ثوانٍ" className="rounded bg-black/75 p-1"
                onClick={() => seekBy(-SEEK_SECONDS)}><SeekIcon forward={false} /></button>
            )}
            <button aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل'} className="rounded bg-black/75 p-1.5" onClick={togglePlay}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            {canSeek && (
              <button aria-label="تقديم ١٠ ثوانٍ" className="rounded bg-black/75 p-1"
                onClick={() => seekBy(SEEK_SECONDS)}><SeekIcon forward /></button>
            )}
          </div>
        </div>
      )}

      {!compact && (
        <div
          className={`absolute inset-0 flex flex-col justify-between transition-opacity duration-300 ${
            showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="p-3 sm:p-5 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {channel.logo && (
                <img
                  src={channel.logo}
                  alt={channel.name}
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover bg-white/10 shrink-0"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-lg font-bold text-white truncate">
                    {channel.name}
                  </h2>
                  {channel.kind === 'live' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600/90 text-[10px] font-bold uppercase text-white">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      LIVE
                    </span>
                  )}
                  {resBadge && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/25 border border-amber-400/50 text-[10px] font-extrabold text-amber-300">
                      <Sparkles className="w-2.5 h-2.5" />
                      {resBadge}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-300 truncate">{channel.group}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void toggleFavorite(channel.id)}
                title="المفضلة"
                className={`p-2 rounded-xl transition ${
                  isFav
                    ? 'bg-rose-500/25 text-rose-400'
                    : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                <Heart className={`w-4 h-4 sm:w-5 sm:h-5 ${isFav ? 'fill-current' : ''}`} />
              </button>

              {channelList.length > 0 && (
                <button
                  onClick={() => setShowZapper((z) => !z)}
                  title="قائمة القنوات السريعة"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
                >
                  <ListVideo className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}

              <button
                onClick={() => setCastModalOpen(true)}
                title="إرسال للتليفزيون (Cast)"
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-violet-600/90 hover:bg-violet-500 text-white text-xs font-bold transition shadow-lg shadow-violet-600/30"
              >
                <Cast className="w-4 h-4" />
                <span className="hidden sm:inline">Cast</span>
              </button>

              {onClose && (
                <button
                  onClick={() => void handleClosePlayer()}
                  title="إغلاق المشغل"
                  className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition"
                >
                  <X className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}
            </div>
          </div>

          {!errorMsg && (
            <div dir="ltr" className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 sm:gap-5">
              {canSeek && (
                <button
                  onClick={() => seekBy(-SEEK_SECONDS)}
                  className="rounded-full bg-black/60 p-3 text-white transition hover:bg-black/80"
                  aria-label="رجوع ١٠ ثوانٍ"
                >
                  <SeekIcon forward={false} />
                </button>
              )}
              <button
                onClick={togglePlay}
                aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل'}
                className="rounded-full bg-white p-4 text-slate-950 transition hover:bg-violet-200"
              >
                {playing ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
              </button>
              {canSeek && (
                <button
                  onClick={() => seekBy(SEEK_SECONDS)}
                  className="rounded-full bg-black/60 p-3 text-white transition hover:bg-black/80"
                  aria-label="تقديم ١٠ ثوانٍ"
                >
                  <SeekIcon forward />
                </button>
              )}
            </div>
          )}

          <div className="p-3 sm:p-5 bg-gradient-to-t from-black/90 via-black/55 to-transparent space-y-2.5">
            {canSeek && (
              <div dir="ltr" className="flex items-center gap-3 text-xs text-slate-300">
                <span className="font-mono">{formatTime(currentTime)}</span>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  value={currentTime}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = t;
                    setCurrentTime(t);
                  }}
                  className="flex-1 accent-violet-500 cursor-pointer h-1.5"
                />
                <span className="font-mono">{formatTime(duration)}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  onClick={() => {
                    if (!videoRef.current) return;
                    videoRef.current.muted = !muted;
                    setMuted(!muted);
                  }}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-4 h-4 sm:w-5 sm:h-5" />
                  ) : (
                    <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setVolume(v);
                    setMuted(v === 0);
                    if (videoRef.current) {
                      videoRef.current.volume = v;
                      videoRef.current.muted = v === 0;
                    }
                  }}
                  className="hidden sm:block w-24 accent-violet-500 cursor-pointer"
                />
              </div>

              <div className="flex items-center gap-1.5 relative">
                <button
                  onClick={toggleOrientation}
                  title="تدوير الشاشة (أفقي / رأسي)"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white sm:hidden"
                >
                  <RotateCw className="w-4 h-4" />
                </button>

                <label
                  title="تحميل ملف ترجمة خارجي (.srt / .vtt)"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <Subtitles className="w-4 h-4" />
                  <input
                    type="file"
                    accept=".srt,.vtt"
                    className="hidden"
                    onChange={handleSubtitleUpload}
                  />
                </label>

                <button
                  onClick={cycleAspectRatio}
                  title={`أبعاد الشاشة (${settings.aspectRatio})`}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  <Monitor className="w-4 h-4" />
                </button>

                <button
                  onClick={takeScreenshot}
                  title="لقطة شاشة"
                  className="hidden sm:inline-flex p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  <Camera className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setShowStats((s) => !s)}
                  title="معلومات البث (Stats)"
                  className={`p-2 rounded-xl transition ${
                    showStats
                      ? 'bg-emerald-500/30 text-emerald-300'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  <Activity className="w-4 h-4" />
                </button>

                <button
                  onClick={togglePiP}
                  title="صورة داخل صورة (PiP)"
                  className="hidden sm:inline-flex p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setShowSettingsMenu((m) => !m)}
                  title="الجودة الحقيقية وتحسين الصورة"
                  className="px-2.5 py-2 rounded-xl bg-violet-600/80 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Settings2 className="w-4 h-4" />
                  <span>{resBadge || 'الجودة'}</span>
                </button>

                <button
                  onClick={toggleFullscreen}
                  title="ملء الشاشة"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                >
                  {isFullscreen ? (
                    <Minimize className="w-4 h-4" />
                  ) : (
                    <Maximize className="w-4 h-4" />
                  )}
                </button>

                {/* HONEST, REAL Quality + Sibling Channel Switcher + Picture Enhancer */}
                {showSettingsMenu && (
                  <div className="absolute bottom-12 left-0 w-72 rounded-2xl glass-panel p-3.5 shadow-2xl z-30 space-y-3 text-xs">
                    {/* Actual Stream Resolution Info */}
                    <div className="flex items-center justify-between pb-2 border-b border-white/10">
                      <span className="font-bold text-white">دقة البث الحالية</span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono text-[11px]">
                        {stats.resolution !== '—' ? stats.resolution : 'جاري القراءة...'}
                      </span>
                    </div>

                    {/* Case A: Multi-bitrate Adaptive HLS Stream */}
                    {qualities.length > 1 && (
                      <div>
                        <div className="text-[11px] text-slate-300 font-bold mb-1.5">
                          جودات البث الحقيقية (Adaptive HLS):
                        </div>
                        <div className="space-y-1">
                          <button
                            onClick={() => {
                              if (hlsRef.current) {
                                hlsRef.current.currentLevel = -1;
                                hlsRef.current.nextLevel = -1;
                              }
                              setCurrentQuality(-1);
                              showToast('تم تفعيل الجودة التلقائية (Auto)');
                            }}
                            className={`w-full text-start px-3 py-1.5 rounded-lg flex items-center justify-between ${
                              currentQuality === -1
                                ? 'bg-violet-600 text-white font-bold'
                                : 'bg-white/5 hover:bg-white/15 text-slate-200'
                            }`}
                          >
                            <span>Auto (تلقائي حسب سرعتك)</span>
                            {currentQuality === -1 && <Check className="w-3.5 h-3.5" />}
                          </button>
                          {qualities.map((q) => (
                            <button
                              key={q.index}
                              onClick={() => {
                                if (hlsRef.current) {
                                  hlsRef.current.currentLevel = q.index;
                                  hlsRef.current.nextLevel = q.index;
                                }
                                setCurrentQuality(q.index);
                                showToast(`تم التحويل الفوري إلى ${q.label}`);
                              }}
                              className={`w-full text-start px-3 py-1.5 rounded-lg flex items-center justify-between ${
                                currentQuality === q.index
                                  ? 'bg-violet-600 text-white font-bold'
                                  : 'bg-white/5 hover:bg-white/15 text-slate-200'
                              }`}
                            >
                              <span>{q.label}</span>
                              <span className="text-[10px] opacity-75 font-mono">
                                {Math.round(q.bitrate / 1000)}k
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Case B: Real Sibling Quality Channels from User's IPTV Server (4K / FHD / HD / SD) */}
                    {siblingVariants.length > 1 && (
                      <div>
                        <div className="text-[11px] text-amber-300 font-bold mb-1.5">
                          نسخ أخرى لنفس القناة من اشتراكك:
                        </div>
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {siblingVariants.map((variant) => {
                            const isCurrent = variant.id === channel.id;
                            const tag = extractQualityTag(variant.name);
                            return (
                              <button
                                key={variant.id}
                                onClick={() => {
                                  onSelectChannel?.(variant);
                                  setShowSettingsMenu(false);
                                  showToast(`تم التحويل إلى ${variant.name}`);
                                }}
                                className={`w-full text-start px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 ${
                                  isCurrent
                                    ? 'bg-violet-600 text-white font-bold'
                                    : 'bg-white/5 hover:bg-white/15 text-slate-200'
                                }`}
                              >
                                <span className="truncate">{variant.name}</span>
                                <span className="px-1.5 py-0.5 rounded bg-black/30 text-[10px] font-bold shrink-0">
                                  {tag}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Case C: Honest notice when IPTV server sends only 1 fixed quality */}
                    {qualities.length <= 1 && siblingVariants.length <= 1 && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 leading-relaxed">
                        سيرفر الـ IPTV يبث هذه القناة بجودة ثابتة واحدة ({stats.resolution}). لتغيير الدقة اختر قناة أخرى بدقة 4K/FHD من اشتراكك أو استخدم تحسين الصورة بالأسفل.
                      </div>
                    )}

                    {/* Real Picture Enhancer (Visible sharpness/contrast boost) */}
                    <div className="pt-2 border-t border-white/10">
                      <div className="text-[11px] text-slate-300 font-bold mb-1.5">
                        تحسين الصورة والألوان:
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            ['normal', 'طبيعي'],
                            ['cinema', 'سينمائي'],
                            ['vivid', 'حدة فائقة'],
                          ] as Array<[PictureMode, string]>
                        ).map(([m, label]) => (
                          <button
                            key={m}
                            onClick={() => {
                              setPictureMode(m);
                              showToast(`وضع الصورة: ${label}`);
                            }}
                            className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
                              pictureMode === m
                                ? 'bg-violet-600 text-white'
                                : 'bg-white/5 hover:bg-white/15 text-slate-300'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {audioTracks.length > 0 && (
                      <div className="pt-2 border-t border-white/10">
                        <div className="text-slate-400 font-semibold mb-1.5">الصوت (Audio)</div>
                        <div className="space-y-1">
                          {audioTracks.map((a) => (
                            <button
                              key={a.index}
                              onClick={() => {
                                if (hlsRef.current) hlsRef.current.audioTrack = a.index;
                                setCurrentAudio(a.index);
                              }}
                              className={`w-full text-start px-2.5 py-1.5 rounded-lg ${
                                currentAudio === a.index
                                  ? 'bg-violet-600 text-white font-bold'
                                  : 'bg-white/5 hover:bg-white/15 text-slate-200'
                              }`}
                            >
                              {a.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {showAutoNext && nextEpisode && onSelectChannel && (
        <div className="absolute bottom-24 start-5 z-30 w-72 rounded-2xl glass-panel border border-violet-500/50 p-3.5 shadow-2xl space-y-2.5">
          <div className="flex items-center justify-between text-[11px] font-bold text-violet-300">
            <span>الحلقة التالية خلال {remainingSec} ث</span>
            <button
              onClick={() => setAutoNextDismissed(true)}
              className="text-slate-400 hover:text-white"
            >
              إلغاء
            </button>
          </div>
          <div className="text-xs font-extrabold text-white truncate">{nextEpisode.name}</div>
          <button
            onClick={() => onSelectChannel(nextEpisode)}
            className="w-full py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            تشغيل الحلقة التالية الآن
          </button>
        </div>
      )}

      {showZapper && !compact && (
        <div className="absolute inset-y-0 right-0 w-72 sm:w-80 glass-panel z-30 flex flex-col">
          <div className="p-4 border-b border-white/10 flex items-center justify-between">
            <h3 className="font-bold text-sm text-white">تبديل سريع للقنوات</h3>
            <button
              onClick={() => setShowZapper(false)}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {channelList.slice(0, 120).map((ch) => (
              <button
                key={ch.id}
                onClick={() => {
                  onSelectChannel?.(ch);
                  setShowZapper(false);
                }}
                className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-start transition ${
                  ch.id === channel.id
                    ? 'bg-violet-600/30 border border-violet-500/60 text-white'
                    : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <span className="text-[11px] font-mono text-slate-400 w-6">
                  {ch.channelNumber ?? '•'}
                </span>
                <span className="text-xs font-medium truncate flex-1">{ch.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
