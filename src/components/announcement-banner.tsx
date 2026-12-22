import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Megaphone, Sparkles, X } from 'lucide-react';
import { BannerTone } from '@/types';
import { isSafeBannerImageUrl, isSafeBannerLinkUrl } from '@/lib/appSettings';

interface AnnouncementBannerProps {
  title?: string;
  message?: string;
  imageUrl?: string;
  linkUrl?: string;
  asModal?: boolean;
  inlinePreview?: boolean;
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
    wrapper: 'bg-blue-50 border-blue-200 dark:bg-blue-950/90 dark:border-blue-800/70',
    iconBox: 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300',
    title: 'text-blue-950 dark:text-blue-100',
    message: 'text-blue-800 dark:text-blue-200',
    close: 'text-blue-600 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-900/60',
    Icon: Megaphone,
  },
  promo: {
    wrapper: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/90 dark:border-emerald-800/70',
    iconBox: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300',
    title: 'text-emerald-950 dark:text-emerald-100',
    message: 'text-emerald-800 dark:text-emerald-200',
    close: 'text-emerald-600 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/60',
    Icon: Sparkles,
  },
  warning: {
    wrapper: 'bg-amber-50 border-amber-200 dark:bg-amber-950/90 dark:border-amber-800/70',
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
  imageUrl,
  linkUrl,
  asModal = false,
  inlinePreview = false,
  tone,
  onDismiss,
  className = '',
}: AnnouncementBannerProps) {
  const style = TONE_STYLES[tone] || TONE_STYLES.info;
  const Icon = style.Icon;
  const [imgFailed, setImgFailed] = useState(false);

  const trimmedTitle = title?.trim() || '';
  const trimmedMessage = message?.trim() || '';
  const trimmedImage = imageUrl?.trim() || '';
  const safeImageUrl = !imgFailed && isSafeBannerImageUrl(trimmedImage) ? trimmedImage : '';
  const safeLinkUrl = isSafeBannerLinkUrl(linkUrl) ? (linkUrl ?? '').trim() : '';
  const hasContent = Boolean(trimmedTitle || trimmedMessage || safeImageUrl);

  useEffect(() => {
    setImgFailed(false);
  }, [trimmedImage]);

  useEffect(() => {
    if (!asModal || inlinePreview || !onDismiss || !hasContent) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [asModal, inlinePreview, onDismiss, hasContent]);

  if (!hasContent) return null;

  const handleDismissClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onDismiss?.();
  };

  if (asModal) {
    const modalContent = safeImageUrl ? (
      <>
        <div className="w-full flex items-center justify-center bg-black/[0.03] dark:bg-white/[0.04]">
          <img
            src={safeImageUrl}
            alt={trimmedTitle || trimmedMessage || 'Aviso do aplicativo'}
            onError={() => setImgFailed(true)}
            className={`block w-auto h-auto max-w-full ${inlinePreview ? 'max-h-56' : 'max-h-[50vh] sm:max-h-[55vh]'} object-contain mx-auto`}
          />
        </div>
        {(trimmedTitle || trimmedMessage) && (
          <div className="px-4 py-3 text-sm leading-snug">
            {trimmedTitle && <p className={`font-bold text-base ${style.title}`}>{title}</p>}
            {trimmedMessage && (
              <p className={`${trimmedTitle ? 'mt-1 text-xs sm:text-sm' : ''} whitespace-pre-line ${style.message}`}>
                {message}
              </p>
            )}
          </div>
        )}
      </>
    ) : (
      <div className="p-5 pr-12 flex items-start gap-3">
        <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${style.iconBox}`}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0 text-sm leading-snug">
          {trimmedTitle && <p className={`font-bold text-base ${style.title}`}>{title}</p>}
          {trimmedMessage && (
            <p className={`${trimmedTitle ? 'mt-1 text-sm' : ''} whitespace-pre-line ${style.message}`}>
              {message}
            </p>
          )}
        </div>
      </div>
    );

    const dialogCard = (
      <div
        data-announcement-modal="true"
        role={inlinePreview ? 'status' : 'dialog'}
        aria-modal={inlinePreview ? undefined : true}
        aria-label={trimmedTitle || 'Aviso do aplicativo'}
        className={`relative w-full ${inlinePreview ? 'max-w-sm' : 'max-w-md sm:max-w-lg max-h-[85vh] overflow-y-auto'} rounded-2xl border shadow-2xl overflow-x-hidden ${style.wrapper}`}
      >
        {safeLinkUrl ? (
          <a
            href={safeLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              if (!inlinePreview) onDismiss?.();
            }}
            className="block cursor-pointer transition-opacity hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
          >
            {modalContent}
          </a>
        ) : (
          <div>{modalContent}</div>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={handleDismissClick}
            aria-label="Fechar aviso"
            className="absolute top-2.5 right-2.5 z-10 p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white shadow-sm transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    );

    if (inlinePreview) {
      return (
        <div className={`rounded-2xl bg-black/50 p-4 flex items-center justify-center ${className}`}>
          {dialogCard}
        </div>
      );
    }

    const overlay = (
      <div
        data-testid="announcement-modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) onDismiss?.();
        }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      >
        {dialogCard}
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
  }

  if (safeImageUrl) {
    const content = (
      <>
        <div className="w-full flex items-center justify-center bg-black/[0.03] dark:bg-white/[0.04]">
          <img
            src={safeImageUrl}
            alt={trimmedTitle || trimmedMessage || 'Aviso do aplicativo'}
            onError={() => setImgFailed(true)}
            className="block w-auto h-auto max-w-full lg:max-w-3xl max-h-48 sm:max-h-60 md:max-h-72 object-contain mx-auto"
          />
        </div>
        {(trimmedTitle || trimmedMessage) && (
          <div className="px-3.5 py-2.5 text-sm leading-snug pr-10">
            {trimmedTitle && <p className={`font-bold ${style.title}`}>{title}</p>}
            {trimmedMessage && (
              <p
                className={`${trimmedTitle ? 'mt-0.5 text-xs sm:text-sm' : ''} whitespace-pre-line ${style.message}`}
              >
                {message}
              </p>
            )}
          </div>
        )}
      </>
    );

    return (
      <div
        role="status"
        className={`relative rounded-2xl border overflow-hidden shadow-xs ${style.wrapper} ${className}`}
      >
        {safeLinkUrl ? (
          <a
            href={safeLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block cursor-pointer transition-opacity hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
          >
            {content}
          </a>
        ) : (
          <div>{content}</div>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={handleDismissClick}
            aria-label="Fechar aviso"
            className="absolute top-2 right-2 z-10 p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white shadow-sm transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  const textStripContent = (
    <>
      <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${style.iconBox}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="flex-1 min-w-0 text-sm leading-snug">
        {trimmedTitle && <p className={`font-bold ${style.title}`}>{title}</p>}
        {trimmedMessage && (
          <p className={`${trimmedTitle ? 'mt-0.5 text-xs sm:text-sm' : ''} whitespace-pre-line ${style.message}`}>
            {message}
          </p>
        )}
      </div>
    </>
  );

  return (
    <div
      role="status"
      className={`rounded-2xl border px-4 py-3 flex items-start gap-3 shadow-xs ${style.wrapper} ${className}`}
    >
      {safeLinkUrl ? (
        <a
          href={safeLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-1 min-w-0 items-start gap-3 cursor-pointer hover:opacity-90 transition-opacity focus:outline-none focus-visible:underline"
        >
          {textStripContent}
        </a>
      ) : (
        <div className="flex flex-1 min-w-0 items-start gap-3">{textStripContent}</div>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={handleDismissClick}
          aria-label="Fechar aviso"
          className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${style.close}`}
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
