import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { Lancamentos } from './lancamentos';
import {
  createMemoryOfflineStorage,
  loadOfflineQueue,
  mergeLancamentosWithQueue,
  mergeVehiclesWithQueue,
  resetOfflineStorageAdapter,
  setOfflineStorageAdapterForTesting,
} from '@/lib/offlineStore';
import { syncOfflineQueue, type OfflineSyncFirestoreAdapter } from '@/lib/offlineSync';
import type { Categoria, Lancamento, User, Vehicle } from '@/types';

const commitMock = vi.fn(async () => {});
const batchSetMock = vi.fn();
const batchUpdateMock = vi.fn();
const batchDeleteMock = vi.fn();
const updateDocMock = vi.fn(async (_ref?: unknown, _data?: unknown) => {});
let onlineState = true;

vi.mock('@/lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
  OperationType: { GET: 'GET', WRITE: 'WRITE', LIST: 'LIST', CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  stripUndefined: (v: unknown) => v,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  doc: vi.fn((colOrDb: unknown, nameOrId?: string, id?: string) => {
    if (typeof nameOrId === 'string' && typeof id === 'string') {
      return { collection: nameOrId, id };
    }
    return { collection: (colOrDb as { name?: string })?.name ?? 'lancamentos', id: 'new-doc-id' };
  }),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  limit: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: vi.fn(),
  updateDoc: (ref: unknown, data: unknown) => updateDocMock(ref, data),
  where: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: batchSetMock,
    update: batchUpdateMock,
    delete: batchDeleteMock,
    commit: commitMock,
  })),
}));

vi.mock('@/lib/offlineStore', async () => {
  const actual = await vi.importActual<typeof import('@/lib/offlineStore')>('@/lib/offlineStore');
  return {
    ...actual,
    isNetworkOnline: () => onlineState,
  };
});

const baseUser: User = {
  id: 'u1',
  email: 'motorista@example.com',
  nome: 'Motorista Teste',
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

const categorias: Categoria[] = [
  {
    id: 'cat-parcela',
    user_id: 'u1',
    nome: 'Parcela do veículo',
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: false,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const todayIso = (() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
})();

function makeVehicle(installmentsPaid: number): Vehicle {
  return {
    id: 'veh-fin-1',
    user_id: 'u1',
    name: 'Corolla Financiado',
    plate: 'FIN-1213',
    type: 'own',
    ownership_type: 'financed',
    vehicle_category: 'car',
    status: 'active',
    initial_odometer: 10000,
    installment_value: 1500,
    installments_total: 48,
    installments_paid: installmentsPaid,
    payment_due_day: 20,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function makeInstallment(status: 'planned' | 'realized'): Lancamento {
  return {
    id: 'plan_fin_veh-fin-1_' + todayIso,
    user_id: 'u1',
    tipo: 'despesa',
    categoria_id: 'cat-parcela',
    vehicle_id: 'veh-fin-1',
    valor: 1500,
    data: todayIso,
    observacao: 'Parcela 13/48 - Corolla Financiado',
    status,
    planned_source: 'vehicle_financing',
    planned_key: `financing_veh-fin-1_${todayIso}`,
    created_at: `${todayIso}T10:00:00Z`,
  };
}

function renderLancamentos(vehicle: Vehicle, entry: Lancamento) {
  return render(
    <FeatureProvider user={baseUser}>
      <Lancamentos
        categorias={categorias}
        lancamentos={[entry]}
        vehicles={[vehicle]}
        workShifts={[]}
        refetch={vi.fn()}
        user={baseUser}
      />
    </FeatureProvider>,
  );
}

beforeEach(() => {
  onlineState = true;
  setOfflineStorageAdapterForTesting(createMemoryOfflineStorage());
  commitMock.mockClear();
  batchSetMock.mockClear();
  batchUpdateMock.mockClear();
  batchDeleteMock.mockClear();
  updateDocMock.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  resetOfflineStorageAdapter();
});

function openEditForm() {
  const rowText = screen.getAllByText('Parcela 13/48 - Corolla Financiado')[0];
  fireEvent.click(rowText);
  const editButtons = screen.queryAllByRole('button', { name: /Editar/i });
  if (editButtons.length > 0) {
    fireEvent.click(editButtons[0]);
    return;
  }
  const iconButton = Array.from(document.querySelectorAll('button')).find((btn) =>
    btn.querySelector('svg.lucide-square-pen, svg.lucide-pencil, svg.lucide-edit-2'),
  );
  if (!iconButton) throw new Error('Edit button not found');
  fireEvent.click(iconButton);
}

describe('Lancamentos financing installment edit revert/confirm', () => {
  it('updates installments_paid when editing status: confirm (12->13), revert (13->12), confirm again (12->13)', async () => {
    // 1) Confirm via edit (12 -> 13)
    const { unmount: unmount1 } = renderLancamentos(makeVehicle(12), makeInstallment('planned'));
    openEditForm();
    const toggle1 = screen.getByTestId('lancamento-status-toggle');
    expect(toggle1.getAttribute('aria-pressed')).toBe('false');
    expect(toggle1.textContent).toContain('Previsto');
    fireEvent.click(toggle1);
    expect(toggle1.getAttribute('aria-pressed')).toBe('true');
    expect(toggle1.textContent).toContain('Realizado');
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(() => expect(commitMock).toHaveBeenCalledTimes(1));
    expect(batchUpdateMock).toHaveBeenCalledWith(
      { collection: 'vehicles', id: 'veh-fin-1' },
      { installments_paid: 13, updatedAt: 'SERVER_TS' },
    );
    unmount1();

    // 2) Revert via edit (13 -> 12)
    commitMock.mockClear();
    batchUpdateMock.mockClear();
    const { unmount: unmount2 } = renderLancamentos(makeVehicle(13), makeInstallment('realized'));
    openEditForm();
    const toggle2 = screen.getByTestId('lancamento-status-toggle');
    expect(toggle2.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle2);
    expect(toggle2.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(() => expect(commitMock).toHaveBeenCalledTimes(1));
    expect(batchUpdateMock).toHaveBeenCalledWith(
      { collection: 'vehicles', id: 'veh-fin-1' },
      { installments_paid: 12, updatedAt: 'SERVER_TS' },
    );
    unmount2();

    // 3) Confirm again via edit (12 -> 13)
    commitMock.mockClear();
    batchUpdateMock.mockClear();
    renderLancamentos(makeVehicle(12), makeInstallment('planned'));
    openEditForm();
    fireEvent.click(screen.getByTestId('lancamento-status-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(() => expect(commitMock).toHaveBeenCalledTimes(1));
    expect(batchUpdateMock).toHaveBeenCalledWith(
      { collection: 'vehicles', id: 'veh-fin-1' },
      { installments_paid: 13, updatedAt: 'SERVER_TS' },
    );
  });

  it('never decrements below zero when reverting with installments_paid === 0', async () => {
    renderLancamentos(makeVehicle(0), makeInstallment('realized'));
    openEditForm();
    fireEvent.click(screen.getByTestId('lancamento-status-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(() => expect(commitMock).toHaveBeenCalledTimes(1));
    expect(batchUpdateMock).not.toHaveBeenCalled();
  });

  it('does not adjust installments_paid when editing without changing status', async () => {
    renderLancamentos(makeVehicle(13), makeInstallment('realized'));
    openEditForm();
    fireEvent.change(screen.getByPlaceholderText(/Detalhes do lançamento/i), { target: { value: 'Parcela 13 conferida' } });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(() => expect(commitMock).toHaveBeenCalledTimes(1));
    expect(batchUpdateMock).not.toHaveBeenCalled();
  });

  it('queues financing status revert/confirm offline via edit and syncs cleanly without duplicating', async () => {
    onlineState = false;
    const baseVehicle = makeVehicle(13);
    const baseEntry = makeInstallment('realized');

    // Revert offline via edit (13 -> 12)
    renderLancamentos(baseVehicle, baseEntry);
    openEditForm();
    fireEvent.click(screen.getByTestId('lancamento-status-toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar Lançamento' }));

    await waitFor(async () => {
      expect(await loadOfflineQueue('u1')).toHaveLength(2);
    });
    expect(commitMock).not.toHaveBeenCalled();

    const queue = await loadOfflineQueue('u1');
    expect(mergeLancamentosWithQueue([baseEntry], queue, categorias, [baseVehicle])[0].status).toBe('planned');
    expect(mergeVehiclesWithQueue([baseVehicle], queue)[0].installments_paid).toBe(12);

    const adapter: OfflineSyncFirestoreAdapter = {
      docExists: vi.fn(async () => true),
      setDocCreate: vi.fn(async () => undefined),
      setDocsBatchCreate: vi.fn(async () => undefined),
      updateDocFields: vi.fn(async () => undefined),
    };

    const syncRes = await syncOfflineQueue('u1', { adapter, isOnlineFn: () => true });
    expect(syncRes.syncedCount).toBe(2);
    expect(adapter.updateDocFields).toHaveBeenCalledWith(
      'vehicles',
      'veh-fin-1',
      { installments_paid: 12 },
    );
    expect(adapter.updateDocFields).toHaveBeenCalledWith(
      'lancamentos',
      baseEntry.id,
      expect.objectContaining({ status: 'planned', planned_source: 'vehicle_financing' }),
    );
  });
});
