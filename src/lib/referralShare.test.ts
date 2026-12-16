import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildReferralUrl, buildWhatsAppReferralUrl, copyReferralLink } from './referralShare';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('referralShare', () => {
  it('builds a clean referral URL with and without a referral code', () => {
    expect(buildReferralUrl('https://drivecash.app/', 'DRV123')).toBe('https://drivecash.app/?ref=DRV123');
    expect(buildReferralUrl('https://drivecash.app', '')).toBe('https://drivecash.app/');
    expect(buildReferralUrl('https://drivecash.app', undefined)).toBe('https://drivecash.app/');
  });

  it('builds a wa.me URL containing the encoded invitation message and referral link', () => {
    const waUrl = buildWhatsAppReferralUrl('https://drivecash.app', 'DRV123');
    expect(waUrl.startsWith('https://wa.me/?text=')).toBe(true);
    const decoded = decodeURIComponent(waUrl.replace('https://wa.me/?text=', ''));
    expect(decoded).toContain('DriveCash');
    expect(decoded).toContain('https://drivecash.app/?ref=DRV123');
  });

  it('copies the referral link using navigator.clipboard and returns false safely if unavailable', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    await expect(copyReferralLink('https://drivecash.app/?ref=DRV123')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('https://drivecash.app/?ref=DRV123');

    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
      configurable: true,
    });
    await expect(copyReferralLink('https://drivecash.app/?ref=DRV123')).resolves.toBe(false);
  });
});
