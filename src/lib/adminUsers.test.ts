import { describe, expect, it } from 'vitest';
import { User } from '@/types';
import { REVOKED_PREMIUM_SENTINEL } from './utils';
import {
  buildExactPremiumUntilIso,
  buildUsersCsv,
  calculateAdjustedPremiumUntil,
  canManageAdminRole,
  computeUserQuickCounts,
  filterAndSortAdminUsers,
  sanitizeSpreadsheetCell,
} from './adminUsers';

const NOW = new Date('2026-06-15T12:00:00.000Z');

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: 'u_1',
  email: 'motorista@example.com',
  nome: 'João Silva',
  role: 'user',
  status: 'active',
  premium_status: 'none',
  created_at: '2026-06-01T12:00:00.000Z',
  vehicle_count: 1,
  lancamentos_count: 10,
  total_movimentado: 1500,
  ...overrides,
});

describe('adminUsers', () => {
  it('adjusts premium days forward and backward accurately', () => {
    const fromFree = calculateAdjustedPremiumUntil(null, 15, NOW);
    expect(fromFree.premium_status).toBe('active');
    expect(fromFree.premium_until).toBe('2026-06-30T12:00:00.000Z');

    const extended = calculateAdjustedPremiumUntil('2026-06-25T12:00:00.000Z', 30, NOW);
    expect(extended.premium_status).toBe('active');
    expect(extended.premium_until).toBe('2026-07-25T12:00:00.000Z');

    const shortened = calculateAdjustedPremiumUntil('2026-06-25T12:00:00.000Z', -5, NOW);
    expect(shortened.premium_status).toBe('active');
    expect(shortened.premium_until).toBe('2026-06-20T12:00:00.000Z');

    const revoked = calculateAdjustedPremiumUntil('2026-06-18T12:00:00.000Z', -10, NOW);
    expect(revoked.premium_status).toBe('none');
    expect(revoked.premium_until).toBeNull();
  });

  it('parses and rejects exact YYYY-MM-DD expiration inputs', () => {
    const valid = buildExactPremiumUntilIso('2026-12-31');
    expect(valid).not.toBeNull();
    const parsed = new Date(valid!);
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(11);
    expect(parsed.getDate()).toBe(31);

    expect(buildExactPremiumUntilIso('2026-02-31')).toBeNull();
    expect(buildExactPremiumUntilIso('invalid')).toBeNull();
    expect(buildExactPremiumUntilIso('')).toBeNull();
  });

  it('computes quick counts for expiring soon, recently expired, blocked, and admins', () => {
    const users: User[] = [
      makeUser({ id: 'u1', premium_until: '2026-06-19T12:00:00.000Z' }), // expiring in 4d
      makeUser({ id: 'u2', premium_until: '2026-06-05T12:00:00.000Z' }), // expired 10d ago
      makeUser({ id: 'u3', premium_until: '2026-04-01T12:00:00.000Z' }), // expired > 30d ago
      makeUser({ id: 'u4', status: 'blocked' }),
      makeUser({ id: 'u5', role: 'admin', premium_until: '2026-09-01T12:00:00.000Z' }),
    ];

    const counts = computeUserQuickCounts(users, NOW);
    expect(counts).toEqual({
      all: 5,
      expiringSoon: 1,
      recentlyExpired: 1,
      blocked: 1,
      admins: 1,
    });
  });

  it('filters by quick status and sorts by expiration and lancamentos volume', () => {
    const users: User[] = [
      makeUser({ id: 'free', lancamentos_count: 50, created_at: '2026-06-14T12:00:00.000Z' }),
      makeUser({ id: 'soon', premium_until: '2026-06-18T12:00:00.000Z', lancamentos_count: 12 }),
      makeUser({ id: 'later', premium_until: '2026-08-01T12:00:00.000Z', lancamentos_count: 95 }),
      makeUser({ id: 'expired', premium_until: '2026-06-10T12:00:00.000Z', status: 'blocked', lancamentos_count: 5 }),
    ];

    const byExpiration = filterAndSortAdminUsers(
      users,
      { search: '', dateFilter: 'all', planFilter: 'all', sortBy: 'expiringAsc' },
      NOW,
    );
    expect(byExpiration.map((u) => u.id)).toEqual(['soon', 'later', 'expired', 'free']);

    const byLancamentos = filterAndSortAdminUsers(
      users,
      { search: '', dateFilter: 'all', planFilter: 'all', sortBy: 'mostLancamentos' },
      NOW,
    );
    expect(byLancamentos.map((u) => u.id)).toEqual(['later', 'free', 'soon', 'expired']);

    const onlyBlocked = filterAndSortAdminUsers(
      users,
      { search: '', dateFilter: 'all', planFilter: 'blocked', sortBy: 'newest' },
      NOW,
    );
    expect(onlyBlocked.map((u) => u.id)).toEqual(['expired']);

    const onlyRecentlyExpired = filterAndSortAdminUsers(
      users,
      { search: '', dateFilter: 'all', planFilter: 'recentlyExpired', sortBy: 'newest' },
      NOW,
    );
    expect(onlyRecentlyExpired.map((u) => u.id)).toEqual(['expired']);
  });

  it('protects self and bootstrap admin from admin role changes', () => {
    const actor = { id: 'admin_1' };
    expect(canManageAdminRole(actor, { id: 'admin_1', email: 'other@example.com' }).allowed).toBe(false);
    expect(
      canManageAdminRole(actor, { id: 'boot_1', email: 'leoladislau181@gmail.com' }, 'leoladislau181@gmail.com')
        .allowed,
    ).toBe(false);
    expect(
      canManageAdminRole(actor, { id: 'user_2', email: 'driver@example.com' }, 'leoladislau181@gmail.com').allowed,
    ).toBe(true);
  });

  it('sanitizes formula-like spreadsheet values when generating CSV', () => {
    expect(sanitizeSpreadsheetCell('=CMD()')).toBe("'=CMD()");
    expect(sanitizeSpreadsheetCell('+123')).toBe("'+123");
    expect(sanitizeSpreadsheetCell('Normal Name')).toBe('Normal Name');

    const csv = buildUsersCsv(
      [makeUser({ nome: '=HYPERLINK("evil")', total_movimentado: 1234.5 })],
      NOW,
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=HYPERLINK(\"\"evil\"\")");
    expect(csv).toContain('1234,50');
  });

  it('treats referred users within 15 days as premium and respects revoked sentinel', () => {
    const referredActive = makeUser({
      id: 'ref_active',
      referred_by: 'code_123',
      created_at: '2026-06-10T12:00:00.000Z',
      premium_until: undefined,
    });
    const referredRevoked = makeUser({
      id: 'ref_revoked',
      referred_by: 'code_123',
      created_at: '2026-06-10T12:00:00.000Z',
      premium_until: REVOKED_PREMIUM_SENTINEL,
    });

    const premiumList = filterAndSortAdminUsers(
      [referredActive, referredRevoked],
      { search: '', dateFilter: 'all', planFilter: 'premium', sortBy: 'newest' },
      NOW,
    );
    expect(premiumList.map((u) => u.id)).toEqual(['ref_active']);

    const freeList = filterAndSortAdminUsers(
      [referredActive, referredRevoked],
      { search: '', dateFilter: 'all', planFilter: 'free', sortBy: 'newest' },
      NOW,
    );
    expect(freeList.map((u) => u.id)).toEqual(['ref_revoked']);
  });
});
