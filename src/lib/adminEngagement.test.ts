import { describe, expect, it } from 'vitest';
import { PaymentReceipt, User } from '@/types';
import {
  buildGrowthSeries,
  computeEngagementSummary,
  extractLastLancamentoIso,
  fetchAdminLancamentosAggregates,
  filterEngagementRows,
  getNewestUsers,
  getTopUsersByLancamentos,
  isFirestoreQuotaError,
} from './adminEngagement';

const REF = new Date(2026, 5, 17, 12, 0, 0, 0); // 2026-06-17 (Wednesday)

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Pedro',
  role: 'user',
  status: 'active',
  premium_status: 'none',
  created_at: new Date(2026, 5, 16, 10, 0, 0).toISOString(),
  lancamentos_count: 3,
  ...overrides,
});

const makeReceipt = (overrides: Partial<PaymentReceipt> = {}): PaymentReceipt => ({
  id: 'r1',
  user_id: 'u1',
  plan: 'monthly',
  status: 'approved',
  receipt_data: 'data:image/png;base64,abc=',
  created_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
  updated_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
  reviewed_at: new Date(2026, 5, 16, 12, 0, 0).toISOString(),
  ...overrides,
});

describe('adminEngagement', () => {
  it('builds weekly growth buckets and counts only approved premium activations', () => {
    const users = [
      makeUser({ id: 'u1', created_at: new Date(2026, 5, 16, 9, 0, 0).toISOString() }), // current week
      makeUser({ id: 'u2', created_at: new Date(2026, 5, 15, 18, 0, 0).toISOString() }), // current week
      makeUser({ id: 'u3', created_at: new Date(2026, 5, 9, 12, 0, 0).toISOString() }), // last week
    ];
    const receipts = [
      makeReceipt({ id: 'r1', status: 'approved', reviewed_at: new Date(2026, 5, 16, 11, 0, 0).toISOString() }),
      makeReceipt({ id: 'r2', status: 'pending', reviewed_at: undefined, created_at: new Date(2026, 5, 16, 11, 0, 0).toISOString() }),
      makeReceipt({ id: 'r3', status: 'rejected', reviewed_at: new Date(2026, 5, 16, 11, 0, 0).toISOString() }),
    ];

    const series = buildGrowthSeries(users, receipts, 'weekly', REF, 4);
    expect(series).toHaveLength(4);
    expect(series[3].newUsers).toBe(2);
    expect(series[3].premiumActivations).toBe(1);
    expect(series[2].newUsers).toBe(1);
    expect(series[2].premiumActivations).toBe(0);
  });

  it('builds monthly growth buckets across 6 months', () => {
    const users = [
      makeUser({ created_at: new Date(2026, 5, 2, 10, 0, 0).toISOString() }), // Jun 2026
      makeUser({ created_at: new Date(2026, 3, 20, 10, 0, 0).toISOString() }), // Apr 2026
    ];
    const receipts = [
      makeReceipt({ reviewed_at: new Date(2026, 4, 10, 10, 0, 0).toISOString() }), // May 2026
    ];

    const series = buildGrowthSeries(users, receipts, 'monthly', REF, 6);
    expect(series).toHaveLength(6);
    expect(series[5].key).toBe('2026-06');
    expect(series[5].newUsers).toBe(1);
    expect(series[4].key).toBe('2026-05');
    expect(series[4].premiumActivations).toBe(1);
    expect(series[3].key).toBe('2026-04');
    expect(series[3].newUsers).toBe(1);
  });

  it('classifies active, inactive, and never-recorded users based on inactivity window', () => {
    const users = [
      makeUser({ id: 'active_3d', nome: 'Ana', last_lancamento_at: new Date(2026, 5, 14, 12, 0, 0).toISOString() }),
      makeUser({ id: 'mid_15d', nome: 'Bruno', last_lancamento_at: new Date(2026, 5, 2, 12, 0, 0).toISOString() }),
      makeUser({ id: 'old_45d', nome: 'Carla', last_lancamento_at: new Date(2026, 4, 3, 12, 0, 0).toISOString() }),
      makeUser({ id: 'never', nome: 'Diego', last_lancamento_at: undefined, lancamentos_count: 0 }),
    ];
    const totals = {
      totalVehicles: 8,
      activeVehicles: 6,
      totalShifts: 42,
      openShifts: 2,
      totalLancamentos: 120,
    };

    const summary30 = computeEngagementSummary(users, totals, 30, REF);
    expect(summary30.activeCount).toBe(2);
    expect(summary30.inactiveCount).toBe(1);
    expect(summary30.neverCount).toBe(1);
    expect(summary30.activeRate).toBe(50);

    const summary7 = computeEngagementSummary(users, totals, 7, REF);
    expect(summary7.activeCount).toBe(1);
    expect(summary7.inactiveCount).toBe(2);
    expect(summary7.neverCount).toBe(1);
    expect(summary7.activeRate).toBe(25);

    const inactiveFiltered = filterEngagementRows(summary7.rows, 'inactive', 'bruno');
    expect(inactiveFiltered.map((r) => r.user.id)).toEqual(['mid_15d']);
  });

  it('handles empty user list and parses YYYY-MM-DD transaction dates safely', () => {
    const empty = computeEngagementSummary(
      [],
      { totalVehicles: 0, activeVehicles: 0, totalShifts: 0, openShifts: 0, totalLancamentos: 0 },
      30,
      REF,
    );
    expect(empty.activeRate).toBe(0);
    expect(empty.rows).toEqual([]);

    const iso = extractLastLancamentoIso('2026-06-10', null);
    expect(iso).not.toBeNull();
    expect(new Date(iso!).getDate()).toBe(10);
    expect(extractLastLancamentoIso('', null)).toBeNull();
  });

  it('counts only activations with origin payment in growth chart when activations are supplied', () => {
    const junDate = new Date(2026, 5, 16, 11, 0, 0).toISOString();
    const mayDate = new Date(2026, 4, 10, 11, 0, 0).toISOString();
    const receipts = [makeReceipt({ id: 'r_old', status: 'approved', reviewed_at: junDate })];

    const series = buildGrowthSeries([], receipts, 'monthly', REF, 3, [
      { displayOrigin: 'payment', displayDate: junDate },
      { displayOrigin: 'referral', displayDate: junDate },
      { displayOrigin: 'manual_bonus', displayDate: junDate },
      { displayOrigin: 'test', displayDate: junDate },
      { displayOrigin: 'unclassified', displayDate: mayDate },
      { displayOrigin: 'payment', displayDate: mayDate },
    ]);

    expect(series[2].key).toBe('2026-06');
    expect(series[2].premiumActivations).toBe(1);
    expect(series[1].key).toBe('2026-05');
    expect(series[1].premiumActivations).toBe(1);
  });

  it('excludes planned entries and future-dated entries from last activity and engagement status', () => {
    expect(
      extractLastLancamentoIso('2026-06-15', null, { status: 'planned', referenceDate: REF }),
    ).toBeNull();
    expect(
      extractLastLancamentoIso('2027-03-10', null, { status: 'realized', referenceDate: REF }),
    ).toBeNull();
    expect(
      extractLastLancamentoIso('2026-06-17', null, { status: 'realized', referenceDate: REF }),
    ).not.toBeNull();
    expect(
      extractLastLancamentoIso('2026-06-17', null, { status: undefined, referenceDate: REF }),
    ).not.toBeNull();

    const users = [
      makeUser({ id: 'future_only', nome: 'Lucas', last_lancamento_at: '2027-03-10T12:00:00.000Z' }),
      makeUser({ id: 'real_today', nome: 'Marta', last_lancamento_at: '2026-06-17T08:00:00.000Z' }),
    ];
    const summary = computeEngagementSummary(
      users,
      { totalVehicles: 0, activeVehicles: 0, totalShifts: 0, openShifts: 0, totalLancamentos: 2 },
      30,
      REF,
    );
    expect(summary.activeCount).toBe(1);
    expect(summary.neverCount).toBe(1);
    expect(summary.rows.find((r) => r.user.id === 'future_only')?.status).toBe('never');
    expect(summary.rows.find((r) => r.user.id === 'future_only')?.lastActivityAt).toBeNull();
    expect(summary.rows.find((r) => r.user.id === 'real_today')?.status).toBe('active');
  });

  it('computes real global and per-user totals above 2000 without capping and reflects a new entry', async () => {
    let globalTotal = 2005;
    const perUserCounts: Record<string, number> = {
      u_heavy: 1950,
      u_mid: 50,
      u_new: 5,
    };

    const first = await fetchAdminLancamentosAggregates(['u_heavy', 'u_mid', 'u_new'], {
      getGlobalCount: async () => globalTotal,
      getUserCount: async (uid) => perUserCounts[uid] ?? 0,
      getUserSum: async (uid) => (perUserCounts[uid] ?? 0) * 10,
      getUserLastActivity: async (uid) => (uid === 'u_new' ? '2026-06-17T12:00:00.000Z' : null),
      concurrency: 2,
    });

    expect(first.totalLancamentos).toBe(2005);
    expect(first.totalLancamentosUnavailable).toBe(false);
    expect(first.countByUser.u_heavy).toBe(1950);
    expect(first.sumByUser.u_heavy).toBe(19500);
    expect(first.lastActivityByUser.u_new).toBe('2026-06-17T12:00:00.000Z');
    expect(first.perUserCountsPartialError).toBe(false);

    // Simulate a newly added lancamento past 2000
    globalTotal = 2006;
    perUserCounts.u_heavy = 1951;

    const second = await fetchAdminLancamentosAggregates(['u_heavy', 'u_mid', 'u_new'], {
      getGlobalCount: async () => globalTotal,
      getUserCount: async (uid) => perUserCounts[uid] ?? 0,
    });

    expect(second.totalLancamentos).toBe(2006);
    expect(second.countByUser.u_heavy).toBe(1951);
  });

  it('ranks users by most lancamentos and newest creation date', () => {
    const users = [
      makeUser({ id: 'u_old_heavy', lancamentos_count: 1951, created_at: '2025-01-10T10:00:00.000Z' }),
      makeUser({ id: 'u_mid', lancamentos_count: 250, created_at: '2026-02-10T10:00:00.000Z' }),
      makeUser({ id: 'u_newest', lancamentos_count: 12, created_at: '2026-06-16T10:00:00.000Z' }),
    ];

    expect(getTopUsersByLancamentos(users, 2).map((u) => u.id)).toEqual(['u_old_heavy', 'u_mid']);
    expect(getNewestUsers(users, 2).map((u) => u.id)).toEqual(['u_newest', 'u_mid']);
  });

  it('detects Firestore quota errors without matching unrelated errors', () => {
    expect(isFirestoreQuotaError({ code: 'resource-exhausted', message: 'limit hit' })).toBe(true);
    expect(
      isFirestoreQuotaError(new Error('Quota limit exceeded. Retry after quota limits are reset')),
    ).toBe(true);
    expect(isFirestoreQuotaError(new Error('Quota exceeded for quota metric'))).toBe(true);
    expect(isFirestoreQuotaError({ code: 'permission-denied', message: 'Missing permissions' })).toBe(false);
    expect(isFirestoreQuotaError(null)).toBe(false);
  });

  it('aborts remaining user aggregate chunks immediately after hitting quota exceeded', async () => {
    const calledCounts: string[] = [];
    const calledSums: string[] = [];
    const calledActivities: string[] = [];

    const result = await fetchAdminLancamentosAggregates(['u1', 'u2', 'u3'], {
      getGlobalCount: async () => 1200,
      getUserCount: async (uid) => {
        calledCounts.push(uid);
        if (uid === 'u1') {
          throw Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' });
        }
        return 10;
      },
      getUserSum: async (uid) => {
        calledSums.push(uid);
        return 100;
      },
      getUserLastActivity: async (uid) => {
        calledActivities.push(uid);
        return '2026-06-17T12:00:00.000Z';
      },
      concurrency: 1,
    });

    expect(result.perUserCountsPartialError).toBe(true);
    expect(calledCounts).toEqual(['u1']);
    expect(calledSums).toEqual([]);
    expect(calledActivities).toEqual([]);
  });
});
