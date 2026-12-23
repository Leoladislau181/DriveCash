import { describe, expect, it } from 'vitest';
import type { Categoria, Lancamento, Vehicle } from '@/types';
import {
  buildVehiclePlannedSyncPlan,
  calculateBalanceBreakdown,
  explainVehiclePlannedGeneration,
  generateMissingPlannedVehicleEntries,
  getFinancingInstallmentAdjustment,
  getFuturePlannedLancamentosForVehicle,
  getMissingVehiclePlannedCategoryDrafts,
  getNextPaidInstallments,
  getPreviousPaidInstallments,
  getUpcomingPlannedTransactions,
  isPlannedLancamento,
  isRealizedLancamento,
  resolveLancamentoStatus,
  shouldIncrementPaidInstallmentOnConfirm,
  suggestStatusForDate,
} from './plannedTransactions';
import { calculatePeriodCostBreakdown } from './vehicleCostBreakdown';

const categorias: Categoria[] = [
  {
    id: 'cat-aluguel',
    user_id: 'u1',
    nome: 'Aluguel',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-parcela',
    user_id: 'u1',
    nome: 'Parcela do veículo',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: false,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-uber',
    user_id: 'u1',
    nome: 'Uber',
    tipo: 'receita',
    is_system_default: false,
    is_deductible: false,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('plannedTransactions', () => {
  it('treats legacy entries without status as realized', () => {
    const legacy: Lancamento = {
      id: 'l-legacy',
      user_id: 'u1',
      tipo: 'receita',
      categoria_id: 'cat-uber',
      valor: 150,
      data: '2026-12-10',
      observacao: '',
      created_at: '2026-12-10T10:00:00Z',
    };

    expect(resolveLancamentoStatus(legacy)).toBe('realized');
    expect(isRealizedLancamento(legacy)).toBe(true);
    expect(isPlannedLancamento(legacy)).toBe(false);
  });

  it('suggests planned only for future dates', () => {
    expect(suggestStatusForDate('2026-12-20', '2026-12-19')).toBe('planned');
    expect(suggestStatusForDate('2026-12-19', '2026-12-19')).toBe('realized');
    expect(suggestStatusForDate('2026-12-18', '2026-12-19')).toBe('realized');
  });

  it('separates realized and planned balances cleanly and updates when confirmed', () => {
    const entries: Lancamento[] = [
      {
        id: 'l1',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'cat-uber',
        valor: 500,
        data: '2026-12-10',
        observacao: '',
        created_at: '2026-12-10T10:00:00Z',
      },
      {
        id: 'l2',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-aluguel',
        valor: 700,
        data: '2026-12-22',
        observacao: 'Aluguel previsto',
        status: 'planned',
        created_at: '2026-12-19T10:00:00Z',
      },
      {
        id: 'l3',
        user_id: 'u1',
        tipo: 'pessoal',
        categoria_id: 'cat-pessoal',
        valor: 80,
        data: '2026-12-15',
        observacao: '',
        created_at: '2026-12-15T10:00:00Z',
      },
    ];

    const before = calculateBalanceBreakdown(entries);
    expect(before.realizedReceitas).toBe(500);
    expect(before.realizedDespesas).toBe(0);
    expect(before.realizedSaldo).toBe(500);
    expect(before.plannedDespesas).toBe(700);
    expect(before.projectedSaldo).toBe(-200);

    const confirmed = entries.map((e) => (e.id === 'l2' ? { ...e, status: 'realized' as const } : e));
    const after = calculateBalanceBreakdown(confirmed);
    expect(after.realizedDespesas).toBe(700);
    expect(after.realizedSaldo).toBe(-200);
    expect(after.plannedCount).toBe(0);
    expect(after.projectedSaldo).toBe(-200);
  });

  it('filters upcoming planned entries within next 7 days sorted by date', () => {
    const entries: Lancamento[] = [
      { id: 'p-past', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-aluguel', valor: 100, data: '2026-12-18', observacao: '', status: 'planned', created_at: '' },
      { id: 'p-day7', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-aluguel', valor: 200, data: '2026-12-26', observacao: '', status: 'planned', created_at: '' },
      { id: 'p-day8', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-aluguel', valor: 300, data: '2026-12-27', observacao: '', status: 'planned', created_at: '' },
      { id: 'p-day2', user_id: 'u1', tipo: 'receita', categoria_id: 'cat-uber', valor: 400, data: '2026-12-21', observacao: '', status: 'planned', created_at: '' },
      { id: 'r-day1', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-aluguel', valor: 50, data: '2026-12-20', observacao: '', status: 'realized', created_at: '' },
    ];

    const upcoming = getUpcomingPlannedTransactions(entries, '2026-12-19', 7);
    expect(upcoming.map((e) => e.id)).toEqual(['p-day2', 'p-day7']);
  });

  it('generates weekly rent planned entries idempotently, no past dates, max 3 months', () => {
    const rented: Vehicle = {
      id: 'v-rent',
      user_id: 'u1',
      name: 'Kwid',
      plate: 'ALU-1234',
      type: 'rented',
      ownership_type: 'rented',
      status: 'active',
      initial_odometer: 10000,
      contract_value: 700,
      rental_billing_period: 'weekly',
      contract_start_date: '2026-11-28',
      created_at: '2026-11-28T00:00:00Z',
    };

    const firstRun = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [rented],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    expect(firstRun.length).toBeGreaterThan(10);
    expect(firstRun.length).toBeLessThanOrEqual(14);
    expect(firstRun[0].payload.data).toBe('2026-12-19');
    expect(firstRun[0].payload.status).toBe('planned');
    expect(firstRun[0].payload.categoria_id).toBe('cat-aluguel');
    expect(firstRun[0].payload.planned_source).toBe('vehicle_rental');
    expect(firstRun.every((d) => d.payload.data >= '2026-12-19' && d.payload.data <= '2027-03-19')).toBe(true);

    const existing = firstRun.map((d, idx) => ({
      id: d.docId,
      ...d.payload,
      status: idx === 0 ? ('realized' as const) : ('planned' as const),
      created_at: '2026-12-19T00:00:00Z',
    })) as Lancamento[];

    // Re-running even after confirming the first entry produces ZERO duplicates
    const secondRun = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [rented],
      categorias,
      existingLancamentos: existing,
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });
    expect(secondRun).toEqual([]);
  });

  it('generates monthly financing installments capped by remaining installments and increments paid count safely', () => {
    const financed: Vehicle = {
      id: 'v-fin',
      user_id: 'u1',
      name: 'HB20',
      plate: 'FIN-1234',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 5000,
      installment_value: 1200,
      installments_total: 12,
      installments_paid: 10,
      payment_due_day: 25,
      created_at: '2026-01-01T00:00:00Z',
    };

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [financed],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    // Only 2 remaining installments (11/12 and 12/12) even though 3 months fit 3 dates
    expect(drafts).toHaveLength(2);
    expect(drafts[0].payload.data).toBe('2026-12-25');
    expect(drafts[0].payload.categoria_id).toBe('cat-parcela');
    expect(drafts[0].payload.observacao).toContain('Parcela 11/12');
    expect(drafts[1].payload.data).toBe('2027-01-25');
    expect(drafts[1].payload.observacao).toContain('Parcela 12/12');

    const plannedInstallment: Lancamento = {
      id: drafts[0].docId,
      ...drafts[0].payload,
      created_at: '2026-12-19T00:00:00Z',
    };
    expect(shouldIncrementPaidInstallmentOnConfirm(plannedInstallment)).toBe(true);
    expect(getNextPaidInstallments(financed)).toBe(11);
    expect(getNextPaidInstallments({ ...financed, installments_paid: 12 })).toBeNull();
    expect(getPreviousPaidInstallments(financed)).toBe(9);
    expect(getPreviousPaidInstallments({ ...financed, installments_paid: 0 })).toBeNull();
  });

  it('selects only future planned entries when deleting a vehicle', () => {
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-parcela', vehicle_id: 'v1', valor: 1200, data: '2026-12-25', observacao: '', status: 'realized', created_at: '' },
      { id: 'p-past', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-parcela', vehicle_id: 'v1', valor: 1200, data: '2026-12-10', observacao: '', status: 'planned', created_at: '' },
      { id: 'p-future', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-parcela', vehicle_id: 'v1', valor: 1200, data: '2026-12-25', observacao: '', status: 'planned', created_at: '' },
      { id: 'p-other', user_id: 'u1', tipo: 'despesa', categoria_id: 'cat-parcela', vehicle_id: 'v2', valor: 1200, data: '2026-12-25', observacao: '', status: 'planned', created_at: '' },
    ];

    const removable = getFuturePlannedLancamentosForVehicle(entries, 'v1', '2026-12-19');
    expect(removable.map((e) => e.id)).toEqual(['p-future']);
  });

  it('handles confirm (12->13), revert (13->12), re-confirm (12->13), zero floor, and no-op edits cleanly', () => {
    const vehicleAt12: Vehicle = {
      id: 'v-fin-cycle',
      user_id: 'u1',
      name: 'Corolla Financiado',
      plate: 'FIN-1213',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 10000,
      installment_value: 1500,
      installments_total: 48,
      installments_paid: 12,
      payment_due_day: 20,
      created_at: '2026-01-01T00:00:00Z',
    };

    const plannedEntry = {
      status: 'planned' as const,
      planned_source: 'vehicle_financing' as const,
      vehicle_id: vehicleAt12.id,
    };

    // 1) Confirm: 12 -> 13
    const firstConfirm = getFinancingInstallmentAdjustment(plannedEntry, 'realized', [vehicleAt12]);
    expect(firstConfirm).toEqual({ vehicleId: vehicleAt12.id, nextPaid: 13 });

    const vehicleAt13: Vehicle = { ...vehicleAt12, installments_paid: firstConfirm!.nextPaid };
    const realizedEntry = { ...plannedEntry, status: 'realized' as const };

    // 2) Editing without status change must NOT adjust installments_paid
    expect(getFinancingInstallmentAdjustment(realizedEntry, 'realized', [vehicleAt13])).toBeNull();
    expect(getFinancingInstallmentAdjustment(plannedEntry, 'planned', [vehicleAt12])).toBeNull();

    // 3) Revert: 13 -> 12
    const revert = getFinancingInstallmentAdjustment(realizedEntry, 'planned', [vehicleAt13]);
    expect(revert).toEqual({ vehicleId: vehicleAt12.id, nextPaid: 12 });

    const vehicleBackAt12: Vehicle = { ...vehicleAt13, installments_paid: revert!.nextPaid };

    // 4) Confirm again: 12 -> 13
    const secondConfirm = getFinancingInstallmentAdjustment(plannedEntry, 'realized', [vehicleBackAt12]);
    expect(secondConfirm).toEqual({ vehicleId: vehicleAt12.id, nextPaid: 13 });

    // 5) Never decrement below zero
    const vehicleAtZero: Vehicle = { ...vehicleAt12, installments_paid: 0 };
    expect(getFinancingInstallmentAdjustment(realizedEntry, 'planned', [vehicleAtZero])).toBeNull();

    // 6) Non-financing entries never adjust installments_paid
    expect(
      getFinancingInstallmentAdjustment(
        { status: 'realized', planned_source: 'manual', vehicle_id: vehicleAt13.id },
        'planned',
        [vehicleAt13],
      ),
    ).toBeNull();
    expect(
      getFinancingInstallmentAdjustment(
        { status: 'realized', planned_source: 'vehicle_rental', vehicle_id: vehicleAt13.id },
        'planned',
        [vehicleAt13],
      ),
    ).toBeNull();
  });

  it('generates next remaining installment after confirming one without skipping or duplicating', () => {
    const financed: Vehicle = {
      id: 'v-fin-next',
      user_id: 'u1',
      name: 'Onix Financiado',
      plate: 'ONX-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 1000,
      installment_value: 1500,
      installments_total: 12,
      installments_paid: 10,
      payment_due_day: 25,
      created_at: '2026-01-01T00:00:00Z',
    };

    const existingConfirmed: Lancamento[] = [
      {
        id: 'plan_fin_v-fin-next_2026-12-25',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-next',
        valor: 1500,
        data: '2026-12-25',
        observacao: 'Parcela 11/12 - Onix Financiado',
        status: 'realized',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-next_2026-12-25',
        created_at: '2026-12-19T00:00:00Z',
      },
    ];

    const updatedVehicle: Vehicle = { ...financed, installments_paid: 11 };
    const nextDrafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [updatedVehicle],
      categorias,
      existingLancamentos: existingConfirmed,
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    expect(nextDrafts).toHaveLength(1);
    expect(nextDrafts[0].payload.data).toBe('2027-01-25');
    expect(nextDrafts[0].payload.observacao).toContain('Parcela 12/12');
  });

  it('prevents duplicating monthly financing or rental entries when a manual or imported entry exists in the same month on another day', () => {
    const financed: Vehicle = {
      id: 'v-fin-dedup',
      user_id: 'u1',
      name: 'Polo',
      plate: 'POL-1111',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 1000,
      installment_value: 1100,
      installments_total: 24,
      installments_paid: 5,
      payment_due_day: 25,
      created_at: '2026-01-01T00:00:00Z',
    };

    const rentedMonthly: Vehicle = {
      id: 'v-rent-dedup',
      user_id: 'u1',
      name: 'Argo Alugado',
      plate: 'ARG-2222',
      type: 'rented',
      ownership_type: 'rented',
      status: 'active',
      initial_odometer: 5000,
      contract_value: 2400,
      rental_billing_period: 'monthly',
      rental_due_day: 20,
      created_at: '2026-01-01T00:00:00Z',
    };

    const manualAndImported: Lancamento[] = [
      {
        id: 'manual-dec-fin',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-dedup',
        valor: 1100,
        data: '2026-12-08',
        observacao: 'Importado banco',
        status: 'realized',
        planned_source: 'manual',
        created_at: '2026-12-08T10:00:00Z',
      },
      {
        id: 'manual-dec-rent',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-aluguel',
        vehicle_id: 'v-rent-dedup',
        valor: 2400,
        data: '2026-12-05',
        observacao: 'Pago adiantado',
        status: 'realized',
        planned_source: 'manual',
        created_at: '2026-12-05T10:00:00Z',
      },
    ];

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [financed, rentedMonthly],
      categorias,
      existingLancamentos: manualAndImported,
      todayStr: '2026-12-01',
      monthsAhead: 3,
    });

    const finDrafts = drafts.filter((d) => d.payload.planned_source === 'vehicle_financing');
    const rentDrafts = drafts.filter((d) => d.payload.planned_source === 'vehicle_rental');

    expect(finDrafts.some((d) => d.payload.data.startsWith('2026-12'))).toBe(false);
    expect(finDrafts.map((d) => d.payload.data)).toEqual(['2027-01-25', '2027-02-25']);

    expect(rentDrafts.some((d) => d.payload.data.startsWith('2026-12'))).toBe(false);
    expect(rentDrafts.map((d) => d.payload.data)).toEqual(['2027-01-20', '2027-02-20']);
  });

  it('respects rented contract_start_date and contract_end_date and generates nothing when expired or deactivated', () => {
    const activeInWindow: Vehicle = {
      id: 'v-rent-window',
      user_id: 'u1',
      name: 'Mobi',
      plate: 'MOB-3333',
      type: 'rented',
      ownership_type: 'rented',
      status: 'active',
      initial_odometer: 0,
      contract_value: 2000,
      rental_billing_period: 'monthly',
      rental_due_day: 10,
      contract_start_date: '2027-01-01',
      contract_end_date: '2027-02-15',
      created_at: '2026-12-01T00:00:00Z',
    };
    const expired: Vehicle = {
      ...activeInWindow,
      id: 'v-rent-expired',
      contract_start_date: '2026-01-01',
      contract_end_date: '2026-11-30',
    };
    const deactivated: Vehicle = {
      ...activeInWindow,
      id: 'v-rent-off',
      status: 'deactivated',
    };

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [activeInWindow, expired, deactivated],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    expect(drafts.map((d) => d.payload.data)).toEqual(['2027-01-10', '2027-02-10']);
    expect(drafts.every((d) => d.payload.vehicle_id === 'v-rent-window')).toBe(true);
  });

  it('updates future planned entries in place on edit, keeps realized untouched, removes extras when deactivated or paid off, and is idempotent', () => {
    const financed: Vehicle = {
      id: 'v-fin-edit',
      user_id: 'u1',
      name: 'HB20',
      plate: 'FIN-5555',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 5000,
      installment_value: 1200,
      installments_total: 12,
      installments_paid: 9,
      payment_due_day: 25,
      created_at: '2026-01-01T00:00:00Z',
    };

    const existing: Lancamento[] = [
      {
        id: 'real-nov',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-edit',
        valor: 1200,
        data: '2026-11-25',
        observacao: 'Parcela 9/12 - HB20',
        status: 'realized',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-edit_2026-11-25',
        created_at: '2026-11-01T00:00:00Z',
      },
      {
        id: 'plan_fin_v-fin-edit_2026-12-25',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-edit',
        valor: 1200,
        data: '2026-12-25',
        observacao: 'Parcela 10/12 - HB20',
        status: 'planned',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-edit_2026-12-25',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'plan_fin_v-fin-edit_2027-01-25',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-edit',
        valor: 1200,
        data: '2027-01-25',
        observacao: 'Parcela 11/12 - HB20',
        status: 'planned',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-edit_2027-01-25',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'plan_fin_v-fin-edit_2027-02-25',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-edit',
        valor: 1200,
        data: '2027-02-25',
        observacao: 'Parcela 12/12 - HB20',
        status: 'planned',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-edit_2027-02-25',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    // Edit installment value (1200 -> 1350), due day (25 -> 28), and paid count (9 -> 10 -> only 2 remaining)
    const edited: Vehicle = {
      ...financed,
      installment_value: 1350,
      payment_due_day: 28,
      installments_paid: 10,
    };

    const plan = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: edited,
      categorias,
      existingLancamentos: existing,
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    expect(plan.toCreate).toEqual([]);
    expect(plan.toUpdate).toHaveLength(2);
    expect(plan.toUpdate[0]).toEqual({
      id: 'plan_fin_v-fin-edit_2026-12-25',
      updates: {
        valor: 1350,
        data: '2026-12-28',
        observacao: 'Parcela 11/12 - HB20',
        categoria_id: 'cat-parcela',
      },
    });
    expect(plan.toUpdate[1]).toEqual({
      id: 'plan_fin_v-fin-edit_2027-01-25',
      updates: {
        valor: 1350,
        data: '2027-01-28',
        observacao: 'Parcela 12/12 - HB20',
        categoria_id: 'cat-parcela',
      },
    });
    expect(plan.toDeleteIds).toEqual(['plan_fin_v-fin-edit_2027-02-25']);

    // Applying the plan and re-running must be strictly idempotent
    const afterApply: Lancamento[] = existing
      .filter((i) => !plan.toDeleteIds.includes(i.id))
      .map((i) => {
        const u = plan.toUpdate.find((up) => up.id === i.id);
        return u ? { ...i, ...u.updates } : i;
      });

    const secondPlan = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: edited,
      categorias,
      existingLancamentos: afterApply,
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });
    expect(secondPlan).toEqual({ toCreate: [], toUpdate: [], toDeleteIds: [] });

    // Deactivating removes future planned entries only (never realized)
    const deactivatePlan = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: { ...edited, status: 'deactivated' },
      categorias,
      existingLancamentos: afterApply,
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });
    expect(deactivatePlan.toCreate).toEqual([]);
    expect(deactivatePlan.toUpdate).toEqual([]);
    expect(deactivatePlan.toDeleteIds).toEqual([
      'plan_fin_v-fin-edit_2026-12-25',
      'plan_fin_v-fin-edit_2027-01-25',
    ]);
  });

  it('feeds custo de ter only after planned installment/rental is confirmed realized without double counting', () => {
    const financed: Vehicle = {
      id: 'v-fin-cost',
      user_id: 'u1',
      name: 'HB20',
      plate: 'FIN-9999',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 1000,
      installment_value: 1200,
      installments_total: 36,
      installments_paid: 5,
      payment_due_day: 25,
      created_at: '2026-01-01T00:00:00Z',
    };

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [financed],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-19',
      monthsAhead: 3,
    });

    const entries: Lancamento[] = drafts.map((d) => ({
      id: d.docId,
      ...d.payload,
      categorias: categorias[1],
      created_at: '2026-12-19T00:00:00Z',
    }));

    const decEntries = entries.filter((e) => e.data.startsWith('2026-12'));
    const beforeConfirm = calculatePeriodCostBreakdown({
      periodLancamentos: decEntries,
      allLancamentos: entries,
      vehicles: [financed],
      categorias,
      todayStr: '2026-12-19',
    });
    expect(beforeConfirm.parcelaRealizada).toBe(0);
    expect(beforeConfirm.custoDeTerRealizado).toBe(0);
    expect(beforeConfirm.byVehicle['v-fin-cost'].nextPlannedInstallmentDate).toBe('2026-12-25');

    // Confirming December installment moves it into realized custo de ter
    const afterEntries = decEntries.map((e) => ({ ...e, status: 'realized' as const }));
    const afterConfirm = calculatePeriodCostBreakdown({
      periodLancamentos: afterEntries,
      allLancamentos: afterEntries,
      vehicles: [financed],
      categorias,
      todayStr: '2026-12-19',
    });
    expect(afterConfirm.parcelaRealizada).toBe(1200);
    expect(afterConfirm.custoDeTerRealizado).toBe(1200);
    expect(afterConfirm.custoDeRodar).toBe(0);
  });

  it('generates current month and next 3 months for financed vehicle when due day already passed (2026-12-22, due day 5), without duplicating past or existing months', () => {
    const financed: Vehicle = {
      id: 'v-fin-real',
      user_id: 'u1',
      name: 'Carro Financiado',
      plate: 'REA-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 10000,
      installment_value: 1284.57,
      installments_total: 36,
      installments_paid: 23,
      payment_due_day: 5,
      created_at: '2026-01-01T00:00:00Z',
    };

    const plan = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: financed,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });

    expect(plan.toUpdate).toEqual([]);
    expect(plan.toDeleteIds).toEqual([]);
    expect(plan.toCreate.map((d) => d.payload.data)).toEqual([
      '2026-12-05',
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
    expect(plan.toCreate.map((d) => d.payload.valor)).toEqual([
      1284.57,
      1284.57,
      1284.57,
      1284.57,
    ]);
    expect(plan.toCreate.map((d) => d.payload.observacao)).toEqual([
      'Parcela 24/36 - Carro Financiado',
      'Parcela 25/36 - Carro Financiado',
      'Parcela 26/36 - Carro Financiado',
      'Parcela 27/36 - Carro Financiado',
    ]);

    const saved: Lancamento[] = plan.toCreate.map((d) => ({
      id: d.docId,
      ...d.payload,
      created_at: '2026-12-22T12:00:00Z',
    }));

    // Re-running on save must produce zero duplicates
    const rerun = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: financed,
      categorias,
      existingLancamentos: saved,
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });
    expect(rerun).toEqual({ toCreate: [], toUpdate: [], toDeleteIds: [] });

    // Editing value updates current month (2026-12-05) and future planned entries in place
    const editedPlan = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: { ...financed, installment_value: 1300 },
      categorias,
      existingLancamentos: saved,
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });
    expect(editedPlan.toCreate).toEqual([]);
    expect(editedPlan.toDeleteIds).toEqual([]);
    expect(editedPlan.toUpdate).toHaveLength(4);
    expect(editedPlan.toUpdate[0].id).toBe('plan_fin_v-fin-real_2026-12-05');
    expect(editedPlan.toUpdate[0].updates.valor).toBe(1300);

    // Existing realized December entry prevents duplicating December and shifts numbering cleanly
    const withRealizedDec: Lancamento[] = [
      {
        id: 'real-nov',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-real',
        valor: 1284.57,
        data: '2026-11-05',
        observacao: 'Parcela 22/36 - Carro Financiado',
        status: 'realized',
        planned_source: 'vehicle_financing',
        created_at: '2026-11-05T10:00:00Z',
      },
      {
        id: 'real-dec',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-real',
        valor: 1284.57,
        data: '2026-12-05',
        observacao: 'Parcela 23/36 - Carro Financiado',
        status: 'realized',
        planned_source: 'vehicle_financing',
        created_at: '2026-12-05T10:00:00Z',
      },
    ];
    const planWithDecPaid = buildVehiclePlannedSyncPlan({
      userId: 'u1',
      vehicle: financed,
      categorias,
      existingLancamentos: withRealizedDec,
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });
    expect(planWithDecPaid.toCreate.map((d) => d.payload.data)).toEqual([
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
    expect(planWithDecPaid.toCreate.map((d) => d.payload.observacao)).toEqual([
      'Parcela 24/36 - Carro Financiado',
      'Parcela 25/36 - Carro Financiado',
      'Parcela 26/36 - Carro Financiado',
    ]);
    expect(planWithDecPaid.toDeleteIds).toEqual([]);
  });

  it('generates current month for monthly rented vehicle when due day already passed, without creating past months or violating contract_start_date', () => {
    const rented: Vehicle = {
      id: 'v-rent-dec',
      user_id: 'u1',
      name: 'Kwid Mensal',
      plate: 'KWD-2026',
      type: 'rented',
      ownership_type: 'rented',
      status: 'active',
      initial_odometer: 1000,
      contract_value: 2100,
      rental_billing_period: 'monthly',
      rental_due_day: 5,
      contract_start_date: '2026-10-01',
      created_at: '2026-10-01T00:00:00Z',
    };

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [rented],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });
    expect(drafts.map((d) => d.payload.data)).toEqual([
      '2026-12-05',
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);

    // Contract starting mid-December must NOT create 2026-12-05 before contract start
    const midDecStart: Vehicle = {
      ...rented,
      id: 'v-rent-mid',
      contract_start_date: '2026-12-15',
    };
    const midDrafts = generateMissingPlannedVehicleEntries({
      userId: 'u1',
      vehicles: [midDecStart],
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-22',
      monthsAhead: 3,
    });
    expect(midDrafts.map((d) => d.payload.data)).toEqual([
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
  });

  it('detects missing default categories for active financed and rented vehicles and generates Dec/2026-Mar/2027 entries once provided', () => {
    const financed: Vehicle = {
      id: 'v-fin-nocat',
      user_id: 'u-admin',
      name: 'Onix Admin',
      plate: 'ADM-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 10000,
      installment_value: 1284.57,
      installments_total: 36,
      installments_paid: 23,
      payment_due_day: 5,
      created_at: '2026-12-23T00:00:00Z',
    };
    const inactiveRented: Vehicle = {
      id: 'v-rent-off',
      user_id: 'u-admin',
      name: 'Antigo',
      plate: 'OLD-0001',
      type: 'rented',
      ownership_type: 'rented',
      status: 'deactivated',
      initial_odometer: 5000,
      contract_value: 2000,
      rental_billing_period: 'monthly',
      rental_due_day: 5,
      created_at: '2026-01-01T00:00:00Z',
    };

    const missing = getMissingVehiclePlannedCategoryDrafts({
      userId: 'u-admin',
      vehicles: [financed, inactiveRented],
      categorias: [],
      nowIso: '2026-12-23T12:00:00Z',
    });
    expect(missing.map((m) => m.docId)).toEqual(['u-admin_default_parcela_veiculo']);

    const drafts = generateMissingPlannedVehicleEntries({
      userId: 'u-admin',
      vehicles: [financed, inactiveRented],
      categorias: missing.map((m) => m.displayCategoria),
      existingLancamentos: [],
      todayStr: '2026-12-23',
      monthsAhead: 3,
    });
    expect(drafts.map((d) => d.payload.data)).toEqual([
      '2026-12-05',
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
    expect(drafts.map((d) => d.payload.observacao)).toEqual([
      'Parcela 24/36 - Onix Admin',
      'Parcela 25/36 - Onix Admin',
      'Parcela 26/36 - Onix Admin',
      'Parcela 27/36 - Onix Admin',
    ]);
  });

  it('explains step-by-step why a financed vehicle generates or skips planned entries', () => {
    const newFinanced: Vehicle = {
      id: 'v-fin-demo',
      user_id: 'u-demo',
      name: 'Demo Financiado',
      plate: 'DEM-2026',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 5000,
      installment_value: 900,
      installments_total: 24,
      installments_paid: 5,
      payment_due_day: 15,
      created_at: '2026-12-23T00:00:00Z',
    };

    const okDiag = explainVehiclePlannedGeneration({
      userId: 'u-demo',
      vehicle: newFinanced,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-23',
      monthsAhead: 3,
    });
    expect(okDiag.globalSkipReason).toBeNull();
    expect(okDiag.targetCategoryFound).toBe(true);
    expect(okDiag.skippedDates).toEqual([]);
    expect(okDiag.wouldCreateDates).toEqual([
      '2026-12-15',
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
    ]);

    const missingCatDiag = explainVehiclePlannedGeneration({
      userId: 'u-demo',
      vehicle: newFinanced,
      categorias: [],
      existingLancamentos: [],
      todayStr: '2026-12-23',
      monthsAhead: 3,
    });
    expect(missingCatDiag.globalSkipReason).toBe('missing_category');
    expect(missingCatDiag.targetCategoryFound).toBe(false);
    expect(missingCatDiag.wouldCreateDates).toEqual([]);

    const legacyWithoutOwnership: Vehicle = {
      ...newFinanced,
      id: 'v-legacy-no-ownership',
      ownership_type: undefined,
    };
    const legacyDiag = explainVehiclePlannedGeneration({
      userId: 'u-demo',
      vehicle: legacyWithoutOwnership,
      categorias,
      existingLancamentos: [],
      todayStr: '2026-12-23',
      monthsAhead: 3,
    });
    expect(legacyDiag.rawOwnershipType).toBeNull();
    expect(legacyDiag.resolvedOwnership).toBe('paid_off');
    expect(legacyDiag.globalSkipReason).toBe('paid_off_ownership');
    expect(legacyDiag.wouldCreateDates).toEqual([]);

    const withDecRealized: Lancamento[] = [
      {
        id: 'real-dec-demo',
        user_id: 'u-demo',
        tipo: 'despesa',
        categoria_id: 'cat-parcela',
        vehicle_id: 'v-fin-demo',
        valor: 900,
        data: '2026-12-10',
        observacao: 'Parcela paga manualmente',
        status: 'realized',
        created_at: '2026-12-10T10:00:00Z',
      },
    ];
    const skipMonthDiag = explainVehiclePlannedGeneration({
      userId: 'u-demo',
      vehicle: newFinanced,
      categorias,
      existingLancamentos: withDecRealized,
      todayStr: '2026-12-23',
      monthsAhead: 3,
    });
    expect(skipMonthDiag.globalSkipReason).toBeNull();
    expect(skipMonthDiag.skippedDates).toEqual([
      { dateStr: '2026-12-15', reason: 'existing_realized_month' },
    ]);
    expect(skipMonthDiag.wouldCreateDates).toEqual([
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
    ]);
  });
});
