import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { AppToastItem, subscribeAppToast } from '@/lib/appFeedback';

export function AppToastHost() {
  const [toast, setToast] = useState<AppToastItem | null>(null);

  useEffect(() => {
    return subscribeAppToast((item) => {
      setToast(item);
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!toast) return null;

  const toneClasses =
    toast.tone === 'error'
      ? 'bg-red-600 text-white border-red-500 dark:bg-red-700 dark:border-red-600'
      : toast.tone === 'info'
        ? 'bg-slate-800 text-white border-slate-700 dark:bg-slate-700 dark:border-slate-600'
        : 'bg-emerald-600 text-white border-emerald-500 dark:bg-emerald-700 dark:border-emerald-600';

  const Icon =
    toast.tone === 'error' ? AlertCircle : toast.tone === 'info' ? Info : CheckCircle2;

  return (
    <div
      className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-2rem)] max-w-sm pointer-events-none flex justify-center"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        role="status"
        className={`pointer-events-auto flex items-center gap-2.5 px-4 py-2.5 rounded-xl border shadow-lg text-sm font-medium animate-in fade-in slide-in-from-bottom-2 duration-200 max-w-full ${toneClasses}`}
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="min-w-0 truncate">{toast.message}</span>
        <button
          type="button"
          onClick={() => setToast(null)}
          aria-label="Fechar aviso"
          className="ml-1 p-0.5 rounded-md hover:bg-white/20 transition-colors shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
