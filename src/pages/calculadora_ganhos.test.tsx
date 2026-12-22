import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CalculadoraGanhos } from './calculadora_ganhos';
import { CalculatorGoal, Lancamento, User, Vehicle, VehicleInsurance } from '@/types';

const mockAddDoc = vi.fn(async (..._args: unknown[]) => ({ id: 'new-goal' }));
const mockDeleteDoc = vi.fn(async (..._args: unknown[]) => {});
let mockStoredGoals: CalculatorGoal[] = [];

afterEach(() => {
  cleanup();
  mockAddDoc.mockClear();
  mockDeleteDoc.mockClear();
  mockStoredGoals = [];
});

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
}));

vi.mock('firebase/firestore', () => ({
  addDoc: (...args: unknown[]) => mockAddDoc(...args),
  collection: vi.fn(),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  doc: vi.fn((_db, _col, id) => ({ id })),
  getDocs: vi.fn(async () => ({
    docs: mockStoredGoals.map((g) => ({
      id: g.id,
      data: () => ({ ...g }),
    })),
  })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  where: vi.fn(),
}));

const user: User = {
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Motorista Teste',
  premium_until: '2099-12-31T23:59:59Z',
};

const vehicle: Vehicle = {
  id: 'v1',
  user_id: 'u1',
  name: 'Onix TESTE',
  plate: 'ABC-1234',
  type: 'own',
  vehicle_category: 'car',
  status: 'active',
  initial_odometer: 50000,
  maintenance_reserve: 0.15,
  created_at: '2026-01-01T00:00:00Z',
};

describe('CalculadoraGanhos goals', () => {
  it('shows 0% instead of -100% on an active goal without period activity and requires confirmation before deleting', async () => {
    const today = new Date();
    const startStr = new Date(today.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const endStr = new Date(today.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    mockStoredGoals = [
      {
        id: 'goal-1',
        user_id: 'u1',
        vehicle_id: 'v1',
        mode: 'weekly',
        days_per_week: 5,
        km_per_day: 100,
        profit_goal: 1000,
        fuel_price: 6,
        consumption: 12,
        other_fixed: 200,
        min_price_per_km: 2.5,
        total_revenue_needed: 1450,
        daily_gross_target: 290,
        start_date: startStr,
        end_date: endStr,
        created_at: `${startStr}T08:00:00Z`,
      },
    ];

    const lancamentos: Lancamento[] = [];

    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[vehicle]}
        lancamentos={lancamentos}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    expect(await screen.findByText('0%')).toBeTruthy();
    expect(screen.queryByText('-100%')).toBeNull();

    // Clicking trash opens confirmation modal instead of deleting immediately
    const deleteBtn = screen.getByRole('button', { name: /Excluir meta Onix TESTE/i });
    fireEvent.click(deleteBtn);

    expect(mockDeleteDoc).not.toHaveBeenCalled();
    expect(screen.getByText(/Tem certeza que deseja excluir esta meta/i)).toBeTruthy();

    // Cancel keeps goal
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(mockDeleteDoc).not.toHaveBeenCalled();

    // Re-open and confirm deletes goal
    fireEvent.click(screen.getByRole('button', { name: /Excluir meta Onix TESTE/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir Meta' }));

    await waitFor(() => {
      expect(mockDeleteDoc).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the goal start-date dialog open on date selection, updates Início/Término accurately, and saves chosen dates', async () => {
    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[vehicle]}
        lancamentos={[]}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    const activateBtn = await screen.findByRole('button', { name: 'ATIVAR META' });
    fireEvent.click(activateBtn);

    expect(screen.getByText('Quando a meta começa?')).toBeTruthy();
    expect(screen.getByText(/Você pode escolher qualquer dia da semana/i)).toBeTruthy();

    const dateInput = screen.getByLabelText('Data de Início') as HTMLInputElement;
    // Simulate clicking inside the date input wrapper (must not close modal)
    fireEvent.mouseDown(dateInput);
    fireEvent.click(dateInput);
    expect(screen.getByText('Quando a meta começa?')).toBeTruthy();

    // Change date to 2026-12-20 and verify exact summary without shifting or closing
    fireEvent.change(dateInput, { target: { value: '2026-12-20' } });
    expect(screen.getByText('Quando a meta começa?')).toBeTruthy();
    expect(dateInput.value).toBe('2026-12-20');
    expect(screen.getByText(/20\/12\/2026/)).toBeTruthy();
    expect(screen.getByText(/26\/12\/2026/)).toBeTruthy();

    // Empty/invalid date disables confirmation without crashing or closing modal
    fireEvent.change(dateInput, { target: { value: '' } });
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar e Ativar' }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    expect(screen.getAllByText('Data inválida')).toHaveLength(2);

    // Restore 2026-12-20 and confirm
    fireEvent.change(dateInput, { target: { value: '2026-12-20' } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });
    const savedPayload = mockAddDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(savedPayload.start_date).toBe('2026-12-20');
    expect(savedPayload.end_date).toBe('2026-12-26');
  });

  it('auto-fills vehicle cost for rented (weekly/monthly), financed, and paid_off with zeroable depreciation and editable maintenance reserve', async () => {
    const rentedVehicle: Vehicle = {
      ...vehicle,
      id: 'v-rent',
      name: 'Kwid Alugado',
      type: 'rented',
      ownership_type: 'rented',
      contract_value: 700,
      rental_billing_period: 'weekly',
    };

    const { unmount } = render(
      <CalculadoraGanhos
        user={user}
        vehicles={[rentedVehicle]}
        lancamentos={[]}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    const rentCostInput = (await screen.findByTestId('calc-vehicle-cost-input')) as HTMLInputElement;
    expect(screen.getByText('Aluguel (por semana)')).toBeTruthy();
    expect(rentCostInput.value).toContain('700,00');
    expect((screen.getByTestId('calc-maintenance-reserve-input') as HTMLInputElement).value).toContain('0,00');

    // Switch to monthly -> 700 / 7 * 30 = 3.000,00
    fireEvent.click(screen.getByRole('button', { name: 'Mensal' }));
    expect(screen.getByText('Aluguel (por mês)')).toBeTruthy();
    expect(rentCostInput.value).toContain('3.000,00');
    expect(screen.queryByText('Consumo Médio')).toBeNull();
    unmount();

    const financedVehicle: Vehicle = {
      ...vehicle,
      id: 'v-fin',
      name: 'HB20 Financiado',
      type: 'own',
      ownership_type: 'financed',
      installment_value: 1500,
      maintenance_reserve: 0.2,
    };
    const { unmount: unmountFin } = render(
      <CalculadoraGanhos
        user={user}
        vehicles={[financedVehicle]}
        lancamentos={[]}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );
    expect(await screen.findByText('Parcela (rateio semanal)')).toBeTruthy();
    expect((screen.getByTestId('calc-vehicle-cost-input') as HTMLInputElement).value).toContain('350,00');
    expect((screen.getByTestId('calc-maintenance-reserve-input') as HTMLInputElement).value).toContain('0,20');
    unmountFin();

    const paidOffVehicle: Vehicle = {
      ...vehicle,
      id: 'v-paid',
      name: 'Corolla Quitado',
      type: 'own',
      ownership_type: 'paid_off',
      estimated_value: 60000,
      maintenance_reserve: 0.15,
    };
    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[paidOffVehicle]}
        lancamentos={[]}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );
    expect(await screen.findByText('Depreciação estimada (rateio semanal)')).toBeTruthy();
    const depPercentInput = screen.getByTestId('calc-depreciation-percent-input') as HTMLInputElement;
    expect(depPercentInput.value).toBe('1');
    // 1% of 60000 = 600/month -> 140/week
    const paidCostInput = screen.getByTestId('calc-vehicle-cost-input') as HTMLInputElement;
    expect(paidCostInput.value).toContain('140,00');

    // Zeroing depreciation sets estimated depreciation cost to R$ 0,00
    fireEvent.change(depPercentInput, { target: { value: '0' } });
    expect(paidCostInput.value).toContain('0,00');

    // Verify separate break-even and target price cards and no duplicated Consumo Médio
    expect(screen.getByTestId('break-even-card').textContent).toContain('Custo de equilíbrio por km');
    expect(screen.getByTestId('target-price-card').textContent).toContain('Preço-alvo por km');
    expect(screen.queryByText('Consumo Médio')).toBeNull();
  });

  it('supports flex fuel switching keeping separate editable price and consumption and saves snapshot fields', async () => {
    const flexVehicle: Vehicle = {
      ...vehicle,
      id: 'v-flex',
      name: 'Argo Flex',
      fuel_type: 'flex',
      estimated_value: 60000,
      maintenance_reserve: 0.15,
    };

    const refuels: Lancamento[] = [
      {
        id: 'f1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v-flex',
        valor: 240,
        data: '2026-12-10',
        observacao: 'Gasolina',
        fuel_liters: 40,
        fuel_price_per_liter: 6.0,
        fuel_type: 'gasolina',
        odometer: 50000,
        is_full_tank: true,
        created_at: '2026-12-10T00:00:00Z',
      },
      {
        id: 'f2',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c1',
        vehicle_id: 'v-flex',
        valor: 160,
        data: '2026-12-12',
        observacao: 'Etanol',
        fuel_liters: 40,
        fuel_price_per_liter: 4.0,
        fuel_type: 'etanol',
        odometer: 50400,
        is_full_tank: true,
        created_at: '2026-12-12T00:00:00Z',
      },
    ];

    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[flexVehicle]}
        lancamentos={refuels}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    const priceInput = (await screen.findByTestId('calc-fuel-price-input')) as HTMLInputElement;
    const consInput = screen.getByTestId('calc-consumption-input') as HTMLInputElement;
    expect(priceInput.value).toContain('6,00');

    // Edit gasolina price and consumption
    fireEvent.change(priceInput, { target: { value: '650' } });
    fireEvent.change(consInput, { target: { value: '13,5' } });

    // Switch to Etanol and verify its distinct pre-filled price
    fireEvent.click(screen.getByTestId('flex-fuel-etanol'));
    expect(priceInput.value).toContain('4,00');

    // Edit etanol price and consumption
    fireEvent.change(priceInput, { target: { value: '420' } });
    fireEvent.change(consInput, { target: { value: '9,2' } });

    // Switch back to Gasolina and confirm edits persisted
    fireEvent.click(screen.getByTestId('flex-fuel-gasolina'));
    expect(priceInput.value).toContain('6,50');
    expect(consInput.value).toBe('13,5');

    // Switch back to Etanol, fill goal days/km/profit, activate goal and check snapshot payload
    fireEvent.click(screen.getByTestId('flex-fuel-etanol'));
    expect(priceInput.value).toContain('4,20');
    expect(consInput.value).toBe('9,2');

    // Change maintenance reserve live
    const reserveInput = screen.getByTestId('calc-maintenance-reserve-input') as HTMLInputElement;
    fireEvent.change(reserveInput, { target: { value: '25' } });
    expect(reserveInput.value).toContain('0,25');

    fireEvent.click(screen.getByRole('button', { name: 'ATIVAR META' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar e Ativar' }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockAddDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.ownership_type_snapshot).toBe('paid_off');
    expect(payload.depreciation_percent).toBe(1);
    expect(payload.maintenance_reserve_per_km).toBeCloseTo(0.25, 5);
    expect(payload.fuel_type_simulated).toBe('etanol');
    expect(payload.fuel_price).toBeCloseTo(4.2, 5);
    expect(payload.consumption).toBeCloseTo(9.2, 5);
    expect(typeof payload.vehicle_cost_period).toBe('number');
    expect(typeof payload.break_even_price_per_km).toBe('number');
  });

  it('preserves days, km, profit goal, and other fixed costs when switching vehicles while updating vehicle-derived fields', async () => {
    const rentedVehicle: Vehicle = {
      ...vehicle,
      id: 'v-rent-switch',
      name: 'Kwid Alugado',
      plate: 'ALU-1111',
      type: 'rented',
      ownership_type: 'rented',
      contract_value: 700,
      rental_billing_period: 'weekly',
      maintenance_reserve: 0,
    };

    const financedVehicle: Vehicle = {
      ...vehicle,
      id: 'v-fin-switch',
      name: 'HB20 Financiado',
      plate: 'FIN-2222',
      type: 'own',
      ownership_type: 'financed',
      installment_value: 1500,
      maintenance_reserve: 0.2,
    };

    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[rentedVehicle, financedVehicle]}
        lancamentos={[]}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    await screen.findByTestId('calc-vehicle-cost-input');

    const daysLabel = screen.getByText(/Dias de Trabalho \/ Semana/i);
    const daysInput = daysLabel.parentElement!.querySelector('input') as HTMLInputElement;
    const kmLabel = screen.getByText(/Meta KM \/ Dia/i);
    const kmInput = kmLabel.parentElement!.querySelector('input') as HTMLInputElement;
    const profitLabel = screen.getByText(/Meta de Lucro Líquido \/ Semana/i);
    const profitInput = profitLabel.parentElement!.querySelector('input') as HTMLInputElement;
    const otherFixedInput = screen.getByTestId('calc-other-fixed-input') as HTMLInputElement;
    const vehicleCostInput = screen.getByTestId('calc-vehicle-cost-input') as HTMLInputElement;
    const reserveInput = screen.getByTestId('calc-maintenance-reserve-input') as HTMLInputElement;

    // Enter custom simulation values on rented vehicle
    fireEvent.change(daysInput, { target: { value: '6' } });
    fireEvent.change(kmInput, { target: { value: '240' } });
    fireEvent.change(profitInput, { target: { value: '180000' } });
    fireEvent.change(otherFixedInput, { target: { value: '12500' } });

    expect(vehicleCostInput.value).toContain('700,00');
    expect(reserveInput.value).toContain('0,00');

    // Switch to financed vehicle via CustomSelect
    fireEvent.click(screen.getByText(/Kwid Alugado \(ALU-1111\)/));
    fireEvent.click(screen.getByText(/HB20 Financiado \(FIN-2222\)/));

    await waitFor(() => {
      // Vehicle-derived fields updated
      expect(vehicleCostInput.value).toContain('350,00');
      expect(reserveInput.value).toContain('0,20');
    });

    // User-entered simulation inputs preserved
    expect(daysInput.value).toBe('6');
    expect(kmInput.value).toBe('240');
    expect(profitInput.value).toContain('1.800,00');
    expect(otherFixedInput.value).toContain('125,00');
  });

  it('auto-fills active R$ 400/month insurance in monthly mode without summing manual field, and keeps manual field when uninsured', async () => {
    const insuredVehicle: Vehicle = {
      id: 'v-ins',
      user_id: 'u1',
      name: 'Onix Segurado',
      plate: 'SEG-1000',
      type: 'own',
      ownership_type: 'paid_off',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 10000,
      created_at: '2026-01-01T00:00:00Z',
    };
    const activeInsurance: VehicleInsurance = {
      id: 'ins-1',
      user_id: 'u1',
      vehicle_id: 'v-ins',
      insurer: 'Porto Seguro',
      billing_type: 'monthly_recurring',
      monthly_amount: 400,
      due_day: 10,
      start_date: '2026-12-01',
      status: 'active',
      created_at: '2026-12-01T00:00:00Z',
    };

    const { rerender } = render(
      <CalculadoraGanhos
        user={user}
        vehicles={[insuredVehicle]}
        lancamentos={[]}
        insurances={[activeInsurance]}
        onBack={vi.fn()}
        onBackToHome={vi.fn()}
      />,
    );

    // Switch to monthly mode to verify R$ 400,00 directly
    fireEvent.click(screen.getByRole('button', { name: 'Mensal' }));
    await waitFor(() => {
      const insInput = screen.getByTestId('calc-insurance-cost-input') as HTMLInputElement;
      expect(insInput.value).toContain('400,00');
    });
    expect(screen.getByTestId('calc-insurance-result-row').textContent).toContain('400,00');
    expect(screen.getByText(/Porto Seguro/i)).toBeTruthy();
    expect(screen.getByText(/Seguro já incluído acima/i)).toBeTruthy();

    // Uninsured vehicle keeps the original manual field without auto-insurance block
    rerender(
      <CalculadoraGanhos
        user={user}
        vehicles={[insuredVehicle]}
        lancamentos={[]}
        insurances={[]}
        onBack={vi.fn()}
        onBackToHome={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('calc-insurance-cost-input')).toBeNull();
    expect(screen.getByLabelText(/Outros custos fixos \(mensal — seguro, IPVA\.\.\.\)/i)).toBeTruthy();
  });

  it('excludes planned entries and avoids double counting realized vehicle installments in active goal progress', async () => {
    const today = new Date();
    const startStr = new Date(today.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const todayStr = today.toISOString().slice(0, 10);
    const endStr = new Date(today.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const financedVehicle: Vehicle = {
      ...vehicle,
      id: 'v-fin-goal',
      name: 'HB20 Financiado',
      type: 'own',
      ownership_type: 'financed',
      installment_value: 1500,
      installments_total: 36,
      installments_paid: 5,
      payment_due_day: 10,
      maintenance_reserve: 0,
    };

    mockStoredGoals = [
      {
        id: 'goal-fin',
        user_id: 'u1',
        vehicle_id: 'v-fin-goal',
        mode: 'weekly',
        days_per_week: 5,
        km_per_day: 100,
        profit_goal: 1000,
        fuel_price: 6,
        consumption: 12,
        other_fixed: 0,
        vehicle_cost_period: 350,
        min_price_per_km: 3.2,
        total_revenue_needed: 1600,
        daily_gross_target: 320,
        start_date: startStr,
        end_date: endStr,
        created_at: `${startStr}T08:00:00Z`,
      },
    ];

    const lancamentos: Lancamento[] = [
      {
        id: 'rec-real',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c-uber',
        vehicle_id: 'v-fin-goal',
        valor: 1000,
        data: todayStr,
        observacao: 'Corridas',
        status: 'realized',
        km_rodados: 0,
        created_at: `${todayStr}T10:00:00Z`,
      },
      {
        id: 'rec-plan',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c-uber',
        vehicle_id: 'v-fin-goal',
        valor: 5000,
        data: todayStr,
        observacao: 'Receita prevista',
        status: 'planned',
        km_rodados: 0,
        created_at: `${todayStr}T10:00:00Z`,
      },
      {
        id: 'parc-real',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-parc',
        categorias: { id: 'c-parc', user_id: 'u1', nome: 'Parcela do veículo', tipo: 'despesa', created_at: '' },
        vehicle_id: 'v-fin-goal',
        valor: 1500,
        data: todayStr,
        observacao: 'Parcela 6/36',
        status: 'realized',
        planned_source: 'vehicle_financing',
        created_at: `${todayStr}T11:00:00Z`,
      },
    ];

    render(
      <CalculadoraGanhos
        user={user}
        vehicles={[financedVehicle]}
        lancamentos={lancamentos}
        onBack={vi.fn()}
        onBackToHome={vi.fn()}
      />,
    );

    // Profit should be 1000 (realized revenue) - 350 (snapshot fixed cost) = 650 (65% of 1000 goal),
    // NOT counting the 5000 planned revenue or double-counting the 1500 installment!
    expect(await screen.findByText('65%')).toBeTruthy();
  });
});
