export interface GoalProgressInput {
  realGross: number;
  realTotalCost: number;
  profitGoal: number;
  hasActivity: boolean;
}

export interface GoalProgressStatus {
  barColor: string;
  barWidth: number;
  barLabelPercent: string;
}

/**
 * Calculates the progress bar state for CalculatorGoal cards relative to the
 * user's profit goal (or cost recovery when no profit goal is defined).
 *
 * When there is no activity recorded in the goal window yet, progress stays at
 * 0% instead of showing an alarming "-100%" caused solely by fixed/pro-rata costs.
 */
export function calculateGoalProgressStatus({
  realGross,
  realTotalCost,
  profitGoal,
  hasActivity,
}: GoalProgressInput): GoalProgressStatus {
  if (!hasActivity) {
    return {
      barColor: 'bg-amber-500',
      barWidth: 0,
      barLabelPercent: '0',
    };
  }

  const realProfit = realGross - realTotalCost;

  if (realProfit < 0) {
    const rawNegativePct =
      profitGoal > 0
        ? (Math.abs(realProfit) / profitGoal) * 100
        : realTotalCost > 0
          ? ((realTotalCost - realGross) / realTotalCost) * 100
          : 0;
    const clampedWidth = Math.min(100, Math.max(0, rawNegativePct));
    const rounded = Math.min(100, Math.round(clampedWidth));
    return {
      barColor: 'bg-red-500',
      barWidth: clampedWidth,
      barLabelPercent: rounded > 0 ? `-${rounded}` : '0',
    };
  }

  if (profitGoal > 0) {
    const rawPositivePct = (realProfit / profitGoal) * 100;
    const clampedWidth = Math.min(100, Math.max(0, rawPositivePct));
    return {
      barColor: realProfit >= profitGoal ? 'bg-emerald-500' : 'bg-amber-500',
      barWidth: clampedWidth,
      barLabelPercent: String(Math.round(Math.max(0, rawPositivePct))),
    };
  }

  const fallbackPct = realGross > 0 ? 100 : 0;
  return {
    barColor: fallbackPct >= 100 ? 'bg-emerald-500' : 'bg-amber-500',
    barWidth: fallbackPct,
    barLabelPercent: String(fallbackPct),
  };
}

export interface GoalPeriodSummary {
  startDate: Date;
  endDate: Date;
  startDateStr: string;
  endDateStr: string;
  durationDays: number;
}

/**
 * Strictly parses a YYYY-MM-DD value at local noon so timezone/DST offsets
 * never shift the chosen calendar day backwards or forwards.
 */
export function parseGoalDateInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value || '').trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);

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

function toIsoDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getGoalPeriodSummary(
  startDateInput: string,
  mode: 'weekly' | 'monthly',
): GoalPeriodSummary | null {
  const startDate = parseGoalDateInput(startDateInput);
  if (!startDate) return null;

  const durationDays = mode === 'weekly' ? 7 : 30;
  const endDate = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate() + (durationDays - 1),
    12,
    0,
    0,
    0,
  );

  return {
    startDate,
    endDate,
    startDateStr: toIsoDateOnly(startDate),
    endDateStr: toIsoDateOnly(endDate),
    durationDays,
  };
}

