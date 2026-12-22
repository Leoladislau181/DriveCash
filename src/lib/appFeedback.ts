import type {
  CalculatorGoal,
  Categoria,
  Lancamento,
  Manutencao,
  Vehicle,
  VehicleInsurance,
  WorkShift,
} from '@/types';

export type AppToastTone = 'success' | 'error' | 'info';

export interface AppToastItem {
  id: number;
  message: string;
  tone: AppToastTone;
  durationMs: number;
}

type ToastListener = (toast: AppToastItem) => void;

const toastListeners = new Set<ToastListener>();
let nextToastId = 1;

export function showAppToast(
  message: string,
  tone: AppToastTone = 'success',
  durationMs = 3000,
): void {
  const trimmed = message.trim();
  if (!trimmed) return;
  const item: AppToastItem = {
    id: nextToastId++,
    message: trimmed,
    tone,
    durationMs,
  };
  toastListeners.forEach((listener) => listener(item));
}

export function subscribeAppToast(listener: ToastListener): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

export interface FinanceBaseData {
  categorias: Categoria[];
  vehicles: Vehicle[];
  manutencoes: Manutencao[];
  lancamentos: Lancamento[];
  workShifts: WorkShift[];
  calculatorGoals: CalculatorGoal[];
  insurances: VehicleInsurance[];
}

export type FinanceCollectionKey = keyof FinanceBaseData;

export type FinanceDataPatch =
  | { collection: 'categorias'; op: 'upsert'; item: Categoria }
  | { collection: 'categorias'; op: 'delete'; id: string }
  | { collection: 'vehicles'; op: 'upsert'; item: Vehicle }
  | { collection: 'vehicles'; op: 'delete'; id: string }
  | { collection: 'manutencoes'; op: 'upsert'; item: Manutencao }
  | { collection: 'manutencoes'; op: 'delete'; id: string }
  | { collection: 'lancamentos'; op: 'upsert'; item: Lancamento }
  | { collection: 'lancamentos'; op: 'upsertMany'; items: Lancamento[] }
  | { collection: 'lancamentos'; op: 'delete'; id: string }
  | { collection: 'lancamentos'; op: 'deleteMany'; ids: string[] }
  | { collection: 'workShifts'; op: 'upsert'; item: WorkShift }
  | { collection: 'workShifts'; op: 'delete'; id: string }
  | { collection: 'calculatorGoals'; op: 'upsert'; item: CalculatorGoal }
  | { collection: 'calculatorGoals'; op: 'delete'; id: string }
  | { collection: 'insurances'; op: 'upsert'; item: VehicleInsurance }
  | { collection: 'insurances'; op: 'delete'; id: string };

type FinancePatchListener = (userId: string, patch: FinanceDataPatch) => void;

const patchListeners = new Set<FinancePatchListener>();

export function notifyFinancePatch(userId: string | undefined | null, patch: FinanceDataPatch): void {
  if (!userId) return;
  patchListeners.forEach((listener) => listener(userId, patch));
}

export function subscribeFinancePatch(listener: FinancePatchListener): () => void {
  patchListeners.add(listener);
  return () => {
    patchListeners.delete(listener);
  };
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const index = list.findIndex((existing) => existing.id === item.id);
  if (index === -1) return [...list, item];
  const next = list.slice();
  next[index] = { ...list[index], ...item };
  return next;
}

function sortLancamentos(list: Lancamento[]): Lancamento[] {
  return list.slice().sort((a, b) => {
    if (b.data !== a.data) return b.data.localeCompare(a.data);
    return (b.created_at || '').localeCompare(a.created_at || '');
  });
}

function attachLancamentoRefs(
  item: Lancamento,
  catMap: Map<string, Categoria>,
  vehMap: Map<string, Vehicle>,
): Lancamento {
  const next: Lancamento = { ...item };
  if (next.categoria_id) {
    next.categorias = catMap.get(next.categoria_id) || next.categorias;
  }
  if (next.vehicle_id) {
    next.vehicles = vehMap.get(next.vehicle_id) || next.vehicles;
  }
  return next;
}

export function applyFinancePatch(
  base: FinanceBaseData,
  patch: FinanceDataPatch,
): FinanceBaseData {
  switch (patch.collection) {
    case 'categorias': {
      const categorias =
        patch.op === 'delete'
          ? base.categorias.filter((c) => c.id !== patch.id)
          : upsertById(base.categorias, patch.item).sort((a, b) => a.nome.localeCompare(b.nome));
      const catMap = new Map(categorias.map((c) => [c.id, c]));
      const lancamentos = base.lancamentos.map((l) =>
        l.categoria_id && (patch.op === 'delete' ? l.categoria_id === patch.id : l.categoria_id === patch.item.id)
          ? { ...l, categorias: catMap.get(l.categoria_id) }
          : l,
      );
      return { ...base, categorias, lancamentos };
    }
    case 'vehicles': {
      const vehicles =
        patch.op === 'delete'
          ? base.vehicles.filter((v) => v.id !== patch.id)
          : upsertById(base.vehicles, patch.item).sort((a, b) => a.name.localeCompare(b.name));
      const vehMap = new Map(vehicles.map((v) => [v.id, v]));
      const lancamentos = base.lancamentos.map((l) =>
        l.vehicle_id && (patch.op === 'delete' ? l.vehicle_id === patch.id : l.vehicle_id === patch.item.id)
          ? { ...l, vehicles: vehMap.get(l.vehicle_id) }
          : l,
      );
      const calculatorGoals = base.calculatorGoals.map((g) =>
        g.vehicle_id && (patch.op === 'delete' ? g.vehicle_id === patch.id : g.vehicle_id === patch.item.id)
          ? { ...g, vehicles: vehMap.get(g.vehicle_id) }
          : g,
      );
      return { ...base, vehicles, lancamentos, calculatorGoals };
    }
    case 'manutencoes': {
      const manutencoes =
        patch.op === 'delete'
          ? base.manutencoes.filter((m) => m.id !== patch.id)
          : upsertById(base.manutencoes, patch.item).sort((a, b) =>
              (b.created_at || '').localeCompare(a.created_at || ''),
            );
      return { ...base, manutencoes };
    }
    case 'lancamentos': {
      const catMap = new Map(base.categorias.map((c) => [c.id, c]));
      const vehMap = new Map(base.vehicles.map((v) => [v.id, v]));
      if (patch.op === 'delete') {
        return { ...base, lancamentos: base.lancamentos.filter((l) => l.id !== patch.id) };
      }
      if (patch.op === 'deleteMany') {
        const removeSet = new Set(patch.ids);
        return { ...base, lancamentos: base.lancamentos.filter((l) => !removeSet.has(l.id)) };
      }
      if (patch.op === 'upsertMany') {
        let next = base.lancamentos;
        for (const item of patch.items) {
          next = upsertById(next, attachLancamentoRefs(item, catMap, vehMap));
        }
        return { ...base, lancamentos: sortLancamentos(next) };
      }
      const enriched = attachLancamentoRefs(patch.item, catMap, vehMap);
      return { ...base, lancamentos: sortLancamentos(upsertById(base.lancamentos, enriched)) };
    }
    case 'workShifts': {
      const workShifts =
        patch.op === 'delete'
          ? base.workShifts.filter((s) => s.id !== patch.id)
          : upsertById(base.workShifts, patch.item).sort((a, b) => {
              if (b.date !== a.date) return b.date.localeCompare(a.date);
              return (b.start_time || '').localeCompare(a.start_time || '');
            });
      return { ...base, workShifts };
    }
    case 'calculatorGoals': {
      const vehMap = new Map(base.vehicles.map((v) => [v.id, v]));
      const calculatorGoals =
        patch.op === 'delete'
          ? base.calculatorGoals.filter((g) => g.id !== patch.id)
          : upsertById(base.calculatorGoals, {
              ...patch.item,
              vehicles: patch.item.vehicle_id ? vehMap.get(patch.item.vehicle_id) || patch.item.vehicles : undefined,
            }).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
      return { ...base, calculatorGoals };
    }
    case 'insurances': {
      const insurances =
        patch.op === 'delete'
          ? base.insurances.filter((i) => i.id !== patch.id)
          : upsertById(base.insurances, patch.item).sort((a, b) =>
              (b.created_at || '').localeCompare(a.created_at || ''),
            );
      return { ...base, insurances };
    }
    default:
      return base;
  }
}
