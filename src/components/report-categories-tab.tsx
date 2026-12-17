import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import { ChevronRight } from 'lucide-react';
import { Lancamento } from '@/types';
import { formatCurrency, parseLocalDate } from '@/lib/utils';
import { formatFuelTypeLabel } from '@/lib/reportExport';
import {
  CategoryBreakdownItem,
  CategoryBreakdownResult,
  CategoryFlowType,
  buildCategoryBreakdown,
  buildDonutSlices,
} from '@/lib/reportCategories';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';

interface ReportCategoriesTabProps {
  filteredLancamentos: Lancamento[];
  periodLabel: string;
}

function formatShare(percent: number): string {
  const decimals = percent > 0 && percent < 0.1 ? 2 : 1;
  return `${percent.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}

function formatEntryCount(count: number): string {
  return count === 1 ? '1 lançamento' : `${count} lançamentos`;
}

interface CategorySectionCardProps {
  title: string;
  emptyText: string;
  breakdown: CategoryBreakdownResult;
  onSelectCategory: (item: CategoryBreakdownItem) => void;
}

function CategorySectionCard({
  title,
  emptyText,
  breakdown,
  onSelectCategory,
}: CategorySectionCardProps) {
  const isRevenue = breakdown.tipo === 'receita';
  const amountColorClass = isRevenue
    ? 'text-[#059568] dark:text-[#10B981]'
    : 'text-[#EF4444] dark:text-[#F87171]';

  const donutSlices = useMemo(() => buildDonutSlices(breakdown.items, 6), [breakdown.items]);

  const handleSliceClick = (sliceId: string, isOthers: boolean) => {
    if (isOthers) return;
    const match = breakdown.items.find((item) => item.id === sliceId);
    if (match) onSelectCategory(match);
  };

  return (
    <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 flex flex-col">
      <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {title}
          </CardTitle>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
            {breakdown.totalCount === 0
              ? 'Sem movimentações'
              : `${formatEntryCount(breakdown.totalCount)} · ${breakdown.items.length} ${
                  breakdown.items.length === 1 ? 'categoria' : 'categorias'
                }`}
          </p>
        </div>
        <span className={`text-base font-bold tabular-nums shrink-0 ${amountColorClass}`}>
          {formatCurrency(breakdown.total)}
        </span>
      </CardHeader>

      <CardContent className="pt-5 flex-1">
        {breakdown.items.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-10 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
            {emptyText}
          </p>
        ) : (
          <div className="space-y-6">
            {/* Distribution Donut + Top Legend */}
            {donutSlices.length > 0 && (
              <div className="flex flex-col sm:flex-row items-center gap-5 pb-5 border-b border-gray-100 dark:border-gray-800">
                <div className="relative h-44 w-44 shrink-0 flex items-center justify-center">
                  <PieChart width={176} height={176} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
                    <Pie
                      data={donutSlices}
                      dataKey="valor"
                      nameKey="nome"
                      cx={88}
                      cy={88}
                      startAngle={90}
                      endAngle={-270}
                      innerRadius={54}
                      outerRadius={78}
                      minAngle={donutSlices.length > 1 ? 3 : 0}
                      paddingAngle={donutSlices.length > 1 ? 2 : 0}
                      stroke="none"
                      strokeWidth={0}
                      isAnimationActive={false}
                      onClick={(_, index) => {
                        const slice = donutSlices[index];
                        if (slice) handleSliceClick(slice.id, slice.isOthers);
                      }}
                    >
                      {donutSlices.map((slice) => (
                        <Cell
                          key={slice.id}
                          fill={slice.color}
                          className={slice.isOthers ? '' : 'cursor-pointer outline-none'}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      wrapperStyle={{ zIndex: 20 }}
                      formatter={(value: number, name: string, item: { payload?: { percent?: number } }) => [
                        `${formatCurrency(value)} (${formatShare(item?.payload?.percent ?? 0)})`,
                        name,
                      ]}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e5e7eb',
                        boxShadow: '0 8px 20px -4px rgba(0, 0, 0, 0.08)',
                        backgroundColor: '#ffffff',
                        color: '#111827',
                        fontSize: '12px',
                      }}
                      itemStyle={{ color: '#111827', fontWeight: 600 }}
                    />
                  </PieChart>
                  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center pointer-events-none px-3 text-center">
                    <span className="text-[11px] font-medium text-gray-400 dark:text-gray-500">
                      Total
                    </span>
                    <span className="text-sm font-bold text-gray-900 dark:text-gray-100 tabular-nums leading-tight mt-0.5 truncate max-w-full">
                      {formatCurrency(breakdown.total)}
                    </span>
                  </div>
                </div>

                <div className="w-full flex-1 space-y-2 min-w-0">
                  {donutSlices.map((slice) => {
                    const InteractiveTag = slice.isOthers ? 'div' : 'button';
                    return (
                      <InteractiveTag
                        key={slice.id}
                        {...(!slice.isOthers
                          ? {
                              type: 'button' as const,
                              onClick: () => handleSliceClick(slice.id, false),
                            }
                          : {})}
                        className={`w-full flex items-center justify-between gap-2 text-xs text-left rounded-md px-1.5 py-0.5 ${
                          slice.isOthers
                            ? 'text-gray-500 dark:text-gray-400'
                            : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800/60 transition-colors cursor-pointer'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: slice.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate font-medium">{slice.nome}</span>
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100 tabular-nums shrink-0">
                          {formatShare(slice.percent)}
                        </span>
                      </InteractiveTag>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Interactive Category Breakdown List */}
            <div className="space-y-1">
              <p className="text-[11px] text-gray-400 dark:text-gray-500 px-2 pb-1">
                Clique em uma categoria para ver os lançamentos
              </p>
              {breakdown.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectCategory(item)}
                  className="group w-full text-left px-2.5 py-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800/50 focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                        {item.nome}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className={`text-sm font-semibold ${amountColorClass}`}>
                        {formatCurrency(item.total)}
                      </span>
                      <span className="text-xs font-medium text-gray-500 dark:text-gray-400 w-12 text-right">
                        {formatShare(item.percent)}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 text-gray-300 dark:text-gray-600 group-hover:text-gray-500 dark:group-hover:text-gray-400 transition-colors"
                        aria-hidden="true"
                      />
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 w-full rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${item.total > 0 ? Math.max(item.percent, 1.5) : 0}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    <span>{formatEntryCount(item.count)}</span>
                    <span>Ticket médio {formatCurrency(item.ticketMedio)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ReportCategoriesTab({
  filteredLancamentos,
  periodLabel,
}: ReportCategoriesTabProps) {
  const [selectedRef, setSelectedRef] = useState<{ id: string; tipo: CategoryFlowType } | null>(
    null,
  );

  const receitasBreakdown = useMemo(
    () => buildCategoryBreakdown(filteredLancamentos, 'receita'),
    [filteredLancamentos],
  );
  const despesasBreakdown = useMemo(
    () => buildCategoryBreakdown(filteredLancamentos, 'despesa'),
    [filteredLancamentos],
  );

  const selectedCategory = useMemo(() => {
    if (!selectedRef) return null;
    const source = selectedRef.tipo === 'receita' ? receitasBreakdown : despesasBreakdown;
    return source.items.find((item) => item.id === selectedRef.id) ?? null;
  }, [selectedRef, receitasBreakdown, despesasBreakdown]);

  return (
    <>
      <div role="tabpanel" aria-label="Categorias" className="grid gap-6 lg:grid-cols-2">
        <CategorySectionCard
          title="Receitas por Categoria"
          emptyText="Nenhuma receita no período."
          breakdown={receitasBreakdown}
          onSelectCategory={(item) => setSelectedRef({ id: item.id, tipo: item.tipo })}
        />
        <CategorySectionCard
          title="Despesas por Categoria"
          emptyText="Nenhuma despesa no período."
          breakdown={despesasBreakdown}
          onSelectCategory={(item) => setSelectedRef({ id: item.id, tipo: item.tipo })}
        />
      </div>

      <Modal
        isOpen={Boolean(selectedCategory)}
        onClose={() => setSelectedRef(null)}
        title={selectedCategory ? selectedCategory.nome : 'Lançamentos da Categoria'}
      >
        {selectedCategory && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400 tabular-nums">
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0"
                style={{ backgroundColor: selectedCategory.color }}
                aria-hidden="true"
              />
              <span>
                {selectedCategory.tipo === 'receita' ? 'Receita' : 'Despesa'} · {periodLabel}
              </span>
            </div>

            <div className="grid grid-cols-3 divide-x divide-gray-200/80 dark:divide-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40">
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Total</p>
                <p
                  className={`mt-0.5 text-sm sm:text-base font-bold tabular-nums ${
                    selectedCategory.tipo === 'receita'
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(selectedCategory.total)}
                </p>
                <p className="text-[10px] text-gray-400 dark:text-gray-500 tabular-nums">
                  {formatShare(selectedCategory.percent)} do total
                </p>
              </div>
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                  Lançamentos
                </p>
                <p className="mt-0.5 text-sm sm:text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                  {selectedCategory.count}
                </p>
              </div>
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                  Ticket médio
                </p>
                <p className="mt-0.5 text-sm sm:text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                  {formatCurrency(selectedCategory.ticketMedio)}
                </p>
              </div>
            </div>

            <div className="max-h-[360px] overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-800">
              {selectedCategory.lancamentos.map((entry) => {
                const metaParts: string[] = [format(parseLocalDate(entry.data), 'dd/MM/yyyy')];
                if (entry.vehicles?.name) {
                  metaParts.push(
                    entry.vehicles.plate
                      ? `${entry.vehicles.name} (${entry.vehicles.plate})`
                      : entry.vehicles.name,
                  );
                }
                if (entry.fuel_liters && entry.fuel_liters > 0) {
                  const fuelLabel = entry.fuel_type
                    ? ` · ${formatFuelTypeLabel(entry.fuel_type)}`
                    : '';
                  metaParts.push(
                    `${Number(entry.fuel_liters).toLocaleString('pt-BR', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })} L${fuelLabel}`,
                  );
                }
                if (entry.km_rodados && entry.km_rodados > 0) {
                  metaParts.push(`${Math.round(Number(entry.km_rodados)).toLocaleString('pt-BR')} km`);
                }

                return (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                        {entry.observacao?.trim() || selectedCategory.nome}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums truncate">
                        {metaParts.join(' · ')}
                      </p>
                    </div>
                    <span
                      className={`font-semibold tabular-nums shrink-0 ${
                        selectedCategory.tipo === 'receita'
                          ? 'text-[#059568] dark:text-[#10B981]'
                          : 'text-[#EF4444] dark:text-[#F87171]'
                      }`}
                    >
                      {formatCurrency(Number(entry.valor) || 0)}
                    </span>
                  </div>
                );
              })}
            </div>

            <Button type="button" onClick={() => setSelectedRef(null)} className="w-full">
              Fechar
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}
