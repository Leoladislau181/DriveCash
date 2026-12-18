import React from 'react';
import { ArrowLeft, Calendar, FileText, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useLegalSettings } from '@/hooks/useLegalSettings';
import { formatLegalDate, LegalPageKind, navigateToPath } from '@/lib/legal';

interface LegalPageProps {
  kind: LegalPageKind;
  onBack?: () => void;
  onSwitchKind?: (next: LegalPageKind) => void;
}

export function LegalPage({ kind, onBack, onSwitchKind }: LegalPageProps) {
  const { legalSettings, loading } = useLegalSettings(true);

  const isPrivacy = kind === 'privacidade';
  const title = isPrivacy ? 'Política de Privacidade' : 'Termos de Uso';
  const updatedAtIso = isPrivacy
    ? legalSettings.privacy_updated_at || legalSettings.updated_at
    : legalSettings.terms_updated_at || legalSettings.updated_at;
  const bodyText = isPrivacy ? legalSettings.privacy_text : legalSettings.terms_text;

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    navigateToPath('/');
  };

  const handleSwitch = (e: React.MouseEvent<HTMLAnchorElement>, target: LegalPageKind) => {
    e.preventDefault();
    if (onSwitchKind) {
      onSwitchKind(target);
      return;
    }
    navigateToPath(target === 'privacidade' ? '/privacidade' : '/termos');
  };

  return (
    <div className="min-h-screen bg-[#F9FAFB] dark:bg-gray-950 text-gray-900 dark:text-gray-100 transition-colors duration-200">
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-gray-900/90 backdrop-blur-md border-b border-gray-100 dark:border-gray-800">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/logo.svg"
              alt="DriveCash"
              className="h-8 w-8 rounded-xl shadow-sm shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="text-lg font-bold tracking-tight text-gray-900 dark:text-white truncate">
              DriveCash
            </span>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleBack}
            className="gap-1.5 rounded-xl shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar ao app
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 sm:px-6 py-6 sm:py-10 space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/privacidade"
            onClick={(e) => handleSwitch(e, 'privacidade')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              isPrivacy
                ? 'bg-amber-500 text-white shadow-sm'
                : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            Política de Privacidade
          </a>
          <a
            href="/termos"
            onClick={(e) => handleSwitch(e, 'termos')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              !isPrivacy
                ? 'bg-amber-500 text-white shadow-sm'
                : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            <FileText className="h-4 w-4" />
            Termos de Uso
          </a>
        </div>

        <Card className="border border-gray-100 dark:border-gray-800 shadow-sm bg-white dark:bg-gray-900 rounded-2xl overflow-hidden">
          <CardContent className="p-6 sm:p-8 space-y-6">
            <div className="border-b border-gray-100 dark:border-gray-800 pb-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
                  {title}
                </h1>
                <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-semibold text-gray-600 dark:text-gray-300 tabular-nums">
                  Versão {legalSettings.version}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-amber-500 shrink-0" />
                <span>
                  Última atualização: <strong>{formatLegalDate(updatedAtIso)}</strong>
                </span>
              </p>
            </div>

            {loading ? (
              <div className="space-y-3 py-4">
                <div className="h-4 w-3/4 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
                <div className="h-4 w-full rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
                <div className="h-4 w-5/6 rounded bg-gray-100 dark:bg-gray-800 animate-pulse" />
              </div>
            ) : (
              <div className="text-sm sm:text-base leading-relaxed text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words">
                {bodyText}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
