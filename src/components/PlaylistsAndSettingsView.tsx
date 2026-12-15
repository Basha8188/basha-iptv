import React, { useState } from 'react';
import {
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  Tv,
  Laptop,
  Smartphone,
  Shield,
  Download,
  Upload,
  Sliders,
  Globe,
  Zap,
  QrCode,
  Lock,
  Unlock,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { LayoutMode } from '../types/iptv';
import { APP_VERSION, checkForAppUpdate, type UpdateCheckResult } from '../services/updateService';

export const PlaylistsView: React.FC = () => {
  const playlists = useAppStore((s) => s.playlists);
  const activePlaylistId = useAppStore((s) => s.activePlaylistId);
  const setActivePlaylist = useAppStore((s) => s.setActivePlaylist);
  const deletePlaylist = useAppStore((s) => s.deletePlaylist);
  const refreshPlaylist = useAppStore((s) => s.refreshPlaylist);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const showToast = useAppStore((s) => s.showToast);
  const setAddPlaylistModalOpen = useAppStore((s) => s.setAddPlaylistModalOpen);
  const setQrModalOpen = useAppStore((s) => s.setQrModalOpen);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-white">إدارة الاشتراكات والقوائم</h1>
          <p className="text-xs text-slate-400">
            بدّل بين قوائم Xtream Codes و M3U و Stalker بضغطة واحدة — كل البيانات محفوظة محليًا
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setQrModalOpen(true)}
            className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-2 transition"
          >
            <QrCode className="w-4 h-4 text-violet-300" />
            نقل بـ QR Code
          </button>
          <button
            onClick={() => setAddPlaylistModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-violet-600/30 transition"
          >
            <Plus className="w-4 h-4" />
            إضافة اشتراك جديد
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {playlists.map((pl) => {
          const isActive = pl.id === activePlaylistId;
          return (
            <div
              key={pl.id}
              onClick={() => setActivePlaylist(pl.id)}
              className={`rounded-2xl p-4 cursor-pointer transition border space-y-3 ${
                isActive
                  ? 'bg-violet-600/15 border-violet-500 shadow-lg shadow-violet-600/15'
                  : 'glass-panel hover:border-white/25'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-white text-sm truncate">{pl.name}</h3>
                    {isActive && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                  </div>
                  <span className="inline-block mt-1 px-2 py-0.5 rounded-md bg-white/10 text-[10px] font-bold uppercase text-violet-300">
                    {pl.type}
                  </span>
                </div>

                {pl.url && pl.type !== 'demo' && (
                  <button title="تحديث القائمة" aria-label="تحديث القائمة" disabled={Boolean(syncStatus)}
                    className="p-2 rounded-xl hover:bg-white/10 disabled:opacity-50"
                    onClick={event => {
                      event.stopPropagation();
                      void refreshPlaylist(pl.id).catch(error => showToast(error instanceof Error ? error.message : 'تعذر تحديث القائمة'));
                    }}>
                    <RefreshCw size={16} />
                  </button>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void deletePlaylist(pl.id).catch(() => showToast('تعذر حذف القائمة'));
                  }}
                  title="حذف القائمة"
                  className="p-2 rounded-xl hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-black/30 p-2">
                  <div className="text-sm font-extrabold text-white">
                    {pl.channelCount.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-400">قناة مباشرة</div>
                </div>
                <div className="rounded-xl bg-black/30 p-2">
                  <div className="text-sm font-extrabold text-white">
                    {pl.movieCount.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-400">فيلم</div>
                </div>
                <div className="rounded-xl bg-black/30 p-2">
                  <div className="text-sm font-extrabold text-white">
                    {pl.seriesCount.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-400">مسلسل</div>
                </div>
              </div>

              {pl.accountInfo && (
                <div className="flex items-center justify-between text-[11px] text-slate-300 pt-2 border-t border-white/10">
                  <span>الحالة: {pl.accountInfo.status || 'Active'}</span>
                  <span>الانتهاء: {pl.accountInfo.expDate || '—'}</span>
                  <span>
                    الأجهزة: {pl.accountInfo.activeCons}/{pl.accountInfo.maxConnections}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const SettingsView: React.FC = () => {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const parentalUnlocked = useAppStore((s) => s.parentalUnlocked);
  const lockParental = useAppStore((s) => s.lockParental);
  const exportBackupJson = useAppStore((s) => s.exportBackupJson);
  const importBackupJson = useAppStore((s) => s.importBackupJson);
  const showToast = useAppStore((s) => s.showToast);

  const [newPin, setNewPin] = useState(settings.parentalPin || '0000');
  const [backupPassword, setBackupPassword] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
      if (res.hasUpdate) {
        showToast(`يتوفر إصدار جديد v${res.latestVersion}!`);
      } else {
        showToast(`أنت تستخدم أحدث إصدار (v${res.currentVersion})`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر التحقق من التحديثات');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleExport = async () => {
    try {
      const json = await exportBackupJson(backupPassword);
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `BashaIPTV_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('تم تصدير النسخة الاحتياطية المشفرة');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تصدير النسخة الاحتياطية');
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      await importBackupJson(await file.text(), backupPassword);
    } catch {
      showToast('تعذر استعادة النسخة. تحقق من الملف وكلمة مرور النسخة.');
    } finally {
      input.value = '';
    }
  };

  const layoutOptions: Array<{ id: LayoutMode; label: string; icon: React.ReactNode }> = [
    { id: 'auto', label: 'تلقائي', icon: <Sliders className="w-4 h-4" /> },
    { id: 'desktop', label: 'لابتوب / ديسكتوب', icon: <Laptop className="w-4 h-4" /> },
    { id: 'tv', label: 'Android TV (ريموت)', icon: <Tv className="w-4 h-4" /> },
    { id: 'mobile', label: 'موبايل', icon: <Smartphone className="w-4 h-4" /> },
  ];

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 max-w-3xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-extrabold text-white">الإعدادات المتقدمة — Basha IPTV</h1>
        <p className="text-xs text-slate-400">
          تحكم كامل في محرك البث، وضع الشاشة، اللغة، والنسخ الاحتياطي
        </p>
      </div>

      {/* Layout Mode */}
      <div className="rounded-2xl glass-panel p-4 space-y-3">
        <div className="text-sm font-bold text-white flex items-center gap-2">
          <Tv className="w-4 h-4 text-violet-400" />
          وضع الواجهة (Adaptive UI)
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {layoutOptions.map((opt) => (
            <button
              key={opt.id}
              onClick={() => updateSettings({ layoutMode: opt.id })}
              className={`p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-2 transition ${
                settings.layoutMode === opt.id
                  ? 'bg-violet-600/25 border-violet-500 text-white'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              {opt.icon}
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Playback Engine */}
      <div className="rounded-2xl glass-panel p-4 space-y-4">
        <div className="text-sm font-bold text-white flex items-center gap-2">
          <Zap className="w-4 h-4 text-amber-400" />
          محرك التشغيل والشبكة
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-xs font-bold text-white">تفعيل بروكسي البث المدمج (تخطي CORS)</div>
            <div className="text-[11px] text-slate-400">
              يضمن تشغيل روابط M3U و Xtream داخل المتصفح بدون قيود
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.useProxy}
            onChange={(e) => updateSettings({ useProxy: e.target.checked })}
            className="w-5 h-5 accent-violet-600"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-xs font-bold text-white">إعادة الاتصال التلقائي عند انقطاع البث</div>
            <div className="text-[11px] text-slate-400">
              يعيد تشغيل القناة تلقائيًا لو حصل تقطيع لحظي في السيرفر
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoReconnect}
            onChange={(e) => updateSettings({ autoReconnect: e.target.checked })}
            className="w-5 h-5 accent-violet-600"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-xs font-bold text-white">وضع زمن التأخير المنخفض (Low Latency)</div>
            <div className="text-[11px] text-slate-400">
              مفيد جدًا لمشاهدة المباريات المباشرة بأقل تأخير ممكن
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.lowLatencyMode}
            onChange={(e) => updateSettings({ lowLatencyMode: e.target.checked })}
            className="w-5 h-5 accent-violet-600"
          />
        </label>

        <div>
          <label className="block text-xs font-bold text-white mb-1">Custom User-Agent</label>
          <input
            type="text"
            dir="ltr"
            value={settings.customUserAgent}
            onChange={(e) => updateSettings({ customUserAgent: e.target.value })}
            className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-violet-500"
          />
        </div>
      </div>

      {/* Parental Control */}
      <div className="rounded-2xl glass-panel p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400" />
            القفل الأبوي (Parental Control PIN)
          </div>
          {settings.parentalEnabled && parentalUnlocked && (
            <button
              onClick={lockParental}
              className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-bold flex items-center gap-1"
            >
              <Unlock className="w-3.5 h-3.5" />
              إعادة القفل الآن
            </button>
          )}
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-xs font-bold text-white">تفعيل حماية القنوات المصنّفة برقم سري</div>
            <div className="text-[11px] text-slate-400">
              يطلب الرقم السري (4 أرقام) قبل تشغيل أي قناة محمية أو للكبار
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.parentalEnabled}
            onChange={(e) => updateSettings({ parentalEnabled: e.target.checked })}
            className="w-5 h-5 accent-violet-600"
          />
        </label>

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-xs text-slate-300 mb-1">الرقم السري (4 أرقام)</label>
            <input
              type="password"
              maxLength={4}
              dir="ltr"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="0000"
              className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono tracking-widest focus:outline-none focus:border-violet-500"
            />
          </div>
          <button
            onClick={() => {
              if (newPin.length !== 4) {
                showToast('الرقم السري يجب أن يتكون من 4 أرقام');
                return;
              }
              updateSettings({ parentalPin: newPin });
              showToast('تم حفظ الرقم السري للقفل الأبوي بنجاح');
            }}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold"
          >
            حفظ PIN
          </button>
        </div>
      </div>

      {/* Language & Backup */}
      <label className="block text-sm text-slate-300">
        كلمة مرور النسخة الاحتياطية
        <input type="password" value={backupPassword} onChange={event => setBackupPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2" autoComplete="off" />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="rounded-2xl glass-panel p-4 space-y-3">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Globe className="w-4 h-4 text-cyan-400" />
            اللغة والاتجاه
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => updateSettings({ language: 'ar' })}
              className={`py-2 rounded-xl text-xs font-bold ${
                settings.language === 'ar'
                  ? 'bg-violet-600 text-white'
                  : 'bg-white/5 text-slate-300'
              }`}
            >
              العربية (RTL)
            </button>
            <button
              onClick={() => updateSettings({ language: 'en' })}
              className={`py-2 rounded-xl text-xs font-bold ${
                settings.language === 'en'
                  ? 'bg-violet-600 text-white'
                  : 'bg-white/5 text-slate-300'
              }`}
            >
              English (LTR)
            </button>
          </div>
        </div>

        <div className="rounded-2xl glass-panel p-4 space-y-3">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            النسخ الاحتياطي (Backup)
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleExport}
              className="py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير JSON
            </button>
            <label className="py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              استعادة
              <input type="file" accept=".json" className="hidden" onChange={handleImport} />
            </label>
          </div>
        </div>
      </div>
      {/* App Version & Auto-Update Check */}
      <div className="rounded-2xl glass-panel p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <div className="text-sm font-bold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-violet-400" />
              تحديثات التطبيق (Basha IPTV v{APP_VERSION})
            </div>
            <p className="text-[11px] text-slate-400">
              تحقق من توفر إصدار أحدث لتحميل الـ APK مباشرة من GitHub Releases
            </p>
          </div>
          <button
            onClick={() => void handleCheckUpdate()}
            disabled={checkingUpdate}
            className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            {checkingUpdate ? 'جاري الفحص...' : 'فحص التحديثات'}
          </button>
        </div>

        {updateInfo && (
          <div className="p-3 rounded-xl bg-black/30 border border-white/10 flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="text-slate-200">
              {updateInfo.hasUpdate ? (
                <span className="text-emerald-300 font-bold">
                  يتوفر إصدار جديد v{updateInfo.latestVersion} (الحالي v{updateInfo.currentVersion})
                </span>
              ) : (
                <span>أنت على أحدث إصدار متاح (v{updateInfo.currentVersion})</span>
              )}
            </div>
            {updateInfo.hasUpdate && updateInfo.downloadUrl && (
              <a
                href={updateInfo.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                تحميل التحديث
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
