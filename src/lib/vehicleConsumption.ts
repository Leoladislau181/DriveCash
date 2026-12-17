import { Lancamento, Vehicle } from '@/types';
import { parseLocalDate } from '@/lib/utils';

export interface FuelTypeConsumption {
  litros: number;
  km: number;
}

export interface VehicleConsumptionResult {
  mediaKmL: string;
  consumptionByFuelType: Record<string, FuelTypeConsumption>;
}

interface ConsumptionCycle {
  distance: number;
  liters: number;
  consistentFuelType: string | null;
}

/**
 * Computes overall average consumption (last up to 3 full-tank cycles, with
 * safe fallback when < 2 full tanks exist) and per-fuel-type consumption.
 *
 * Baseline refuels at initial_odometer (distance <= 0) are never counted into
 * liters consumed so they do not halve the calculated efficiency.
 */
export function calculateVehicleConsumption(
  vehicle: Pick<Vehicle, 'initial_odometer'>,
  vLancamentos: Lancamento[],
): VehicleConsumptionResult {
  const consumptionByFuelType: Record<string, FuelTypeConsumption> = {};

  const sortedFuelEntries = vLancamentos
    .filter(
      (l) =>
        l.tipo === 'despesa' &&
        Number(l.fuel_liters) > 0 &&
        Number(l.odometer) > 0,
    )
    .sort((a, b) => {
      const odoDiff = Number(a.odometer) - Number(b.odometer);
      if (odoDiff !== 0) return odoDiff;
      return parseLocalDate(a.data).getTime() - parseLocalDate(b.data).getTime();
    });

  const fullTanks = sortedFuelEntries.filter((l) => l.is_full_tank === true);

  if (fullTanks.length >= 2) {
    const cycles: ConsumptionCycle[] = [];

    for (let i = 1; i < fullTanks.length; i++) {
      const prevFull = fullTanks[i - 1];
      const nextFull = fullTanks[i];
      const prevOdo = Number(prevFull.odometer) || 0;
      const nextOdo = Number(nextFull.odometer) || 0;
      const distance = nextOdo - prevOdo;
      if (distance <= 0) continue;

      const entriesInCycle = sortedFuelEntries.filter((l) => {
        const odo = Number(l.odometer) || 0;
        return odo > prevOdo && odo <= nextOdo;
      });
      const litersInCycle = entriesInCycle.reduce(
        (acc, l) => acc + (Number(l.fuel_liters) || 0),
        0,
      );
      if (litersInCycle <= 0) continue;

      const fuelTypes = new Set(
        [prevFull, ...entriesInCycle].map((l) => l.fuel_type || 'unknown'),
      );
      const consistentFuelType =
        fuelTypes.size === 1 ? Array.from(fuelTypes)[0] : null;

      cycles.push({
        distance,
        liters: litersInCycle,
        consistentFuelType,
      });
    }

    cycles.forEach((cycle) => {
      if (!cycle.consistentFuelType || cycle.consistentFuelType === 'unknown') {
        return;
      }
      if (!consumptionByFuelType[cycle.consistentFuelType]) {
        consumptionByFuelType[cycle.consistentFuelType] = { litros: 0, km: 0 };
      }
      consumptionByFuelType[cycle.consistentFuelType].km += cycle.distance;
      consumptionByFuelType[cycle.consistentFuelType].litros += cycle.liters;
    });

    const recentCycles = cycles.slice(-3);
    const totalRecentDist = recentCycles.reduce((sum, c) => sum + c.distance, 0);
    const totalRecentLiters = recentCycles.reduce((sum, c) => sum + c.liters, 0);

    const mediaKmL =
      totalRecentLiters > 0 && totalRecentDist > 0
        ? (totalRecentDist / totalRecentLiters).toFixed(2)
        : '0.00';

    return { mediaKmL, consumptionByFuelType };
  }

  // Fallback when fewer than 2 full tanks exist
  let totalLitros = 0;
  let kmRodadoCombustivel = 0;

  sortedFuelEntries.forEach((entry, index) => {
    const prevOdometer =
      index > 0
        ? Number(sortedFuelEntries[index - 1].odometer)
        : Number(vehicle.initial_odometer) || 0;
    const distance = Number(entry.odometer) - prevOdometer;

    // Skip baseline entry at initial_odometer (or duplicate odometer) since no distance was covered yet
    if (distance <= 0) {
      return;
    }

    const litros = Number(entry.fuel_liters) || 0;
    const consumedFuelType =
      index > 0
        ? sortedFuelEntries[index - 1].fuel_type || entry.fuel_type || 'unknown'
        : entry.fuel_type || 'unknown';

    if (!consumptionByFuelType[consumedFuelType]) {
      consumptionByFuelType[consumedFuelType] = { litros: 0, km: 0 };
    }

    totalLitros += litros;
    kmRodadoCombustivel += distance;
    consumptionByFuelType[consumedFuelType].litros += litros;
    consumptionByFuelType[consumedFuelType].km += distance;
  });

  const mediaKmL =
    totalLitros > 0 && kmRodadoCombustivel > 0
      ? (kmRodadoCombustivel / totalLitros).toFixed(2)
      : '0.00';

  return { mediaKmL, consumptionByFuelType };
}
