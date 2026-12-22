import { format, getDay } from 'date-fns';
import { Lancamento, WorkShift } from '@/types';
import { parseLocalDate } from '@/lib/utils';
import {
  calculateWorkShiftDistance,
  calculateWorkShiftMinutes,
} from '@/lib/reportMetrics';
import { isPlannedLancamento } from '@/lib/plannedTransactions';

export interface WeekdayProfitStat {
  dayIndex: number; // JS getDay(): 1=Seg .. 6=Sáb, 0=Dom
  shortLabel: string;
  fullLabel: string;
  daysCount: number;
  totalProfit: number;
  totalRevenue: number;
  totalExpenses: number;
  avgProfit: number;
  avgRevenue: number;
  avgExpenses: number;
}

export interface WeekdayProfitSummary {
  days: WeekdayProfitStat[];
  bestDay: WeekdayProfitStat | null;
  worstDay: WeekdayProfitStat | null;
  workedDaysCount: number;
  totalProfit: number;
  avgPerWorkedDay: number;
}

export interface DayDetailSummary {
  date: Date;
  dateKey: string;
  revenue: number;
  expenses: number;
  personalTotal: number;
  profit: number;
  totalMinutes: number;
  shiftsCount: number;
  kmTotal: number;
  entries: Lancamento[];
}

const WEEKDAYS_ORDER: Array<{ dayIndex: number; shortLabel: string; fullLabel: string }> = [
  { dayIndex: 1, shortLabel: 'Seg', fullLabel: 'Segunda-feira' },
  { dayIndex: 2, shortLabel: 'Ter', fullLabel: 'Terça-feira' },
  { dayIndex: 3, shortLabel: 'Qua', fullLabel: 'Quarta-feira' },
  { dayIndex: 4, shortLabel: 'Qui', fullLabel: 'Quinta-feira' },
  { dayIndex: 5, shortLabel: 'Sex', fullLabel: 'Sexta-feira' },
  { dayIndex: 6, shortLabel: 'Sáb', fullLabel: 'Sábado' },
  { dayIndex: 0, shortLabel: 'Dom', fullLabel: 'Domingo' },
];

const ENTRY_TYPE_ORDER: Record<string, number> = {
  receita: 0,
  despesa: 1,
  pessoal: 2,
};

export function buildWeekdayProfitSummary(
  filteredLancamentos: Lancamento[],
): WeekdayProfitSummary {
  const byDate = new Map<string, { date: Date; revenue: number; expenses: number }>();

  filteredLancamentos.forEach((l) => {
    if (isPlannedLancamento(l)) return;
    if (l.tipo !== 'receita' && l.tipo !== 'despesa') return;
    const date = parseLocalDate(l.data);
    const key = format(date, 'yyyy-MM-dd');
    let bucket = byDate.get(key);
    if (!bucket) {
      bucket = { date, revenue: 0, expenses: 0 };
      byDate.set(key, bucket);
    }
    const valor = Number(l.valor) || 0;
    if (l.tipo === 'receita') bucket.revenue += valor;
    else bucket.expenses += valor;
  });

  const statsMap = new Map<number, WeekdayProfitStat>();
  WEEKDAYS_ORDER.forEach(({ dayIndex, shortLabel, fullLabel }) => {
    statsMap.set(dayIndex, {
      dayIndex,
      shortLabel,
      fullLabel,
      daysCount: 0,
      totalProfit: 0,
      totalRevenue: 0,
      totalExpenses: 0,
      avgProfit: 0,
      avgRevenue: 0,
      avgExpenses: 0,
    });
  });

  let totalProfit = 0;
  byDate.forEach(({ date, revenue, expenses }) => {
    const dayIndex = getDay(date);
    const stat = statsMap.get(dayIndex);
    if (!stat) return;
    const profit = revenue - expenses;
    stat.daysCount += 1;
    stat.totalRevenue += revenue;
    stat.totalExpenses += expenses;
    stat.totalProfit += profit;
    totalProfit += profit;
  });

  const days = WEEKDAYS_ORDER.map(({ dayIndex }) => {
    const stat = statsMap.get(dayIndex)!;
    if (stat.daysCount > 0) {
      stat.avgProfit = stat.totalProfit / stat.daysCount;
      stat.avgRevenue = stat.totalRevenue / stat.daysCount;
      stat.avgExpenses = stat.totalExpenses / stat.daysCount;
    }
    return stat;
  });

  const activeDays = days.filter((d) => d.daysCount > 0);
  let bestDay: WeekdayProfitStat | null = null;
  let worstDay: WeekdayProfitStat | null = null;

  if (activeDays.length > 0) {
    bestDay = activeDays.reduce((best, curr) => {
      if (curr.avgProfit > best.avgProfit) return curr;
      if (curr.avgProfit === best.avgProfit && curr.daysCount > best.daysCount) return curr;
      return best;
    });
  }

  if (activeDays.length > 1) {
    worstDay = activeDays.reduce((worst, curr) => {
      if (curr.avgProfit < worst.avgProfit) return curr;
      if (curr.avgProfit === worst.avgProfit && curr.daysCount > worst.daysCount) return curr;
      return worst;
    });
  }

  const workedDaysCount = byDate.size;

  return {
    days,
    bestDay,
    worstDay,
    workedDaysCount,
    totalProfit,
    avgPerWorkedDay: workedDaysCount > 0 ? totalProfit / workedDaysCount : 0,
  };
}

export function buildDayDetailSummary(params: {
  date: Date;
  lancamentos: Lancamento[];
  workShifts: WorkShift[];
  selectedVehicleId: string;
}): DayDetailSummary {
  const { date, lancamentos, workShifts, selectedVehicleId } = params;
  const dateKey = format(date, 'yyyy-MM-dd');
  const matchesVehicle = (vehicleId?: string | null) =>
    selectedVehicleId === 'all' || vehicleId === selectedVehicleId;

  let revenue = 0;
  let expenses = 0;
  let personalTotal = 0;
  let lancamentoKm = 0;

  const entries = lancamentos
    .filter((l) => !isPlannedLancamento(l) && l.data === dateKey && matchesVehicle(l.vehicle_id))
    .map((l) => {
      const valor = Number(l.valor) || 0;
      if (l.tipo === 'receita') {
        revenue += valor;
        const km = Number(l.km_rodados) || 0;
        if (km > 0) lancamentoKm += km;
      } else if (l.tipo === 'despesa') {
        expenses += valor;
      } else if (l.tipo === 'pessoal') {
        personalTotal += valor;
      }
      return l;
    })
    .sort((a, b) => {
      const typeDiff = (ENTRY_TYPE_ORDER[a.tipo] ?? 9) - (ENTRY_TYPE_ORDER[b.tipo] ?? 9);
      if (typeDiff !== 0) return typeDiff;
      return (Number(b.valor) || 0) - (Number(a.valor) || 0);
    });

  let totalMinutes = 0;
  let shiftKm = 0;
  let shiftsCount = 0;

  workShifts.forEach((s) => {
    if (s.type !== 'work') return;
    if (s.date !== dateKey) return;
    if (!matchesVehicle(s.vehicle_id)) return;
    shiftsCount += 1;
    totalMinutes += calculateWorkShiftMinutes(s);
    shiftKm += calculateWorkShiftDistance(s);
  });

  return {
    date,
    dateKey,
    revenue,
    expenses,
    personalTotal,
    profit: revenue - expenses,
    totalMinutes,
    shiftsCount,
    kmTotal: Math.max(shiftKm, lancamentoKm),
    entries,
  };
}
