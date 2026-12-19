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
