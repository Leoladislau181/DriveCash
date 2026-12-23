import {
  collection,
  documentId,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  startAfter,
  where,
} from 'firebase/firestore';
import { addMonths, endOfMonth, format, startOfMonth, subMonths } from 'date-fns';
import { db } from '@/lib/firebase';

export const RECENT_MONTHS_WINDOW = 18;
export const LANCAMENTOS_PAGE_SIZE = 1000;
export const LANCAMENTOS_MAX_PAGES = 10;
export const VEHICLE_HISTORY_PLANNED_SOURCES = [
  'vehicle_financing',
  'vehicle_insurance',
  'vehicle_rental',
] as const;

export type LancamentosLoadMode = 'window_18m' | 'full_fallback' | 'full_loaded';

export interface LancamentosDocLike {
  id: string;
  data: () => Record<string, unknown>;
}

export interface LancamentosWindowMeta {
  cutoffDate: string;
  mode: LancamentosLoadMode;
  loadedMonths: string[];
  loadingRange: boolean;
  hitMaxPages: boolean;
  totalCountOnServer: number | null;
  loadedCount: number;
  vehicleHistoryCount: number;
  usedFallback: boolean;
  rangeError: string | null;
}

export interface FetchAllLancamentosResult {
  docs: LancamentosDocLike[];
  pagesFetched: number;
  hitMaxPages: boolean;
  usedFallback: boolean;
}

export interface FetchWindowedLancamentosResult {
  docs: LancamentosDocLike[];
  cutoffDate: string;
  mode: LancamentosLoadMode;
  pagesFetched: number;
  hitMaxPages: boolean;
  usedFallback: boolean;
  totalCountOnServer: number | null;
  vehicleHistoryCount: number;
}

export interface FetchRangeLancamentosResult {
  docs: LancamentosDocLike[];
  pagesFetched: number;
  hitMaxPages: boolean;
  usedFallback: boolean;
}

export function createInitialLancamentosMeta(referenceDate: Date = new Date()): LancamentosWindowMeta {
  return {
    cutoffDate: getRecentWindowCutoffDate(referenceDate),
    mode: 'window_18m',
    loadedMonths: [],
    loadingRange: false,
    hitMaxPages: false,
    totalCountOnServer: null,
    loadedCount: 0,
    vehicleHistoryCount: 0,
    usedFallback: false,
    rangeError: null,
  };
}

/**
 * Returns YYYY-MM-01 covering the last `months` calendar months (including the current month).
 * Example: in December 2026 with months=18 -> '2025-07-01'.
 */
export function getRecentWindowCutoffDate(
  referenceDate: Date = new Date(),
  months: number = RECENT_MONTHS_WINDOW,
): string {
  const safeMonths = Math.max(1, Math.trunc(months));
  const start = startOfMonth(subMonths(referenceDate, safeMonths - 1));
  return format(start, 'yyyy-MM-dd');
}

export function isDateBeforeCutoff(dateStr: string | undefined | null, cutoffDate: string): boolean {
  if (!dateStr) return false;
  return dateStr.slice(0, 10) < cutoffDate.slice(0, 10);
}

export function getMonthDateBounds(dateOrKey: Date | string): {
  monthKey: string;
  startDate: string;
  endDate: string;
} {
  let anchor: Date;
  if (typeof dateOrKey === 'string') {
    const match = /^(\d{4})-(\d{2})/.exec(dateOrKey.trim());
    if (match) {
      anchor = new Date(Number(match[1]), Number(match[2]) - 1, 1, 12, 0, 0, 0);
    } else {
      anchor = new Date();
    }
  } else {
    anchor = dateOrKey;
  }
  return {
    monthKey: format(anchor, 'yyyy-MM'),
    startDate: format(startOfMonth(anchor), 'yyyy-MM-dd'),
    endDate: format(endOfMonth(anchor), 'yyyy-MM-dd'),
  };
}

export function getMonthsInRange(startDate: string, endDate: string, maxMonths = 60): string[] {
  const startMatch = /^(\d{4})-(\d{2})/.exec(startDate);
  const endMatch = /^(\d{4})-(\d{2})/.exec(endDate);
  if (!startMatch || !endMatch) return [];

  let cursor = new Date(Number(startMatch[1]), Number(startMatch[2]) - 1, 1, 12, 0, 0, 0);
  const end = new Date(Number(endMatch[1]), Number(endMatch[2]) - 1, 1, 12, 0, 0, 0);
  if (cursor.getTime() > end.getTime()) return [];

  const result: string[] = [];
  while (cursor.getTime() <= end.getTime() && result.length < maxMonths) {
    result.push(format(cursor, 'yyyy-MM'));
    cursor = addMonths(cursor, 1);
  }
  return result;
}

export function getMissingMonthsForRange(
  startDate: string,
  endDate: string,
  meta: Pick<LancamentosWindowMeta, 'cutoffDate' | 'mode' | 'loadedMonths'>,
): string[] {
  if (meta.mode === 'full_loaded' || meta.mode === 'full_fallback') return [];
  const cutoffMonth = meta.cutoffDate.slice(0, 7);
  const loaded = new Set(meta.loadedMonths);
  return getMonthsInRange(startDate, endDate).filter((m) => m < cutoffMonth && !loaded.has(m));
}

export function isMissingIndexError(err: unknown): boolean {
  const code =
    typeof (err as { code?: unknown } | null)?.code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return code === 'failed-precondition' || msg.includes('requires an index');
}

export function mergeLancamentoDocs(docGroups: LancamentosDocLike[][]): LancamentosDocLike[] {
  const byId = new Map<string, LancamentosDocLike>();
  for (const group of docGroups) {
    for (const d of group) {
      byId.set(d.id, d);
    }
  }
  return Array.from(byId.values());
}

export async function paginateDocs(
  fetchPage: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: LancamentosDocLike[] }>,
  pageSize: number = LANCAMENTOS_PAGE_SIZE,
  maxPages: number = LANCAMENTOS_MAX_PAGES,
): Promise<{ docs: LancamentosDocLike[]; pagesFetched: number; hitMaxPages: boolean }> {
  const byId = new Map<string, LancamentosDocLike>();
  let cursor: QueryDocumentSnapshot | null = null;
  let pagesFetched = 0;
  let hitMaxPages = false;

  while (pagesFetched < maxPages) {
    const snap = await fetchPage(cursor, pageSize);
    pagesFetched += 1;
    for (const d of snap.docs) {
      byId.set(d.id, d);
    }
    if (snap.docs.length < pageSize) {
      break;
    }
    if (pagesFetched >= maxPages) {
      hitMaxPages = true;
      break;
    }
    cursor = snap.docs[snap.docs.length - 1] as QueryDocumentSnapshot;
  }

  return {
    docs: Array.from(byId.values()),
    pagesFetched,
    hitMaxPages,
  };
}

export async function fetchAllUserLancamentos(
  userId: string,
  fetchPage?: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: LancamentosDocLike[] }>,
  fetchFallback?: (maxRows: number) => Promise<{ docs: LancamentosDocLike[] }>,
): Promise<FetchAllLancamentosResult> {
  const runPage =
    fetchPage ??
    (async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
      const constraints: QueryConstraint[] = [
        where('user_id', '==', userId),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ];
      return getDocs(query(collection(db, 'lancamentos'), ...constraints));
    });

  const runFallback =
    fetchFallback ??
    (async (maxRows: number) =>
      getDocs(query(collection(db, 'lancamentos'), where('user_id', '==', userId), limit(maxRows))));

  try {
    const paged = await paginateDocs(runPage, LANCAMENTOS_PAGE_SIZE, LANCAMENTOS_MAX_PAGES);
    return {
      docs: paged.docs,
      pagesFetched: paged.pagesFetched,
      hitMaxPages: paged.hitMaxPages,
      usedFallback: false,
    };
  } catch (err) {
    if (isMissingIndexError(err)) {
      const fallbackSnap = await runFallback(LANCAMENTOS_PAGE_SIZE);
      return {
        docs: mergeLancamentoDocs([fallbackSnap.docs]),
        pagesFetched: 1,
        hitMaxPages: fallbackSnap.docs.length >= LANCAMENTOS_PAGE_SIZE,
        usedFallback: true,
      };
    }
    throw err;
  }
}

export interface WindowedLancamentosDeps {
  fetchRecentPage?: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: LancamentosDocLike[] }>;
  fetchVehicleHistoryPage?: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: LancamentosDocLike[] }>;
  fetchServerCount?: () => Promise<number>;
  fetchFullFallback?: () => Promise<FetchAllLancamentosResult>;
}

/**
 * Loads the last 18 calendar months (plus all future planned entries >= cutoffDate)
 * AND the full history of financing, insurance, and rental auto-planned installments.
 * Gracefully falls back to full paginated fetch if composite indexes are missing.
 */
export async function fetchWindowedUserLancamentos(
  userId: string,
  cutoffDate: string,
  deps?: WindowedLancamentosDeps,
): Promise<FetchWindowedLancamentosResult> {
  const fetchRecentPage =
    deps?.fetchRecentPage ??
    (async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
      const constraints: QueryConstraint[] = [
        where('user_id', '==', userId),
        where('data', '>=', cutoffDate),
        orderBy('data', 'asc'),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ];
      return getDocs(query(collection(db, 'lancamentos'), ...constraints));
    });

  const fetchVehicleHistoryPage =
    deps?.fetchVehicleHistoryPage ??
    (async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
      const constraints: QueryConstraint[] = [
        where('user_id', '==', userId),
        where('planned_source', 'in', [...VEHICLE_HISTORY_PLANNED_SOURCES]),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ];
      return getDocs(query(collection(db, 'lancamentos'), ...constraints));
    });

  const fetchServerCount =
    deps?.fetchServerCount ??
    (async () => {
      const snap = await getCountFromServer(
        query(collection(db, 'lancamentos'), where('user_id', '==', userId)),
      );
      return snap.data().count;
    });

  const fetchFullFallback =
    deps?.fetchFullFallback ?? (() => fetchAllUserLancamentos(userId));

  const countPromise = fetchServerCount().catch(() => null);

  try {
    const [recentRes, vehicleHistoryRes, totalCountOnServer] = await Promise.all([
      paginateDocs(fetchRecentPage, LANCAMENTOS_PAGE_SIZE, LANCAMENTOS_MAX_PAGES),
      paginateDocs(fetchVehicleHistoryPage, LANCAMENTOS_PAGE_SIZE, LANCAMENTOS_MAX_PAGES),
      countPromise,
    ]);

    const merged = mergeLancamentoDocs([recentRes.docs, vehicleHistoryRes.docs]);
    const hitMaxPages = recentRes.hitMaxPages || vehicleHistoryRes.hitMaxPages;

    return {
      docs: merged,
      cutoffDate,
      mode: 'window_18m',
      pagesFetched: recentRes.pagesFetched + vehicleHistoryRes.pagesFetched,
      hitMaxPages,
      usedFallback: false,
      totalCountOnServer,
      vehicleHistoryCount: vehicleHistoryRes.docs.length,
    };
  } catch (err) {
    if (!isMissingIndexError(err)) {
      throw err;
    }

    const [fallbackRes, totalCountOnServer] = await Promise.all([
      fetchFullFallback(),
      countPromise,
    ]);
    return {
      docs: fallbackRes.docs,
      cutoffDate,
      mode: 'full_fallback',
      pagesFetched: fallbackRes.pagesFetched,
      hitMaxPages: fallbackRes.hitMaxPages,
      usedFallback: true,
      totalCountOnServer: totalCountOnServer ?? fallbackRes.docs.length,
      vehicleHistoryCount: fallbackRes.docs.filter((d) => {
        const src = d.data().planned_source;
        return (
          src === 'vehicle_financing' ||
          src === 'vehicle_insurance' ||
          src === 'vehicle_rental'
        );
      }).length,
    };
  }
}

export interface RangeLancamentosDeps {
  fetchRangePage?: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: LancamentosDocLike[] }>;
  fetchFullFallback?: () => Promise<FetchAllLancamentosResult>;
}

export async function fetchUserLancamentosByDateRange(
  userId: string,
  startDate: string,
  endDate: string,
  deps?: RangeLancamentosDeps,
): Promise<FetchRangeLancamentosResult> {
  const fetchRangePage =
    deps?.fetchRangePage ??
    (async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
      const constraints: QueryConstraint[] = [
        where('user_id', '==', userId),
        where('data', '>=', startDate),
        where('data', '<=', endDate),
        orderBy('data', 'asc'),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ];
      return getDocs(query(collection(db, 'lancamentos'), ...constraints));
    });

  const fetchFullFallback =
    deps?.fetchFullFallback ?? (() => fetchAllUserLancamentos(userId));

  try {
    const res = await paginateDocs(fetchRangePage, LANCAMENTOS_PAGE_SIZE, LANCAMENTOS_MAX_PAGES);
    return {
      docs: res.docs,
      pagesFetched: res.pagesFetched,
      hitMaxPages: res.hitMaxPages,
      usedFallback: false,
    };
  } catch (err) {
    if (!isMissingIndexError(err)) {
      throw err;
    }
    const fallback = await fetchFullFallback();
    const filtered = fallback.docs.filter((d) => {
      const dt = String(d.data().data || '').slice(0, 10);
      return dt >= startDate && dt <= endDate;
    });
    return {
      docs: filtered,
      pagesFetched: fallback.pagesFetched,
      hitMaxPages: fallback.hitMaxPages,
      usedFallback: true,
    };
  }
}
