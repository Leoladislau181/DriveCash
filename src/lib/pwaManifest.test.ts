import { describe, expect, it } from 'vitest';
import { getPwaManifest, isIOSUserAgent } from './pwaManifest';

describe('pwaManifest', () => {
  it('detects iOS Safari user agents without misclassifying Android or Desktop', () => {
    expect(isIOSUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)')).toBe(true);
    expect(isIOSUserAgent('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)')).toBe(true);
    expect(isIOSUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36')).toBe(false);
    expect(isIOSUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0')).toBe(false);
    expect(isIOSUserAgent('')).toBe(false);
  });

  it('builds manifest with browser display on iOS and standalone display on Android/Desktop', () => {
    const iosManifest = getPwaManifest('browser');
    const androidManifest = getPwaManifest('standalone');

    expect(iosManifest.display).toBe('browser');
    expect(androidManifest.display).toBe('standalone');
    expect(iosManifest.short_name).toBe('DriveCash');
    expect(androidManifest.icons.some((icon) => icon.sizes === '192x192')).toBe(true);
    expect(androidManifest.icons.some((icon) => icon.sizes === '512x512')).toBe(true);
  });
});
