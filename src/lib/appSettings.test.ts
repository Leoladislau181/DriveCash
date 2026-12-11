import { describe, expect, it } from 'vitest';
import { AdminAuditLog } from '@/types';
import {
  DEFAULT_APP_SETTINGS,
  docToAppSettings,
  filterAuditLogs,
  getBannerVersionKey,
  getPixCopyValue,
  getYearlySavingsSummary,
  shouldShowBannerToUser,
  validateAppSettingsInput,
} from './appSettings';

describe('appSettings', () => {
  it('returns safe defaults when document is absent or fields are out of bounds', () => {
    expect(docToAppSettings(null)).toEqual(DEFAULT_APP_SETTINGS);
    const sanitized = docToAppSettings({
      monthly_price: -5,
      yearly_price: 79.9,
      pix_key: 'pix@drivecash.app',
      referral_bonus_days: 999,
      banner_enabled: true,
      banner_audience: 'free',
      banner_tone: 'promo',
    });
    expect(sanitized.monthly_price).toBe(DEFAULT_APP_SETTINGS.monthly_price);
    expect(sanitized.yearly_price).toBe(79.9);
    expect(sanitized.pix_key).toBe('pix@drivecash.app');
    expect(sanitized.referral_bonus_days).toBe(DEFAULT_APP_SETTINGS.referral_bonus_days);
    expect(sanitized.banner_audience).toBe('free');
    expect(sanitized.banner_tone).toBe('promo');
  });

  it('targets announcement banners by audience and respects dismissed version', () => {
    const freePromo = {
      ...DEFAULT_APP_SETTINGS,
      banner_enabled: true,
      banner_title: 'Promoção',
      banner_message: 'Assine com desconto!',
      banner_audience: 'free' as const,
      banner_tone: 'promo' as const,
      banner_updated_at: '2026-06-15T10:00:00.000Z',
    };

    expect(shouldShowBannerToUser(freePromo, false, null)).toBe(true);
    expect(shouldShowBannerToUser(freePromo, true, null)).toBe(false);
    expect(shouldShowBannerToUser(freePromo, false, getBannerVersionKey(freePromo))).toBe(false);
    expect(shouldShowBannerToUser(freePromo, false, '2026-06-01T10:00:00.000Z')).toBe(true);

    const premiumOnly = { ...freePromo, banner_audience: 'premium' as const };
    expect(shouldShowBannerToUser(premiumOnly, true, null)).toBe(true);
    expect(shouldShowBannerToUser(premiumOnly, false, null)).toBe(false);

    const disabled = { ...freePromo, banner_enabled: false };
    expect(shouldShowBannerToUser(disabled, false, null)).toBe(false);
  });

  it('validates settings inputs and computes yearly savings', () => {
    expect(validateAppSettingsInput({ ...DEFAULT_APP_SETTINGS, pix_key: '   ' }).valid).toBe(false);
    expect(validateAppSettingsInput({ ...DEFAULT_APP_SETTINGS, referral_bonus_days: 0 }).valid).toBe(false);
    expect(
      validateAppSettingsInput({
        ...DEFAULT_APP_SETTINGS,
        banner_enabled: true,
        banner_title: '',
        banner_message: '',
      }).valid,
    ).toBe(false);

    const ok = validateAppSettingsInput({
      ...DEFAULT_APP_SETTINGS,
      monthly_price: 14.9,
      yearly_price: 119.9,
      pix_key: 'contato@drivecash.com',
      pix_key_label: 'E-mail',
      referral_bonus_days: 45,
    });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.normalized.referral_bonus_days).toBe(45);
      expect(ok.normalized.monthly_price).toBe(14.9);
    }

    expect(getYearlySavingsSummary(9.99, 59.99)).toEqual({
      monthlyEquivalent: 5,
      discountPercent: 50,
    });
    expect(getPixCopyValue('65.242.056/0001-06', 'CNPJ')).toBe('65242056000106');
    expect(getPixCopyValue('pix@drivecash.com', 'E-mail')).toBe('pix@drivecash.com');
  });

  it('filters audit logs by action and search term', () => {
    const logs: AdminAuditLog[] = [
      {
        id: '1',
        action: 'payment_approved',
        actor_id: 'a1',
        actor_email: 'admin@drivecash.com',
        target_label: 'Carlos Silva',
        details: 'Plano Anual aprovado',
        created_at: '2026-06-15T12:00:00.000Z',
      },
      {
        id: '2',
        action: 'user_blocked',
        actor_id: 'a1',
        actor_email: 'admin@drivecash.com',
        target_label: 'Conta Fake',
        details: 'Conta bloqueada por abuso',
        created_at: '2026-06-14T12:00:00.000Z',
      },
    ];

    expect(filterAuditLogs(logs, 'payment_approved', '').map((l) => l.id)).toEqual(['1']);
    expect(filterAuditLogs(logs, 'all', 'abuso').map((l) => l.id)).toEqual(['2']);
  });
});
