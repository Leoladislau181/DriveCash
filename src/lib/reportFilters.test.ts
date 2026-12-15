import { describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import {
  countActiveReportFilters,
  formatCompactCurrencyAxisTick,
  formatCompactPeriodLabel,
  getHeatmapMonthDate,
  getReportDateRange,
  getVisibleReportTabs,
  isHistoryLockedForFreeUser,
  isSelectedMonthCurrent,
  isSelectedMonthPrevious,
  isValidCustomDateString,
  shiftSelectedMonth,
} from '@/lib/reportFilters';

describe('reportFilters', () => {
  const refNow = new Date(2026, 11, 11); // 2026-12-11

  it('shifts months cleanly across year boundaries', () => {
    expect(shiftSelectedMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftSelectedMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftSelectedMonth('2026-06', -2)).toBe('2026-04');
  });

  it('detects current and previous month relative to reference date', () => {
    expect(isSelectedMonthCurrent('2026-12', refNow)).toBe(true);
    expect(isSelectedMonthCurrent('2026-11', refNow)).toBe(false);
    expect(isSelectedMonthPrevious('2026-11', refNow)).toBe(true);
    expect(isSelectedMonthPrevious('2026-10', refNow)).toBe(false);
  });

  it('computes month, year, and swapped custom date ranges safely', () => {
    const monthRange = getReportDateRange(
      {
        filterType: 'month',
        selectedMonth: '2026-02',
        selectedYear: '2026',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
      },
      refNow,
    );
    expect(format(monthRange.start, 'yyyy-MM-dd')).toBe('2026-02-01');
    expect(format(monthRange.end, 'yyyy-MM-dd')).toBe('2026-02-28');

    const yearRange = getReportDateRange(
      {
        filterType: 'year',
        selectedMonth: '2026-12',
        selectedYear: '2025',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      },
      refNow,
    );
    expect(format(yearRange.start, 'yyyy-MM-dd')).toBe('2025-01-01');
    expect(format(yearRange.end, 'yyyy-MM-dd')).toBe('2025-12-31');
    expect(yearRange.label).toBe('Ano de 2025');

    const swappedCustom = getReportDateRange(
      {
        filterType: 'custom',
        selectedMonth: '2026-12',
        selectedYear: '2026',
        startDate: '2026-10-20',
        endDate: '2026-10-05',
      },
      refNow,
    );
    expect(format(swappedCustom.start, 'yyyy-MM-dd')).toBe('2026-10-05');
    expect(format(swappedCustom.end, 'yyyy-MM-dd')).toBe('2026-10-20');
    expect(swappedCustom.label).toBe('05/10/2026 a 20/10/2026');
  });

  it('rejects partial, impossible, or extreme custom dates and falls back safely', () => {
    expect(isValidCustomDateString('2026-12-01')).toBe(true);
    expect(isValidCustomDateString('0002-12-01')).toBe(false);
    expect(isValidCustomDateString('0202-12-01')).toBe(false);
    expect(isValidCustomDateString('20261-12-01')).toBe(false);
    expect(isValidCustomDateString('2026-02-31')).toBe(false);
    expect(isValidCustomDateString('')).toBe(false);

    const safeRange = getReportDateRange(
      {
        filterType: 'custom',
        selectedMonth: '2026-12',
        selectedYear: '2026',
        startDate: '0202-12-01',
        endDate: '20261-12-31',
      },
      refNow,
    );
    expect(format(safeRange.start, 'yyyy-MM-dd')).toBe('2026-12-01');
    expect(format(safeRange.end, 'yyyy-MM-dd')).toBe('2026-12-31');
  });

  it('derives synced heatmap calendar month from global period state', () => {
    const fromMonth = getHeatmapMonthDate(
      { filterType: 'month', selectedMonth: '2026-04', selectedYear: '2026', startDate: '', endDate: '' },
      refNow,
    );
    expect(format(fromMonth, 'yyyy-MM')).toBe('2026-04');

    const fromCurrentYear = getHeatmapMonthDate(
      { filterType: 'year', selectedMonth: '2026-04', selectedYear: '2026', startDate: '', endDate: '' },
      refNow,
    );
    expect(format(fromCurrentYear, 'yyyy-MM')).toBe('2026-12');

    const fromPastYear = getHeatmapMonthDate(
      { filterType: 'year', selectedMonth: '2026-04', selectedYear: '2025', startDate: '', endDate: '' },
      refNow,
    );
    expect(format(fromPastYear, 'yyyy-MM')).toBe('2025-01');

    const fromCustom = getHeatmapMonthDate(
      { filterType: 'custom', selectedMonth: '2026-12', selectedYear: '2026', startDate: '2026-07-15', endDate: '2026-08-10' },
      refNow,
    );
    expect(format(fromCustom, 'yyyy-MM')).toBe('2026-07');
  });

  it('toggles Shifts tab based on user feature preference', () => {
    expect(getVisibleReportTabs({ showShifts: true }).map((t) => t.id)).toEqual([
      'overview',
      'categories',
      'shifts',
      'vehicles',
      'calendar',
    ]);
    expect(getVisibleReportTabs({ showShifts: false }).map((t) => t.id)).toEqual([
      'overview',
      'categories',
      'vehicles',
      'calendar',
    ]);
  });

  it('evaluates free-tier historical period locks accurately', () => {
    const current = { filterType: 'month' as const, selectedMonth: '2026-12', selectedYear: '2026', startDate: '2026-12-01', endDate: '2026-12-31' };
    const past = { ...current, selectedMonth: '2026-11' };
    const year = { ...current, filterType: 'year' as const };
    const custom = { ...current, filterType: 'custom' as const };

    expect(isHistoryLockedForFreeUser(current, false, refNow).locked).toBe(false);
    expect(isHistoryLockedForFreeUser(past, false, refNow).locked).toBe(true);
    expect(isHistoryLockedForFreeUser(year, false, refNow).locked).toBe(true);
    expect(isHistoryLockedForFreeUser(custom, false, refNow).locked).toBe(true);
    expect(isHistoryLockedForFreeUser(year, true, refNow).locked).toBe(false);
  });

  it('counts active mobile filters and formats compact labels and chart ticks', () => {
    const defaultPeriod = {
      filterType: 'month' as const,
      selectedMonth: '2026-12',
      selectedYear: '2026',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    };
    expect(countActiveReportFilters(defaultPeriod, 'all', refNow)).toBe(0);
    expect(countActiveReportFilters(defaultPeriod, 'v1', refNow)).toBe(1);
    expect(countActiveReportFilters({ ...defaultPeriod, selectedMonth: '2026-11' }, 'v1', refNow)).toBe(2);
    expect(countActiveReportFilters({ ...defaultPeriod, filterType: 'year' }, 'all', refNow)).toBe(1);

    expect(formatCompactPeriodLabel(defaultPeriod, refNow)).toBe('Dez/2026');
    expect(formatCompactPeriodLabel({ ...defaultPeriod, filterType: 'year', selectedYear: '2025' }, refNow)).toBe('2025');
    expect(
      formatCompactPeriodLabel(
        { ...defaultPeriod, filterType: 'custom', startDate: '2026-10-01', endDate: '2026-10-15' },
        refNow,
      ),
    ).toBe('01/10 – 15/10/26');

    expect(formatCompactCurrencyAxisTick(0)).toBe('R$ 0');
    expect(formatCompactCurrencyAxisTick(500)).toBe('R$ 500');
    expect(formatCompactCurrencyAxisTick(2000)).toBe('R$ 2k');
    expect(formatCompactCurrencyAxisTick(1500)).toBe('R$ 1,5k');
  });
});
