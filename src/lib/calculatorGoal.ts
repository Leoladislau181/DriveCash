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
