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
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  castToChromecast,
  castToCompanionReceiver,
  castViaRemotePlayback,
  pingCompanionReceiver,
} from '../services/castService';

interface CastModalProps {
  activeVideoEl: HTMLVideoElement | null;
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
  const [localInfo, setLocalInfo] = useState<{
    ip: string;
    castPort: number;
    hostname: string;
  } | null>(null);

  useEffect(() => {
    if (open && window.bashaDesktop?.getDeviceInfo) {
      window.bashaDesktop.getDeviceInfo().then((info) => {
        setLocalInfo({
          ip: info.ip,
          castPort: info.castPort,
          hostname: info.hostname,
        });
      });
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

  const handleChromecast = async () => {
    if (!payload) {
      setStatusMsg('شغّل قناة أو فيلم الأول عشان تبعته للتليفزيون.');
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
      <div className="w-full max-w-lg rounded-3xl glass-panel p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-violet-300">
              <Cast className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">إرسال للتليفزيون (Cast Hub)</h2>
              <p className="text-xs text-slate-400">
                {activeChannel ? `البث الحالي: ${activeChannel.name}` : 'اختر قناة أولاً للبث'}
              </p>
            </div>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="p-2 rounded-xl hover:bg-white/10 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Option 1: Chromecast & Smart TV */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={handleChromecast}
            className="p-4 rounded-2xl bg-white/5 hover:bg-violet-600/20 border border-white/10 hover:border-violet-500/50 text-start transition space-y-2"
          >
            <Tv className="w-6 h-6 text-violet-400" />
            <div className="font-bold text-sm text-white">Chromecast / Google TV</div>
            <p className="text-[11px] text-slate-400">
              بث مباشر لأجهزة Android TV و Chromecast على نفس الشبكة
            </p>
          </button>

          <button
            onClick={handleRemotePlayback}
            className="p-4 rounded-2xl bg-white/5 hover:bg-cyan-600/20 border border-white/10 hover:border-cyan-500/50 text-start transition space-y-2"
          >
            <Radio className="w-6 h-6 text-cyan-400" />
            <div className="font-bold text-sm text-white">AirPlay / Smart TV</div>
            <p className="text-[11px] text-slate-400">
              استخدام نظام البث المدمج في الموبايل أو المتصفح للشاشات الذكية
            </p>
          </button>
        </div>

        {/* Option 2: Basha Companion Cast (Phone -> Laptop/TV over Wi-Fi) */}
        <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Wifi className="w-4 h-4 text-emerald-400" />
            Basha Companion Cast (من الموبايل للاب أو التليفزيون)
          </div>
          <p className="text-xs text-slate-400">
            اكتب عنوان IP الجهاز اللي شغال عليه Basha IPTV عشان تبعتله القناة بضغطة واحدة:
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              dir="ltr"
              value={targetAddr}
              onChange={(e) => setTargetAddr(e.target.value)}
              placeholder="192.168.1.50:45890"
              className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
            />
            <button
              onClick={handlePing}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white"
            >
              فحص
            </button>
            <button
              onClick={handleCompanionCast}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white"
            >
              إرسال الآن
            </button>
          </div>
        </div>

        {/* If running on Electron Desktop, display this machine's receiver address */}
        {localInfo && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-emerald-300">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>عنوان استقبال البث على هذا الجهاز:</span>
            </div>
            <code dir="ltr" className="font-mono font-bold text-white">
              {localInfo.ip}:{localInfo.castPort}
            </code>
          </div>
        )}

        {/* Direct URL copy for DLNA / External Players */}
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
