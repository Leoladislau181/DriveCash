import {
  CalculatorGoal,
  Categoria,
  Lancamento,
  Manutencao,
  User,
  Vehicle,
  VehicleInsurance,
  WorkShift,
} from '@/types';
import {
  docToInsurance,
  docToLancamento,
  docToManutencao,
  docToVehicle,
  docToWorkShift,
} from '@/lib/firestoreHelpers';

export interface OfflineSnapshot {
  userId: string;
  savedAt: string;
  user?: User;
  categorias: Categoria[];
  vehicles: Vehicle[];
  manutencoes: Manutencao[];
  lancamentos: Lancamento[];
  workShifts: WorkShift[];
  calculatorGoals: CalculatorGoal[];
  insurances?: VehicleInsurance[];
}

export type OfflineQueueKind =
  | 'create_lancamento'
  | 'update_lancamento'
  | 'delete_lancamento'
  | 'create_work_shift'
  | 'update_work_shift'
  | 'create_manutencao'
  | 'update_vehicle'
  | 'create_insurance'
  | 'update_insurance'
  | 'delete_insurance';

export type OfflineQueueItemStatus = 'pending' | 'failed';

export interface OfflineEnsureCategory {
  docId: string;
  payload: Record<string, unknown>;
  displayCategoria: Categoria;
}

export interface OfflineQueueItem {
  id: string;
  userId: string;
  kind: OfflineQueueKind;
  status: OfflineQueueItemStatus;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  lastError?: string;
  docIds: string[];
  targetDocId?: string;
  payloads: Record<string, unknown>[];
  ensureCategory?: OfflineEnsureCategory;
}

export interface OfflineStorageAdapter {
  getSnapshot(userId: string): Promise<OfflineSnapshot | null>;
  setSnapshot(snapshot: OfflineSnapshot): Promise<void>;
  deleteSnapshot(userId: string): Promise<void>;
  getQueue(userId: string): Promise<OfflineQueueItem[]>;
  putQueueItem(item: OfflineQueueItem): Promise<void>;
  deleteQueueItem(id: string): Promise<void>;
  clearUserQueue(userId: string): Promise<void>;
}

const DB_NAME = 'drivecash_offline_v1';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const QUEUE_STORE = 'queue';

const LS_SNAPSHOT_PREFIX = 'drivecash_offline_snapshot_';
const LS_QUEUE_PREFIX = 'drivecash_offline_queue_';

const SENSITIVE_KEY_PATTERN =
  /(password|senha|secret|apikey|api_key|privatekey|private_key|accesstoken|access_token|refreshtoken|refresh_token|idtoken|id_token|credential|auth_token|token)$/i;

const storeListeners = new Set<() => void>();
let storeVersion = 0;

export function subscribeOfflineStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function getOfflineStoreVersion(): number {
  return storeVersion;
}

function notifyOfflineStoreChange(): void {
  storeVersion += 1;
  storeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never let a listener failure break persistence
    }
  });
}

export function isNetworkOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (typeof navigator.onLine === 'boolean') return navigator.onLine;
  return true;
}

export function isOfflineNetworkError(err: unknown): boolean {
  if (!isNetworkOnline()) return true;
  if (!err) return false;
  const code =
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const message =
    err instanceof Error
      ? err.message.toLowerCase()
      : String(err).toLowerCase();

  return (
    code === 'unavailable' ||
    code === 'network-request-failed' ||
    code === 'failed-precondition' ||
    message.includes('client is offline') ||
    message.includes('network error') ||
    message.includes('network request failed') ||
    message.includes('failed to get document because the client is offline') ||
    message.includes('err_internet_disconnected') ||
    message.includes('failed to fetch')
  );
}

export function formatOfflineSyncError(err: unknown): string {
  if (!err) return 'Falha ao enviar para o servidor.';
  const rawMessage = err instanceof Error ? err.message : String(err);
  const code =
    typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';

  if (code === 'permission-denied' || rawMessage.toLowerCase().includes('missing or insufficient permissions')) {
    return 'Permissão negada pelo servidor ao enviar este registro.';
  }
  if (isOfflineNetworkError(err)) {
    return 'Sem conexão com a internet durante o envio.';
  }
  return rawMessage.trim().slice(0, 220) || 'Erro inesperado ao sincronizar.';
}

export function generateOfflineDocId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'doc';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
  return `off_${safePrefix}_${Date.now()}_${rand}`.slice(0, 128);
}

function sanitizeValueForOffline(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValueForOffline(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      if (v === undefined) continue;
      out[k] = sanitizeValueForOffline(v);
    }
    return out;
  }
  return value;
}

export function sanitizeUserForOffline(user: User | undefined): User | undefined {
  if (!user) return undefined;
  return sanitizeValueForOffline(user) as User;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        const store = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
        store.createIndex('by_user', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function lsGetJson<T>(key: string): T | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function lsSetJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function lsRemove(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function createBrowserOfflineStorage(): OfflineStorageAdapter {
  const getLsQueue = (userId: string): OfflineQueueItem[] => {
    return lsGetJson<OfflineQueueItem[]>(`${LS_QUEUE_PREFIX}${userId}`) || [];
  };

  const setLsQueue = (userId: string, items: OfflineQueueItem[]): void => {
    if (items.length === 0) {
      lsRemove(`${LS_QUEUE_PREFIX}${userId}`);
    } else {
      lsSetJson(`${LS_QUEUE_PREFIX}${userId}`, items);
    }
  };

  return {
    async getSnapshot(userId: string): Promise<OfflineSnapshot | null> {
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
          const result = await idbRequest<OfflineSnapshot | undefined>(
            tx.objectStore(SNAPSHOT_STORE).get(userId),
          );
          db.close();
          if (result) return result;
        } catch {
          // Fall through to localStorage fallback
        }
      }
      return lsGetJson<OfflineSnapshot>(`${LS_SNAPSHOT_PREFIX}${userId}`);
    },

    async setSnapshot(snapshot: OfflineSnapshot): Promise<void> {
      const sanitized: OfflineSnapshot = {
        ...snapshot,
        user: sanitizeUserForOffline(snapshot.user),
      };
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
          await idbRequest(tx.objectStore(SNAPSHOT_STORE).put(sanitized));
          db.close();
        } catch {
          // Also persist in localStorage fallback below
        }
      }
      lsSetJson(`${LS_SNAPSHOT_PREFIX}${snapshot.userId}`, sanitized);
    },

    async deleteSnapshot(userId: string): Promise<void> {
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
          await idbRequest(tx.objectStore(SNAPSHOT_STORE).delete(userId));
          db.close();
        } catch {
          // Ignore
        }
      }
      lsRemove(`${LS_SNAPSHOT_PREFIX}${userId}`);
    },

    async getQueue(userId: string): Promise<OfflineQueueItem[]> {
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(QUEUE_STORE, 'readonly');
          const idx = tx.objectStore(QUEUE_STORE).index('by_user');
          const items = await idbRequest<OfflineQueueItem[]>(idx.getAll(userId));
          db.close();
          return (items || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        } catch {
          // Fall through to localStorage
        }
      }
      return getLsQueue(userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async putQueueItem(item: OfflineQueueItem): Promise<void> {
      const sanitizedItem = sanitizeValueForOffline(item) as OfflineQueueItem;
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(QUEUE_STORE, 'readwrite');
          await idbRequest(tx.objectStore(QUEUE_STORE).put(sanitizedItem));
          db.close();
        } catch {
          // Mirror in localStorage below
        }
      }
      const existing = getLsQueue(sanitizedItem.userId);
      const next = existing.filter((q) => q.id !== sanitizedItem.id);
      next.push(sanitizedItem);
      setLsQueue(sanitizedItem.userId, next);
    },

    async deleteQueueItem(id: string): Promise<void> {
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(QUEUE_STORE, 'readwrite');
          await idbRequest(tx.objectStore(QUEUE_STORE).delete(id));
          db.close();
        } catch {
          // Ignore
        }
      }
      if (typeof localStorage !== 'undefined') {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key || !key.startsWith(LS_QUEUE_PREFIX)) continue;
            const list = lsGetJson<OfflineQueueItem[]>(key);
            if (list && list.some((item) => item.id === id)) {
              const filtered = list.filter((item) => item.id !== id);
              if (filtered.length === 0) lsRemove(key);
              else lsSetJson(key, filtered);
            }
          }
        } catch {
          // Ignore
        }
      }
    },

    async clearUserQueue(userId: string): Promise<void> {
      if (hasIndexedDb()) {
        try {
          const db = await openOfflineDb();
          const tx = db.transaction(QUEUE_STORE, 'readwrite');
          const store = tx.objectStore(QUEUE_STORE);
          const idx = store.index('by_user');
          const keys = await idbRequest<IDBValidKey[]>(idx.getAllKeys(userId));
          await Promise.all((keys || []).map((k) => idbRequest(store.delete(k))));
          db.close();
        } catch {
          // Ignore
        }
      }
      lsRemove(`${LS_QUEUE_PREFIX}${userId}`);
    },
  };
}

export function createMemoryOfflineStorage(): OfflineStorageAdapter {
  const snapshots = new Map<string, OfflineSnapshot>();
  const queue = new Map<string, OfflineQueueItem>();

  return {
    async getSnapshot(userId: string) {
      const found = snapshots.get(userId);
      return found ? structuredClone(found) : null;
    },
    async setSnapshot(snapshot: OfflineSnapshot) {
      snapshots.set(
        snapshot.userId,
        structuredClone({
          ...snapshot,
          user: sanitizeUserForOffline(snapshot.user),
        }),
      );
    },
    async deleteSnapshot(userId: string) {
      snapshots.delete(userId);
    },
    async getQueue(userId: string) {
      return Array.from(queue.values())
        .filter((i) => i.userId === userId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((i) => structuredClone(i));
    },
    async putQueueItem(item: OfflineQueueItem) {
      queue.set(item.id, structuredClone(sanitizeValueForOffline(item) as OfflineQueueItem));
    },
    async deleteQueueItem(id: string) {
      queue.delete(id);
    },
    async clearUserQueue(userId: string) {
      for (const [id, item] of queue.entries()) {
        if (item.userId === userId) queue.delete(id);
      }
    },
  };
}

let activeStorageAdapter: OfflineStorageAdapter = createBrowserOfflineStorage();

export function setOfflineStorageAdapterForTesting(adapter: OfflineStorageAdapter): void {
  activeStorageAdapter = adapter;
  notifyOfflineStoreChange();
}

export function resetOfflineStorageAdapter(): void {
  activeStorageAdapter = createBrowserOfflineStorage();
  notifyOfflineStoreChange();
}

export async function saveOfflineSnapshot(snapshot: OfflineSnapshot): Promise<void> {
  await activeStorageAdapter.setSnapshot(snapshot);
  notifyOfflineStoreChange();
}

export async function updateOfflineUserInSnapshot(user: User): Promise<void> {
  const existing = await activeStorageAdapter.getSnapshot(user.id);
  const base: OfflineSnapshot = existing || {
    userId: user.id,
    savedAt: new Date().toISOString(),
    categorias: [],
    vehicles: [],
    manutencoes: [],
    lancamentos: [],
    workShifts: [],
    calculatorGoals: [],
    insurances: [],
  };
  base.user = sanitizeUserForOffline(user);
  base.savedAt = new Date().toISOString();
  await activeStorageAdapter.setSnapshot(base);
  notifyOfflineStoreChange();
}

export async function loadOfflineSnapshot(userId: string): Promise<OfflineSnapshot | null> {
  return activeStorageAdapter.getSnapshot(userId);
}

export async function loadOfflineQueue(userId: string): Promise<OfflineQueueItem[]> {
  return activeStorageAdapter.getQueue(userId);
}

export async function enqueueOfflineItem(params: {
  userId: string;
  kind: OfflineQueueKind;
  docIds: string[];
  targetDocId?: string;
  payloads: Record<string, unknown>[];
  ensureCategory?: OfflineEnsureCategory;
}): Promise<OfflineQueueItem> {
  const nowIso = new Date().toISOString();
  const item: OfflineQueueItem = {
    id: generateOfflineDocId('q'),
    userId: params.userId,
    kind: params.kind,
    status: 'pending',
    createdAt: nowIso,
    updatedAt: nowIso,
    attempts: 0,
    docIds: params.docIds,
    targetDocId: params.targetDocId,
    payloads: params.payloads,
    ensureCategory: params.ensureCategory,
  };
  await activeStorageAdapter.putQueueItem(item);
  notifyOfflineStoreChange();
  return item;
}

export async function upsertOfflineShiftUpdate(
  userId: string,
  shiftId: string,
  fields: Record<string, unknown>,
): Promise<OfflineQueueItem> {
  const queue = await activeStorageAdapter.getQueue(userId);
  const existingCreate = queue.find(
    (item) => item.kind === 'create_work_shift' && item.docIds.includes(shiftId),
  );

  if (existingCreate) {
    const idx = existingCreate.docIds.indexOf(shiftId);
    const updatedPayloads = [...existingCreate.payloads];
    updatedPayloads[idx] = {
      ...(updatedPayloads[idx] || {}),
      ...fields,
    };
    const updatedItem: OfflineQueueItem = {
      ...existingCreate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: updatedPayloads,
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  const existingUpdate = queue.find(
    (item) => item.kind === 'update_work_shift' && item.targetDocId === shiftId,
  );
  if (existingUpdate) {
    const updatedItem: OfflineQueueItem = {
      ...existingUpdate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: [{ ...(existingUpdate.payloads[0] || {}), ...fields }],
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  return enqueueOfflineItem({
    userId,
    kind: 'update_work_shift',
    docIds: [shiftId],
    targetDocId: shiftId,
    payloads: [fields],
  });
}

export async function upsertOfflineLancamentoUpdate(
  userId: string,
  lancamentoId: string,
  fields: Record<string, unknown>,
): Promise<OfflineQueueItem> {
  const queue = await activeStorageAdapter.getQueue(userId);
  const existingCreate = queue.find(
    (item) => item.kind === 'create_lancamento' && item.docIds.includes(lancamentoId),
  );

  if (existingCreate) {
    const idx = existingCreate.docIds.indexOf(lancamentoId);
    const updatedPayloads = [...existingCreate.payloads];
    updatedPayloads[idx] = {
      ...(updatedPayloads[idx] || {}),
      ...fields,
    };
    const updatedItem: OfflineQueueItem = {
      ...existingCreate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: updatedPayloads,
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  const existingUpdate = queue.find(
    (item) => item.kind === 'update_lancamento' && item.targetDocId === lancamentoId,
  );
  if (existingUpdate) {
    const updatedItem: OfflineQueueItem = {
      ...existingUpdate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: [{ ...(existingUpdate.payloads[0] || {}), ...fields }],
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  return enqueueOfflineItem({
    userId,
    kind: 'update_lancamento',
    docIds: [lancamentoId],
    targetDocId: lancamentoId,
    payloads: [fields],
  });
}

export async function upsertOfflineVehicleUpdate(
  userId: string,
  vehicleId: string,
  fields: Record<string, unknown>,
): Promise<OfflineQueueItem> {
  const queue = await activeStorageAdapter.getQueue(userId);
  const existingUpdate = queue.find(
    (item) => item.kind === 'update_vehicle' && item.targetDocId === vehicleId,
  );
  if (existingUpdate) {
    const updatedItem: OfflineQueueItem = {
      ...existingUpdate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: [{ ...(existingUpdate.payloads[0] || {}), ...fields }],
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  return enqueueOfflineItem({
    userId,
    kind: 'update_vehicle',
    docIds: [vehicleId],
    targetDocId: vehicleId,
    payloads: [fields],
  });
}

export async function upsertOfflineInsuranceUpdate(
  userId: string,
  insuranceId: string,
  fields: Record<string, unknown>,
): Promise<OfflineQueueItem> {
  const queue = await activeStorageAdapter.getQueue(userId);
  const existingCreate = queue.find(
    (item) => item.kind === 'create_insurance' && item.docIds.includes(insuranceId),
  );
  if (existingCreate) {
    const idx = existingCreate.docIds.indexOf(insuranceId);
    const updatedPayloads = [...existingCreate.payloads];
    updatedPayloads[idx] = {
      ...(updatedPayloads[idx] || {}),
      ...fields,
    };
    const updatedItem: OfflineQueueItem = {
      ...existingCreate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: updatedPayloads,
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  const existingUpdate = queue.find(
    (item) => item.kind === 'update_insurance' && item.targetDocId === insuranceId,
  );
  if (existingUpdate) {
    const updatedItem: OfflineQueueItem = {
      ...existingUpdate,
      status: 'pending',
      lastError: undefined,
      updatedAt: new Date().toISOString(),
      payloads: [{ ...(existingUpdate.payloads[0] || {}), ...fields }],
    };
    await activeStorageAdapter.putQueueItem(updatedItem);
    notifyOfflineStoreChange();
    return updatedItem;
  }

  return enqueueOfflineItem({
    userId,
    kind: 'update_insurance',
    docIds: [insuranceId],
    targetDocId: insuranceId,
    payloads: [fields],
  });
}

export async function enqueueOfflineInsuranceDelete(
  userId: string,
  insuranceId: string,
): Promise<void> {
  if (!insuranceId) return;

  const queue = await activeStorageAdapter.getQueue(userId);
  let prunedUnsyncedCreate = false;

  for (const qItem of queue) {
    if (qItem.kind === 'create_insurance' && qItem.docIds.includes(insuranceId)) {
      prunedUnsyncedCreate = true;
      await activeStorageAdapter.deleteQueueItem(qItem.id);
    } else if (
      qItem.kind === 'update_insurance' &&
      (qItem.targetDocId === insuranceId || qItem.docIds.includes(insuranceId))
    ) {
      await activeStorageAdapter.deleteQueueItem(qItem.id);
    }
  }

  if (prunedUnsyncedCreate) {
    notifyOfflineStoreChange();
    return;
  }

  await enqueueOfflineItem({
    userId,
    kind: 'delete_insurance',
    docIds: [insuranceId],
    targetDocId: insuranceId,
    payloads: [],
  });
}

export async function enqueueOfflineLancamentoDeletes(
  userId: string,
  lancamentoIds: string[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(lancamentoIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const queue = await activeStorageAdapter.getQueue(userId);
  const remainingIds: string[] = [];

  for (const id of uniqueIds) {
    // If the entry was only created offline and never synced, prune it from its create queue item
    let prunedFromCreate = false;
    for (const qItem of queue) {
      if (qItem.kind === 'create_lancamento' && qItem.docIds.includes(id)) {
        prunedFromCreate = true;
        const nextDocIds: string[] = [];
        const nextPayloads: Record<string, unknown>[] = [];
        qItem.docIds.forEach((docId, idx) => {
          if (docId !== id) {
            nextDocIds.push(docId);
            nextPayloads.push(qItem.payloads[idx]);
          }
        });
        if (nextDocIds.length === 0) {
          await activeStorageAdapter.deleteQueueItem(qItem.id);
        } else {
          await activeStorageAdapter.putQueueItem({
            ...qItem,
            docIds: nextDocIds,
            payloads: nextPayloads,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }
    if (!prunedFromCreate) {
      remainingIds.push(id);
    }
  }

  if (remainingIds.length > 0) {
    await enqueueOfflineItem({
      userId,
      kind: 'delete_lancamento',
      docIds: remainingIds,
      payloads: remainingIds.map(() => ({})),
    });
  } else {
    notifyOfflineStoreChange();
  }
}

export async function updateOfflineQueueItem(item: OfflineQueueItem): Promise<void> {
  await activeStorageAdapter.putQueueItem(item);
  notifyOfflineStoreChange();
}

export async function removeOfflineQueueItem(id: string): Promise<void> {
  await activeStorageAdapter.deleteQueueItem(id);
  notifyOfflineStoreChange();
}

export async function clearOfflineUserData(userId: string): Promise<void> {
  await Promise.all([
    activeStorageAdapter.deleteSnapshot(userId),
    activeStorageAdapter.clearUserQueue(userId),
  ]);
  notifyOfflineStoreChange();
}

export function mergeCategoriasWithQueue(
  baseCategorias: Categoria[],
  queue: OfflineQueueItem[],
): Categoria[] {
  const byId = new Map(baseCategorias.map((c) => [c.id, c]));
  for (const item of queue) {
    if (item.ensureCategory && !byId.has(item.ensureCategory.docId)) {
      byId.set(item.ensureCategory.docId, item.ensureCategory.displayCategoria);
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.nome.localeCompare(b.nome));
}

export function mergeVehiclesWithQueue(
  baseVehicles: Vehicle[],
  queue: OfflineQueueItem[],
): Vehicle[] {
  const byId = new Map(baseVehicles.map((v) => [v.id, { ...v }]));

  for (const item of queue) {
    if (item.kind !== 'update_vehicle') continue;
    const targetId = item.targetDocId || item.docIds[0];
    const payload = item.payloads[0];
    if (!targetId || !payload) continue;
    const existing = byId.get(targetId);
    if (!existing) continue;
    const mergedRaw: Record<string, unknown> = {
      ...existing,
      ...payload,
      createdAt: existing.created_at,
    };
    byId.set(targetId, docToVehicle(targetId, mergedRaw));
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function mergeLancamentosWithQueue(
  baseLancamentos: Lancamento[],
  queue: OfflineQueueItem[],
  categorias: Categoria[],
  vehicles: Vehicle[],
): Lancamento[] {
  const byId = new Map(baseLancamentos.map((l) => [l.id, { ...l }]));
  const catMap = new Map(categorias.map((c) => [c.id, c]));
  const vehMap = new Map(vehicles.map((v) => [v.id, v]));

  for (const item of queue) {
    if (item.kind === 'create_lancamento') {
      item.docIds.forEach((docId, idx) => {
        if (byId.has(docId)) return;
        const payload = item.payloads[idx];
        if (!payload) return;
        const parsed = docToLancamento(docId, {
          ...payload,
          createdAt: item.createdAt,
        });
        if (parsed.categoria_id) parsed.categorias = catMap.get(parsed.categoria_id);
        if (parsed.vehicle_id) parsed.vehicles = vehMap.get(parsed.vehicle_id);
        parsed.syncStatus = item.status;
        parsed.syncError = item.lastError;
        parsed.offlineQueueId = item.id;
        byId.set(docId, parsed);
      });
    } else if (item.kind === 'update_lancamento') {
      const targetId = item.targetDocId || item.docIds[0];
      const payload = item.payloads[0];
      if (!targetId || !payload) continue;
      const existing = byId.get(targetId);
      if (!existing) continue;
      const mergedRaw: Record<string, unknown> = {
        ...existing,
        ...payload,
        createdAt: existing.created_at,
      };
      const updated = docToLancamento(targetId, mergedRaw);
      updated.categorias = updated.categoria_id ? catMap.get(updated.categoria_id) : existing.categorias;
      updated.vehicles = updated.vehicle_id ? vehMap.get(updated.vehicle_id) : existing.vehicles;
      updated.syncStatus = item.status;
      updated.syncError = item.lastError;
      updated.offlineQueueId = item.id;
      byId.set(targetId, updated);
    } else if (item.kind === 'delete_lancamento') {
      for (const docId of item.docIds) {
        byId.delete(docId);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (b.data !== a.data) return b.data.localeCompare(a.data);
    return b.created_at.localeCompare(a.created_at);
  });
}

export function mergeWorkShiftsWithQueue(
  baseShifts: WorkShift[],
  queue: OfflineQueueItem[],
): WorkShift[] {
  const byId = new Map(baseShifts.map((s) => [s.id, { ...s }]));

  for (const item of queue) {
    if (item.kind === 'create_work_shift') {
      item.docIds.forEach((docId, idx) => {
        if (byId.has(docId)) return;
        const payload = item.payloads[idx];
        if (!payload) return;
        const parsed = docToWorkShift(docId, {
          ...payload,
          createdAt: item.createdAt,
        });
        parsed.syncStatus = item.status;
        parsed.syncError = item.lastError;
        parsed.offlineQueueId = item.id;
        byId.set(docId, parsed);
      });
    } else if (item.kind === 'update_work_shift') {
      const targetId = item.targetDocId || item.docIds[0];
      const payload = item.payloads[0];
      if (!targetId || !payload) continue;
      const existing = byId.get(targetId);
      if (existing) {
        const mergedRaw: Record<string, unknown> = {
          ...existing,
          ...payload,
          createdAt: existing.created_at,
        };
        const updated = docToWorkShift(targetId, mergedRaw);
        updated.syncStatus = item.status;
        updated.syncError = item.lastError;
        updated.offlineQueueId = item.id;
        byId.set(targetId, updated);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return (b.start_time || '').localeCompare(a.start_time || '');
  });
}

export function mergeManutencoesWithQueue(
  baseManutencoes: Manutencao[],
  queue: OfflineQueueItem[],
): Manutencao[] {
  const existingIds = new Set(baseManutencoes.map((m) => m.id));
  const merged = [...baseManutencoes];

  for (const item of queue) {
    if (item.kind !== 'create_manutencao') continue;
    item.docIds.forEach((docId, idx) => {
      if (existingIds.has(docId)) return;
      const payload = item.payloads[idx];
      if (!payload) return;
      const parsed = docToManutencao(docId, {
        ...payload,
        createdAt: item.createdAt,
      });
      parsed.syncStatus = item.status;
      parsed.syncError = item.lastError;
      parsed.offlineQueueId = item.id;
      merged.push(parsed);
      existingIds.add(docId);
    });
  }

  return merged.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function mergeInsurancesWithQueue(
  baseInsurances: VehicleInsurance[],
  queue: OfflineQueueItem[],
): VehicleInsurance[] {
  const byId = new Map(baseInsurances.map((ins) => [ins.id, { ...ins }]));

  for (const item of queue) {
    if (item.kind === 'create_insurance') {
      item.docIds.forEach((docId, idx) => {
        if (byId.has(docId)) return;
        const payload = item.payloads[idx];
        if (!payload) return;
        const parsed = docToInsurance(docId, {
          ...payload,
          createdAt: item.createdAt,
        });
        parsed.syncStatus = item.status;
        parsed.syncError = item.lastError;
        parsed.offlineQueueId = item.id;
        byId.set(docId, parsed);
      });
    } else if (item.kind === 'update_insurance') {
      const targetId = item.targetDocId || item.docIds[0];
      const payload = item.payloads[0];
      if (!targetId || !payload) continue;
      const existing = byId.get(targetId);
      if (!existing) continue;
      const mergedRaw: Record<string, unknown> = {
        ...existing,
        ...payload,
        createdAt: existing.created_at,
      };
      const updated = docToInsurance(targetId, mergedRaw);
      updated.syncStatus = item.status;
      updated.syncError = item.lastError;
      updated.offlineQueueId = item.id;
      byId.set(targetId, updated);
    } else if (item.kind === 'delete_insurance') {
      for (const docId of item.docIds) {
        byId.delete(docId);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}
