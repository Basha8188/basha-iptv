import React, { useEffect, useState } from 'react';
import { LayoutGrid, Columns2, Plus, Volume2, Maximize2, X } from 'lucide-react';
import { db } from '../db/database';
import { useAppStore } from '../store/useAppStore';
import type { ChannelItem } from '../types/iptv';
import { VideoPlayer } from './VideoPlayer';

export const MultiViewScreen: React.FC = () => {
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const multiViewChannels = useAppStore((s) => s.multiViewChannels);
  const multiViewLayout = useAppStore((s) => s.multiViewLayout);
  const activeAudioIndex = useAppStore((s) => s.multiViewActiveAudioIndex);
  const setMultiViewSlot = useAppStore((s) => s.setMultiViewSlot);
  const setMultiViewLayout = useAppStore((s) => s.setMultiViewLayout);
  const setMultiViewActiveAudio = useAppStore((s) => s.setMultiViewActiveAudio);
  const playChannel = useAppStore((s) => s.playChannel);

  const [pickingSlot, setPickingSlot] = useState<number | null>(null);
  const [liveChannels, setLiveChannels] = useState<ChannelItem[]>([]);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!activePlaylistId) return;
    db.channels
      .where('[playlistId+kind]')
      .equals([activePlaylistId, 'live'])
      .limit(300)
      .toArray()
      .then(setLiveChannels);
  }, [activePlaylistId]);

  const slotCount = multiViewLayout === '2x1' ? 2 : multiViewLayout === '1+2' ? 3 : 4;

  const filteredChannels = liveChannels.filter((c) =>
    c.name.toLowerCase().includes(filter.toLowerCase())
  );

  return (
    <div className="h-full flex flex-col gap-3 p-3 sm:p-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
            <LayoutGrid className="w-5 h-5 text-violet-400" />
            المشاهدة المتعددة (Multi-View)
          </h1>
          <p className="text-xs text-slate-400">
            شغّل لحد 4 قنوات في نفس الوقت — اضغط على أي شاشة لتفعيل صوتها فورًا
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-white/5 p-1 rounded-xl border border-white/10">
          <button
            onClick={() => setMultiViewLayout('2x1')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              multiViewLayout === '2x1'
                ? 'bg-violet-600 text-white'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            شاشتين
          </button>
          <button
            onClick={() => setMultiViewLayout('1+2')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              multiViewLayout === '1+2'
                ? 'bg-violet-600 text-white'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            1 + 2
          </button>
          <button
            onClick={() => setMultiViewLayout('2x2')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
              multiViewLayout === '2x2'
                ? 'bg-violet-600 text-white'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />4 شاشات
          </button>
        </div>
      </div>

      {/* Grid */}
      <div
        className={`flex-1 min-h-0 grid gap-3 ${
          multiViewLayout === '2x1'
            ? 'grid-cols-1 md:grid-cols-2'
            : multiViewLayout === '1+2'
              ? 'grid-cols-1 md:grid-cols-3 md:grid-rows-2'
              : 'grid-cols-1 sm:grid-cols-2 grid-rows-2'
        }`}
      >
        {Array.from({ length: slotCount }).map((_, idx) => {
          const ch = multiViewChannels[idx];
          const isAudioActive = activeAudioIndex === idx;
          const spanClass =
            multiViewLayout === '1+2' && idx === 0 ? 'md:col-span-2 md:row-span-2' : '';

          return (
            <div
              key={idx}
              onClick={() => setMultiViewActiveAudio(idx)}
              className={`relative rounded-2xl overflow-hidden bg-slate-950 border-2 transition cursor-pointer ${spanClass} ${
                isAudioActive
                  ? 'border-violet-500 shadow-lg shadow-violet-600/25'
                  : 'border-white/10 hover:border-white/25'
              }`}
            >
              {ch ? (
                <>
                  <VideoPlayer
                    channel={ch}
                    compact
                    mutedOverride={!isAudioActive}
                    onExpand={() => setMultiViewActiveAudio(idx)}
                  />
                  <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 z-10">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setMultiViewActiveAudio(idx);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 backdrop-blur-md ${
                        isAudioActive
                          ? 'bg-violet-600 text-white'
                          : 'bg-black/70 text-slate-300 hover:bg-black/90'
                      }`}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      {isAudioActive ? 'الصوت هنا' : 'تفعيل الصوت'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          playChannel(ch, true);
                        }}
                        title="تكبير ملء الشاشة"
                        className="p-1.5 rounded-lg bg-black/70 hover:bg-violet-600 text-white"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setPickingSlot(idx);
                        }}
                        title="تغيير القناة"
                        className="px-2 py-1 rounded-lg bg-black/70 hover:bg-white/20 text-white text-xs"
                      >
                        تغيير
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setMultiViewSlot(idx, null);
                        }}
                        title="إزالة"
                        className="p-1.5 rounded-lg bg-black/70 hover:bg-rose-600 text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickingSlot(idx);
                  }}
                  className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-white hover:bg-white/5 transition"
                >
                  <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center">
                    <Plus className="w-6 h-6 text-violet-400" />
                  </div>
                  <span className="text-sm font-semibold">إضافة قناة في الشاشة {idx + 1}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Channel Picker Modal */}
      {pickingSlot !== null && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl glass-panel p-4 space-y-3 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-white">اختر قناة للشاشة {pickingSlot + 1}</h3>
              <button
                onClick={() => setPickingSlot(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="ابحث عن قناة..."
              className="w-full px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
            <div className="flex-1 overflow-y-auto space-y-1">
              {filteredChannels.map((ch) => (
                <button
                  key={ch.id}
                  onClick={() => {
                    setMultiViewSlot(pickingSlot, ch);
                    setPickingSlot(null);
                  }}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-violet-600/25 text-start transition"
                >
                  {ch.logo ? (
                    <img
                      src={ch.logo}
                      alt=""
                      className="w-8 h-8 rounded-lg object-cover bg-white/10"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-lg bg-violet-500/20 text-violet-300 flex items-center justify-center text-xs font-bold">
                      TV
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white truncate">{ch.name}</div>
                    <div className="text-[11px] text-slate-400 truncate">{ch.group}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
