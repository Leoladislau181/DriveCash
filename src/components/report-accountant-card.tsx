import React, { useState } from 'react';
import { Check, ChevronDown, Copy, FileSpreadsheet, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';
import {
  TaxCategoryLine,
  TaxSummaryResult,
  buildAccountantTaxShareText,
} from '@/lib/reportTaxAndShare';

interface ReportAccountantCardProps {
  summary: TaxSummaryResult;
  periodLabel: string;
  vehicleLabel: string;
  onCopyText: (text: string) => Promise<boolean>;
}

function CategoryBreakdownColumn({
  title,
  emptyMessage,
  items,
  accentClass,
  barClass,
}: {
  title: string;
  emptyMessage: string;
  items: TaxCategoryLine[];
  accentClass: string;
  barClass: string;
}) {
  return (
    <div className="rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
          {title}
        </h3>
        <span className="text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">
          {items.length} {items.length === 1 ? 'categoria' : 'categorias'}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400 py-3">{emptyMessage}</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => (
            <div key={item.id} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-gray-800 dark:text-gray-200 truncate">
                  {item.nome}
                  <span className="ml-1.5 text-[11px] text-gray-400 dark:text-gray-500 font-normal tabular-nums">
                    ({item.count})
                  </span>
                </span>
                <span className={`font-semibold tabular-nums shrink-0 ${accentClass}`}>
                  {formatCurrency(item.total)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-gray-200/80 dark:bg-gray-700/70 overflow-hidden">
                <div
                  className={`h-full rounded-full ${barClass}`}
                  style={{ width: `${Math.max(4, Math.min(100, item.percent))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportAccountantCard({
  summary,
  periodLabel,
  vehicleLabel,
  onCopyText,
}: ReportAccountantCardProps) {
  const [copiedTax, setCopiedTax] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);

  const handleCopyForAccountant = async () => {
    const text = buildAccountantTaxShareText({
      periodLabel,
      vehicleLabel,
      summary,
    });
    const ok = await onCopyText(text);
    if (ok) {
      setCopiedTax(true);
      setTimeout(() => setCopiedTax(false), 2500);
    }
  };

  return (
    <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
      <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <FileSpreadsheet className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
              Visão para Contador / IR
            </CardTitle>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums truncate">
              Resumo fiscal por dedutibilidade · {periodLabel}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleCopyForAccountant}
          className="h-9 sm:h-8 px-3 text-xs font-medium border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 whitespace-nowrap shrink-0 gap-1.5 self-start sm:self-auto"
        >
          {copiedTax ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#059568] dark:text-[#10B981]" />
              <span className="text-[#059568] dark:text-[#10B981]">Resumo fiscal copiado</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copiar para contador</span>
            </>
          )}
        </Button>
      </CardHeader>

      <CardContent className="pt-4 sm:pt-5 space-y-4 sm:space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/20 overflow-hidden">
          <div className="p-3.5 sm:p-4">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Receita Bruta</p>
            <p className="mt-1 text-base sm:text-xl font-bold text-[#059568] dark:text-[#10B981] tabular-nums">
              {formatCurrency(summary.receitaBruta)}
            </p>
            <p className="mt-1 hidden sm:block text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">
              {summary.receitasCount} {summary.receitasCount === 1 ? 'lançamento' : 'lançamentos'}
            </p>
          </div>

          <div className="p-3.5 sm:p-4">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
              Dedutíveis
            </p>
            <p className="mt-1 text-base sm:text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
              {formatCurrency(summary.despesasDedutiveis)}
            </p>
            <p className="mt-1 hidden sm:block text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">
              {summary.dedutiveisCount}{' '}
              {summary.dedutiveisCount === 1 ? 'lançamento' : 'lançamentos'} ·{' '}
              {summary.dedutibilidadePercent.toLocaleString('pt-BR', {
                minimumFractionDigits: 0,
                maximumFractionDigits: 1,
              })}
              % das despesas
            </p>
          </div>

          <div className="p-3.5 sm:p-4">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
              Não Dedutíveis
            </p>
            <p className="mt-1 text-base sm:text-xl font-bold text-gray-800 dark:text-gray-200 tabular-nums">
              {formatCurrency(summary.despesasNaoDedutiveis)}
            </p>
            <p className="mt-1 hidden sm:block text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">
              {summary.naoDedutiveisCount}{' '}
              {summary.naoDedutiveisCount === 1 ? 'lançamento' : 'lançamentos'}
            </p>
          </div>

          <div className="p-3.5 sm:p-4 bg-amber-50/40 dark:bg-amber-950/15">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
              Base Estimada (IR)
            </p>
            <p className="mt-1 text-base sm:text-xl font-bold text-gray-900 dark:text-white tabular-nums">
              {formatCurrency(summary.baseEstimadaIr)}
            </p>
            <p className="mt-1 hidden sm:block text-[11px] text-amber-700/80 dark:text-amber-300/80 tabular-nums">
              {summary.excedenteDedutivel > 0
                ? `Excedente dedutível: ${formatCurrency(summary.excedenteDedutivel)}`
                : 'Receita bruta − despesas dedutíveis'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMobileDetailsOpen((prev) => !prev)}
          aria-expanded={mobileDetailsOpen}
          className="sm:hidden w-full h-10 px-3 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 text-xs font-medium text-gray-700 dark:text-gray-200 flex items-center justify-between gap-2 cursor-pointer"
        >
          <span>
            {mobileDetailsOpen
              ? 'Ocultar detalhamento por categoria'
              : 'Ver detalhamento por categoria'}
          </span>
          <ChevronDown
            className={`h-4 w-4 text-gray-400 transition-transform ${
              mobileDetailsOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        <div className={mobileDetailsOpen ? 'space-y-4 sm:space-y-5' : 'hidden sm:block space-y-5'}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CategoryBreakdownColumn
              title="Despesas Dedutíveis por Categoria"
              emptyMessage="Nenhuma despesa em categoria dedutível neste período."
              items={summary.dedutiveisPorCategoria}
              accentClass="text-indigo-600 dark:text-indigo-400"
              barClass="bg-indigo-500"
            />
            <CategoryBreakdownColumn
              title="Despesas Não Dedutíveis por Categoria"
              emptyMessage="Nenhuma despesa não dedutível neste período."
              items={summary.naoDedutiveisPorCategoria}
              accentClass="text-gray-700 dark:text-gray-300"
              barClass="bg-gray-400 dark:bg-gray-500"
            />
          </div>

          <div className="flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400 pt-1">
            <ShieldCheck className="h-4 w-4 text-gray-400 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Categorias marcadas como dedutíveis (como Combustível, Manutenção e Aluguel) abatem a base estimada do período. Lançamentos de Uso Pessoal
              {summary.usoPessoalTotal > 0
                ? ` (${formatCurrency(summary.usoPessoalTotal)} no período)`
                : ''}{' '}
              não entram no cálculo fiscal. Confira sempre com seu contador.
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
