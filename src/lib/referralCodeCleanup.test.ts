import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import {
  buildCleanedReferralCodePayload,
  cleanupLegacyReferralCodes,
  formatReferralCleanupErrorMessage,
  formatReferralCleanupSuccessMessage,
  needsReferralCodeCleanup,
  ReferralCodeDocLike,
} from './referralCodeCleanup';

const makeTs = (seconds: number) => ({
  seconds,
  toDate: () => new Date(seconds * 1000),
});

describe('referralCodeCleanup', () => {
  it('detects legacy documents containing user_id or extra fields and skips clean ones', () => {
    const ts = makeTs(1700000000);
    expect(needsReferralCodeCleanup('JOAO1234', { code: 'JOAO1234', createdAt: ts })).toBe(false);
    expect(
      needsReferralCodeCleanup('JOAO1234', {
        code: 'JOAO1234',
        user_id: 'uid_secret',
        createdAt: ts,
      }),
    ).toBe(true);
    expect(needsReferralCodeCleanup('JOAO1234', { code: 'OTHER123', createdAt: ts })).toBe(true);
    expect(needsReferralCodeCleanup('JOAO1234', { code: 'JOAO1234' })).toBe(true);
  });

  it('preserves original document id and timestamp when cleaning legacy referral_codes docs', () => {
    const originalTs = makeTs(1700000000);
    const fallback = { _methodName: 'serverTimestamp' };

    expect(
      buildCleanedReferralCodePayload(
        'JOAO1234',
        { code: 'JOAO1234', user_id: 'uid_1', createdAt: originalTs },
        () => fallback,
      ),
    ).toEqual({
      code: 'JOAO1234',
      createdAt: originalTs,
    });

    expect(
      buildCleanedReferralCodePayload(
        'ANA56789',
        { user_id: 'uid_2', createdAt: '2026-01-01T00:00:00.000Z' },
        () => fallback,
      ),
    ).toEqual({
      code: 'ANA56789',
      createdAt: fallback,
    });
  });

  it('cleans legacy docs across pages without altering clean docs or document IDs and is idempotent', async () => {
    const ts1 = makeTs(1700000001);
    const ts2 = makeTs(1700000002);
    const ts3 = makeTs(1700000003);
    const store = new Map<string, Record<string, unknown>>([
      ['CODE0001', { code: 'CODE0001', user_id: 'u1', createdAt: ts1 }],
      ['CODE0002', { code: 'CODE0002', createdAt: ts2 }],
      ['CODE0003', { code: 'CODE0003', user_id: 'u3', extra: true, createdAt: ts3 }],
    ]);

    const committedWrites: Array<{ id: string; data: Record<string, unknown> }> = [];
    const adapter = {
      fetchPage: vi.fn(async (_db: Firestore, _pageSize: number, cursor?: ReferralCodeDocLike) => {
        if (cursor) return [];
        return Array.from(store.entries()).map(([id, data]) => ({
          id,
          data: () => data,
        }));
      }),
      docRef: (_db: Firestore, docId: string) => docId,
      createBatch: () => {
        const pending: Array<{ id: string; data: Record<string, unknown> }> = [];
        return {
          set: (ref: unknown, data: Record<string, unknown>) => {
            pending.push({ id: String(ref), data });
          },
          commit: async () => {
            for (const item of pending) {
              store.set(item.id, item.data);
              committedWrites.push(item);
            }
          },
        };
      },
      serverTime: () => makeTs(1799999999),
    };

    const firstRun = await cleanupLegacyReferralCodes({} as Firestore, adapter);
    expect(firstRun).toEqual({ scanned: 3, cleaned: 2, alreadyClean: 1, skipped: 0 });
    expect(store.get('CODE0001')).toEqual({ code: 'CODE0001', createdAt: ts1 });
    expect(store.get('CODE0002')).toEqual({ code: 'CODE0002', createdAt: ts2 });
    expect(store.get('CODE0003')).toEqual({ code: 'CODE0003', createdAt: ts3 });
    expect(committedWrites).toHaveLength(2);

    const secondRun = await cleanupLegacyReferralCodes({} as Firestore, adapter);
    expect(secondRun).toEqual({ scanned: 3, cleaned: 0, alreadyClean: 3, skipped: 0 });
    expect(committedWrites).toHaveLength(2);
  });

  it('reports skipped invalid IDs honestly and formats zero, success, skipped, and error messages', async () => {
    const ts = makeTs(1700000001);
    const adapter = {
      fetchPage: vi.fn(async () => [
        { id: 'OK123456', data: () => ({ code: 'OK123456', createdAt: ts }) },
        { id: 'BAD', data: () => ({ code: 'BAD', user_id: 'legacy' }) },
      ]),
      docRef: (_db: Firestore, docId: string) => docId,
      createBatch: () => ({ set: vi.fn(), commit: vi.fn(async () => undefined) }),
      serverTime: () => ts,
    };

    const result = await cleanupLegacyReferralCodes({} as Firestore, adapter);
    expect(result).toEqual({ scanned: 2, cleaned: 0, alreadyClean: 1, skipped: 1 });

    expect(
      formatReferralCleanupSuccessMessage({ scanned: 0, cleaned: 0, alreadyClean: 0, skipped: 0 }),
    ).toBe('Códigos de indicação verificados: todos os 0 registro(s) já estão em ordem.');

    expect(
      formatReferralCleanupSuccessMessage({ scanned: 3, cleaned: 1, alreadyClean: 2, skipped: 0 }),
    ).toBe('Limpeza de códigos de indicação concluída: 1 corrigido(s) e 2 já em ordem.');

    expect(formatReferralCleanupSuccessMessage(result)).toBe(
      'Verificação de códigos de indicação concluída: 0 corrigido(s), 1 já em ordem e 1 ignorado(s) (formato inválido).',
    );
    expect(formatReferralCleanupSuccessMessage(result)).not.toContain('referral_codes');

    expect(
      formatReferralCleanupErrorMessage({
        code: 'permission-denied',
        message: 'Missing or insufficient permissions.',
      }),
    ).toContain('permission-denied');
    expect(
      formatReferralCleanupErrorMessage({
        code: 'permission-denied',
        message: 'Missing or insufficient permissions.',
      }),
    ).toContain('regras atualizadas foram publicadas');
    expect(formatReferralCleanupErrorMessage(new Error('Falha de rede'))).toBe(
      'Erro ao verificar códigos de indicação: Falha de rede',
    );
    expect(formatReferralCleanupErrorMessage(new Error('Falha de rede'))).not.toContain(
      'referral_codes',
    );
  });
});
