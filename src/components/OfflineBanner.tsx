import React, { useState } from 'react';
import { WifiOff, CloudUpload, AlertTriangle, RefreshCw, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOfflineQueueStatus, useOnlineStatus } from '@/hooks/useOnlineStatus';
import { syncOfflineQueue } from '@/lib/offlineSync';
import { cn } from '@/lib/utils';

interface OfflineBannerProps {
  userId?: string;
}

export function OfflineBanner({ userId }: OfflineBannerProps) {
  const isOnline = useOnlineStatus();
  const { pendingCount, failedItems, totalCount } = useOfflineQueueStatus(userId);
  const [syncing, setSyncing] = useState(false);

  const handleRetrySync = async (onlyItemId?: string) => {
    if (!userId || !isOnline || syncing) return;
    setSyncing(true);
    try {
      await syncOfflineQueue(userId, { includeFailed: true, onlyItemId });
    } finally {
      setSyncing(false);
    }
  };

  if (isOnline && totalCount === 0) {
    return null;
  }

  return (
    <div className="mb-4 space-y-2">
      {!isOnline && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 shadow-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="font-medium">
              Você está offline — mostrando dados salvos no aparelho
            </span>
          </div>
          {pendingCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-900/60 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-200 shrink-0">
              <Clock className="h-3 w-3" />
              {pendingCount} {pendingCount === 1 ? 'aguardando envio' : 'aguardando envio'}
            </span>
          )}
        </div>
      )}

      {isOnline && pendingCount > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/90 dark:bg-blue-950/30 px-3.5 py-2.5 text-xs text-blue-900 dark:text-blue-200"
        >
          <div className="flex items-center gap-2">
            <CloudUpload className={cn('h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400', syncing && 'animate-pulse')} />
            <span className="font-medium">
              {syncing
                ? `Enviando ${pendingCount} ${pendingCount === 1 ? 'registro pendente' : 'registros pendentes'}...`
                : `${pendingCount} ${pendingCount === 1 ? 'registro aguardando envio' : 'registros aguardando envio'}`}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={syncing}
            onClick={() => void handleRetrySync()}
            className="h-7 px-2.5 text-[11px] font-bold border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/40"
          >
            <RefreshCw className={cn('h-3 w-3 mr-1', syncing && 'animate-spin')} />
            Enviar agora
          </Button>
        </div>
      )}

      {failedItems.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50/95 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-900 dark:text-red-200 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span className="font-bold">
                {failedItems.length === 1
                  ? '1 registro falhou ao enviar e permanece salvo na fila:'
                  : `${failedItems.length} registros falharam ao enviar e permanecem salvos na fila:`}
              </span>
            </div>
            {isOnline && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={syncing}
                onClick={() => void handleRetrySync()}
                className="h-7 px-2.5 text-[11px] font-bold border-red-300 dark:border-red-700 text-red-700 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40"
              >
                <RefreshCw className={cn('h-3 w-3 mr-1', syncing && 'animate-spin')} />
                Tentar novamente
              </Button>
            )}
          </div>
          <ul className="space-y-1 pl-6 list-disc text-[11px] text-red-800 dark:text-red-300">
            {failedItems.map((item) => (
              <li key={item.id}>
                <span className="font-semibold">{describeQueueKind(item.kind)}:</span>{' '}
                {item.lastError || 'Erro ao enviar.'}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function describeQueueKind(kind: string): string {
  switch (kind) {
    case 'create_lancamento':
      return 'Lançamento';
    case 'create_work_shift':
      return 'Novo turno';
    case 'update_work_shift':
      return 'Atualização de turno';
    case 'create_manutencao':
      return 'Manutenção';
    default:
      return 'Registro';
  }
}

interface SyncStatusBadgeProps {
  syncStatus?: 'pending' | 'failed';
  syncError?: string;
  className?: string;
}

export function SyncStatusBadge({ syncStatus, syncError, className }: SyncStatusBadgeProps) {
  if (!syncStatus) return null;

  if (syncStatus === 'failed') {
    return (
      <span
        title={syncError || 'Erro ao enviar registro'}
        className={cn(
          'inline-flex items-center gap-1 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:text-red-300 shrink-0',
          className,
        )}
      >
        <AlertTriangle className="h-3 w-3" />
        Erro no envio
      </span>
    );
  }

  return (
    <span
      title="Salvo no aparelho — aguardando envio"
      className={cn(
        'inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0',
        className,
      )}
    >
      <Clock className="h-3 w-3" />
      Aguardando envio
    </span>
  );
}
