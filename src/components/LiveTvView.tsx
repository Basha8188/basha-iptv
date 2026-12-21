import React, { useEffect, useMemo, useState } from 'react';
import {
  Tv,
  Heart,
  Play,
  LayoutGrid,
  Maximize2,
  Cast,
  Radio,
} from 'lucide-react';
import { db, normalizeSearchText } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { ChannelItem, EpgProgram } from '../types/iptv';
import { VideoPlayer } from './VideoPlayer';

interface LiveTvViewProps {
  favoritesOnly?: boolean;
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({ favoritesOnly = false }) => {
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const favoriteIds = useAppStore((s) => s.favoriteIds);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const epgPrograms = useAppStore((s) => s.epgPrograms);
  const playChannel = useAppStore((s) => s.playChannel);
  const setMultiViewSlot = useAppStore((s) => s.setMultiViewSlot);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setCastModalOpen = useAppStore((s) => s.setCastModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [previewChannel, setPreviewChannel] = useState<ChannelItem | null>(null);
  const playlists = useAppStore((s) => s.playlists);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const [displayLimit, setDisplayLimit] = useState(120);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (favoritesOnly) {
        const ids = Array.from(favoriteIds);
        const items = ids.length ? (await db.channels.bulkGet(ids)).filter(Boolean) : [];
        if (!cancelled) {
          const valid = items as ChannelItem[];
          setChannels(valid);
          setPreviewChannel(current => valid.find(channel => channel.id === current?.id) ?? null);
        }
        return;
      }

      if (!activePlaylistId) { setChannels([]); setPreviewChannel(null); return; }
      const items = await db.channels
        .where('[playlistId+kind]')
        .equals([activePlaylistId, 'live'])
        .toArray();
      if (!cancelled) {
        setChannels(items);
        setSelectedGroup('ALL');
        setDisplayLimit(120);
        setPreviewChannel(current => items.find(channel => channel.id === current?.id) ?? null);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, favoritesOnly, favoriteIds, playlists]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) {
      counts.set(c.group, (counts.get(c.group) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [channels]);

  const normalizedQuery = useMemo(() => normalizeSearchText(globalSearch), [globalSearch]);

  const filtered = useMemo(() => {
    return channels.filter((c) => {
      if (selectedGroup !== 'ALL' && c.group !== selectedGroup) return false;
      if (normalizedQuery && !c.normalizedName.includes(normalizedQuery)) return false;
      return true;
    });
  }, [channels, selectedGroup, normalizedQuery]);

  // Quick lookup for currently airing EPG program
  const nowEpgMap = useMemo(() => {
    const map = new Map<string, EpgProgram>();
    for (const p of epgPrograms) {
      if (p.start <= now && p.end >= now) {
        map.set(`${p.playlistId ?? ''}:${p.channelId}`, p);
      }
    }
    return map;
  }, [epgPrograms, now]);

  const previewProgram = previewChannel?.tvgId
    ? (nowEpgMap.get(`${previewChannel.playlistId}:${previewChannel.tvgId}`) ?? nowEpgMap.get(`:${previewChannel.tvgId}`))
    : undefined;

  return (
    <div className="h-full flex flex-col lg:flex-row gap-3 p-3 sm:p-4 min-h-0">
      {/* Categories Column */}
      <aside className="lg:w-56 shrink-0 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto pb-1 lg:pb-0">
        <button
          onClick={() => setSelectedGroup('ALL')}
          className={`shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold transition ${
            selectedGroup === 'ALL'
              ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/25'
              : 'bg-white/5 hover:bg-white/10 text-slate-300'
          }`}
        >
          <span>{favoritesOnly ? 'كل المفضلة' : 'كل القنوات'}</span>
          <span className="px-1.5 py-0.5 rounded-md bg-black/25 text-[10px]">
            {channels.length}
          </span>
        </button>

        {groups.map(([groupName, count]) => (
          <button
            key={groupName}
            onClick={() => {
              setSelectedGroup(groupName);
              setDisplayLimit(120);
            }}
            className={`shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition ${
              selectedGroup === groupName
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/25'
                : 'bg-white/5 hover:bg-white/10 text-slate-300'
            }`}
          >
            <span className="truncate max-w-[140px]">{groupName}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-black/25 text-[10px]">{count}</span>
          </button>
        ))}
      </aside>

      {/* Channel List */}
      <section className="flex-1 min-h-0 flex flex-col rounded-2xl glass-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-rose-500 animate-pulse" />
            <span className="text-sm font-bold text-white">
              {selectedGroup === 'ALL' ? 'القنوات المباشرة' : selectedGroup}
            </span>
          </div>
          <span className="text-xs text-slate-400">{filtered.length.toLocaleString()} قناة</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {filtered.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Tv className="w-10 h-10 opacity-40" />
              <p className="text-sm">لا توجد قنوات مطابقة للبحث</p>
            </div>
          ) : (
            <>
              {filtered.slice(0, displayLimit).map((ch) => {
                const isSelected = previewChannel?.id === ch.id;
                const isFav = favoriteIds.has(ch.id);
                const prog = ch.tvgId ? (nowEpgMap.get(`${ch.playlistId}:${ch.tvgId}`) ?? nowEpgMap.get(`:${ch.tvgId}`)) : undefined;
                const progressPct = prog
                  ? Math.min(
                      100,
                      Math.max(0, ((Date.now() - prog.start) / (prog.end - prog.start)) * 100)
                    )
                  : 0;

                return (
                  <div
                    key={ch.id}
                    tabIndex={0}
                    onClick={() => setPreviewChannel(ch)}
                    onDoubleClick={() => playChannel(ch, true, filtered)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') playChannel(ch, true, filtered);
                    }}
                    className={`group flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition border ${
                      isSelected
                        ? 'bg-violet-600/20 border-violet-500/60 shadow-md shadow-violet-600/10'
                        : 'bg-white/[0.02] hover:bg-white/[0.07] border-transparent'
                    }`}
                  >
                    <span className="text-[11px] font-mono text-slate-500 w-6 text-center shrink-0">
                      {ch.channelNumber ?? '•'}
                    </span>

                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt={ch.name}
                        loading="lazy"
                        className="w-10 h-10 rounded-xl object-cover bg-white/10 shrink-0"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-600/30 to-fuchsia-600/30 flex items-center justify-center text-violet-200 font-bold text-xs shrink-0">
                        TV
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-white truncate">{ch.name}</div>
                      {prog ? (
                        <div className="mt-0.5 space-y-1">
                          <div className="text-[11px] text-violet-300 truncate">{prog.title}</div>
                          <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-violet-500 rounded-full"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400 truncate">{ch.group}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          playChannel(ch, true, filtered);
                        }}
                        title="تشغيل ملء الشاشة"
                        className="p-2 rounded-lg bg-violet-600/80 hover:bg-violet-500 text-white transition"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setMultiViewSlot(0, ch);
                          setActiveTab('multiview');
                          showToast(`تمت إضافة "${ch.name}" لوضع Multi-View`);
                        }}
                        title="إرسال لـ Multi-View"
                        className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white transition hidden sm:inline-flex"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleFavorite(ch.id);
                        }}
                        title="المفضلة"
                        className={`p-2 rounded-lg transition ${
                          isFav
                            ? 'text-rose-400 bg-rose-500/15'
                            : 'text-slate-400 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })}

              {filtered.length > displayLimit && (
                <button
                  onClick={() => setDisplayLimit((d) => d + 120)}
                  className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-violet-300 transition"
                >
                  عرض المزيد ({filtered.length - displayLimit} قناة متبقية)
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {/* Inline Live Preview Panel (Desktop / Tablet / TV) */}
      <aside className="hidden xl:flex w-[440px] shrink-0 flex-col gap-3">
        <div className="aspect-video rounded-2xl overflow-hidden bg-black border border-white/10 shadow-2xl relative">
          {previewChannel ? (
            <VideoPlayer
              channel={previewChannel}
              compact
              onExpand={() => playChannel(previewChannel, true)}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-slate-500 text-sm">
              اختر قناة للمعاينة المباشرة
            </div>
          )}
        </div>

        {previewChannel && (
          <div className="rounded-2xl glass-panel p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-extrabold text-white text-base truncate">
                  {previewChannel.name}
                </h3>
                <p className="text-xs text-slate-400">{previewChannel.group}</p>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-rose-600 text-[10px] font-bold text-white">
                LIVE
              </span>
            </div>

            {previewProgram && (
              <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1">
                <div className="text-xs font-bold text-violet-300">يعرض الآن: {previewProgram.title}</div>
                {previewProgram.description && (
                  <p className="text-[11px] text-slate-400 line-clamp-2">
                    {previewProgram.description}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => playChannel(previewChannel, true)}
                className="py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Maximize2 className="w-4 h-4" />
                مشاهدة ملء الشاشة
              </button>
              <button
                onClick={() => {
                  playChannel(previewChannel, false);
                  setCastModalOpen(true);
                }}
                className="py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Cast className="w-4 h-4 text-violet-300" />
                إرسال للتليفزيون
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
