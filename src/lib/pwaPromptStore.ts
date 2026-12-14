export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaStateSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  isIOSDismissed: boolean;
}

export const IOS_DISMISS_STORAGE_KEY = 'drivecash_ios_install_dismissed';

export function detectIOSDevice(
  userAgent: string,
  platform: string = '',
  maxTouchPoints: number = 0,
): boolean {
  if (/iphone|ipad|ipod/i.test(userAgent)) return true;
  if (platform === 'MacIntel' && maxTouchPoints > 1) return true;
  return false;
}

export function detectStandaloneMode(win: Window): boolean {
  try {
    if (typeof win.matchMedia === 'function') {
      if (win.matchMedia('(display-mode: standalone)').matches) return true;
      if (win.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
    }
    const nav = win.navigator as Navigator & { standalone?: boolean };
    if (nav?.standalone === true) return true;
    if (typeof win.document?.referrer === 'string' && win.document.referrer.startsWith('android-app://')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function readIOSDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem(IOS_DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

let state: PwaStateSnapshot = {
  deferredPrompt: null,
  isInstalled: false,
  isIOS: false,
  isIOSDismissed: false,
};

const listeners = new Set<() => void>();
let initialized = false;

function emitChange() {
  listeners.forEach((listener) => listener());
}

function updateState(partial: Partial<PwaStateSnapshot>) {
  state = { ...state, ...partial };
  emitChange();
}

export function initPwaPromptListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const isStandalone = detectStandaloneMode(window);
  const isIOS = detectIOSDevice(
    window.navigator?.userAgent || '',
    window.navigator?.platform || '',
    window.navigator?.maxTouchPoints || 0,
  );
  const isIOSDismissed = readIOSDismissed();

  state = {
    deferredPrompt: null,
    isInstalled: isStandalone,
    isIOS,
    isIOSDismissed,
  };

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    updateState({
      deferredPrompt: e as BeforeInstallPromptEvent,
      isInstalled: false,
    });
  };

  const handleAppInstalled = () => {
    updateState({
      deferredPrompt: null,
      isInstalled: true,
    });
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);

  const navWithRelated = window.navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string; id?: string }>>;
  };
  if (!isStandalone && typeof navWithRelated.getInstalledRelatedApps === 'function') {
    navWithRelated
      .getInstalledRelatedApps()
      .then((apps) => {
        if (Array.isArray(apps) && apps.length > 0 && !state.deferredPrompt) {
          updateState({ isInstalled: true });
        }
      })
      .catch(() => {
        // Ignore unsupported environments
      });
  }
}

export function subscribePwaState(listener: () => void): () => void {
  initPwaPromptListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPwaSnapshot(): PwaStateSnapshot {
  initPwaPromptListeners();
  return state;
}

export async function triggerPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const promptEvent = state.deferredPrompt;
  if (!promptEvent) return 'unavailable';

  await promptEvent.prompt();
  const { outcome } = await promptEvent.userChoice;

  if (outcome === 'accepted') {
    updateState({
      deferredPrompt: null,
      isInstalled: true,
    });
    return 'accepted';
  }

  return 'dismissed';
}

export function dismissIOSInstallGuide(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(IOS_DISMISS_STORAGE_KEY, '1');
    }
  } catch {
    // Ignore storage unavailability
  }
  updateState({ isIOSDismissed: true });
}

export function resetPwaStoreForTests(): void {
  initialized = false;
  state = {
    deferredPrompt: null,
    isInstalled: false,
    isIOS: false,
    isIOSDismissed: false,
  };
}

if (typeof window !== 'undefined') {
  initPwaPromptListeners();
}
