import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InstallPWAButton } from './InstallPWAButton';
import { initPwaPromptListeners, resetPwaStoreForTests } from '@/lib/pwaPromptStore';

function mockMatchMedia(standalone: boolean) {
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

describe('InstallPWAButton', () => {
  beforeEach(() => {
    resetPwaStoreForTests();
    localStorage.clear();
    mockMatchMedia(false);
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36',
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

  afterEach(() => {
    cleanup();
  });

  it('hides completely when app is already installed in standalone mode', () => {
    mockMatchMedia(true);
    initPwaPromptListeners();

    const { container } = render(<InstallPWAButton />);
    expect(container.innerHTML).toBe('');
  });

  it('shows install button when beforeinstallprompt fires and hides after installation', async () => {
    initPwaPromptListeners();
    const { container } = render(<InstallPWAButton variant="compact" />);
    expect(container.innerHTML).toBe('');

    const promptSpy = vi.fn(async () => {});
    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    event.prompt = promptSpy;
    event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });

    window.dispatchEvent(event);

    const btn = await screen.findByRole('button', { name: 'Baixar App' });
    fireEvent.click(btn);

    expect(promptSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Baixar App' })).toBeNull();
    });
  });

  it('opens 2-step iOS guide modal on iOS Safari and hides when dismissed as already installed', async () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1',
    });
    initPwaPromptListeners();

    render(<InstallPWAButton variant="banner" />);

    const downloadBtn = await screen.findByRole('button', { name: 'Baixar Aplicativo' });
    fireEvent.click(downloadBtn);

    expect(await screen.findByText('Instalar no iPhone / iPad')).toBeTruthy();
    expect(screen.getByText(/Adicionar à Tela de Início/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Já instalei (ocultar)' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Baixar Aplicativo' })).toBeNull();
    });
  });
});
