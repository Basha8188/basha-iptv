import React, { useEffect, useState } from 'react';
import {
  Home,
  Tv,
  Film,
  Clapperboard,
  LayoutGrid,
  CalendarClock,
  Heart,
  FolderKanban,
  Settings,
  Search,
  Cast,
  Plus,
  QrCode,
  UserCheck,
  Minus,
  Square,
  X,
  Bell,
} from 'lucide-react';
import { useAppStore, type NavTab } from './store/useAppStore';
import { db } from './db/database';
import type { ChannelItem, GoogleCastCommand, GoogleCastStatus, ProgramReminder } from './types/iptv';
import { HomeDashboardView } from './components/HomeDashboardView';
import { LiveTvView } from './components/LiveTvView';
import { VodGridView } from './components/VodGridView';
import { MultiViewScreen } from './components/MultiViewScreen';
import { EpgGuideView } from './components/EpgGuideView';
import { PlaylistsView, SettingsView } from './components/PlaylistsAndSettingsView';
import { VideoPlayer } from './components/VideoPlayer';
import { CastModal } from './components/CastModal';
import { AddPlaylistModal } from './components/AddPlaylistModal';
import { ParentalPinModal } from './components/ParentalPinModal';
import { QrTransferModal } from './components/QrTransferModal';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'الرئيسية', icon: <Home className="w-5 h-5" /> },
  { id: 'live', label: 'البث المباشر', icon: <Tv className="w-5 h-5" /> },
  { id: 'movies', label: 'الأفلام', icon: <Film className="w-5 h-5" /> },
  { id: 'series', label: 'المسلسلات', icon: <Clapperboard className="w-5 h-5" /> },
  { id: 'multiview', label: 'Multi-View', icon: <LayoutGrid className="w-5 h-5" /> },
  { id: 'epg', label: 'دليل القنوات', icon: <CalendarClock className="w-5 h-5" /> },
  { id: 'favorites', label: 'المفضلة', icon: <Heart className="w-5 h-5" /> },
  { id: 'playlists', label: 'الاشتراكات', icon: <FolderKanban className="w-5 h-5" /> },
  { id: 'settings', label: 'الإعدادات', icon: <Settings className="w-5 h-5" /> },
];

const EN_NAV_LABELS: Record<NavTab, string> = {
  home: 'Home', live: 'Live TV', movies: 'Movies', series: 'Series', multiview: 'Multi-View',
  epg: 'TV guide', favorites: 'Favorites', playlists: 'Playlists', settings: 'Settings',
};

const MOBILE_NAV_TABS: NavTab[] = ['home', 'live', 'movies', 'series', 'settings'];

export default function App() {
  const init = useAppStore((s) => s.init);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const playlists = useAppStore((s) => s.playlists);
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const setActivePlaylist = useAppStore((s) => s.setActivePlaylist);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const setGlobalSearch = useAppStore((s) => s.setGlobalSearch);
  const activeChannel = useAppStore((s) => s.activeChannel);
  const playbackQueue = useAppStore((s) => s.playbackQueue);
  const reminders = useAppStore((s) => s.reminders);
  const markReminderTriggered = useAppStore((s) => s.markReminderTriggered);
  const playerOpen = useAppStore((s) => s.playerOpen);
  const [dueReminder, setDueReminder] = useState<ProgramReminder | null>(null);
  const closePlayer = useAppStore((s) => s.closePlayer);
  const playChannel = useAppStore((s) => s.playChannel);
  const playCastPayload = useAppStore((s) => s.playCastPayload);
  const handleTransferredPlaylist = useAppStore((s) => s.handleTransferredPlaylist);
  const setCastModalOpen = useAppStore((s) => s.setCastModalOpen);
  const setQrModalOpen = useAppStore((s) => s.setQrModalOpen);
  const setAddPlaylistModalOpen = useAppStore((s) => s.setAddPlaylistModalOpen);
  const settings = useAppStore((s) => s.settings);
  const toastMessage = useAppStore((s) => s.toastMessage);

  const [activeVideoEl, setActiveVideoEl] = useState<HTMLVideoElement | null>(null);
  const [googleCast, setGoogleCast] = useState<GoogleCastStatus | null>(null);
  const [controllingCast, setControllingCast] = useState(false);
  const [zapperList, setZapperList] = useState<ChannelItem[]>([]);
  const isElectron = Boolean(window.bashaDesktop?.isElectron);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const desktop = window.bashaDesktop;
    const unsubscribe = desktop?.onGoogleCastStatus?.(setGoogleCast);
    void desktop?.getGoogleCastStatus?.().then(setGoogleCast).catch(() => {});
    return unsubscribe;
  }, []);

  const controlGoogleCast = async (command: GoogleCastCommand) => {
    setControllingCast(true);
    try {
      const status = await window.bashaDesktop?.controlGoogleCast?.(command);
      if (status !== undefined) setGoogleCast(status);
      if (!activeVideoEl || status?.channelId !== activeChannel?.id) return;
      if (command === 'pause') activeVideoEl.pause();
      if (command === 'play') void activeVideoEl.play().catch(() => {});
      if ((command === 'back' || command === 'forward') && status && activeVideoEl.seekable.length) {
        activeVideoEl.currentTime = status.position;
      }
    } catch (error) {
      useAppStore.getState().showToast(error instanceof Error ? error.message : 'تعذر التحكم في التلفزيون.');
    } finally {
      setControllingCast(false);
    }
  };

  // Allow Escape or F11 anywhere on Desktop to exit/toggle fullscreen cleanly
  useEffect(() => {
    if (!isElectron) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void window.bashaDesktop?.toggleFullscreen?.();
      } else if (e.key === 'Escape' && !playerOpen) {
        void window.bashaDesktop?.setFullscreen?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isElectron, playerOpen]);

  useEffect(() => {
    const unsubCast = window.bashaDesktop?.onCastReceived?.((payload) => {
      playCastPayload(payload);
    });
    const unsubPlaylist = window.bashaDesktop?.onPlaylistReceived?.((payload, id) => {
      void handleTransferredPlaylist(payload).then(
        () => window.bashaDesktop?.acknowledgePlaylist?.(id, true),
        () => window.bashaDesktop?.acknowledgePlaylist?.(id, false),
      ).catch(() => {});
    });
    return () => {
      unsubCast?.();
      unsubPlaylist?.();
    };
  }, [playCastPayload, handleTransferredPlaylist]);

  useEffect(() => {
    const save = (event: Event) => {
      const { channelId, position, duration } = (event as CustomEvent<{ channelId: string; position: number; duration: number }>).detail;
      const { activeChannel, recordWatchProgress } = useAppStore.getState();
      if (activeChannel?.id === channelId && activeChannel.kind !== 'live' && position >= 0 && duration > 0) {
        void recordWatchProgress(activeChannel, position, duration);
      }
    };
    window.addEventListener('basha:native-progress', save);
    return () => window.removeEventListener('basha:native-progress', save);
  }, []);

  useEffect(() => {
    const check = () => {
      const now = Date.now();
      const due = reminders.find(
        (r) => !r.triggered && r.start <= now + 5 * 60_000 && r.start >= now - 15 * 60_000
      );
      if (due) {
        markReminderTriggered(due.id);
        setDueReminder(due);
      }
    };
    check();
    const timer = window.setInterval(check, 30_000);
    return () => window.clearInterval(timer);
  }, [reminders, markReminderTriggered]);

  useEffect(() => {
    if (!activePlaylistId) { setZapperList([]); return; }
    db.channels
      .where('[playlistId+kind]')
      .equals([activePlaylistId, 'live'])
      .limit(150)
      .toArray()
      .then(setZapperList);
  }, [activePlaylistId]);

  const autoTv = window.BashaAndroid?.isTelevision?.()
    || /Android TV|Google TV|BRAVIA|SHIELD|AFT[A-Z]|SmartTV/i.test(navigator.userAgent);
  const isTvMode = settings.layoutMode === 'tv' || settings.layoutMode === 'auto' && autoTv;
  const fixedDesktop = isTvMode || settings.layoutMode === 'desktop';
  const fixedMobile = settings.layoutMode === 'mobile';
  const mobileOnly = fixedDesktop ? 'hidden' : fixedMobile ? '' : 'md:hidden';
  const navLabel = (item: (typeof NAV_ITEMS)[number]) => settings.language === 'en' ? EN_NAV_LABELS[item.id] : item.label;

  useEffect(() => {
    if (isElectron || window.BashaAndroid || document.querySelector('[data-cast-sdk]')) return;
    const script = document.createElement('script');
    script.dataset.castSdk = 'true';
    script.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    script.async = true;
    document.head.append(script);
  }, [isElectron]);

  useEffect(() => {
    if (!isTvMode) return;
    const selector = 'button:not(:disabled), [tabindex="0"], a[href], input, select';
    const onDirection = (event: KeyboardEvent) => {
      const directions: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
      };
      const direction = directions[event.key];
      const focused = document.activeElement;
      if (!direction || focused instanceof HTMLInputElement || focused instanceof HTMLSelectElement
        || playerOpen && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
      const scope = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).at(-1) ?? document.body;
      const candidates = Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(element => element.getClientRects().length > 0);
      if (!(focused instanceof HTMLElement) || !candidates.includes(focused)) {
        candidates[0]?.focus();
        return;
      }
      const rect = focused.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      let destination: HTMLElement | undefined;
      let best = Infinity;
      for (const element of candidates) {
        if (element === focused) continue;
        const next = element.getBoundingClientRect();
        const dx = next.x + next.width / 2 - x;
        const dy = next.y + next.height / 2 - y;
        const along = dx * direction[0] + dy * direction[1];
        if (along <= 0) continue;
        const across = Math.abs(dx * direction[1] + dy * direction[0]);
        const score = along + 3 * across;
        if (score < best) { best = score; destination = element; }
      }
      if (destination) { event.preventDefault(); destination.focus(); }
    };
    window.addEventListener('keydown', onDirection);
    return () => window.removeEventListener('keydown', onDirection);
  }, [isTvMode, playerOpen]);

  return (
    <div
      className={`h-screen w-screen flex ${fixedDesktop ? 'flex-row' : fixedMobile ? 'flex-col' : 'flex-col md:flex-row'} bg-[#07080d] text-slate-100 overflow-hidden ${
        isTvMode ? 'tv-mode' : ''
      }`}
    >
      {/* Desktop / Android TV Sidebar */}
      <aside className={`${fixedDesktop ? 'flex' : fixedMobile ? 'hidden' : 'hidden md:flex'} w-52 lg:w-64 shrink-0 flex-col bg-[#0b0d15] border-e border-white/10 p-3.5 gap-4`}>
        <div className="flex items-center gap-3 px-2 py-1">
          <img
            src="./logo.png"
            alt="Basha IPTV"
            className="w-11 h-11 rounded-2xl object-cover shadow-lg shadow-violet-600/35 border border-white/10"
          />
          <div>
            <div className="text-base font-black tracking-tight text-white">Basha IPTV</div>
            <div className="text-[10px] font-semibold text-amber-300">PRO 4K STREAMING</div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-bold text-slate-400 uppercase">الحساب / القائمة النشطة</span>
            <button
              onClick={() => setAddPlaylistModalOpen(true)}
              className="text-[11px] text-violet-400 hover:text-violet-300 font-bold flex items-center gap-0.5"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة
            </button>
          </div>
          <select
            value={activePlaylistId || ''}
            onChange={(e) => setActivePlaylist(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-violet-500"
          >
            {playlists.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#0b0d15]">
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-bold transition ${
                  active
                    ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-lg shadow-violet-600/25'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{navLabel(item)}</span>
              </button>
            );
          })}
        </nav>

        <button
          onClick={() => setCastModalOpen(true)}
          className="w-full py-2.5 px-3.5 rounded-xl bg-white/5 hover:bg-violet-600/20 border border-white/10 hover:border-violet-500/40 text-xs font-bold text-violet-200 flex items-center justify-center gap-2 transition"
        >
          <Cast className="w-4 h-4 text-violet-400" />
          إرسال للتليفزيون (Cast)
        </button>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Bar */}
        <header className="h-14 shrink-0 border-b border-white/10 bg-[#0b0d15]/80 backdrop-blur-md px-3 sm:px-5 flex items-center justify-between gap-2.5">
          <div className={`${mobileOnly} ${fixedDesktop ? '' : 'flex'} items-center gap-2 shrink-0`}>
            <img
              src="./logo.png"
              alt="Basha IPTV"
              className="w-8 h-8 rounded-xl object-cover border border-white/10"
            />
            <span className="font-black text-sm text-white">Basha</span>
          </div>

          <div className="flex-1 max-w-md relative">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 right-3 pointer-events-none" />
            <input
              type="text"
              aria-label={settings.language === 'en' ? 'Search the current library' : 'البحث في المكتبة الحالية'}
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="ابحث عن قناة، فيلم، أو مسلسل..."
              className="w-full px-9 py-1.5 sm:py-2 rounded-xl bg-white/5 border border-white/10 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500 transition"
            />
            {globalSearch && (
              <button type="button" aria-label={settings.language === 'en' ? 'Clear search' : 'مسح البحث من الشريط'}
                onClick={() => setGlobalSearch('')}
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-300 hover:bg-white/10">
                <X className="size-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => setQrModalOpen(true)}
              title="نقل اشتراك بـ QR Code"
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <QrCode className="w-4 h-4 text-violet-300" />
              <span className="hidden lg:inline">QR</span>
            </button>

            <button
              onClick={() => setCastModalOpen(true)}
              title="إرسال للتليفزيون (Cast)"
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/30 text-violet-200 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Cast className="w-4 h-4" />
              <span className="hidden sm:inline">Cast</span>
            </button>

            <button
              onClick={() => setAddPlaylistModalOpen(true)}
              title="إضافة اشتراك"
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">اشتراك جديد</span>
            </button>

            {/* Always-accessible Desktop Window Controls (even in Fullscreen!) */}
            {isElectron && (
              <div className="flex items-center gap-1 ps-2 ms-1 border-s border-white/10">
                <button
                  onClick={() => void window.bashaDesktop?.minimizeWindow?.()}
                  title="تصغير النافذة"
                  className="p-2 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white transition"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void window.bashaDesktop?.toggleFullscreen?.()}
                  title="تبديل ملء الشاشة (F11)"
                  className="p-2 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white transition"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void window.bashaDesktop?.closeWindow?.()}
                  title="إغلاق البرنامج"
                  className="p-2 rounded-lg hover:bg-rose-600 text-slate-300 hover:text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Mobile Quick User / Subscription Switcher Bar */}
        <div className={`${mobileOnly} ${fixedDesktop ? '' : 'flex'} shrink-0 bg-[#0b0d15] border-b border-white/10 px-3 py-2 items-center gap-2`}>
          <UserCheck className="w-4 h-4 text-violet-400 shrink-0" />
          <select
            value={activePlaylistId || ''}
            onChange={(e) => setActivePlaylist(e.target.value)}
            aria-label="اختيار الاشتراك النشط"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/15 text-xs font-bold text-white focus:outline-none focus:border-violet-500"
          >
            {playlists.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#0b0d15]">
                {p.name} ({p.channelCount + p.movieCount + p.seriesCount})
              </option>
            ))}
          </select>
          <button
            onClick={() => setActiveTab('playlists')}
            className="shrink-0 px-2.5 py-1.5 rounded-xl bg-violet-600/25 border border-violet-500/40 text-[11px] font-bold text-violet-200"
          >
            الحسابات
          </button>
        </div>

        {/* Active View */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'home' && <HomeDashboardView />}
          {activeTab === 'live' && <LiveTvView />}
          {activeTab === 'favorites' && <LiveTvView favoritesOnly />}
          {activeTab === 'movies' && <VodGridView kind="movie" />}
          {activeTab === 'series' && <VodGridView kind="series" />}
          {activeTab === 'multiview' && <MultiViewScreen />}
          {activeTab === 'epg' && <EpgGuideView />}
          {activeTab === 'playlists' && <PlaylistsView />}
          {activeTab === 'settings' && <SettingsView />}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav className={`${mobileOnly} ${fixedDesktop ? '' : 'grid'} h-16 shrink-0 bg-[#0b0d15] border-t border-white/10 grid-cols-5 px-1`}>
          {MOBILE_NAV_TABS.map((tabId) => {
            const item = NAV_ITEMS.find((n) => n.id === tabId)!;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 text-[10px] font-bold ${
                  active ? 'text-violet-400' : 'text-slate-400'
                }`}
              >
                {item.icon}
                <span className="truncate">{navLabel(item)}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* EPG Match / Program Reminder Banner */}
      {dueReminder && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md rounded-2xl bg-[#121426]/95 border border-amber-500/50 p-3.5 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-amber-300">تذكير برنامج / مباراة الآن!</div>
              <div className="text-xs font-bold text-white truncate">{dueReminder.programTitle}</div>
              <div className="text-[10px] text-slate-300 truncate">{dueReminder.channelName}</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                playChannel(
                  {
                    id: dueReminder.channelId,
                    playlistId: activePlaylistId || 'reminder',
                    kind: 'live',
                    name: dueReminder.channelName,
                    normalizedName: dueReminder.channelName.toLowerCase(),
                    group: 'Reminders',
                    logo: dueReminder.channelLogo,
                    url: dueReminder.channelUrl,
                  },
                  true
                );
                setDueReminder(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold"
            >
              فتح القناة
            </button>
            <button
              onClick={() => setDueReminder(null)}
              className="p-1.5 rounded-xl hover:bg-white/10 text-slate-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Fullscreen Pro Video Player Modal */}
      {playerOpen && activeChannel && (
        <div className="fixed inset-0 z-40 bg-black">
          <VideoPlayer
            channel={activeChannel}
            onClose={closePlayer}
            channelList={playbackQueue.length > 1 ? playbackQueue : zapperList}
            onSelectChannel={(ch) => playChannel(ch, true, playbackQueue.length > 1 ? playbackQueue : zapperList)}
            onVideoRef={setActiveVideoEl}
            castPreview={googleCast?.channelId === activeChannel.id && googleCast.phase !== 'IDLE'}
          />
        </div>
      )}

      {/* Modals */}
      {googleCast && (
        <aside aria-label="التحكم في التلفزيون" className="fixed bottom-24 left-1/2 z-[45] max-w-[calc(100%-1rem)] w-max -translate-x-1/2 rounded-2xl border border-white/15 bg-slate-950/95 px-3 py-2 text-white shadow-lg sm:bottom-28">
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
            <span className="flex items-center gap-1 font-semibold">
              <Cast className="size-4 text-violet-400" /> {googleCast.device}
            </span>
            {googleCast.phase === 'BUFFERING' && <span role="status" className="text-slate-300">جاري التحميل على التلفزيون</span>}
            <button className="rounded-lg bg-white/10 px-2 py-1.5" disabled={controllingCast || googleCast.phase === 'BUFFERING'}
              onClick={() => void controlGoogleCast(googleCast.phase === 'PAUSED' ? 'play' : 'pause')}>
              {googleCast.phase === 'PAUSED' ? 'تشغيل التلفزيون' : 'إيقاف مؤقت للتلفزيون'}
            </button>
            {googleCast.canSeek && (
              <>
                <button className="rounded-lg bg-white/10 px-2 py-1.5" disabled={controllingCast}
                  onClick={() => void controlGoogleCast('back')}>رجوع ١٠ ث</button>
                <button className="rounded-lg bg-white/10 px-2 py-1.5" disabled={controllingCast}
                  onClick={() => void controlGoogleCast('forward')}>تقديم ١٠ ث</button>
              </>
            )}
            <button className="rounded-lg bg-rose-600/25 px-2 py-1.5" disabled={controllingCast}
              onClick={() => void controlGoogleCast('stop')}>إيقاف الكاست</button>
          </div>
        </aside>
      )}

      <CastModal activeVideoEl={activeVideoEl} onGoogleCast={setGoogleCast} />
      <AddPlaylistModal />
      <ParentalPinModal />
      <QrTransferModal />

      {toastMessage && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-2xl bg-violet-600 text-white text-xs sm:text-sm font-bold shadow-2xl shadow-violet-600/40">
          {toastMessage}
        </div>
      )}
    </div>
  );
}
