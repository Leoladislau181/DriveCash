import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Award, Clock } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { formatCompactCurrencyAxisTick } from '@/lib/reportFilters';
import {
  buildShiftTimeBandBreakdown,
  formatMinutesDuration,
  ShiftAllocation,
  ShiftTimeBandStat,
} from '@/lib/workShifts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface ReportShiftTimeBandsProps {
  allocations: ShiftAllocation[];
  periodLabel: string;
}

export function ReportShiftTimeBands({
  allocations,
  periodLabel,
}: ReportShiftTimeBandsProps) {
  const breakdown = useMemo(
    () => buildShiftTimeBandBreakdown(allocations),
    [allocations],
  );

  return (
    <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
      <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div>
            <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
              Desempenho por Faixa Horária
            </CardTitle>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
              {periodLabel} · rateio proporcional hora a hora entre Manhã, Tarde, Noite e Madrugada
            </p>
          </div>
        </div>
        {breakdown.bestBand && breakdown.bestBand.isBestHourly && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059568] dark:text-[#10B981] tabular-nums">
            <Award className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Melhor faixa: <strong>{breakdown.bestBand.label}</strong> ({formatCurrency(breakdown.bestBand.hourlyRate)}/h)
            </span>
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-5 space-y-5">
        {!breakdown.hasData ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
            Nenhum turno registrado neste período para comparar o desempenho por faixa horária.
          </p>
        ) : (
          <>
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={breakdown.bands}
                  margin={{ top: 12, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#6b7280', fontSize: 12 }}
                    dy={8}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={76}
                    tickFormatter={(value) => `${formatCompactCurrencyAxisTick(value)}/h`}
                    tick={{ fill: '#6b7280', fontSize: 12 }}
                    dx={0}
                  />
                  <Tooltip
                    cursor={{ fill: '#f3f4f6', opacity: 0.45 }}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const band = payload[0].payload as ShiftTimeBandStat;
                      return (
                        <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-xs text-gray-900 shadow-lg space-y-1 tabular-nums">
                          <div className="flex items-center justify-between gap-4">
                            <p className="font-bold text-gray-900">{band.label}</p>
                            <span className="text-[11px] text-gray-500">{band.rangeLabel}</span>
                          </div>
                          {band.shiftsCount === 0 ? (
                            <p className="text-gray-500">Sem turnos nesta faixa</p>
                          ) : (
                            <div className="pt-1 border-t border-gray-100 space-y-0.5">
                              <p className="flex justify-between gap-4">
                                <span className="text-gray-500">Turnos</span>
                                <span className="font-medium text-gray-800">{band.shiftsCount}</span>
                              </p>
                              <p className="flex justify-between gap-4">
                                <span className="text-gray-500">Tempo líquido</span>
                                <span className="font-medium text-gray-800">
                                  {formatMinutesDuration(band.totalMinutes)}
                                </span>
                              </p>
                              <p className="flex justify-between gap-4">
                                <span className="text-gray-500">Receita gerada</span>
                                <span className="font-semibold text-[#059568]">
                                  {formatCurrency(band.totalRevenue)}
                                </span>
                              </p>
                              <p className="flex justify-between gap-4">
                                <span className="text-gray-500">Ganho/hora</span>
                                <span className="font-semibold text-indigo-600">
                                  {formatCurrency(band.hourlyRate)}/h
                                </span>
                              </p>
                              {band.totalDistanceKm > 0 && (
                                <p className="flex justify-between gap-4">
                                  <span className="text-gray-500">Ganho/km</span>
                                  <span className="font-medium text-gray-800">
                                    {formatCurrency(band.revenuePerKm)}/km
                                  </span>
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="hourlyRate" radius={[6, 6, 0, 0]} maxBarSize={56}>
                    {breakdown.bands.map((band) => {
                      let fill = '#e5e7eb';
                      if (band.shiftsCount > 0) {
                        fill = band.isBestHourly ? '#059568' : '#6366f1';
                      }
                      return <Cell key={band.band} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {breakdown.bands.map((band) => (
                <div
                  key={band.band}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    band.isBestHourly
                      ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-gray-200/70 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                        {band.label}
                      </p>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        {band.rangeLabel}
                      </p>
                    </div>
                    {band.isBestHourly && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-900/50 text-[10px] font-semibold text-[#059568] dark:text-[#10B981]">
                        <Award className="h-3 w-3 shrink-0" aria-hidden="true" />
                        Melhor
                      </span>
                    )}
                  </div>

                  {band.shiftsCount === 0 ? (
                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-3">
                      Sem turnos registrados
                    </p>
                  ) : (
                    <div className="mt-3 space-y-1 text-xs tabular-nums">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-gray-500 dark:text-gray-400">Ganho/hora</span>
                        <span
                          className={`text-sm font-bold ${
                            band.isBestHourly
                              ? 'text-[#059568] dark:text-[#10B981]'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {formatCurrency(band.hourlyRate)}/h
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-gray-600 dark:text-gray-300">
                        <span>Receita</span>
                        <span className="font-medium">{formatCurrency(band.totalRevenue)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-gray-500 dark:text-gray-400">
                        <span>
                          {band.shiftsCount} {band.shiftsCount === 1 ? 'turno' : 'turnos'}
                        </span>
                        <span>{formatMinutesDuration(band.totalMinutes)}</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
