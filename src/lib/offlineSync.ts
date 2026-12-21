import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { auth, db, stripUndefined } from '@/lib/firebase';
import { attachReferralProgressToBatch } from '@/lib/firestoreHelpers';
import {
  clearOfflineUserData,
  formatOfflineSyncError,
  isNetworkOnline,
  loadOfflineQueue,
  OfflineQueueItem,
  OfflineQueueKind,
  removeOfflineQueueItem,
  updateOfflineQueueItem,
} from '@/lib/offlineStore';

export interface OfflineSyncFirestoreAdapter {
  docExists(collectionName: string, docId: string): Promise<boolean>;
  setDocCreate(collectionName: string, docId: string, payload: Record<string, unknown>): Promise<void>;
  setDocsBatchCreate(
    collectionName: string,
    entries: Array<{ docId: string; payload: Record<string, unknown> }>,
  ): Promise<void>;
  updateDocFields(
    collectionName: string,
    docId: string,
    payload: Record<string, unknown>,
  ): Promise<void>;
  deleteDocById?(collectionName: string, docId: string): Promise<void>;
}

const defaultFirestoreAdapter: OfflineSyncFirestoreAdapter = {
  async docExists(collectionName, docId) {
    const snap = await getDoc(doc(db, collectionName, docId));
    return snap.exists();
  },
  async setDocCreate(collectionName, docId, payload) {
    const clean = stripUndefined(payload);
    const nowTs = serverTimestamp();
    if (collectionName === 'lancamentos' && typeof clean.user_id === 'string' && clean.user_id) {
      const batch = writeBatch(db);
      batch.set(doc(db, collectionName, docId), {
        ...clean,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      await attachReferralProgressToBatch(batch, clean.user_id, docId);
      await batch.commit();
      return;
    }
    await setDoc(doc(db, collectionName, docId), {
      ...clean,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  },
  async setDocsBatchCreate(collectionName, entries) {
    const batch = writeBatch(db);
    const nowTs = serverTimestamp();
    entries.forEach(({ docId, payload }) => {
      const clean = stripUndefined(payload);
      batch.set(doc(db, collectionName, docId), {
        ...clean,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    });
    if (collectionName === 'lancamentos' && entries.length > 0) {
      const firstUserId = entries[0].payload.user_id;
      if (typeof firstUserId === 'string' && firstUserId) {
        await attachReferralProgressToBatch(batch, firstUserId, entries[0].docId);
      }
    }
    await batch.commit();
  },
  async updateDocFields(collectionName, docId, payload) {
    const clean = stripUndefined(payload);
    await updateDoc(doc(db, collectionName, docId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  },
  async deleteDocById(collectionName, docId) {
    await deleteDoc(doc(db, collectionName, docId));
  },
};

export interface OfflineSyncResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
  skippedOffline: boolean;
}

const inFlightSyncByUser = new Map<string, Promise<OfflineSyncResult>>();
const syncListeners = new Set<(userId: string, result: OfflineSyncResult) => void>();

export function subscribeOfflineSyncComplete(
  listener: (userId: string, result: OfflineSyncResult) => void,
): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

function getCollectionForKind(kind: OfflineQueueKind): string {
  switch (kind) {
    case 'create_lancamento':
    case 'update_lancamento':
    case 'delete_lancamento':
      return 'lancamentos';
    case 'create_work_shift':
    case 'update_work_shift':
      return 'work_shifts';
    case 'create_manutencao':
      return 'manutencoes';
    case 'update_vehicle':
      return 'vehicles';
    case 'create_insurance':
    case 'update_insurance':
    case 'delete_insurance':
      return 'insurances';
  }
}

export async function syncOfflineQueue(
  userId: string,
  options?: {
    includeFailed?: boolean;
    onlyItemId?: string;
    adapter?: OfflineSyncFirestoreAdapter;
    isOnlineFn?: () => boolean;
  },
): Promise<OfflineSyncResult> {
  if (!userId) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0, skippedOffline: false };
  }

  const checkOnline = options?.isOnlineFn ?? isNetworkOnline;
  if (!checkOnline()) {
    const current = await loadOfflineQueue(userId);
    return {
      syncedCount: 0,
      failedCount: current.filter((i) => i.status === 'failed').length,
      remainingCount: current.length,
      skippedOffline: true,
    };
  }

  const existingPromise = inFlightSyncByUser.get(userId);
  if (existingPromise) {
    return existingPromise;
  }

  const adapter = options?.adapter ?? defaultFirestoreAdapter;
  const includeFailed = options?.includeFailed ?? true;
  const onlyItemId = options?.onlyItemId;

  const run = async (): Promise<OfflineSyncResult> => {
    const queue = await loadOfflineQueue(userId);
    const targets = queue.filter((item) => {
      if (onlyItemId && item.id !== onlyItemId) return false;
      if (!includeFailed && item.status === 'failed') return false;
      return true;
    });

    if (targets.length === 0) {
      return {
        syncedCount: 0,
        failedCount: queue.filter((i) => i.status === 'failed').length,
        remainingCount: queue.length,
        skippedOffline: false,
      };
    }

    let syncedCount = 0;

    for (const item of targets) {
      if (!checkOnline()) {
        const current = await loadOfflineQueue(userId);
        return {
          syncedCount,
          failedCount: current.filter((i) => i.status === 'failed').length,
          remainingCount: current.length,
          skippedOffline: true,
        };
      }

      try {
        await processSingleQueueItem(item, adapter);
        await removeOfflineQueueItem(item.id);
        syncedCount += 1;
      } catch (err) {
        const message = formatOfflineSyncError(err);
        const failedItem: OfflineQueueItem = {
          ...item,
          status: 'failed',
          attempts: (item.attempts || 0) + 1,
          lastError: message,
          updatedAt: new Date().toISOString(),
        };
        await updateOfflineQueueItem(failedItem);
      }
    }

    const afterQueue = await loadOfflineQueue(userId);
    const result: OfflineSyncResult = {
      syncedCount,
      failedCount: afterQueue.filter((i) => i.status === 'failed').length,
      remainingCount: afterQueue.length,
      skippedOffline: false,
    };

    if (syncedCount > 0) {
      syncListeners.forEach((listener) => {
        try {
          listener(userId, result);
        } catch {
          // Non-blocking
        }
      });
    }

    return result;
  };

  const promise = run().finally(() => {
    if (inFlightSyncByUser.get(userId) === promise) {
      inFlightSyncByUser.delete(userId);
    }
  });

  inFlightSyncByUser.set(userId, promise);
  return promise;
}

async function processSingleQueueItem(
  item: OfflineQueueItem,
  adapter: OfflineSyncFirestoreAdapter,
): Promise<void> {
  // Ensure dependent category exists BEFORE creating lancamentos (required by Firestore rules get())
  if (item.ensureCategory) {
    const catExists = await adapter.docExists('categorias', item.ensureCategory.docId);
    if (!catExists) {
      await adapter.setDocCreate('categorias', item.ensureCategory.docId, item.ensureCategory.payload);
    }
  }

  const col = getCollectionForKind(item.kind);

  if (item.kind === 'delete_lancamento' || item.kind === 'delete_insurance') {
    for (const docId of item.docIds) {
      if (!docId) continue;
      const exists = await adapter.docExists(col, docId);
      if (exists && adapter.deleteDocById) {
        await adapter.deleteDocById(col, docId);
      }
    }
    return;
  }

  if (
    item.kind === 'update_work_shift' ||
    item.kind === 'update_lancamento' ||
    item.kind === 'update_vehicle' ||
    item.kind === 'update_insurance'
  ) {
    const targetId = item.targetDocId || item.docIds[0];
    if (!targetId) return;
    const payload = item.payloads[0];
    if (!payload) return;
    await adapter.updateDocFields(col, targetId, payload);
    return;
  }

  const entriesToWrite: Array<{ docId: string; payload: Record<string, unknown> }> = [];
  for (let i = 0; i < item.docIds.length; i++) {
    const docId = item.docIds[i];
    const payload = item.payloads[i];
    if (!docId || !payload) continue;

    // Idempotent check prevents duplicating records on reconnect or retry
    const alreadyExists = await adapter.docExists(col, docId);
    if (!alreadyExists) {
      entriesToWrite.push({ docId, payload });
    }
  }

  if (entriesToWrite.length === 1) {
    await adapter.setDocCreate(col, entriesToWrite[0].docId, entriesToWrite[0].payload);
  } else if (entriesToWrite.length > 1) {
    await adapter.setDocsBatchCreate(col, entriesToWrite);
  }
}

export async function performSafeSignOut(userId?: string): Promise<void> {
  const targetUserId = userId || auth.currentUser?.uid;
  if (targetUserId) {
    try {
      await clearOfflineUserData(targetUserId);
    } catch {
      // Do not block logout if local cleanup encounters an error
    }
  }
  await signOut(auth);
}
