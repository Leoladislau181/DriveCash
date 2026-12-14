import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectIOSDevice,
  detectStandaloneMode,
  dismissIOSInstallGuide,
  getPwaSnapshot,
  initPwaPromptListeners,
  IOS_DISMISS_STORAGE_KEY,
  resetPwaStoreForTests,
  triggerPwaInstall,
} from './pwaPromptStore';

function mockWindowMatchMedia(standalone: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: standalone && query.includes('standalone'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('pwaPromptStore', () => {
  beforeEach(() => {
    resetPwaStoreForTests();
    localStorage.clear();
    mockWindowMatchMedia(false);
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
    });
    Object.defineProperty(window.navigator, 'platform', {
      configurable: true,
      value: 'Linux armv8l',
    });
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    });
    Object.defineProperty(window.navigator, 'standalone', {
      configurable: true,
      value: undefined,
    });
  });

  it('detects iOS Safari user agents and iPadOS desktop mode accurately', () => {
    expect(detectIOSDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)')).toBe(true);
    expect(detectIOSDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe(true);
    expect(detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
    expect(detectIOSDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(detectIOSDevice('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5)).toBe(false);
  });

  it('detects standalone mode cleanly', () => {
    expect(detectStandaloneMode(window)).toBe(false);

    mockWindowMatchMedia(true);
    expect(detectStandaloneMode(window)).toBe(true);

    mockWindowMatchMedia(false);
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, value: true });
    expect(detectStandaloneMode(window)).toBe(true);
  });

  it('captures beforeinstallprompt, prompts user, and hides after accepted or appinstalled', async () => {
    initPwaPromptListeners();
    expect(getPwaSnapshot().deferredPrompt).toBeNull();

    const promptSpy = vi.fn(async () => {});
    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    event.prompt = promptSpy;
    event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });

    window.dispatchEvent(event);
    expect(getPwaSnapshot().deferredPrompt).toBe(event);
    expect(getPwaSnapshot().isInstalled).toBe(false);

    const outcome = await triggerPwaInstall();
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(outcome).toBe('accepted');
    expect(getPwaSnapshot().deferredPrompt).toBeNull();
    expect(getPwaSnapshot().isInstalled).toBe(true);
  });

  it('persists iOS install guide dismissal without affecting standalone detection', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1',
    });
    initPwaPromptListeners();

    expect(getPwaSnapshot().isIOS).toBe(true);
    expect(getPwaSnapshot().isIOSDismissed).toBe(false);

    dismissIOSInstallGuide();
    expect(localStorage.getItem(IOS_DISMISS_STORAGE_KEY)).toBe('1');
    expect(getPwaSnapshot().isIOSDismissed).toBe(true);
  });
});
