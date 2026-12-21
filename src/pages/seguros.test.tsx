import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SegurosPage } from './seguros';
import type { Categoria, Lancamento, User, Vehicle, VehicleInsurance } from '@/types';

const mockBatchDelete = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn(async () => {});

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ path: name })),
  deleteField: vi.fn(() => '__DELETE_FIELD__'),
  doc: vi.fn((_db, col, id) => ({ col, id })),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  writeBatch: vi.fn(() => ({
    delete: mockBatchDelete,
    set: mockBatchSet,
    update: mockBatchUpdate,
    commit: mockBatchCommit,
  })),
}));

const user: User = {
  id: 'u1',
  email: 'driver@example.com',
  nome: 'Motorista',
};

const vehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix LT',
    plate: 'ABC-1234',
    type: 'own',
    ownership_type: 'paid_off',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const categorias: Categoria[] = [
  {
    id: 'c-seg',
    user_id: 'u1',
    nome: 'Seguro',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
];

beforeEach(() => {
  mockBatchDelete.mockClear();
  mockBatchSet.mockClear();
  mockBatchUpdate.mockClear();
  mockBatchCommit.mockClear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 11, 21, 12, 0, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SegurosPage UI adjustments', () => {
  it('applies identical R$ cent mask on monthly, total, and installment inputs and separates free term from installment count', () => {
    render(
      <SegurosPage
        user={user}
        vehicles={vehicles}
        categorias={categorias}
        lancamentos={[]}
        insurances={[]}
        refetch={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('add-insurance-btn'));

    // Mensal recorrente: typing 15000 turns into R$ 150,00
    const monthlyInput = screen.getByTestId('insurance-monthly-input') as HTMLInputElement;
    fireEvent.change(monthlyInput, { target: { value: '15000' } });
    expect(monthlyInput.value).toContain('R$');
    expect(monthlyInput.value).toContain('150,00');

    // Fill 2-year free term -> displays period total preview
    fireEvent.change(screen.getByTestId('insurance-start-input'), { target: { value: '2026-12-21' } });
    fireEvent.change(screen.getByTestId('insurance-end-input'), { target: { value: '2028-12-21' } });
    fireEvent.change(screen.getByTestId('insurance-due-day-input'), { target: { value: '21' } });
    expect(screen.getByTestId('insurance-period-total-preview').textContent).toContain('25 meses');

    // Switch to Parcelado (not locked to "Anual")
    const parceladoBtn = screen.getByTestId('insurance-billing-annual');
    expect(parceladoBtn.textContent).toBe('Parcelado');
    fireEvent.click(parceladoBtn);

    // Valor total mask: typing 15000 -> R$ 150,00
    const totalInput = screen.getByTestId('insurance-annual-input') as HTMLInputElement;
    fireEvent.change(totalInput, { target: { value: '15000' } });
    expect(totalInput.value).toContain('R$');
    expect(totalInput.value).toContain('150,00');

    // Valor da parcela mask: typing 15000 -> R$ 150,00
    const parcelaInput = screen.getByTestId('insurance-installment-value-input') as HTMLInputElement;
    fireEvent.change(parcelaInput, { target: { value: '15000' } });
    expect(parcelaInput.value).toContain('R$');
    expect(parcelaInput.value).toContain('150,00');

    // 24 installments of R$ 200,00 -> total R$ 4.800,00
    fireEvent.change(screen.getByTestId('insurance-installments-input'), { target: { value: '24' } });
    fireEvent.change(totalInput, { target: { value: '480000' } });
    expect(parcelaInput.value).toContain('200,00');
    expect(screen.getByTestId('insurance-installment-preview').textContent).toContain('24x de');
    expect(screen.getByTestId('insurance-installment-preview').textContent).toContain('200,00');
    expect(screen.getByTestId('insurance-installment-preview').textContent).toContain('4.800,00');
  });

  it('allows deleting ONLY ended insurances with confirmation, removing future planned entries and keeping realized ones', async () => {
    const activeIns: VehicleInsurance = {
      id: 'ins-active',
      user_id: 'u1',
      vehicle_id: 'v1',
      insurer: 'Porto Ativo',
      billing_type: 'monthly_recurring',
      monthly_amount: 400,
      due_day: 10,
      start_date: '2026-12-01',
      status: 'active',
      created_at: '2026-12-01T00:00:00Z',
    };
    const endedIns: VehicleInsurance = {
      id: 'ins-ended',
      user_id: 'u1',
      vehicle_id: 'v1',
      insurer: 'Azul Encerrado',
      billing_type: 'annual_installments',
      annual_total: 4800,
      installments_count: 24,
      due_day: 15,
      start_date: '2026-11-01',
      end_date: '2028-11-01',
      status: 'ended',
      ended_at: '2026-12-20',
      created_at: '2026-11-01T00:00:00Z',
    };
    const lancamentos: Lancamento[] = [
      {
        id: 'plan_ins_ins-ended_2026-11',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 200,
        data: '2026-11-15',
        observacao: 'Seguro Azul Encerrado',
        status: 'realized',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_ins-ended_2026-11',
        created_at: '2026-11-01T00:00:00Z',
      },
      {
        id: 'plan_ins_ins-ended_2027-01',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-seg',
        vehicle_id: 'v1',
        valor: 200,
        data: '2027-01-15',
        observacao: 'Seguro Azul Encerrado',
        status: 'planned',
        planned_source: 'vehicle_insurance',
        planned_key: 'insurance_ins-ended_2027-01',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    const refetch = vi.fn();
    render(
      <SegurosPage
        user={user}
        vehicles={vehicles}
        categorias={categorias}
        lancamentos={lancamentos}
        insurances={[activeIns, endedIns]}
        refetch={refetch}
      />,
    );

    // Active card has Encerrar but NO Excluir button
    expect(screen.getByTestId('end-insurance-btn-ins-active')).toBeTruthy();
    expect(screen.queryByTestId('delete-insurance-btn-ins-active')).toBeNull();

    // Ended card shows Parcelado (without "Anual") and Excluir button
    expect(screen.getByTestId('insurance-ended-card-ins-ended').textContent).toContain('Parcelado 24x');
    fireEvent.click(screen.getByTestId('delete-insurance-btn-ins-ended'));

    expect(screen.getByTestId('delete-insurance-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('confirm-delete-insurance-btn'));

    await waitFor(() => {
      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    const deletedRefs = mockBatchDelete.mock.calls.map((c) => `${c[0].col}/${c[0].id}`);
    expect(deletedRefs).toEqual([
      'insurances/ins-ended',
      'lancamentos/plan_ins_ins-ended_2027-01',
    ]);
    expect(deletedRefs).not.toContain('lancamentos/plan_ins_ins-ended_2026-11');
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
