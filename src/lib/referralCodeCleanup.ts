import {
  collection,
  doc,
  documentId,
  Firestore,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
} from 'firebase/firestore';

export interface ReferralCodeCleanupResult {
  scanned: number;
  cleaned: number;
  alreadyClean: number;
  skipped: number;
}

export const REFERRAL_CLEANUP_AUDIT_LABEL = 'Verificação referral_codes';
export const REFERRAL_CLEANUP_AUDIT_ERROR_LABEL = 'Verificação referral_codes (erro)';

export function formatReferralCleanupSuccessMessage(
  result: ReferralCodeCleanupResult,
): string {
  if (result.skipped > 0) {
    return `Verificação de referral_codes concluída: ${result.scanned} examinado(s), ${result.cleaned} limpo(s), ${result.alreadyClean} já limpo(s) e ${result.skipped} ignorado(s) (ID fora do padrão).`;
  }
  return `Verificação de referral_codes concluída: ${result.scanned} examinado(s), ${result.cleaned} limpo(s) e ${result.alreadyClean} já limpo(s).`;
}

export function formatReferralCleanupErrorMessage(error: unknown): string {
  const errObj =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : '';
  const rawMessage =
    typeof errObj?.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : 'falha inesperada ao verificar os documentos.';

  if (code === 'permission-denied') {
    return `Erro na verificação/limpeza de referral_codes (permission-denied): permissão negada pelo Firestore. Confira se as regras atualizadas foram publicadas, se esta conta é administradora e se nenhum documento legado tem o campo code divergente do ID. Detalhe: ${rawMessage}`;
  }

  return code
    ? `Erro na verificação/limpeza de referral_codes (${code}): ${rawMessage}`
    : `Erro na verificação/limpeza de referral_codes: ${rawMessage}`;
}

export interface ReferralCodeDocLike {
  id: string;
  data: () => Record<string, unknown>;
}

export interface ReferralCodeBatchLike {
  set: (ref: unknown, data: Record<string, unknown>) => void;
  commit: () => Promise<void>;
}

export interface ReferralCodeCleanupAdapter {
  fetchPage: (
    db: Firestore,
    pageSize: number,
    cursor?: ReferralCodeDocLike,
  ) => Promise<ReferralCodeDocLike[]>;
  docRef: (db: Firestore, docId: string) => unknown;
  createBatch: (db: Firestore) => ReferralCodeBatchLike;
  serverTime: () => unknown;
}

const CLEANUP_PAGE_SIZE = 200;
const CLEANUP_BATCH_LIMIT = 400;
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{4,16}$/;

export function isTimestampLike(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { toDate?: unknown; seconds?: unknown };
  return typeof candidate.toDate === 'function' || typeof candidate.seconds === 'number';
}

export function needsReferralCodeCleanup(
  docId: string,
  data: Record<string, unknown>,
): boolean {
  const keys = Object.keys(data);
  if (keys.length !== 2) return true;
  if (!keys.includes('code') || !keys.includes('createdAt')) return true;
  if (data.code !== docId) return true;
  if (!isTimestampLike(data.createdAt)) return true;
  return false;
}

export function buildCleanedReferralCodePayload(
  docId: string,
  data: Record<string, unknown>,
  serverTime: () => unknown,
): Record<string, unknown> {
  return {
    code: docId,
    createdAt: isTimestampLike(data.createdAt) ? data.createdAt : serverTime(),
  };
}

const defaultAdapter: ReferralCodeCleanupAdapter = {
  fetchPage: async (db, pageSize, cursor) => {
    const base = cursor
      ? query(
          collection(db, 'referral_codes'),
          orderBy(documentId()),
          startAfter(cursor),
          limit(pageSize),
        )
      : query(collection(db, 'referral_codes'), orderBy(documentId()), limit(pageSize));
    const snap = await getDocs(base);
    return snap.docs as unknown as ReferralCodeDocLike[];
  },
  docRef: (db, docId) => doc(db, 'referral_codes', docId),
  createBatch: (db) => writeBatch(db) as unknown as ReferralCodeBatchLike,
  serverTime: () => serverTimestamp(),
};

/**
 * Removes legacy fields (such as user_id) from existing referral_codes documents
 * without changing any document ID (referral code) or original creation timestamp.
 * Safe and idempotent to run whenever an admin opens the Admin panel.
 */
export async function cleanupLegacyReferralCodes(
  db: Firestore,
  adapter: ReferralCodeCleanupAdapter = defaultAdapter,
): Promise<ReferralCodeCleanupResult> {
  let scanned = 0;
  let cleaned = 0;
  let alreadyClean = 0;
  let skipped = 0;
  let cursor: ReferralCodeDocLike | undefined;

  const toClean: Array<{ id: string; payload: Record<string, unknown> }> = [];

  while (true) {
    const docs = await adapter.fetchPage(db, CLEANUP_PAGE_SIZE, cursor);
    if (docs.length === 0) break;

    for (const d of docs) {
      scanned += 1;
      const data = d.data() || {};
      if (!VALID_DOC_ID_RE.test(d.id)) {
        skipped += 1;
        continue;
      }
      if (needsReferralCodeCleanup(d.id, data)) {
        toClean.push({
          id: d.id,
          payload: buildCleanedReferralCodePayload(d.id, data, adapter.serverTime),
        });
      } else {
        alreadyClean += 1;
      }
    }

    if (docs.length < CLEANUP_PAGE_SIZE) break;
    cursor = docs[docs.length - 1];
  }

  for (let i = 0; i < toClean.length; i += CLEANUP_BATCH_LIMIT) {
    const chunk = toClean.slice(i, i + CLEANUP_BATCH_LIMIT);
    const batch = adapter.createBatch(db);
    for (const item of chunk) {
      batch.set(adapter.docRef(db, item.id), item.payload);
    }
    await batch.commit();
    cleaned += chunk.length;
  }

  return { scanned, cleaned, alreadyClean, skipped };
}
