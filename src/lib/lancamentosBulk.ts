import { Categoria, FuelType, Lancamento, Vehicle } from '@/types';

export const MAX_OBSERVACAO_LENGTH = 500;

export type ObservacaoBulkMode = 'append' | 'replace';

export interface MergeEligibility {
  canMerge: boolean;
  tipo: 'receita' | 'despesa' | null;
  reason?: string;
}

export interface MergedCategorySummary {
  categoria_id: string;
  categoria_nome: string;
  valor: number;
  sourceCount: number;
  fuel_liters: number | null;
  fuel_price_per_liter: number | null;
  fuel_type: FuelType | null;
  is_full_tank: boolean | null;
}

export interface MergedLancamentoPayload {
  user_id: string;
  tipo: 'receita' | 'despesa';
  categoria_id: string;
  valor: number;
  data: string;
  observacao: string;
  vehicle_id?: string;
  group_id?: string;
  odometro_receita?: number;
  km_rodados?: number;
  odometer?: number;
  fuel_price_per_liter?: number;
  fuel_liters?: number;
  fuel_type?: FuelType;
  is_full_tank?: boolean;
}

export interface MergeBuildOptions {
  userId: string;
  tipo: 'receita' | 'despesa';
  data: string;
  vehicleId: string | null;
  observacao: string;
  newGroupId: string;
}

export interface MergeBuildResult {
  payloads: MergedLancamentoPayload[];
  summaries: MergedCategorySummary[];
  isMultiple: boolean;
  groupId: string | null;
  totalValue: number;
  totalKmRodados: number | null;
  latestOdometer: number | null;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function compareChronologicalDesc(a: Pick<Lancamento, 'data' | 'created_at'>, b: Pick<Lancamento, 'data' | 'created_at'>): number {
  if (a.data !== b.data) return b.data.localeCompare(a.data);
  const timeA = new Date(a.created_at || 0).getTime();
  const timeB = new Date(b.created_at || 0).getTime();
  return timeB - timeA;
}

function getNumericOdometer(item: Lancamento, preferredTipo?: 'receita' | 'despesa'): number | null {
  if (preferredTipo === 'receita') {
    const val = item.odometro_receita;
    return val !== undefined && val !== null && !Number.isNaN(Number(val)) && Number(val) > 0 ? Number(val) : null;
  }
  if (preferredTipo === 'despesa') {
    const val = item.odometer;
    return val !== undefined && val !== null && !Number.isNaN(Number(val)) && Number(val) > 0 ? Number(val) : null;
  }
  const raw = item.odometro_receita ?? item.odometer;
  return raw !== undefined && raw !== null && !Number.isNaN(Number(raw)) && Number(raw) > 0 ? Number(raw) : null;
}

export function getRowSelectionKey(row: Pick<Lancamento, 'id' | 'group_id'>): string {
  return row.group_id ? `group:${row.group_id}` : `item:${row.id}`;
}

export function expandSelectedLancamentos(selectedKeys: Set<string>, allLancamentos: Lancamento[]): Lancamento[] {
  if (selectedKeys.size === 0) return [];
  const seenIds = new Set<string>();
  const expanded: Lancamento[] = [];

  for (const item of allLancamentos) {
    const key = getRowSelectionKey(item);
    if (selectedKeys.has(key) && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      expanded.push(item);
    }
  }

  return expanded;
}

export function validateMergeEligibility(selectedRowCount: number, rawItems: Lancamento[]): MergeEligibility {
  if (selectedRowCount < 2 || rawItems.length < 2) {
    return {
      canMerge: false,
      tipo: null,
      reason: 'Selecione pelo menos 2 lançamentos para mesclar.',
    };
  }

  if (rawItems.some((item) => item.tipo === 'pessoal')) {
    return {
      canMerge: false,
      tipo: null,
      reason: 'Lançamentos de uso pessoal não podem ser mesclados.',
    };
  }

  const tipos = new Set(rawItems.map((item) => item.tipo));
  if (tipos.size !== 1) {
    return {
      canMerge: false,
      tipo: null,
      reason: 'Só é possível mesclar receita com receita ou despesa com despesa.',
    };
  }

  const onlyTipo = rawItems[0].tipo;
  if (onlyTipo !== 'receita' && onlyTipo !== 'despesa') {
    return {
      canMerge: false,
      tipo: null,
      reason: 'Só é possível mesclar receita com receita ou despesa com despesa.',
    };
  }

  return { canMerge: true, tipo: onlyTipo };
}

export function buildUpdatedObservacao(
  existing: string | undefined | null,
  addition: string,
  mode: ObservacaoBulkMode,
): string {
  const cleanAddition = addition.trim();
  if (mode === 'replace') {
    return cleanAddition.slice(0, MAX_OBSERVACAO_LENGTH);
  }
  const cleanExisting = (existing || '').trim();
  if (!cleanAddition) {
    return cleanExisting.slice(0, MAX_OBSERVACAO_LENGTH);
  }
  if (!cleanExisting) {
    return cleanAddition.slice(0, MAX_OBSERVACAO_LENGTH);
  }
  return `${cleanExisting} | ${cleanAddition}`.slice(0, MAX_OBSERVACAO_LENGTH);
}

export function buildDefaultMergedObservacao(rawItems: Lancamento[]): string {
  const uniqueNotes = new Set<string>();
  const ordered = [...rawItems].sort(compareChronologicalDesc);
  for (const item of ordered) {
    const note = (item.observacao || '').trim();
    if (note) {
      uniqueNotes.add(note);
    }
  }
  return Array.from(uniqueNotes).join(' | ').slice(0, MAX_OBSERVACAO_LENGTH);
}

export function getDefaultMergeDate(rawItems: Lancamento[], fallbackDate: string): string {
  if (rawItems.length === 0) return fallbackDate;
  const ordered = [...rawItems].sort(compareChronologicalDesc);
  return ordered[0].data || fallbackDate;
}

export function getDefaultMergeVehicleId(rawItems: Lancamento[]): string {
  const vehicleIds = new Set(rawItems.map((item) => item.vehicle_id || ''));
  if (vehicleIds.size === 1) {
    return rawItems[0]?.vehicle_id || '';
  }
  return '';
}

/**
 * Resolves the distance driven for an individual entry.
 * Uses the stored `km_rodados` when present; otherwise computes the delta only
 * against that entry's immediately preceding vehicle odometer reading (never max - min across selected items).
 */
export function resolveItemKmRodados(
  item: Lancamento,
  allLancamentos: Lancamento[],
  vehicles: Vehicle[],
): number | null {
  if (item.km_rodados !== undefined && item.km_rodados !== null && !Number.isNaN(Number(item.km_rodados))) {
    return Number(item.km_rodados);
  }

  const currentOdo = getNumericOdometer(item);
  if (currentOdo === null || !item.vehicle_id) {
    return null;
  }

  const preceding = allLancamentos
    .filter((candidate) => {
      if (candidate.id === item.id) return false;
      if (item.group_id && candidate.group_id === item.group_id) return false;
      if (candidate.vehicle_id !== item.vehicle_id) return false;
      const candOdo = getNumericOdometer(candidate);
      if (candOdo === null) return false;
      // Must be strictly earlier chronologically than `item`
      return compareChronologicalDesc(item, candidate) < 0;
    })
    .sort(compareChronologicalDesc);

  let prevOdo: number | null = null;
  if (preceding.length > 0) {
    prevOdo = getNumericOdometer(preceding[0]);
  } else {
    const vehicle = vehicles.find((v) => v.id === item.vehicle_id);
    if (vehicle && Number(vehicle.initial_odometer) > 0) {
      prevOdo = Number(vehicle.initial_odometer);
    }
  }

  if (prevOdo === null) return null;
  const delta = currentOdo - prevOdo;
  return delta > 0 ? delta : null;
}

/**
 * Sums the driven kilometers (`km_rodados`) across all selected entries rather than
 * subtracting lowest odometer from highest odometer (which would incorrectly include gaps).
 */
export function calculateMergedKmAndOdometer(
  rawItems: Lancamento[],
  tipo: 'receita' | 'despesa',
  allLancamentos: Lancamento[],
  vehicles: Vehicle[],
): { totalKmRodados: number | null; latestOdometer: number | null } {
  const groupsWithStoredKm = new Set<string>();
  for (const item of rawItems) {
    if (
      item.group_id &&
      item.km_rodados !== undefined &&
      item.km_rodados !== null &&
      !Number.isNaN(Number(item.km_rodados))
    ) {
      groupsWithStoredKm.add(item.group_id);
    }
  }

  const groupsResolvedFromOdo = new Set<string>();
  let kmSum = 0;
  let hasKm = false;

  for (const item of rawItems) {
    const hasStoredKm =
      item.km_rodados !== undefined && item.km_rodados !== null && !Number.isNaN(Number(item.km_rodados));

    if (hasStoredKm) {
      kmSum += Number(item.km_rodados);
      hasKm = true;
      continue;
    }

    if (item.group_id && (groupsWithStoredKm.has(item.group_id) || groupsResolvedFromOdo.has(item.group_id))) {
      continue;
    }

    const individualKm = resolveItemKmRodados(item, allLancamentos, vehicles);
    if (individualKm !== null) {
      kmSum += individualKm;
      hasKm = true;
      if (item.group_id) {
        groupsResolvedFromOdo.add(item.group_id);
      }
    }
  }

  const odoCandidates = rawItems
    .map((item) => ({
      item,
      odo: getNumericOdometer(item, tipo),
    }))
    .filter((entry): entry is { item: Lancamento; odo: number } => entry.odo !== null)
    .sort((a, b) => {
      const chrono = compareChronologicalDesc(a.item, b.item);
      if (chrono !== 0) return chrono;
      return b.odo - a.odo;
    });

  return {
    totalKmRodados: hasKm ? roundTo(kmSum, 2) : null,
    latestOdometer: odoCandidates.length > 0 ? odoCandidates[0].odo : null,
  };
}

export function summarizeMergedCategories(
  rawItems: Lancamento[],
  categorias: Categoria[],
): MergedCategorySummary[] {
  const categoriaNameMap = new Map<string, string>();
  for (const cat of categorias) {
    categoriaNameMap.set(cat.id, cat.nome);
  }

  const buckets = new Map<string, Lancamento[]>();
  const ordered = [...rawItems].sort(compareChronologicalDesc);

  for (const item of ordered) {
    const existing = buckets.get(item.categoria_id);
    if (existing) {
      existing.push(item);
    } else {
      buckets.set(item.categoria_id, [item]);
    }
  }

  const summaries: MergedCategorySummary[] = [];

  for (const [categoriaId, items] of buckets.entries()) {
    const valor = roundTo(
      items.reduce((acc, curr) => acc + (Number(curr.valor) || 0), 0),
      2,
    );
    const fallbackName = items.find((i) => i.categorias?.nome)?.categorias?.nome || 'Sem categoria';
    const categoria_nome = categoriaNameMap.get(categoriaId) || fallbackName;

    if (items.length === 1) {
      const single = items[0];
      summaries.push({
        categoria_id: categoriaId,
        categoria_nome,
        valor,
        sourceCount: 1,
        fuel_liters: single.fuel_liters ?? null,
        fuel_price_per_liter: single.fuel_price_per_liter ?? null,
        fuel_type: single.fuel_type ?? null,
        is_full_tank: single.is_full_tank ?? null,
      });
      continue;
    }

    const fueledItems = items.filter(
      (i) => i.fuel_liters !== undefined && i.fuel_liters !== null && Number(i.fuel_liters) > 0,
    );
    if (fueledItems.length > 0) {
      const totalLiters = roundTo(
        fueledItems.reduce((acc, curr) => acc + Number(curr.fuel_liters || 0), 0),
        3,
      );
      const latestFueled = fueledItems[0]; // already sorted chronologically desc
      summaries.push({
        categoria_id: categoriaId,
        categoria_nome,
        valor,
        sourceCount: items.length,
        fuel_liters: totalLiters,
        fuel_price_per_liter: totalLiters > 0 && valor > 0 ? roundTo(valor / totalLiters, 3) : null,
        fuel_type: latestFueled.fuel_type ?? null,
        is_full_tank: latestFueled.is_full_tank ?? null,
      });
    } else {
      summaries.push({
        categoria_id: categoriaId,
        categoria_nome,
        valor,
        sourceCount: items.length,
        fuel_liters: null,
        fuel_price_per_liter: null,
        fuel_type: null,
        is_full_tank: null,
      });
    }
  }

  return summaries;
}

export function buildMergedLancamentoPayloads(
  rawItems: Lancamento[],
  allLancamentos: Lancamento[],
  vehicles: Vehicle[],
  categorias: Categoria[],
  options: MergeBuildOptions,
): MergeBuildResult {
  const summaries = summarizeMergedCategories(rawItems, categorias);
  const isMultiple = summaries.length > 1;
  const groupId = isMultiple ? options.newGroupId : null;
  const totalValue = roundTo(
    summaries.reduce((acc, s) => acc + s.valor, 0),
    2,
  );
  const { totalKmRodados, latestOdometer } = calculateMergedKmAndOdometer(
    rawItems,
    options.tipo,
    allLancamentos,
    vehicles,
  );

  let allocatedKm = 0;
  const cleanObs = options.observacao.trim().slice(0, MAX_OBSERVACAO_LENGTH);

  const payloads: MergedLancamentoPayload[] = summaries.map((summary, index) => {
    let itemKmRodados: number | undefined;
    if (totalKmRodados !== null) {
      if (!isMultiple) {
        itemKmRodados = totalKmRodados;
      } else if (index === summaries.length - 1) {
        itemKmRodados = roundTo(totalKmRodados - allocatedKm, 2);
      } else {
        const proportion = totalValue > 0 ? summary.valor / totalValue : 1 / summaries.length;
        const share = roundTo(totalKmRodados * proportion, 2);
        allocatedKm = roundTo(allocatedKm + share, 2);
        itemKmRodados = share;
      }
    }

    const payload: MergedLancamentoPayload = {
      user_id: options.userId,
      tipo: options.tipo,
      categoria_id: summary.categoria_id,
      valor: summary.valor,
      data: options.data,
      observacao: cleanObs,
    };

    if (options.vehicleId) {
      payload.vehicle_id = options.vehicleId;
    }
    if (groupId) {
      payload.group_id = groupId;
    }
    if (options.tipo === 'receita' && latestOdometer !== null) {
      payload.odometro_receita = latestOdometer;
    }
    if (options.tipo === 'despesa' && options.vehicleId && latestOdometer !== null) {
      payload.odometer = latestOdometer;
    }
    if (itemKmRodados !== undefined) {
      payload.km_rodados = itemKmRodados;
    }
    if (summary.fuel_liters !== null) {
      payload.fuel_liters = summary.fuel_liters;
    }
    if (summary.fuel_price_per_liter !== null) {
      payload.fuel_price_per_liter = summary.fuel_price_per_liter;
    }
    if (summary.fuel_type !== null) {
      payload.fuel_type = summary.fuel_type;
    }
    if (summary.is_full_tank !== null) {
      payload.is_full_tank = summary.is_full_tank;
    }

    return payload;
  });

  return {
    payloads,
    summaries,
    isMultiple,
    groupId,
    totalValue,
    totalKmRodados,
    latestOdometer,
  };
}

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
