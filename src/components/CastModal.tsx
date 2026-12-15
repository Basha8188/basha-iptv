import React, { useEffect, useState } from 'react';
import {
  Cast,
  Tv,
  Wifi,
  Copy,
  Check,
  X,
  Smartphone,
  Radio,
  Search,
  Loader2,
  Square,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { CastPayload, DlnaDevice, GoogleCastStatus } from '../types/iptv';
import {
  castToChromecast,
  castToCompanionReceiver,
  castViaRemotePlayback,
  pingCompanionReceiver,
} from '../services/castService';

interface CastModalProps {
  activeVideoEl: HTMLVideoElement | null;
  onGoogleCast: (status: GoogleCastStatus) => void;
}

function discoverAndroidTvs(): Promise<DlnaDevice[]> {
  return new Promise((resolve) => {
    const bridge = window.BashaAndroid;
    if (!bridge?.discoverTvsAsync) {
      resolve([]);
      return;
    }
    const cbName = `__bashaDiscoverCb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const win = window as unknown as Record<string, unknown>;
    const timer = window.setTimeout(() => {
      delete win[cbName];
      resolve([]);
    }, 6500);

    win[cbName] = (devices: DlnaDevice[]) => {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve(Array.isArray(devices) ? devices : []);
    };

    try {
      bridge.discoverTvsAsync(cbName);
    } catch {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve([]);
    }
  });
}

function castAndroidDevice(
  type: 'cast' | 'dlna',
  targetIdOrControlUrl: string,
  payload: CastPayload,
  userAgent: string
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const bridge = window.BashaAndroid;
    if (!bridge?.castToDeviceAsync) {
      resolve({ ok: false, message: 'البث غير متاح حالياً' });
      return;
    }
    const cbName = `__bashaCastCb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const win = window as unknown as Record<string, unknown>;
    const timer = window.setTimeout(() => {
      delete win[cbName];
      resolve({ ok: false, message: 'انتهت مهلة الاتصال بالشاشة' });
    }, 34000);

    win[cbName] = (res: { ok?: boolean; message?: string }) => {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve({
        ok: Boolean(res?.ok),
        message: res?.message || (res?.ok ? 'تم البث بنجاح!' : 'تعذر الإرسال للشاشة'),
      });
    };

    try {
      bridge.castToDeviceAsync(type, targetIdOrControlUrl, payload.url, payload.title, payload.kind, userAgent, payload.position ?? 0, cbName);
    } catch (e) {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve({ ok: false, message: e instanceof Error ? e.message : 'خطأ غير متوقع' });
    }
  });
}

export const CastModal: React.FC<CastModalProps> = ({ activeVideoEl, onGoogleCast }) => {
  const open = useAppStore((s) => s.castModalOpen);
  const setOpen = useAppStore((s) => s.setCastModalOpen);
  const activeChannel = useAppStore((s) => s.activeChannel);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [targetAddr, setTargetAddr] = useState(
    settings.companionCastTarget || '192.168.1.10:45890'
  );
  const [receiverCode, setReceiverCode] = useState('');
  const [localCode, setLocalCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [scanningTvs, setScanningTvs] = useState(false);
  const [castingToId, setCastingToId] = useState<string | null>(null);
  const [dlnaSession, setDlnaSession] = useState<{ controlUrl: string; canSeek: boolean } | null>(null);
  const [dlnaDevices, setDlnaDevices] = useState<DlnaDevice[]>([]);
  const [localInfo, setLocalInfo] = useState<{
    ip: string;
    castPort: number;
    hostname: string;
  } | null>(null);

  const isElectron = Boolean(window.bashaDesktop?.isElectron);
  const isAndroidNative = Boolean(window.BashaAndroid?.discoverTvsAsync);
  const canDiscoverTvs = isElectron || isAndroidNative;

  const scanSmartTvs = async () => {
    if (!canDiscoverTvs) return;
    setScanningTvs(true);
    setStatusMsg(
      isAndroidNative
        ? 'جاري البحث عن الشاشات (Android TV / Google TV / Samsung / LG) على نفس الواي فاي...'
        : 'جاري البحث عن أجهزة Google Cast وDLNA على الشبكة...'
    );
    try {
      const found =
        isElectron && window.bashaDesktop?.discoverTvs
          ? await window.bashaDesktop.discoverTvs()
          : await discoverAndroidTvs();
      setDlnaDevices(found);
      if (found.length === 0) {
        setStatusMsg(
          isElectron
            ? 'ما وصلش رد من Google Cast أو DLNA. اتأكد إن استقبال الكاست مفعّل، وبعدها جرّب البحث تاني.'
            : 'ما وصلش رد من Google Cast أو DLNA. تأكد إن استقبال الكاست مفعّل على الشاشة.'
        );
      } else {
        setStatusMsg(`ظهر ${found.length} جهاز يدعم Google Cast أو DLNA.`);
      }
    } catch {
      setStatusMsg('تعذر مسح الشبكة حاليًا.');
    } finally {
      setScanningTvs(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    if (window.bashaDesktop?.getDeviceInfo) {
      window.bashaDesktop.getDeviceInfo().then((info) => {
        setLocalInfo({
          ip: info.ip,
          castPort: info.castPort,
          hostname: info.hostname,
        });
      });
    }
    if (canDiscoverTvs) {
      void scanSmartTvs();
    }
  }, [open]);

  if (!open) return null;

  const payload = activeChannel
    ? {
        title: activeChannel.name,
        url: activeChannel.url,
        logo: activeChannel.logo,
        kind: activeChannel.kind,
        position: activeChannel.kind === 'live' ? 0 : activeVideoEl?.currentTime ?? 0,
      }
    : null;

  const handleCastToDevice = async (dev: DlnaDevice) => {
    if (!activeChannel || !payload?.url) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للشاشة.');
      return;
    }
    setCastingToId(dev.id);
    setStatusMsg(`جاري إرسال "${payload.title}" إلى ${dev.name}...`);
    try {
      if (isElectron && dev.type === 'cast') {
        const cast = window.bashaDesktop?.castToGoogle;
        if (!cast) throw new Error('اتصال Google Cast غير متاح في هذه النسخة.');
        const status = await cast({
          ...payload, userAgent: settings.customUserAgent, deviceId: dev.id, channelId: activeChannel.id,
        });
        onGoogleCast(status);
        if (status.phase === 'PLAYING' || status.phase === 'PAUSED') {
          const state = useAppStore.getState();
          if (state.activeChannel?.id === activeChannel.id) {
            if (!state.playerOpen) state.playChannel(activeChannel, true);
            else if (activeVideoEl && status.phase === 'PLAYING') {
              activeVideoEl.muted = true;
              void activeVideoEl.play().catch(() => {});
            }
          }
          setOpen(false);
        }
      } else if (isElectron && window.bashaDesktop?.castToDlna) {
        const result = await window.bashaDesktop.castToDlna({ ...payload, controlUrl: dev.controlUrl, userAgent: settings.customUserAgent });
        setDlnaSession({ controlUrl: dev.controlUrl, canSeek: result.canSeek });
        activeVideoEl?.pause();
        const msg = `${dev.name} قبلت أمر التشغيل`;
        setStatusMsg(msg);
        showToast(msg);
      } else if (isAndroidNative) {
        const res = await castAndroidDevice(dev.type, dev.controlUrl, payload, settings.customUserAgent);
        setStatusMsg(res.message);
        if (res.ok) {
          activeVideoEl?.pause();
          showToast(res.message);
        }
      }
    } catch (err) {
      setStatusMsg(
        `تعذر الإرسال إلى ${dev.name}: ${err instanceof Error ? err.message : 'خطأ في الشاشة'}`
      );
    } finally {
      setCastingToId(null);
    }
  };

  const handleStopCast = () => {
    window.BashaAndroid?.disconnectCast?.();
    setStatusMsg('تم إيقاف البث على الشاشة.');
    showToast('تم إيقاف البث على الشاشة');
  };

  const controlDlna = async (command: 'play' | 'pause' | 'stop' | 'back' | 'forward') => {
    if (!dlnaSession) return;
    try {
      await window.bashaDesktop?.controlDlna?.({ controlUrl: dlnaSession.controlUrl, command });
      if (command === 'stop') setDlnaSession(null);
    } catch {
      setStatusMsg('الشاشة لم تستجب للأمر أو لا تدعمه.');
    }
  };

  const handleChromecast = async () => {
    if (!payload) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للتليفزيون.');
      return;
    }
    if (isAndroidNative) {
      await scanSmartTvs();
      return;
    }
    const res = await castToChromecast(payload);
    setStatusMsg(res.message);
    if (res.ok) showToast(res.message);
  };

  const handleRemotePlayback = async () => {
    const res = await castViaRemotePlayback(activeVideoEl);
    setStatusMsg(res.message);
    if (res.ok) showToast(res.message);
  };

  const handleCompanionCast = async () => {
    if (!payload) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للتليفزيون.');
      return;
    }
    updateSettings({ companionCastTarget: targetAddr });
    const res = await castToCompanionReceiver(targetAddr, payload, receiverCode);
    setStatusMsg(res.message);
    if (res.ok) showToast(res.message);
  };

  const handlePing = async () => {
    const res = await pingCompanionReceiver(targetAddr);
    if (res.online) {
      setStatusMsg(`تم الاتصال بنجاح بالجهاز: ${res.device}`);
    } else {
      setStatusMsg('الجهاز غير متصل على هذا العنوان. تأكد أن Basha IPTV مفتوح على نفس الواي فاي.');
    }
  };

  const handleCopyUrl = async () => {
    if (!payload?.url) return;
    await navigator.clipboard.writeText(payload.url);
    setCopied(true);
    showToast('تم نسخ رابط البث المباشر');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="البث على الشاشة" className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl glass-panel p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
        {dlnaSession && (
          <div role="group" aria-label="التحكم في الشاشة" className="flex flex-wrap gap-2">
            <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void controlDlna('pause')}>إيقاف مؤقت</button>
            <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void controlDlna('play')}>تشغيل</button>
            {dlnaSession.canSeek && (
              <>
                <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void controlDlna('back')}>رجوع ١٠ ث</button>
                <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void controlDlna('forward')}>تقديم ١٠ ث</button>
              </>
            )}
            <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void controlDlna('stop')}>إيقاف البث</button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 shrink-0 rounded-2xl bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-violet-300">
              <Cast className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                إرسال للتليفزيون (Cast Hub)
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {activeChannel ? `البث الحالي: ${activeChannel.name}` : 'اختر قناة أولاً للبث'}
              </p>
            </div>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="p-2 shrink-0 rounded-xl hover:bg-white/10 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 100% In-App Smart TV Discovery (Google Cast + DLNA on Android / DLNA on Desktop) */}
        {canDiscoverTvs && (
          <div className="p-4 rounded-2xl bg-violet-600/10 border border-violet-500/30 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Tv className="w-4 h-4 text-violet-400 shrink-0" />
                <span>أجهزة Google Cast وDLNA</span>
              </div>
              <div className="flex items-center gap-1.5">
                {isAndroidNative && (
                  <button
                    onClick={handleStopCast}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/30 text-rose-200 text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    إيقاف
                  </button>
                )}
                <button
                  onClick={() => void scanSmartTvs()}
                  disabled={scanningTvs}
                  className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 shrink-0"
                >
                  {scanningTvs ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  بحث عن الشاشات
                </button>
              </div>
            </div>

            {dlnaDevices.length > 0 ? (
              <div className="space-y-1.5">
                {dlnaDevices.map((dev) => (
                  <button
                    key={dev.id}
                    onClick={() => void handleCastToDevice(dev)}
                    disabled={castingToId !== null}
                    className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/40 hover:bg-violet-600/30 border border-white/10 transition text-start disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{dev.name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-mono text-violet-300 shrink-0">
                          {dev.type === 'cast' ? 'Cast' : 'DLNA'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {dev.manufacturer} • {dev.host}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-violet-600 text-white text-[11px] font-bold shrink-0 flex items-center gap-1">
                      {castingToId === dev.id && <Loader2 className="w-3 h-3 animate-spin" />}
                      بث الآن
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                {scanningTvs
                  ? 'جاري البحث على شبكة الواي فاي عن شاشات Android TV و Google TV و Samsung و LG...'
                  : 'البحث بيعرض الشاشات اللي بترد على Google Cast أو DLNA.'}
              </p>
            )}
          </div>
        )}

        {!isElectron && !isAndroidNative && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={handleChromecast}
              className="p-4 rounded-2xl bg-white/5 hover:bg-violet-600/20 border border-white/10 hover:border-violet-500/50 text-start transition space-y-2"
            >
              <div className="flex items-center justify-between">
                <Tv className="w-6 h-6 text-violet-400" />
              </div>
              <div className="font-bold text-sm text-white">
                Chromecast / Google TV
              </div>
              <p className="text-[11px] text-slate-400">
                بث مباشر لأجهزة Android TV وChromecast على نفس الشبكة
              </p>
            </button>

            <button
              onClick={handleRemotePlayback}
              className="p-4 rounded-2xl bg-white/5 hover:bg-cyan-600/20 border border-white/10 hover:border-cyan-500/50 text-start transition space-y-2"
            >
              <Radio className="w-6 h-6 text-cyan-400" />
              <div className="font-bold text-sm text-white">AirPlay / Smart TV</div>
              <p className="text-[11px] text-slate-400">
                استخدام نظام البث المدمج في المتصفح للشاشات الذكية
              </p>
            </button>
          </div>
        )}

        {/* Option 2: Basha Companion Cast */}
        <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Basha Companion Cast بين جهازين عليهما Basha IPTV</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={targetAddr}
              onChange={(e) => setTargetAddr(e.target.value)}
              placeholder="192.168.1.50:45890"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-violet-500"
            />
            <button
              onClick={handlePing}
              className="px-3 py-2 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white"
            >
              فحص
            </button>
            <button
              onClick={handleCompanionCast}
              disabled={receiverCode.trim().length !== 8}
              className="px-3.5 py-2 shrink-0 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white"
            >
              إرسال
            </button>
          </div>
        </div>

        <input value={receiverCode} onChange={event => setReceiverCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
          aria-label="رمز الاقتران" inputMode="numeric" placeholder="رمز الاقتران من الجهاز المستقبل"
          className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm" />

        {localInfo && (
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-300">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>عنوان استقبال البث على هذا الجهاز:</span>
            </div>
            <code dir="ltr" className="font-mono font-bold text-white">
              {localInfo.ip}:{localInfo.castPort}
            </code>
            <button className="rounded-lg bg-white/10 px-2 py-1" onClick={() => {
              void window.bashaDesktop?.armReceiver?.().then(info => setLocalCode(info.code))
                .catch(() => setStatusMsg('تعذر فتح الاستقبال.'));
            }}>{localCode || 'إظهار رمز الاقتران'}</button>
          </div>
        )}

        {payload?.url && (
          <button
            onClick={handleCopyUrl}
            className="w-full py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 transition"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            نسخ رابط البث المباشر
          </button>
        )}

        {statusMsg && (
          <div className="p-3 rounded-xl bg-violet-500/15 border border-violet-500/30 text-xs text-violet-200">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
};
