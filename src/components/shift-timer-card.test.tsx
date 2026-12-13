import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { addDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { ShiftTimerCard } from './shift-timer-card';
import { CalculatorGoal, Lancamento, User, Vehicle, WorkShift } from '@/types';

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
}));

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(async () => ({ id: 'new-timer-shift' })),
  collection: vi.fn(() => 'work_shifts_col'),
  deleteDoc: vi.fn(async () => undefined),
  doc: vi.fn((_db, _col, id) => `doc_${id}`),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  updateDoc: vi.fn(async () => undefined),
}));

vi.mock('@/contexts/FeatureContext', () => ({
  useFeatures: () => ({
    preferences: { modulo_turnos: true, modulo_pessoal: true },
    toggleFeature: vi.fn(),
    loading: false,
  }),
}));

const user: User = {
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Motorista',
  preferences: { modulo_turnos: true, modulo_pessoal: true },
};

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix',
    plate: 'ABC-1234',
    type: 'own',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const vehiclesTwo: Vehicle[] = [
  ...vehicles,
  {
    id: 'v2',
    user_id: 'u1',
    name: 'CG 160',
    plate: 'XYZ-9999',
    type: 'own',
    status: 'active',
    initial_odometer: 5200,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('ShiftTimerCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('pre-fills KM Inicial from vehicle odometer and hides Meta R$ when no calculator goal is registered', async () => {
    const refetch = vi.fn();
    const pastShift: WorkShift = {
      id: 'past_s1',
      user_id: 'u1',
      vehicle_id: 'v1',
      type: 'work',
      date: '2026-12-10',
      start_time: '08:00',
      end_time: '12:00',
      start_odometer: 10300,
      end_odometer: 10420,
      status: 'closed',
      created_at: '2026-12-10T08:00:00Z',
    };

    render(
      <ShiftTimerCard
        user={user}
        vehicles={vehicles}
        workShifts={[pastShift]}
        lancamentos={[]}
        calculatorGoals={[]}
        refetch={refetch}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Turno/i }));

    // KM Inicial must already be pre-filled with 10420 without typing
    const odoInput = screen.getByLabelText(/KM Inicial/i) as HTMLInputElement;
    expect(odoInput.value).toBe('10420');

    // Meta R$ must NOT appear if no goal exists in Calculadora de Ganhos
    expect(screen.queryByLabelText(/Meta R\$/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Cronômetro/i }));

    await waitFor(() => {
      expect(addDoc).toHaveBeenCalledTimes(1);
    });

    const payload = vi.mocked(addDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(payload.vehicle_id).toBe('v1');
    expect(payload.status).toBe('open');
    expect(payload.start_odometer).toBe(10420);
    expect(payload.goal).toBeUndefined();
    expect(refetch).toHaveBeenCalled();
  });

  it('shows and pre-fills Meta R$ from active calculator goal and updates both fields on vehicle switch', async () => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const refetch = vi.fn();

    const activeGoal: CalculatorGoal = {
      id: 'g1',
      user_id: 'u1',
      vehicle_id: 'v1',
      mode: 'weekly',
      days_per_week: 6,
      km_per_day: 150,
      profit_goal: 1200,
      fuel_price: 5.5,
      consumption: 10,
      other_fixed: 0,
      min_price_per_km: 1.8,
      total_revenue_needed: 1800,
      daily_gross_target: 300,
      start_date: todayStr,
      end_date: todayStr,
      created_at: `${todayStr}T07:00:00Z`,
    };

    render(
      <ShiftTimerCard
        user={user}
        vehicles={vehiclesTwo}
        workShifts={[]}
        lancamentos={[]}
        calculatorGoals={[activeGoal]}
        refetch={refetch}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Turno/i }));

    const odoInput = screen.getByLabelText(/KM Inicial/i) as HTMLInputElement;
    const goalInput = screen.getByLabelText(/Meta R\$/i) as HTMLInputElement;
    expect(odoInput.value).toBe('10000');
    expect(goalInput.value).toBe('300');

    // Switch vehicle to v2 (no goal, odometer 5200) -> updates KM Inicial & hides Meta R$
    fireEvent.click(screen.getByRole('button', { name: /Onix \(ABC-1234\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /CG 160 \(XYZ-9999\)/i }));
    expect((screen.getByLabelText(/KM Inicial/i) as HTMLInputElement).value).toBe('5200');
    expect(screen.queryByLabelText(/Meta R\$/i)).toBeNull();

    // Switch back to v1 -> Meta R$ reappears pre-filled
    fireEvent.click(screen.getByRole('button', { name: /CG 160 \(XYZ-9999\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Onix \(ABC-1234\)/i }));
    expect((screen.getByLabelText(/KM Inicial/i) as HTMLInputElement).value).toBe('10000');
    expect((screen.getByLabelText(/Meta R\$/i) as HTMLInputElement).value).toBe('300');

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Cronômetro/i }));

    await waitFor(() => {
      expect(addDoc).toHaveBeenCalledTimes(1);
    });

    const payload = vi.mocked(addDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(payload.vehicle_id).toBe('v1');
    expect(payload.start_odometer).toBe(10000);
    expect(payload.goal).toBe(300);
  });

  it('displays live revenue for active shift vehicle and supports pause/resume/finish', async () => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const refetch = vi.fn();

    const activeShift: WorkShift = {
      id: 'shift_active',
      user_id: 'u1',
      vehicle_id: 'v1',
      type: 'work',
      date: todayStr,
      start_time: '08:00:00',
      start_odometer: 10500,
      status: 'open',
      pause_duration_minutes: 0,
      goal: 200,
      created_at: `${todayStr}T08:00:00Z`,
    };

    const lancamentos: Lancamento[] = [
      {
        id: 'r1',
        user_id: 'u1',
        tipo: 'receita',
        categoria_id: 'c1',
        valor: 120,
        data: todayStr,
        observacao: '',
        vehicle_id: 'v1',
        created_at: `${todayStr}T10:00:00Z`,
      },
      {
        id: 'd1',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c2',
        valor: 90,
        data: todayStr,
        observacao: '',
        vehicle_id: 'v1',
        created_at: `${todayStr}T11:00:00Z`,
      },
    ];

    render(
      <ShiftTimerCard
        user={user}
        vehicles={vehicles}
        workShifts={[activeShift]}
        lancamentos={lancamentos}
        refetch={refetch}
      />,
    );

    expect(screen.getByText(/Turno em Andamento/i)).toBeTruthy();
    expect(screen.getByText(/120,00/)).toBeTruthy();
    expect(screen.getByText(/60%/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Pausar/i }));
    await waitFor(() => {
      expect(updateDoc).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(updateDoc).mock.calls[0][1]).toMatchObject({ status: 'paused' });

    fireEvent.click(screen.getByRole('button', { name: /Encerrar/i }));
    fireEvent.change(screen.getByLabelText(/KM Final/i), { target: { value: '10585' } });
    fireEvent.click(screen.getByRole('button', { name: /Finalizar e Salvar/i }));

    await waitFor(() => {
      expect(updateDoc).toHaveBeenCalledTimes(2);
    });
    expect(vi.mocked(updateDoc).mock.calls[1][1]).toMatchObject({
      status: 'closed',
      end_odometer: 10585,
      odometer: 85,
    });
  });

  it('allows discarding an accidentally started shift with confirmation', async () => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const pausedShift: WorkShift = {
      id: 'shift_paused',
      user_id: 'u1',
      vehicle_id: 'v1',
      type: 'work',
      date: todayStr,
      start_time: '09:00:00',
      status: 'paused',
      paused_at: new Date().toISOString(),
      pause_duration_minutes: 5,
      created_at: `${todayStr}T09:00:00Z`,
    };

    render(
      <ShiftTimerCard
        user={user}
        vehicles={vehicles}
        workShifts={[pausedShift]}
        lancamentos={[]}
        refetch={vi.fn()}
      />,
    );

    expect(screen.getByText(/Turno Pausado/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Encerrar/i }));
    fireEvent.click(screen.getByRole('button', { name: /Descartar turno/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirmar Descarte/i }));

    await waitFor(() => {
      expect(deleteDoc).toHaveBeenCalledTimes(1);
    });
  });
});
