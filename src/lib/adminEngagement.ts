import { format, startOfMonth, startOfWeek, subMonths, subWeeks } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { PaymentReceipt, User } from '@/types';
import { tsToIso } from '@/lib/firestoreHelpers';
import { DisplayPremiumActivation } from '@/lib/premiumActivations';

export type GrowthGranularity = 'weekly' | 'monthly';
export type InactivityWindowDays = 7 | 15 | 30 | 60;
export type EngagementStatus = 'active' | 'inactive' | 'never';
export type EngagementSegment = 'all' | EngagementStatus;

export const INACTIVITY_WINDOW_OPTIONS: readonly InactivityWindowDays[] = [7, 15, 30, 60];

export interface GrowthBucket {
  key: string;
  label: string;
  newUsers: number;
  premiumActivations: number;
}

export interface PlatformTotals {
  totalVehicles: number;
  activeVehicles: number;
  totalShifts: number;
  openShifts: number;
  totalLancamentos: number;
  totalLancamentosUnavailable?: boolean;
  totalProfilesOnServer?: number | null;
  profilesTruncated?: boolean;
  totalVehiclesOnServer?: number | null;
  vehiclesTruncated?: boolean;
  totalShiftsOnServer?: number | null;
  shiftsTruncated?: boolean;
  perUserCountsPartialError?: boolean;
}

export interface AdminLancamentosAggregates {
  totalLancamentos: number;
  totalLancamentosUnavailable: boolean;
  countByUser: Record<string, number>;
  sumByUser: Record<string, number>;
  lastActivityByUser: Record<string, string>;
  perUserCountsPartialError: boolean;
}

export interface AdminLancamentosAggregateDeps {
  getGlobalCount: () => Promise<number>;
  getUserCount: (userId: string) => Promise<number>;
  getUserSum?: (userId: string) => Promise<number>;
  getUserLastActivity?: (userId: string) => Promise<string | null>;
  concurrency?: number;
}

export interface UserEngagementRow {
  user: User;
  status: EngagementStatus;
  lastActivityAt: string | null;
  daysSinceLastActivity: number | null;
}

export interface EngagementSummary {
  totalUsers: number;
  activeCount: number;
  inactiveCount: number;
  neverCount: number;
  activeRate: number;
  platformTotals: PlatformTotals;
  rows: UserEngagementRow[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateFlexible(value: string | undefined | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymd) {
    const d = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 12, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function endOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export interface ActivityLancamentoOptions {
  status?: unknown;
  referenceDate?: Date;
}

export function extractLastLancamentoIso(
  dataField: unknown,
  createdAtField: unknown,
  options?: ActivityLancamentoOptions,
): string | null {
  if (options?.status === 'planned') return null;

  let parsed: Date | null = null;
  if (typeof dataField === 'string' && dataField.trim().length > 0) {
    parsed = parseDateFlexible(dataField);
  }
  if (!parsed && createdAtField) {
    const iso = tsToIso(createdAtField, '');
    if (iso) {
      parsed = parseDateFlexible(iso);
    }
  }
  if (!parsed) return null;

  if (options?.referenceDate) {
    const maxAllowedMs = endOfLocalDay(options.referenceDate).getTime();
    if (parsed.getTime() > maxAllowedMs) {
      return null;
    }
  }

  return parsed.toISOString();
}

export function buildGrowthSeries(
  users: Pick<User, 'created_at'>[],
  receipts: Pick<PaymentReceipt, 'status' | 'reviewed_at' | 'updated_at' | 'created_at'>[],
  granularity: GrowthGranularity,
  referenceDate: Date = new Date(),
  bucketCount: number = granularity === 'weekly' ? 8 : 6,
  activations?: Pick<DisplayPremiumActivation, 'displayOrigin' | 'displayDate'>[],
): GrowthBucket[] {
  const buckets: GrowthBucket[] = [];
  const bucketMap = new Map<string, GrowthBucket>();

  const toBucketKey = (date: Date): string => {
    if (granularity === 'weekly') {
      return format(startOfWeek(date, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    }
    return format(startOfMonth(date), 'yyyy-MM');
  };

  for (let i = bucketCount - 1; i >= 0; i--) {
    const anchor =
      granularity === 'weekly'
        ? startOfWeek(subWeeks(referenceDate, i), { weekStartsOn: 1 })
        : startOfMonth(subMonths(referenceDate, i));
    const key = toBucketKey(anchor);
    const rawLabel =
      granularity === 'weekly'
        ? format(anchor, 'dd/MM')
        : format(anchor, 'MMM/yy', { locale: ptBR });
    const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1).replace('.', '');

    const bucket: GrowthBucket = {
      key,
      label,
      newUsers: 0,
      premiumActivations: 0,
    };
    buckets.push(bucket);
    bucketMap.set(key, bucket);
  }

  for (const user of users) {
    const parsed = parseDateFlexible(user.created_at);
    if (!parsed) continue;
    const target = bucketMap.get(toBucketKey(parsed));
    if (target) {
      target.newUsers += 1;
    }
  }

  if (activations) {
    for (const act of activations) {
      if (act.displayOrigin !== 'payment') continue;
      const parsed = parseDateFlexible(act.displayDate);
      if (!parsed) continue;
      const target = bucketMap.get(toBucketKey(parsed));
      if (target) {
        target.premiumActivations += 1;
      }
    }
  } else {
    for (const receipt of receipts) {
      if (receipt.status !== 'approved') continue;
      const rawDate = receipt.reviewed_at || receipt.updated_at || receipt.created_at;
      const parsed = parseDateFlexible(rawDate);
      if (!parsed) continue;
      const target = bucketMap.get(toBucketKey(parsed));
      if (target) {
        target.premiumActivations += 1;
      }
    }
  }

  return buckets;
}

export function computeEngagementSummary(
  users: User[],
  platformTotals: PlatformTotals,
  windowDays: InactivityWindowDays = 30,
  referenceDate: Date = new Date(),
): EngagementSummary {
  const refMs = referenceDate.getTime();
  const maxAllowedMs = endOfLocalDay(referenceDate).getTime();
  let activeCount = 0;
  let inactiveCount = 0;
  let neverCount = 0;

  const rows: UserEngagementRow[] = users.map((user) => {
    const lastDate = parseDateFlexible(user.last_lancamento_at);
    if (!lastDate || lastDate.getTime() > maxAllowedMs) {
      neverCount += 1;
      return {
        user,
        status: 'never',
        lastActivityAt: null,
        daysSinceLastActivity: null,
      };
    }

    const rawDays = Math.floor((refMs - lastDate.getTime()) / MS_PER_DAY);
    const daysSince = Math.max(0, rawDays);

    if (daysSince <= windowDays) {
      activeCount += 1;
      return {
        user,
        status: 'active',
        lastActivityAt: lastDate.toISOString(),
        daysSinceLastActivity: daysSince,
      };
    }

    inactiveCount += 1;
    return {
      user,
      status: 'inactive',
      lastActivityAt: lastDate.toISOString(),
      daysSinceLastActivity: daysSince,
    };
  });

  const statusOrder: Record<EngagementStatus, number> = {
    active: 0,
    inactive: 1,
    never: 2,
  };

  rows.sort((a, b) => {
    if (a.status !== b.status) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    if (a.daysSinceLastActivity !== null && b.daysSinceLastActivity !== null) {
      return a.daysSinceLastActivity - b.daysSinceLastActivity;
    }
    const createdA = parseDateFlexible(a.user.created_at)?.getTime() ?? 0;
    const createdB = parseDateFlexible(b.user.created_at)?.getTime() ?? 0;
    return createdB - createdA;
  });

  const totalUsers = users.length;
  const activeRate =
    totalUsers > 0
      ? Math.round(((activeCount / totalUsers) * 100 + Number.EPSILON) * 10) / 10
      : 0;

  return {
    totalUsers,
    activeCount,
    inactiveCount,
    neverCount,
    activeRate,
    platformTotals,
    rows,
  };
}

export function filterEngagementRows(
  rows: UserEngagementRow[],
  segment: EngagementSegment,
  search: string,
): UserEngagementRow[] {
  const normalized = search.trim().toLowerCase();
  return rows.filter((row) => {
    if (segment !== 'all' && row.status !== segment) return false;
    if (normalized.length > 0) {
      const name = (row.user.nome || '').toLowerCase();
      const email = (row.user.email || '').toLowerCase();
      return name.includes(normalized) || email.includes(normalized);
    }
    return true;
  });
}

export function getTopUsersByLancamentos<T extends Pick<User, 'id' | 'lancamentos_count' | 'created_at'>>(
  users: T[],
  limitCount = 10,
): T[] {
  return [...users]
    .sort((a, b) => {
      const diff = Number(b.lancamentos_count ?? 0) - Number(a.lancamentos_count ?? 0);
      if (diff !== 0) return diff;
      const createdA = parseDateFlexible(a.created_at)?.getTime() ?? 0;
      const createdB = parseDateFlexible(b.created_at)?.getTime() ?? 0;
      return createdB - createdA;
    })
    .slice(0, Math.max(1, limitCount));
}

export function getNewestUsers<T extends Pick<User, 'id' | 'created_at'>>(
  users: T[],
  limitCount = 10,
): T[] {
  return [...users]
    .sort((a, b) => {
      const createdA = parseDateFlexible(a.created_at)?.getTime() ?? 0;
      const createdB = parseDateFlexible(b.created_at)?.getTime() ?? 0;
      return createdB - createdA;
    })
    .slice(0, Math.max(1, limitCount));
}

export function isFirestoreQuotaError(err: unknown): boolean {
  if (!err) return false;
  const code =
    typeof (err as { code?: unknown } | null)?.code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded')
  );
}

/**
 * Counts global and per-user lancamentos using server-side aggregations (no 2,000-doc download cap).
 */
export async function fetchAdminLancamentosAggregates(
  userIds: string[],
  deps: AdminLancamentosAggregateDeps,
): Promise<AdminLancamentosAggregates> {
  const countByUser: Record<string, number> = {};
  const sumByUser: Record<string, number> = {};
  const lastActivityByUser: Record<string, string> = {};
  let perUserCountsPartialError = false;
  let totalLancamentos = 0;
  let totalLancamentosUnavailable = false;
  let quotaExceeded = false;

  const globalPromise = deps
    .getGlobalCount()
    .then((count) => {
      totalLancamentos = Number.isFinite(count) ? count : 0;
    })
    .catch((err) => {
      if (isFirestoreQuotaError(err)) quotaExceeded = true;
      totalLancamentosUnavailable = true;
    });

  const concurrency = Math.max(1, Math.trunc(deps.concurrency ?? 10));
  for (let i = 0; i < userIds.length; i += concurrency) {
    if (quotaExceeded) {
      perUserCountsPartialError = true;
      break;
    }
    const chunk = userIds.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (uid) => {
        if (quotaExceeded) {
          perUserCountsPartialError = true;
          return;
        }
        try {
          const count = await deps.getUserCount(uid);
          countByUser[uid] = Number.isFinite(count) ? count : 0;
        } catch (err) {
          if (isFirestoreQuotaError(err)) quotaExceeded = true;
          perUserCountsPartialError = true;
          countByUser[uid] = 0;
        }

        if (quotaExceeded) return;

        if (deps.getUserSum) {
          try {
            const total = await deps.getUserSum(uid);
            sumByUser[uid] = Number.isFinite(total) ? total : 0;
          } catch (err) {
            if (isFirestoreQuotaError(err)) quotaExceeded = true;
            // Optional aggregate: keep count accurate even if sum fails
          }
        }

        if (quotaExceeded) return;

        if (deps.getUserLastActivity) {
          try {
            const lastIso = await deps.getUserLastActivity(uid);
            if (lastIso) lastActivityByUser[uid] = lastIso;
          } catch (err) {
            if (isFirestoreQuotaError(err)) quotaExceeded = true;
            // Optional latest activity lookup
          }
        }
      }),
    );
  }

  await globalPromise;

  if (totalLancamentosUnavailable && !perUserCountsPartialError && userIds.length > 0) {
    totalLancamentos = Object.values(countByUser).reduce((acc, n) => acc + n, 0);
  }

  return {
    totalLancamentos,
    totalLancamentosUnavailable,
    countByUser,
    sumByUser,
    lastActivityByUser,
    perUserCountsPartialError,
  };
}
