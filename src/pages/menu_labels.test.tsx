import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Configuracoes } from './configuracoes';
import { VeiculosManutencaoPage } from './veiculos_manutencao_page';
import { Funcionalidades } from './funcionalidades';
import type { User } from '@/types';

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
}));

vi.mock('@/lib/offlineSync', () => ({
  performSafeSignOut: vi.fn(),
}));

vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('@/contexts/FeatureContext', () => ({
  useFeatures: () => ({
    preferences: {
      modulo_multiplas_categorias: true,
      modulo_pessoal: true,
      modulo_turnos: false,
      modulo_abastecimento_detalhado: true,
    },
    toggleFeature: vi.fn(),
  }),
}));

vi.mock('@/components/InstallPWAButton', () => ({
  InstallPWAButton: () => null,
}));

const user: User = {
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Motorista',
};

afterEach(() => {
  cleanup();
});

describe('Renamed menu and page labels', () => {
  it('displays updated names in Configuracoes and keeps Relatórios Detalhados unchanged', () => {
    render(
      <Configuracoes
        categorias={[]}
        workShifts={[]}
        vehicles={[]}
        lancamentos={[]}
        user={user}
        refetch={vi.fn()}
      />,
    );

    expect(screen.getByText('Veículos, Manutenção e Seguros')).toBeTruthy();
    expect(screen.getByText('Funções do aplicativo')).toBeTruthy();
    expect(screen.getByText('Relatórios Detalhados')).toBeTruthy();
    expect(screen.queryByText('Veículos e Manutenção')).toBeNull();
    expect(screen.queryByText('Recursos e Funcionalidades')).toBeNull();
  });

  it('displays Veículos, Manutenção e Seguros heading on the vehicles page', () => {
    render(
      <VeiculosManutencaoPage
        user={user}
        vehicles={[]}
        lancamentos={[]}
        manutencoes={[]}
        workShifts={[]}
        refetch={vi.fn()}
        onBack={vi.fn()}
        onBackToHome={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: /Veículos, Manutenção e Seguros/i })).toBeTruthy();
    expect(screen.queryByText('Veículos e Manutenção')).toBeNull();
  });

  it('displays Funções do aplicativo heading on the features page', () => {
    render(
      <Funcionalidades
        user={user}
        onBackToConfig={vi.fn()}
        onBackToHome={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: /Funções do aplicativo/i })).toBeTruthy();
    expect(screen.queryByText('Recursos e Funcionalidades')).toBeNull();
  });
});
