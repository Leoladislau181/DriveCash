import { Categoria, Lancamento } from '@/types';
import { formatCurrency } from '@/lib/utils';

export interface TaxCategoryLine {
  id: string;
  nome: string;
  total: number;
  count: number;
  percent: number;
}

export interface TaxSummaryResult {
  receitaBruta: number;
  receitasCount: number;
  despesasTotais: number;
  despesasDedutiveis: number;
  dedutiveisCount: number;
  despesasNaoDedutiveis: number;
  naoDedutiveisCount: number;
  usoPessoalTotal: number;
  usoPessoalCount: number;
  resultadoOperacional: number;
  baseEstimadaIr: number;
  excedenteDedutivel: number;
  dedutibilidadePercent: number;
  dedutiveisPorCategoria: TaxCategoryLine[];
  naoDedutiveisPorCategoria: TaxCategoryLine[];
}

export interface WhatsAppSummaryInput {
  periodLabel: string;
  vehicleLabel: string;
  receitas: number;
  despesas: number;
  saldo: number;
  margemLucro: number;
  kmTotal: number;
  totalHours: number;
  ganhoPorKm?: number;
  ganhoPorHora?: number;
  custoDeRodar?: number;
  custoDeTerRealizado?: number;
  depreciacaoEstimada?: number;
  resultadoOperacional?: number;
  resultadoFinal?: number;
}

export interface AccountantShareInput {
  periodLabel: string;
  vehicleLabel: string;
  summary: TaxSummaryResult;
}

function formatPlainCurrency(value: number): string {
  return formatCurrency(value).replace(/\u00a0/g, ' ');
}

export function formatHoursMinutes(totalHours: number): string {
  const totalMinutes = Math.round(Math.max(0, totalHours) * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function calculatePeriodTaxSummary(
  lancamentos: Lancamento[],
  categorias: Categoria[] = [],
): TaxSummaryResult {
  const categoryById = new Map<string, Categoria>();
  categorias.forEach((c) => {
    categoryById.set(c.id, c);
  });

  let receitaBruta = 0;
  let receitasCount = 0;
  let despesasDedutiveis = 0;
  let dedutiveisCount = 0;
  let despesasNaoDedutiveis = 0;
  let naoDedutiveisCount = 0;
  let usoPessoalTotal = 0;
  let usoPessoalCount = 0;

  const deductibleGroups = new Map<string, { id: string; nome: string; total: number; count: number }>();
  const nonDeductibleGroups = new Map<string, { id: string; nome: string; total: number; count: number }>();

  lancamentos.forEach((l) => {
    const valor = Number(l.valor) || 0;

    if (l.tipo === 'receita') {
      receitaBruta += valor;
      receitasCount += 1;
      return;
    }

    if (l.tipo === 'pessoal') {
      usoPessoalTotal += valor;
      usoPessoalCount += 1;
      return;
    }

    if (l.tipo === 'despesa') {
      const resolvedCat = l.categorias ?? categoryById.get(l.categoria_id);
      const isDeductible = resolvedCat?.is_deductible === true;
      const catId = resolvedCat?.id || l.categoria_id || '__sem_categoria__';
      const catName = resolvedCat?.nome?.trim() || 'Sem categoria';

      if (isDeductible) {
        despesasDedutiveis += valor;
        dedutiveisCount += 1;
        const current = deductibleGroups.get(catId) ?? { id: catId, nome: catName, total: 0, count: 0 };
        current.total += valor;
        current.count += 1;
        deductibleGroups.set(catId, current);
      } else {
        despesasNaoDedutiveis += valor;
        naoDedutiveisCount += 1;
        const current = nonDeductibleGroups.get(catId) ?? { id: catId, nome: catName, total: 0, count: 0 };
        current.total += valor;
        current.count += 1;
        nonDeductibleGroups.set(catId, current);
      }
    }
  });

  const toSortedLines = (
    groups: Map<string, { id: string; nome: string; total: number; count: number }>,
    denominator: number,
  ): TaxCategoryLine[] =>
    Array.from(groups.values())
      .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((item) => ({
        ...item,
        percent: denominator > 0 ? (item.total / denominator) * 100 : 0,
      }));

  const despesasTotais = despesasDedutiveis + despesasNaoDedutiveis;
  const resultadoOperacional = receitaBruta - despesasDedutiveis;
  const baseEstimadaIr = Math.max(0, resultadoOperacional);
  const excedenteDedutivel = Math.max(0, -resultadoOperacional);
  const dedutibilidadePercent = despesasTotais > 0 ? (despesasDedutiveis / despesasTotais) * 100 : 0;

  return {
    receitaBruta,
    receitasCount,
    despesasTotais,
    despesasDedutiveis,
    dedutiveisCount,
    despesasNaoDedutiveis,
    naoDedutiveisCount,
    usoPessoalTotal,
    usoPessoalCount,
    resultadoOperacional,
    baseEstimadaIr,
    excedenteDedutivel,
    dedutibilidadePercent,
    dedutiveisPorCategoria: toSortedLines(deductibleGroups, despesasDedutiveis),
    naoDedutiveisPorCategoria: toSortedLines(nonDeductibleGroups, despesasNaoDedutiveis),
  };
}

export function buildWhatsAppReportSummary(input: WhatsAppSummaryInput): string {
  const {
    periodLabel,
    vehicleLabel,
    receitas,
    despesas,
    saldo,
    margemLucro,
    kmTotal,
    totalHours,
    ganhoPorKm,
    ganhoPorHora,
    custoDeRodar,
    custoDeTerRealizado,
    depreciacaoEstimada,
    resultadoOperacional,
    resultadoFinal,
  } = input;

  const formattedKm = `${Math.round(Math.max(0, kmTotal)).toLocaleString('pt-BR')} km`;
  const formattedHours = formatHoursMinutes(totalHours);
  const marginSuffix =
    receitas > 0
      ? ` (Margem: ${margemLucro.toLocaleString('pt-BR', {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })}%)`
      : '';
  const kmSuffix =
    kmTotal > 0 && ganhoPorKm && ganhoPorKm > 0
      ? ` (${formatPlainCurrency(ganhoPorKm)}/km)`
      : '';
  const hoursSuffix =
    totalHours > 0 && ganhoPorHora && ganhoPorHora > 0
      ? ` (${formatPlainCurrency(ganhoPorHora)}/h)`
      : '';

  const hasBreakdown =
    custoDeRodar !== undefined &&
    resultadoOperacional !== undefined &&
    resultadoFinal !== undefined;

  const lines = [
    '*Resumo DriveCash*',
    `*Período:* ${periodLabel}`,
    `*Veículo:* ${vehicleLabel}`,
    '',
    `*Receitas:* ${formatPlainCurrency(receitas)}`,
    `*Despesas:* ${formatPlainCurrency(despesas)}`,
    `*Saldo:* ${formatPlainCurrency(saldo)}${marginSuffix}`,
  ];

  if (hasBreakdown) {
    lines.push(
      '',
      `*Custo de rodar:* ${formatPlainCurrency(custoDeRodar)}`,
      `*Resultado operacional:* ${formatPlainCurrency(resultadoOperacional)}`,
      `*Custo de ter (aluguel/parcela):* ${formatPlainCurrency(custoDeTerRealizado || 0)}`,
    );
    if ((depreciacaoEstimada || 0) > 0) {
      lines.push(`*Depreciação estimada (não sai do saldo):* ${formatPlainCurrency(depreciacaoEstimada || 0)}`);
    }
    lines.push(`*Resultado final:* ${formatPlainCurrency(resultadoFinal)}`);
  }

  lines.push(
    '',
    `*KM rodados:* ${formattedKm}${kmSuffix}`,
    `*Horas trabalhadas:* ${formattedHours}${hoursSuffix}`,
  );

  return lines.join('\n');
}

export function buildAccountantTaxShareText(input: AccountantShareInput): string {
  const { periodLabel, vehicleLabel, summary } = input;
  const lines = [
    '*Resumo Fiscal / IR — DriveCash*',
    `*Período:* ${periodLabel}`,
    `*Veículo:* ${vehicleLabel}`,
    '',
    `*Receita Bruta:* ${formatPlainCurrency(summary.receitaBruta)}`,
    `*Despesas Dedutíveis:* ${formatPlainCurrency(summary.despesasDedutiveis)} (${summary.dedutiveisCount} ${summary.dedutiveisCount === 1 ? 'lançamento' : 'lançamentos'})`,
    `*Despesas Não Dedutíveis:* ${formatPlainCurrency(summary.despesasNaoDedutiveis)} (${summary.naoDedutiveisCount} ${summary.naoDedutiveisCount === 1 ? 'lançamento' : 'lançamentos'})`,
    `*Base Estimada (Receita - Dedutíveis):* ${formatPlainCurrency(summary.baseEstimadaIr)}`,
  ];

  if (summary.excedenteDedutivel > 0) {
    lines.push(`*Excedente dedutível no período:* ${formatPlainCurrency(summary.excedenteDedutivel)}`);
  }

  if (summary.dedutiveisPorCategoria.length > 0) {
    lines.push('', '*Detalhamento Dedutível:*');
    summary.dedutiveisPorCategoria.forEach((cat) => {
      lines.push(`- ${cat.nome}: ${formatPlainCurrency(cat.total)}`);
    });
  }

  return lines.join('\n');
}
