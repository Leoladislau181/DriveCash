import { describe, expect, it } from 'vitest';
import { CalculatorGoal, Lancamento, WorkShift } from '@/types';
import {
  allocateRevenuesToShifts,
  buildShiftTimeBandBreakdown,
  calculateLiveShiftElapsedSeconds,
  calculatePausedExtraMinutes,
  calculateShiftDistanceKm,
  calculateShiftGrossMinutes,
  calculateShiftNetMinutes,
  classifyShiftTimeBand,
  findActiveWorkShift,
  formatElapsedSecondsClock,
  formatGoalInputValue,
  formatMinutesDuration,
  getActiveCalculatorGoalForVehicle,
  getDateVehicleRevenueTotal,
  getVehicleCurrentOdometer,
  isOvernightShift,
  splitShiftAcrossTimeBands,
} from './workShifts';

function makeShift(overrides: Partial<WorkShift>): WorkShift {
  return {
    id: overrides.id || 's1',
    user_id: 'u1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    type: overrides.type || 'work',
    date: overrides.date || '2026-12-13',
    start_time: overrides.start_time ?? '10:00',
    end_time: overrides.end_time,
    created_at: overrides.created_at || '2026-12-13T10:00:00Z',
    ...overrides,
  };
}

function makeLancamento(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    tipo: overrides.tipo || 'receita',
    categoria_id: overrides.categoria_id || 'c1',
    valor: overrides.valor ?? 30,
    data: overrides.data || '2026-12-13',
    observacao: overrides.observacao || '',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    created_at: overrides.created_at || '2026-12-13T18:00:00Z',
    ...overrides,
  };
}

describe('workShifts allocation & duration logic', () => {
  it('computes regular, overnight, and paused shift durations accurately', () => {
    const regular = makeShift({ start_time: '10:00', end_time: '11:30' });
    expect(calculateShiftGrossMinutes(regular)).toBe(90);
    expect(calculateShiftNetMinutes(regular)).toBe(90);
    expect(isOvernightShift(regular)).toBe(false);

    const overnight = makeShift({ start_time: '22:00', end_time: '03:30', pause_duration_minutes: 30 });
    expect(isOvernightShift(overnight)).toBe(true);
    expect(calculateShiftGrossMinutes(overnight)).toBe(330);
    expect(calculateShiftNetMinutes(overnight)).toBe(300);

    const excessivePause = makeShift({ start_time: '08:00', end_time: '09:00', pause_duration_minutes: 120 });
    expect(calculateShiftNetMinutes(excessivePause)).toBe(0);

    expect(formatMinutesDuration(90)).toBe('1h 30m');
    expect(formatMinutesDuration(45)).toBe('45m');
    expect(formatMinutesDuration(120)).toBe('2h');
  });

  it('computes shift distance from odometer pair or legacy manual KM', () => {
    expect(calculateShiftDistanceKm({ start_odometer: 10000, end_odometer: 10120 })).toBe(120);
    expect(calculateShiftDistanceKm({ odometer: 85.5 })).toBe(85.5);
    expect(calculateShiftDistanceKm({ start_odometer: 10100, end_odometer: 10050, odometer: 40 })).toBe(40);
  });

  it('automatically links standalone revenue to a matching (date + vehicle) shift and ignores expenses', () => {
    const shifts: WorkShift[] = [
      makeShift({ id: 's1', date: '2026-12-13', vehicle_id: 'v1', start_time: '10:00', end_time: '11:30' }),
    ];
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 30, data: '2026-12-13', vehicle_id: 'v1' }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 200, data: '2026-12-13', vehicle_id: 'v1' }),
      makeLancamento({ id: 'p1', tipo: 'pessoal', valor: 50, data: '2026-12-13', vehicle_id: 'v1' }),
      makeLancamento({ id: 'r_other_car', tipo: 'receita', valor: 500, data: '2026-12-13', vehicle_id: 'v2' }),
    ];

    const result = allocateRevenuesToShifts({ workShifts: shifts, lancamentos });

    expect(result.byShiftId.s1.allocatedRevenue).toBe(30);
    expect(result.byShiftId.s1.hourlyRate).toBe(20);
    expect(result.byShiftId.s1.wasProportionallySplit).toBe(false);
    expect(result.totals.totalAllocatedRevenue).toBe(30);
    expect(result.totals.hourlyRate).toBe(20);
  });

  it('splits revenues proportionally across 2+ shifts on the same day and vehicle based on net worked time', () => {
    const shifts: WorkShift[] = [
      // 2h worked (120 min) -> 1/3 of 6h
      makeShift({ id: 's_morning', date: '2026-12-13', vehicle_id: 'v1', start_time: '08:00', end_time: '10:00' }),
      // 4h30 gross - 30m pause = 4h worked (240 min) -> 2/3 of 6h
      makeShift({
        id: 's_night',
        date: '2026-12-13',
        vehicle_id: 'v1',
        start_time: '18:00',
        end_time: '22:30',
        pause_duration_minutes: 30,
      }),
    ];
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 180, data: '2026-12-13', vehicle_id: 'v1' }),
      makeLancamento({ id: 'r2', tipo: 'receita', valor: 120, data: '2026-12-13', vehicle_id: 'v1' }),
    ];

    const result = allocateRevenuesToShifts({ workShifts: shifts, lancamentos });

    expect(result.byShiftId.s_morning.allocatedRevenue).toBeCloseTo(100, 6);
    expect(result.byShiftId.s_morning.hourlyRate).toBeCloseTo(50, 6);
    expect(result.byShiftId.s_morning.wasProportionallySplit).toBe(true);
    expect(result.byShiftId.s_morning.siblingShiftsCount).toBe(2);

    expect(result.byShiftId.s_night.allocatedRevenue).toBeCloseTo(200, 6);
    expect(result.byShiftId.s_night.hourlyRate).toBeCloseTo(50, 6);
    expect(result.byShiftId.s_night.wasProportionallySplit).toBe(true);

    expect(result.totals.totalHours).toBe(6);
    expect(result.totals.totalAllocatedRevenue).toBeCloseTo(300, 6);
  });

  it('keeps vehicles isolated when filtering or when multiple vehicles work on the same date', () => {
    const shifts: WorkShift[] = [
      makeShift({ id: 's_car', date: '2026-12-13', vehicle_id: 'car1', start_time: '08:00', end_time: '12:00' }),
      makeShift({ id: 's_moto', date: '2026-12-13', vehicle_id: 'moto1', start_time: '18:00', end_time: '22:00' }),
    ];
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r_car', tipo: 'receita', valor: 240, data: '2026-12-13', vehicle_id: 'car1' }),
      makeLancamento({ id: 'r_moto', tipo: 'receita', valor: 160, data: '2026-12-13', vehicle_id: 'moto1' }),
    ];

    const allResult = allocateRevenuesToShifts({ workShifts: shifts, lancamentos, selectedVehicleId: 'all' });
    expect(allResult.byShiftId.s_car.allocatedRevenue).toBe(240);
    expect(allResult.byShiftId.s_moto.allocatedRevenue).toBe(160);
    expect(allResult.totals.totalAllocatedRevenue).toBe(400);

    const carOnly = allocateRevenuesToShifts({ workShifts: shifts, lancamentos, selectedVehicleId: 'car1' });
    expect(carOnly.allocations).toHaveLength(1);
    expect(carOnly.totals.totalAllocatedRevenue).toBe(240);
    expect(carOnly.totals.totalHours).toBe(4);
  });

  it('tracks live running, paused, and overnight shift timer states cleanly', () => {
    const closedShift = makeShift({
      id: 'closed',
      status: 'closed',
      start_time: '08:00',
      end_time: '10:00',
    });
    const openShift = makeShift({
      id: 'running',
      date: '2026-12-13',
      start_time: '22:00:00',
      status: 'open',
      pause_duration_minutes: 15,
    });
    expect(findActiveWorkShift([closedShift, openShift])?.id).toBe('running');

    // At 2026-12-14 00:30:05 local time -> 2h30m05s gross - 15m pause = 2h15m05s (8105s)
    const nowOvernight = new Date(2026, 11, 14, 0, 30, 5, 0).getTime();
    const runningResult = calculateLiveShiftElapsedSeconds(openShift, nowOvernight);
    expect(runningResult.elapsedSeconds).toBe(8105);
    expect(runningResult.totalPauseMinutes).toBe(15);
    expect(formatElapsedSecondsClock(runningResult.elapsedSeconds)).toBe('02:15:05');

    // Paused shift freezes elapsed time at paused_at while accumulating pause duration
    const pausedAtDate = new Date(2026, 11, 13, 23, 0, 0, 0);
    const pausedShift = makeShift({
      id: 'paused',
      date: '2026-12-13',
      start_time: '22:00:00',
      status: 'paused',
      paused_at: pausedAtDate.toISOString(),
      pause_duration_minutes: 10,
    });
    const laterMs = new Date(2026, 11, 13, 23, 20, 0, 0).getTime(); // 20m after pause
    expect(calculatePausedExtraMinutes(pausedShift.paused_at, laterMs)).toBe(20);
    const pausedResult = calculateLiveShiftElapsedSeconds(pausedShift, laterMs);
    expect(pausedResult.elapsedSeconds).toBe(50 * 60); // 1h gross - 10m base pause = 50m worked
    expect(pausedResult.totalPauseMinutes).toBe(30); // 10m base + 20m ongoing
  });

  it('computes today revenue for the active shift vehicle excluding expenses', () => {
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 80, data: '2026-12-13', vehicle_id: 'v1' }),
      makeLancamento({ id: 'r2', tipo: 'receita', valor: 45, data: '2026-12-13', vehicle_id: 'v2' }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 300, data: '2026-12-13', vehicle_id: 'v1' }),
    ];

    expect(
      getDateVehicleRevenueTotal({
        lancamentos,
        date: '2026-12-13',
        vehicleId: 'v1',
      }),
    ).toBe(80);
  });

  it('auto-syncs vehicle current odometer across initial_odometer, lancamentos, and shift odometers', () => {
    const vehicle = { id: 'v1', initial_odometer: 10000 };
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'l1', vehicle_id: 'v1', odometer: 10250 }),
      makeLancamento({ id: 'l2', vehicle_id: 'v1', odometro_receita: 10310 }),
      makeLancamento({ id: 'l3', vehicle_id: 'v2', odometer: 99000 }),
    ];
    const shifts: WorkShift[] = [
      makeShift({ id: 's1', vehicle_id: 'v1', start_odometer: 10320, end_odometer: 10440 }),
      makeShift({ id: 's2', vehicle_id: 'v2', start_odometer: 50000, end_odometer: 50500 }),
    ];

    expect(getVehicleCurrentOdometer(vehicle, lancamentos, shifts)).toBe(10440);
    expect(getVehicleCurrentOdometer(vehicle, lancamentos, [])).toBe(10310);
    expect(getVehicleCurrentOdometer(vehicle, [], [])).toBe(10000);
  });

  it('classifies shifts by time band (including overnight) and identifies the best hourly band', () => {
    expect(classifyShiftTimeBand({ start_time: '06:30', end_time: '10:30' })).toBe('manha');
    expect(classifyShiftTimeBand({ start_time: '12:30', end_time: '16:30' })).toBe('tarde');
    expect(classifyShiftTimeBand({ start_time: '18:00', end_time: '22:00' })).toBe('noite');
    expect(classifyShiftTimeBand({ start_time: '22:00', end_time: '04:00' })).toBe('madrugada');

    const shifts: WorkShift[] = [
      makeShift({ id: 's_morning', date: '2026-12-13', vehicle_id: 'v1', start_time: '07:00', end_time: '11:00' }), // 4h
      makeShift({ id: 's_night', date: '2026-12-13', vehicle_id: 'v1', start_time: '18:00', end_time: '22:00' }), // 4h
      makeShift({ id: 's_afternoon', date: '2026-12-14', vehicle_id: 'v1', start_time: '13:00', end_time: '16:00' }), // 3h
    ];
    const lancamentos: Lancamento[] = [
      // On Dec 13, 4h morning + 4h night = R$ 320 split 50/50 -> 40/h each
      // Let's isolate morning vs night on different days or check equal vs different rates:
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 200, data: '2026-12-13', vehicle_id: 'v1' }), // 100 each (25/h)
      makeLancamento({ id: 'r2', tipo: 'receita', valor: 180, data: '2026-12-14', vehicle_id: 'v1' }), // 180 in 3h afternoon (60/h)
    ];

    const alloc = allocateRevenuesToShifts({ workShifts: shifts, lancamentos });
    const breakdown = buildShiftTimeBandBreakdown(alloc.allocations);

    expect(breakdown.hasData).toBe(true);
    expect(breakdown.bestBand?.band).toBe('tarde');
    expect(breakdown.bestBand?.isBestHourly).toBe(true);
    expect(breakdown.bestBand?.hourlyRate).toBeCloseTo(60, 5);

    const morningBand = breakdown.bands.find((b) => b.band === 'manha')!;
    expect(morningBand.shiftsCount).toBe(1);
    expect(morningBand.totalRevenue).toBeCloseTo(100, 5);
    expect(morningBand.hourlyRate).toBeCloseTo(25, 5);
  });

  it('splits cross-band shifts hour-by-hour proportionally between Manhã, Tarde, Noite, and Madrugada', () => {
    expect(splitShiftAcrossTimeBands({ start_time: '08:00', end_time: '16:00' })).toEqual({
      manha: 240,
      tarde: 240,
      noite: 0,
      madrugada: 0,
    });

    expect(splitShiftAcrossTimeBands({ start_time: '22:00', end_time: '04:00' })).toEqual({
      manha: 0,
      tarde: 0,
      noite: 120,
      madrugada: 240,
    });

    // 08:00 -> 16:00 (8h, 200 km, R$ 500) must split 50% Manhã (4h, R$ 250) and 50% Tarde (4h, R$ 250)
    const shifts: WorkShift[] = [
      makeShift({
        id: 's_cross',
        date: '2026-12-15',
        vehicle_id: 'v1',
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 50480,
        end_odometer: 50680,
      }),
    ];
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r_cross', tipo: 'receita', valor: 500, data: '2026-12-15', vehicle_id: 'v1' }),
    ];

    const alloc = allocateRevenuesToShifts({ workShifts: shifts, lancamentos });
    const breakdown = buildShiftTimeBandBreakdown(alloc.allocations);

    const manha = breakdown.bands.find((b) => b.band === 'manha')!;
    const tarde = breakdown.bands.find((b) => b.band === 'tarde')!;
    const noite = breakdown.bands.find((b) => b.band === 'noite')!;
    const madrugada = breakdown.bands.find((b) => b.band === 'madrugada')!;

    expect(manha.totalHours).toBeCloseTo(4, 5);
    expect(manha.totalRevenue).toBeCloseTo(250, 5);
    expect(manha.totalDistanceKm).toBeCloseTo(100, 5);
    expect(manha.hourlyRate).toBeCloseTo(62.5, 5);

    expect(tarde.totalHours).toBeCloseTo(4, 5);
    expect(tarde.totalRevenue).toBeCloseTo(250, 5);
    expect(tarde.totalDistanceKm).toBeCloseTo(100, 5);
    expect(tarde.hourlyRate).toBeCloseTo(62.5, 5);

    expect(noite.shiftsCount).toBe(0);
    expect(madrugada.shiftsCount).toBe(0);
  });

  it('finds active calculator goal for the selected vehicle and date and formats daily target cleanly', () => {
    const baseGoal: CalculatorGoal = {
      id: 'g1',
      user_id: 'u1',
      vehicle_id: 'v1',
      mode: 'weekly',
      days_per_week: 6,
      km_per_day: 150,
      profit_goal: 1200,
      fuel_price: 5.5,
      consumption: 11,
      other_fixed: 0,
      min_price_per_km: 1.8,
      total_revenue_needed: 1650,
      daily_gross_target: 275.456,
      start_date: '2026-12-10',
      end_date: '2026-12-16',
      created_at: '2026-12-10T08:00:00Z',
    };
    const newerGoal: CalculatorGoal = {
      ...baseGoal,
      id: 'g2',
      daily_gross_target: 310,
      created_at: '2026-12-12T09:00:00Z',
    };
    const expiredGoal: CalculatorGoal = {
      ...baseGoal,
      id: 'g_old',
      vehicle_id: 'v2',
      start_date: '2026-11-01',
      end_date: '2026-11-07',
      created_at: '2026-11-01T08:00:00Z',
    };

    const matchV1 = getActiveCalculatorGoalForVehicle({
      calculatorGoals: [baseGoal, newerGoal, expiredGoal],
      vehicleId: 'v1',
      date: '2026-12-13',
    });
    expect(matchV1?.id).toBe('g2');
    expect(formatGoalInputValue(matchV1)).toBe('310');

    expect(
      getActiveCalculatorGoalForVehicle({
        calculatorGoals: [baseGoal, newerGoal, expiredGoal],
        vehicleId: 'v2',
        date: '2026-12-13',
      }),
    ).toBeNull();

    expect(formatGoalInputValue({ daily_gross_target: 275.456 })).toBe('275.46');
    expect(formatGoalInputValue(null)).toBe('');
  });
});
