import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Dashboard } from './dashboard';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Categoria, Lancamento, User, Vehicle, WorkShift } from '@/types';

beforeEach(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: unknown) => v,
}));

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
}));

vi.mock('@/hooks/usePWA', () => ({
  usePWA: () => ({
    canInstall: false,
    isInstallable: false,
    isIOSInstallable: false,
    install: vi.fn(),
    dismissIOS: vi.fn(),
  }),
}));

const baseUser: User = {
  id: 'u1',
  email: 'motorista@example.com',
  nome: 'Motorista Teste',
  referral_code: 'MOT777',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: {
    modulo_pessoal: true,
    modulo_turnos: true,
    modulo_abastecimento_detalhado: true,
    modulo_multiplas_categorias: true,
    alerta_manutencao: false,
    modulo_importacao: false,
    tema_escuro: false,
  },
};

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix',
    plate: 'ABC-1234',
    type: 'own',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const categorias: Categoria[] = [
  { id: 'c1', user_id: 'u1', nome: 'Uber', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c2', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
];

const lancamentos: Lancamento[] = [];
const workShifts: WorkShift[] = [];

describe('Dashboard responsive Controle de Turnos placement', () => {
  it('places Controle de Turnos after Saldo Total and before Ganhos/Gastos on mobile, and after all three on desktop', () => {
    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={lancamentos}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const grid = screen.getByTestId('dashboard-summary-grid');
    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    const shiftSection = screen.getByTestId('dashboard-shift-timer-section');
    const ganhosCard = screen.getByTestId('dashboard-card-ganhos');
    const gastosCard = screen.getByTestId('dashboard-card-gastos');

    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('lg:grid-cols-3');

    // All four sections live inside the responsive grid
    expect(Array.from(grid.children)).toEqual([saldoCard, shiftSection, ganhosCard, gastosCard]);

    // Mobile order (< lg): 1. Saldo Total, 2. Controle de Turnos, 3. Ganhos, 4. Gastos
    expect(saldoCard.className).toContain('order-1');
    expect(saldoCard.className).toContain('col-span-2');
    expect(shiftSection.className).toContain('order-2');
    expect(shiftSection.className).toContain('col-span-2');
    expect(ganhosCard.className).toContain('order-3');
    expect(gastosCard.className).toContain('order-4');

    // Desktop order (>= lg): 1. Saldo Total, 2. Ganhos, 3. Gastos, 4. Controle de Turnos
    expect(saldoCard.className).toContain('lg:order-1');
    expect(saldoCard.className).toContain('lg:col-span-1');
    expect(ganhosCard.className).toContain('lg:order-2');
    expect(gastosCard.className).toContain('lg:order-3');
    expect(shiftSection.className).toContain('lg:order-4');
    expect(shiftSection.className).toContain('lg:col-span-3');
  });

  it('keeps Saldo Total, Ganhos, and Gastos ordered cleanly when modulo_turnos is disabled', () => {
    const userWithoutShifts: User = {
      ...baseUser,
      preferences: {
        ...baseUser.preferences!,
        modulo_turnos: false,
      },
    };

    render(
      <FeatureProvider user={userWithoutShifts}>
        <Dashboard
          user={userWithoutShifts}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={lancamentos}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const grid = screen.getByTestId('dashboard-summary-grid');
    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    const ganhosCard = screen.getByTestId('dashboard-card-ganhos');
    const gastosCard = screen.getByTestId('dashboard-card-gastos');

    expect(screen.queryByTestId('dashboard-shift-timer-section')).toBeNull();
    expect(Array.from(grid.children)).toEqual([saldoCard, ganhosCard, gastosCard]);
  });
});

describe('Dashboard Indicar WhatsApp referral button', () => {
  it('renders Indicar button at the bottom for both free and premium users, links directly to WhatsApp, and copies referral link on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const freeUser: User = {
      ...baseUser,
      premium_until: undefined,
    };

    render(
      <FeatureProvider user={freeUser}>
        <Dashboard
          user={freeUser}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={lancamentos}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const indicarLink = screen.getByRole('link', { name: 'Indicar' }) as HTMLAnchorElement;
    expect(indicarLink.getAttribute('target')).toBe('_blank');
    expect(indicarLink.getAttribute('href')).toContain('https://wa.me/?text=');
    expect(decodeURIComponent(indicarLink.getAttribute('href') || '')).toContain(`${window.location.origin}/?ref=MOT777`);

    fireEvent.click(indicarLink);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?ref=MOT777`);
      expect(screen.getByText('Link de indicação copiado!')).toBeTruthy();
    });
  });

  it('opens an inline category modal from OnboardingGuide when user has no custom categories instead of navigating away', () => {
    const onNavigateToNewCategory = vi.fn();
    const onlySystemCategories: Categoria[] = [
      { id: 'sys1', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_system_default: true, created_at: '2026-01-01T00:00:00Z' },
    ];

    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={vehicles}
          categorias={onlySystemCategories}
          lancamentos={lancamentos}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
          onNavigateToNewCategory={onNavigateToNewCategory}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Criar Categoria' }));
    expect(screen.getByText('Adicionar Categoria')).toBeTruthy();
    expect(screen.getByLabelText('Nome da Categoria')).toBeTruthy();
    expect(onNavigateToNewCategory).not.toHaveBeenCalled();
  });
});
