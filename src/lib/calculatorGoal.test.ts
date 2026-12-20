import { describe, expect, it } from 'vitest';
import {
  calculateGoalProgressStatus,
  getGoalPeriodSummary,
  parseGoalDateInput,
} from './calculatorGoal';

describe('calculateGoalProgressStatus', () => {
  it('returns 0% when there is no activity yet even if fixed costs exist', () => {
    const status = calculateGoalProgressStatus({
      realGross: 0,
      realTotalCost: 150,
      profitGoal: 1000,
      hasActivity: false,
    });

    expect(status).toEqual({
      barColor: 'bg-amber-500',
      barWidth: 0,
      barLabelPercent: '0',
    });
  });

  it('scales negative profit against profitGoal instead of defaulting to -100%', () => {
    const status = calculateGoalProgressStatus({
      realGross: 500,
      realTotalCost: 543,
      profitGoal: 1000,
      hasActivity: true,
    });

    expect(status.barColor).toBe('bg-red-500');
    expect(status.barLabelPercent).toBe('-4');
    expect(status.barWidth).toBeCloseTo(4.3, 1);
  });

  it('caps negative status at -100% only when net loss meets or exceeds profitGoal', () => {
    const status = calculateGoalProgressStatus({
      realGross: 0,
      realTotalCost: 1200,
      profitGoal: 1000,
      hasActivity: true,
    });

    expect(status).toEqual({
      barColor: 'bg-red-500',
      barWidth: 100,
      barLabelPercent: '-100',
    });
  });

  it('never renders -0% for tiny losses', () => {
    const status = calculateGoalProgressStatus({
      realGross: 100,
      realTotalCost: 101,
      profitGoal: 1000,
      hasActivity: true,
    });

    expect(status.barLabelPercent).toBe('0');
  });

  it('shows amber progress below 100% and emerald when profit goal is met', () => {
    const partial = calculateGoalProgressStatus({
      realGross: 800,
      realTotalCost: 300,
      profitGoal: 1000,
      hasActivity: true,
    });
    expect(partial).toEqual({
      barColor: 'bg-amber-500',
      barWidth: 50,
      barLabelPercent: '50',
    });

    const met = calculateGoalProgressStatus({
      realGross: 1500,
      realTotalCost: 300,
      profitGoal: 1000,
      hasActivity: true,
    });
    expect(met).toEqual({
      barColor: 'bg-emerald-500',
      barWidth: 100,
      barLabelPercent: '120',
    });
  });
});

describe('goal date helpers', () => {
  it('parses YYYY-MM-DD strictly at local noon without timezone shifting', () => {
    const d = parseGoalDateInput('2026-12-20');
    expect(d).not.toBeNull();
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(11);
    expect(d?.getDate()).toBe(20);
    expect(d?.getHours()).toBe(12);

    expect(parseGoalDateInput('')).toBeNull();
    expect(parseGoalDateInput('2026-02-30')).toBeNull();
    expect(parseGoalDateInput('20/12/2026')).toBeNull();
  });

  it('computes exact weekly (7 days) and monthly (30 days) period summaries from any chosen start date', () => {
    const weekly = getGoalPeriodSummary('2026-12-20', 'weekly');
    expect(weekly?.startDateStr).toBe('2026-12-20');
    expect(weekly?.endDateStr).toBe('2026-12-26');
    expect(weekly?.durationDays).toBe(7);

    const monthly = getGoalPeriodSummary('2026-12-20', 'monthly');
    expect(monthly?.startDateStr).toBe('2026-12-20');
    expect(monthly?.endDateStr).toBe('2027-01-18');
    expect(monthly?.durationDays).toBe(30);

    expect(getGoalPeriodSummary('invalid', 'weekly')).toBeNull();
  });
});

import type { CalculatorGoal, Lancamento, Vehicle } from '@/types';
import {
  calculateSimulationMetrics,
  convertMonthlyToPeriodCost,
  convertWeeklyToPeriodCost,
  DEFAULT_MAINTENANCE_RESERVE_PER_KM,
  DEFAULT_MONTHLY_DEPRECIATION_PERCENT,
  resolveFlexFuelDefaults,
  resolveGoalSnapshotTrackingCosts,
  resolveVehicleCostDefaults,
} from './calculatorGoal';

describe('resolveVehicleCostDefaults & period conversions', () => {
  it('converts monthly/weekly costs accurately using the 7/30 ratio', () => {
    expect(convertMonthlyToPeriodCost(3000, 'monthly')).toBe(3000);
    expect(convertMonthlyToPeriodCost(3000, 'weekly')).toBeCloseTo(700, 5);
    expect(convertWeeklyToPeriodCost(700, 'weekly')).toBe(700);
    expect(convertWeeklyToPeriodCost(700, 'monthly')).toBeCloseTo(3000, 5);
  });

  it('handles rented vehicles with weekly and monthly rental billing periods', () => {
    const weeklyRented = resolveVehicleCostDefaults(
      {
        type: 'rented',
        ownership_type: 'rented',
        contract_value: 700,
        rental_billing_period: 'weekly',
      },
      'weekly',
    );
    expect(weeklyRented.fieldLabel).toBe('Aluguel (por semana)');
    expect(weeklyRented.periodValue).toBe(700);
    expect(weeklyRented.defaultMaintenanceReservePerKm).toBe(0);

    const weeklyRentedAsMonthly = resolveVehicleCostDefaults(
      {
        type: 'rented',
        ownership_type: 'rented',
        contract_value: 700,
        rental_billing_period: 'weekly',
      },
      'monthly',
    );
    expect(weeklyRentedAsMonthly.fieldLabel).toBe('Aluguel (por mês)');
    expect(weeklyRentedAsMonthly.periodValue).toBeCloseTo(3000, 5);

    const monthlyRentedAsWeekly = resolveVehicleCostDefaults(
      {
        type: 'rented',
        ownership_type: 'rented',
        contract_value: 3000,
        rental_billing_period: 'monthly',
      },
      'weekly',
    );
    expect(monthlyRentedAsWeekly.periodValue).toBeCloseTo(700, 5);
  });

  it('uses monthly installment for financed vehicles and pro-rata in weekly mode', () => {
    const financedMonthly = resolveVehicleCostDefaults(
      {
        type: 'own',
        ownership_type: 'financed',
        installment_value: 1500,
        maintenance_reserve: 0.2,
      },
      'monthly',
    );
    expect(financedMonthly.fieldLabel).toBe('Parcela (mensal)');
    expect(financedMonthly.periodValue).toBe(1500);
    expect(financedMonthly.defaultMaintenanceReservePerKm).toBe(0.2);

    const financedWeekly = resolveVehicleCostDefaults(
      {
        type: 'own',
        ownership_type: 'financed',
        installment_value: 1500,
      },
      'weekly',
    );
    expect(financedWeekly.fieldLabel).toBe('Parcela (rateio semanal)');
    expect(financedWeekly.periodValue).toBeCloseTo(350, 5);
    expect(financedWeekly.defaultMaintenanceReservePerKm).toBe(DEFAULT_MAINTENANCE_RESERVE_PER_KM);
  });

  it('calculates estimated depreciation for paid_off vehicles with default 1%, custom %, and zeroable 0%', () => {
    const defaultDep = resolveVehicleCostDefaults(
      {
        type: 'own',
        ownership_type: 'paid_off',
        estimated_value: 60000,
      },
      'monthly',
    );
    expect(DEFAULT_MONTHLY_DEPRECIATION_PERCENT).toBe(1);
    expect(defaultDep.fieldLabel).toBe('Depreciação estimada (mensal)');
    expect(defaultDep.periodValue).toBeCloseTo(600, 5);
    expect(defaultDep.isEstimatedDepreciation).toBe(true);
    expect(defaultDep.helperText).toContain('Pode ajustar ou zerar');

    const customDepWeekly = resolveVehicleCostDefaults(
      {
        type: 'own',
        ownership_type: 'paid_off',
        estimated_value: 60000,
      },
      'weekly',
      0.5,
    );
    expect(customDepWeekly.periodValue).toBeCloseTo((300 / 30) * 7, 5);

    const zeroDep = resolveVehicleCostDefaults(
      {
        type: 'own',
        ownership_type: 'paid_off',
        estimated_value: 60000,
      },
      'monthly',
      0,
    );
    expect(zeroDep.periodValue).toBe(0);
  });
});

describe('calculateSimulationMetrics', () => {
  it('separates break-even and target prices with exact difference equal to profit goal per km', () => {
    const result = calculateSimulationMetrics({
      mode: 'weekly',
      days: 5,
      kmPerDay: 100,
      profitGoal: 500,
      fuelPrice: 6,
      consumption: 12,
      vehicleCostPeriod: 350,
      maintenanceReservePerKm: 0.15,
      otherFixedMonthly: 300, // 70/week
    });

    expect(result.totalKm).toBe(500);
    expect(result.fuelCost).toBeCloseTo(250, 5);
    expect(result.maintenanceCost).toBeCloseTo(75, 5);
    expect(result.otherFixedPeriod).toBeCloseTo(70, 5);
    expect(result.fixedCost).toBeCloseTo(420, 5);
    expect(result.totalCosts).toBeCloseTo(745, 5);
    expect(result.totalRevenueNeeded).toBeCloseTo(1245, 5);
    expect(result.breakEvenPricePerKm).toBeCloseTo(745 / 500, 5);
    expect(result.targetPricePerKm).toBeCloseTo(1245 / 500, 5);
    expect(result.targetPricePerKm - result.breakEvenPricePerKm).toBeCloseTo(500 / 500, 5);
    expect(result.breakEvenPricePerKm).toBeLessThan(result.targetPricePerKm);
  });

  it('recalculates immediately when maintenance reserve changes', () => {
    const lowReserve = calculateSimulationMetrics({
      mode: 'weekly',
      days: 5,
      kmPerDay: 100,
      profitGoal: 500,
      fuelPrice: 6,
      consumption: 12,
      vehicleCostPeriod: 0,
      maintenanceReservePerKm: 0.1,
      otherFixedMonthly: 0,
    });
    const highReserve = calculateSimulationMetrics({
      mode: 'weekly',
      days: 5,
      kmPerDay: 100,
      profitGoal: 500,
      fuelPrice: 6,
      consumption: 12,
      vehicleCostPeriod: 0,
      maintenanceReservePerKm: 0.3,
      otherFixedMonthly: 0,
    });

    expect(highReserve.maintenanceCost - lowReserve.maintenanceCost).toBeCloseTo(100, 5);
    expect(highReserve.breakEvenPricePerKm - lowReserve.breakEvenPricePerKm).toBeCloseTo(0.2, 5);
    expect(highReserve.targetPricePerKm - lowReserve.targetPricePerKm).toBeCloseTo(0.2, 5);
  });
});

describe('resolveGoalSnapshotTrackingCosts', () => {
  it('uses snapshot values so later vehicle cadastro changes do not silently alter goal tracking', () => {
    const snapshotGoal: CalculatorGoal = {
      id: 'g1',
      user_id: 'u1',
      vehicle_id: 'v1',
      mode: 'monthly',
      days_per_week: 22,
      km_per_day: 100,
      profit_goal: 3000,
      fuel_price: 6,
      consumption: 12,
      other_fixed: 200,
      min_price_per_km: 3.1,
      total_revenue_needed: 6820,
      daily_gross_target: 310,
      start_date: '2026-12-01',
      end_date: '2026-12-30',
      created_at: '2026-12-01T00:00:00Z',
      ownership_type_snapshot: 'financed',
      vehicle_cost_period: 1200,
      maintenance_reserve_per_km: 0.15,
      break_even_price_per_km: 1.74,
    };

    const mutatedVehicle: Vehicle = {
      id: 'v1',
      user_id: 'u1',
      name: 'HB20',
      plate: 'ABC-1234',
      type: 'rented',
      ownership_type: 'rented',
      status: 'active',
      initial_odometer: 0,
      contract_value: 3500,
      maintenance_reserve: 0.4,
      created_at: '2026-01-01T00:00:00Z',
    };

    const tracking = resolveGoalSnapshotTrackingCosts(snapshotGoal, mutatedVehicle);
    expect(tracking.usesSnapshot).toBe(true);
    expect(tracking.vehicleCostPeriod).toBe(1200);
    expect(tracking.maintenanceReservePerKm).toBe(0.15);
    expect(tracking.periodFixedCost).toBe(1400);
    expect(tracking.breakEvenPricePerKm).toBe(1.74);
  });
});

describe('resolveFlexFuelDefaults', () => {
  it('picks distinct latest prices per fuel type and falls back cleanly to overall consumption', () => {
    const entries: Lancamento[] = [
      {
        id: 'l1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v1',
        valor: 240,
        data: '2026-12-10',
        observacao: 'Gasolina',
        fuel_liters: 40,
        fuel_price_per_liter: 6.0,
        fuel_type: 'gasolina',
        odometer: 10000,
        is_full_tank: true,
        created_at: '2026-12-10T00:00:00Z',
      },
      {
        id: 'l2',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v1',
        valor: 160,
        data: '2026-12-12',
        observacao: 'Etanol',
        fuel_liters: 40,
        fuel_price_per_liter: 4.0,
        fuel_type: 'etanol',
        odometer: 10360,
        is_full_tank: true,
        created_at: '2026-12-12T00:00:00Z',
      },
      {
        id: 'l3',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v1',
        valor: 248,
        data: '2026-12-15',
        observacao: 'Gasolina',
        fuel_liters: 40,
        fuel_price_per_liter: 6.2,
        fuel_type: 'gasolina',
        odometer: 10840,
        is_full_tank: true,
        created_at: '2026-12-15T00:00:00Z',
      },
    ];

    const defaults = resolveFlexFuelDefaults({ initial_odometer: 10000 }, entries);
    expect(defaults.gasolina.price).toBe(6.2);
    expect(defaults.etanol.price).toBe(4.0);
    expect(defaults.gasolina.consumption).toBeGreaterThan(0);
    expect(defaults.etanol.consumption).toBeGreaterThan(0);
  });
});

