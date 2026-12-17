import { isWithinInterval } from 'date-fns';
import { FuelType, Lancamento, Vehicle, WorkShift } from '@/types';
import { parseLocalDate } from '@/lib/utils';
import { formatFuelTypeLabel } from '@/lib/reportExport';
import {
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  DEFAULT_EV_ENERGY_RATE,
  getEnergyLabels,
  isElectricFuel,
  isElectricVehicle,
} from '@/lib/vehicleEnergy';
import {
  calculateWorkShiftDistance,
  calculateWorkShiftMinutes,
} from '@/lib/reportMetrics';

export type ConsumptionSource = 'period' | 'history' | 'none';

export interface ConsumptionMetric {
  realKmPerLiter: number | null;
  source: ConsumptionSource;
  cycleCount: number;
  cycleDistance: number;
  cycleLiters: number;
}

export interface RealFuelConsumptionSummary {
  overall: ConsumptionMetric;
  byFuelType: Record<string, ConsumptionMetric>;
  byVehicle: Record<string, ConsumptionMetric>;
}

export type EnergyFleetScope = 'combustion' | 'electric' | 'mixed';

export interface FuelSummaryCardItem {
  tipo: string;
  label: string;
  isElectric: boolean;
  unitShort: 'kWh' | 'L';
  efficiencyUnit: 'km/kWh' | 'km/L';
  valor: number;
  litros: number;
  refuelCount: number;
  precoMedioPorLitro: number;
  realKmPerLiter: number | null;
  consumptionSource: ConsumptionSource;
  custoPorKm: number | null;
}

export interface FuelSummaryResult {
  cards: FuelSummaryCardItem[];
  energyScope: EnergyFleetScope;
  totalValor: number;
  totalLitros: number;
  totalCombustionValor: number;
  totalCombustionLiters: number;
  totalElectricValor: number;
  totalElectricKwh: number;
  overallAvgPricePerLiter: number;
  overallRealKmPerLiter: number | null;
  overallConsumptionSource: ConsumptionSource;
  overallFuelCostPerKm: number | null;
}

export interface VehicleReportRow {
  vehicleId: string;
  nome: string;
  placa: string;
  isElectric: boolean;
  receitas: number;
  despesas: number;
  saldo: number;
  margemLucro: number;
  kmRodados: number;
  ganhoPorKm: number;
  lucroPorKm: number;
  totalMinutes: number;
  ganhoPorHora: number;
  lucroPorHora: number;
  realKmPerLiter: number | null;
  isMostProfitable: boolean;
}

interface CycleAccumulator {
  distance: number;
  liters: number;
  cycles: number;
}

function toMetric(acc: CycleAccumulator | undefined, source: ConsumptionSource): ConsumptionMetric {
  if (!acc || acc.liters <= 0 || acc.distance <= 0 || acc.cycles <= 0) {
    return {
      realKmPerLiter: null,
      source: 'none',
      cycleCount: 0,
      cycleDistance: 0,
      cycleLiters: 0,
    };
  }
  return {
    realKmPerLiter: acc.distance / acc.liters,
    source,
    cycleCount: acc.cycles,
    cycleDistance: acc.distance,
    cycleLiters: acc.liters,
  };
}

function addToAcc(map: Record<string, CycleAccumulator>, key: string, distance: number, liters: number) {
  if (!map[key]) {
    map[key] = { distance: 0, liters: 0, cycles: 0 };
  }
  map[key].distance += distance;
  map[key].liters += liters;
  map[key].cycles += 1;
}

export function calculateRealFuelConsumption(params: {
  lancamentos: Lancamento[];
  start?: Date;
  end?: Date;
  selectedVehicleId: string;
}): RealFuelConsumptionSummary {
  const { lancamentos, start, end, selectedVehicleId } = params;
  const hasRange = Boolean(start && end);

  const refuelingsByVehicle = new Map<string, Lancamento[]>();
  lancamentos.forEach((l) => {
    if (l.tipo !== 'despesa') return;
    if (!l.vehicle_id) return;
    if (selectedVehicleId !== 'all' && l.vehicle_id !== selectedVehicleId) return;
    const liters = Number(l.fuel_liters) || 0;
    const odo = Number(l.odometer) || 0;
    if (liters <= 0 || odo <= 0) return;
    if (end && parseLocalDate(l.data) > end) return;

    const list = refuelingsByVehicle.get(l.vehicle_id) || [];
    list.push(l);
    refuelingsByVehicle.set(l.vehicle_id, list);
  });

  const periodOverallAcc: CycleAccumulator = { distance: 0, liters: 0, cycles: 0 };
  const historyOverallAcc: CycleAccumulator = { distance: 0, liters: 0, cycles: 0 };

  const periodFuelAcc: Record<string, CycleAccumulator> = {};
  const historyFuelAcc: Record<string, CycleAccumulator> = {};

  const periodVehicleAcc: Record<string, CycleAccumulator> = {};
  const historyVehicleAcc: Record<string, CycleAccumulator> = {};

  refuelingsByVehicle.forEach((entries, vehicleId) => {
    const sorted = [...entries].sort((a, b) => {
      const odoDiff = Number(a.odometer) - Number(b.odometer);
      if (odoDiff !== 0) return odoDiff;
      return parseLocalDate(a.data).getTime() - parseLocalDate(b.data).getTime();
    });

    const fullTanks = sorted.filter((entry) => entry.is_full_tank === true);
    if (fullTanks.length < 2) return;

    // Build all valid full-tank cycles; use recent 3 cycles for history fallback
    const cycles: Array<{
      distance: number;
      liters: number;
      inPeriod: boolean;
      consistentFuelType: string | null;
    }> = [];

    for (let i = 1; i < fullTanks.length; i++) {
      const prevFull = fullTanks[i - 1];
      const nextFull = fullTanks[i];
      const prevOdo = Number(prevFull.odometer) || 0;
      const nextOdo = Number(nextFull.odometer) || 0;
      const distance = nextOdo - prevOdo;
      if (distance <= 0) continue;

      const entriesInCycle = sorted.filter((entry) => {
        const odo = Number(entry.odometer) || 0;
        return odo > prevOdo && odo <= nextOdo;
      });
      const litersInCycle = entriesInCycle.reduce(
        (sum, entry) => sum + (Number(entry.fuel_liters) || 0),
        0,
      );
      if (litersInCycle <= 0) continue;

      const fuelTypes = new Set(
        [prevFull, ...entriesInCycle].map((entry) => entry.fuel_type || 'Não especificado'),
      );
      const consistentFuelType =
        fuelTypes.size === 1 ? Array.from(fuelTypes)[0] : null;

      const endDate = parseLocalDate(nextFull.data);
      const inPeriod = hasRange
        ? isWithinInterval(endDate, { start: start!, end: end! })
        : false;

      cycles.push({
        distance,
        liters: litersInCycle,
        inPeriod,
        consistentFuelType,
      });
    }

    // Period cycles
    cycles
      .filter((c) => c.inPeriod)
      .forEach((c) => {
        periodOverallAcc.distance += c.distance;
        periodOverallAcc.liters += c.liters;
        periodOverallAcc.cycles += 1;
        addToAcc(periodVehicleAcc, vehicleId, c.distance, c.liters);
        if (c.consistentFuelType) {
          addToAcc(periodFuelAcc, c.consistentFuelType, c.distance, c.liters);
        }
      });

    // History fallback uses up to last 3 cycles per vehicle (consistent with Veiculos page)
    cycles.slice(-3).forEach((c) => {
      historyOverallAcc.distance += c.distance;
      historyOverallAcc.liters += c.liters;
      historyOverallAcc.cycles += 1;
      addToAcc(historyVehicleAcc, vehicleId, c.distance, c.liters);
      if (c.consistentFuelType) {
        addToAcc(historyFuelAcc, c.consistentFuelType, c.distance, c.liters);
      }
    });
  });

  const overall =
    periodOverallAcc.cycles > 0
      ? toMetric(periodOverallAcc, 'period')
      : toMetric(historyOverallAcc, 'history');

  const allFuelKeys = new Set([
    ...Object.keys(periodFuelAcc),
    ...Object.keys(historyFuelAcc),
  ]);
  const byFuelType: Record<string, ConsumptionMetric> = {};
  allFuelKeys.forEach((fuelKey) => {
    if (periodFuelAcc[fuelKey]?.cycles > 0) {
      byFuelType[fuelKey] = toMetric(periodFuelAcc[fuelKey], 'period');
    } else if (historyFuelAcc[fuelKey]?.cycles > 0) {
      byFuelType[fuelKey] = toMetric(historyFuelAcc[fuelKey], 'history');
    }
  });

  const allVehicleKeys = new Set([
    ...Object.keys(periodVehicleAcc),
    ...Object.keys(historyVehicleAcc),
  ]);
  const byVehicle: Record<string, ConsumptionMetric> = {};
  allVehicleKeys.forEach((vehicleId) => {
    if (periodVehicleAcc[vehicleId]?.cycles > 0) {
      byVehicle[vehicleId] = toMetric(periodVehicleAcc[vehicleId], 'period');
    } else if (historyVehicleAcc[vehicleId]?.cycles > 0) {
      byVehicle[vehicleId] = toMetric(historyVehicleAcc[vehicleId], 'history');
    }
  });

  return {
    overall,
    byFuelType,
    byVehicle,
  };
}

export function buildFuelSummaryCards(params: {
  filteredLancamentos: Lancamento[];
  allLancamentos: Lancamento[];
  start: Date;
  end: Date;
  selectedVehicleId: string;
}): FuelSummaryResult {
  const { filteredLancamentos, allLancamentos, start, end, selectedVehicleId } = params;

  const consumption = calculateRealFuelConsumption({
    lancamentos: allLancamentos,
    start,
    end,
    selectedVehicleId,
  });

  const grouped = new Map<
    string,
    { valor: number; litros: number; refuelCount: number }
  >();

  let totalValor = 0;
  let totalLitros = 0;
  let totalCombustionValor = 0;
  let totalCombustionLiters = 0;
  let totalElectricValor = 0;
  let totalElectricKwh = 0;

  filteredLancamentos.forEach((l) => {
    if (l.tipo !== 'despesa') return;
    const liters = Number(l.fuel_liters) || 0;
    if (liters <= 0) return;

    const valor = Number(l.valor) || 0;
    const fuelKey = l.fuel_type || (isElectricVehicle(l.vehicles) ? 'eletrico' : 'Não especificado');

    const existing = grouped.get(fuelKey) || { valor: 0, litros: 0, refuelCount: 0 };
    existing.valor += valor;
    existing.litros += liters;
    existing.refuelCount += 1;
    grouped.set(fuelKey, existing);

    totalValor += valor;
    totalLitros += liters;
    if (isElectricFuel(fuelKey)) {
      totalElectricValor += valor;
      totalElectricKwh += liters;
    } else {
      totalCombustionValor += valor;
      totalCombustionLiters += liters;
    }
  });

  const cards: FuelSummaryCardItem[] = Array.from(grouped.entries())
    .map(([tipo, data]) => {
      const precoMedioPorLitro = data.litros > 0 ? data.valor / data.litros : 0;
      const fuelMetric = consumption.byFuelType[tipo];
      const realKmPerLiter = fuelMetric?.realKmPerLiter ?? null;
      const consumptionSource: ConsumptionSource = fuelMetric?.source ?? 'none';
      const custoPorKm =
        realKmPerLiter && realKmPerLiter > 0 && precoMedioPorLitro > 0
          ? precoMedioPorLitro / realKmPerLiter
          : null;
      const isEvCard = isElectricFuel(tipo);
      const labels = getEnergyLabels(isEvCard);

      return {
        tipo,
        label: tipo === 'Não especificado' ? 'Não especificado' : formatFuelTypeLabel(tipo as FuelType),
        isElectric: isEvCard,
        unitShort: labels.unitShort,
        efficiencyUnit: labels.efficiencyUnit,
        valor: data.valor,
        litros: data.litros,
        refuelCount: data.refuelCount,
        precoMedioPorLitro,
        realKmPerLiter,
        consumptionSource,
        custoPorKm,
      };
    })
    .sort((a, b) => b.valor - a.valor);

  const hasElectric = cards.some((c) => c.isElectric);
  const hasCombustion = cards.some((c) => !c.isElectric);
  const energyScope: EnergyFleetScope =
    hasElectric && hasCombustion ? 'mixed' : hasElectric ? 'electric' : 'combustion';

  const overallAvgPricePerLiter =
    energyScope === 'mixed'
      ? 0
      : totalLitros > 0
        ? totalValor / totalLitros
        : 0;
  const overallRealKmPerLiter =
    energyScope === 'mixed' ? null : consumption.overall.realKmPerLiter;
  const overallConsumptionSource: ConsumptionSource =
    energyScope === 'mixed' ? 'none' : consumption.overall.source;
  const overallFuelCostPerKm =
    overallRealKmPerLiter && overallRealKmPerLiter > 0 && overallAvgPricePerLiter > 0
      ? overallAvgPricePerLiter / overallRealKmPerLiter
      : null;

  return {
    cards,
    energyScope,
    totalValor,
    totalLitros,
    totalCombustionValor,
    totalCombustionLiters,
    totalElectricValor,
    totalElectricKwh,
    overallAvgPricePerLiter,
    overallRealKmPerLiter,
    overallConsumptionSource,
    overallFuelCostPerKm,
  };
}

export function buildVehicleReportRows(params: {
  filteredLancamentos: Lancamento[];
  allLancamentos: Lancamento[];
  vehicles: Vehicle[];
  workShifts: WorkShift[];
  start: Date;
  end: Date;
  selectedVehicleId: string;
}): VehicleReportRow[] {
  const {
    filteredLancamentos,
    allLancamentos,
    vehicles,
    workShifts,
    start,
    end,
    selectedVehicleId,
  } = params;

  const vehicleLookup = new Map<string, Vehicle>();
  vehicles.forEach((v) => vehicleLookup.set(v.id, v));

  const consumption = calculateRealFuelConsumption({
    lancamentos: allLancamentos,
    start,
    end,
    selectedVehicleId,
  });

  const acc = new Map<
    string,
    {
      vehicleId: string;
      nome: string;
      placa: string;
      isElectric: boolean;
      receitas: number;
      despesas: number;
      lancamentoKm: number;
      shiftKm: number;
      totalMinutes: number;
    }
  >();

  const ensureVehicleBucket = (vehicleId: string, joined?: Vehicle) => {
    let bucket = acc.get(vehicleId);
    if (!bucket) {
      const meta = vehicleLookup.get(vehicleId) || joined;
      bucket = {
        vehicleId,
        nome: meta?.name || 'Veículo',
        placa: meta?.plate || '',
        isElectric: isElectricVehicle(meta),
        receitas: 0,
        despesas: 0,
        lancamentoKm: 0,
        shiftKm: 0,
        totalMinutes: 0,
      };
      acc.set(vehicleId, bucket);
    }
    return bucket;
  };

  filteredLancamentos.forEach((l) => {
    if (!l.vehicle_id) return;
    if (l.tipo !== 'receita' && l.tipo !== 'despesa') return;
    const bucket = ensureVehicleBucket(l.vehicle_id, l.vehicles);
    const valor = Number(l.valor) || 0;
    if (l.tipo === 'receita') {
      bucket.receitas += valor;
      const km = Number(l.km_rodados) || 0;
      if (km > 0) bucket.lancamentoKm += km;
    } else if (l.tipo === 'despesa') {
      bucket.despesas += valor;
    }
  });

  workShifts.forEach((s) => {
    if (s.type !== 'work') return;
    if (!s.vehicle_id) return;
    if (selectedVehicleId !== 'all' && s.vehicle_id !== selectedVehicleId) return;
    const sDate = parseLocalDate(s.date);
    if (!isWithinInterval(sDate, { start, end })) return;

    const bucket = ensureVehicleBucket(s.vehicle_id);
    bucket.totalMinutes += calculateWorkShiftMinutes(s);
    bucket.shiftKm += calculateWorkShiftDistance(s);
  });

  const sorted = Array.from(acc.values())
    .map((item) => {
      const saldo = item.receitas - item.despesas;
      const margemLucro = item.receitas > 0 ? (saldo / item.receitas) * 100 : 0;
      const kmRodados = Math.max(item.shiftKm, item.lancamentoKm);
      const totalHours = item.totalMinutes / 60;
      const ganhoPorKm = kmRodados > 0 ? item.receitas / kmRodados : 0;
      const lucroPorKm = kmRodados > 0 ? saldo / kmRodados : 0;
      const ganhoPorHora = totalHours > 0 ? item.receitas / totalHours : 0;
      const lucroPorHora = totalHours > 0 ? saldo / totalHours : 0;
      const realKmPerLiter = consumption.byVehicle[item.vehicleId]?.realKmPerLiter ?? null;

      return {
        vehicleId: item.vehicleId,
        nome: item.nome,
        placa: item.placa,
        isElectric: item.isElectric,
        receitas: item.receitas,
        despesas: item.despesas,
        saldo,
        margemLucro,
        kmRodados,
        ganhoPorKm,
        lucroPorKm,
        totalMinutes: item.totalMinutes,
        ganhoPorHora,
        lucroPorHora,
        realKmPerLiter,
        isMostProfitable: false,
      };
    })
    .sort((a, b) => {
      if (b.saldo !== a.saldo) return b.saldo - a.saldo;
      if (b.margemLucro !== a.margemLucro) return b.margemLucro - a.margemLucro;
      return b.receitas - a.receitas;
    });

  if (sorted.length >= 2 && sorted[0].saldo > 0) {
    sorted[0].isMostProfitable = true;
  }

  return sorted;
}

export interface ShiftFuelEstimateResult {
  estimatedFuelCost: number;
  averageFuelPrice: number;
  effectiveKmL: number;
  isRealConsumption: boolean;
  isElectricContext: boolean;
  isMixedFleet: boolean;
  fuelCostPerKm: number;
}

interface PriceAcc {
  liters: number;
  cost: number;
}

function addPriceAcc(map: Record<string, PriceAcc>, key: string, liters: number, cost: number) {
  if (!map[key]) {
    map[key] = { liters: 0, cost: 0 };
  }
  map[key].liters += liters;
  map[key].cost += cost;
}

function getAvgFromAcc(acc?: PriceAcc): number | null {
  if (!acc || acc.liters <= 0) return null;
  return acc.cost / acc.liters;
}

export function calculateShiftFuelEstimate(params: {
  allocations: Array<{ shift: Pick<WorkShift, 'vehicle_id'>; distanceKm: number }>;
  lancamentos: Lancamento[];
  vehicles: Vehicle[];
  start: Date;
  end: Date;
  selectedVehicleId: string;
  energyScope: EnergyFleetScope;
}): ShiftFuelEstimateResult {
  const {
    allocations,
    lancamentos,
    vehicles,
    start,
    end,
    selectedVehicleId,
    energyScope,
  } = params;

  const vehicleLookup = new Map<string, Vehicle>();
  vehicles.forEach((v) => vehicleLookup.set(v.id, v));

  const selectedVehicleObj =
    selectedVehicleId !== 'all' ? vehicleLookup.get(selectedVehicleId) || null : null;

  const consumption = calculateRealFuelConsumption({
    lancamentos,
    start,
    end,
    selectedVehicleId,
  });

  const periodPriceByVehicle: Record<string, PriceAcc> = {};
  const historyPriceByVehicle: Record<string, PriceAcc> = {};
  const periodPriceByEnergy: Record<'electric' | 'combustion', PriceAcc> = {
    electric: { liters: 0, cost: 0 },
    combustion: { liters: 0, cost: 0 },
  };
  const historyPriceByEnergy: Record<'electric' | 'combustion', PriceAcc> = {
    electric: { liters: 0, cost: 0 },
    combustion: { liters: 0, cost: 0 },
  };

  lancamentos.forEach((l) => {
    if (l.tipo !== 'despesa') return;
    if (selectedVehicleId !== 'all' && l.vehicle_id !== selectedVehicleId) return;
    const liters = Number(l.fuel_liters) || 0;
    if (liters <= 0) return;
    const cost = Number(l.valor);
    if (!Number.isFinite(cost) || cost < 0) return;
    const d = parseLocalDate(l.data);
    if (d > end) return;

    const vehicle = l.vehicle_id ? vehicleLookup.get(l.vehicle_id) || l.vehicles : l.vehicles;
    const isEvEntry = isElectricFuel(l.fuel_type) || isElectricVehicle(vehicle);
    const energyKey: 'electric' | 'combustion' = isEvEntry ? 'electric' : 'combustion';
    const inPeriod = isWithinInterval(d, { start, end });

    addPriceAcc(historyPriceByEnergy, energyKey, liters, cost);
    if (inPeriod) {
      addPriceAcc(periodPriceByEnergy, energyKey, liters, cost);
    }
    if (l.vehicle_id) {
      addPriceAcc(historyPriceByVehicle, l.vehicle_id, liters, cost);
      if (inPeriod) {
        addPriceAcc(periodPriceByVehicle, l.vehicle_id, liters, cost);
      }
    }
  });

  const distanceByVehicle = new Map<string, number>();
  allocations.forEach((alloc) => {
    const key = alloc.shift.vehicle_id || '__unassigned__';
    distanceByVehicle.set(key, (distanceByVehicle.get(key) || 0) + (alloc.distanceKm || 0));
  });

  const withDistance = Array.from(distanceByVehicle.entries()).filter(([, km]) => km > 0);
  const targetEntries: Array<[string, number]> =
    withDistance.length > 0
      ? withDistance
      : distanceByVehicle.size > 0
        ? Array.from(distanceByVehicle.keys()).map((id) => [id, 0])
        : [[selectedVehicleId !== 'all' ? selectedVehicleId : '__unassigned__', 0]];

  const evaluated = targetEntries.map(([vehicleId, distanceKm]) => {
    const vehicle =
      vehicleId !== '__unassigned__' ? vehicleLookup.get(vehicleId) || null : selectedVehicleObj;
    const isEv = vehicle
      ? isElectricVehicle(vehicle)
      : selectedVehicleObj
        ? isElectricVehicle(selectedVehicleObj)
        : energyScope === 'electric';

    const realMetric =
      vehicleId !== '__unassigned__'
        ? consumption.byVehicle[vehicleId]
        : energyScope !== 'mixed'
          ? consumption.overall
          : undefined;

    const isReal = Boolean(realMetric?.realKmPerLiter && realMetric.realKmPerLiter > 0);
    const fallbackEfficiency = isEv ? DEFAULT_EV_EFFICIENCY_KM_PER_KWH : 10;
    const effectiveKmL = isReal ? realMetric!.realKmPerLiter! : fallbackEfficiency;

    const energyKey: 'electric' | 'combustion' = isEv ? 'electric' : 'combustion';
    const fallbackPrice = isEv
      ? vehicle?.home_energy_rate && vehicle.home_energy_rate > 0
        ? vehicle.home_energy_rate
        : DEFAULT_EV_ENERGY_RATE
      : 5.5;

    const avgPrice =
      (vehicleId !== '__unassigned__'
        ? getAvgFromAcc(periodPriceByVehicle[vehicleId]) ??
          getAvgFromAcc(historyPriceByVehicle[vehicleId])
        : null) ??
      getAvgFromAcc(periodPriceByEnergy[energyKey]) ??
      getAvgFromAcc(historyPriceByEnergy[energyKey]) ??
      fallbackPrice;

    const impliedUnits = distanceKm > 0 && effectiveKmL > 0 ? distanceKm / effectiveKmL : 0;
    const cost = impliedUnits * avgPrice;

    return {
      isEv,
      isReal,
      distanceKm,
      effectiveKmL,
      avgPrice,
      impliedUnits,
      cost,
    };
  });

  const hasComb = evaluated.some((e) => !e.isEv);
  const hasEv = evaluated.some((e) => e.isEv);
  const isMixedFleet = hasComb && hasEv;
  const isElectricContext = !isMixedFleet && hasEv;

  const totalDistance = evaluated.reduce((s, e) => s + e.distanceKm, 0);
  const estimatedFuelCost = evaluated.reduce((s, e) => s + e.cost, 0);
  const totalUnits = evaluated.reduce((s, e) => s + e.impliedUnits, 0);

  const fuelCostPerKm =
    totalDistance > 0
      ? estimatedFuelCost / totalDistance
      : evaluated.length === 1 && evaluated[0].effectiveKmL > 0
        ? evaluated[0].avgPrice / evaluated[0].effectiveKmL
        : 0;

  if (isMixedFleet) {
    return {
      estimatedFuelCost,
      averageFuelPrice: 0,
      effectiveKmL: 0,
      isRealConsumption: evaluated.every((e) => e.isReal),
      isElectricContext: false,
      isMixedFleet: true,
      fuelCostPerKm,
    };
  }

  const single = evaluated.length === 1 ? evaluated[0] : null;
  const effectiveKmL =
    single !== null
      ? single.effectiveKmL
      : totalDistance > 0 && totalUnits > 0
        ? totalDistance / totalUnits
        : evaluated[0]?.effectiveKmL ?? (isElectricContext ? DEFAULT_EV_EFFICIENCY_KM_PER_KWH : 10);

  const averageFuelPrice =
    single !== null
      ? single.avgPrice
      : totalUnits > 0
        ? estimatedFuelCost / totalUnits
        : evaluated[0]?.avgPrice ?? (isElectricContext ? DEFAULT_EV_ENERGY_RATE : 5.5);

  return {
    estimatedFuelCost,
    averageFuelPrice,
    effectiveKmL,
    isRealConsumption: evaluated.length > 0 && evaluated.every((e) => e.isReal),
    isElectricContext,
    isMixedFleet: false,
    fuelCostPerKm,
  };
}
