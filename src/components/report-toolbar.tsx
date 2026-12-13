import React, { useEffect, useMemo, useState } from 'react';
import { format, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  Car,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  MessageSquare,
  Upload,
  X,
} from 'lucide-react';
import { Vehicle } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ReportFilterType,
  ReportPeriodState,
  ReportTabId,
  ReportTabItem,
  formatMonthLabel,
  getAvailableYears,
  isSelectedMonthCurrent,
  isSelectedMonthPrevious,
  isValidCustomDateString,
  shiftSelectedMonth,
} from '@/lib/reportFilters';

interface ReportToolbarProps {
  period: ReportPeriodState;
  periodLabel: string;
  selectedVehicleId: string;
  vehicles: Vehicle[];
  tabs: ReportTabItem[];
  activeTab: ReportTabId;
  userIsPremium: boolean;
  showImport: boolean;
  lockNotice: { locked: boolean; featureName: string; message: string };
  onPeriodChange: (next: Partial<ReportPeriodState>) => void;
  onVehicleChange: (vehicleId: string) => void;
  onTabChange: (tab: ReportTabId) => void;
  onOpenExport: () => void;
  onOpenImport: () => void;
  onCopyWhatsApp: () => void;
  whatsAppCopied?: boolean;
  onUnlockFeature: (featureName: string) => void;
  onBack?: () => void;
  onBackToHome?: () => void;
}

const MONTHS = Array.from({ length: 12 }, (_, i) => {
  const num = String(i + 1).padStart(2, '0');
  const raw = format(new Date(2000, i, 1), 'MMM', { locale: ptBR }).replace('.', '');
  return {
    value: num,
    shortLabel: raw.charAt(0).toUpperCase() + raw.slice(1),
    fullLabel: format(new Date(2000, i, 1), 'MMMM', { locale: ptBR }),
  };
});

export function ReportToolbar({
  period,
  periodLabel,
  selectedVehicleId,
  vehicles,
  tabs,
  activeTab,
  userIsPremium,
  showImport,
  lockNotice,
  onPeriodChange,
  onVehicleChange,
  onTabChange,
  onOpenExport,
  onOpenImport,
  onCopyWhatsApp,
  whatsAppCopied = false,
  onUnlockFeature,
  onBack,
  onBackToHome,
}: ReportToolbarProps) {
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [draftStartDate, setDraftStartDate] = useState(period.startDate);
  const [draftEndDate, setDraftEndDate] = useState(period.endDate);

  useEffect(() => {
    setDraftStartDate(period.startDate);
  }, [period.startDate]);

  useEffect(() => {
    setDraftEndDate(period.endDate);
  }, [period.endDate]);

  const years = useMemo(() => getAvailableYears(new Date().getFullYear(), 5, 2), []);
  const activeVehicles = useMemo(() => vehicles.filter((v) => v.status === 'active'), [vehicles]);
  const inactiveVehicles = useMemo(() => vehicles.filter((v) => v.status !== 'active'), [vehicles]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId),
    [vehicles, selectedVehicleId],
  );

  const [monthYearPart, monthNumPart] = period.selectedMonth.split('-');
  const isThisMonth = period.filterType === 'month' && isSelectedMonthCurrent(period.selectedMonth);
  const isLastMonth = period.filterType === 'month' && isSelectedMonthPrevious(period.selectedMonth);

  const handleSelectThisMonth = () => {
    setMonthPickerOpen(false);
    onPeriodChange({
      filterType: 'month',
      selectedMonth: format(new Date(), 'yyyy-MM'),
    });
  };

  const handleSelectLastMonth = () => {
    setMonthPickerOpen(false);
    onPeriodChange({
      filterType: 'month',
      selectedMonth: format(subMonths(new Date(), 1), 'yyyy-MM'),
    });
  };

  const handleSelectMode = (mode: ReportFilterType) => {
    setMonthPickerOpen(false);
    onPeriodChange({ filterType: mode });
  };

  const handleStepYear = (delta: number) => {
    const current = Number(period.selectedYear) || new Date().getFullYear();
    const next = current + delta;
    if (years.includes(String(next))) {
      onPeriodChange({ selectedYear: String(next) });
    }
  };

  const vehicleSubtitle = selectedVehicle
    ? `${selectedVehicle.name}${selectedVehicle.plate ? ` (${selectedVehicle.plate})` : ''}`
    : 'Todos os veículos';

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onBack}
              aria-label="Voltar ao menu"
              className="h-10 w-10 p-0 rounded-xl shrink-0 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <ChevronLeft className="h-5 w-5" />
            </Button>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white truncate">
              Relatórios
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 flex items-center gap-1.5 truncate mt-0.5 tabular-nums">
              <span className="truncate">{periodLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{vehicleSubtitle}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={onCopyWhatsApp}
            aria-label="Copiar resumo para WhatsApp"
            className={`h-10 px-3.5 text-sm font-medium whitespace-nowrap shrink-0 gap-2 transition-colors ${
              whatsAppCopied
                ? 'border-emerald-300 bg-emerald-50 text-[#059568] dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-[#10B981]'
                : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            {whatsAppCopied ? (
              <>
                <Check className="h-4 w-4 shrink-0" />
                <span>Resumo copiado!</span>
              </>
            ) : (
              <>
                <MessageSquare className="h-4 w-4 text-[#059568] dark:text-[#10B981] shrink-0" />
                <span>Copiar resumo para WhatsApp</span>
              </>
            )}
          </Button>
          {showImport && (
            <Button
              type="button"
              variant="outline"
              onClick={onOpenImport}
              className="h-10 px-4 text-sm font-medium border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 whitespace-nowrap shrink-0 gap-2"
            >
              {!userIsPremium && <Lock className="h-3.5 w-3.5 text-amber-500" />}
              <Upload className="h-4 w-4" />
              <span>Importar</span>
            </Button>
          )}
          <Button
            type="button"
            onClick={onOpenExport}
            className="h-10 px-4 text-sm font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-white whitespace-nowrap shrink-0 gap-2"
          >
            {!userIsPremium && <Lock className="h-3.5 w-3.5" />}
            <Download className="h-4 w-4" />
            <span>Exportar</span>
          </Button>
          {onBackToHome && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onBackToHome}
              aria-label="Sair para o início"
              title="Sair para o início"
              className="h-10 w-10 p-0 rounded-xl shrink-0 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X className="h-5 w-5" />
            </Button>
          )}
        </div>
      </div>

      {/* Unified Filter Bar (Always Visible) */}
      <div className="rounded-2xl bg-white dark:bg-gray-900 border border-gray-200/80 dark:border-gray-800 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Quick Period Shortcuts */}
          <div
            role="group"
            aria-label="Atalhos de período"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-gray-100 dark:bg-gray-800/80 overflow-x-auto max-w-full"
          >
            <button
              type="button"
              onClick={handleSelectThisMonth}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isThisMonth
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              Este mês
            </button>
            <button
              type="button"
              onClick={handleSelectLastMonth}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isLastMonth
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              Mês passado
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('year')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                period.filterType === 'year'
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              Ano
            </button>
            <button
              type="button"
              onClick={() => handleSelectMode('custom')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                period.filterType === 'custom'
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              Personalizado
            </button>
          </div>

          {/* Active Period Stepper + Unified Vehicle Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap lg:justify-end">
            {period.filterType === 'month' && (
              <div className="relative">
                <div className="flex items-center justify-between h-10 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/50 px-1 min-w-[220px]">
                  <button
                    type="button"
                    onClick={() =>
                      onPeriodChange({ selectedMonth: shiftSelectedMonth(period.selectedMonth, -1) })
                    }
                    aria-label="Mês anterior"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-700 transition-colors cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMonthPickerOpen((prev) => !prev)}
                    aria-expanded={monthPickerOpen}
                    aria-label="Selecionar mês e ano"
                    className="flex-1 h-8 px-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100 rounded-lg hover:bg-white dark:hover:bg-gray-700 transition-colors whitespace-nowrap tabular-nums cursor-pointer"
                  >
                    <span>{formatMonthLabel(period.selectedMonth)}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 text-gray-400 transition-transform ${
                        monthPickerOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onPeriodChange({ selectedMonth: shiftSelectedMonth(period.selectedMonth, 1) })
                    }
                    aria-label="Próximo mês"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-700 transition-colors cursor-pointer shrink-0"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {monthPickerOpen && (
                  <div className="mt-2 p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg sm:absolute sm:right-0 sm:w-64 z-30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="report-picker-year" className="text-xs font-medium text-gray-500 dark:text-gray-400">
                        Ano
                      </label>
                      <select
                        id="report-picker-year"
                        value={monthYearPart}
                        onChange={(e) =>
                          onPeriodChange({ selectedMonth: `${e.target.value}-${monthNumPart}` })
                        }
                        className="h-8 px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-semibold text-gray-900 dark:text-gray-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40"
                      >
                        {years.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {MONTHS.map((m) => {
                        const active = m.value === monthNumPart;
                        return (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() => {
                              onPeriodChange({ selectedMonth: `${monthYearPart}-${m.value}` });
                              setMonthPickerOpen(false);
                            }}
                            aria-label={`${m.fullLabel} de ${monthYearPart}`}
                            className={`h-8 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#F59E0B] text-white font-semibold'
                                : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                          >
                            {m.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {period.filterType === 'year' && (
              <div className="flex items-center justify-between h-10 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/50 px-1 min-w-[168px]">
                <button
                  type="button"
                  onClick={() => handleStepYear(-1)}
                  disabled={Number(period.selectedYear) <= Number(years[0])}
                  aria-label="Ano anterior"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-700 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <select
                  aria-label="Selecionar ano"
                  value={period.selectedYear}
                  onChange={(e) => onPeriodChange({ selectedYear: e.target.value })}
                  className="h-8 px-2 bg-transparent text-sm font-semibold text-gray-900 dark:text-gray-100 tabular-nums focus:outline-none cursor-pointer"
                >
                  {years.map((y) => (
                    <option key={y} value={y} className="bg-white dark:bg-gray-900">
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleStepYear(1)}
                  disabled={Number(period.selectedYear) >= Number(years[years.length - 1])}
                  aria-label="Próximo ano"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-700 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {period.filterType === 'custom' && (
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="report-start-date" className="sr-only">
                    Data inicial
                  </label>
                  <Input
                    id="report-start-date"
                    type="date"
                    min="1970-01-01"
                    max="2100-12-31"
                    value={draftStartDate}
                    onChange={(e) => {
                      const nextValue = e.target.value;
                      setDraftStartDate(nextValue);
                      if (isValidCustomDateString(nextValue)) {
                        onPeriodChange({ startDate: nextValue });
                      }
                    }}
                    onBlur={() => {
                      if (!isValidCustomDateString(draftStartDate)) {
                        setDraftStartDate(period.startDate);
                      }
                    }}
                    className="h-10 text-xs sm:text-sm rounded-xl border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/50 tabular-nums"
                  />
                </div>
                <span className="hidden sm:inline text-xs text-gray-400">até</span>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="report-end-date" className="sr-only">
                    Data final
                  </label>
                  <Input
                    id="report-end-date"
                    type="date"
                    min="1970-01-01"
                    max="2100-12-31"
                    value={draftEndDate}
                    onChange={(e) => {
                      const nextValue = e.target.value;
                      setDraftEndDate(nextValue);
                      if (isValidCustomDateString(nextValue)) {
                        onPeriodChange({ endDate: nextValue });
                      }
                    }}
                    onBlur={() => {
                      if (!isValidCustomDateString(draftEndDate)) {
                        setDraftEndDate(period.endDate);
                      }
                    }}
                    className="h-10 text-xs sm:text-sm rounded-xl border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/50 tabular-nums"
                  />
                </div>
              </div>
            )}

            {/* Unified Vehicle Select */}
            <div className="relative sm:min-w-[210px]">
              <Car
                className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="report-vehicle-filter" className="sr-only">
                Filtrar por veículo
              </label>
              <select
                id="report-vehicle-filter"
                value={selectedVehicleId}
                onChange={(e) => onVehicleChange(e.target.value)}
                className="w-full h-10 pl-9 pr-8 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/50 text-sm font-medium text-gray-900 dark:text-gray-100 appearance-none truncate focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 cursor-pointer"
              >
                <option value="all" className="bg-white dark:bg-gray-900">
                  Todos os veículos
                </option>
                {activeVehicles.length > 0 && (
                  <optgroup label="Ativos" className="bg-white dark:bg-gray-900">
                    {activeVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                        {v.plate ? ` (${v.plate})` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                {inactiveVehicles.length > 0 && (
                  <optgroup label="Inativos" className="bg-white dark:bg-gray-900">
                    {inactiveVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                        {v.plate ? ` (${v.plate})` : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <ChevronDown
                className="h-4 w-4 text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        {lockNotice.locked && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-gray-100 dark:border-gray-800 text-xs text-amber-800 dark:text-amber-300">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              {lockNotice.message}
            </span>
            <button
              type="button"
              onClick={() => onUnlockFeature(lockNotice.featureName)}
              className="font-semibold text-amber-700 dark:text-amber-300 underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-200 whitespace-nowrap cursor-pointer"
            >
              Conhecer Premium
            </button>
          </div>
        )}
      </div>

      {/* Clean Tab Navigation */}
      <div
        role="tablist"
        aria-label="Seções do relatório"
        className="flex items-center gap-6 border-b border-gray-200 dark:border-gray-800 overflow-x-auto"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(tab.id)}
              className={`pb-3 px-0.5 text-sm transition-colors whitespace-nowrap shrink-0 border-b-2 -mb-px cursor-pointer ${
                isActive
                  ? 'border-[#F59E0B] text-gray-900 dark:text-white font-semibold'
                  : 'border-transparent text-gray-500 dark:text-gray-400 font-medium hover:text-gray-800 dark:hover:text-gray-200'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
