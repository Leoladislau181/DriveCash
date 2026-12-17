import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Lancamento } from '@/types';
import { formatCurrency } from '@/lib/utils';
import { buildWeekdayProfitSummary, WeekdayProfitStat } from '@/lib/reportCalendar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface ReportWeekdayChartProps {
  filteredLancamentos: Lancamento[];
  periodLabel: string;
}

function formatDaysCount(count: number): string {
  return count === 1 ? '1 dia trabalhado' : `${count} dias trabalhados`;
}

export function ReportWeekdayChart({
  filteredLancamentos,
  periodLabel,
}: ReportWeekdayChartProps) {
  const summary = useMemo(
    () => buildWeekdayProfitSummary(filteredLancamentos),
    [filteredLancamentos],
  );

  const hasData = summary.workedDaysCount > 0;

  return (
    <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
      <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div>
            <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
              Lucro Médio por Dia da Semana
            </CardTitle>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
              {hasData
                ? `${periodLabel} · considerando ${formatDaysCount(summary.workedDaysCount)}`
                : periodLabel}
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-5 space-y-5">
        {!hasData ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
            Nenhum dia com receitas ou despesas neste período para calcular a média por dia da semana.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30">
              <div className="p-3.5 sm:px-4">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Melhor dia</p>
                {summary.bestDay ? (
                  <>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold text-gray-900 dark:text-gray-100">
                        {summary.bestDay.fullLabel}
                      </span>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          summary.bestDay.avgProfit < 0
                            ? 'text-[#EF4444] dark:text-[#F87171]'
                            : summary.bestDay.avgProfit > 0
                              ? 'text-[#059568] dark:text-[#10B981]'
                              : 'text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {formatCurrency(summary.bestDay.avgProfit)}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 tabular-nums">
                      Média em {summary.bestDay.daysCount}{' '}
                      {summary.bestDay.daysCount === 1 ? 'ocorrência' : 'ocorrências'}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-sm text-gray-400">—</p>
                )}
              </div>

              <div className="p-3.5 sm:px-4">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Pior dia</p>
                {summary.worstDay ? (
                  <>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold text-gray-900 dark:text-gray-100">
                        {summary.worstDay.fullLabel}
                      </span>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          summary.worstDay.avgProfit < 0
                            ? 'text-[#EF4444] dark:text-[#F87171]'
                            : 'text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {formatCurrency(summary.worstDay.avgProfit)}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 tabular-nums">
                      Média em {summary.worstDay.daysCount}{' '}
                      {summary.worstDay.daysCount === 1 ? 'ocorrência' : 'ocorrências'}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                    Apenas 1 dia da semana ativo
                  </p>
                )}
              </div>

              <div className="p-3.5 sm:px-4">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                  Média por dia trabalhado
                </p>
                <p
                  className={`mt-1 text-base font-bold tabular-nums ${
                    summary.avgPerWorkedDay >= 0
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(summary.avgPerWorkedDay)}
                </p>
                <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 tabular-nums">
                  {formatDaysCount(summary.workedDaysCount)}
                </p>
              </div>
            </div>

            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={summary.days}
                  margin={{ top: 12, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                  <XAxis
                    dataKey="shortLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#6b7280', fontSize: 12 }}
                    dy={8}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(value) => formatCurrency(value)}
                    tick={{ fill: '#6b7280', fontSize: 12 }}
                    dx={-6}
                  />
                  <ReferenceLine y={0} stroke="#cbd5e1" strokeWidth={1} />
                  <Tooltip
                    cursor={{ fill: '#f3f4f6', opacity: 0.45 }}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const day = payload[0].payload as WeekdayProfitStat;
                      return (
                        <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-900 shadow-lg space-y-1 tabular-nums">
                          <p className="font-bold text-gray-900">{day.fullLabel}</p>
                          {day.daysCount === 0 ? (
                            <p className="text-gray-500">Sem movimentações</p>
                          ) : (
                            <>
                              <p className="text-gray-500">
                                {day.daysCount} {day.daysCount === 1 ? 'dia' : 'dias'} no período
                              </p>
                              <div className="pt-1 border-t border-gray-100 space-y-0.5">
                                <p className="flex justify-between gap-4">
                                  <span className="text-gray-500">Lucro médio</span>
                                  <span
                                    className={`font-semibold ${
                                      day.avgProfit >= 0 ? 'text-[#059568]' : 'text-[#EF4444]'
                                    }`}
                                  >
                                    {formatCurrency(day.avgProfit)}
                                  </span>
                                </p>
                                <p className="flex justify-between gap-4">
                                  <span className="text-gray-500">Receita média</span>
                                  <span className="font-medium text-gray-800">
                                    {formatCurrency(day.avgRevenue)}
                                  </span>
                                </p>
                                <p className="flex justify-between gap-4">
                                  <span className="text-gray-500">Despesa média</span>
                                  <span className="font-medium text-gray-800">
                                    {formatCurrency(day.avgExpenses)}
                                  </span>
                                </p>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="avgProfit" radius={[6, 6, 0, 0]} maxBarSize={48}>
                    {summary.days.map((day) => {
                      let fill = '#e5e7eb';
                      if (day.daysCount > 0) {
                        if (day.avgProfit < 0) {
                          fill = '#EF4444';
                        } else if (summary.bestDay && day.dayIndex === summary.bestDay.dayIndex) {
                          fill = '#047857';
                        } else if (day.avgProfit > 0) {
                          fill = '#10B981';
                        } else {
                          fill = '#94A3B8';
                        }
                      }
                      return <Cell key={day.dayIndex} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
