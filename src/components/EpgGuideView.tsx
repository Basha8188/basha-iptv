import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Play, RefreshCw, Loader2, Bell, BellRing, History } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { buildXtreamCatchupUrl } from '../services/xtreamClient';
import type { ChannelItem, EpgProgram } from '../types/iptv';

export const EpgGuideView: React.FC = () => {
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const playlists = useAppStore((s) => s.playlists);
  const epgPrograms = useAppStore((s) => s.epgPrograms);
  const loadEpgFromUrl = useAppStore((s) => s.loadEpgFromUrl);
  const showToast = useAppStore((s) => s.showToast);
  const playChannel = useAppStore((s) => s.playChannel);
  const reminders = useAppStore((s) => s.reminders);
  const toggleReminder = useAppStore((s) => s.toggleReminder);
  const reminderIds = useMemo(() => new Set(reminders.map((r) => r.id)), [reminders]);

  const activePlaylist = playlists.find((p) => p.id === activePlaylistId);
  const [epgUrlInput, setEpgUrlInput] = useState(activePlaylist?.epgUrl || '');
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [channelLimit, setChannelLimit] = useState(100);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => setChannelLimit(100), [activePlaylistId]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setEpgUrlInput(activePlaylist?.epgUrl || '');
  }, [activePlaylist?.epgUrl]);

  useEffect(() => {
    if (!activePlaylistId) { setChannels([]); return; }
    let current = true;
    void db.channels.where('[playlistId+kind]').equals([activePlaylistId, 'live'])
      .limit(channelLimit).toArray().then(items => { if (current) setChannels(items); });
    return () => { current = false; };
  }, [activePlaylistId, channelLimit, playlists]);

  const programsByChannel = useMemo(() => {
    const map = new Map<string, EpgProgram[]>();
    const scoped = epgPrograms.filter(program => program.playlistId === activePlaylistId);
    for (const p of scoped.length ? scoped : epgPrograms.filter(program => !program.playlistId)) {
      const list = map.get(p.channelId) || [];
      list.push(p);
      map.set(p.channelId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start - b.start);
    }
    return map;
  }, [activePlaylistId, epgPrograms]);

  const handleSyncEpg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlaylistId || !epgUrlInput.trim()) return;
    setLoading(true);
    try {
      await loadEpgFromUrl(epgUrlInput.trim(), activePlaylistId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تحميل دليل البرامج');
    } finally {
      setLoading(false);
    }
  };

  const fmtHour = (ms: number) =>
    new Date(ms).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="h-full flex flex-col gap-4 p-3 sm:p-5 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-violet-400" />
            دليل البرامج التلفزيوني (EPG)
          </h1>
          <p className="text-xs text-slate-400">
            تابع جدول البرامج الحالية والقادمة وحمّل أي رابط XMLTV
          </p>
        </div>

        <form onSubmit={handleSyncEpg} className="flex items-center gap-2 w-full sm:w-auto">
          <input
            type="url"
            dir="ltr"
            value={epgUrlInput}
            onChange={(e) => setEpgUrlInput(e.target.value)}
            placeholder="https://example.com/xmltv.xml"
            className="flex-1 sm:w-72 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-violet-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            تحديث EPG
          </button>
        </form>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
        {channels.length === channelLimit && (
          <button onClick={() => setChannelLimit(limit => limit + 100)} className="rounded-lg bg-white/10 px-3 py-2">عرض قنوات إضافية</button>
        )}
        {channels.map((ch) => {
          const progs = ch.tvgId ? programsByChannel.get(ch.tvgId) || [] : [];
          return (
            <div
              key={ch.id}
              className="rounded-2xl glass-panel p-3.5 flex flex-col md:flex-row md:items-center gap-3"
            >
              <button
                onClick={() => playChannel(ch, true)}
                className="md:w-56 shrink-0 flex items-center gap-3 text-start group"
              >
                {ch.logo ? (
                  <img
                    src={ch.logo}
                    alt={ch.name}
                    className="w-10 h-10 rounded-xl object-cover bg-white/10 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-violet-500/20 text-violet-300 flex items-center justify-center text-xs font-bold shrink-0">
                    TV
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-white group-hover:text-violet-300 truncate transition">
                    {ch.name}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{ch.group}</div>
                </div>
                <Play className="w-4 h-4 text-violet-400 shrink-0" />
              </button>

              <div className="flex-1 flex items-stretch gap-2 overflow-x-auto pb-1">
                {progs.length === 0 ? (
                  <div className="text-xs text-slate-500 py-2">
                    لا تتوفر بيانات EPG لهذه القناة حاليًا
                  </div>
                ) : (
                  progs.slice(0, 8).map((p) => {
                    const isLive = p.start <= now && p.end >= now;
                    const isPast = p.end < now;
                    const isUpcoming = p.start > now;
                    const canCatchup =
                      isPast &&
                      Boolean(ch.catchupDays && ch.catchupDays > 0) &&
                      Boolean(
                        activePlaylist?.type === 'xtream' &&
                          activePlaylist.url &&
                          activePlaylist.username &&
                          activePlaylist.password &&
                          ch.streamId
                      ) &&
                      now - p.start <= (ch.catchupDays || 0) * 86_400_000;
                    const remId = `${ch.id}_${p.start}`;
                    const hasReminder = reminderIds.has(remId);
                    const pct = isLive
                      ? Math.min(100, Math.max(0, ((now - p.start) / (p.end - p.start)) * 100))
                      : 0;
                    return (
                      <div
                        key={p.id}
                        className={`min-w-[230px] max-w-[270px] rounded-xl p-2.5 border space-y-1.5 ${
                          isLive
                            ? 'bg-violet-600/20 border-violet-500/50'
                            : 'bg-white/5 border-white/10'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[10px] text-slate-300 font-mono">
                          <span>
                            {fmtHour(p.start)} - {fmtHour(p.end)}
                          </span>
                          {isLive && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                              الآن
                            </span>
                          )}
                          {canCatchup && (
                            <button
                              onClick={() => {
                                if (!activePlaylist?.url || !activePlaylist.username || !activePlaylist.password || !ch.streamId) return;
                                const catchupUrl = buildXtreamCatchupUrl({
                                  serverUrl: activePlaylist.url,
                                  username: activePlaylist.username,
                                  password: activePlaylist.password,
                                  streamId: ch.streamId,
                                  startMs: p.start,
                                  endMs: p.end,
                                });
                                playChannel(
                                  {
                                    ...ch,
                                    id: `${ch.id}_catchup_${p.start}`,
                                    kind: 'movie',
                                    name: `[إعادة] ${p.title} — ${ch.name}`,
                                    url: catchupUrl,
                                  },
                                  true
                                );
                              }}
                              className="px-2 py-0.5 rounded bg-cyan-600/30 hover:bg-cyan-600/50 border border-cyan-500/40 text-cyan-200 font-sans font-bold flex items-center gap-1"
                              title="تشغيل إعادة البرنامج (Catch-Up)"
                            >
                              <History className="w-3 h-3" />
                              إعادة
                            </button>
                          )}
                          {isUpcoming && (
                            <button
                              onClick={() =>
                                toggleReminder({
                                  id: remId,
                                  channelId: ch.id,
                                  channelName: ch.name,
                                  channelUrl: ch.url,
                                  channelLogo: ch.logo,
                                  programTitle: p.title,
                                  start: p.start,
                                })
                              }
                              className={`px-2 py-0.5 rounded font-sans font-bold flex items-center gap-1 transition ${
                                hasReminder
                                  ? 'bg-amber-500/30 border border-amber-400/50 text-amber-200'
                                  : 'bg-white/10 hover:bg-white/20 text-slate-200'
                              }`}
                              title="تذكير قبل بداية البرنامج"
                            >
                              {hasReminder ? <BellRing className="w-3 h-3" /> : <Bell className="w-3 h-3" />}
                              {hasReminder ? 'مُفعّل' : 'تذكير'}
                            </button>
                          )}
                        </div>
                        <div className="text-xs font-bold text-white truncate">{p.title}</div>
                        {isLive && (
                          <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                            <div
                              className="h-full bg-violet-400"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
