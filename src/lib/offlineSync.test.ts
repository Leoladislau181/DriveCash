import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryOfflineStorage,
  enqueueOfflineItem,
  generateOfflineDocId,
  loadOfflineQueue,
  mergeLancamentosWithQueue,
  mergeVehiclesWithQueue,
  resetOfflineStorageAdapter,
  setOfflineStorageAdapterForTesting,
  upsertOfflineLancamentoUpdate,
  upsertOfflineVehicleUpdate,
} from './offlineStore';
import { OfflineSyncFirestoreAdapter, syncOfflineQueue } from './offlineSync';

describe('offlineSync', () => {
  beforeEach(() => {
    setOfflineStorageAdapterForTesting(createMemoryOfflineStorage());
  });

  afterEach(() => {
    resetOfflineStorageAdapter();
  });

  it('syncs queued items without duplicating if document already exists on server', async () => {
    const existingDocId = generateOfflineDocId('lan');
    const newDocId = generateOfflineDocId('mnt');

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_lancamento',
      docIds: [existingDocId],
      payloads: [{ user_id: 'u1', tipo: 'receita', categoria_id: 'c1', valor: 50, data: '2026-06-02', observacao: '' }],
    });

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_manutencao',
      docIds: [newDocId],
      payloads: [{ user_id: 'u1', vehicle_id: 'v1', tipo: 'Pneus', intervalo_km: 40000, ultimo_km_realizado: 10000, aviso_km_antes: 2000 }],
    });

    const adapter: OfflineSyncFirestoreAdapter = {
      docExists: vi.fn(async (_col, id) => id === existingDocId),
      setDocCreate: vi.fn(async () => undefined),
      setDocsBatchCreate: vi.fn(async () => undefined),
      updateDocFields: vi.fn(async () => undefined),
    };

    const result = await syncOfflineQueue('u1', {
      adapter,
      isOnlineFn: () => true,
    });

    expect(result.syncedCount).toBe(2);
    expect(result.failedCount).toBe(0);
    expect(result.remainingCount).toBe(0);
    expect(adapter.setDocCreate).toHaveBeenCalledTimes(1);
    expect(adapter.setDocCreate).toHaveBeenCalledWith('manutencoes', newDocId, expect.any(Object));
    expect(await loadOfflineQueue('u1')).toHaveLength(0);
  });

  it('keeps failed items in queue with error message and allows retry when error resolves', async () => {
    const docId = generateOfflineDocId('lan');
    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_lancamento',
      docIds: [docId],
      payloads: [{ user_id: 'u1', tipo: 'despesa', categoria_id: 'c1', valor: 90, data: '2026-06-02', observacao: 'Teste' }],
    });

    let shouldFail = true;
    const adapter: OfflineSyncFirestoreAdapter = {
      docExists: vi.fn(async () => false),
      setDocCreate: vi.fn(async () => {
        if (shouldFail) {
          throw new Error('Falha temporária no servidor');
        }
      }),
      setDocsBatchCreate: vi.fn(async () => undefined),
      updateDocFields: vi.fn(async () => undefined),
    };

    const firstAttempt = await syncOfflineQueue('u1', {
      adapter,
      isOnlineFn: () => true,
    });
    expect(firstAttempt.syncedCount).toBe(0);
    expect(firstAttempt.failedCount).toBe(1);
    expect(firstAttempt.remainingCount).toBe(1);

    const queuedAfterFail = await loadOfflineQueue('u1');
    expect(queuedAfterFail).toHaveLength(1);
    expect(queuedAfterFail[0].status).toBe('failed');
    expect(queuedAfterFail[0].attempts).toBe(1);
    expect(queuedAfterFail[0].lastError).toContain('Falha temporária no servidor');

    shouldFail = false;
    const retryAttempt = await syncOfflineQueue('u1', {
      adapter,
      isOnlineFn: () => true,
    });
    expect(retryAttempt.syncedCount).toBe(1);
    expect(retryAttempt.failedCount).toBe(0);
    expect(await loadOfflineQueue('u1')).toHaveLength(0);
  });

  it('creates missing dependent category before writing personal lancamento', async () => {
    const catId = 'u1_default_uso_pessoal';
    const lanId = generateOfflineDocId('lan');

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_lancamento',
      docIds: [lanId],
      payloads: [{ user_id: 'u1', tipo: 'pessoal', categoria_id: catId, valor: 15, data: '2026-06-02', observacao: 'Mercado' }],
      ensureCategory: {
        docId: catId,
        payload: { user_id: 'u1', nome: 'Uso Pessoal', tipo: 'despesa', is_system_default: false },
        displayCategoria: { id: catId, user_id: 'u1', nome: 'Uso Pessoal', tipo: 'despesa', is_system_default: false, created_at: '2026-06-02T10:00:00.000Z' },
      },
    });

    const callOrder: string[] = [];
    const adapter: OfflineSyncFirestoreAdapter = {
      docExists: vi.fn(async () => false),
      setDocCreate: vi.fn(async (col, id) => {
        callOrder.push(`${col}:${id}`);
      }),
      setDocsBatchCreate: vi.fn(async () => undefined),
      updateDocFields: vi.fn(async () => undefined),
    };

    const res = await syncOfflineQueue('u1', { adapter, isOnlineFn: () => true });
    expect(res.syncedCount).toBe(1);
    expect(callOrder).toEqual([`categorias:${catId}`, `lancamentos:${lanId}`]);
  });

  it('merges and syncs offline planned confirmation and financed vehicle installment increment', async () => {
    await upsertOfflineLancamentoUpdate('u1', 'lan-plan-1', {
      status: 'realized',
      valor: 1250,
      data: '2026-12-20',
    });
    await upsertOfflineVehicleUpdate('u1', 'veh-fin-1', {
      installments_paid: 5,
    });

    const queue = await loadOfflineQueue('u1');
    const mergedLancs = mergeLancamentosWithQueue(
      [
        {
          id: 'lan-plan-1',
          user_id: 'u1',
          tipo: 'despesa',
          categoria_id: 'cat-parcela',
          vehicle_id: 'veh-fin-1',
          valor: 1200,
          data: '2026-12-19',
          observacao: 'Parcela 5/24',
          status: 'planned',
          planned_source: 'vehicle_financing',
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      queue,
      [],
      [],
    );
    expect(mergedLancs[0].status).toBe('realized');
    expect(mergedLancs[0].valor).toBe(1250);
    expect(mergedLancs[0].data).toBe('2026-12-20');

    const mergedVehicles = mergeVehiclesWithQueue(
      [
        {
          id: 'veh-fin-1',
          user_id: 'u1',
          name: 'HB20',
          plate: 'FIN-0001',
          type: 'own',
          ownership_type: 'financed',
          status: 'active',
          initial_odometer: 1000,
          installment_value: 1200,
          installments_total: 24,
          installments_paid: 4,
          payment_due_day: 20,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      queue,
    );
    expect(mergedVehicles[0].installments_paid).toBe(5);

    const adapter: OfflineSyncFirestoreAdapter = {
      docExists: vi.fn(async () => true),
      setDocCreate: vi.fn(async () => undefined),
      setDocsBatchCreate: vi.fn(async () => undefined),
      updateDocFields: vi.fn(async () => undefined),
    };

    const res = await syncOfflineQueue('u1', { adapter, isOnlineFn: () => true });
    expect(res.syncedCount).toBe(2);
    expect(adapter.updateDocFields).toHaveBeenCalledWith('lancamentos', 'lan-plan-1', {
      status: 'realized',
      valor: 1250,
      data: '2026-12-20',
    });
    expect(adapter.updateDocFields).toHaveBeenCalledWith('vehicles', 'veh-fin-1', {
      installments_paid: 5,
    });
  });
});
