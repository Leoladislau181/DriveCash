import { describe, expect, it, beforeEach } from 'vitest';
import {
  buildInsurancePlannedDocId,
  buildInsurancePlannedKey,
  countDueDatesInPolicyPeriod,
  generateMissingPlannedInsuranceEntries,
  getFuturePlannedLancamentosForInsurance,
  getInsuranceMonthlyAmount,
  getInsuranceRenewalAlerts,
  validateInsuranceDraft,
} from './vehicleInsurance';
import {
  createMemoryOfflineStorage,
  enqueueOfflineInsuranceDelete,
  enqueueOfflineItem,
  enqueueOfflineLancamentoDeletes,
  loadOfflineQueue,
  mergeInsurancesWithQueue,
  mergeLancamentosWithQueue,
  setOfflineStorageAdapterForTesting,
  upsertOfflineInsuranceUpdate,
} from './offlineStore';
import { syncOfflineQueue, type OfflineSyncFirestoreAdapter } from './offlineSync';
import type { Categoria, Lancamento, Vehicle, VehicleInsurance } from '@/types';

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix LT',
    plate: 'ABC-1234',
    type: 'own',
    ownership_type: 'paid_off',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const categorias: Categoria[] = [
  {
    id: 'c-seg',
    user_id: 'u1',
    nome: 'Seguro',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const monthlyInsurance: VehicleInsurance = {
  id: 'ins1',
  user_id: 'u1',
  vehicle_id: 'v1',
  insurer: 'Porto Seguro',
  billing_type: 'monthly_recurring',
  monthly_amount: 400,
  due_day: 10,
  start_date: '2026-12-01',
  status: 'active',
  created_at: '2026-12-01T00:00:00Z',
};

describe('vehicleInsurance domain helpers', () => {
  it('validates insurance drafts correctly', () => {
    expect(
      validateInsuranceDraft({
        vehicle_id: 'v1',
        insurer: 'Porto',
        billing_type: 'monthly_recurring',
        monthly_amount: 400,
        due_day: 10,
        start_date: '2026-12-01',
      }),
    ).toBeNull();
    expect(
      validateInsuranceDraft({
        vehicle_id: 'v1',
        insurer: '',
        billing_type: 'monthly_recurring',
        monthly_amount: 400,
        due_day: 10,
        start_date: '2026-12-01',
      }),
    ).toBeTruthy();
    expect(
      validateInsuranceDraft({
        vehicle_id: 'v1',
        insurer: 'Porto',
        billing_type: 'annual_installments',
        annual_total: 4800,
        installments_count: 12,
        due_day: 10,
        start_date: '2026-12-01',
        end_date: '2026-11-01',
      }),
    ).toBeTruthy();
  });

  it('generates a single R$ 400 planned entry per month and is strictly idempotent when run twice', () => {
    const firstRun = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [monthlyInsurance],
      vehicles,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-05',
      monthsAhead: 3,
    });

    expect(firstRun).toHaveLength(3);
    expect(firstRun[0].docId).toBe(buildInsurancePlannedDocId('ins1', '2026-12'));
    expect(firstRun[0].payload.valor).toBe(400);
    expect(firstRun[0].payload.status).toBe('planned');
    expect(firstRun[0].payload.planned_source).toBe('vehicle_insurance');
    expect(firstRun[0].payload.planned_key).toBe(buildInsurancePlannedKey('ins1', '2026-12'));
    expect(firstRun[0].payload.data).toBe('2026-12-10');

    const persisted: Lancamento[] = firstRun.map((d) => ({
      id: d.docId,
      ...d.payload,
      created_at: '2026-12-05T00:00:00Z',
    }));

    // Second run with existing planned entries generates ZERO duplicates
    const secondRun = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [monthlyInsurance],
      vehicles,
      categorias,
      existingLancamentos: persisted,
      todayStr: '2026-12-05',
      monthsAhead: 3,
    });
    expect(secondRun).toHaveLength(0);

    // Even after December is marked as realized, running again never recreates December
    const afterPaid = persisted.map((l, idx) => (idx === 0 ? { ...l, status: 'realized' as const } : l));
    const thirdRun = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [monthlyInsurance],
      vehicles,
      categorias,
      existingLancamentos: afterPaid,
      todayStr: '2026-12-05',
      monthsAhead: 3,
    });
    expect(thirdRun).toHaveLength(0);
  });

  it('splits annual_installments insurance correctly and respects installments_count', () => {
    const annual: VehicleInsurance = {
      id: 'ins-ann',
      user_id: 'u1',
      vehicle_id: 'v1',
      insurer: 'Azul',
      billing_type: 'annual_installments',
      annual_total: 2400,
      installments_count: 2,
      due_day: 15,
      start_date: '2026-12-01',
      status: 'active',
      created_at: '2026-12-01T00:00:00Z',
    };
    expect(getInsuranceMonthlyAmount(annual)).toBe(1200);
    const entries = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [annual],
      vehicles,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-01',
      monthsAhead: 4,
    });
    expect(entries).toHaveLength(2);
    expect(entries[0].payload.valor).toBe(1200);
    expect(entries[0].payload.observacao).toContain('1/2');
    expect(entries[1].payload.observacao).toContain('2/2');
  });

  it('selects ONLY future planned entries when editing value to R$ 450 or ending, never realized ones', () => {
    const lancamentos: Lancamento[] = [
      {
        id: 'plan_ins_ins1_2026-11',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 400,
        data: '2026-11-10',
        observacao: 'Seguro Porto Seguro',
        status: 'realized',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_ins1_2026-11',
        created_at: '2026-11-01T00:00:00Z',
      },
      {
        id: 'plan_ins_ins1_2026-12',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 400,
        data: '2026-12-10',
        observacao: 'Seguro Porto Seguro',
        status: 'realized',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_ins1_2026-12',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'plan_ins_ins1_2027-01',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 400,
        data: '2027-01-10',
        observacao: 'Seguro Porto Seguro',
        status: 'planned',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_ins1_2027-01',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    const targets = getFuturePlannedLancamentosForInsurance(lancamentos, 'ins1', '2026-12-15');
    expect(targets.map((t) => t.id)).toEqual(['plan_ins_ins1_2027-01']);

    // Ended insurance generates no new planned entries
    const ended: VehicleInsurance = { ...monthlyInsurance, status: 'ended', ended_at: '2026-12-15' };
    expect(
      generateMissingPlannedInsuranceEntries({
        userId: 'u1',
        insurances: [ended],
        vehicles,
        categorias,
        existingLancamentos: [],
        todayStr: '2026-12-15',
        monthsAhead: 3,
      }),
    ).toHaveLength(0);
  });

  it('triggers renewal alerts at 30 days (tab) and 7 days (home), and never without end_date', () => {
    const ins30: VehicleInsurance = { ...monthlyInsurance, id: 'ins-30', end_date: '2027-01-10' };
    const ins7: VehicleInsurance = { ...monthlyInsurance, id: 'ins-7', end_date: '2026-12-22' };
    const insNoEnd: VehicleInsurance = { ...monthlyInsurance, id: 'ins-noend', end_date: undefined };
    const insEnded: VehicleInsurance = { ...monthlyInsurance, id: 'ins-ended', end_date: '2026-12-20', status: 'ended' };

    const tabAlerts = getInsuranceRenewalAlerts([ins30, ins7, insNoEnd, insEnded], vehicles, '2026-12-15', 30);
    expect(tabAlerts.map((a) => a.insuranceId)).toEqual(['ins-7', 'ins-30']);
    expect(tabAlerts[0].daysRemaining).toBe(7);
    expect(tabAlerts[0].status).toBe('urgent');
    expect(tabAlerts[1].daysRemaining).toBe(26);
    expect(tabAlerts[1].status).toBe('warning');

    const homeAlerts = getInsuranceRenewalAlerts([ins30, ins7, insNoEnd, insEnded], vehicles, '2026-12-15', 7);
    expect(homeAlerts.map((a) => a.insuranceId)).toEqual(['ins-7']);
  });

  it('supports a 2-year policy in 24 installments without crossing end_date and allows >24 installments', () => {
    // 36 installments must pass validation (not locked to 12 or 24)
    expect(
      validateInsuranceDraft({
        vehicle_id: 'v1',
        insurer: 'Tokio Marine',
        billing_type: 'annual_installments',
        annual_total: 7200,
        installments_count: 36,
        due_day: 10,
        start_date: '2026-12-21',
        end_date: '2029-12-21',
      }),
    ).toBeNull();

    // Case A: due_day 21 equals start_date day
    const policy2ySameDay: VehicleInsurance = {
      id: 'ins-2y-a',
      user_id: 'u1',
      vehicle_id: 'v1',
      insurer: 'Porto Seguro',
      billing_type: 'annual_installments',
      annual_total: 4800,
      installments_count: 24,
      due_day: 21,
      start_date: '2026-12-21',
      end_date: '2028-12-21',
      status: 'active',
      created_at: '2026-12-21T00:00:00Z',
    };
    const entriesA = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [policy2ySameDay],
      vehicles,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-21',
      monthsAhead: 36,
    });
    expect(entriesA).toHaveLength(24);
    expect(entriesA[0].payload.valor).toBe(200);
    expect(entriesA[0].payload.data).toBe('2026-12-21');
    expect(entriesA[0].payload.observacao).toContain('parcela 1/24');
    expect(entriesA[23].payload.data).toBe('2028-11-21');
    expect(entriesA[23].payload.observacao).toContain('parcela 24/24');
    expect(entriesA.every((e) => e.payload.data >= '2026-12-21' && e.payload.data <= '2028-12-21')).toBe(true);

    // Renewal alert triggers strictly from the real end_date (2028-12-21)
    expect(getInsuranceRenewalAlerts([policy2ySameDay], vehicles, '2028-11-01', 30)).toHaveLength(0);
    const alert30 = getInsuranceRenewalAlerts([policy2ySameDay], vehicles, '2028-12-01', 30);
    expect(alert30).toHaveLength(1);
    expect(alert30[0].daysRemaining).toBe(20);
    expect(alert30[0].status).toBe('warning');
    const alert7 = getInsuranceRenewalAlerts([policy2ySameDay], vehicles, '2028-12-16', 7);
    expect(alert7).toHaveLength(1);
    expect(alert7[0].daysRemaining).toBe(5);
    expect(alert7[0].status).toBe('urgent');

    // Case B: due_day 10 < start_date day 21 skips 2026-12-10 and ends on 2028-12-10
    const policy2yEarlyDue: VehicleInsurance = { ...policy2ySameDay, id: 'ins-2y-b', due_day: 10 };
    const entriesB = generateMissingPlannedInsuranceEntries({
      userId: 'u1',
      insurances: [policy2yEarlyDue],
      vehicles,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-21',
      monthsAhead: 36,
    });
    expect(entriesB).toHaveLength(24);
    expect(entriesB[0].payload.data).toBe('2027-01-10');
    expect(entriesB[23].payload.data).toBe('2028-12-10');
    expect(entriesB.every((e) => e.payload.data >= '2026-12-21' && e.payload.data <= '2028-12-21')).toBe(true);

    // Monthly period counter matches 24 installments over 2 years
    expect(countDueDatesInPolicyPeriod('2026-12-21', '2028-12-21', 10)).toBe(24);
  });
});

describe('vehicleInsurance offline queue & sync', () => {
  beforeEach(() => {
    setOfflineStorageAdapterForTesting(createMemoryOfflineStorage());
  });

  it('supports creating, updating, and ending insurances offline and syncing cleanly without duplicates', async () => {
    await enqueueOfflineItem({
      userId: 'u1',
      kind: 'create_insurance',
      docIds: ['off_ins_1'],
      payloads: [
        {
          user_id: 'u1',
          vehicle_id: 'v1',
          insurer: 'Porto Seguro',
          billing_type: 'monthly_recurring',
          monthly_amount: 400,
          due_day: 10,
          start_date: '2026-12-01',
          status: 'active',
        },
      ],
    });

    await upsertOfflineInsuranceUpdate('u1', 'off_ins_1', { monthly_amount: 450 });
    let queue = await loadOfflineQueue('u1');
    expect(queue).toHaveLength(1); // merged into create item

    const merged = mergeInsurancesWithQueue([], queue);
    expect(merged).toHaveLength(1);
    expect(merged[0].monthly_amount).toBe(450);

    // Queue delete of a future planned entry
    const baseLancs: Lancamento[] = [
      {
        id: 'plan_ins_off_ins_1_2027-01',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 450,
        data: '2027-01-10',
        observacao: 'Seguro',
        status: 'planned',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_off_ins_1_2027-01',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];
    await enqueueOfflineLancamentoDeletes('u1', ['plan_ins_off_ins_1_2027-01']);
    queue = await loadOfflineQueue('u1');
    expect(mergeLancamentosWithQueue(baseLancs, queue, categorias, vehicles)).toHaveLength(0);

    const store = new Map<string, Record<string, unknown>>([
      ['lancamentos/plan_ins_off_ins_1_2027-01', { user_id: 'u1' }],
    ]);
    const adapter: OfflineSyncFirestoreAdapter = {
      async docExists(col, id) {
        return store.has(`${col}/${id}`);
      },
      async setDocCreate(col, id, payload) {
        store.set(`${col}/${id}`, payload);
      },
      async setDocsBatchCreate(col, entries) {
        entries.forEach((e) => store.set(`${col}/${e.docId}`, e.payload));
      },
      async updateDocFields(col, id, payload) {
        store.set(`${col}/${id}`, { ...(store.get(`${col}/${id}`) || {}), ...payload });
      },
      async deleteDocById(col, id) {
        store.delete(`${col}/${id}`);
      },
    };

    const res = await syncOfflineQueue('u1', { adapter, isOnlineFn: () => true });
    expect(res.syncedCount).toBe(2);
    expect(res.remainingCount).toBe(0);
    expect(store.get('insurances/off_ins_1')?.monthly_amount).toBe(450);
    expect(store.has('lancamentos/plan_ins_off_ins_1_2027-01')).toBe(false);
  });

  it('deletes an ended synced insurance offline and syncs deletion cleanly', async () => {
    const endedIns: VehicleInsurance = {
      ...monthlyInsurance,
      id: 'ins-ended-sync',
      status: 'ended',
      ended_at: '2026-12-20',
    };
    await enqueueOfflineInsuranceDelete('u1', endedIns.id);
    const queue = await loadOfflineQueue('u1');
    expect(mergeInsurancesWithQueue([endedIns], queue)).toHaveLength(0);

    const store = new Map<string, Record<string, unknown>>([
      ['insurances/ins-ended-sync', { user_id: 'u1' }],
    ]);
    const adapter: OfflineSyncFirestoreAdapter = {
      async docExists(col, id) {
        return store.has(`${col}/${id}`);
      },
      async setDocCreate(col, id, payload) {
        store.set(`${col}/${id}`, payload);
      },
      async setDocsBatchCreate(col, entries) {
        entries.forEach((e) => store.set(`${col}/${e.docId}`, e.payload));
      },
      async updateDocFields(col, id, payload) {
        store.set(`${col}/${id}`, { ...(store.get(`${col}/${id}`) || {}), ...payload });
      },
      async deleteDocById(col, id) {
        store.delete(`${col}/${id}`);
      },
    };

    const res = await syncOfflineQueue('u1', { adapter, isOnlineFn: () => true });
    expect(res.syncedCount).toBe(1);
    expect(res.remainingCount).toBe(0);
    expect(store.has('insurances/ins-ended-sync')).toBe(false);
  });
});
