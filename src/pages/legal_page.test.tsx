import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { LegalPage } from './legal_page';

vi.mock('@/hooks/useLegalSettings', () => ({
  useLegalSettings: () => ({
    loading: false,
    legalSettings: {
      privacy_text: 'Texto completo da Política de Privacidade do DriveCash.',
      terms_text: 'Texto completo dos Termos de Uso do DriveCash.',
      privacy_updated_at: '2026-12-18T14:20:00.000Z',
      terms_updated_at: '2026-12-18T15:10:00.000Z',
      version: 4,
    },
  }),
}));

describe('LegalPage', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders /privacidade with title, last update date, version, and full text', () => {
    render(<LegalPage kind="privacidade" />);

    expect(screen.getByRole('heading', { name: 'Política de Privacidade' })).toBeTruthy();
    expect(screen.getByText(/Última atualização:/i)).toBeTruthy();
    expect(screen.getByText('Versão 4')).toBeTruthy();
    expect(screen.getByText('Texto completo da Política de Privacidade do DriveCash.')).toBeTruthy();
  });

  it('renders /termos with title, last update date, version, and full text', () => {
    render(<LegalPage kind="termos" />);

    expect(screen.getByRole('heading', { name: 'Termos de Uso' })).toBeTruthy();
    expect(screen.getByText(/Última atualização:/i)).toBeTruthy();
    expect(screen.getByText('Versão 4')).toBeTruthy();
    expect(screen.getByText('Texto completo dos Termos de Uso do DriveCash.')).toBeTruthy();
  });
});
