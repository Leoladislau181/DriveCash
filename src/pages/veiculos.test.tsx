import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Veiculos } from './veiculos';
import type { Lancamento, User, Vehicle } from '@/types';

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
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

const user: User = {
  id: 'u1',
  email: 'teste@example.com',
  nome: 'Motorista',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: {
    modulo_pessoal: true,
    modulo_turnos: true,
    modulo_abastecimento_detalhado: true,
    modulo_multiplas_categorias: true,
    alerta_manutencao: true,
    modulo_importacao: false,
    tema_escuro: false,
  },
};

const vehicles: Vehicle[] = [
  {
    id: 'v-onix',
    user_id: 'u1',
    name: 'Onix TESTE',
    plate: 'TST-1234',
    type: 'own',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 50000,
    fuel_type: 'gasolina',
    created_at: '2026-12-01T00:00:00Z',
  },
];

const lancamentos: Lancamento[] = [
  {
    id: 'l1',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    vehicle_id: 'v-onix',
    valor: 240,
    data: '2026-12-10',
    observacao: '',
    odometer: 50000,
    fuel_liters: 40,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    is_full_tank: true,
    created_at: '2026-12-10T10:00:00Z',
  },
  {
    id: 'l2',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    vehicle_id: 'v-onix',
    valor: 240,
    data: '2026-12-11',
    observacao: '',
    odometer: 50480,
    fuel_liters: 40,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    is_full_tank: true,
    created_at: '2026-12-11T10:00:00Z',
  },
];

describe('Veiculos consumption display', () => {
  it('displays 12.00 km/l for both Média Consumo and Gasolina breakdown without showing 6.00 km/l', () => {
    render(
      <FeatureProvider user={user}>
        <Veiculos
          vehicles={vehicles}
          lancamentos={lancamentos}
          manutencoes={[]}
          workShifts={[]}
          refetch={vi.fn()}
          user={user}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByText('Onix TESTE'));

    expect(screen.getByText('12.00 km/l')).toBeTruthy();
    expect(screen.getByText('Gasolina: 12.00 km/l')).toBeTruthy();
    expect(screen.queryByText(/6\.00 km\/l/i)).toBeNull();
  });
});
