import type { RegisterSWOptions } from 'vite-plugin-pwa/types';

export const SW_RELOAD_GUARD_KEY = 'drivecash_sw_reloaded_at';
export const SW_RELOAD_COOLDOWN_MS = 10_000;
export const SW_UPDATE_INTERVAL_MS = 30 * 60 * 1000;

export interface SwRegistrationLike {
  installing?: unknown;
  update: () => Promise<void>;
}

export interface PwaUpdateEnv {
  win?: Pick<Window, 'location' | 'sessionStorage' | 'setInterval' | 'clearInterval' | 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  nav?: Pick<Navigator, 'onLine'>;
  now?: () => number;
  intervalMs?: number;
}

export function triggerSafeSwReload(
  win: Pick<Window, 'location' | 'sessionStorage'> | undefined = typeof window !== 'undefined' ? window : undefined,
  now: () => number = Date.now,
): boolean {
  if (!win) return false;
  const currentTime = now();

  try {
    const lastReloadRaw = win.sessionStorage?.getItem(SW_RELOAD_GUARD_KEY);
    if (lastReloadRaw) {
      const lastReloadAt = Number(lastReloadRaw);
      if (Number.isFinite(lastReloadAt) && currentTime - lastReloadAt < SW_RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    win.sessionStorage?.setItem(SW_RELOAD_GUARD_KEY, String(currentTime));
  } catch {
    // Proceed with reload if sessionStorage is unavailable
  }

  win.location.reload();
  return true;
}

export function setupSwUpdatePolling(
  registration: SwRegistrationLike | undefined,
  env: PwaUpdateEnv = {},
): () => void {
  if (!registration || typeof registration.update !== 'function') {
    return () => {};
  }

  const win = env.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = env.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const nav = env.nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  const intervalMs = env.intervalMs ?? SW_UPDATE_INTERVAL_MS;

  let isUpdating = false;

  const checkForUpdate = async () => {
    if (isUpdating) return;
    if (registration.installing) return;
    if (nav && nav.onLine === false) return;

    isUpdating = true;
    try {
      await registration.update();
    } catch {
      // Ignore transient network errors when checking for SW updates
    } finally {
      isUpdating = false;
    }
  };

  void checkForUpdate();

  const handleVisibilityChange = () => {
    if (doc?.visibilityState === 'visible') {
      void checkForUpdate();
    }
  };

  const handleOnline = () => {
    void checkForUpdate();
  };

  doc?.addEventListener('visibilitychange', handleVisibilityChange);
  win?.addEventListener('online', handleOnline);
  const timerId = win?.setInterval(() => {
    void checkForUpdate();
  }, intervalMs);

  return () => {
    doc?.removeEventListener('visibilitychange', handleVisibilityChange);
    win?.removeEventListener('online', handleOnline);
    if (timerId !== undefined) {
      win?.clearInterval(timerId);
    }
  };
}

export function initPwaAutoUpdate(
  registerSWFn: (options?: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>,
  env: PwaUpdateEnv = {},
): () => void {
  let cleanupPolling: (() => void) | null = null;

  registerSWFn({
    immediate: true,
    onNeedReload() {
      triggerSafeSwReload(env.win, env.now);
    },
    onRegisteredSW(_swUrl, registration) {
      cleanupPolling?.();
      cleanupPolling = setupSwUpdatePolling(
        registration as SwRegistrationLike | undefined,
        env,
      );
    },
  });

  return () => {
    cleanupPolling?.();
    cleanupPolling = null;
  };
}
