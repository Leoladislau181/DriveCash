// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { User } from '@/types';
import { PlanoIndicacoesPage } from './plano_indicacoes';

const getDocsMock = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ name })),
  query: vi.fn((ref) => ref),
  where: vi.fn((field, op, value) => ({ field, op, value })),
  limit: vi.fn((n) => ({ n })),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
}));

vi.mock('@/lib/firebase', () => ({
  db: {},
  OperationType: { LIST: 'list' },
  handleFirestoreError: vi.fn((err) => {
    throw err;
  }),
}));

vi.mock('@/hooks/useAppSettings', () => ({
  useAppSettings: () => ({
    settings: {
      monthly_price: 9.99,
      yearly_price: 59.99,
      pix_key: '65.242.056/0001-06',
      referral_bonus_days: 30,
      referred_bonus_days: 30,
      banner_enabled: false,
      banner_audience: 'all',
      banner_tone: 'info',
    },
  }),
}));

const sampleUser: User = {
  id: 'u_referrer_1',
  email: 'indicador@example.com',
  nome: 'João Silva',
  referral_code: 'JOAO1234',
  role: 'user',
  status: 'active',
  premium_status: 'none',
  created_at: '2026-06-01T12:00:00.000Z',
};

describe('PlanoIndicacoesPage referral tracking', () => {
  beforeEach(() => {
    getDocsMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('displays fixed referral link, all referred users with 0-10 progress, and counts only rewarded days', async () => {
    getDocsMock.mockResolvedValueOnce({
      docs: [
        {
          id: 'u_ref_1',
          data: () => ({ referred_name: 'Carlos Pereira', lancamentos_count: 12, rewarded: true }),
        },
        {
          id: 'u_ref_2',
          data: () => ({ referred_name: 'Marcos Souza', lancamentos_count: 4, rewarded: false }),
        },
        {
          id: 'u_ref_3',
          data: () => ({ referred_name: 'Ana Lima', lancamentos_count: 10, rewarded: false }),
        },
      ],
    });

    render(
      <PlanoIndicacoesPage
        user={sampleUser}
        onBack={() => {}}
        onNavigateToPremium={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Indicações' }));

    await waitFor(() => {
      expect(screen.getByText('Indicados (3)')).toBeTruthy();
    });

    expect(screen.getByText(/\?ref=JOAO1234/)).toBeTruthy();
    expect(screen.getByText(/Dê 30, Ganhe 30!/i)).toBeTruthy();
    const waLink = screen.getByRole('link', { name: /CONVIDAR NO WHATSAPP/i });
    expect(decodeURIComponent(waLink.getAttribute('href') || '')).toContain('30 dias');
    expect(screen.getByText('+30 DIAS GANHOS')).toBeTruthy();
    expect(screen.getByText(/Bônus liberado \(\+30d\)/i)).toBeTruthy();
    expect(screen.getByText(/Em andamento \(4\/10 lançamentos\)/i)).toBeTruthy();
    expect(screen.getByText(/Meta atingida \(10\/10\)/i)).toBeTruthy();
  });

  it('shows derived 15-day welcome bonus as active Premium and respects admin manual revocation', () => {
    const recentSignup = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const referredActive: User = {
      ...sampleUser,
      id: 'u_new_referred',
      referred_by: 'OUTRO123',
      premium_until: undefined,
      premium_status: 'none',
      created_at: recentSignup,
    };

    const { rerender } = render(
      <PlanoIndicacoesPage
        user={referredActive}
        onBack={() => {}}
        onNavigateToPremium={() => {}}
      />,
    );

    expect(screen.getByText('Plano Premium Ativo')).toBeTruthy();
    expect(screen.getByText(/Expira em:/i)).toBeTruthy();

    rerender(
      <PlanoIndicacoesPage
        user={{ ...referredActive, premium_until: '1970-01-01T00:00:00.000Z' }}
        onBack={() => {}}
        onNavigateToPremium={() => {}}
      />,
    );

    expect(screen.getByText('Plano Gratuito')).toBeTruthy();
    expect(screen.queryByText(/Expira em:/i)).toBeNull();
  });
});
