import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PerfilPage } from './perfil_page';
import { ThemeProvider } from '@/components/theme-provider';
import { User } from '@/types';
import { getMaintenanceAlertsEnabled } from '@/lib/maintenanceAlerts';

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: { currentUser: { providerData: [{ providerId: 'password' }] } },
  handleFirestoreError: vi.fn(),
  OperationType: { UPDATE: 'UPDATE' },
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
}));

const sampleUser: User = {
  id: 'u-perfil',
  email: 'motorista@drivecash.app',
  nome: 'Carlos Silva',
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PerfilPage maintenance alerts toggle', () => {
  it('toggles Avisos de manutenção on and off and persists the setting', () => {
    render(
      <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
        <PerfilPage
          user={sampleUser}
          refetch={vi.fn()}
          onBackToConfig={vi.fn()}
          onBackToHome={vi.fn()}
        />
      </ThemeProvider>,
    );

    const toggle = screen.getByRole('switch', { name: 'Avisos de manutenção' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(getMaintenanceAlertsEnabled('u-perfil')).toBe(true);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(getMaintenanceAlertsEnabled('u-perfil')).toBe(false);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(getMaintenanceAlertsEnabled('u-perfil')).toBe(true);
  });

  it('handles unsupported browser Notification API gracefully in PerfilPage', () => {
    const originalNotification = (window as { Notification?: unknown }).Notification;
    Object.defineProperty(window, 'Notification', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      render(
        <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
          <PerfilPage
            user={sampleUser}
            refetch={vi.fn()}
            onBackToConfig={vi.fn()}
            onBackToHome={vi.fn()}
          />
        </ThemeProvider>,
      );

      expect(screen.getByRole('switch', { name: 'Avisos de manutenção' })).toBeTruthy();
      expect(screen.getByText(/Notificações externas indisponíveis neste navegador/i)).toBeTruthy();
    } finally {
      Object.defineProperty(window, 'Notification', {
        value: originalNotification,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe('PerfilPage legal acceptance display', () => {
  it('displays accepted version and formatted date/time when present', () => {
    render(
      <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
        <PerfilPage
          user={{
            ...sampleUser,
            legal_accepted_version: 2,
            legal_accepted_at: '2026-12-19T14:30:00.000Z',
          }}
          refetch={vi.fn()}
          onBackToConfig={vi.fn()}
          onBackToHome={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.getByText(/Versão 2 aceita em/i)).toBeTruthy();
    expect(screen.getByText(/2026/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Privacidade' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Termos' })).toBeTruthy();
  });

  it('shows discreet non-blocking notice when older user has no legal acceptance yet', () => {
    render(
      <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
        <PerfilPage
          user={{
            ...sampleUser,
            legal_accepted_version: undefined,
            legal_accepted_at: undefined,
          }}
          refetch={vi.fn()}
          onBackToConfig={vi.fn()}
          onBackToHome={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(
      screen.getByText(/Aceite ainda não registrado — será solicitado em breve\./i),
    ).toBeTruthy();
    // Profile form remains enabled and usable
    expect(
      (screen.getByRole('button', { name: 'SALVAR DADOS DO PERFIL' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
