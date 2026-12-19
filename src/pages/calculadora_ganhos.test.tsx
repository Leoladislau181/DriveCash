import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CalculadoraGanhos } from './calculadora_ganhos';
import { CalculatorGoal, Lancamento, User, Vehicle } from '@/types';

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
});
