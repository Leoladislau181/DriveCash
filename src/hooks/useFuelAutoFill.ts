import { useState, useEffect } from 'react';
import { Lancamento, Vehicle, FuelType, WorkShift } from '@/types';
import { formatCurrency, parseCurrency, parseLocalDate } from '@/lib/utils';
import { isElectricVehicle } from '@/lib/vehicleEnergy';
import { getVehicleCurrentOdometer } from '@/lib/workShifts';

const EMPTY_SHIFTS: WorkShift[] = [];

interface UseFuelAutoFillProps {
  vehicleId: string;
  fuelType: FuelType | null;
  lancamentos: Lancamento[];
  vehicles: Vehicle[];
  workShifts?: WorkShift[];
  isActive: boolean; // e.g., is expense and is fuel category and not editing
  valorStr: string;
  pricePerLiterStr: string;
  isOdometerManuallyEdited: boolean;
  triggerDependency?: string;
  selectedDate?: string;
  energyAmountOverride?: number | null;
}

export function useFuelAutoFill({
  vehicleId,
  fuelType,
  lancamentos,
  vehicles,
  workShifts = EMPTY_SHIFTS,
  isActive,
  valorStr,
  pricePerLiterStr,
  isOdometerManuallyEdited,
  triggerDependency = '',
  selectedDate,
  energyAmountOverride = null
}: UseFuelAutoFillProps) {
  const [lastAutoFillTrigger, setLastAutoFillTrigger] = useState('');
  const [lastFuelData, setLastFuelData] = useState<{
    pricePerLiter: number | null;
    lastOdometer: number | null;
    avgConsumption: number | null;
  } | null>(null);

  const [suggestedPricePerLiter, setSuggestedPricePerLiter] = useState<string | null>(null);
  const [suggestedOdometer, setSuggestedOdometer] = useState<string | null>(null);

  useEffect(() => {
    const triggerKey = `${vehicleId}-${fuelType}-${triggerDependency}-${selectedDate || ''}`;

    if (isActive && vehicleId) {
      const targetTime = selectedDate ? parseLocalDate(selectedDate).getTime() : new Date().getTime();

      const vLancamentos = lancamentos.filter(l => {
         if (l.vehicle_id !== vehicleId) return false;
         if (selectedDate && parseLocalDate(l.data).getTime() > targetTime) return false;
         return true;
      });

      const vShifts = workShifts.filter(s => {
         if (s.vehicle_id !== vehicleId) return false;
         if (selectedDate && parseLocalDate(s.date).getTime() > targetTime) return false;
         return true;
      });
      
      const fuelEntries = vLancamentos
        .filter(l => l.fuel_price_per_liter && l.fuel_liters && l.odometer && (!fuelType || l.fuel_type === fuelType))
        .sort((a, b) => parseLocalDate(b.data).getTime() - parseLocalDate(a.data).getTime());

      const lastFuelEntry = fuelEntries.length > 0 ? fuelEntries[0] : null;
      const vehicle = vehicles.find(v => v.id === vehicleId);
      const lastPrice =
        lastFuelEntry?.fuel_price_per_liter ||
        (isElectricVehicle(vehicle) && vehicle?.home_energy_rate && vehicle.home_energy_rate > 0
          ? vehicle.home_energy_rate
          : null);
      
      const currentOdo = vehicle ? getVehicleCurrentOdometer(vehicle, vLancamentos, vShifts) : 0;
      const lastOdo = currentOdo > 0 ? currentOdo : (vehicle?.initial_odometer || null);

      let totalLitros = 0;
      let kmRodadoCombustivel = 0;

      // Sort all fuel entries by odometer
      const sortedFuelEntries = vLancamentos
        .filter(l => l.tipo === 'despesa' && l.fuel_liters && l.fuel_liters > 0 && l.odometer)
        .sort((a, b) => a.odometer! - b.odometer!);

      sortedFuelEntries.forEach((entry, index) => {
        const consumedFuelType = index > 0 ? (sortedFuelEntries[index - 1].fuel_type || 'unknown') : (entry.fuel_type || 'unknown');
        
        if (!fuelType || consumedFuelType === fuelType) {
          totalLitros += Number(entry.fuel_liters);
          const prevOdometer = index > 0 ? sortedFuelEntries[index - 1].odometer! : (vehicle?.initial_odometer || 0);
          const distance = entry.odometer! - prevOdometer;
          if (distance > 0) {
            kmRodadoCombustivel += distance;
          }
        }
      });

      const avgConsumption = totalLitros > 0 ? (kmRodadoCombustivel / totalLitros) : null;

      setLastFuelData((prev) => {
        if (
          prev &&
          prev.pricePerLiter === lastPrice &&
          prev.lastOdometer === lastOdo &&
          prev.avgConsumption === avgConsumption
        ) {
          return prev;
        }
        return {
          pricePerLiter: lastPrice,
          lastOdometer: lastOdo,
          avgConsumption: avgConsumption
        };
      });

      if (triggerKey !== lastAutoFillTrigger) {
        const nextSuggestedPrice = lastPrice ? formatCurrency(lastPrice) : null;
        setSuggestedPricePerLiter((prev) => (prev === nextSuggestedPrice ? prev : nextSuggestedPrice));
        setLastAutoFillTrigger(triggerKey);
      }
    } else if (!isActive || !vehicleId) {
      setLastFuelData((prev) => (prev === null ? prev : null));
      if (triggerKey !== lastAutoFillTrigger) {
        setLastAutoFillTrigger(triggerKey);
      }
      setSuggestedPricePerLiter((prev) => (prev === null ? prev : null));
    }
  }, [vehicleId, fuelType, lancamentos, vehicles, workShifts, isActive, lastAutoFillTrigger, selectedDate]);

  useEffect(() => {
    if (isActive && vehicleId && !isOdometerManuallyEdited && lastFuelData) {
      const valorNum = parseCurrency(valorStr);
      const pricePerLiter = parseCurrency(pricePerLiterStr);
      const energyAmount =
        energyAmountOverride !== null && energyAmountOverride > 0
          ? energyAmountOverride
          : (valorNum > 0 && pricePerLiter > 0 ? valorNum / pricePerLiter : 0);
      
      let nextSuggestedOdo = '';
      if (energyAmount > 0 && lastFuelData.lastOdometer !== null && lastFuelData.avgConsumption !== null && lastFuelData.avgConsumption > 0) {
        const expectedKm = energyAmount * lastFuelData.avgConsumption;
        const expectedOdometer = Math.round(lastFuelData.lastOdometer + expectedKm);
        nextSuggestedOdo = expectedOdometer.toString();
      } else if (lastFuelData.lastOdometer !== null && lastFuelData.lastOdometer > 0) {
        nextSuggestedOdo = String(lastFuelData.lastOdometer);
      }

      setSuggestedOdometer((prev) => (prev === nextSuggestedOdo ? prev : nextSuggestedOdo));
    } else if (!isActive || !vehicleId) {
      setSuggestedOdometer((prev) => (prev === null ? prev : null));
    }
  }, [valorStr, pricePerLiterStr, energyAmountOverride, lastFuelData, isOdometerManuallyEdited, isActive, vehicleId]);

  return {
    lastFuelData,
    suggestedPricePerLiter,
    suggestedOdometer,
    setLastAutoFillTrigger // Expose this if we need to reset it manually (e.g., after reading receipt)
  };
}
