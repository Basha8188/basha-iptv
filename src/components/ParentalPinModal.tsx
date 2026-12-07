import React, { useState } from 'react';
import { Lock, X, ShieldAlert } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export const ParentalPinModal: React.FC = () => {
  const pending = useAppStore((s) => s.pendingProtectedChannel);
  const unlockParental = useAppStore((s) => s.unlockParental);
  const clearPending = useAppStore((s) => s.clearPendingProtectedChannel);

  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  if (!pending) return null;

  const submitPin = (val: string) => {
    const ok = unlockParental(val);
    if (ok) {
      setPin('');
      setError(false);
    } else {
      setError(true);
      setPin('');
    }
  };

  const handleDigit = (d: string) => {
    setError(false);
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length === 4) {
      submitPin(next);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-xs rounded-3xl glass-panel p-6 space-y-5 text-center shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-400">القفل الأبوي</span>
          <button
            onClick={() => {
              setPin('');
              setError(false);
              clearPending();
            }}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
            <Lock className="w-7 h-7" />
          </div>
          <h3 className="text-base font-extrabold text-white">محتوى محمي برقم سري</h3>
          <p className="text-xs text-slate-400 truncate">
            أدخل الرقم السري (4 أرقام) لفتح: {pending.name}
          </p>
        </div>

        {/* 4 PIN dots */}
        <div className="flex items-center justify-center gap-3 py-1">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`w-4 h-4 rounded-full border-2 transition ${
                pin.length > i
                  ? 'bg-violet-500 border-violet-400 scale-110'
                  : 'border-white/25 bg-transparent'
              }`}
            />
          ))}
        </div>

        {error && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-rose-400 font-bold">
            <ShieldAlert className="w-4 h-4" />
            الرقم السري غير صحيح!
          </div>
        )}

        {/* TV & Touch friendly numeric keypad */}
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((key) => (
            <button
              key={key}
              onClick={() => {
                if (key === 'C') setPin('');
                else if (key === '⌫') setPin((p) => p.slice(0, -1));
                else handleDigit(key);
              }}
              className="py-3 rounded-xl bg-white/5 hover:bg-violet-600/30 border border-white/10 text-base font-bold text-white transition"
            >
              {key}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
