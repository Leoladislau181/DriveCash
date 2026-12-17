import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Lancamentos } from './lancamentos';
import { Categoria, Lancamento, User, Vehicle, WorkShift } from '@/types';

const commitMock = vi.fn(async () => {});
const batchSetMock = vi.fn();
const batchDeleteMock = vi.fn();

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: unknown) => v,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(() => ({ id: 'doc-1' })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: batchSetMock,
    delete: batchDeleteMock,
    commit: commitMock,
  })),
}));

beforeEach(() => {
  commitMock.mockClear();
  batchSetMock.mockClear();
  batchDeleteMock.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
});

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

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix TESTE',
    plate: 'TST-1234',
    type: 'own',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 50000,
    fuel_type: 'gasolina',
    created_at: '2026-01-01T00:00:00Z',
  },
];

const categorias: Categoria[] = [
  { id: 'c-comb', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-est', user_id: 'u1', nome: 'Estacionamento', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
];

const todayIso = new Date().toISOString().slice(0, 10);

const workShifts: WorkShift[] = [
  {
    id: 's1',
    user_id: 'u1',
    vehicle_id: 'v1',
    type: 'work',
    date: todayIso,
    start_time: '08:00',
    end_time: '16:00',
    start_odometer: 50480,
    end_odometer: 50680,
    created_at: new Date().toISOString(),
  },
];

const existingLancamentos: Lancamento[] = [
  {
    id: 'l-gas-1',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    categorias: categorias[0],
    vehicle_id: 'v1',
    vehicles: vehicles[0],
    valor: 240,
    data: todayIso,
    observacao: 'Abastecimento',
    odometer: 50480,
    fuel_liters: 40,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    is_full_tank: true,
    created_at: new Date().toISOString(),
  },
];

describe('Lancamentos odometer validation & pre-fill on Despesa', () => {
  it('pre-fills fuel odometer with 50680, blocks < 50680, and allows Despesa with odometer equal to 50680', async () => {
    render(
      <FeatureProvider user={baseUser}>
        <Lancamentos
          user={baseUser}
          categorias={categorias}
          lancamentos={existingLancamentos}
          vehicles={vehicles}
          workShifts={workShifts}
          refetch={vi.fn()}
          forceOpenForm
        />
      </FeatureProvider>,
    );

    // Switch to Despesa
    fireEvent.click(screen.getByRole('button', { name: 'Despesa' }));

    // Combustível is pre-selected from vehicle history and odometer pre-fills with 50680
    const odoInput = await waitFor(() => {
      const input = screen.getByLabelText(/Odômetro Atual \(KM\)/i) as HTMLInputElement;
      expect(input.value).toBe('50680');
      expect(screen.getByText(/Atual: 50\.680 km/i)).toBeTruthy();
      return input;
    });

    // Switch category from Combustível to Estacionamento (general expense)
    const categorySelectBtn = screen.getAllByRole('button').find((el) => el.textContent?.trim() === 'Combustível');
    expect(categorySelectBtn).toBeTruthy();
    fireEvent.click(categorySelectBtn!);
    fireEvent.click(screen.getByRole('button', { name: 'Estacionamento' }));

    const valorInput = screen.getAllByPlaceholderText('R$ 0,00')[0] as HTMLInputElement;
    fireEvent.change(valorInput, { target: { value: '5000' } });

    // 1. Entering odometer lower than 50680 must show validation error
    fireEvent.change(odoInput, { target: { value: '50600' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar Lançamento/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/não pode ser menor que o último registrado \(50680\)/i).length).toBeGreaterThan(0);
    });
    expect(commitMock).not.toHaveBeenCalled();

    // 2. Entering odometer EQUAL to current odometer (50680) must succeed
    fireEvent.change(odoInput, { target: { value: '50680' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar Lançamento/i }));

    await waitFor(() => {
      expect(commitMock).toHaveBeenCalledTimes(1);
    });
  });
});
