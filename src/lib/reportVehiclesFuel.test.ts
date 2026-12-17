import { describe, expect, it } from 'vitest';
import { Lancamento, Vehicle, WorkShift } from '@/types';
import {
  buildFuelSummaryCards,
  buildVehicleReportRows,
  calculateRealFuelConsumption,
  calculateShiftFuelEstimate,
} from './reportVehiclesFuel';

function makeVehicle(overrides: Partial<Vehicle>): Vehicle {
  return {
    id: overrides.id || 'v1',
    user_id: 'u1',
    name: overrides.name || 'Onix Plus',
    plate: overrides.plate || 'ABC-1234',
    type: overrides.type || 'own',
    vehicle_category: overrides.vehicle_category || 'car',
    fuel_type: overrides.fuel_type || 'flex',
    initial_odometer: overrides.initial_odometer ?? 10000,
    status: overrides.status || 'active',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeLancamento(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    categoria_id: 'c1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    tipo: overrides.tipo || 'receita',
    valor: overrides.valor ?? 100,
    observacao: overrides.observacao ?? '',
    data: overrides.data || '2026-05-10',
    created_at: '2026-05-10T10:00:00Z',
    ...overrides,
  };
}

function makeShift(overrides: Partial<WorkShift>): WorkShift {
  return {
    id: overrides.id || 's1',
    user_id: 'u1',
    vehicle_id: overrides.vehicle_id ?? 'v1',
    date: overrides.date || '2026-05-10',
    type: overrides.type || 'work',
    start_time: overrides.start_time ?? '08:00',
    end_time: overrides.end_time ?? '16:00',
    ...overrides,
  } as WorkShift;
}

describe('reportVehiclesFuel', () => {
  it('calculates real km/L across full-tank cycles including intermediate partial refuelings', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);

    const lancamentos: Lancamento[] = [
      // Initial full tank in April (10,000 km)
      makeLancamento({
        id: 'f0',
        tipo: 'despesa',
        data: '2026-04-28',
        odometer: 10000,
        fuel_liters: 40,
        valor: 240,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
      // Partial refueling in May (10,250 km, 20 L)
      makeLancamento({
        id: 'f1',
        tipo: 'despesa',
        data: '2026-05-05',
        odometer: 10250,
        fuel_liters: 20,
        valor: 120,
        fuel_type: 'gasolina',
        is_full_tank: false,
      }),
      // Closing full tank in May (10,600 km, 30 L) -> distance 600 km / 50 L = 12.0 km/L
      makeLancamento({
        id: 'f2',
        tipo: 'despesa',
        data: '2026-05-12',
        odometer: 10600,
        fuel_liters: 30,
        valor: 180,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
    ];

    const consumption = calculateRealFuelConsumption({
      lancamentos,
      start,
      end,
      selectedVehicleId: 'all',
    });

    expect(consumption.overall.realKmPerLiter).toBeCloseTo(12, 5);
    expect(consumption.overall.source).toBe('period');
    expect(consumption.byFuelType.gasolina.realKmPerLiter).toBeCloseTo(12, 5);
    expect(consumption.byVehicle.v1.realKmPerLiter).toBeCloseTo(12, 5);

    const inPeriod = lancamentos.filter((l) => l.data.startsWith('2026-05'));
    const fuelSummary = buildFuelSummaryCards({
      filteredLancamentos: inPeriod,
      allLancamentos: lancamentos,
      start,
      end,
      selectedVehicleId: 'all',
    });

    expect(fuelSummary.cards).toHaveLength(1);
    expect(fuelSummary.cards[0]).toMatchObject({
      tipo: 'gasolina',
      label: 'Gasolina',
      valor: 300,
      litros: 50,
      refuelCount: 2,
      precoMedioPorLitro: 6,
      consumptionSource: 'period',
    });
    expect(fuelSummary.cards[0].realKmPerLiter).toBeCloseTo(12, 5);
    expect(fuelSummary.cards[0].custoPorKm).toBeCloseTo(0.5, 5);
    expect(fuelSummary.overallFuelCostPerKm).toBeCloseTo(0.5, 5);
  });

  it('falls back to historical full-tank cycles when only one full tank happens inside the selected period', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);

    const lancamentos: Lancamento[] = [
      makeLancamento({
        id: 'h1',
        tipo: 'despesa',
        data: '2026-03-01',
        odometer: 5000,
        fuel_liters: 35,
        valor: 210,
        fuel_type: 'etanol',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'h2',
        tipo: 'despesa',
        data: '2026-03-10',
        odometer: 5400,
        fuel_liters: 40,
        valor: 160,
        fuel_type: 'etanol',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'm1',
        tipo: 'despesa',
        data: '2026-05-15',
        odometer: 5900,
        fuel_liters: 30,
        valor: 135,
        fuel_type: 'etanol',
        is_full_tank: false,
      }),
    ];

    const fuelSummary = buildFuelSummaryCards({
      filteredLancamentos: lancamentos.filter((l) => l.data.startsWith('2026-05')),
      allLancamentos: lancamentos,
      start,
      end,
      selectedVehicleId: 'v1',
    });

    expect(fuelSummary.overallConsumptionSource).toBe('history');
    expect(fuelSummary.overallRealKmPerLiter).toBeCloseTo(10, 5); // 400 / 40
    expect(fuelSummary.cards[0].precoMedioPorLitro).toBeCloseTo(4.5, 5);
    expect(fuelSummary.cards[0].custoPorKm).toBeCloseTo(0.45, 5);
  });

  it('computes enriched vehicle rows with KM, R$/KM, profit/hour, profit margin, and highlights only the top profitable vehicle when 2+ exist', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);
    const vehicles: Vehicle[] = [
      makeVehicle({ id: 'v1', name: 'HB20', plate: 'AAA-1111' }),
      makeVehicle({ id: 'v2', name: 'Cronos', plate: 'BBB-2222' }),
    ];
    const lancamentos: Lancamento[] = [
      // v1: 2000 rev, 500 exp => saldo 1500, margem 75%
      makeLancamento({ id: 'r1', vehicle_id: 'v1', tipo: 'receita', valor: 2000, km_rodados: 500 }),
      makeLancamento({ id: 'd1', vehicle_id: 'v1', tipo: 'despesa', valor: 500 }),
      // v2: 1200 rev, 400 exp => saldo 800, margem 66.67%
      makeLancamento({ id: 'r2', vehicle_id: 'v2', tipo: 'receita', valor: 1200, km_rodados: 300 }),
      makeLancamento({ id: 'd2', vehicle_id: 'v2', tipo: 'despesa', valor: 400 }),
      // Personal entry must not count towards vehicle profitability
      makeLancamento({ id: 'p1', vehicle_id: 'v1', tipo: 'pessoal', valor: 900, km_rodados: 200 }),
    ];
    const shifts: WorkShift[] = [
      // v1: 10h, 600 km (> 500 lancamento km)
      makeShift({
        id: 's1',
        vehicle_id: 'v1',
        date: '2026-05-10',
        start_time: '08:00',
        end_time: '18:00',
        start_odometer: 1000,
        end_odometer: 1600,
      }),
      // v2: 8h, 250 km (< 300 lancamento km, uses 300)
      makeShift({
        id: 's2',
        vehicle_id: 'v2',
        date: '2026-05-11',
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 2000,
        end_odometer: 2250,
      }),
    ];

    const rows = buildVehicleReportRows({
      filteredLancamentos: lancamentos,
      allLancamentos: lancamentos,
      vehicles,
      workShifts: shifts,
      start,
      end,
      selectedVehicleId: 'all',
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      vehicleId: 'v1',
      nome: 'HB20',
      saldo: 1500,
      margemLucro: 75,
      kmRodados: 600,
      totalMinutes: 600,
      ganhoPorHora: 200,
      lucroPorHora: 150,
      isMostProfitable: true,
    });
    expect(rows[0].ganhoPorKm).toBeCloseTo(2000 / 600, 5);
    expect(rows[1]).toMatchObject({
      vehicleId: 'v2',
      nome: 'Cronos',
      saldo: 800,
      kmRodados: 300,
      ganhoPorKm: 4,
      ganhoPorHora: 150,
      lucroPorHora: 100,
      isMostProfitable: false,
    });

    // Filtering to a single vehicle should not flag it as winner over itself
    const singleVehicleRows = buildVehicleReportRows({
      filteredLancamentos: lancamentos.filter((l) => l.vehicle_id === 'v1'),
      allLancamentos: lancamentos,
      vehicles,
      workShifts: shifts,
      start,
      end,
      selectedVehicleId: 'v1',
    });
    expect(singleVehicleRows).toHaveLength(1);
    expect(singleVehicleRows[0].isMostProfitable).toBe(false);
  });

  it('handles electric-only and mixed combustion + electric fleets without mixing L and kWh', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);
    const vehicles: Vehicle[] = [
      makeVehicle({ id: 'v-flex', name: 'Onix', plate: 'AAA-1111', fuel_type: 'flex' }),
      makeVehicle({ id: 'v-ev', name: 'Dolphin Mini', plate: 'EVX-2222', fuel_type: 'eletrico', home_energy_rate: 0.9 }),
    ];

    const evOnlyEntries: Lancamento[] = [
      makeLancamento({
        id: 'ev-0',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-04-28',
        odometer: 1000,
        fuel_liters: 30,
        valor: 27,
        fuel_type: 'eletrico',
        is_full_tank: true,
      }),
      // Free street charge (R$ 0,00, 20 kWh)
      makeLancamento({
        id: 'ev-1',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-05-04',
        odometer: 1130,
        fuel_liters: 20,
        valor: 0,
        fuel_type: 'eletrico',
        is_full_tank: false,
      }),
      // Home charge closing full cycle: 325 km / 50 kWh = 6.5 km/kWh
      makeLancamento({
        id: 'ev-2',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-05-10',
        odometer: 1325,
        fuel_liters: 30,
        valor: 27,
        fuel_type: 'eletrico',
        is_full_tank: true,
      }),
    ];

    const evSummary = buildFuelSummaryCards({
      filteredLancamentos: evOnlyEntries.filter((l) => l.data.startsWith('2026-05')),
      allLancamentos: evOnlyEntries,
      start,
      end,
      selectedVehicleId: 'v-ev',
    });

    expect(evSummary.energyScope).toBe('electric');
    expect(evSummary.totalElectricKwh).toBe(50);
    expect(evSummary.totalElectricValor).toBe(27);
    expect(evSummary.overallRealKmPerLiter).toBeCloseTo(6.5, 5);
    expect(evSummary.cards[0]).toMatchObject({
      tipo: 'eletrico',
      label: 'Elétrico',
      isElectric: true,
      unitShort: 'kWh',
      efficiencyUnit: 'km/kWh',
      litros: 50,
      valor: 27,
    });
    expect(evSummary.cards[0].precoMedioPorLitro).toBeCloseTo(0.54, 5);

    const mixedEntries: Lancamento[] = [
      ...evOnlyEntries,
      makeLancamento({
        id: 'gas-1',
        vehicle_id: 'v-flex',
        tipo: 'despesa',
        data: '2026-05-05',
        odometer: 20000,
        fuel_liters: 20,
        valor: 120,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'gas-2',
        vehicle_id: 'v-flex',
        tipo: 'despesa',
        data: '2026-05-12',
        odometer: 20240,
        fuel_liters: 20,
        valor: 120,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
    ];

    const mixedFiltered = mixedEntries.filter((l) => l.data.startsWith('2026-05'));
    const mixedSummary = buildFuelSummaryCards({
      filteredLancamentos: mixedFiltered,
      allLancamentos: mixedEntries,
      start,
      end,
      selectedVehicleId: 'all',
    });

    expect(mixedSummary.energyScope).toBe('mixed');
    expect(mixedSummary.totalCombustionLiters).toBe(40);
    expect(mixedSummary.totalCombustionValor).toBe(240);
    expect(mixedSummary.totalElectricKwh).toBe(50);
    expect(mixedSummary.totalElectricValor).toBe(27);
    expect(mixedSummary.overallRealKmPerLiter).toBeNull();
    expect(mixedSummary.cards.find((c) => c.tipo === 'gasolina')?.realKmPerLiter).toBeCloseTo(12, 5);
    expect(mixedSummary.cards.find((c) => c.tipo === 'eletrico')?.realKmPerLiter).toBeCloseTo(6.5, 5);

    const rows = buildVehicleReportRows({
      filteredLancamentos: mixedFiltered,
      allLancamentos: mixedEntries,
      vehicles,
      workShifts: [],
      start,
      end,
      selectedVehicleId: 'all',
    });

    expect(rows.find((r) => r.vehicleId === 'v-ev')?.isElectric).toBe(true);
    expect(rows.find((r) => r.vehicleId === 'v-ev')?.realKmPerLiter).toBeCloseTo(6.5, 5);
    expect(rows.find((r) => r.vehicleId === 'v-flex')?.isElectric).toBe(false);
    expect(rows.find((r) => r.vehicleId === 'v-flex')?.realKmPerLiter).toBeCloseTo(12, 5);
  });

  it('uses per-vehicle real consumption (12 km/L) in Turnos even when another vehicle is electric in a mixed fleet', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);
    const vehicles: Vehicle[] = [
      makeVehicle({ id: 'v-onix', name: 'Onix TESTE', fuel_type: 'flex' }),
      makeVehicle({ id: 'v-ev', name: 'Dolphin Mini', fuel_type: 'eletrico', home_energy_rate: 0.9 }),
    ];

    const lancamentos: Lancamento[] = [
      makeLancamento({
        id: 'onix-1',
        vehicle_id: 'v-onix',
        tipo: 'despesa',
        data: '2026-05-05',
        odometer: 50000,
        fuel_liters: 40,
        valor: 240,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'onix-2',
        vehicle_id: 'v-onix',
        tipo: 'despesa',
        data: '2026-05-10',
        odometer: 50480,
        fuel_liters: 40,
        valor: 240,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
      // Single EV charge (no full cycle, triggers mixed energyScope in period)
      makeLancamento({
        id: 'ev-1',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-05-12',
        odometer: 1200,
        fuel_liters: 15,
        valor: 13,
        fuel_type: 'eletrico',
        is_full_tank: true,
      }),
    ];

    // Shift only on Onix (200 km) -> must use 12 km/L real consumption, NOT 10 km/L fallback
    const estimateOnixOnly = calculateShiftFuelEstimate({
      allocations: [{ shift: { vehicle_id: 'v-onix' }, distanceKm: 200 }],
      lancamentos,
      vehicles,
      start,
      end,
      selectedVehicleId: 'all',
      energyScope: 'mixed',
    });

    expect(estimateOnixOnly.isMixedFleet).toBe(false);
    expect(estimateOnixOnly.isElectricContext).toBe(false);
    expect(estimateOnixOnly.isRealConsumption).toBe(true);
    expect(estimateOnixOnly.effectiveKmL).toBeCloseTo(12, 5);
    expect(estimateOnixOnly.averageFuelPrice).toBeCloseTo(6, 5);
    expect(estimateOnixOnly.fuelCostPerKm).toBeCloseTo(0.5, 5);
    expect(estimateOnixOnly.estimatedFuelCost).toBeCloseTo(100, 5);

    // When shifts happen on BOTH Onix and Dolphin EV -> true mixed shift fleet
    const estimateBoth = calculateShiftFuelEstimate({
      allocations: [
        { shift: { vehicle_id: 'v-onix' }, distanceKm: 200 },
        { shift: { vehicle_id: 'v-ev' }, distanceKm: 130 },
      ],
      lancamentos,
      vehicles,
      start,
      end,
      selectedVehicleId: 'all',
      energyScope: 'mixed',
    });

    expect(estimateBoth.isMixedFleet).toBe(true);
    expect(estimateBoth.isElectricContext).toBe(false);
    // Onix has real 12 km/L, EV only has 1 charge so EV uses fallback 6.5 km/kWh
    expect(estimateBoth.isRealConsumption).toBe(false);
    // EV cost: (130 / 6.5) * (13 / 15) = 20 * 0.8666... = 17.3333...; total = 100 + 17.3333...
    expect(estimateBoth.estimatedFuelCost).toBeCloseTo(100 + (130 / 6.5) * (13 / 15), 4);
  });

  it('excludes fuel-switch transition cycles from byFuelType and includes R$ 0 EV charges in average tariff', () => {
    const start = new Date(2026, 4, 1);
    const end = new Date(2026, 4, 31);
    const vehicles: Vehicle[] = [
      makeVehicle({ id: 'v-ev', name: 'Dolphin Mini', fuel_type: 'eletrico' }),
      makeVehicle({ id: 'v-flex', name: 'Onix', fuel_type: 'flex' }),
    ];

    const lancamentos: Lancamento[] = [
      // Flex vehicle switches gasolina -> etanol
      makeLancamento({
        id: 'g1',
        vehicle_id: 'v-flex',
        tipo: 'despesa',
        data: '2026-05-01',
        odometer: 10000,
        fuel_liters: 40,
        valor: 240,
        fuel_type: 'gasolina',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'e1',
        vehicle_id: 'v-flex',
        tipo: 'despesa',
        data: '2026-05-05',
        odometer: 10400,
        fuel_liters: 40,
        valor: 160,
        fuel_type: 'etanol',
        is_full_tank: true,
      }),
      // Free EV charge (valor: 0) + paid EV charge (valor: 20, 20 kWh) -> avg R$ 0.50/kWh
      makeLancamento({
        id: 'ev-free',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-05-02',
        odometer: 500,
        fuel_liters: 20,
        valor: 0,
        fuel_type: 'eletrico',
        is_full_tank: true,
      }),
      makeLancamento({
        id: 'ev-paid',
        vehicle_id: 'v-ev',
        tipo: 'despesa',
        data: '2026-05-08',
        odometer: 620,
        fuel_liters: 20,
        valor: 20,
        fuel_type: 'eletrico',
        is_full_tank: true,
      }),
    ];

    const consumption = calculateRealFuelConsumption({
      lancamentos,
      start,
      end,
      selectedVehicleId: 'all',
    });

    // Transition cycle excluded from byFuelType.etanol
    expect(consumption.byFuelType.etanol).toBeUndefined();

    // Free EV charge + paid EV charge: (0 + 20) / (20 + 20) = 0.50 / kWh; 120 km / 20 kWh = 6 km/kWh
    const evEstimate = calculateShiftFuelEstimate({
      allocations: [{ shift: { vehicle_id: 'v-ev' }, distanceKm: 120 }],
      lancamentos,
      vehicles,
      start,
      end,
      selectedVehicleId: 'v-ev',
      energyScope: 'electric',
    });

    expect(evEstimate.isRealConsumption).toBe(true);
    expect(evEstimate.effectiveKmL).toBeCloseTo(6, 5);
    expect(evEstimate.averageFuelPrice).toBeCloseTo(0.5, 5);
    expect(evEstimate.estimatedFuelCost).toBeCloseTo(10, 5);
  });
});
