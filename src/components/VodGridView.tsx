import React, { useEffect, useMemo, useState } from 'react';
import {
  Film,
  Clapperboard,
  Play,
  Star,
  Heart,
  X,
  Loader2,
  Clock,
} from 'lucide-react';
import { db, normalizeSearchText } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import { fetchXtreamSeriesEpisodes } from '../services/xtreamClient';
import type { ChannelItem, SeriesEpisode } from '../types/iptv';

interface VodGridViewProps {
  kind: 'movie' | 'series';
}

export const VodGridView: React.FC<VodGridViewProps> = ({ kind }) => {
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const playlists = useAppStore((s) => s.playlists);
  const settings = useAppStore((s) => s.settings);
  const globalSearch = useAppStore((s) => s.globalSearch);
  const favoriteIds = useAppStore((s) => s.favoriteIds);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const playChannel = useAppStore((s) => s.playChannel);
  const history = useAppStore((s) => s.history);

  const [items, setItems] = useState<ChannelItem[]>([]);
  const [selectedGroup, setSelectedGroup] = useState('ALL');
  const [selectedItem, setSelectedItem] = useState<ChannelItem | null>(null);
  const [episodes, setEpisodes] = useState<SeriesEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  useEffect(() => {
    if (!activePlaylistId) return;
    db.channels
      .where('[playlistId+kind]')
      .equals([activePlaylistId, kind])
      .toArray()
      .then((res) => {
        setItems(res);
        setSelectedGroup('ALL');
      });
  }, [activePlaylistId, kind]);

  const groups = useMemo(() => {
    const s = new Set<string>();
    for (const i of items) s.add(i.group);
    return Array.from(s);
  }, [items]);

  const normalizedQuery = useMemo(() => normalizeSearchText(globalSearch), [globalSearch]);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (selectedGroup !== 'ALL' && item.group !== selectedGroup) return false;
      if (normalizedQuery && !item.normalizedName.includes(normalizedQuery)) return false;
      return true;
    });
  }, [items, selectedGroup, normalizedQuery]);

  const continueWatching = useMemo(
    () => history.filter((h) => h.kind === kind && h.position > 5).slice(0, 6),
    [history, kind]
  );

  const openDetails = async (item: ChannelItem) => {
    setSelectedItem(item);
    setEpisodes([]);
    if (item.kind !== 'series') return;

    const playlist = playlists.find((p) => p.id === item.playlistId);
    if (
      playlist?.type === 'xtream' &&
      playlist.url &&
      playlist.username &&
      playlist.password &&
      item.streamId
    ) {
      setLoadingEpisodes(true);
      try {
        const eps = await fetchXtreamSeriesEpisodes({
          serverUrl: playlist.url,
          username: playlist.username,
          password: playlist.password,
          seriesId: item.streamId,
          useProxy: settings.useProxy,
          userAgent: settings.customUserAgent,
        });
        setEpisodes(eps);
      } catch {
        setEpisodes([]);
      } finally {
        setLoadingEpisodes(false);
      }
    } else if (item.url) {
      setEpisodes([
        {
          id: `${item.id}_ep1`,
          season: 1,
          episodeNum: 1,
          title: `${item.name} — الحلقة 1`,
          url: item.url,
          plot: item.plot,
        },
      ]);
    }
  };

  const featured = filtered[0];

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5 space-y-6">
      {/* Featured Cinema Hero Banner */}
      {featured && !normalizedQuery && (
        <div className="relative rounded-3xl overflow-hidden min-h-[220px] sm:min-h-[270px] border border-white/10 flex items-end p-5 sm:p-7">
          <img
            src={featured.backdrop || featured.logo}
            alt={featured.name}
            className="absolute inset-0 w-full h-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#07080d] via-[#07080d]/60 to-transparent" />
          <div className="relative z-10 max-w-2xl space-y-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="px-2.5 py-0.5 rounded-full bg-violet-600 text-white font-bold">
                {kind === 'movie' ? 'فيلم مميز' : 'مسلسل مميز'}
              </span>
              {featured.rating && (
                <span className="inline-flex items-center gap-1 text-amber-400 font-bold">
                  <Star className="w-3.5 h-3.5 fill-current" />
                  {featured.rating}
                </span>
              )}
              {featured.year && <span className="text-slate-300">{featured.year}</span>}
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-white">{featured.name}</h1>
            {featured.plot && (
              <p className="text-xs sm:text-sm text-slate-300 line-clamp-2">{featured.plot}</p>
            )}
            <div className="pt-1 flex items-center gap-2.5">
              <button
                onClick={() =>
                  kind === 'movie' && featured.url
                    ? playChannel(featured, true)
                    : void openDetails(featured)
                }
                className="px-5 py-2.5 rounded-xl bg-white text-slate-950 hover:bg-violet-200 font-extrabold text-xs sm:text-sm flex items-center gap-2 transition shadow-xl"
              >
                <Play className="w-4 h-4 fill-current" />
                تشغيل الآن
              </button>
              <button
                onClick={() => void openDetails(featured)}
                className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs sm:text-sm backdrop-blur-md transition"
              >
                التفاصيل
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Continue Watching Row */}
      {continueWatching.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-violet-400" />
            متابعة المشاهدة
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {continueWatching.map((h) => {
              const pct = h.duration > 0 ? Math.min(100, (h.position / h.duration) * 100) : 0;
              return (
                <button
                  key={h.channelId}
                  onClick={() =>
                    playChannel(
                      {
                        id: h.channelId,
                        playlistId: h.playlistId,
                        kind: h.kind,
                        name: h.name,
                        normalizedName: normalizeSearchText(h.name),
                        group: h.group,
                        logo: h.logo,
                        url: h.url,
                      },
                      true
                    )
                  }
                  className="group rounded-2xl overflow-hidden bg-white/5 border border-white/10 text-start hover:border-violet-500/60 transition"
                >
                  <div className="aspect-video bg-slate-900 relative overflow-hidden">
                    {h.logo && (
                      <img
                        src={h.logo}
                        alt={h.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    )}
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
                      <div className="h-full bg-violet-500" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="p-2 text-xs font-bold text-white truncate">{h.name}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Category Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          onClick={() => setSelectedGroup('ALL')}
          className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
            selectedGroup === 'ALL'
              ? 'bg-violet-600 text-white'
              : 'bg-white/5 hover:bg-white/10 text-slate-300'
          }`}
        >
          الكل ({items.length})
        </button>
        {groups.map((g) => (
          <button
            key={g}
            onClick={() => setSelectedGroup(g)}
            className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
              selectedGroup === g
                ? 'bg-violet-600 text-white'
                : 'bg-white/5 hover:bg-white/10 text-slate-300'
            }`}
          >
            {g}
          </button>
        ))}
      </div>

      {/* Poster Grid */}
      {filtered.length === 0 ? (
        <div className="h-48 flex flex-col items-center justify-center text-slate-400 gap-2">
          {kind === 'movie' ? (
            <Film className="w-10 h-10 opacity-40" />
          ) : (
            <Clapperboard className="w-10 h-10 opacity-40" />
          )}
          <p className="text-sm">لا يوجد محتوى في هذا القسم حاليًا</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
          {filtered.slice(0, 120).map((item) => {
            const isFav = favoriteIds.has(item.id);
            return (
              <div
                key={item.id}
                tabIndex={0}
                onClick={() => void openDetails(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void openDetails(item);
                }}
                className="group rounded-2xl overflow-hidden bg-white/[0.03] border border-white/10 hover:border-violet-500/60 cursor-pointer transition flex flex-col"
              >
                <div className="aspect-[2/3] bg-slate-900 relative overflow-hidden">
                  {item.logo ? (
                    <img
                      src={item.logo}
                      alt={item.name}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-600">
                      <Film className="w-10 h-10" />
                    </div>
                  )}

                  {item.rating && (
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-lg bg-black/75 backdrop-blur-md text-[11px] font-bold text-amber-400 flex items-center gap-1">
                      <Star className="w-3 h-3 fill-current" />
                      {item.rating}
                    </div>
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFavorite(item.id);
                    }}
                    className={`absolute top-2 right-2 p-1.5 rounded-lg backdrop-blur-md transition ${
                      isFav
                        ? 'bg-rose-500/80 text-white'
                        : 'bg-black/60 text-slate-200 opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                  </button>
                </div>

                <div className="p-2.5">
                  <div className="text-xs font-bold text-white truncate">{item.name}</div>
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">{item.group}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Details & Episodes Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-3xl glass-panel overflow-hidden shadow-2xl max-h-[85vh] flex flex-col">
            <div className="relative h-52 bg-slate-900 shrink-0">
              {(selectedItem.backdrop || selectedItem.logo) && (
                <img
                  src={selectedItem.backdrop || selectedItem.logo}
                  alt={selectedItem.name}
                  className="w-full h-full object-cover opacity-60"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d15] via-transparent to-black/40" />
              <button
                onClick={() => setSelectedItem(null)}
                className="absolute top-4 left-4 p-2 rounded-xl bg-black/60 hover:bg-white/20 text-white"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="absolute bottom-4 right-5 left-5">
                <h2 className="text-xl sm:text-2xl font-black text-white">{selectedItem.name}</h2>
                <div className="flex items-center gap-3 text-xs text-slate-300 mt-1">
                  <span>{selectedItem.group}</span>
                  {selectedItem.year && <span>• {selectedItem.year}</span>}
                  {selectedItem.rating && (
                    <span className="text-amber-400 font-bold">★ {selectedItem.rating}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {selectedItem.plot && (
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {selectedItem.plot}
                </p>
              )}

              {selectedItem.kind === 'movie' ? (
                <button
                  onClick={() => {
                    playChannel(selectedItem, true);
                    setSelectedItem(null);
                  }}
                  className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition"
                >
                  <Play className="w-5 h-5 fill-current" />
                  تشغيل الفيلم الآن
                </button>
              ) : (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-white">الحلقات</h3>
                  {loadingEpisodes ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                      جاري تحميل الحلقات...
                    </div>
                  ) : episodes.length === 0 ? (
                    <p className="text-xs text-slate-400">لا توجد حلقات متاحة لهذا المسلسل.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {episodes.map((ep) => (
                        <button
                          key={ep.id}
                          onClick={() => {
                            playChannel(
                              {
                                ...selectedItem,
                                id: `${selectedItem.id}_${ep.id}`,
                                name: `${selectedItem.name} — S${ep.season}E${ep.episodeNum}`,
                                url: ep.url,
                              },
                              true
                            );
                            setSelectedItem(null);
                          }}
                          className="w-full flex items-center justify-between gap-3 p-3 rounded-xl bg-white/5 hover:bg-violet-600/25 border border-white/10 text-start transition"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-white truncate">
                              S{ep.season} • E{ep.episodeNum} — {ep.title}
                            </div>
                            {ep.plot && (
                              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                                {ep.plot}
                              </div>
                            )}
                          </div>
                          <Play className="w-4 h-4 text-violet-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
