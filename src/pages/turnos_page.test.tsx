import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TurnosPage } from './turnos_page';
import { CalculatorGoal, Categoria, Lancamento, User, Vehicle, WorkShift } from '@/types';

afterEach(() => {
  cleanup();
});

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
}));

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(async () => ({ id: 'new-shift' })),
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  serverTimestamp: vi.fn(),
  updateDoc: vi.fn(),
}));

const user: User = {
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Motorista',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: { modulo_turnos: true },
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
  {
    id: 'v2',
    user_id: 'u1',
    name: 'CG 160',
    plate: 'XYZ-9999',
    type: 'own',
    status: 'active',
    initial_odometer: 5000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const catUber: Categoria = {
  id: 'c1',
  user_id: 'u1',
  nome: 'Uber',
  tipo: 'receita',
  created_at: '2026-01-01T00:00:00Z',
};

const catCombustivel: Categoria = {
  id: 'c2',
  user_id: 'u1',
  nome: 'Combustível',
  tipo: 'despesa',
  created_at: '2026-01-01T00:00:00Z',
};

const nowYearMonth = new Date().toISOString().slice(0, 7);
const sampleDate = `${nowYearMonth}-10`;

const workShifts: WorkShift[] = [
  {
    id: 's1',
    user_id: 'u1',
    vehicle_id: 'v1',
    type: 'work',
    date: sampleDate,
    start_time: '08:00',
    end_time: '10:00',
    odometer: 40,
    created_at: `${sampleDate}T08:00:00Z`,
  },
  {
    id: 's2',
    user_id: 'u1',
    vehicle_id: 'v1',
    type: 'work',
    date: sampleDate,
    start_time: '18:00',
    end_time: '22:30',
    pause_duration_minutes: 30,
    odometer: 80,
    created_at: `${sampleDate}T18:00:00Z`,
  },
  {
    id: 's3',
    user_id: 'u1',
    vehicle_id: 'v2',
    type: 'work',
    date: sampleDate,
    start_time: '12:00',
    end_time: '14:00',
    odometer: 30,
    created_at: `${sampleDate}T12:00:00Z`,
  },
];

const lancamentos: Lancamento[] = [
  {
    id: 'l1',
    user_id: 'u1',
    tipo: 'receita',
    categoria_id: 'c1',
    categorias: catUber,
    vehicle_id: 'v1',
    valor: 300,
    data: sampleDate,
    observacao: '',
    created_at: `${sampleDate}T23:00:00Z`,
  },
  {
    id: 'l2',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c2',
    categorias: catCombustivel,
    vehicle_id: 'v1',
    valor: 150,
    data: sampleDate,
    observacao: '',
    created_at: `${sampleDate}T16:00:00Z`,
  },
  {
    id: 'l3',
    user_id: 'u1',
    tipo: 'receita',
    categoria_id: 'c1',
    categorias: catUber,
    vehicle_id: 'v2',
    valor: 80,
    data: sampleDate,
    observacao: '',
    created_at: `${sampleDate}T14:30:00Z`,
  },
];

describe('TurnosPage', () => {
  it('allocates only revenues proportionally across shifts per vehicle and allows overnight + pause input', () => {
    render(
      <TurnosPage
        workShifts={workShifts}
        vehicles={vehicles}
        lancamentos={lancamentos}
        user={user}
        refetch={() => {}}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    // Summary totals: 8h net (2h + 4h + 2h), R$ 380,00 revenue (expense R$ 150 excluded), 150 km
    expect(screen.getAllByText('8h').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/380,00/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('150 km').length).toBeGreaterThanOrEqual(2);

    // Expand day card to inspect proportional split on v1 (100 + 200) and isolated v2 (80)
    const dayButton = screen.getByRole('button', { name: /3 turnos/i });
    fireEvent.click(dayButton);

    expect(screen.getAllByText(/Rateio automático pelo tempo/i)).toHaveLength(2);
    expect(screen.getByText(/Pausa 30m/i)).toBeTruthy();

    // Open New Shift modal and verify overnight shift is previewed cleanly without error
    fireEvent.click(screen.getByRole('button', { name: /Adicionar/i }));
    expect(screen.getByRole('button', { name: '1h30' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '1.5h30' })).toBeNull();
    const startInput = screen.getByLabelText('Horário Início') as HTMLInputElement;
    const endInput = screen.getByLabelText('Horário Fim') as HTMLInputElement;

    fireEvent.change(startInput, { target: { value: '22:00' } });
    fireEvent.change(endInput, { target: { value: '03:30' } });
    fireEvent.click(screen.getByRole('button', { name: '30m' }));

    expect(screen.getByText(/Tempo líquido: 5h/i)).toBeTruthy();
    expect(screen.getByText(/Vira a madrugada/i)).toBeTruthy();

    // Switch to Odômetro mode and verify KM Inicial is pre-filled (10000) and calculated distance preview works
    expect(screen.queryByLabelText(/Meta R\$/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Odômetro' }));
    expect((screen.getByLabelText(/KM Inicial/i) as HTMLInputElement).value).toBe('10000');
    fireEvent.change(screen.getByLabelText(/KM Final/i), { target: { value: '10140' } });
    expect(screen.getByText(/Distância calculada: 140 km/i)).toBeTruthy();

    // Close modal and test "Repetir último" shortcut (pre-fills latest completed shift 18:00 -> 22:30 with 30m pause)
    fireEvent.click(screen.getByRole('button', { name: /Cancelar/i }));
    fireEvent.click(screen.getByRole('button', { name: /Repetir último/i }));

    expect((screen.getByLabelText('Horário Início') as HTMLInputElement).value).toBe('18:00');
    expect((screen.getByLabelText('Horário Fim') as HTMLInputElement).value).toBe('22:30');
    expect((screen.getByLabelText(/Pausa \/ Intervalo/i) as HTMLInputElement).value).toBe('30');
  });

  it('pre-fills Meta R$ in TurnosPage when an active calculator goal exists for the vehicle', () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const activeGoal: CalculatorGoal = {
      id: 'g1',
      user_id: 'u1',
      vehicle_id: 'v1',
      mode: 'weekly',
      days_per_week: 5,
      km_per_day: 120,
      profit_goal: 1000,
      fuel_price: 5.5,
      consumption: 10,
      other_fixed: 0,
      min_price_per_km: 2,
      total_revenue_needed: 1350,
      daily_gross_target: 270,
      start_date: todayStr,
      end_date: todayStr,
      created_at: `${todayStr}T08:00:00Z`,
    };

    render(
      <TurnosPage
        workShifts={workShifts}
        vehicles={vehicles}
        lancamentos={lancamentos}
        calculatorGoals={[activeGoal]}
        user={user}
        refetch={() => {}}
        onBack={() => {}}
        onBackToHome={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Adicionar/i }));
    expect((screen.getByLabelText(/Meta R\$/i) as HTMLInputElement).value).toBe('270');
    const obsInput = screen.getByLabelText(/Observação \(opcional\)/i) as HTMLInputElement;
    expect(obsInput).toBeTruthy();
    fireEvent.change(obsInput, { target: { value: 'Região central' } });
    expect(obsInput.value).toBe('Região central');
  });
});
