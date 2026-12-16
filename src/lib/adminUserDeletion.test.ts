import { describe, expect, it } from 'vitest';
import { DocumentReference, Firestore } from 'firebase/firestore';
import {
  chunkItems,
  deleteUserAndData,
  FirestoreDeletionAdapter,
  isValidFirestoreDocId,
  USER_DELETE_BATCH_LIMIT,
} from './adminUserDeletion';

type FakeStore = Map<string, Record<string, unknown>>;

function makeFakeDocRef(path: string, id: string): DocumentReference {
  return { path, id } as unknown as DocumentReference;
}

function createFakeAdapter(store: FakeStore) {
  const deletedOrder: string[] = [];
  const committedBatches: string[][] = [];

  const adapter: FirestoreDeletionAdapter = {
    docRef: (_db, path, ...segments) => {
      const fullPath = [path, ...segments].join('/');
      const id = segments[segments.length - 1] ?? path;
      return makeFakeDocRef(fullPath, id);
    },
    collectionQueryByUserId: (_db, collectionName, fieldName, userId, batchLimit) =>
      ({ collectionName, fieldName, userId, batchLimit } as any),
    ticketMessagesQuery: (_db, ticketId, batchLimit) =>
      ({ collectionName: `support_tickets/${ticketId}/messages`, fieldName: null, userId: null, batchLimit } as any),
    getDoc: (async (ref: any) => {
      const data = store.get(ref.path);
      return {
        exists: () => data !== undefined,
        data: () => data,
        id: ref.id,
        ref,
      };
    }) as any,
    getDocs: (async (q: any) => {
      const prefix = `${q.collectionName}/`;
      const matches: Array<{ id: string; ref: DocumentReference; data: () => Record<string, unknown> }> = [];
      for (const [docPath, data] of store.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue;
        if (q.fieldName && data[q.fieldName] !== q.userId) continue;
        matches.push({
          id: remainder,
          ref: makeFakeDocRef(docPath, remainder),
          data: () => data,
        });
        if (matches.length >= q.batchLimit) break;
      }
      return {
        empty: matches.length === 0,
        size: matches.length,
        docs: matches,
      };
    }) as any,
    writeBatch: (() => {
      const pendingDeletes: string[] = [];
      return {
        delete(ref: any) {
          pendingDeletes.push(ref.path);
        },
        async commit() {
          for (const path of pendingDeletes) {
            store.delete(path);
            deletedOrder.push(path);
          }
          committedBatches.push([...pendingDeletes]);
        },
      };
    }) as any,
  };

  return { adapter, deletedOrder, committedBatches };
}

describe('adminUserDeletion', () => {
  it('validates Firestore document IDs and chunks arrays safely', () => {
    expect(isValidFirestoreDocId('user_123-abc')).toBe(true);
    expect(isValidFirestoreDocId('')).toBe(false);
    expect(isValidFirestoreDocId('bad code!')).toBe(false);
    expect(isValidFirestoreDocId('a/b')).toBe(false);
    expect(isValidFirestoreDocId('a'.repeat(129))).toBe(false);

    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('rejects self-deletion, invalid user IDs, and protected bootstrap admin accounts', async () => {
    const db = {} as Firestore;
    const store: FakeStore = new Map([
      ['profiles/boot_uid', { email: 'leoladislau181@gmail.com', referral_code: 'BOOT1234' }],
    ]);
    const { adapter } = createFakeAdapter(store);

    await expect(
      deleteUserAndData({ db, actorId: 'admin_1', userId: 'bad/id' }, adapter),
    ).rejects.toThrow(/ID do usuário inválido/i);

    await expect(
      deleteUserAndData({ db, actorId: 'admin_1', userId: 'admin_1' }, adapter),
    ).rejects.toThrow(/própria conta/i);

    await expect(
      deleteUserAndData(
        { db, actorId: 'admin_1', userId: 'u_other', targetEmail: 'LeoLadislau181@gmail.com' },
        adapter,
      ),
    ).rejects.toThrow(/Administrador principal protegido/i);

    await expect(
      deleteUserAndData({ db, actorId: 'admin_1', userId: 'boot_uid' }, adapter),
    ).rejects.toThrow(/Administrador principal protegido/i);
  });

  it('deletes all user-owned collections, ticket messages before tickets, admins doc, and valid referral codes atomically with profile', async () => {
    const db = {} as Firestore;
    const store: FakeStore = new Map([
      ['profiles/u_target', { email: 'driver@example.com', referral_code: 'DRV12345' }],
      ['admins/u_target', { user_id: 'u_target', email: 'driver@example.com' }],
      ['referral_codes/DRV12345', { code: 'DRV12345', user_id: 'u_target' }],
      ['referrals/u_target', { referrer_id: 'other_ref', referred_id: 'u_target' }],
      ['referrals/u_referred_by_target', { referrer_id: 'u_target', referred_id: 'u_referred_by_target' }],
      ['lancamentos/l_1', { user_id: 'u_target', valor: 100 }],
      ['lancamentos/l_other', { user_id: 'someone_else', valor: 50 }],
      ['work_shifts/ws_1', { user_id: 'u_target' }],
      ['manutencoes/m_1', { user_id: 'u_target' }],
      ['calculator_goals/g_1', { user_id: 'u_target' }],
      ['vehicles/v_1', { user_id: 'u_target' }],
      ['categorias/c_1', { user_id: 'u_target' }],
      ['payment_receipts/pr_1', { user_id: 'u_target' }],
      ['support_tickets/t_1', { user_id: 'u_target' }],
      ['support_tickets/t_1/messages/msg_1', { ticket_id: 't_1', user_id: 'u_target' }],
    ]);

    const { adapter, deletedOrder, committedBatches } = createFakeAdapter(store);

    const result = await deleteUserAndData(
      {
        db,
        actorId: 'admin_1',
        userId: 'u_target',
        targetEmail: 'driver@example.com',
        targetReferralCode: 'INVALID CODE WITH SPACES',
      },
      adapter,
    );

    expect(result).toEqual({
      deletedChildDocs: 11,
      deletedProfile: true,
      deletedAdminDoc: true,
      deletedReferralCodes: ['DRV12345'],
    });

    // Ticket messages deleted strictly before support ticket doc
    expect(deletedOrder.indexOf('support_tickets/t_1/messages/msg_1')).toBeLessThan(
      deletedOrder.indexOf('support_tickets/t_1'),
    );

    // Core docs (admins, referral_codes, profiles) committed together in the final atomic batch
    const finalBatch = committedBatches[committedBatches.length - 1];
    expect(finalBatch).toEqual([
      'admins/u_target',
      'referral_codes/DRV12345',
      'profiles/u_target',
    ]);

    // Unrelated user's records remain untouched
    expect(store.has('lancamentos/l_other')).toBe(true);
    expect(store.size).toBe(1);
  });

  it('paginates deletions cleanly when a user has more than USER_DELETE_BATCH_LIMIT documents', async () => {
    const db = {} as Firestore;
    const total = USER_DELETE_BATCH_LIMIT + 35;
    const store: FakeStore = new Map([
      ['profiles/heavy_user', { email: 'heavy@example.com', referral_code: 'HEAVY999' }],
      ['referral_codes/HEAVY999', { code: 'HEAVY999', user_id: 'heavy_user' }],
    ]);
    for (let i = 0; i < total; i++) {
      store.set(`lancamentos/l_${i}`, { user_id: 'heavy_user', valor: i });
    }

    const { adapter } = createFakeAdapter(store);
    const result = await deleteUserAndData(
      { db, actorId: 'admin_1', userId: 'heavy_user' },
      adapter,
    );

    expect(result.deletedChildDocs).toBe(total);
    expect(result.deletedProfile).toBe(true);
    expect(store.size).toBe(0);
  });
});
