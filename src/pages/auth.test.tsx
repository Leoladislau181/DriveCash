import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Auth } from './auth';
import { resetPwaStoreForTests } from '@/lib/pwaPromptStore';

const signInWithPopupMock = vi.fn();

vi.mock('firebase/auth', () => ({
  signInWithPopup: (...args: unknown[]) => signInWithPopupMock(...args),
}));

vi.mock('@/lib/firebase', () => ({
  auth: {},
  googleProvider: {},
}));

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

describe('Auth page iOS & sessionStorage protection', () => {
  beforeEach(() => {
    signInWithPopupMock.mockReset();
    resetPwaStoreForTests();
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
    vi.restoreAllMocks();
  });

  it('shows standard Google login button and translates sessionStorage/initial state errors cleanly', async () => {
    signInWithPopupMock.mockRejectedValueOnce(
      new Error('Unable to save initial state. This may happen if browser sessionStorage is inaccessible.'),
    );

    render(<Auth />);

    const btn = screen.getByRole('button', { name: /Entrar com Google/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByText(/sessionStorage bloqueado/i)).toBeTruthy();
    });
  });

  it('shows Safari launch guidance instead of broken popup inside iOS standalone PWA', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1',
    });
    Object.defineProperty(window.navigator, 'standalone', {
      configurable: true,
      value: true,
    });
    mockMatchMedia(true);

    render(<Auth />);

    expect(screen.getByText('Abra no Safari para entrar')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Abrir no Safari para entrar/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Entrar com Google/i })).toBeNull();
  });

  it('shows Safari launch guidance when opened inside an iOS in-app browser like WhatsApp', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 WhatsApp/24.5',
    });

    render(<Auth />);

    expect(screen.getByText('Abra no Safari para entrar')).toBeTruthy();
    expect(screen.getByText(/WhatsApp ou Instagram/i)).toBeTruthy();
  });

  it('preserves ?ref=CODE inside the Safari launch link when opened from an iOS in-app browser', () => {
    window.history.replaceState({}, '', '/?ref=joao1234');
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 WhatsApp/24.5',
    });

    render(<Auth />);

    expect(screen.getByText('Convite especial ativado!')).toBeTruthy();
    expect(screen.getByText('JOAO1234')).toBeTruthy();
    const safariLink = screen.getByRole('link', { name: /Abrir no Safari para entrar/i }) as HTMLAnchorElement;
    expect(safariLink.getAttribute('href')).toContain('/?ref=JOAO1234');
  });
});
