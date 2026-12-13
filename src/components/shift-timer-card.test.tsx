import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { addDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { ShiftTimerCard } from './shift-timer-card';
import { Lancamento, User, Vehicle, WorkShift } from '@/types';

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

describe('ShiftTimerCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('allows starting a new shift with vehicle and optional odometer/goal from idle state', async () => {
    const refetch = vi.fn();
    render(
      <ShiftTimerCard
        user={user}
        vehicles={vehicles}
        workShifts={[]}
        lancamentos={[]}
        refetch={refetch}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Turno/i }));

    fireEvent.change(screen.getByLabelText(/KM Inicial/i), { target: { value: '10500' } });
    fireEvent.change(screen.getByLabelText(/Meta R\$/i), { target: { value: '300' } });

    fireEvent.click(screen.getByRole('button', { name: /Iniciar Cronômetro/i }));

    await waitFor(() => {
      expect(addDoc).toHaveBeenCalledTimes(1);
    });

    const payload = vi.mocked(addDoc).mock.calls[0][1] as Record<string, unknown>;
    expect(payload.vehicle_id).toBe('v1');
    expect(payload.status).toBe('open');
    expect(payload.start_odometer).toBe(10500);
    expect(payload.goal).toBe(300);
    expect(refetch).toHaveBeenCalled();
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
