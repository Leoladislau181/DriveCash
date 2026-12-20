import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Lancamentos } from './lancamentos';
import type { Categoria, User, Vehicle } from '@/types';

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: unknown) => v,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  doc: vi.fn((colOrDb: unknown, nameOrId?: string, id?: string) => {
    if (typeof nameOrId === 'string' && typeof id === 'string') {
      return { collection: nameOrId, id };
    }
    return { collection: (colOrDb as { name?: string })?.name ?? 'lancamentos', id: 'new-doc-id' };
  }),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => undefined),
  })),
}));

const baseUser: User = {
  id: 'u1',
  email: 'motorista@example.com',
  nome: 'Motorista Teste',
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

const categorias: Categoria[] = [
  { id: 'c-uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-99', user_id: 'u1', nome: '99', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
];

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix',
    plate: 'AAA-1111',
    type: 'own',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'v2',
    user_id: 'u1',
    name: 'Kwid',
    plate: 'BBB-2222',
    type: 'rented',
    ownership_type: 'rented',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 20000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

function localIso(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe('Lancamentos compact modal & thumbs status toggle', () => {
  it('toggles status with thumbs control, follows date changes automatically, collapses observação, and never wipes typed fields', () => {
    render(
      <FeatureProvider user={baseUser}>
        <Lancamentos
          categorias={categorias}
          lancamentos={[]}
          vehicles={vehicles}
          workShifts={[]}
          refetch={vi.fn()}
          user={baseUser}
        />
      </FeatureProvider>,
    );

    // Open New Entry modal via OnboardingGuide CTA
    fireEvent.click(screen.getByRole('button', { name: 'Novo Lançamento' }));

    const toggle = screen.getByTestId('lancamento-status-toggle');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.textContent).toContain('Já aconteceu');
    expect(toggle.textContent).toContain('Realizado');

    // Manual toggle switches to Previsto
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.textContent).toContain('Ainda vai acontecer');
    expect(toggle.textContent).toContain('Previsto');

    // Observação starts collapsed and expands on click
    expect(document.getElementById('lanc-observacao')).toBeNull();
    fireEvent.click(screen.getByTestId('toggle-observacao-button'));
    const obsInput = document.getElementById('lanc-observacao') as HTMLInputElement;
    expect(obsInput).toBeTruthy();

    // Fill typed fields before changing date, vehicle, and category
    const valorInput = screen.getByPlaceholderText('R$ 0,00') as HTMLInputElement;
    fireEvent.change(valorInput, { target: { value: '25050' } });
    expect(valorInput.value).toContain('250,50');
    fireEvent.change(obsInput, { target: { value: 'Corrida aeroporto' } });

    const odoInput = document.querySelector('input[placeholder="Opcional"], input[inputmode="numeric"]') as HTMLInputElement | null;
    if (odoInput) {
      fireEvent.change(odoInput, { target: { value: '12345' } });
    }

    // 1) Change date to future -> suggests Previsto, preserves typed values
    const dateInput = document.getElementById('lanc-entry-date') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: localIso(5) } });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.textContent).toContain('Previsto');
    expect(valorInput.value).toContain('250,50');
    expect(obsInput.value).toBe('Corrida aeroporto');
    if (odoInput) expect(odoInput.value).toBe('12345');

    // 2) Change date back to today -> suggests Realizado, preserves typed values
    fireEvent.change(dateInput, { target: { value: localIso(0) } });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.textContent).toContain('Realizado');
    expect(valorInput.value).toContain('250,50');
    expect(obsInput.value).toBe('Corrida aeroporto');
    if (odoInput) expect(odoInput.value).toBe('12345');

    // 3) Switch vehicle -> preserves typed values
    fireEvent.click(screen.getByText(/Onix \(AAA-1111\)/));
    fireEvent.click(screen.getByText(/Kwid \(BBB-2222\)/));
    expect(valorInput.value).toContain('250,50');
    expect(obsInput.value).toBe('Corrida aeroporto');
    if (odoInput) expect(odoInput.value).toBe('12345');

    // 4) Switch category -> preserves typed values
    fireEvent.click(screen.queryByText('Categoria...') ?? screen.getByText('Uber'));
    fireEvent.click(screen.getByText('99'));
    expect(valorInput.value).toContain('250,50');
    expect(obsInput.value).toBe('Corrida aeroporto');
    if (odoInput) expect(odoInput.value).toBe('12345');
  });
});
