import React, { useState } from 'react';
import { X, Server, Link2, Upload, Loader2, CheckCircle2, Cpu } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export const AddPlaylistModal: React.FC = () => {
  const open = useAppStore((s) => s.addPlaylistModalOpen);
  const setOpen = useAppStore((s) => s.setAddPlaylistModalOpen);
  const addXtreamPlaylist = useAppStore((s) => s.addXtreamPlaylist);
  const addM3uUrlPlaylist = useAppStore((s) => s.addM3uUrlPlaylist);
  const addM3uFilePlaylist = useAppStore((s) => s.addM3uFilePlaylist);
  const addStalkerPlaylist = useAppStore((s) => s.addStalkerPlaylist);
  const syncStatus = useAppStore((s) => s.syncStatus);

  const [mode, setMode] = useState<'xtream' | 'm3u_url' | 'stalker' | 'm3u_file'>('xtream');
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [stalkerUrl, setStalkerUrl] = useState('');
  const [macAddress, setMacAddress] = useState('00:1A:79:');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const resetAndClose = () => {
    setError(null);
    setLoading(false);
    setOpen(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'xtream') {
        if (!serverUrl.trim() || !username.trim() || !password.trim()) {
          throw new Error('من فضلك أدخل رابط السيرفر واسم المستخدم وكلمة المرور');
        }
        await addXtreamPlaylist({
          name: name || 'اشتراك Xtream',
          serverUrl,
          username,
          password,
        });
      } else if (mode === 'm3u_url') {
        if (!m3uUrl.trim()) throw new Error('من فضلك أدخل رابط M3U');
        await addM3uUrlPlaylist(name || 'قائمة M3U', m3uUrl.trim());
      } else if (mode === 'stalker') {
        if (!stalkerUrl.trim() || !macAddress.trim()) {
          throw new Error('من فضلك أدخل رابط Stalker Portal و MAC Address');
        }
        await addStalkerPlaylist({
          name: name || 'Stalker Portal',
          portalUrl: stalkerUrl.trim(),
          macAddress: macAddress.trim(),
        });
      }
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء إضافة القائمة');
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLoading(true);
    try {
      const content = await file.text();
      await addM3uFilePlaylist(name || file.name.replace(/\.(m3u8?|txt)$/i, ''), content);
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة الملف');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl glass-panel p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-white">إضافة اشتراك / قائمة جديدة</h2>
            <p className="text-xs text-slate-400">
              يدعم Xtream Codes API وروابط وملفات M3U / M3U8 حتى +50,000 قناة
            </p>
          </div>
          <button
            onClick={resetAndClose}
            className="p-2 rounded-xl hover:bg-white/10 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-white/5 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => setMode('xtream')}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'xtream'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            Xtream
          </button>
          <button
            type="button"
            onClick={() => setMode('m3u_url')}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'm3u_url'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            رابط M3U
          </button>
          <button
            type="button"
            onClick={() => setMode('stalker')}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'stalker'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            Stalker MAC
          </button>
          <button
            type="button"
            onClick={() => setMode('m3u_file')}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'm3u_file'
                ? 'bg-violet-600 text-white shadow-lg shadow-violet-600/30'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            ملف محلي
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs text-slate-300 mb-1">اسم القائمة (اختياري)</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: اشتراك البيت 4K"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>

          {mode === 'xtream' && (
            <>
              <div>
                <label className="block text-xs text-slate-300 mb-1">رابط السيرفر (Host URL)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://server.example.com:8080"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">اسم المستخدم (Username)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">كلمة المرور (Password)</label>
                  <input
                    type="password"
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
                  />
                </div>
              </div>
            </>
          )}

          {mode === 'm3u_url' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">رابط ملف M3U / M3U8</label>
              <input
                type="url"
                dir="ltr"
                value={m3uUrl}
                onChange={(e) => setM3uUrl(e.target.value)}
                placeholder="https://example.com/playlist.m3u"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
              />
            </div>
          )}

          {mode === 'stalker' && (
            <>
              <div>
                <label className="block text-xs text-slate-300 mb-1">رابط Stalker Portal</label>
                <input
                  type="text"
                  dir="ltr"
                  value={stalkerUrl}
                  onChange={(e) => setStalkerUrl(e.target.value)}
                  placeholder="http://portal.example.com:8080/c/"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-violet-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">MAC Address</label>
                <input
                  type="text"
                  dir="ltr"
                  value={macAddress}
                  onChange={(e) => setMacAddress(e.target.value)}
                  placeholder="00:1A:79:12:34:56"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-sm text-white font-mono uppercase focus:outline-none focus:border-violet-500"
                />
              </div>
            </>
          )}

          {mode === 'm3u_file' && (
            <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-2xl border-2 border-dashed border-white/15 hover:border-violet-500/60 bg-white/5 cursor-pointer transition">
              <Upload className="w-8 h-8 text-violet-400" />
              <span className="text-sm font-semibold text-white">
                اضغط لاختيار ملف .m3u أو .m3u8 من جهازك
              </span>
              <span className="text-xs text-slate-400">يتم تحليله وحفظه محليًا بالكامل</span>
              <input
                type="file"
                accept=".m3u,.m3u8,.txt"
                className="hidden"
                onChange={handleFileChange}
              />
            </label>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}

          {syncStatus && (
            <div className="p-3 rounded-xl bg-violet-500/15 border border-violet-500/30 text-xs text-violet-200 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              {syncStatus}
            </div>
          )}

          {mode !== 'm3u_file' && (
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-violet-600/30 transition"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              حفظ وتشغيل القائمة
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
