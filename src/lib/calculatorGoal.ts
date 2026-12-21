import type { CalculatorGoal, Lancamento, Vehicle, VehicleInsurance, VehicleOwnershipType } from '@/types';
import { resolveVehicleOwnershipType } from '@/lib/vehicleOwnership';
import { calculateVehicleConsumption } from '@/lib/vehicleConsumption';
import { getActiveInsuranceForVehicle, getInsuranceMonthlyAmount } from '@/lib/vehicleInsurance';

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

export type CalcMode = 'weekly' | 'monthly';

export const DEFAULT_MONTHLY_DEPRECIATION_PERCENT = 1;
export const DEFAULT_MAINTENANCE_RESERVE_PER_KM = 0.15;

export function convertMonthlyToPeriodCost(monthlyValue: number, mode: CalcMode): number {
  const safe = Number.isFinite(monthlyValue) ? Math.max(0, monthlyValue) : 0;
  return mode === 'monthly' ? safe : (safe / 30) * 7;
}

export function convertWeeklyToPeriodCost(weeklyValue: number, mode: CalcMode): number {
  const safe = Number.isFinite(weeklyValue) ? Math.max(0, weeklyValue) : 0;
  return mode === 'weekly' ? safe : (safe / 7) * 30;
}

export interface VehicleCostDefaults {
  ownershipType: VehicleOwnershipType;
  fieldLabel: string;
  resultLabel: string;
  periodValue: number;
  monthlyEquivalent: number;
  defaultMaintenanceReservePerKm: number;
  estimatedValue: number;
  isEstimatedDepreciation: boolean;
  helperText: string;
}

export function resolveVehicleCostDefaults(
  vehicle: Pick<
    Vehicle,
    | 'type'
    | 'ownership_type'
    | 'contract_value'
    | 'rental_billing_period'
    | 'installment_value'
    | 'estimated_value'
    | 'maintenance_reserve'
  >,
  mode: CalcMode,
  depreciationPercent: number = DEFAULT_MONTHLY_DEPRECIATION_PERCENT,
): VehicleCostDefaults {
  const ownershipType = resolveVehicleOwnershipType(vehicle);
  const safeDepPct = Number.isFinite(depreciationPercent)
    ? Math.max(0, Math.min(100, depreciationPercent))
    : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;

  if (ownershipType === 'rented') {
    const rawContract = Math.max(0, Number(vehicle.contract_value) || 0);
    const isWeeklyContract = vehicle.rental_billing_period === 'weekly';
    const periodValue = isWeeklyContract
      ? convertWeeklyToPeriodCost(rawContract, mode)
      : convertMonthlyToPeriodCost(rawContract, mode);
    const monthlyEquivalent = isWeeklyContract ? (rawContract / 7) * 30 : rawContract;

    let helperText = '';
    if (rawContract > 0) {
      if (isWeeklyContract && mode === 'monthly') {
        helperText = 'Convertido do aluguel semanal (valor ÷ 7 × 30).';
      } else if (!isWeeklyContract && mode === 'weekly') {
        helperText = 'Convertido do aluguel mensal (valor ÷ 30 × 7).';
      } else {
        helperText = isWeeklyContract
          ? 'Puxado do cadastro do veículo (aluguel semanal).'
          : 'Puxado do cadastro do veículo (aluguel mensal).';
      }
    } else {
      helperText = 'Informe o aluguel no cadastro do veículo ou digite o valor acima.';
    }

    return {
      ownershipType,
      fieldLabel: mode === 'weekly' ? 'Aluguel (por semana)' : 'Aluguel (por mês)',
      resultLabel: mode === 'weekly' ? 'Aluguel / Semana' : 'Aluguel / Mês',
      periodValue,
      monthlyEquivalent,
      defaultMaintenanceReservePerKm: 0,
      estimatedValue: 0,
      isEstimatedDepreciation: false,
      helperText,
    };
  }

  if (ownershipType === 'financed') {
    const rawInstallment = Math.max(0, Number(vehicle.installment_value) || 0);
    const periodValue = convertMonthlyToPeriodCost(rawInstallment, mode);
    const defaultReserve =
      vehicle.maintenance_reserve !== undefined && vehicle.maintenance_reserve !== null
        ? Math.max(0, Number(vehicle.maintenance_reserve))
        : DEFAULT_MAINTENANCE_RESERVE_PER_KM;

    return {
      ownershipType,
      fieldLabel: mode === 'weekly' ? 'Parcela (rateio semanal)' : 'Parcela (mensal)',
      resultLabel: mode === 'weekly' ? 'Parcela / Semana' : 'Parcela / Mês',
      periodValue,
      monthlyEquivalent: rawInstallment,
      defaultMaintenanceReservePerKm: defaultReserve,
      estimatedValue: 0,
      isEstimatedDepreciation: false,
      helperText:
        rawInstallment > 0
          ? mode === 'weekly'
            ? 'Convertido da parcela mensal do veículo (valor ÷ 30 × 7).'
            : 'Puxado da parcela mensal cadastrada no veículo.'
          : 'Informe a parcela no cadastro do veículo ou digite o valor acima.',
    };
  }

  // Paid off (quitado) -> estimated monthly depreciation
  const estimatedValue = Math.max(0, Number(vehicle.estimated_value) || 0);
  const monthlyDepreciation = estimatedValue * (safeDepPct / 100);
  const periodValue = convertMonthlyToPeriodCost(monthlyDepreciation, mode);
  const defaultReserve =
    vehicle.maintenance_reserve !== undefined && vehicle.maintenance_reserve !== null
      ? Math.max(0, Number(vehicle.maintenance_reserve))
      : DEFAULT_MAINTENANCE_RESERVE_PER_KM;

  return {
    ownershipType,
    fieldLabel:
      mode === 'weekly'
        ? 'Depreciação estimada (rateio semanal)'
        : 'Depreciação estimada (mensal)',
    resultLabel: mode === 'weekly' ? 'Depreciação / Semana' : 'Depreciação / Mês',
    periodValue,
    monthlyEquivalent: monthlyDepreciation,
    defaultMaintenanceReservePerKm: defaultReserve,
    estimatedValue,
    isEstimatedDepreciation: true,
    helperText:
      estimatedValue > 0
        ? `Estimativa mensal (${safeDepPct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% ao mês sobre o valor do veículo). Pode ajustar ou zerar.`
        : 'Sem valor estimado cadastrado no veículo. Você pode preencher em Meus Veículos, digitar aqui ou deixar zerado.',
  };
}

export function resolveVehicleInsuranceMonthlyCost(
  insurances: VehicleInsurance[],
  vehicleId: string | null | undefined,
): { amount: number; insurance: VehicleInsurance | null } {
  const insurance = getActiveInsuranceForVehicle(insurances, vehicleId);
  if (!insurance) return { amount: 0, insurance: null };
  return { amount: getInsuranceMonthlyAmount(insurance), insurance };
}

export interface SimulationMetricsInput {
  mode: CalcMode;
  days: number;
  kmPerDay: number;
  profitGoal: number;
  fuelPrice: number;
  consumption: number;
  vehicleCostPeriod: number;
  insuranceCostPeriod?: number;
  maintenanceReservePerKm: number;
  otherFixedMonthly: number;
}

export interface SimulationMetricsResult {
  totalKm: number;
  fuelCost: number;
  maintenanceCostPerKm: number;
  maintenanceCost: number;
  vehicleCostPeriod: number;
  insuranceCostPeriod: number;
  otherFixedMonthly: number;
  otherFixedPeriod: number;
  fixedCost: number;
  totalCosts: number;
  profitGoal: number;
  totalRevenueNeeded: number;
  breakEvenPricePerKm: number;
  targetPricePerKm: number;
  profitPerKm: number;
  dailyGrossTarget: number;
  mode: CalcMode;
}

export function calculateSimulationMetrics(input: SimulationMetricsInput): SimulationMetricsResult {
  const days = Math.max(0, Number(input.days) || 0);
  const kmPerDay = Math.max(0, Number(input.kmPerDay) || 0);
  const profitGoal = Number(input.profitGoal) || 0;
  const fuelPrice = Math.max(0, Number(input.fuelPrice) || 0);
  const consumption = Math.max(0, Number(input.consumption) || 0);
  const vehicleCostPeriod = Math.max(0, Number(input.vehicleCostPeriod) || 0);
  const insuranceCostPeriod = Math.max(0, Number(input.insuranceCostPeriod) || 0);
  const maintenanceCostPerKm = Math.max(0, Number(input.maintenanceReservePerKm) || 0);
  const otherFixedMonthly = Math.max(0, Number(input.otherFixedMonthly) || 0);

  const totalKm = days * kmPerDay;
  const fuelCost = consumption > 0 ? (totalKm / consumption) * fuelPrice : 0;
  const maintenanceCost = totalKm * maintenanceCostPerKm;
  const otherFixedPeriod = convertMonthlyToPeriodCost(otherFixedMonthly, input.mode);
  const fixedCost = vehicleCostPeriod + insuranceCostPeriod + otherFixedPeriod;

  const totalCosts = fuelCost + maintenanceCost + fixedCost;
  const totalRevenueNeeded = Math.max(0, totalCosts + profitGoal);

  const breakEvenPricePerKm = totalKm > 0 ? totalCosts / totalKm : 0;
  const targetPricePerKm = totalKm > 0 ? totalRevenueNeeded / totalKm : 0;
  const profitPerKm = totalKm > 0 ? targetPricePerKm - breakEvenPricePerKm : 0;
  const dailyGrossTarget = days > 0 ? totalRevenueNeeded / days : 0;

  return {
    totalKm,
    fuelCost,
    maintenanceCostPerKm,
    maintenanceCost,
    vehicleCostPeriod,
    insuranceCostPeriod,
    otherFixedMonthly,
    otherFixedPeriod,
    fixedCost,
    totalCosts,
    profitGoal,
    totalRevenueNeeded,
    breakEvenPricePerKm,
    targetPricePerKm,
    profitPerKm,
    dailyGrossTarget,
    mode: input.mode,
  };
}

export interface GoalTrackingCostBreakdown {
  fuelCostPerKm: number;
  maintenanceReservePerKm: number;
  vehicleCostPeriod: number;
  insuranceCostPeriod: number;
  otherFixedPeriod: number;
  periodFixedCost: number;
  breakEvenPricePerKm: number;
  usesSnapshot: boolean;
}

/**
 * Resolves tracking costs for an active or historical goal.
 * Prefers snapshot fields saved when the goal was activated so subsequent
 * edits to the vehicle cadastro never alter historical/active tracking.
 */
export function resolveGoalSnapshotTrackingCosts(
  goal: CalculatorGoal,
  vehicle: Vehicle | undefined,
): GoalTrackingCostBreakdown {
  const hasSnapshot =
    goal.vehicle_cost_period !== undefined ||
    goal.insurance_cost_period !== undefined ||
    goal.maintenance_reserve_per_km !== undefined;

  const fuelCostPerKm = goal.consumption > 0 ? goal.fuel_price / goal.consumption : 0;
  const otherFixedPeriod = convertMonthlyToPeriodCost(goal.other_fixed || 0, goal.mode);

  if (hasSnapshot) {
    const vehicleCostPeriod = Math.max(0, Number(goal.vehicle_cost_period) || 0);
    const insuranceCostPeriod = Math.max(0, Number(goal.insurance_cost_period) || 0);
    const maintenanceReservePerKm = Math.max(0, Number(goal.maintenance_reserve_per_km) || 0);
    const periodFixedCost = vehicleCostPeriod + insuranceCostPeriod + otherFixedPeriod;
    const metaKm = Math.max(0, (goal.km_per_day || 0) * (goal.days_per_week || 0));
    const fallbackBreakEven =
      metaKm > 0
        ? (Math.max(0, goal.total_revenue_needed - goal.profit_goal) / metaKm)
        : 0;
    const breakEvenPricePerKm =
      goal.break_even_price_per_km !== undefined
        ? Math.max(0, Number(goal.break_even_price_per_km))
        : fallbackBreakEven;

    return {
      fuelCostPerKm,
      maintenanceReservePerKm,
      vehicleCostPeriod,
      insuranceCostPeriod,
      otherFixedPeriod,
      periodFixedCost,
      breakEvenPricePerKm,
      usesSnapshot: true,
    };
  }

  // Legacy fallback for goals created before snapshot fields existed
  const isRented = vehicle?.type === 'rented';
  const maintenanceReservePerKm = isRented
    ? 0
    : vehicle?.maintenance_reserve || DEFAULT_MAINTENANCE_RESERVE_PER_KM;
  const vehicleMonthly = isRented ? vehicle?.contract_value || 0 : 0;
  const vehicleCostPeriod = convertMonthlyToPeriodCost(vehicleMonthly, goal.mode);
  const periodFixedCost = vehicleCostPeriod + otherFixedPeriod;
  const metaKm = Math.max(0, (goal.km_per_day || 0) * (goal.days_per_week || 0));
  const breakEvenPricePerKm =
    metaKm > 0 ? Math.max(0, goal.total_revenue_needed - goal.profit_goal) / metaKm : 0;

  return {
    fuelCostPerKm,
    maintenanceReservePerKm,
    vehicleCostPeriod,
    insuranceCostPeriod: 0,
    otherFixedPeriod,
    periodFixedCost,
    breakEvenPricePerKm,
    usesSnapshot: false,
  };
}

export interface FlexFuelDefaultPair {
  gasolina: { price: number | null; consumption: number | null };
  etanol: { price: number | null; consumption: number | null };
}

export function resolveFlexFuelDefaults(
  vehicle: Pick<Vehicle, 'initial_odometer'>,
  vLancamentos: Lancamento[],
): FlexFuelDefaultPair {
  const fuelEntries = vLancamentos
    .filter((l) => l.tipo === 'despesa' && Number(l.fuel_price_per_liter) > 0)
    .sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());

  const { mediaKmL, consumptionByFuelType } = calculateVehicleConsumption(vehicle, vLancamentos);
  const overallAvg = Number(mediaKmL) > 0 ? Number(mediaKmL) : null;

  const pickFuel = (fuelKey: 'gasolina' | 'etanol') => {
    const priced = fuelEntries.find((l) => l.fuel_type === fuelKey && Number(l.fuel_price_per_liter) > 0);
    const group = consumptionByFuelType[fuelKey];
    const specificAvg =
      group && group.litros > 0 && group.km > 0
        ? Math.round((group.km / group.litros) * 100) / 100
        : null;

    return {
      price: priced?.fuel_price_per_liter ? Number(priced.fuel_price_per_liter) : null,
      consumption: specificAvg ?? overallAvg,
    };
  };

  return {
    gasolina: pickFuel('gasolina'),
    etanol: pickFuel('etanol'),
  };
}


