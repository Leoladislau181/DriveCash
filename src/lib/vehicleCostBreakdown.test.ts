import { describe, expect, it } from 'vitest';
import {
  calculateCompoundDepreciationProjection,
  calculatePeriodCostBreakdown,
  classifyExpenseBucket,
  getPeriodMonthsFactor,
} from './vehicleCostBreakdown';
import { Categoria, Lancamento, Vehicle } from '@/types';

const categorias: Categoria[] = [
  { id: 'c-uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-fuel', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-maint', user_id: 'u1', nome: 'Manutenção', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-rent', user_id: 'u1', nome: 'Aluguel do Carro', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-parc', user_id: 'u1', nome: 'Parcela do Veículo', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-other', user_id: 'u1', nome: 'Lavagem', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
];

describe('classifyExpenseBucket', () => {
  const byId = new Map(categorias.map((c) => [c.id, c]));

  it('classifies rent and installment into ownership buckets and fuel/maintenance/others into running', () => {
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-rent' }, byId)).toBe('ownership_rental');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-parc' }, byId)).toBe('ownership_installment');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-other', planned_source: 'vehicle_rental' }, byId)).toBe('ownership_rental');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-other', planned_source: 'vehicle_financing' }, byId)).toBe('ownership_installment');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-fuel' }, byId)).toBe('running');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-maint' }, byId)).toBe('running');
    expect(classifyExpenseBucket({ tipo: 'despesa', categoria_id: 'c-other' }, byId)).toBe('running');
  });
});

describe('getPeriodMonthsFactor', () => {
  it('returns 1 for month, 12 for year, and proportional months for custom', () => {
    const start = new Date(2026, 11, 1);
    const end = new Date(2026, 11, 30);
    expect(getPeriodMonthsFactor({ filterType: 'month', start, end })).toBe(1);
    expect(getPeriodMonthsFactor({ filterType: 'year', start, end })).toBe(12);
    expect(getPeriodMonthsFactor({ filterType: 'custom', start, end })).toBeCloseTo(1, 5);
  });
});

describe('calculatePeriodCostBreakdown', () => {
  it('separates ganhos, custo de rodar, custo de ter (rent + installment + estimated depreciation) and keeps saldoRealizado untouched by depreciation', () => {
    const vehicles: Vehicle[] = [
      {
        id: 'v-paid',
        user_id: 'u1',
        name: 'Onix Quitado',
        plate: 'QTD-0001',
        type: 'own',
        ownership_type: 'paid_off',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 10000,
        estimated_value: 50000, // 1% = 500/month
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'v-fin',
        user_id: 'u1',
        name: 'HB20 Financiado',
        plate: 'FIN-0002',
        type: 'own',
        ownership_type: 'financed',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 5000,
        installment_value: 1200,
        installments_total: 48,
        installments_paid: 12,
        payment_due_day: 15,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'v-rent',
        user_id: 'u1',
        name: 'Kwid Alugado',
        plate: 'ALU-0003',
        type: 'rented',
        ownership_type: 'rented',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 1000,
        contract_value: 700,
        rental_billing_period: 'weekly',
        contract_km_limit: 5000,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];

    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c-uber', categorias: categorias[0], vehicle_id: 'v-paid', valor: 5000, data: '2026-12-05', observacao: '', created_at: '2026-12-05T10:00:00Z' },
      { id: 'd-fuel', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-fuel', categorias: categorias[1], vehicle_id: 'v-paid', valor: 800, data: '2026-12-06', observacao: '', created_at: '2026-12-06T10:00:00Z' },
      { id: 'd-maint', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-maint', categorias: categorias[2], vehicle_id: 'v-paid', valor: 200, data: '2026-12-07', observacao: '', created_at: '2026-12-07T10:00:00Z' },
      { id: 'd-rent', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-rent', categorias: categorias[3], vehicle_id: 'v-rent', valor: 700, data: '2026-12-08', observacao: '', planned_source: 'vehicle_rental', status: 'realized', created_at: '2026-12-08T10:00:00Z' },
      { id: 'd-parc', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: categorias[4], vehicle_id: 'v-fin', valor: 1200, data: '2026-12-10', observacao: '', planned_source: 'vehicle_financing', status: 'realized', created_at: '2026-12-10T10:00:00Z' },
      // Planned entries must be excluded from realized totals but detected as next due dates
      { id: 'p-parc', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: categorias[4], vehicle_id: 'v-fin', valor: 1200, data: '2027-01-15', observacao: 'Parcela 13/48', planned_source: 'vehicle_financing', status: 'planned', created_at: '2026-12-10T10:00:00Z' },
      { id: 'p-rent', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-rent', categorias: categorias[3], vehicle_id: 'v-rent', valor: 700, data: '2026-12-22', observacao: 'Aluguel semana', planned_source: 'vehicle_rental', status: 'planned', created_at: '2026-12-10T10:00:00Z' },
      { id: 'p-rev', user_id: 'u1', tipo: 'receita', categoria_id: 'c-uber', categorias: categorias[0], vehicle_id: 'v-paid', valor: 999, data: '2026-12-25', observacao: 'Previsto', status: 'planned', created_at: '2026-12-10T10:00:00Z' },
    ];

    const result = calculatePeriodCostBreakdown({
      periodLancamentos: entries,
      allLancamentos: entries,
      vehicles,
      categorias,
      depreciationPercent: 1,
      periodMonths: 1,
      todayStr: '2026-12-20',
    });

    expect(result.ganhos).toBe(5000);
    expect(result.custoDeRodar).toBe(1000); // fuel 800 + maint 200
    expect(result.aluguelRealizado).toBe(700);
    expect(result.parcelaRealizada).toBe(1200);
    expect(result.custoDeTerRealizado).toBe(1900);
    expect(result.depreciacaoEstimada).toBe(500); // 1% of 50000
    expect(result.custoDeTerTotal).toBe(2400); // 1900 + 500
    expect(result.resultadoOperacional).toBe(4000); // 5000 - 1000
    expect(result.resultadoFinal).toBe(1600); // 4000 - 2400
    // Cash balance ignores estimated depreciation completely
    expect(result.saldoRealizado).toBe(2100); // 5000 - (1000 + 1900)
    expect(result.hasOwnershipCost).toBe(true);
    expect(result.hasDepreciationEstimate).toBe(true);
    expect(result.hasPaidOffWithEstimatedValue).toBe(true);

    // Per-vehicle ownership details
    expect(result.byVehicle['v-paid'].estimatedValue).toBe(50000);
    expect(result.byVehicle['v-paid'].depreciationPeriod).toBe(500);

    expect(result.byVehicle['v-fin'].installmentsPaid).toBe(12);
    expect(result.byVehicle['v-fin'].installmentsRemaining).toBe(36);
    expect(result.byVehicle['v-fin'].remainingBalance).toBe(36 * 1200);
    expect(result.byVehicle['v-fin'].nextPlannedInstallmentDate).toBe('2027-01-15');
    expect(result.byVehicle['v-fin'].nextPlannedInstallmentValue).toBe(1200);

    expect(result.byVehicle['v-rent'].rentalInPeriod).toBe(700);
    expect(result.byVehicle['v-rent'].nextPlannedRentalDate).toBe('2026-12-22');
    expect(result.byVehicle['v-rent'].nextPlannedRentalValue).toBe(700);
    expect(result.byVehicle['v-rent'].contractKmLimit).toBe(5000);
  });

  it('zeroes estimated depreciation when depreciationPercent is 0 while keeping hasPaidOffWithEstimatedValue true', () => {
    const vehicles: Vehicle[] = [
      {
        id: 'v-paid',
        user_id: 'u1',
        name: 'Onix Quitado',
        plate: 'QTD-0001',
        type: 'own',
        ownership_type: 'paid_off',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 10000,
        estimated_value: 60000,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c-uber', categorias: categorias[0], vehicle_id: 'v-paid', valor: 2000, data: '2026-12-05', observacao: '', created_at: '2026-12-05T10:00:00Z' },
      { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-fuel', categorias: categorias[1], vehicle_id: 'v-paid', valor: 500, data: '2026-12-06', observacao: '', created_at: '2026-12-06T10:00:00Z' },
    ];

    const result = calculatePeriodCostBreakdown({
      periodLancamentos: entries,
      vehicles,
      categorias,
      depreciationPercent: 0,
    });

    expect(result.depreciacaoEstimada).toBe(0);
    expect(result.custoDeTerTotal).toBe(0);
    expect(result.hasPaidOffWithEstimatedValue).toBe(true);
    expect(result.hasDepreciationEstimate).toBe(false);
    expect(result.hasOwnershipCost).toBe(false);
    expect(result.resultadoOperacional).toBe(1500);
    expect(result.resultadoFinal).toBe(1500);
    expect(result.saldoRealizado).toBe(1500);
  });

  it('handles a vehicle without any ownership cost cleanly', () => {
    const vehicles: Vehicle[] = [
      {
        id: 'v-basic',
        user_id: 'u1',
        name: 'Gol Antigo',
        plate: 'BAS-0004',
        type: 'own',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 100000,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c-uber', categorias: categorias[0], vehicle_id: 'v-basic', valor: 1000, data: '2026-12-05', observacao: '', created_at: '2026-12-05T10:00:00Z' },
      { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-fuel', categorias: categorias[1], vehicle_id: 'v-basic', valor: 300, data: '2026-12-06', observacao: '', created_at: '2026-12-06T10:00:00Z' },
    ];

    const result = calculatePeriodCostBreakdown({
      periodLancamentos: entries,
      vehicles,
      categorias,
    });

    expect(result.hasOwnershipCost).toBe(false);
    expect(result.hasPaidOffWithEstimatedValue).toBe(false);
    expect(result.custoDeRodar).toBe(300);
    expect(result.custoDeTerTotal).toBe(0);
    expect(result.resultadoOperacional).toBe(700);
    expect(result.resultadoFinal).toBe(700);
    expect(result.saldoRealizado).toBe(700);
    expect(result.byVehicle['v-basic'].ownershipType).toBe('paid_off');
  });
});

describe('calculateCompoundDepreciationProjection', () => {
  it('applies declining-balance depreciation month by month (100k at 1%/month)', () => {
    const proj = calculateCompoundDepreciationProjection(100000, 1, 12);
    expect(proj.currentValue).toBe(100000);
    expect(proj.monthlyPercent).toBe(1);
    expect(proj.monthlyDepreciation).toBeCloseTo(1000, 2);
    expect(proj.monthByMonth).toHaveLength(12);
    expect(proj.monthByMonth[1].depreciation).toBeCloseTo(990, 2);
    expect(proj.monthByMonth[1].remainingValue).toBeCloseTo(98010, 2);
    expect(proj.monthByMonth[2].depreciation).toBeCloseTo(980.1, 2);
    expect(proj.projectedValue12Months).toBeCloseTo(100000 * Math.pow(0.99, 12), 4);
    expect(proj.totalDepreciation12Months).toBeCloseTo(100000 - proj.projectedValue12Months, 4);
  });

  it('zeroes depreciation and preserves value when monthly percent is 0', () => {
    const proj = calculateCompoundDepreciationProjection(100000, 0, 12);
    expect(proj.monthlyDepreciation).toBe(0);
    expect(proj.projectedValue12Months).toBe(100000);
    expect(proj.totalDepreciation12Months).toBe(0);
  });
});

describe('vehicle insurance in cost breakdown (no double counting)', () => {
  it('excludes unpaid planned insurance and discounts paid R$ 400 insurance exactly once in balance and resultadoFinal', () => {
    const catSeguro: Categoria = {
      id: 'c-seg',
      user_id: 'u1',
      nome: 'Seguro',
      tipo: 'despesa',
      is_deductible: true,
      created_at: '2026-01-01T00:00:00Z',
    };
    const allCats = [...categorias, catSeguro];
    const vehicles: Vehicle[] = [
      {
        id: 'v1',
        user_id: 'u1',
        name: 'Onix',
        plate: 'ABC-1234',
        type: 'own',
        ownership_type: 'paid_off',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 10000,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];
    const baseEntries: Lancamento[] = [
      {
        id: 'r1',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c-uber',
        categorias: categorias[0],
        vehicle_id: 'v1',
        valor: 2000,
        data: '2026-12-05',
        observacao: '',
        status: 'realized',
        created_at: '2026-12-05T10:00:00Z',
      },
      {
        id: 'd-fuel',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-fuel',
        categorias: categorias[1],
        vehicle_id: 'v1',
        valor: 300,
        data: '2026-12-06',
        observacao: '',
        status: 'realized',
        created_at: '2026-12-06T10:00:00Z',
      },
    ];

    // Unpaid planned R$ 400 insurance does NOT reduce saldoRealizado or custoDeTerRealizado
    const plannedSeg: Lancamento = {
      id: 'plan_ins_1',
      user_id: 'u1',
      tipo: 'despesa',
      categoria_id: 'c-seg',
      categorias: catSeguro,
      vehicle_id: 'v1',
      valor: 400,
      data: '2026-12-20',
      observacao: 'Seguro Porto',
      status: 'planned',
      planned_source: 'vehicle_insurance',
      planned_key: 'insurance_ins1_2026-12',
      created_at: '2026-12-01T00:00:00Z',
    };

    const beforePaid = calculatePeriodCostBreakdown({
      periodLancamentos: [...baseEntries, plannedSeg],
      vehicles,
      categorias: allCats,
    });
    expect(beforePaid.seguroRealizado).toBe(0);
    expect(beforePaid.custoDeTerRealizado).toBe(0);
    expect(beforePaid.saldoRealizado).toBe(1700);
    expect(beforePaid.resultadoOperacional).toBe(1700);
    expect(beforePaid.resultadoFinal).toBe(1700);

    // After marking as paid, balance drops R$ 400 ONCE and resultadoFinal drops R$ 400 ONCE
    const paidSeg: Lancamento = { ...plannedSeg, status: 'realized' };
    const afterPaid = calculatePeriodCostBreakdown({
      periodLancamentos: [...baseEntries, paidSeg],
      vehicles,
      categorias: allCats,
    });
    expect(afterPaid.custoDeRodar).toBe(300); // NOT in custoDeRodar
    expect(afterPaid.seguroRealizado).toBe(400);
    expect(afterPaid.custoDeTerRealizado).toBe(400);
    expect(afterPaid.saldoRealizado).toBe(1300); // 2000 - 300 - 400
    expect(afterPaid.resultadoOperacional).toBe(1700); // 2000 - 300
    expect(afterPaid.resultadoFinal).toBe(1300); // 1700 - 400 (NOT discounted twice!)
  });
});



