import { describe, expect, it } from 'vitest';
import { calculateVehicleConsumption } from './vehicleConsumption';
import type { Lancamento } from '@/types';

const makeRefuel = (
  id: string,
  odometer: number,
  fuel_liters: number,
  options: {
    fuel_type?: Lancamento['fuel_type'];
    is_full_tank?: boolean;
    data?: string;
    fuel_price_per_liter?: number;
  } = {},
): Lancamento => ({
  id,
  user_id: 'u1',
  tipo: 'despesa',
  categoria_id: 'cat-comb',
  vehicle_id: 'v1',
  valor: fuel_liters * (options.fuel_price_per_liter ?? 6),
  data: options.data ?? '2026-12-10',
  observacao: '',
  odometer,
  fuel_liters,
  fuel_price_per_liter: options.fuel_price_per_liter ?? 6,
  fuel_type: options.fuel_type ?? 'gasolina',
  is_full_tank: options.is_full_tank ?? true,
  created_at: '2026-12-10T10:00:00Z',
});

describe('calculateVehicleConsumption', () => {
  it('computes 12.00 km/l for both mediaKmL and Gasolina when 2 full tanks start at initial_odometer (never 6.00)', () => {
    const result = calculateVehicleConsumption(
      { initial_odometer: 50000 },
      [
        makeRefuel('r1', 50000, 40, { fuel_type: 'gasolina', is_full_tank: true, data: '2026-12-10' }),
        makeRefuel('r2', 50480, 40, { fuel_type: 'gasolina', is_full_tank: true, data: '2026-12-11' }),
      ],
    );

    expect(result.mediaKmL).toBe('12.00');
    expect(result.consumptionByFuelType.gasolina).toEqual({
      km: 480,
      litros: 40,
    });
  });

  it('includes intermediate partial refuels inside a full-tank cycle without counting baseline liters', () => {
    const result = calculateVehicleConsumption(
      { initial_odometer: 10000 },
      [
        makeRefuel('r1', 10000, 45, { fuel_type: 'gasolina', is_full_tank: true }),
        makeRefuel('r2', 10300, 20, { fuel_type: 'gasolina', is_full_tank: false }),
        makeRefuel('r3', 10600, 30, { fuel_type: 'gasolina', is_full_tank: true }),
      ],
    );

    // 600 km / (20 + 30) L = 12.00 km/l
    expect(result.mediaKmL).toBe('12.00');
    expect(result.consumptionByFuelType.gasolina).toEqual({
      km: 600,
      litros: 50,
    });
  });

  it('tracks separate fuel averages for flex vehicles across full-tank cycles', () => {
    const result = calculateVehicleConsumption(
      { initial_odometer: 20000 },
      [
        makeRefuel('r1', 20000, 40, { fuel_type: 'gasolina', is_full_tank: true }),
        makeRefuel('r2', 20480, 40, { fuel_type: 'gasolina', is_full_tank: true }), // 12.00 km/l
        makeRefuel('r3', 20780, 40, { fuel_type: 'etanol', is_full_tank: true }),
        makeRefuel('r4', 21100, 40, { fuel_type: 'etanol', is_full_tank: true }), // 8.00 km/l
      ],
    );

    expect(result.consumptionByFuelType.gasolina).toEqual({ km: 480, litros: 40 });
    expect(result.consumptionByFuelType.etanol).toEqual({ km: 320, litros: 40 });
  });

  it('skips baseline refuel at initial_odometer in fallback mode when fewer than 2 full tanks exist', () => {
    const onlyBaseline = calculateVehicleConsumption(
      { initial_odometer: 50000 },
      [makeRefuel('r1', 50000, 40, { fuel_type: 'gasolina', is_full_tank: true })],
    );
    expect(onlyBaseline.mediaKmL).toBe('0.00');
    expect(onlyBaseline.consumptionByFuelType).toEqual({});

    const baselinePlusPartial = calculateVehicleConsumption(
      { initial_odometer: 50000 },
      [
        makeRefuel('r1', 50000, 40, { fuel_type: 'gasolina', is_full_tank: true }),
        makeRefuel('r2', 50240, 20, { fuel_type: 'gasolina', is_full_tank: false }),
      ],
    );
    expect(baselinePlusPartial.mediaKmL).toBe('12.00');
    expect(baselinePlusPartial.consumptionByFuelType.gasolina).toEqual({
      km: 240,
      litros: 20,
    });
  });

  it('works cleanly for electric vehicle full charges (km/kWh)', () => {
    const result = calculateVehicleConsumption(
      { initial_odometer: 1200 },
      [
        makeRefuel('e1', 1200, 35, { fuel_type: 'eletrico', is_full_tank: true }),
        makeRefuel('e2', 1480, 40, { fuel_type: 'eletrico', is_full_tank: true }),
      ],
    );

    expect(result.mediaKmL).toBe('7.00');
    expect(result.consumptionByFuelType.eletrico).toEqual({ km: 280, litros: 40 });
  });
});
