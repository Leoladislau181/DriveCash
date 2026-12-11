import React from 'react';
import { AlertTriangle, Megaphone, Sparkles, X } from 'lucide-react';
import { BannerTone } from '@/types';

interface AnnouncementBannerProps {
  title?: string;
  message?: string;
  tone: BannerTone;
  onDismiss?: () => void;
  className?: string;
}

const TONE_STYLES: Record<
  BannerTone,
  {
    wrapper: string;
    iconBox: string;
    title: string;
    message: string;
    close: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  info: {
    wrapper: 'bg-blue-50 border-blue-200 dark:bg-blue-950/50 dark:border-blue-800/70',
    iconBox: 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300',
    title: 'text-blue-950 dark:text-blue-100',
    message: 'text-blue-800 dark:text-blue-200',
    close: 'text-blue-600 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-900/60',
    Icon: Megaphone,
  },
  promo: {
    wrapper: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800/70',
    iconBox: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300',
    title: 'text-emerald-950 dark:text-emerald-100',
    message: 'text-emerald-800 dark:text-emerald-200',
    close: 'text-emerald-600 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/60',
    Icon: Sparkles,
  },
  warning: {
    wrapper: 'bg-amber-50 border-amber-200 dark:bg-amber-950/50 dark:border-amber-800/70',
    iconBox: 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300',
    title: 'text-amber-950 dark:text-amber-100',
    message: 'text-amber-800 dark:text-amber-200',
    close: 'text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/60',
    Icon: AlertTriangle,
  },
};

export function AnnouncementBanner({
  title,
  message,
  tone,
  onDismiss,
  className = '',
}: AnnouncementBannerProps) {
  const style = TONE_STYLES[tone] || TONE_STYLES.info;
  const Icon = style.Icon;

  if (!title?.trim() && !message?.trim()) return null;

  return (
    <div
      role="status"
      className={`rounded-2xl border px-4 py-3 flex items-start gap-3 shadow-xs ${style.wrapper} ${className}`}
    >
      <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${style.iconBox}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0 text-sm leading-snug">
        {title?.trim() && <p className={`font-bold ${style.title}`}>{title}</p>}
        {message?.trim() && (
          <p className={`${title?.trim() ? 'mt-0.5 text-xs sm:text-sm' : ''} whitespace-pre-line ${style.message}`}>
            {message}
          </p>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Fechar aviso"
          className={`p-1.5 rounded-lg shrink-0 transition-colors ${style.close}`}
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
