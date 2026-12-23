import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatCurrency, parseLocalDate, isPremium, cn } from '@/lib/utils';
import { Categoria, Lancamento, Vehicle, User, WorkShift } from '@/types';
import { format, isWithinInterval, startOfMonth, endOfMonth, subMonths, addMonths, startOfWeek, endOfWeek, eachDayOfInterval } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, stripUndefined } from '@/lib/firebase';
import { attachReferralProgressToBatch, sanitizeLancamentoInput } from '@/lib/firestoreHelpers';
import { normalizeTextKey, planReportImport } from '@/lib/reportImport';
import {
  buildExportCategoryRows,
  buildExportShiftRows,
  buildExportTransactionRows,
  buildExportVehicleRows,
  buildFormattedTransactionMetrics,
  formatFuelTypeLabel,
  formatMinutesLabel,
  formatTipoLabel,
  formatVehicleCategoryLabel,
  formatVehicleTypeLabel,
} from '@/lib/reportExport';
import { Filter, TrendingUp, TrendingDown, DollarSign, Wallet, ChevronLeft, ChevronRight, FileText, FileSpreadsheet, FileJson, MessageSquare, Upload, Download, Lock, AlertCircle, CheckCircle2, Clock, Car, Calendar, ArrowUpRight, ArrowDownRight, Minus, Award } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { PremiumModal } from '@/components/premium-modal';
import { ReportToolbar } from '@/components/report-toolbar';
import { ReportCategoriesTab } from '@/components/report-categories-tab';
import { ReportWeekdayChart } from '@/components/report-weekday-chart';
import { ReportAccountantCard } from '@/components/report-accountant-card';
import { ReportShiftTimeBands } from '@/components/report-shift-timebands';
import { buildDayDetailSummary } from '@/lib/reportCalendar';
import {
  buildFuelSummaryCards,
  buildVehicleReportRows,
  calculateShiftFuelEstimate,
} from '@/lib/reportVehiclesFuel';
import { buildWhatsAppReportSummary, calculatePeriodTaxSummary } from '@/lib/reportTaxAndShare';
import { calculateBalanceBreakdown, isPlannedLancamento } from '@/lib/plannedTransactions';
import { DEFAULT_MONTHLY_DEPRECIATION_PERCENT } from '@/lib/calculatorGoal';
import {
  calculatePeriodCostBreakdown,
  getPeriodMonthsFactor,
  type VehicleOwnershipCostDetail,
} from '@/lib/vehicleCostBreakdown';
import {
  ReportFilterType,
  ReportPeriodState,
  ReportTabId,
  formatCompactCurrencyAxisTick,
  getHeatmapMonthDate,
  getReportDateRange,
  getVisibleReportTabs,
  isHistoryLockedForFreeUser,
  isSelectedMonthCurrent,
} from '@/lib/reportFilters';
import {
  DeltaDirection,
  buildMonthlyComparisonSeries,
  buildPeriodReportChartSeries,
  buildProductivityChartSeries,
  calculatePercentDelta,
  calculatePeriodEfficiency,
  calculatePointDelta,
  getPreviousReportDateRange,
} from '@/lib/reportMetrics';
import { allocateRevenuesToShifts } from '@/lib/workShifts';
import { useFeatures } from '@/contexts/FeatureContext';
import {
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  getEnergyLabels,
  isElectricFuel,
  isElectricVehicle,
} from '@/lib/vehicleEnergy';

import { PremiumLockedOverlay } from '@/components/PremiumLockedOverlay';
import type { LancamentosWindowMeta } from '@/lib/lancamentosQuery';

interface RelatoriosProps {
  lancamentos: Lancamento[];
  vehicles: Vehicle[];
  categorias: Categoria[];
  workShifts: WorkShift[];
  lancamentosMeta?: LancamentosWindowMeta;
  onEnsureDateRange?: (startDate: string, endDate: string) => Promise<void> | void;
  onLoadAllHistory?: () => Promise<void> | void;
  user: User;
  refetch: () => void;
  onBack?: () => void;
  onBackToHome?: () => void;
}

function ReportKpiDelta({
  direction,
  formatted,
  compareLabel,
  previousTitle,
  invertPolarity = false,
}: {
  direction: DeltaDirection;
  formatted: string;
  compareLabel: string;
  previousTitle: string;
  invertPolarity?: boolean;
}) {
  const isPositive =
    direction === 'neutral' ? null : invertPolarity ? direction === 'down' : direction === 'up';
  const toneClass =
    isPositive === null
      ? 'text-gray-400 dark:text-gray-500'
      : isPositive
        ? 'text-[#059568] dark:text-[#10B981]'
        : 'text-[#EF4444] dark:text-[#F87171]';

  return (
    <p
      title={previousTitle}
      className="mt-1.5 hidden sm:flex items-center gap-1 text-[11px] leading-tight tabular-nums min-w-0"
    >
      <span className={`inline-flex items-center gap-0.5 font-semibold shrink-0 ${toneClass}`}>
        {direction === 'up' && <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />}
        {direction === 'down' && <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />}
        {direction === 'neutral' && <Minus className="h-3 w-3 shrink-0" aria-hidden="true" />}
        <span>{formatted}</span>
      </span>
      <span className="text-gray-400 dark:text-gray-500 truncate">vs {compareLabel}</span>
    </p>
  );
}

function formatIsoDateShort(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const parts = dateStr.slice(0, 10).split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function buildVehicleOwnershipPdfText(detail: VehicleOwnershipCostDetail | undefined): string {
  if (!detail) return '';
  if (detail.ownershipType === 'paid_off') {
    if (detail.estimatedValue <= 0) return 'Quitado';
    return `Quitado · Patrim.: ${formatCurrency(detail.estimatedValue)} · Deprec. est.: ${formatCurrency(detail.depreciationPeriod)}`;
  }
  if (detail.ownershipType === 'financed') {
    const parts = [
      `Financiado · ${detail.installmentsPaid}/${detail.installmentsTotal} pagas (faltam ${detail.installmentsRemaining})`,
      `Falta: ${formatCurrency(detail.remainingBalance)}`,
    ];
    if (detail.nextPlannedInstallmentDate) {
      parts.push(
        `Próx.: ${formatIsoDateShort(detail.nextPlannedInstallmentDate)}${detail.nextPlannedInstallmentValue != null ? ` (${formatCurrency(detail.nextPlannedInstallmentValue)})` : ''}`,
      );
    }
    return parts.join(' · ');
  }
  const parts = [`Alugado · Aluguel: ${formatCurrency(detail.rentalInPeriod)}`];
  if (detail.nextPlannedRentalDate) {
    parts.push(
      `Próx.: ${formatIsoDateShort(detail.nextPlannedRentalDate)}${detail.nextPlannedRentalValue != null ? ` (${formatCurrency(detail.nextPlannedRentalValue)})` : ''}`,
    );
  }
  if (detail.contractKmLimit != null) {
    parts.push(`Franquia: ${detail.contractKmLimit.toLocaleString('pt-BR')} km`);
  }
  return parts.join(' · ');
}

export function Relatorios({ lancamentos, vehicles, categorias, workShifts, lancamentosMeta, onEnsureDateRange, onLoadAllHistory, user, refetch, onBack, onBackToHome }: RelatoriosProps) {
  const { preferences } = useFeatures();
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [filterType, setFilterType] = useState<ReportFilterType>('month');
  const [selectedMonth, setSelectedMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear().toString());
  const [startDate, setStartDate] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<ReportTabId>('overview');
  const [chartMonthsFilter, setChartMonthsFilter] = useState<number>(6);
  const [showChartFilter, setShowChartFilter] = useState(false);
  const [exportNotes, setExportNotes] = useState('');
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [heatmapDate, setHeatmapDate] = useState(new Date());
  const [exportLoading, setExportLoading] = useState(false);
  const [whatsAppCopied, setWhatsAppCopied] = useState(false);
  const [selectedHeatmapDay, setSelectedHeatmapDay] = useState<{ date: Date; profit: number; revenue: number; expenses: number } | null>(null);
  const [depreciationPercentInput, setDepreciationPercentInput] = useState(
    String(DEFAULT_MONTHLY_DEPRECIATION_PERCENT),
  );
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );

  const depreciationPercent = useMemo(() => {
    const normalized = depreciationPercentInput.replace(',', '.').trim();
    if (!normalized) return 0;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
    return Math.max(0, Math.min(100, parsed));
  }, [depreciationPercentInput]);

  const selectedDayDetail = useMemo(
    () =>
      selectedHeatmapDay
        ? buildDayDetailSummary({
            date: selectedHeatmapDay.date,
            lancamentos,
            workShifts,
            selectedVehicleId,
          })
        : null,
    [selectedHeatmapDay, lancamentos, workShifts, selectedVehicleId],
  );

  const periodState = useMemo<ReportPeriodState>(
    () => ({ filterType, selectedMonth, selectedYear, startDate, endDate }),
    [filterType, selectedMonth, selectedYear, startDate, endDate],
  );

  const periodRange = useMemo(() => getReportDateRange(periodState), [periodState]);
  const previousRange = useMemo(
    () => getPreviousReportDateRange(periodState, periodRange),
    [periodState, periodRange],
  );
  const userIsPremium = isPremium(user);

  useEffect(() => {
    if (!lancamentosMeta || !onEnsureDateRange) return;
    if (lancamentosMeta.mode !== 'window_18m') return;
    const rangeStartStr = format(periodRange.start, 'yyyy-MM-dd');
    const rangeEndStr = format(periodRange.end, 'yyyy-MM-dd');
    if (rangeStartStr < lancamentosMeta.cutoffDate) {
      void onEnsureDateRange(rangeStartStr, rangeEndStr);
    }
  }, [periodRange.start, periodRange.end, lancamentosMeta?.cutoffDate, lancamentosMeta?.mode, onEnsureDateRange]);

  const hasUnloadedOlderEntries = Boolean(
    lancamentosMeta &&
      lancamentosMeta.mode === 'window_18m' &&
      lancamentosMeta.totalCountOnServer !== null &&
      lancamentosMeta.totalCountOnServer > lancamentosMeta.loadedCount,
  );
  const cutoffMonthLabel = lancamentosMeta
    ? `${lancamentosMeta.cutoffDate.slice(5, 7)}/${lancamentosMeta.cutoffDate.slice(0, 4)}`
    : '';

  const visibleTabs = useMemo(
    () => getVisibleReportTabs({ showShifts: Boolean(preferences.modulo_turnos) }),
    [preferences.modulo_turnos],
  );

  const lockNotice = useMemo(
    () => isHistoryLockedForFreeUser(periodState, userIsPremium),
    [periodState, userIsPremium],
  );

  useEffect(() => {
    if (activeTab === 'shifts' && !preferences.modulo_turnos) {
      setActiveTab('overview');
    }
  }, [activeTab, preferences.modulo_turnos]);

  useEffect(() => {
    setHeatmapDate(getHeatmapMonthDate(periodState));
  }, [periodState]);

  const handlePeriodChange = (next: Partial<ReportPeriodState>) => {
    if (next.filterType !== undefined) setFilterType(next.filterType);
    if (next.selectedMonth !== undefined) setSelectedMonth(next.selectedMonth);
    if (next.selectedYear !== undefined) setSelectedYear(next.selectedYear);
    if (next.startDate !== undefined) setStartDate(next.startDate);
    if (next.endDate !== undefined) setEndDate(next.endDate);
  };

  const handleResetFilters = () => {
    const now = new Date();
    setFilterType('month');
    setSelectedMonth(format(now, 'yyyy-MM'));
    setSelectedYear(String(now.getFullYear()));
    setStartDate(format(startOfMonth(now), 'yyyy-MM-dd'));
    setEndDate(format(endOfMonth(now), 'yyyy-MM-dd'));
    setSelectedVehicleId('all');
  };

  const hasCustomFilterActive =
    filterType !== 'month' || !isSelectedMonthCurrent(selectedMonth) || selectedVehicleId !== 'all';

  const [importLoading, setImportLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [importSuccessMsg, setImportSuccessMsg] = useState('');

  const chartRef = useRef<HTMLDivElement>(null);
  const reportChartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.innerWidth < 768) {
      setChartMonthsFilter(3);
    }
    const handleResize = () => {
      setIsMobileViewport(window.innerWidth < 640);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const allFilteredLancamentos = useMemo(() => {
    const { start, end } = periodRange;
    return lancamentos.filter((l) => {
      const data = parseLocalDate(l.data);
      const matchesDate = isWithinInterval(data, { start, end });
      const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;
      return matchesDate && matchesVehicle;
    });
  }, [lancamentos, periodRange, selectedVehicleId]);

  const filteredLancamentos = useMemo(
    () => allFilteredLancamentos.filter((l) => !isPlannedLancamento(l)),
    [allFilteredLancamentos],
  );

  const plannedLancamentosInPeriod = useMemo(
    () => allFilteredLancamentos.filter((l) => isPlannedLancamento(l)),
    [allFilteredLancamentos],
  );

  const plannedStats = useMemo(
    () => calculateBalanceBreakdown(plannedLancamentosInPeriod),
    [plannedLancamentosInPeriod],
  );

  const realizedAllLancamentos = useMemo(
    () => lancamentos.filter((l) => !isPlannedLancamento(l)),
    [lancamentos],
  );

  const stats = useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let saldoAcumulado = 0;
    const porCategoria: Record<string, { nome: string; valor: number; tipo: string }> = {};
    const porVeiculo: Record<string, { nome: string; placa: string; receitas: number; despesas: number; saldo: number; totalMinutes: number }> = {};
    const porCombustivel: Record<string, { valor: number; litros: number }> = {};

    const endFilterDate = periodRange.end;

    realizedAllLancamentos.forEach((l) => {
      const data = parseLocalDate(l.data);
      const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;
      
      if (data <= endFilterDate && matchesVehicle) {
        const valor = Number(l.valor);
        if (l.tipo === 'receita') saldoAcumulado += valor;
        else if (l.tipo === 'despesa') saldoAcumulado -= valor;
      }
    });

    filteredLancamentos.forEach((l) => {
      const valor = Number(l.valor);
      if (l.tipo === 'receita') {
        receitas += valor;
      } else if (l.tipo === 'despesa') {
        despesas += valor;
      }

      if (l.categorias) {
        if (!porCategoria[l.categorias.id]) {
          porCategoria[l.categorias.id] = {
            nome: l.categorias.nome,
            valor: 0,
            tipo: l.tipo,
          };
        }
        porCategoria[l.categorias.id].valor += valor;
      }

      if (l.vehicle_id && l.vehicles) {
        if (!porVeiculo[l.vehicle_id]) {
          porVeiculo[l.vehicle_id] = {
            nome: l.vehicles.name,
            placa: l.vehicles.plate || '',
            receitas: 0,
            despesas: 0,
            saldo: 0,
            totalMinutes: 0
          };
        }
        if (l.tipo === 'receita') {
          porVeiculo[l.vehicle_id].receitas += valor;
          porVeiculo[l.vehicle_id].saldo += valor;
        } else if (l.tipo === 'despesa') {
          porVeiculo[l.vehicle_id].despesas += valor;
          porVeiculo[l.vehicle_id].saldo -= valor;
        }
      }

      if (l.tipo === 'despesa' && l.fuel_liters && l.fuel_liters > 0) {
        const fuelType = l.fuel_type || 'Não especificado';
        if (!porCombustivel[fuelType]) {
          porCombustivel[fuelType] = { valor: 0, litros: 0 };
        }
        porCombustivel[fuelType].valor += valor;
        porCombustivel[fuelType].litros += Number(l.fuel_liters);
      }
    });

    // Add minutes from work shifts to porVeiculo
    workShifts.forEach(s => {
      const data = parseLocalDate(s.date);
      if (isWithinInterval(data, { start: periodRange.start, end: periodRange.end }) && s.vehicle_id && porVeiculo[s.vehicle_id] && s.start_time && s.end_time) {
        const startT = new Date(`2000-01-01T${s.start_time}`);
        const endT = new Date(`2000-01-01T${s.end_time}`);
        let minutes = (endT.getTime() - startT.getTime()) / (1000 * 60);
        if (minutes < 0) minutes += 24 * 60;
        porVeiculo[s.vehicle_id].totalMinutes += minutes;
      }
    });

    return {
      receitas,
      despesas,
      lucroLiquido: receitas - despesas,
      saldoAcumulado,
      pessoalTotal: filteredLancamentos.filter(l => l.tipo === 'pessoal').reduce((acc, l) => acc + Number(l.valor), 0),
      pessoalKmTotal: filteredLancamentos.filter(l => l.tipo === 'pessoal').reduce((acc, l) => acc + (l.km_rodados || 0), 0),
      porCategoria: Object.values(porCategoria).sort((a, b) => b.valor - a.valor),
      porCategoriaRaw: porCategoria,
      porVeiculo: Object.values(porVeiculo).map(v => ({
        ...v,
        ganhoPorHora: v.totalMinutes > 0 ? v.receitas / (v.totalMinutes / 60) : 0
      })).sort((a, b) => b.saldo - a.saldo),
      porCombustivel: Object.entries(porCombustivel).map(([tipo, data]) => ({ tipo, ...data })).sort((a, b) => b.valor - a.valor)
    };
  }, [filteredLancamentos, realizedAllLancamentos, periodRange, selectedVehicleId, workShifts]);

  const periodCostBreakdown = useMemo(
    () =>
      calculatePeriodCostBreakdown({
        periodLancamentos: filteredLancamentos,
        allLancamentos: lancamentos,
        vehicles,
        categorias,
        selectedVehicleId,
        depreciationPercent,
        periodMonths: getPeriodMonthsFactor({
          filterType,
          start: periodRange.start,
          end: periodRange.end,
        }),
        todayStr: format(new Date(), 'yyyy-MM-dd'),
      }),
    [filteredLancamentos, lancamentos, vehicles, categorias, selectedVehicleId, depreciationPercent, filterType, periodRange],
  );

  const fuelSummary = useMemo(
    () =>
      buildFuelSummaryCards({
        filteredLancamentos,
        allLancamentos: realizedAllLancamentos,
        start: periodRange.start,
        end: periodRange.end,
        selectedVehicleId,
      }),
    [filteredLancamentos, realizedAllLancamentos, periodRange, selectedVehicleId],
  );

  const vehicleRows = useMemo(
    () =>
      buildVehicleReportRows({
        filteredLancamentos,
        allLancamentos: realizedAllLancamentos,
        vehicles,
        workShifts,
        start: periodRange.start,
        end: periodRange.end,
        selectedVehicleId,
      }),
    [filteredLancamentos, realizedAllLancamentos, vehicles, workShifts, periodRange, selectedVehicleId],
  );

  const shiftStats = useMemo(() => {
    const { start, end } = periodRange;

    const allocation = allocateRevenuesToShifts({
      workShifts,
      lancamentos: realizedAllLancamentos,
      selectedVehicleId,
      start,
      end,
    });

    const totalHours = allocation.totals.totalHours;
    const totalOdometer = allocation.totals.totalDistanceKm;
    const totalGoal = allocation.totals.totalGoal;
    const receitasTurno = allocation.totals.totalAllocatedRevenue;

    const shiftDateVehicleKeys = new Set(
      allocation.allocations.map((a) => `${a.shift.date}::${a.shift.vehicle_id || ''}`),
    );
    const shiftDates = new Set(allocation.allocations.map((a) => a.shift.date));

    const fuelEstimate = calculateShiftFuelEstimate({
      allocations: allocation.allocations,
      lancamentos: realizedAllLancamentos,
      vehicles,
      start,
      end,
      selectedVehicleId,
      energyScope: fuelSummary.energyScope,
    });

    let despesasTurno = 0;

    realizedAllLancamentos.forEach(l => {
      const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;
      if (!matchesVehicle) return;

      const lDateFormatted = format(parseLocalDate(l.data), 'yyyy-MM-dd');
      const matchesShiftContext = l.vehicle_id
        ? shiftDateVehicleKeys.has(`${lDateFormatted}::${l.vehicle_id}`)
        : shiftDates.has(lDateFormatted);

      if (l.tipo === 'despesa' && matchesShiftContext) {
        despesasTurno += Number(l.valor) || 0;
      }
    });

    const lucroReal = receitasTurno - despesasTurno;

    return {
      allocations: allocation.allocations,
      totalHours,
      totalOdometer,
      totalGoal,
      receitasTurno,
      estimatedFuelCost: fuelEstimate.estimatedFuelCost,
      averageFuelPrice: fuelEstimate.averageFuelPrice,
      effectiveKmL: fuelEstimate.effectiveKmL,
      isRealConsumption: fuelEstimate.isRealConsumption,
      isElectricContext: fuelEstimate.isElectricContext,
      isMixedFleet: fuelEstimate.isMixedFleet,
      fuelCostPerKm: fuelEstimate.fuelCostPerKm,
      ganhoPorHora: allocation.totals.hourlyRate,
      lucroPorHora: totalHours > 0 ? lucroReal / totalHours : 0,
      ganhoPorKm: allocation.totals.revenuePerKm,
    };
  }, [workShifts, periodRange, selectedVehicleId, lancamentos, fuelSummary.energyScope, vehicles]);

  const currentEfficiency = useMemo(
    () =>
      calculatePeriodEfficiency({
        lancamentos,
        workShifts,
        start: periodRange.start,
        end: periodRange.end,
        selectedVehicleId,
      }),
    [lancamentos, workShifts, periodRange, selectedVehicleId],
  );

  const previousEfficiency = useMemo(
    () =>
      calculatePeriodEfficiency({
        lancamentos,
        workShifts,
        start: previousRange.start,
        end: previousRange.end,
        selectedVehicleId,
      }),
    [lancamentos, workShifts, previousRange, selectedVehicleId],
  );

  const periodDeltas = useMemo(
    () => ({
      receitas: calculatePercentDelta(stats.receitas, previousEfficiency.receitas),
      despesas: calculatePercentDelta(stats.despesas, previousEfficiency.despesas),
      saldo: calculatePercentDelta(stats.lucroLiquido, previousEfficiency.lucroLiquido),
      tempo: calculatePercentDelta(shiftStats.totalHours, previousEfficiency.totalHours),
      mediaHora: calculatePercentDelta(shiftStats.ganhoPorHora, previousEfficiency.ganhoPorHora),
      margem: calculatePointDelta(currentEfficiency.margemLucro, previousEfficiency.margemLucro),
      km: calculatePercentDelta(currentEfficiency.kmTotal, previousEfficiency.kmTotal),
      ganhoKm: calculatePercentDelta(currentEfficiency.ganhoPorKm, previousEfficiency.ganhoPorKm),
      custoKm: calculatePercentDelta(currentEfficiency.custoPorKm, previousEfficiency.custoPorKm),
      lucroKm: calculatePercentDelta(currentEfficiency.lucroPorKm, previousEfficiency.lucroPorKm),
    }),
    [stats, shiftStats, currentEfficiency, previousEfficiency],
  );

  const selectedVehicleLabel = useMemo(() => {
    if (selectedVehicleId === 'all') return 'Todos os veículos';
    const found = vehicles.find((v) => v.id === selectedVehicleId);
    if (!found) return 'Todos os veículos';
    return `${found.name}${found.plate ? ` (${found.plate})` : ''}`;
  }, [vehicles, selectedVehicleId]);

  const taxSummary = useMemo(
    () => calculatePeriodTaxSummary(filteredLancamentos, categorias),
    [filteredLancamentos, categorias],
  );

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  };

  const handleCopyWhatsApp = async () => {
    const summaryText = buildWhatsAppReportSummary({
      periodLabel: periodRange.label,
      vehicleLabel: selectedVehicleLabel,
      receitas: stats.receitas,
      despesas: stats.despesas,
      saldo: stats.lucroLiquido,
      margemLucro: currentEfficiency.margemLucro,
      kmTotal: currentEfficiency.kmTotal,
      totalHours: shiftStats.totalHours,
      ganhoPorKm: currentEfficiency.ganhoPorKm,
      ganhoPorHora: shiftStats.ganhoPorHora,
      custoDeRodar: periodCostBreakdown.custoDeRodar,
      custoDeTerRealizado: periodCostBreakdown.custoDeTerRealizado,
      depreciacaoEstimada: periodCostBreakdown.depreciacaoEstimada,
      resultadoOperacional: periodCostBreakdown.resultadoOperacional,
      resultadoFinal: periodCostBreakdown.resultadoFinal,
    });
    const ok = await copyTextToClipboard(summaryText);
    if (ok) {
      setWhatsAppCopied(true);
      setTimeout(() => setWhatsAppCopied(false), 2500);
    } else {
      setErrorMsg('Não foi possível copiar o resumo para a área de transferência.');
    }
  };

  const chartData = useMemo(() => {
    const now = new Date();
    const anchorDate =
      isWithinInterval(now, { start: periodRange.start, end: periodRange.end }) || periodRange.end > now
        ? now
        : periodRange.end;
    return buildMonthlyComparisonSeries(lancamentos, {
      monthsCount: chartMonthsFilter,
      selectedVehicleId,
      anchorDate,
    });
  }, [lancamentos, chartMonthsFilter, selectedVehicleId, periodRange]);

  const reportChartData = useMemo(
    () => buildPeriodReportChartSeries(filteredLancamentos, periodRange),
    [filteredLancamentos, periodRange],
  );

  const productivityChartData = useMemo(
    () => buildProductivityChartSeries(workShifts, periodRange, selectedVehicleId),
    [workShifts, periodRange, selectedVehicleId],
  );

  const nextHeatmapMonth = () => {
    const next = addMonths(heatmapDate, 1);
    if (filterType === 'month') {
      setSelectedMonth(format(next, 'yyyy-MM'));
    } else {
      setHeatmapDate(next);
    }
  };

  const prevHeatmapMonth = () => {
    const prev = subMonths(heatmapDate, 1);
    if (filterType === 'month') {
      setSelectedMonth(format(prev, 'yyyy-MM'));
    } else {
      setHeatmapDate(prev);
    }
  };

  const heatmapData = useMemo(() => {
    const monthStart = startOfMonth(heatmapDate);
    const monthEnd = endOfMonth(heatmapDate);
    
    // Calendar starts on Monday
    const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 });
    const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
    
    const allDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd });
    
    const weeks: { name: string; days: { date: Date; profit: number; revenue: number; expenses: number; isCurrentMonth: boolean }[] }[] = [];
    let currentWeek: { date: Date; profit: number; revenue: number; expenses: number; isCurrentMonth: boolean }[] = [];
    
    allDays.forEach((day, index) => {
      const dateStr = format(day, 'yyyy-MM-dd');
      
      // Calculate profit for this day synced with unified vehicle filter (realized entries only)
      const dayReceitas = realizedAllLancamentos
        .filter(l => {
          const matchesDate = l.data === dateStr;
          const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;
          return matchesDate && matchesVehicle && l.tipo === 'receita';
        })
        .reduce((sum, l) => sum + Number(l.valor), 0);
      
      const dayDespesas = realizedAllLancamentos
        .filter(l => {
          const matchesDate = l.data === dateStr;
          const matchesVehicle = selectedVehicleId === 'all' || l.vehicle_id === selectedVehicleId;
          return matchesDate && matchesVehicle && l.tipo === 'despesa';
        })
        .reduce((sum, l) => sum + Number(l.valor), 0);
      
      const profit = dayReceitas - dayDespesas;
      
      currentWeek.push({
        date: day,
        profit,
        revenue: dayReceitas,
        expenses: dayDespesas,
        isCurrentMonth: day.getMonth() === heatmapDate.getMonth()
      });
      
      if (currentWeek.length === 7) {
        weeks.push({
          name: `Sem ${weeks.length + 1}`,
          days: currentWeek
        });
        currentWeek = [];
      }
    });

    return { weeks, monthLabel: format(heatmapDate, 'MMMM yyyy', { locale: ptBR }) };
  }, [heatmapDate, realizedAllLancamentos, selectedVehicleId]);

  const exportToPDF = async () => {
    setExportLoading(true);
    try {
      const { default: jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');
      const { default: html2canvas } = await import('html2canvas');

      const {
        PDF_CHART_JPEG_QUALITY,
        PDF_CHART_SCALE,
        PDF_IMAGE_COMPRESSION,
        canvasToCompressedJpeg,
        createOptimizedPdfDoc,
        imageToOptimizedJpegDataUrl,
      } = await import('@/lib/pdfExport');

      const doc = createOptimizedPdfDoc(jsPDF);
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      
      // Header
      doc.setFillColor(245, 158, 11); // #F59E0B
      doc.rect(0, 0, pageWidth, 45, 'F');
      
      // User Photo as Logo in PDF (downscaled & compressed JPEG)
      if (user.foto_url) {
        try {
          const img = new Image();
          img.src = user.foto_url;
          img.crossOrigin = "Anonymous";
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
          });
          const optimizedAvatar = imageToOptimizedJpegDataUrl(img);
          if (optimizedAvatar) {
            doc.addImage(optimizedAvatar, 'JPEG', 15, 7, 30, 30, 'user-avatar', PDF_IMAGE_COMPRESSION);
          }
        } catch (e) {
          console.error("Error adding image to PDF", e);
        }
      }

      doc.setTextColor(255, 255, 255);
      doc.setFontSize(22);
      doc.text('DriveCash', 55, 22);
      doc.setFontSize(12);
      doc.text(`Relatório de: ${user.nome || user.email}`, 55, 32);
      
      doc.setTextColor(100, 100, 100);
      doc.setFontSize(10);
      const periodText = `Período: ${periodRange.label}`;
      
      doc.text(periodText, 15, 55);
      
      let currentY = 60;
      if (selectedVehicleId !== 'all') {
        const vehicle = vehicles.find(v => v.id === selectedVehicleId);
        doc.text(`Veículo: ${vehicle?.name} (${vehicle?.plate})`, 15, currentY);
        currentY += 5;
      }

      // Add Export Notes if any
      if (exportNotes) {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'italic');
        const splitNotes = doc.splitTextToSize(`Observações: ${exportNotes}`, pageWidth - 30);
        doc.text(splitNotes, 15, currentY + 5);
        currentY += (splitNotes.length * 5) + 10;
      } else {
        currentY += 10;
      }

      // Add Chart to PDF FIRST
      if (reportChartRef.current) {
        try {
          const canvas = await html2canvas(reportChartRef.current, {
            scale: PDF_CHART_SCALE, // Balanced resolution: crisp on A4 without bloated bitmaps
            backgroundColor: '#ffffff',
            logging: false,
            useCORS: true,
            onclone: (clonedDoc) => {
              // Force a clean white background for the chart capture
              const chartContainer = clonedDoc.getElementById('report-chart-container');
              if (chartContainer) {
                chartContainer.style.backgroundColor = '#ffffff';
                chartContainer.style.color = '#111827';
                chartContainer.style.padding = '20px';
                chartContainer.style.borderRadius = '0px';
                chartContainer.style.boxShadow = 'none';
              }
              
              // The html2canvas parser fails on oklch() in the CSS.
              const styleTags = clonedDoc.getElementsByTagName('style');
              for (let i = 0; i < styleTags.length; i++) {
                try {
                  styleTags[i].innerHTML = styleTags[i].innerHTML.replace(/oklch\([^)]+\)/g, '#71717a');
                } catch (e) {
                  console.warn("Could not sanitize style tag", e);
                }
              }
              
              const linkTags = clonedDoc.getElementsByTagName('link');
              for (let i = 0; i < linkTags.length; i++) {
                if (linkTags[i].rel === 'stylesheet') {
                  linkTags[i].remove();
                }
              }

              const elements = clonedDoc.getElementsByTagName('*');
              for (let i = 0; i < elements.length; i++) {
                const el = elements[i] as HTMLElement;
                
                // Force dark text and remove dark mode classes for the capture
                if (el.classList) {
                  el.classList.remove('dark');
                  el.classList.remove('dark:bg-gray-900');
                  el.classList.remove('dark:text-gray-400');
                  el.classList.remove('bg-white');
                  el.classList.remove('dark:bg-gray-800');
                }

                if (el.style) {
                  for (let j = 0; j < el.style.length; j++) {
                    const prop = el.style[j];
                    const val = el.style.getPropertyValue(prop);
                    if (val && val.includes('oklch')) {
                      el.style.setProperty(prop, '#71717a');
                    }
                  }
                }
              }
            }
          });
          const imgData = canvasToCompressedJpeg(canvas, PDF_CHART_JPEG_QUALITY);
          
          // Check if we need a new page for the chart
          if (currentY + 80 > pageHeight) {
            doc.addPage();
            currentY = 20;
          }

          doc.setFontSize(14);
          doc.text('Comparativo do Período', 15, currentY);
          
          // Add a subtle border around the chart image
          doc.setDrawColor(240, 240, 240);
          doc.rect(15, currentY + 5, pageWidth - 30, 70);
          
          doc.addImage(imgData, 'JPEG', 15, currentY + 5, pageWidth - 30, 70, 'period-chart', PDF_IMAGE_COMPRESSION);
          currentY += 85;
        } catch (e) {
          console.error("Error adding chart to PDF", e);
        }
      }

      // Stats Table
      const depPctLabel = periodCostBreakdown.depreciacaoPercent.toLocaleString('pt-BR', {
        maximumFractionDigits: 2,
      });
      autoTable(doc, {
        startY: currentY,
        head: [['Resumo Financeiro (Realizados)', 'Valor']],
        body: [
          ['Ganhos (Realizados)', formatCurrency(periodCostBreakdown.ganhos)],
          ['Custo de rodar (combustível, manutenção e operação)', formatCurrency(periodCostBreakdown.custoDeRodar)],
          ['Resultado operacional (Ganhos - Custo de rodar)', formatCurrency(periodCostBreakdown.resultadoOperacional)],
          ['Custo de ter — Aluguel (Realizado)', formatCurrency(periodCostBreakdown.aluguelRealizado)],
          ['Custo de ter — Parcela do veículo (Realizado)', formatCurrency(periodCostBreakdown.parcelaRealizada)],
          ['Custo de ter — Seguro (Realizado)', formatCurrency(periodCostBreakdown.seguroRealizado)],
          [
            `Depreciação estimada (não sai do saldo) (${depPctLabel}% a.m.)`,
            formatCurrency(periodCostBreakdown.depreciacaoEstimada),
          ],
          ['Custo de ter total (Realizado + Estimativa)', formatCurrency(periodCostBreakdown.custoDeTerTotal)],
          ['Resultado final (Operacional - Custo de ter)', formatCurrency(periodCostBreakdown.resultadoFinal)],
          ['Saldo (Realizado — sem depreciação)', formatCurrency(stats.lucroLiquido)],
          ['Saldo Acumulado (Realizado)', formatCurrency(stats.saldoAcumulado)],
        ],
        theme: 'striped',
        headStyles: { fillColor: [245, 158, 11] },
        columnStyles: {
          1: { halign: 'right', fontStyle: 'bold' }
        }
      });

      currentY = (doc as any).lastAutoTable.finalY + 10;

      if (plannedStats.plannedCount > 0) {
        if (currentY + 35 > pageHeight) {
          doc.addPage();
          currentY = 20;
        }
        autoTable(doc, {
          startY: currentY,
          head: [[`Previstos no período (${plannedStats.plannedCount}) — fora do realizado`, 'Valor']],
          body: [
            ['Receitas previstas', formatCurrency(plannedStats.plannedReceitas)],
            ['Despesas previstas', formatCurrency(plannedStats.plannedDespesas)],
            ['Saldo previsto (só previstos)', formatCurrency(plannedStats.plannedSaldo)],
          ],
          theme: 'grid',
          styles: { fontSize: 8.5, cellPadding: 2.2 },
          headStyles: { fillColor: [217, 119, 6] },
          columnStyles: {
            1: { halign: 'right', fontStyle: 'bold' }
          }
        });
        currentY = (doc as any).lastAutoTable.finalY + 12;
      } else {
        currentY += 5;
      }

      // Category Summary Table
      doc.setFontSize(14);
      doc.setTextColor(55, 65, 81);
      doc.text('Resumo por Categoria', 15, currentY);
      
      const categoryData = stats.porCategoria.map(c => [
        c.nome,
        c.tipo === 'receita' ? 'Receita' : 'Despesa',
        formatCurrency(c.valor)
      ]);

      autoTable(doc, {
        startY: currentY + 5,
        head: [['Categoria', 'Tipo', 'Total']],
        body: categoryData,
        theme: 'grid',
        headStyles: { fillColor: [107, 114, 128] },
        columnStyles: {
          2: { halign: 'right' }
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 1) {
            if (data.cell.text[0] === 'Receita') {
              data.cell.styles.textColor = [5, 149, 104];
            } else {
              data.cell.styles.textColor = [239, 68, 68];
            }
          }
        }
      });

      currentY = (doc as any).lastAutoTable.finalY + 15;

      const exportMetrics = buildFormattedTransactionMetrics(
        filteredLancamentos,
        lancamentos,
        vehicles,
        categorias,
        workShifts,
      );

      // Vehicle Summary Table
      if (stats.porVeiculo.length > 0) {
        if (currentY + 40 > pageHeight) {
          doc.addPage();
          currentY = 20;
        }

        doc.setFontSize(14);
        doc.setTextColor(55, 65, 81);
        doc.text('Resumo por Veículo', 15, currentY);

        const kmByVehicleId = new Map<string, number>();
        exportMetrics.forEach((m) => {
          if (m.vehicle && m.kmRodados !== null) {
            kmByVehicleId.set(m.vehicle.id, (kmByVehicleId.get(m.vehicle.id) ?? 0) + m.kmRodados);
          }
        });

        const vehicleData = stats.porVeiculo.map(v => {
          const matched = vehicles.find(
            (veh) => veh.name === v.nome && (!v.placa || veh.plate === v.placa),
          );
          const typeStr = matched
            ? `${formatVehicleCategoryLabel(matched.vehicle_category)} • ${formatVehicleTypeLabel(matched.type)}`
            : '-';
          const totalKm = matched && kmByVehicleId.has(matched.id)
            ? `${Math.round(kmByVehicleId.get(matched.id)!).toLocaleString('pt-BR')} km`
            : '-';
          const matchedDetail = matched ? periodCostBreakdown.byVehicle[matched.id] : undefined;
          const ownershipPdfLine = buildVehicleOwnershipPdfText(matchedDetail);
          return [
            v.nome + (v.placa ? `\n${v.placa}` : '') + (ownershipPdfLine ? `\n${ownershipPdfLine}` : ''),
            typeStr,
            formatFuelTypeLabel(matched?.fuel_type),
            formatCurrency(v.receitas),
            formatCurrency(v.despesas),
            formatCurrency(v.saldo),
            totalKm,
            formatMinutesLabel(v.totalMinutes),
            v.ganhoPorHora > 0 ? `${formatCurrency(v.ganhoPorHora)}/h` : '-'
          ];
        });

        autoTable(doc, {
          startY: currentY + 5,
          head: [['Veículo', 'Tipo', 'Comb.', 'Receitas', 'Despesas', 'Saldo', 'KM', 'Tempo', 'R$/h']],
          body: vehicleData,
          theme: 'grid',
          styles: { fontSize: 7.5, cellPadding: 2 },
          headStyles: { fillColor: [107, 114, 128] },
          columnStyles: {
            3: { halign: 'right' },
            4: { halign: 'right' },
            5: { halign: 'right', fontStyle: 'bold' },
            6: { halign: 'right' },
            7: { halign: 'right' },
            8: { halign: 'right', fontStyle: 'bold' }
          },
          didParseCell: (data) => {
            if (data.section === 'body' && data.column.index === 5) {
              const rawValue = data.cell.raw as string;
              if (!rawValue.includes('-') && rawValue !== 'R$ 0,00') {
                data.cell.styles.textColor = [5, 149, 104];
              } else if (rawValue.includes('-')) {
                data.cell.styles.textColor = [239, 68, 68];
              }
            }
          }
        });
      }

      // Transactions Table on Landscape page for full readability of all columns
      doc.addPage('a4', 'landscape');
      doc.setFontSize(14);
      doc.setTextColor(55, 65, 81);
      doc.text('Detalhamento de Transações (KM proporcionais em lançamentos múltiplos)', 12, 16);

      const tableData = exportMetrics.map((m) => {
        const l = m.lancamento;
        const v = m.vehicle;
        const isEntryEv = isElectricFuel(l.fuel_type) || isElectricVehicle(v);
        const unitShort = getEnergyLabels(isEntryEv).unitShort;
        const fuelLabel = l.fuel_type
          ? `${formatFuelTypeLabel(l.fuel_type)}${l.fuel_liters != null ? ` (${Number(l.fuel_liters).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${unitShort})` : ''}`
          : l.fuel_liters != null
            ? `${Number(l.fuel_liters).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${unitShort}`
            : '-';
        const vehicleLabel = v ? `${v.name}${v.plate ? ` (${v.plate})` : ''}` : '-';
        const regimeLabel = v
          ? `${formatVehicleCategoryLabel(v.vehicle_category)} / ${formatVehicleTypeLabel(v.type)}`
          : '-';
        const catLabel = `${m.categoria?.nome || (l.tipo === 'pessoal' ? 'Uso Pessoal' : '-')}${m.isMultiple ? ' *' : ''}`;
        return [
          format(parseLocalDate(l.data), 'dd/MM/yyyy'),
          formatTipoLabel(l.tipo).toUpperCase(),
          catLabel,
          vehicleLabel,
          regimeLabel,
          l.observacao || '-',
          m.odometer != null ? m.odometer.toLocaleString('pt-BR') : '-',
          m.kmRodados != null ? `${m.kmRodados.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} km` : '-',
          fuelLabel,
          l.fuel_price_per_liter != null ? formatCurrency(Number(l.fuel_price_per_liter)) : '-',
          l.is_full_tank === true ? 'Sim' : l.is_full_tank === false ? 'Não' : '-',
          formatMinutesLabel(m.workedMinutes),
          formatCurrency(Number(l.valor))
        ];
      });

      const pdfEnergyHeaders =
        fuelSummary.energyScope === 'electric'
          ? ['Energia / kWh', 'R$/kWh', 'Carga']
          : fuelSummary.energyScope === 'mixed'
            ? ['Comb. / Qtd', 'R$/Unid', 'Cheio']
            : ['Comb. / L', 'R$/L', 'Tanque'];

      autoTable(doc, {
        startY: 21,
        margin: { left: 10, right: 10, bottom: 16 },
        head: [['Data', 'Tipo', 'Categoria', 'Veículo', 'Regime', 'Descrição', 'Odôm.', 'KM Rod.', ...pdfEnergyHeaders, 'Tempo', 'Valor']],
        body: tableData,
        theme: 'grid',
        styles: { fontSize: 6.8, cellPadding: 1.8, overflow: 'linebreak' },
        headStyles: { fillColor: [55, 65, 81], fontSize: 6.8 },
        columnStyles: {
          5: { cellWidth: 42 },
          6: { halign: 'right' },
          7: { halign: 'right' },
          9: { halign: 'right' },
          10: { halign: 'center' },
          11: { halign: 'right' },
          12: { halign: 'right', fontStyle: 'bold' }
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 1) {
            if (data.cell.text[0] === 'RECEITA') {
              data.cell.styles.textColor = [5, 149, 104];
            } else if (data.cell.text[0] === 'USO PESSOAL') {
              data.cell.styles.textColor = [59, 130, 246];
            } else {
              data.cell.styles.textColor = [239, 68, 68];
            }
          }
        }
      });

      // Footer with page numbers (aware of mixed portrait/landscape page dimensions)
      const totalPages = doc.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        const curWidth = doc.internal.pageSize.getWidth();
        const curHeight = doc.internal.pageSize.getHeight();
        doc.setFontSize(8);
        doc.setTextColor(150, 150, 150);
        doc.text(
          `Gerado em ${format(new Date(), 'dd/MM/yyyy HH:mm')} - DriveCash  (* item de lançamento múltiplo)`,
          12,
          curHeight - 8
        );
        doc.text(
          `Página ${i} de ${totalPages}`,
          curWidth - 32,
          curHeight - 8
        );
      }

      doc.save(`drivecash-relatorio-${format(new Date(), 'yyyy-MM-dd')}.pdf`);
      setIsExportModalOpen(false);
    } catch (error) {
      console.error("Export error:", error);
      setErrorMsg("Erro ao exportar PDF.");
    } finally {
      setExportLoading(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;

    setImportLoading(true);
    setErrorMsg('');

    try {
      const XLSX = await import('xlsx');
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
      const wsname = wb.SheetNames[0];
      const ws = wb.Sheets[wsname];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

      if (rows.length === 0) {
        setErrorMsg('O arquivo está vazio.');
        return;
      }

      // Check for optional vehicle summary sheet to enrich auto-created vehicles
      const vehicleSheetName = wb.SheetNames.slice(1).find((name) => {
        const normalized = normalizeTextKey(name);
        return normalized.includes('veiculo') || normalized.includes('vehicle');
      });
      const vehicleSheetRows = vehicleSheetName
        ? XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[vehicleSheetName], { defval: '' })
        : undefined;

      const plan = planReportImport(rows, {
        userId: user.id,
        existingCategorias: categorias,
        existingVehicles: vehicles,
        vehicleSheetRows,
        generateId: () => doc(collection(db, 'lancamentos')).id,
        excelSerialToDate: (serial) => {
          const dateObj = XLSX.SSF.parse_date_code(serial);
          if (!dateObj) return null;
          return format(new Date(dateObj.y, dateObj.m - 1, dateObj.d), 'yyyy-MM-dd');
        },
      });

      if (plan.lancamentos.length === 0) {
        setErrorMsg('Nenhum dado válido encontrado para importação.');
        return;
      }

      const nowTs = serverTimestamp();

      // 1. Commit auto-created categories first so Firestore relational rules pass
      for (let i = 0; i < plan.newCategorias.length; i += 400) {
        const chunk = plan.newCategorias.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((cat) => {
          const { id, ...catData } = cat;
          batch.set(doc(db, 'categorias', id), {
            ...catData,
            createdAt: nowTs,
            updatedAt: nowTs,
          });
        });
        try {
          await batch.commit();
        } catch (catErr) {
          handleFirestoreError(catErr, OperationType.WRITE, 'categorias');
        }
      }

      // 2. Commit auto-created vehicles before lancamentos so vehicle ownership checks pass
      for (let i = 0; i < plan.newVehicles.length; i += 400) {
        const chunk = plan.newVehicles.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((veh) => {
          const { id, ...vehData } = veh;
          batch.set(
            doc(db, 'vehicles', id),
            stripUndefined({
              ...vehData,
              createdAt: nowTs,
              updatedAt: nowTs,
            }),
          );
        });
        try {
          await batch.commit();
        } catch (vehErr) {
          handleFirestoreError(vehErr, OperationType.WRITE, 'vehicles');
        }
      }

      // 3. Commit imported transactions with all parsed fields
      for (let i = 0; i < plan.lancamentos.length; i += 400) {
        const chunk = plan.lancamentos.slice(i, i + 400);
        const batch = writeBatch(db);
        let firstImportedId = '';
        chunk.forEach((item, idx) => {
          const ref = doc(collection(db, 'lancamentos'));
          if (i === 0 && idx === 0) firstImportedId = ref.id;
          batch.set(ref, {
            ...sanitizeLancamentoInput(item),
            createdAt: nowTs,
            updatedAt: nowTs,
          });
        });
        if (i === 0 && firstImportedId) {
          await attachReferralProgressToBatch(batch, user.id, firstImportedId);
        }
        try {
          await batch.commit();
        } catch (batchErr) {
          handleFirestoreError(batchErr, OperationType.WRITE, 'lancamentos');
        }
      }

      refetch();
      setIsImportModalOpen(false);

      const summaryParts: string[] = [
        `${plan.lancamentos.length} ${plan.lancamentos.length === 1 ? 'lançamento importado' : 'lançamentos importados'}`,
      ];
      if (plan.newVehicles.length > 0) {
        summaryParts.push(
          `${plan.newVehicles.length} ${plan.newVehicles.length === 1 ? 'veículo cadastrado' : 'veículos cadastrados'}`,
        );
      }
      if (plan.newCategorias.length > 0) {
        summaryParts.push(
          `${plan.newCategorias.length} ${plan.newCategorias.length === 1 ? 'categoria cadastrada' : 'categorias cadastradas'}`,
        );
      }
      const skippedText =
        plan.skippedRows > 0
          ? ` (${plan.skippedRows} ${plan.skippedRows === 1 ? 'linha ignorada' : 'linhas ignoradas'} por falta de dados)`
          : '';
      setImportSuccessMsg(`${summaryParts.join(', ')} com sucesso!${skippedText}`);
      setTimeout(() => setImportSuccessMsg(''), 8000);
    } catch (error: any) {
      setErrorMsg('Erro ao processar arquivo: ' + (error?.message || 'formato inválido.'));
    } finally {
      setImportLoading(false);
      inputEl.value = '';
    }
  };

  const exportToExcel = async (fileFormat: 'xlsx' | 'csv') => {
    setExportLoading(true);
    try {
      const XLSX = await import('xlsx');

      const exportMetrics = buildFormattedTransactionMetrics(
        filteredLancamentos,
        lancamentos,
        vehicles,
        categorias,
        workShifts,
      );

      const data = buildExportTransactionRows(exportMetrics);
      const totalKmPeriodo = exportMetrics.reduce((acc, m) => acc + (m.kmRodados ?? 0), 0);

      const depPctLabelExcel = periodCostBreakdown.depreciacaoPercent.toLocaleString('pt-BR', {
        maximumFractionDigits: 2,
      });
      const summary: { Item: string; Valor: string | number }[] = [
        { Item: 'Ganhos (Realizados)', Valor: periodCostBreakdown.ganhos },
        { Item: 'Custo de rodar (combustível, manutenção e operação)', Valor: periodCostBreakdown.custoDeRodar },
        { Item: 'Resultado operacional (Ganhos - Custo de rodar)', Valor: periodCostBreakdown.resultadoOperacional },
        { Item: 'Custo de ter — Aluguel (Realizado)', Valor: periodCostBreakdown.aluguelRealizado },
        { Item: 'Custo de ter — Parcela do veículo (Realizado)', Valor: periodCostBreakdown.parcelaRealizada },
        { Item: 'Custo de ter — Seguro (Realizado)', Valor: periodCostBreakdown.seguroRealizado },
        { Item: `Depreciação estimada (não sai do saldo) (${depPctLabelExcel}% a.m.)`, Valor: periodCostBreakdown.depreciacaoEstimada },
        { Item: 'Custo de ter total (Realizado + Estimativa)', Valor: periodCostBreakdown.custoDeTerTotal },
        { Item: 'Resultado final (Operacional - Custo de ter)', Valor: periodCostBreakdown.resultadoFinal },
        { Item: 'Total Receitas (Realizado)', Valor: stats.receitas },
        { Item: 'Total Despesas (Realizado)', Valor: stats.despesas },
        { Item: 'Saldo (Realizado — sem depreciação)', Valor: stats.lucroLiquido },
        { Item: 'Saldo Acumulado (Realizado)', Valor: stats.saldoAcumulado },
        { Item: 'KM Rodados (Total no Período)', Valor: Math.round(totalKmPeriodo * 100) / 100 },
        { Item: 'Uso Pessoal (Custo Estimado)', Valor: stats.pessoalTotal },
        { Item: 'Uso Pessoal (KM)', Valor: stats.pessoalKmTotal },
      ];
      if (plannedStats.plannedCount > 0) {
        summary.push(
          { Item: `Previstos — Receitas (${plannedStats.plannedCount} lanç.)`, Valor: plannedStats.plannedReceitas },
          { Item: 'Previstos — Despesas', Valor: plannedStats.plannedDespesas },
          { Item: 'Previstos — Saldo previsto', Valor: plannedStats.plannedSaldo },
        );
      }
      if (exportNotes.trim()) {
        summary.push({ Item: 'Observações do Relatório', Valor: exportNotes.trim() });
      }

      const categorySummary = buildExportCategoryRows(exportMetrics);
      const vehicleSummary = buildExportVehicleRows(
        stats.porVeiculo,
        vehicles,
        exportMetrics,
        periodCostBreakdown.byVehicle,
      );

      const { start: rangeStart, end: rangeEnd } = periodRange;

      const periodShifts = workShifts.filter((s) => {
        const shiftDate = parseLocalDate(s.date);
        const matchesVehicle = selectedVehicleId === 'all' || s.vehicle_id === selectedVehicleId;
        return isWithinInterval(shiftDate, { start: rangeStart, end: rangeEnd }) && matchesVehicle;
      });
      const shiftRows = buildExportShiftRows(periodShifts, vehicles);

      const wb = XLSX.utils.book_new();
      const wsTransactions = XLSX.utils.json_to_sheet(data);
      const wsSummary = XLSX.utils.json_to_sheet(summary);

      XLSX.utils.book_append_sheet(wb, wsTransactions, 'Transações');
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo');

      if (categorySummary.length > 0) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(categorySummary), 'Resumo por Categoria');
      }
      if (vehicleSummary.length > 0) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(vehicleSummary), 'Resumo por Veículo');
      }
      if (shiftRows.length > 0) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shiftRows), 'Turnos');
      }

      if (fileFormat === 'xlsx') {
        XLSX.writeFile(wb, `drivecash-${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
      } else {
        XLSX.writeFile(wb, `drivecash-${format(new Date(), 'yyyy-MM-dd')}.csv`, { bookType: 'csv' });
      }
      setIsExportModalOpen(false);
    } catch (error) {
      console.error("Excel export error:", error);
      setErrorMsg("Erro ao exportar arquivo.");
    } finally {
      setExportLoading(false);
    }
  };

  const handleOpenExportModal = () => {
    if (!userIsPremium) {
      setPremiumFeatureName('Exportação de Relatórios');
      setIsPremiumModalOpen(true);
      return;
    }
    setIsExportModalOpen(true);
  };

  const handleOpenImportModal = () => {
    if (!userIsPremium) {
      setPremiumFeatureName('Importação de Relatórios');
      setIsPremiumModalOpen(true);
      return;
    }
    setIsImportModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <ReportToolbar
        period={periodState}
        periodLabel={periodRange.label}
        selectedVehicleId={selectedVehicleId}
        vehicles={vehicles}
        tabs={visibleTabs}
        activeTab={activeTab}
        userIsPremium={userIsPremium}
        showImport={Boolean(preferences.modulo_importacao)}
        lockNotice={lockNotice}
        onPeriodChange={handlePeriodChange}
        onVehicleChange={setSelectedVehicleId}
        onTabChange={setActiveTab}
        onOpenExport={handleOpenExportModal}
        onOpenImport={handleOpenImportModal}
        onCopyWhatsApp={handleCopyWhatsApp}
        whatsAppCopied={whatsAppCopied}
        onUnlockFeature={(featureName) => {
          setPremiumFeatureName(featureName);
          setIsPremiumModalOpen(true);
        }}
        onBack={onBack}
        onBackToHome={onBackToHome}
      />

      {lancamentosMeta && (lancamentosMeta.loadingRange || lancamentosMeta.rangeError || lancamentosMeta.hitMaxPages || hasUnloadedOlderEntries) && (
        <div
          role="status"
          data-testid="reports-window-status"
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            lancamentosMeta.rangeError
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-900/20 dark:text-red-300'
              : lancamentosMeta.hitMaxPages
                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200'
                : 'border-gray-200 bg-gray-50 text-gray-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300'
          }`}
        >
          <span>
            {lancamentosMeta.loadingRange
              ? 'Carregando lançamentos de períodos anteriores...'
              : lancamentosMeta.rangeError
                ? lancamentosMeta.rangeError
                : lancamentosMeta.hitMaxPages
                  ? 'Aviso: limite técnico de 10.000 lançamentos atingido nesta leitura. Alguns registros antigos podem não aparecer.'
                  : `Exibindo últimos 18 meses (desde ${cutoffMonthLabel}) + histórico de financiamento/seguro/aluguel (${lancamentosMeta.loadedCount.toLocaleString('pt-BR')} de ${lancamentosMeta.totalCountOnServer?.toLocaleString('pt-BR')} carregados). Meses antigos carregam automaticamente ao selecionar o período.`}
          </span>
          {!lancamentosMeta.loadingRange && hasUnloadedOlderEntries && onLoadAllHistory && (
            <button
              type="button"
              onClick={() => void onLoadAllHistory()}
              className="font-semibold text-amber-700 dark:text-amber-400 underline underline-offset-2 shrink-0"
            >
              Carregar histórico completo
            </button>
          )}
        </div>
      )}

      {importSuccessMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
            <span>{importSuccessMsg}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setImportSuccessMsg('')}>OK</Button>
        </div>
      )}

      <Modal
        isOpen={isExportModalOpen}
        onClose={() => {
          setIsExportModalOpen(false);
          setErrorMsg('');
        }}
        title="Exportar Relatório"
      >
        <div className="space-y-6">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 text-red-600 text-sm dark:bg-red-900/20 dark:text-red-400">
              {errorMsg}
            </div>
          )}
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-gray-400" />
              Notas e Observações (opcional)
            </label>
            <textarea
              className="w-full min-h-[100px] p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm focus:ring-2 focus:ring-[#F59E0B] transition-all outline-none"
              placeholder="Adicione observações que aparecerão no topo do relatório..."
              value={exportNotes}
              onChange={(e) => setExportNotes(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Button
              onClick={exportToPDF}
              disabled={exportLoading}
              className="bg-red-600 hover:bg-red-700 text-white flex items-center justify-center gap-2"
            >
              <FileText className="h-4 w-4" />
              PDF
            </Button>
            <Button
              onClick={() => exportToExcel('xlsx')}
              disabled={exportLoading}
              className="bg-green-600 hover:bg-green-700 text-white flex items-center justify-center gap-2"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Excel (XLSX)
            </Button>
            <Button
              onClick={() => exportToExcel('csv')}
              disabled={exportLoading}
              className="bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center gap-2"
            >
              <FileJson className="h-4 w-4" />
              CSV
            </Button>
          </div>

          {exportLoading && (
            <p className="text-center text-xs text-gray-500 animate-pulse">
              Gerando arquivo, por favor aguarde...
            </p>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={isImportModalOpen}
        onClose={() => {
          setIsImportModalOpen(false);
          setErrorMsg('');
        }}
        title="Importar Relatório"
      >
        <div className="space-y-6">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 text-red-600 text-sm dark:bg-red-900/20 dark:text-red-400 flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              {errorMsg}
            </div>
          )}
          
          <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-xl border border-blue-100 dark:border-blue-800/50">
            <h4 className="text-sm font-bold text-blue-800 dark:text-blue-300 mb-2">Instruções de Importação</h4>
            <ul className="text-xs text-blue-700 dark:text-blue-400 space-y-1 list-disc pl-4">
              <li>O arquivo deve ser Excel (.xlsx, .xls) ou CSV.</li>
              <li>Colunas necessárias: <strong>Data, Valor, Tipo</strong> (Receita, Despesa ou Uso Pessoal).</li>
              <li>Colunas opcionais: <strong>Descrição, Categoria, Veículo, Placa, Odômetro/KM, KM Rodados, Combustível, Litros, Valor por Litro, Tanque Cheio e Grupo</strong>.</li>
              <li>Veículos e categorias que ainda não existirem serão <strong>cadastrados automaticamente</strong> com as informações do arquivo.</li>
              <li>A data pode estar em DD/MM/AAAA, AAAA-MM-DD ou formato nativo de data do Excel.</li>
            </ul>
          </div>

          <div className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-2xl bg-gray-50 dark:bg-gray-800/50 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer relative group">
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleImport}
              disabled={importLoading}
              className="absolute inset-0 opacity-0 cursor-pointer z-10"
            />
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="p-4 bg-white dark:bg-gray-800 rounded-full shadow-sm group-hover:scale-110 transition-transform">
                <Upload className="h-8 w-8 text-[#F59E0B]" />
              </div>
              <div>
                <p className="text-sm font-bold text-gray-900 dark:text-gray-100">
                  {importLoading ? 'Processando...' : 'Clique ou arraste seu arquivo'}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Suporta .xlsx, .xls e .csv
                </p>
              </div>
            </div>
          </div>

          {importLoading && (
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500 animate-pulse">
              <div className="h-4 w-4 border-2 border-[#F59E0B] border-t-transparent rounded-full animate-spin"></div>
              Importando dados, por favor aguarde...
            </div>
          )}
        </div>
      </Modal>

      {activeTab === 'overview' && (
        <div role="tabpanel" aria-label="Visão Geral" className="space-y-6">
          {filteredLancamentos.length === 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/60 px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
              <span>Nenhum lançamento encontrado para o período e veículo selecionados.</span>
              {hasCustomFilterActive && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                  className="self-start sm:self-auto whitespace-nowrap shrink-0 border-gray-300 dark:border-gray-700"
                >
                  Limpar filtros
                </Button>
              )}
            </div>
          )}

          <Card
            data-testid="reports-cost-separation"
            className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden"
          >
            <CardHeader className="px-3.5 sm:px-4 py-2.5 border-b border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Resumo do período
                </CardTitle>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Realizados: <strong>Operacional</strong> = Ganhos − Custo de rodar · <strong>Final</strong> desconta o custo de ter o veículo.
                </p>
              </div>
              {periodCostBreakdown.hasPaidOffWithEstimatedValue && (
                <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 px-2.5 py-1">
                  <label
                    htmlFor="report-depreciation-percent"
                    className="text-[11px] font-medium text-gray-600 dark:text-gray-300 whitespace-nowrap"
                  >
                    Deprec. %/mês
                  </label>
                  <input
                    id="report-depreciation-percent"
                    data-testid="report-depreciation-input"
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={depreciationPercentInput}
                    onChange={(e) => setDepreciationPercentInput(e.target.value)}
                    className="w-14 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-1.5 py-0.5 text-xs font-semibold text-right tabular-nums text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-[#F59E0B]"
                    aria-label="Percentual mensal de depreciação estimada"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="report-depreciation-zero"
                    onClick={() => setDepreciationPercentInput('0')}
                    disabled={periodCostBreakdown.depreciacaoPercent === 0}
                    className="h-6 px-2 text-[11px] border-gray-300 dark:border-gray-600"
                  >
                    Zerar
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="p-3 sm:p-4 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/15 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#059568] dark:text-[#10B981]">
                      1. Ganhos
                    </p>
                    <TrendingUp className="h-3.5 w-3.5 text-[#059568] dark:text-[#10B981] shrink-0" />
                  </div>
                  <p
                    data-testid="cost-block-ganhos"
                    className="mt-0.5 text-lg font-bold text-[#059568] dark:text-[#10B981] tabular-nums leading-tight"
                  >
                    {formatCurrency(periodCostBreakdown.ganhos)}
                  </p>
                  <ReportKpiDelta
                    direction={periodDeltas.receitas.direction}
                    formatted={periodDeltas.receitas.formatted}
                    compareLabel={previousRange.shortLabel}
                    previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.receitas)}`}
                  />
                </div>

                <div className="rounded-xl border border-red-100 dark:border-red-900/40 bg-red-50/35 dark:bg-red-950/15 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#EF4444] dark:text-[#F87171]">
                      2. Custo de rodar
                    </p>
                    <TrendingDown className="h-3.5 w-3.5 text-[#EF4444] dark:text-[#F87171] shrink-0" />
                  </div>
                  <p
                    data-testid="cost-block-rodar"
                    className="mt-0.5 text-lg font-bold text-[#EF4444] dark:text-[#F87171] tabular-nums leading-tight"
                  >
                    {formatCurrency(periodCostBreakdown.custoDeRodar)}
                  </p>
                  <p className="mt-0.5 text-[10px] text-gray-500 dark:text-gray-400 truncate">
                    Combustível, manutenção e operação
                  </p>
                </div>

                <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/15 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                      3. Custo de ter
                    </p>
                    <Car className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  </div>
                  <p
                    data-testid="cost-block-ter"
                    className="mt-0.5 text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums leading-tight"
                  >
                    {formatCurrency(periodCostBreakdown.custoDeTerTotal)}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-gray-600 dark:text-gray-300 tabular-nums">
                    <span>Alug.: <strong>{formatCurrency(periodCostBreakdown.aluguelRealizado)}</strong></span>
                    <span>Parc.: <strong>{formatCurrency(periodCostBreakdown.parcelaRealizada)}</strong></span>
                    <span data-testid="cost-block-seguro">Seg.: <strong>{formatCurrency(periodCostBreakdown.seguroRealizado)}</strong></span>
                    <span className="text-amber-800 dark:text-amber-300">
                      Deprec. ({periodCostBreakdown.depreciacaoPercent.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%):{' '}
                      <strong data-testid="cost-block-depreciacao">
                        {formatCurrency(periodCostBreakdown.depreciacaoEstimada)}
                      </strong>
                    </span>
                  </div>
                  <p className="text-[9px] text-gray-500 dark:text-gray-400 leading-tight mt-0.5">
                    Depreciação é estimativa — não sai do saldo.
                  </p>
                </div>
              </div>

              <div
                data-testid="reports-results-strip"
                className="rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200/70 dark:border-gray-700/70 grid grid-cols-2 divide-x divide-gray-200/80 dark:divide-gray-700/80 overflow-hidden"
              >
                <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-gray-700 dark:text-gray-200 truncate">
                      Resultado operacional
                    </p>
                    <p className="hidden sm:block text-[10px] text-gray-500 dark:text-gray-400">
                      Ganhos − Custo de rodar
                    </p>
                  </div>
                  <p
                    data-testid="cost-resultado-operacional"
                    className={`text-base sm:text-lg font-bold tabular-nums shrink-0 ${
                      periodCostBreakdown.resultadoOperacional >= 0
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                    }`}
                  >
                    {formatCurrency(periodCostBreakdown.resultadoOperacional)}
                  </p>
                </div>

                <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-gray-700 dark:text-gray-200 truncate">
                      Resultado final
                    </p>
                    <p className="hidden sm:block text-[10px] text-gray-500 dark:text-gray-400 truncate">
                      Operacional − Custo de ter{periodCostBreakdown.hasDepreciationEstimate ? ' (c/ est.)' : ''}
                    </p>
                  </div>
                  <p
                    data-testid="cost-resultado-final"
                    className={`text-base sm:text-lg font-bold tabular-nums shrink-0 ${
                      periodCostBreakdown.resultadoFinal >= 0
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                    }`}
                  >
                    {formatCurrency(periodCostBreakdown.resultadoFinal)}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div
            data-testid="reports-secondary-kpis"
            className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${
              preferences.modulo_turnos ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-3'
            }`}
          >
            <Card className="border border-gray-200/70 dark:border-gray-800 shadow-none rounded-xl bg-white dark:bg-gray-900">
              <CardContent className="p-3">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate">
                    Total Despesas
                  </span>
                  <TrendingDown className="h-3.5 w-3.5 text-[#EF4444] dark:text-[#F87171] shrink-0" />
                </div>
                <div className="mt-0.5 text-sm sm:text-base font-semibold text-[#EF4444] dark:text-[#F87171] tabular-nums break-words">
                  {formatCurrency(stats.despesas)}
                </div>
                <ReportKpiDelta
                  direction={periodDeltas.despesas.direction}
                  formatted={periodDeltas.despesas.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.despesas)}`}
                  invertPolarity
                />
              </CardContent>
            </Card>

            <Card className="border border-gray-200/70 dark:border-gray-800 shadow-none rounded-xl bg-white dark:bg-gray-900">
              <CardContent className="p-3">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate">
                    Saldo (Realizado)
                  </span>
                  <DollarSign
                    className={`h-3.5 w-3.5 shrink-0 ${
                      stats.lucroLiquido >= 0
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                    }`}
                  />
                </div>
                <div
                  className={`mt-0.5 text-sm sm:text-base font-semibold tabular-nums break-words ${
                    stats.lucroLiquido >= 0
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(stats.lucroLiquido)}
                </div>
                <ReportKpiDelta
                  direction={periodDeltas.saldo.direction}
                  formatted={periodDeltas.saldo.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.lucroLiquido)}`}
                />
              </CardContent>
            </Card>

            <Card className="border border-gray-200/70 dark:border-gray-800 shadow-none rounded-xl bg-white dark:bg-gray-900">
              <CardContent className="p-3">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate">
                    Saldo Acumulado
                  </span>
                  <Wallet
                    className={`h-3.5 w-3.5 shrink-0 ${
                      stats.saldoAcumulado >= 0
                        ? 'text-gray-600 dark:text-gray-300'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                    }`}
                  />
                </div>
                <div
                  className={`mt-0.5 text-sm sm:text-base font-semibold tabular-nums break-words ${
                    stats.saldoAcumulado >= 0
                      ? 'text-gray-900 dark:text-gray-100'
                      : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(stats.saldoAcumulado)}
                </div>
                <p className="mt-1 hidden sm:block text-[10px] leading-tight text-gray-400 dark:text-gray-500 tabular-nums truncate">
                  {hasUnloadedOlderEntries && cutoffMonthLabel
                    ? `Desde ${cutoffMonthLabel} até ${format(periodRange.end, 'dd/MM/yyyy')}`
                    : `Até ${format(periodRange.end, 'dd/MM/yyyy')}`}
                </p>
              </CardContent>
            </Card>

            {preferences.modulo_turnos && (
              <Card className="border border-gray-200/70 dark:border-gray-800 shadow-none rounded-xl bg-white dark:bg-gray-900">
                <CardContent className="p-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate">
                      Tempo Total
                    </span>
                    <Clock className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  </div>
                  <div className="mt-0.5 text-sm sm:text-base font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                    {Math.floor(shiftStats.totalHours)}h {Math.round((shiftStats.totalHours % 1) * 60)}m
                  </div>
                  <ReportKpiDelta
                    direction={periodDeltas.tempo.direction}
                    formatted={periodDeltas.tempo.formatted}
                    compareLabel={previousRange.shortLabel}
                    previousTitle={`${previousRange.label}: ${Math.floor(previousEfficiency.totalHours)}h ${Math.round((previousEfficiency.totalHours % 1) * 60)}m`}
                  />
                </CardContent>
              </Card>
            )}

            {preferences.modulo_turnos && (
              <Card className="border border-gray-200/70 dark:border-gray-800 shadow-none rounded-xl bg-white dark:bg-gray-900">
                <CardContent className="p-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 truncate">
                      Média/Hora
                    </span>
                    <TrendingUp className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  </div>
                  <div className="mt-0.5 text-sm sm:text-base font-semibold text-amber-600 dark:text-amber-400 tabular-nums break-words">
                    {formatCurrency(shiftStats.ganhoPorHora)}
                  </div>
                  <ReportKpiDelta
                    direction={periodDeltas.mediaHora.direction}
                    formatted={periodDeltas.mediaHora.formatted}
                    compareLabel={previousRange.shortLabel}
                    previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.ganhoPorHora)}`}
                  />
                </CardContent>
              </Card>
            )}
          </div>

          {plannedStats.plannedCount > 0 && (
            <Card
              data-testid="reports-planned-summary"
              className="border border-dashed border-amber-300/80 dark:border-amber-700/60 shadow-none rounded-2xl bg-amber-50/50 dark:bg-amber-950/20"
            >
              <CardHeader className="p-4 pb-2 flex flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="text-sm font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    Previstos no período ({plannedStats.plannedCount})
                  </CardTitle>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                    Exibidos à parte — não entram nos totais realizados acima.
                  </p>
                </div>
              </CardHeader>
              <CardContent className="p-4 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl bg-white/80 dark:bg-gray-900/60 px-3 py-2 border border-amber-100 dark:border-amber-900/40">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Receitas previstas</p>
                    <p className="text-sm sm:text-base font-bold text-[#059568] dark:text-[#10B981] tabular-nums">
                      {formatCurrency(plannedStats.plannedReceitas)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-gray-900/60 px-3 py-2 border border-amber-100 dark:border-amber-900/40">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Despesas previstas</p>
                    <p className="text-sm sm:text-base font-bold text-[#EF4444] dark:text-[#F87171] tabular-nums">
                      {formatCurrency(plannedStats.plannedDespesas)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-gray-900/60 px-3 py-2 border border-amber-100 dark:border-amber-900/40">
                    <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Saldo previsto (só previstos)</p>
                    <p
                      className={`text-sm sm:text-base font-bold tabular-nums ${
                        plannedStats.plannedSaldo >= 0
                          ? 'text-[#059568] dark:text-[#10B981]'
                          : 'text-[#EF4444] dark:text-[#F87171]'
                      }`}
                    >
                      {formatCurrency(plannedStats.plannedSaldo)}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                Eficiência e Indicadores por KM
              </h2>
              <span className="hidden sm:inline text-xs text-gray-400 dark:text-gray-500 tabular-nums">
                Comparativo com {previousRange.label}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y divide-gray-100 dark:divide-gray-800 lg:divide-y-0 lg:divide-x">
              <div className="p-4 sm:px-5">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Margem de Lucro</p>
                <p
                  className={`mt-1 text-lg sm:text-xl font-bold tabular-nums ${
                    stats.receitas === 0
                      ? 'text-gray-900 dark:text-gray-100'
                      : currentEfficiency.margemLucro >= 0
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {currentEfficiency.margemLucro.toLocaleString('pt-BR', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                  %
                </p>
                <ReportKpiDelta
                  direction={periodDeltas.margem.direction}
                  formatted={periodDeltas.margem.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${previousEfficiency.margemLucro.toLocaleString('pt-BR', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}%`}
                />
              </div>

              <div className="p-4 sm:px-5 border-l border-gray-100 dark:border-gray-800 sm:border-l">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">KM Rodados</p>
                <p className="mt-1 text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                  {Math.round(currentEfficiency.kmTotal).toLocaleString('pt-BR')} km
                </p>
                {currentEfficiency.kmTotal === 0 && previousEfficiency.kmTotal === 0 ? (
                  <p className="mt-1.5 text-[11px] leading-tight text-gray-400 dark:text-gray-500 truncate">
                    Sem KM registrado
                  </p>
                ) : (
                  <ReportKpiDelta
                    direction={periodDeltas.km.direction}
                    formatted={periodDeltas.km.formatted}
                    compareLabel={previousRange.shortLabel}
                    previousTitle={`${previousRange.label}: ${Math.round(previousEfficiency.kmTotal).toLocaleString('pt-BR')} km`}
                  />
                )}
              </div>

              <div className="p-4 sm:px-5 sm:border-l border-gray-100 dark:border-gray-800">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Ganho / KM</p>
                <p className="mt-1 text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                  {formatCurrency(currentEfficiency.ganhoPorKm)}
                  <span className="text-xs font-medium text-gray-400 dark:text-gray-500">/km</span>
                </p>
                <ReportKpiDelta
                  direction={periodDeltas.ganhoKm.direction}
                  formatted={periodDeltas.ganhoKm.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.ganhoPorKm)}/km`}
                />
              </div>

              <div className="p-4 sm:px-5 border-l border-gray-100 dark:border-gray-800 sm:border-l-0 lg:border-l">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Custo / KM</p>
                <p className="mt-1 text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                  {formatCurrency(currentEfficiency.custoPorKm)}
                  <span className="text-xs font-medium text-gray-400 dark:text-gray-500">/km</span>
                </p>
                <ReportKpiDelta
                  direction={periodDeltas.custoKm.direction}
                  formatted={periodDeltas.custoKm.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.custoPorKm)}/km`}
                  invertPolarity
                />
              </div>

              <div className="p-4 sm:px-5 col-span-2 sm:col-span-1 sm:border-l border-gray-100 dark:border-gray-800">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Lucro / KM</p>
                <p
                  className={`mt-1 text-lg sm:text-xl font-bold tabular-nums ${
                    currentEfficiency.kmTotal === 0
                      ? 'text-gray-900 dark:text-gray-100'
                      : currentEfficiency.lucroPorKm >= 0
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(currentEfficiency.lucroPorKm)}
                  <span className="text-xs font-medium text-gray-400 dark:text-gray-500">/km</span>
                </p>
                <ReportKpiDelta
                  direction={periodDeltas.lucroKm.direction}
                  formatted={periodDeltas.lucroKm.formatted}
                  compareLabel={previousRange.shortLabel}
                  previousTitle={`${previousRange.label}: ${formatCurrency(previousEfficiency.lucroPorKm)}/km`}
                />
              </div>
            </div>
          </Card>

          <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900">
            <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  Comparativo Mensal
                </CardTitle>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Últimos {chartMonthsFilter} {chartMonthsFilter === 1 ? 'mês' : 'meses'}
                </p>
              </div>
              <div className="relative">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Filtrar meses do gráfico"
                  onClick={() => setShowChartFilter(!showChartFilter)}
                  className="h-8 px-2.5 gap-1.5 text-xs border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300"
                >
                  <Filter className="h-3.5 w-3.5" />
                  <span>{chartMonthsFilter}m</span>
                </Button>
                {showChartFilter && (
                  <div className="absolute right-0 mt-2 w-44 bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-200 dark:border-gray-700 z-10 overflow-hidden">
                    <div className="py-1">
                      {[1, 3, 6, 12].map((months) => (
                        <button
                          key={months}
                          type="button"
                          onClick={() => {
                            setChartMonthsFilter(months);
                            setShowChartFilter(false);
                          }}
                          className={`block w-full text-left px-4 py-2 text-sm transition-colors cursor-pointer ${
                            chartMonthsFilter === months
                              ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300 font-medium'
                              : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                          }`}
                        >
                          Últimos {months} {months === 1 ? 'mês' : 'meses'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4 sm:pt-6 px-3 sm:px-6">
              <div className="h-[220px] sm:h-[300px] w-full bg-white dark:bg-gray-900 rounded-lg" ref={chartRef}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    margin={
                      isMobileViewport
                        ? { top: 10, right: 6, left: -12, bottom: 0 }
                        : { top: 16, right: 24, left: 12, bottom: 5 }
                    }
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#6b7280', fontSize: isMobileViewport ? 11 : 12 }}
                      dy={8}
                    />
                    <YAxis
                      width={isMobileViewport ? 56 : 76}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(value) =>
                        isMobileViewport ? formatCompactCurrencyAxisTick(value) : formatCurrency(value)
                      }
                      tick={{ fill: '#6b7280', fontSize: isMobileViewport ? 11 : 12 }}
                      dx={isMobileViewport ? -2 : -8}
                    />
                    <Tooltip
                      formatter={(value: number) => formatCurrency(value)}
                      cursor={{ fill: '#f3f4f6', opacity: 0.4 }}
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid #e5e7eb',
                        boxShadow: '0 8px 20px -4px rgba(0, 0, 0, 0.08)',
                        backgroundColor: '#ffffff',
                        color: '#111827',
                      }}
                      itemStyle={{ color: '#111827' }}
                      labelStyle={{ color: '#111827', fontWeight: 'bold', marginBottom: '6px' }}
                    />
                    <Legend iconType="circle" wrapperStyle={{ paddingTop: isMobileViewport ? '10px' : '16px', fontSize: isMobileViewport ? '12px' : '13px' }} />
                    <Bar dataKey="Receitas" fill="#059568" radius={[6, 6, 0, 0]} maxBarSize={50} />
                    <Bar dataKey="Despesas" fill="#EF4444" radius={[6, 6, 0, 0]} maxBarSize={50} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <ReportAccountantCard
            summary={taxSummary}
            periodLabel={periodRange.label}
            vehicleLabel={selectedVehicleLabel}
            onCopyText={copyTextToClipboard}
          />

          {preferences.modulo_pessoal && (
            <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
              <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4">
                <div className="flex items-center gap-2.5">
                  <Car className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <div>
                    <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                      Uso Pessoal
                    </CardTitle>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                      Quilometragem e custos pessoais · {periodRange.label}
                    </p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-4 sm:pt-5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
                  <div className="p-3.5 sm:p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Total Quilômetros</p>
                    <p className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                      {Math.round(stats.pessoalKmTotal).toLocaleString('pt-BR')} km
                    </p>
                  </div>
                  <div className="p-3.5 sm:p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Custo Total</p>
                    <p className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                      {formatCurrency(stats.pessoalTotal)}
                    </p>
                  </div>
                  <div className="col-span-2 sm:col-span-1 p-3.5 sm:p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Média por KM</p>
                    <p className="text-lg sm:text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {stats.pessoalKmTotal > 0
                        ? formatCurrency(stats.pessoalTotal / stats.pessoalKmTotal)
                        : 'R$ 0,00'}
                      /km
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {activeTab === 'categories' && (
        <ReportCategoriesTab
          filteredLancamentos={filteredLancamentos}
          periodLabel={periodRange.label}
        />
      )}

      {activeTab === 'shifts' && preferences.modulo_turnos && (
        <div role="tabpanel" aria-label="Turnos" className="space-y-6">
          <PremiumLockedOverlay
            user={user}
            onUnlock={() => {
              setPremiumFeatureName('Desempenho de Turnos');
              setIsPremiumModalOpen(true);
            }}
          >
            <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
              <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4">
                <div className="flex items-center gap-2.5">
                  <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <div>
                    <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                      Desempenho de Turnos (Raio-X)
                    </CardTitle>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                      {periodRange.label}
                    </p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-5">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Horas Trabalhadas</p>
                    <p className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                      {Math.floor(shiftStats.totalHours)}h {Math.round((shiftStats.totalHours % 1) * 60)}m
                    </p>
                  </div>
                  <div className="p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Distância Percorrida</p>
                    <p className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                      {Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km
                    </p>
                  </div>
                  <div className="p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Ganho por Hora</p>
                    <p className="text-xl font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {formatCurrency(shiftStats.ganhoPorHora)}/h
                    </p>
                  </div>
                  <div className="p-4 bg-gray-50/80 dark:bg-gray-800/40 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">Lucro por Hora</p>
                    <p
                      className={cn(
                        'text-xl font-bold tabular-nums',
                        shiftStats.lucroPorHora >= 0
                          ? 'text-[#059568] dark:text-[#10B981]'
                          : 'text-[#EF4444] dark:text-[#F87171]',
                      )}
                    >
                      {formatCurrency(shiftStats.lucroPorHora)}/h
                    </p>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1 leading-snug">
                      Receitas dos turnos − despesas nos dias/veículos com turno
                    </p>
                  </div>
                </div>

                {shiftStats.totalGoal > 0 && (
                  <div className="mt-5 p-4 bg-indigo-50/60 dark:bg-indigo-900/15 rounded-xl border border-indigo-100 dark:border-indigo-800/40">
                    <div className="flex justify-between items-center gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <DollarSign className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <p className="text-sm font-semibold text-indigo-950 dark:text-indigo-100">
                          Progresso das Metas do Período
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums">
                        {formatCurrency(shiftStats.receitasTurno)} / {formatCurrency(shiftStats.totalGoal)}
                      </p>
                    </div>
                    <div className="w-full bg-indigo-200/80 dark:bg-indigo-800/60 rounded-full h-2">
                      <div
                        className="bg-indigo-600 h-2 rounded-full transition-all duration-500"
                        style={{ width: `${Math.min(100, (shiftStats.receitasTurno / shiftStats.totalGoal) * 100)}%` }}
                      />
                    </div>
                    <p className="text-xs text-indigo-700/80 dark:text-indigo-300/80 mt-2 tabular-nums">
                      {shiftStats.receitasTurno >= shiftStats.totalGoal
                        ? 'Parabéns! Você atingiu 100% das suas metas neste período.'
                        : `Você atingiu ${((shiftStats.receitasTurno / shiftStats.totalGoal) * 100).toFixed(2)}% das metas acumuladas.`}
                    </p>
                  </div>
                )}

                <div className="mt-4 p-4 bg-blue-50/60 dark:bg-blue-900/15 rounded-xl border border-blue-100 dark:border-blue-800/40 flex items-start gap-3">
                  <AlertCircle className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-blue-900 dark:text-blue-200">
                    <p className="font-semibold mb-0.5 tabular-nums">
                      {shiftStats.isMixedFleet
                        ? 'Estimativa de Custo de Combustível e Energia'
                        : shiftStats.isElectricContext
                          ? 'Estimativa de Custo de Energia'
                          : 'Estimativa de Custo de Combustível'}: {formatCurrency(shiftStats.estimatedFuelCost)}
                    </p>
                    <p className="text-blue-800/80 dark:text-blue-300/80 tabular-nums">
                      {shiftStats.isMixedFleet
                        ? shiftStats.isRealConsumption
                          ? `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos combinando veículos a combustão e elétricos com consumo real (${formatCurrency(shiftStats.fuelCostPerKm)}/km).`
                          : `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos combinando veículos a combustão e elétricos (${formatCurrency(shiftStats.fuelCostPerKm)}/km). Registre 2 ciclos completos (tanque cheio / carga 100%) por veículo para usar o consumo real em toda a frota.`
                        : shiftStats.isElectricContext
                          ? shiftStats.isRealConsumption
                            ? `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos, consumo real de ${shiftStats.effectiveKmL.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} km/kWh (carga completa) e tarifa média de ${formatCurrency(shiftStats.averageFuelPrice)}/kWh (${formatCurrency(shiftStats.fuelCostPerKm)}/km).`
                            : `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos com estimativa padrão de ${DEFAULT_EV_EFFICIENCY_KM_PER_KWH.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km/kWh a ${formatCurrency(shiftStats.averageFuelPrice)}/kWh (${formatCurrency(shiftStats.fuelCostPerKm)}/km). Registre 2 recargas completas (100%) com odômetro para usar o consumo real.`
                          : shiftStats.isRealConsumption
                            ? `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos, consumo real de ${shiftStats.effectiveKmL.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} km/L (tanque cheio) e preço médio de ${formatCurrency(shiftStats.averageFuelPrice)}/L (${formatCurrency(shiftStats.fuelCostPerKm)}/km).`
                            : `Baseado em ${Math.round(shiftStats.totalOdometer).toLocaleString('pt-BR')} km nos turnos com estimativa padrão de 10 km/L a ${formatCurrency(shiftStats.averageFuelPrice)}/L (${formatCurrency(shiftStats.fuelCostPerKm)}/km). Registre 2 abastecimentos de tanque cheio com odômetro para usar o consumo real.`}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </PremiumLockedOverlay>

          <PremiumLockedOverlay
            user={user}
            onUnlock={() => {
              setPremiumFeatureName('Produtividade');
              setIsPremiumModalOpen(true);
            }}
          >
            <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900">
              <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4">
                <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  Produtividade (Horas Trabalhadas)
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-6">
                <div className="h-[300px] w-full bg-white dark:bg-gray-900 rounded-lg">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={productivityChartData} margin={{ top: 16, right: 24, left: 12, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} dy={10} />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(value) => `${value}h`}
                        tick={{ fill: '#6b7280', fontSize: 12 }}
                        dx={-8}
                      />
                      <Tooltip
                        formatter={(value: number) => [`${value} horas`, 'Tempo']}
                        cursor={{ fill: '#f3f4f6', opacity: 0.4 }}
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #e5e7eb',
                          boxShadow: '0 8px 20px -4px rgba(0, 0, 0, 0.08)',
                          backgroundColor: '#ffffff',
                          color: '#111827',
                        }}
                        itemStyle={{ color: '#111827' }}
                        labelStyle={{ color: '#111827', fontWeight: 'bold', marginBottom: '6px' }}
                      />
                      <Legend iconType="circle" wrapperStyle={{ paddingTop: '16px' }} />
                      <Bar dataKey="Horas" fill="#6366f1" radius={[6, 6, 0, 0]} maxBarSize={50} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </PremiumLockedOverlay>

          <PremiumLockedOverlay
            user={user}
            onUnlock={() => {
              setPremiumFeatureName('Desempenho por Faixa Horária');
              setIsPremiumModalOpen(true);
            }}
          >
            <ReportShiftTimeBands
              allocations={shiftStats.allocations}
              periodLabel={periodRange.label}
            />
          </PremiumLockedOverlay>
        </div>
      )}

      {activeTab === 'vehicles' && (
        <div role="tabpanel" aria-label="Veículos e Combustível" className="space-y-6">
          <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
            <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  Resumo por Veículo
                </CardTitle>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                  {vehicleRows.length === 0
                    ? periodRange.label
                    : `${periodRange.label} · ${vehicleRows.length} ${
                        vehicleRows.length === 1 ? 'veículo' : 'veículos'
                      }`}
                </p>
              </div>
              {vehicleRows[0]?.isMostProfitable && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059568] dark:text-[#10B981] tabular-nums">
                  <Award className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Mais rentável: <strong>{vehicleRows[0].nome}</strong> ({formatCurrency(vehicleRows[0].saldo)})
                  </span>
                </div>
              )}
            </CardHeader>
            {vehicleRows.length === 0 ? (
              <CardContent className="pt-5">
                <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
                  Nenhuma movimentação vinculada a veículos neste período.
                </p>
              </CardContent>
            ) : (
              <CardContent className="p-0">
                {/* Mobile Stacked Cards */}
                <div className="sm:hidden divide-y divide-gray-100 dark:divide-gray-800">
                  {vehicleRows.map((v) => {
                    const detail = periodCostBreakdown.byVehicle[v.vehicleId];
                    const metaParts = [
                      v.placa || null,
                      v.realKmPerLiter
                        ? `${v.realKmPerLiter.toLocaleString('pt-BR', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 2,
                          })} ${getEnergyLabels(v.isElectric).efficiencyUnit}`
                        : null,
                    ].filter(Boolean);

                    return (
                      <div
                        key={`mobile-${v.vehicleId}`}
                        data-testid={`vehicle-card-mobile-${v.vehicleId}`}
                        className={`p-4 space-y-3 ${
                          v.isMostProfitable ? 'bg-emerald-50/40 dark:bg-emerald-950/15' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                                {v.nome}
                              </span>
                              {detail && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-[10px] font-semibold text-gray-600 dark:text-gray-300">
                                  {detail.ownershipLabel}
                                </span>
                              )}
                              {v.isMostProfitable && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-900/50 text-[11px] font-semibold text-[#059568] dark:text-[#10B981]">
                                  <Award className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>Mais rentável</span>
                                </span>
                              )}
                            </div>
                            {metaParts.length > 0 && (
                              <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5">
                                {metaParts.join(' · ')}
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-[11px] text-gray-400 dark:text-gray-500">Saldo</p>
                            <p
                              className={`text-sm font-bold tabular-nums ${
                                v.saldo >= 0
                                  ? 'text-[#059568] dark:text-[#10B981]'
                                  : 'text-[#EF4444] dark:text-[#F87171]'
                              }`}
                            >
                              {formatCurrency(v.saldo)}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gray-100 dark:border-gray-800 text-xs tabular-nums">
                          <div>
                            <p className="text-[11px] text-gray-400 dark:text-gray-500">Receitas</p>
                            <p className="font-semibold text-[#059568] dark:text-[#10B981]">
                              {formatCurrency(v.receitas)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-gray-400 dark:text-gray-500">Despesas</p>
                            <p className="font-semibold text-[#EF4444] dark:text-[#F87171]">
                              {formatCurrency(v.despesas)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[11px] text-gray-400 dark:text-gray-500">
                              {v.totalMinutes > 0 ? 'Lucro/Hora' : 'KM Rodados'}
                            </p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">
                              {v.totalMinutes > 0
                                ? `${formatCurrency(v.lucroPorHora)}/h`
                                : v.kmRodados > 0
                                  ? `${Math.round(v.kmRodados).toLocaleString('pt-BR')} km`
                                  : '—'}
                            </p>
                          </div>
                        </div>

                        {detail && (
                          <div
                            data-testid={`vehicle-ownership-mobile-${v.vehicleId}`}
                            className="rounded-xl bg-gray-50/80 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-700/60 px-3 py-2 text-[11px] text-gray-600 dark:text-gray-300 space-y-0.5 tabular-nums"
                          >
                            {detail.ownershipType === 'paid_off' && (
                              detail.estimatedValue > 0 ? (
                                <>
                                  <p>
                                    Patrimônio estimado: <strong className="text-gray-900 dark:text-gray-100">{formatCurrency(detail.estimatedValue)}</strong>
                                  </p>
                                  <p className="text-amber-700 dark:text-amber-400">
                                    Deprec. estimada: <strong>{formatCurrency(detail.depreciationPeriod)}</strong> ({detail.depreciationPercent.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% a.m., não sai do saldo)
                                  </p>
                                </>
                              ) : (
                                <p className="text-gray-500 dark:text-gray-400">Sem valor estimado cadastrado para depreciação.</p>
                              )
                            )}
                            {detail.ownershipType === 'financed' && (
                              <>
                                <p>
                                  Parcelas: <strong className="text-gray-900 dark:text-gray-100">{detail.installmentsPaid}/{detail.installmentsTotal}</strong> (faltam {detail.installmentsRemaining}) · Falta pagar: <strong className="text-gray-900 dark:text-gray-100">{formatCurrency(detail.remainingBalance)}</strong>
                                </p>
                                {detail.nextPlannedInstallmentDate && (
                                  <p className="text-amber-700 dark:text-amber-400">
                                    Próx. parcela prevista: <strong>{formatIsoDateShort(detail.nextPlannedInstallmentDate)}</strong>{detail.nextPlannedInstallmentValue != null ? ` (${formatCurrency(detail.nextPlannedInstallmentValue)})` : ''}
                                  </p>
                                )}
                              </>
                            )}
                            {detail.ownershipType === 'rented' && (
                              <>
                                <p>
                                  Aluguel no período: <strong className="text-gray-900 dark:text-gray-100">{formatCurrency(detail.rentalInPeriod)}</strong>
                                  {detail.contractKmLimit != null && (
                                    <> · Franquia: <strong>{detail.contractKmLimit.toLocaleString('pt-BR')} km</strong></>
                                  )}
                                </p>
                                {detail.nextPlannedRentalDate && (
                                  <p className="text-amber-700 dark:text-amber-400">
                                    Próx. vencimento previsto: <strong>{formatIsoDateShort(detail.nextPlannedRentalDate)}</strong>{detail.nextPlannedRentalValue != null ? ` (${formatCurrency(detail.nextPlannedRentalValue)})` : ''}
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Full Table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
                    <thead className="bg-gray-50/80 dark:bg-gray-800/50 text-[11px] uppercase tracking-wider font-semibold text-gray-500 dark:text-gray-400">
                      <tr>
                        <th className="px-5 py-3.5">Veículo</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Receitas</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Despesas</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Saldo</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Margem</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">KM Rodados</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">R$/KM</th>
                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Tempo</th>
                        <th className="px-5 py-3.5 text-right whitespace-nowrap">Lucro/Hora</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {vehicleRows.map((v) => {
                        const detail = periodCostBreakdown.byVehicle[v.vehicleId];
                        return (
                        <tr
                          key={v.vehicleId}
                          data-testid={`vehicle-row-desktop-${v.vehicleId}`}
                          className={`transition-colors ${
                            v.isMostProfitable
                              ? 'bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30'
                              : 'hover:bg-gray-50/80 dark:hover:bg-gray-800/30'
                          }`}
                        >
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-gray-900 dark:text-gray-100 whitespace-nowrap">
                                {v.nome}
                              </span>
                              {detail && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-[10px] font-semibold text-gray-600 dark:text-gray-300 whitespace-nowrap">
                                  {detail.ownershipLabel}
                                </span>
                              )}
                              {v.isMostProfitable && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-900/50 text-[11px] font-semibold text-[#059568] dark:text-[#10B981] whitespace-nowrap">
                                  <Award className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>Mais rentável</span>
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 whitespace-nowrap">
                              {[
                                v.placa || null,
                                v.realKmPerLiter
                                  ? `${v.realKmPerLiter.toLocaleString('pt-BR', {
                                      minimumFractionDigits: 1,
                                      maximumFractionDigits: 2,
                                    })} ${getEnergyLabels(v.isElectric).efficiencyUnit}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </div>
                            {detail && (
                              <div
                                data-testid={`vehicle-ownership-desktop-${v.vehicleId}`}
                                className="mt-1 text-[11px] text-gray-600 dark:text-gray-300 tabular-nums max-w-xs leading-snug"
                              >
                                {detail.ownershipType === 'paid_off' && (
                                  detail.estimatedValue > 0 ? (
                                    <span>
                                      Patrimônio: {formatCurrency(detail.estimatedValue)} ·{' '}
                                      <span className="text-amber-700 dark:text-amber-400">
                                        Deprec. est.: {formatCurrency(detail.depreciationPeriod)} ({detail.depreciationPercent.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% a.m.)
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="text-gray-400 dark:text-gray-500">Sem valor estimado para depreciação</span>
                                  )
                                )}
                                {detail.ownershipType === 'financed' && (
                                  <span>
                                    {detail.installmentsPaid}/{detail.installmentsTotal} pagas (faltam {detail.installmentsRemaining}) · Falta: {formatCurrency(detail.remainingBalance)}
                                    {detail.nextPlannedInstallmentDate && (
                                      <span className="block text-amber-700 dark:text-amber-400">
                                        Próx. parcela: {formatIsoDateShort(detail.nextPlannedInstallmentDate)}
                                        {detail.nextPlannedInstallmentValue != null ? ` (${formatCurrency(detail.nextPlannedInstallmentValue)})` : ''}
                                      </span>
                                    )}
                                  </span>
                                )}
                                {detail.ownershipType === 'rented' && (
                                  <span>
                                    Aluguel: {formatCurrency(detail.rentalInPeriod)}
                                    {detail.contractKmLimit != null ? ` · Franquia: ${detail.contractKmLimit.toLocaleString('pt-BR')} km` : ''}
                                    {detail.nextPlannedRentalDate && (
                                      <span className="block text-amber-700 dark:text-amber-400">
                                        Próx. venc.: {formatIsoDateShort(detail.nextPlannedRentalDate)}
                                        {detail.nextPlannedRentalValue != null ? ` (${formatCurrency(detail.nextPlannedRentalValue)})` : ''}
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-4 text-right text-[#059568] dark:text-[#10B981] font-medium tabular-nums whitespace-nowrap">
                            {formatCurrency(v.receitas)}
                          </td>
                          <td className="px-4 py-4 text-right text-[#EF4444] dark:text-[#F87171] font-medium tabular-nums whitespace-nowrap">
                            {formatCurrency(v.despesas)}
                          </td>
                          <td
                            className={`px-4 py-4 text-right font-semibold tabular-nums whitespace-nowrap ${
                              v.saldo >= 0
                                ? 'text-[#059568] dark:text-[#10B981]'
                                : 'text-[#EF4444] dark:text-[#F87171]'
                            }`}
                          >
                            {formatCurrency(v.saldo)}
                          </td>
                          <td
                            className={`px-4 py-4 text-right font-medium tabular-nums whitespace-nowrap ${
                              v.receitas === 0
                                ? 'text-gray-400 dark:text-gray-500'
                                : v.margemLucro >= 0
                                  ? 'text-gray-800 dark:text-gray-200'
                                  : 'text-[#EF4444] dark:text-[#F87171]'
                            }`}
                          >
                            {v.receitas > 0
                              ? `${v.margemLucro.toLocaleString('pt-BR', {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 1,
                                })}%`
                              : '—'}
                          </td>
                          <td className="px-4 py-4 text-right text-gray-700 dark:text-gray-300 tabular-nums whitespace-nowrap">
                            {v.kmRodados > 0
                              ? `${Math.round(v.kmRodados).toLocaleString('pt-BR')} km`
                              : '—'}
                          </td>
                          <td className="px-4 py-4 text-right text-gray-900 dark:text-gray-100 font-medium tabular-nums whitespace-nowrap">
                            {v.kmRodados > 0 ? `${formatCurrency(v.ganhoPorKm)}/km` : '—'}
                          </td>
                          <td className="px-4 py-4 text-right text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">
                            {v.totalMinutes > 0
                              ? `${Math.floor(v.totalMinutes / 60)}h ${Math.round(v.totalMinutes % 60)}m`
                              : '—'}
                          </td>
                          <td
                            className={`px-5 py-4 text-right font-semibold tabular-nums whitespace-nowrap ${
                              v.totalMinutes <= 0
                                ? 'text-gray-400 dark:text-gray-500 font-normal'
                                : v.lucroPorHora >= 0
                                  ? 'text-indigo-600 dark:text-indigo-400'
                                  : 'text-[#EF4444] dark:text-[#F87171]'
                            }`}
                          >
                            {v.totalMinutes > 0 ? `${formatCurrency(v.lucroPorHora)}/h` : '—'}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            )}
          </Card>

          {preferences.modulo_abastecimento_detalhado && (
            <PremiumLockedOverlay
              user={user}
              onUnlock={() => {
                setPremiumFeatureName('Resumo por Combustível');
                setIsPremiumModalOpen(true);
              }}
            >
              <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
                <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                      {fuelSummary.energyScope === 'electric'
                        ? 'Resumo de Recargas e Energia'
                        : fuelSummary.energyScope === 'mixed'
                          ? 'Resumo por Combustível e Energia'
                          : 'Resumo por Combustível'}
                    </CardTitle>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                      {fuelSummary.energyScope === 'electric'
                        ? `Tarifa média paga, consumo real (carga 100%) e custo por KM · ${periodRange.label}`
                        : `Preço médio pago, consumo real (tanque cheio / carga 100%) e custo por KM · ${periodRange.label}`}
                    </p>
                  </div>
                  {fuelSummary.cards.length > 0 && (
                    <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                      Total:{' '}
                      <strong className="text-gray-900 dark:text-gray-100">
                        {formatCurrency(fuelSummary.totalValor)}
                      </strong>{' '}
                      {fuelSummary.energyScope === 'mixed' ? (
                        <>
                          ·{' '}
                          {fuelSummary.totalCombustionLiters.toLocaleString('pt-BR', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 2,
                          })}{' '}
                          L +{' '}
                          {fuelSummary.totalElectricKwh.toLocaleString('pt-BR', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 2,
                          })}{' '}
                          kWh
                        </>
                      ) : (
                        <>
                          ·{' '}
                          {fuelSummary.totalLitros.toLocaleString('pt-BR', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 2,
                          })}{' '}
                          {fuelSummary.energyScope === 'electric' ? 'kWh' : 'L'}
                        </>
                      )}
                    </div>
                  )}
                </CardHeader>
                <CardContent className="pt-5 space-y-5">
                  {fuelSummary.cards.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
                      Nenhum abastecimento ou recarga detalhada registrada neste período.
                    </p>
                  ) : (
                    <>
                      {fuelSummary.energyScope === 'mixed' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30">
                          <div className="p-3.5 sm:px-4">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                              Combustível (L) · Preço médio
                            </p>
                            <p className="mt-1 text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                              {fuelSummary.totalCombustionLiters > 0
                                ? formatCurrency(fuelSummary.totalCombustionValor / fuelSummary.totalCombustionLiters)
                                : formatCurrency(0)}
                              <span className="text-xs font-medium text-gray-400">/L</span>
                            </p>
                          </div>
                          <div className="p-3.5 sm:px-4">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                              Energia Elétrica (kWh) · Tarifa média
                            </p>
                            <p className="mt-1 text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                              {fuelSummary.totalElectricKwh > 0
                                ? formatCurrency(fuelSummary.totalElectricValor / fuelSummary.totalElectricKwh)
                                : formatCurrency(0)}
                              <span className="text-xs font-medium text-gray-400">/kWh</span>
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/30">
                          <div className="p-3.5 sm:px-4">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                              {fuelSummary.energyScope === 'electric' ? 'Tarifa média / kWh' : 'Preço médio / L'}
                            </p>
                            <p className="mt-1 text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                              {formatCurrency(fuelSummary.overallAvgPricePerLiter)}
                              <span className="text-xs font-medium text-gray-400">
                                /{fuelSummary.energyScope === 'electric' ? 'kWh' : 'L'}
                              </span>
                            </p>
                          </div>
                          <div className="p-3.5 sm:px-4">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                              {fuelSummary.energyScope === 'electric'
                                ? 'Consumo real (carga 100%)'
                                : 'Consumo real (tanque cheio)'}
                            </p>
                            <p className="mt-1 text-base font-bold text-[#059568] dark:text-[#10B981] tabular-nums">
                              {fuelSummary.overallRealKmPerLiter
                                ? `${fuelSummary.overallRealKmPerLiter.toLocaleString('pt-BR', {
                                    minimumFractionDigits: 1,
                                    maximumFractionDigits: 2,
                                  })} ${fuelSummary.energyScope === 'electric' ? 'km/kWh' : 'km/L'}`
                                : fuelSummary.energyScope === 'electric'
                                  ? 'Requer 2 cargas 100%'
                                  : 'Requer 2 tanques cheios'}
                            </p>
                            {fuelSummary.overallConsumptionSource === 'history' && (
                              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                                {fuelSummary.energyScope === 'electric'
                                  ? 'Baseado no histórico recente de carga 100%'
                                  : 'Baseado no histórico recente de tanque cheio'}
                              </p>
                            )}
                          </div>
                          <div className="p-3.5 sm:px-4">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                              {fuelSummary.energyScope === 'electric' ? 'Custo energia / KM' : 'Custo combustível / KM'}
                            </p>
                            <p className="mt-1 text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                              {fuelSummary.overallFuelCostPerKm
                                ? `${formatCurrency(fuelSummary.overallFuelCostPerKm)}/km`
                                : '—'}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {fuelSummary.cards.map((comb) => (
                          <div
                            key={comb.tipo}
                            className="p-4 rounded-xl bg-gray-50/80 dark:bg-gray-800/40 border border-gray-200/70 dark:border-gray-800 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                                  {comb.label}
                                </div>
                                <div className="text-xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                                  {formatCurrency(comb.valor)}
                                </div>
                              </div>
                              <div className="text-right text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                                <p className="font-semibold text-gray-700 dark:text-gray-300">
                                  {comb.litros.toLocaleString('pt-BR', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}{' '}
                                  {comb.unitShort}
                                </p>
                                <p>
                                  {comb.refuelCount}{' '}
                                  {comb.isElectric
                                    ? (comb.refuelCount === 1 ? 'recarga' : 'recargas')
                                    : 'abastec.'}
                                </p>
                              </div>
                            </div>

                            <div className="pt-2.5 border-t border-gray-200/70 dark:border-gray-700/70 space-y-1.5 text-xs tabular-nums">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-gray-500 dark:text-gray-400">
                                  {comb.isElectric ? 'Tarifa média / kWh' : 'Preço médio / L'}
                                </span>
                                <span className="font-semibold text-gray-900 dark:text-gray-100">
                                  {formatCurrency(comb.precoMedioPorLitro)}/{comb.unitShort}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-gray-500 dark:text-gray-400">
                                  Consumo real
                                  {comb.consumptionSource === 'history' ? ' (hist.)' : ''}
                                </span>
                                <span
                                  className={`font-semibold ${
                                    comb.realKmPerLiter
                                      ? 'text-[#059568] dark:text-[#10B981]'
                                      : 'text-gray-400 dark:text-gray-500 font-normal'
                                  }`}
                                >
                                  {comb.realKmPerLiter
                                    ? `${comb.realKmPerLiter.toLocaleString('pt-BR', {
                                        minimumFractionDigits: 1,
                                        maximumFractionDigits: 2,
                                      })} ${comb.efficiencyUnit}`
                                    : comb.isElectric ? 'Requer 2 cargas 100%' : 'Requer 2 tanques cheios'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-gray-500 dark:text-gray-400">Custo / KM</span>
                                <span className="font-semibold text-gray-900 dark:text-gray-100">
                                  {comb.custoPorKm ? `${formatCurrency(comb.custoPorKm)}/km` : '—'}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </PremiumLockedOverlay>
          )}
        </div>
      )}

      {activeTab === 'calendar' && (
        <div role="tabpanel" aria-label="Calendário" className="space-y-6">
          <ReportWeekdayChart
            filteredLancamentos={filteredLancamentos}
            periodLabel={periodRange.label}
          />
          <PremiumLockedOverlay
            user={user}
            onUnlock={() => {
              setPremiumFeatureName('Mapa de Calor');
              setIsPremiumModalOpen(true);
            }}
          >
            <Card className="border border-gray-200/80 dark:border-gray-800 shadow-none rounded-2xl bg-white dark:bg-gray-900 overflow-hidden">
              <CardHeader className="border-b border-gray-100 dark:border-gray-800 pb-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <CardTitle className="text-base font-semibold text-gray-900 dark:text-gray-100">
                      Mapa de Calor: Lucro Diário
                    </CardTitle>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      Clique em um dia com movimentação para ver o resumo
                    </p>
                  </div>

                  <div className="flex items-center justify-between bg-gray-50 dark:bg-gray-800/60 rounded-xl px-1.5 py-1 border border-gray-200 dark:border-gray-700 min-w-[220px]">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Mês anterior"
                      className="h-8 w-8 rounded-lg hover:bg-white dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
                      onClick={prevHeatmapMonth}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-sm font-semibold text-gray-800 dark:text-gray-100 capitalize tabular-nums">
                      {heatmapData.monthLabel}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Próximo mês"
                      className="h-8 w-8 rounded-lg hover:bg-white dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300"
                      onClick={nextHeatmapMonth}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-6 overflow-x-auto md:overflow-x-visible">
                <div className="w-full">
                  <div className="grid grid-cols-[50px_repeat(7,1fr)] md:grid-cols-[80px_repeat(7,1fr)] gap-1 md:gap-2 mb-3">
                    <div className="text-[10px] font-semibold text-gray-400 flex items-center justify-center uppercase">
                      SEM
                    </div>
                    {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((d) => (
                      <div
                        key={d}
                        className="text-[10px] font-semibold text-gray-400 text-center uppercase tracking-wider"
                      >
                        {d}
                      </div>
                    ))}
                  </div>

                  {heatmapData.weeks.map((week, wIndex) => (
                    <div
                      key={wIndex}
                      className="grid grid-cols-[50px_repeat(7,1fr)] md:grid-cols-[80px_repeat(7,1fr)] gap-1 md:gap-2 mb-1 md:mb-2"
                    >
                      <div className="text-[10px] md:text-[11px] font-semibold text-gray-500 dark:text-gray-400 flex items-center pr-1 md:pr-3 justify-end bg-gray-50 dark:bg-gray-800/50 rounded-l-lg">
                        {week.name}
                      </div>

                      {week.days.map((day, dIndex) => {
                        const value = day.profit;
                        const hasTransactions = day.revenue > 0 || day.expenses > 0;
                        const isCurrentMonth = day.isCurrentMonth;

                        let bgColor = 'bg-gray-100 dark:bg-gray-800/40';
                        if (!isCurrentMonth) {
                          bgColor = 'bg-transparent opacity-20';
                        } else if (!hasTransactions) {
                          bgColor = 'bg-gray-100 dark:bg-gray-800/40';
                        } else if (value < 0) {
                          bgColor = 'bg-red-500 text-white';
                        } else if (value > 0) {
                          bgColor = 'bg-emerald-500 text-white';
                        } else {
                          bgColor = 'bg-blue-500 text-white';
                        }

                        return (
                          <div
                            key={dIndex}
                            onClick={() => {
                              if (hasTransactions && isCurrentMonth) {
                                setSelectedHeatmapDay({
                                  date: day.date,
                                  profit: day.profit,
                                  revenue: day.revenue,
                                  expenses: day.expenses,
                                });
                              }
                            }}
                            className={cn(
                              'h-10 rounded-lg transition-all relative flex flex-col items-center justify-center border border-transparent md:hidden',
                              isCurrentMonth ? 'cursor-pointer hover:scale-105 hover:z-10' : 'pointer-events-none',
                              bgColor,
                              !isCurrentMonth && 'opacity-0'
                            )}
                          >
                            <span className="text-[10px] font-bold tabular-nums">{format(day.date, 'dd')}</span>
                          </div>
                        );
                      })}

                      {week.days.map((day, dIndex) => {
                        const value = day.profit;
                        const isCurrentMonth = day.isCurrentMonth;

                        let bgColor = 'bg-gray-100 dark:bg-gray-800/40';
                        if (!isCurrentMonth) {
                          bgColor = 'bg-transparent opacity-20';
                        } else if (value > 0 && value < 100) {
                          bgColor = 'bg-emerald-100 dark:bg-emerald-900/20';
                        } else if (value >= 100 && value < 250) {
                          bgColor = 'bg-emerald-300 dark:bg-emerald-700/40';
                        } else if (value >= 250 && value < 500) {
                          bgColor = 'bg-emerald-500 dark:bg-emerald-500/60';
                        } else if (value >= 500) {
                          bgColor = 'bg-emerald-700 dark:bg-emerald-400/80';
                        } else if (value < 0) {
                          bgColor = 'bg-red-100 dark:bg-red-900/20';
                        }

                        return (
                          <div
                            key={`desktop-${dIndex}`}
                            onClick={() => {
                              if (isCurrentMonth && (day.revenue > 0 || day.expenses > 0)) {
                                setSelectedHeatmapDay({
                                  date: day.date,
                                  profit: day.profit,
                                  revenue: day.revenue,
                                  expenses: day.expenses,
                                });
                              }
                            }}
                            className={cn(
                              'hidden md:flex h-12 rounded-lg transition-all hover:scale-105 hover:z-10 cursor-pointer flex-col items-center justify-center relative border border-transparent',
                              isCurrentMonth ? 'hover:border-emerald-400/50' : '',
                              bgColor
                            )}
                            title={`${format(day.date, 'dd/MM/yyyy')}: ${formatCurrency(value)}`}
                          >
                            <span
                              className={`text-[9px] absolute top-1 right-1 font-medium tabular-nums ${
                                isCurrentMonth ? 'text-gray-400' : 'text-gray-300'
                              }`}
                            >
                              {format(day.date, 'dd')}
                            </span>
                            {isCurrentMonth && value !== 0 && (
                              <span className="text-sm font-black text-white tabular-nums [text-shadow:_1px_1px_0_#000,_-1px_-1px_0_#000,_1px_-1px_0_#000,_-1px_1px_0_#000]">
                                {value > 0 ? '+' : ''}
                                {Math.round(value)}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}

                  <div className="mt-6 grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-center gap-2 md:gap-6 p-3.5 bg-gray-50/80 dark:bg-gray-800/30 rounded-xl border border-gray-200/60 dark:border-gray-800">
                    <div className="flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-red-500 md:bg-red-100 dark:md:bg-red-900/20 rounded border border-red-200 dark:border-red-800/30" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Prejuízo</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-gray-100 dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">R$ 0 / Sem Uso</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-emerald-500 md:bg-emerald-100 dark:md:bg-emerald-900/20 rounded border border-emerald-200 dark:border-emerald-800/30" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Lucro</span>
                    </div>
                    <div className="hidden md:flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-emerald-300 dark:bg-emerald-700/40 rounded" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 tabular-nums">R$ 100-250</span>
                    </div>
                    <div className="hidden md:flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-emerald-500 dark:bg-emerald-500/60 rounded" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 tabular-nums">R$ 250-500</span>
                    </div>
                    <div className="hidden md:flex items-center gap-2">
                      <div className="h-3.5 w-3.5 bg-emerald-700 dark:bg-emerald-400/80 rounded" />
                      <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 tabular-nums">&gt; R$ 500</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </PremiumLockedOverlay>
        </div>
      )}

      {/* Mobile-only Import/Export actions placed at the end of Relatórios */}
      <div
        data-testid="mobile-report-actions"
        className="md:hidden pt-3 border-t border-gray-200/80 dark:border-gray-800 flex items-center gap-2.5"
      >
        {Boolean(preferences.modulo_importacao) && (
          <Button
            type="button"
            variant="outline"
            onClick={handleOpenImportModal}
            className="h-11 flex-1 px-3 text-sm font-medium border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 whitespace-nowrap gap-2 justify-center"
          >
            {!userIsPremium && <Lock className="h-3.5 w-3.5 text-amber-500" />}
            <Upload className="h-4 w-4" />
            <span>Importar</span>
          </Button>
        )}
        <Button
          type="button"
          onClick={handleOpenExportModal}
          className="h-11 flex-1 px-4 text-sm font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-white whitespace-nowrap gap-2 justify-center"
        >
          {!userIsPremium && <Lock className="h-3.5 w-3.5" />}
          <Download className="h-4 w-4" />
          <span>Exportar</span>
        </Button>
      </div>

      <Modal
        isOpen={Boolean(selectedDayDetail)}
        onClose={() => setSelectedHeatmapDay(null)}
        title="Detalhes do Dia"
      >
        {selectedDayDetail && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-3.5 bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200/70 dark:border-gray-800">
              <Calendar className="h-4 w-4 text-gray-500 dark:text-gray-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">Data selecionada</p>
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 capitalize truncate">
                  {format(selectedDayDetail.date, "EEEE, dd 'de' MMMM 'de' yyyy", { locale: ptBR })}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-gray-200/80 dark:divide-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900">
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Receitas</p>
                <p className="mt-0.5 text-sm sm:text-base font-bold text-[#059568] dark:text-[#10B981] tabular-nums">
                  {formatCurrency(selectedDayDetail.revenue)}
                </p>
              </div>
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Despesas</p>
                <p className="mt-0.5 text-sm sm:text-base font-bold text-[#EF4444] dark:text-[#F87171] tabular-nums">
                  {formatCurrency(selectedDayDetail.expenses)}
                </p>
              </div>
              <div className="p-3">
                <p className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Lucro</p>
                <p
                  className={`mt-0.5 text-sm sm:text-base font-bold tabular-nums ${
                    selectedDayDetail.profit >= 0
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(selectedDayDetail.profit)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 flex items-center gap-2.5">
                <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">Horas trabalhadas</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                    {selectedDayDetail.totalMinutes > 0
                      ? formatMinutesLabel(selectedDayDetail.totalMinutes)
                      : '—'}
                  </p>
                  {selectedDayDetail.shiftsCount > 0 && (
                    <p className="text-[10px] text-gray-400 dark:text-gray-500 tabular-nums">
                      {selectedDayDetail.shiftsCount}{' '}
                      {selectedDayDetail.shiftsCount === 1 ? 'turno' : 'turnos'}
                    </p>
                  )}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-gray-200/70 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 flex items-center gap-2.5">
                <Car className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">Quilometragem</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                    {selectedDayDetail.kmTotal > 0
                      ? `${Math.round(selectedDayDetail.kmTotal).toLocaleString('pt-BR')} km`
                      : '—'}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Lançamentos do dia
                </h4>
                <span className="text-[11px] text-gray-400 dark:text-gray-500 tabular-nums">
                  {selectedDayDetail.entries.length}{' '}
                  {selectedDayDetail.entries.length === 1 ? 'registro' : 'registros'}
                </span>
              </div>

              {selectedDayDetail.entries.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400 text-center py-5 rounded-xl border border-dashed border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/30">
                  Nenhum lançamento nesta data.
                </p>
              ) : (
                <div className="max-h-[260px] overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-800">
                  {selectedDayDetail.entries.map((entry) => {
                    const title =
                      entry.categorias?.nome?.trim() || formatTipoLabel(entry.tipo);
                    const metaParts: string[] = [];
                    if (entry.observacao?.trim()) {
                      metaParts.push(entry.observacao.trim());
                    }
                    if (entry.vehicles?.name) {
                      metaParts.push(entry.vehicles.name);
                    }
                    if (entry.fuel_liters && entry.fuel_liters > 0) {
                      const isEntryEv = isElectricFuel(entry.fuel_type) || isElectricVehicle(entry.vehicles);
                      const unitShort = getEnergyLabels(isEntryEv).unitShort;
                      const fuelSuffix = entry.fuel_type
                        ? ` ${formatFuelTypeLabel(entry.fuel_type)}`
                        : '';
                      metaParts.push(
                        `${Number(entry.fuel_liters).toLocaleString('pt-BR', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} ${unitShort}${fuelSuffix}`,
                      );
                    }
                    if (entry.km_rodados && entry.km_rodados > 0) {
                      metaParts.push(`${Math.round(Number(entry.km_rodados)).toLocaleString('pt-BR')} km`);
                    }
                    if (entry.tipo === 'pessoal') {
                      metaParts.unshift('Uso pessoal');
                    }

                    const valueColor =
                      entry.tipo === 'receita'
                        ? 'text-[#059568] dark:text-[#10B981]'
                        : entry.tipo === 'despesa'
                          ? 'text-[#EF4444] dark:text-[#F87171]'
                          : 'text-indigo-600 dark:text-indigo-400';

                    return (
                      <div
                        key={entry.id}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                            {title}
                          </p>
                          {metaParts.length > 0 && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate tabular-nums">
                              {metaParts.join(' · ')}
                            </p>
                          )}
                        </div>
                        <span className={`font-semibold tabular-nums shrink-0 ${valueColor}`}>
                          {entry.tipo === 'receita' ? '+' : entry.tipo === 'despesa' ? '-' : ''}
                          {formatCurrency(Number(entry.valor) || 0)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <Button type="button" onClick={() => setSelectedHeatmapDay(null)} className="w-full">
              Fechar
            </Button>
          </div>
        )}
      </Modal>

      {/* Hidden Chart for PDF Export */}
      <div 
        id="report-chart-container"
        style={{ position: 'absolute', top: '-9999px', left: '-9999px', width: '800px', height: '400px' }}
        ref={reportChartRef}
      >
        <div className="bg-white p-8 w-full h-full">
          <h3 className="text-lg font-bold mb-4 text-gray-800">Comparativo do Período</h3>
          <ResponsiveContainer width="100%" height="80%">
            <BarChart data={reportChartData} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
              <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} dy={10} />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) => formatCurrency(value)}
                tick={{ fill: '#6b7280', fontSize: 12 }}
                dx={-10}
              />
              <Legend iconType="circle" wrapperStyle={{ paddingTop: '20px' }} />
              <Bar dataKey="Receitas" fill="#059568" radius={[6, 6, 0, 0]} maxBarSize={50} isAnimationActive={false} />
              <Bar dataKey="Despesas" fill="#EF4444" radius={[6, 6, 0, 0]} maxBarSize={50} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      
      <PremiumModal
        isOpen={isPremiumModalOpen}
        onClose={() => setIsPremiumModalOpen(false)}
        featureName={premiumFeatureName}
        user={user}
      />
    </div>
  );
}
