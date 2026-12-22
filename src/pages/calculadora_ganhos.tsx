import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Vehicle, Lancamento, User, CalculatorGoal, VehicleInsurance } from '@/types';
import { Calculator, ChevronLeft, X, DollarSign, Target, TrendingUp, CheckCircle2, Trash2, Calendar as CalendarIcon, History, ArrowRight, Wallet, Fuel, Car, ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { formatCurrency, formatCurrencyInput, parseCurrency, getMostUsedVehicleId, cn } from '@/lib/utils';
import { addDoc, collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { docToCalculatorGoal } from '@/lib/firestoreHelpers';
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, isWithinInterval, addDays, startOfDay, endOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Modal } from '@/components/ui/modal';
import {
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  DEFAULT_EV_ENERGY_RATE,
  isElectricVehicle,
  isEnergyExpenseCategoryName,
} from '@/lib/vehicleEnergy';
import { calculateVehicleConsumption } from '@/lib/vehicleConsumption';
import {
  calculateGoalProgressStatus,
  calculateSimulationMetrics,
  convertMonthlyToPeriodCost,
  convertWeeklyToPeriodCost,
  DEFAULT_MONTHLY_DEPRECIATION_PERCENT,
  getGoalPeriodSummary,
  resolveFlexFuelDefaults,
  resolveGoalSnapshotTrackingCosts,
  resolveVehicleCostDefaults,
  resolveVehicleInsuranceMonthlyCost,
  type CalcMode,
} from '@/lib/calculatorGoal';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';
import { isPlannedLancamento } from '@/lib/plannedTransactions';

type SimulatedFlexFuel = 'gasolina' | 'etanol';

function parsePercentInput(raw: string): number {
  const cleaned = (raw || '').replace(',', '.').trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : 0;
}

function formatPercentInput(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
  return String(safe).replace('.', ',');
}

function formatPlainNumber(value: number, maxDecimals = 2): string {
  return value.toFixed(maxDecimals).replace(/\.?0+$/, '').replace('.', ',');
}

interface CalculadoraGanhosProps {
  user: User;
  vehicles: Vehicle[];
  lancamentos: Lancamento[];
  insurances?: VehicleInsurance[];
  onBack: () => void;
  onBackToHome: () => void;
  onGoalsChange?: () => void | Promise<void>;
}

export function CalculadoraGanhos({ 
  user, 
  vehicles, 
  lancamentos,
  insurances = [],
  onBack, 
  onBackToHome,
  onGoalsChange,
}: CalculadoraGanhosProps) {
  const [calcMode, setCalcMode] = useState<CalcMode>('weekly');
  const [calcVehicleId, setCalcVehicleId] = useState('');
  const [calcDaysPerWeek, setCalcDaysPerWeek] = useState('');
  const [calcKmPerDay, setCalcKmPerDay] = useState('');
  const [calcProfitGoal, setCalcProfitGoal] = useState('');
  const [calcFuelPrice, setCalcFuelPrice] = useState('');
  const [calcConsumption, setCalcConsumption] = useState('');
  const [calcOtherFixed, setCalcOtherFixed] = useState('');
  const [calcVehicleCost, setCalcVehicleCost] = useState('');
  const [calcVehicleCostManuallyEdited, setCalcVehicleCostManuallyEdited] = useState(false);
  const [calcInsuranceCost, setCalcInsuranceCost] = useState('');
  const [calcInsuranceCostManuallyEdited, setCalcInsuranceCostManuallyEdited] = useState(false);
  const [calcDepreciationPercent, setCalcDepreciationPercent] = useState(
    formatPercentInput(DEFAULT_MONTHLY_DEPRECIATION_PERCENT),
  );
  const [calcMaintenanceReserve, setCalcMaintenanceReserve] = useState('');
  const [calcFlexFuel, setCalcFlexFuel] = useState<SimulatedFlexFuel>('gasolina');
  const [flexInputs, setFlexInputs] = useState<
    Record<SimulatedFlexFuel, { price: string; consumption: string }>
  >({
    gasolina: { price: '', consumption: '' },
    etanol: { price: '', consumption: '' },
  });
  
  const [goals, setGoals] = useState<CalculatorGoal[]>([]);
  const [loadingGoals, setLoadingGoals] = useState(true);
  const [isActivating, setIsActivating] = useState(false);
  const [isDateModalOpen, setIsDateModalOpen] = useState(false);
  const [selectedGoalDate, setSelectedGoalDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [expandedSection, setExpandedSection] = useState<string | null>('calculator');
  const [goalToDelete, setGoalToDelete] = useState<CalculatorGoal | null>(null);
  const [deletingGoal, setDeletingGoal] = useState(false);

  const toggleCalculator = () => {
    setExpandedSection(prev => prev === 'calculator' ? null : 'calculator');
  };

  const toggleGoalMinimized = (goalId: string) => {
    setExpandedSection(prev => prev === goalId ? null : goalId);
  };

  const mostUsedVehicleId = useMemo(() => getMostUsedVehicleId(vehicles, lancamentos), [vehicles, lancamentos]);

  const fetchGoals = async () => {
    if (!user.id) {
      setLoadingGoals(false);
      return;
    }
    try {
      let snap;
      try {
        snap = await getDocs(query(collection(db, 'calculator_goals'), where('user_id', '==', user.id), limit(100)));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'calculator_goals');
      }
      const vehMap = new Map(vehicles.map((v) => [v.id, v]));
      const list = (snap?.docs || [])
        .map((d) => {
          const goal = docToCalculatorGoal(d.id, d.data());
          goal.vehicles = vehMap.get(goal.vehicle_id);
          return goal;
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      setGoals(list);
    } catch {
      setErrorMsg('Erro ao carregar metas.');
    } finally {
      setLoadingGoals(false);
    }
  };

  useEffect(() => {
    void fetchGoals();
  }, [user.id, vehicles]);

  const handleActivateGoal = async () => {
    if (!calculatorResults || !calcVehicleId) return;

    setErrorMsg('');
    setSuccessMsg('');

    const periodSummary = getGoalPeriodSummary(selectedGoalDate, calcMode);
    if (!periodSummary) {
      setErrorMsg('Data de início inválida.');
      return;
    }

    setIsActivating(true);

    const parsedVehicleCost = Math.max(0, calculatorResults.vehicleCostPeriod);
    const parsedInsuranceCost = Math.max(0, calculatorResults.insuranceCostPeriod);
    const parsedMaintenanceReserve = Math.max(0, calculatorResults.maintenanceCostPerKm);
    const parsedBreakEven = Math.max(0, calculatorResults.breakEvenPricePerKm);
    const parsedTarget = Math.max(0, calculatorResults.targetPricePerKm);
    const simulatedFuelType =
      selectedCalcVehicle?.fuel_type === 'flex'
        ? calcFlexFuel
        : selectedCalcVehicle?.fuel_type &&
            ['gasolina', 'etanol', 'diesel', 'gnv', 'eletrico'].includes(selectedCalcVehicle.fuel_type)
          ? selectedCalcVehicle.fuel_type
          : undefined;

    const goalPayload: Record<string, unknown> = {
      user_id: user.id,
      vehicle_id: calcVehicleId,
      mode: calcMode,
      days_per_week: Math.max(0, Number(calcDaysPerWeek.replace(',', '.')) || 0),
      km_per_day: Math.max(0, Number(calcKmPerDay.replace(',', '.')) || 0),
      profit_goal: parseCurrency(calcProfitGoal) || 0,
      fuel_price: Math.max(0, parseCurrency(calcFuelPrice) || 0),
      consumption: Math.max(0, Number(calcConsumption.replace(',', '.')) || 0),
      other_fixed: Math.max(0, parseCurrency(calcOtherFixed) || 0),
      min_price_per_km: parsedTarget,
      total_revenue_needed: Math.max(0, calculatorResults.totalRevenueNeeded),
      daily_gross_target: Math.max(0, calculatorResults.dailyGrossTarget),
      start_date: periodSummary.startDateStr,
      end_date: periodSummary.endDateStr,
      ownership_type_snapshot: vehicleCostDefaults?.ownershipType,
      vehicle_cost_period: parsedVehicleCost,
      insurance_cost_period: parsedInsuranceCost,
      maintenance_reserve_per_km: parsedMaintenanceReserve,
      break_even_price_per_km: parsedBreakEven,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (vehicleCostDefaults?.ownershipType === 'paid_off') {
      goalPayload.depreciation_percent = parsePercentInput(calcDepreciationPercent);
    }
    if (simulatedFuelType) {
      goalPayload.fuel_type_simulated = simulatedFuelType;
    }
    if (goalPayload.ownership_type_snapshot === undefined) {
      delete goalPayload.ownership_type_snapshot;
    }

    try {
      let createdGoalId = '';
      try {
        const docRef = await addDoc(collection(db, 'calculator_goals'), goalPayload);
        createdGoalId = docRef.id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'calculator_goals');
      }

      if (createdGoalId) {
        const createdGoal: CalculatorGoal = {
          id: createdGoalId,
          ...(goalPayload as Omit<CalculatorGoal, 'id' | 'created_at' | 'vehicles'>),
          created_at: new Date().toISOString(),
        };
        setGoals((prev) => [createdGoal, ...prev.filter((g) => g.id !== createdGoal.id)]);
        notifyFinancePatch(user.id, {
          collection: 'calculatorGoals',
          op: 'upsert',
          item: createdGoal,
        });
      }

      setSuccessMsg('Meta ativada com sucesso!');
      showAppToast('Meta salva!');
      setIsDateModalOpen(false);
      await fetchGoals();
      if (onGoalsChange) void onGoalsChange();

      setTimeout(() => setSuccessMsg(''), 3000);
    } catch {
      setErrorMsg('Erro ao ativar meta.');
    } finally {
      setIsActivating(false);
    }
  };

  const handleConfirmDeleteGoal = async () => {
    if (!goalToDelete || deletingGoal) return;
    setDeletingGoal(true);
    setErrorMsg('');
    try {
      const removedId = goalToDelete.id;
      try {
        await deleteDoc(doc(db, 'calculator_goals', removedId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `calculator_goals/${removedId}`);
      }
      setGoals((prev) => prev.filter((g) => g.id !== removedId));
      notifyFinancePatch(user.id, {
        collection: 'calculatorGoals',
        op: 'delete',
        id: removedId,
      });
      if (expandedSection === removedId) {
        setExpandedSection('calculator');
      }
      setGoalToDelete(null);
      setSuccessMsg('Meta excluída com sucesso.');
      showAppToast('Meta excluída!');
      if (onGoalsChange) void onGoalsChange();
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch {
      setErrorMsg('Erro ao excluir meta.');
    } finally {
      setDeletingGoal(false);
    }
  };

  useEffect(() => {
    if (!calcVehicleId && vehicles.length > 0) {
      setCalcVehicleId(mostUsedVehicleId);
    }
  }, [vehicles, mostUsedVehicleId]);

  const selectedCalcVehicle = useMemo(
    () => vehicles.find((v) => v.id === calcVehicleId) || null,
    [vehicles, calcVehicleId],
  );
  const isCalcVehicleElectric = isElectricVehicle(selectedCalcVehicle);
  const isCalcVehicleFlex = selectedCalcVehicle?.fuel_type === 'flex';
  const vehicleCostDefaults = useMemo(() => {
    if (!selectedCalcVehicle) return null;
    return resolveVehicleCostDefaults(
      selectedCalcVehicle,
      calcMode,
      parsePercentInput(calcDepreciationPercent),
    );
  }, [selectedCalcVehicle, calcMode, calcDepreciationPercent]);

  const activeVehicleInsuranceInfo = useMemo(
    () => resolveVehicleInsuranceMonthlyCost(insurances, calcVehicleId),
    [insurances, calcVehicleId],
  );
  const hasActiveVehicleInsurance = Boolean(activeVehicleInsuranceInfo.insurance);

  const calculatorResults = useMemo(() => {
    if (!calcVehicleId || !selectedCalcVehicle) return null;

    const days = Number(calcDaysPerWeek.replace(',', '.')) || 0;
    const kmPerDay = Number(calcKmPerDay.replace(',', '.')) || 0;
    const profitGoal = parseCurrency(calcProfitGoal) || 0;
    const fuelPrice = parseCurrency(calcFuelPrice) || 0;
    const consumption = Number(calcConsumption.replace(',', '.')) || 0;
    const otherFixedMonthly = parseCurrency(calcOtherFixed) || 0;
    const vehicleCostPeriod = parseCurrency(calcVehicleCost) || 0;
    const insuranceCostPeriod = hasActiveVehicleInsurance ? parseCurrency(calcInsuranceCost) || 0 : 0;
    const maintenanceReservePerKm = parseCurrency(calcMaintenanceReserve) || 0;

    return calculateSimulationMetrics({
      mode: calcMode,
      days,
      kmPerDay,
      profitGoal,
      fuelPrice,
      consumption,
      vehicleCostPeriod,
      insuranceCostPeriod,
      maintenanceReservePerKm,
      otherFixedMonthly,
    });
  }, [
    calcVehicleId,
    selectedCalcVehicle,
    calcDaysPerWeek,
    calcKmPerDay,
    calcProfitGoal,
    calcFuelPrice,
    calcConsumption,
    calcOtherFixed,
    calcVehicleCost,
    calcInsuranceCost,
    hasActiveVehicleInsurance,
    calcMaintenanceReserve,
    calcMode,
  ]);

  const selectedGoalPeriod = useMemo(
    () => getGoalPeriodSummary(selectedGoalDate, calcMode),
    [selectedGoalDate, calcMode],
  );

  const handleModeChange = (nextMode: CalcMode) => {
    if (nextMode === calcMode) return;
    setCalcMode(nextMode);
    setCalcDaysPerWeek(nextMode === 'weekly' ? '5' : '22');

    if (calcVehicleCostManuallyEdited) {
      const currentValue = parseCurrency(calcVehicleCost) || 0;
      const converted =
        calcMode === 'weekly'
          ? convertWeeklyToPeriodCost(currentValue, 'monthly')
          : convertMonthlyToPeriodCost(currentValue, 'weekly');
      setCalcVehicleCost(formatCurrency(converted));
    } else if (selectedCalcVehicle) {
      const nextDefaults = resolveVehicleCostDefaults(
        selectedCalcVehicle,
        nextMode,
        parsePercentInput(calcDepreciationPercent),
      );
      setCalcVehicleCost(formatCurrency(nextDefaults.periodValue));
    }

    if (hasActiveVehicleInsurance) {
      if (calcInsuranceCostManuallyEdited) {
        const currentIns = parseCurrency(calcInsuranceCost) || 0;
        const convertedIns =
          calcMode === 'weekly'
            ? convertWeeklyToPeriodCost(currentIns, 'monthly')
            : convertMonthlyToPeriodCost(currentIns, 'weekly');
        setCalcInsuranceCost(formatCurrency(convertedIns));
      } else {
        setCalcInsuranceCost(
          formatCurrency(convertMonthlyToPeriodCost(activeVehicleInsuranceInfo.amount, nextMode)),
        );
      }
    }
  };

  const handleSwitchFlexFuel = (nextFuel: SimulatedFlexFuel) => {
    if (nextFuel === calcFlexFuel) return;
    const nextSlot = flexInputs[nextFuel];
    setFlexInputs((prev) => ({
      ...prev,
      [calcFlexFuel]: {
        price: calcFuelPrice,
        consumption: calcConsumption,
      },
    }));
    setCalcFuelPrice(nextSlot.price);
    setCalcConsumption(nextSlot.consumption);
    setCalcFlexFuel(nextFuel);
  };

  const lastAutoFillKeyRef = useRef<string | null>(null);
  const prevVehicleIdRef = useRef<string | null>(null);

  // Auto-pull vehicle analysis when vehicle or its active goal changes
  useEffect(() => {
    if (!calcVehicleId) return;

    const vehicle = vehicles.find(v => v.id === calcVehicleId);
    if (!vehicle) return;

    const isEv = isElectricVehicle(vehicle);
    const isFlex = vehicle.fuel_type === 'flex';

    // Auto-set fields from last active goal if exists for this vehicle
    const activeGoals = goals.filter(g => {
      if (!g.end_date || g.vehicle_id !== calcVehicleId) return false;
      const end = endOfDay(new Date(g.end_date + 'T23:59:59'));
      return end >= startOfDay(new Date());
    });

    // Sort descending by creation to get the most recent active goal
    const lastActiveGoal = activeGoals.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];

    const autoFillKey = `${calcVehicleId}|${lastActiveGoal?.id || 'none'}`;
    if (lastAutoFillKeyRef.current === autoFillKey) {
      return;
    }
    const isVehicleSwitch = prevVehicleIdRef.current !== null && prevVehicleIdRef.current !== calcVehicleId;
    prevVehicleIdRef.current = calcVehicleId;
    lastAutoFillKeyRef.current = autoFillKey;

    const targetMode: CalcMode = isVehicleSwitch
      ? calcMode
      : lastActiveGoal
        ? lastActiveGoal.mode
        : calcMode;
    const depPercentNum =
      lastActiveGoal?.depreciation_percent !== undefined
        ? lastActiveGoal.depreciation_percent
        : DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
    const depPercentStr = formatPercentInput(depPercentNum);

    const defaults = resolveVehicleCostDefaults(vehicle, targetMode, depPercentNum);
    const insDefaults = resolveVehicleInsuranceMonthlyCost(insurances, calcVehicleId);
    setCalcDepreciationPercent(depPercentStr);
    setCalcVehicleCostManuallyEdited(false);
    setCalcInsuranceCostManuallyEdited(false);
    const insPeriodVal = insDefaults.insurance
      ? convertMonthlyToPeriodCost(insDefaults.amount, targetMode)
      : 0;
    setCalcInsuranceCost(insDefaults.insurance ? formatCurrency(insPeriodVal) : '');

    // Find fuel/energy entries for this vehicle
    const vLancamentos = lancamentos.filter(l => l.vehicle_id === calcVehicleId);

    if (isFlex) {
      const flexDefaults = resolveFlexFuelDefaults(vehicle, vLancamentos);
      const nextFlexInputs: Record<SimulatedFlexFuel, { price: string; consumption: string }> = {
        gasolina: {
          price: flexDefaults.gasolina.price ? formatCurrency(flexDefaults.gasolina.price) : '',
          consumption: flexDefaults.gasolina.consumption ? formatPlainNumber(flexDefaults.gasolina.consumption) : '',
        },
        etanol: {
          price: flexDefaults.etanol.price ? formatCurrency(flexDefaults.etanol.price) : '',
          consumption: flexDefaults.etanol.consumption ? formatPlainNumber(flexDefaults.etanol.consumption) : '',
        },
      };
      const goalSimFuel: SimulatedFlexFuel =
        lastActiveGoal?.fuel_type_simulated === 'etanol' ? 'etanol' : 'gasolina';

      if (lastActiveGoal) {
        if (lastActiveGoal.fuel_price > 0) {
          nextFlexInputs[goalSimFuel].price = formatCurrency(lastActiveGoal.fuel_price);
        }
        if (lastActiveGoal.consumption > 0) {
          nextFlexInputs[goalSimFuel].consumption = formatPlainNumber(lastActiveGoal.consumption);
        }
      }

      setFlexInputs(nextFlexInputs);
      setCalcFlexFuel(goalSimFuel);
      setCalcFuelPrice(nextFlexInputs[goalSimFuel].price);
      setCalcConsumption(nextFlexInputs[goalSimFuel].consumption);
    } else {
      const sortedFuelEntries = vLancamentos
        .filter(l => l.tipo === 'despesa' && l.fuel_liters && l.fuel_liters > 0 && l.odometer)
        .sort((a, b) => a.odometer! - b.odometer!);

      const fuelEntries = [...sortedFuelEntries]
        .sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());

      let resolvedPriceApplied = false;
      let resolvedConsumptionApplied = false;

      if (fuelEntries.length > 0) {
        // Last fuel/energy price
        const pricedEntry = fuelEntries.find(l => l.fuel_price_per_liter && l.fuel_price_per_liter > 0);
        if (pricedEntry?.fuel_price_per_liter) {
          setCalcFuelPrice(formatCurrency(pricedEntry.fuel_price_per_liter));
          resolvedPriceApplied = true;
        }

        // Average consumption calculation
        const { mediaKmL } = calculateVehicleConsumption(vehicle, vLancamentos);

        if (Number(mediaKmL) > 0) {
          setCalcConsumption(mediaKmL.replace('.', ','));
          resolvedConsumptionApplied = true;
        }
      }

      if (isEv) {
        if (!resolvedPriceApplied) {
          const rate = vehicle.home_energy_rate && vehicle.home_energy_rate > 0
            ? vehicle.home_energy_rate
            : DEFAULT_EV_ENERGY_RATE;
          setCalcFuelPrice(formatCurrency(rate));
        }
        if (!resolvedConsumptionApplied) {
          setCalcConsumption(DEFAULT_EV_EFFICIENCY_KM_PER_KWH.toFixed(2).replace('.', ','));
        }
      }
    }

    if (isVehicleSwitch) {
      // Keep user's simulation parameters (mode, days, km, profit goal, other fixed costs)
      setCalcVehicleCost(formatCurrency(defaults.periodValue));
      setCalcMaintenanceReserve(formatCurrency(defaults.defaultMaintenanceReservePerKm));
    } else if (lastActiveGoal) {
      setCalcMode(lastActiveGoal.mode);
      setCalcDaysPerWeek(lastActiveGoal.days_per_week.toString().replace('.', ','));
      setCalcKmPerDay(lastActiveGoal.km_per_day.toString().replace('.', ','));
      setCalcProfitGoal(formatCurrency(lastActiveGoal.profit_goal));
      setCalcOtherFixed(formatCurrency(lastActiveGoal.other_fixed || 0));
      setCalcVehicleCost(
        formatCurrency(
          lastActiveGoal.vehicle_cost_period !== undefined
            ? lastActiveGoal.vehicle_cost_period
            : defaults.periodValue,
        ),
      );
      if (insDefaults.insurance) {
        setCalcInsuranceCost(
          formatCurrency(
            lastActiveGoal.insurance_cost_period !== undefined
              ? lastActiveGoal.insurance_cost_period
              : insPeriodVal,
          ),
        );
      }
      setCalcMaintenanceReserve(
        formatCurrency(
          lastActiveGoal.maintenance_reserve_per_km !== undefined
            ? lastActiveGoal.maintenance_reserve_per_km
            : defaults.defaultMaintenanceReservePerKm,
        ),
      );
    } else {
      setCalcDaysPerWeek('');
      setCalcKmPerDay('');
      setCalcProfitGoal('');
      setCalcOtherFixed('');
      setCalcVehicleCost(formatCurrency(defaults.periodValue));
      setCalcMaintenanceReserve(formatCurrency(defaults.defaultMaintenanceReservePerKm));
    }
  }, [calcVehicleId, vehicles, lancamentos, goals, insurances]);

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={onBack}
            className="h-10 w-10 p-0 rounded-full hover:bg-white dark:hover:bg-gray-800"
          >
            <ChevronLeft className="h-6 w-6 text-gray-600 dark:text-gray-400" />
          </Button>
          <div>
            <h2 className="text-xl font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">
              Calculadora de Ganhos e Metas
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Planeje sua meta e custos</p>
          </div>
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          onClick={onBackToHome}
          className="h-10 w-10 p-0 rounded-full hover:bg-red-50 dark:hover:bg-red-950/20 text-gray-400 hover:text-red-500 transition-colors"
        >
          <X className="h-6 w-6" />
        </Button>
      </div>

      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden rounded-3xl">
        <div 
          className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          onClick={toggleCalculator}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl">
              <Calculator className="h-5 w-5 text-indigo-500 dark:text-indigo-400" />
            </div>
            <h3 className="font-bold text-gray-900 dark:text-white">Nova Simulação</h3>
          </div>
          <Button variant="ghost" size="sm" className="text-gray-400 dark:text-gray-500 hover:text-gray-900">
            {expandedSection !== 'calculator' ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
          </Button>
        </div>
        
        {expandedSection === 'calculator' && (
          <CardContent className="p-4 sm:p-6 animate-in fade-in slide-in-from-top-2 duration-200">
            {/* Mode Toggle */}
            <div className="flex p-1 bg-gray-100 dark:bg-gray-800 rounded-2xl w-full max-w-xs mx-auto mb-8">
            <button
              type="button"
              onClick={() => handleModeChange('weekly')}
              className={`flex-1 py-3 text-sm font-bold rounded-xl transition-all ${
                calcMode === 'weekly' 
                  ? 'bg-white dark:bg-gray-700 text-emerald-600 dark:text-emerald-400 shadow-sm' 
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
            >
              Semanal
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('monthly')}
              className={`flex-1 py-3 text-sm font-bold rounded-xl transition-all ${
                calcMode === 'monthly' 
                  ? 'bg-white dark:bg-gray-700 text-emerald-600 dark:text-emerald-400 shadow-sm' 
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
            >
              Mensal
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Inputs */}
            <div className="space-y-4">
              {vehicles.length > 1 && (
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Veículo para Análise</label>
                  <CustomSelect
                    value={calcVehicleId}
                    onChange={setCalcVehicleId}
                    placeholder="Selecione um veículo"
                    options={vehicles.map(v => ({ value: v.id, label: `${v.name} (${v.plate})` }))}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    Dias de Trabalho / {calcMode === 'weekly' ? 'Semana' : 'Mês'}
                  </label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={calcDaysPerWeek}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9,]/g, '');
                      setCalcDaysPerWeek(val);
                    }}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Meta KM / Dia</label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={calcKmPerDay}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9,]/g, '');
                      setCalcKmPerDay(val);
                    }}
                    placeholder="0"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Meta de Lucro Líquido / {calcMode === 'weekly' ? 'Semana' : 'Mês'}
                </label>
                <Input
                  type="text"
                  inputMode="decimal"
                  value={calcProfitGoal}
                  onChange={(e) => setCalcProfitGoal(formatCurrencyInput(e.target.value))}
                  placeholder="R$ 0,00"
                />
              </div>

              {isCalcVehicleFlex && (
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    Simular Combustível (Flex)
                  </label>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl">
                    <button
                      type="button"
                      data-testid="flex-fuel-gasolina"
                      onClick={() => handleSwitchFlexFuel('gasolina')}
                      className={`py-2 px-3 text-xs font-bold rounded-lg transition-all ${
                        calcFlexFuel === 'gasolina'
                          ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-400 shadow-sm'
                          : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
                      }`}
                    >
                      Gasolina
                    </button>
                    <button
                      type="button"
                      data-testid="flex-fuel-etanol"
                      onClick={() => handleSwitchFlexFuel('etanol')}
                      className={`py-2 px-3 text-xs font-bold rounded-lg transition-all ${
                        calcFlexFuel === 'etanol'
                          ? 'bg-white dark:bg-gray-700 text-emerald-600 dark:text-emerald-400 shadow-sm'
                          : 'text-gray-500 hover:text-gray-700 dark:text-gray-400'
                      }`}
                    >
                      Etanol
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {isCalcVehicleElectric
                      ? 'Tarifa Energia (R$/kWh)'
                      : isCalcVehicleFlex
                        ? `Preço ${calcFlexFuel === 'etanol' ? 'Etanol' : 'Gasolina'} (L)`
                        : 'Preço Combustível (L)'}
                  </label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    data-testid="calc-fuel-price-input"
                    value={calcFuelPrice}
                    onChange={(e) => {
                      const formatted = formatCurrencyInput(e.target.value);
                      setCalcFuelPrice(formatted);
                      if (isCalcVehicleFlex) {
                        setFlexInputs((prev) => ({
                          ...prev,
                          [calcFlexFuel]: { ...prev[calcFlexFuel], price: formatted },
                        }));
                      }
                    }}
                    placeholder="R$ 0,00"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {isCalcVehicleElectric
                      ? 'Consumo (KM/kWh)'
                      : isCalcVehicleFlex
                        ? `Consumo ${calcFlexFuel === 'etanol' ? 'Etanol' : 'Gasolina'} (KM/L)`
                        : 'Consumo (KM/L)'}
                  </label>
                  <Input
                    type="text"
                    inputMode="decimal"
                    data-testid="calc-consumption-input"
                    value={calcConsumption}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9,]/g, '');
                      setCalcConsumption(val);
                      if (isCalcVehicleFlex) {
                        setFlexInputs((prev) => ({
                          ...prev,
                          [calcFlexFuel]: { ...prev[calcFlexFuel], consumption: val },
                        }));
                      }
                    }}
                    placeholder="0,0"
                  />
                </div>
              </div>

              {vehicleCostDefaults && (
                <div className="space-y-2 p-3.5 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className={vehicleCostDefaults.isEstimatedDepreciation ? 'space-y-1.5' : 'space-y-1.5 sm:col-span-2'}>
                      <label
                        htmlFor="calc-vehicle-cost"
                        className="text-sm font-medium text-gray-700 dark:text-gray-300"
                      >
                        {vehicleCostDefaults.fieldLabel}
                      </label>
                      <Input
                        id="calc-vehicle-cost"
                        type="text"
                        inputMode="decimal"
                        data-testid="calc-vehicle-cost-input"
                        value={calcVehicleCost}
                        onChange={(e) => {
                          setCalcVehicleCost(formatCurrencyInput(e.target.value));
                          setCalcVehicleCostManuallyEdited(true);
                        }}
                        placeholder="R$ 0,00"
                      />
                    </div>

                    {vehicleCostDefaults.isEstimatedDepreciation && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="calc-depreciation-percent"
                          className="text-sm font-medium text-gray-700 dark:text-gray-300"
                        >
                          Depreciação mensal (%)
                        </label>
                        <Input
                          id="calc-depreciation-percent"
                          type="text"
                          inputMode="decimal"
                          data-testid="calc-depreciation-percent-input"
                          value={calcDepreciationPercent}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9,]/g, '');
                            setCalcDepreciationPercent(val);
                            setCalcVehicleCostManuallyEdited(false);
                            if (selectedCalcVehicle) {
                              const updated = resolveVehicleCostDefaults(
                                selectedCalcVehicle,
                                calcMode,
                                parsePercentInput(val),
                              );
                              setCalcVehicleCost(formatCurrency(updated.periodValue));
                            }
                          }}
                          placeholder="1"
                        />
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                    {vehicleCostDefaults.helperText}
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="calc-maintenance-reserve"
                  className="text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Reserva de manutenção (R$/km)
                </label>
                <Input
                  id="calc-maintenance-reserve"
                  type="text"
                  inputMode="decimal"
                  data-testid="calc-maintenance-reserve-input"
                  value={calcMaintenanceReserve}
                  onChange={(e) => setCalcMaintenanceReserve(formatCurrencyInput(e.target.value))}
                  placeholder="R$ 0,00"
                />
                <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                  Reserva por km para pneus, óleo, freios e revisões. Altere para recalcular na hora.
                </p>
              </div>

              {hasActiveVehicleInsurance && activeVehicleInsuranceInfo.insurance && (
                <div className="space-y-1.5 rounded-2xl border border-emerald-200/70 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/15 p-3">
                  <label
                    htmlFor="calc-insurance-cost"
                    className="text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    {calcMode === 'weekly' ? 'Seguro (rateio semanal)' : 'Seguro (mensal)'}
                  </label>
                  <Input
                    id="calc-insurance-cost"
                    type="text"
                    inputMode="decimal"
                    data-testid="calc-insurance-cost-input"
                    value={calcInsuranceCost}
                    onChange={(e) => {
                      setCalcInsuranceCost(formatCurrencyInput(e.target.value));
                      setCalcInsuranceCostManuallyEdited(true);
                    }}
                    placeholder="R$ 0,00"
                  />
                  <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                    Puxado do cadastro ({activeVehicleInsuranceInfo.insurance.insurer}). Editar aqui altera apenas esta simulação.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="calc-other-fixed"
                  className="text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  {hasActiveVehicleInsurance
                    ? 'Outros custos fixos (mensal — IPVA, licenciamento...)'
                    : 'Outros custos fixos (mensal — seguro, IPVA...)'}
                </label>
                <Input
                  id="calc-other-fixed"
                  type="text"
                  inputMode="decimal"
                  data-testid="calc-other-fixed-input"
                  value={calcOtherFixed}
                  onChange={(e) => setCalcOtherFixed(formatCurrencyInput(e.target.value))}
                  placeholder="R$ 0,00"
                />
                <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                  {hasActiveVehicleInsurance
                    ? calcMode === 'weekly'
                      ? `Seguro já incluído acima. Rateio semanal (7/30): ${formatCurrency(calculatorResults?.otherFixedPeriod || 0)}`
                      : 'Seguro já incluído acima — não some novamente.'
                    : calcMode === 'weekly'
                      ? `Rateio semanal (7/30): ${formatCurrency(calculatorResults?.otherFixedPeriod || 0)}`
                      : 'Valor mensal integral incluído nos custos fixos do período.'}
                </p>
              </div>
            </div>

            {/* Results */}
            <div className="bg-gray-50 dark:bg-gray-800/50 rounded-2xl p-6 border border-gray-100 dark:border-gray-800 flex flex-col justify-center">
              {!calcVehicleId ? (
                <div className="text-center space-y-3">
                  <Calculator className="h-12 w-12 text-gray-300 dark:text-gray-700 mx-auto" />
                  <p className="text-sm text-gray-500 dark:text-gray-400">Selecione um veículo para ver os resultados.</p>
                </div>
              ) : calculatorResults && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div
                      data-testid="break-even-card"
                      className="text-center p-4 rounded-2xl bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-900/50"
                    >
                      <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">
                        Custo de equilíbrio por km
                      </p>
                      <h4 className="text-3xl font-black text-amber-600 dark:text-amber-400">
                        R$ {calculatorResults.breakEvenPricePerKm.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </h4>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 leading-snug">
                        Abaixo deste valor por km você paga para trabalhar (cobre custos, sem lucro).
                      </p>
                    </div>

                    <div
                      data-testid="target-price-card"
                      className="text-center p-4 rounded-2xl bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-900/50"
                    >
                      <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1">
                        Preço-alvo por km
                      </p>
                      <h4 className="text-3xl font-black text-emerald-600 dark:text-emerald-400">
                        R$ {calculatorResults.targetPricePerKm.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </h4>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 leading-snug">
                        Valor mínimo por km para cobrir custos e atingir sua meta de lucro.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">KM Total / {calcMode === 'weekly' ? 'Semana' : 'Mês'}</span>
                      <span className="font-semibold">{Math.round(calculatorResults.totalKm).toLocaleString('pt-BR')} KM</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">
                        {isCalcVehicleElectric
                          ? 'Custo Energia'
                          : isCalcVehicleFlex
                            ? `Custo ${calcFlexFuel === 'etanol' ? 'Etanol' : 'Gasolina'}`
                            : 'Custo Combustível'}{' '}
                        / {calcMode === 'weekly' ? 'Semana' : 'Mês'}
                      </span>
                      <span className="font-semibold text-red-500">R$ {calculatorResults.fuelCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">
                        Reserva Manutenção ({formatCurrency(calculatorResults.maintenanceCostPerKm)}/km)
                      </span>
                      <span className="font-semibold text-red-500">R$ {calculatorResults.maintenanceCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    {vehicleCostDefaults && (
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-500">{vehicleCostDefaults.resultLabel}</span>
                        <span className="font-semibold text-red-500">
                          R$ {calculatorResults.vehicleCostPeriod.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}
                    {hasActiveVehicleInsurance && (
                      <div className="flex justify-between text-sm" data-testid="calc-insurance-result-row">
                        <span className="text-gray-500">
                          {calcMode === 'weekly' ? 'Seguro / Semana' : 'Seguro / Mês'}
                        </span>
                        <span className="font-semibold text-red-500">
                          R$ {calculatorResults.insuranceCostPeriod.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">
                        Outros Custos Fixos / {calcMode === 'weekly' ? 'Semana (7/30)' : 'Mês'}
                      </span>
                      <span className="font-semibold text-red-500">
                        R$ {calculatorResults.otherFixedPeriod.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="pt-3 flex justify-between text-base font-bold border-t border-dashed border-gray-300 dark:border-gray-600">
                      <span className="text-gray-900 dark:text-white">Receita Necessária / {calcMode === 'weekly' ? 'Semana' : 'Mês'}</span>
                      <span className="text-emerald-600 dark:text-emerald-400">R$ {calculatorResults.totalRevenueNeeded.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="pt-2 flex justify-between text-sm font-medium">
                      <span className="text-gray-600 dark:text-gray-400">Meta de Ganhos Brutos / Dia</span>
                      <span className="text-emerald-600 dark:text-emerald-400">R$ {calculatorResults.dailyGrossTarget.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>

                  <div className="pt-4 space-y-3">
                    {successMsg && (
                      <div className="p-3 bg-emerald-50 text-emerald-600 text-xs font-bold rounded-xl border border-emerald-100 flex items-center gap-2 animate-in fade-in zoom-in duration-300">
                        <CheckCircle2 className="h-4 w-4" /> {successMsg}
                      </div>
                    )}
                    {errorMsg && (
                      <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-100 animate-in shake duration-300">
                        {errorMsg}
                      </div>
                    )}
                    <Button 
                      onClick={() => {
                        setErrorMsg('');
                        setSelectedGoalDate(format(new Date(), 'yyyy-MM-dd'));
                        setIsDateModalOpen(true);
                      }}
                      disabled={isActivating || !calcVehicleId}
                      className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-base shadow-lg shadow-indigo-200 dark:shadow-none transition-all active:scale-95 flex items-center justify-center gap-3"
                    >
                      <Target className="h-6 w-6" />
                      ATIVAR META
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </CardContent>
        )}
      </Card>

      {/* Date Selection Modal */}
      <Modal
        isOpen={isDateModalOpen}
        onClose={() => setIsDateModalOpen(false)}
        title="Quando a meta começa?"
      >
        <div className="space-y-6">
          <div className="space-y-4">
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Você pode escolher qualquer dia da semana. A meta {calcMode === 'weekly' ? 'semanal cobre 7 dias seguidos' : 'mensal cobre 30 dias seguidos'} a partir da data escolhida, incluindo todos os lançamentos desses dias.
            </p>
            
            <div className="space-y-2">
              <label
                htmlFor="goal-start-date"
                className="text-xs font-bold text-gray-400 uppercase tracking-wider"
              >
                Data de Início
              </label>
              <div
                className="relative"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <Input
                  id="goal-start-date"
                  type="date"
                  value={selectedGoalDate}
                  onChange={(e) => {
                    setSelectedGoalDate(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  className="pl-10 h-12 rounded-xl"
                />
                <CalendarIcon className="h-5 w-5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>

            <div className="p-4 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Início:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">
                  {selectedGoalPeriod
                    ? format(selectedGoalPeriod.startDate, "dd/MM/yyyy (EEEE)", { locale: ptBR })
                    : 'Data inválida'}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">Término:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400 text-right">
                  {selectedGoalPeriod
                    ? format(selectedGoalPeriod.endDate, "dd/MM/yyyy (EEEE)", { locale: ptBR })
                    : 'Data inválida'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {errorMsg && (
              <p className="text-xs font-bold text-red-500 text-center animate-in shake duration-300">
                {errorMsg}
              </p>
            )}
            <Button 
              onClick={handleActivateGoal}
              disabled={isActivating || !selectedGoalPeriod}
              className="w-full h-12 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold"
            >
              {isActivating ? 'Salvando...' : 'Confirmar e Ativar'}
            </Button>
            <Button 
              variant="ghost"
              onClick={() => setIsDateModalOpen(false)}
              className="w-full h-12 rounded-xl text-gray-500"
            >
              Cancelar
            </Button>
          </div>
        </div>
      </Modal>

      {/* Selected/Active Goals List */}
      <div className="space-y-4 mb-10">
        <div className="flex items-center gap-2 px-1">
          <TrendingUp className="h-5 w-5 text-indigo-500" />
          <h3 className="text-lg font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">Metas Ativas</h3>
        </div>

        {loadingGoals ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2].map(i => (
              <div key={i} className="h-48 bg-gray-100 dark:bg-gray-800 rounded-3xl animate-pulse" />
            ))}
          </div>
        ) : goals.filter(g => {
          if (!g.end_date) return true;
          const end = endOfDay(new Date(g.end_date + 'T23:59:59'));
          return end >= startOfDay(new Date());
        }).length === 0 ? (
          <Card className="border-dashed border-2 border-gray-200 dark:border-gray-800 bg-transparent shadow-none rounded-3xl">
            <CardContent className="p-10 text-center">
              <Target className="h-12 w-12 text-gray-300 dark:text-gray-700 mx-auto mb-3" />
              <p className="text-sm text-gray-500 dark:text-gray-400">Nenhuma meta ativa no momento. Calcule e clique em "Ativar Meta" para acompanhar seus objetivos.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col gap-6">
            {goals.filter(g => {
              if (!g.end_date) return true;
              const end = endOfDay(new Date(g.end_date + 'T23:59:59'));
              return end >= startOfDay(new Date());
            }).map((goal) => {
              // Safety check for dates to prevent crashes
              if (!goal.start_date || !goal.end_date) return null;

              const goalStart = startOfDay(new Date(goal.start_date + 'T00:00:00'));
              const goalEnd = endOfDay(new Date(goal.end_date + 'T23:59:59'));
              const vehicle = goal.vehicles;

              if (isNaN(goalStart.getTime()) || isNaN(goalEnd.getTime())) return null;

              // Filter realized transactions for this vehicle in the specific goal period
              const periodTransactions = lancamentos.filter(l => {
                if (isPlannedLancamento(l)) return false;
                if (!l.data) return false;
                try {
                  const lDate = new Date(l.data + 'T12:00:00');
                  return l.vehicle_id === goal.vehicle_id && 
                    !isNaN(lDate.getTime()) &&
                    isWithinInterval(lDate, { start: goalStart, end: goalEnd });
                } catch (e) {
                  return false;
                }
              });

              // --- Realized values for the ENTIRE period ---
              // 1. Ganho Bruto
              const realGross = periodTransactions
                .filter(l => l.tipo === 'receita')
                .reduce((acc, l) => acc + Number(l.valor || 0), 0);
              
              // 2. Quilometragem
              const realKM = periodTransactions
                .reduce((acc, l) => acc + Number(l.km_rodados || 0), 0);

              // 3. Eficiência
              const realRevKm = realKM > 0 ? realGross / realKM : 0;

              // 4. Custos (usa snapshot salvo na ativação da meta)
              const trackingCosts = resolveGoalSnapshotTrackingCosts(goal, vehicle);
              const realFuelCost = realKM * trackingCosts.fuelCostPerKm;
              const realMaintCost = realKM * trackingCosts.maintenanceReservePerKm;
              const periodFixedCost = trackingCosts.periodFixedCost;

              const realOtherExpenses = periodTransactions.filter(l => {
                if (l.tipo !== 'despesa') return false;
                if (
                  l.planned_source === 'vehicle_insurance' ||
                  l.planned_source === 'vehicle_financing' ||
                  l.planned_source === 'vehicle_rental'
                ) return false;
                const catName = l.categorias?.nome?.toLowerCase() || '';
                return !(
                  isEnergyExpenseCategoryName(l.categorias?.nome) ||
                  catName.includes('alug') ||
                  catName.includes('rent') ||
                  catName.includes('parcela') ||
                  catName.includes('financiamento') ||
                  catName.includes('manuten') ||
                  catName.includes('oficina') ||
                  catName.includes('seguro')
                );
              }).reduce((acc, l) => acc + Number(l.valor || 0), 0);

              const realTotalCost = realFuelCost + realMaintCost + periodFixedCost + realOtherExpenses;

              // --- Meta values for the ENTIRE period ---
              const metaGross = goal.total_revenue_needed;
              const metaKM = goal.km_per_day * goal.days_per_week;
              const metaRevKm = goal.min_price_per_km;
              const metaCost = metaGross - goal.profit_goal;

              const { barColor, barWidth, barLabelPercent } = calculateGoalProgressStatus({
                realGross,
                realTotalCost,
                profitGoal: goal.profit_goal,
                hasActivity: periodTransactions.length > 0,
              });

              const realProfit = realGross - realTotalCost;

              const isMinimized = expandedSection !== goal.id; // Minimized if not the currently expanded section

              return (
                <Card key={goal.id} className="border-none shadow-md bg-white dark:bg-gray-900 overflow-hidden rounded-3xl relative group">
                  <CardContent className="p-0">
                    {/* Header with Title and Delete */}
                    <div 
                      className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-800/20 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
                      onClick={() => toggleGoalMinimized(goal.id)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 overflow-hidden whitespace-nowrap min-w-0">
                          <div className="p-1.5 bg-indigo-50 dark:bg-indigo-900/30 rounded-lg shrink-0">
                            <Target className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                          </div>
                          <span className="text-[10px] sm:text-[11px] font-black text-gray-900 dark:text-gray-100 uppercase tracking-widest truncate">
                            {vehicle?.name}
                            <span className="hidden sm:inline text-gray-400 font-bold ml-1">
                              • {vehicle?.plate}
                            </span>
                            <span className="text-indigo-500 mx-1.5 font-bold">
                              • {goal.mode === 'weekly' ? 'Semanal' : 'Mensal'}
                            </span>
                            <span className="text-gray-500 font-bold">
                              • {format(goalStart, "dd/MM", { locale: ptBR })}
                              <span className="hidden sm:inline">
                                {' '}até {format(goalEnd, "dd/MM", { locale: ptBR })}
                              </span>
                            </span>
                          </span>
                        </div>
                        
                        <div className="flex items-center shrink-0">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleGoalMinimized(goal.id);
                            }}
                            className="h-8 w-8 text-gray-400 hover:text-gray-900"
                          >
                            {isMinimized ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                          </Button>
                          <Button 
                            type="button"
                            variant="ghost" 
                            size="icon" 
                            aria-label={`Excluir meta ${vehicle?.name || ''}`.trim()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setGoalToDelete(goal);
                            }}
                            className="h-8 w-8 text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors ml-1"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>

                      {/* Header Progress Bar - Always visible when minimized or as an overview */}
                      {isMinimized && (
                        <div className="mt-3">
                          <div className="flex justify-between items-end px-1 mb-1.5">
                            <span className="text-[9px] font-black text-gray-400 uppercase tracking-wider">Status Financeiro</span>
                            <span className={cn("text-[10px] sm:text-xs font-black", barColor.replace('bg-', 'text-'))}>
                              {barLabelPercent}%
                            </span>
                          </div>
                          <div className="flex w-full h-1.5 bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden">
                            <div className={cn("h-full transition-all duration-500", barColor)} style={{ width: `${barWidth}%` }} />
                          </div>
                        </div>
                      )}
                    </div>

                    {!isMinimized && (
                    <div className="p-5 space-y-6 animate-in fade-in slide-in-from-top-2 duration-200">
                      {/* Overall Progress Bar */}
                      <div className="space-y-2">
                        <div className="flex justify-between items-end px-1">
                          <p className="text-[10px] font-black text-indigo-600 uppercase tracking-wider">Status Financeiro (Meta de Lucro)</p>
                          <span className={cn("text-base font-black flex items-center", barColor.replace('bg-', 'text-'))}>
                            <span>{barLabelPercent}%</span>
                          </span>
                        </div>
                        <div className="h-2 w-full bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden">
                          <div 
                            className={cn("h-full transition-all duration-1000", barColor)}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>

                      {/* Comparison Columns - Unified Dashboard Style */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        {/* Metric 5: Lucro Líquido */}
                        <MetricComparison 
                          label="Lucro Líquido Real" 
                          metaValue={formatCurrency(goal.profit_goal)} 
                          realValue={formatCurrency(realProfit)} 
                          isMet={realProfit >= goal.profit_goal}
                          isNegative={realProfit < 0}
                        />

                        {/* Metric 1: Ganho Bruto */}
                        <MetricComparison 
                          label="Ganho Bruto Período" 
                          metaValue={formatCurrency(metaGross)} 
                          realValue={formatCurrency(realGross)} 
                          isMet={realGross >= metaGross}
                        />

                        {/* Metric 2: Quilometragem */}
                        <MetricComparison 
                          label="Quilometragem Período" 
                          metaValue={`${Math.round(metaKM).toLocaleString('pt-BR')} KM`} 
                          realValue={`${Math.round(realKM).toLocaleString('pt-BR')} KM`} 
                          isMet={realKM >= metaKM}
                        />

                        {/* Metric 3: Eficiência */}
                        <MetricComparison 
                          label="Eficiência (Rec/KM)" 
                          metaValue={formatCurrency(metaRevKm)} 
                          realValue={formatCurrency(realRevKm)} 
                          isMet={realRevKm >= metaRevKm}
                        />

                        {/* Metric 4: Custo Total */}
                        <MetricComparison 
                          label="Custo Total Período" 
                          metaValue={formatCurrency(metaCost)} 
                          realValue={formatCurrency(realTotalCost)} 
                          isMet={realTotalCost <= metaCost}
                          isCost
                        />
                      </div>

                      {/* Detail Footer */}
                      <div className="pt-2 flex flex-wrap gap-x-4 gap-y-2 text-[9px] text-gray-400 font-bold border-t border-dashed border-gray-100 dark:border-gray-800">
                        <div className="flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                          <span>
                            Equilíbrio: {formatCurrency(trackingCosts.breakEvenPricePerKm)}/km • Alvo: {formatCurrency(goal.min_price_per_km)}/km
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3 text-indigo-400" />
                          <span>Escala: {goal.days_per_week} dias de trabalho no período</span>
                        </div>
                      </div>
                    </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Goal History Section */}
      <div className="space-y-6 pt-10 border-t border-gray-100 dark:border-gray-800">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-gray-400" />
            <h3 className="text-lg font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">Histórico de Metas</h3>
          </div>
          <span className="text-[10px] font-black bg-gray-100 dark:bg-gray-800 text-gray-500 px-2 py-1 rounded-lg uppercase">Finalizadas</span>
        </div>

        {loadingGoals ? (
          <div className="space-y-4">
            {[1, 2].map(i => (
              <div key={i} className="h-32 bg-gray-100 dark:bg-gray-800 rounded-3xl animate-pulse" />
            ))}
          </div>
        ) : goals.filter(g => {
          if (!g.end_date) return false;
          const end = endOfDay(new Date(g.end_date + 'T23:59:59'));
          return end < startOfDay(new Date());
        }).length === 0 ? (
          <div className="p-10 text-center bg-gray-50/50 dark:bg-gray-800/20 rounded-3xl border border-dashed border-gray-200 dark:border-gray-700">
            <History className="h-10 w-10 text-gray-200 dark:text-gray-700 mx-auto mb-3" />
            <p className="text-sm text-gray-400">Você ainda não possui metas finalizadas no histórico.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {goals.filter(g => {
              if (!g.end_date) return false;
              const end = endOfDay(new Date(g.end_date + 'T23:59:59'));
              return end < startOfDay(new Date());
            }).map((goal) => (
              <GoalComparativeCard 
                key={goal.id} 
                goal={goal} 
                lancamentos={lancamentos} 
                onDelete={() => setGoalToDelete(goal)} 
                isExpanded={expandedSection === goal.id}
                onToggle={() => toggleGoalMinimized(goal.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(goalToDelete)}
        onClose={() => {
          if (!deletingGoal) setGoalToDelete(null);
        }}
        title="Excluir Meta"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Tem certeza que deseja excluir esta meta
            {goalToDelete?.vehicles?.name ? ` (${goalToDelete.vehicles.name})` : ''}? Esta ação não poderá ser desfeita.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={deletingGoal}
              onClick={() => setGoalToDelete(null)}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingGoal}
              onClick={handleConfirmDeleteGoal}
              className="w-full sm:w-auto rounded-xl font-bold"
            >
              {deletingGoal ? 'Excluindo...' : 'Excluir Meta'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function GoalComparativeCard({ goal, lancamentos, onDelete, isExpanded, onToggle }: { goal: CalculatorGoal; lancamentos: Lancamento[]; onDelete: () => void; isExpanded: boolean; onToggle: () => void }) {
  // Same logic as Active Goals but for History display
  if (!goal.start_date || !goal.end_date) return null;

  const goalStart = startOfDay(new Date(goal.start_date + 'T00:00:00'));
  const goalEnd = endOfDay(new Date(goal.end_date + 'T23:59:59'));
  const vehicle = goal.vehicles;

  if (isNaN(goalStart.getTime()) || isNaN(goalEnd.getTime())) return null;

  const periodTransactions = lancamentos.filter(l => {
    if (isPlannedLancamento(l)) return false;
    if (!l.data) return false;
    try {
      const lDate = new Date(l.data + 'T12:00:00');
      return l.vehicle_id === goal.vehicle_id && 
        !isNaN(lDate.getTime()) &&
        isWithinInterval(lDate, { start: goalStart, end: goalEnd });
    } catch (e) {
      return false;
    }
  });

  const realGross = periodTransactions.filter(l => l.tipo === 'receita').reduce((acc, l) => acc + Number(l.valor || 0), 0);
  const realKM = periodTransactions.reduce((acc, l) => acc + Number(l.km_rodados || 0), 0);
  const realRevKm = realKM > 0 ? realGross / realKM : 0;
  
  const trackingCosts = resolveGoalSnapshotTrackingCosts(goal, vehicle);
  const realOtherExpenses = periodTransactions.filter(l => {
    if (l.tipo !== 'despesa') return false;
    if (
      l.planned_source === 'vehicle_insurance' ||
      l.planned_source === 'vehicle_financing' ||
      l.planned_source === 'vehicle_rental'
    ) return false;
    const catName = l.categorias?.nome?.toLowerCase() || '';
    return !(
      isEnergyExpenseCategoryName(l.categorias?.nome) ||
      catName.includes('alug') ||
      catName.includes('rent') ||
      catName.includes('parcela') ||
      catName.includes('financiamento') ||
      catName.includes('manuten') ||
      catName.includes('oficina') ||
      catName.includes('seguro')
    );
  }).reduce((acc, l) => acc + Number(l.valor || 0), 0);

  const realTotalCost = (realKM * trackingCosts.fuelCostPerKm) + (realKM * trackingCosts.maintenanceReservePerKm) + trackingCosts.periodFixedCost + realOtherExpenses;
  
  const metaGross = goal.total_revenue_needed;
  const metaKM = goal.km_per_day * goal.days_per_week;
  const metaRevKm = goal.min_price_per_km;
  const metaCost = metaGross - goal.profit_goal;

  const { barColor, barWidth, barLabelPercent } = calculateGoalProgressStatus({
    realGross,
    realTotalCost,
    profitGoal: goal.profit_goal,
    hasActivity: periodTransactions.length > 0,
  });

  const realProfit = realGross - realTotalCost;
  const isMinimized = !isExpanded; 

  return (
    <Card className="border-none shadow-md bg-white dark:bg-gray-900 overflow-hidden rounded-3xl relative group opacity-90 grayscale-[0.2]">
      <CardContent className="p-0">
        <div 
          className="px-4 py-4 border-b border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-800/20 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          onClick={onToggle}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-hidden whitespace-nowrap min-w-0">
              <div className="p-1.5 bg-gray-100 dark:bg-gray-800 rounded-lg shrink-0">
                <History className="h-4 w-4 text-gray-500" />
              </div>
              <span className="text-[10px] sm:text-[11px] font-black text-gray-900 dark:text-gray-100 uppercase tracking-widest truncate">
                {vehicle?.name}
                <span className="hidden sm:inline text-gray-400 font-bold ml-1">
                  • Finalizada
                </span>
                <span className="text-gray-500 font-bold ml-1.5">
                  • {format(goalStart, "dd/MM", { locale: ptBR })}
                  <span className="hidden sm:inline">
                    {' '}até {format(goalEnd, "dd/MM", { locale: ptBR })}
                  </span>
                </span>
              </span>
            </div>
            
            <div className="flex items-center shrink-0">
              <Button 
                variant="ghost" 
                size="icon" 
                onClick={(e) => {
                  e.stopPropagation();
                  onToggle();
                }}
                className="h-8 w-8 text-gray-400 hover:text-gray-900"
              >
                {isMinimized ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
              </Button>
              <Button 
                type="button"
                variant="ghost" 
                size="icon" 
                aria-label={`Excluir meta ${vehicle?.name || ''}`.trim()}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
                className="h-8 w-8 text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors ml-1"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {isMinimized && (
            <div className="mt-3">
              <div className="flex justify-between items-end px-1 mb-1.5">
                <span className="text-[9px] font-black text-gray-400 uppercase tracking-wider">Resultado Final</span>
                <span className={cn("text-[10px] sm:text-xs font-black", barColor.replace('bg-', 'text-'))}>
                  {barLabelPercent}%
                </span>
              </div>
              <div className="flex w-full h-1.5 bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden">
                <div className={cn("h-full transition-all duration-500", barColor)} style={{ width: `${barWidth}%` }} />
              </div>
            </div>
          )}
        </div>

        {!isMinimized && (
        <div className="p-5 space-y-6 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="space-y-2">
            <div className="flex justify-between items-end px-1">
              <p className="text-[10px] font-black text-gray-500 uppercase tracking-wider">Resultado Final (Meta de Lucro)</p>
              <span className={cn("text-base font-black flex items-center", barColor.replace('bg-', 'text-'))}>
                <span>{barLabelPercent}%</span>
              </span>
            </div>
            <div className="h-2 w-full bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden">
              <div 
                className={cn("h-full transition-all duration-1000", barColor)}
                style={{ width: `${barWidth}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <MetricComparison 
              label="Lucro Líquido Real" 
              metaValue={formatCurrency(goal.profit_goal)} 
              realValue={formatCurrency(realProfit)} 
              isMet={realProfit >= goal.profit_goal}
              isNegative={realProfit < 0}
            />
            <MetricComparison 
              label="Ganho Bruto Período" 
              metaValue={formatCurrency(metaGross)} 
              realValue={formatCurrency(realGross)} 
              isMet={realGross >= metaGross}
            />
            <MetricComparison 
              label="Quilometragem Período" 
              metaValue={`${Math.round(metaKM).toLocaleString('pt-BR')} KM`} 
              realValue={`${Math.round(realKM).toLocaleString('pt-BR')} KM`} 
              isMet={realKM >= metaKM}
            />
            <MetricComparison 
              label="Eficiência (Rec/KM)" 
              metaValue={formatCurrency(metaRevKm)} 
              realValue={formatCurrency(realRevKm)} 
              isMet={realRevKm >= metaRevKm}
            />
            <MetricComparison 
              label="Custo Total Período" 
              metaValue={formatCurrency(metaCost)} 
              realValue={formatCurrency(realTotalCost)} 
              isMet={realTotalCost <= metaCost}
              isCost
            />
          </div>

          <div className="pt-2 flex flex-wrap gap-x-4 gap-y-2 text-[9px] text-gray-400 font-bold border-t border-dashed border-gray-100 dark:border-gray-800">
            <div className="flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3 text-emerald-500" />
              <span>
                Equilíbrio: {formatCurrency(trackingCosts.breakEvenPricePerKm)}/km • Alvo: {formatCurrency(goal.min_price_per_km)}/km
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Clock className="h-3 w-3 text-gray-400" />
              <span>Escala: {goal.days_per_week} dias de trabalho no período</span>
            </div>
          </div>
        </div>
        )}
      </CardContent>
    </Card>
  );
}

function MetricComparison({ label, metaValue, realValue, isMet, isCost = false, isNegative = false }: { label: string; metaValue: string; realValue: string; isMet: boolean; isCost?: boolean; isNegative?: boolean }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.1em] text-center">{label}</p>
      <div className="flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/30 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 leading-tight">
        <div className="flex flex-col">
          <span className="text-[8px] font-black text-blue-500/70 uppercase">Meta</span>
          <span className="text-sm font-black text-blue-600 dark:text-blue-400">{metaValue}</span>
        </div>
        <div className="h-6 w-px bg-gray-200 dark:bg-gray-700 mx-1.5" />
        <div className="flex flex-col text-right">
          <span className="text-[8px] font-black text-gray-400 uppercase">Real</span>
          <span className={cn(
            "text-sm font-black",
            isCost || isNegative ? "text-red-500" : (isMet ? "text-emerald-500" : "text-amber-500")
          )}>
            {realValue}
          </span>
        </div>
      </div>
    </div>
  );
}
