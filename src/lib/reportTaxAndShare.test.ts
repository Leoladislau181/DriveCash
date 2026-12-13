import { describe, expect, it } from 'vitest';
import { Categoria, Lancamento } from '@/types';
import {
  buildAccountantTaxShareText,
  buildWhatsAppReportSummary,
  calculatePeriodTaxSummary,
} from './reportTaxAndShare';

function makeCategory(overrides: Partial<Categoria>): Categoria {
  return {
    id: overrides.id || 'cat-1',
    user_id: 'u1',
    nome: overrides.nome || 'Categoria',
    tipo: overrides.tipo || 'despesa',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeLancamento(overrides: Partial<Lancamento>): Lancamento {
  return {
    id: overrides.id || 'l-1',
    user_id: 'u1',
    categoria_id: overrides.categoria_id || 'cat-1',
    tipo: overrides.tipo || 'despesa',
    valor: overrides.valor ?? 100,
    data: overrides.data || '2026-06-10',
    observacao: overrides.observacao || '',
    created_at: '2026-06-10T10:00:00Z',
    ...overrides,
  };
}

describe('reportTaxAndShare', () => {
  it('separates deductible, non-deductible, and personal expenses to compute IR estimated base', () => {
    const fuelCat = makeCategory({ id: 'cat-fuel', nome: 'Combustível', is_deductible: true });
    const maintCat = makeCategory({ id: 'cat-maint', nome: 'Manutenção', is_deductible: true });
    const foodCat = makeCategory({ id: 'cat-food', nome: 'Alimentação', is_deductible: false });
    const customCat = makeCategory({ id: 'cat-custom', nome: 'Estacionamento' }); // undefined => not marked deductible
    const appCat = makeCategory({ id: 'cat-uber', nome: 'Uber', tipo: 'receita', is_deductible: false });
    const personalCat = makeCategory({ id: 'cat-pers', nome: 'Mercado', tipo: 'pessoal', is_deductible: true });

    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 5000, categoria_id: appCat.id, categorias: appCat }),
      makeLancamento({ id: 'r2', tipo: 'receita', valor: 1500, categoria_id: appCat.id, categorias: appCat }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 1200, categoria_id: fuelCat.id, categorias: fuelCat }),
      // Missing embedded categorias object, should resolve via fallback categorias list
      makeLancamento({ id: 'd2', tipo: 'despesa', valor: 800, categoria_id: maintCat.id }),
      makeLancamento({ id: 'd3', tipo: 'despesa', valor: 350, categoria_id: foodCat.id, categorias: foodCat }),
      makeLancamento({ id: 'd4', tipo: 'despesa', valor: 150, categoria_id: customCat.id, categorias: customCat }),
      // Personal expenses must never enter operational/IR expenses
      makeLancamento({ id: 'p1', tipo: 'pessoal', valor: 900, categoria_id: personalCat.id, categorias: personalCat }),
    ];

    const result = calculatePeriodTaxSummary(lancamentos, [
      fuelCat,
      maintCat,
      foodCat,
      customCat,
      appCat,
      personalCat,
    ]);

    expect(result.receitaBruta).toBe(6500);
    expect(result.receitasCount).toBe(2);
    expect(result.despesasDedutiveis).toBe(2000);
    expect(result.dedutiveisCount).toBe(2);
    expect(result.despesasNaoDedutiveis).toBe(500);
    expect(result.naoDedutiveisCount).toBe(2);
    expect(result.despesasTotais).toBe(2500);
    expect(result.usoPessoalTotal).toBe(900);
    expect(result.resultadoOperacional).toBe(4500);
    expect(result.baseEstimadaIr).toBe(4500);
    expect(result.excedenteDedutivel).toBe(0);
    expect(result.dedutibilidadePercent).toBe(80);
    expect(result.dedutiveisPorCategoria.map((c) => c.nome)).toEqual(['Combustível', 'Manutenção']);
    expect(result.naoDedutiveisPorCategoria.map((c) => c.nome)).toEqual(['Alimentação', 'Estacionamento']);
  });

  it('floors IR estimated base at zero and exposes excess deductible expenses when deductions exceed revenue', () => {
    const fuelCat = makeCategory({ id: 'cat-fuel', nome: 'Combustível', is_deductible: true });
    const lancamentos: Lancamento[] = [
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 1000 }),
      makeLancamento({ id: 'd1', tipo: 'despesa', valor: 1450, categoria_id: fuelCat.id, categorias: fuelCat }),
    ];

    const result = calculatePeriodTaxSummary(lancamentos, [fuelCat]);

    expect(result.resultadoOperacional).toBe(-450);
    expect(result.baseEstimadaIr).toBe(0);
    expect(result.excedenteDedutivel).toBe(450);
  });

  it('formats organized WhatsApp and accountant share summaries with period, financials, KM, and hours', () => {
    const text = buildWhatsAppReportSummary({
      periodLabel: 'Dezembro de 2026',
      vehicleLabel: 'Onix Plus (ABC-1234)',
      receitas: 4500,
      despesas: 1500,
      saldo: 3000,
      margemLucro: 66.666,
      kmTotal: 2400,
      totalHours: 140.5,
      ganhoPorKm: 1.875,
      ganhoPorHora: 32.028,
    });

    expect(text).toContain('*Resumo DriveCash*');
    expect(text).toContain('*Período:* Dezembro de 2026');
    expect(text).toContain('*Veículo:* Onix Plus (ABC-1234)');
    expect(text).toContain('*Receitas:* R$ 4.500,00');
    expect(text).toContain('*Despesas:* R$ 1.500,00');
    expect(text).toContain('*Saldo:* R$ 3.000,00 (Margem: 66,7%)');
    expect(text).toContain('*KM rodados:* 2.400 km (R$ 1,88/km)');
    expect(text).toContain('*Horas trabalhadas:* 140h 30m (R$ 32,03/h)');

    const taxSummary = calculatePeriodTaxSummary([
      makeLancamento({ id: 'r1', tipo: 'receita', valor: 4500 }),
      makeLancamento({
        id: 'd1',
        tipo: 'despesa',
        valor: 1200,
        categorias: makeCategory({ id: 'c1', nome: 'Combustível', is_deductible: true }),
      }),
      makeLancamento({
        id: 'd2',
        tipo: 'despesa',
        valor: 300,
        categorias: makeCategory({ id: 'c2', nome: 'Lanche', is_deductible: false }),
      }),
    ]);

    const accountantText = buildAccountantTaxShareText({
      periodLabel: 'Dezembro de 2026',
      vehicleLabel: 'Todos os veículos',
      summary: taxSummary,
    });

    expect(accountantText).toContain('*Receita Bruta:* R$ 4.500,00');
    expect(accountantText).toContain('*Despesas Dedutíveis:* R$ 1.200,00 (1 lançamento)');
    expect(accountantText).toContain('*Despesas Não Dedutíveis:* R$ 300,00 (1 lançamento)');
    expect(accountantText).toContain('*Base Estimada (Receita - Dedutíveis):* R$ 3.300,00');
    expect(accountantText).toContain('- Combustível: R$ 1.200,00');
  });
});
