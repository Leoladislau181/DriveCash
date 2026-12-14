import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Relatorios } from './relatorios';
import { CalculadoraGanhos } from './calculadora_ganhos';
import { Dashboard } from './dashboard';
import { Lancamentos } from './lancamentos';
import { Categoria, Lancamento, User, Vehicle, WorkShift } from '@/types';

beforeEach(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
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
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({ set: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) })),
}));

const premiumUser: User = {
  id: 'u1',
  email: 'ev@drivecash.test',
  nome: 'Motorista EV',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: {
    modulo_pessoal: true,
    modulo_turnos: true,
    modulo_abastecimento_detalhado: true,
    modulo_importacao: true,
    alerta_manutencao: true,
  },
};

const evVehicle: Vehicle = {
  id: 'v-ev',
  user_id: 'u1',
  name: 'BYD Dolphin',
  plate: 'EVD-1234',
  type: 'own',
  vehicle_category: 'car',
  status: 'active',
  initial_odometer: 10000,
  fuel_type: 'eletrico',
  home_energy_rate: 0.9,
  created_at: '2026-01-01T00:00:00Z',
};

const gasVehicle: Vehicle = {
  id: 'v-gas',
  user_id: 'u1',
  name: 'Onix Plus',
  plate: 'GAS-5678',
  type: 'own',
  vehicle_category: 'car',
  status: 'active',
  initial_odometer: 20000,
  fuel_type: 'gasolina',
  created_at: '2026-01-01T00:00:00Z',
};

const categorias: Categoria[] = [
  { id: 'c-uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-comb', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 'c-rec', user_id: 'u1', nome: 'Recarga / Energia', tipo: 'despesa', is_deductible: true, created_at: '2026-01-01T00:00:00Z' },
];

const todayIso = new Date().toISOString().slice(0, 10);

const mixedLancamentos: Lancamento[] = [
  {
    id: 'l-rev',
    user_id: 'u1',
    tipo: 'receita',
    categoria_id: 'c-uber',
    categorias: categorias[0],
    vehicle_id: 'v-ev',
    vehicles: evVehicle,
    valor: 320,
    data: todayIso,
    observacao: 'Dia EV',
    km_rodados: 160,
    created_at: `${todayIso}T09:00:00Z`,
  },
  {
    id: 'l-ev1',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-rec',
    categorias: categorias[2],
    vehicle_id: 'v-ev',
    vehicles: evVehicle,
    valor: 0,
    data: todayIso,
    observacao: 'Recarga gratuita (eletroposto)',
    fuel_liters: 10,
    fuel_type: 'eletrico',
    odometer: 10000,
    is_full_tank: true,
    created_at: `${todayIso}T10:00:00Z`,
  },
  {
    id: 'l-ev2',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-rec',
    categorias: categorias[2],
    vehicle_id: 'v-ev',
    vehicles: evVehicle,
    valor: 27,
    data: todayIso,
    observacao: 'Recarga em casa',
    fuel_liters: 30,
    fuel_price_per_liter: 0.9,
    fuel_type: 'eletrico',
    odometer: 10300,
    is_full_tank: true,
    created_at: `${todayIso}T18:00:00Z`,
  },
  {
    id: 'l-gas1',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    categorias: categorias[1],
    vehicle_id: 'v-gas',
    vehicles: gasVehicle,
    valor: 120,
    data: todayIso,
    observacao: 'Posto',
    fuel_liters: 20,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    odometer: 20240,
    is_full_tank: true,
    created_at: `${todayIso}T14:00:00Z`,
  },
];

const shifts: WorkShift[] = [
  {
    id: 's-ev',
    user_id: 'u1',
    vehicle_id: 'v-ev',
    type: 'work',
    date: todayIso,
    start_time: '08:00',
    end_time: '16:00',
    start_odometer: 10050,
    end_odometer: 10300,
    created_at: `${todayIso}T08:00:00Z`,
  },
];

describe('Electric Vehicle UI integration flows', () => {
  it('renders separated L and kWh metrics in Relatorios mixed-fleet tab', () => {
    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={mixedLancamentos}
          vehicles={[evVehicle, gasVehicle]}
          categorias={categorias}
          workShifts={shifts}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Veículos e Combustível' }));

    expect(screen.getByText('Resumo por Combustível e Energia')).toBeTruthy();
    expect(screen.getByText(/20,0 L \+ 40,0 kWh/)).toBeTruthy();
    expect(screen.getByText('Elétrico')).toBeTruthy();
    expect(screen.getByText('Tarifa média / kWh')).toBeTruthy();
    expect(screen.getAllByText(/km\/kWh/).length).toBeGreaterThan(0);
    expect(screen.getByText('2 recargas')).toBeTruthy();
  });

  it('switches CalculadoraGanhos labels and defaults between EV and combustion vehicles', async () => {
    render(
      <FeatureProvider user={premiumUser}>
        <CalculadoraGanhos
          user={premiumUser}
          vehicles={[evVehicle, gasVehicle]}
          lancamentos={mixedLancamentos}
          onBack={() => {}}
          onBackToHome={() => {}}
        />
      </FeatureProvider>,
    );

    // Most-used vehicle is evVehicle (3 entries vs 1)
    expect(await screen.findByText('Tarifa Energia (R$/kWh)')).toBeTruthy();
    expect(screen.getByText('Consumo (KM/kWh)')).toBeTruthy();
    expect(screen.getByText(/Custo Energia/)).toBeTruthy();

    // Switch to gasVehicle
    const vehicleDropdown = screen.getByRole('button', { name: /BYD Dolphin/i });
    fireEvent.click(vehicleDropdown);
    fireEvent.click(screen.getByText(/Onix Plus/i));

    expect(await screen.findByText('Preço Combustível (L)')).toBeTruthy();
    expect(screen.getByText('Consumo (KM/L)')).toBeTruthy();
  });

  it('renders Dashboard quick EV charging modal with street free and home kWh x rate modes', async () => {
    render(
      <FeatureProvider user={premiumUser}>
        <Dashboard
          lancamentos={mixedLancamentos}
          categorias={categorias}
          vehicles={[evVehicle, gasVehicle]}
          manutencoes={[]}
          workShifts={shifts}
          refetch={() => {}}
          user={premiumUser}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }));

    expect(await screen.findByText('Local da Recarga')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Na Rua (Eletroposto)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Em Casa' })).toBeTruthy();

    // Free street charge checkbox reveals kWh input
    const freeCheckbox = screen.getByLabelText('Recarga gratuita (R$ 0,00)') as HTMLInputElement;
    fireEvent.click(freeCheckbox);
    expect(freeCheckbox.checked).toBe(true);
    expect(screen.getByPlaceholderText('Ex: 32.5')).toBeTruthy();

    // Home charge mode computes cost automatically from kWh x home rate
    fireEvent.click(screen.getByRole('button', { name: 'Em Casa' }));
    const kwhInput = screen.getByPlaceholderText('Ex: 35.0') as HTMLInputElement;
    fireEvent.change(kwhInput, { target: { value: '40' } });
    expect(screen.getByText('Tarifa Residencial (R$/kWh)')).toBeTruthy();
  });

  it('renders Lancamentos EV Personal Use calculation (km/kWh) and charging options', async () => {
    render(
      <FeatureProvider user={premiumUser}>
        <Lancamentos
          categorias={categorias}
          lancamentos={mixedLancamentos}
          vehicles={[evVehicle]}
          workShifts={shifts}
          refetch={() => {}}
          user={premiumUser}
          forceOpenForm={true}
        />
      </FeatureProvider>,
    );

    // Switch to Personal Use
    fireEvent.click(await screen.findByRole('button', { name: 'Pessoal' }));
    const odoInput = screen.getByPlaceholderText('Ex: 50100') as HTMLInputElement;
    fireEvent.change(odoInput, { target: { value: '10310' } });

    expect(await screen.findByText(/km\/kWh/)).toBeTruthy();
    expect(screen.getByText('Distância Percorrida:')).toBeTruthy();
  });
});
