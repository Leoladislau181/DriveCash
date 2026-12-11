import { describe, expect, it } from 'vitest';
import {
  buildDefaultMergedObservacao,
  buildMergedLancamentoPayloads,
  buildUpdatedObservacao,
  calculateMergedKmAndOdometer,
  expandSelectedLancamentos,
  getRowSelectionKey,
  MAX_OBSERVACAO_LENGTH,
  validateMergeEligibility,
} from './lancamentosBulk';
import { Categoria, Lancamento, Vehicle } from '@/types';

const mockCategorias: Categoria[] = [
  { id: 'cat-uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
  { id: 'cat-99', user_id: 'u1', nome: '99Pop', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
  { id: 'cat-fuel', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', created_at: '2026-01-01T00:00:00Z' },
  { id: 'cat-food', user_id: 'u1', nome: 'Alimentação', tipo: 'despesa', created_at: '2026-01-01T00:00:00Z' },
];

const mockVehicles: Vehicle[] = [
  {
    id: 'v1',
    user_id: 'u1',
    name: 'Onix',
    plate: 'ABC1D23',
    type: 'own',
    status: 'active',
    initial_odometer: 10000,
    created_at: '2026-01-01T00:00:00Z',
  },
];

function makeLancamento(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: 'l-default',
    user_id: 'u1',
    tipo: 'receita',
    categoria_id: 'cat-uber',
    valor: 100,
    data: '2026-05-01',
    observacao: '',
    created_at: '2026-05-01T12:00:00Z',
    ...overrides,
  };
}

describe('lancamentosBulk', () => {
  it('validates merge eligibility strictly (receita+receita or despesa+despesa only)', () => {
    const r1 = makeLancamento({ id: 'r1', tipo: 'receita' });
    const r2 = makeLancamento({ id: 'r2', tipo: 'receita' });
    const d1 = makeLancamento({ id: 'd1', tipo: 'despesa', categoria_id: 'cat-fuel' });
    const d2 = makeLancamento({ id: 'd2', tipo: 'despesa', categoria_id: 'cat-food' });
    const p1 = makeLancamento({ id: 'p1', tipo: 'pessoal' });

    expect(validateMergeEligibility(1, [r1]).canMerge).toBe(false);
    expect(validateMergeEligibility(2, [r1, r2])).toEqual({ canMerge: true, tipo: 'receita' });
    expect(validateMergeEligibility(2, [d1, d2])).toEqual({ canMerge: true, tipo: 'despesa' });
    expect(validateMergeEligibility(2, [r1, d1]).canMerge).toBe(false);
    expect(validateMergeEligibility(2, [r1, p1]).canMerge).toBe(false);
    expect(validateMergeEligibility(2, [d1, p1]).canMerge).toBe(false);
  });

  it('expands grouped selection keys into all underlying documents', () => {
    const g1 = makeLancamento({ id: 'g1', group_id: 'grp-1', categoria_id: 'cat-uber', valor: 80 });
    const g2 = makeLancamento({ id: 'g2', group_id: 'grp-1', categoria_id: 'cat-99', valor: 40 });
    const single = makeLancamento({ id: 's1', categoria_id: 'cat-uber', valor: 50 });
    const other = makeLancamento({ id: 's2', categoria_id: 'cat-99', valor: 30 });

    const keys = new Set([getRowSelectionKey(g1), getRowSelectionKey(single)]);
    const expanded = expandSelectedLancamentos(keys, [g1, g2, single, other]);
    expect(expanded.map((i) => i.id)).toEqual(['g1', 'g2', 's1']);
  });

  it('sums entries of the same category into a single ungrouped record', () => {
    const r1 = makeLancamento({ id: 'r1', categoria_id: 'cat-uber', valor: 120.4, km_rodados: 60, odometro_receita: 10060, vehicle_id: 'v1' });
    const r2 = makeLancamento({ id: 'r2', categoria_id: 'cat-uber', valor: 79.6, km_rodados: 40, odometro_receita: 10500, vehicle_id: 'v1', data: '2026-05-03' });

    const result = buildMergedLancamentoPayloads([r1, r2], [r1, r2], mockVehicles, mockCategorias, {
      userId: 'u1',
      tipo: 'receita',
      data: '2026-05-03',
      vehicleId: 'v1',
      observacao: 'Dia consolidado',
      newGroupId: 'grp-new',
    });

    expect(result.isMultiple).toBe(false);
    expect(result.groupId).toBeNull();
    expect(result.payloads).toHaveLength(1);
    expect(result.payloads[0].group_id).toBeUndefined();
    expect(result.payloads[0].categoria_id).toBe('cat-uber');
    expect(result.payloads[0].valor).toBe(200);
    // Must sum km_rodados (60 + 40 = 100), NOT max - min (10500 - 10060 = 440)
    expect(result.payloads[0].km_rodados).toBe(100);
    expect(result.payloads[0].odometro_receita).toBe(10500);
  });

  it('keeps different categories separated in a multiple-category group while summing matching ones', () => {
    const r1 = makeLancamento({ id: 'r1', categoria_id: 'cat-uber', valor: 100, km_rodados: 50, odometro_receita: 10050, vehicle_id: 'v1', data: '2026-05-01' });
    const r2 = makeLancamento({ id: 'r2', categoria_id: 'cat-99', valor: 100, km_rodados: 30, odometro_receita: 10080, vehicle_id: 'v1', data: '2026-05-02' });
    const r3 = makeLancamento({ id: 'r3', categoria_id: 'cat-uber', valor: 200, km_rodados: 120, odometro_receita: 10900, vehicle_id: 'v1', data: '2026-05-05' });

    const result = buildMergedLancamentoPayloads([r1, r2, r3], [r1, r2, r3], mockVehicles, mockCategorias, {
      userId: 'u1',
      tipo: 'receita',
      data: '2026-05-05',
      vehicleId: 'v1',
      observacao: 'Uber + 99',
      newGroupId: 'grp-merged',
    });

    expect(result.isMultiple).toBe(true);
    expect(result.groupId).toBe('grp-merged');
    expect(result.totalValue).toBe(400);
    expect(result.totalKmRodados).toBe(200); // 50 + 30 + 120, NOT 10900 - 10050 (850)
    expect(result.payloads).toHaveLength(2);

    const uber = result.payloads.find((p) => p.categoria_id === 'cat-uber')!;
    const ninetyNine = result.payloads.find((p) => p.categoria_id === 'cat-99')!;
    expect(uber.valor).toBe(300);
    expect(uber.group_id).toBe('grp-merged');
    expect(ninetyNine.valor).toBe(100);
    expect(ninetyNine.group_id).toBe('grp-merged');
    // Proportional KM distribution sums strictly back to totalKmRodados
    expect((uber.km_rodados || 0) + (ninetyNine.km_rodados || 0)).toBe(200);
  });

  it('resolves missing km_rodados from each entry preceding vehicle odometer instead of max minus min', () => {
    const r1 = makeLancamento({ id: 'r1', vehicle_id: 'v1', odometro_receita: 10120, data: '2026-05-01' }); // 10120 - 10000 = 120
    const personalGap = makeLancamento({ id: 'p1', tipo: 'pessoal', vehicle_id: 'v1', odometer: 10500, data: '2026-05-02' });
    const r2 = makeLancamento({ id: 'r2', vehicle_id: 'v1', odometro_receita: 10580, data: '2026-05-03' }); // 10580 - 10500 = 80

    const { totalKmRodados, latestOdometer } = calculateMergedKmAndOdometer(
      [r1, r2],
      'receita',
      [r1, personalGap, r2],
      mockVehicles,
    );

    expect(totalKmRodados).toBe(200);
    expect(latestOdometer).toBe(10580);
  });

  it('consolidates fuel liters and weighted price when summing same fuel category', () => {
    const f1 = makeLancamento({
      id: 'f1',
      tipo: 'despesa',
      categoria_id: 'cat-fuel',
      valor: 100,
      fuel_liters: 20,
      fuel_price_per_liter: 5,
      fuel_type: 'gasolina',
      is_full_tank: false,
      vehicle_id: 'v1',
      data: '2026-05-01',
    });
    const f2 = makeLancamento({
      id: 'f2',
      tipo: 'despesa',
      categoria_id: 'cat-fuel',
      valor: 180,
      fuel_liters: 30,
      fuel_price_per_liter: 6,
      fuel_type: 'gasolina',
      is_full_tank: true,
      vehicle_id: 'v1',
      data: '2026-05-02',
    });

    const result = buildMergedLancamentoPayloads([f1, f2], [f1, f2], mockVehicles, mockCategorias, {
      userId: 'u1',
      tipo: 'despesa',
      data: '2026-05-02',
      vehicleId: 'v1',
      observacao: '',
      newGroupId: 'grp-fuel',
    });

    expect(result.payloads).toHaveLength(1);
    expect(result.payloads[0].valor).toBe(280);
    expect(result.payloads[0].fuel_liters).toBe(50);
    expect(result.payloads[0].fuel_price_per_liter).toBe(5.6);
    expect(result.payloads[0].fuel_type).toBe('gasolina');
    expect(result.payloads[0].is_full_tank).toBe(true);
  });

  it('supports append, replace, deduplication, and 500-char clamping for observations', () => {
    expect(buildUpdatedObservacao('Manhã', 'Tarde', 'append')).toBe('Manhã | Tarde');
    expect(buildUpdatedObservacao('', 'Tarde', 'append')).toBe('Tarde');
    expect(buildUpdatedObservacao('Manhã', 'Novo texto', 'replace')).toBe('Novo texto');
    expect(buildUpdatedObservacao('A'.repeat(495), '1234567890', 'append')).toHaveLength(MAX_OBSERVACAO_LENGTH);

    const items = [
      makeLancamento({ id: '1', observacao: 'Centro', data: '2026-05-02' }),
      makeLancamento({ id: '2', observacao: 'Centro', data: '2026-05-02' }),
      makeLancamento({ id: '3', observacao: 'Aeroporto', data: '2026-05-01' }),
    ];
    expect(buildDefaultMergedObservacao(items)).toBe('Centro | Aeroporto');
  });
});
