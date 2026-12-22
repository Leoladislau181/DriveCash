import { describe, expect, it, vi } from 'vitest';
import {
  applyFinancePatch,
  FinanceBaseData,
  notifyFinancePatch,
  showAppToast,
  subscribeAppToast,
  subscribeFinancePatch,
} from './appFeedback';
import type { Categoria, Lancamento, Vehicle } from '@/types';

const catFuel: Categoria = {
  id: 'c_fuel',
  user_id: 'u1',
  nome: 'Combustível',
  tipo: 'despesa',
  is_system_default: true,
  created_at: '2026-01-01T00:00:00.000Z',
};

const vehOnix: Vehicle = {
  id: 'v1',
  user_id: 'u1',
  name: 'Onix',
  plate: 'ABC1D23',
  type: 'own',
  status: 'active',
  initial_odometer: 10000,
  created_at: '2026-01-01T00:00:00.000Z',
};

const baseData = (): FinanceBaseData => ({
  categorias: [catFuel],
  vehicles: [vehOnix],
  manutencoes: [],
  lancamentos: [
    {
      id: 'l1',
      user_id: 'u1',
      categoria_id: 'c_fuel',
      vehicle_id: 'v1',
      tipo: 'despesa',
      valor: 100,
      observacao: '',
      data: '2026-05-01',
      created_at: '2026-05-01T10:00:00.000Z',
      categorias: catFuel,
      vehicles: vehOnix,
    },
  ],
  workShifts: [],
  calculatorGoals: [],
  insurances: [],
});

describe('appFeedback', () => {
  it('immediately upserts and deletes lancamentos with attached category and vehicle refs sorted by date desc', () => {
    const newEntry: Lancamento = {
      id: 'l2',
      user_id: 'u1',
      categoria_id: 'c_fuel',
      vehicle_id: 'v1',
      tipo: 'despesa',
      valor: 150,
      observacao: '',
      data: '2026-05-10',
      created_at: '2026-05-10T10:00:00.000Z',
    };

    const afterInsert = applyFinancePatch(baseData(), {
      collection: 'lancamentos',
      op: 'upsert',
      item: newEntry,
    });
    expect(afterInsert.lancamentos.map((l) => l.id)).toEqual(['l2', 'l1']);
    expect(afterInsert.lancamentos[0].categorias?.nome).toBe('Combustível');
    expect(afterInsert.lancamentos[0].vehicles?.name).toBe('Onix');

    const afterEdit = applyFinancePatch(afterInsert, {
      collection: 'lancamentos',
      op: 'upsert',
      item: { ...newEntry, valor: 200 },
    });
    expect(afterEdit.lancamentos[0].valor).toBe(200);

    const afterDelete = applyFinancePatch(afterEdit, {
      collection: 'lancamentos',
      op: 'delete',
      id: 'l2',
    });
    expect(afterDelete.lancamentos.map((l) => l.id)).toEqual(['l1']);
  });

  it('propagates category and vehicle renames to linked lancamentos immediately', () => {
    const afterCatRename = applyFinancePatch(baseData(), {
      collection: 'categorias',
      op: 'upsert',
      item: { ...catFuel, nome: 'Gasolina' },
    });
    expect(afterCatRename.lancamentos[0].categorias?.nome).toBe('Gasolina');

    const afterVehRename = applyFinancePatch(afterCatRename, {
      collection: 'vehicles',
      op: 'upsert',
      item: { ...vehOnix, name: 'Onix Plus' },
    });
    expect(afterVehRename.lancamentos[0].vehicles?.name).toBe('Onix Plus');
  });

  it('preserves offline queue items when applying optimistic patches and emits toasts/patches to subscribers', () => {
    const base = baseData();
    base.lancamentos.push({
      id: 'offline_1',
      user_id: 'u1',
      categoria_id: 'c_fuel',
      tipo: 'despesa',
      valor: 50,
      observacao: '',
      data: '2026-05-12',
      created_at: '2026-05-12T10:00:00.000Z',
      syncStatus: 'pending',
    });

    const afterOnlineDelete = applyFinancePatch(base, {
      collection: 'lancamentos',
      op: 'delete',
      id: 'l1',
    });
    expect(afterOnlineDelete.lancamentos).toHaveLength(1);
    expect(afterOnlineDelete.lancamentos[0].syncStatus).toBe('pending');

    const toastListener = vi.fn();
    const unsubToast = subscribeAppToast(toastListener);
    showAppToast('Salvo!', 'success');
    expect(toastListener).toHaveBeenCalledTimes(1);
    expect(toastListener.mock.calls[0][0]).toMatchObject({ message: 'Salvo!', tone: 'success' });
    unsubToast();

    const patchListener = vi.fn();
    const unsubPatch = subscribeFinancePatch(patchListener);
    notifyFinancePatch('u1', { collection: 'vehicles', op: 'delete', id: 'v1' });
    expect(patchListener).toHaveBeenCalledWith('u1', { collection: 'vehicles', op: 'delete', id: 'v1' });
    unsubPatch();
  });
});
