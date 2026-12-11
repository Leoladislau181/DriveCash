import { describe, expect, it } from 'vitest';
import { Lancamento } from '@/types';
import {
  UNCATEGORIZED_ID,
  buildCategoryBreakdown,
  buildDonutSlices,
} from './reportCategories';

function makeEntry(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l1',
    user_id: 'u1',
    categoria_id: overrides.categoria_id ?? 'c1',
    tipo: overrides.tipo || 'receita',
    valor: overrides.valor ?? 100,
    observacao: overrides.observacao ?? 'Corrida',
    data: overrides.data || '2026-05-10',
    created_at: '2026-05-10T10:00:00Z',
    categorias: overrides.categorias,
    ...overrides,
  };
}

describe('reportCategories', () => {
  it('aggregates total, percentage share, count, average ticket and excludes other flow types', () => {
    const entries: Lancamento[] = [
      makeEntry({
        id: 'r1',
        tipo: 'receita',
        valor: 300,
        data: '2026-05-08',
        categoria_id: 'uber',
        categorias: { id: 'uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'r2',
        tipo: 'receita',
        valor: 500,
        data: '2026-05-12',
        categoria_id: 'uber',
        categorias: { id: 'uber', user_id: 'u1', nome: 'Uber', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'r3',
        tipo: 'receita',
        valor: 200,
        data: '2026-05-09',
        categoria_id: '99',
        categorias: { id: '99', user_id: 'u1', nome: '99', tipo: 'receita', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'd1',
        tipo: 'despesa',
        valor: 150,
        data: '2026-05-10',
        categoria_id: 'fuel',
        categorias: { id: 'fuel', user_id: 'u1', nome: 'Combustível', tipo: 'despesa', created_at: '2026-01-01T00:00:00Z' },
      }),
      makeEntry({
        id: 'p1',
        tipo: 'pessoal',
        valor: 400,
        data: '2026-05-11',
        categoria_id: 'pers',
      }),
    ];

    const receitas = buildCategoryBreakdown(entries, 'receita');
    expect(receitas.total).toBe(1000);
    expect(receitas.totalCount).toBe(3);
    expect(receitas.items).toHaveLength(2);
    expect(receitas.items[0]).toMatchObject({
      id: 'uber',
      nome: 'Uber',
      total: 800,
      count: 2,
      ticketMedio: 400,
      percent: 80,
    });
    // Drill-down entries sorted newest date first
    expect(receitas.items[0].lancamentos.map((l) => l.id)).toEqual(['r2', 'r1']);
    expect(receitas.items[1]).toMatchObject({
      id: '99',
      total: 200,
      count: 1,
      ticketMedio: 200,
      percent: 20,
    });

    const despesas = buildCategoryBreakdown(entries, 'despesa');
    expect(despesas.total).toBe(150);
    expect(despesas.totalCount).toBe(1);
    expect(despesas.items[0].nome).toBe('Combustível');
  });

  it('groups entries without category info under Sem categoria', () => {
    const entries: Lancamento[] = [
      makeEntry({ id: 'd1', tipo: 'despesa', valor: 75, categoria_id: '', categorias: undefined }),
    ];

    const despesas = buildCategoryBreakdown(entries, 'despesa');
    expect(despesas.items[0]).toMatchObject({
      id: UNCATEGORIZED_ID,
      nome: 'Sem categoria',
      total: 75,
      percent: 100,
    });
  });

  it('collapses trailing categories beyond maxSlices into Outras while preserving total share', () => {
    const entries: Lancamento[] = Array.from({ length: 8 }, (_, idx) =>
      makeEntry({
        id: `d${idx}`,
        tipo: 'despesa',
        valor: (8 - idx) * 100,
        categoria_id: `cat-${idx}`,
        categorias: { id: `cat-${idx}`, user_id: 'u1', nome: `Cat ${idx + 1}`, tipo: 'despesa', created_at: '2026-01-01T00:00:00Z' },
      }),
    );

    const breakdown = buildCategoryBreakdown(entries, 'despesa');
    const slices = buildDonutSlices(breakdown.items, 6);

    expect(slices).toHaveLength(7);
    expect(slices[6]).toMatchObject({
      isOthers: true,
      nome: 'Outras (2)',
      valor: 300, // 200 + 100
    });
    const totalPercent = slices.reduce((sum, s) => sum + s.percent, 0);
    expect(totalPercent).toBeCloseTo(100, 5);
  });
});
