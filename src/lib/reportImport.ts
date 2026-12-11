import { Categoria, FuelType, Lancamento, TipoLancamento, Vehicle } from '@/types';

export interface NewCategoriaDraft {
  id: string;
  user_id: string;
  nome: string;
  tipo: TipoLancamento;
  is_system_default: boolean;
}

export interface NewVehicleDraft {
  id: string;
  user_id: string;
  name: string;
  plate: string;
  type: 'own' | 'rented';
  vehicle_category: 'car' | 'motorcycle' | 'truck' | 'other';
  status: 'active';
  initial_odometer: number;
  fuel_type?: FuelType;
}

export type ImportedLancamentoDraft = Omit<Lancamento, 'id' | 'created_at' | 'categorias' | 'vehicles'>;

export interface ReportImportPlan {
  newCategorias: NewCategoriaDraft[];
  newVehicles: NewVehicleDraft[];
  lancamentos: ImportedLancamentoDraft[];
  skippedRows: number;
}

export interface PlanReportImportOptions {
  userId: string;
  existingCategorias: Categoria[];
  existingVehicles: Vehicle[];
  vehicleSheetRows?: Record<string, unknown>[];
  excelSerialToDate?: (serial: number) => string | null;
  generateId?: () => string;
}

const EMPTY_MARKERS = new Set(['', '-', '—', '–', 'n/a', 'na', 'null', 'undefined', 'nenhum', 'nenhuma']);
const DEFAULT_PLATE = 'SEM-PLACA';

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function normalizeTextKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[\s_-]+/g, ' ');
}

export function normalizePlateKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cleanStringValue(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (EMPTY_MARKERS.has(text.toLowerCase())) return null;
  return text;
}

function buildNormalizedRow(row: Record<string, unknown>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(row)) {
    const normalized = normalizeTextKey(key);
    if (!map.has(normalized)) {
      map.set(normalized, value);
    }
  }
  return map;
}

function pickRaw(rowMap: Map<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    const normalized = normalizeTextKey(alias);
    if (rowMap.has(normalized)) {
      const value = rowMap.get(normalized);
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        return value;
      }
    }
  }
  return undefined;
}

function pickString(rowMap: Map<string, unknown>, aliases: string[]): string | null {
  return cleanStringValue(pickRaw(rowMap, aliases));
}

export function parseFlexibleNumber(
  raw: unknown,
  options?: { allowThreeDigitDecimal?: boolean },
): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }

  const text = cleanStringValue(raw);
  if (!text) return null;

  // Strip currency codes/symbols, km/liter suffixes, and spaces
  let cleaned = text
    .replace(/R\$/gi, '')
    .replace(/km\/l/gi, '')
    .replace(/km/gi, '')
    .replace(/\/l\b/gi, '')
    .replace(/litros?/gi, '')
    .replace(/\bl\b/gi, '')
    .replace(/[$€£\s]/g, '');

  if (!cleaned) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Brazilian format: 1.234,56
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const isThousandsPattern = /^-?\d{1,3}(\.\d{3})+$/.test(cleaned);
    if (isThousandsPattern && !options?.allowThreeDigitDecimal) {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseImportDate(
  raw: unknown,
  excelSerialToDate?: (serial: number) => string | null,
): string | null {
  if (raw === null || raw === undefined) return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (excelSerialToDate) {
      return excelSerialToDate(raw);
    }
    // Standard Excel epoch (1899-12-30) fallback
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (Number.isNaN(dt.getTime())) return null;
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const text = cleanStringValue(raw);
  if (!text) return null;

  // ISO date or datetime: yyyy-mm-dd
  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // Brazilian slash or dash date: dd/mm/yyyy or dd-mm-yyyy
  const brMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (brMatch) {
    const [, d, m, rawYear] = brMatch;
    const y = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  return null;
}

export function parseTipoLancamento(raw: unknown): TipoLancamento | null {
  const text = cleanStringValue(raw);
  if (!text) return null;
  const normalized = normalizeTextKey(text);
  if (normalized.includes('pessoal') || normalized.includes('personal')) return 'pessoal';
  if (
    normalized.includes('receita') ||
    normalized.includes('ganho') ||
    normalized.includes('entrada') ||
    normalized.includes('income') ||
    normalized.includes('revenue')
  ) {
    return 'receita';
  }
  if (
    normalized.includes('despesa') ||
    normalized.includes('gasto') ||
    normalized.includes('saida') ||
    normalized.includes('expense')
  ) {
    return 'despesa';
  }
  return null;
}

export function parseFuelType(raw: unknown): FuelType | undefined {
  const text = cleanStringValue(raw);
  if (!text) return undefined;
  const normalized = normalizeTextKey(text);
  if (normalized.includes('gasolina') || normalized === 'gasoline') return 'gasolina';
  if (normalized.includes('etanol') || normalized.includes('alcool') || normalized.includes('ethanol')) return 'etanol';
  if (normalized.includes('diesel')) return 'diesel';
  if (normalized.includes('flex')) return 'flex';
  if (normalized.includes('gnv') || normalized.includes('cng') || normalized === 'gas') return 'gnv';
  return undefined;
}

export function parseBooleanFlag(raw: unknown): boolean | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1 ? true : raw === 0 ? false : undefined;
  const text = cleanStringValue(raw);
  if (!text) return undefined;
  const normalized = normalizeTextKey(text);
  if (['sim', 's', 'yes', 'y', 'true', '1', 'tank full', 'tanque cheio', 'cheio', 'x', 'verdadeiro'].includes(normalized)) {
    return true;
  }
  if (['nao', 'n', 'no', 'false', '0', 'parcial', 'partial', 'falso'].includes(normalized)) {
    return false;
  }
  return undefined;
}

function parseVehicleOwnership(raw: string | null): 'own' | 'rented' {
  if (!raw) return 'own';
  const normalized = normalizeTextKey(raw);
  if (normalized.includes('alug') || normalized.includes('rent') || normalized.includes('locad')) {
    return 'rented';
  }
  return 'own';
}

function parseVehicleCategory(raw: string | null): 'car' | 'motorcycle' | 'truck' | 'other' {
  if (!raw) return 'car';
  const normalized = normalizeTextKey(raw);
  if (normalized.includes('moto') || normalized.includes('bike')) return 'motorcycle';
  if (normalized.includes('caminh') || normalized.includes('truck')) return 'truck';
  if (normalized.includes('outro') || normalized.includes('other')) return 'other';
  return 'car';
}

function defaultIdGenerator(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `imp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface VehicleSupplementalInfo {
  name?: string;
  plate?: string;
  type?: 'own' | 'rented';
  vehicle_category?: 'car' | 'motorcycle' | 'truck' | 'other';
  initial_odometer?: number;
  fuel_type?: FuelType;
}

/**
 * Parses imported spreadsheet rows and builds a complete creation plan:
 * - Auto-creates missing categories (per name + tipo)
 * - Auto-creates missing vehicles (with plate, ownership, fuel type, and initial odometer inferred from the report)
 * - Maps all transaction fields including odometer, odometro_receita, km_rodados, fuel details, and group IDs.
 */
export function planReportImport(
  rows: Record<string, unknown>[],
  options: PlanReportImportOptions,
): ReportImportPlan {
  const generateId = options.generateId ?? defaultIdGenerator;

  // 1. Index optional vehicle summary sheet metadata
  const supplementalByName = new Map<string, VehicleSupplementalInfo>();
  const supplementalByPlate = new Map<string, VehicleSupplementalInfo>();
  for (const vRow of options.vehicleSheetRows ?? []) {
    const vMap = buildNormalizedRow(vRow);
    const name = pickString(vMap, ['veiculo', 'vehicle', 'nome', 'name', 'modelo']);
    const plate = pickString(vMap, ['placa', 'plate']);
    if (!name && !plate) continue;
    const typeRaw = pickString(vMap, ['tipo veiculo', 'tipo de veiculo', 'tipo', 'type', 'regime']);
    const catRaw = pickString(vMap, ['categoria veiculo', 'categoria do veiculo', 'categoria']);
    const initOdo = parseFlexibleNumber(
      pickRaw(vMap, ['odometro inicial', 'initial odometer', 'km inicial']),
    );
    const fuelType = parseFuelType(pickRaw(vMap, ['combustivel', 'tipo combustivel', 'fuel type', 'fuel']));
    const info: VehicleSupplementalInfo = {
      name: name ?? undefined,
      plate: plate ? plate.toUpperCase().slice(0, 20) : undefined,
      type: typeRaw ? parseVehicleOwnership(typeRaw) : undefined,
      vehicle_category: catRaw ? parseVehicleCategory(catRaw) : undefined,
      initial_odometer: initOdo !== null && initOdo >= 0 ? initOdo : undefined,
      fuel_type: fuelType,
    };
    if (name) supplementalByName.set(normalizeTextKey(name), info);
    if (plate) {
      const pKey = normalizePlateKey(plate);
      if (pKey && pKey !== normalizePlateKey(DEFAULT_PLATE)) {
        supplementalByPlate.set(pKey, info);
      }
    }
  }

  // 2. Index existing categories
  const categoriaMap = new Map<string, string>(); // `${tipo}::${normalizedName}` -> id
  const firstCategoriaByTipo = new Map<TipoLancamento, string>();
  for (const cat of options.existingCategorias) {
    const key = `${cat.tipo}::${normalizeTextKey(cat.nome)}`;
    if (!categoriaMap.has(key)) categoriaMap.set(key, cat.id);
    if (!firstCategoriaByTipo.has(cat.tipo)) firstCategoriaByTipo.set(cat.tipo, cat.id);
  }

  // 3. Index existing vehicles
  const vehicleByPlate = new Map<string, string>();
  const vehicleByName = new Map<string, string>();
  for (const v of options.existingVehicles) {
    vehicleByName.set(normalizeTextKey(v.name), v.id);
    if (v.plate) {
      const pKey = normalizePlateKey(v.plate);
      if (pKey && pKey !== normalizePlateKey(DEFAULT_PLATE)) {
        vehicleByPlate.set(pKey, v.id);
      }
    }
  }

  const newCategorias: NewCategoriaDraft[] = [];
  const newVehiclesMap = new Map<string, NewVehicleDraft>();
  const newVehicleOdoReadings = new Map<string, { data: string; odometer: number; kmRodados: number | null }[]>();
  const groupIdRemap = new Map<string, string>();

  const ensureCategoria = (rawName: string | null, tipo: TipoLancamento): string => {
    if (rawName) {
      const cleanName = rawName.trim().slice(0, 80);
      const key = `${tipo}::${normalizeTextKey(cleanName)}`;
      const existingId = categoriaMap.get(key);
      if (existingId) return existingId;

      const newId = generateId();
      categoriaMap.set(key, newId);
      if (!firstCategoriaByTipo.has(tipo)) firstCategoriaByTipo.set(tipo, newId);
      newCategorias.push({
        id: newId,
        user_id: options.userId,
        nome: cleanName,
        tipo,
        is_system_default: tipo === 'pessoal' && normalizeTextKey(cleanName) === 'uso pessoal',
      });
      return newId;
    }

    const fallbackExisting = firstCategoriaByTipo.get(tipo);
    if (fallbackExisting) return fallbackExisting;

    const fallbackName =
      tipo === 'pessoal'
        ? 'Uso Pessoal'
        : tipo === 'receita'
          ? 'Outras Receitas'
          : 'Outras Despesas';
    return ensureCategoria(fallbackName, tipo);
  };

  const ensureVehicle = (
    rawName: string | null,
    rawPlate: string | null,
    ownershipRaw: string | null,
    categoryRaw: string | null,
    fuelType?: FuelType,
  ): string | undefined => {
    if (!rawName && !rawPlate) return undefined;

    const cleanPlateUpper = rawPlate ? rawPlate.trim().toUpperCase().slice(0, 20) : null;
    const plateKey = cleanPlateUpper ? normalizePlateKey(cleanPlateUpper) : '';
    const hasDistinctPlate = plateKey.length > 0 && plateKey !== normalizePlateKey(DEFAULT_PLATE);
    const nameKey = rawName ? normalizeTextKey(rawName) : '';

    // Check existing or newly drafted vehicles
    let foundId: string | undefined;
    if (hasDistinctPlate) foundId = vehicleByPlate.get(plateKey);
    if (!foundId && nameKey) foundId = vehicleByName.get(nameKey);

    if (foundId) {
      // Enrich newly drafted vehicle if later row carries plate or fuel_type
      const draft = newVehiclesMap.get(foundId);
      if (draft) {
        if (hasDistinctPlate && draft.plate === DEFAULT_PLATE && cleanPlateUpper) {
          draft.plate = cleanPlateUpper;
          vehicleByPlate.set(plateKey, foundId);
        }
        if (rawName && normalizePlateKey(draft.name) === plateKey && rawName.length > draft.name.length) {
          draft.name = rawName.trim().slice(0, 100);
          vehicleByName.set(nameKey, foundId);
        }
        if (fuelType && !draft.fuel_type) {
          draft.fuel_type = fuelType;
        }
        if (ownershipRaw) {
          draft.type = parseVehicleOwnership(ownershipRaw);
        }
        if (categoryRaw) {
          draft.vehicle_category = parseVehicleCategory(categoryRaw);
        }
      }
      return foundId;
    }

    const supp =
      (hasDistinctPlate ? supplementalByPlate.get(plateKey) : undefined) ||
      (nameKey ? supplementalByName.get(nameKey) : undefined);

    const finalName = (rawName || supp?.name || cleanPlateUpper || 'Veículo Importado').trim().slice(0, 100);
    const finalPlate = (cleanPlateUpper || supp?.plate || DEFAULT_PLATE).trim().toUpperCase().slice(0, 20);
    const finalPlateKey = normalizePlateKey(finalPlate);

    const newId = generateId();
    const draft: NewVehicleDraft = {
      id: newId,
      user_id: options.userId,
      name: finalName,
      plate: finalPlate,
      type: ownershipRaw ? parseVehicleOwnership(ownershipRaw) : supp?.type ?? 'own',
      vehicle_category: categoryRaw ? parseVehicleCategory(categoryRaw) : supp?.vehicle_category ?? 'car',
      status: 'active',
      initial_odometer: supp?.initial_odometer ?? 0,
      ...(fuelType || supp?.fuel_type ? { fuel_type: fuelType ?? supp?.fuel_type } : {}),
    };

    newVehiclesMap.set(newId, draft);
    vehicleByName.set(normalizeTextKey(finalName), newId);
    if (finalPlateKey && finalPlateKey !== normalizePlateKey(DEFAULT_PLATE)) {
      vehicleByPlate.set(finalPlateKey, newId);
    }

    return newId;
  };

  const lancamentos: ImportedLancamentoDraft[] = [];
  let skippedRows = 0;

  for (const row of rows) {
    const rowMap = buildNormalizedRow(row);

    const rawDate = pickRaw(rowMap, ['data', 'date', 'dia']);
    const rawValor = pickRaw(rowMap, ['valor', 'value', 'amount', 'total']);
    const rawTipo = pickRaw(rowMap, ['tipo', 'type']);

    const finalDate = parseImportDate(rawDate, options.excelSerialToDate);
    const parsedValor = parseFlexibleNumber(rawValor);
    const tipo = parseTipoLancamento(rawTipo);

    if (!finalDate || parsedValor === null || parsedValor < 0 || !tipo) {
      skippedRows++;
      continue;
    }

    const valor = roundTo(parsedValor, 2);
    const categoriaNome = pickString(rowMap, ['categoria', 'category']);
    const observacao =
      pickString(rowMap, ['observacao', 'descricao', 'description', 'obs', 'notes', 'nota', 'detalhes']) ??
      'Importado via relatório';
    const veiculoNome = pickString(rowMap, ['veiculo', 'vehicle', 'carro', 'moto', 'modelo']);
    const placa = pickString(rowMap, ['placa', 'plate']);
    const vehicleOwnershipRaw = pickString(rowMap, ['tipo veiculo', 'tipo de veiculo', 'regime', 'posse']);
    const vehicleCategoryRaw = pickString(rowMap, ['categoria veiculo', 'categoria do veiculo']);

    const genericOdo = parseFlexibleNumber(
      pickRaw(rowMap, ['odometro', 'odometer', 'km', 'km atual', 'quilometragem', 'hodometro']),
    );
    const revenueOdo = parseFlexibleNumber(pickRaw(rowMap, ['odometro receita', 'odometro_receita']));
    const kmRodadosRaw = parseFlexibleNumber(
      pickRaw(rowMap, ['km rodados', 'km rodado', 'km percorridos', 'distancia', 'distance', 'km_rodados']),
    );

    const odometerVal =
      tipo === 'receita'
        ? (revenueOdo !== null && revenueOdo >= 0 ? revenueOdo : genericOdo !== null && genericOdo >= 0 ? genericOdo : null)
        : (genericOdo !== null && genericOdo >= 0 ? genericOdo : null);

    const kmRodadosVal = kmRodadosRaw !== null && kmRodadosRaw >= 0 ? roundTo(kmRodadosRaw, 2) : null;

    const fuelType = parseFuelType(
      pickRaw(rowMap, ['combustivel', 'tipo combustivel', 'tipo de combustivel', 'fuel', 'fuel type']),
    );
    let fuelPricePerLiter = parseFlexibleNumber(
      pickRaw(rowMap, ['valor por litro', 'preco por litro', 'preco litro', 'valor litro', 'fuel price per liter', 'price per liter', 'r$/l']),
      { allowThreeDigitDecimal: true },
    );
    let fuelLiters = parseFlexibleNumber(
      pickRaw(rowMap, ['litros', 'liters', 'fuel liters', 'quantidade litros', 'qtd litros', 'volume']),
      { allowThreeDigitDecimal: true },
    );
    const isFullTank = parseBooleanFlag(pickRaw(rowMap, ['tanque cheio', 'full tank', 'is full tank']));

    if (fuelPricePerLiter !== null && fuelPricePerLiter <= 0) fuelPricePerLiter = null;
    if (fuelLiters !== null && fuelLiters <= 0) fuelLiters = null;

    if (fuelLiters === null && fuelPricePerLiter !== null && valor > 0) {
      fuelLiters = roundTo(valor / fuelPricePerLiter, 3);
    } else if (fuelPricePerLiter === null && fuelLiters !== null && valor > 0) {
      fuelPricePerLiter = roundTo(valor / fuelLiters, 3);
    } else {
      if (fuelLiters !== null) fuelLiters = roundTo(fuelLiters, 3);
      if (fuelPricePerLiter !== null) fuelPricePerLiter = roundTo(fuelPricePerLiter, 3);
    }

    const rawGroup = pickString(rowMap, ['grupo', 'group id', 'id grupo', 'group_id']);
    let mappedGroupId: string | undefined;
    if (rawGroup) {
      const existingGroup = groupIdRemap.get(rawGroup);
      if (existingGroup) {
        mappedGroupId = existingGroup;
      } else {
        mappedGroupId = generateId();
        groupIdRemap.set(rawGroup, mappedGroupId);
      }
    }

    const categoriaId = ensureCategoria(categoriaNome, tipo);
    const vehicleId = ensureVehicle(veiculoNome, placa, vehicleOwnershipRaw, vehicleCategoryRaw, fuelType);

    if (vehicleId && newVehiclesMap.has(vehicleId) && odometerVal !== null && odometerVal > 0) {
      const readings = newVehicleOdoReadings.get(vehicleId) ?? [];
      readings.push({ data: finalDate, odometer: odometerVal, kmRodados: kmRodadosVal });
      newVehicleOdoReadings.set(vehicleId, readings);
    }

    const draftLanc: ImportedLancamentoDraft = {
      user_id: options.userId,
      tipo,
      categoria_id: categoriaId,
      valor,
      data: finalDate,
      observacao: observacao.slice(0, 500),
      ...(vehicleId ? { vehicle_id: vehicleId } : {}),
      ...(mappedGroupId ? { group_id: mappedGroupId } : {}),
      ...(tipo === 'receita' && odometerVal !== null ? { odometro_receita: odometerVal } : {}),
      ...(tipo !== 'receita' && odometerVal !== null ? { odometer: odometerVal } : {}),
      ...(kmRodadosVal !== null ? { km_rodados: kmRodadosVal } : {}),
      ...(fuelType ? { fuel_type: fuelType } : {}),
      ...(fuelLiters !== null ? { fuel_liters: fuelLiters } : {}),
      ...(fuelPricePerLiter !== null ? { fuel_price_per_liter: fuelPricePerLiter } : {}),
      ...(isFullTank !== undefined ? { is_full_tank: isFullTank } : {}),
    };

    lancamentos.push(draftLanc);
  }

  // 4. Infer initial_odometer for newly created vehicles when not provided by summary sheet
  for (const [vehicleId, draft] of newVehiclesMap.entries()) {
    if (draft.initial_odometer > 0) continue;
    const readings = newVehicleOdoReadings.get(vehicleId);
    if (!readings || readings.length === 0) continue;

    readings.sort((a, b) => {
      if (a.odometer !== b.odometer) return a.odometer - b.odometer;
      return a.data.localeCompare(b.data);
    });

    const earliest = readings[0];
    const inferred =
      earliest.kmRodados !== null && earliest.kmRodados > 0
        ? Math.max(0, roundTo(earliest.odometer - earliest.kmRodados, 2))
        : earliest.odometer;
    draft.initial_odometer = inferred;
  }

  return {
    newCategorias,
    newVehicles: Array.from(newVehiclesMap.values()),
    lancamentos,
    skippedRows,
  };
}
