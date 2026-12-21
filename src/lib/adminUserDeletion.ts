import {
  collection,
  doc,
  DocumentData,
  DocumentReference,
  Firestore,
  getDoc,
  getDocs,
  limit,
  query,
  Query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ADMIN_BOOTSTRAP_EMAIL } from '@/lib/firestoreHelpers';
import { isBootstrapAdminEmail } from '@/lib/adminUsers';

export const USER_DELETE_BATCH_LIMIT = 400;

export function isValidFirestoreDocId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

export function chunkItems<T>(items: readonly T[], size: number = USER_DELETE_BATCH_LIMIT): T[][] {
  if (size <= 0) return [Array.from(items)];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export interface DeleteUserParams {
  db: Firestore;
  actorId: string;
  userId: string;
  targetEmail?: string | null;
  targetReferralCode?: string | null;
  bootstrapEmail?: string;
}

export interface DeleteUserResult {
  deletedChildDocs: number;
  deletedProfile: boolean;
  deletedAdminDoc: boolean;
  deletedReferralCodes: string[];
}

export interface FirestoreDeletionAdapter {
  docRef: (db: Firestore, path: string, ...pathSegments: string[]) => DocumentReference<DocumentData>;
  collectionQueryByUserId: (db: Firestore, collectionName: string, fieldName: string, userId: string, batchLimit: number) => Query<DocumentData>;
  ticketMessagesQuery: (db: Firestore, ticketId: string, batchLimit: number) => Query<DocumentData>;
  getDoc: typeof getDoc;
  getDocs: typeof getDocs;
  writeBatch: typeof writeBatch;
}

const defaultAdapter: FirestoreDeletionAdapter = {
  docRef: (db, path, ...segments) => doc(db, path, ...segments),
  collectionQueryByUserId: (db, collectionName, fieldName, userId, batchLimit) =>
    query(collection(db, collectionName), where(fieldName, '==', userId), limit(batchLimit)),
  ticketMessagesQuery: (db, ticketId, batchLimit) =>
    query(collection(db, 'support_tickets', ticketId, 'messages'), limit(batchLimit)),
  getDoc,
  getDocs,
  writeBatch,
};

async function commitDeletesInChunks(
  db: Firestore,
  refs: DocumentReference<DocumentData>[],
  adapter: FirestoreDeletionAdapter,
): Promise<number> {
  if (refs.length === 0) return 0;
  const seen = new Set<string>();
  const uniqueRefs: DocumentReference<DocumentData>[] = [];
  for (const ref of refs) {
    const key = ref.path || ref.id;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueRefs.push(ref);
    }
  }

  let deleted = 0;
  for (const chunk of chunkItems(uniqueRefs, USER_DELETE_BATCH_LIMIT)) {
    const batch = adapter.writeBatch(db);
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

async function deleteByQueryInBatches(
  db: Firestore,
  buildQuery: () => Query<DocumentData>,
  adapter: FirestoreDeletionAdapter,
): Promise<number> {
  let totalDeleted = 0;
  for (let page = 0; page < 50; page++) {
    const snap = await adapter.getDocs(buildQuery());
    if (snap.empty) break;

    const refs = snap.docs
      .filter((d) => isValidFirestoreDocId(d.id))
      .map((d) => d.ref);
    totalDeleted += await commitDeletesInChunks(db, refs, adapter);

    if (snap.docs.length < USER_DELETE_BATCH_LIMIT) {
      break;
    }
  }
  return totalDeleted;
}

const USER_OWNED_COLLECTIONS = [
  'lancamentos',
  'work_shifts',
  'manutencoes',
  'insurances',
  'calculator_goals',
  'vehicles',
  'categorias',
  'payment_receipts',
] as const;

export async function deleteUserAndData(
  params: DeleteUserParams,
  adapter: FirestoreDeletionAdapter = defaultAdapter,
): Promise<DeleteUserResult> {
  const {
    db,
    actorId,
    userId,
    targetEmail,
    targetReferralCode,
    bootstrapEmail = ADMIN_BOOTSTRAP_EMAIL,
  } = params;

  if (!isValidFirestoreDocId(userId)) {
    throw new Error('ID do usuário inválido para exclusão.');
  }

  if (userId === actorId) {
    throw new Error('Você não pode excluir sua própria conta de administrador.');
  }

  if (isBootstrapAdminEmail(targetEmail, bootstrapEmail)) {
    throw new Error('Administrador principal protegido não pode ser excluído.');
  }

  const profileRef = adapter.docRef(db, 'profiles', userId);
  const adminRef = adapter.docRef(db, 'admins', userId);
  const [profileSnap, adminSnap] = await Promise.all([
    adapter.getDoc(profileRef),
    adapter.getDoc(adminRef),
  ]);

  const profileData = profileSnap.exists() ? (profileSnap.data() as Record<string, unknown>) : null;
  const profileEmail = typeof profileData?.email === 'string' ? profileData.email : targetEmail;
  if (isBootstrapAdminEmail(profileEmail, bootstrapEmail)) {
    throw new Error('Administrador principal protegido não pode ser excluído.');
  }

  let deletedChildDocs = 0;

  // 1. Delete support ticket subcollection messages before deleting support_tickets docs
  for (let page = 0; page < 50; page++) {
    const ticketsSnap = await adapter.getDocs(
      adapter.collectionQueryByUserId(db, 'support_tickets', 'user_id', userId, USER_DELETE_BATCH_LIMIT),
    );
    if (ticketsSnap.empty) break;

    for (const ticketDoc of ticketsSnap.docs) {
      if (!isValidFirestoreDocId(ticketDoc.id)) continue;
      deletedChildDocs += await deleteByQueryInBatches(
        db,
        () => adapter.ticketMessagesQuery(db, ticketDoc.id, USER_DELETE_BATCH_LIMIT),
        adapter,
      );
    }

    const ticketRefs = ticketsSnap.docs
      .filter((d) => isValidFirestoreDocId(d.id))
      .map((d) => d.ref);
    deletedChildDocs += await commitDeletesInChunks(db, ticketRefs, adapter);

    if (ticketsSnap.docs.length < USER_DELETE_BATCH_LIMIT) {
      break;
    }
  }

  // 2. Delete all user-owned root collections
  for (const colName of USER_OWNED_COLLECTIONS) {
    deletedChildDocs += await deleteByQueryInBatches(
      db,
      () => adapter.collectionQueryByUserId(db, colName, 'user_id', userId, USER_DELETE_BATCH_LIMIT),
      adapter,
    );
  }

  // 3. Delete referral records linked to this user (either as referred or referrer)
  const ownReferralRef = adapter.docRef(db, 'referrals', userId);
  const ownReferralSnap = await adapter.getDoc(ownReferralRef);
  if (ownReferralSnap.exists()) {
    deletedChildDocs += await commitDeletesInChunks(db, [ownReferralRef], adapter);
  }
  deletedChildDocs += await deleteByQueryInBatches(
    db,
    () => adapter.collectionQueryByUserId(db, 'referrals', 'referrer_id', userId, USER_DELETE_BATCH_LIMIT),
    adapter,
  );
  deletedChildDocs += await deleteByQueryInBatches(
    db,
    () => adapter.collectionQueryByUserId(db, 'referrals', 'referred_id', userId, USER_DELETE_BATCH_LIMIT),
    adapter,
  );

  // 4. Collect valid referral codes to remove
  const candidateCodes = new Set<string>();
  const profileCode = typeof profileData?.referral_code === 'string' ? profileData.referral_code.trim() : '';
  const paramCode = typeof targetReferralCode === 'string' ? targetReferralCode.trim() : '';
  if (isValidFirestoreDocId(profileCode)) candidateCodes.add(profileCode);
  if (isValidFirestoreDocId(paramCode)) candidateCodes.add(paramCode);
  const deletedReferralCodes = Array.from(candidateCodes);

  // 5. Atomically delete admin marker, referral codes, and user profile together
  // (rules for admins/{userId} delete require !existsAfter(profiles/{userId}))
  const coreBatch = adapter.writeBatch(db);
  let hasCoreDeletes = false;

  const deletedAdminDoc = adminSnap.exists();
  if (deletedAdminDoc) {
    coreBatch.delete(adminRef);
    hasCoreDeletes = true;
  }

  for (const code of deletedReferralCodes) {
    coreBatch.delete(adapter.docRef(db, 'referral_codes', code));
    hasCoreDeletes = true;
  }

  const deletedProfile = profileSnap.exists();
  if (deletedProfile) {
    coreBatch.delete(profileRef);
    hasCoreDeletes = true;
  }

  if (hasCoreDeletes) {
    await coreBatch.commit();
  }

  return {
    deletedChildDocs,
    deletedProfile,
    deletedAdminDoc,
    deletedReferralCodes,
  };
}
