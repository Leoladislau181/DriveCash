import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearOfflineUserData,
  createMemoryOfflineStorage,
  enqueueOfflineItem,
  generateOfflineDocId,
  loadOfflineQueue,
  loadOfflineSnapshot,
  mergeLancamentosWithQueue,
  mergeManutencoesWithQueue,
  mergeWorkShiftsWithQueue,
  resetOfflineStorageAdapter,
  sanitizeUserForOffline,
  saveOfflineSnapshot,
  setOfflineStorageAdapterForTesting,
  upsertOfflineShiftUpdate,
} from './offlineStore';
import type { Categoria, Lancamento, Manutencao, User, Vehicle, WorkShift } from '@/types';

describe('offlineStore', () => {
  beforeEach(() => {
    setOfflineStorageAdapterForTesting(createMemoryOfflineStorage());
  });

  afterEach(() => {
    resetOfflineStorageAdapter();
  });

  it('sanitizes sensitive credentials when saving user snapshot and restores cached collections', async () => {
    const unsafeUser = {
      id: 'u1',
      email: 'motorista@example.com',
      nome: 'Léo',
      premium_status: 'active',
      password: 'should-not-persist',
      accessToken: 'secret-token',
      apiKey: 'secret-api-key',
    } as unknown as User;

    const clean = sanitizeUserForOffline(unsafeUser) as unknown as Record<string, unknown>;
    expect(clean.password).toBeUndefined();
    expect(clean.accessToken).toBeUndefined();
    expect(clean.apiKey).toBeUndefined();
    expect(clean.email).toBe('motorista@example.com');

    await saveOfflineSnapshot({
      userId: 'u1',
      savedAt: '2026-06-01T12:00:00.000Z',
      user: unsafeUser,
      categorias: [
        { id: 'c1', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-06-01T10:00:00.000Z' },
      ],
      vehicles: [
        { id: 'v1', user_id: 'u1', name: 'Onix', plate: 'ABC1D23', type: 'own', status: 'active', initial_odometer: 10000, created_at: '2026-06-01T10:00:00.000Z' },
      ],
      manutencoes: [],
      lancamentos: [],
      workShifts: [],
      calculatorGoals: [],
    });

    const loaded = await loadOfflineSnapshot('u1');
    expect(loaded).not.toBeNull();
    expect((loaded?.user as unknown as Record<string, unknown>).password).toBeUndefined();
    expect((loaded?.user as unknown as Record<string, unknown>).accessToken).toBeUndefined();
    expect(loaded?.user?.premium_status).toBe('active');
    expect(loaded?.vehicles).toHaveLength(1);
    expect(loaded?.categorias).toHaveLength(1);
  });

  it('merges queued lancamentos, shifts, and manutencoes with pending status and avoids duplicates when server has doc', async () => {
    const categorias: Categoria[] = [
      { id: 'c1', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-06-01T10:00:00.000Z' },
    ];
    const vehicles: Vehicle[] = [
      { id: 'v1', user_id: 'u1', name: 'Onix', plate: 'ABC1D23', type: 'own', status: 'active', initial_odometer: 50000, created_at: '2026-06-01T10:00:00.000Z' },
    ];

    const lanId = generateOfflineDocId('lan');
    const shiftId = generateOfflineDocId('shf');
    const manId = generateOfflineDocId('mnt');

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_lancamento',
      docIds: [lanId],
      payloads: [
        {
          user_id: 'u1',
          tipo: 'receita',
          categoria_id: 'c1',
          vehicle_id: 'v1',
          valor: 180,
          data: '2026-06-02',
          observacao: 'Corrida offline',
        },
      ],
    });

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_work_shift',
      docIds: [shiftId],
      payloads: [
        {
          user_id: 'u1',
          vehicle_id: 'v1',
          type: 'work',
          date: '2026-06-02',
          start_time: '08:00',
          status: 'open',
          pause_duration_minutes: 0,
        },
      ],
    });

    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_manutencao',
      docIds: [manId],
      payloads: [
        {
          user_id: 'u1',
          vehicle_id: 'v1',
          tipo: 'Troca de Óleo',
          intervalo_km: 10000,
          ultimo_km_realizado: 50000,
          aviso_km_antes: 1000,
        },
      ],
    });

    const queue = await loadOfflineQueue('u1');
    const mergedLanc = mergeLancamentosWithQueue([], queue, categorias, vehicles);
    expect(mergedLanc).toHaveLength(1);
    expect(mergedLanc[0].id).toBe(lanId);
    expect(mergedLanc[0].syncStatus).toBe('pending');
    expect(mergedLanc[0].categorias?.nome).toBe('Uber');

    // If server already returns the same docId, merge does not duplicate it
    const serverLanc: Lancamento[] = [
      {
        id: lanId,
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c1',
        valor: 180,
        data: '2026-06-02',
        observacao: 'Corrida offline',
        created_at: '2026-06-02T12:00:00.000Z',
      },
    ];
    expect(mergeLancamentosWithQueue(serverLanc, queue, categorias, vehicles)).toHaveLength(1);

    const mergedShifts: WorkShift[] = mergeWorkShiftsWithQueue([], queue);
    expect(mergedShifts).toHaveLength(1);
    expect(mergedShifts[0].syncStatus).toBe('pending');

    const mergedManuts: Manutencao[] = mergeManutencoesWithQueue([], queue);
    expect(mergedManuts).toHaveLength(1);
    expect(mergedManuts[0].syncStatus).toBe('pending');
  });

  it('updates queued create_work_shift directly when pausing/closing offline before sync', async () => {
    const shiftId = generateOfflineDocId('shf');
    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_work_shift',
      docIds: [shiftId],
      payloads: [
        {
          user_id: 'u1',
          vehicle_id: 'v1',
          type: 'work',
          date: '2026-06-02',
          start_time: '08:00:00',
          status: 'open',
          pause_duration_minutes: 0,
        },
      ],
    });

    await upsertOfflineShiftUpdate('u1', shiftId, {
      status: 'closed',
      end_time: '16:00',
      pause_duration_minutes: 30,
    });

    const queue = await loadOfflineQueue('u1');
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toBe('create_work_shift');
    expect(queue[0].payloads[0].status).toBe('closed');
    expect(queue[0].payloads[0].end_time).toBe('16:00');
  });

  it('clears only the targeted user snapshot and queue on logout', async () => {
    await saveOfflineSnapshot({
      userId: 'u1',
      savedAt: '2026-06-01T12:00:00.000Z',
      categorias: [],
      vehicles: [],
      manutencoes: [],
      lancamentos: [],
      workShifts: [],
      calculatorGoals: [],
    });
    await saveOfflineSnapshot({
      userId: 'u2',
      savedAt: '2026-06-01T12:00:00.000Z',
      categorias: [],
      vehicles: [],
      manutencoes: [],
      lancamentos: [],
      workShifts: [],
      calculatorGoals: [],
    });
    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_manutencao',
      docIds: [generateOfflineDocId('mnt')],
      payloads: [{ user_id: 'u1', vehicle_id: 'v1', tipo: 'Freios', intervalo_km: 5000, ultimo_km_realizado: 1000, aviso_km_antes: 500 }],
    });

    await clearOfflineUserData('u1');

    expect(await loadOfflineSnapshot('u1')).toBeNull();
    expect(await loadOfflineQueue('u1')).toHaveLength(0);
    expect(await loadOfflineSnapshot('u2')).not.toBeNull();
  });
});
