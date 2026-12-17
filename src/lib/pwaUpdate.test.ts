import { describe, expect, it, vi } from 'vitest';
import {
  initPwaAutoUpdate,
  setupSwUpdatePolling,
  SW_RELOAD_COOLDOWN_MS,
  SW_RELOAD_GUARD_KEY,
  triggerSafeSwReload,
} from './pwaUpdate';

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: () => null,
    length: 0,
  } as Storage;
}

describe('pwaUpdate', () => {
  it('reloads once on SW update and blocks duplicate reloads inside cooldown window', () => {
    const reload = vi.fn();
    const sessionStorage = createMockStorage();
    let clock = 100_000;

    const first = triggerSafeSwReload(
      { location: { reload } as unknown as Location, sessionStorage },
      () => clock,
    );
    expect(first).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SW_RELOAD_GUARD_KEY)).toBe('100000');

    // Immediate second call within cooldown must be suppressed
    clock += 2_000;
    const second = triggerSafeSwReload(
      { location: { reload } as unknown as Location, sessionStorage },
      () => clock,
    );
    expect(second).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // After cooldown expires, reload is permitted again
    clock += SW_RELOAD_COOLDOWN_MS + 1;
    const third = triggerSafeSwReload(
      { location: { reload } as unknown as Location, sessionStorage },
      () => clock,
    );
    expect(third).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('polls registration.update on startup, visibilitychange, and online events without overlapping calls', async () => {
    let resolveUpdate!: () => void;
    const update = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveUpdate = res;
        }),
    );

    const docListeners: Record<string, () => void> = {};
    const winListeners: Record<string, () => void> = {};
    const clearIntervalFn = vi.fn();

    const doc = {
      visibilityState: 'hidden' as DocumentVisibilityState,
      addEventListener: vi.fn((ev: string, cb: EventListenerOrEventListenerObject) => {
        docListeners[ev] = cb as () => void;
      }),
      removeEventListener: vi.fn(),
    };
    const win = {
      location: { reload: vi.fn() } as unknown as Location,
      sessionStorage: createMockStorage(),
      setInterval: vi.fn(() => 42 as unknown as number),
      clearInterval: clearIntervalFn,
      addEventListener: vi.fn((ev: string, cb: EventListenerOrEventListenerObject) => {
        winListeners[ev] = cb as () => void;
      }),
      removeEventListener: vi.fn(),
    };

    const cleanup = setupSwUpdatePolling(
      { update },
      { win, doc, nav: { onLine: true } },
    );

    // Initial check triggered immediately
    expect(update).toHaveBeenCalledTimes(1);

    // While first update() is still in flight, visibilitychange does not overlap
    doc.visibilityState = 'visible';
    docListeners.visibilitychange?.();
    expect(update).toHaveBeenCalledTimes(1);

    resolveUpdate();
    await Promise.resolve();

    // Now visible triggers a fresh check
    docListeners.visibilitychange?.();
    expect(update).toHaveBeenCalledTimes(2);

    resolveUpdate();
    await Promise.resolve();

    // Reconnecting online triggers a fresh check
    winListeners.online?.();
    expect(update).toHaveBeenCalledTimes(3);

    cleanup();
    expect(doc.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(win.removeEventListener).toHaveBeenCalledWith('online', expect.any(Function));
    expect(clearIntervalFn).toHaveBeenCalledWith(42);
  });

  it('registers SW with immediate: true and wires auto-reload + update polling', () => {
    const update = vi.fn(async () => {});
    const reload = vi.fn();
    const sessionStorage = createMockStorage();

    const registerSWMock = vi.fn((opts?: any) => {
      opts?.onRegisteredSW?.('/sw.js', { update });
      opts?.onNeedReload?.();
      return async () => {};
    });

    const cleanup = initPwaAutoUpdate(registerSWMock, {
      win: {
        location: { reload } as unknown as Location,
        sessionStorage,
        setInterval: vi.fn(() => 1 as unknown as number),
        clearInterval: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      doc: {
        visibilityState: 'visible',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      nav: { onLine: true },
      now: () => 50_000,
    });

    expect(registerSWMock).toHaveBeenCalledWith(
      expect.objectContaining({
        immediate: true,
        onNeedReload: expect.any(Function),
        onRegisteredSW: expect.any(Function),
      }),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    cleanup();
  });
});
