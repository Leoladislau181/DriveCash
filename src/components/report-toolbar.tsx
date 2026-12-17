import React, { useEffect, useMemo, useState } from 'react';
import { format, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  Calendar,
  Car,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  MessageSquare,
  SlidersHorizontal,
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
  countActiveReportFilters,
  formatCompactPeriodLabel,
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
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [draftStartDate, setDraftStartDate] = useState(period.startDate);
  const [draftEndDate, setDraftEndDate] = useState(period.endDate);

  // Mobile sheet draft states
  const [sheetPeriod, setSheetPeriod] = useState<ReportPeriodState>(period);
  const [sheetVehicleId, setSheetVehicleId] = useState<string>(selectedVehicleId);
  const [sheetStartInput, setSheetStartInput] = useState(period.startDate);
  const [sheetEndInput, setSheetEndInput] = useState(period.endDate);

  useEffect(() => {
    setDraftStartDate(period.startDate);
  }, [period.startDate]);

  useEffect(() => {
    setDraftEndDate(period.endDate);
  }, [period.endDate]);

  useEffect(() => {
    if (!mobileFiltersOpen) return;
    setSheetPeriod(period);
    setSheetVehicleId(selectedVehicleId);
    setSheetStartInput(period.startDate);
    setSheetEndInput(period.endDate);
  }, [mobileFiltersOpen, period, selectedVehicleId]);

  useEffect(() => {
    if (!mobileFiltersOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileFiltersOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileFiltersOpen]);

  const years = useMemo(() => getAvailableYears(new Date().getFullYear(), 5, 2), []);
  const activeVehicles = useMemo(() => vehicles.filter((v) => v.status === 'active'), [vehicles]);
  const inactiveVehicles = useMemo(() => vehicles.filter((v) => v.status !== 'active'), [vehicles]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId),
    [vehicles, selectedVehicleId],
  );

  const activeFilterCount = useMemo(
    () => countActiveReportFilters(period, selectedVehicleId),
    [period, selectedVehicleId],
  );

  const compactPeriodLabel = useMemo(() => formatCompactPeriodLabel(period), [period]);

  const [monthYearPart, monthNumPart] = period.selectedMonth.split('-');
  const isThisMonth = period.filterType === 'month' && isSelectedMonthCurrent(period.selectedMonth);
  const isLastMonth = period.filterType === 'month' && isSelectedMonthPrevious(period.selectedMonth);

  const [sheetYearPart, sheetMonthPart] = sheetPeriod.selectedMonth.split('-');
  const isSheetThisMonth =
    sheetPeriod.filterType === 'month' && isSelectedMonthCurrent(sheetPeriod.selectedMonth);
  const isSheetLastMonth =
    sheetPeriod.filterType === 'month' && isSelectedMonthPrevious(sheetPeriod.selectedMonth);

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

  const handleApplyMobileSheet = () => {
    const finalStart = isValidCustomDateString(sheetStartInput)
      ? sheetStartInput
      : sheetPeriod.startDate;
    const finalEnd = isValidCustomDateString(sheetEndInput)
      ? sheetEndInput
      : sheetPeriod.endDate;

    onPeriodChange({
      ...sheetPeriod,
      startDate: finalStart,
      endDate: finalEnd,
    });
    onVehicleChange(sheetVehicleId);
    setMobileFiltersOpen(false);
  };

  const handleResetMobileSheet = () => {
    const now = new Date();
    onPeriodChange({
      filterType: 'month',
      selectedMonth: format(now, 'yyyy-MM'),
      selectedYear: String(now.getFullYear()),
      startDate: format(startOfMonth(now), 'yyyy-MM-dd'),
      endDate: format(endOfMonth(now), 'yyyy-MM-dd'),
    });
    onVehicleChange('all');
    setMobileFiltersOpen(false);
  };

  const vehicleSubtitle = selectedVehicle
    ? `${selectedVehicle.name}${selectedVehicle.plate ? ` (${selectedVehicle.plate})` : ''}`
    : 'Todos os veículos';

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {onBack && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBack}
                aria-label="Voltar ao menu"
                className="h-11 w-11 md:h-10 md:w-10 p-0 rounded-xl shrink-0 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
            )}
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-gray-900 dark:text-white truncate">
                Relatórios
              </h1>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 flex items-center gap-1.5 truncate mt-0.5 tabular-nums">
                <span className="truncate">{periodLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{vehicleSubtitle}</span>
              </p>
            </div>
          </div>

          {onBackToHome && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onBackToHome}
              aria-label="Sair para o início"
              title="Sair para o início"
              className="md:hidden h-11 w-11 p-0 rounded-xl shrink-0 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X className="h-5 w-5" />
            </Button>
          )}
        </div>

        {/* Action Buttons: Desktop header only (mobile removes WhatsApp and moves Importar/Exportar to page bottom) */}
        <div
          data-testid="desktop-report-actions"
          className="hidden md:flex items-center gap-2 shrink-0"
        >
          <Button
            type="button"
            variant="outline"
            onClick={onCopyWhatsApp}
            aria-label="Copiar resumo para WhatsApp"
            className={`h-11 md:h-10 px-3 md:px-3.5 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 gap-1.5 sm:gap-2 flex-1 md:flex-initial justify-center transition-colors ${
              whatsAppCopied
                ? 'border-emerald-300 bg-emerald-50 text-[#059568] dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-[#10B981]'
                : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            {whatsAppCopied ? (
              <>
                <Check className="h-4 w-4 shrink-0" />
                <span className="md:hidden">Copiado!</span>
                <span className="hidden md:inline">Resumo copiado!</span>
              </>
            ) : (
              <>
                <MessageSquare className="h-4 w-4 text-[#059568] dark:text-[#10B981] shrink-0" />
                <span className="md:hidden">WhatsApp</span>
                <span className="hidden md:inline">Copiar resumo para WhatsApp</span>
              </>
            )}
          </Button>
          {showImport && (
            <Button
              type="button"
              variant="outline"
              onClick={onOpenImport}
              className="h-11 md:h-10 px-3 md:px-4 text-xs sm:text-sm font-medium border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 whitespace-nowrap shrink-0 gap-1.5 sm:gap-2"
            >
              {!userIsPremium && <Lock className="h-3.5 w-3.5 text-amber-500" />}
              <Upload className="h-4 w-4" />
              <span>Importar</span>
            </Button>
          )}
          <Button
            type="button"
            onClick={onOpenExport}
            className="h-11 md:h-10 px-3.5 md:px-4 text-xs sm:text-sm font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-white whitespace-nowrap shrink-0 gap-1.5 sm:gap-2 flex-1 md:flex-initial justify-center"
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
              className="hidden md:inline-flex h-10 w-10 p-0 rounded-xl shrink-0 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X className="h-5 w-5" />
            </Button>
          )}
        </div>
      </div>

      {/* Mobile Compact 1-Line Filter Bar */}
      <div className="md:hidden space-y-2">
        <div className="flex items-center gap-2">
          {period.filterType === 'month' && (
            <div className="flex-1 min-w-0 flex items-center justify-between h-11 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 px-1">
              <button
                type="button"
                onClick={() =>
                  onPeriodChange({ selectedMonth: shiftSelectedMonth(period.selectedMonth, -1) })
                }
                aria-label="Mês anterior (rápido)"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(true)}
                className="flex-1 min-w-0 h-9 px-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors truncate tabular-nums cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5 text-amber-500 shrink-0" aria-hidden="true" />
                <span className="truncate">{compactPeriodLabel}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onPeriodChange({ selectedMonth: shiftSelectedMonth(period.selectedMonth, 1) })
                }
                aria-label="Próximo mês (rápido)"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer shrink-0"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {period.filterType === 'year' && (
            <div className="flex-1 min-w-0 flex items-center justify-between h-11 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 px-1">
              <button
                type="button"
                onClick={() => handleStepYear(-1)}
                disabled={Number(period.selectedYear) <= Number(years[0])}
                aria-label="Ano anterior (rápido)"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(true)}
                className="flex-1 min-w-0 h-9 px-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-gray-100 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors truncate tabular-nums cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5 text-amber-500 shrink-0" aria-hidden="true" />
                <span className="truncate">Ano {compactPeriodLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => handleStepYear(1)}
                disabled={Number(period.selectedYear) >= Number(years[years.length - 1])}
                aria-label="Próximo ano (rápido)"
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-35 transition-colors cursor-pointer shrink-0"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {period.filterType === 'custom' && (
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 flex items-center justify-between gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Calendar className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
                <span className="truncate tabular-nums">{compactPeriodLabel}</span>
              </span>
              <ChevronDown className="h-4 w-4 text-gray-400 shrink-0" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            aria-expanded={mobileFiltersOpen}
            aria-label={
              activeFilterCount > 0
                ? `Abrir filtros (${activeFilterCount} ativos)`
                : 'Abrir filtros'
            }
            className="h-11 px-3.5 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <SlidersHorizontal className="h-4 w-4 text-gray-500 dark:text-gray-400 shrink-0" aria-hidden="true" />
            <span>Filtros</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex items-center justify-center h-5 min-w-[20px] px-1.5 rounded-full bg-[#F59E0B] text-white text-[11px] font-bold tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Desktop Unified Filter Bar (Always Visible on md+) */}
      <div className="hidden md:block rounded-2xl bg-white dark:bg-gray-900 border border-gray-200/80 dark:border-gray-800 p-4 space-y-3">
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
      </div>

      {lockNotice.locked && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-300">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="truncate sm:whitespace-normal">{lockNotice.message}</span>
          </span>
          <button
            type="button"
            onClick={() => onUnlockFeature(lockNotice.featureName)}
            className="font-semibold text-amber-700 dark:text-amber-300 underline underline-offset-2 hover:text-amber-900 dark:hover:text-amber-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Conhecer Premium
          </button>
        </div>
      )}

      {/* Mobile Filter Bottom Sheet */}
      {mobileFiltersOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filtrar relatórios"
          className="fixed inset-0 z-50 md:hidden flex items-end bg-black/50 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMobileFiltersOpen(false);
            }
          }}
        >
          <div className="w-full bg-white dark:bg-gray-900 rounded-t-3xl border-t border-gray-200 dark:border-gray-800 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="w-10 h-1.5 bg-gray-300 dark:bg-gray-700 rounded-full mx-auto mt-3 mb-1 shrink-0" />

            <div className="px-5 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                Filtrar relatórios
              </h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                aria-label="Fechar filtros"
                className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-5 overflow-y-auto">
              {/* Period Shortcuts */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                  Período
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSheetPeriod((prev) => ({
                        ...prev,
                        filterType: 'month',
                        selectedMonth: format(new Date(), 'yyyy-MM'),
                      }))
                    }
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                      isSheetThisMonth
                        ? 'border-[#F59E0B] bg-amber-50/70 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 font-semibold'
                        : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                    }`}
                  >
                    Este mês
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSheetPeriod((prev) => ({
                        ...prev,
                        filterType: 'month',
                        selectedMonth: format(subMonths(new Date(), 1), 'yyyy-MM'),
                      }))
                    }
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                      isSheetLastMonth
                        ? 'border-[#F59E0B] bg-amber-50/70 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 font-semibold'
                        : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                    }`}
                  >
                    Mês passado
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetPeriod((prev) => ({ ...prev, filterType: 'year' }))}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                      sheetPeriod.filterType === 'year'
                        ? 'border-[#F59E0B] bg-amber-50/70 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 font-semibold'
                        : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                    }`}
                  >
                    Ano inteiro
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetPeriod((prev) => ({ ...prev, filterType: 'custom' }))}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                      sheetPeriod.filterType === 'custom'
                        ? 'border-[#F59E0B] bg-amber-50/70 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 font-semibold'
                        : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                    }`}
                  >
                    Personalizado
                  </button>
                </div>
              </div>

              {/* Period Detail Selector */}
              {sheetPeriod.filterType === 'month' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="mobile-sheet-month-year"
                      className="text-xs font-semibold text-gray-500 dark:text-gray-400"
                    >
                      Mês e ano
                    </label>
                    <select
                      id="mobile-sheet-month-year"
                      value={sheetYearPart}
                      onChange={(e) =>
                        setSheetPeriod((prev) => ({
                          ...prev,
                          selectedMonth: `${e.target.value}-${sheetMonthPart}`,
                        }))
                      }
                      className="h-9 px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm font-semibold text-gray-900 dark:text-gray-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40"
                    >
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {MONTHS.map((m) => {
                      const active = m.value === sheetMonthPart;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() =>
                            setSheetPeriod((prev) => ({
                              ...prev,
                              selectedMonth: `${sheetYearPart}-${m.value}`,
                            }))
                          }
                          aria-label={`${m.fullLabel} de ${sheetYearPart}`}
                          className={`h-11 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#F59E0B] text-white font-semibold'
                              : 'bg-gray-100/80 dark:bg-gray-800/70 text-gray-700 dark:text-gray-300'
                          }`}
                        >
                          {m.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {sheetPeriod.filterType === 'year' && (
                <div className="space-y-2">
                  <label
                    htmlFor="mobile-sheet-year"
                    className="text-xs font-semibold text-gray-500 dark:text-gray-400"
                  >
                    Selecionar ano
                  </label>
                  <select
                    id="mobile-sheet-year"
                    value={sheetPeriod.selectedYear}
                    onChange={(e) =>
                      setSheetPeriod((prev) => ({ ...prev, selectedYear: e.target.value }))
                    }
                    className="w-full h-11 px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm font-semibold text-gray-900 dark:text-gray-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40"
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {sheetPeriod.filterType === 'custom' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mobile-sheet-start-date"
                      className="text-xs font-semibold text-gray-500 dark:text-gray-400"
                    >
                      Data inicial
                    </label>
                    <Input
                      id="mobile-sheet-start-date"
                      type="date"
                      min="1970-01-01"
                      max="2100-12-31"
                      value={sheetStartInput}
                      onChange={(e) => setSheetStartInput(e.target.value)}
                      className="h-11 text-sm rounded-xl border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mobile-sheet-end-date"
                      className="text-xs font-semibold text-gray-500 dark:text-gray-400"
                    >
                      Data final
                    </label>
                    <Input
                      id="mobile-sheet-end-date"
                      type="date"
                      min="1970-01-01"
                      max="2100-12-31"
                      value={sheetEndInput}
                      onChange={(e) => setSheetEndInput(e.target.value)}
                      className="h-11 text-sm rounded-xl border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Vehicle Filter */}
              <div className="space-y-2">
                <label
                  htmlFor="mobile-sheet-vehicle"
                  className="text-xs font-semibold text-gray-500 dark:text-gray-400"
                >
                  Veículo
                </label>
                <div className="relative">
                  <Car
                    className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <select
                    id="mobile-sheet-vehicle"
                    value={sheetVehicleId}
                    onChange={(e) => setSheetVehicleId(e.target.value)}
                    className="w-full h-11 pl-9 pr-8 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm font-medium text-gray-900 dark:text-gray-100 appearance-none truncate focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 cursor-pointer"
                  >
                    <option value="all">Todos os veículos</option>
                    {activeVehicles.length > 0 && (
                      <optgroup label="Ativos">
                        {activeVehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                            {v.plate ? ` (${v.plate})` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {inactiveVehicles.length > 0 && (
                      <optgroup label="Inativos">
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
                    className="h-4 w-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-gray-100 dark:border-gray-800 flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="outline"
                onClick={handleResetMobileSheet}
                className="h-11 flex-1 text-sm font-medium border-gray-200 dark:border-gray-700"
              >
                Limpar
              </Button>
              <Button
                type="button"
                onClick={handleApplyMobileSheet}
                className="h-11 flex-[2] text-sm font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-white"
              >
                Aplicar filtros
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Tab Navigation */}
      <div
        role="tablist"
        aria-label="Seções do relatório"
        className="flex items-center gap-5 sm:gap-6 border-b border-gray-200 dark:border-gray-800 overflow-x-auto"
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
              className={`min-h-[44px] inline-flex items-center pb-2.5 sm:pb-3 px-0.5 text-sm transition-colors whitespace-nowrap shrink-0 border-b-2 -mb-px cursor-pointer ${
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
