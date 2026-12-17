import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFuelAutoFill } from './useFuelAutoFill';
import { Lancamento, Vehicle } from '@/types';

describe('useFuelAutoFill', () => {
  const mockVehicles: Vehicle[] = [
    {
      id: 'v1',
      user_id: 'u1',
      name: 'Carro Teste',
      plate: 'ABC1234',
      initial_odometer: 10000,
      type: 'own',
      status: 'active',
      created_at: new Date().toISOString()
    }
  ];

  const mockLancamentos: Lancamento[] = [
    {
      id: 'l1',
      user_id: 'u1',
      tipo: 'despesa',
      valor: 100,
      data: '2023-10-01',
      categoria_id: 'c1',
      vehicle_id: 'v1',
      fuel_type: 'gasolina',
      fuel_liters: 20,
      fuel_price_per_liter: 5,
      odometer: 10200, // 200km rodados com 20L = 10km/L
      observacao: '',
      created_at: new Date().toISOString()
    }
  ];

  it('should return nulls when inactive', () => {
    const { result } = renderHook(() => useFuelAutoFill({
      vehicleId: 'v1',
      fuelType: 'gasolina',
      lancamentos: mockLancamentos,
      vehicles: mockVehicles,
      isActive: false,
      valorStr: '',
      pricePerLiterStr: '',
      isOdometerManuallyEdited: false
    }));

    expect(result.current.lastFuelData).toBeNull();
    expect(result.current.suggestedPricePerLiter).toBeNull();
    expect(result.current.suggestedOdometer).toBeNull();
  });

  it('should calculate last fuel data and suggest price when active', () => {
    const { result } = renderHook(() => useFuelAutoFill({
      vehicleId: 'v1',
      fuelType: 'gasolina',
      lancamentos: mockLancamentos,
      vehicles: mockVehicles,
      isActive: true,
      valorStr: '',
      pricePerLiterStr: '',
      isOdometerManuallyEdited: false
    }));

    expect(result.current.lastFuelData).toEqual({
      pricePerLiter: 5,
      lastOdometer: 10200,
      avgConsumption: 10 // 200km / 20L
    });

    // Should format the price (R$ 5,00)
    expect(result.current.suggestedPricePerLiter).toContain('5,00');
  });

  it('should suggest odometer based on value and price per liter', () => {
    const { result } = renderHook(() => useFuelAutoFill({
      vehicleId: 'v1',
      fuelType: 'gasolina',
      lancamentos: mockLancamentos,
      vehicles: mockVehicles,
      isActive: true,
      valorStr: 'R$ 100,00', // 10000 cents
      pricePerLiterStr: 'R$ 5,00', // 500 cents
      isOdometerManuallyEdited: false
    }));

    // 100 reais / 5 reais/L = 20 Liters
    // 20 Liters * 10 km/L = 200 km
    // Last odometer = 10200
    // Expected = 10200 + 200 = 10400
    expect(result.current.suggestedOdometer).toBe('10400');
  });

  it('should not suggest odometer if manually edited', () => {
    const { result } = renderHook(() => useFuelAutoFill({
      vehicleId: 'v1',
      fuelType: 'gasolina',
      lancamentos: mockLancamentos,
      vehicles: mockVehicles,
      isActive: true,
      valorStr: 'R$ 100,00',
      pricePerLiterStr: 'R$ 5,00',
      isOdometerManuallyEdited: true
    }));

    // Hook logic: if manually edited, it doesn't calculate suggestions, but it might still hold previous state.
    // Actually, in the hook, if isOdometerManuallyEdited is true, it doesn't set suggestedOdometer
    // Wait, let's look at the hook:
    // } else if (!isActive || !vehicleId) { setSuggestedOdometer(null); }
    // If it's active but manually edited, it just doesn't execute the if block, keeping the initial null or previous value.
    // Since it starts as null, it should be null.
    expect(result.current.suggestedOdometer).toBeNull();
  });

  it('should fallback to home_energy_rate for EV without prior charge entries and compute odometer from energyAmountOverride', () => {
    const evVehicles: Vehicle[] = [
      {
        id: 'ev1',
        user_id: 'u1',
        name: 'BYD Dolphin',
        plate: 'EVX0001',
        initial_odometer: 2000,
        type: 'own',
        status: 'active',
        fuel_type: 'eletrico',
        home_energy_rate: 0.95,
        created_at: new Date().toISOString(),
      },
    ];

    const evHistory: Lancamento[] = [
      {
        id: 'ev-l1',
        user_id: 'u1',
        tipo: 'despesa',
        valor: 0, // Recarga gratuita na rua
        data: '2026-01-10',
        categoria_id: 'cat-recarga',
        vehicle_id: 'ev1',
        fuel_type: 'eletrico',
        fuel_liters: 40, // 40 kWh
        odometer: 2260, // 260 km / 40 kWh = 6.5 km/kWh
        observacao: 'Recarga gratuita',
        created_at: new Date().toISOString(),
      },
    ];

    const { result } = renderHook(() =>
      useFuelAutoFill({
        vehicleId: 'ev1',
        fuelType: 'eletrico',
        lancamentos: evHistory,
        vehicles: evVehicles,
        isActive: true,
        valorStr: 'R$ 0,00',
        pricePerLiterStr: '',
        isOdometerManuallyEdited: false,
        energyAmountOverride: 20, // 20 kWh * 6.5 km/kWh = 130 km
      }),
    );

    expect(result.current.lastFuelData?.pricePerLiter).toBe(0.95);
    expect(result.current.lastFuelData?.avgConsumption).toBe(6.5);
    expect(result.current.suggestedPricePerLiter).toContain('0,95');
    expect(result.current.suggestedOdometer).toBe('2390');
  });

  it('pre-fills suggestedOdometer with highest vehicle odometer including workShifts before value/price are typed', () => {
    const workShifts = [
      {
        id: 's1',
        user_id: 'u1',
        vehicle_id: 'v1',
        type: 'work' as const,
        date: '2023-10-02',
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 10200,
        end_odometer: 10450,
        created_at: new Date().toISOString(),
      },
    ];
    const { result } = renderHook(() =>
      useFuelAutoFill({
        vehicleId: 'v1',
        fuelType: 'gasolina',
        lancamentos: mockLancamentos,
        vehicles: mockVehicles,
        workShifts,
        isActive: true,
        valorStr: '',
        pricePerLiterStr: '',
        isOdometerManuallyEdited: false,
      }),
    );

    expect(result.current.lastFuelData?.lastOdometer).toBe(10450);
    expect(result.current.suggestedOdometer).toBe('10450');
  });

  it('keeps initial_odometer pre-filled when vehicle has no prior fuel history even after entering value and price', () => {
    const noHistoryVehicles = [
      {
        ...mockVehicles[0],
        initial_odometer: 50000,
      },
    ];
    const { result } = renderHook(() =>
      useFuelAutoFill({
        vehicleId: 'v1',
        fuelType: 'gasolina',
        lancamentos: [],
        vehicles: noHistoryVehicles,
        isActive: true,
        valorStr: 'R$ 240,00',
        pricePerLiterStr: 'R$ 6,00',
        isOdometerManuallyEdited: false,
      }),
    );

    expect(result.current.lastFuelData?.lastOdometer).toBe(50000);
    expect(result.current.suggestedOdometer).toBe('50000');
  });
});
