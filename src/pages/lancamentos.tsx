import React, { useState, useEffect, useMemo, useRef, Fragment } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { cn, formatCurrency, formatCurrencyInput, parseCurrency, parseLocalDate, isPremium, isPremiumFull, compressImage, getMostUsedVehicleId } from '@/lib/utils';
import { Categoria, Lancamento, LancamentoStatus, TipoLancamento, Vehicle, User, FuelType, WorkShift } from '@/types';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { attachReferralProgressToBatch, docToLancamento, sanitizeLancamentoInput } from '@/lib/firestoreHelpers';
import {
  enqueueOfflineItem,
  generateOfflineDocId,
  isNetworkOnline,
  isOfflineNetworkError,
  OfflineEnsureCategory,
  removeOfflineQueueItem,
  upsertOfflineLancamentoUpdate,
  upsertOfflineVehicleUpdate,
} from '@/lib/offlineStore';
import { SyncStatusBadge } from '@/components/OfflineBanner';
import {
  getFinancingInstallmentAdjustment,
  getNextPaidInstallments,
  getPreviousPaidInstallments,
  isPlannedLancamento,
  resolveLancamentoStatus,
  shouldIncrementPaidInstallmentOnConfirm,
  suggestStatusForDate,
} from '@/lib/plannedTransactions';
import { isVehicleAvailableForNewSelection } from '@/lib/vehicleOwnership';
import { Edit2, Trash2, Car, Plus, ChevronUp, Filter, Search, ChevronLeft, ChevronRight, Calendar, Download, TrendingUp, TrendingDown, DollarSign, Lock, Clock, X, CheckSquare, Square, Check, CheckCircle2, RotateCcw, ThumbsUp, ThumbsDown } from 'lucide-react';
import { format, addMonths, subMonths, startOfMonth, endOfMonth, isWithinInterval } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { useFuelAutoFill } from '@/hooks/useFuelAutoFill';
import { OnboardingGuide } from '@/components/onboarding-guide';
import { PremiumModal } from '@/components/premium-modal';
import { PremiumLockedOverlay } from '@/components/PremiumLockedOverlay';
import { useFeatures } from '@/contexts/FeatureContext';
import { allocateRevenuesToShifts, calculateShiftNetMinutes, formatMinutesDuration, getVehicleCurrentOdometer } from '@/lib/workShifts';
import {
  calculateCostFromEnergyAmount,
  calculateEnergyAmountFromCost,
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  DEFAULT_EV_ENERGY_RATE,
  filterExpenseCategoriesForVehicle,
  findEnergyCategoryForVehicle,
  getEnergyLabels,
  isElectricFuel,
  isElectricVehicle,
  isEnergyExpenseCategoryName,
  normalizeCategoryLabel,
  parseEnergyKwhInput,
  reconcileExpenseCategoryForVehicle,
} from '@/lib/vehicleEnergy';
import { formatFuelTypeLabel } from '@/lib/reportExport';
import { LancamentosBulkBar, LancamentosBulkModals } from '@/components/lancamentos-bulk-modals';
import {
  buildDefaultMergedObservacao,
  buildMergedLancamentoPayloads,
  buildUpdatedObservacao,
  chunkArray,
  expandSelectedLancamentos,
  getDefaultMergeDate,
  getDefaultMergeVehicleId,
  getRowSelectionKey,
  ObservacaoBulkMode,
  validateMergeEligibility,
} from '@/lib/lancamentosBulk';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';
import { getMonthDateBounds, LancamentosWindowMeta } from '@/lib/lancamentosQuery';

interface LancamentosProps {
  categorias: Categoria[];
  lancamentos: Lancamento[];
  vehicles: Vehicle[];
  workShifts: WorkShift[];
  lancamentosMeta?: LancamentosWindowMeta;
  onEnsureDateRange?: (startDate: string, endDate: string) => Promise<void> | void;
  onLoadAllHistory?: () => Promise<void> | void;
  refetch: () => void;
  user: User;
  forceOpenForm?: boolean;
  onFormClose?: () => void;
  onBack?: () => void;
}

interface LancamentoItem {
  categoriaId: string;
  valorStr: string;
}

export function Lancamentos({ categorias, lancamentos, vehicles, workShifts, lancamentosMeta, onEnsureDateRange, onLoadAllHistory, refetch, user, forceOpenForm, onFormClose, onBack }: LancamentosProps) {
  const { preferences } = useFeatures();
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date());

  useEffect(() => {
    if (!lancamentosMeta || !onEnsureDateRange) return;
    if (lancamentosMeta.mode !== 'window_18m') return;
    const bounds = getMonthDateBounds(selectedDate);
    if (bounds.monthKey < lancamentosMeta.cutoffDate.slice(0, 7)) {
      void onEnsureDateRange(bounds.startDate, bounds.endDate);
    }
  }, [selectedDate, lancamentosMeta?.cutoffDate, lancamentosMeta?.mode, onEnsureDateRange]);
  const [personalCalculatedValue, setPersonalCalculatedValue] = useState<number>(0);
  const [personalKmRodados, setPersonalKmRodados] = useState<number>(0);
  const [tipo, setTipo] = useState<TipoLancamento>('receita');
  const [items, setItems] = useState<LancamentoItem[]>([{ categoriaId: '', valorStr: '' }]);
  const [data, setData] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [entryStatus, setEntryStatus] = useState<LancamentoStatus>('realized');
  const [isStatusManuallyEdited, setIsStatusManuallyEdited] = useState(false);
  const [observacao, setObservacao] = useState('');
  const [showObservacao, setShowObservacao] = useState(false);
  const [isCategoryManuallyEdited, setIsCategoryManuallyEdited] = useState(false);
  const didAutoSelectVehicleRef = useRef(false);
  const [vehicleId, setVehicleId] = useState('');
  const useVehicle = vehicleId !== '';
  const [odometer, setOdometer] = useState('');
  const [odometroReceita, setOdometroReceita] = useState('');
  const [fuelPricePerLiterStr, setFuelPricePerLiterStr] = useState('');
  const [fuelType, setFuelType] = useState<FuelType | null>(null);
  const [isFullTank, setIsFullTank] = useState(true);
  const [chargeLocation, setChargeLocation] = useState<'street' | 'home'>('street');
  const [isFreeCharge, setIsFreeCharge] = useState(false);
  const [evKwhStr, setEvKwhStr] = useState('');
  const [isOdometerManuallyEdited, setIsOdometerManuallyEdited] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const statusAdjustmentInFlightRef = useRef<Set<string>>(new Set());
  const [confirmingLancamento, setConfirmingLancamento] = useState<Lancamento | null>(null);
  const [confirmValorStr, setConfirmValorStr] = useState('');
  const [confirmData, setConfirmData] = useState('');
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const lastProcessedVehicleRef = useRef<string | null>(null);

  const matchingFormShifts = useMemo(() => {
    if (!preferences.modulo_turnos || tipo !== 'receita' || !vehicleId || !data) return [];
    return workShifts
      .filter((s) => s.type === 'work' && s.date === data && s.vehicle_id === vehicleId)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [preferences.modulo_turnos, tipo, vehicleId, data, workShifts]);

  const matchingFormShiftMinutes = useMemo(
    () => matchingFormShifts.reduce((acc, s) => acc + calculateShiftNetMinutes(s), 0),
    [matchingFormShifts],
  );
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(20);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Multi-select bulk actions state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkVehicleOpen, setBulkVehicleOpen] = useState(false);
  const [bulkVehicleId, setBulkVehicleId] = useState('');
  const [bulkObsOpen, setBulkObsOpen] = useState(false);
  const [bulkObservacao, setBulkObservacao] = useState('');
  const [bulkObservacaoMode, setBulkObservacaoMode] = useState<ObservacaoBulkMode>('append');
  const [bulkMergeOpen, setBulkMergeOpen] = useState(false);
  const [mergeDate, setMergeDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [mergeVehicleId, setMergeVehicleId] = useState('');
  const [mergeObservacao, setMergeObservacao] = useState('');

  const mostUsedVehicleId = useMemo(() => getMostUsedVehicleId(vehicles, lancamentos), [vehicles, lancamentos]);

  // Handle auto-selection of vehicle once when opening a new entry
  useEffect(() => {
    if (isFormOpen && !editingId && vehicles.length > 0 && !didAutoSelectVehicleRef.current && !vehicleId) {
      didAutoSelectVehicleRef.current = true;
      setVehicleId(mostUsedVehicleId);
    }
  }, [isFormOpen, editingId, vehicles, mostUsedVehicleId, vehicleId]);

  // Handle fuel type pre-selection and vehicle fuel type logic
  useEffect(() => {
    if (isFormOpen && !editingId && vehicleId && isCombustivel()) {
      const vehicle = vehicles.find(v => v.id === vehicleId);
      if (vehicle) {
        if (vehicle.fuel_type && vehicle.fuel_type !== 'flex') {
          setFuelType(vehicle.fuel_type);
        } else {
          // If flex or undefined, look for the last refueling of this vehicle to pre-select
          const lastRefueling = lancamentos
            .filter(l => l.vehicle_id === vehicleId && l.fuel_type)
            .sort((a,b) => {
              const dateA = parseLocalDate(a.data).getTime();
              const dateB = parseLocalDate(b.data).getTime();
              if (dateA !== dateB) return dateB - dateA;
              return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
            })[0];
          
          if (lastRefueling) {
            setFuelType(lastRefueling.fuel_type as FuelType);
          } else if (vehicle.fuel_type === 'flex') {
            setFuelType('gasolina'); // Default for flex if no history
          }
        }
      }
    }
  }, [isFormOpen, editingId, vehicleId, items[0]?.categoriaId, vehicles, lancamentos]);

  const [filterMonth, setFilterMonth] = useState('');
  const [filterTipo, setFilterTipo] = useState<'all' | 'receita' | 'despesa'>('all');
  const [filterCategoriaId, setFilterCategoriaId] = useState('all');
  const [filterVehicleId, setFilterVehicleId] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const getPersonalUseData = (vId: string) => {
    const vehicle = vehicles.find(v => v.id === vId);
    if (!vehicle) return { lastOdo: 0, fuelPrice: 5.5, consumption: 10 };

    const isEv = isElectricVehicle(vehicle);

    // KM Inicial: buscar último odômetro absoluto (apenas Receita ou Pessoal)
    const editingGroupId = editingId ? lancamentos.find(l => l.id === editingId)?.group_id : null;
    const targetDate = parseLocalDate(data).getTime();

    const allOdos = lancamentos
      .filter(l => 
        l.vehicle_id === vId && 
        (editingId ? (l.id !== editingId && (!editingGroupId || l.group_id !== editingGroupId)) : true) &&
        (l.odometer || l.odometro_receita) && 
        (l.tipo === 'receita' || l.tipo === 'pessoal') &&
        parseLocalDate(l.data).getTime() <= targetDate
      )
      .sort((a, b) => {
        const dateA = parseLocalDate(a.data).getTime();
        const dateB = parseLocalDate(b.data).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

    const lastOdo = allOdos.length > 0 ? (allOdos[0].odometro_receita || allOdos[0].odometer || 0) : vehicle.initial_odometer;

    // Price per unit (L or kWh): prefer this vehicle's history, then matching propulsion type, then vehicle/EV defaults
    const vehiclePricedEntries = lancamentos
      .filter(l => l.vehicle_id === vId && l.fuel_price_per_liter && l.fuel_price_per_liter > 0)
      .sort((a, b) => {
        const dateA = parseLocalDate(a.data).getTime();
        const dateB = parseLocalDate(b.data).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

    const fuelLancamentos = vehiclePricedEntries.length > 0
      ? vehiclePricedEntries
      : lancamentos
          .filter(l => l.fuel_price_per_liter && l.fuel_price_per_liter > 0 && isElectricFuel(l.fuel_type) === isEv)
          .sort((a, b) => {
            const dateA = parseLocalDate(a.data).getTime();
            const dateB = parseLocalDate(b.data).getTime();
            if (dateA !== dateB) return dateB - dateA;
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          });
    
    const fuelPrice =
      fuelLancamentos.length > 0
        ? fuelLancamentos[0].fuel_price_per_liter!
        : (isEv
            ? (vehicle.home_energy_rate && vehicle.home_energy_rate > 0 ? vehicle.home_energy_rate : DEFAULT_EV_ENERGY_RATE)
            : 5.5);

    const vLancamentos = lancamentos.filter(l => l.vehicle_id === vId);
    const sortedFuelEntries = vLancamentos
      .filter(l => l.tipo === 'despesa' && l.fuel_liters && l.fuel_liters > 0 && l.odometer)
      .sort((a, b) => a.odometer! - b.odometer!);

    let consumption = isEv ? DEFAULT_EV_EFFICIENCY_KM_PER_KWH : 10;
    const fullTanks = sortedFuelEntries.filter(l => l.is_full_tank);
    
    if (fullTanks.length >= 2) {
      const recentFullTanks = fullTanks.slice(-4);
      const startFullTank = recentFullTanks[0];
      const endFullTank = recentFullTanks[recentFullTanks.length - 1];
      const distance = endFullTank.odometer! - startFullTank.odometer!;
      const entriesInCycle = sortedFuelEntries.filter(l => l.odometer! > startFullTank.odometer! && l.odometer! <= endFullTank.odometer!);
      const litersInCycle = entriesInCycle.reduce((acc, l) => acc + (l.fuel_liters || 0), 0);
      if (litersInCycle > 0 && distance > 0) {
        consumption = distance / litersInCycle;
      }
    } else {
      const totalLitros = sortedFuelEntries.reduce((acc, l) => acc + (l.fuel_liters || 0), 0);
      let kmRodadoCombustivel = 0;
      sortedFuelEntries.forEach((entry, index) => {
        const prevOdo = index > 0 ? sortedFuelEntries[index - 1].odometer! : (vehicle.initial_odometer || 0);
        const dist = entry.odometer! - (prevOdo || 0);
        if (dist > 0) kmRodadoCombustivel += dist;
      });
      if (totalLitros > 0 && kmRodadoCombustivel > 0) {
        consumption = kmRodadoCombustivel / totalLitros;
      }
    }

    return { lastOdo, fuelPrice, consumption };
  };

  useEffect(() => {
    if (tipo === 'pessoal' && vehicleId && odometer) {
      const { lastOdo, fuelPrice, consumption } = getPersonalUseData(vehicleId);
      const kmRodados = Number(odometer) - lastOdo;
      if (kmRodados > 0) {
        const value = (kmRodados / consumption) * fuelPrice;
        setPersonalCalculatedValue(value);
        setPersonalKmRodados(kmRodados);
      } else {
        setPersonalCalculatedValue(0);
        setPersonalKmRodados(0);
      }
    }
  }, [tipo, vehicleId, odometer]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) || null,
    [vehicles, vehicleId],
  );
  const isElectricSelected = isElectricVehicle(selectedVehicle);

  const isCombustivel = () => {
    if (items.length === 0) return false;
    const cat = categorias.find(c => c.id === items[0].categoriaId);
    return isEnergyExpenseCategoryName(cat?.nome);
  };

  const isEvChargingEntry = useVehicle && tipo === 'despesa' && isCombustivel() && isElectricSelected;
  const parsedEvKwh = useMemo(() => parseEnergyKwhInput(evKwhStr), [evKwhStr]);
  const evEnergyAmountOverride =
    isEvChargingEntry && (chargeLocation === 'home' || isFreeCharge || parsedEvKwh > 0)
      ? (parsedEvKwh > 0 ? parsedEvKwh : null)
      : null;

  const isOdometerRequired = () => {
    if (items.length === 0) return false;
    const cat = categorias.find(c => c.id === items[0].categoriaId);
    if (!cat) return false;
    const nome = normalizeCategoryLabel(cat.nome);
    return isEnergyExpenseCategoryName(cat.nome) ||
           nome.includes('aluguel') ||
           nome.includes('manutencao');
  };

  const {
    suggestedPricePerLiter,
    suggestedOdometer,
    setLastAutoFillTrigger
  } = useFuelAutoFill({
    vehicleId,
    fuelType,
    lancamentos,
    vehicles,
    workShifts,
    isActive: !editingId && useVehicle && tipo === 'despesa' && (isCombustivel() ?? false),
    valorStr: items[0]?.valorStr || '',
    pricePerLiterStr: fuelPricePerLiterStr,
    isOdometerManuallyEdited,
    triggerDependency: items[0]?.categoriaId || '',
    selectedDate: data,
    energyAmountOverride: evEnergyAmountOverride,
  });

  useEffect(() => {
    if (forceOpenForm) {
      setIsFormOpen(true);
    }
  }, [forceOpenForm]);

  useEffect(() => {
    if (!isFormOpen && onFormClose) {
      onFormClose();
    }
  }, [isFormOpen, onFormClose]);

  const lastReferenceOdometer = useMemo(() => {
    if (!vehicleId) return 0;
    const vehicle = vehicles.find(v => v.id === vehicleId);
    if (!vehicle) return 0;

    // Se estiver editando, precisamos excluir todos os lançamentos que pertencem ao mesmo grupo
    const editingGroupId = editingId ? lancamentos.find(l => l.id === editingId)?.group_id : null;
    const targetDate = parseLocalDate(data).getTime();

    const allOdos = lancamentos
      .filter(l => 
        l.vehicle_id === vehicleId && 
        (editingId ? (l.id !== editingId && (!editingGroupId || l.group_id !== editingGroupId)) : true) &&
        (l.odometer || l.odometro_receita) && 
        (l.tipo === 'receita' || l.tipo === 'pessoal') &&
        parseLocalDate(l.data).getTime() <= targetDate
      )
      .sort((a, b) => {
        const dateA = parseLocalDate(a.data).getTime();
        const dateB = parseLocalDate(b.data).getTime();
        if (dateA !== dateB) return dateB - dateA;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

    return allOdos.length > 0 ? (allOdos[0].odometro_receita || allOdos[0].odometer || 0) : vehicle.initial_odometer;
  }, [vehicleId, lancamentos, vehicles, editingId, data]);

  const lastExpenseReferenceOdometer = useMemo(() => {
    if (!vehicleId) return 0;
    const vehicle = vehicles.find(v => v.id === vehicleId);
    if (!vehicle) return 0;

    const editingGroupId = editingId ? lancamentos.find(l => l.id === editingId)?.group_id : null;
    const targetDate = parseLocalDate(data).getTime();

    const relevantLancamentos = lancamentos.filter(l =>
      l.vehicle_id === vehicleId &&
      (editingId ? (l.id !== editingId && (!editingGroupId || l.group_id !== editingGroupId)) : true) &&
      parseLocalDate(l.data).getTime() <= targetDate
    );
    const relevantShifts = workShifts.filter(s =>
      s.vehicle_id === vehicleId &&
      parseLocalDate(s.date).getTime() <= targetDate
    );

    return getVehicleCurrentOdometer(vehicle, relevantLancamentos, relevantShifts);
  }, [vehicleId, vehicles, lancamentos, workShifts, editingId, data]);

  const nextMonth = () => setSelectedDate(addMonths(selectedDate, 1));
  const prevMonth = () => setSelectedDate(subMonths(selectedDate, 1));

  const baseCategoriasByTipo = useMemo(
    () => categorias.filter((c) => c.tipo === tipo),
    [categorias, tipo],
  );

  const filteredCategorias = useMemo(() => {
    if (tipo !== 'despesa') return baseCategoriasByTipo;
    const preserved = editingId ? items.map((i) => i.categoriaId).filter(Boolean) : [];
    return filterExpenseCategoriesForVehicle(baseCategoriasByTipo, selectedVehicle, preserved);
  }, [baseCategoriasByTipo, tipo, selectedVehicle, editingId, items]);

  useEffect(() => {
    if (filteredCategorias.length === 0) return;
    if (items.length === 1 && items[0].categoriaId === '') {
      setItems([{ categoriaId: filteredCategorias[0].id, valorStr: '' }]);
      return;
    }

    const newItems = items.map((item) => {
      if (tipo === 'despesa') {
        const nextCatId = reconcileExpenseCategoryForVehicle({
          currentCategoryId: item.categoriaId,
          allExpenseCategories: baseCategoriasByTipo,
          filteredExpenseCategories: filteredCategorias,
          vehicle: selectedVehicle,
        });
        return nextCatId && nextCatId !== item.categoriaId ? { ...item, categoriaId: nextCatId } : item;
      }

      const validCategory = filteredCategorias.find((c) => c.id === item.categoriaId);
      if (!validCategory) {
        return { ...item, categoriaId: filteredCategorias[0].id };
      }
      return item;
    });

    const changed = newItems.some((item, idx) => item.categoriaId !== items[idx]?.categoriaId);
    if (changed) {
      setItems(newItems);
    }
  }, [tipo, baseCategoriasByTipo, filteredCategorias, selectedVehicle, items]);

  const addItem = () => {
    if (filteredCategorias.length > 0) {
      // Find the most used category to avoid suggesting it as a second item
      const categoryCounts: Record<string, number> = {};
      lancamentos.forEach(l => {
        categoryCounts[l.categoria_id] = (categoryCounts[l.categoria_id] || 0) + 1;
      });
      const sortedCats = Object.entries(categoryCounts).sort((a, b) => b[1] - a[1]);
      const mostUsedCatId = sortedCats[0]?.[0];
      
      const currentSelectedIds = items.map(i => i.categoriaId);
      
      // Try to find a category that is not most used AND not already selected
      let suggestedCat = filteredCategorias.find(c => c.id !== mostUsedCatId && !currentSelectedIds.includes(c.id));
      
      // Fallback if no category meets all criteria
      if (!suggestedCat) {
        suggestedCat = filteredCategorias.find(c => !currentSelectedIds.includes(c.id));
      }
      
      // Secondary fallback
      if (!suggestedCat) {
        suggestedCat = filteredCategorias[0];
      }

      setItems([...items, { categoriaId: suggestedCat.id, valorStr: '' }]);
    }
  };

  const removeItem = (index: number) => {
    if (items.length > 1) {
      const newItems = [...items];
      newItems.splice(index, 1);
      setItems(newItems);
    }
  };

  const updateItem = (index: number, field: keyof LancamentoItem, value: string) => {
    if (field === 'categoriaId') {
      setIsCategoryManuallyEdited(true);
    }
    setItems((prev) =>
      prev.map((item, idx) =>
        idx === index
          ? {
              ...item,
              [field]: field === 'valorStr' ? formatCurrencyInput(value) : value,
            }
          : item,
      ),
    );
  };

  // Pre-fill last category used for the selected vehicle only if user hasn't picked one manually
  useEffect(() => {
    if (
      isFormOpen &&
      !editingId &&
      !isCategoryManuallyEdited &&
      vehicleId &&
      tipo !== 'pessoal' &&
      lastProcessedVehicleRef.current !== vehicleId
    ) {
      const lastEntryWithVehicle = lancamentos
        .filter(l => l.vehicle_id === vehicleId && (tipo === 'receita' ? l.tipo === 'receita' : l.tipo === 'despesa'))
        .sort((a, b) => {
          const dateA = parseLocalDate(a.data).getTime();
          const dateB = parseLocalDate(b.data).getTime();
          if (dateA !== dateB) return dateB - dateA;
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        })[0];
      
      if (lastEntryWithVehicle && lastEntryWithVehicle.categoria_id) {
        const catExists = filteredCategorias.find(c => c.id === lastEntryWithVehicle.categoria_id);
        const lastCat = categorias.find(c => c.id === lastEntryWithVehicle.categoria_id);
        const fallbackEnergyCat =
          !catExists && tipo === 'despesa' && isEnergyExpenseCategoryName(lastCat?.nome)
            ? findEnergyCategoryForVehicle(filteredCategorias, selectedVehicle)
            : undefined;
        const resolvedCat = catExists || fallbackEnergyCat;
        if (resolvedCat) {
          setItems(prev => {
            const newItems = [...prev];
            if (newItems.length > 0) {
              newItems[0].categoriaId = resolvedCat.id;
            }
            return newItems;
          });
        }
      }
      lastProcessedVehicleRef.current = vehicleId;
    }
  }, [vehicleId, isFormOpen, editingId, isCategoryManuallyEdited, tipo, lancamentos, filteredCategorias, categorias, selectedVehicle]);

  // Reset refs when modal closes or type changes
  useEffect(() => {
    if (!isFormOpen) {
      lastProcessedVehicleRef.current = null;
      didAutoSelectVehicleRef.current = false;
      setIsOdometerManuallyEdited(false);
      setIsCategoryManuallyEdited(false);
      setShowObservacao(false);
    }
  }, [isFormOpen, tipo]);

  const totalValor = items.reduce((acc, item) => acc + parseCurrency(item.valorStr), 0);

  useEffect(() => {
    if (suggestedPricePerLiter !== null && !(isEvChargingEntry && isFreeCharge)) {
      setFuelPricePerLiterStr(suggestedPricePerLiter);
    }
  }, [suggestedPricePerLiter, isEvChargingEntry, isFreeCharge]);

  useEffect(() => {
    if (suggestedOdometer !== null) {
      setOdometer(suggestedOdometer);
    }
  }, [suggestedOdometer]);

  const setFirstItemValorStr = (newValorStr: string) => {
    setItems((prev) => {
      if (prev.length === 0) return prev;
      const next = [...prev];
      next[0] = { ...next[0], valorStr: newValorStr };
      return next;
    });
  };

  const handleVehicleSelectionChange = (newVehicleId: string) => {
    const prevVehicle = vehicles.find((v) => v.id === vehicleId);
    const nextVehicle = vehicles.find((v) => v.id === newVehicleId);
    const evChanged = isElectricVehicle(prevVehicle) !== isElectricVehicle(nextVehicle);
    setVehicleId(newVehicleId);
    if (!isOdometerManuallyEdited) {
      setOdometer('');
    }
    if (evChanged) {
      setChargeLocation('street');
      if (isFreeCharge) {
        setIsFreeCharge(false);
        setFirstItemValorStr('');
      }
      setEvKwhStr('');
    }
  };

  const handleChargeLocationChange = (location: 'street' | 'home') => {
    setChargeLocation(location);
    setIsFreeCharge(false);
    if (location === 'home') {
      const rateNum =
        selectedVehicle?.home_energy_rate && selectedVehicle.home_energy_rate > 0
          ? selectedVehicle.home_energy_rate
          : (parseCurrency(fuelPricePerLiterStr) > 0
              ? parseCurrency(fuelPricePerLiterStr)
              : DEFAULT_EV_ENERGY_RATE);
      setFuelPricePerLiterStr(formatCurrency(rateNum));
      const kwh = parseEnergyKwhInput(evKwhStr);
      setFirstItemValorStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rateNum)) : '');
    } else {
      if (items[0]?.valorStr === formatCurrency(0)) {
        setFirstItemValorStr('');
      }
      if (suggestedPricePerLiter) {
        setFuelPricePerLiterStr(suggestedPricePerLiter);
      }
    }
  };

  const handleFreeChargeToggle = (checked: boolean) => {
    setIsFreeCharge(checked);
    if (checked) {
      setFuelPricePerLiterStr('');
      setFirstItemValorStr(formatCurrency(0));
    } else {
      setFirstItemValorStr('');
      if (suggestedPricePerLiter) {
        setFuelPricePerLiterStr(suggestedPricePerLiter);
      }
    }
  };

  const handleEvKwhChange = (rawVal: string) => {
    setEvKwhStr(rawVal);
    if (isEvChargingEntry && chargeLocation === 'home' && !isFreeCharge) {
      const kwh = parseEnergyKwhInput(rawVal);
      const rate = parseCurrency(fuelPricePerLiterStr);
      setFirstItemValorStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rate)) : '');
    }
  };

  const handleFuelPricePerUnitChange = (rawVal: string) => {
    const formatted = formatCurrencyInput(rawVal);
    setFuelPricePerLiterStr(formatted);
    if (isEvChargingEntry && chargeLocation === 'home' && !isFreeCharge) {
      const kwh = parseEnergyKwhInput(evKwhStr);
      const rate = parseCurrency(formatted);
      setFirstItemValorStr(kwh > 0 ? formatCurrency(calculateCostFromEnergyAmount(kwh, rate)) : '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (tipo !== 'pessoal' && (items.some(item => !item.categoriaId || !item.valorStr) || !data)) {
      setErrorMsg('Preencha os campos obrigatórios.');
      return;
    }

    if (tipo === 'pessoal' && (!vehicleId || !odometer)) {
      setErrorMsg('Informe o veículo e o odômetro final.');
      return;
    }

    if (useVehicle && !vehicleId) {
      setErrorMsg('Selecione um veículo.');
      return;
    }

    if (useVehicle && tipo === 'despesa' && isOdometerRequired() && !odometer) {
      setErrorMsg('O odômetro é obrigatório para esta categoria de despesa.');
      return;
    }

    // Duplicate category check (not applicable to 'pessoal')
    if (tipo !== 'pessoal') {
      const categoryIds = items.map(i => i.categoriaId);
      if (new Set(categoryIds).size !== categoryIds.length) {
        setErrorMsg('Não é permitido repetir a mesma categoria no mesmo lançamento.');
        return;
      }
    }

    const totalValorNum = tipo === 'pessoal' ? personalCalculatedValue : totalValor;
    const allowZeroFreeEvCharge =
      isEvChargingEntry &&
      chargeLocation === 'street' &&
      isFreeCharge &&
      items.length === 1 &&
      totalValorNum === 0;
    const allowZeroSolarHomeCharge =
      isEvChargingEntry &&
      chargeLocation === 'home' &&
      parsedEvKwh > 0 &&
      parseCurrency(fuelPricePerLiterStr) === 0 &&
      items.length === 1 &&
      totalValorNum === 0;
    if (totalValorNum <= 0 && !allowZeroFreeEvCharge && !allowZeroSolarHomeCharge) {
      setErrorMsg('O valor total deve ser maior que zero.');
      return;
    }

    if (!editingId && !isPremium(user)) {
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

    if (useVehicle && (odometer || odometroReceita)) {
      const vehicle = vehicles.find(v => v.id === vehicleId);
      const newOdo = odometer ? Number(odometer) : Number(odometroReceita);
      const targetTime = parseLocalDate(data).getTime();

      if (tipo === 'despesa') {
        if (newOdo < lastExpenseReferenceOdometer && !editingId) {
          setErrorMsg(`O odômetro atual (${newOdo}) não pode ser menor que o último registrado (${lastExpenseReferenceOdometer}).`);
          return;
        }
      } else {
        // Busca o maior odômetro absoluto registrado antes ou na mesma data deste lançamento para este veículo
        const allOdos = lancamentos
          .filter(l => 
            l.vehicle_id === vehicleId && 
            (l.odometer || l.odometro_receita) && 
            (l.tipo === 'receita' || l.tipo === 'pessoal') &&
            parseLocalDate(l.data).getTime() <= targetTime
          )
          .map(l => l.odometro_receita || l.odometer || 0);
        
        const lastOdo = allOdos.length > 0 ? Math.max(...allOdos) : (vehicle?.initial_odometer || 0);

        if (tipo === 'pessoal' && newOdo <= lastOdo && !editingId) {
          setErrorMsg(`O odômetro atual (${newOdo}) deve ser maior que o último registrado (${lastOdo}).`);
          return;
        }
        if (tipo === 'receita' && newOdo < lastOdo && !editingId) {
          setErrorMsg(`O odômetro atual (${newOdo}) não pode ser menor que o último registrado (${lastOdo}).`);
          return;
        }
      }
    }

    const inFlightKey = editingId ? `lan:${editingId}` : null;
    if (inFlightKey) {
      if (statusAdjustmentInFlightRef.current.has(inFlightKey)) return;
      statusAdjustmentInFlightRef.current.add(inFlightKey);
    }

    setLoading(true);
    try {
      if (!isPremium(user)) {
        const now = new Date();
        const startOfCurrentMonth = startOfMonth(now);
        const endOfCurrentMonth = endOfMonth(now);
        
        const monthEntriesCount = lancamentos.filter(l => {
          const lDate = parseLocalDate(l.data);
          return isWithinInterval(lDate, { start: startOfCurrentMonth, end: endOfCurrentMonth });
        }).length;

        if (monthEntriesCount >= 50 && !editingId) {
          setPremiumFeatureName('Lançamentos Ilimitados');
          setIsPremiumModalOpen(true);
          setLoading(false);
          return;
        }
      }

      let finalPayloads: any[] = [];
      const originalLaunch = editingId ? lancamentos.find(l => l.id === editingId) : null;
      let groupId = items.length > 1 
        ? (originalLaunch?.group_id || crypto.randomUUID()) 
        : null;

      let offlineEnsureCategory: OfflineEnsureCategory | undefined;

      if (tipo === 'pessoal') {
        // Handle personal use
        let personalCatId = '';
        const personalCat = categorias.find(c => c.nome.toLowerCase() === 'uso pessoal');
        if (personalCat) {
          personalCatId = personalCat.id;
        } else {
          const catId = `${user.id}_default_uso_pessoal`;
          const catPayload = {
            user_id: user.id,
            nome: 'Uso Pessoal',
            tipo: 'despesa' as const,
            is_system_default: false,
          };
          if (isNetworkOnline()) {
            const catRef = doc(db, 'categorias', catId);
            try {
              await setDoc(catRef, {
                ...catPayload,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } catch (catError) {
              if (isOfflineNetworkError(catError)) {
                offlineEnsureCategory = {
                  docId: catId,
                  payload: catPayload,
                  displayCategoria: {
                    id: catId,
                    ...catPayload,
                    created_at: new Date().toISOString(),
                  },
                };
              } else {
                handleFirestoreError(catError, OperationType.CREATE, `categorias/${catRef.id}`);
              }
            }
          } else {
            offlineEnsureCategory = {
              docId: catId,
              payload: catPayload,
              displayCategoria: {
                id: catId,
                ...catPayload,
                created_at: new Date().toISOString(),
              },
            };
          }
          personalCatId = catId;
        }

        finalPayloads = [{
          user_id: user.id,
          tipo: 'pessoal',
          categoria_id: personalCatId,
          valor: personalCalculatedValue,
          data,
          observacao,
          status: entryStatus,
          planned_source: editingId
            ? lancamentos.find((l) => l.id === editingId)?.planned_source
            : entryStatus === 'planned'
              ? 'manual'
              : undefined,
          planned_key: editingId
            ? lancamentos.find((l) => l.id === editingId)?.planned_key
            : undefined,
          vehicle_id: vehicleId,
          odometer: Number(odometer),
          km_rodados: personalKmRodados,
          fuel_price_per_liter: null,
          fuel_liters: null,
          fuel_type: null,
          is_full_tank: null,
        }];
      } else {
        // Handle Income/Expense
        let kmRodados = null;
        let odoReceitaNum = odometroReceita ? Number(odometroReceita) : null;
        
        if (tipo === 'receita' && odoReceitaNum && useVehicle) {
          const vehicle = vehicles.find(v => v.id === vehicleId);
          let lastOdoRef = null;

          if (vehicle) {
            const editingGroupId = editingId ? lancamentos.find(l => l.id === editingId)?.group_id : null;
            const targetTimeForShift = parseLocalDate(data).getTime();

            // Busca o último odômetro absoluto registrado (Receita ou Pessoal) excluindo o registro atual ou o seu grupo se for edição,
            // e apenas pega lançamentos cronologicamente anteriores (ou do mesmo dia, mas criados antes)
            const odoEntries = lancamentos
              .filter(l => 
                l.vehicle_id === vehicleId && 
                (editingId ? (l.id !== editingId && (!editingGroupId || l.group_id !== editingGroupId)) : true) &&
                (l.odometer || l.odometro_receita) && 
                (l.tipo === 'receita' || l.tipo === 'pessoal') &&
                parseLocalDate(l.data).getTime() <= targetTimeForShift
              )
              .sort((a, b) => {
                const dateA = parseLocalDate(a.data).getTime();
                const dateB = parseLocalDate(b.data).getTime();
                if (dateA !== dateB) return dateB - dateA;
                return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
              });

            if (odoEntries.length > 0) {
              lastOdoRef = odoEntries[0].odometro_receita || odoEntries[0].odometer;
            } else {
              lastOdoRef = vehicle.initial_odometer;
            }
          }

          if (lastOdoRef !== null && odoReceitaNum) {
            kmRodados = odoReceitaNum - lastOdoRef;
          }
        }

        const totalValue = items.reduce((acc, item) => acc + parseCurrency(item.valorStr), 0);

        finalPayloads = items.map((item) => {
          const valorNum = parseCurrency(item.valorStr);
          
          // Distribute KM rodados proportionally among items to avoid duplication in sums
          let itemKmRodados = null;
          if (tipo === 'receita' && kmRodados !== null) {
            const proportion = totalValue > 0 ? valorNum / totalValue : (1 / items.length);
            itemKmRodados = kmRodados * proportion;
          }

          const resolvedObs =
            !observacao.trim() && isEvChargingEntry
              ? chargeLocation === 'home'
                ? 'Recarga em casa'
                : isFreeCharge
                  ? 'Recarga gratuita (eletroposto)'
                  : ''
              : observacao;

          const editingOriginal = editingId ? lancamentos.find((l) => l.id === editingId) : undefined;
          const payload: any = {
            user_id: user.id,
            tipo,
            categoria_id: item.categoriaId,
            valor: valorNum,
            data,
            observacao: resolvedObs,
            status: entryStatus,
            planned_source: editingOriginal?.planned_source ?? (entryStatus === 'planned' ? 'manual' : undefined),
            planned_key: editingOriginal?.planned_key,
            vehicle_id: useVehicle ? vehicleId : null,
            group_id: groupId,
            odometro_receita: tipo === 'receita' && odoReceitaNum ? odoReceitaNum : null,
            km_rodados: itemKmRodados,
            odometer: useVehicle && tipo === 'despesa' && odometer ? Number(odometer) : null,
            fuel_price_per_liter: null,
            fuel_liters: null,
            fuel_type: null,
            is_full_tank: null,
          };

          const itemCat = categorias.find((c) => c.id === item.categoriaId);
          const isItemEnergy =
            useVehicle &&
            tipo === 'despesa' &&
            (items.length === 1 ? isCombustivel() : isEnergyExpenseCategoryName(itemCat?.nome));

          if (isItemEnergy) {
            if (isElectricSelected) {
              const pricePerKwh =
                chargeLocation === 'street' && isFreeCharge
                  ? 0
                  : parseCurrency(fuelPricePerLiterStr);
              const typedKwh = parseEnergyKwhInput(evKwhStr);
              const computedKwh =
                typedKwh > 0
                  ? typedKwh
                  : (pricePerKwh > 0 && valorNum > 0
                      ? calculateEnergyAmountFromCost(valorNum, pricePerKwh)
                      : null);
              payload.fuel_type = 'eletrico';
              if (pricePerKwh > 0) {
                payload.fuel_price_per_liter = pricePerKwh;
              }
              if (computedKwh && computedKwh > 0) {
                payload.fuel_liters = computedKwh;
              }
              if (computedKwh || pricePerKwh > 0 || isFreeCharge) {
                payload.is_full_tank = isFullTank;
              }
            } else {
              const pricePerLiter = parseCurrency(fuelPricePerLiterStr);
              if (pricePerLiter > 0 && valorNum > 0) {
                payload.fuel_price_per_liter = pricePerLiter;
                payload.fuel_liters = valorNum / pricePerLiter;
                payload.fuel_type = fuelType;
                payload.is_full_tank = isFullTank;
              }
            }
          }
          return payload;
        });
      }
      
      const sanitizedPayloads = finalPayloads.map((rawPayload) => sanitizeLancamentoInput(rawPayload));
      const editingOriginal = editingId ? lancamentos.find(l => l.id === editingId) : undefined;
      const financingAdjustment = editingId
        ? getFinancingInstallmentAdjustment(editingOriginal, entryStatus, vehicles)
        : null;

      const buildOfflineEditPayload = (
        sanitized: Record<string, unknown>,
        original?: Lancamento,
      ): Record<string, unknown> => {
        const payload: Record<string, unknown> = { ...sanitized };
        if (original) {
          const clearableFields: Array<keyof Lancamento> = [
            'vehicle_id',
            'odometer',
            'fuel_liters',
            'fuel_price_per_liter',
            'fuel_type',
            'is_full_tank',
            'odometro_receita',
            'km_rodados',
          ];
          for (const field of clearableFields) {
            if (original[field] !== undefined && original[field] !== null && !(field in payload)) {
              payload[field] = null;
            }
          }
          if (original.planned_source && !('planned_source' in payload)) {
            payload.planned_source = original.planned_source;
          }
          if (original.planned_key && !('planned_key' in payload)) {
            payload.planned_key = original.planned_key;
          }
        }
        return payload;
      };

      const canQueueSingleOfflineEdit = Boolean(
        editingId && !editingOriginal?.group_id && sanitizedPayloads.length === 1,
      );

      let savedOffline = false;
      const nowIso = new Date().toISOString();

      if (!editingId && !isNetworkOnline()) {
        savedOffline = true;
        await enqueueOfflineItem({
          userId: user.id,
          kind: 'create_lancamento',
          docIds: sanitizedPayloads.map(() => generateOfflineDocId('lan')),
          payloads: sanitizedPayloads,
          ensureCategory: offlineEnsureCategory,
        });
      } else if (canQueueSingleOfflineEdit && editingId && !isNetworkOnline()) {
        savedOffline = true;
        await upsertOfflineLancamentoUpdate(
          user.id,
          editingId,
          buildOfflineEditPayload(sanitizedPayloads[0], editingOriginal),
        );
        if (financingAdjustment) {
          await upsertOfflineVehicleUpdate(user.id, financingAdjustment.vehicleId, {
            installments_paid: financingAdjustment.nextPaid,
          });
        }
      } else {
        const nowTs = serverTimestamp();
        const saveBatch = writeBatch(db);
        const removedIds: string[] = [];

        if (editingId) {
          if (editingOriginal?.group_id) {
            const targetGroupId = editingOriginal.group_id;
            try {
              const userLancSnap = await getDocs(
                query(
                  collection(db, 'lancamentos'),
                  where('user_id', '==', user.id),
                  where('group_id', '==', targetGroupId),
                  limit(50),
                ),
              );
              userLancSnap.docs.forEach((d) => {
                removedIds.push(d.id);
                saveBatch.delete(d.ref);
              });
            } catch {
              lancamentos
                .filter((item) => item.group_id === targetGroupId)
                .forEach((item) => {
                  removedIds.push(item.id);
                  saveBatch.delete(doc(db, 'lancamentos', item.id));
                });
            }
          } else {
            removedIds.push(editingId);
            saveBatch.delete(doc(db, 'lancamentos', editingId));
          }
        }

        const docIds = sanitizedPayloads.map(() => doc(collection(db, 'lancamentos')).id);
        sanitizedPayloads.forEach((sanitized, idx) => {
          const newRef = doc(db, 'lancamentos', docIds[idx]);
          saveBatch.set(newRef, {
            ...sanitized,
            createdAt: nowTs,
            updatedAt: nowTs,
          });
        });

        if (editingId && financingAdjustment) {
          saveBatch.update(doc(db, 'vehicles', financingAdjustment.vehicleId), {
            installments_paid: financingAdjustment.nextPaid,
            updatedAt: nowTs,
          });
        }

        if (!editingId && docIds.length > 0) {
          await attachReferralProgressToBatch(saveBatch, user.id, docIds[0]);
        }

        try {
          await saveBatch.commit();
          if (removedIds.length > 0) {
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'deleteMany',
              ids: removedIds,
            });
          }
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'upsertMany',
            items: sanitizedPayloads.map((sanitized, idx) => ({
              id: docIds[idx],
              ...sanitized,
              created_at: editingOriginal?.created_at || nowIso,
            } as Lancamento)),
          });
          if (editingId && financingAdjustment) {
            const targetVeh = vehicles.find((v) => v.id === financingAdjustment.vehicleId);
            if (targetVeh) {
              notifyFinancePatch(user.id, {
                collection: 'vehicles',
                op: 'upsert',
                item: { ...targetVeh, installments_paid: financingAdjustment.nextPaid },
              });
            }
          }
        } catch (saveErr) {
          if (!editingId && isOfflineNetworkError(saveErr)) {
            savedOffline = true;
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_lancamento',
              docIds,
              payloads: sanitizedPayloads,
              ensureCategory: offlineEnsureCategory,
            });
          } else if (canQueueSingleOfflineEdit && editingId && isOfflineNetworkError(saveErr)) {
            savedOffline = true;
            await upsertOfflineLancamentoUpdate(
              user.id,
              editingId,
              buildOfflineEditPayload(sanitizedPayloads[0], editingOriginal),
            );
            if (financingAdjustment) {
              await upsertOfflineVehicleUpdate(user.id, financingAdjustment.vehicleId, {
                installments_paid: financingAdjustment.nextPaid,
              });
            }
          } else {
            handleFirestoreError(saveErr, OperationType.WRITE, 'lancamentos');
          }
        }
      }

      const wasEditing = Boolean(editingId);
      setTipo('despesa');
      setItems([{ categoriaId: '', valorStr: '' }]);
      setData(format(new Date(), 'yyyy-MM-dd'));
      setEntryStatus('realized');
      setIsStatusManuallyEdited(false);
      setObservacao('');
      setShowObservacao(false);
      setIsCategoryManuallyEdited(false);
      didAutoSelectVehicleRef.current = false;
      setVehicleId('');
      setOdometer('');
      setOdometroReceita('');
      setFuelPricePerLiterStr('');
      setFuelType(null);
      setIsFullTank(true);
      setChargeLocation('street');
      setIsFreeCharge(false);
      setEvKwhStr('');
      setIsOdometerManuallyEdited(false);
      setEditingId(null);
      setIsFormOpen(false);
      showAppToast(
        savedOffline
          ? 'Salvo offline — aguardando envio.'
          : wasEditing
            ? 'Lançamento atualizado!'
            : 'Lançamento salvo!',
      );
      refetch();
    } catch (error: any) {
      setErrorMsg(error.message || 'Erro ao salvar lançamento.');
    } finally {
      if (inFlightKey) {
        statusAdjustmentInFlightRef.current.delete(inFlightKey);
      }
      setLoading(false);
    }
  };

  const handleEdit = (lancamento: Lancamento) => {
    setEditingId(lancamento.id);
    setIsFormOpen(true);
    setTipo(lancamento.tipo);
    setData(lancamento.data);
    setEntryStatus(resolveLancamentoStatus(lancamento));
    setIsStatusManuallyEdited(true);
    setIsCategoryManuallyEdited(true);
    setObservacao(lancamento.observacao || '');
    setShowObservacao(Boolean(lancamento.observacao?.trim()));
    setVehicleId(lancamento.vehicle_id || '');
    setOdometroReceita(lancamento.odometro_receita ? lancamento.odometro_receita.toString() : '');
    
    if (lancamento.group_id) {
      const groupItems = lancamentos.filter(l => l.group_id === lancamento.group_id);
      setItems(groupItems.map(l => ({ categoriaId: l.categoria_id, valorStr: formatCurrency(l.valor) })));
    } else {
      setItems([{ categoriaId: lancamento.categoria_id, valorStr: formatCurrency(lancamento.valor) }]);
    }

    if (lancamento.vehicle_id) {
      setOdometer(lancamento.odometer ? lancamento.odometer.toString() : '');
      if (lancamento.fuel_price_per_liter) {
        setFuelPricePerLiterStr(formatCurrency(lancamento.fuel_price_per_liter));
      } else {
        setFuelPricePerLiterStr('');
      }
      setFuelType(lancamento.fuel_type || null);
      setIsFullTank(lancamento.is_full_tank ?? true);

      const isEvEdit =
        isElectricFuel(lancamento.fuel_type) ||
        isElectricVehicle(vehicles.find((v) => v.id === lancamento.vehicle_id));
      const obsLower = (lancamento.observacao || '').toLowerCase();
      const inferredFree = isEvEdit && Number(lancamento.valor) === 0;
      const inferredHome =
        isEvEdit &&
        !inferredFree &&
        (obsLower.includes('em casa') || obsLower.includes('residencial'));
      setIsFreeCharge(inferredFree);
      setChargeLocation(inferredHome ? 'home' : 'street');
      setEvKwhStr(isEvEdit && lancamento.fuel_liters ? lancamento.fuel_liters.toString() : '');
    } else {
      setOdometer('');
      setFuelPricePerLiterStr('');
      setFuelType(null);
      setIsFullTank(true);
      setChargeLocation('street');
      setIsFreeCharge(false);
      setEvKwhStr('');
    }
    
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const confirmDelete = (id: string) => {
    setDeletingId(id);
    setDeleteModalOpen(true);
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      const lancamento = lancamentos.find(l => l.id === deletingId);
      const removedIds: string[] = [];
      if (lancamento?.offlineQueueId && lancamento.syncStatus) {
        await removeOfflineQueueItem(lancamento.offlineQueueId);
      } else {
        const delBatch = writeBatch(db);
        if (lancamento?.group_id) {
          const targetGroupId = lancamento.group_id;
          try {
            const lancSnap = await getDocs(
              query(
                collection(db, 'lancamentos'),
                where('user_id', '==', user.id),
                where('group_id', '==', targetGroupId),
                limit(50),
              ),
            );
            lancSnap.docs.forEach((d) => {
              removedIds.push(d.id);
              delBatch.delete(d.ref);
            });
          } catch {
            lancamentos
              .filter((item) => item.group_id === targetGroupId)
              .forEach((item) => {
                removedIds.push(item.id);
                delBatch.delete(doc(db, 'lancamentos', item.id));
              });
          }
        } else {
          removedIds.push(deletingId);
          delBatch.delete(doc(db, 'lancamentos', deletingId));
        }
        await delBatch.commit();
        if (removedIds.length > 0) {
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'deleteMany',
            ids: removedIds,
          });
        }
      }
      setDeleteModalOpen(false);
      setDeletingId(null);
      showAppToast('Lançamento excluído!');
      refetch();
    } catch (error: any) {
      setErrorMsg(error.message || 'Erro ao excluir lançamento.');
    }
  };

  const openConfirmModal = (lancamento: Lancamento) => {
    setConfirmingLancamento(lancamento);
    setConfirmValorStr(formatCurrency(lancamento.valor));
    setConfirmData(lancamento.data || format(new Date(), 'yyyy-MM-dd'));
    setErrorMsg('');
  };

  const handleConfirmPlanned = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmingLancamento) return;
    const newValor = parseCurrency(confirmValorStr);
    if (newValor <= 0 || !confirmData) {
      setErrorMsg('Informe um valor maior que zero e uma data válida.');
      return;
    }

    const inFlightKey = `lan:${confirmingLancamento.id}`;
    if (statusAdjustmentInFlightRef.current.has(inFlightKey)) return;
    statusAdjustmentInFlightRef.current.add(inFlightKey);

    setConfirmLoading(true);
    setErrorMsg('');
    try {
      const target = confirmingLancamento;
      const updates: Record<string, unknown> = {
        status: 'realized',
        valor: newValor,
        data: confirmData,
      };
      const shouldIncrement = shouldIncrementPaidInstallmentOnConfirm(target);
      const linkedVehicle = shouldIncrement
        ? vehicles.find((v) => v.id === target.vehicle_id)
        : undefined;
      const nextPaid = linkedVehicle ? getNextPaidInstallments(linkedVehicle) : null;

      let confirmedOffline = false;
      if (!isNetworkOnline()) {
        confirmedOffline = true;
        await upsertOfflineLancamentoUpdate(user.id, target.id, updates);
        if (linkedVehicle && nextPaid !== null) {
          await upsertOfflineVehicleUpdate(user.id, linkedVehicle.id, {
            installments_paid: nextPaid,
          });
        }
      } else {
        try {
          if (target.group_id) {
            const batch = writeBatch(db);
            const groupItems = lancamentos.filter((i) => i.group_id === target.group_id);
            groupItems.forEach((i) => {
              batch.update(doc(db, 'lancamentos', i.id), {
                status: 'realized',
                data: confirmData,
                updatedAt: serverTimestamp(),
              });
            });
            if (linkedVehicle && nextPaid !== null) {
              batch.update(doc(db, 'vehicles', linkedVehicle.id), {
                installments_paid: nextPaid,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsertMany',
              items: groupItems.map((i) => ({ ...i, status: 'realized', data: confirmData })),
            });
          } else {
            const batch = writeBatch(db);
            batch.update(doc(db, 'lancamentos', target.id), {
              ...updates,
              updatedAt: serverTimestamp(),
            });
            if (linkedVehicle && nextPaid !== null) {
              batch.update(doc(db, 'vehicles', linkedVehicle.id), {
                installments_paid: nextPaid,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsert',
              item: { ...target, status: 'realized', valor: newValor, data: confirmData },
            });
          }
          if (linkedVehicle && nextPaid !== null) {
            notifyFinancePatch(user.id, {
              collection: 'vehicles',
              op: 'upsert',
              item: { ...linkedVehicle, installments_paid: nextPaid },
            });
          }
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            confirmedOffline = true;
            await upsertOfflineLancamentoUpdate(user.id, target.id, updates);
            if (linkedVehicle && nextPaid !== null) {
              await upsertOfflineVehicleUpdate(user.id, linkedVehicle.id, {
                installments_paid: nextPaid,
              });
            }
          } else {
            handleFirestoreError(err, OperationType.UPDATE, `lancamentos/${target.id}`);
          }
        }
      }

      const confirmMessage = confirmedOffline
        ? 'Salvo offline — aguardando envio.'
        : target.tipo === 'receita'
          ? 'Recebimento confirmado!'
          : 'Pagamento confirmado!';
      setSuccessMsg(confirmMessage);
      showAppToast(confirmMessage);
      setTimeout(() => setSuccessMsg(''), 3000);
      setConfirmingLancamento(null);
      refetch();
    } catch (error: any) {
      setErrorMsg(error.message || 'Erro ao confirmar lançamento.');
    } finally {
      statusAdjustmentInFlightRef.current.delete(inFlightKey);
      setConfirmLoading(false);
    }
  };

  const handleRevertToPlanned = async (target: Lancamento) => {
    const inFlightKey = `lan:${target.id}`;
    if (statusAdjustmentInFlightRef.current.has(inFlightKey)) return;
    statusAdjustmentInFlightRef.current.add(inFlightKey);

    try {
      const updates: Record<string, unknown> = { status: 'planned' };
      const shouldDecrement =
        !isPlannedLancamento(target) &&
        target.planned_source === 'vehicle_financing' &&
        Boolean(target.vehicle_id);
      const linkedVehicle = shouldDecrement
        ? vehicles.find((v) => v.id === target.vehicle_id)
        : undefined;
      const prevPaid = linkedVehicle ? getPreviousPaidInstallments(linkedVehicle) : null;

      let revertedOffline = false;
      if (!isNetworkOnline()) {
        revertedOffline = true;
        await upsertOfflineLancamentoUpdate(user.id, target.id, updates);
        if (linkedVehicle && prevPaid !== null) {
          await upsertOfflineVehicleUpdate(user.id, linkedVehicle.id, {
            installments_paid: prevPaid,
          });
        }
      } else {
        try {
          if (target.group_id) {
            const batch = writeBatch(db);
            const groupItems = lancamentos.filter((i) => i.group_id === target.group_id);
            groupItems.forEach((i) => {
              batch.update(doc(db, 'lancamentos', i.id), {
                status: 'planned',
                updatedAt: serverTimestamp(),
              });
            });
            if (linkedVehicle && prevPaid !== null) {
              batch.update(doc(db, 'vehicles', linkedVehicle.id), {
                installments_paid: prevPaid,
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsertMany',
              items: groupItems.map((i) => ({ ...i, status: 'planned' })),
            });
          } else if (linkedVehicle && prevPaid !== null) {
            const batch = writeBatch(db);
            batch.update(doc(db, 'lancamentos', target.id), {
              ...updates,
              updatedAt: serverTimestamp(),
            });
            batch.update(doc(db, 'vehicles', linkedVehicle.id), {
              installments_paid: prevPaid,
              updatedAt: serverTimestamp(),
            });
            await batch.commit();
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsert',
              item: { ...target, status: 'planned' },
            });
          } else {
            await updateDoc(doc(db, 'lancamentos', target.id), {
              ...updates,
              updatedAt: serverTimestamp(),
            });
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsert',
              item: { ...target, status: 'planned' },
            });
          }
          if (linkedVehicle && prevPaid !== null) {
            notifyFinancePatch(user.id, {
              collection: 'vehicles',
              op: 'upsert',
              item: { ...linkedVehicle, installments_paid: prevPaid },
            });
          }
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            revertedOffline = true;
            await upsertOfflineLancamentoUpdate(user.id, target.id, updates);
            if (linkedVehicle && prevPaid !== null) {
              await upsertOfflineVehicleUpdate(user.id, linkedVehicle.id, {
                installments_paid: prevPaid,
              });
            }
          } else {
            handleFirestoreError(err, OperationType.UPDATE, `lancamentos/${target.id}`);
          }
        }
      }

      const revertMsg = revertedOffline
        ? 'Salvo offline — aguardando envio.'
        : 'Lançamento marcado como previsto.';
      setSuccessMsg(revertMsg);
      showAppToast(revertMsg);
      setTimeout(() => setSuccessMsg(''), 3000);
      refetch();
    } catch (error: any) {
      setErrorMsg(error.message || 'Erro ao atualizar status.');
    } finally {
      statusAdjustmentInFlightRef.current.delete(inFlightKey);
    }
  };

  const formatMinutes = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = Math.round(minutes % 60);
    if (hours === 0) return `${mins}min`;
    if (mins === 0) return `${hours}h`;
    return `${hours}h ${mins}min`;
  };

  const getConsumptionForEntry = (l: Lancamento) => {
    if (!l.is_full_tank || !l.odometer || !l.vehicle_id) return null;

    const vehicleRefuelings = lancamentos
      .filter(entry => entry.vehicle_id === l.vehicle_id && entry.odometer != null && entry.tipo === 'despesa')
      .sort((a, b) => a.odometer! - b.odometer!); // Sort ascending by odometer

    const currentIndex = vehicleRefuelings.findIndex(entry => entry.id === l.id);
    if (currentIndex === -1) return null;

    // Find the previous full tank entry
    const previousFullTank = [...vehicleRefuelings.slice(0, currentIndex)].reverse().find(entry => entry.is_full_tank);
    if (!previousFullTank) return null;

    const distance = l.odometer - previousFullTank.odometer!;
    if (distance <= 0) return null;

    // Liters to consider: all liters from all entries (partial or full) that occurred AFTER the previous full tank
    // up to and including the current entry.
    const entriesInInterval = vehicleRefuelings.filter(entry => 
      entry.odometer! > previousFullTank.odometer! && entry.odometer! <= l.odometer!
    );

    const totalLiters = entriesInInterval.reduce((acc, entry) => acc + (entry.fuel_liters || 0), 0);

    if (totalLiters <= 0) return null;

    return distance / totalLiters;
  };

  const filteredLancamentos = lancamentos.filter((l) => {
    const dataLancamento = parseLocalDate(l.data);
    const monthStart = startOfMonth(selectedDate);
    const monthEnd = endOfMonth(selectedDate);
    
    const matchesMonth = isWithinInterval(dataLancamento, { start: monthStart, end: monthEnd });
    const matchesTipo = filterTipo === 'all' || l.tipo === filterTipo;
    const matchesCategoria = filterCategoriaId === 'all' || l.categoria_id === filterCategoriaId;
    const matchesVehicle = filterVehicleId === 'all' || l.vehicle_id === filterVehicleId;
    const matchesSearch = !searchTerm || 
      (l.observacao && l.observacao.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (l.categorias && l.categorias.nome.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (l.valor.toString().includes(searchTerm));
      
    return matchesMonth && matchesTipo && matchesCategoria && matchesVehicle && matchesSearch;
  });

   const groupedLancamentos = useMemo(() => {
    const allGroups: { [key: string]: Lancamento[] } = {};
    lancamentos.forEach(l => {
      if (l.group_id) {
        if (!allGroups[l.group_id]) allGroups[l.group_id] = [];
        allGroups[l.group_id].push(l);
      }
    });

    const processedGroups = new Set<string>();
    const result: any[] = [];

    const shiftAllocation = allocateRevenuesToShifts({ workShifts, lancamentos });

    const getShiftSummaryForEntry = (entry: Lancamento) => {
      if (!preferences.modulo_turnos || entry.tipo !== 'receita' || !entry.vehicle_id) {
        return { totalMinutes: null, earningPerHour: null };
      }
      const matchingShifts = workShifts.filter(
        (s) => s.type === 'work' && s.date === entry.data && s.vehicle_id === entry.vehicle_id,
      );
      if (matchingShifts.length === 0) {
        return { totalMinutes: null, earningPerHour: null };
      }
      const totalMinutes = matchingShifts.reduce((acc, s) => acc + calculateShiftNetMinutes(s), 0);
      if (totalMinutes <= 0) {
        return { totalMinutes: null, earningPerHour: null };
      }
      const totalAllocatedDayRevenue = matchingShifts.reduce(
        (acc, s) => acc + (shiftAllocation.byShiftId[s.id]?.allocatedRevenue || 0),
        0,
      );
      const effectiveRevenue = totalAllocatedDayRevenue > 0 ? totalAllocatedDayRevenue : Number(entry.valor) || 0;
      return {
        totalMinutes,
        earningPerHour: effectiveRevenue > 0 ? effectiveRevenue / (totalMinutes / 60) : null,
      };
    };

    filteredLancamentos.forEach(l => {
      if (l.group_id) {
        if (processedGroups.has(l.group_id)) return;
        
        const group = allGroups[l.group_id];
        const mainItem = group.find(item => item.km_rodados != null) || 
                         group.find(item => item.odometro_receita != null) || 
                         group[0];
        const total = group.reduce((acc, curr) => acc + Number(curr.valor), 0);
        const shiftMeta = getShiftSummaryForEntry({ ...mainItem, valor: total });
        const totalKmRodados = group.reduce((acc, curr) => acc + (Number(curr.km_rodados) || 0), 0);

        result.push({
          ...mainItem,
          valor: total,
          km_rodados: totalKmRodados > 0 ? totalKmRodados : mainItem.km_rodados,
          categoria_id: 'multiple',
          total_minutes: shiftMeta.totalMinutes,
          earning_per_hour: shiftMeta.earningPerHour
        });
        processedGroups.add(l.group_id);
      } else {
        const shiftMeta = getShiftSummaryForEntry(l);
        result.push({
          ...l,
          total_minutes: shiftMeta.totalMinutes,
          earning_per_hour: shiftMeta.earningPerHour
        });
      }
    });

    return result.sort((a, b) => {
      const dateA = parseLocalDate(a.data).getTime();
      const dateB = parseLocalDate(b.data).getTime();
      if (dateA !== dateB) return dateB - dateA;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [filteredLancamentos, lancamentos, workShifts, preferences.modulo_turnos]);

  const monthSummary = React.useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let receitasPrevistas = 0;
    let despesasPrevistas = 0;
    let plannedCount = 0;
    let pessoalKm = 0;
    let pessoalCusto = 0;
    filteredLancamentos.forEach(l => {
      const valor = Number(l.valor);
      if (isPlannedLancamento(l)) {
        plannedCount += 1;
        if (l.tipo === 'receita') receitasPrevistas += valor;
        else if (l.tipo === 'despesa') despesasPrevistas += valor;
        return;
      }
      if (l.tipo === 'receita') receitas += valor;
      else if (l.tipo === 'despesa') despesas += valor;
      else if (l.tipo === 'pessoal') {
        pessoalCusto += valor;
        pessoalKm += (l.km_rodados || 0);
      }
    });
    return {
      receitas,
      despesas,
      saldo: receitas - despesas,
      receitasPrevistas,
      despesasPrevistas,
      plannedCount,
      pessoalKm,
      pessoalCusto,
    };
  }, [filteredLancamentos]);

  const visibleLancamentos = groupedLancamentos.slice(0, visibleCount);
  const hasMore = visibleCount < groupedLancamentos.length;

  const hasTransactions = lancamentos.length > 0;

  // Clear selection whenever period or filters change to avoid accidental mutations
  useEffect(() => {
    setSelectedKeys(new Set());
  }, [selectedDate, filterTipo, filterCategoriaId, filterVehicleId, searchTerm]);

  const filteredRowKeys = useMemo(
    () => groupedLancamentos.map((row) => getRowSelectionKey(row)),
    [groupedLancamentos],
  );

  const selectedRawLancamentos = useMemo(
    () => expandSelectedLancamentos(selectedKeys, lancamentos),
    [selectedKeys, lancamentos],
  );

  const selectedRowCount = selectedKeys.size;
  const allFilteredSelected =
    filteredRowKeys.length > 0 && filteredRowKeys.every((key) => selectedKeys.has(key));

  const selectedTotalValue = useMemo(
    () =>
      groupedLancamentos.reduce((acc, row) => {
        if (!selectedKeys.has(getRowSelectionKey(row))) return acc;
        return acc + (Number(row.valor) || 0);
      }, 0),
    [groupedLancamentos, selectedKeys],
  );

  const hasSelectedLinkedGroups = useMemo(
    () => selectedRawLancamentos.some((item) => Boolean(item.group_id)),
    [selectedRawLancamentos],
  );

  const mergeEligibility = useMemo(
    () => validateMergeEligibility(selectedRowCount, selectedRawLancamentos),
    [selectedRowCount, selectedRawLancamentos],
  );

  const mergePreview = useMemo(() => {
    if (!bulkMergeOpen || !mergeEligibility.canMerge || !mergeEligibility.tipo) return null;
    return buildMergedLancamentoPayloads(
      selectedRawLancamentos,
      lancamentos,
      vehicles,
      categorias,
      {
        userId: user.id,
        tipo: mergeEligibility.tipo,
        data: mergeDate,
        vehicleId: mergeVehicleId || null,
        observacao: mergeObservacao,
        newGroupId: 'preview-group',
      },
    );
  }, [
    bulkMergeOpen,
    mergeEligibility,
    selectedRawLancamentos,
    lancamentos,
    vehicles,
    categorias,
    user.id,
    mergeDate,
    mergeVehicleId,
    mergeObservacao,
  ]);

  const toggleRowSelection = (row: Pick<Lancamento, 'id' | 'group_id'>) => {
    const key = getRowSelectionKey(row);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredRowKeys));
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
  };

  const toggleSelectionMode = () => {
    if (selectionMode) {
      exitSelectionMode();
    } else {
      setExpandedId(null);
      setSelectionMode(true);
      setErrorMsg('');
      setSuccessMsg('');
    }
  };

  const openBulkVehicleModal = () => {
    setBulkVehicleId(getDefaultMergeVehicleId(selectedRawLancamentos));
    setBulkVehicleOpen(true);
  };

  const openBulkObservacaoModal = () => {
    setBulkObservacao('');
    setBulkObservacaoMode('append');
    setBulkObsOpen(true);
  };

  const openBulkMergeModal = () => {
    if (!mergeEligibility.canMerge) return;
    setMergeDate(getDefaultMergeDate(selectedRawLancamentos, format(new Date(), 'yyyy-MM-dd')));
    setMergeVehicleId(getDefaultMergeVehicleId(selectedRawLancamentos));
    setMergeObservacao(buildDefaultMergedObservacao(selectedRawLancamentos));
    setBulkMergeOpen(true);
  };

  const handleBulkDelete = async () => {
    if (selectedRawLancamentos.length === 0) return;
    setBulkLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const refsToDelete = selectedRawLancamentos.map((item) => doc(db, 'lancamentos', item.id));

      for (const chunk of chunkArray(refsToDelete, 400)) {
        const batch = writeBatch(db);
        chunk.forEach((ref) => batch.delete(ref));
        await batch.commit();
      }

      const removedIds = selectedRawLancamentos.map((item) => item.id);
      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'deleteMany',
        ids: removedIds,
      });
      const removedRows = selectedRowCount;
      setBulkDeleteOpen(false);
      exitSelectionMode();
      const bulkDeleteMsg = `${removedRows} ${removedRows === 1 ? 'lançamento excluído' : 'lançamentos excluídos'} com sucesso.`;
      setSuccessMsg(bulkDeleteMsg);
      showAppToast(bulkDeleteMsg);
      refetch();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao excluir lançamentos selecionados.');
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkAssignVehicle = async () => {
    if (selectedRawLancamentos.length === 0) return;
    setBulkLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nowTs = serverTimestamp();
      const targetVehicle = bulkVehicleId || null;

      for (const chunk of chunkArray(selectedRawLancamentos, 400)) {
        const batch = writeBatch(db);
        chunk.forEach((item) => {
          batch.update(doc(db, 'lancamentos', item.id), {
            vehicle_id: targetVehicle,
            updatedAt: nowTs,
          });
        });
        await batch.commit();
      }

      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'upsertMany',
        items: selectedRawLancamentos.map((item) => ({
          ...item,
          vehicle_id: targetVehicle || undefined,
          vehicles: targetVehicle ? vehicles.find((v) => v.id === targetVehicle) : undefined,
        })),
      });
      const updatedRows = selectedRowCount;
      setBulkVehicleOpen(false);
      exitSelectionMode();
      const bulkVehMsg = targetVehicle
        ? `Veículo atribuído a ${updatedRows} ${updatedRows === 1 ? 'lançamento' : 'lançamentos'}.`
        : `Veículo removido de ${updatedRows} ${updatedRows === 1 ? 'lançamento' : 'lançamentos'}.`;
      setSuccessMsg(bulkVehMsg);
      showAppToast(bulkVehMsg);
      refetch();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao atribuir veículo aos lançamentos.');
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkObservacao = async () => {
    if (selectedRawLancamentos.length === 0) return;
    if (bulkObservacaoMode === 'append' && !bulkObservacao.trim()) return;
    setBulkLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nowTs = serverTimestamp();

      for (const chunk of chunkArray(selectedRawLancamentos, 400)) {
        const batch = writeBatch(db);
        chunk.forEach((item) => {
          const nextObs = buildUpdatedObservacao(item.observacao, bulkObservacao, bulkObservacaoMode);
          batch.update(doc(db, 'lancamentos', item.id), {
            observacao: nextObs,
            updatedAt: nowTs,
          });
        });
        await batch.commit();
      }

      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'upsertMany',
        items: selectedRawLancamentos.map((item) => ({
          ...item,
          observacao: buildUpdatedObservacao(item.observacao, bulkObservacao, bulkObservacaoMode),
        })),
      });
      const updatedRows = selectedRowCount;
      setBulkObsOpen(false);
      exitSelectionMode();
      const bulkObsMsg = `Observação atualizada em ${updatedRows} ${updatedRows === 1 ? 'lançamento' : 'lançamentos'}.`;
      setSuccessMsg(bulkObsMsg);
      showAppToast(bulkObsMsg);
      refetch();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao atualizar observação dos lançamentos.');
    } finally {
      setBulkLoading(false);
    }
  };

  const handleBulkMerge = async () => {
    if (!mergeEligibility.canMerge || !mergeEligibility.tipo || !mergeDate) return;
    setBulkLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const newGroupId = crypto.randomUUID();
      const result = buildMergedLancamentoPayloads(
        selectedRawLancamentos,
        lancamentos,
        vehicles,
        categorias,
        {
          userId: user.id,
          tipo: mergeEligibility.tipo,
          data: mergeDate,
          vehicleId: mergeVehicleId || null,
          observacao: mergeObservacao,
          newGroupId,
        },
      );

      const nowTs = serverTimestamp();
      const createdEntries = result.payloads.map((raw) => ({
        ref: doc(collection(db, 'lancamentos')),
        data: {
          ...sanitizeLancamentoInput(raw as Omit<Lancamento, 'id' | 'created_at' | 'categorias' | 'vehicles'>),
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      }));

      type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
      const ops: BatchOp[] = [];

      createdEntries.forEach(({ ref, data: docData }) => {
        ops.push((batch) => batch.set(ref, docData));
      });

      selectedRawLancamentos.forEach((item) => {
        ops.push((batch) => batch.delete(doc(db, 'lancamentos', item.id)));
      });

      for (const chunk of chunkArray(ops, 400)) {
        const batch = writeBatch(db);
        chunk.forEach((op) => op(batch));
        await batch.commit();
      }

      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'deleteMany',
        ids: selectedRawLancamentos.map((item) => item.id),
      });
      const mergeCreatedAt = new Date().toISOString();
      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'upsertMany',
        items: createdEntries.map(({ ref, data: docData }) => ({
          id: ref.id,
          ...docData,
          created_at: mergeCreatedAt,
        } as unknown as Lancamento)),
      });
      setBulkMergeOpen(false);
      exitSelectionMode();
      const bulkMergeMsg = result.isMultiple
        ? `Lançamentos mesclados em 1 registro múltiplo (${result.summaries.length} categorias).`
        : 'Lançamentos mesclados em 1 único registro com sucesso.';
      setSuccessMsg(bulkMergeMsg);
      showAppToast(bulkMergeMsg);
      refetch();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao mesclar lançamentos selecionados.');
    } finally {
      setBulkLoading(false);
    }
  };

  return (
    <div className={cn("space-y-6", selectionMode ? "pb-36 sm:pb-32" : "pb-20")}>
      {/* Page Navigation Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={onBack}
            className="h-10 w-10 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl"
          >
            <ChevronLeft className="h-6 w-6" />
          </Button>
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">Lançamentos</h1>
        </div>
        <div className="flex items-center gap-1.5">
          {hasTransactions && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleSelectionMode}
              title={selectionMode ? 'Cancelar seleção' : 'Selecionar vários lançamentos'}
              className={cn(
                "h-10 px-2.5 sm:px-3 transition-all rounded-xl gap-1.5 text-xs font-semibold",
                selectionMode
                  ? "bg-[#F59E0B] text-white hover:bg-[#D97706]"
                  : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
              )}
            >
              <CheckSquare className="h-4 w-4" />
              <span>{selectionMode ? 'Cancelar' : 'Selecionar'}</span>
            </Button>
          )}
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={() => setShowFilters(!showFilters)}
            className={cn(
              "h-10 w-10 transition-all rounded-xl",
              showFilters 
                ? "bg-[#F59E0B] text-white hover:bg-[#D97706]" 
                : "text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
            )}
          >
            <Filter className="h-6 w-6" />
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/50 text-red-600 dark:text-red-400 rounded-xl text-sm flex justify-between items-center">
          <span>{errorMsg}</span>
          <Button variant="ghost" size="sm" onClick={() => setErrorMsg('')}>OK</Button>
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-400 rounded-xl text-sm flex justify-between items-center">
          <span>{successMsg}</span>
          <Button variant="ghost" size="sm" onClick={() => setSuccessMsg('')}>OK</Button>
        </div>
      )}

      {!hasTransactions && (
        <OnboardingGuide
          step="transaction"
          title="Registre seu primeiro lançamento"
          description="Tudo pronto! Agora é só registrar seu primeiro gasto ou ganho para ver os gráficos."
          onClick={() => {
            setEditingId(null);
            setEntryStatus('realized');
            setIsStatusManuallyEdited(false);
            setIsFormOpen(true);
          }}
          buttonText="Novo Lançamento"
        />
      )}

      {/* Month Selector Header */}
      <div className="flex items-center justify-between bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800">
        <div className="w-10 sm:hidden"></div> {/* Spacer for mobile centering balance */}
        <div className="flex items-center justify-center flex-1">
          <Button
            variant="ghost"
            onClick={prevMonth}
            className="h-10 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full px-2 sm:px-3 flex items-center gap-1"
          >
            <ChevronLeft className="h-5 w-5" />
            <span className="hidden sm:inline text-xs capitalize">{format(subMonths(selectedDate, 1), 'MMM', { locale: ptBR })}</span>
          </Button>
          
          <div className="text-center mx-1 sm:mx-4 min-w-[120px] sm:min-w-[140px]">
            <h2 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 capitalize">
              {format(selectedDate, 'MMMM yyyy', { locale: ptBR })}
            </h2>
            <p className="text-[10px] sm:text-xs text-gray-500 dark:text-gray-400 tabular-nums">
              {filteredLancamentos.length}{' '}
              {filteredLancamentos.length === 1 ? 'lançamento' : 'lançamentos'}
            </p>
          </div>

          <Button
            variant="ghost"
            onClick={nextMonth}
            className="h-10 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full px-2 sm:px-3 flex items-center gap-1"
          >
            <span className="hidden sm:inline text-xs capitalize">{format(addMonths(selectedDate, 1), 'MMM', { locale: ptBR })}</span>
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>

        <div className="flex items-center justify-end w-10 sm:w-auto sm:ml-4 gap-2">
        </div>
      </div>

      {lancamentosMeta && (lancamentosMeta.loadingRange || lancamentosMeta.rangeError || lancamentosMeta.hitMaxPages) && (
        <div
          role="status"
          data-testid="lancamentos-window-status"
          className={`rounded-xl border px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            lancamentosMeta.rangeError
              ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-900/20 dark:text-red-300'
              : lancamentosMeta.hitMaxPages
                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-200'
                : 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/60 dark:bg-blue-900/20 dark:text-blue-200'
          }`}
        >
          <span>
            {lancamentosMeta.loadingRange
              ? 'Carregando lançamentos deste período...'
              : lancamentosMeta.rangeError
                ? lancamentosMeta.rangeError
                : 'Limite técnico atingido: até 10.000 lançamentos carregados nesta leitura.'}
          </span>
          {lancamentosMeta.rangeError && onEnsureDateRange && (
            <button
              type="button"
              onClick={() => {
                const bounds = getMonthDateBounds(selectedDate);
                void onEnsureDateRange(bounds.startDate, bounds.endDate);
              }}
              className="font-semibold underline underline-offset-2"
            >
              Tentar novamente
            </button>
          )}
          {!lancamentosMeta.loadingRange && !lancamentosMeta.rangeError && lancamentosMeta.mode === 'window_18m' && onLoadAllHistory && (
            <button
              type="button"
              onClick={() => void onLoadAllHistory()}
              className="font-semibold underline underline-offset-2"
            >
              Carregar histórico completo
            </button>
          )}
        </div>
      )}

      {/* Month Summary Cards */}
      <div className="hidden sm:grid grid-cols-2 lg:grid-cols-2 gap-3 sm:gap-4">
        <Card className="bg-white dark:bg-gray-900 border-none shadow-sm overflow-hidden">
          <CardContent className="p-3 sm:p-4 flex items-center gap-3 sm:gap-4">
            <div className="p-2 sm:p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl shrink-0">
              <TrendingUp className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-sm font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Receitas</p>
              <h3 className="text-sm sm:text-lg font-bold text-gray-900 dark:text-gray-100 truncate">
                {formatCurrency(monthSummary.receitas)}
              </h3>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-white dark:bg-gray-900 border-none shadow-sm overflow-hidden">
          <CardContent className="p-3 sm:p-4 flex items-center gap-3 sm:gap-4">
            <div className="p-2 sm:p-3 bg-red-50 dark:bg-red-900/20 rounded-xl shrink-0">
              <TrendingDown className="h-4 w-4 sm:h-5 sm:w-5 text-red-600 dark:text-red-400" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-sm font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Despesas</p>
              <h3 className="text-sm sm:text-lg font-bold text-gray-900 dark:text-gray-100 truncate">
                {formatCurrency(monthSummary.despesas)}
              </h3>
            </div>
          </CardContent>
        </Card>
      </div>
      {monthSummary.plannedCount > 0 && (
        <div
          data-testid="lancamentos-month-planned-note"
          className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/25 border border-dashed border-amber-200 dark:border-amber-800/60 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            {monthSummary.plannedCount === 1
              ? '1 previsto neste mês (fora dos totais realizados)'
              : `${monthSummary.plannedCount} previstos neste mês (fora dos totais realizados)`}
          </span>
          <span className="tabular-nums text-[11px]">
            {monthSummary.receitasPrevistas > 0 && `+${formatCurrency(monthSummary.receitasPrevistas)} `}
            {monthSummary.despesasPrevistas > 0 && `-${formatCurrency(monthSummary.despesasPrevistas)}`}
          </span>
        </div>
      )}

      {showFilters && (
        <Card className="border-none shadow-md bg-white dark:bg-gray-900 animate-in fade-in slide-in-from-top-4 duration-300">
          <CardContent className="pt-6">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Busca</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    placeholder="O que você procura?"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10 h-11 rounded-xl border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Tipo</label>
                <CustomSelect
                  value={filterTipo}
                  onChange={(val) => setFilterTipo(val as any)}
                  className="h-11 rounded-xl border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                  options={[
                    { value: 'all', label: 'Todos os Tipos' },
                    { value: 'receita', label: 'Receitas' },
                    { value: 'despesa', label: 'Despesas' }
                  ]}
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Categoria</label>
                <CustomSelect
                  value={filterCategoriaId}
                  onChange={setFilterCategoriaId}
                  className="h-11 rounded-xl border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                  options={[
                    { value: 'all', label: 'Todas as Categorias' },
                    ...categorias.map(c => ({ value: c.id, label: c.nome }))
                  ]}
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Veículo</label>
                <CustomSelect
                  value={filterVehicleId}
                  onChange={setFilterVehicleId}
                  className="h-11 rounded-xl border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                  options={[
                    { value: 'all', label: 'Todos os Veículos' },
                    ...vehicles.map(v => ({ value: v.id, label: `${v.name} - ${v.plate}` }))
                  ]}
                />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Modal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setErrorMsg('');
        }}
        title={editingId ? 'Editar Lançamento' : 'Novo Lançamento'}
        className="max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          {errorMsg && (
            <div className="px-3 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-xs rounded-lg border border-red-100 dark:border-red-800/50">
              {errorMsg}
            </div>
          )}

          {/* Row 1: Tipo + Compact Thumbs Status Toggle */}
          <div className="grid grid-cols-1 md:grid-cols-[1.3fr_0.9fr] gap-2.5 items-end">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Tipo</label>
              <div className={cn('grid gap-1.5', preferences.modulo_pessoal ? 'grid-cols-3' : 'grid-cols-2')}>
                <Button
                  type="button"
                  variant={tipo === 'receita' ? 'default' : 'outline'}
                  className={cn(
                    'h-10 text-[11px] font-bold uppercase tracking-wide px-2',
                    tipo === 'receita'
                      ? 'bg-[#10B981] hover:bg-[#059568] border-none text-white shadow-sm'
                      : 'border-gray-200 dark:border-gray-700 text-gray-500',
                  )}
                  onClick={() => setTipo('receita')}
                >
                  Receita
                </Button>
                <Button
                  type="button"
                  variant={tipo === 'despesa' ? 'default' : 'outline'}
                  className={cn(
                    'h-10 text-[11px] font-bold uppercase tracking-wide px-2',
                    tipo === 'despesa'
                      ? 'bg-[#EF4444] hover:bg-[#DC2626] border-none text-white shadow-sm'
                      : 'border-gray-200 dark:border-gray-700 text-gray-500',
                  )}
                  onClick={() => setTipo('despesa')}
                >
                  Despesa
                </Button>
                {preferences.modulo_pessoal && (
                  <Button
                    type="button"
                    variant={tipo === 'pessoal' ? 'default' : 'outline'}
                    className={cn(
                      'h-10 text-[11px] font-bold uppercase tracking-wide px-2',
                      tipo === 'pessoal'
                        ? 'bg-blue-600 hover:bg-blue-700 border-none text-white shadow-sm'
                        : 'border-gray-200 dark:border-gray-700 text-gray-500',
                    )}
                    onClick={() => setTipo('pessoal')}
                  >
                    Pessoal
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Situação</label>
              <button
                type="button"
                data-testid="lancamento-status-toggle"
                aria-pressed={entryStatus === 'realized'}
                onClick={() => {
                  setEntryStatus((prev) => (prev === 'realized' ? 'planned' : 'realized'));
                  setIsStatusManuallyEdited(true);
                }}
                className={cn(
                  'w-full h-10 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer',
                  entryStatus === 'realized'
                    ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-400 dark:border-emerald-700 text-[#059568] dark:text-[#10B981]'
                    : 'bg-gray-50 dark:bg-gray-800/70 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400',
                )}
              >
                {entryStatus === 'realized' ? (
                  <>
                    <ThumbsUp className="h-4 w-4 text-[#059568] dark:text-[#10B981] shrink-0" aria-hidden="true" />
                    <span>Já aconteceu</span>
                    <span className="sr-only">Realizado</span>
                  </>
                ) : (
                  <>
                    <ThumbsDown className="h-4 w-4 text-gray-400 dark:text-gray-500 shrink-0" aria-hidden="true" />
                    <span>Ainda vai acontecer</span>
                    <span className="sr-only">Previsto</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Row 2: Data + Veículo side by side */}
          <div className="grid grid-cols-2 gap-2.5 items-end">
            <div className="space-y-1">
              <label htmlFor="lanc-entry-date" className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                Data
              </label>
              <Input
                id="lanc-entry-date"
                type="date"
                className="h-10 text-sm"
                value={data}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setData(nextDate);
                  if (!editingId && nextDate) {
                    setEntryStatus(suggestStatusForDate(nextDate, format(new Date(), 'yyyy-MM-dd')));
                  }
                }}
                required
              />
            </div>

            {tipo === 'pessoal' ? (
              vehicles.filter(v => isVehicleAvailableForNewSelection(v) || v.id === vehicleId).length > 1 ? (
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Veículo</label>
                  <CustomSelect
                    value={vehicleId}
                    onChange={handleVehicleSelectionChange}
                    options={vehicles
                      .filter(v => isVehicleAvailableForNewSelection(v) || v.id === vehicleId)
                      .map(v => ({ value: v.id, label: `${v.name} (${v.plate})` }))}
                    placeholder="Selecione..."
                    className="h-10 text-sm"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label htmlFor="lanc-pessoal-odometer" className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                    Odômetro (km)
                  </label>
                  <Input
                    id="lanc-pessoal-odometer"
                    type="number"
                    inputMode="numeric"
                    placeholder="Ex: 50100"
                    value={odometer}
                    onChange={(e) => {
                      setOdometer(e.target.value);
                      setIsOdometerManuallyEdited(true);
                    }}
                    className="h-10 text-sm"
                    required
                  />
                </div>
              )
            ) : vehicles.filter(v => isVehicleAvailableForNewSelection(v) || v.id === vehicleId).length > 0 ? (
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Veículo</label>
                <CustomSelect
                  value={vehicleId}
                  onChange={handleVehicleSelectionChange}
                  options={[
                    { value: '', label: 'Nenhum' },
                    ...vehicles
                      .filter(v => isVehicleAvailableForNewSelection(v) || v.id === vehicleId)
                      .map(v => ({ value: v.id, label: `${v.name} (${v.plate})` }))
                  ]}
                  className="h-10 text-sm"
                />
              </div>
            ) : (
              <div />
            )}
          </div>

          {tipo === 'pessoal' ? (
            <div className="space-y-2.5">
              {vehicles.filter(v => isVehicleAvailableForNewSelection(v) || v.id === vehicleId).length > 1 && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                  <div className="min-w-0">
                    <label htmlFor="lanc-pessoal-odometer-multi" className="text-xs font-medium text-gray-700 dark:text-gray-300">
                      Odômetro final (km)
                    </label>
                    {lastReferenceOdometer > 0 && (
                      <span className="ml-2 text-[10px] text-gray-400 tabular-nums">Ant.: {lastReferenceOdometer} km</span>
                    )}
                  </div>
                  <Input
                    id="lanc-pessoal-odometer-multi"
                    type="number"
                    inputMode="numeric"
                    placeholder="Ex: 50100"
                    value={odometer}
                    onChange={(e) => {
                      setOdometer(e.target.value);
                      setIsOdometerManuallyEdited(true);
                    }}
                    className="w-28 h-8 text-sm text-right"
                    required
                  />
                </div>
              )}

              {vehicleId && odometer && personalKmRodados > 0 && (() => {
                const { consumption } = getPersonalUseData(vehicleId);
                return (
                  <div className="px-3 py-2 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-100 dark:border-blue-800/50 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs tabular-nums">
                    <span className="text-blue-700 dark:text-blue-300">
                      <span>Distância Percorrida:</span>{' '}
                      <strong>{Math.round(personalKmRodados).toLocaleString('pt-BR')} km</strong>
                    </span>
                    <span className="text-blue-600/90 dark:text-blue-300/90">
                      Média: <strong>{consumption.toFixed(1)} {isElectricSelected ? 'km/kWh' : 'km/L'}</strong>
                    </span>
                    <span className="text-blue-700 dark:text-blue-300">
                      Custo est.: <strong>{formatCurrency(personalCalculatedValue)}</strong>
                    </span>
                  </div>
                );
              })()}

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Observação (Onde você foi?)</label>
                <Input
                  type="text"
                  placeholder="Ex: Fui ao mercado / academia"
                  value={observacao}
                  onChange={(e) => setObservacao(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
            </div>
          ) : (
            <React.Fragment>
              {/* Row 3: Categories + Values side by side */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-gray-500 dark:text-gray-400">Categoria e valor</label>
                  <Button type="button" variant="outline" size="sm" onClick={addItem} className="h-7 px-2 gap-1 text-[11px]">
                    <Plus className="h-3 w-3" /> Item
                  </Button>
                </div>

                {items.map((item, index) => (
                  <div
                    key={index}
                    className={cn(
                      'grid gap-2 items-end',
                      items.length > 1
                        ? 'grid-cols-[1.2fr_0.8fr_auto]'
                        : 'grid-cols-[1.2fr_0.8fr]',
                    )}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <CustomSelect
                        value={item.categoriaId}
                        onChange={(val) => updateItem(index, 'categoriaId', val)}
                        options={filteredCategorias.map(c => ({ value: c.id, label: c.nome }))}
                        placeholder="Categoria..."
                        className="h-10 text-sm"
                        inline
                      />
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <Input
                        type="text"
                        inputMode="decimal"
                        placeholder="R$ 0,00"
                        value={isEvChargingEntry && chargeLocation === 'street' && isFreeCharge && index === 0 ? formatCurrency(0) : item.valorStr}
                        onChange={(e) => updateItem(index, 'valorStr', e.target.value)}
                        disabled={isEvChargingEntry && chargeLocation === 'street' && isFreeCharge && index === 0}
                        className="h-10 text-sm font-semibold tabular-nums"
                        required
                      />
                    </div>
                    {items.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => removeItem(index)}
                        className="h-10 w-10 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0"
                        aria-label="Remover item"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}

                {isEvChargingEntry && chargeLocation === 'street' && isFreeCharge && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    Recarga gratuita marcada (R$ 0,00).
                  </p>
                )}
                {isEvChargingEntry && chargeLocation === 'home' && (
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Valor calculado automaticamente (kWh × tarifa residencial).
                  </p>
                )}

                {items.length > 1 && (
                  <div className="flex justify-between items-center px-3 py-1.5 bg-amber-50 dark:bg-amber-900/20 rounded-lg border border-amber-100 dark:border-amber-800/50">
                    <span className="text-xs font-semibold text-amber-900 dark:text-amber-100">Total</span>
                    <span className="text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums">{formatCurrency(totalValor)}</span>
                  </div>
                )}
              </div>

              {/* Row 4: Discreet single-line Odometer + conditional fuel/EV details */}
              {useVehicle && (
                <div className="space-y-2">
                  {tipo === 'receita' ? (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-blue-50/60 dark:bg-blue-900/15 border border-blue-100/80 dark:border-blue-800/40">
                      <div className="min-w-0">
                        <label htmlFor="lanc-receita-odometer" className="text-xs font-medium text-blue-900 dark:text-blue-100">
                          Odômetro (km)
                        </label>
                        {lastReferenceOdometer > 0 && (
                          <span className="ml-1.5 text-[10px] text-blue-600/80 dark:text-blue-400 tabular-nums">
                            Ant.: {lastReferenceOdometer}
                          </span>
                        )}
                      </div>
                      <Input
                        id="lanc-receita-odometer"
                        type="number"
                        inputMode="numeric"
                        placeholder="Opcional"
                        value={odometroReceita}
                        onChange={(e) => setOdometroReceita(e.target.value)}
                        className="w-28 sm:w-32 h-8 text-sm text-right bg-white dark:bg-gray-900"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                        <div className="min-w-0">
                          <label htmlFor="lanc-despesa-odometer" className="text-xs font-medium text-gray-700 dark:text-gray-300">
                            Odômetro Atual (KM){isOdometerRequired() ? ' *' : ''}
                          </label>
                          {lastExpenseReferenceOdometer > 0 && (
                            <span className="ml-1.5 text-[10px] text-gray-500 dark:text-gray-400 tabular-nums">
                              Atual: {lastExpenseReferenceOdometer.toLocaleString('pt-BR')} km
                            </span>
                          )}
                        </div>
                        <Input
                          id="lanc-despesa-odometer"
                          type="number"
                          inputMode="numeric"
                          placeholder={lastExpenseReferenceOdometer > 0 ? String(lastExpenseReferenceOdometer) : 'Opcional'}
                          value={odometer}
                          onChange={(e) => {
                            setOdometer(e.target.value);
                            setIsOdometerManuallyEdited(true);
                          }}
                          className="w-28 sm:w-32 h-8 text-sm text-right bg-white dark:bg-gray-900"
                          required={useVehicle && tipo === 'despesa' && isOdometerRequired()}
                        />
                      </div>

                      {isEvChargingEntry && (
                        <div className="space-y-2 px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleChargeLocationChange('street')}
                              className={cn(
                                'py-1.5 px-2 rounded-md text-xs font-medium border transition-colors cursor-pointer',
                                chargeLocation === 'street'
                                  ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-500 dark:text-emerald-300'
                                  : 'bg-white border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300',
                              )}
                            >
                              Na Rua
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChargeLocationChange('home')}
                              className={cn(
                                'py-1.5 px-2 rounded-md text-xs font-medium border transition-colors cursor-pointer',
                                chargeLocation === 'home'
                                  ? 'bg-emerald-50 border-emerald-500 text-emerald-700 dark:bg-emerald-900/30 dark:border-emerald-500 dark:text-emerald-300'
                                  : 'bg-white border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300',
                              )}
                            >
                              Em Casa
                            </button>
                          </div>

                          {chargeLocation === 'street' ? (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label htmlFor="isFreeCharge" className="inline-flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  id="isFreeCharge"
                                  checked={isFreeCharge}
                                  onChange={(e) => handleFreeChargeToggle(e.target.checked)}
                                  className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                                />
                                Recarga gratuita
                              </label>
                              {isFreeCharge && (
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  inputMode="decimal"
                                  placeholder="kWh"
                                  aria-label="Energia Carregada (kWh)"
                                  value={evKwhStr}
                                  onChange={(e) => handleEvKwhChange(e.target.value)}
                                  className="w-24 h-8 text-xs text-right"
                                />
                              )}
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-0.5">
                                <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Energia (kWh)</label>
                                <Input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  inputMode="decimal"
                                  placeholder="35.0"
                                  value={evKwhStr}
                                  onChange={(e) => handleEvKwhChange(e.target.value)}
                                  className="h-8 text-xs"
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">R$/kWh</label>
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="R$ 0,90"
                                  value={fuelPricePerLiterStr}
                                  onChange={(e) => handleFuelPricePerUnitChange(e.target.value)}
                                  className="h-8 text-xs"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {isCombustivel() && preferences.modulo_abastecimento_detalhado && (
                        <PremiumLockedOverlay
                          user={user}
                          onUnlock={() => { setPremiumFeatureName('Abastecimento Detalhado'); setIsPremiumModalOpen(true); }}
                        >
                          {isElectricSelected ? (
                            <div className="grid grid-cols-2 gap-2 w-full px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                              {chargeLocation === 'street' && !isFreeCharge && (
                                <>
                                  <div className="space-y-0.5">
                                    <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Tarifa (R$/kWh)</label>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      placeholder="R$ 0,00"
                                      value={fuelPricePerLiterStr}
                                      onChange={(e) => handleFuelPricePerUnitChange(e.target.value)}
                                      className="h-8 text-xs"
                                    />
                                  </div>
                                  <div className="space-y-0.5">
                                    <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Energia</label>
                                    <Input
                                      type="text"
                                      value={
                                        parseCurrency(fuelPricePerLiterStr) > 0 && parseCurrency(items[0]?.valorStr || '') > 0
                                          ? `${(calculateEnergyAmountFromCost(parseCurrency(items[0]?.valorStr || ''), parseCurrency(fuelPricePerLiterStr)) ?? 0).toFixed(2)} kWh`
                                          : '0.00 kWh'
                                      }
                                      disabled
                                      className="h-8 text-xs bg-gray-100 dark:bg-gray-800"
                                    />
                                  </div>
                                </>
                              )}
                              <div className="flex items-center col-span-2">
                                <input
                                  type="checkbox"
                                  id="isFullTank"
                                  checked={isFullTank}
                                  onChange={(e) => setIsFullTank(e.target.checked)}
                                  className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                                />
                                <label htmlFor="isFullTank" className="ml-2 text-xs font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                                  Carga Completa (100%)?
                                </label>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2 w-full px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                              {(!vehicleId || vehicles.find(v => v.id === vehicleId)?.fuel_type === 'flex' || !vehicles.find(v => v.id === vehicleId)?.fuel_type) && (
                                <div className="space-y-0.5 col-span-2 sm:col-span-1">
                                  <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Combustível</label>
                                  <CustomSelect
                                    value={fuelType || ''}
                                    onChange={(val) => setFuelType(val as FuelType)}
                                    options={[
                                      { value: 'gasolina', label: 'Gasolina' },
                                      { value: 'etanol', label: 'Álcool / Etanol' },
                                      { value: 'diesel', label: 'Diesel' },
                                      { value: 'gnv', label: 'GNV' },
                                    ]}
                                    placeholder="Selecione..."
                                    className="h-8 text-xs"
                                  />
                                </div>
                              )}
                              <div className="space-y-0.5">
                                <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">R$/Litro</label>
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="R$ 0,00"
                                  value={fuelPricePerLiterStr}
                                  onChange={(e) => setFuelPricePerLiterStr(formatCurrencyInput(e.target.value))}
                                  className="h-8 text-xs"
                                  required={useVehicle && tipo === 'despesa' && isCombustivel() && !isElectricSelected && isPremium(user)}
                                />
                              </div>
                              <div className="space-y-0.5">
                                <label className="text-[11px] font-medium text-gray-600 dark:text-gray-300">Litros</label>
                                <Input
                                  type="text"
                                  value={
                                    parseCurrency(fuelPricePerLiterStr) > 0 && parseCurrency(items[0]?.valorStr || '') > 0
                                      ? (parseCurrency(items[0]?.valorStr || '') / parseCurrency(fuelPricePerLiterStr)).toFixed(2) + ' L'
                                      : '0.00 L'
                                  }
                                  disabled
                                  className="h-8 text-xs bg-gray-100 dark:bg-gray-800"
                                />
                              </div>
                              <div className="flex items-center col-span-2">
                                <input
                                  type="checkbox"
                                  id="isFullTank"
                                  checked={isFullTank}
                                  onChange={(e) => setIsFullTank(e.target.checked)}
                                  className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                                />
                                <label htmlFor="isFullTank" className="ml-2 text-xs font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                                  Tanque Cheio?
                                </label>
                              </div>
                            </div>
                          )}
                        </PremiumLockedOverlay>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Automatic Shift Link Info (compact) */}
              {useVehicle && tipo === 'receita' && preferences.modulo_turnos && matchingFormShifts.length > 0 && (
                <div className="flex items-center gap-2 px-2.5 py-1.5 bg-indigo-50/70 dark:bg-indigo-900/20 rounded-lg border border-indigo-100 dark:border-indigo-800/50 text-[11px] text-indigo-800 dark:text-indigo-200">
                  <Clock className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="truncate">
                    {matchingFormShifts.length === 1
                      ? `Vínculo automático ao turno (${matchingFormShifts[0].start_time.slice(0, 5)} – ${matchingFormShifts[0].end_time ? matchingFormShifts[0].end_time.slice(0, 5) : 'Ativo'})`
                      : `Rateio em ${matchingFormShifts.length} turnos (${formatMinutesDuration(matchingFormShiftMinutes)})`}
                  </span>
                </div>
              )}

              {/* Collapsed Observação */}
              <div>
                {!showObservacao && !observacao ? (
                  <button
                    type="button"
                    data-testid="toggle-observacao-button"
                    onClick={() => setShowObservacao(true)}
                    className="text-xs font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 inline-flex items-center gap-1 py-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Adicionar observação
                  </button>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label htmlFor="lanc-observacao" className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        Observação
                      </label>
                      {!observacao && (
                        <button
                          type="button"
                          onClick={() => setShowObservacao(false)}
                          className="text-[10px] text-gray-400 hover:text-gray-600 cursor-pointer"
                        >
                          Ocultar
                        </button>
                      )}
                    </div>
                    <Input
                      id="lanc-observacao"
                      type="text"
                      placeholder="Detalhes do lançamento..."
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                      className="h-9 text-sm"
                    />
                  </div>
                )}
              </div>
            </React.Fragment>
          )}

          <div className="flex flex-row justify-end pt-2 gap-2 border-t border-gray-100 dark:border-gray-800">
            <Button
              type="button"
              variant="ghost"
              className="flex-1 sm:flex-none h-10"
              onClick={() => {
                setEditingId(null);
                setItems([{ categoriaId: '', valorStr: '' }]);
                setObservacao('');
                setShowObservacao(false);
                setIsCategoryManuallyEdited(false);
                didAutoSelectVehicleRef.current = false;
                setChargeLocation('street');
                setIsFreeCharge(false);
                setEvKwhStr('');
                setIsFormOpen(false);
              }}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading || (tipo !== 'pessoal' && filteredCategorias.length === 0)}
              className="flex-1 sm:flex-none h-10 bg-[#F59E0B] hover:bg-[#D97706] text-white font-semibold"
            >
              {loading ? 'Salvando...' : editingId ? 'Atualizar Lançamento' : 'Salvar Lançamento'}
            </Button>
          </div>
        </form>
      </Modal>

      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardContent className="p-0">
          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
              <thead className="bg-gray-50 dark:bg-gray-800/50 text-[10px] uppercase tracking-wider font-bold text-gray-500 dark:text-gray-400">
                <tr>
                  {selectionMode && (
                    <th className="pl-5 pr-2 py-4 w-10">
                      <button
                        type="button"
                        onClick={toggleSelectAllFiltered}
                        disabled={filteredRowKeys.length === 0}
                        aria-label={allFilteredSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                        className="flex items-center justify-center text-gray-400 hover:text-[#F59E0B] disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        {allFilteredSelected ? (
                          <CheckSquare className="h-4 w-4 text-[#F59E0B]" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                    </th>
                  )}
                  <th className="px-6 py-4">Data</th>
                  <th className="px-6 py-4">Tipo</th>
                  <th className="px-6 py-4">Categoria</th>
                  <th className="px-6 py-4">Veículo</th>
                  <th className="px-6 py-4">Observação</th>
                  <th className="px-6 py-4 text-right">Valor</th>
                  <th className="px-6 py-4 text-center">Ações</th>
                </tr>
              </thead>
              <tbody>
                {visibleLancamentos.length === 0 ? (
                  <tr>
                    <td colSpan={selectionMode ? 8 : 7} className="px-6 py-12 text-center text-gray-500 dark:text-gray-400">
                      Nenhum lançamento encontrado para este período.
                    </td>
                  </tr>
                ) : (
                  visibleLancamentos.map((l) => {
                    const isMultiple = l.categoria_id === 'multiple';
                    const groupItems = isMultiple ? lancamentos.filter(item => item.group_id === l.group_id) : [];
                    const isExpanded = !selectionMode && expandedId === l.id;
                    const isSelected = selectionMode && selectedKeys.has(getRowSelectionKey(l));
                    const isPlanned = isPlannedLancamento(l);

                    return (
                      <React.Fragment key={l.id}>
                        <tr 
                          onClick={() => selectionMode ? toggleRowSelection(l) : setExpandedId(isExpanded ? null : l.id)}
                          className={cn(
                            "border-b border-gray-50 dark:border-gray-800/50 hover:bg-gray-50/50 dark:hover:bg-gray-800/20 transition-colors group cursor-pointer",
                            isPlanned && "opacity-80 bg-amber-50/30 dark:bg-amber-950/10",
                            isExpanded && "bg-gray-50 dark:bg-gray-800/40",
                            isSelected && "bg-amber-50/70 dark:bg-amber-900/15 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                          )}
                        >
                          {selectionMode && (
                            <td className="pl-5 pr-2 py-4 w-10">
                              <span
                                className={cn(
                                  "flex h-5 w-5 items-center justify-center rounded-md border transition-colors",
                                  isSelected
                                    ? "bg-[#F59E0B] border-[#F59E0B] text-white"
                                    : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900"
                                )}
                              >
                                {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                              </span>
                            </td>
                          )}
                          <td className="px-6 py-4 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">
                            {format(parseLocalDate(l.data), 'dd/MM/yyyy')}
                          </td>
                          <td className="px-6 py-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                                l.tipo === 'receita'
                                  ? 'bg-green-50 dark:bg-[#059568]/10 text-[#059568] dark:text-[#10B981]'
                                  : l.tipo === 'pessoal'
                                  ? 'bg-blue-50 dark:bg-blue-900/10 text-blue-600 dark:text-blue-400'
                                  : 'bg-red-50 dark:bg-[#EF4444]/10 text-[#EF4444] dark:text-[#F87171]'
                              }`}
                            >
                              {l.tipo === 'receita' ? 'Receita' : l.tipo === 'pessoal' ? 'Pessoal' : 'Despesa'}
                            </span>
                            {isPlanned && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-900/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                                <Clock className="h-2.5 w-2.5" />
                                Previsto
                              </span>
                            )}
                          </div>
                          </td>
                          <td className="px-6 py-4 text-sm font-medium text-gray-900 dark:text-gray-100">
                            {isMultiple ? (
                              <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                                Múltipla
                                <span className="px-1.5 py-0.5 bg-amber-100 dark:bg-amber-900/30 rounded text-[10px]">{groupItems.length} itens</span>
                              </span>
                            ) : (
                              l.categorias?.nome || 'N/A'
                            )}
                            {l.fuel_type && (
                              <span className="ml-2 inline-flex items-center rounded-md bg-blue-50 dark:bg-blue-900/20 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                {formatFuelTypeLabel(l.fuel_type)}
                              </span>
                            )}
                            {l.syncStatus && (
                              <SyncStatusBadge syncStatus={l.syncStatus} syncError={l.syncError} className="ml-2" />
                            )}
                          </td>
                          <td className="px-6 py-4">
                            {l.vehicles ? (
                              <span className="inline-flex items-center gap-1.5 rounded-md bg-gray-100 dark:bg-gray-800 px-2 py-1 text-[10px] font-medium text-gray-600 dark:text-gray-300">
                                <Car className="h-3 w-3" />
                                {l.vehicles.name}
                              </span>
                            ) : (
                              <span className="text-gray-400 dark:text-gray-500">-</span>
                            )}
                          </td>
                          <td className="px-6 py-4 max-w-[200px] truncate text-xs text-gray-500 dark:text-gray-400" title={l.observacao}>
                            {l.observacao || '-'}
                          </td>
                          <td
                            className={`px-6 py-4 text-right font-bold text-sm whitespace-nowrap ${
                              l.tipo === 'receita' ? 'text-[#059568] dark:text-[#10B981]' : 
                              l.tipo === 'pessoal' ? 'text-blue-500 dark:text-blue-400 opacity-80' :
                              'text-[#EF4444] dark:text-[#F87171]'
                            }`}
                          >
                            {l.tipo === 'receita' ? '+' : l.tipo === 'pessoal' ? 'ℹ ' : '-'}{formatCurrency(l.valor)}
                          </td>
                          <td className="px-6 py-4 text-center">
                            <div className={cn("flex items-center justify-center space-x-1 transition-opacity", isPlanned ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
                              {isPlanned && (
                                <button
                                  type="button"
                                  data-testid={`confirm-planned-${l.id}`}
                                  title={l.tipo === 'receita' ? 'Confirmar recebimento' : 'Confirmar pagamento'}
                                  onClick={(e) => { e.stopPropagation(); openConfirmModal(l); }}
                                  className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {l.tipo === 'receita' ? 'Recebi' : 'Paguei'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleEdit(l); }}
                                className="p-2 text-gray-400 dark:text-gray-500 hover:text-[#F59E0B] dark:hover:text-[#FBBF24] hover:bg-orange-50 dark:hover:bg-[#F59E0B]/10 rounded-lg transition-colors"
                              >
                                <Edit2 className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); confirmDelete(l.id); }}
                                className="p-2 text-gray-400 dark:text-gray-500 hover:text-[#EF4444] dark:hover:text-[#F87171] hover:bg-red-50 dark:hover:bg-[#EF4444]/10 rounded-lg transition-colors"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-gray-50/50 dark:bg-gray-800/10">
                            <td colSpan={7} className="px-6 py-4">
                              <div className="space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                                {isMultiple && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {groupItems.map((item, idx) => (
                                      <div key={idx} className="flex items-center justify-between p-2 bg-white dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-800">
                                        <span className="text-xs font-medium text-gray-600 dark:text-gray-400">{item.categorias?.nome}</span>
                                        <span className="text-xs font-bold text-gray-900 dark:text-gray-100">{formatCurrency(item.valor)}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-gray-100 dark:border-gray-800">
                                  {l.km_rodados != null && (
                                    <>
                                      <div className="flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400">
                                        <TrendingUp className="h-3.5 w-3.5" />
                                        {Math.round(l.km_rodados).toLocaleString('pt-BR')} KM rodados para este lançamento
                                      </div>
                                      {l.km_rodados > 0 && l.tipo !== 'pessoal' && (
                                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                          <DollarSign className="h-3.5 w-3.5" />
                                          {isPremium(user) ? (
                                            `Lucro por KM: ${formatCurrency(Number(l.valor) / l.km_rodados)}/km`
                                          ) : (
                                            <span className="flex items-center gap-1 opacity-60">
                                              <Lock className="h-3 w-3" /> Lucro por KM: (Premium)
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </>
                                  )}
                                  {l.is_full_tank && getConsumptionForEntry(l) !== null && (
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400">
                                      <TrendingUp className="h-3.5 w-3.5" />
                                      Eficiência: {getConsumptionForEntry(l)!.toFixed(2).replace('.', ',')} {getEnergyLabels(isElectricFuel(l.fuel_type) || isElectricVehicle(l.vehicles)).efficiencyUnit}
                                    </div>
                                  )}
                                  {(l as any).total_minutes != null && (
                                    <>
                                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                                        <Clock className="h-3.5 w-3.5" />
                                        Tempo trabalhado: {formatMinutes((l as any).total_minutes)}
                                      </div>
                                      {(l as any).earning_per_hour != null && (
                                        <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400">
                                          <TrendingUp className="h-3.5 w-3.5" />
                                          {isPremium(user) ? (
                                            `Ganho por hora: ${formatCurrency((l as any).earning_per_hour)}/h`
                                          ) : (
                                            <span className="flex items-center gap-1 opacity-60">
                                              <Lock className="h-3 w-3" /> Ganho por hora: (Premium)
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </>
                                  )}
                                  {l.observacao && (
                                    <div className="text-xs text-gray-500 dark:text-gray-400 italic">
                                      Obs: {l.observacao}
                                    </div>
                                  )}
                                  <div className="ml-auto flex items-center gap-2">
                                    {isPlanned ? (
                                      <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); openConfirmModal(l); }}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        {l.tipo === 'receita' ? 'Confirmar recebimento' : 'Confirmar pagamento'}
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        data-testid={`revert-planned-${l.id}`}
                                        onClick={(e) => { e.stopPropagation(); void handleRevertToPlanned(l); }}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/30 transition-colors"
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Voltar para previsto
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-800">
            {visibleLancamentos.length === 0 ? (
              <div className="p-12 text-center text-gray-500 dark:text-gray-400">
                Nenhum lançamento encontrado para este período.
              </div>
            ) : (
              visibleLancamentos.map((l) => {
                const isMultiple = l.categoria_id === 'multiple';
                const groupItems = isMultiple ? lancamentos.filter(item => item.group_id === l.group_id) : [];
                const isExpanded = !selectionMode && expandedId === l.id;
                const isSelected = selectionMode && selectedKeys.has(getRowSelectionKey(l));
                const isPlanned = isPlannedLancamento(l);

                return (
                  <div 
                    key={l.id} 
                    className={cn(
                      "p-4 active:bg-gray-50 dark:active:bg-gray-800/50 transition-colors cursor-pointer",
                      isPlanned && "opacity-80 bg-amber-50/30 dark:bg-amber-950/10",
                      isExpanded && "bg-gray-50 dark:bg-gray-800/40",
                      isSelected && "bg-amber-50/70 dark:bg-amber-900/15"
                    )}
                    onClick={() => selectionMode ? toggleRowSelection(l) : setExpandedId(isExpanded ? null : l.id)}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {selectionMode ? (
                          <span
                            className={cn(
                              "flex h-5 w-5 items-center justify-center rounded-md border shrink-0 transition-colors",
                              isSelected
                                ? "bg-[#F59E0B] border-[#F59E0B] text-white"
                                : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900"
                            )}
                          >
                            {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                          </span>
                        ) : (
                          <div className={cn(
                            "w-2 h-2 rounded-full shrink-0",
                            isPlanned ? "bg-amber-500" :
                            l.tipo === 'receita' ? "bg-[#10B981]" : 
                            l.tipo === 'pessoal' ? "bg-blue-500" :
                            "bg-[#EF4444]"
                          )} />
                        )}
                        <div>
                          <p className="text-sm font-bold text-gray-900 dark:text-gray-100 flex flex-wrap items-center gap-1.5">
                            {isMultiple ? (
                              <span className="text-amber-600 dark:text-amber-400">Múltipla ({groupItems.length})</span>
                            ) : (
                              <span>{l.categorias?.nome || 'N/A'}</span>
                            )}
                            {isPlanned && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                                <Clock className="h-2.5 w-2.5" />
                                Previsto
                              </span>
                            )}
                            {l.fuel_type && (
                              <span className="inline-flex items-center rounded-md bg-blue-50 dark:bg-blue-900/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                {formatFuelTypeLabel(l.fuel_type)}
                              </span>
                            )}
                            {l.syncStatus && (
                              <SyncStatusBadge syncStatus={l.syncStatus} syncError={l.syncError} />
                            )}
                          </p>
                          <div className="flex items-center gap-2 text-[10px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider mt-0.5">
                            <span>{format(parseLocalDate(l.data), 'dd MMM yyyy', { locale: ptBR })}</span>
                            {l.vehicles && (
                              <>
                                <span>•</span>
                                <span className="flex items-center gap-1">
                                  <Car className="h-2.5 w-2.5" />
                                  {l.vehicles.name}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 ml-2">
                        <p className={cn(
                          "text-sm font-bold",
                          l.tipo === 'receita' ? "text-[#059568] dark:text-[#10B981]" : 
                          l.tipo === 'pessoal' ? "text-blue-500 dark:text-blue-400 opacity-80" :
                          "text-[#EF4444] dark:text-[#F87171]"
                        )}>
                          {l.tipo === 'receita' ? '+' : l.tipo === 'pessoal' ? 'ℹ ' : '-'}{formatCurrency(l.valor)}
                        </p>
                        {isPlanned && !selectionMode && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openConfirmModal(l); }}
                            className="mt-1 inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {l.tipo === 'receita' ? 'Confirmar' : 'Pagar'}
                          </button>
                        )}
                      </div>
                    </div>
                    
                    {isExpanded && (
                      <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800 animate-in slide-in-from-top-2 duration-200 space-y-4">
                        {isMultiple && (
                          <div className="space-y-2">
                            {groupItems.map((item, idx) => (
                              <div key={idx} className="flex items-center justify-between p-2 bg-white dark:bg-gray-900 rounded-lg border border-gray-100 dark:border-gray-800">
                                <span className="text-[10px] font-medium text-gray-600 dark:text-gray-400">{item.categorias?.nome}</span>
                                <span className="text-[10px] font-bold text-gray-900 dark:text-gray-100">{formatCurrency(item.valor)}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {l.km_rodados != null && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 p-2 rounded-lg">
                              <TrendingUp className="h-3 w-3" />
                              {Math.round(l.km_rodados).toLocaleString('pt-BR')} KM rodados
                            </div>
                            {l.km_rodados > 0 && l.tipo !== 'pessoal' && (
                              <div className="flex items-center gap-1.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 p-2 rounded-lg">
                                <DollarSign className="h-3 w-3" />
                                {formatCurrency(Number(l.valor) / l.km_rodados)}/km
                              </div>
                            )}
                          </div>
                        )}

                        {l.is_full_tank && getConsumptionForEntry(l) !== null && (
                          <div className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/20 p-2 rounded-lg">
                            <TrendingUp className="h-3 w-3" />
                            Eficiência: {getConsumptionForEntry(l)!.toFixed(2).replace('.', ',')} {getEnergyLabels(isElectricFuel(l.fuel_type) || isElectricVehicle(l.vehicles)).efficiencyUnit}
                          </div>
                        )}

                        {(l as any).total_minutes != null && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 p-2 rounded-lg">
                              <Clock className="h-3 w-3" />
                              {formatMinutes((l as any).total_minutes)} trab.
                            </div>
                            {(l as any).earning_per_hour != null && (
                              <div className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/20 p-2 rounded-lg">
                                <TrendingUp className="h-3 w-3" />
                                {formatCurrency((l as any).earning_per_hour)}/h
                              </div>
                            )}
                          </div>
                        )}

                        {l.observacao && (
                          <p className="text-xs text-gray-500 dark:text-gray-400 italic">"{l.observacao}"</p>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {isPlanned ? (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openConfirmModal(l); }}
                              className="flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {l.tipo === 'receita' ? 'Confirmar recebimento' : 'Confirmar pagamento'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); void handleRevertToPlanned(l); }}
                              className="flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/30 transition-colors"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Previsto
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleEdit(l); }}
                            className="flex items-center gap-1.5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); confirmDelete(l.id); }}
                            className="flex items-center gap-1.5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/30 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Excluir
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {hasMore && (
            <div className="p-6 border-t border-gray-50 dark:border-gray-800 text-center">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setVisibleCount(prev => prev + 20)}
                className="text-xs font-bold uppercase tracking-wider text-gray-400 hover:text-gray-900 dark:text-gray-500 dark:hover:text-gray-100"
              >
                Carregar mais lançamentos
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Confirmar Exclusão"
      >
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-300">
          Tem certeza que deseja excluir este lançamento? Esta ação não poderá ser desfeita.
        </p>
        <div className="flex flex-col sm:flex-row justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleteModalOpen(false)} className="w-full sm:w-auto">
            Cancelar
          </Button>
          <Button variant="destructive" onClick={handleDelete} className="w-full sm:w-auto">
            Confirmar Exclusão
          </Button>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(confirmingLancamento)}
        onClose={() => {
          if (!confirmLoading) setConfirmingLancamento(null);
        }}
        title={
          confirmingLancamento?.tipo === 'receita'
            ? 'Confirmar recebimento'
            : 'Confirmar pagamento'
        }
      >
        <form onSubmit={handleConfirmPlanned} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Ajuste valor e data se necessário. Ao confirmar, o lançamento passa a ser{' '}
            <strong>Realizado</strong> e entra no saldo atual.
            {confirmingLancamento && shouldIncrementPaidInstallmentOnConfirm(confirmingLancamento) && (
              <span className="block mt-1 text-amber-700 dark:text-amber-300">
                A contagem de parcelas pagas do veículo financiado será atualizada automaticamente.
              </span>
            )}
          </p>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Valor (R$)</label>
            <Input
              data-testid="confirm-planned-valor-input"
              type="text"
              inputMode="decimal"
              value={confirmValorStr}
              onChange={(e) => setConfirmValorStr(formatCurrencyInput(e.target.value))}
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Data efetiva</label>
            <Input
              data-testid="confirm-planned-data-input"
              type="date"
              value={confirmData}
              onChange={(e) => setConfirmData(e.target.value)}
              required
            />
          </div>
          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={confirmLoading}
              onClick={() => setConfirmingLancamento(null)}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              data-testid="confirm-planned-submit"
              disabled={confirmLoading}
              className="w-full sm:w-auto bg-[#059568] hover:bg-[#047857] text-white"
            >
              {confirmLoading ? 'Confirmando...' : 'Confirmar'}
            </Button>
          </div>
        </form>
      </Modal>

      <PremiumModal
        isOpen={isPremiumModalOpen}
        onClose={() => setIsPremiumModalOpen(false)}
        featureName={premiumFeatureName}
        user={user}
      />

      <LancamentosBulkModals
        bulkLoading={bulkLoading}
        selectedRowCount={selectedRowCount}
        selectedRawCount={selectedRawLancamentos.length}
        hasLinkedGroups={hasSelectedLinkedGroups}
        vehicles={vehicles}
        isDeleteOpen={bulkDeleteOpen}
        onCloseDelete={() => setBulkDeleteOpen(false)}
        onConfirmDelete={handleBulkDelete}
        isVehicleOpen={bulkVehicleOpen}
        bulkVehicleId={bulkVehicleId}
        onChangeBulkVehicleId={setBulkVehicleId}
        onCloseVehicle={() => setBulkVehicleOpen(false)}
        onConfirmVehicle={handleBulkAssignVehicle}
        isObservacaoOpen={bulkObsOpen}
        bulkObservacao={bulkObservacao}
        bulkObservacaoMode={bulkObservacaoMode}
        onChangeBulkObservacao={setBulkObservacao}
        onChangeBulkObservacaoMode={setBulkObservacaoMode}
        onCloseObservacao={() => setBulkObsOpen(false)}
        onConfirmObservacao={handleBulkObservacao}
        isMergeOpen={bulkMergeOpen}
        mergeTipo={mergeEligibility.tipo}
        mergeDate={mergeDate}
        mergeVehicleId={mergeVehicleId}
        mergeObservacao={mergeObservacao}
        mergePreview={mergePreview}
        onChangeMergeDate={setMergeDate}
        onChangeMergeVehicleId={setMergeVehicleId}
        onChangeMergeObservacao={setMergeObservacao}
        onCloseMerge={() => setBulkMergeOpen(false)}
        onConfirmMerge={handleBulkMerge}
      />

      {selectionMode ? (
        <LancamentosBulkBar
          selectedRowCount={selectedRowCount}
          totalFilteredRowCount={filteredRowKeys.length}
          allSelected={allFilteredSelected}
          selectedTotalValue={selectedTotalValue}
          mergeEligibility={mergeEligibility}
          onToggleSelectAll={toggleSelectAllFiltered}
          onExitSelection={exitSelectionMode}
          onOpenDelete={() => setBulkDeleteOpen(true)}
          onOpenVehicle={openBulkVehicleModal}
          onOpenObservacao={openBulkObservacaoModal}
          onOpenMerge={openBulkMergeModal}
        />
      ) : (
        /* Fixed Bottom Quick Actions for Lancamentos */
        <div className="fixed bottom-0 left-0 right-0 z-40 px-4 pb-6 pt-2 bg-gradient-to-t from-[#F9FAFB] via-[#F9FAFB] to-transparent dark:from-gray-950 dark:via-gray-950 sm:hidden">
          <div className="mx-auto max-w-lg flex items-center justify-between gap-3 h-16">
            <div className="flex-1 h-full bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 shadow-sm rounded-2xl flex flex-col items-center justify-center p-2">
              <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400 uppercase">Gastos</span>
              <span className="text-sm font-bold text-red-600 dark:text-red-400 truncate w-full text-center">
                {formatCurrency(monthSummary.despesas)}
              </span>
            </div>

            <Button 
              onClick={() => {
                setEditingId(null);
                setEntryStatus('realized');
                setIsStatusManuallyEdited(false);
                setTipo('receita');
                setIsFormOpen(true);
              }}
              className="h-14 w-14 rounded-2xl bg-[#F59E0B] text-white shadow-lg shadow-orange-500/30 hover:bg-[#D97706] transition-all active:scale-95 flex-shrink-0"
            >
              <Plus className="h-8 w-8" />
            </Button>

            <div className="flex-1 h-full bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 shadow-sm rounded-2xl flex flex-col items-center justify-center p-2">
              <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400 uppercase">Ganhos</span>
              <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 truncate w-full text-center">
                {formatCurrency(monthSummary.receitas)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
