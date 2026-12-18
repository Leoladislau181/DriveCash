import { describe, expect, it } from 'vitest';
import { ReferralRecord, User } from '@/types';
import {
  REFERRAL_BONUS_DAYS,
  buildReferrerRanking,
  calculateReferralMetrics,
  enrichReferrals,
  filterReferrals,
  normalizeCanonicalEmail,
} from './adminReferrals';

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: 'u_ref',
  email: 'joao.silva@gmail.com',
  nome: 'João Silva',
  telefone: '(11) 98888-7777',
  referral_code: 'JOA12345',
  role: 'user',
  status: 'active',
  premium_status: 'none',
  created_at: '2026-06-01T10:00:00.000Z',
  lancamentos_count: 0,
  ...overrides,
});

const makeRef = (overrides: Partial<ReferralRecord> = {}): ReferralRecord => ({
  id: 'u_ind_1',
  referrer_id: 'u_ref',
  referred_id: 'u_ind_1',
  referred_name: 'Carlos',
  lancamentos_count: 4,
  rewarded: false,
  created_at: '2026-06-10T10:00:00.000Z',
  updated_at: '2026-06-11T10:00:00.000Z',
  ...overrides,
});

describe('adminReferrals', () => {
  it('normalizes gmail dot and plus aliases accurately', () => {
    expect(normalizeCanonicalEmail('Joao.Silva+teste@googlemail.com')).toBe('joaosilva@gmail.com');
    expect(normalizeCanonicalEmail('joaosilva@gmail.com')).toBe('joaosilva@gmail.com');
    expect(normalizeCanonicalEmail('user+1@outlook.com')).toBe('user@outlook.com');
  });

  it('classifies referrals into in_progress, eligible, and rewarded and computes metrics', () => {
    const users = [
      makeUser({ id: 'ref1' }),
      makeUser({ id: 'ind1', email: 'a@example.com', telefone: '11911112222', lancamentos_count: 4 }),
      makeUser({ id: 'ind2', email: 'b@example.com', telefone: '11922223333', lancamentos_count: 10 }),
      makeUser({ id: 'ind3', email: 'c@example.com', telefone: '11933334444', lancamentos_count: 15 }),
    ];
    const records = [
      makeRef({ id: 'ind1', referrer_id: 'ref1', referred_id: 'ind1', lancamentos_count: 4, rewarded: false }),
      makeRef({ id: 'ind2', referrer_id: 'ref1', referred_id: 'ind2', lancamentos_count: 8, rewarded: false, created_at: '2026-06-05T10:00:00.000Z' }), // live profile count is 10 -> eligible
      makeRef({ id: 'ind3', referrer_id: 'ref1', referred_id: 'ind3', lancamentos_count: 15, rewarded: true, created_at: '2026-06-01T10:00:00.000Z' }),
    ];

    const enriched = enrichReferrals(records, users);
    const metrics = calculateReferralMetrics(enriched);
    expect(metrics).toEqual({
      total: 3,
      inProgress: 1,
      eligible: 1,
      rewarded: 1,
      flagged: 0,
      totalBonusDaysGranted: REFERRAL_BONUS_DAYS,
    });

    const sortedAll = filterReferrals(enriched, 'all', '');
    expect(sortedAll.map((r) => r.status)).toEqual(['eligible', 'in_progress', 'rewarded']);
  });

  it('flags potential abuse signals (same phone, email alias, blocked account, rapid completion, 24h burst)', () => {
    const users = [
      makeUser({ id: 'ref1', email: 'joao.silva@gmail.com', telefone: '(11) 98888-7777' }),
      makeUser({ id: 'i1', email: 'joaosilva+1@gmail.com', telefone: '11988887777', status: 'blocked', lancamentos_count: 10 }),
      makeUser({ id: 'i2', email: 'ok2@example.com', telefone: '11900000002' }),
      makeUser({ id: 'i3', email: 'ok3@example.com', telefone: '11900000003' }),
    ];
    const records = [
      makeRef({
        id: 'i1',
        referrer_id: 'ref1',
        referred_id: 'i1',
        lancamentos_count: 10,
        created_at: '2026-06-10T10:00:00.000Z',
        updated_at: '2026-06-10T10:08:00.000Z',
      }),
      makeRef({ id: 'i2', referrer_id: 'ref1', referred_id: 'i2', created_at: '2026-06-10T11:00:00.000Z' }),
      makeRef({ id: 'i3', referrer_id: 'ref1', referred_id: 'i3', created_at: '2026-06-10T12:00:00.000Z' }),
    ];

    const enriched = enrichReferrals(records, users);
    const first = enriched.find((r) => r.id === 'i1')!;
    expect(first.flags.map((f) => f.code).sort()).toEqual([
      'email_alias',
      'fast_completion',
      'referred_blocked',
      'same_phone',
      'signup_burst',
    ]);

    expect(filterReferrals(enriched, 'flagged', '')).toHaveLength(3);
  });

  it('ranks top referrers by total referrals and qualified conversions', () => {
    const users = [
      makeUser({ id: 'refA', nome: 'Ana', email: 'ana@example.com' }),
      makeUser({ id: 'refB', nome: 'Bruno', email: 'bruno@example.com' }),
    ];
    const records = [
      makeRef({ id: '1', referrer_id: 'refA', referred_id: '1', rewarded: false, lancamentos_count: 2 }),
      makeRef({ id: '2', referrer_id: 'refB', referred_id: '2', rewarded: true, lancamentos_count: 10, created_at: '2026-06-01T00:00:00.000Z' }),
      makeRef({ id: '3', referrer_id: 'refB', referred_id: '3', rewarded: false, lancamentos_count: 10, created_at: '2026-06-05T00:00:00.000Z' }),
    ];

    const ranking = buildReferrerRanking(enrichReferrals(records, users));
    expect(ranking.map((r) => ({ id: r.referrer_id, total: r.total, rewarded: r.rewarded, eligible: r.eligible }))).toEqual([
      { id: 'refB', total: 2, rewarded: 1, eligible: 1 },
      { id: 'refA', total: 1, rewarded: 0, eligible: 0 },
    ]);
  });

  it('resolves referrer profile via referrer_code when referrer_id is omitted', () => {
    const users = [
      makeUser({ id: 'ref_owner', nome: 'Maria Lima', email: 'maria@example.com', referral_code: 'MAR12345' }),
      makeUser({ id: 'ind_new', email: 'novo@example.com', lancamentos_count: 10 }),
    ];
    const records = [
      makeRef({
        id: 'ind_new',
        referrer_id: '',
        referrer_code: 'mar12345',
        referred_id: 'ind_new',
        lancamentos_count: 10,
        bonus_requested: true,
      }),
    ];

    const enriched = enrichReferrals(records, users);
    expect(enriched[0].referrer?.id).toBe('ref_owner');
    expect(enriched[0].referrer_id).toBe('ref_owner');
    expect(enriched[0].referrer_name).toBe('Maria Lima');
    expect(enriched[0].bonus_requested).toBe(true);
    expect(enriched[0].status).toBe('eligible');
  });
});
