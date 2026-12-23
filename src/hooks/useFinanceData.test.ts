import { describe, expect, it, vi } from 'vitest';
import { fetchAllUserLancamentos } from '@/hooks/useFinanceData';
import { isOfflineNetworkError } from '@/lib/offlineStore';

function makeDoc(id: string, status: 'realized' | 'planned' = 'realized') {
  return {
    id,
    data: () => ({
      user_id: 'u1',
      status,
      tipo: 'despesa',
      data: '2026-12-05',
      valor: 100,
    }),
  };
}

describe('fetchAllUserLancamentos', () => {
  it('fetches a single page when user has fewer than 1000 entries', async () => {
    const fetchPage = vi.fn().mockResolvedValue({
      docs: [makeDoc('abc1'), makeDoc('plan_fin_v1_2026-12', 'planned')],
    });
    const fetchFallback = vi.fn();

    const result = await fetchAllUserLancamentos('u1', fetchPage, fetchFallback);

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchFallback).not.toHaveBeenCalled();
    expect(result.pagesFetched).toBe(1);
    expect(result.hitMaxPages).toBe(false);
    expect(result.usedFallback).toBe(false);
    expect(result.docs.map((d) => d.id)).toEqual(['abc1', 'plan_fin_v1_2026-12']);
  });

  it('paginates past 1000 entries and deduplicates so planned docs are retained', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) =>
      makeDoc(`doc_${String(i).padStart(4, '0')}`),
    );
    const page2 = [
      makeDoc('doc_0999'),
      makeDoc('plan_fin_v1_2026-12', 'planned'),
      makeDoc('plan_fin_v1_2027-01', 'planned'),
    ];
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ docs: page1 })
      .mockResolvedValueOnce({ docs: page2 });
    const fetchFallback = vi.fn();

    const result = await fetchAllUserLancamentos('u1', fetchPage, fetchFallback);

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1][0]?.id).toBe('doc_0999');
    expect(fetchFallback).not.toHaveBeenCalled();
    expect(result.pagesFetched).toBe(2);
    expect(result.hitMaxPages).toBe(false);
    expect(result.usedFallback).toBe(false);
    expect(result.docs).toHaveLength(1002);
    expect(result.docs.some((d) => d.id === 'plan_fin_v1_2026-12')).toBe(true);
    expect(result.docs.some((d) => d.id === 'plan_fin_v1_2027-01')).toBe(true);
  });

  it('falls back to plain query only on first-page failed-precondition index error', async () => {
    const indexErr = Object.assign(new Error('The query requires an index'), {
      code: 'failed-precondition',
    });
    const fetchPage = vi.fn().mockRejectedValue(indexErr);
    const fetchFallback = vi.fn().mockResolvedValue({
      docs: [makeDoc('plan_fin_v1_2026-12', 'planned')],
    });

    const result = await fetchAllUserLancamentos('u1', fetchPage, fetchFallback);

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchFallback).toHaveBeenCalledTimes(1);
    expect(result.usedFallback).toBe(true);
    expect(result.docs.map((d) => d.id)).toEqual(['plan_fin_v1_2026-12']);
  });

  it('rethrows permission-denied errors without falling back', async () => {
    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const fetchPage = vi.fn().mockRejectedValue(permErr);
    const fetchFallback = vi.fn();

    await expect(fetchAllUserLancamentos('u1', fetchPage, fetchFallback)).rejects.toThrow(
      'Missing or insufficient permissions.',
    );
    expect(fetchFallback).not.toHaveBeenCalled();
  });
});

describe('isOfflineNetworkError', () => {
  it('returns false for failed-precondition server errors', () => {
    const err = Object.assign(new Error('The query requires an index.'), {
      code: 'failed-precondition',
    });
    expect(isOfflineNetworkError(err)).toBe(false);
  });

  it('returns true for unavailable and offline client errors', () => {
    expect(isOfflineNetworkError({ code: 'unavailable', message: 'Backend unreachable' })).toBe(true);
    expect(isOfflineNetworkError(new Error('Failed to get document because the client is offline.'))).toBe(true);
  });
});
