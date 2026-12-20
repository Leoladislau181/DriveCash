import { describe, expect, it } from 'vitest';
import type { Categoria, Lancamento, Vehicle } from '@/types';
import {
  calculateBalanceBreakdown,
  generateMissingPlannedVehicleEntries,
  getFinancingInstallmentAdjustment,
  getFuturePlannedLancamentosForVehicle,
  getNextPaidInstallments,
  getPreviousPaidInstallments,
  getUpcomingPlannedTransactions,
  isPlannedLancamento,
  isRealizedLancamento,
  resolveLancamentoStatus,
  shouldIncrementPaidInstallmentOnConfirm,
  suggestStatusForDate,
} from './plannedTransactions';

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
});
