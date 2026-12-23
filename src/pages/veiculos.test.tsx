import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Veiculos } from './veiculos';
import { calculatePeriodCostBreakdown } from '@/lib/vehicleCostBreakdown';
import { resolveVehicleCostDefaults } from '@/lib/calculatorGoal';
import type { Categoria, Lancamento, User, Vehicle, VehicleInsurance } from '@/types';

const mockAddDoc = vi.fn(async (_ref: unknown, _data: Record<string, unknown>) => ({ id: 'new-vehicle-id' }));
const mockSetDoc = vi.fn(async (_ref: unknown, _data: Record<string, unknown>) => {});
const mockUpdateDoc = vi.fn(async (_ref: unknown, _data: Record<string, unknown>) => {});
const mockGetDocs = vi.fn(async () => ({ docs: [] as Array<{ id: string; data: () => Record<string, unknown> }> }));
const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchCommit = vi.fn(async () => {});

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: Record<string, unknown>) => v,
}));

vi.mock('firebase/firestore', () => ({
  addDoc: (ref: unknown, data: Record<string, unknown>) => mockAddDoc(ref, data),
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  deleteDoc: vi.fn(),
  doc: vi.fn((_db: unknown, name: string, id?: string) => ({ name, id: id ?? 'auto-id' })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: () => mockGetDocs(),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: (ref: unknown, data: Record<string, unknown>) => mockSetDoc(ref, data),
  updateDoc: (ref: unknown, data: Record<string, unknown>) => mockUpdateDoc(ref, data),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  })),
}));

beforeEach(() => {
  mockAddDoc.mockClear();
  mockSetDoc.mockClear();
  mockUpdateDoc.mockClear();
  mockGetDocs.mockReset();
  mockGetDocs.mockResolvedValue({ docs: [] });
  mockBatchSet.mockClear();
  mockBatchUpdate.mockClear();
  mockBatchDelete.mockClear();
  mockBatchCommit.mockReset();
  mockBatchCommit.mockResolvedValue(undefined);
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
});

const user: User = {
  id: 'u1',
  email: 'teste@example.com',
  nome: 'Motorista',
  premium_until: '2099-12-31T23:59:59Z',
  preferences: {
    modulo_pessoal: true,
    modulo_turnos: true,
    modulo_abastecimento_detalhado: true,
    modulo_multiplas_categorias: true,
    alerta_manutencao: true,
    modulo_importacao: false,
    tema_escuro: false,
  },
};

const vehicles: Vehicle[] = [
  {
    id: 'v-onix',
    user_id: 'u1',
    name: 'Onix TESTE',
    plate: 'TST-1234',
    type: 'own',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 50000,
    fuel_type: 'gasolina',
    created_at: '2026-12-01T00:00:00Z',
  },
];

const lancamentos: Lancamento[] = [
  {
    id: 'l1',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    vehicle_id: 'v-onix',
    valor: 240,
    data: '2026-12-10',
    observacao: '',
    odometer: 50000,
    fuel_liters: 40,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    is_full_tank: true,
    created_at: '2026-12-10T10:00:00Z',
  },
  {
    id: 'l2',
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'c-comb',
    vehicle_id: 'v-onix',
    valor: 240,
    data: '2026-12-11',
    observacao: '',
    odometer: 50480,
    fuel_liters: 40,
    fuel_price_per_liter: 6,
    fuel_type: 'gasolina',
    is_full_tank: true,
    created_at: '2026-12-11T10:00:00Z',
  },
];

function renderVeiculos(list: Vehicle[] = vehicles, listLancamentos: Lancamento[] = lancamentos) {
  return render(
    <FeatureProvider user={user}>
      <Veiculos
        vehicles={list}
        lancamentos={listLancamentos}
        manutencoes={[]}
        workShifts={[]}
        refetch={vi.fn()}
        user={user}
      />
    </FeatureProvider>,
  );
}

describe('Veiculos consumption display', () => {
  it('displays 12.00 km/l for both Média Consumo and Gasolina breakdown without showing 6.00 km/l', () => {
    renderVeiculos();

    fireEvent.click(screen.getByText('Onix TESTE'));

    expect(screen.getByText('12.00 km/l')).toBeTruthy();
    expect(screen.getByText('Gasolina: 12.00 km/l')).toBeTruthy();
    expect(screen.queryByText(/6\.00 km\/l/i)).toBeNull();
  });
});

describe('Veiculos ownership types', () => {
  it('treats legacy "own" vehicle as "Quitado" on card and opens/saves as "paid_off"', async () => {
    renderVeiculos();

    expect(screen.getByText('Quitado')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Editar'));
    expect(screen.getByText('Próprio quitado')).toBeTruthy();
    expect(screen.getByLabelText(/Valor estimado do veículo/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Veículo' }));

    await waitFor(() => {
      expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockUpdateDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.type).toBe('own');
    expect(payload.ownership_type).toBe('paid_off');
  });

  it('creates a paid_off vehicle with optional fields without requiring them', async () => {
    renderVeiculos([]);

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Corolla Quitado' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'QUI-1000' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '42000' } });
    fireEvent.change(screen.getByLabelText(/Valor estimado do veículo/i), { target: { value: '6500000' } });
    fireEvent.change(screen.getByLabelText(/Data de compra/i), { target: { value: '2024-02-10' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockAddDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.type).toBe('own');
    expect(payload.ownership_type).toBe('paid_off');
    expect(payload.estimated_value).toBe(65000);
    expect(payload.purchase_date).toBe('2024-02-10');
  });

  it('creates a financed vehicle, validates fields, and displays remaining installments/amount on card', async () => {
    renderVeiculos([]);

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'HB20 Financiado' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'FIN-2000' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '10000' } });

    // Switch Posse to Próprio financiado
    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));

    // Fill invalid paid > total first
    fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '120000' } });
    fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '48' } });
    fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '10' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));
    expect(screen.getByText('As parcelas já pagas não podem ser maiores que o total de parcelas.')).toBeTruthy();
    expect(mockAddDoc).not.toHaveBeenCalled();

    // Fix paid installments & check live preview
    fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '12' } });
    expect(screen.getByText(/43\.200,00/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockAddDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.type).toBe('own');
    expect(payload.ownership_type).toBe('financed');
    expect(payload.installment_value).toBe(1200);
    expect(payload.installments_total).toBe(48);
    expect(payload.installments_paid).toBe(12);
    expect(payload.payment_due_day).toBe(10);

    cleanup();

    renderVeiculos(
      [
        {
          id: 'v-fin',
          user_id: 'u1',
          name: 'HB20 Financiado',
          plate: 'FIN-2000',
          type: 'own',
          ownership_type: 'financed',
          status: 'active',
          initial_odometer: 10000,
          installment_value: 1200,
          installments_total: 48,
          installments_paid: 12,
          payment_due_day: 10,
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
      [],
    );

    expect(screen.getByText('Financiado')).toBeTruthy();
    expect(screen.getByText('36 parcelas restantes')).toBeTruthy();
    expect(screen.getByText(/43\.200,00/)).toBeTruthy();
  });

  it('creates a rented vehicle with dynamic periodicity label and new contract fields', async () => {
    renderVeiculos([]);

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Kwid Alugado' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'ALU-3000' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '15000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));

    // Initially neutral contract value label
    expect(screen.getByText('Valor do Contrato')).toBeTruthy();

    // Select Semanal -> label updates to por semana
    fireEvent.click(screen.getByRole('button', { name: 'Selecione...' }));
    fireEvent.click(screen.getByRole('button', { name: 'Semanal' }));
    expect(screen.getByText('Valor do Contrato (por semana)')).toBeTruthy();

    // Select Mensal -> label updates to por mês
    fireEvent.click(screen.getByRole('button', { name: 'Semanal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mensal' }));
    expect(screen.getByText('Valor do Contrato (por mês)')).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Valor do Contrato \(por mês\)/i), { target: { value: '240000' } });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento \(1 a 31\)/i), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText(/Nome da locadora/i), { target: { value: 'Localiza' } });
    fireEvent.change(screen.getByLabelText(/Valor do km excedente/i), { target: { value: '85' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockAddDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.type).toBe('rented');
    expect(payload.ownership_type).toBe('rented');
    expect(payload.rental_billing_period).toBe('monthly');
    expect(payload.contract_value).toBe(2400);
    expect(payload.rental_due_day).toBe(5);
    expect(payload.rental_company).toBe('Localiza');
    expect(payload.excess_km_rate).toBe(0.85);
  });

  it('preserves filled fields of other ownership types when switching ownership while editing', async () => {
    const rentedVehicle: Vehicle = {
      id: 'v-rent-1',
      user_id: 'u1',
      name: 'Argo Locado',
      plate: 'LOC-9999',
      type: 'rented',
      ownership_type: 'rented',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 20000,
      contract_value: 700,
      rental_billing_period: 'weekly',
      rental_due_day: 3,
      excess_km_rate: 1.1,
      rental_company: 'Kovi',
      created_at: '2026-12-01T00:00:00Z',
    };

    renderVeiculos([rentedVehicle], []);

    fireEvent.click(screen.getByTitle('Editar'));

    // Switch to Próprio financiado and fill financing fields
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '110000' } });
    fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '36' } });
    fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '15' } });

    // Switch back to Alugado -> rental fields still intact
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));
    expect((screen.getByLabelText(/Nome da locadora/i) as HTMLInputElement).value).toBe('Kovi');

    // Switch to Próprio quitado and save -> BOTH rented and financed fields remain preserved in payload!
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.change(screen.getByLabelText(/Valor estimado do veículo/i), { target: { value: '5500000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Veículo' }));

    await waitFor(() => {
      expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    });
    const payload = mockUpdateDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.ownership_type).toBe('paid_off');
    expect(payload.type).toBe('own');
    expect(payload.estimated_value).toBe(55000);
    // Financed fields preserved
    expect(payload.installment_value).toBe(1100);
    expect(payload.installments_total).toBe(36);
    expect(payload.installments_paid).toBe(6);
    expect(payload.payment_due_day).toBe(15);
    // Rented fields preserved
    expect(payload.contract_value).toBe(700);
    expect(payload.rental_billing_period).toBe('weekly');
    expect(payload.rental_due_day).toBe(3);
    expect(payload.excess_km_rate).toBe(1.1);
    expect(payload.rental_company).toBe('Kovi');
  });

  it('asks whether to delete future planned entries when deleting a vehicle and never shows it when none exist', () => {
    const today = new Date();
    const futureDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 10);
    const futureStr = `${futureDate.getFullYear()}-${String(futureDate.getMonth() + 1).padStart(2, '0')}-${String(futureDate.getDate()).padStart(2, '0')}`;

    const financed: Vehicle = {
      id: 'v-fin-del',
      user_id: 'u1',
      name: 'Polo Financiado',
      plate: 'POL-5555',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 1000,
      installment_value: 1500,
      installments_total: 24,
      installments_paid: 2,
      payment_due_day: 10,
      created_at: '2026-12-01T00:00:00Z',
    };

    const listLancamentos: Lancamento[] = [
      {
        id: 'l-real',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-parc',
        vehicle_id: 'v-fin-del',
        valor: 1500,
        data: futureStr,
        observacao: 'Realizado',
        status: 'realized',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'l-plan',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'c-parc',
        vehicle_id: 'v-fin-del',
        valor: 1500,
        data: futureStr,
        observacao: 'Previsto futuro',
        status: 'planned',
        planned_source: 'vehicle_financing',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    renderVeiculos([financed], listLancamentos);

    fireEvent.click(screen.getByTitle('Excluir'));
    expect(screen.getByTestId('delete-future-planned-checkbox')).toBeTruthy();
    expect(screen.getByText(/1 lançamento previsto futuro/i)).toBeTruthy();
    expect(screen.getByText(/realizados nunca são apagados/i)).toBeTruthy();
  });

  it('saves financed vehicle cleanly and surfaces the real error outside the modal if creating the planned installment fails', async () => {
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'cat-parc',
          data: () => ({
            user_id: 'u1',
            nome: 'Parcela do veículo',
            tipo: 'despesa',
            is_system_default: true,
          }),
        },
      ],
    });
    mockBatchCommit.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));

    const mockRefetch = vi.fn();
    render(
      <FeatureProvider user={user}>
        <Veiculos
          vehicles={[]}
          lancamentos={[]}
          manutencoes={[]}
          workShifts={[]}
          refetch={mockRefetch}
          user={user}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Onix Financiado' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'FIN-9000' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '5000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '150000' } });
    fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '36' } });
    fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '10' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
      expect(mockBatchSet.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });

    // Modal should be closed to prevent duplicate vehicle creation on retry
    expect(screen.queryByRole('button', { name: 'Salvar Veículo' })).toBeNull();

    // Real error must remain visible on the page banner (never masked as "Erro ao salvar veículo.")
    const banner = await screen.findByTestId('vehicle-page-error-banner');
    expect(banner.textContent).toMatch(
      /Veículo salvo, mas não foi possível gerar o lançamento previsto automaticamente: Missing or insufficient permissions/i,
    );
    expect(screen.queryByText('Erro ao salvar veículo.')).toBeNull();
  });
});

describe('Veiculos patrimônio estimado card', () => {
  it('shows only a single-line summary when collapsed and merges full patrimônio block inside expanded Veículo Quitado without duplicating estimated value', () => {
    localStorage.clear();
    const paidOff: Vehicle = {
      id: 'v-paid-100k',
      user_id: 'u1',
      name: 'Corolla Quitado',
      plate: 'PAT-1000',
      type: 'own',
      ownership_type: 'paid_off',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 20000,
      estimated_value: 100000,
      purchase_date: '2024-05-10',
      created_at: '2026-12-01T00:00:00Z',
    };

    const { container } = renderVeiculos([paidOff], []);

    // Collapsed: only 1-line summary, NO full patrimônio block
    const summary = screen.getByTestId('vehicle-patrimonio-summary-v-paid-100k');
    expect(summary.textContent).toContain('Patrimônio');
    expect(summary.textContent).toContain('100.000,00');
    expect(summary.textContent).toContain('(-1%/mês)');
    expect(screen.queryByTestId('vehicle-patrimonio-card-v-paid-100k')).toBeNull();

    // Expand card
    fireEvent.click(screen.getByText('Corolla Quitado'));

    // Header summary hides while expanded so value is NEVER duplicated
    expect(screen.queryByTestId('vehicle-patrimonio-summary-v-paid-100k')).toBeNull();
    const card = screen.getByTestId('vehicle-patrimonio-card-v-paid-100k');
    expect(screen.getByTestId('vehicle-patrimonio-atual-v-paid-100k').textContent).toContain('100.000,00');
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-paid-100k').textContent).toContain('1.000,00');
    expect(screen.getByTestId('vehicle-patrimonio-12m-v-paid-100k').textContent).toContain('88.638,49');
    expect(card.textContent).toContain('10/05/2024');
    expect(card.textContent).toMatch(/não é lançamento/i);
    expect(card.textContent).toMatch(/não altera o saldo/i);
    expect(card.textContent).toMatch(/valor real de mercado/i);

    // Estimated value appears exactly once in the entire rendered vehicle card (no duplicate card)
    const occurrences = (container.textContent || '').match(/100\.000,00/g) || [];
    expect(occurrences).toHaveLength(1);

    // Verify expanded section order stays intact
    const fullText = container.textContent || '';
    const idxFinanceiro = fullText.indexOf('Financeiro');
    const idxDesempenho = fullText.indexOf('Desempenho em Turnos');
    const idxQuitado = fullText.indexOf('Veículo Quitado');
    const idxUso = fullText.indexOf('Uso e Consumo');
    expect(idxFinanceiro).toBeGreaterThan(-1);
    expect(idxDesempenho).toBeGreaterThan(idxFinanceiro);
    expect(idxQuitado).toBeGreaterThan(idxDesempenho);
    expect(idxUso).toBeGreaterThan(idxQuitado);

    // Editing % updates monthly depreciation and collapsed summary
    fireEvent.change(screen.getByTestId('vehicle-depreciation-input-v-paid-100k'), { target: { value: '2' } });
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-paid-100k').textContent).toContain('2.000,00');

    // Zeroing via Zerar button zeroes monthly depreciation and keeps R$ 100.000,00 in 12 months
    fireEvent.click(screen.getByTestId('vehicle-depreciation-zero-v-paid-100k'));
    expect((screen.getByTestId('vehicle-depreciation-input-v-paid-100k') as HTMLInputElement).value).toBe('0');
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-paid-100k').textContent).toContain('0,00');
    expect(screen.getByTestId('vehicle-patrimonio-12m-v-paid-100k').textContent).toContain('100.000,00');

    // Collapse again: summary reflects (0%/mês) and full block is hidden
    fireEvent.click(screen.getByText('Corolla Quitado'));
    expect(screen.queryByTestId('vehicle-patrimonio-card-v-paid-100k')).toBeNull();
    expect(screen.getByTestId('vehicle-patrimonio-summary-v-paid-100k').textContent).toContain('(0%/mês)');
  });

  it('shows patrimônio líquido, depreciation, and 12m projection inside expanded financed card only, without duplicating Falta pagar', () => {
    localStorage.clear();
    const financed: Vehicle = {
      id: 'v-fin-80k',
      user_id: 'u1',
      name: 'Creta Financiado',
      plate: 'FIN-8000',
      type: 'own',
      ownership_type: 'financed',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 10000,
      estimated_value: 80000,
      installment_value: 1200,
      installments_total: 48,
      installments_paid: 12, // 36 remaining * 1200 = 43200
      payment_due_day: 10,
      created_at: '2026-12-01T00:00:00Z',
    };

    const { container } = renderVeiculos([financed], []);

    // Collapsed: unchanged header with remaining installments & Falta pagar, NO patrimônio summary or card
    expect(screen.getByText('36 parcelas restantes')).toBeTruthy();
    expect(container.textContent).toContain('43.200,00');
    expect(screen.queryByTestId('vehicle-patrimonio-summary-v-fin-80k')).toBeNull();
    expect(screen.queryByTestId('vehicle-patrimonio-card-v-fin-80k')).toBeNull();

    // Expand card
    fireEvent.click(screen.getByText('Creta Financiado'));

    const card = screen.getByTestId('vehicle-patrimonio-card-v-fin-80k');
    expect(screen.getByTestId('vehicle-patrimonio-atual-v-fin-80k').textContent).toContain('80.000,00');
    expect(screen.getByTestId('vehicle-patrimonio-divida-v-fin-80k').textContent).toContain('43.200,00');
    const liquido = screen.getByTestId('vehicle-patrimonio-liquido-v-fin-80k');
    expect(liquido.textContent).toContain('36.800,00');
    expect(liquido.className).toContain('text-[#059568]');
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-fin-80k').textContent).toContain('800,00');
    expect(screen.getByTestId('vehicle-patrimonio-12m-v-fin-80k').textContent).toContain('70.910,79');
    expect(card.textContent).toMatch(/não é lançamento/i);
    expect(card.textContent).toMatch(/não altera o saldo/i);
    expect(card.textContent).toMatch(/Relatórios/i);
    expect(card.textContent).toMatch(/Calculadora/i);

    // No duplicate Falta pagar / Total Restante or Valor estimado in the expanded card
    expect((container.textContent || '').match(/43\.200,00/g) || []).toHaveLength(1);
    expect((container.textContent || '').match(/80\.000,00/g) || []).toHaveLength(1);
    expect(screen.queryByText('Total Restante')).toBeNull();

    // Editable % and Zerar update month and 12m projection
    fireEvent.change(screen.getByTestId('vehicle-depreciation-input-v-fin-80k'), { target: { value: '2' } });
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-fin-80k').textContent).toContain('1.600,00');
    fireEvent.click(screen.getByTestId('vehicle-depreciation-zero-v-fin-80k'));
    expect((screen.getByTestId('vehicle-depreciation-input-v-fin-80k') as HTMLInputElement).value).toBe('0');
    expect(screen.getByTestId('vehicle-patrimonio-mes-v-fin-80k').textContent).toContain('0,00');
    expect(screen.getByTestId('vehicle-patrimonio-12m-v-fin-80k').textContent).toContain('80.000,00');

    // Equity remains untouched by depreciation %
    expect(screen.getByTestId('vehicle-patrimonio-liquido-v-fin-80k').textContent).toContain('36.800,00');
  });

  it('displays negative patrimônio líquido in red when remaining financing exceeds estimated value', () => {
    localStorage.clear();
    const upsideDown: Vehicle = {
      id: 'v-fin-neg',
      user_id: 'u1',
      name: 'Polo Novo',
      plate: 'NEG-0001',
      type: 'own',
      ownership_type: 'financed',
      vehicle_category: 'car',
      status: 'active',
      initial_odometer: 1000,
      estimated_value: 50000,
      installment_value: 1500,
      installments_total: 48,
      installments_paid: 8, // 40 remaining * 1500 = 60000 -> equity = -10000
      payment_due_day: 15,
      created_at: '2026-12-01T00:00:00Z',
    };

    renderVeiculos([upsideDown], []);
    fireEvent.click(screen.getByText('Polo Novo'));

    const liquido = screen.getByTestId('vehicle-patrimonio-liquido-v-fin-neg');
    expect(liquido.textContent).toMatch(/-.*10\.000,00/);
    expect(liquido.className).toContain('text-[#EF4444]');
  });

  it('preserves optional estimated value when switching between paid_off and financed, and hides it on rented form', () => {
    renderVeiculos([]);

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByLabelText(/Valor estimado do veículo/i), { target: { value: '8000000' } });

    // Switch paid_off -> financed: field exists and preserves value
    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    const financedInput = screen.getByLabelText(/Valor estimado do veículo/i) as HTMLInputElement;
    expect(financedInput.value).toContain('80.000,00');

    // Switch financed -> rented: field MUST NOT exist
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));
    expect(screen.queryByLabelText(/Valor estimado do veículo/i)).toBeNull();

    // Switch rented -> paid_off: value still preserved
    fireEvent.click(screen.getByRole('button', { name: 'Alugado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    expect((screen.getByLabelText(/Valor estimado do veículo/i) as HTMLInputElement).value).toContain('80.000,00');
  });

  it('keeps financed estimated_value completely out of Relatórios, Saldo, and Calculadora cost calculations', () => {
    const financed: Vehicle = {
      id: 'v-fin-iso',
      user_id: 'u1',
      name: 'HB20 Fin',
      plate: 'ISO-1000',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 5000,
      estimated_value: 80000,
      installment_value: 1200,
      installments_total: 48,
      installments_paid: 12,
      payment_due_day: 10,
      created_at: '2026-12-01T00:00:00Z',
    };
    const cats: Categoria[] = [
      { id: 'c1', user_id: 'u1', nome: 'Uber', tipo: 'receita', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
      { id: 'c-parc', user_id: 'u1', nome: 'Parcela do veículo', tipo: 'despesa', is_deductible: false, created_at: '2026-01-01T00:00:00Z' },
    ];
    const entries: Lancamento[] = [
      { id: 'r1', user_id: 'u1', tipo: 'receita', categoria_id: 'c1', categorias: cats[0], vehicle_id: 'v-fin-iso', valor: 4000, data: '2026-12-05', observacao: '', created_at: '2026-12-05T10:00:00Z' },
      { id: 'd1', user_id: 'u1', tipo: 'despesa', categoria_id: 'c-parc', categorias: cats[1], vehicle_id: 'v-fin-iso', valor: 1200, data: '2026-12-10', observacao: 'Parcela', status: 'realized', planned_source: 'vehicle_financing', created_at: '2026-12-10T10:00:00Z' },
    ];

    const breakdown = calculatePeriodCostBreakdown({
      periodLancamentos: entries,
      allLancamentos: entries,
      vehicles: [financed],
      categorias: cats,
      periodMonths: 1,
      depreciationPercent: 1,
      todayStr: '2026-12-21',
    });
    expect(breakdown.depreciacaoEstimada).toBe(0);
    expect(breakdown.parcelaRealizada).toBe(1200);
    expect(breakdown.custoDeTerTotal).toBe(1200);
    expect(breakdown.saldoRealizado).toBe(2800);
    expect(breakdown.resultadoFinal).toBe(2800);

    const calcDefaults = resolveVehicleCostDefaults(financed, 'monthly', 1);
    expect(calcDefaults.isEstimatedDepreciation).toBe(false);
    expect(calcDefaults.estimatedValue).toBe(0);
    expect(calcDefaults.periodValue).toBe(1200);
  });

  it('does not render patrimônio summary or card for paid_off or financed vehicles without estimated value, or for rented vehicles', () => {
    const mixedVehicles: Vehicle[] = [
      ...vehicles, // paid_off without estimated_value
      {
        id: 'v-fin-no-pat',
        user_id: 'u1',
        name: 'HB20 Financiado',
        plate: 'FIN-1111',
        type: 'own',
        ownership_type: 'financed',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 5000,
        installment_value: 1200,
        installments_total: 48,
        installments_paid: 10,
        payment_due_day: 10,
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'v-rent-no-pat',
        user_id: 'u1',
        name: 'Kwid Alugado',
        plate: 'REN-2222',
        type: 'rented',
        ownership_type: 'rented',
        vehicle_category: 'car',
        status: 'active',
        initial_odometer: 12000,
        estimated_value: 60000,
        contract_value: 700,
        rental_billing_period: 'weekly',
        created_at: '2026-12-01T00:00:00Z',
      },
    ];

    renderVeiculos(mixedVehicles, []);

    for (const id of ['v-onix', 'v-fin-no-pat', 'v-rent-no-pat']) {
      expect(screen.queryByTestId(`vehicle-patrimonio-summary-${id}`)).toBeNull();
      expect(screen.queryByTestId(`vehicle-patrimonio-card-${id}`)).toBeNull();
    }

    // Also verify when each card is expanded
    for (const [name, id] of [
      ['Onix TESTE', 'v-onix'],
      ['HB20 Financiado', 'v-fin-no-pat'],
      ['Kwid Alugado', 'v-rent-no-pat'],
    ] as const) {
      fireEvent.click(screen.getByText(name));
      expect(screen.queryByTestId(`vehicle-patrimonio-summary-${id}`)).toBeNull();
      expect(screen.queryByTestId(`vehicle-patrimonio-card-${id}`)).toBeNull();
    }
  });

  it('shows discrete no-insurance card only when expanded and opens optional skippable insurance prompt after creating a new vehicle', async () => {
    const onOpenInsuranceForVehicle = vi.fn();
    render(
      <FeatureProvider user={user}>
        <Veiculos
          vehicles={vehicles}
          lancamentos={[]}
          manutencoes={[]}
          workShifts={[]}
          insurances={[] as VehicleInsurance[]}
          onOpenInsuranceForVehicle={onOpenInsuranceForVehicle}
          refetch={vi.fn()}
          user={user}
        />
      </FeatureProvider>,
    );

    // Collapsed card stays compact: no-insurance shortcut is NOT visible
    expect(screen.queryByTestId('vehicle-no-insurance-card-v-onix')).toBeNull();

    // Expanding shows discrete shortcut
    fireEvent.click(screen.getByText('Onix TESTE'));
    const noInsCard = screen.getByTestId('vehicle-no-insurance-card-v-onix');
    expect(noInsCard.textContent).toContain('Sem seguro cadastrado');
    fireEvent.click(screen.getByTestId('vehicle-register-insurance-btn-v-onix'));
    expect(onOpenInsuranceForVehicle).toHaveBeenCalledWith('v-onix');

    // Creating a new vehicle opens optional skippable prompt
    fireEvent.click(screen.getByText('Novo Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Argo Drive' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'ARG-9999' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '10000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(screen.getByTestId('new-vehicle-insurance-prompt')).toBeTruthy();
    });
    expect(screen.getByText(/Tem seguro deste veículo\?/i)).toBeTruthy();
    fireEvent.click(screen.getByTestId('insurance-prompt-later-btn'));
    expect(screen.queryByTestId('new-vehicle-insurance-prompt')).toBeNull();
  });

  it('auto-creates missing "Parcela do veículo" category before committing rolling planned installments on vehicle create', async () => {
    const mockRefetch = vi.fn();
    mockGetDocs.mockResolvedValueOnce({ docs: [] });

    render(
      <FeatureProvider user={user}>
        <Veiculos
          vehicles={[]}
          categorias={[]}
          lancamentos={[]}
          manutencoes={[]}
          workShifts={[]}
          refetch={mockRefetch}
          user={user}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByText('Adicionar Veículo'));
    fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Polo Financiado' } });
    fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'POL-2026' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '1000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
    fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '120000' } });
    fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '15' } });

    fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

    await waitFor(() => {
      expect(mockSetDoc).toHaveBeenCalledTimes(1);
      expect(mockBatchSet).toHaveBeenCalledTimes(2);
      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    const catCall = mockSetDoc.mock.calls[0];
    expect((catCall[0] as { id: string }).id).toBe('u1_default_parcela_veiculo');
    expect((catCall[1] as { nome: string }).nome).toBe('Parcela do veículo');
    expect(mockSetDoc.mock.invocationCallOrder[0]).toBeLessThan(mockBatchCommit.mock.invocationCallOrder[0]);
  });

  it('updates future planned entries in place when editing a financed vehicle without touching realized ones', async () => {
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth();
    const nextMonth = new Date(y, m + 1, 10);
    const nextMonthStr = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-10`;
    const prevMonth = new Date(y, m - 1, 10);
    const prevMonthStr = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}-10`;

    const financed: Vehicle = {
      id: 'v-fin-edit',
      user_id: 'u1',
      name: 'HB20 Financiado',
      plate: 'FIN-1234',
      type: 'own',
      ownership_type: 'financed',
      status: 'active',
      initial_odometer: 1000,
      installment_value: 1000,
      installments_total: 12,
      installments_paid: 10,
      payment_due_day: 10,
      created_at: '2026-01-01T00:00:00Z',
    };

    const parcelCat: Categoria = {
      id: 'cat-parc',
      user_id: 'u1',
      nome: 'Parcela do veículo',
      tipo: 'despesa',
      is_system_default: true,
      created_at: '2026-01-01T00:00:00Z',
    };

    const existingLancamentos: Lancamento[] = [
      {
        id: 'real-prev',
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parc',
        vehicle_id: 'v-fin-edit',
        valor: 1000,
        data: prevMonthStr,
        observacao: 'Parcela 10/12 - HB20 Financiado',
        status: 'realized',
        planned_source: 'vehicle_financing',
        planned_key: `financing_v-fin-edit_${prevMonthStr}`,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: `plan_fin_v-fin-edit_${nextMonthStr}`,
        user_id: 'u1',
        tipo: 'despesa',
        categoria_id: 'cat-parc',
        vehicle_id: 'v-fin-edit',
        valor: 1000,
        data: nextMonthStr,
        observacao: 'Parcela 11/12 - HB20 Financiado',
        status: 'planned',
        planned_source: 'vehicle_financing',
        planned_key: `financing_v-fin-edit_${nextMonthStr}`,
        created_at: '2026-01-01T00:00:00Z',
      },
    ];

    render(
      <FeatureProvider user={user}>
        <Veiculos
          vehicles={[financed]}
          categorias={[parcelCat]}
          lancamentos={existingLancamentos}
          manutencoes={[]}
          workShifts={[]}
          refetch={vi.fn()}
          user={user}
        />
      </FeatureProvider>,
    );

    fireEvent.click(screen.getByTitle('Editar'));
    fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '125000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Veículo' }));

    await waitFor(() => {
      expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
      expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    const updateArgs = mockBatchUpdate.mock.calls[0];
    expect((updateArgs[0] as { id: string }).id).toBe(`plan_fin_v-fin-edit_${nextMonthStr}`);
    expect((updateArgs[1] as { valor: number }).valor).toBe(1250);
    expect(mockBatchDelete).not.toHaveBeenCalled();
  });

  it('creates planned installments for Dec/2026, Jan/2027, Feb/2027, and Mar/2027 when updating financed vehicle on 2026-12-22 with due day 5', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
    try {
      const financed: Vehicle = {
        id: 'v-fin-real',
        user_id: 'u1',
        name: 'Onix Financiado',
        plate: 'ONX-2026',
        type: 'own',
        ownership_type: 'financed',
        status: 'active',
        initial_odometer: 15000,
        installment_value: 1284.57,
        installments_total: 36,
        installments_paid: 23,
        payment_due_day: 5,
        created_at: '2026-01-01T00:00:00Z',
      };

      const parcelCat: Categoria = {
        id: 'u1_default_parcela_veiculo',
        user_id: 'u1',
        nome: 'Parcela do veículo',
        tipo: 'despesa',
        is_system_default: true,
        created_at: '2026-01-01T00:00:00Z',
      };

      render(
        <FeatureProvider user={user}>
          <Veiculos
            vehicles={[financed]}
            categorias={[parcelCat]}
            lancamentos={[]}
            manutencoes={[]}
            workShifts={[]}
            refetch={vi.fn()}
            user={user}
          />
        </FeatureProvider>,
      );

      fireEvent.click(screen.getByTitle('Editar'));
      fireEvent.click(screen.getByRole('button', { name: 'Atualizar Veículo' }));

      await waitFor(() => {
        expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
        expect(mockBatchSet).toHaveBeenCalledTimes(4);
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
      });

      const createdIds = mockBatchSet.mock.calls.map((c) => (c[0] as { id: string }).id);
      const createdPayloads = mockBatchSet.mock.calls.map(
        (c) => c[1] as { data: string; valor: number; status: string; observacao: string; planned_source: string },
      );

      expect(createdIds).toEqual([
        'plan_fin_v-fin-real_2026-12-05',
        'plan_fin_v-fin-real_2027-01-05',
        'plan_fin_v-fin-real_2027-02-05',
        'plan_fin_v-fin-real_2027-03-05',
      ]);
      expect(createdPayloads.map((p) => p.data)).toEqual([
        '2026-12-05',
        '2027-01-05',
        '2027-02-05',
        '2027-03-05',
      ]);
      expect(createdPayloads.every((p) => p.valor === 1284.57)).toBe(true);
      expect(createdPayloads.every((p) => p.status === 'planned')).toBe(true);
      expect(createdPayloads.every((p) => p.planned_source === 'vehicle_financing')).toBe(true);
      expect(createdPayloads.map((p) => p.observacao)).toEqual([
        'Parcela 24/36 - Onix Financiado',
        'Parcela 25/36 - Onix Financiado',
        'Parcela 26/36 - Onix Financiado',
        'Parcela 27/36 - Onix Financiado',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('queries Firestore and creates missing "Parcela do veículo" category even when unrelated categories exist in state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 23, 12, 0, 0));
    try {
      const unrelatedCat: Categoria = {
        id: 'cat-comb',
        user_id: 'u1',
        nome: 'Combustível',
        tipo: 'despesa',
        is_system_default: true,
        created_at: '2026-01-01T00:00:00Z',
      };
      mockGetDocs.mockResolvedValueOnce({
        docs: [
          {
            id: 'cat-comb',
            data: () => ({ user_id: 'u1', nome: 'Combustível', tipo: 'despesa', is_system_default: true }),
          },
        ],
      });

      render(
        <FeatureProvider user={user}>
          <Veiculos
            vehicles={[]}
            categorias={[unrelatedCat]}
            lancamentos={[]}
            manutencoes={[]}
            workShifts={[]}
            refetch={vi.fn()}
            user={user}
          />
        </FeatureProvider>,
      );

      fireEvent.click(screen.getByText('Adicionar Veículo'));
      fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Onix Novo' } });
      fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'ONX-9999' } });
      fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '12000' } });

      fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
      fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
      fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '128457' } });
      fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '36' } });
      fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '23' } });
      fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '5' } });

      fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

      await waitFor(() => {
        expect(mockGetDocs).toHaveBeenCalledTimes(1);
        expect(mockSetDoc).toHaveBeenCalledTimes(1);
        expect(mockBatchSet).toHaveBeenCalledTimes(4);
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
      });

      const createdDates = mockBatchSet.mock.calls.map((c) => (c[1] as { data: string }).data);
      expect(createdDates).toEqual(['2026-12-05', '2027-01-05', '2027-02-05', '2027-03-05']);
      expect(mockBatchSet.mock.calls.every((c) => (c[1] as { valor: number }).valor === 1284.57)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows visible error banner and skips insurance prompt modal when planned batch fails on vehicle create', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const parcelCat: Categoria = {
      id: 'u1_default_parcela_veiculo',
      user_id: 'u1',
      nome: 'Parcela do veículo',
      tipo: 'despesa',
      is_system_default: true,
      created_at: '2026-01-01T00:00:00Z',
    };
    mockBatchCommit.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));

    try {
      render(
        <FeatureProvider user={user}>
          <Veiculos
            vehicles={[]}
            categorias={[parcelCat]}
            lancamentos={[]}
            manutencoes={[]}
            workShifts={[]}
            refetch={vi.fn()}
            user={user}
          />
        </FeatureProvider>,
      );

      fireEvent.click(screen.getByText('Adicionar Veículo'));
      fireEvent.change(screen.getByPlaceholderText('Ex: Corolla 2015'), { target: { value: 'Polo Erro' } });
      fireEvent.change(screen.getByPlaceholderText('ABC-1234'), { target: { value: 'ERR-0001' } });
      fireEvent.change(screen.getByPlaceholderText('Ex: 50000'), { target: { value: '5000' } });

      fireEvent.click(screen.getByRole('button', { name: 'Próprio quitado' }));
      fireEvent.click(screen.getByRole('button', { name: 'Próprio financiado' }));
      fireEvent.change(screen.getByLabelText(/Valor da parcela/i), { target: { value: '128457' } });
      fireEvent.change(screen.getByLabelText(/Número total de parcelas/i), { target: { value: '36' } });
      fireEvent.change(screen.getByLabelText(/Parcelas já pagas/i), { target: { value: '23' } });
      fireEvent.change(screen.getByLabelText(/Dia de vencimento da parcela/i), { target: { value: '5' } });

      fireEvent.click(screen.getByRole('button', { name: 'Salvar Veículo' }));

      await waitFor(() => {
        expect(screen.getByTestId('vehicle-page-error-banner')).toBeTruthy();
      });
      expect(screen.getByTestId('vehicle-page-error-banner').textContent).toContain(
        'Missing or insufficient permissions.',
      );
      expect(screen.queryByTestId('new-vehicle-insurance-prompt')).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalled();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

