import { describe, expect, it, vi } from 'vitest';
import {
  fetchUserLancamentosByDateRange,
  fetchWindowedUserLancamentos,
  getMissingMonthsForRange,
  getMonthDateBounds,
  getRecentWindowCutoffDate,
} from '@/lib/lancamentosQuery';

function makeDoc(
  id: string,
  data: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    data: () => ({
      user_id: 'u1',
      tipo: 'despesa',
      status: 'realized',
      data,
      valor: 100,
      ...extra,
    }),
  };
}

describe('lancamentosQuery window helpers', () => {
  it('computes 18 full calendar months cutoff starting on the 1st of the month', () => {
    const ref = new Date(2026, 11, 23, 12, 0, 0); // Dec 23, 2026
    expect(getRecentWindowCutoffDate(ref, 18)).toBe('2025-07-01');
  });

  it('computes month bounds and missing months strictly before cutoff', () => {
    expect(getMonthDateBounds('2024-02')).toEqual({
      monthKey: '2024-02',
      startDate: '2024-02-01',
      endDate: '2024-02-29',
    });

    const missing = getMissingMonthsForRange('2025-05-01', '2025-08-31', {
      cutoffDate: '2025-07-01',
      mode: 'window_18m',
      loadedMonths: ['2025-05'],
    });
    expect(missing).toEqual(['2025-06']);

    expect(
      getMissingMonthsForRange('2024-01-01', '2025-08-31', {
        cutoffDate: '2025-07-01',
        mode: 'full_loaded',
        loadedMonths: [],
      }),
    ).toEqual([]);
  });
});

describe('fetchWindowedUserLancamentos', () => {
  it('handles >1000 recent entries, keeps future planned entries, and preserves older financing/insurance history without duplicates', async () => {
    const recentPage1 = Array.from({ length: 1000 }, (_, i) =>
      makeDoc(`rec_${String(i).padStart(4, '0')}`, '2026-06-15'),
    );
    const recentPage2 = [
      makeDoc('plan_fin_v1_2026-12-05', '2026-12-05', {
        status: 'planned',
        planned_source: 'vehicle_financing',
        valor: 1284.57,
      }),
      makeDoc('plan_fin_v1_2027-01-05', '2027-01-05', {
        status: 'planned',
        planned_source: 'vehicle_financing',
        valor: 1284.57,
      }),
    ];
    const vehicleHistory = [
      makeDoc('plan_fin_v1_2024-01-05', '2024-01-05', {
        status: 'realized',
        planned_source: 'vehicle_financing',
        valor: 1284.57,
      }),
      makeDoc('plan_ins_v1_2024-02-10', '2024-02-10', {
        status: 'realized',
        planned_source: 'vehicle_insurance',
        valor: 210,
      }),
      // Duplicate of a recent financing entry must be deduplicated
      makeDoc('plan_fin_v1_2026-12-05', '2026-12-05', {
        status: 'planned',
        planned_source: 'vehicle_financing',
        valor: 1284.57,
      }),
    ];

    const fetchRecentPage = vi
      .fn()
      .mockResolvedValueOnce({ docs: recentPage1 })
      .mockResolvedValueOnce({ docs: recentPage2 });
    const fetchVehicleHistoryPage = vi.fn().mockResolvedValue({ docs: vehicleHistory });
    const fetchServerCount = vi.fn().mockResolvedValue(1450);

    const result = await fetchWindowedUserLancamentos('u1', '2025-07-01', {
      fetchRecentPage,
      fetchVehicleHistoryPage,
      fetchServerCount,
    });

    expect(result.mode).toBe('window_18m');
    expect(result.usedFallback).toBe(false);
    expect(result.hitMaxPages).toBe(false);
    expect(result.totalCountOnServer).toBe(1450);
    expect(result.vehicleHistoryCount).toBe(3);
    expect(result.docs).toHaveLength(1004); // 1000 + 2 recent planned + 2 older vehicle history
    expect(result.docs.some((d) => d.id === 'plan_fin_v1_2026-12-05')).toBe(true);
    expect(result.docs.some((d) => d.id === 'plan_fin_v1_2027-01-05')).toBe(true);
    expect(result.docs.some((d) => d.id === 'plan_fin_v1_2024-01-05')).toBe(true);
    expect(result.docs.some((d) => d.id === 'plan_ins_v1_2024-02-10')).toBe(true);
  });

  it('falls back to full paginated fetch when composite index is missing', async () => {
    const indexErr = Object.assign(new Error('The query requires an index'), {
      code: 'failed-precondition',
    });
    const fetchRecentPage = vi.fn().mockRejectedValue(indexErr);
    const fetchVehicleHistoryPage = vi.fn().mockResolvedValue({ docs: [] });
    const fetchFullFallback = vi.fn().mockResolvedValue({
      docs: [
        makeDoc('old_1', '2024-01-10'),
        makeDoc('plan_fin_v1_2026-12-05', '2026-12-05', {
          status: 'planned',
          planned_source: 'vehicle_financing',
        }),
      ],
      pagesFetched: 1,
      hitMaxPages: false,
      usedFallback: false,
    });

    const result = await fetchWindowedUserLancamentos('u1', '2025-07-01', {
      fetchRecentPage,
      fetchVehicleHistoryPage,
      fetchServerCount: vi.fn().mockResolvedValue(2),
      fetchFullFallback,
    });

    expect(fetchFullFallback).toHaveBeenCalledTimes(1);
    expect(result.mode).toBe('full_fallback');
    expect(result.usedFallback).toBe(true);
    expect(result.docs).toHaveLength(2);
  });
});

describe('fetchUserLancamentosByDateRange', () => {
  it('loads an older month on demand and filters accurately in fallback mode', async () => {
    const fetchRangePage = vi.fn().mockResolvedValue({
      docs: [
        makeDoc('old_mar_1', '2024-03-04', { valor: 250 }),
        makeDoc('old_mar_2', '2024-03-22', { valor: 90 }),
      ],
    });

    const res = await fetchUserLancamentosByDateRange('u1', '2024-03-01', '2024-03-31', {
      fetchRangePage,
    });

    expect(fetchRangePage).toHaveBeenCalledTimes(1);
    expect(res.usedFallback).toBe(false);
    expect(res.docs.map((d) => d.id)).toEqual(['old_mar_1', 'old_mar_2']);

    const indexErr = Object.assign(new Error('requires an index'), { code: 'failed-precondition' });
    const fallbackRes = await fetchUserLancamentosByDateRange('u1', '2024-03-01', '2024-03-31', {
      fetchRangePage: vi.fn().mockRejectedValue(indexErr),
      fetchFullFallback: vi.fn().mockResolvedValue({
        docs: [
          makeDoc('old_feb', '2024-02-28'),
          makeDoc('old_mar', '2024-03-15'),
          makeDoc('old_apr', '2024-04-01'),
        ],
        pagesFetched: 1,
        hitMaxPages: false,
        usedFallback: false,
      }),
    });
    expect(fallbackRes.usedFallback).toBe(true);
    expect(fallbackRes.docs.map((d) => d.id)).toEqual(['old_mar']);
  });
});
