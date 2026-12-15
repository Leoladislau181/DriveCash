import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isIOSInAppBrowser,
  isSessionStorageAccessible,
  safeSessionStorageGet,
  safeSessionStorageRemove,
  safeSessionStorageSet,
} from './safeStorage';

describe('safeStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('reads, writes, and removes sessionStorage values safely', () => {
    expect(safeSessionStorageSet('drivecash_referred_by', 'ABC123')).toBe(true);
    expect(safeSessionStorageGet('drivecash_referred_by')).toBe('ABC123');
    safeSessionStorageRemove('drivecash_referred_by');
    expect(safeSessionStorageGet('drivecash_referred_by')).toBeNull();
    expect(isSessionStorageAccessible()).toBe(true);
  });

  it('returns fallback values without throwing when sessionStorage throws SecurityError', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });

    expect(safeSessionStorageSet('k', 'v')).toBe(false);
    expect(safeSessionStorageGet('k')).toBeNull();
    expect(isSessionStorageAccessible()).toBe(false);
  });

  it('detects iOS in-app browsers accurately', () => {
    expect(
      isIOSInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 324.0',
      ),
    ).toBe(true);
    expect(
      isIOSInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 WhatsApp/24.5',
      ),
    ).toBe(true);
    expect(
      isIOSInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false);
    expect(isIOSInAppBrowser('Mozilla/5.0 (Linux; Android 14) Instagram 324.0')).toBe(false);
  });
});
