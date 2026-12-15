import {
  addMonths,
  endOfDay,
  endOfMonth,
  endOfYear,
  format,
  startOfDay,
  startOfMonth,
  startOfYear,
  subMonths,
} from 'date-fns';
import { ptBR } from 'date-fns/locale';

export type ReportFilterType = 'month' | 'year' | 'custom';

export type ReportTabId =
  | 'overview'
  | 'categories'
  | 'shifts'
  | 'vehicles'
  | 'calendar';

export interface ReportPeriodState {
  filterType: ReportFilterType;
  selectedMonth: string; // yyyy-MM
  selectedYear: string;  // yyyy
  startDate: string;     // yyyy-MM-dd
  endDate: string;       // yyyy-MM-dd
}

export interface ReportTabItem {
  id: ReportTabId;
  label: string;
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function parseMonthString(selectedMonth: string, fallback: Date = new Date()): Date {
  const match = /^(\d{4})-(\d{2})$/.exec(selectedMonth.trim());
  if (!match) return startOfMonth(fallback);
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (!Number.isFinite(year) || monthIndex < 0 || monthIndex > 11) {
    return startOfMonth(fallback);
  }
  return new Date(year, monthIndex, 1);
}

export function shiftSelectedMonth(selectedMonth: string, deltaMonths: number): string {
  const base = parseMonthString(selectedMonth);
  return format(addMonths(base, deltaMonths), 'yyyy-MM');
}

export function formatMonthLabel(selectedMonth: string): string {
  const base = parseMonthString(selectedMonth);
  return capitalizeFirst(format(base, 'MMMM yyyy', { locale: ptBR }));
}

export function isSelectedMonthCurrent(selectedMonth: string, now: Date = new Date()): boolean {
  return selectedMonth === format(now, 'yyyy-MM');
}

export function isSelectedMonthPrevious(selectedMonth: string, now: Date = new Date()): boolean {
  return selectedMonth === format(subMonths(now, 1), 'yyyy-MM');
}

export function getAvailableYears(
  centerYear: number = new Date().getFullYear(),
  spanBefore: number = 5,
  spanAfter: number = 2,
): string[] {
  const years: string[] = [];
  for (let y = centerYear - spanBefore; y <= centerYear + spanAfter; y++) {
    years.push(String(y));
  }
  return years;
}

export function parseValidCustomDate(value: string): Date | null {
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, month - 1, day);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isValidCustomDateString(value: string): boolean {
  return parseValidCustomDate(value) !== null;
}

export function getReportDateRange(
  state: ReportPeriodState,
  fallback: Date = new Date(),
): { start: Date; end: Date; label: string } {
  if (state.filterType === 'month') {
    const base = parseMonthString(state.selectedMonth, fallback);
    return {
      start: startOfMonth(base),
      end: endOfMonth(base),
      label: capitalizeFirst(format(base, "MMMM 'de' yyyy", { locale: ptBR })),
    };
  }

  if (state.filterType === 'year') {
    const parsedYear = Number(state.selectedYear);
    const safeYear = Number.isFinite(parsedYear) && parsedYear >= 1970 && parsedYear <= 2100
      ? parsedYear
      : fallback.getFullYear();
    const base = new Date(safeYear, 0, 1);
    return {
      start: startOfYear(base),
      end: endOfYear(base),
      label: `Ano de ${safeYear}`,
    };
  }

  const safeStart = parseValidCustomDate(state.startDate) ?? startOfMonth(fallback);
  const safeEnd = parseValidCustomDate(state.endDate) ?? endOfMonth(fallback);

  const [orderedStart, orderedEnd] = safeStart <= safeEnd ? [safeStart, safeEnd] : [safeEnd, safeStart];
  const start = startOfDay(orderedStart);
  const end = endOfDay(orderedEnd);
  return {
    start,
    end,
    label: `${format(start, 'dd/MM/yyyy')} a ${format(end, 'dd/MM/yyyy')}`,
  };
}

export function getHeatmapMonthDate(
  state: ReportPeriodState,
  now: Date = new Date(),
): Date {
  if (state.filterType === 'month') {
    return parseMonthString(state.selectedMonth, now);
  }
  if (state.filterType === 'year') {
    const parsedYear = Number(state.selectedYear);
    const safeYear = Number.isFinite(parsedYear) ? parsedYear : now.getFullYear();
    const monthIndex = safeYear === now.getFullYear() ? now.getMonth() : 0;
    return new Date(safeYear, monthIndex, 1);
  }
  const { start } = getReportDateRange(state, now);
  return startOfMonth(start);
}

export function getVisibleReportTabs(options: { showShifts: boolean }): ReportTabItem[] {
  const tabs: ReportTabItem[] = [
    { id: 'overview', label: 'Visão Geral' },
    { id: 'categories', label: 'Categorias' },
  ];
  if (options.showShifts) {
    tabs.push({ id: 'shifts', label: 'Turnos' });
  }
  tabs.push(
    { id: 'vehicles', label: 'Veículos e Combustível' },
    { id: 'calendar', label: 'Calendário' },
  );
  return tabs;
}

export function isHistoryLockedForFreeUser(
  state: ReportPeriodState,
  userIsPremium: boolean,
  now: Date = new Date(),
): { locked: boolean; featureName: string; message: string } {
  if (userIsPremium) {
    return { locked: false, featureName: '', message: '' };
  }

  if (state.filterType === 'year') {
    return {
      locked: true,
      featureName: 'Visão Anual',
      message: 'A visão anual completa está disponível apenas no plano Premium.',
    };
  }

  if (state.filterType === 'custom') {
    return {
      locked: true,
      featureName: 'Período Personalizado',
      message: 'O filtro por período personalizado está disponível apenas no plano Premium.',
    };
  }

  if (!isSelectedMonthCurrent(state.selectedMonth, now)) {
    return {
      locked: true,
      featureName: 'Histórico Completo',
      message: 'O histórico de outros meses está bloqueado no plano gratuito.',
    };
  }

  return { locked: false, featureName: '', message: '' };
}

export function countActiveReportFilters(
  period: ReportPeriodState,
  selectedVehicleId: string,
  now: Date = new Date(),
): number {
  let count = 0;
  if (period.filterType !== 'month' || !isSelectedMonthCurrent(period.selectedMonth, now)) {
    count += 1;
  }
  if (selectedVehicleId && selectedVehicleId !== 'all') {
    count += 1;
  }
  return count;
}

export function formatCompactPeriodLabel(
  period: ReportPeriodState,
  fallback: Date = new Date(),
): string {
  if (period.filterType === 'month') {
    const base = parseMonthString(period.selectedMonth, fallback);
    const shortMonth = format(base, 'MMM', { locale: ptBR }).replace('.', '');
    return `${capitalizeFirst(shortMonth)}/${format(base, 'yyyy')}`;
  }

  if (period.filterType === 'year') {
    const parsedYear = Number(period.selectedYear);
    const safeYear =
      Number.isFinite(parsedYear) && parsedYear >= 1970 && parsedYear <= 2100
        ? parsedYear
        : fallback.getFullYear();
    return String(safeYear);
  }

  const { start, end } = getReportDateRange(period, fallback);
  if (start.getFullYear() === end.getFullYear()) {
    return `${format(start, 'dd/MM')} – ${format(end, 'dd/MM/yy')}`;
  }
  return `${format(start, 'dd/MM/yy')} – ${format(end, 'dd/MM/yy')}`;
}

export function formatCompactCurrencyAxisTick(value: number): string {
  const numeric = Number(value) || 0;
  const abs = Math.abs(numeric);
  const sign = numeric < 0 ? '-' : '';
  if (abs >= 1000) {
    const thousands = abs / 1000;
    const formatted =
      thousands % 1 === 0
        ? thousands.toFixed(0)
        : thousands.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return `${sign}R$ ${formatted}k`;
  }
  return `${sign}R$ ${Math.round(abs)}`;
}

