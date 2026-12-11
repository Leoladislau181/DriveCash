import { Lancamento } from '@/types';
import { parseLocalDate } from '@/lib/utils';

export type CategoryFlowType = 'receita' | 'despesa';

export interface CategoryBreakdownItem {
  id: string;
  nome: string;
  tipo: CategoryFlowType;
  total: number;
  count: number;
  ticketMedio: number;
  percent: number;
  color: string;
  lancamentos: Lancamento[];
}

export interface CategoryBreakdownResult {
  tipo: CategoryFlowType;
  total: number;
  totalCount: number;
  items: CategoryBreakdownItem[];
}

export interface CategoryDonutSlice {
  id: string;
  nome: string;
  valor: number;
  percent: number;
  color: string;
  isOthers: boolean;
}

const REVENUE_PALETTE = [
  '#059669', // emerald-600
  '#0EA5E9', // sky-500
  '#10B981', // emerald-500
  '#6366F1', // indigo-500
  '#14B8A6', // teal-500
  '#F59E0B', // amber-500
  '#3B82F6', // blue-500
  '#84CC16', // lime-500
];

const EXPENSE_PALETTE = [
  '#EF4444', // red-500
  '#F97316', // orange-500
  '#F59E0B', // amber-500
  '#EC4899', // pink-500
  '#8B5CF6', // violet-500
  '#06B6D4', // cyan-500
  '#E11D48', // rose-600
  '#64748B', // slate-500
];

const OTHERS_COLOR = '#94A3B8';
export const UNCATEGORIZED_ID = '__sem_categoria__';

export function buildCategoryBreakdown(
  lancamentos: Lancamento[],
  tipo: CategoryFlowType,
): CategoryBreakdownResult {
  const groups = new Map<
    string,
    { id: string; nome: string; total: number; lancamentos: Lancamento[] }
  >();

  let total = 0;
  let totalCount = 0;

  lancamentos.forEach((l) => {
    if (l.tipo !== tipo) return;
    const valor = Number(l.valor) || 0;
    const id = l.categorias?.id || l.categoria_id || UNCATEGORIZED_ID;
    const nome = l.categorias?.nome?.trim() || 'Sem categoria';

    let existing = groups.get(id);
    if (!existing) {
      existing = { id, nome, total: 0, lancamentos: [] };
      groups.set(id, existing);
    }

    existing.total += valor;
    existing.lancamentos.push(l);
    total += valor;
    totalCount += 1;
  });

  const palette = tipo === 'receita' ? REVENUE_PALETTE : EXPENSE_PALETTE;

  const items: CategoryBreakdownItem[] = Array.from(groups.values())
    .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((group, index) => {
      const sortedEntries = [...group.lancamentos].sort((a, b) => {
        const diffDate = parseLocalDate(b.data).getTime() - parseLocalDate(a.data).getTime();
        if (diffDate !== 0) return diffDate;
        return (Number(b.valor) || 0) - (Number(a.valor) || 0);
      });
      const count = sortedEntries.length;
      return {
        id: group.id,
        nome: group.nome,
        tipo,
        total: group.total,
        count,
        ticketMedio: count > 0 ? group.total / count : 0,
        percent: total > 0 ? (group.total / total) * 100 : 0,
        color: palette[index % palette.length],
        lancamentos: sortedEntries,
      };
    });

  return {
    tipo,
    total,
    totalCount,
    items,
  };
}

export function buildDonutSlices(
  items: CategoryBreakdownItem[],
  maxSlices: number = 6,
): CategoryDonutSlice[] {
  const positiveItems = items.filter((item) => item.total > 0);
  if (positiveItems.length <= maxSlices) {
    return positiveItems.map((item) => ({
      id: item.id,
      nome: item.nome,
      valor: item.total,
      percent: item.percent,
      color: item.color,
      isOthers: false,
    }));
  }

  const head = positiveItems.slice(0, maxSlices);
  const tail = positiveItems.slice(maxSlices);
  const othersValue = tail.reduce((sum, item) => sum + item.total, 0);
  const othersPercent = tail.reduce((sum, item) => sum + item.percent, 0);

  return [
    ...head.map((item) => ({
      id: item.id,
      nome: item.nome,
      valor: item.total,
      percent: item.percent,
      color: item.color,
      isOthers: false,
    })),
    {
      id: '__outras__',
      nome: `Outras (${tail.length})`,
      valor: othersValue,
      percent: othersPercent,
      color: OTHERS_COLOR,
      isOthers: true,
    },
  ];
}
