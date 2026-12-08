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
  ExternalLink,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { DlnaDevice } from '../types/iptv';
import {
  castToChromecast,
  castToCompanionReceiver,
  castViaRemotePlayback,
  pingCompanionReceiver,
} from '../services/castService';

interface CastModalProps {
  activeVideoEl: HTMLVideoElement | null;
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
    }, 6000);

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

function castAndroidDlna(
  controlUrl: string,
  url: string,
  title: string
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const bridge = window.BashaAndroid;
    if (!bridge?.castToDlnaAsync) {
      resolve({ ok: false, error: 'البث عبر DLNA غير متاح' });
      return;
    }
    const cbName = `__bashaCastCb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const win = window as unknown as Record<string, unknown>;
    const timer = window.setTimeout(() => {
      delete win[cbName];
      resolve({ ok: false, error: 'انتهت مهلة الاتصال بالشاشة' });
    }, 8000);

    win[cbName] = (res: { ok?: boolean; error?: string }) => {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve({ ok: Boolean(res?.ok), error: res?.error });
    };

    try {
      bridge.castToDlnaAsync(controlUrl, url, title, cbName);
    } catch (e) {
      window.clearTimeout(timer);
      delete win[cbName];
      resolve({ ok: false, error: e instanceof Error ? e.message : 'خطأ غير متوقع' });
    }
  });
}

export const CastModal: React.FC<CastModalProps> = ({ activeVideoEl }) => {
  const open = useAppStore((s) => s.castModalOpen);
  const setOpen = useAppStore((s) => s.setCastModalOpen);
  const activeChannel = useAppStore((s) => s.activeChannel);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [targetAddr, setTargetAddr] = useState(
    settings.companionCastTarget || '192.168.1.10:45890'
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [scanningTvs, setScanningTvs] = useState(false);
  const [dlnaDevices, setDlnaDevices] = useState<DlnaDevice[]>([]);
  const [localInfo, setLocalInfo] = useState<{
    ip: string;
    castPort: number;
    hostname: string;
  } | null>(null);

  const isElectron = Boolean(window.bashaDesktop?.isElectron);
  const isAndroidNative = Boolean(window.BashaAndroid?.discoverTvsAsync);
  const canDiscoverDlna = isElectron || isAndroidNative;

  const scanSmartTvs = async () => {
    if (!canDiscoverDlna) return;
    setScanningTvs(true);
    setStatusMsg('جاري البحث عن الشاشات الذكية (Samsung / LG / Android TV) على نفس الواي فاي...');
    try {
      const found = isElectron && window.bashaDesktop?.discoverTvs
        ? await window.bashaDesktop.discoverTvs()
        : await discoverAndroidTvs();
      setDlnaDevices(found);
      if (found.length === 0) {
        setStatusMsg(
          isAndroidNative
            ? 'لم يتم العثور على شاشة DLNA تلقائيًا — تأكد أن الشاشة والموبايل على نفس الواي فاي، أو استخدم "بث الشاشة (Smart View / Chromecast)" بالأسفل.'
            : 'لم يتم العثور على شاشة DLNA تلقائيًا — تأكد أن الشاشة واللاب على نفس الواي فاي، أو استخدم زر "Chromecast (عبر Chrome)".'
        );
      } else {
        setStatusMsg(`تم العثور على ${found.length} شاشة جاهزة للبث المباشر!`);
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
    if (canDiscoverDlna) {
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
      }
    : null;

  const handleCastToDlna = async (dev: DlnaDevice) => {
    if (!payload) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للشاشة.');
      return;
    }
    setStatusMsg(`جاري إرسال "${payload.title}" إلى ${dev.name}...`);
    try {
      if (isElectron && window.bashaDesktop?.castToDlna) {
        await window.bashaDesktop.castToDlna({
          controlUrl: dev.controlUrl,
          url: payload.url,
          title: payload.title,
        });
      } else if (isAndroidNative) {
        const res = await castAndroidDlna(dev.controlUrl, payload.url, payload.title);
        if (!res.ok) throw new Error(res.error || 'تعذر الإرسال للشاشة');
      } else {
        return;
      }
      const msg = `تم إرسال "${payload.title}" إلى ${dev.name} بنجاح!`;
      setStatusMsg(msg);
      showToast(msg);
    } catch (err) {
      setStatusMsg(
        `تعذر الإرسال إلى ${dev.name}: ${err instanceof Error ? err.message : 'خطأ في الشاشة'}`
      );
    }
  };

  const handleChromecast = async () => {
    if (isAndroidNative && window.BashaAndroid?.openSystemCastSettings) {
      window.BashaAndroid.openSystemCastSettings();
      setStatusMsg('تم فتح إعدادات البث (Smart View / Chromecast) على موبايلك — اختر شاشتك للاتصال.');
      return;
    }
    if (!payload) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للتليفزيون.');
      return;
    }
    if (isElectron && window.bashaDesktop?.openChromeCast) {
      await window.bashaDesktop.openChromeCast({
        url: payload.url,
        title: payload.title,
      });
      setStatusMsg('تم فتح صفحة Chromecast في المتصفح — اضغط الزر هناك لاختيار شاشتك!');
      return;
    }
    const res = await castToChromecast(payload);
    setStatusMsg(res.message);
    if (res.ok) showToast(res.message);
  };

  const handleRemotePlayback = async () => {
    if (isAndroidNative && window.BashaAndroid?.openExternalCastApp) {
      if (!payload) {
        setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للتليفزيون.');
        return;
      }
      window.BashaAndroid.openExternalCastApp(payload.url, payload.title);
      setStatusMsg('اختر تطبيق البث (مثل Web Video Caster أو BubbleUPnP أو VLC) للإرسال للتليفزيون.');
      return;
    }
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
    const res = await castToCompanionReceiver(targetAddr, payload);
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
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl glass-panel p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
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

        {/* Native Smart TV / DLNA Discovery (Desktop + Android) */}
        {canDiscoverDlna && (
          <div className="p-4 rounded-2xl bg-violet-600/10 border border-violet-500/30 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Tv className="w-4 h-4 text-violet-400 shrink-0" />
                الشاشات الذكية على الشبكة (DLNA / Smart TV)
              </div>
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

            {dlnaDevices.length > 0 ? (
              <div className="space-y-1.5">
                {dlnaDevices.map((dev) => (
                  <button
                    key={dev.id}
                    onClick={() => void handleCastToDlna(dev)}
                    className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/40 hover:bg-violet-600/30 border border-white/10 transition text-start"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{dev.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {dev.manufacturer} • {dev.host}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-violet-600 text-white text-[11px] font-bold shrink-0">
                      بث الآن
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                {scanningTvs
                  ? 'جاري مسح شبكة الواي فاي للبحث عن شاشات Samsung و LG و Android TV...'
                  : 'اضغط "بحث عن الشاشات" لإظهار الشاشات المتصلة بنفس الواي فاي وإرسال البث مباشرة.'}
              </p>
            )}
          </div>
        )}

        {/* Option 1: Chromecast / System Cast & External Cast */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={handleChromecast}
            className="p-4 rounded-2xl bg-white/5 hover:bg-violet-600/20 border border-white/10 hover:border-violet-500/50 text-start transition space-y-2"
          >
            <div className="flex items-center justify-between">
              <Tv className="w-6 h-6 text-violet-400" />
              {(isElectron || isAndroidNative) && (
                <ExternalLink className="w-4 h-4 text-slate-400" />
              )}
            </div>
            <div className="font-bold text-sm text-white">
              {isAndroidNative
                ? 'بث الشاشة (Smart View / Chromecast)'
                : isElectron
                  ? 'Chromecast (عبر Chrome)'
                  : 'Chromecast / Google TV'}
            </div>
            <p className="text-[11px] text-slate-400">
              {isAndroidNative
                ? 'يفتح قائمة البث المدمجة في الموبايل للاتصال بشاشات Chromecast و Smart View و Miracast'
                : isElectron
                  ? 'يفتح نافذة Chromecast في المتصفح للبث المباشر من اللاب للشاشة'
                  : 'بث مباشر لأجهزة Android TV و Chromecast على نفس الشبكة'}
            </p>
          </button>

          <button
            onClick={handleRemotePlayback}
            className="p-4 rounded-2xl bg-white/5 hover:bg-cyan-600/20 border border-white/10 hover:border-cyan-500/50 text-start transition space-y-2"
          >
            <Radio className="w-6 h-6 text-cyan-400" />
            <div className="font-bold text-sm text-white">
              {isAndroidNative ? 'بث عبر تطبيق خارجي (Cast / VLC)' : 'AirPlay / Smart TV'}
            </div>
            <p className="text-[11px] text-slate-400">
              {isAndroidNative
                ? 'إرسال رابط البث مباشرة لتطبيقات البث مثل Web Video Caster أو BubbleUPnP أو VLC'
                : 'استخدام نظام البث المدمج في الموبايل أو المتصفح للشاشات الذكية'}
            </p>
          </button>
        </div>

        {/* Option 2: Basha Companion Cast */}
        <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Basha Companion Cast (من الموبايل للاب أو التليفزيون)</span>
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
              className="px-3.5 py-2 shrink-0 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white"
            >
              إرسال
            </button>
          </div>
        </div>

        {localInfo && (
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-300">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>عنوان استقبال البث على هذا الجهاز:</span>
            </div>
            <code dir="ltr" className="font-mono font-bold text-white">
              {localInfo.ip}:{localInfo.castPort}
            </code>
          </div>
        )}

        {payload?.url && (
          <button
            onClick={handleCopyUrl}
            className="w-full py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 transition"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            نسخ رابط البث المباشر (لـ VLC أو DLNA)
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
