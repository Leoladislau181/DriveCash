import { format, isWithinInterval } from 'date-fns';
import { CalculatorGoal, Lancamento, Vehicle, WorkShift } from '@/types';
import { parseLocalDate } from '@/lib/utils';

export interface ShiftAllocation {
  shift: WorkShift;
  grossMinutes: number;
  pauseMinutes: number;
  netMinutes: number;
  distanceKm: number;
  isOvernight: boolean;
  allocatedRevenue: number;
  hourlyRate: number;
  revenuePerKm: number;
  proportionOfGroup: number;
  siblingShiftsCount: number;
  wasProportionallySplit: boolean;
}

export interface DailyShiftAllocationSummary {
  date: string;
  allocations: ShiftAllocation[];
  totalNetMinutes: number;
  totalPauseMinutes: number;
  totalDistanceKm: number;
  totalAllocatedRevenue: number;
  totalGoal: number;
  hourlyRate: number;
}

export interface ShiftAllocationResult {
  allocations: ShiftAllocation[];
  byShiftId: Record<string, ShiftAllocation>;
  byDate: Record<string, DailyShiftAllocationSummary>;
  totals: {
    shiftsCount: number;
    totalNetMinutes: number;
    totalPauseMinutes: number;
    totalHours: number;
    totalDistanceKm: number;
    totalAllocatedRevenue: number;
    totalGoal: number;
    hourlyRate: number;
    revenuePerKm: number;
  };
}

export function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }
  return hours * 60 + minutes;
}

export function isOvernightShift(shift: Pick<WorkShift, 'start_time' | 'end_time'>): boolean {
  const startMin = parseTimeToMinutes(shift.start_time);
  const endMin = parseTimeToMinutes(shift.end_time);
  if (startMin === null || endMin === null) return false;
  return endMin < startMin;
}

export function calculateShiftGrossMinutes(shift: Pick<WorkShift, 'start_time' | 'end_time'>): number {
  const startMin = parseTimeToMinutes(shift.start_time);
  const endMin = parseTimeToMinutes(shift.end_time);
  if (startMin === null || endMin === null) return 0;
  let diff = endMin - startMin;
  if (diff < 0) {
    diff += 24 * 60;
  }
  return diff > 0 ? diff : 0;
}

export function calculateShiftPauseMinutes(shift: Pick<WorkShift, 'pause_duration_minutes'>): number {
  const raw = Number(shift.pause_duration_minutes || 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw;
}

export function calculateShiftNetMinutes(
  shift: Pick<WorkShift, 'start_time' | 'end_time' | 'pause_duration_minutes'>,
): number {
  const gross = calculateShiftGrossMinutes(shift);
  if (gross <= 0) return 0;
  const pause = calculateShiftPauseMinutes(shift);
  return Math.max(0, gross - pause);
}

export function calculateShiftDistanceKm(
  shift: Pick<WorkShift, 'start_odometer' | 'end_odometer' | 'odometer'>,
): number {
  const startOdo = Number(shift.start_odometer || 0);
  const endOdo = Number(shift.end_odometer || 0);
  if (startOdo > 0 && endOdo > startOdo) {
    return endOdo - startOdo;
  }
  const manualOdo = Number(shift.odometer || 0);
  return manualOdo > 0 ? manualOdo : 0;
}

export function formatMinutesDuration(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function normalizeDateKey(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const parsed = parseLocalDate(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr.slice(0, 10);
  return format(parsed, 'yyyy-MM-dd');
}

export function allocateRevenuesToShifts(params: {
  workShifts: WorkShift[];
  lancamentos: Lancamento[];
  selectedVehicleId?: string;
  start?: Date;
  end?: Date;
}): ShiftAllocationResult {
  const {
    workShifts,
    lancamentos,
    selectedVehicleId = 'all',
    start,
    end,
  } = params;

  const matchesVehicle = (vehicleId?: string | null) =>
    selectedVehicleId === 'all' || vehicleId === selectedVehicleId;

  const filteredShifts = workShifts.filter((s) => {
    if (s.type !== 'work') return false;
    if (!matchesVehicle(s.vehicle_id)) return false;
    if (start && end) {
      const sDate = parseLocalDate(s.date);
      if (Number.isNaN(sDate.getTime()) || !isWithinInterval(sDate, { start, end })) {
        return false;
      }
    }
    return true;
  });

  const baseById = new Map<string, ShiftAllocation>();
  const shiftsByDateVehicle = new Map<string, ShiftAllocation[]>();
  const shiftsByDate = new Map<string, ShiftAllocation[]>();

  filteredShifts.forEach((shift) => {
    const grossMinutes = calculateShiftGrossMinutes(shift);
    const pauseMinutes = Math.min(grossMinutes, calculateShiftPauseMinutes(shift));
    const netMinutes = Math.max(0, grossMinutes - pauseMinutes);
    const distanceKm = calculateShiftDistanceKm(shift);
    const dateKey = normalizeDateKey(shift.date);
    const dvKey = `${dateKey}::${shift.vehicle_id || ''}`;

    const entry: ShiftAllocation = {
      shift,
      grossMinutes,
      pauseMinutes,
      netMinutes,
      distanceKm,
      isOvernight: isOvernightShift(shift),
      allocatedRevenue: 0,
      hourlyRate: 0,
      revenuePerKm: 0,
      proportionOfGroup: 1,
      siblingShiftsCount: 1,
      wasProportionallySplit: false,
    };

    baseById.set(shift.id, entry);

    const dvList = shiftsByDateVehicle.get(dvKey) || [];
    dvList.push(entry);
    shiftsByDateVehicle.set(dvKey, dvList);

    const dList = shiftsByDate.get(dateKey) || [];
    dList.push(entry);
    shiftsByDate.set(dateKey, dList);
  });

  // Compute sibling counts & proportional weights for each (date, vehicle_id) group
  shiftsByDateVehicle.forEach((group) => {
    const totalGroupNetMinutes = group.reduce((acc, item) => acc + item.netMinutes, 0);
    const count = group.length;
    group.forEach((item) => {
      item.siblingShiftsCount = count;
      if (totalGroupNetMinutes > 0) {
        item.proportionOfGroup = item.netMinutes / totalGroupNetMinutes;
      } else {
        item.proportionOfGroup = count > 0 ? 1 / count : 0;
      }
    });
  });

  // Allocate ONLY 'receita' lancamentos automatically
  lancamentos.forEach((l) => {
    if (l.tipo !== 'receita') return;
    if (!matchesVehicle(l.vehicle_id)) return;
    const valor = Number(l.valor) || 0;
    if (valor <= 0) return;

    // 1. Explicit direct shift_id link (if present and in filtered set)
    if (l.shift_id && baseById.has(l.shift_id)) {
      const target = baseById.get(l.shift_id)!;
      target.allocatedRevenue += valor;
      return;
    }

    const dateKey = normalizeDateKey(l.data);

    // 2. Match by (date, vehicle_id)
    if (l.vehicle_id) {
      const group = shiftsByDateVehicle.get(`${dateKey}::${l.vehicle_id}`);
      if (!group || group.length === 0) return;

      const totalGroupNetMinutes = group.reduce((acc, item) => acc + item.netMinutes, 0);
      if (totalGroupNetMinutes > 0) {
        group.forEach((item) => {
          item.allocatedRevenue += valor * (item.netMinutes / totalGroupNetMinutes);
        });
      } else {
        const share = valor / group.length;
        group.forEach((item) => {
          item.allocatedRevenue += share;
        });
      }
      return;
    }

    // 3. Fallback when revenue has no vehicle_id and no vehicle filter is active:
    // only allocate if all shifts on that date belong to a single vehicle
    if (selectedVehicleId === 'all') {
      const dateShifts = shiftsByDate.get(dateKey);
      if (!dateShifts || dateShifts.length === 0) return;
      const distinctVehicles = new Set(dateShifts.map((s) => s.shift.vehicle_id).filter(Boolean));
      if (distinctVehicles.size > 1) return;

      const totalNetMinutes = dateShifts.reduce((acc, item) => acc + item.netMinutes, 0);
      if (totalNetMinutes > 0) {
        dateShifts.forEach((item) => {
          item.allocatedRevenue += valor * (item.netMinutes / totalNetMinutes);
        });
      } else {
        const share = valor / dateShifts.length;
        dateShifts.forEach((item) => {
          item.allocatedRevenue += share;
        });
      }
    }
  });

  const allocations: ShiftAllocation[] = [];
  const byShiftId: Record<string, ShiftAllocation> = {};
  const byDate: Record<string, DailyShiftAllocationSummary> = {};

  let totalNetMinutes = 0;
  let totalPauseMinutes = 0;
  let totalDistanceKm = 0;
  let totalAllocatedRevenue = 0;
  let totalGoal = 0;

  baseById.forEach((item) => {
    const netHours = item.netMinutes / 60;
    item.hourlyRate = netHours > 0 ? item.allocatedRevenue / netHours : 0;
    item.revenuePerKm = item.distanceKm > 0 ? item.allocatedRevenue / item.distanceKm : 0;
    item.wasProportionallySplit = item.siblingShiftsCount > 1 && item.allocatedRevenue > 0;

    allocations.push(item);
    byShiftId[item.shift.id] = item;

    const dateKey = normalizeDateKey(item.shift.date);
    if (!byDate[dateKey]) {
      byDate[dateKey] = {
        date: dateKey,
        allocations: [],
        totalNetMinutes: 0,
        totalPauseMinutes: 0,
        totalDistanceKm: 0,
        totalAllocatedRevenue: 0,
        totalGoal: 0,
        hourlyRate: 0,
      };
    }

    const dayBucket = byDate[dateKey];
    dayBucket.allocations.push(item);
    dayBucket.totalNetMinutes += item.netMinutes;
    dayBucket.totalPauseMinutes += item.pauseMinutes;
    dayBucket.totalDistanceKm += item.distanceKm;
    dayBucket.totalAllocatedRevenue += item.allocatedRevenue;
    dayBucket.totalGoal += Number(item.shift.goal || 0);

    totalNetMinutes += item.netMinutes;
    totalPauseMinutes += item.pauseMinutes;
    totalDistanceKm += item.distanceKm;
    totalAllocatedRevenue += item.allocatedRevenue;
    totalGoal += Number(item.shift.goal || 0);
  });

  Object.values(byDate).forEach((dayBucket) => {
    const dayHours = dayBucket.totalNetMinutes / 60;
    dayBucket.hourlyRate = dayHours > 0 ? dayBucket.totalAllocatedRevenue / dayHours : 0;
  });

  const totalHours = totalNetMinutes / 60;

  return {
    allocations,
    byShiftId,
    byDate,
    totals: {
      shiftsCount: allocations.length,
      totalNetMinutes,
      totalPauseMinutes,
      totalHours,
      totalDistanceKm,
      totalAllocatedRevenue,
      totalGoal,
      hourlyRate: totalHours > 0 ? totalAllocatedRevenue / totalHours : 0,
      revenuePerKm: totalDistanceKm > 0 ? totalAllocatedRevenue / totalDistanceKm : 0,
    },
  };
}

export function isShiftUnclosed(shift: Pick<WorkShift, 'status' | 'end_time'>): boolean {
  if (shift.status === 'closed') return false;
  if (shift.status === 'open' || shift.status === 'paused') return true;
  return !shift.end_time;
}

export function findActiveWorkShift(workShifts: WorkShift[]): WorkShift | null {
  const active = workShifts
    .filter((s) => isShiftUnclosed(s))
    .sort((a, b) => {
      const aActiveFlag = a.status === 'open' || a.status === 'paused' ? 1 : 0;
      const bActiveFlag = b.status === 'open' || b.status === 'paused' ? 1 : 0;
      if (bActiveFlag !== aActiveFlag) return bActiveFlag - aActiveFlag;
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return (b.start_time || '').localeCompare(a.start_time || '');
    });

  return active[0] || null;
}

export function getShiftStartTimestampMs(shift: Pick<WorkShift, 'date' | 'start_time'>): number | null {
  if (!shift.date || !shift.start_time) return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(shift.date.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(shift.start_time.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const seconds = timeMatch[3] ? Number(timeMatch[3]) : 0;

  if (
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return null;
  }

  const d = new Date(year, month - 1, day, hours, minutes, seconds, 0);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function calculatePausedExtraMinutes(pausedAtIso: string | null | undefined, nowMs: number): number {
  if (!pausedAtIso) return 0;
  const pausedMs = new Date(pausedAtIso).getTime();
  if (Number.isNaN(pausedMs) || nowMs <= pausedMs) return 0;
  return Math.round(((nowMs - pausedMs) / 60000) * 10) / 10;
}

export function calculateLiveShiftElapsedSeconds(
  shift: Pick<WorkShift, 'date' | 'start_time' | 'status' | 'paused_at' | 'pause_duration_minutes'>,
  nowMs: number,
): { elapsedSeconds: number; totalPauseMinutes: number } {
  const startMs = getShiftStartTimestampMs(shift);
  const basePauseMinutes = calculateShiftPauseMinutes(shift);

  if (startMs === null) {
    return { elapsedSeconds: 0, totalPauseMinutes: basePauseMinutes };
  }

  if (shift.status === 'paused' && shift.paused_at) {
    const pausedMs = new Date(shift.paused_at).getTime();
    if (!Number.isNaN(pausedMs)) {
      const effectiveEndMs = Math.min(nowMs, pausedMs);
      const ongoingPauseMin = calculatePausedExtraMinutes(shift.paused_at, nowMs);
      const workedSeconds = Math.max(0, Math.floor((effectiveEndMs - startMs) / 1000 - basePauseMinutes * 60));
      return {
        elapsedSeconds: workedSeconds,
        totalPauseMinutes: Math.round((basePauseMinutes + ongoingPauseMin) * 10) / 10,
      };
    }
  }

  const workedSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000 - basePauseMinutes * 60));
  return {
    elapsedSeconds: workedSeconds,
    totalPauseMinutes: basePauseMinutes,
  };
}

export function formatElapsedSecondsClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function getDateVehicleRevenueTotal(params: {
  lancamentos: Lancamento[];
  date: string;
  vehicleId?: string;
  hasSingleVehicleOnDate?: boolean;
}): number {
  const { lancamentos, date, vehicleId, hasSingleVehicleOnDate = false } = params;
  const targetDate = normalizeDateKey(date);

  return lancamentos.reduce((sum, l) => {
    if (l.tipo !== 'receita') return sum;
    if (normalizeDateKey(l.data) !== targetDate) return sum;
    if (vehicleId) {
      if (l.vehicle_id === vehicleId) return sum + (Number(l.valor) || 0);
      if (!l.vehicle_id && hasSingleVehicleOnDate) return sum + (Number(l.valor) || 0);
      return sum;
    }
    return sum + (Number(l.valor) || 0);
  }, 0);
}

export function getVehicleCurrentOdometer(
  vehicle: Pick<Vehicle, 'id' | 'initial_odometer'>,
  lancamentos: Pick<Lancamento, 'vehicle_id' | 'odometer' | 'odometro_receita'>[],
  workShifts: Pick<WorkShift, 'vehicle_id' | 'start_odometer' | 'end_odometer'>[] = [],
): number {
  let maxOdo = Math.max(0, Number(vehicle.initial_odometer || 0));

  lancamentos.forEach((l) => {
    if (l.vehicle_id !== vehicle.id) return;
    const odo = Number(l.odometer || 0);
    const odoReceita = Number(l.odometro_receita || 0);
    if (odo > maxOdo) maxOdo = odo;
    if (odoReceita > maxOdo) maxOdo = odoReceita;
  });

  workShifts.forEach((s) => {
    if (s.vehicle_id !== vehicle.id) return;
    const startOdo = Number(s.start_odometer || 0);
    const endOdo = Number(s.end_odometer || 0);
    if (startOdo > maxOdo) maxOdo = startOdo;
    if (endOdo > maxOdo) maxOdo = endOdo;
  });

  return maxOdo;
}

export type TimeBandKey = 'manha' | 'tarde' | 'noite' | 'madrugada';

export interface ShiftTimeBandStat {
  band: TimeBandKey;
  label: string;
  rangeLabel: string;
  shiftsCount: number;
  totalMinutes: number;
  totalHours: number;
  totalRevenue: number;
  totalDistanceKm: number;
  hourlyRate: number;
  revenuePerKm: number;
  revenueSharePct: number;
  isBestHourly: boolean;
}

const TIME_BAND_META: Array<{ band: TimeBandKey; label: string; rangeLabel: string }> = [
  { band: 'manha', label: 'Manhã', rangeLabel: '06h às 12h' },
  { band: 'tarde', label: 'Tarde', rangeLabel: '12h às 18h' },
  { band: 'noite', label: 'Noite', rangeLabel: '18h às 00h' },
  { band: 'madrugada', label: 'Madrugada', rangeLabel: '00h às 06h' },
];

const TIME_BAND_RANGES: Array<{ band: TimeBandKey; start: number; end: number }> = [
  { band: 'madrugada', start: 0, end: 360 },
  { band: 'manha', start: 360, end: 720 },
  { band: 'tarde', start: 720, end: 1080 },
  { band: 'noite', start: 1080, end: 1440 },
];

export function splitShiftAcrossTimeBands(
  shift: Pick<WorkShift, 'start_time' | 'end_time'>,
): Record<TimeBandKey, number> {
  const result: Record<TimeBandKey, number> = {
    manha: 0,
    tarde: 0,
    noite: 0,
    madrugada: 0,
  };

  const startMin = parseTimeToMinutes(shift.start_time);
  const gross = calculateShiftGrossMinutes(shift);
  if (startMin === null || gross <= 0) {
    return result;
  }

  const endMin = startMin + gross;
  const intervals: Array<[number, number]> =
    endMin <= 1440
      ? [[startMin, endMin]]
      : [
          [startMin, 1440],
          [0, endMin - 1440],
        ];

  for (const [segStart, segEnd] of intervals) {
    for (const bandRange of TIME_BAND_RANGES) {
      const overlap = Math.max(0, Math.min(segEnd, bandRange.end) - Math.max(segStart, bandRange.start));
      if (overlap > 0) {
        result[bandRange.band] += overlap;
      }
    }
  }

  return result;
}

export function classifyShiftTimeBand(
  shift: Pick<WorkShift, 'start_time' | 'end_time'>,
): TimeBandKey {
  const startMin = parseTimeToMinutes(shift.start_time);
  if (startMin === null) return 'manha';

  const gross = calculateShiftGrossMinutes(shift);
  const midpoint = gross > 0 ? Math.floor(startMin + gross / 2) % (24 * 60) : startMin;

  if (midpoint >= 360 && midpoint < 720) return 'manha';
  if (midpoint >= 720 && midpoint < 1080) return 'tarde';
  if (midpoint >= 1080 && midpoint < 1440) return 'noite';
  return 'madrugada';
}

export function buildShiftTimeBandBreakdown(
  allocations: ShiftAllocation[],
): {
  bands: ShiftTimeBandStat[];
  bestBand: ShiftTimeBandStat | null;
  hasData: boolean;
} {
  const buckets = new Map<
    TimeBandKey,
    { shiftsCount: number; totalMinutes: number; totalRevenue: number; totalDistanceKm: number }
  >();

  TIME_BAND_META.forEach(({ band }) => {
    buckets.set(band, {
      shiftsCount: 0,
      totalMinutes: 0,
      totalRevenue: 0,
      totalDistanceKm: 0,
    });
  });

  let totalAllocatedRevenue = 0;

  allocations.forEach((alloc) => {
    if (alloc.netMinutes <= 0 && alloc.allocatedRevenue <= 0) return;

    const grossByBand = splitShiftAcrossTimeBands(alloc.shift);
    const totalGross =
      grossByBand.manha + grossByBand.tarde + grossByBand.noite + grossByBand.madrugada;

    if (totalGross > 0) {
      TIME_BAND_META.forEach(({ band }) => {
        const grossInBand = grossByBand[band];
        if (grossInBand <= 0) return;
        const ratio = grossInBand / totalGross;
        const bucket = buckets.get(band)!;
        bucket.shiftsCount += 1;
        bucket.totalMinutes += alloc.netMinutes * ratio;
        bucket.totalRevenue += alloc.allocatedRevenue * ratio;
        bucket.totalDistanceKm += alloc.distanceKm * ratio;
      });
      totalAllocatedRevenue += alloc.allocatedRevenue;
      return;
    }

    const band = classifyShiftTimeBand(alloc.shift);
    const bucket = buckets.get(band)!;
    bucket.shiftsCount += 1;
    bucket.totalMinutes += alloc.netMinutes;
    bucket.totalRevenue += alloc.allocatedRevenue;
    bucket.totalDistanceKm += alloc.distanceKm;
    totalAllocatedRevenue += alloc.allocatedRevenue;
  });

  const bands: ShiftTimeBandStat[] = TIME_BAND_META.map((meta) => {
    const bucket = buckets.get(meta.band)!;
    const totalHours = bucket.totalMinutes / 60;
    return {
      band: meta.band,
      label: meta.label,
      rangeLabel: meta.rangeLabel,
      shiftsCount: bucket.shiftsCount,
      totalMinutes: bucket.totalMinutes,
      totalHours,
      totalRevenue: bucket.totalRevenue,
      totalDistanceKm: bucket.totalDistanceKm,
      hourlyRate: totalHours > 0 ? bucket.totalRevenue / totalHours : 0,
      revenuePerKm: bucket.totalDistanceKm > 0 ? bucket.totalRevenue / bucket.totalDistanceKm : 0,
      revenueSharePct: totalAllocatedRevenue > 0 ? (bucket.totalRevenue / totalAllocatedRevenue) * 100 : 0,
      isBestHourly: false,
    };
  });

  const activeWithHours = bands.filter((b) => b.totalHours > 0 && b.hourlyRate > 0);
  let bestBand: ShiftTimeBandStat | null = null;
  if (activeWithHours.length > 0) {
    bestBand = activeWithHours.reduce((best, curr) => (curr.hourlyRate > best.hourlyRate ? curr : best));
    if (activeWithHours.length >= 2) {
      bestBand.isBestHourly = true;
    }
  }

  return {
    bands,
    bestBand,
    hasData: bands.some((b) => b.shiftsCount > 0),
  };
}

export function getActiveCalculatorGoalForVehicle(params: {
  calculatorGoals?: CalculatorGoal[];
  vehicleId?: string;
  date?: string;
}): CalculatorGoal | null {
  const { calculatorGoals = [], vehicleId, date = format(new Date(), 'yyyy-MM-dd') } = params;
  if (!vehicleId || calculatorGoals.length === 0) return null;

  const targetDate = normalizeDateKey(date);

  const matching = calculatorGoals
    .filter((g) => {
      if (g.vehicle_id !== vehicleId) return false;
      if (!g.start_date || !g.end_date) return false;
      if (g.start_date > targetDate || g.end_date < targetDate) return false;
      return Number(g.daily_gross_target) > 0;
    })
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  return matching[0] || null;
}

export function formatGoalInputValue(goal: Pick<CalculatorGoal, 'daily_gross_target'> | null | undefined): string {
  if (!goal) return '';
  const target = Number(goal.daily_gross_target);
  if (!Number.isFinite(target) || target <= 0) return '';
  return String(Math.round(target * 100) / 100);
}


