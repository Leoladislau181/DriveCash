import { describe, it, expect } from 'vitest';
import {
  calculateExtendedPremiumUntil,
  generateReferralCode,
  sanitizeId,
  sanitizeLancamentoInput,
  truncateString,
} from './firestoreHelpers';
import { getEffectivePremiumUntil, isPremium } from './utils';

describe('firestoreHelpers pure logic', () => {
  it('generateReferralCode returns valid 4..16 alphanumeric ID matching rules regex', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateReferralCode('João Silva');
      expect(code.length).toBeGreaterThanOrEqual(4);
      expect(code.length).toBeLessThanOrEqual(16);
      expect(/^[a-zA-Z0-9_-]+$/.test(code)).toBe(true);
    }
  });

  it('sanitizeId strips forbidden characters and clamps to 128 chars', () => {
    const dirty = 'abc.def$ghi/jkl:' + 'x'.repeat(200);
    const clean = sanitizeId(dirty);
    expect(clean.length).toBe(128);
    expect(/^[a-zA-Z0-9_-]+$/.test(clean)).toBe(true);
  });

  it('truncateString safely truncates and handles null/undefined', () => {
    expect(truncateString(undefined, 10)).toBe('');
    expect(truncateString('  abcde  ', 3)).toBe('abc');
  });

  it('sanitizeLancamentoInput strips undefined, enforces non-negative valor and 500-char observacao', () => {
    const result = sanitizeLancamentoInput({
      user_id: 'user123',
      tipo: 'despesa',
      categoria_id: 'cat123',
      valor: -50,
      data: '2026-12-10',
      observacao: 'a'.repeat(700),
      vehicle_id: undefined,
      fuel_liters: Number.NaN,
    });

    expect(result.valor).toBe(0);
    expect((result.observacao as string).length).toBe(500);
    expect('vehicle_id' in result).toBe(false);
    expect('fuel_liters' in result).toBe(false);
  });

  it('calculateExtendedPremiumUntil extends future dates and resets expired dates from now', () => {
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const extendedFromFuture = new Date(calculateExtendedPremiumUntil(future, 30)).getTime();
    const expectedMin = new Date(future).getTime() + 29 * 24 * 60 * 60 * 1000;
    expect(extendedFromFuture).toBeGreaterThan(expectedMin);

    const past = '2020-01-01T00:00:00.000Z';
    const extendedFromPast = new Date(calculateExtendedPremiumUntil(past, 30)).getTime();
    expect(extendedFromPast).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
  });

  it('getEffectivePremiumUntil derives +15d welcome trial from created_at and respects admin revocation sentinel', () => {
    const recentSignup = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const referredUser = {
      id: 'u1',
      email: 'u1@example.com',
      role: 'user' as const,
      status: 'active' as const,
      premium_status: 'none' as const,
      referred_by: 'JOAO1234',
      created_at: recentSignup,
    };

    const effective = getEffectivePremiumUntil(referredUser);
    expect(effective).toBeDefined();
    expect(isPremium(referredUser)).toBe(true);

    const oldSignup = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    expect(isPremium({ ...referredUser, created_at: oldSignup })).toBe(false);

    expect(
      getEffectivePremiumUntil({
        ...referredUser,
        premium_until: '1970-01-01T00:00:00.000Z',
      }),
    ).toBeUndefined();
    expect(
      isPremium({
        ...referredUser,
        premium_until: '1970-01-01T00:00:00.000Z',
      }),
    ).toBe(false);
  });

  it('uses referred_bonus_days_snapshot for new referred users without altering legacy users', () => {
    const signupIso = '2026-12-01T12:00:00.000Z';
    const createdMs = new Date(signupIso).getTime();

    const legacyReferred = {
      id: 'u_legacy',
      email: 'legacy@example.com',
      role: 'user' as const,
      status: 'active' as const,
      premium_status: 'none' as const,
      referred_by: 'JOAO1234',
      created_at: signupIso,
    };

    const newReferred30 = {
      ...legacyReferred,
      id: 'u_new_30',
      referred_bonus_days_snapshot: 30,
    };

    expect(getEffectivePremiumUntil(legacyReferred)).toBe(
      new Date(createdMs + 15 * 24 * 60 * 60 * 1000).toISOString(),
    );
    expect(getEffectivePremiumUntil(newReferred30)).toBe(
      new Date(createdMs + 30 * 24 * 60 * 60 * 1000).toISOString(),
    );
  });
});
