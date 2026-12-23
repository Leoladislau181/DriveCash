import React, { useMemo, useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatCurrency, formatCurrencyInput, parseCurrency, parseLocalDate, isPremium, getEffectivePremiumUntil, getMostUsedVehicleId, cn } from '@/lib/utils';
import { Lancamento, Categoria, Vehicle, Manutencao, User, FuelType, CalculatorGoal, WorkShift, TipoLancamento, VehicleInsurance } from '@/types';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { startOfMonth, endOfMonth, isWithinInterval, format, subMonths, startOfDay, isSameDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { useFuelAutoFill } from '@/hooks/useFuelAutoFill';

import { ArrowUpCircle, ArrowDownCircle, DollarSign, Wallet, Filter, Zap, Fuel, AlertTriangle, CheckCircle, Camera, Clock, Briefcase, StopCircle, ChevronRight, ChevronDown, ChevronUp, X, Car, Tag, Target, TrendingUp, MessageCircle, Bell, Wrench, HelpCircle, Shield } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { CustomSelect } from '@/components/ui/custom-select';
import { addDoc, collection, doc, getDocs, limit, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { attachReferralProgressToBatch, docToCalculatorGoal, sanitizeLancamentoInput, truncateString } from '@/lib/firestoreHelpers';
import {
  enqueueOfflineItem,
  generateOfflineDocId,
  isNetworkOnline,
  isOfflineNetworkError,
} from '@/lib/offlineStore';
import { PremiumModal } from '@/components/premium-modal';
import { OnboardingGuide } from '@/components/onboarding-guide';
import { ShiftTimerCard } from '@/components/shift-timer-card';
import { useFeatures } from '@/contexts/FeatureContext';
import { InstallPWAButton } from '@/components/InstallPWAButton';
import { getVehicleCurrentOdometer } from '@/lib/workShifts';
import { getFirstTimeCategorySuggestions } from '@/lib/onboarding';
import { buildReferralUrl, buildWhatsAppReferralUrl, copyReferralLink } from '@/lib/referralShare';
import { formatCompactCurrencyAxisTick } from '@/lib/reportFilters';
import { calculateGoalProgressStatus } from '@/lib/calculatorGoal';
import { calculatePeriodCostBreakdown } from '@/lib/vehicleCostBreakdown';
import { useMaintenanceAlerts } from '@/hooks/useMaintenanceAlerts';
import { formatRemainingKmText, getMaintenanceAlertBannerSummary, UpcomingMaintenanceAlert } from '@/lib/maintenanceAlerts';
import {
  calculateBalanceBreakdown,
  getLocalTodayStr,
  getUpcomingPlannedTransactions,
  isPlannedLancamento,
} from '@/lib/plannedTransactions';
import {
  formatInsuranceRenewalText,
  getInsuranceRenewalAlerts,
  RENEWAL_HOME_ALERT_DAYS,
} from '@/lib/vehicleInsurance';
import { isVehicleAvailableForNewSelection } from '@/lib/vehicleOwnership';
import {
  calculateCostFromEnergyAmount,
  calculateEnergyAmountFromCost,
  DEFAULT_EV_ENERGY_RATE,
  findEnergyCategoryForVehicle,
  isElectricVehicle,
  isEnergyExpenseCategoryName,
  parseEnergyKwhInput,
} from '@/lib/vehicleEnergy';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';
import type { LancamentosWindowMeta } from '@/lib/lancamentosQuery';

interface DashboardProps {
  lancamentos: Lancamento[];
  categorias: Categoria[];
  vehicles: Vehicle[];
  manutencoes: Manutencao[];
  workShifts?: WorkShift[];
  calculatorGoals?: CalculatorGoal[];
  insurances?: VehicleInsurance[];
  lancamentosMeta?: LancamentosWindowMeta;
  refetch: () => void;
  user: User;
  onNavigate?: (tab: string) => void;
  onNavigateToNewVehicle?: () => void;
  onNavigateToNewCategory?: () => void;
  onNavigateToManutencao?: () => void;
  onNavigateToSeguros?: () => void;
  referredBonusDays?: number;
}

const EMPTY_WORK_SHIFTS: WorkShift[] = [];
const EMPTY_INSURANCES: VehicleInsurance[] = [];
const PLANNED_STRIP_DISMISS_STORAGE_PREFIX = 'drivecash:planned-strip-dismiss:';
const PLANNED_STRIP_URGENT_DAYS = 3;

interface PlannedStripDismissState {
  date: string;
  plannedIds: string[];
}

function getPlannedStripDismissKey(userId: string): string {
  return `${PLANNED_STRIP_DISMISS_STORAGE_PREFIX}${userId}`;
}

function readPlannedStripDismissState(userId: string): PlannedStripDismissState | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.localStorage.getItem(getPlannedStripDismissKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlannedStripDismissState>;
    if (typeof parsed.date !== 'string' || !Array.isArray(parsed.plannedIds)) return null;
    return {
      date: parsed.date,
      plannedIds: parsed.plannedIds.filter((id): id is string => typeof id === 'string'),
    };
  } catch {
    return null;
  }
}

function writePlannedStripDismissState(userId: string, state: PlannedStripDismissState): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(getPlannedStripDismissKey(userId), JSON.stringify(state));
  } catch {
    // Ignore storage quota/access errors
  }
}

export function Dashboard({ 
  lancamentos, 
  categorias, 
  vehicles, 
  manutencoes, 
  workShifts = EMPTY_WORK_SHIFTS,
  calculatorGoals,
  insurances = EMPTY_INSURANCES,
  lancamentosMeta,
  refetch, 
  user, 
  onNavigate,
  onNavigateToNewVehicle,
  onNavigateToNewCategory,
  onNavigateToManutencao,
  onNavigateToSeguros,
  referredBonusDays,
}: DashboardProps) {
  const { preferences } = useFeatures();
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const now = new Date();
  const start = startOfMonth(now);
  const end = endOfMonth(now);

  const [monthsFilter, setMonthsFilter] = useState<number>(6);
  const [saldoHelpOpen, setSaldoHelpOpen] = useState(false);
  const [plannedHelpOpen, setPlannedHelpOpen] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [quickValueStr, setQuickValueStr] = useState('');
  const [quickKM, setQuickKM] = useState('');
  const [quickPricePerLiterStr, setQuickPricePerLiterStr] = useState('');
  const [quickFuelType, setQuickFuelType] = useState<FuelType | null>(null);
  const [quickVehicleId, setQuickVehicleId] = useState('');
  const [quickIsFullTank, setQuickIsFullTank] = useState(true);
  const [quickChargeLocation, setQuickChargeLocation] = useState<'street' | 'home'>('street');
  const [quickIsFreeCharge, setQuickIsFreeCharge] = useState(false);
  const [quickEvKwhStr, setQuickEvKwhStr] = useState('');
  const [quickObservacao, setQuickObservacao] = useState('');
  const [quickLoading, setQuickLoading] = useState(false);

  // Income Entry States
  const [incomeEntryOpen, setIncomeEntryOpen] = useState(false);
  const [incomeValueStr, setIncomeValueStr] = useState('');
  const [incomeCategoryId, setIncomeCategoryId] = useState('');
  const [incomeVehicleId, setIncomeVehicleId] = useState('');
  const [incomeLoading, setIncomeLoading] = useState(false);

  // Auto-fill states for Quick Refuel
  const [isQuickOdometerManuallyEdited, setIsQuickOdometerManuallyEdited] = useState(false);

  const [performModalOpen, setPerformModalOpen] = useState(false);
  const [performManutencao, setPerformManutencao] = useState<Manutencao | null>(null);
  const [performVehicle, setPerformVehicle] = useState<Vehicle | null>(null);
  const [performDate, setPerformDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [performKm, setPerformKm] = useState('');
  const [performValueStr, setPerformValueStr] = useState('');
  const [performObs, setPerformObs] = useState('');
  const [performLoading, setPerformLoading] = useState(false);
  const [quickCategoryOpen, setQuickCategoryOpen] = useState(false);
  const [quickCategoryName, setQuickCategoryName] = useState('');
  const [quickCategoryType, setQuickCategoryType] = useState<TipoLancamento | ''>('');
  const [quickCategoryLoading, setQuickCategoryLoading] = useState(false);
  const [quickCategoryError, setQuickCategoryError] = useState('');
  const [referralCopied, setReferralCopied] = useState(false);
  const [isMobileMaintAlertsExpanded, setIsMobileMaintAlertsExpanded] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const referralUrl = buildReferralUrl(origin, user.referral_code);
  const whatsappReferralUrl = buildWhatsAppReferralUrl(origin, user.referral_code, referredBonusDays);

  const handleIndicateClick = () => {
    void copyReferralLink(referralUrl).then((copied) => {
      if (copied) {
        setReferralCopied(true);
      }
    });
  };

  useEffect(() => {
    if (!referralCopied) return;
    const timer = window.setTimeout(() => setReferralCopied(false), 3000);
    return () => window.clearTimeout(timer);
  }, [referralCopied]);

  const hasVehicles = vehicles.length > 0;
  const hasCategories = categorias.some(c => !c.is_system_default);
  const firstCategorySuggestions = getFirstTimeCategorySuggestions(categorias);
  const hasTransactions = lancamentos.length > 0;

  const daysUntilPremiumExpires = useMemo(() => {
    const effectiveUntil = getEffectivePremiumUntil(user);
    if (!effectiveUntil || !isPremium(user) || user.premium_status === 'pending') return null;
    const expiryDate = parseLocalDate(effectiveUntil);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    expiryDate.setHours(0, 0, 0, 0);
    const diffTime = expiryDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays < 0 ? null : diffDays;
  }, [user]);

  useEffect(() => {
    if (vehicles.length > 0 && quickEntryOpen) {
      const mostUsedId = getMostUsedVehicleId(vehicles, lancamentos);
      setQuickVehicleId(mostUsedId);
    }
  }, [vehicles, lancamentos, quickEntryOpen]);

  useEffect(() => {
    if (quickEntryOpen && quickVehicleId) {
      const vehicle = vehicles.find(v => v.id === quickVehicleId);
      if (vehicle) {
        if (vehicle.fuel_type && vehicle.fuel_type !== 'flex') {
          setQuickFuelType(vehicle.fuel_type);
        } else {
          // If flex or undefined, look for the last refueling of this vehicle to pre-select
          const lastRefueling = lancamentos
            .filter(l => l.vehicle_id === quickVehicleId && l.fuel_type)
            .sort((a,b) => {
              const dateA = parseLocalDate(a.data).getTime();
              const dateB = parseLocalDate(b.data).getTime();
              if (dateA !== dateB) return dateB - dateA;
              return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
            })[0];
          
          if (lastRefueling) {
            setQuickFuelType(lastRefueling.fuel_type as FuelType);
          } else if (vehicle.fuel_type === 'flex') {
            setQuickFuelType('gasolina'); // Default for flex if no history
          } else {
             setQuickFuelType(null);
          }
        }
      }
    }
  }, [quickEntryOpen, quickVehicleId, vehicles, lancamentos]);

  useEffect(() => {
    // Set default based on screen size on initial load
    if (window.innerWidth < 768) {
      setMonthsFilter(3);
    }
  }, []);

  const quickSelectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === quickVehicleId) || null,
    [vehicles, quickVehicleId],
  );
  const isQuickVehicleElectric = isElectricVehicle(quickSelectedVehicle);

  const primaryActiveVehicle = useMemo(() => {
    if (vehicles.length === 0) return null;
    const mostUsedId = getMostUsedVehicleId(vehicles, lancamentos);
    return vehicles.find((v) => v.id === mostUsedId) || vehicles[0] || null;
  }, [vehicles, lancamentos]);
  const isPrimaryVehicleElectric = isElectricVehicle(primaryActiveVehicle);

  const quickParsedKwh = useMemo(
    () => parseEnergyKwhInput(quickEvKwhStr),
    [quickEvKwhStr],
  );

  const quickEnergyAmountOverride =
    isQuickVehicleElectric && (quickChargeLocation === 'home' || quickIsFreeCharge || quickParsedKwh > 0)
      ? (quickParsedKwh > 0 ? quickParsedKwh : null)
      : null;

  const quickCurrentOdometer = useMemo(() => {
    if (!quickSelectedVehicle) return 0;
    return getVehicleCurrentOdometer(quickSelectedVehicle, lancamentos, workShifts);
  }, [quickSelectedVehicle, lancamentos, workShifts]);

  const {
    suggestedPricePerLiter: quickSuggestedPricePerLiter,
    suggestedOdometer: quickSuggestedOdometer,
    setLastAutoFillTrigger: setLastQuickAutoFillTrigger
  } = useFuelAutoFill({
    vehicleId: quickVehicleId,
    fuelType: quickFuelType,
    lancamentos,
    vehicles,
    workShifts,
    isActive: quickEntryOpen && quickVehicleId !== '',
    valorStr: quickValueStr,
    pricePerLiterStr: quickPricePerLiterStr,
    isOdometerManuallyEdited: isQuickOdometerManuallyEdited,
    energyAmountOverride: quickEnergyAmountOverride,
  });

  useEffect(() => {
    if (quickSuggestedPricePerLiter !== null && !(isQuickVehicleElectric && quickIsFreeCharge)) {
      setQuickPricePerLiterStr(quickSuggestedPricePerLiter);
    }
  }, [quickSuggestedPricePerLiter, isQuickVehicleElectric, quickIsFreeCharge]);

  useEffect(() => {
    if (!quickEntryOpen || isQuickOdometerManuallyEdited) return;
    if (quickSuggestedOdometer !== null && quickSuggestedOdometer !== '') {
      setQuickKM(quickSuggestedOdometer);
    } else if (quickCurrentOdometer > 0) {
      setQuickKM(String(quickCurrentOdometer));
    }
  }, [quickEntryOpen, isQuickOdometerManuallyEdited, quickSuggestedOdometer, quickCurrentOdometer]);

  const handleQuickVehicleChange = (newVehicleId: string) => {
    setQuickVehicleId(newVehicleId);
    setQuickChargeLocation('street');
    setQuickIsFreeCharge(false);
    setQuickEvKwhStr('');
    setQuickValueStr('');
    setQuickPricePerLiterStr('');
    setQuickKM('');
    setIsQuickOdometerManuallyEdited(false);
    setLastQuickAutoFillTrigger('');
  };

  const handleQuickChargeLocationChange = (location: 'street' | 'home') => {
    setQuickChargeLocation(location);
    setQuickIsFreeCharge(false);
    if (location === 'home') {
      const rateNum =
        quickSelectedVehicle?.home_energy_rate && quickSelectedVehicle.home_energy_rate > 0
          ? quickSelectedVehicle.home_energy_rate
          : (parseCurrency(quickPricePerLiterStr) > 0
              ? parseCurrency(quickPricePerLiterStr)
              : DEFAULT_EV_ENERGY_RATE);
      setQuickPricePerLiterStr(formatCurrency(rateNum));
      const kwh = parseEnergyKwhInput(quickEvKwhStr);
      setQuickValueStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rateNum)) : '');
    } else {
      setQuickValueStr('');
      if (quickSuggestedPricePerLiter) {
        setQuickPricePerLiterStr(quickSuggestedPricePerLiter);
      }
    }
  };

  const handleQuickFreeChargeToggle = (checked: boolean) => {
    setQuickIsFreeCharge(checked);
    if (checked) {
      setQuickValueStr(formatCurrency(0));
      setQuickPricePerLiterStr('');
    } else {
      setQuickValueStr('');
      if (quickSuggestedPricePerLiter) {
        setQuickPricePerLiterStr(quickSuggestedPricePerLiter);
      }
    }
  };

  const handleQuickEvKwhChange = (rawVal: string) => {
    setQuickEvKwhStr(rawVal);
    if (isQuickVehicleElectric && quickChargeLocation === 'home' && !quickIsFreeCharge) {
      const kwh = parseEnergyKwhInput(rawVal);
      const rate = parseCurrency(quickPricePerLiterStr);
      setQuickValueStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rate)) : '');
    }
  };

  const handleQuickPricePerUnitChange = (rawVal: string) => {
    const formatted = formatCurrencyInput(rawVal);
    setQuickPricePerLiterStr(formatted);
    if (isQuickVehicleElectric && quickChargeLocation === 'home' && !quickIsFreeCharge) {
      const kwh = parseEnergyKwhInput(quickEvKwhStr);
      const rate = parseCurrency(formatted);
      setQuickValueStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rate)) : '');
    }
  };

  const [fetchedGoals, setFetchedGoals] = useState<CalculatorGoal[]>([]);
  const [expandedGoalId, setExpandedGoalId] = useState<string | null>(null);

  const toggleGoalCollapse = (id: string) => {
    setExpandedGoalId(prev => prev === id ? null : id);
  };

  useEffect(() => {
    if (calculatorGoals !== undefined) return;
    if (!isNetworkOnline()) return;
    const fetchActiveGoals = async () => {
      if (!user.id) return;

      try {
        let snap;
        try {
          snap = await getDocs(query(collection(db, 'calculator_goals'), where('user_id', '==', user.id), limit(50)));
        } catch (err) {
          if (isOfflineNetworkError(err)) return;
          handleFirestoreError(err, OperationType.LIST, 'calculator_goals');
        }
        const vehMap = new Map(vehicles.map((v) => [v.id, v]));
        const goals = (snap?.docs || [])
          .map((d) => {
            const goal = docToCalculatorGoal(d.id, d.data());
            goal.vehicles = vehMap.get(goal.vehicle_id);
            return goal;
          });

        setFetchedGoals(goals);
      } catch {
        // Error already logged by handleFirestoreError
      }
    };

    void fetchActiveGoals();
  }, [calculatorGoals, user.id, vehicles]);

  const resolvedCalculatorGoals = calculatorGoals ?? fetchedGoals;
  const activeGoals = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    return resolvedCalculatorGoals.filter((g) => g.start_date <= todayStr && g.end_date >= todayStr);
  }, [resolvedCalculatorGoals]);

  const isVisibleTime = useMemo(() => {
    const hours = new Date().getHours();
    return hours >= 12;
  }, []);

  const currentMonthLancamentos = useMemo(
    () =>
      lancamentos.filter((l) =>
        isWithinInterval(parseLocalDate(l.data), { start, end }),
      ),
    [lancamentos, start, end],
  );

  const stats = useMemo(() => {
    const monthBreakdown = calculateBalanceBreakdown(currentMonthLancamentos);
    const allTimeBreakdown = calculateBalanceBreakdown(lancamentos);

    return {
      receitasMes: monthBreakdown.realizedReceitas,
      despesasMes: monthBreakdown.realizedDespesas,
      lucroLiquido: monthBreakdown.realizedSaldo,
      saldoGeral: allTimeBreakdown.realizedSaldo,
      receitasPrevistasMes: monthBreakdown.plannedReceitas,
      despesasPrevistasMes: monthBreakdown.plannedDespesas,
      saldoPrevistoMes: monthBreakdown.projectedSaldo,
      plannedCountMes: monthBreakdown.plannedCount,
    };
  }, [currentMonthLancamentos, lancamentos]);

  const monthCostBreakdown = useMemo(
    () =>
      calculatePeriodCostBreakdown({
        periodLancamentos: currentMonthLancamentos,
        allLancamentos: lancamentos,
        vehicles,
        categorias,
        periodMonths: 1,
        depreciationPercent: 0,
        todayStr: format(now, 'yyyy-MM-dd'),
      }),
    [currentMonthLancamentos, lancamentos, vehicles, categorias, now],
  );

  const todayStr = format(now, 'yyyy-MM-dd');

  const currentMonthPlanned = useMemo(
    () => currentMonthLancamentos.filter(isPlannedLancamento),
    [currentMonthLancamentos],
  );
  const sortedPlannedDespesas = useMemo(
    () =>
      currentMonthPlanned
        .filter((item) => item.tipo === 'despesa')
        .sort((a, b) => (a.data || '').localeCompare(b.data || '')),
    [currentMonthPlanned],
  );
  const sortedPlannedReceitas = useMemo(
    () =>
      currentMonthPlanned
        .filter((item) => item.tipo === 'receita')
        .sort((a, b) => (a.data || '').localeCompare(b.data || '')),
    [currentMonthPlanned],
  );
  const currentMonthPlannedIds = useMemo(
    () => currentMonthPlanned.map((item) => item.id).sort(),
    [currentMonthPlanned],
  );
  const currentMonthPlannedSignature = useMemo(
    () =>
      currentMonthPlanned
        .map((item) => `${item.id}:${(item.data || '').slice(0, 10)}`)
        .sort()
        .join('|'),
    [currentMonthPlanned],
  );
  const hasUrgentPlannedInMonth = useMemo(
    () => getUpcomingPlannedTransactions(currentMonthPlanned, todayStr, PLANNED_STRIP_URGENT_DAYS).length > 0,
    [currentMonthPlanned, todayStr],
  );

  const [plannedStripDismiss, setPlannedStripDismiss] = useState<PlannedStripDismissState | null>(() =>
    readPlannedStripDismissState(user.id),
  );
  const [plannedStripSessionDismissSig, setPlannedStripSessionDismissSig] = useState<string | null>(null);

  useEffect(() => {
    setPlannedStripDismiss(readPlannedStripDismissState(user.id));
  }, [user.id]);

  const isPlannedStripVisible = useMemo(() => {
    if (currentMonthPlanned.length === 0) return false;
    const currentSigKey = `${todayStr}::${currentMonthPlannedSignature}`;
    if (plannedStripSessionDismissSig === currentSigKey) return false;
    if (!plannedStripDismiss || plannedStripDismiss.date !== todayStr) return true;
    if (hasUrgentPlannedInMonth) return true;
    const dismissedIds = new Set(plannedStripDismiss.plannedIds);
    return currentMonthPlannedIds.some((id) => !dismissedIds.has(id));
  }, [
    currentMonthPlanned.length,
    currentMonthPlannedIds,
    currentMonthPlannedSignature,
    hasUrgentPlannedInMonth,
    plannedStripDismiss,
    plannedStripSessionDismissSig,
    todayStr,
  ]);

  const handleDismissPlannedStrip = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const nextState: PlannedStripDismissState = {
      date: todayStr,
      plannedIds: currentMonthPlannedIds,
    };
    setPlannedStripDismiss(nextState);
    writePlannedStripDismissState(user.id, nextState);
    setPlannedStripSessionDismissSig(`${todayStr}::${currentMonthPlannedSignature}`);
  };

  const handleQuickEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!quickKM) return;

    const selectedVehicle = vehicles.find(v => v.id === quickVehicleId);
    const isEv = isElectricVehicle(selectedVehicle);
    const isFreeEvStreetCharge = isEv && quickChargeLocation === 'street' && quickIsFreeCharge;
    const typedKwh = isEv ? parseEnergyKwhInput(quickEvKwhStr) : 0;

    if (!isFreeEvStreetCharge && !quickValueStr) {
      if (isEv && quickChargeLocation === 'home') {
        setErrorMsg('Informe a energia carregada (kWh).');
      }
      return;
    }

    if (!isPremium(user)) {
      const currentMonth = new Date().getMonth();
      const currentYear = new Date().getFullYear();
      const transactionsThisMonth = lancamentos.filter(l => {
        const d = parseLocalDate(l.data);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
      });

      if (transactionsThisMonth.length >= 50) {
        setPremiumFeatureName('Lançamentos Ilimitados');
        setIsPremiumModalOpen(true);
        return;
      }
    }

    const pricePerLiter = isFreeEvStreetCharge ? 0 : parseCurrency(quickPricePerLiterStr);
    const valorNum = isFreeEvStreetCharge
      ? 0
      : (isEv && quickChargeLocation === 'home' && typedKwh > 0
          ? calculateCostFromEnergyAmount(typedKwh, pricePerLiter)
          : parseCurrency(quickValueStr));

    const allowZeroSolarHomeCharge =
      isEv && quickChargeLocation === 'home' && typedKwh > 0 && pricePerLiter === 0 && valorNum === 0;

    if (valorNum <= 0 && !isFreeEvStreetCharge && !allowZeroSolarHomeCharge) {
      setErrorMsg('O valor deve ser maior que zero.');
      return;
    }

    const fuelCategory = findEnergyCategoryForVehicle(categorias, selectedVehicle);

    if (!selectedVehicle) {
      setErrorMsg('Selecione um veículo.');
      return;
    }

    const parsedQuickKm = Number(quickKM);
    if (!Number.isFinite(parsedQuickKm) || parsedQuickKm < 0) {
      setErrorMsg('Informe um odômetro válido.');
      return;
    }

    if (quickCurrentOdometer > 0 && parsedQuickKm < quickCurrentOdometer) {
      setErrorMsg(`O odômetro atual (${parsedQuickKm}) não pode ser menor que o último registrado (${quickCurrentOdometer}).`);
      return;
    }

    if (!fuelCategory) {
      const expectedCategoryName = isEv ? 'Recarga / Energia' : 'Combustível';
      setErrorMsg(`Categoria "${expectedCategoryName}" não encontrada. Por favor, crie uma categoria de despesa com esse nome primeiro nas configurações.`);
      return;
    }

    let fuelLiters: number | null = null;
    if (isEv) {
      if (typedKwh > 0) {
        fuelLiters = typedKwh;
      } else if (valorNum > 0 && pricePerLiter > 0) {
        fuelLiters = calculateEnergyAmountFromCost(valorNum, pricePerLiter);
      }
    } else if (pricePerLiter > 0) {
      fuelLiters = valorNum / pricePerLiter;
    }

    setQuickLoading(true);
    try {
      const sanitizedQuickPayload = sanitizeLancamentoInput({
        user_id: user.id,
        tipo: 'despesa',
        categoria_id: fuelCategory.id,
        vehicle_id: selectedVehicle.id,
        valor: valorNum,
        data: format(new Date(), 'yyyy-MM-dd'),
        odometer: Number(quickKM),
        fuel_price_per_liter: pricePerLiter > 0 ? pricePerLiter : undefined,
        fuel_liters: fuelLiters ?? undefined,
        fuel_type: isEv ? 'eletrico' : (quickFuelType || undefined),
        is_full_tank: quickIsFullTank,
        observacao: quickObservacao.trim() || (isEv
          ? quickChargeLocation === 'home'
            ? 'Recarga em casa'
            : isFreeEvStreetCharge
              ? 'Recarga gratuita (eletroposto)'
              : 'Recarga (eletroposto)'
          : 'Abastecimento'),
      });

      let quickSavedOffline = false;
      if (!isNetworkOnline()) {
        quickSavedOffline = true;
        await enqueueOfflineItem({
          userId: user.id,
          kind: 'create_lancamento',
          docIds: [generateOfflineDocId('lan')],
          payloads: [sanitizedQuickPayload],
        });
      } else {
        try {
          const quickBatch = writeBatch(db);
          const quickRef = doc(collection(db, 'lancamentos'));
          quickBatch.set(quickRef, {
            ...sanitizedQuickPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await attachReferralProgressToBatch(quickBatch, user.id, quickRef.id);
          await quickBatch.commit();
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'upsert',
            item: {
              id: quickRef.id,
              ...sanitizedQuickPayload,
              created_at: new Date().toISOString(),
            } as Lancamento,
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            quickSavedOffline = true;
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_lancamento',
              docIds: [generateOfflineDocId('lan')],
              payloads: [sanitizedQuickPayload],
            });
          } else {
            handleFirestoreError(err, OperationType.CREATE, 'lancamentos');
          }
        }
      }

      setQuickValueStr('');
      setQuickKM('');
      setQuickPricePerLiterStr('');
      setQuickFuelType(null);
      setQuickIsFullTank(true);
      setQuickChargeLocation('street');
      setQuickIsFreeCharge(false);
      setQuickEvKwhStr('');
      setQuickObservacao('');
      setQuickEntryOpen(false);
      showAppToast(
        quickSavedOffline
          ? 'Salvo offline — aguardando envio.'
          : isEv
            ? 'Recarga registrada!'
            : 'Abastecimento registrado!',
      );
      refetch();
    } catch {
      setErrorMsg(isEv ? 'Erro ao registrar recarga.' : 'Erro ao registrar abastecimento.');
    } finally {
      setQuickLoading(false);
    }
  };

  const chartData = useMemo(() => {
    const data = [];
    for (let i = monthsFilter - 1; i >= 0; i--) {
      const targetMonth = subMonths(now, i);
      const monthStart = startOfMonth(targetMonth);
      const monthEnd = endOfMonth(targetMonth);

      let receitas = 0;
      let despesas = 0;

      lancamentos.forEach((l) => {
        if (isPlannedLancamento(l)) return;
        const valor = Number(l.valor);
        const dataLancamento = parseLocalDate(l.data);
        if (isWithinInterval(dataLancamento, { start: monthStart, end: monthEnd })) {
          if (l.tipo === 'receita') receitas += valor;
          else if (l.tipo === 'despesa') despesas += valor;
        }
      });

      data.push({
        name: format(targetMonth, 'MMM/yy', { locale: ptBR }).toUpperCase(),
        Receitas: receitas,
        Despesas: despesas,
      });
    }
    return data;
  }, [lancamentos, monthsFilter, now]);

  const {
    alerts: maintenanceAlerts,
    alertsEnabled: maintenanceAlertsEnabled,
    permission: notificationPermission,
    requestPermissionAndNotify,
  } = useMaintenanceAlerts({
    userId: user.id,
    manutencoes,
    vehicles,
    lancamentos,
    workShifts,
  });

  const handleOpenPerform = (alert: UpcomingMaintenanceAlert) => {
    setPerformManutencao(alert.manutencao);
    setPerformVehicle(alert.vehicle);
    setPerformDate(format(new Date(), 'yyyy-MM-dd'));
    setPerformKm(alert.currentOdometer.toString());
    setPerformValueStr('');
    setPerformObs(`Manutenção: ${alert.manutencao.tipo}`);
    setPerformModalOpen(true);
  };

  const handleConfirmPerform = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!performManutencao || !performVehicle || !performKm || !performValueStr || !performDate) return;

    const valorNum = parseCurrency(performValueStr);
    if (valorNum <= 0) {
      setErrorMsg('O valor deve ser maior que zero.');
      return;
    }

    const maintCategory = categorias.find(c => c.nome.toLowerCase().includes('manuten'));
    if (!maintCategory) {
      setErrorMsg('Categoria "Manutenção" não encontrada. Por favor, crie uma categoria de despesa com esse nome primeiro nas configurações.');
      return;
    }

    setPerformLoading(true);
    try {
      const nextPerformKm = Math.max(0, Number(performKm) || 0);
      try {
        await updateDoc(doc(db, 'manutencoes', performManutencao.id), {
          ultimo_km_realizado: nextPerformKm,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `manutencoes/${performManutencao.id}`);
      }
      notifyFinancePatch(user.id, {
        collection: 'manutencoes',
        op: 'upsert',
        item: { ...performManutencao, ultimo_km_realizado: nextPerformKm },
      });

      const sanitizedPerformLanc = sanitizeLancamentoInput({
        user_id: user.id,
        tipo: 'despesa',
        categoria_id: maintCategory.id,
        vehicle_id: performVehicle.id,
        valor: valorNum,
        data: performDate,
        odometer: Number(performKm),
        observacao: performObs,
      });

      try {
        const performBatch = writeBatch(db);
        const performRef = doc(collection(db, 'lancamentos'));
        performBatch.set(performRef, {
          ...sanitizedPerformLanc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await attachReferralProgressToBatch(performBatch, user.id, performRef.id);
        await performBatch.commit();
        notifyFinancePatch(user.id, {
          collection: 'lancamentos',
          op: 'upsert',
          item: {
            id: performRef.id,
            ...sanitizedPerformLanc,
            created_at: new Date().toISOString(),
          } as Lancamento,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'lancamentos');
      }

      setPerformModalOpen(false);
      showAppToast('Manutenção registrada!');
      refetch();
    } catch {
      setErrorMsg('Erro ao registrar manutenção.');
    } finally {
      setPerformLoading(false);
    }
  };

  const handleIncomeEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const valorNum = parseCurrency(incomeValueStr);
    if (valorNum <= 0) {
      setErrorMsg('O valor deve ser maior que zero.');
      return;
    }

    if (!incomeCategoryId) {
      setErrorMsg('Selecione uma categoria.');
      return;
    }

    setIncomeLoading(true);
    try {
      const sanitizedIncomePayload = sanitizeLancamentoInput({
        user_id: user.id,
        tipo: 'receita',
        categoria_id: incomeCategoryId,
        valor: valorNum,
        data: format(new Date(), 'yyyy-MM-dd'),
        vehicle_id: incomeVehicleId || undefined,
        observacao: 'Lançamento de ganhos',
      });

      let incomeSavedOffline = false;
      if (!isNetworkOnline()) {
        incomeSavedOffline = true;
        await enqueueOfflineItem({
          userId: user.id,
          kind: 'create_lancamento',
          docIds: [generateOfflineDocId('lan')],
          payloads: [sanitizedIncomePayload],
        });
      } else {
        try {
          const incomeBatch = writeBatch(db);
          const incomeRef = doc(collection(db, 'lancamentos'));
          incomeBatch.set(incomeRef, {
            ...sanitizedIncomePayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await attachReferralProgressToBatch(incomeBatch, user.id, incomeRef.id);
          await incomeBatch.commit();
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'upsert',
            item: {
              id: incomeRef.id,
              ...sanitizedIncomePayload,
              created_at: new Date().toISOString(),
            } as Lancamento,
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            incomeSavedOffline = true;
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_lancamento',
              docIds: [generateOfflineDocId('lan')],
              payloads: [sanitizedIncomePayload],
            });
          } else {
            handleFirestoreError(err, OperationType.CREATE, 'lancamentos');
          }
        }
      }

      setIncomeEntryOpen(false);
      setIncomeValueStr('');
      showAppToast(incomeSavedOffline ? 'Salvo offline — aguardando envio.' : 'Ganho salvo!');
      refetch();
    } catch {
      setErrorMsg('Erro ao salvar ganhos.');
    } finally {
      setIncomeLoading(false);
    }
  };

  const handleQuickCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = truncateString(quickCategoryName, 80);
    if (!trimmed) {
      setQuickCategoryError('Informe o nome da categoria.');
      return;
    }
    if (!quickCategoryType) {
      setQuickCategoryError('Por favor, selecione se a categoria é de Despesa ou Receita.');
      return;
    }

    setQuickCategoryLoading(true);
    setQuickCategoryError('');
    try {
      let createdCatId = '';
      try {
        const catRef = await addDoc(collection(db, 'categorias'), {
          user_id: user.id,
          nome: trimmed,
          tipo: quickCategoryType,
          is_system_default: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdCatId = catRef.id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'categorias');
      }

      if (createdCatId) {
        notifyFinancePatch(user.id, {
          collection: 'categorias',
          op: 'upsert',
          item: {
            id: createdCatId,
            user_id: user.id,
            nome: trimmed,
            tipo: quickCategoryType,
            is_system_default: false,
            created_at: new Date().toISOString(),
          },
        });
      }

      setQuickCategoryName('');
      setQuickCategoryType('');
      setQuickCategoryOpen(false);
      showAppToast('Categoria salva!');
      refetch();
    } catch {
      setQuickCategoryError('Erro ao criar categoria.');
    } finally {
      setQuickCategoryLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {daysUntilPremiumExpires !== null && daysUntilPremiumExpires <= 1 && daysUntilPremiumExpires >= 0 && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-100 dark:bg-amber-900/50 rounded-full shrink-0">
              <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h4 className="font-bold text-amber-800 dark:text-amber-300">
                Sua assinatura Premium vence {daysUntilPremiumExpires === 0 ? 'hoje' : `em ${daysUntilPremiumExpires} dia${daysUntilPremiumExpires > 1 ? 's' : ''}`}!
              </h4>
              <p className="text-sm text-amber-700 dark:text-amber-400/80 mt-0.5">
                Renove agora para não perder o acesso aos recursos exclusivos.
              </p>
            </div>
          </div>
          <Button 
            onClick={() => onNavigate && onNavigate('premium')}
            className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white shrink-0"
          >
            Renovar Agora
          </Button>
        </div>
      )}

      <InstallPWAButton />

      {lancamentosMeta?.hitMaxPages && (
        <div
          role="status"
          data-testid="dashboard-read-limit-banner"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200"
        >
          Aviso: esta conta atingiu o limite técnico de leitura de 10.000 lançamentos nesta janela. Alguns registros antigos podem não estar incluídos no resumo abaixo.
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Resumo</h2>
        <div className="flex items-center gap-2">
          <Button 
            onClick={() => {
              setErrorMsg('');
              setQuickEntryOpen(true);
              setIsQuickOdometerManuallyEdited(false);
              setLastQuickAutoFillTrigger('');
              setQuickChargeLocation('street');
              setQuickIsFreeCharge(false);
              setQuickEvKwhStr('');
              setQuickValueStr('');
              setQuickPricePerLiterStr('');
              setQuickKM('');
              setQuickObservacao('');
            }}
            className="bg-[#F59E0B] hover:bg-[#D97706] text-white shadow-sm gap-2"
          >
            {isPrimaryVehicleElectric ? <Zap className="h-4 w-4" /> : <Fuel className="h-4 w-4" />}
            <span>{isPrimaryVehicleElectric ? 'Recarregar' : 'Abastecer'}</span>
          </Button>
        </div>
      </div>

      {!hasVehicles ? (
        <OnboardingGuide
          step="vehicle"
          title="Cadastre seu primeiro veículo"
          description="Para começar a controlar seus gastos, adicione o carro ou moto que você utiliza."
          onClick={() => onNavigateToNewVehicle ? onNavigateToNewVehicle() : (onNavigate && onNavigate('veiculos'))}
          buttonText="Adicionar Veículo"
        />
      ) : !hasCategories ? (
        <OnboardingGuide
          step="category"
          title="Crie suas categorias"
          description="Organize suas finanças! Crie categorias personalizadas como 'Alimentação' ou 'Impostos'."
          onClick={() => {
            setQuickCategoryName('');
            setQuickCategoryType('');
            setQuickCategoryError('');
            setQuickCategoryOpen(true);
          }}
          buttonText="Criar Categoria"
        />
      ) : !hasTransactions ? (
        <OnboardingGuide
          step="transaction"
          title="Registre seu primeiro lançamento"
          description="Tudo pronto! Agora é só registrar seu primeiro gasto ou ganho para ver os gráficos."
          onClick={() => onNavigate && onNavigate('lancamentos')}
          buttonText="Novo Lançamento"
        />
      ) : null}

      {maintenanceAlerts.length > 0 && maintenanceAlertsEnabled && (() => {
        const mobileSummary = getMaintenanceAlertBannerSummary(maintenanceAlerts);
        const renderAlertCard = (alert: UpcomingMaintenanceAlert) => (
          <div 
            key={alert.manutencao.id} 
            className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border ${
              alert.status === 'danger' 
                ? 'bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800/50' 
                : 'bg-yellow-50 border-yellow-200 dark:bg-yellow-900/20 dark:border-yellow-800/50'
            }`}
          >
            <div className="flex items-center gap-3">
              <AlertTriangle className={`h-6 w-6 shrink-0 ${alert.status === 'danger' ? 'text-red-500 dark:text-red-400' : 'text-yellow-500 dark:text-yellow-400'}`} />
              <div>
                <h4 className={`font-bold ${alert.status === 'danger' ? 'text-red-800 dark:text-red-300' : 'text-yellow-800 dark:text-yellow-300'}`}>
                  {alert.status === 'danger' ? 'Manutenção Vencida!' : 'Atenção: Manutenção Próxima'}
                </h4>
                <p className={`text-sm ${alert.status === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-yellow-700 dark:text-yellow-400'}`}>
                  <strong>{alert.manutencao.tipo}</strong> do veículo <strong>{alert.vehicle.name}</strong>.{' '}
                  {formatRemainingKmText(alert.kmFaltante)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
              <Button
                type="button"
                variant="outline"
                onClick={() => (onNavigateToManutencao ? onNavigateToManutencao() : onNavigate?.('veiculos'))}
                className="bg-white/80 dark:bg-gray-900/80 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-800"
              >
                <Wrench className="h-4 w-4 mr-2" />
                Abrir manutenções
              </Button>
              <Button 
                type="button"
                onClick={() => handleOpenPerform(alert)}
                className={`${alert.status === 'danger' ? 'bg-red-600 hover:bg-red-700 text-white' : 'bg-yellow-600 hover:bg-yellow-700 text-white'}`}
              >
                <CheckCircle className="h-4 w-4 mr-2" />
                Realizar
              </Button>
            </div>
          </div>
        );

        const renderNotificationOptIn = () =>
          notificationPermission === 'default' ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800">
              <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300">
                Deseja receber notificação do navegador quando uma manutenção estiver próxima?
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void requestPermissionAndNotify()}
                className="shrink-0 self-start sm:self-auto border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-900/30"
              >
                <Bell className="h-4 w-4 mr-1.5" />
                Ativar avisos
              </Button>
            </div>
          ) : null;

        return (
          <div data-testid="maintenance-alerts-section">
            {/* Mobile compact 1-line expandable banner */}
            {mobileSummary && (
              <div className="sm:hidden space-y-2.5">
                <button
                  type="button"
                  data-testid="mobile-maintenance-summary-toggle"
                  aria-expanded={isMobileMaintAlertsExpanded}
                  onClick={() => setIsMobileMaintAlertsExpanded((prev) => !prev)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer',
                    mobileSummary.hasOverdue
                      ? 'bg-red-50 border-red-200 text-red-800 dark:bg-red-900/20 dark:border-red-800/50 dark:text-red-300'
                      : 'bg-yellow-50 border-yellow-200 text-yellow-800 dark:bg-yellow-900/20 dark:border-yellow-800/50 dark:text-yellow-300',
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0 flex-1">
                    <AlertTriangle
                      className={cn(
                        'h-4 w-4 shrink-0',
                        mobileSummary.hasOverdue
                          ? 'text-red-500 dark:text-red-400'
                          : 'text-yellow-600 dark:text-yellow-400',
                      )}
                    />
                    <span className="text-xs font-bold truncate">{mobileSummary.label}</span>
                  </span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 transition-transform duration-200',
                      mobileSummary.hasOverdue
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-yellow-700 dark:text-yellow-400',
                      isMobileMaintAlertsExpanded && 'rotate-180',
                    )}
                  />
                </button>

                {isMobileMaintAlertsExpanded && (
                  <div data-testid="mobile-maintenance-expanded" className="grid grid-cols-1 gap-2.5">
                    {maintenanceAlerts.map(renderAlertCard)}
                    {renderNotificationOptIn()}
                  </div>
                )}
              </div>
            )}

            {/* Desktop layout preserved as before */}
            <div data-testid="desktop-maintenance-alerts" className="hidden sm:grid sm:grid-cols-1 sm:gap-3">
              {maintenanceAlerts.map(renderAlertCard)}
              {renderNotificationOptIn()}
            </div>
          </div>
        );
      })()}

      {/* Insurance Renewal Alerts (only within 7 days of end_date or overdue; monthly recurring without end_date never alerts) */}
      {(() => {
        const urgentInsuranceAlerts = getInsuranceRenewalAlerts(
          insurances,
          vehicles,
          getLocalTodayStr(),
          RENEWAL_HOME_ALERT_DAYS,
        );
        if (urgentInsuranceAlerts.length === 0) return null;
        return (
          <div
            data-testid="insurance-renewal-alerts-section"
            className="rounded-xl border border-amber-300 bg-amber-50/90 dark:border-amber-800/70 dark:bg-amber-950/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                <Shield className="h-4 w-4" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  {urgentInsuranceAlerts.length === 1
                    ? 'Renovação de seguro próxima'
                    : `${urgentInsuranceAlerts.length} seguros próximos da renovação`}
                </p>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 truncate">
                  {urgentInsuranceAlerts[0].insurer} ({urgentInsuranceAlerts[0].vehicleName}) —{' '}
                  {formatInsuranceRenewalText(urgentInsuranceAlerts[0].daysRemaining)}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => (onNavigateToSeguros ? onNavigateToSeguros() : onNavigate?.('veiculos'))}
              className="shrink-0 self-start sm:self-auto h-8 px-3 text-xs border-amber-400 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
              data-testid="open-seguros-from-alert-btn"
            >
              Abrir seguros
            </Button>
          </div>
        );
      })()}

      <div className="space-y-3">
        <div
          data-testid="dashboard-summary-grid"
          className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4 items-stretch"
        >
          <Card
            data-testid="dashboard-card-saldo"
            onClick={() => onNavigate && onNavigate('lancamentos')}
            className="col-span-2 lg:col-span-1 order-1 lg:order-1 border-none shadow-sm bg-white dark:bg-gray-900 hover:shadow-md transition-all duration-200 relative cursor-pointer active:scale-[0.98] group overflow-hidden flex flex-col justify-between"
          >
            <button
              type="button"
              data-testid="saldo-help-button"
              aria-label="Explicação do saldo e resultados"
              onClick={(e) => {
                e.stopPropagation();
                setSaldoHelpOpen(true);
              }}
              className="absolute top-1 right-1 z-10 h-8 w-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="flex-1 flex flex-col justify-center px-4 pt-3 pb-2 text-left sm:text-center">
              <CardHeader className="flex flex-row items-center justify-start sm:justify-center gap-1.5 space-y-0 p-0 pb-0.5 pr-8 sm:pr-0">
                <DollarSign className={`h-4 w-4 sm:h-5 sm:w-5 shrink-0 ${stats.lucroLiquido >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]'}`} />
                <CardTitle className="text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">Saldo atual</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div
                  className={`text-2xl sm:text-3xl font-bold leading-tight break-words tabular-nums ${
                    stats.lucroLiquido >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]'
                  }`}
                >
                  {formatCurrency(stats.lucroLiquido)}
                </div>
              </CardContent>
            </div>

            {/* Dedicated footer row so EXTRATO never overlaps text */}
            <div
              data-testid="saldo-extrato-footer"
              className="w-full px-4 py-1.5 border-t border-gray-100 dark:border-gray-800 flex items-center justify-end gap-1"
            >
              <span className="text-[10px] text-[#F59E0B] font-bold uppercase tracking-wide underline decoration-2 underline-offset-2 group-hover:opacity-80 transition-opacity">
                Extrato
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
            </div>
          </Card>

        {preferences.modulo_turnos && (
          <div
            data-testid="dashboard-shift-timer-section"
            className="col-span-2 lg:col-span-3 order-2 lg:order-4"
          >
            <ShiftTimerCard
              user={user}
              vehicles={vehicles}
              workShifts={workShifts}
              lancamentos={lancamentos}
              calculatorGoals={resolvedCalculatorGoals}
              refetch={refetch}
              onNavigateToTurnos={() => onNavigate && onNavigate('turnos')}
              onNavigateToNewVehicle={onNavigateToNewVehicle}
            />
          </div>
        )}

        <Card
          data-testid="dashboard-card-ganhos"
          className="order-3 lg:order-2 border-none shadow-sm bg-white dark:bg-gray-900 hover:shadow-md transition-all duration-200 text-center flex flex-col justify-center px-2 py-2.5 sm:py-3"
        >
          <CardHeader className="flex flex-row items-center justify-center gap-1.5 space-y-0 p-0 pb-1">
            <ArrowUpCircle className="h-4 w-4 sm:h-5 sm:w-5 text-[#059568] dark:text-[#10B981] shrink-0" />
            <CardTitle className="text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">Ganhos</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="text-base sm:text-2xl lg:text-3xl font-bold text-[#059568] dark:text-[#10B981] break-words leading-tight tabular-nums px-1">
              {formatCurrency(stats.receitasMes)}
            </div>
          </CardContent>
        </Card>

        <Card
          data-testid="dashboard-card-gastos"
          className="order-4 lg:order-3 border-none shadow-sm bg-white dark:bg-gray-900 hover:shadow-md transition-all duration-200 text-center flex flex-col justify-center px-2 py-2.5 sm:py-3"
        >
          <CardHeader className="flex flex-row items-center justify-center gap-1.5 space-y-0 p-0 pb-1">
            <ArrowDownCircle className="h-4 w-4 sm:h-5 sm:w-5 text-[#EF4444] dark:text-[#F87171] shrink-0" />
            <CardTitle className="text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400">Gastos</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="text-base sm:text-2xl lg:text-3xl font-bold text-[#EF4444] dark:text-[#F87171] break-words leading-tight tabular-nums px-1">
              {formatCurrency(stats.despesasMes)}
            </div>
          </CardContent>
        </Card>
        </div>

        {isPlannedStripVisible && (
          <div
            data-testid="dashboard-planned-strip"
            onClick={() => onNavigate && onNavigate('lancamentos')}
            className="cursor-pointer rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 pl-3 pr-1 py-2 sm:pl-4 sm:pr-2 flex items-center justify-between gap-2 transition-colors hover:bg-amber-50 dark:hover:bg-amber-950/40"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0 flex-1 text-xs sm:text-sm tabular-nums">
              {(stats.despesasPrevistasMes > 0 || stats.receitasPrevistasMes === 0) && (
                <span
                  data-testid="planned-strip-a-pagar"
                  className="text-gray-700 dark:text-gray-200 whitespace-nowrap"
                >
                  A pagar:{' '}
                  <strong className="font-semibold text-[#EF4444] dark:text-[#F87171]">
                    {formatCurrency(stats.despesasPrevistasMes)}
                  </strong>
                </span>
              )}
              {stats.receitasPrevistasMes > 0 && (
                <span
                  data-testid="planned-strip-a-receber"
                  className="text-gray-700 dark:text-gray-200 whitespace-nowrap"
                >
                  A receber:{' '}
                  <strong className="font-semibold text-[#059568] dark:text-[#10B981]">
                    {formatCurrency(stats.receitasPrevistasMes)}
                  </strong>
                </span>
              )}
              <span
                data-testid="planned-strip-saldo-previsto"
                className="text-gray-700 dark:text-gray-200 whitespace-nowrap"
              >
                Saldo previsto:{' '}
                <strong
                  className={cn(
                    'font-semibold',
                    stats.saldoPrevistoMes >= 0
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]',
                  )}
                >
                  {formatCurrency(stats.saldoPrevistoMes)}
                </strong>
              </span>
            </div>
            <div className="shrink-0 flex items-center gap-0.5">
              <button
                type="button"
                data-testid="planned-strip-help-button"
                aria-label="Ver detalhes dos lançamentos previstos do mês"
                onClick={(e) => {
                  e.stopPropagation();
                  setPlannedHelpOpen(true);
                }}
                className="h-9 w-9 rounded-full flex items-center justify-center text-amber-700/80 dark:text-amber-300/80 hover:text-amber-900 dark:hover:text-amber-100 hover:bg-amber-200/50 dark:hover:bg-amber-800/40 transition-colors cursor-pointer"
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="dashboard-planned-strip-close"
                aria-label="Fechar faixa de previstos"
                onClick={handleDismissPlannedStrip}
                className="h-9 w-9 rounded-full flex items-center justify-center text-amber-700/80 dark:text-amber-300/80 hover:text-amber-900 dark:hover:text-amber-100 hover:bg-amber-200/50 dark:hover:bg-amber-800/40 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>

      <Card className="col-span-3 border-none shadow-sm bg-white dark:bg-gray-900">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-lg font-semibold text-gray-900 dark:text-gray-100">Comparativo Mensal</CardTitle>
          <div className="relative">
            <Button 
              variant="ghost" 
              size="icon" 
              onClick={() => setShowFilter(!showFilter)} 
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <Filter className="h-4 w-4" />
            </Button>
            {showFilter && (
              <div className="absolute right-0 mt-2 w-48 bg-white dark:bg-gray-800 rounded-xl shadow-lg border border-gray-100 dark:border-gray-700 z-10 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="py-1">
                  {[3, 6, 12].map((months) => (
                    <button
                      key={months}
                      onClick={() => {
                        setMonthsFilter(months);
                        setShowFilter(false);
                      }}
                      className={`block w-full text-left px-4 py-2.5 text-sm transition-colors ${
                        monthsFilter === months 
                          ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 font-medium' 
                          : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                      }`}
                    >
                      Últimos {months} meses
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="pl-2 pr-3 sm:pl-4 sm:pr-4">
          <div className="h-[280px] sm:h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 20, right: 12, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-gray-200 dark:text-gray-800" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'currentColor', fontSize: 10 }} className="text-gray-500 dark:text-gray-400" dy={10} />
                <YAxis
                  width={56}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={formatCompactCurrencyAxisTick}
                  tick={{ fill: 'currentColor', fontSize: 11 }}
                  className="text-gray-500 dark:text-gray-400"
                  dx={-2}
                />
                <Tooltip
                  formatter={(value: number) => formatCurrency(value)}
                  cursor={{ fill: 'currentColor', opacity: 0.1 }}
                  contentStyle={{ 
                    borderRadius: '12px', 
                    border: 'none', 
                    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)', 
                    backgroundColor: '#FFFFFF',
                    color: '#000000'
                  }}
                  itemStyle={{ color: '#000000' }}
                  labelStyle={{ color: '#000000', fontWeight: 'bold' }}
                />
                <Legend iconType="circle" wrapperStyle={{ paddingTop: '20px' }} />
                <Bar dataKey="Receitas" fill="#059568" radius={[6, 6, 0, 0]} maxBarSize={50} />
                <Bar dataKey="Despesas" fill="#EF4444" radius={[6, 6, 0, 0]} maxBarSize={50} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {isVisibleTime && activeGoals.length > 0 && (
        <div className="space-y-4 pt-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Target className="h-5 w-5 text-[#F59E0B]" />
              <h3 className="text-lg font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">Análise de Meta Diária</h3>
            </div>
            <div className="flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-1 rounded-lg border border-emerald-100 dark:border-emerald-800/50">
              <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase">Em Tempo Real</span>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {activeGoals.map(goal => {
              const vehicle = goal.vehicles;
              const daysInMode = goal.mode === 'weekly' ? 7 : 30;
              const todayStr = format(new Date(), 'yyyy-MM-dd');
              
              // Filter data specifically for today and this vehicle
              const vehicleLancamentosToday = lancamentos.filter(l => l.data?.startsWith(todayStr));

              // 1. Ganho Bruto (Meta vs Real)
              const metaGross = goal.daily_gross_target;
              const realGross = vehicleLancamentosToday
                .filter(l => l.tipo === 'receita' && (!l.vehicle_id || l.vehicle_id === goal.vehicle_id))
                .reduce((acc, l) => acc + Number(l.valor || 0), 0);

              // 2. KM (Meta vs Real)
              const metaKM = goal.km_per_day;
              const realKM = vehicleLancamentosToday
                .filter(l => l.vehicle_id === goal.vehicle_id)
                .reduce((acc, l) => acc + Number(l.km_rodados || 0), 0);

              // 3. Receita/KM (Meta vs Real)
              const metaRevKm = goal.min_price_per_km;
              const realRevKm = realKM > 0 ? realGross / realKM : 0;

              // 4. Custo Estimado (Meta vs Real)
              // Fixed: Pro-rata of Rent, Maint and Other Fixed from Goal
              const dailyRent = (vehicle?.contract_value || 0) / 30;
              const dailyMaint = (vehicle?.maintenance_reserve || 0) / 30;
              const dailyOtherFixed = (goal.other_fixed || 0) / daysInMode;
              const fixedDailyBase = dailyRent + dailyMaint + dailyOtherFixed;
              
              const fuelCostPerKm = goal.consumption > 0 ? goal.fuel_price / goal.consumption : 0;
              
              const metaFuel = metaKM * fuelCostPerKm;
              const metaCost = metaFuel + fixedDailyBase;

              const realFuel = realKM * fuelCostPerKm;
              
              // Real Other Expenses: Today's expenses not related to Fuel/Rent/Maint categories
              const realOtherExpenses = vehicleLancamentosToday.filter(l => {
                if (l.tipo !== 'despesa') return false;
                if (l.vehicle_id && l.vehicle_id !== goal.vehicle_id) return false;
                const catName = l.categorias?.nome?.toLowerCase() || '';
                return !(isEnergyExpenseCategoryName(l.categorias?.nome) || catName.includes('alug') || catName.includes('rent') || catName.includes('manuten') || catName.includes('oficina'));
              }).reduce((acc, l) => acc + Number(l.valor || 0), 0);

              const realCost = realFuel + fixedDailyBase + realOtherExpenses;

              const metaProfit = goal.profit_goal / daysInMode;
              const realProfit = realGross - realCost;

              const hasTodayActivity = vehicleLancamentosToday.some(
                (l) => !l.vehicle_id || l.vehicle_id === goal.vehicle_id,
              );
              const { barColor, barWidth, barLabelPercent } = calculateGoalProgressStatus({
                realGross,
                realTotalCost: realCost,
                profitGoal: metaProfit,
                hasActivity: hasTodayActivity,
              });

              const isExpanded = expandedGoalId === goal.id;
              const isCollapsed = !isExpanded;
              const allGoalsMet = realGross >= metaGross && 
                                 realKM >= metaKM && 
                                 realRevKm >= metaRevKm && 
                                 realCost <= metaCost;

              const goalStart = parseLocalDate(goal.start_date);
              const goalEnd = parseLocalDate(goal.end_date);
              const goalType = goal.mode === 'weekly' ? 'Semanal' : 'Mensal';

              return (
                <Card key={goal.id} className="border-none shadow-md bg-white dark:bg-gray-900 overflow-hidden rounded-3xl relative group">
                  <CardContent className="p-0">
                    {/* Header with Vehicle Info */}
                    <div 
                      className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-800/20 flex items-center justify-between cursor-pointer hover:bg-gray-100/50 dark:hover:bg-gray-800/40 transition-colors gap-2"
                      onClick={() => toggleGoalCollapse(goal.id)}
                    >
                      <div className="flex items-center gap-2 overflow-hidden whitespace-nowrap min-w-0">
                        <Car className="h-4 w-4 text-gray-400 shrink-0" />
                        <span className="text-[10px] sm:text-[11px] font-black text-gray-900 dark:text-gray-100 uppercase tracking-widest truncate">
                          {vehicle?.name}
                          <span className="hidden sm:inline text-gray-400 font-bold ml-1">
                            • {vehicle?.plate}
                          </span>
                          <span className="text-indigo-500 mx-1.5 font-bold">
                            • {goalType}
                          </span>
                          <span className="text-gray-500 font-bold">
                            • {format(goalStart, "dd/MM", { locale: ptBR })}
                            <span className="hidden sm:inline">
                              {' '}até {format(goalEnd, "dd/MM", { locale: ptBR })}
                            </span>
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 ml-2">
                        {isCollapsed ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronUp className="h-4 w-4 text-gray-400" />}
                      </div>
                    </div>

                    {isCollapsed ? (
                      /* Collapsed State with Progress Bar */
                      <div className="px-5 pb-4 pt-1 flex flex-col gap-1.5">
                        <div className="flex justify-between items-center px-1">
                          <span className="text-[9px] font-black uppercase text-gray-400 tracking-wider">Metas</span>
                          <span className={cn("font-black text-[11px]", barColor.replace('bg-', 'text-'))}>
                            <span>{barLabelPercent}%</span>
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-800 overflow-hidden rounded-full">
                          <div 
                            className={cn("h-full transition-all duration-1000", barColor)}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      /* Comparison List (Expanded Only) */
                      <div className="p-5 space-y-6">
                        {/* Metric 5: Lucro Líquido Real */}
                        <div className="space-y-2">
                          <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-1 text-center">Lucro Líquido Real do Dia</p>
                          <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-3 rounded-2xl border border-gray-100 dark:border-gray-800">
                            <div className="flex flex-col">
                              <span className="text-[9px] font-black text-blue-500/70 uppercase">Meta</span>
                              <span className="text-lg font-black text-blue-600 dark:text-blue-400">
                                {formatCurrency(metaProfit)}
                              </span>
                            </div>
                            <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-2" />
                            <div className="flex flex-col text-right">
                              <span className="text-[9px] font-black text-gray-400 uppercase">Realizado</span>
                              <span className={cn(
                                "text-xl font-black",
                                realProfit < 0 
                                  ? "text-red-500" 
                                  : (realProfit >= metaProfit ? "text-emerald-500" : "text-amber-500")
                              )}>
                                {formatCurrency(realProfit)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Metric 1: Ganho Bruto */}
                        <div className="space-y-2">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-1 text-center">Ganho Bruto Diário</p>
                        <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-3 rounded-2xl border border-gray-100 dark:border-gray-800">
                          <div className="flex flex-col">
                            <span className="text-[9px] font-black text-blue-500/70 uppercase">Meta</span>
                            <span className="text-lg font-black text-blue-600 dark:text-blue-400">{formatCurrency(metaGross)}</span>
                          </div>
                          <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-2" />
                          <div className="flex flex-col text-right">
                            <span className="text-[9px] font-black text-gray-400 uppercase">Realizado</span>
                            <span className={cn(
                              "text-xl font-black",
                              realGross >= metaGross ? "text-emerald-500" : "text-amber-500"
                            )}>
                              {formatCurrency(realGross)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Metric 2: Quilometragem */}
                      <div className="space-y-2">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-1 text-center">Quilometragem do Dia</p>
                        <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-3 rounded-2xl border border-gray-100 dark:border-gray-800">
                          <div className="flex flex-col">
                            <span className="text-[9px] font-black text-blue-500/70 uppercase">Meta</span>
                            <span className="text-lg font-black text-blue-600 dark:text-blue-400">{metaKM} KM</span>
                          </div>
                          <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-2" />
                          <div className="flex flex-col text-right">
                            <span className="text-[9px] font-black text-gray-400 uppercase">Realizado</span>
                            <span className={cn(
                              "text-xl font-black",
                              realKM >= metaKM ? "text-emerald-500" : "text-amber-500"
                            )}>
                              {realKM} KM
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Bottom Metrics: Efficiency and Costs */}
                      <div className="space-y-4">
                        {/* Metric 3: Receita/KM */}
                        <div className="space-y-2">
                          <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-1 text-center">Eficiência (Receita por KM)</p>
                          <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-3 rounded-2xl border border-gray-100 dark:border-gray-800">
                            <div className="flex flex-col">
                              <span className="text-[9px] font-black text-blue-500/70 uppercase">Meta</span>
                              <span className="text-lg font-black text-blue-600 dark:text-blue-400">{formatCurrency(metaRevKm)}</span>
                            </div>
                            <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-2" />
                            <div className="flex flex-col text-right">
                              <span className="text-[9px] font-black text-gray-400 uppercase">Realizado</span>
                              <span className={cn(
                                "text-xl font-black",
                                realRevKm >= metaRevKm ? "text-emerald-500" : "text-amber-500"
                              )}>
                                {formatCurrency(realRevKm)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Metric 4: Custo Estimado */}
                        <div className="space-y-2">
                          <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-1 text-center">Custo Estimado Diário</p>
                          <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-3 rounded-2xl border border-gray-100 dark:border-gray-800">
                            <div className="flex flex-col">
                              <span className="text-[9px] font-black text-blue-500/70 uppercase">Meta</span>
                              <span className="text-lg font-black text-blue-600 dark:text-blue-400">{formatCurrency(metaCost)}</span>
                            </div>
                            <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-2" />
                            <div className="flex flex-col text-right">
                              <span className="text-[9px] font-black text-gray-400 uppercase">Realizado</span>
                              <span className="text-xl font-black text-red-500">
                                {formatCurrency(realCost)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Info Footer */}
                      <div className="pt-2 flex justify-between items-center text-[10px] text-gray-400 font-medium italic border-t border-dashed border-gray-100 dark:border-gray-800">
                        <span>Custo Real inclui KM rodada + Pro-rata Aluguel/Manut.</span>
                        <span>{format(new Date(), "HH:mm", { locale: ptBR })}</span>
                      </div>
                    </div>
                  )}
                </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {(isPremium(user) || !hasVehicles) && (
        <div className="flex flex-col sm:flex-row gap-4 pt-4 sm:pt-6">
          <Button 
            onClick={onNavigateToNewVehicle}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-6 rounded-2xl transition-all"
          >
            <Car className="h-5 w-5" />
            Cadastrar novo veículo
          </Button>
          <Button 
            onClick={onNavigateToNewCategory}
            className="w-full flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 text-white font-semibold py-6 rounded-2xl transition-all"
          >
            <Tag className="h-5 w-5" />
            Cadastrar nova categoria
          </Button>
        </div>
      )}

      <div className="pt-2 pb-[20px] space-y-2">
        <a
          href={whatsappReferralUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleIndicateClick}
          data-testid="dashboard-indicar-button"
          className="w-full flex items-center justify-center gap-2 bg-[#25D366] hover:bg-[#128C7E] text-white font-semibold py-4 sm:py-5 px-4 rounded-2xl shadow-sm transition-all active:scale-[0.98]"
        >
          <MessageCircle className="h-5 w-5" />
          <span>Indicar</span>
        </a>
        {referralCopied && (
          <p className="text-xs font-semibold text-center text-emerald-600 dark:text-emerald-400">
            Link de indicação copiado!
          </p>
        )}
      </div>

      <Modal
        isOpen={quickEntryOpen}
        onClose={() => {
          setQuickEntryOpen(false);
          setQuickChargeLocation('street');
          setQuickIsFreeCharge(false);
          setQuickEvKwhStr('');
          setQuickObservacao('');
          setErrorMsg('');
        }}
        title={isQuickVehicleElectric ? 'Registrar Recarga' : 'Registrar Abastecimento'}
        className="max-w-lg"
      >
        <form onSubmit={handleQuickEntry} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-100 dark:border-red-800/50">
              {errorMsg}
            </div>
          )}
          {vehicles.length > 1 && (
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Veículo</label>
              <CustomSelect 
                value={quickVehicleId} 
                onChange={handleQuickVehicleChange}
                options={[
                  { value: '', label: 'Selecione um veículo' },
                  ...vehicles
                    .filter((v) => isVehicleAvailableForNewSelection(v))
                    .map(v => ({ value: v.id, label: `${v.name} (${v.plate})` }))
                ]}
              />
            </div>
          )}

          {isQuickVehicleElectric ? (
            <>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Local da Recarga</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickChargeLocationChange('street')}
                    className={cn(
                      'py-2 px-3 rounded-lg text-sm font-medium border transition-colors cursor-pointer',
                      quickChargeLocation === 'street'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-500 dark:text-emerald-300'
                        : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300',
                    )}
                  >
                    Na Rua (Eletroposto)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickChargeLocationChange('home')}
                    className={cn(
                      'py-2 px-3 rounded-lg text-sm font-medium border transition-colors cursor-pointer',
                      quickChargeLocation === 'home'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-500 dark:text-emerald-300'
                        : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300',
                    )}
                  >
                    Em Casa
                  </button>
                </div>
              </div>

              {quickChargeLocation === 'street' ? (
                <>
                  <div className="flex items-center justify-between p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-900/15 border border-emerald-200/70 dark:border-emerald-800/40">
                    <label htmlFor="quickIsFreeCharge" className="text-sm font-medium text-emerald-900 dark:text-emerald-200 cursor-pointer">
                      Recarga gratuita (R$ 0,00)
                    </label>
                    <input
                      type="checkbox"
                      id="quickIsFreeCharge"
                      checked={quickIsFreeCharge}
                      onChange={(e) => handleQuickFreeChargeToggle(e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Valor Pago (R$)</label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={quickIsFreeCharge ? formatCurrency(0) : quickValueStr}
                        onChange={(e) => setQuickValueStr(formatCurrencyInput(e.target.value))}
                        placeholder="R$ 0,00"
                        disabled={quickIsFreeCharge}
                        required={!quickIsFreeCharge}
                        autoFocus={!quickIsFreeCharge}
                      />
                    </div>

                    {quickIsFreeCharge ? (
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Energia Carregada (kWh)</label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          value={quickEvKwhStr}
                          onChange={(e) => handleQuickEvKwhChange(e.target.value)}
                          placeholder="Ex: 32.5"
                          autoFocus
                        />
                      </div>
                    ) : (
                      preferences.modulo_abastecimento_detalhado && isPremium(user) && (
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Tarifa (R$/kWh)</label>
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={quickPricePerLiterStr}
                            onChange={(e) => handleQuickPricePerUnitChange(e.target.value)}
                            placeholder="R$ 0,00"
                          />
                        </div>
                      )
                    )}
                  </div>

                  {!quickIsFreeCharge && preferences.modulo_abastecimento_detalhado && isPremium(user) && parseCurrency(quickValueStr) > 0 && parseCurrency(quickPricePerLiterStr) > 0 && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                      Energia estimada: {(calculateEnergyAmountFromCost(parseCurrency(quickValueStr), parseCurrency(quickPricePerLiterStr)) ?? 0).toFixed(2)} kWh
                    </p>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="quick-km-ev-street" className="text-sm font-medium text-gray-700 dark:text-gray-300">KM Atual</label>
                      {quickCurrentOdometer > 0 && (
                        <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                          Atual: {quickCurrentOdometer.toLocaleString('pt-BR')} km
                        </span>
                      )}
                    </div>
                    <Input
                      id="quick-km-ev-street"
                      type="number"
                      inputMode="numeric"
                      value={quickKM}
                      onChange={(e) => {
                        setQuickKM(e.target.value);
                        setIsQuickOdometerManuallyEdited(true);
                      }}
                      placeholder={quickCurrentOdometer > 0 ? String(quickCurrentOdometer) : 'Ex: 50000'}
                      required
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Energia Carregada (kWh)</label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        value={quickEvKwhStr}
                        onChange={(e) => handleQuickEvKwhChange(e.target.value)}
                        placeholder="Ex: 35.0"
                        required
                        autoFocus
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Tarifa Residencial (R$/kWh)</label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={quickPricePerLiterStr}
                        onChange={(e) => handleQuickPricePerUnitChange(e.target.value)}
                        placeholder="R$ 0,90"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Custo Estimado (R$)</label>
                      <Input
                        type="text"
                        value={quickValueStr || formatCurrency(0)}
                        disabled
                        className="bg-gray-100 dark:bg-gray-800 font-semibold"
                      />
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        Calculado automaticamente (kWh × tarifa) para fechar com sua fatura mensal.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="quick-km-ev-home" className="text-sm font-medium text-gray-700 dark:text-gray-300">KM Atual</label>
                        {quickCurrentOdometer > 0 && (
                          <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                            Atual: {quickCurrentOdometer.toLocaleString('pt-BR')} km
                          </span>
                        )}
                      </div>
                      <Input
                        id="quick-km-ev-home"
                        type="number"
                        inputMode="numeric"
                        value={quickKM}
                        onChange={(e) => {
                          setQuickKM(e.target.value);
                          setIsQuickOdometerManuallyEdited(true);
                        }}
                        placeholder={quickCurrentOdometer > 0 ? String(quickCurrentOdometer) : 'Ex: 50000'}
                        required
                      />
                    </div>
                  </div>
                </>
              )}

              {preferences.modulo_abastecimento_detalhado && isPremium(user) && (
                <div className="space-y-2 flex items-center pt-2">
                  <input
                    type="checkbox"
                    id="quickIsFullTank"
                    checked={quickIsFullTank}
                    onChange={(e) => setQuickIsFullTank(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                  />
                  <label htmlFor="quickIsFullTank" className="ml-2 text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                    Carga Completa (100%)? (Usado para calcular a média km/kWh)
                  </label>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Valor Pago (R$)</label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={quickValueStr}
                    onChange={(e) => setQuickValueStr(formatCurrencyInput(e.target.value))}
                    placeholder="R$ 0,00"
                    required
                    autoFocus
                  />
                </div>

                {preferences.modulo_abastecimento_detalhado && isPremium(user) && (!quickVehicleId || vehicles.find(v => v.id === quickVehicleId)?.fuel_type === 'flex' || !vehicles.find(v => v.id === quickVehicleId)?.fuel_type) && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Tipo de Combustível</label>
                    <CustomSelect
                      value={quickFuelType || ''}
                      onChange={(val) => setQuickFuelType(val as FuelType)}
                      options={[
                        { value: 'gasolina', label: 'Gasolina' },
                        { value: 'etanol', label: 'Etanol' },
                        { value: 'diesel', label: 'Diesel' },
                        { value: 'gnv', label: 'GNV' },
                      ]}
                      placeholder="Selecione"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {preferences.modulo_abastecimento_detalhado && isPremium(user) && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Preço por Litro</label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={quickPricePerLiterStr}
                      onChange={(e) => setQuickPricePerLiterStr(formatCurrencyInput(e.target.value))}
                      placeholder="R$ 0,00"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="quick-km-fuel" className="text-sm font-medium text-gray-700 dark:text-gray-300">KM Atual</label>
                    {quickCurrentOdometer > 0 && (
                      <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                        Atual: {quickCurrentOdometer.toLocaleString('pt-BR')} km
                      </span>
                    )}
                  </div>
                  <Input
                    id="quick-km-fuel"
                    type="number"
                    inputMode="numeric"
                    value={quickKM}
                    onChange={(e) => {
                      setQuickKM(e.target.value);
                      setIsQuickOdometerManuallyEdited(true);
                    }}
                    placeholder={quickCurrentOdometer > 0 ? String(quickCurrentOdometer) : 'Ex: 50000'}
                    required
                  />
                </div>
              </div>

              {preferences.modulo_abastecimento_detalhado && isPremium(user) && (
                <div className="space-y-2 flex items-center pt-2">
                  <input
                    type="checkbox"
                    id="quickIsFullTank"
                    checked={quickIsFullTank}
                    onChange={(e) => setQuickIsFullTank(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                  />
                  <label htmlFor="quickIsFullTank" className="ml-2 text-sm font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                    Tanque Cheio? (Usado para calcular a média de consumo)
                  </label>
                </div>
              )}
            </>
          )}

          <div className="space-y-2">
            <label htmlFor="quick-observacao" className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Observação (opcional)
            </label>
            <Input
              id="quick-observacao"
              type="text"
              value={quickObservacao}
              onChange={(e) => setQuickObservacao(e.target.value)}
              placeholder={isQuickVehicleElectric ? 'Ex: Eletroposto shopping...' : 'Ex: Posto Shell centro...'}
            />
          </div>

          <div className="pt-2">
            <Button 
              type="submit" 
              disabled={quickLoading}
              className="w-full bg-[#F59E0B] hover:bg-[#D97706] text-white"
            >
              {quickLoading ? 'Salvando...' : (isQuickVehicleElectric ? 'Confirmar Recarga' : 'Confirmar Abastecimento')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={performModalOpen}
        onClose={() => {
          setPerformModalOpen(false);
          setErrorMsg('');
        }}
        title="Realizar Manutenção"
        className="max-w-md"
      >
        <form onSubmit={handleConfirmPerform} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-100 dark:border-red-800/50">
              {errorMsg}
            </div>
          )}
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Veículo e Serviço</label>
            <div className="p-3 bg-gray-50 dark:bg-gray-800 rounded-md border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-700 dark:text-gray-300">
              {performVehicle?.name} - {performManutencao?.tipo}
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Data da Manutenção *</label>
            <Input
              type="date"
              value={performDate}
              onChange={(e) => setPerformDate(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">KM Atual *</label>
            <Input
              type="number"
              inputMode="numeric"
              value={performKm}
              onChange={(e) => setPerformKm(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Valor Gasto (R$) *</label>
            <Input
              type="text"
              inputMode="decimal"
              placeholder="R$ 0,00"
              value={performValueStr}
              onChange={(e) => setPerformValueStr(formatCurrencyInput(e.target.value))}
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Observação</label>
            <Input
              type="text"
              placeholder="Ex: Troca de óleo Motul e filtro"
              value={performObs}
              onChange={(e) => setPerformObs(e.target.value)}
            />
          </div>
          <div className="flex flex-col sm:flex-row justify-end pt-4 gap-2">
            <Button type="button" variant="outline" onClick={() => setPerformModalOpen(false)} className="w-full sm:w-auto">
              Cancelar
            </Button>
            <Button type="submit" disabled={performLoading} className="w-full sm:w-auto bg-[#059568] hover:bg-[#047857] text-white">
              {performLoading ? 'Salvando...' : 'Confirmar e Lançar'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={quickCategoryOpen}
        onClose={() => {
          setQuickCategoryOpen(false);
          setQuickCategoryError('');
        }}
        title="Adicionar Categoria"
        className="max-w-md"
      >
        <form onSubmit={handleQuickCategorySubmit} className="space-y-6">
          {quickCategoryError && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-100 dark:border-red-800/50">
              {quickCategoryError}
            </div>
          )}
          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="quick-category-name" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                Nome da Categoria
              </label>
              <Input
                id="quick-category-name"
                type="text"
                value={quickCategoryName}
                onChange={(e) => setQuickCategoryName(e.target.value)}
                placeholder="Ex: Uber, 99, Alimentação..."
                className="h-12 text-base rounded-xl border-gray-200 dark:border-gray-800"
                required
                autoFocus
              />
              {firstCategorySuggestions.length > 0 && (
                <div className="pt-1 space-y-1.5">
                  <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 block">
                    Sugestões rápidas (Receita):
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {firstCategorySuggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setQuickCategoryName(suggestion);
                          setQuickCategoryType('receita');
                          setQuickCategoryError('');
                        }}
                        className={cn(
                          'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer',
                          quickCategoryName.trim().toLowerCase() === suggestion.toLowerCase() &&
                            quickCategoryType === 'receita'
                            ? 'border-[#10B981] bg-emerald-50 dark:bg-emerald-900/30 text-[#059568] dark:text-[#10B981]'
                            : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 text-gray-700 dark:text-gray-200 hover:border-emerald-300 dark:hover:border-emerald-700',
                        )}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 block">Tipo da Categoria</span>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setQuickCategoryType('despesa')}
                  className={cn(
                    'flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 cursor-pointer',
                    quickCategoryType === 'despesa'
                      ? 'border-[#EF4444] bg-red-50 dark:bg-red-900/20 text-[#EF4444]'
                      : 'border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-500 hover:border-red-200 dark:hover:border-red-900/40',
                  )}
                >
                  <Tag className="h-6 w-6" />
                  <span className="font-bold text-sm">Despesa</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuickCategoryType('receita')}
                  className={cn(
                    'flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 cursor-pointer',
                    quickCategoryType === 'receita'
                      ? 'border-[#10B981] bg-emerald-50 dark:bg-emerald-900/20 text-[#10B981]'
                      : 'border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-500 hover:border-emerald-200 dark:hover:border-emerald-900/40',
                  )}
                >
                  <Tag className="h-6 w-6" />
                  <span className="font-bold text-sm">Receita</span>
                </button>
              </div>
              {!quickCategoryType && <p className="text-[10px] text-red-500 mt-1">* Seleção obrigatória</p>}
            </div>
          </div>
          <div className="flex gap-3 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setQuickCategoryOpen(false)}
              className="flex-1 h-12 rounded-xl text-gray-500"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={quickCategoryLoading || !quickCategoryType}
              className="flex-1 h-12 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-white font-bold"
            >
              {quickCategoryLoading ? 'Salvando...' : 'Criar Categoria'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={saldoHelpOpen}
        onClose={() => setSaldoHelpOpen(false)}
        title="Entenda seu saldo"
      >
        <div data-testid="saldo-help-dialog" className="space-y-2.5 text-sm text-gray-600 dark:text-gray-300">
          <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">Saldo atual</p>
              <strong
                data-testid="saldo-help-saldo-atual"
                className={cn(
                  'tabular-nums text-xs sm:text-sm shrink-0',
                  stats.lucroLiquido >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]',
                )}
              >
                {formatCurrency(stats.lucroLiquido)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              Considera apenas lançamentos <strong>já realizados</strong> no mês. Não inclui previstos.
            </p>
          </div>
          <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">A pagar no mês</p>
              <strong
                data-testid="saldo-help-a-pagar"
                className={cn(
                  'tabular-nums text-xs sm:text-sm shrink-0',
                  stats.despesasPrevistasMes > 0
                    ? 'text-[#EF4444] dark:text-[#F87171]'
                    : 'text-gray-900 dark:text-gray-100',
                )}
              >
                {formatCurrency(stats.despesasPrevistasMes)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              Soma das despesas <strong>previstas</strong> ainda não realizadas neste mês.
            </p>
          </div>
          {stats.receitasPrevistasMes > 0 && (
            <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-gray-900 dark:text-gray-100">A receber no mês</p>
                <strong
                  data-testid="saldo-help-a-receber"
                  className="tabular-nums text-xs sm:text-sm shrink-0 text-[#059568] dark:text-[#10B981]"
                >
                  {formatCurrency(stats.receitasPrevistasMes)}
                </strong>
              </div>
              <p className="text-xs leading-relaxed">
                Soma das receitas <strong>previstas</strong> ainda não realizadas neste mês.
              </p>
            </div>
          )}
          <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">Saldo previsto</p>
              <strong
                data-testid="saldo-help-previsto"
                className={cn(
                  'tabular-nums text-xs sm:text-sm shrink-0',
                  stats.saldoPrevistoMes >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]',
                )}
              >
                {formatCurrency(stats.saldoPrevistoMes)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              Saldo atual somado aos lançamentos <strong>previstos</strong> do mês (a receber menos a pagar).
            </p>
          </div>
          <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">Custo de ter o veículo</p>
              <strong
                data-testid="saldo-help-custo-ter"
                className="tabular-nums text-xs sm:text-sm shrink-0 text-gray-900 dark:text-gray-100"
              >
                {formatCurrency(monthCostBreakdown.custoDeTerTotal)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              Reúne aluguel, parcela de financiamento e seguro lançados no mês.
            </p>
          </div>
          <div className="space-y-1 pb-2 border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">Resultado operacional</p>
              <strong
                data-testid="saldo-help-operacional"
                className={cn(
                  'tabular-nums text-xs sm:text-sm shrink-0',
                  monthCostBreakdown.resultadoOperacional >= 0
                    ? 'text-[#059568] dark:text-[#10B981]'
                    : 'text-[#EF4444] dark:text-[#F87171]',
                )}
              >
                {formatCurrency(monthCostBreakdown.resultadoOperacional)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              É Ganhos menos o custo de rodar (combustível/energia, manutenção e demais despesas operacionais).
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-gray-900 dark:text-gray-100">Resultado final</p>
              <strong
                data-testid="saldo-help-final"
                className={cn(
                  'tabular-nums text-xs sm:text-sm shrink-0',
                  monthCostBreakdown.resultadoFinal >= 0
                    ? 'text-[#059568] dark:text-[#10B981]'
                    : 'text-[#EF4444] dark:text-[#F87171]',
                )}
              >
                {formatCurrency(monthCostBreakdown.resultadoFinal)}
              </strong>
            </div>
            <p className="text-xs leading-relaxed">
              É o resultado operacional descontando o custo de ter o veículo (aluguel, parcela e seguro).
            </p>
          </div>
          <div className="pt-1 flex justify-end">
            <Button
              type="button"
              onClick={() => setSaldoHelpOpen(false)}
              className="h-9 px-4 bg-[#F59E0B] hover:bg-[#D97706] text-white text-xs font-semibold"
            >
              Entendi
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={plannedHelpOpen}
        onClose={() => setPlannedHelpOpen(false)}
        title="Previstos do mês"
      >
        <div data-testid="planned-help-dialog" className="space-y-3 text-sm text-gray-600 dark:text-gray-300">
          <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            Lançamentos previstos ainda não realizados neste mês que compõem a faixa abaixo dos cards.
          </p>

          <div className="space-y-3 max-h-64 overflow-y-auto pr-0.5">
            {sortedPlannedDespesas.length > 0 && (
              <div
                data-testid="planned-help-despesas-section"
                className="space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-gray-100 dark:border-gray-800">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-700 dark:text-gray-200">
                    Despesas previstas
                  </p>
                  <strong
                    data-testid="planned-help-total-a-pagar"
                    className="tabular-nums text-xs font-semibold text-[#EF4444] dark:text-[#F87171]"
                  >
                    {formatCurrency(stats.despesasPrevistasMes)}
                  </strong>
                </div>
                <div className="space-y-1.5">
                  {sortedPlannedDespesas.map((item) => {
                    const label =
                      item.observacao?.trim() ||
                      item.categorias?.nome ||
                      categorias.find((c) => c.id === item.categoria_id)?.nome ||
                      'Despesa prevista';
                    return (
                      <div
                        key={item.id}
                        data-testid={`planned-help-item-${item.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 dark:bg-gray-800/60 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                            {label}
                          </p>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                            Vence em {format(parseLocalDate(item.data), 'dd/MM/yyyy')}
                          </p>
                        </div>
                        <span className="font-semibold text-[#EF4444] dark:text-[#F87171] shrink-0 tabular-nums">
                          {formatCurrency(item.valor)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {sortedPlannedReceitas.length > 0 && (
              <div
                data-testid="planned-help-receitas-section"
                className="space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-gray-100 dark:border-gray-800">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-700 dark:text-gray-200">
                    Receitas previstas
                  </p>
                  <strong
                    data-testid="planned-help-total-a-receber"
                    className="tabular-nums text-xs font-semibold text-[#059568] dark:text-[#10B981]"
                  >
                    {formatCurrency(stats.receitasPrevistasMes)}
                  </strong>
                </div>
                <div className="space-y-1.5">
                  {sortedPlannedReceitas.map((item) => {
                    const label =
                      item.observacao?.trim() ||
                      item.categorias?.nome ||
                      categorias.find((c) => c.id === item.categoria_id)?.nome ||
                      'Receita prevista';
                    return (
                      <div
                        key={item.id}
                        data-testid={`planned-help-item-${item.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 dark:bg-gray-800/60 px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                            {label}
                          </p>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                            Previsto em {format(parseLocalDate(item.data), 'dd/MM/yyyy')}
                          </p>
                        </div>
                        <span className="font-semibold text-[#059568] dark:text-[#10B981] shrink-0 tabular-nums">
                          {formatCurrency(item.valor)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-gray-100 dark:border-gray-800 space-y-1">
            {(stats.despesasPrevistasMes > 0 || stats.receitasPrevistasMes === 0) && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-gray-600 dark:text-gray-400">Total a pagar</span>
                <strong className="tabular-nums text-[#EF4444] dark:text-[#F87171]">
                  {formatCurrency(stats.despesasPrevistasMes)}
                </strong>
              </div>
            )}
            {stats.receitasPrevistasMes > 0 && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-gray-600 dark:text-gray-400">Total a receber</span>
                <strong className="tabular-nums text-[#059568] dark:text-[#10B981]">
                  {formatCurrency(stats.receitasPrevistasMes)}
                </strong>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs pt-1">
              <span className="font-semibold text-gray-900 dark:text-gray-100">Saldo previsto</span>
              <strong
                data-testid="planned-help-saldo-previsto"
                className={cn(
                  'tabular-nums font-semibold',
                  stats.saldoPrevistoMes >= 0
                    ? 'text-[#059568] dark:text-[#10B981]'
                    : 'text-[#EF4444] dark:text-[#F87171]',
                )}
              >
                {formatCurrency(stats.saldoPrevistoMes)}
              </strong>
            </div>
          </div>

          <div className="pt-1 flex justify-end">
            <Button
              type="button"
              onClick={() => setPlannedHelpOpen(false)}
              className="h-9 px-4 bg-[#F59E0B] hover:bg-[#D97706] text-white text-xs font-semibold"
              data-testid="planned-help-close-button"
            >
              Fechar
            </Button>
          </div>
        </div>
      </Modal>

      <PremiumModal
        isOpen={isPremiumModalOpen}
        onClose={() => setIsPremiumModalOpen(false)}
        featureName={premiumFeatureName}
        user={user}
      />
    </div>
  );
}
