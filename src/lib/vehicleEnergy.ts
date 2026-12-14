import type { Categoria, FuelType, Vehicle } from '@/types';

export const ELECTRIC_FUEL_TYPE: FuelType = 'eletrico';
export const ELECTRIC_CATEGORY_NAME = 'Recarga / Energia';
export const COMBUSTION_CATEGORY_NAME = 'Combustível';

export const DEFAULT_EV_ENERGY_RATE = 0.9;
export const DEFAULT_EV_EFFICIENCY_KM_PER_KWH = 6.5;

export interface EnergyLabels {
  isElectric: boolean;
  energyName: string;
  actionNoun: string;
  actionButtonLabel: string;
  modalTitle: string;
  unitShort: 'kWh' | 'L';
  unitPlural: 'kWh' | 'Litros';
  amountFieldLabel: string;
  pricePerUnitLabel: string;
  efficiencyUnit: 'km/kWh' | 'km/L';
  efficiencyLabel: string;
  fullChargeLabel: string;
  defaultCategoryName: string;
}

export function isElectricFuel(fuelType?: string | null): boolean {
  return String(fuelType ?? '').trim().toLowerCase() === ELECTRIC_FUEL_TYPE;
}

export function isElectricVehicle(vehicle?: Pick<Vehicle, 'fuel_type'> | null): boolean {
  return isElectricFuel(vehicle?.fuel_type);
}

export function normalizeCategoryLabel(name?: string | null): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function isCombustionFuelCategoryName(name?: string | null): boolean {
  const normalized = normalizeCategoryLabel(name);
  if (!normalized) return false;
  return (
    normalized.includes('combust') ||
    normalized === 'fuel' ||
    normalized.includes('abastec')
  );
}

export function isElectricChargeCategoryName(name?: string | null): boolean {
  const normalized = normalizeCategoryLabel(name);
  if (!normalized) return false;
  return (
    normalized.includes('recarga') ||
    normalized.includes('carregamento') ||
    normalized.includes('eletroposto') ||
    normalized === 'energia' ||
    normalized.includes('recarga / energia') ||
    normalized.includes('recarga/energia') ||
    normalized.includes('energia eletrica')
  );
}

export function isEnergyExpenseCategoryName(name?: string | null): boolean {
  return isCombustionFuelCategoryName(name) || isElectricChargeCategoryName(name);
}

export function getEnergyLabels(isElectric: boolean): EnergyLabels {
  if (isElectric) {
    return {
      isElectric: true,
      energyName: 'Energia Elétrica',
      actionNoun: 'Recarga',
      actionButtonLabel: 'Registrar Recarga',
      modalTitle: 'Registrar Recarga',
      unitShort: 'kWh',
      unitPlural: 'kWh',
      amountFieldLabel: 'Energia (kWh)',
      pricePerUnitLabel: 'Tarifa (R$/kWh)',
      efficiencyUnit: 'km/kWh',
      efficiencyLabel: 'Consumo Médio (km/kWh)',
      fullChargeLabel: 'Carga Completa (100%)',
      defaultCategoryName: ELECTRIC_CATEGORY_NAME,
    };
  }

  return {
    isElectric: false,
    energyName: 'Combustível',
    actionNoun: 'Abastecimento',
    actionButtonLabel: 'Registrar Abastecimento',
    modalTitle: 'Registrar Abastecimento',
    unitShort: 'L',
    unitPlural: 'Litros',
    amountFieldLabel: 'Litros',
    pricePerUnitLabel: 'Valor por Litro',
    efficiencyUnit: 'km/L',
    efficiencyLabel: 'Consumo Médio (km/L)',
    fullChargeLabel: 'Tanque Cheio',
    defaultCategoryName: COMBUSTION_CATEGORY_NAME,
  };
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function calculateEnergyAmountFromCost(
  valor: number,
  pricePerUnit: number,
): number | null {
  if (!Number.isFinite(valor) || !Number.isFinite(pricePerUnit) || valor <= 0 || pricePerUnit <= 0) {
    return null;
  }
  return roundTo(valor / pricePerUnit, 2);
}

export function calculateCostFromEnergyAmount(
  energyAmount: number,
  pricePerUnit: number,
): number {
  if (!Number.isFinite(energyAmount) || !Number.isFinite(pricePerUnit) || energyAmount <= 0 || pricePerUnit < 0) {
    return 0;
  }
  return roundTo(energyAmount * pricePerUnit, 2);
}

export function parseEnergyKwhInput(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  const normalized = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/kwh/gi, '')
    .replace(',', '.');
  if (!normalized) return 0;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function findEnergyCategoryForVehicle(
  categorias: Categoria[],
  vehicle?: Pick<Vehicle, 'fuel_type'> | null,
): Categoria | undefined {
  const expenses = categorias.filter((c) => c.tipo === 'despesa');
  if (isElectricVehicle(vehicle)) {
    const exactDefault = normalizeCategoryLabel(ELECTRIC_CATEGORY_NAME);
    return (
      expenses.find((c) => c.is_system_default && isElectricChargeCategoryName(c.nome)) ||
      expenses.find((c) => normalizeCategoryLabel(c.nome) === exactDefault) ||
      expenses.find((c) => isElectricChargeCategoryName(c.nome))
    );
  }

  const exactCombustion = normalizeCategoryLabel(COMBUSTION_CATEGORY_NAME);
  return (
    expenses.find((c) => c.is_system_default && isCombustionFuelCategoryName(c.nome)) ||
    expenses.find((c) => normalizeCategoryLabel(c.nome) === exactCombustion) ||
    expenses.find((c) => isCombustionFuelCategoryName(c.nome))
  );
}

export function filterExpenseCategoriesForVehicle(
  categorias: Categoria[],
  vehicle?: Pick<Vehicle, 'fuel_type'> | null,
  preserveCategoryIds: string[] = [],
): Categoria[] {
  if (!vehicle) {
    return categorias;
  }

  const preserved = new Set(preserveCategoryIds.filter(Boolean));
  const electric = isElectricVehicle(vehicle);

  return categorias.filter((c) => {
    if (c.tipo !== 'despesa' || preserved.has(c.id)) {
      return true;
    }
    if (electric) {
      return !isCombustionFuelCategoryName(c.nome);
    }
    return !isElectricChargeCategoryName(c.nome);
  });
}

export function reconcileExpenseCategoryForVehicle(params: {
  currentCategoryId: string;
  allExpenseCategories: Categoria[];
  filteredExpenseCategories: Categoria[];
  vehicle?: Pick<Vehicle, 'fuel_type'> | null;
}): string {
  const { currentCategoryId, allExpenseCategories, filteredExpenseCategories, vehicle } = params;
  if (filteredExpenseCategories.length === 0) {
    return '';
  }

  const currentCat = allExpenseCategories.find((c) => c.id === currentCategoryId);
  if (vehicle && currentCat) {
    const electric = isElectricVehicle(vehicle);
    if (electric && isCombustionFuelCategoryName(currentCat.nome)) {
      const target = findEnergyCategoryForVehicle(filteredExpenseCategories, vehicle);
      if (target) return target.id;
    }
    if (!electric && isElectricChargeCategoryName(currentCat.nome)) {
      const target = findEnergyCategoryForVehicle(filteredExpenseCategories, vehicle);
      if (target) return target.id;
    }
  }

  const isStillValid = filteredExpenseCategories.some((c) => c.id === currentCategoryId);
  if (isStillValid) {
    return currentCategoryId;
  }

  return filteredExpenseCategories[0].id;
}
