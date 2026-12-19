import {
  addDays,
  differenceInCalendarDays,
  eachMonthOfInterval,
  eachYearOfInterval,
  endOfDay,
  endOfMonth,
  endOfYear,
  format,
  isSameDay,
  isWithinInterval,
  startOfDay,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Lancamento, WorkShift } from '@/types';
import { parseLocalDate } from '@/lib/utils';
import { ReportPeriodState } from '@/lib/reportFilters';
import {
  allocateRevenuesToShifts,
  calculateShiftDistanceKm,
  calculateShiftNetMinutes,
} from '@/lib/workShifts';
import { isPlannedLancamento } from '@/lib/plannedTransactions';

export interface ReportDateRange {
  start: Date;
  end: Date;
  label: string;
}

export interface PreviousReportDateRange extends ReportDateRange {
  shortLabel: string;
}

export type DeltaDirection = 'up' | 'down' | 'neutral';

export interface PercentDelta {
  percent: number | null;
  direction: DeltaDirection;
  hasBaseline: boolean;
  formatted: string;
}

export interface PointDelta {
  points: number;
  direction: DeltaDirection;
  formatted: string;
}

export interface PeriodEfficiencySummary {
  receitas: number;
  despesas: number;
  lucroLiquido: number;
  margemLucro: number;
  kmTotal: number;
  shiftKm: number;
  lancamentoKm: number;
  kmSource: 'shifts' | 'lancamentos' | 'none';
  ganhoPorKm: number;
  custoPorKm: number;
  lucroPorKm: number;
  totalHours: number;
  receitasTurno: number;
  ganhoPorHora: number;
}

export interface ComparisonBarPoint {
  name: string;
  Receitas: number;
  Despesas: number;
}

export interface ProductivityBarPoint {
  name: string;
  Horas: number;
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatPtBrNumber(value: number, decimals: number): string {
  return value.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function getPreviousReportDateRange(
  state: ReportPeriodState,
  currentRange: ReportDateRange,
): PreviousReportDateRange {
  if (state.filterType === 'month') {
    const prevMonth = subMonths(startOfMonth(currentRange.start), 1);
    const shortMonth = format(prevMonth, 'MMM/yy', { locale: ptBR }).replace('.', '').toLowerCase();
    return {
      start: startOfMonth(prevMonth),
      end: endOfMonth(prevMonth),
      label: capitalizeFirst(format(prevMonth, "MMMM 'de' yyyy", { locale: ptBR })),
      shortLabel: shortMonth,
    };
  }

  if (state.filterType === 'year') {
    const prevYear = currentRange.start.getFullYear() - 1;
    const base = new Date(prevYear, 0, 1);
    return {
      start: startOfYear(base),
      end: endOfYear(base),
      label: `Ano de ${prevYear}`,
      shortLabel: String(prevYear),
    };
  }

  const inclusiveDays = Math.max(1, differenceInCalendarDays(currentRange.end, currentRange.start) + 1);
  const prevEnd = endOfDay(subDays(currentRange.start, 1));
  const prevStart = startOfDay(subDays(prevEnd, inclusiveDays - 1));
  return {
    start: prevStart,
    end: prevEnd,
    label: `${format(prevStart, 'dd/MM/yyyy')} a ${format(prevEnd, 'dd/MM/yyyy')}`,
    shortLabel: 'período ant.',
  };
}

export function calculatePercentDelta(current: number, previous: number): PercentDelta {
  if (Math.abs(current - previous) < 1e-9) {
    return {
      percent: 0,
      direction: 'neutral',
      hasBaseline: true,
      formatted: '0%',
    };
  }

  if (Math.abs(previous) < 1e-9) {
    return {
      percent: null,
      direction: current > 0 ? 'up' : 'down',
      hasBaseline: false,
      formatted: current > 0 ? 'Novo' : 'Queda',
    };
  }

  const rawPercent = ((current - previous) / Math.abs(previous)) * 100;
  const rounded = Math.abs(rawPercent) >= 1000 ? Math.round(rawPercent) : Number(rawPercent.toFixed(1));
  const sign = rounded > 0 ? '+' : '';
  const decimals = Math.abs(rounded) >= 1000 || Number.isInteger(rounded) ? 0 : 1;

  return {
    percent: rounded,
    direction: rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'neutral',
    hasBaseline: true,
    formatted: `${sign}${formatPtBrNumber(rounded, decimals)}%`,
  };
}

export function calculatePointDelta(current: number, previous: number): PointDelta {
  const diff = current - previous;
  const rounded = Number(diff.toFixed(1));
  if (Math.abs(rounded) < 0.05) {
    return {
      points: 0,
      direction: 'neutral',
      formatted: '0 p.p.',
    };
  }
  const sign = rounded > 0 ? '+' : '';
  const decimals = Number.isInteger(rounded) ? 0 : 1;
  return {
    points: rounded,
    direction: rounded > 0 ? 'up' : 'down',
    formatted: `${sign}${formatPtBrNumber(rounded, decimals)} p.p.`,
  };
}

export function calculateWorkShiftMinutes(
  shift: Pick<WorkShift, 'start_time' | 'end_time' | 'pause_duration_minutes'>,
): number {
  return calculateShiftNetMinutes(shift);
}

export function calculateWorkShiftDistance(
  shift: Pick<WorkShift, 'start_odometer' | 'end_odometer' | 'odometer'>,
): number {
  return calculateShiftDistanceKm(shift);
}

export function calculatePeriodEfficiency(params: {
  lancamentos: Lancamento[];
  workShifts: WorkShift[];
  start: Date;
  end: Date;
  selectedVehicleId: string;
}): PeriodEfficiencySummary {
  const { lancamentos, workShifts, start, end, selectedVehicleId } = params;
  const matchesVehicle = (vehicleId?: string | null) =>
    selectedVehicleId === 'all' || vehicleId === selectedVehicleId;

  let receitas = 0;
  let despesas = 0;
  let lancamentoKm = 0;

  const realizedLancamentos = lancamentos.filter((l) => !isPlannedLancamento(l));

  realizedLancamentos.forEach((l) => {
    if (!matchesVehicle(l.vehicle_id)) return;
    const data = parseLocalDate(l.data);
    if (!isWithinInterval(data, { start, end })) return;

    const valor = Number(l.valor) || 0;
    if (l.tipo === 'receita') {
      receitas += valor;
      const km = Number(l.km_rodados) || 0;
      if (km > 0) lancamentoKm += km;
    } else if (l.tipo === 'despesa') {
      despesas += valor;
    }
  });

  const shiftAllocation = allocateRevenuesToShifts({
    workShifts,
    lancamentos: realizedLancamentos,
    selectedVehicleId,
    start,
    end,
  });

  const shiftKm = shiftAllocation.totals.totalDistanceKm;
  const totalHours = shiftAllocation.totals.totalHours;
  const receitasTurno = shiftAllocation.totals.totalAllocatedRevenue;

  const lucroLiquido = receitas - despesas;
  const margemLucro = receitas > 0 ? (lucroLiquido / receitas) * 100 : 0;
  const kmTotal = Math.max(shiftKm, lancamentoKm);
  const kmSource: PeriodEfficiencySummary['kmSource'] =
    kmTotal <= 0 ? 'none' : shiftKm >= lancamentoKm ? 'shifts' : 'lancamentos';

  return {
    receitas,
    despesas,
    lucroLiquido,
    margemLucro,
    kmTotal,
    shiftKm,
    lancamentoKm,
    kmSource,
    ganhoPorKm: kmTotal > 0 ? receitas / kmTotal : 0,
    custoPorKm: kmTotal > 0 ? despesas / kmTotal : 0,
    lucroPorKm: kmTotal > 0 ? lucroLiquido / kmTotal : 0,
    totalHours,
    receitasTurno,
    ganhoPorHora: shiftAllocation.totals.hourlyRate,
  };
}

export function buildMonthlyComparisonSeries(
  lancamentos: Lancamento[],
  options: {
    monthsCount: number;
    selectedVehicleId: string;
    anchorDate?: Date;
  },
): ComparisonBarPoint[] {
  const { monthsCount, selectedVehicleId, anchorDate = new Date() } = options;
  const data: ComparisonBarPoint[] = [];

  for (let i = monthsCount - 1; i >= 0; i--) {
    const targetMonth = subMonths(anchorDate, i);
    const start = startOfMonth(targetMonth);
    const end = endOfMonth(targetMonth);

    let receitas = 0;
    let despesas = 0;

    lancamentos.forEach((l) => {
      if (isPlannedLancamento(l)) return;
      const lDate = parseLocalDate(l.data);
      const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;

      if (isWithinInterval(lDate, { start, end }) && matchesVehicle) {
        if (l.tipo === 'receita') receitas += Number(l.valor) || 0;
        else if (l.tipo === 'despesa') despesas += Number(l.valor) || 0;
      }
    });

    data.push({
      name: format(targetMonth, 'MMM/yy', { locale: ptBR }).toUpperCase(),
      Receitas: receitas,
      Despesas: despesas,
    });
  }

  return data;
}

export function buildPeriodReportChartSeries(
  filteredLancamentos: Lancamento[],
  range: Pick<ReportDateRange, 'start' | 'end'>,
  now: Date = new Date(),
): ComparisonBarPoint[] {
  const { start, end } = range;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }
  const isCurrentPeriod = isWithinInterval(now, { start, end });
  const totalRangeDays = differenceInCalendarDays(end, start) + 1;

  if (totalRangeDays > 31) {
    const monthSpan =
      (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
    if (monthSpan > 36) {
      const years = eachYearOfInterval({ start, end });
      return years.map((y) => {
        const yStart = startOfYear(y) < start ? start : startOfYear(y);
        const yEnd = endOfYear(y) > end ? end : endOfYear(y);
        let receitas = 0;
        let despesas = 0;
        filteredLancamentos.forEach((l) => {
          const lDate = parseLocalDate(l.data);
          if (isWithinInterval(lDate, { start: yStart, end: yEnd })) {
            if (l.tipo === 'receita') receitas += Number(l.valor) || 0;
            else if (l.tipo === 'despesa') despesas += Number(l.valor) || 0;
          }
        });
        return {
          name: format(y, 'yyyy'),
          Receitas: receitas,
          Despesas: despesas,
        };
      });
    }

    const spansMultipleYears = start.getFullYear() !== end.getFullYear();
    const months = eachMonthOfInterval({ start, end });
    return months.map((m) => {
      const mStart = startOfMonth(m) < start ? start : startOfMonth(m);
      const mEnd = endOfMonth(m) > end ? end : endOfMonth(m);
      let receitas = 0;
      let despesas = 0;
      filteredLancamentos.forEach((l) => {
        const lDate = parseLocalDate(l.data);
        if (isWithinInterval(lDate, { start: mStart, end: mEnd })) {
          if (l.tipo === 'receita') receitas += Number(l.valor) || 0;
          else if (l.tipo === 'despesa') despesas += Number(l.valor) || 0;
        }
      });
      return {
        name: format(m, spansMultipleYears ? 'MMM/yy' : 'MMM', { locale: ptBR }).toUpperCase(),
        Receitas: receitas,
        Despesas: despesas,
      };
    });
  }

  const effectiveEnd = isCurrentPeriod ? now : end;
  const daysCount = Math.max(1, differenceInCalendarDays(effectiveEnd, start) + 1);
  const data: ComparisonBarPoint[] = [];

  if (daysCount <= 6) {
    for (let i = 0; i < daysCount; i++) {
      const targetDate = addDays(start, i);
      let receitas = 0;
      let despesas = 0;
      filteredLancamentos.forEach((l) => {
        if (isSameDay(parseLocalDate(l.data), targetDate)) {
          if (l.tipo === 'receita') receitas += Number(l.valor) || 0;
          else if (l.tipo === 'despesa') despesas += Number(l.valor) || 0;
        }
      });
      data.push({
        name: format(targetDate, 'dd/MM'),
        Receitas: receitas,
        Despesas: despesas,
      });
    }
    return data;
  }

  if (daysCount <= 20) {
    const weeksCount = Math.ceil(daysCount / 7);
    for (let i = 0; i < weeksCount; i++) {
      const weekStart = addDays(start, i * 7);
      const rawWeekEnd = addDays(weekStart, 6);
      const weekEnd = rawWeekEnd > end ? end : rawWeekEnd;
      let receitas = 0;
      let despesas = 0;
      filteredLancamentos.forEach((l) => {
        const lDate = parseLocalDate(l.data);
        if (isWithinInterval(lDate, { start: weekStart, end: weekEnd })) {
          if (l.tipo === 'receita') receitas += Number(l.valor) || 0;
          else if (l.tipo === 'despesa') despesas += Number(l.valor) || 0;
        }
      });
      data.push({
        name: `Semana ${i + 1}`,
        Receitas: receitas,
        Despesas: despesas,
      });
    }
    return data;
  }

  const midPoint = addDays(start, 14);
  let r1 = 0;
  let d1 = 0;
  let r2 = 0;
  let d2 = 0;
  filteredLancamentos.forEach((l) => {
    const lDate = parseLocalDate(l.data);
    if (lDate <= midPoint) {
      if (l.tipo === 'receita') r1 += Number(l.valor) || 0;
      else if (l.tipo === 'despesa') d1 += Number(l.valor) || 0;
    } else {
      if (l.tipo === 'receita') r2 += Number(l.valor) || 0;
      else if (l.tipo === 'despesa') d2 += Number(l.valor) || 0;
    }
  });

  return [
    { name: '1ª Quinzena', Receitas: r1, Despesas: d1 },
    { name: '2ª Quinzena', Receitas: r2, Despesas: d2 },
  ];
}

export function buildProductivityChartSeries(
  workShifts: WorkShift[],
  range: Pick<ReportDateRange, 'start' | 'end'>,
  selectedVehicleId: string,
  now: Date = new Date(),
): ProductivityBarPoint[] {
  const { start, end } = range;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }
  const matchingShifts = workShifts.filter(
    (s) =>
      s.type === 'work' &&
      (selectedVehicleId === 'all' || s.vehicle_id === selectedVehicleId) &&
      Boolean(s.start_time) &&
      Boolean(s.end_time),
  );

  const isCurrentPeriod = isWithinInterval(now, { start, end });
  const totalRangeDays = differenceInCalendarDays(end, start) + 1;

  if (totalRangeDays > 31) {
    const monthSpan =
      (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
    if (monthSpan > 36) {
      const years = eachYearOfInterval({ start, end });
      return years.map((y) => {
        const yStart = startOfYear(y) < start ? start : startOfYear(y);
        const yEnd = endOfYear(y) > end ? end : endOfYear(y);
        let minutes = 0;
        matchingShifts.forEach((s) => {
          const sDate = parseLocalDate(s.date);
          if (isWithinInterval(sDate, { start: yStart, end: yEnd })) {
            minutes += calculateWorkShiftMinutes(s);
          }
        });
        return {
          name: format(y, 'yyyy'),
          Horas: Number((minutes / 60).toFixed(2)),
        };
      });
    }

    const spansMultipleYears = start.getFullYear() !== end.getFullYear();
    const months = eachMonthOfInterval({ start, end });
    return months.map((m) => {
      const mStart = startOfMonth(m) < start ? start : startOfMonth(m);
      const mEnd = endOfMonth(m) > end ? end : endOfMonth(m);
      let minutes = 0;
      matchingShifts.forEach((s) => {
        const sDate = parseLocalDate(s.date);
        if (isWithinInterval(sDate, { start: mStart, end: mEnd })) {
          minutes += calculateWorkShiftMinutes(s);
        }
      });
      return {
        name: format(m, spansMultipleYears ? 'MMM/yy' : 'MMM', { locale: ptBR }),
        Horas: Number((minutes / 60).toFixed(2)),
      };
    });
  }

  const effectiveEnd = isCurrentPeriod ? now : end;
  const daysCount = Math.max(1, differenceInCalendarDays(effectiveEnd, start) + 1);
  const data: ProductivityBarPoint[] = [];

  for (let i = 0; i < daysCount; i++) {
    const targetDate = addDays(start, i);
    const targetDateStr = format(targetDate, 'yyyy-MM-dd');
    let minutes = 0;
    matchingShifts.forEach((s) => {
      if (s.date === targetDateStr) {
        minutes += calculateWorkShiftMinutes(s);
      }
    });
    data.push({
      name: format(targetDate, 'dd/MM'),
      Horas: Number((minutes / 60).toFixed(2)),
    });
  }

  return data;
}
