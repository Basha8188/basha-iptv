import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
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
  SkipBack,
  SkipForward,
  AlertTriangle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { AspectRatioMode, ChannelItem } from '../types/iptv';
import { useAppStore } from '../store/useAppStore';
import { isCapacitorNative, resolveStreamUrl } from '../services/streamProxy';
import { loadSubtitleFileAsVttUrl } from '../services/subtitleUtils';

interface VideoPlayerProps {
  channel: ChannelItem;
  compact?: boolean;
  mutedOverride?: boolean;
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

const ASPECT_MODES: AspectRatioMode[] = ['contain', 'cover', 'fill', '16:9', '4:3'];

const QUALITY_TIERS: Array<{ id: string; label: string; maxHeight: number }> = [
  { id: 'auto', label: 'Auto (أعلى جودة 4K)', maxHeight: 9999 },
  { id: '2160', label: '4K UHD (2160p)', maxHeight: 2160 },
  { id: '1440', label: '2K QHD (1440p)', maxHeight: 1440 },
  { id: '1080', label: 'Full HD (1080p)', maxHeight: 1080 },
  { id: '720', label: 'HD (720p)', maxHeight: 720 },
  { id: '480', label: 'SD (480p)', maxHeight: 480 },
];

function getResolutionBadge(height: number): string | null {
  if (height >= 2000) return '4K UHD';
  if (height >= 1400) return '2K';
  if (height >= 1000) return '1080p FHD';
  if (height >= 700) return '720p HD';
  if (height >= 400) return '480p SD';
  return null;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  channel,
  compact = false,
  mutedOverride,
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
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLandscape, setIsLandscape] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showZapper, setShowZapper] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const [qualities, setQualities] = useState<QualityLevel[]>([]);
  const [currentQuality, setCurrentQuality] = useState(-1);
  const [selectedTier, setSelectedTier] = useState<string>('auto');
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
        screen.orientation?.unlock?.();
      } catch {
        // ignore
      }
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    };
  }, [compact]);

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
    setSelectedTier('auto');
    setAudioTracks([]);

    const resolvedUrl = resolveStreamUrl(
      channel.url,
      settings.useProxy,
      settings.customUserAgent
    );
    const lowerRaw = channel.url.toLowerCase();
    const onAndroidNative = isCapacitorNative();

    const isDirectVodFile = /\.(mp4|mkv|webm|mov|m4v|avi)(\?|$)/i.test(lowerRaw);
    const isHls =
      !isDirectVodFile &&
      (lowerRaw.includes('.m3u8') ||
        lowerRaw.includes('/hls/') ||
        (channel.kind === 'live' && !lowerRaw.endsWith('.ts')));
    const isMpegTs = lowerRaw.endsWith('.ts') && mpegts.isSupported();

    // Direct VOD files or non-m3u8 VOD on Android -> native hardware player (zero CORS hangs!)
    if (
      isDirectVodFile ||
      (onAndroidNative && channel.kind !== 'live' && !lowerRaw.includes('.m3u8'))
    ) {
      playNativeDirect(video, resolvedUrl, 'Native Hardware Player');
      return () => cleanupEngines();
    }

    // On Android native, prefer native HLS if supported (bypasses WebView XHR CORS completely!)
    const canNativeHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
    if (onAndroidNative && isHls && canNativeHls) {
      playNativeDirect(video, resolvedUrl, 'Android Native HLS');
      return () => cleanupEngines();
    }

    if (isHls && Hls.isSupported()) {
      setStats((s) => ({ ...s, engine: 'HLS.js (Pro 4K ABR)' }));
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: settings.lowLatencyMode,
        startLevel: -1,
        abrEwmaDefaultEstimate: 20_000_000, // Start at highest crisp 1080p/4K quality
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
                ? '4K (2160p)'
                : lvl.height
                  ? `${lvl.height}p`
                  : `${Math.round(lvl.bitrate / 1000)}k`,
            bitrate: lvl.bitrate,
          }))
          .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);

        setQualities(levels);
        if (levels.length > 0) {
          hls.currentLevel = -1;
          hls.autoLevelCapping = -1;
        }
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

      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (onAndroidNative || data.response?.code === 0) {
            playNativeDirect(video, resolvedUrl, 'Native Fallback');
            return;
          }
          if (settings.autoReconnect) {
            hls.startLoad();
            return;
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        setErrorMsg(`تعذر تشغيل البث (${data.details})`);
        setBuffering(false);
      });
    } else if (isMpegTs && !onAndroidNative) {
      setStats((s) => ({ ...s, engine: 'MPEG-TS Live' }));
      const player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: channel.kind === 'live',
          url: resolvedUrl,
        },
        {
          enableWorker: true,
          liveBufferLatencyChasing: settings.lowLatencyMode,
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

    return () => {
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

  const applyQualityTier = (tierId: string, maxHeight: number) => {
    setSelectedTier(tierId);
    const hls = hlsRef.current;
    if (!hls || qualities.length === 0) {
      showToast(
        tierId === 'auto'
          ? 'الجودة: تلقائي (أعلى دقة متاحة من المصدر)'
          : `تم ضبط أقصى جودة مفضلة: ${maxHeight}p (حسب توفرها في المصدر)`
      );
      return;
    }

    if (tierId === 'auto') {
      hls.currentLevel = -1;
      hls.autoLevelCapping = -1;
      setCurrentQuality(-1);
      showToast('الجودة: تلقائي (أعلى جودة حتى 4K)');
      return;
    }

    const matching =
      qualities.find((q) => q.height > 0 && q.height <= maxHeight) ||
      qualities[qualities.length - 1];
    if (matching) {
      hls.currentLevel = matching.index;
      setCurrentQuality(matching.index);
      showToast(`تم التحويل إلى جودة ${matching.label}`);
    }
  };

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

  useEffect(() => {
    if (compact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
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
          if (channel.kind !== 'live') {
            video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
          }
          bumpControls();
          break;
        case 'ArrowLeft':
          if (channel.kind !== 'live') {
            video.currentTime = Math.max(0, video.currentTime - 10);
          }
          bumpControls();
          break;
        case 'Escape':
          if (showZapper) setShowZapper(false);
          else if (showSettingsMenu) setShowSettingsMenu(false);
          else onClose?.();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact, channel.kind, showZapper, showSettingsMenu, onClose, bumpControls]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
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
        className={`w-full h-full ${videoObjectFitClass} transition-all`}
        playsInline
        autoPlay
        muted={muted}
        onPlay={() => {
          setPlaying(true);
          setBuffering(false);
        }}
        onPause={() => setPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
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
          <div className="flex flex-col items-center gap-2">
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
          </div>
        </div>
      )}

      {showStats && !compact && (
        <div className="absolute top-16 left-4 z-20 rounded-xl bg-black/75 border border-white/10 px-3.5 py-2.5 text-xs font-mono text-emerald-300 space-y-1 backdrop-blur-md">
          <div>ENGINE: {stats.engine}</div>
          <div>RES: {stats.resolution}</div>
          <div>BITRATE: {stats.bitrateKbps ? `${stats.bitrateKbps} kbps` : 'Auto'}</div>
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
          <span className="text-[10px] px-2 py-0.5 rounded bg-white/10 text-slate-200">
            {muted ? 'مكتوم' : 'الصوت نشط'}
          </span>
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
                  onClick={onClose}
                  title="إغلاق المشغل"
                  className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition"
                >
                  <X className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}
            </div>
          </div>

          <div className="p-3 sm:p-5 bg-gradient-to-t from-black/90 via-black/55 to-transparent space-y-2.5">
            {channel.kind !== 'live' && duration > 0 && (
              <div className="flex items-center gap-3 text-xs text-slate-300">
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
                  onClick={togglePlay}
                  className="p-2 sm:p-2.5 rounded-xl bg-white text-slate-950 hover:bg-violet-200 transition"
                >
                  {playing ? (
                    <Pause className="w-4 h-4 sm:w-5 sm:h-5" />
                  ) : (
                    <Play className="w-4 h-4 sm:w-5 sm:h-5" />
                  )}
                </button>

                {channel.kind !== 'live' && (
                  <>
                    <button
                      onClick={() => {
                        if (videoRef.current) videoRef.current.currentTime -= 10;
                      }}
                      className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                      title="-10s"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => {
                        if (videoRef.current) videoRef.current.currentTime += 10;
                      }}
                      className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                      title="+10s"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </>
                )}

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
                  title="الجودة (480p - 4K) والصوت"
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

                {showSettingsMenu && (
                  <div className="absolute bottom-12 left-0 w-64 rounded-2xl glass-panel p-3.5 shadow-2xl z-30 space-y-3 text-xs">
                    <div>
                      <div className="text-slate-300 font-bold mb-2 flex items-center justify-between">
                        <span>اختيار الجودة (480p – 4K)</span>
                        {stats.resolution !== '—' && (
                          <span className="text-[10px] font-mono text-emerald-300">
                            {stats.resolution}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        {QUALITY_TIERS.map((tier) => (
                          <button
                            key={tier.id}
                            onClick={() => applyQualityTier(tier.id, tier.maxHeight)}
                            className={`w-full text-start px-3 py-1.5 rounded-lg flex items-center justify-between transition ${
                              selectedTier === tier.id
                                ? 'bg-violet-600 text-white font-bold'
                                : 'bg-white/5 hover:bg-white/15 text-slate-200'
                            }`}
                          >
                            <span>{tier.label}</span>
                            {tier.id === '2160' && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/30 text-amber-300 font-extrabold">
                                UHD
                              </span>
                            )}
                          </button>
                        ))}
                      </div>

                      {qualities.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-white/10">
                          <div className="text-[10px] text-slate-400 mb-1">
                            جودات البث المتاحة مباشرة:
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {qualities.map((q) => (
                              <button
                                key={q.index}
                                onClick={() => {
                                  if (hlsRef.current) hlsRef.current.currentLevel = q.index;
                                  setCurrentQuality(q.index);
                                  setSelectedTier('custom');
                                  showToast(`تم اختيار جودة ${q.label}`);
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] ${
                                  currentQuality === q.index
                                    ? 'bg-emerald-600 text-white font-bold'
                                    : 'bg-white/10 text-slate-200 hover:bg-white/20'
                                }`}
                              >
                                {q.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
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
