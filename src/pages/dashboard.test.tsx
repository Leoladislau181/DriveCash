import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Dashboard } from './dashboard';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Categoria, Lancamento, Manutencao, User, Vehicle, VehicleInsurance, WorkShift } from '@/types';
import { setMaintenanceAlertsEnabled } from '@/lib/maintenanceAlerts';

beforeEach(() => {
  localStorage.clear();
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
  doc: vi.fn(() => ({ id: 'lan-mock-id' })),
  getDoc: vi.fn(async () => ({ exists: () => false })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn(async () => undefined),
  })),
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

const capturedYAxisProps: Array<{ width?: number; tickFormatter?: (value: number) => string }> = [];

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement<{ width?: number; height?: number }> }) => (
      <div style={{ width: 600, height: 300 }}>
        {React.isValidElement(children) ? React.cloneElement(children, { width: 600, height: 300 }) : children}
      </div>
    ),
    YAxis: (props: Record<string, unknown>) => {
      capturedYAxisProps.push(props as { width?: number; tickFormatter?: (value: number) => string });
      const RealYAxis = actual.YAxis as React.ComponentType<Record<string, unknown>>;
      return <RealYAxis {...props} />;
    },
  };
});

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

  it('pre-fills KM Atual in quick Abastecer modal with current odometer from shifts and validates lower vs equal odometer', async () => {
    const { writeBatch } = await import('firebase/firestore');
    const writeBatchMock = vi.mocked(writeBatch);
    const batchSetMock = vi.fn();
    const batchCommitMock = vi.fn(async () => undefined);
    writeBatchMock.mockImplementation(() => ({
      set: batchSetMock,
      update: vi.fn(),
      delete: vi.fn(),
      commit: batchCommitMock,
    }) as never);

    const onixVehicles: Vehicle[] = [
      {
        ...vehicles[0],
        initial_odometer: 50000,
        fuel_type: 'gasolina',
      },
    ];
    const shiftsWithOdo: WorkShift[] = [
      {
        id: 'ws-1',
        user_id: 'u1',
        vehicle_id: 'v1',
        type: 'work',
        date: '2026-05-01',
        start_time: '08:00',
        end_time: '16:00',
        start_odometer: 50480,
        end_odometer: 50680,
        created_at: '2026-05-01T16:00:00Z',
      },
    ];

    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={onixVehicles}
          categorias={categorias}
          lancamentos={[]}
          manutencoes={[]}
          workShifts={shiftsWithOdo}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Abastecer/i }));

    await waitFor(() => {
      const kmInput = screen.getByLabelText('KM Atual') as HTMLInputElement;
      expect(kmInput.value).toBe('50680');
      expect(screen.getByText(/Atual: 50\.680 km/i)).toBeTruthy();
    });

    const valorInput = screen.getAllByPlaceholderText('R$ 0,00')[0];
    fireEvent.change(valorInput, { target: { value: '10000' } });

    const kmInput = screen.getByLabelText('KM Atual') as HTMLInputElement;
    // Rejects odometer strictly lower than 50680
    fireEvent.change(kmInput, { target: { value: '50600' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Abastecimento' }));

    await waitFor(() => {
      expect(screen.getByText(/não pode ser menor que o último registrado \(50680\)/i)).toBeTruthy();
    });
    expect(batchCommitMock).not.toHaveBeenCalled();

    // Allows odometer equal to current odometer (50680)
    fireEvent.change(kmInput, { target: { value: '50680' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Abastecimento' }));

    await waitFor(() => {
      expect(batchSetMock).toHaveBeenCalledTimes(1);
      expect(batchCommitMock).toHaveBeenCalledTimes(1);
    });
  });

  it('formats Comparativo Mensal Y-axis ticks as readable R$ currency instead of v.0k/v.1k', () => {
    capturedYAxisProps.length = 0;
    const todayStr = new Date().toISOString().slice(0, 10);
    const sampleLancamentos: Lancamento[] = [
      {
        id: 'l-rec',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c1',
        valor: 500,
        data: todayStr,
        observacao: 'Uber',
        created_at: new Date().toISOString(),
      },
      {
        id: 'l-desp',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c2',
        valor: 300,
        data: todayStr,
        observacao: 'Combustível',
        created_at: new Date().toISOString(),
      },
    ];

    const { container } = render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={sampleLancamentos}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const lastYAxis = capturedYAxisProps[capturedYAxisProps.length - 1];
    expect(lastYAxis).toBeTruthy();
    expect(lastYAxis.width).toBeGreaterThanOrEqual(56);
    expect(typeof lastYAxis.tickFormatter).toBe('function');
    expect(lastYAxis.tickFormatter!(0)).toBe('R$ 0');
    expect(lastYAxis.tickFormatter!(300)).toBe('R$ 300');
    expect(lastYAxis.tickFormatter!(500)).toBe('R$ 500');
    expect(lastYAxis.tickFormatter!(1500)).toBe('R$ 1,5k');
    expect(lastYAxis.tickFormatter!(2000)).toBe('R$ 2k');
    expect(container.textContent || '').not.toMatch(/v\.\d+k/);
  });
});

describe('Dashboard upcoming maintenance alerts & browser notifications', () => {
  it('shows upcoming maintenance alert with name, remaining km, Abrir manutenções button, and requests permission ONLY on Ativar avisos click', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const createdNotifications: Array<{ title: string; body?: string }> = [];

    class MockNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn(async () => {
        MockNotification.permission = 'granted';
        return await requestPermission();
      });
      constructor(title: string, options?: NotificationOptions) {
        createdNotifications.push({ title, body: options?.body });
      }
    }

    const originalNotification = (window as { Notification?: unknown }).Notification;
    Object.defineProperty(window, 'Notification', {
      value: MockNotification,
      configurable: true,
      writable: true,
    });

    try {
      const onNavigateToManutencao = vi.fn();
      const soonMaint: Manutencao[] = [
        {
          id: 'm-oil',
          user_id: 'u1',
          vehicle_id: 'v1',
          tipo: 'Troca de Óleo',
          intervalo_km: 10000,
          ultimo_km_realizado: 300, // initial_odometer is 10000 -> next is 10300 -> 300 km left
          aviso_km_antes: 1000,
          created_at: '2026-01-01T00:00:00Z',
        },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={lancamentos}
            manutencoes={soonMaint}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
            onNavigateToManutencao={onNavigateToManutencao}
          />
        </FeatureProvider>,
      );

      // Permission must NOT be requested automatically on mount
      expect(MockNotification.requestPermission).not.toHaveBeenCalled();

      // Alert details & button to open Manutenções
      expect(screen.getByText('Troca de Óleo')).toBeTruthy();
      expect(screen.getByText(/Faltam 300 km\./i)).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /Abrir manutenções/i }));
      expect(onNavigateToManutencao).toHaveBeenCalledTimes(1);

      // Permission requested only after clicking Ativar avisos
      fireEvent.click(screen.getByRole('button', { name: /Ativar avisos/i }));
      await waitFor(() => {
        expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1);
        expect(createdNotifications).toHaveLength(1);
      });
      expect(createdNotifications[0].title).toContain('Troca de Óleo');
      expect(createdNotifications[0].body).toContain('Faltam 300 km');
    } finally {
      Object.defineProperty(window, 'Notification', {
        value: originalNotification,
        configurable: true,
        writable: true,
      });
    }
  });

  it('keeps showing in-app maintenance alert without error when browser lacks Notification API and respects toggle', () => {
    const originalNotification = (window as { Notification?: unknown }).Notification;
    Object.defineProperty(window, 'Notification', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const soonMaint: Manutencao[] = [
        {
          id: 'm-brake',
          user_id: 'u1',
          vehicle_id: 'v1',
          tipo: 'Pastilhas de Freio',
          intervalo_km: 10000,
          ultimo_km_realizado: 400, // next 10400 -> 400 km left
          aviso_km_antes: 500,
          created_at: '2026-01-01T00:00:00Z',
        },
      ];

      const { unmount } = render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={lancamentos}
            manutencoes={soonMaint}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );

      expect(screen.getByText('Pastilhas de Freio')).toBeTruthy();
      expect(screen.getByText(/Faltam 400 km\./i)).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Ativar avisos/i })).toBeNull();

      unmount();

      // When user turns Avisos de manutenção OFF, alert stays hidden
      setMaintenanceAlertsEnabled('u1', false);
      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={lancamentos}
            manutencoes={soonMaint}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );
      expect(screen.queryByTestId('maintenance-alerts-section')).toBeNull();
    } finally {
      Object.defineProperty(window, 'Notification', {
        value: originalNotification,
        configurable: true,
        writable: true,
      });
    }
  });

  it('renders compact single-line mobile banner that expands/collapses on tap, highlights overdue in red, and keeps desktop alerts always visible', () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');

    class MockNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = requestPermission;
    }

    const originalNotification = (window as { Notification?: unknown }).Notification;
    Object.defineProperty(window, 'Notification', {
      value: MockNotification,
      configurable: true,
      writable: true,
    });

    try {
      const fanVehicles: Vehicle[] = [
        {
          ...vehicles[0],
          id: 'v-fan',
          name: 'Fan 160',
          initial_odometer: 20000,
        },
      ];
      const alertsMaint: Manutencao[] = [
        {
          id: 'm-overdue',
          user_id: 'u1',
          vehicle_id: 'v-fan',
          tipo: 'Troca de Óleo',
          intervalo_km: 1000,
          ultimo_km_realizado: 18900, // next 19900 -> -100 km overdue
          aviso_km_antes: 500,
          created_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'm-soon',
          user_id: 'u1',
          vehicle_id: 'v-fan',
          tipo: 'Relação',
          intervalo_km: 15000,
          ultimo_km_realizado: 5300, // next 20300 -> 300 km left
          aviso_km_antes: 500,
          created_at: '2026-01-01T00:00:00Z',
        },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={fanVehicles}
            categorias={categorias}
            lancamentos={lancamentos}
            manutencoes={alertsMaint}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
            onNavigateToManutencao={vi.fn()}
          />
        </FeatureProvider>,
      );

      // Mobile summary toggle is rendered inside sm:hidden wrapper, starts collapsed, highlights overdue in red
      const mobileToggle = screen.getByTestId('mobile-maintenance-summary-toggle');
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('false');
      expect(mobileToggle.textContent).toContain('2 manutenções (1 vencida)');
      expect(mobileToggle.className).toContain('bg-red-50');
      expect(screen.queryByTestId('mobile-maintenance-expanded')).toBeNull();

      // Desktop layout stays visible on >= sm with full cards & buttons
      const desktopAlerts = screen.getByTestId('desktop-maintenance-alerts');
      expect(desktopAlerts.className).toContain('hidden sm:grid');
      expect(desktopAlerts.textContent).toContain('Troca de Óleo');
      expect(desktopAlerts.textContent).toContain('Relação');

      // Tapping mobile bar expands details, buttons, and Ativar avisos inside mobile-maintenance-expanded
      fireEvent.click(mobileToggle);
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('true');
      const mobileExpanded = screen.getByTestId('mobile-maintenance-expanded');
      expect(mobileExpanded.textContent).toContain('Troca de Óleo');
      expect(mobileExpanded.textContent).toContain('Relação');
      expect(mobileExpanded.textContent).toContain('Abrir manutenções');
      expect(mobileExpanded.textContent).toContain('Realizar');
      expect(mobileExpanded.textContent).toContain('Ativar avisos');

      // Tapping again collapses it
      fireEvent.click(mobileToggle);
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByTestId('mobile-maintenance-expanded')).toBeNull();
    } finally {
      Object.defineProperty(window, 'Notification', {
        value: originalNotification,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe('Dashboard planned vs realized balances and upcoming alert', () => {
  it('shows Saldo atual from realized only, Saldo previsto do mês separately, and hides upcoming alert when empty', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    try {
      const ym = '2026-12';
      const entries: Lancamento[] = [
        {
          id: 'r1',
          user_id: 'u1',
          tipo: 'receita',
          categoria_id: 'c1',
          valor: 1000,
          data: `${ym}-05`,
          observacao: 'Corridas',
          created_at: `${ym}-05T10:00:00Z`,
        },
        {
          id: 'p1',
          user_id: 'u1',
          tipo: 'despesa',
          categoria_id: 'c2',
          valor: 400,
          data: `${ym}-28`,
          observacao: 'Parcela longe',
          status: 'planned',
          created_at: `${ym}-05T11:00:00Z`,
        },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );

      const saldoCard = screen.getByTestId('dashboard-card-saldo');
      expect(saldoCard.textContent).toContain('Saldo atual');
      expect(saldoCard.textContent).toContain('1.000,00');
      expect(saldoCard.textContent).not.toContain('Previsto');
      expect(saldoCard.textContent).not.toContain('600,00');
      expect(screen.queryByTestId('dashboard-upcoming-planned')).toBeNull();

      const strip = screen.getByTestId('dashboard-planned-strip');
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('400,00');
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('600,00');
      expect(strip.textContent).not.toContain('A receber');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not show the separate 7-day planned banner when a planned entry is due within 7 days — only the unified A pagar strip appears', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    try {
      const onNavigate = vi.fn();
      const entries: Lancamento[] = [
        {
          id: 'r-realized',
          user_id: 'u1',
          tipo: 'receita',
          categoria_id: 'c1',
          categorias: categorias[0],
          valor: 1000,
          data: '2026-12-05',
          observacao: 'Corridas',
          status: 'realized',
          created_at: '2026-12-05T10:00:00Z',
        },
        {
          id: 'p-soon',
          user_id: 'u1',
          tipo: 'despesa',
          categoria_id: 'c2',
          valor: 350,
          data: '2026-12-13', // 3 days from Dec 10 (within 7 days)
          observacao: 'Aluguel semanal Kwid',
          status: 'planned',
          created_at: '2026-12-01T10:00:00Z',
        },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
            onNavigate={onNavigate}
          />
        </FeatureProvider>,
      );

      // No separate top 7-day banner
      expect(screen.queryByTestId('dashboard-upcoming-planned')).toBeNull();
      expect(screen.queryByText(/nos próximos 7 dias/i)).toBeNull();

      // Only the unified A pagar strip below the summary cards
      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('350,00');
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('650,00');
      expect(screen.getByTestId('planned-strip-help-button')).toBeTruthy();
      expect(onNavigate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the dedicated (?) modal of the A pagar strip listing expenses and incomes separately with matching totals and closes without navigating', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    try {
      const onNavigate = vi.fn();
      const entries: Lancamento[] = [
        { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: '2026-12-05', observacao: '', status: 'realized', created_at: '2026-12-05T10:00:00Z' },
        { id: 'p-exp-1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 350, data: '2026-12-13', observacao: 'Aluguel Kwid', status: 'planned', created_at: '2026-12-06T10:00:00Z' },
        { id: 'p-exp-2', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 150, data: '2026-12-20', observacao: 'Seguro Onix', status: 'planned', created_at: '2026-12-06T11:00:00Z' },
        { id: 'p-inc-1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 200, data: '2026-12-18', observacao: 'Bônus app', status: 'planned', created_at: '2026-12-06T12:00:00Z' },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
            onNavigate={onNavigate}
          />
        </FeatureProvider>,
      );

      // Strip totals: A pagar = 500, A receber = 200, Saldo previsto = 1000 + 200 - 500 = 700
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('500,00');
      expect(screen.getByTestId('planned-strip-a-receber').textContent).toContain('200,00');
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('700,00');

      // Open strip's own ? modal — distinct from saldo-help-dialog
      expect(screen.queryByTestId('planned-help-dialog')).toBeNull();
      fireEvent.click(screen.getByTestId('planned-strip-help-button'));
      expect(onNavigate).not.toHaveBeenCalled();
      expect(screen.queryByTestId('saldo-help-dialog')).toBeNull();

      const dialog = screen.getByTestId('planned-help-dialog');
      expect(screen.getByTestId('planned-help-despesas-section')).toBeTruthy();
      expect(screen.getByTestId('planned-help-receitas-section')).toBeTruthy();

      expect(screen.getByTestId('planned-help-item-p-exp-1').textContent).toContain('Aluguel Kwid');
      expect(screen.getByTestId('planned-help-item-p-exp-1').textContent).toContain('13/12/2026');
      expect(screen.getByTestId('planned-help-item-p-exp-1').textContent).toContain('350,00');

      expect(screen.getByTestId('planned-help-item-p-exp-2').textContent).toContain('Seguro Onix');
      expect(screen.getByTestId('planned-help-item-p-exp-2').textContent).toContain('20/12/2026');
      expect(screen.getByTestId('planned-help-item-p-exp-2').textContent).toContain('150,00');

      expect(screen.getByTestId('planned-help-item-p-inc-1').textContent).toContain('Bônus app');
      expect(screen.getByTestId('planned-help-item-p-inc-1').textContent).toContain('18/12/2026');
      expect(screen.getByTestId('planned-help-item-p-inc-1').textContent).toContain('200,00');

      expect(screen.getByTestId('planned-help-total-a-pagar').textContent).toContain('500,00');
      expect(screen.getByTestId('planned-help-total-a-receber').textContent).toContain('200,00');
      expect(screen.getByTestId('planned-help-saldo-previsto').textContent).toContain('700,00');
      expect(dialog.textContent).toContain('Despesas previstas');
      expect(dialog.textContent).toContain('Receitas previstas');

      // Close returns to Início without navigating
      fireEvent.click(screen.getByTestId('planned-help-close-button'));
      expect(screen.queryByTestId('planned-help-dialog')).toBeNull();
      expect(onNavigate).not.toHaveBeenCalled();

      // Saldo atual ? remains separate and unchanged
      fireEvent.click(screen.getByTestId('saldo-help-button'));
      expect(screen.getByTestId('saldo-help-dialog')).toBeTruthy();
      expect(screen.queryByTestId('planned-help-dialog')).toBeNull();
      expect(screen.getByTestId('saldo-help-saldo-atual').textContent).toContain('1.000,00');
      expect(screen.getByTestId('saldo-help-previsto').textContent).toContain('700,00');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Dashboard streamlined Saldo atual card', () => {
  it('shows only Saldo atual, ?, and Extrato when there is no different projected balance and no custo de ter', () => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
      { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 300, data: `${ym}-06`, observacao: '', created_at: `${ym}-06T10:00:00Z` },
    ];

    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={entries}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    expect(saldoCard.textContent).toContain('Saldo atual');
    expect(saldoCard.textContent).toContain('700,00');
    expect(screen.queryByTestId('dashboard-planned-strip')).toBeNull();
    expect(screen.queryByTestId('dashboard-projected-balance')).toBeNull();
    expect(saldoCard.textContent).not.toContain('Previsto');
    expect(saldoCard.textContent).not.toContain('A pagar');
    expect(screen.queryByTestId('dashboard-ownership-result')).toBeNull();
    expect(saldoCard.textContent).not.toContain('Operacional');
    expect(saldoCard.textContent).not.toContain('Final:');
    expect(screen.getByTestId('saldo-help-button')).toBeTruthy();

    const extratoFooter = screen.getByTestId('saldo-extrato-footer');
    expect(extratoFooter.textContent).toContain('Extrato');
    expect(extratoFooter.className).not.toContain('absolute');
  });

  it('shows planned expenses and incomes in a separate compact strip below summary cards without putting them inside Saldo atual', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    try {
      const ym = '2026-12';
      const onNavigate = vi.fn();
      const entries: Lancamento[] = [
        { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
        { id: 'p-exp', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 250, data: `${ym}-25`, observacao: 'Previsto', status: 'planned', created_at: `${ym}-06T10:00:00Z` },
        { id: 'p-inc', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 400, data: `${ym}-26`, observacao: 'Repasse', status: 'planned', created_at: `${ym}-06T11:00:00Z` },
      ];

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
            onNavigate={onNavigate}
          />
        </FeatureProvider>,
      );

      const saldoCard = screen.getByTestId('dashboard-card-saldo');
      expect(saldoCard.textContent).toContain('1.000,00');
      expect(saldoCard.textContent).not.toContain('Previsto');
      expect(saldoCard.textContent).not.toContain('A pagar');
      expect(saldoCard.textContent).not.toContain('A receber');
      expect(saldoCard.textContent).not.toContain('Operacional');
      expect(saldoCard.textContent).not.toContain('Final:');
      expect(screen.queryByTestId('dashboard-projected-balance')).toBeNull();
      expect(screen.queryByTestId('dashboard-ownership-result')).toBeNull();

      // Strip renders outside and after dashboard-summary-grid
      const grid = screen.getByTestId('dashboard-summary-grid');
      const strip = screen.getByTestId('dashboard-planned-strip');
      expect(grid.contains(strip)).toBe(false);
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('250,00');
      expect(screen.getByTestId('planned-strip-a-receber').textContent).toContain('400,00');
      // Saldo previsto = 1000 + 400 - 250 = 1150
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('1.150,00');

      // Help modal shows all aligned values including A pagar, A receber, and Saldo previsto
      fireEvent.click(screen.getByTestId('saldo-help-button'));
      expect(screen.getByTestId('saldo-help-saldo-atual').textContent).toContain('1.000,00');
      expect(screen.getByTestId('saldo-help-a-pagar').textContent).toContain('250,00');
      expect(screen.getByTestId('saldo-help-a-receber').textContent).toContain('400,00');
      expect(screen.getByTestId('saldo-help-previsto').textContent).toContain('1.150,00');
      expect(screen.getByTestId('saldo-help-custo-ter').textContent).toContain('0,00');
      expect(screen.getByTestId('saldo-help-operacional').textContent).toContain('1.000,00');
      expect(screen.getByTestId('saldo-help-final').textContent).toContain('1.000,00');
      expect(screen.getByTestId('saldo-help-dialog').textContent).not.toMatch(/deprecia/i);
      expect(onNavigate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismisses the planned strip for the current day and reappears next day, on new planned entry, or when one is due within 3 days', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12, 0, 0));
    try {
      const onNavigate = vi.fn();
      const ym = '2026-12';
      const initialEntries: Lancamento[] = [
        { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
        { id: 'p-far', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 300, data: `${ym}-25`, observacao: 'Conta longe', status: 'planned', created_at: `${ym}-05T11:00:00Z` },
      ];

      const renderDashboard = (entries: Lancamento[]) =>
        render(
          <FeatureProvider user={baseUser}>
            <Dashboard
              user={baseUser}
              vehicles={vehicles}
              categorias={categorias}
              lancamentos={entries}
              manutencoes={[]}
              workShifts={workShifts}
              calculatorGoals={[]}
              refetch={vi.fn()}
              onNavigate={onNavigate}
            />
          </FeatureProvider>,
        );

      // Dismiss on Dec 10
      const first = renderDashboard(initialEntries);
      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      fireEvent.click(screen.getByTestId('dashboard-planned-strip-close'));
      expect(onNavigate).not.toHaveBeenCalled();
      expect(screen.queryByTestId('dashboard-planned-strip')).toBeNull();
      first.unmount();

      // Remount same day with same entries -> stays hidden
      const sameDay = renderDashboard(initialEntries);
      expect(screen.queryByTestId('dashboard-planned-strip')).toBeNull();
      sameDay.unmount();

      // Same day, a NEW planned entry appears -> reappears
      const withNewEntry: Lancamento[] = [
        ...initialEntries,
        { id: 'p-new', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 150, data: `${ym}-28`, observacao: 'Nova conta', status: 'planned', created_at: `${ym}-10T12:00:00Z` },
      ];
      const newEntryRender = renderDashboard(withNewEntry);
      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('450,00');
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('550,00');
      newEntryRender.unmount();

      // Same day, dismissed again, then a planned entry is due within 3 days (Dec 12) -> reappears even though closed today
      const withUrgentEntry: Lancamento[] = [
        { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
        { id: 'p-far', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 300, data: `${ym}-12`, observacao: 'Vence logo', status: 'planned', created_at: `${ym}-05T11:00:00Z` },
      ];
      const urgentRender = renderDashboard(withUrgentEntry);
      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      urgentRender.unmount();

      // Next day (Dec 11) with non-urgent entry -> reappears
      vi.setSystemTime(new Date(2026, 11, 11, 9, 0, 0));
      const nextDay = renderDashboard(initialEntries);
      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      nextDay.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores estimated depreciation on Dashboard: paid-off vehicle with estimated value shows no Final badge and no depreciation inside help modal', () => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const onNavigate = vi.fn();
    const paidOffVehicles: Vehicle[] = [
      {
        ...vehicles[0],
        ownership_type: 'paid_off',
        estimated_value: 50000, // depreciation is shown on Veículos, NOT on Início
      },
    ];
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 3000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
      { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 1000, data: `${ym}-06`, observacao: '', created_at: `${ym}-06T10:00:00Z` },
    ];

    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={paidOffVehicles}
          categorias={categorias}
          lancamentos={entries}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
          onNavigate={onNavigate}
        />
      </FeatureProvider>,
    );

    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    expect(saldoCard.textContent).toContain('2.000,00');
    expect(screen.queryByTestId('dashboard-projected-balance')).toBeNull();
    expect(screen.queryByTestId('dashboard-ownership-result')).toBeNull();
    expect(saldoCard.textContent).not.toContain('Operacional');
    expect(saldoCard.textContent).not.toContain('Final:');
    expect(saldoCard.textContent).not.toMatch(/deprecia/i);

    const extratoFooter = screen.getByTestId('saldo-extrato-footer');
    expect(extratoFooter.textContent).toContain('Extrato');
    expect(extratoFooter.className).not.toContain('absolute');
    expect(Array.from(saldoCard.children).indexOf(extratoFooter)).toBeGreaterThan(0);

    // Help modal opens without navigating and contains NO depreciation estimate
    expect(screen.queryByTestId('saldo-help-dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('saldo-help-button'));
    expect(onNavigate).not.toHaveBeenCalled();

    const helpDialog = screen.getByTestId('saldo-help-dialog');
    expect(screen.getByTestId('saldo-help-saldo-atual').textContent).toContain('2.000,00');
    expect(screen.getByTestId('saldo-help-a-pagar').textContent).toContain('0,00');
    expect(screen.getByTestId('saldo-help-previsto').textContent).toContain('2.000,00');
    expect(screen.getByTestId('saldo-help-custo-ter').textContent).toContain('0,00');
    expect(screen.getByTestId('saldo-help-operacional').textContent).toContain('2.000,00');
    expect(screen.getByTestId('saldo-help-final').textContent).toContain('2.000,00');
    expect(helpDialog.textContent).toContain('A pagar no mês');
    expect(helpDialog.textContent).toContain('Saldo previsto');
    expect(helpDialog.textContent).toContain('Custo de ter o veículo');
    expect(helpDialog.textContent).toContain('Resultado operacional');
    expect(helpDialog.textContent).toContain('Resultado final');
    expect(helpDialog.textContent).not.toMatch(/deprecia/i);

    // Closing the help modal does not navigate to extrato
    fireEvent.click(screen.getByRole('button', { name: 'Fechar janela' }));
    expect(screen.queryByTestId('saldo-help-dialog')).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('hides Final badge when a paid financing installment is already inside Saldo atual (Final === Saldo atual), while ? still shows all numbers', () => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const financedVehicles: Vehicle[] = [
      {
        ...vehicles[0],
        id: 'v-fin',
        name: 'HB20 Financiado',
        ownership_type: 'financed',
        installment_value: 1200,
        installments_total: 48,
        installments_paid: 12,
      },
    ];
    const allCategorias: Categoria[] = [
      ...categorias,
      { id: 'c-parc', user_id: 'u1', nome: 'Parcela do veículo', tipo: 'despesa', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
    ];
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: allCategorias[0], vehicle_id: 'v-fin', valor: 4000, data: `${ym}-05`, observacao: '', created_at: `${ym}-05T10:00:00Z` },
      { id: 'd-fuel', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: allCategorias[1], vehicle_id: 'v-fin', valor: 800, data: `${ym}-06`, observacao: '', created_at: `${ym}-06T10:00:00Z` },
      { id: 'd-parc', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: allCategorias[2], vehicle_id: 'v-fin', valor: 1200, data: `${ym}-10`, observacao: 'Parcela 12/48', status: 'realized', planned_source: 'vehicle_financing', created_at: `${ym}-10T10:00:00Z` },
    ];

    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={financedVehicles}
          categorias={allCategorias}
          lancamentos={entries}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    // Saldo atual = 4000 - 800 - 1200 = 2000; Final = 2000 (equal -> badge hidden)
    expect(saldoCard.textContent).toContain('2.000,00');
    expect(screen.queryByTestId('dashboard-ownership-result')).toBeNull();
    expect(saldoCard.textContent).not.toContain('Final:');
    expect(saldoCard.textContent).not.toContain('Operacional');

    // Help modal still shows every number cleanly
    fireEvent.click(screen.getByTestId('saldo-help-button'));
    expect(screen.getByTestId('saldo-help-saldo-atual').textContent).toContain('2.000,00');
    expect(screen.getByTestId('saldo-help-a-pagar').textContent).toContain('0,00');
    expect(screen.getByTestId('saldo-help-previsto').textContent).toContain('2.000,00');
    expect(screen.getByTestId('saldo-help-custo-ter').textContent).toContain('1.200,00');
    expect(screen.getByTestId('saldo-help-operacional').textContent).toContain('3.200,00');
    expect(screen.getByTestId('saldo-help-final').textContent).toContain('2.000,00');
  });

  it('keeps EXTRATO in its own non-overlapping footer row and hides Previsto/Final when empty', () => {
    render(
      <FeatureProvider user={baseUser}>
        <Dashboard
          user={baseUser}
          vehicles={vehicles}
          categorias={categorias}
          lancamentos={[]}
          manutencoes={[]}
          workShifts={workShifts}
          calculatorGoals={[]}
          refetch={vi.fn()}
        />
      </FeatureProvider>,
    );

    const saldoCard = screen.getByTestId('dashboard-card-saldo');
    expect(saldoCard.textContent).toContain('Saldo atual');
    expect(saldoCard.textContent).toContain('0,00');
    expect(screen.queryByTestId('dashboard-projected-balance')).toBeNull();
    expect(screen.queryByTestId('dashboard-ownership-result')).toBeNull();

    const extratoFooter = screen.getByTestId('saldo-extrato-footer');
    expect(extratoFooter.textContent).toContain('Extrato');
    expect(extratoFooter.className).not.toContain('absolute');
  });
});

describe('Dashboard insurance renewal alerts and planned insurance', () => {
  it('shows compact renewal banner within 7 days of end_date, hides when no end_date, and shows unpaid insurance in A pagar only', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
    try {
      const onNavigateToSeguros = vi.fn();
      const urgentIns: VehicleInsurance = {
        id: 'ins-urgent',
        user_id: 'u1',
        vehicle_id: 'v1',
        insurer: 'Porto Seguro',
        billing_type: 'annual_installments',
        annual_total: 4800,
        installments_count: 12,
        due_day: 10,
        start_date: '2025-12-20',
        end_date: '2026-12-20', // 5 days remaining
        status: 'active',
        created_at: '2025-12-20T00:00:00Z',
      };
      const noEndIns: VehicleInsurance = {
        id: 'ins-no-end',
        user_id: 'u1',
        vehicle_id: 'v1',
        insurer: 'Azul',
        billing_type: 'monthly_recurring',
        monthly_amount: 400,
        due_day: 10,
        start_date: '2026-01-01',
        status: 'active',
        created_at: '2026-01-01T00:00:00Z',
      };
      const entries: Lancamento[] = [
        { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: categorias[0], vehicle_id: 'v1', valor: 1000, data: '2026-12-05', observacao: '', status: 'realized', created_at: '2026-12-05T10:00:00Z' },
        { id: 'plan_ins_1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c2', categorias: categorias[1], vehicle_id: 'v1', valor: 400, data: '2026-12-25', observacao: 'Seguro Porto Seguro', status: 'planned', planned_source: 'vehicle_insurance', planned_key: 'insurance_ins-urgent_2026-12', created_at: '2026-12-01T10:00:00Z' },
      ];

      const first = render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            insurances={[urgentIns]}
            onNavigateToSeguros={onNavigateToSeguros}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );

      // Banner visible for 5 days left
      const banner = screen.getByTestId('insurance-renewal-alerts-section');
      expect(banner.textContent).toContain('Porto Seguro');
      expect(banner.textContent).toContain('Vence em 5 dias');
      fireEvent.click(screen.getByTestId('open-seguros-from-alert-btn'));
      expect(onNavigateToSeguros).toHaveBeenCalledTimes(1);

      // Unpaid insurance appears in A pagar without reducing Saldo atual
      expect(screen.getByTestId('dashboard-card-saldo').textContent).toContain('1.000,00');
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('400,00');
      expect(screen.getByTestId('planned-strip-saldo-previsto').textContent).toContain('600,00');
      first.unmount();

      // Monthly recurring without end_date shows NO banner
      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={entries}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            insurances={[noEndIns]}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );
      expect(screen.queryByTestId('insurance-renewal-alerts-section')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the planned strip on Início on 2026-12-22 when the 2026-12-05 planned installment (R$ 1.284,57) is present', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
    try {
      const decInstallment: Lancamento = {
        id: 'plan_fin_v-fin-real_2026-12-05',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-parc',
        categorias: {
          id: 'c-parc',
          user_id: 'u1',
          nome: 'Parcela do veículo',
          tipo: 'despesa',
          is_system_default: true,
          created_at: '2026-01-01T00:00:00Z',
        },
        vehicle_id: 'v-fin-real',
        valor: 1284.57,
        data: '2026-12-05',
        observacao: 'Parcela 24/36 - Onix Financiado',
        status: 'planned',
        planned_source: 'vehicle_financing',
        planned_key: 'financing_v-fin-real_2026-12-05',
        created_at: '2026-12-22T12:00:00Z',
      };

      render(
        <FeatureProvider user={baseUser}>
          <Dashboard
            user={baseUser}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={[decInstallment]}
            manutencoes={[]}
            workShifts={workShifts}
            calculatorGoals={[]}
            refetch={vi.fn()}
          />
        </FeatureProvider>,
      );

      expect(screen.getByTestId('dashboard-planned-strip')).toBeTruthy();
      expect(screen.getByTestId('planned-strip-a-pagar').textContent).toContain('1.284,57');
    } finally {
      vi.useRealTimers();
    }
  });
});


