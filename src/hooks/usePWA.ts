import { useSyncExternalStore } from 'react';
import {
  dismissIOSInstallGuide,
  getPwaSnapshot,
  subscribePwaState,
  triggerPwaInstall,
} from '@/lib/pwaPromptStore';

/**
 * Hook to manage PWA installation prompt across Android/Desktop and iOS Safari
 */
export function usePWA() {
  const snapshot = useSyncExternalStore(
    subscribePwaState,
    getPwaSnapshot,
    getPwaSnapshot,
  );

  const isInstallable = Boolean(snapshot.deferredPrompt) && !snapshot.isInstalled;
  const isIOSInstallable = snapshot.isIOS && !snapshot.isInstalled && !snapshot.isIOSDismissed;

  return {
    isInstallable,
    isIOSInstallable,
    canInstall: isInstallable || isIOSInstallable,
    isInstalled: snapshot.isInstalled,
    isIOS: snapshot.isIOS,
    install: triggerPwaInstall,
    dismissIOS: dismissIOSInstallGuide,
  };
}
