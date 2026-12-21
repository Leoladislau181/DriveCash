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

describe('Relatorios cost separation (custo de rodar x custo de ter o veículo)', () => {
  it('displays 3 blocks, allows editing and zeroing paid-off depreciation without changing Saldo, and renders ownership details per vehicle type', () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const d = `${yyyy}-${mm}-05`;
    const nextMonthDate = new Date(yyyy, now.getMonth() + 1, 15);
    const nextInstallmentStr = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-15`;
    const nextRentalDate = new Date(yyyy, now.getMonth() + 1, 5);
    const nextRentalStr = `${nextRentalDate.getFullYear()}-${String(nextRentalDate.getMonth() + 1).padStart(2, '0')}-05`;

    const allCategorias: Categoria[] = [
      ...categorias,
      { id: 'c-maint', user_id: 'u1', nome: 'Manutenção', tipo: 'despesa', is_deductible: true, created_at: `${d}T00:00:00Z` },
      { id: 'c-rent', user_id: 'u1', nome: 'Aluguel', tipo: 'despesa', is_deductible: true, created_at: `${d}T00:00:00Z` },
      { id: 'c-parc', user_id: 'u1', nome: 'Parcela do Veículo', tipo: 'despesa', is_deductible: true, created_at: `${d}T00:00:00Z` },
    ];

    const ownershipVehicles: Vehicle[] = [
      {
        id: 'v-paid',
        user_id: 'u1',
        name: 'Onix Quitado',
        plate: 'QTD-0001',
        type: 'own',
        ownership_type: 'paid_off',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 10000,
        estimated_value: 50000, // 1% = R$ 500
        created_at: `${d}T00:00:00Z`,
      },
      {
        id: 'v-fin',
        user_id: 'u1',
        name: 'HB20 Financiado',
        plate: 'FIN-0002',
        type: 'own',
        ownership_type: 'financed',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 5000,
        installment_value: 1000,
        installments_total: 36,
        installments_paid: 10,
        created_at: `${d}T00:00:00Z`,
      },
      {
        id: 'v-rent',
        user_id: 'u1',
        name: 'Kwid Alugado',
        plate: 'ALU-0003',
        type: 'rented',
        ownership_type: 'rented',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 2000,
        contract_value: 800,
        rental_billing_period: 'monthly',
        contract_km_limit: 4000,
        created_at: `${d}T00:00:00Z`,
      },
    ];

    const periodEntries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: allCategorias[0], vehicle_id: 'v-paid', vehicles: ownershipVehicles[0], valor: 4000, data: d, observacao: 'Uber', created_at: `${d}T09:00:00Z` },
      { id: 'd-fuel', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: allCategorias[1], vehicle_id: 'v-paid', vehicles: ownershipVehicles[0], valor: 700, data: d, observacao: 'Gasolina', created_at: `${d}T10:00:00Z` },
      { id: 'd-maint', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-maint', categorias: allCategorias[2], vehicle_id: 'v-paid', vehicles: ownershipVehicles[0], valor: 300, data: d, observacao: 'Óleo', created_at: `${d}T11:00:00Z` },
      { id: 'd-rent', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-rent', categorias: allCategorias[3], vehicle_id: 'v-rent', vehicles: ownershipVehicles[2], valor: 800, data: d, observacao: 'Aluguel mês', planned_source: 'vehicle_rental', status: 'realized', created_at: `${d}T12:00:00Z` },
      { id: 'd-parc', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: allCategorias[4], vehicle_id: 'v-fin', vehicles: ownershipVehicles[1], valor: 1000, data: d, observacao: 'Parcela 10/36', planned_source: 'vehicle_financing', status: 'realized', created_at: `${d}T13:00:00Z` },
      // Planned next due dates
      { id: 'p-parc', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: allCategorias[4], vehicle_id: 'v-fin', vehicles: ownershipVehicles[1], valor: 1000, data: nextInstallmentStr, observacao: 'Próx parcela', planned_source: 'vehicle_financing', status: 'planned', created_at: `${d}T14:00:00Z` },
      { id: 'p-rent', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-rent', categorias: allCategorias[3], vehicle_id: 'v-rent', vehicles: ownershipVehicles[2], valor: 800, data: nextRentalStr, observacao: 'Próx aluguel', planned_source: 'vehicle_rental', status: 'planned', created_at: `${d}T15:00:00Z` },
    ];

    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={periodEntries}
          vehicles={ownershipVehicles}
          categorias={allCategorias}
          workShifts={[]}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const card = screen.getByTestId('reports-cost-separation');
    expect(within(card).getByTestId('cost-block-ganhos').textContent).toContain('4.000,00');
    expect(within(card).getByTestId('cost-block-rodar').textContent).toContain('1.000,00');
    expect(within(card).getByTestId('cost-block-depreciacao').textContent).toContain('500,00');
    expect(within(card).getByTestId('cost-block-ter').textContent).toContain('2.300,00'); // 800 + 1000 + 500
    const resultsStrip = within(card).getByTestId('reports-results-strip');
    expect(within(resultsStrip).getByTestId('cost-resultado-operacional').textContent).toContain('3.000,00');
    expect(within(resultsStrip).getByTestId('cost-resultado-final').textContent).toContain('700,00');

    // Secondary KPI strip stays lean and Saldo remains realized-only (4000 - 2800 = 1200)
    const secondaryKpis = screen.getByTestId('reports-secondary-kpis');
    expect(secondaryKpis.textContent).toContain('2.800,00');
    expect(secondaryKpis.textContent).toContain('1.200,00');

    // Zero depreciation via button
    fireEvent.click(screen.getByTestId('report-depreciation-zero'));
    expect(within(card).getByTestId('cost-block-depreciacao').textContent).toContain('0,00');
    expect(within(card).getByTestId('cost-block-ter').textContent).toContain('1.800,00');
    expect(within(card).getByTestId('cost-resultado-final').textContent).toContain('1.200,00');
    // Editable input stays visible so user can set a new %
    const depInput = screen.getByTestId('report-depreciation-input') as HTMLInputElement;
    fireEvent.change(depInput, { target: { value: '2' } });
    expect(within(card).getByTestId('cost-block-depreciacao').textContent).toContain('1.000,00');
    expect(within(card).getByTestId('cost-resultado-final').textContent).toContain('200,00');

    // Check per-vehicle ownership details in Veículos e Combustível tab
    fireEvent.click(screen.getByRole('tab', { name: 'Veículos e Combustível' }));
    const paidDetail = screen.getByTestId('vehicle-ownership-mobile-v-paid');
    expect(paidDetail.textContent).toContain('50.000,00');
    expect(paidDetail.textContent).toContain('1.000,00');

    const finDetail = screen.getByTestId('vehicle-ownership-mobile-v-fin');
    expect(finDetail.textContent).toContain('10/36');
    expect(finDetail.textContent).toContain('faltam 26');
    expect(finDetail.textContent).toContain('26.000,00');

    const rentDetail = screen.getByTestId('vehicle-ownership-mobile-v-rent');
    expect(rentDetail.textContent).toContain('800,00');
    expect(rentDetail.textContent).toContain('4.000 km');
  });

  it('renders cleanly when vehicle has no ownership cost and no estimated value', () => {
    const now = new Date();
    const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`;
    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={[
            { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', vehicles: vehicles[0], valor: 1000, data: d, observacao: '', created_at: `${d}T10:00:00Z` },
            { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', vehicles: vehicles[0], valor: 250, data: d, observacao: '', created_at: `${d}T11:00:00Z` },
          ]}
          vehicles={vehicles}
          categorias={categorias}
          workShifts={[]}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const card = screen.getByTestId('reports-cost-separation');
    expect(within(card).getByTestId('cost-block-ter').textContent).toContain('0,00');
    expect(within(card).getByTestId('cost-resultado-operacional').textContent).toContain('750,00');
    expect(within(card).getByTestId('cost-resultado-final').textContent).toContain('750,00');
    expect(screen.queryByTestId('report-depreciation-input')).toBeNull();
  });

  it('shows paid insurance as its own Seg. line inside 3. Custo de ter without double counting', () => {
    const now = new Date();
    const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-05`;
    const catSeguro: Categoria = { id: 'c-seg', user_id: 'u1', nome: 'Seguro', tipo: 'despesa', is_deductible: true, created_at: `${d}T00:00:00Z` };
    render(
      <FeatureProvider user={premiumUser}>
        <Relatorios
          lancamentos={[
            { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', vehicles: vehicles[0], valor: 2000, data: d, observacao: '', status: 'realized', created_at: `${d}T10:00:00Z` },
            { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', vehicles: vehicles[0], valor: 300, data: d, observacao: '', status: 'realized', created_at: `${d}T11:00:00Z` },
            { id: 'd-seg', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-seg', categorias: catSeguro, vehicle_id: 'v1', vehicles: vehicles[0], valor: 400, data: d, observacao: 'Seguro Porto', status: 'realized', planned_source: 'vehicle_insurance', created_at: `${d}T12:00:00Z` },
          ]}
          vehicles={vehicles}
          categorias={[...categorias, catSeguro]}
          workShifts={[]}
          user={premiumUser}
          refetch={() => {}}
        />
      </FeatureProvider>,
    );

    const card = screen.getByTestId('reports-cost-separation');
    expect(within(card).getByTestId('cost-block-rodar').textContent).toContain('300,00');
    expect(within(card).getByTestId('cost-block-seguro').textContent).toContain('400,00');
    expect(within(card).getByTestId('cost-block-ter').textContent).toContain('400,00');
    expect(within(card).getByTestId('cost-resultado-operacional').textContent).toContain('1.700,00');
    expect(within(card).getByTestId('cost-resultado-final').textContent).toContain('1.300,00');
  });
});

