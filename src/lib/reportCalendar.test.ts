import { describe, expect, it } from 'vitest';
import { Lancamento, WorkShift } from '@/types';
import {
  buildDayDetailSummary,
  buildWeekdayProfitSummary,
} from './reportCalendar';

function makeEntry(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    categoria_id: 'c1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    tipo: overrides.tipo || 'receita',
    valor: overrides.valor ?? 100,
    observacao: overrides.observacao ?? '',
    data: overrides.data || '2026-05-04', // Monday
    created_at: '2026-05-04T10:00:00Z',
    ...overrides,
  };
}

function makeShift(overrides: Partial<WorkShift>): WorkShift {
  return {
    id: overrides.id || 's1',
    user_id: 'u1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    date: overrides.date || '2026-05-04',
    type: overrides.type || 'work',
    start_time: overrides.start_time ?? '08:00',
    end_time: overrides.end_time ?? '16:30',
    ...overrides,
  } as WorkShift;
}

describe('reportCalendar', () => {
  it('computes Monday-to-Sunday average profit per worked day and ignores personal entries', () => {
    const entries: Lancamento[] = [
      // Monday 2026-05-04: profit = 300 - 100 = 200
      makeEntry({ id: 'm1', data: '2026-05-04', tipo: 'receita', valor: 300 }),
      makeEntry({ id: 'm2', data: '2026-05-04', tipo: 'despesa', valor: 100 }),
      // Monday 2026-05-11: profit = 400 - 0 = 400 -> Monday avg = 300 across 2 days
      makeEntry({ id: 'm3', data: '2026-05-11', tipo: 'receita', valor: 400 }),
      // Friday 2026-05-08: profit = 600 - 100 = 500 -> Friday avg = 500 across 1 day
      makeEntry({ id: 'f1', data: '2026-05-08', tipo: 'receita', valor: 600 }),
      makeEntry({ id: 'f2', data: '2026-05-08', tipo: 'despesa', valor: 100 }),
      // Wednesday 2026-05-06: personal only -> must NOT count as a worked day or expense
      makeEntry({ id: 'p1', data: '2026-05-06', tipo: 'pessoal', valor: 500 }),
    ];

    const summary = buildWeekdayProfitSummary(entries);
    expect(summary.days.map((d) => d.shortLabel)).toEqual([
      'Seg',
      'Ter',
      'Qua',
      'Qui',
      'Sex',
      'Sáb',
      'Dom',
    ]);
    expect(summary.workedDaysCount).toBe(3);
    expect(summary.totalProfit).toBe(1100);
    expect(summary.avgPerWorkedDay).toBeCloseTo(1100 / 3, 5);
    expect(summary.days[0]).toMatchObject({ shortLabel: 'Seg', daysCount: 2, avgProfit: 300 });
    expect(summary.days[2]).toMatchObject({ shortLabel: 'Qua', daysCount: 0, avgProfit: 0 });
    expect(summary.bestDay).toMatchObject({ shortLabel: 'Sex', avgProfit: 500 });
    expect(summary.worstDay).toMatchObject({ shortLabel: 'Seg', avgProfit: 300 });
  });

  it('leaves worstDay null when only one weekday has entries', () => {
    const summary = buildWeekdayProfitSummary([
      makeEntry({ id: 's1', data: '2026-05-09', tipo: 'receita', valor: 350 }), // Saturday
    ]);
    expect(summary.bestDay?.shortLabel).toBe('Sáb');
    expect(summary.worstDay).toBeNull();
  });

  it('builds enriched day detail with worked minutes, non-double-counted KM, vehicle filter, and sorted entries', () => {
    const entries: Lancamento[] = [
      makeEntry({ id: 'd1', vehicle_id: 'v1', data: '2026-05-08', tipo: 'despesa', valor: 120 }),
      makeEntry({ id: 'r1', vehicle_id: 'v1', data: '2026-05-08', tipo: 'receita', valor: 420, km_rodados: 180 }),
      makeEntry({ id: 'r2', vehicle_id: 'v2', data: '2026-05-08', tipo: 'receita', valor: 999, km_rodados: 300 }),
      makeEntry({ id: 'p1', vehicle_id: 'v1', data: '2026-05-08', tipo: 'pessoal', valor: 50, km_rodados: 40 }),
    ];
    const shifts: WorkShift[] = [
      makeShift({
        id: 'sh1',
        vehicle_id: 'v1',
        date: '2026-05-08',
        start_time: '08:00',
        end_time: '16:30', // 510 min
        start_odometer: 1000,
        end_odometer: 1210, // 210 km (> 180 km_rodados)
      }),
      makeShift({
        id: 'sh2',
        vehicle_id: 'v2',
        date: '2026-05-08',
        start_time: '09:00',
        end_time: '12:00',
        start_odometer: 500,
        end_odometer: 600,
      }),
    ];

    const detail = buildDayDetailSummary({
      date: new Date(2026, 4, 8),
      lancamentos: entries,
      workShifts: shifts,
      selectedVehicleId: 'v1',
    });

    expect(detail.revenue).toBe(420);
    expect(detail.expenses).toBe(120);
    expect(detail.personalTotal).toBe(50);
    expect(detail.profit).toBe(300);
    expect(detail.totalMinutes).toBe(510);
    expect(detail.shiftsCount).toBe(1);
    expect(detail.kmTotal).toBe(210);
    expect(detail.entries.map((e) => e.id)).toEqual(['r1', 'd1', 'p1']);
  });

  it('ignores planned entries in both weekday profit summary and day detail summary', () => {
    const entries: Lancamento[] = [
      makeEntry({ id: 'real_r', data: '2026-05-08', tipo: 'receita', valor: 300, status: 'realized' }),
      makeEntry({ id: 'real_d', data: '2026-05-08', tipo: 'despesa', valor: 100, status: 'realized' }),
      makeEntry({ id: 'plan_d', data: '2026-05-08', tipo: 'despesa', valor: 500, status: 'planned' }),
      makeEntry({ id: 'plan_r', data: '2026-05-11', tipo: 'receita', valor: 900, status: 'planned' }),
    ];

    const summary = buildWeekdayProfitSummary(entries);
    expect(summary.workedDaysCount).toBe(1);
    expect(summary.totalProfit).toBe(200);
    expect(summary.avgPerWorkedDay).toBe(200);

    const detail = buildDayDetailSummary({
      date: new Date(2026, 4, 8),
      lancamentos: entries,
      workShifts: [],
      selectedVehicleId: 'all',
    });
    expect(detail.revenue).toBe(300);
    expect(detail.expenses).toBe(100);
    expect(detail.profit).toBe(200);
    expect(detail.entries.map((e) => e.id)).toEqual(['real_r', 'real_d']);
  });
});
