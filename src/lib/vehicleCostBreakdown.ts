import { Categoria, Lancamento, Vehicle, VehicleOwnershipType } from '@/types';
import { DEFAULT_MONTHLY_DEPRECIATION_PERCENT } from '@/lib/calculatorGoal';
import {
  calculateFinancingSummary,
  getVehicleOwnershipLabel,
  resolveVehicleOwnershipType,
} from '@/lib/vehicleOwnership';
import { isPlannedLancamento } from '@/lib/plannedTransactions';

export type ExpenseCostBucket =
  | 'running'
  | 'ownership_rental'
  | 'ownership_installment'
  | 'ownership_insurance';

export interface VehicleOwnershipCostDetail {
  vehicleId: string;
  ownershipType: VehicleOwnershipType;
  ownershipLabel: string;
  // Paid-off
  estimatedValue: number;
  depreciationPercent: number;
  depreciationPeriod: number;
  // Financed
  installmentsPaid: number;
  installmentsRemaining: number;
  installmentsTotal: number;
  remainingBalance: number;
  nextPlannedInstallmentDate: string | null;
  nextPlannedInstallmentValue: number | null;
  // Rented
  rentalInPeriod: number;
  nextPlannedRentalDate: string | null;
  nextPlannedRentalValue: number | null;
  contractKmLimit: number | null;
  // Breakdown in period (realized only)
  runningCostInPeriod: number;
  installmentInPeriod: number;
  insuranceInPeriod: number;
  ownershipRealizedInPeriod: number;
  ownershipTotalWithEstimate: number;
}

export interface PeriodCostBreakdown {
  ganhos: number;
  custoDeRodar: number;
  aluguelRealizado: number;
  parcelaRealizada: number;
  seguroRealizado: number;
  custoDeTerRealizado: number;
  depreciacaoEstimada: number;
  depreciacaoPercent: number;
  custoDeTerTotal: number;
  resultadoOperacional: number;
  resultadoFinal: number;
  saldoRealizado: number;
  totalDespesasRealizadas: number;
  hasRealizedOwnershipCost: boolean;
  hasDepreciationEstimate: boolean;
  hasOwnershipCost: boolean;
  hasPaidOffWithEstimatedValue: boolean;
  periodMonths: number;
  byVehicle: Record<string, VehicleOwnershipCostDetail>;
}

function normalizeLabel(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function classifyExpenseBucket(
  lancamento: Pick<Lancamento, 'tipo' | 'planned_source' | 'categoria_id' | 'categorias'>,
  categoriasById?: Map<string, Categoria>,
): ExpenseCostBucket {
  if (lancamento.planned_source === 'vehicle_rental') {
    return 'ownership_rental';
  }
  if (lancamento.planned_source === 'vehicle_financing') {
    return 'ownership_installment';
  }
  if (lancamento.planned_source === 'vehicle_insurance') {
    return 'ownership_insurance';
  }

  const category = lancamento.categorias ?? (categoriasById ? categoriasById.get(lancamento.categoria_id) : undefined);
  const name = normalizeLabel(category?.nome);

  if (
    name === 'seguro' ||
    name === 'seguros' ||
    name.includes('seguro do veiculo') ||
    name.includes('seguro veiculo') ||
    name.includes('seguro auto') ||
    name.includes('seguro carro') ||
    name.includes('seguro moto')
  ) {
    return 'ownership_insurance';
  }

  if (
    name === 'aluguel' ||
    name.includes('aluguel') ||
    name.includes('locacao') ||
    name === 'rent'
  ) {
    return 'ownership_rental';
  }

  if (
    name.includes('parcela do veiculo') ||
    name.includes('parcela veiculo') ||
    name.includes('parcela financiamento') ||
    name.includes('parcela do carro') ||
    name.includes('parcela da moto') ||
    name === 'parcela' ||
    name === 'parcelas' ||
    name === 'financiamento' ||
    name.includes('financiamento')
  ) {
    return 'ownership_installment';
  }

  return 'running';
}

export function getPeriodMonthsFactor(params: {
  filterType: 'month' | 'year' | 'custom';
  start: Date;
  end: Date;
}): number {
  if (params.filterType === 'month') return 1;
  if (params.filterType === 'year') return 12;
  const msPerDay = 1000 * 60 * 60 * 24;
  const inclusiveDays = Math.max(
    1,
    Math.floor((params.end.getTime() - params.start.getTime()) / msPerDay) + 1,
  );
  return inclusiveDays / 30;
}

function getNextPlannedEntry(
  allLancamentos: Lancamento[],
  vehicleId: string,
  targetBucket: 'ownership_rental' | 'ownership_installment',
  categoriasById: Map<string, Categoria>,
  todayStr: string,
): { date: string; value: number } | null {
  const candidates = allLancamentos
    .filter((l) => {
      if (l.vehicle_id !== vehicleId) return false;
      if (l.tipo !== 'despesa') return false;
      if (!isPlannedLancamento(l)) return false;
      const d = (l.data || '').slice(0, 10);
      if (!d || d < todayStr) return false;
      return classifyExpenseBucket(l, categoriasById) === targetBucket;
    })
    .sort((a, b) => (a.data || '').localeCompare(b.data || ''));

  if (candidates.length === 0) return null;
  return {
    date: (candidates[0].data || '').slice(0, 10),
    value: Math.max(0, Number(candidates[0].valor) || 0),
  };
}

function buildEmptyVehicleDetail(
  vehicle: Vehicle,
  depreciationPercent: number,
  periodMonths: number,
  allLancamentos: Lancamento[],
  categoriasById: Map<string, Categoria>,
  todayStr: string,
): VehicleOwnershipCostDetail {
  const ownershipType = resolveVehicleOwnershipType(vehicle);
  const financing = calculateFinancingSummary(vehicle);
  const estimatedValue =
    ownershipType === 'paid_off' ? Math.max(0, Number(vehicle.estimated_value) || 0) : 0;
  const safeDepPct = Number.isFinite(depreciationPercent)
    ? Math.max(0, Math.min(100, depreciationPercent))
    : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
  const depreciationPeriod =
    ownershipType === 'paid_off' && estimatedValue > 0
      ? estimatedValue * (safeDepPct / 100) * periodMonths
      : 0;

  const nextInstallment =
    ownershipType === 'financed'
      ? getNextPlannedEntry(allLancamentos, vehicle.id, 'ownership_installment', categoriasById, todayStr)
      : null;

  const nextRental =
    ownershipType === 'rented'
      ? getNextPlannedEntry(allLancamentos, vehicle.id, 'ownership_rental', categoriasById, todayStr)
      : null;

  const contractKmLimit =
    ownershipType === 'rented' &&
    typeof vehicle.contract_km_limit === 'number' &&
    Number.isFinite(vehicle.contract_km_limit) &&
    vehicle.contract_km_limit > 0
      ? vehicle.contract_km_limit
      : null;

  return {
    vehicleId: vehicle.id,
    ownershipType,
    ownershipLabel: getVehicleOwnershipLabel(ownershipType),
    estimatedValue,
    depreciationPercent: safeDepPct,
    depreciationPeriod,
    installmentsPaid: financing.paidInstallments,
    installmentsRemaining: financing.remainingInstallments,
    installmentsTotal: financing.totalInstallments,
    remainingBalance: financing.remainingAmount,
    nextPlannedInstallmentDate: nextInstallment?.date ?? null,
    nextPlannedInstallmentValue: nextInstallment?.value ?? null,
    rentalInPeriod: 0,
    nextPlannedRentalDate: nextRental?.date ?? null,
    nextPlannedRentalValue: nextRental?.value ?? null,
    contractKmLimit,
    runningCostInPeriod: 0,
    installmentInPeriod: 0,
    insuranceInPeriod: 0,
    ownershipRealizedInPeriod: 0,
    ownershipTotalWithEstimate: depreciationPeriod,
  };
}

/**
 * Separates realized transactions into:
 * - Ganhos (realized receitas)
 * - Custo de rodar (combustível/energia, manutenção e demais despesas operacionais)
 * - Custo de ter o veículo (aluguel, parcela do veículo e depreciação estimada do quitado)
 *
 * Depreciation is strictly an estimate — it NEVER modifies saldoRealizado, cash balance,
 * or extrato entries.
 */
export function calculatePeriodCostBreakdown(params: {
  periodLancamentos: Lancamento[];
  allLancamentos?: Lancamento[];
  vehicles: Vehicle[];
  categorias: Categoria[];
  selectedVehicleId?: string;
  depreciationPercent?: number;
  periodMonths?: number;
  todayStr?: string;
}): PeriodCostBreakdown {
  const {
    periodLancamentos,
    allLancamentos = periodLancamentos,
    vehicles,
    categorias,
    selectedVehicleId = 'all',
    depreciationPercent = DEFAULT_MONTHLY_DEPRECIATION_PERCENT,
    periodMonths = 1,
    todayStr = new Date().toISOString().slice(0, 10),
  } = params;

  const safeDepPct = Number.isFinite(depreciationPercent)
    ? Math.max(0, Math.min(100, depreciationPercent))
    : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
  const safeMonths = Number.isFinite(periodMonths) && periodMonths > 0 ? periodMonths : 1;

  const categoriasById = new Map<string, Categoria>(categorias.map((c) => [c.id, c]));
  const vehiclesById = new Map<string, Vehicle>(vehicles.map((v) => [v.id, v]));

  const relevantVehicles = vehicles.filter((v) => {
    if (selectedVehicleId !== 'all') return v.id === selectedVehicleId;
    return v.status === 'active' || !v.status;
  });

  const byVehicle: Record<string, VehicleOwnershipCostDetail> = {};
  for (const v of relevantVehicles) {
    byVehicle[v.id] = buildEmptyVehicleDetail(
      v,
      safeDepPct,
      safeMonths,
      allLancamentos,
      categoriasById,
      todayStr,
    );
  }

  let ganhos = 0;
  let custoDeRodar = 0;
  let aluguelRealizado = 0;
  let parcelaRealizada = 0;
  let seguroRealizado = 0;

  for (const item of periodLancamentos) {
    if (isPlannedLancamento(item)) continue;
    if (selectedVehicleId !== 'all' && item.vehicle_id !== selectedVehicleId) continue;

    const val = Number(item.valor) || 0;
    if (item.tipo === 'receita') {
      ganhos += val;
      continue;
    }
    if (item.tipo !== 'despesa') continue;

    const bucket = classifyExpenseBucket(item, categoriasById);

    // Ensure non-active vehicle that appears in period transactions gets a detail entry
    let detail: VehicleOwnershipCostDetail | undefined;
    if (item.vehicle_id) {
      detail = byVehicle[item.vehicle_id];
      if (!detail) {
        const veh = vehiclesById.get(item.vehicle_id) ?? item.vehicles;
        if (veh) {
          detail = buildEmptyVehicleDetail(
            veh,
            safeDepPct,
            0, // sold/deactivated vehicles do not accrue new estimated depreciation
            allLancamentos,
            categoriasById,
            todayStr,
          );
          byVehicle[item.vehicle_id] = detail;
        }
      }
    }

    if (bucket === 'ownership_rental') {
      aluguelRealizado += val;
      if (detail) {
        detail.rentalInPeriod += val;
        detail.ownershipRealizedInPeriod += val;
        detail.ownershipTotalWithEstimate = detail.ownershipRealizedInPeriod + detail.depreciationPeriod;
      }
    } else if (bucket === 'ownership_installment') {
      parcelaRealizada += val;
      if (detail) {
        detail.installmentInPeriod += val;
        detail.ownershipRealizedInPeriod += val;
        detail.ownershipTotalWithEstimate = detail.ownershipRealizedInPeriod + detail.depreciationPeriod;
      }
    } else if (bucket === 'ownership_insurance') {
      seguroRealizado += val;
      if (detail) {
        detail.insuranceInPeriod += val;
        detail.ownershipRealizedInPeriod += val;
        detail.ownershipTotalWithEstimate = detail.ownershipRealizedInPeriod + detail.depreciationPeriod;
      }
    } else {
      custoDeRodar += val;
      if (detail) {
        detail.runningCostInPeriod += val;
      }
    }
  }

  // Sum depreciation strictly across eligible active (or explicitly selected) paid-off vehicles
  let depreciacaoEstimada = 0;
  let hasPaidOffWithEstimatedValue = false;
  for (const v of relevantVehicles) {
    const detail = byVehicle[v.id];
    if (!detail) continue;
    if (detail.ownershipType === 'paid_off' && detail.estimatedValue > 0) {
      hasPaidOffWithEstimatedValue = true;
      depreciacaoEstimada += detail.depreciationPeriod;
    }
  }

  const custoDeTerRealizado = aluguelRealizado + parcelaRealizada + seguroRealizado;
  const custoDeTerTotal = custoDeTerRealizado + depreciacaoEstimada;
  const totalDespesasRealizadas = custoDeRodar + custoDeTerRealizado;
  const resultadoOperacional = ganhos - custoDeRodar;
  const resultadoFinal = resultadoOperacional - custoDeTerTotal;
  const saldoRealizado = ganhos - totalDespesasRealizadas;

  const hasRealizedOwnershipCost = custoDeTerRealizado > 0;
  const hasDepreciationEstimate = depreciacaoEstimada > 0;
  const hasOwnershipCost = hasRealizedOwnershipCost || hasDepreciationEstimate;

  return {
    ganhos,
    custoDeRodar,
    aluguelRealizado,
    parcelaRealizada,
    seguroRealizado,
    custoDeTerRealizado,
    depreciacaoEstimada,
    depreciacaoPercent: safeDepPct,
    custoDeTerTotal,
    resultadoOperacional,
    resultadoFinal,
    saldoRealizado,
    totalDespesasRealizadas,
    hasRealizedOwnershipCost,
    hasDepreciationEstimate,
    hasOwnershipCost,
    hasPaidOffWithEstimatedValue,
    periodMonths: safeMonths,
    byVehicle,
  };
}

export interface CompoundDepreciationProjection {
  currentValue: number;
  monthlyPercent: number;
  monthlyDepreciation: number;
  projectedValue12Months: number;
  totalDepreciation12Months: number;
  monthByMonth: Array<{
    month: number;
    depreciation: number;
    remainingValue: number;
  }>;
}

/**
 * Calculates declining-balance (compound) depreciation projection over a number of months
 * (default 12 months at 1%/month). Used on the Veículos patrimônio card as a non-cash estimate:
 * each month depreciates from the remaining value after previous months' depreciation.
 */
export function calculateCompoundDepreciationProjection(
  estimatedValue: number,
  monthlyPercent: number = DEFAULT_MONTHLY_DEPRECIATION_PERCENT,
  months: number = 12,
): CompoundDepreciationProjection {
  const safeCurrentValue = Number.isFinite(estimatedValue) ? Math.max(0, estimatedValue) : 0;
  const safePercent = Number.isFinite(monthlyPercent)
    ? Math.max(0, Math.min(100, monthlyPercent))
    : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
  const safeMonths = Number.isFinite(months) && months > 0 ? Math.floor(months) : 12;

  const rate = safePercent / 100;
  const monthByMonth: CompoundDepreciationProjection['monthByMonth'] = [];
  let remaining = safeCurrentValue;

  for (let month = 1; month <= safeMonths; month += 1) {
    const depreciation = remaining * rate;
    remaining = Math.max(0, remaining - depreciation);
    monthByMonth.push({ month, depreciation, remainingValue: remaining });
  }

  const monthlyDepreciation = monthByMonth[0]?.depreciation ?? 0;
  const projectedValue12Months = monthByMonth[monthByMonth.length - 1]?.remainingValue ?? safeCurrentValue;

  return {
    currentValue: safeCurrentValue,
    monthlyPercent: safePercent,
    monthlyDepreciation,
    projectedValue12Months,
    totalDepreciation12Months: Math.max(0, safeCurrentValue - projectedValue12Months),
    monthByMonth,
  };
}

