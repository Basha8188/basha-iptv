import React, { useEffect, useState } from 'react';
import { QrCode, X, Send, Smartphone, CheckCircle2, Wifi } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export const QrTransferModal: React.FC = () => {
  const open = useAppStore((s) => s.qrModalOpen);
  const setOpen = useAppStore((s) => s.setQrModalOpen);
  const playlists = useAppStore((s) => s.playlists);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [tab, setTab] = useState<'receive' | 'send'>('receive');
  const [localPairUrl, setLocalPairUrl] = useState<string | null>(null);
  const [qrImgUrl, setQrImgUrl] = useState('');
  const [receiverCode, setReceiverCode] = useState('');
  const [targetIp, setTargetIp] = useState(settings.companionCastTarget || '192.168.1.10:45890');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState('');
  const [sendStatus, setSendStatus] = useState<string | null>(null);

  const transferablePlaylists = playlists.filter((p) => p.type !== 'demo' && p.url);

  useEffect(() => {
    if (!selectedPlaylistId) {
      const first = playlists.find(playlist => playlist.type !== 'demo' && playlist.url);
      if (first) setSelectedPlaylistId(first.id);
    }
  }, [playlists, selectedPlaylistId]);

  useEffect(() => {
    if (!open || tab !== 'receive' || !window.bashaDesktop?.armReceiver) return;
    let current = true;
    void window.bashaDesktop.armReceiver().then(async info => {
      const url = `http://${info.ip}:${info.castPort}/pair#code=${info.code}`;
      const { default: QRCode } = await import('qrcode');
      const image = await QRCode.toDataURL(url, { width: 220, margin: 2 });
      if (current) { setLocalPairUrl(url); setQrImgUrl(image); }
    }).catch(() => { if (current) setLocalPairUrl(null); });
    return () => { current = false; };
  }, [open, tab]);

  if (!open) return null;

  const handleBeamPlaylist = async () => {
    const pl = transferablePlaylists.find((p) => p.id === selectedPlaylistId);
    if (!pl || !pl.url) {
      setSendStatus('أضف اشتراك Xtream أو M3U أو Stalker أولاً لإرساله.');
      return;
    }
    const clean = targetIp.trim().replace(/\/+$/, '');
    const base = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
    updateSettings({ companionCastTarget: targetIp });
    setSendStatus('جاري إرسال الاشتراك...');
    try {
      const res = await fetch(`${base}/transfer-playlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Basha-Code': receiverCode },
        signal: AbortSignal.timeout(75000),
        body: JSON.stringify({
          type: pl.type,
          name: pl.name,
          url: pl.url,
          username: pl.username,
          password: pl.password,
          macAddress: pl.macAddress,
        }),
      });
      if (res.status === 403) { setSendStatus('رمز الاقتران غير صحيح أو انتهت صلاحيته.'); return; }
      if (res.status === 422) { setSendStatus('الجهاز استلم الطلب لكن تعذر تفعيل الاشتراك.'); return; }
      if (!res.ok) throw new Error(`فشل الإرسال (${res.status})`);
      setSendStatus(`تم إرسال "${pl.name}" بنجاح إلى ${base}!`);
      showToast('تم نقل الاشتراك للشاشة بنجاح!');
    } catch {
      setSendStatus(`تعذر الاتصال بـ ${base} — تأكد أن الجهازين على نفس الواي فاي.`);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="نقل اشتراك" className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl glass-panel p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-violet-300">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">نقل الاشتراك بـ QR Code</h2>
              <p className="text-[11px] text-slate-400">
                انقل قوائمك بين الموبايل والتليفزيون بدون كتابة بالريموت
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

        <div className="grid grid-cols-2 gap-2 bg-white/5 p-1 rounded-2xl">
          <button
            onClick={() => setTab('receive')}
            className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'receive' ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            استقبال عبر QR
          </button>
          <button
            onClick={() => setTab('send')}
            className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              tab === 'send' ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Send className="w-4 h-4" />
            إرسال لشاشة أخرى
          </button>
        </div>

        {tab === 'receive' ? (
          <div className="text-center space-y-4">
            <div className="inline-block p-3.5 rounded-2xl bg-[#0b0d15] border border-white/15">
              {qrImgUrl ? (
                <img
                  src={qrImgUrl}
                  alt="Basha IPTV QR Pairing"
                  className="w-48 h-48 rounded-xl"
                />
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-slate-500 text-xs">
                  جاري إنشاء الرمز...
                </div>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-xs text-slate-300">
                امسح الرمز بكاميرا الموبايل (على نفس شبكة الواي فاي) لإرسال اشتراكك مباشرةً:
              </p>
              {localPairUrl && (
                <code
                  dir="ltr"
                  className="inline-block px-3 py-1 rounded-lg bg-white/5 border border-white/10 text-xs font-mono text-violet-300"
                >
                  {localPairUrl}
                </code>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs text-slate-300 mb-1">اختر الاشتراك المراد نقله</label>
              <select
                value={selectedPlaylistId}
                onChange={(e) => setSelectedPlaylistId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white focus:outline-none focus:border-violet-500"
              >
                {transferablePlaylists.length === 0 ? (
                  <option value="">لا توجد اشتراكات مضافة بعد</option>
                ) : (
                  transferablePlaylists.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[#0b0d15]">
                      {p.name} ({p.type.toUpperCase()})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1">
                عنوان جهاز Basha IPTV المستقبل (IP:Port)
              </label>
              <div className="flex items-center gap-2">
                <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
                <input
                  type="text"
                  dir="ltr"
                  value={targetIp}
                  onChange={(e) => setTargetIp(e.target.value)}
                  placeholder="192.168.1.10:45890"
                  className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <input value={receiverCode} onChange={event => setReceiverCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
              aria-label="رمز الاقتران" inputMode="numeric" placeholder="رمز الاقتران من الجهاز المستقبل"
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm" />
            <button
              onClick={handleBeamPlaylist}
              disabled={receiverCode.length !== 8}
              className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              إرسال الاشتراك الآن
            </button>

            {sendStatus && (
              <div className="p-3 rounded-xl bg-violet-500/15 border border-violet-500/30 text-xs text-violet-200">
                {sendStatus}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
