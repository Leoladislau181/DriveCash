import { describe, expect, it } from 'vitest';
import type { Categoria } from '@/types';
import {
  calculateCostFromEnergyAmount,
  calculateEnergyAmountFromCost,
  COMBUSTION_CATEGORY_NAME,
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  DEFAULT_EV_ENERGY_RATE,
  ELECTRIC_CATEGORY_NAME,
  ELECTRIC_FUEL_TYPE,
  filterExpenseCategoriesForVehicle,
  findEnergyCategoryForVehicle,
  getEnergyLabels,
  isCombustionFuelCategoryName,
  isElectricChargeCategoryName,
  isElectricFuel,
  isElectricVehicle,
  isEnergyExpenseCategoryName,
  normalizeCategoryLabel,
  parseEnergyKwhInput,
  reconcileExpenseCategoryForVehicle,
} from '@/lib/vehicleEnergy';
import { docToVehicle } from '@/lib/firestoreHelpers';
import { formatFuelTypeLabel } from '@/lib/reportExport';

const sampleCategories: Categoria[] = [
  {
    id: 'cat-aluguel',
    user_id: 'u1',
    nome: 'Aluguel',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-combustivel',
    user_id: 'u1',
    nome: 'Combustível',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-recarga',
    user_id: 'u1',
    nome: 'Recarga / Energia',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-manutencao',
    user_id: 'u1',
    nome: 'Manutenção',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-uber',
    user_id: 'u1',
    nome: 'Uber',
    tipo: 'receita',
    is_system_default: false,
    is_deductible: false,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('vehicleEnergy', () => {
  it('detects electric fuel and electric vehicles accurately without breaking combustion', () => {
    expect(isElectricFuel('eletrico')).toBe(true);
    expect(isElectricFuel(' ELETRICO ')).toBe(true);
    expect(isElectricFuel('gasolina')).toBe(false);
    expect(isElectricFuel('flex')).toBe(false);
    expect(isElectricFuel('gnv')).toBe(false);
    expect(isElectricFuel(undefined)).toBe(false);
    expect(isElectricFuel(null)).toBe(false);

    expect(isElectricVehicle({ fuel_type: ELECTRIC_FUEL_TYPE })).toBe(true);
    expect(isElectricVehicle({ fuel_type: 'diesel' })).toBe(false);
    expect(isElectricVehicle(null)).toBe(false);
    expect(isElectricVehicle(undefined)).toBe(false);
  });

  it('returns distinct labels and units for electric vs combustion vehicles', () => {
    const evLabels = getEnergyLabels(true);
    expect(evLabels.unitShort).toBe('kWh');
    expect(evLabels.efficiencyUnit).toBe('km/kWh');
    expect(evLabels.pricePerUnitLabel).toBe('Tarifa (R$/kWh)');
    expect(evLabels.fullChargeLabel).toBe('Carga Completa (100%)');
    expect(evLabels.defaultCategoryName).toBe(ELECTRIC_CATEGORY_NAME);

    const fuelLabels = getEnergyLabels(false);
    expect(fuelLabels.unitShort).toBe('L');
    expect(fuelLabels.efficiencyUnit).toBe('km/L');
    expect(fuelLabels.pricePerUnitLabel).toBe('Valor por Litro');
    expect(fuelLabels.fullChargeLabel).toBe('Tanque Cheio');
    expect(fuelLabels.defaultCategoryName).toBe(COMBUSTION_CATEGORY_NAME);
  });

  it('matches combustion and electric category names accurately', () => {
    expect(normalizeCategoryLabel('Combustível')).toBe('combustivel');
    expect(isCombustionFuelCategoryName('Combustível')).toBe(true);
    expect(isCombustionFuelCategoryName('Abastecimento')).toBe(true);
    expect(isCombustionFuelCategoryName('Recarga / Energia')).toBe(false);

    expect(isElectricChargeCategoryName('Recarga / Energia')).toBe(true);
    expect(isElectricChargeCategoryName('Carregamento Eletroposto')).toBe(true);
    expect(isElectricChargeCategoryName('Energia Elétrica')).toBe(true);
    expect(isElectricChargeCategoryName('Combustível')).toBe(false);

    expect(isEnergyExpenseCategoryName('Combustível')).toBe(true);
    expect(isEnergyExpenseCategoryName('Recarga / Energia')).toBe(true);
    expect(isEnergyExpenseCategoryName('Alimentação')).toBe(false);
  });

  it('calculates kWh amount and charging cost safely including zero-cost street chargers', () => {
    expect(calculateEnergyAmountFromCost(45, 0.9)).toBe(50);
    expect(calculateEnergyAmountFromCost(0, 0.9)).toBeNull();
    expect(calculateEnergyAmountFromCost(45, 0)).toBeNull();

    expect(calculateCostFromEnergyAmount(40, 0.9)).toBe(36);
    expect(calculateCostFromEnergyAmount(35, 0)).toBe(0);
    expect(calculateCostFromEnergyAmount(0, 0.9)).toBe(0);

    expect(parseEnergyKwhInput('32,5')).toBe(32.5);
    expect(parseEnergyKwhInput('40 kWh')).toBe(40);
    expect(parseEnergyKwhInput('')).toBe(0);
    expect(parseEnergyKwhInput(-5)).toBe(0);

    expect(DEFAULT_EV_ENERGY_RATE).toBeGreaterThan(0);
    expect(DEFAULT_EV_EFFICIENCY_KM_PER_KWH).toBeGreaterThan(0);
  });

  it('maps home_energy_rate in docToVehicle and formats eletrico label cleanly', () => {
    const ev = docToVehicle('veh-ev-1', {
      user_id: 'user-1',
      name: 'BYD Dolphin Mini',
      plate: 'EVX1234',
      type: 'own',
      status: 'active',
      initial_odometer: 1200,
      fuel_type: 'eletrico',
      home_energy_rate: 0.92,
    });

    expect(ev.fuel_type).toBe('eletrico');
    expect(ev.home_energy_rate).toBe(0.92);
    expect(formatFuelTypeLabel(ev.fuel_type)).toBe('Elétrico');

    const legacy = docToVehicle('veh-legacy', {
      user_id: 'user-1',
      name: 'Onix',
      plate: 'ABC1234',
      type: 'own',
      status: 'active',
      initial_odometer: 50000,
      fuel_type: 'flex',
    });

    expect(legacy.home_energy_rate).toBeUndefined();
    expect(formatFuelTypeLabel(legacy.fuel_type)).toBe('Flex');
  });

  it('selects and filters expense categories automatically based on vehicle propulsion', () => {
    const expenses = sampleCategories.filter((c) => c.tipo === 'despesa');

    expect(findEnergyCategoryForVehicle(sampleCategories, { fuel_type: 'eletrico' })?.id).toBe('cat-recarga');
    expect(findEnergyCategoryForVehicle(sampleCategories, { fuel_type: 'flex' })?.id).toBe('cat-combustivel');
    expect(findEnergyCategoryForVehicle(sampleCategories, null)?.id).toBe('cat-combustivel');

    const evFiltered = filterExpenseCategoriesForVehicle(expenses, { fuel_type: 'eletrico' });
    expect(evFiltered.map((c) => c.id)).toEqual(['cat-aluguel', 'cat-recarga', 'cat-manutencao']);

    const flexFiltered = filterExpenseCategoriesForVehicle(expenses, { fuel_type: 'flex' });
    expect(flexFiltered.map((c) => c.id)).toEqual(['cat-aluguel', 'cat-combustivel', 'cat-manutencao']);

    // No vehicle selected keeps all expense categories visible
    expect(filterExpenseCategoriesForVehicle(expenses, null).map((c) => c.id)).toEqual([
      'cat-aluguel',
      'cat-combustivel',
      'cat-recarga',
      'cat-manutencao',
    ]);

    // Preserved legacy category remains available when editing
    expect(
      filterExpenseCategoriesForVehicle(expenses, { fuel_type: 'eletrico' }, ['cat-combustivel']).map((c) => c.id),
    ).toContain('cat-combustivel');
  });

  it('reconciles mismatched energy categories when switching between combustion and electric vehicles', () => {
    const expenses = sampleCategories.filter((c) => c.tipo === 'despesa');
    const evFiltered = filterExpenseCategoriesForVehicle(expenses, { fuel_type: 'eletrico' });
    const flexFiltered = filterExpenseCategoriesForVehicle(expenses, { fuel_type: 'flex' });

    // Switching from Flex (Combustível) to EV -> auto-switches to Recarga / Energia
    expect(
      reconcileExpenseCategoryForVehicle({
        currentCategoryId: 'cat-combustivel',
        allExpenseCategories: expenses,
        filteredExpenseCategories: evFiltered,
        vehicle: { fuel_type: 'eletrico' },
      }),
    ).toBe('cat-recarga');

    // Switching from EV (Recarga / Energia) to Flex -> auto-switches to Combustível
    expect(
      reconcileExpenseCategoryForVehicle({
        currentCategoryId: 'cat-recarga',
        allExpenseCategories: expenses,
        filteredExpenseCategories: flexFiltered,
        vehicle: { fuel_type: 'flex' },
      }),
    ).toBe('cat-combustivel');

    // Non-energy categories (e.g. Manutenção) remain unchanged across vehicle switch
    expect(
      reconcileExpenseCategoryForVehicle({
        currentCategoryId: 'cat-manutencao',
        allExpenseCategories: expenses,
        filteredExpenseCategories: evFiltered,
        vehicle: { fuel_type: 'eletrico' },
      }),
    ).toBe('cat-manutencao');
  });
});
