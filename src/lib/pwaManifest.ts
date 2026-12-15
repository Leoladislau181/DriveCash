export type ManifestDisplayMode = 'standalone' | 'browser';

export function isIOSUserAgent(userAgent: string = ''): boolean {
  if (!userAgent) return false;
  if (/android/i.test(userAgent)) return false;
  return /iphone|ipad|ipod/i.test(userAgent);
}

export function getPwaManifest(display: ManifestDisplayMode = 'standalone') {
  return {
    id: '/',
    name: 'DriveCash',
    short_name: 'DriveCash',
    description: 'Sistema de Gestão Financeira e de Frota para Motoristas',
    theme_color: '#F59E0B',
    background_color: '#111827',
    display,
    start_url: '/',
    scope: '/',
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
