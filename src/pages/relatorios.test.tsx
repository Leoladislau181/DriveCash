import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { Relatorios } from './relatorios';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Categoria, Lancamento, User, Vehicle, WorkShift } from '@/types';

// Mock ResizeObserver for Recharts ResponsiveContainer
beforeEach(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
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
  collection: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  writeBatch: vi.fn(),
}));

const premiumUser: User = {
  id: 'u1',
  email: 'test@example.com',
  nome: 'Motorista Teste',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: {
    modulo_pessoal: true,
    modulo_turnos: true,
    modulo_abastecimento_detalhado: true,
    modulo_importacao: true,
  },
};

const freeUser: User = {
  ...premiumUser,
  id: 'u2',
  premium_until: undefined,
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

const lancamentos: Lancamento[] = [
  {
    id: 'l1',
    user_id: 'u1',
    tipo: 'receita',
    categoria_id: 'c1',
    categorias: categorias[0],
    vehicle_id: 'v1',
    vehicles: vehicles[0],
    valor: 350,
    data: '2026-12-10',
    observacao: 'Dia bom',
    km_rodados: 180,
    created_at: '2026-12-10T10:00:00Z',
  },
  {
    id: 'l2',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c2',
    categorias: categorias[1],
    vehicle_id: 'v1',
    vehicles: vehicles[0],
    valor: 120,
    data: '2026-12-10',
    observacao: 'Posto',
    fuel_liters: 20,
    fuel_type: 'gasolina',
    odometer: 10500,
    is_full_tank: true,
    created_at: '2026-12-10T12:00:00Z',
  },
];

const workShifts: WorkShift[] = [
  {
    id: 's1',
    user_id: 'u1',
    vehicle_id: 'v1',
    type: 'work',
    date: '2026-12-10',
    start_time: '08:00',
    end_time: '16:00',
    start_odometer: 10320,
    end_odometer: 10500,
    created_at: '2026-12-10T08:00:00Z',
  },
];

describe('Relatorios custom period filter', () => {
  it('switches to Personalizado without crashing or freezing on partial date edits or multi-tab navigation', () => {
    const { unmount } = render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={lancamentos}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={workShifts}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const customBtn = screen.getByRole('button', { name: 'Personalizado' });
    fireEvent.click(customBtn);

    const startInput = screen.getByLabelText('Data inicial') as HTMLInputElement;
    const endInput = screen.getByLabelText('Data final') as HTMLInputElement;
    expect(startInput).toBeTruthy();
    expect(endInput).toBeTruthy();

    const initialValue = startInput.value;

    // Simulate intermediate/invalid keystrokes emitted while editing <input type="date">
    const t0 = performance.now();
    fireEvent.change(startInput, { target: { value: '0002-12-01' } });
    fireEvent.change(startInput, { target: { value: '0202-12-01' } });
    fireEvent.change(startInput, { target: { value: '20261-12-01' } });
    fireEvent.change(startInput, { target: { value: '' } });
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(1000);

    // Blur restores last committed valid date
    fireEvent.blur(startInput);
    expect(startInput.value).toBe(initialValue);

    // Multi-year custom range also remains instant across tabs
    fireEvent.change(startInput, { target: { value: '2018-01-01' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Categorias' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Turnos' }));
    expect(screen.getByText('Desempenho por Faixa Horária')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Veículos e Combustível' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Calendário' }));

    unmount();

    render(
      <FeatureProvider user={freeUser}>
        <Relatorios
          lancamentos={lancamentos}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={workShifts}
          user={freeUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Personalizado' }));
    expect(screen.getByText(/Período Personalizado/i)).toBeTruthy();
  });

  it('opens mobile filter bottom sheet, applies period and vehicle filters, updates badge count, and resets cleanly', () => {
    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={lancamentos}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={workShifts}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const openFiltersBtn = screen.getByRole('button', { name: 'Abrir filtros' });
    fireEvent.click(openFiltersBtn);

    const dialog = screen.getByRole('dialog', { name: 'Filtrar relatórios' });
    expect(dialog).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Ano inteiro' }));
    const vehicleSelect = screen.getByLabelText('Veículo') as HTMLSelectElement;
    fireEvent.change(vehicleSelect, { target: { value: 'v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));

    expect(screen.queryByRole('dialog', { name: 'Filtrar relatórios' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir filtros (2 ativos)' })).toBeTruthy();

    // Expand & collapse accountant breakdown on mobile
    const detailsToggle = screen.getByRole('button', { name: /Ver detalhamento por categoria/i });
    expect(detailsToggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(detailsToggle);
    expect(
      screen.getByRole('button', { name: /Ocultar detalhamento por categoria/i }).getAttribute('aria-expanded'),
    ).toBe('true');

    // Reopen sheet and reset filters
    fireEvent.click(screen.getByRole('button', { name: 'Abrir filtros (2 ativos)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(screen.getByRole('button', { name: 'Abrir filtros' })).toBeTruthy();
  });

  it('uses combustion vehicle real 12 km/L in Turnos when fleet has an EV recharge and shows Requer 2 cargas 100% for single EV charge', () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const d1 = `${yyyy}-${mm}-05`;
    const d2 = `${yyyy}-${mm}-10`;
    const d3 = `${yyyy}-${mm}-12`;

    const mixedVehicles: Vehicle[] = [
      {
        id: 'v-onix',
        user_id: 'u1',
        name: 'Onix TESTE',
        plate: 'ONX-0001',
        type: 'own',
        vehicle_category: 'car',
        fuel_type: 'flex',
        status: 'active',
        initial_odometer: 50000,
        created_at: `${d1}T08:00:00Z`,
      },
      {
        id: 'v-ev',
        user_id: 'u1',
        name: 'Dolphin Mini',
        plate: 'EVX-0002',
        type: 'own',
        vehicle_category: 'car',
        fuel_type: 'eletrico',
        home_energy_rate: 0.9,
        status: 'active',
        initial_odometer: 1000,
        created_at: `${d1}T08:00:00Z`,
      },
    ];

    const mixedLancamentos: Lancamento[] = [
      {
        id: 'mix-rev',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c1',
        categorias: categorias[0],
        vehicle_id: 'v-onix',
        vehicles: mixedVehicles[0],
        valor: 500,
        data: d2,
        observacao: 'Uber + 99',
        created_at: `${d2}T18:00:00Z`,
      },
      {
        id: 'mix-f1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c2',
        categorias: categorias[1],
        vehicle_id: 'v-onix',
        vehicles: mixedVehicles[0],
        valor: 240,
        data: d1,
        observacao: 'Tanque 1',
        fuel_liters: 40,
        fuel_type: 'gasolina',
        odometer: 50000,
        is_full_tank: true,
        created_at: `${d1}T10:00:00Z`,
      },
      {
        id: 'mix-f2',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c2',
        categorias: categorias[1],
        vehicle_id: 'v-onix',
        vehicles: mixedVehicles[0],
        valor: 240,
        data: d2,
        observacao: 'Tanque 2',
        fuel_liters: 40,
        fuel_type: 'gasolina',
        odometer: 50480,
        is_full_tank: true,
        created_at: `${d2}T10:00:00Z`,
      },
      {
        id: 'mix-ev1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c2',
        categorias: categorias[1],
        vehicle_id: 'v-ev',
        vehicles: mixedVehicles[1],
        valor: 13,
        data: d3,
        observacao: 'Recarga EV',
        fuel_liters: 15,
        fuel_type: 'eletrico',
        odometer: 1200,
        is_full_tank: true,
        created_at: `${d3}T14:00:00Z`,
      },
    ];

    const mixedShifts: WorkShift[] = [
      {
        id: 'mix-s1',
        user_id: 'u1',
        vehicle_id: 'v-onix',
        type: 'work',
        date: d2,
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 50480,
        end_odometer: 50680,
        created_at: `${d2}T08:00:00Z`,
      },
    ];

    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={mixedLancamentos}
          vehicles={mixedVehicles}
          categorias={categorias}
          workShifts={mixedShifts}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Turnos' }));
    expect(screen.getByText(/consumo real de 12,0 km\/L \(tanque cheio\)/i)).toBeTruthy();
    expect(screen.queryByText(/estimativa padrão de 10 km\/L/i)).toBeNull();
    expect(screen.getByText(/Receitas dos turnos − despesas nos dias\/veículos com turno/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Veículos e Combustível' }));
    expect(screen.getByText('Requer 2 cargas 100%')).toBeTruthy();
    expect(screen.queryByText('Sem carga 100%')).toBeNull();
  });

  it('colors negative Lucro por Hora red in Turnos tab', () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const d = `${yyyy}-${mm}-10`;

    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={[
            {
              id: 'neg-rev',
              user_id: 'u1',
              tipo: 'receita',
              categoria_id: 'c1',
              categorias: categorias[0],
              vehicle_id: 'v1',
              vehicles: vehicles[0],
              valor: 200,
              data: d,
              observacao: '',
              created_at: `${d}T10:00:00Z`,
            },
            {
              id: 'neg-exp',
              user_id: 'u1',
              tipo: 'despesa',
              categoria_id: 'c2',
              categorias: categorias[1],
              vehicle_id: 'v1',
              vehicles: vehicles[0],
              valor: 280,
              data: d,
              observacao: '',
              created_at: `${d}T12:00:00Z`,
            },
          ]}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={[
            {
              id: 'neg-s1',
              user_id: 'u1',
              vehicle_id: 'v1',
              type: 'work',
              date: d,
              start_time: '08:00',
              end_time: '16:00',
              start_odometer: 10000,
              end_odometer: 10100,
              created_at: `${d}T08:00:00Z`,
            },
          ]}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Turnos' }));
    const lucroValue = screen.getByText(/-R\$\s*10,00\/h/);
    expect(lucroValue.className).toContain('text-[#EF4444]');
  });

  it('keeps WhatsApp/Importar/Exportar in desktop top bar and renders only Importar/Exportar at bottom on mobile', () => {
    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={lancamentos}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={workShifts}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const desktopActions = screen.getByTestId('desktop-report-actions');
    expect(desktopActions.className).toContain('hidden');
    expect(desktopActions.className).toContain('md:flex');
    expect(within(desktopActions).getByRole('button', { name: 'Copiar resumo para WhatsApp' })).toBeTruthy();
    expect(within(desktopActions).getByRole('button', { name: 'Importar' })).toBeTruthy();
    expect(within(desktopActions).getByRole('button', { name: 'Exportar' })).toBeTruthy();

    const mobileActions = screen.getByTestId('mobile-report-actions');
    expect(mobileActions.className).toContain('md:hidden');
    expect(within(mobileActions).queryByRole('button', { name: /WhatsApp/i })).toBeNull();
    const mobileImportBtn = within(mobileActions).getByRole('button', { name: 'Importar' });
    const mobileExportBtn = within(mobileActions).getByRole('button', { name: 'Exportar' });
    expect(mobileImportBtn).toBeTruthy();
    expect(mobileExportBtn).toBeTruthy();

    // Clicking mobile Exportar opens the export modal
    fireEvent.click(mobileExportBtn);
    expect(screen.getByText('Exportar Relatório')).toBeTruthy();
  });

  it('colors negative Melhor dia red in Calendário tab', () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const d = `${yyyy}-${mm}-10`;

    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={[
            {
              id: 'cal-rev',
              user_id: 'u1',
              tipo: 'receita',
              categoria_id: 'c1',
              categorias: categorias[0],
              vehicle_id: 'v1',
              vehicles: vehicles[0],
              valor: 500,
              data: d,
              observacao: '',
              created_at: `${d}T10:00:00Z`,
            },
            {
              id: 'cal-exp',
              user_id: 'u1',
              tipo: 'despesa',
              categoria_id: 'c2',
              categorias: categorias[1],
              vehicle_id: 'v1',
              vehicles: vehicles[0],
              valor: 543,
              data: d,
              observacao: '',
              created_at: `${d}T12:00:00Z`,
            },
          ]}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={[]}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Calendário' }));
    const bestDayCard = screen.getByText('Melhor dia').parentElement as HTMLElement;
    const bestDayValue = within(bestDayCard).getByText(/-R\$\s*43,00/);
    expect(bestDayValue.className).toContain('text-[#EF4444]');
    expect(bestDayValue.className).not.toContain('text-[#059568]');
  });
});
