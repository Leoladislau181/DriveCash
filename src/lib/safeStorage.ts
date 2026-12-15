export function safeSessionStorageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSessionStorageSet(key: string, value: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    window.sessionStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeSessionStorageRemove(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage unavailability
  }
}

export function isIOSInAppBrowser(userAgent: string = ''): boolean {
  if (!userAgent) return false;
  const isIOS = /iphone|ipad|ipod/i.test(userAgent);
  if (!isIOS) return false;
  return /(FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger|BytedanceWebview|TikTok|Snapchat|Pinterest)/i.test(
    userAgent,
  );
}

export function isSessionStorageAccessible(): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    const probeKey = '__drivecash_ss_probe__';
    window.sessionStorage.setItem(probeKey, '1');
    const val = window.sessionStorage.getItem(probeKey);
    window.sessionStorage.removeItem(probeKey);
    return val === '1';
  } catch {
    return false;
  }
}
