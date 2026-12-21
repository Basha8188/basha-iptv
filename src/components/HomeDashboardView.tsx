import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Heart,
  Clock,
  Tv,
  Film,
  Clapperboard,
  Bell,
  Sparkles,
  User,
  Baby,
  ChevronLeft,
  Trash2,
} from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { ChannelItem } from '../types/iptv';

const KIDS_PATTERN = /kids|cartoon|anime|disney|nick|spacetoon|mbc\s*3|طفل|أطفال|اطفال|كرتون|أنمي|انمي|عائلي/i;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export const HomeDashboardView: React.FC = () => {
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const playlists = useAppStore((s) => s.playlists);
  const history = useAppStore((s) => s.history);
  const favoriteIds = useAppStore((s) => s.favoriteIds);
  const reminders = useAppStore((s) => s.reminders);
  const removeReminder = useAppStore((s) => s.removeReminder);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const playChannel = useAppStore((s) => s.playChannel);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const [favorites, setFavorites] = useState<ChannelItem[]>([]);
  const [featuredLive, setFeaturedLive] = useState<ChannelItem[]>([]);
  const [featuredMovies, setFeaturedMovies] = useState<ChannelItem[]>([]);

  const isKids = settings.profileMode === 'kids';

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const favIdList = Array.from(favoriteIds).slice(0, 16);
      const favItems = favIdList.length
        ? ((await db.channels.bulkGet(favIdList)).filter(Boolean) as ChannelItem[])
        : [];

      let liveItems: ChannelItem[] = [];
      let movieItems: ChannelItem[] = [];
      if (activePlaylistId) {
        liveItems = await db.channels
          .where('[playlistId+kind]')
          .equals([activePlaylistId, 'live'])
          .limit(isKids ? 250 : 24)
          .toArray();
        movieItems = await db.channels
          .where('[playlistId+kind]')
          .equals([activePlaylistId, 'movie'])
          .limit(isKids ? 250 : 18)
          .toArray();
      }

      if (isKids) {
        const filterKids = (arr: ChannelItem[]) =>
          arr.filter((c) => !c.isAdult && (KIDS_PATTERN.test(c.name) || KIDS_PATTERN.test(c.group)));
        const kLive = filterKids(liveItems);
        const kMovies = filterKids(movieItems);
        liveItems = (kLive.length > 0 ? kLive : liveItems.filter((c) => !c.isAdult)).slice(0, 16);
        movieItems = (kMovies.length > 0 ? kMovies : movieItems.filter((c) => !c.isAdult)).slice(0, 12);
      }

      if (!cancelled) {
        setFavorites(isKids ? favItems.filter((c) => !c.isAdult) : favItems);
        setFeaturedLive(liveItems.slice(0, 16));
        setFeaturedMovies(movieItems.slice(0, 12));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, favoriteIds, playlists, isKids]);

  const continueWatching = useMemo(
    () =>
      history
        .filter((h) => h.kind !== 'live' && h.position > 5 && (!h.duration || h.position / h.duration < 0.96))
        .slice(0, 10),
    [history]
  );

  const recentLive = useMemo(
    () => history.filter((h) => h.kind === 'live').slice(0, 10),
    [history]
  );

  const upcomingReminders = useMemo(
    () => reminders.filter((r) => r.start > Date.now() - 10 * 60_000).slice(0, 5),
    [reminders]
  );

  const heroItem = continueWatching[0] || recentLive[0] || featuredLive[0] || featuredMovies[0] || null;

  const playFromHistory = (h: (typeof history)[number]) => {
    const ch: ChannelItem = {
      id: h.channelId,
      playlistId: h.playlistId,
      kind: h.kind,
      name: h.name,
      normalizedName: h.name.toLowerCase(),
      group: h.group,
      logo: h.logo,
      url: h.url,
    };
    playChannel(ch, true);
  };

  const toggleProfile = (mode: 'main' | 'kids') => {
    updateSettings({ profileMode: mode });
    showToast(mode === 'kids' ? 'تم التبديل لبروفايل الأطفال والعائلة 👶' : 'تم التبديل للبروفايل الرئيسي 👤');
  };

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5 space-y-6">
      {/* Top Profile & Quick Jump Bar */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-violet-400" />
          <h1 className="text-lg sm:text-xl font-black text-white">
            {isKids ? 'عالم الأطفال والعائلة' : 'الرئيسية — Basha IPTV'}
          </h1>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-white/5 border border-white/10">
          <button
            onClick={() => toggleProfile('main')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
              !isKids ? 'bg-violet-600 text-white shadow' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            الرئيسي
          </button>
          <button
            onClick={() => toggleProfile('kids')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
              isKids ? 'bg-emerald-600 text-white shadow' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Baby className="w-3.5 h-3.5" />
            الأطفال والعائلة
          </button>
        </div>
      </div>

      {/* Hero Spotlight Banner */}
      {heroItem && (
        <div className="relative rounded-3xl overflow-hidden border border-white/10 bg-gradient-to-br from-violet-950/70 via-[#121426] to-[#07080d] p-5 sm:p-7 shadow-2xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 max-w-xl">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-600/30 border border-violet-500/40 text-[11px] font-bold text-violet-200">
                {'position' in heroItem && heroItem.position > 5 ? 'أكمل من حيث توقفت' : 'جاهز للمشاهدة الآن'}
              </span>
              <h2 className="text-xl sm:text-2xl font-black text-white leading-tight">
                {heroItem.name}
              </h2>
              <p className="text-xs text-slate-300">
                {heroItem.group}
                {'position' in heroItem && heroItem.position > 5 && heroItem.duration > 0
                  ? ` • ${formatTime(heroItem.position)} / ${formatTime(heroItem.duration)}`
                  : ''}
              </p>
              <div className="flex items-center gap-2.5 pt-2 flex-wrap">
                <button
                  onClick={() =>
                    'channelId' in heroItem
                      ? playFromHistory(heroItem)
                      : playChannel(heroItem, true, featuredLive)
                  }
                  className="px-5 py-2.5 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-lg shadow-violet-600/30 transition"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {'position' in heroItem && heroItem.position > 5 ? 'متابعة المشاهدة' : 'تشغيل الآن'}
                </button>
                <button
                  onClick={() => setActiveTab('live')}
                  className="px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <Tv className="w-4 h-4 text-violet-300" />
                  كل القنوات
                </button>
              </div>
            </div>

            {heroItem.logo && (
              <img
                src={heroItem.logo}
                alt={heroItem.name}
                className="w-24 h-24 sm:w-32 sm:h-32 rounded-2xl object-cover border border-white/15 shadow-2xl shrink-0 bg-black/40"
              />
            )}
          </div>
        </div>
      )}

      {/* Upcoming EPG Reminders */}
      {upcomingReminders.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-400" />
              تذكيرات المباريات والبرامج القادمة
            </h2>
            <button
              onClick={() => setActiveTab('epg')}
              className="text-xs text-violet-300 hover:text-violet-200 font-bold flex items-center gap-0.5"
            >
              دليل القنوات
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {upcomingReminders.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl glass-panel p-3 flex items-center justify-between gap-2 border border-amber-500/25"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{r.programTitle}</div>
                  <div className="text-[11px] text-amber-300 truncate">
                    {r.channelName} • {new Date(r.start).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
                <button
                  onClick={() => removeReminder(r.id)}
                  className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 shrink-0"
                  title="إلغاء التذكير"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Continue Watching (Movies & Series) */}
      {continueWatching.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-violet-400" />
            أكمل المشاهدة
          </h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {continueWatching.map((h) => {
              const pct = h.duration > 0 ? Math.min(100, Math.round((h.position / h.duration) * 100)) : 20;
              return (
                <button
                  key={h.channelId}
                  onClick={() => playFromHistory(h)}
                  className="w-48 shrink-0 rounded-2xl glass-panel p-3 text-start hover:border-violet-500/50 transition space-y-2 group"
                >
                  <div className="relative h-24 rounded-xl bg-black/50 overflow-hidden flex items-center justify-center">
                    {h.logo ? (
                      <img src={h.logo} alt={h.name} className="w-full h-full object-cover" />
                    ) : (
                      <Film className="w-7 h-7 text-violet-400/60" />
                    )}
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                      <Play className="w-8 h-8 text-white fill-current" />
                    </div>
                  </div>
                  <div className="text-xs font-bold text-white truncate">{h.name}</div>
                  <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div className="h-full bg-violet-500" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {formatTime(h.position)} {h.duration > 0 ? `/ ${formatTime(h.duration)}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Favorites Strip */}
      {favorites.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400 fill-current" />
              المفضلة السريعة
            </h2>
            <button
              onClick={() => setActiveTab('favorites')}
              className="text-xs text-violet-300 hover:text-violet-200 font-bold flex items-center gap-0.5"
            >
              عرض الكل
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-2">
            {favorites.map((ch) => (
              <button
                key={ch.id}
                onClick={() => playChannel(ch, true, favorites)}
                className="w-40 shrink-0 rounded-2xl glass-panel p-2.5 text-start hover:border-violet-500/50 transition flex items-center gap-2.5"
              >
                {ch.logo ? (
                  <img src={ch.logo} alt={ch.name} className="w-9 h-9 rounded-xl object-cover bg-black/40 shrink-0" />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-violet-600/20 text-violet-300 flex items-center justify-center text-xs font-bold shrink-0">
                    TV
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{ch.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{ch.group}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Quick Live TV Channels */}
      {featuredLive.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Tv className="w-4 h-4 text-cyan-400" />
              {isKids ? 'قنوات الأطفال المباشرة' : 'القنوات المباشرة'}
            </h2>
            <button
              onClick={() => setActiveTab('live')}
              className="text-xs text-violet-300 hover:text-violet-200 font-bold flex items-center gap-0.5"
            >
              كل القنوات
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {featuredLive.slice(0, 8).map((ch) => (
              <button
                key={ch.id}
                onClick={() => playChannel(ch, true, featuredLive)}
                className="rounded-2xl glass-panel p-3 text-start hover:border-violet-500/50 transition flex items-center gap-2.5"
              >
                {ch.logo ? (
                  <img src={ch.logo} alt={ch.name} className="w-10 h-10 rounded-xl object-cover bg-black/40 shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-cyan-600/20 text-cyan-300 flex items-center justify-center text-xs font-bold shrink-0">
                    LIVE
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{ch.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">{ch.group}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Quick Movies Preview */}
      {featuredMovies.length > 0 && (
        <section className="space-y-2.5 pb-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Clapperboard className="w-4 h-4 text-amber-400" />
              {isKids ? 'أفلام عائلية وكرتون' : 'أحدث الأفلام'}
            </h2>
            <button
              onClick={() => setActiveTab('movies')}
              className="text-xs text-violet-300 hover:text-violet-200 font-bold flex items-center gap-0.5"
            >
              المكتبة الكاملة
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {featuredMovies.map((m) => (
              <button
                key={m.id}
                onClick={() => playChannel(m, true, featuredMovies)}
                className="w-32 shrink-0 rounded-2xl glass-panel p-2 text-start hover:border-violet-500/50 transition space-y-1.5"
              >
                <div className="h-40 rounded-xl bg-black/40 overflow-hidden flex items-center justify-center">
                  {m.logo ? (
                    <img src={m.logo} alt={m.name} className="w-full h-full object-cover" />
                  ) : (
                    <Film className="w-7 h-7 text-slate-500" />
                  )}
                </div>
                <div className="text-[11px] font-bold text-white truncate">{m.name}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
