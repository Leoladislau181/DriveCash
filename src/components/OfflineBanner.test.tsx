import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { OfflineBanner, SyncStatusBadge } from './OfflineBanner';
import {
  createMemoryOfflineStorage,
  enqueueOfflineItem,
  generateOfflineDocId,
  resetOfflineStorageAdapter,
  setOfflineStorageAdapterForTesting,
  updateOfflineQueueItem,
} from '@/lib/offlineStore';

describe('OfflineBanner', () => {
  const originalNavigatorOnLine = navigator.onLine;

  beforeEach(() => {
    setOfflineStorageAdapterForTesting(createMemoryOfflineStorage());
  });

  afterEach(() => {
    cleanup();
    resetOfflineStorageAdapter();
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: originalNavigatorOnLine,
    });
  });

  it('renders discrete offline message when browser is offline', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    render(<OfflineBanner userId="u1" />);

    expect(
      screen.getByText('Você está offline — mostrando dados salvos no aparelho'),
    ).toBeTruthy();
  });

  it('shows pending count and failed item error with retry button', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });

    const pendingId = generateOfflineDocId('lan');
    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_lancamento',
      docIds: [pendingId],
      payloads: [{ user_id: 'u1', tipo: 'receita', categoria_id: 'c1', valor: 40, data: '2026-06-02', observacao: '' }],
    });

    const failedItem = await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_manutencao',
      docIds: [generateOfflineDocId('mnt')],
      payloads: [{ user_id: 'u1', vehicle_id: 'v1', tipo: 'Óleo', intervalo_km: 10000, ultimo_km_realizado: 1000, aviso_km_antes: 500 }],
    });
    await updateOfflineQueueItem({
      ...failedItem,
      status: 'failed',
      attempts: 1,
      lastError: 'Permissão negada pelo servidor ao enviar este registro.',
    });

    render(<OfflineBanner userId="u1" />);

    await waitFor(() => {
      expect(screen.getByText(/1 registro aguardando envio/i)).toBeTruthy();
      expect(screen.getByText(/Permissão negada pelo servidor/i)).toBeTruthy();
      expect(screen.getByRole('button', { name: /Tentar novamente/i })).toBeTruthy();
    });
  });

  it('renders nothing when online and queue is empty', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    const { container } = render(<OfflineBanner userId="u1" />);
    expect(container.innerHTML).toBe('');
  });

  it('renders SyncStatusBadge for pending and failed statuses', () => {
    render(
      <div>
        <SyncStatusBadge syncStatus="pending" />
        <SyncStatusBadge syncStatus="failed" syncError="Erro de rede" />
      </div>,
    );

    expect(screen.getByText('Aguardando envio')).toBeTruthy();
    expect(screen.getByText('Erro no envio')).toBeTruthy();
  });
});
