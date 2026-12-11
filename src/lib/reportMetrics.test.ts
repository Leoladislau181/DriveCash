import { describe, expect, it } from 'vitest';
import { Lancamento, WorkShift } from '@/types';
import { getReportDateRange, ReportPeriodState } from './reportFilters';
import {
  buildMonthlyComparisonSeries,
  buildPeriodReportChartSeries,
  buildProductivityChartSeries,
  calculatePercentDelta,
  calculatePeriodEfficiency,
  calculatePointDelta,
  getPreviousReportDateRange,
} from './reportMetrics';

function makeLancamento(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    categoria_id: 'c1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    tipo: overrides.tipo || 'receita',
    valor: overrides.valor ?? 100,
    descricao: 'Teste',
    data: overrides.data || '2026-05-10',
    ...overrides,
  } as Lancamento;
}

function makeShift(overrides: Partial<WorkShift>): WorkShift {
  return {
    id: overrides.id || 's1',
    user_id: 'u1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    date: overrides.date || '2026-05-10',
    type: overrides.type || 'work',
    start_time: overrides.start_time ?? '08:00',
    end_time: overrides.end_time ?? '16:00',
    ...overrides,
  } as WorkShift;
}

describe('reportMetrics', () => {
  it('derives previous month, previous year, and matching-length custom ranges', () => {
    const monthState: ReportPeriodState = {
      filterType: 'month',
      selectedMonth: '2026-01',
      selectedYear: '2026',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    };
    const prevMonth = getPreviousReportDateRange(monthState, getReportDateRange(monthState));
    expect(prevMonth.start.getFullYear()).toBe(2025);
    expect(prevMonth.start.getMonth()).toBe(11);
    expect(prevMonth.end.getDate()).toBe(31);
    expect(prevMonth.shortLabel).toBe('dez/25');

    const yearState: ReportPeriodState = {
      ...monthState,
      filterType: 'year',
      selectedYear: '2026',
    };
    const prevYear = getPreviousReportDateRange(yearState, getReportDateRange(yearState));
    expect(prevYear.start.getFullYear()).toBe(2025);
    expect(prevYear.end.getFullYear()).toBe(2025);
    expect(prevYear.shortLabel).toBe('2025');

    const customState: ReportPeriodState = {
      ...monthState,
      filterType: 'custom',
      startDate: '2026-05-11',
      endDate: '2026-05-15', // 5 inclusive days
    };
    const prevCustom = getPreviousReportDateRange(customState, getReportDateRange(customState));
    expect(prevCustom.label).toBe('06/05/2026 a 10/05/2026');
    expect(prevCustom.shortLabel).toBe('período ant.');
  });

  it('computes percentage deltas cleanly including zero baseline and negative turnaround', () => {
    expect(calculatePercentDelta(120, 100)).toMatchObject({
      percent: 20,
      direction: 'up',
      formatted: '+20%',
    });
    expect(calculatePercentDelta(87.5, 100)).toMatchObject({
      percent: -12.5,
      direction: 'down',
      formatted: '-12,5%',
    });
    expect(calculatePercentDelta(0, 0)).toMatchObject({
      percent: 0,
      direction: 'neutral',
      formatted: '0%',
    });
    expect(calculatePercentDelta(500, 0)).toMatchObject({
      percent: null,
      direction: 'up',
      hasBaseline: false,
      formatted: 'Novo',
    });
    // From -100 profit to +100 profit is +200%
    expect(calculatePercentDelta(100, -100)).toMatchObject({
      percent: 200,
      direction: 'up',
      formatted: '+200%',
    });
  });

  it('computes margin percentage-point deltas', () => {
    expect(calculatePointDelta(62.5, 60)).toMatchObject({
      points: 2.5,
      direction: 'up',
      formatted: '+2,5 p.p.',
    });
    expect(calculatePointDelta(40, 45)).toMatchObject({
      points: -5,
      direction: 'down',
      formatted: '-5 p.p.',
    });
  });

  it('calculates profit margin and per-KM indicators while excluding personal expenses and avoiding KM double-counting', () => {
    const range = { start: new Date(2026, 4, 1), end: new Date(2026, 4, 31) };
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 1000, km_rodados: 400, data: '2026-05-05' }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 300, data: '2026-05-05' }),
      makeLancamento({ id: 'p1', tipo: 'pessoal', valor: 999, km_rodados: 500, data: '2026-05-06' }),
    ];
    const shifts: WorkShift[] = [
      makeShift({ id: 's1', date: '2026-05-05', start_odometer: 10000, end_odometer: 10500 }),
    ];

    const summary = calculatePeriodEfficiency({
      lancamentos,
      workShifts: shifts,
      start: range.start,
      end: range.end,
      selectedVehicleId: 'all',
    });

    expect(summary.receitas).toBe(1000);
    expect(summary.despesas).toBe(300); // personal 999 excluded
    expect(summary.lucroLiquido).toBe(700);
    expect(summary.margemLucro).toBe(70);
    expect(summary.kmTotal).toBe(500); // max(shiftKm=500, lancamentoKm=400), personal KM excluded
    expect(summary.kmSource).toBe('shifts');
    expect(summary.ganhoPorKm).toBe(2);
    expect(summary.custoPorKm).toBe(0.6);
    expect(summary.lucroPorKm).toBe(1.4);
    expect(summary.totalHours).toBe(8);
    expect(summary.ganhoPorHora).toBe(125);
  });

  it('excludes Uso Pessoal entries from monthly and period chart series', () => {
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 800, data: '2026-05-02' }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 250, data: '2026-05-02' }),
      makeLancamento({ id: 'p1', tipo: 'pessoal', valor: 400, data: '2026-05-02' }),
    ];

    const monthly = buildMonthlyComparisonSeries(lancamentos, {
      monthsCount: 1,
      selectedVehicleId: 'all',
      anchorDate: new Date(2026, 4, 15),
    });
    expect(monthly).toHaveLength(1);
    expect(monthly[0].Receitas).toBe(800);
    expect(monthly[0].Despesas).toBe(250);

    const daily = buildPeriodReportChartSeries(
      lancamentos,
      { start: new Date(2026, 4, 1), end: new Date(2026, 4, 5) },
      new Date(2026, 4, 20),
    );
    const totalDespesasDaily = daily.reduce((sum, p) => sum + p.Despesas, 0);
    expect(totalDespesasDaily).toBe(250);

    const yearly = buildPeriodReportChartSeries(
      lancamentos,
      { start: new Date(2026, 0, 1), end: new Date(2026, 11, 31) },
      new Date(2026, 4, 20),
    );
    expect(yearly).toHaveLength(12);
    expect(yearly[4].Receitas).toBe(800);
    expect(yearly[4].Despesas).toBe(250);
  });

  it('filters worked-hours productivity chart series by selected vehicle', () => {
    const shifts: WorkShift[] = [
      makeShift({ id: 's1', vehicle_id: 'v1', date: '2026-05-02', start_time: '08:00', end_time: '12:00' }),
      makeShift({ id: 's2', vehicle_id: 'v2', date: '2026-05-02', start_time: '13:00', end_time: '20:00' }),
    ];
    const range = { start: new Date(2026, 4, 1), end: new Date(2026, 4, 3) };

    const allVehicles = buildProductivityChartSeries(shifts, range, 'all', new Date(2026, 4, 10));
    const vehicleOne = buildProductivityChartSeries(shifts, range, 'v1', new Date(2026, 4, 10));
    const vehicleTwo = buildProductivityChartSeries(shifts, range, 'v2', new Date(2026, 4, 10));

    expect(allVehicles[1].Horas).toBe(11);
    expect(vehicleOne[1].Horas).toBe(4);
    expect(vehicleTwo[1].Horas).toBe(7);
  });
});
