import React, { useState, useMemo, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { User, WorkShift, Vehicle, Lancamento, CalculatorGoal } from '@/types';
import { isVehicleAvailableForNewSelection } from '@/lib/vehicleOwnership';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import {
  enqueueOfflineItem,
  generateOfflineDocId,
  isNetworkOnline,
  isOfflineNetworkError,
  removeOfflineQueueItem,
} from '@/lib/offlineStore';
import { SyncStatusBadge } from '@/components/OfflineBanner';
import {
  Briefcase, Filter, Calendar, Clock,
  ChevronDown, ChevronUp, ChevronLeft, X,
  Plus, Edit2, Trash2, Tag, DollarSign, Car, BarChart2, Coffee, Target, Moon, Copy, Square
} from 'lucide-react';
import {
  parseLocalDate, formatCurrency, cn, getMostUsedVehicleId
} from '@/lib/utils';
import {
  format, isWithinInterval, startOfMonth, endOfMonth,
  startOfWeek, endOfWeek, startOfYear, endOfYear
} from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { PremiumModal } from '@/components/premium-modal';
import {
  allocateRevenuesToShifts,
  calculateLiveShiftElapsedSeconds,
  calculateShiftDistanceKm,
  calculateShiftNetMinutes,
  formatGoalInputValue,
  formatMinutesDuration,
  getActiveCalculatorGoalForVehicle,
  getVehicleCurrentOdometer,
  isOvernightShift,
  ShiftAllocation,
} from '@/lib/workShifts';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';

interface TurnosPageProps {
  workShifts: WorkShift[];
  vehicles: Vehicle[];
  lancamentos: Lancamento[];
  calculatorGoals?: CalculatorGoal[];
  user: User;
  refetch: () => void;
  onBack: () => void;
  onBackToHome: () => void;
}

const PAUSE_PRESETS = [0, 15, 30, 60, 90];

export function TurnosPage({
  workShifts,
  vehicles,
  lancamentos,
  calculatorGoals = [],
  user,
  refetch,
  onBack,
  onBackToHome
}: TurnosPageProps) {
  const [visibleShiftsCount, setVisibleShiftsCount] = useState(7);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null);
  const [shiftDate, setShiftDate] = useState('');
  const [shiftStartTime, setShiftStartTime] = useState('');
  const [shiftEndTime, setShiftEndTime] = useState('');
  const [shiftPauseMinutes, setShiftPauseMinutes] = useState('0');
  const [shiftOdometer, setShiftOdometer] = useState('');
  const [distanceMode, setDistanceMode] = useState<'km' | 'odometer'>('km');
  const [shiftStartOdometer, setShiftStartOdometer] = useState('');
  const [isStartOdometerEdited, setIsStartOdometerEdited] = useState(false);
  const [shiftEndOdometer, setShiftEndOdometer] = useState('');
  const [shiftGoal, setShiftGoal] = useState('');
  const [isShiftGoalEdited, setIsShiftGoalEdited] = useState(false);
  const [editingHadGoal, setEditingHadGoal] = useState(false);
  const [shiftObservacao, setShiftObservacao] = useState('');
  const [shiftVehicleId, setShiftVehicleId] = useState('');
  const [shiftType, setShiftType] = useState<'work' | 'personal'>('work');
  const [shiftLoading, setShiftLoading] = useState(false);
  const [deleteShiftModalOpen, setDeleteShiftModalOpen] = useState(false);
  const [deletingShiftId, setDeletingShiftId] = useState<string | null>(null);

  // Shift Filters
  const [showShiftFilters, setShowShiftFilters] = useState(false);
  const [shiftFilterTime, setShiftFilterTime] = useState<'today' | 'week' | 'month' | 'year' | 'custom'>('month');
  const [shiftFilterVehicle, setShiftFilterVehicle] = useState<string>('all');
  const [shiftFilterStartDate, setShiftFilterStartDate] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [shiftFilterEndDate, setShiftFilterEndDate] = useState(format(endOfMonth(new Date()), 'yyyy-MM-dd'));

  const mostUsedVehicleId = useMemo(() => getMostUsedVehicleId(vehicles, lancamentos), [vehicles, lancamentos]);
  const activeVehicles = useMemo(
    () => vehicles.filter((v) => isVehicleAvailableForNewSelection(v)),
    [vehicles],
  );
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);

  const latestRepeatableShift = useMemo(() => {
    const completed = workShifts
      .filter((s) => Boolean(s.end_time) && s.status !== 'open' && s.status !== 'paused')
      .sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        return (b.start_time || '').localeCompare(a.start_time || '');
      });
    return completed[0] || null;
  }, [workShifts]);

  const getVehiclePrefillOdometer = (vehicleId: string): string => {
    if (!vehicleId) return '';
    const v = vehicleById.get(vehicleId);
    if (!v) return '';
    const best = getVehicleCurrentOdometer(v, lancamentos, workShifts);
    return best > 0 ? String(best) : '';
  };

  const selectedVehicleOdometerHint = useMemo(
    () => getVehiclePrefillOdometer(shiftVehicleId),
    [shiftVehicleId, vehicleById, lancamentos, workShifts],
  );

  const activeModalGoal = useMemo(() => {
    if (shiftType !== 'work') return null;
    return getActiveCalculatorGoalForVehicle({
      calculatorGoals,
      vehicleId: shiftVehicleId,
      date: shiftDate || format(new Date(), 'yyyy-MM-dd'),
    });
  }, [calculatorGoals, shiftVehicleId, shiftDate, shiftType]);

  const shouldShowGoalField =
    shiftType === 'work' && (Boolean(activeModalGoal) || editingHadGoal);

  useEffect(() => {
    if (shiftModalOpen && !editingShiftId && !shiftVehicleId && vehicles.length > 0) {
      const defaultVehId = mostUsedVehicleId || activeVehicles[0]?.id || vehicles[0]?.id || '';
      setShiftVehicleId(defaultVehId);
      if (!isStartOdometerEdited) {
        setShiftStartOdometer(getVehiclePrefillOdometer(defaultVehId));
      }
      if (!isShiftGoalEdited) {
        const goal = getActiveCalculatorGoalForVehicle({
          calculatorGoals,
          vehicleId: defaultVehId,
          date: shiftDate || format(new Date(), 'yyyy-MM-dd'),
        });
        setShiftGoal(formatGoalInputValue(goal));
      }
    }
  }, [
    shiftModalOpen,
    vehicles,
    activeVehicles,
    mostUsedVehicleId,
    editingShiftId,
    shiftVehicleId,
    isStartOdometerEdited,
    isShiftGoalEdited,
    calculatorGoals,
    shiftDate,
  ]);

  const filteredShifts = useMemo(() => {
    return workShifts
      .filter(shift => {
        if (shiftFilterVehicle !== 'all' && shift.vehicle_id !== shiftFilterVehicle) {
          return false;
        }

        const dateObj = parseLocalDate(shift.date);
        const now = new Date();

        if (shiftFilterTime === 'today') {
          if (shift.date !== format(now, 'yyyy-MM-dd')) return false;
        } else if (shiftFilterTime === 'week') {
          const start = startOfWeek(now, { weekStartsOn: 0 });
          const end = endOfWeek(now, { weekStartsOn: 0 });
          if (!isWithinInterval(dateObj, { start, end })) return false;
        } else if (shiftFilterTime === 'month') {
          const start = startOfMonth(now);
          const end = endOfMonth(now);
          if (!isWithinInterval(dateObj, { start, end })) return false;
        } else if (shiftFilterTime === 'year') {
          const start = startOfYear(now);
          const end = endOfYear(now);
          if (!isWithinInterval(dateObj, { start, end })) return false;
        } else if (shiftFilterTime === 'custom') {
          const start = parseLocalDate(shiftFilterStartDate);
          const end = parseLocalDate(shiftFilterEndDate);
          if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return true;
          if (start <= end && !isWithinInterval(dateObj, { start, end })) return false;
        }

        return true;
      })
      .sort((a, b) => new Date(`${b.date}T${b.start_time}`).getTime() - new Date(`${a.date}T${a.start_time}`).getTime());
  }, [workShifts, shiftFilterTime, shiftFilterVehicle, shiftFilterStartDate, shiftFilterEndDate]);

  const shiftAllocation = useMemo(
    () =>
      allocateRevenuesToShifts({
        workShifts: filteredShifts,
        lancamentos,
        selectedVehicleId: shiftFilterVehicle,
      }),
    [filteredShifts, lancamentos, shiftFilterVehicle],
  );

  const groupedShiftsByDate = useMemo(() => {
    const groups: Record<
      string,
      {
        shifts: WorkShift[];
        allocationsByShiftId: Record<string, ShiftAllocation>;
        workVehicleIds: Set<string>;
        totalMinutes: number;
        totalPauseMinutes: number;
        revenue: number;
        totalGoal: number;
        categoryBreakdown: Record<string, { value: number; name: string }>;
        vehicleKM: Record<string, { km: number; vehicleName: string }>;
      }
    > = {};

    filteredShifts.forEach((shift) => {
      if (!groups[shift.date]) {
        groups[shift.date] = {
          shifts: [],
          allocationsByShiftId: {},
          workVehicleIds: new Set<string>(),
          totalMinutes: 0,
          totalPauseMinutes: 0,
          revenue: 0,
          totalGoal: 0,
          categoryBreakdown: {},
          vehicleKM: {},
        };
      }

      const bucket = groups[shift.date];
      bucket.shifts.push(shift);

      if (shift.type === 'work') {
        if (shift.vehicle_id) {
          bucket.workVehicleIds.add(shift.vehicle_id);
        }
        const alloc = shiftAllocation.byShiftId[shift.id];
        if (alloc) {
          bucket.allocationsByShiftId[shift.id] = alloc;
          bucket.totalMinutes += alloc.netMinutes;
          bucket.totalPauseMinutes += alloc.pauseMinutes;
          bucket.revenue += alloc.allocatedRevenue;
          bucket.totalGoal += Number(shift.goal || 0);

          if (shift.vehicle_id && alloc.distanceKm > 0) {
            const vName = vehicleById.get(shift.vehicle_id)?.name || 'Veículo';
            if (!bucket.vehicleKM[shift.vehicle_id]) {
              bucket.vehicleKM[shift.vehicle_id] = { km: 0, vehicleName: vName };
            }
            bucket.vehicleKM[shift.vehicle_id].km += alloc.distanceKm;
          }
        }
      } else {
        // Keep personal shifts visible with their own KM/duration without mixing into work revenue/hours
        const km = calculateShiftDistanceKm(shift);
        if (shift.vehicle_id && km > 0) {
          const vName = vehicleById.get(shift.vehicle_id)?.name || 'Veículo';
          if (!bucket.vehicleKM[shift.vehicle_id]) {
            bucket.vehicleKM[shift.vehicle_id] = { km: 0, vehicleName: vName };
          }
          bucket.vehicleKM[shift.vehicle_id].km += km;
        }
      }
    });

    // Only include 'receita' transactions linked to the shifts' date & vehicle(s)
    lancamentos.forEach((l) => {
      if (l.tipo !== 'receita') return;
      if (shiftFilterVehicle !== 'all' && l.vehicle_id !== shiftFilterVehicle) return;
      const bucket = groups[l.data];
      if (!bucket || bucket.workVehicleIds.size === 0) return;

      const matchesVehicle = l.vehicle_id
        ? bucket.workVehicleIds.has(l.vehicle_id)
        : shiftFilterVehicle === 'all' && bucket.workVehicleIds.size === 1;
      if (!matchesVehicle) return;

      const catName = l.categorias?.nome || 'Outros';
      if (!bucket.categoryBreakdown[catName]) {
        bucket.categoryBreakdown[catName] = { value: 0, name: catName };
      }
      bucket.categoryBreakdown[catName].value += Number(l.valor) || 0;
    });

    return Object.entries(groups)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, data]) => ({ date, ...data }));
  }, [filteredShifts, shiftAllocation, lancamentos, shiftFilterVehicle, vehicleById]);

  const modalPreview = useMemo(() => {
    if (!shiftStartTime || !shiftEndTime) return null;
    const pauseNum = Math.max(0, Number(shiftPauseMinutes) || 0);
    const overnight = isOvernightShift({ start_time: shiftStartTime, end_time: shiftEndTime });
    const netMinutes = calculateShiftNetMinutes({
      start_time: shiftStartTime,
      end_time: shiftEndTime,
      pause_duration_minutes: pauseNum,
    });
    return { overnight, netMinutes };
  }, [shiftStartTime, shiftEndTime, shiftPauseMinutes]);

  const toggleDateExpansion = (date: string) => {
    setExpandedDate(prev => prev === date ? null : date);
  };

  const handleOpenNewShift = () => {
    setErrorMsg('');
    setEditingShiftId(null);
    const today = format(new Date(), 'yyyy-MM-dd');
    const defaultVehId = mostUsedVehicleId || activeVehicles[0]?.id || vehicles[0]?.id || '';
    const goal = getActiveCalculatorGoalForVehicle({
      calculatorGoals,
      vehicleId: defaultVehId,
      date: today,
    });
    setShiftDate(today);
    setShiftStartTime(format(new Date(), 'HH:mm'));
    setShiftEndTime('');
    setShiftPauseMinutes('0');
    setDistanceMode('km');
    setShiftOdometer('');
    setIsStartOdometerEdited(false);
    setShiftStartOdometer(getVehiclePrefillOdometer(defaultVehId));
    setShiftEndOdometer('');
    setIsShiftGoalEdited(false);
    setEditingHadGoal(false);
    setShiftGoal(formatGoalInputValue(goal));
    setShiftObservacao('');
    setShiftVehicleId(defaultVehId);
    setShiftType('work');
    setShiftModalOpen(true);
  };

  const handleRepeatShift = (source: WorkShift) => {
    setErrorMsg('');
    setEditingShiftId(null);
    const today = format(new Date(), 'yyyy-MM-dd');
    const targetVehId = source.vehicle_id || mostUsedVehicleId || activeVehicles[0]?.id || vehicles[0]?.id || '';
    const targetType = source.type || 'work';
    const activeGoal =
      targetType === 'work'
        ? getActiveCalculatorGoalForVehicle({
            calculatorGoals,
            vehicleId: targetVehId,
            date: today,
          })
        : null;
    setShiftDate(today);
    setShiftStartTime(source.start_time.slice(0, 5));
    setShiftEndTime(source.end_time ? source.end_time.slice(0, 5) : '');
    setShiftPauseMinutes(
      source.pause_duration_minutes != null ? String(Math.round(source.pause_duration_minutes)) : '0',
    );
    setDistanceMode('km');
    setShiftOdometer('');
    setIsStartOdometerEdited(false);
    setShiftStartOdometer(getVehiclePrefillOdometer(targetVehId));
    setShiftEndOdometer('');
    setIsShiftGoalEdited(false);
    const hasLegacyGoal = targetType === 'work' && source.goal != null && source.goal > 0;
    setEditingHadGoal(Boolean(hasLegacyGoal));
    setShiftGoal(
      activeGoal
        ? formatGoalInputValue(activeGoal)
        : hasLegacyGoal
          ? String(source.goal)
          : '',
    );
    setShiftObservacao(source.observacao || '');
    setShiftVehicleId(targetVehId);
    setShiftType(targetType);
    setShiftModalOpen(true);
  };

  const handleEditShift = (shift: WorkShift, prefillEndNow = false) => {
    setErrorMsg('');
    setEditingShiftId(shift.id);
    setShiftDate(shift.date);
    setShiftStartTime(shift.start_time.slice(0, 5));

    if (prefillEndNow) {
      const currentNow = Date.now();
      const timerSnapshot = calculateLiveShiftElapsedSeconds(shift, currentNow);
      setShiftEndTime(format(new Date(currentNow), 'HH:mm'));
      setShiftPauseMinutes(String(Math.round(timerSnapshot.totalPauseMinutes)));
    } else {
      setShiftEndTime(shift.end_time ? shift.end_time.slice(0, 5) : '');
      setShiftPauseMinutes(
        shift.pause_duration_minutes != null ? String(Math.round(shift.pause_duration_minutes)) : '0',
      );
    }

    if (shift.start_odometer != null && (shift.end_odometer != null || prefillEndNow)) {
      setDistanceMode('odometer');
      setShiftStartOdometer(String(shift.start_odometer));
      setIsStartOdometerEdited(true);
      setShiftEndOdometer(shift.end_odometer != null ? String(shift.end_odometer) : '');
      const computedKm = calculateShiftDistanceKm(shift);
      setShiftOdometer(computedKm > 0 ? String(computedKm) : '');
    } else {
      setDistanceMode('km');
      const computedKm = calculateShiftDistanceKm(shift);
      setShiftOdometer(computedKm > 0 ? String(computedKm) : '');
      setIsStartOdometerEdited(false);
      setShiftStartOdometer(getVehiclePrefillOdometer(shift.vehicle_id || ''));
      setShiftEndOdometer('');
    }

    const activeEditGoal =
      shift.type === 'work'
        ? getActiveCalculatorGoalForVehicle({
            calculatorGoals,
            vehicleId: shift.vehicle_id,
            date: shift.date,
          })
        : null;
    const hasSavedGoal = shift.goal != null && shift.goal > 0;
    setEditingHadGoal(hasSavedGoal);
    setIsShiftGoalEdited(hasSavedGoal);
    setShiftGoal(
      hasSavedGoal
        ? String(shift.goal)
        : formatGoalInputValue(activeEditGoal),
    );
    setShiftObservacao(shift.observacao || '');
    setShiftVehicleId(shift.vehicle_id || '');
    setShiftType(shift.type || 'work');
    setShiftModalOpen(true);
  };

  const handleModalVehicleChange = (nextVehicleId: string) => {
    setShiftVehicleId(nextVehicleId);
    if (!editingShiftId && !isStartOdometerEdited) {
      setShiftStartOdometer(getVehiclePrefillOdometer(nextVehicleId));
    }
    if (!editingShiftId && shiftType === 'work') {
      const nextGoal = getActiveCalculatorGoalForVehicle({
        calculatorGoals,
        vehicleId: nextVehicleId,
        date: shiftDate || format(new Date(), 'yyyy-MM-dd'),
      });
      if (!nextGoal || !isShiftGoalEdited) {
        setShiftGoal(formatGoalInputValue(nextGoal));
      }
    }
  };

  const handleModalDateChange = (nextDate: string) => {
    setShiftDate(nextDate);
    if (!editingShiftId && shiftType === 'work') {
      const nextGoal = getActiveCalculatorGoalForVehicle({
        calculatorGoals,
        vehicleId: shiftVehicleId,
        date: nextDate,
      });
      if (!nextGoal || !isShiftGoalEdited) {
        setShiftGoal(formatGoalInputValue(nextGoal));
      }
    }
  };

  const handleModalTypeChange = (nextType: 'work' | 'personal') => {
    setShiftType(nextType);
    if (nextType === 'personal') {
      setShiftGoal('');
    } else if (!editingShiftId && !isShiftGoalEdited) {
      const nextGoal = getActiveCalculatorGoalForVehicle({
        calculatorGoals,
        vehicleId: shiftVehicleId,
        date: shiftDate || format(new Date(), 'yyyy-MM-dd'),
      });
      setShiftGoal(formatGoalInputValue(nextGoal));
    }
  };

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!shiftDate || !shiftStartTime || !shiftVehicleId) {
      setErrorMsg('Data, horário de início e veículo são obrigatórios.');
      return;
    }

    if (shiftEndTime && shiftEndTime === shiftStartTime) {
      setErrorMsg('O horário de término não pode ser igual ao horário de início.');
      return;
    }

    const parsedPause = shiftPauseMinutes.trim() ? Math.max(0, Math.round(Number(shiftPauseMinutes) || 0)) : 0;
    const parsedGoal = shouldShowGoalField && shiftGoal.trim() ? Math.max(0, Number(shiftGoal)) : null;

    if (parsedGoal !== null && Number.isNaN(parsedGoal)) {
      setErrorMsg('Informe uma meta válida.');
      return;
    }

    let finalOdometer: number | null = null;
    let finalStartOdometer: number | null = null;
    let finalEndOdometer: number | null = null;

    if (distanceMode === 'odometer') {
      if (shiftStartOdometer.trim()) {
        const startOdo = Number(shiftStartOdometer);
        if (Number.isNaN(startOdo) || startOdo < 0) {
          setErrorMsg('Informe um odômetro inicial válido.');
          return;
        }
        finalStartOdometer = startOdo;
      }
      if (shiftEndOdometer.trim()) {
        const endOdo = Number(shiftEndOdometer);
        if (Number.isNaN(endOdo) || endOdo < 0) {
          setErrorMsg('Informe um odômetro final válido.');
          return;
        }
        if (finalStartOdometer === null) {
          setErrorMsg('Informe o odômetro inicial junto com o odômetro final.');
          return;
        }
        if (endOdo <= finalStartOdometer) {
          setErrorMsg('O odômetro final deve ser maior que o odômetro inicial.');
          return;
        }
        finalEndOdometer = endOdo;
        finalOdometer = Math.round((endOdo - finalStartOdometer) * 10) / 10;
      }
    } else {
      const parsedOdometer = shiftOdometer.trim() ? Math.max(0, Number(shiftOdometer)) : null;
      if (parsedOdometer !== null && Number.isNaN(parsedOdometer)) {
        setErrorMsg('Informe uma quilometragem válida.');
        return;
      }
      finalOdometer = parsedOdometer;
    }

    setShiftLoading(true);
    try {
      const trimmedObservacao = shiftObservacao.trim().slice(0, 500);
      const payload: Record<string, unknown> = {
        date: shiftDate,
        start_time: shiftStartTime,
        end_time: shiftEndTime || null,
        pause_duration_minutes: parsedPause > 0 ? parsedPause : 0,
        odometer: finalOdometer,
        goal: parsedGoal && parsedGoal > 0 ? parsedGoal : null,
        observacao: trimmedObservacao || null,
        vehicle_id: shiftVehicleId,
        type: shiftType,
        status: shiftEndTime ? ('closed' as const) : ('open' as const),
        paused_at: shiftEndTime ? null : undefined,
      };
      if (payload.paused_at === undefined) {
        delete payload.paused_at;
      }

      if (distanceMode === 'odometer') {
        payload.start_odometer = finalStartOdometer;
        payload.end_odometer = finalEndOdometer;
      } else if (editingShiftId && finalOdometer !== null) {
        // Clear start/end odometer overrides when user sets explicit KM in TurnosPage
        payload.start_odometer = null;
        payload.end_odometer = null;
      }

      let savedOffline = false;
      if (editingShiftId) {
        try {
          await updateDoc(doc(db, 'work_shifts', editingShiftId), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `work_shifts/${editingShiftId}`);
        }
        const existingShift = workShifts.find((s) => s.id === editingShiftId);
        notifyFinancePatch(user.id, {
          collection: 'workShifts',
          op: 'upsert',
          item: {
            ...(existingShift || ({ id: editingShiftId, user_id: user.id } as WorkShift)),
            ...payload,
            id: editingShiftId,
            user_id: user.id,
          } as WorkShift,
        });
      } else {
        const createPayload = {
          user_id: user.id,
          ...payload,
        };
        if (!isNetworkOnline()) {
          savedOffline = true;
          await enqueueOfflineItem({
            userId: user.id,
            kind: 'create_work_shift',
            docIds: [generateOfflineDocId('shf')],
            payloads: [createPayload],
          });
        } else {
          try {
            const docRef = await addDoc(collection(db, 'work_shifts'), {
              ...createPayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            notifyFinancePatch(user.id, {
              collection: 'workShifts',
              op: 'upsert',
              item: {
                id: docRef.id,
                ...createPayload,
                created_at: new Date().toISOString(),
              } as WorkShift,
            });
          } catch (err) {
            if (isOfflineNetworkError(err)) {
              savedOffline = true;
              await enqueueOfflineItem({
                userId: user.id,
                kind: 'create_work_shift',
                docIds: [generateOfflineDocId('shf')],
                payloads: [createPayload],
              });
            } else {
              handleFirestoreError(err, OperationType.CREATE, 'work_shifts');
            }
          }
        }
      }

      setShiftModalOpen(false);
      showAppToast(
        savedOffline
          ? 'Salvo offline — aguardando envio.'
          : editingShiftId
            ? 'Turno atualizado!'
            : 'Turno salvo!',
      );
      refetch();
    } catch {
      setErrorMsg('Erro ao salvar turno.');
    } finally {
      setShiftLoading(false);
    }
  };

  const confirmDeleteShift = (id: string) => {
    setDeletingShiftId(id);
    setDeleteShiftModalOpen(true);
  };

  const handleDeleteShift = async () => {
    if (!deletingShiftId) return;
    try {
      const targetShift = workShifts.find((s) => s.id === deletingShiftId);
      const removedShiftId = deletingShiftId;
      if (targetShift?.offlineQueueId && targetShift.syncStatus) {
        await removeOfflineQueueItem(targetShift.offlineQueueId);
      } else {
        try {
          await deleteDoc(doc(db, 'work_shifts', removedShiftId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `work_shifts/${removedShiftId}`);
        }
        notifyFinancePatch(user.id, {
          collection: 'workShifts',
          op: 'delete',
          id: removedShiftId,
        });
      }
      setDeleteShiftModalOpen(false);
      setDeletingShiftId(null);
      showAppToast('Turno excluído!');
      refetch();
    } catch {
      setErrorMsg('Erro ao excluir turno.');
    }
  };

  const summaryTotals = shiftAllocation.totals;

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            aria-label="Voltar"
            className="h-10 w-10 p-0 rounded-full hover:bg-white dark:hover:bg-gray-800"
          >
            <ChevronLeft className="h-6 w-6 text-gray-600 dark:text-gray-400" />
          </Button>
          <div>
            <h2 className="text-xl font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">
              Turnos de Trabalho
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Receitas vinculadas automaticamente por data e veículo
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onBackToHome}
          aria-label="Fechar e voltar ao início"
          className="h-10 w-10 p-0 rounded-full hover:bg-red-50 dark:hover:bg-red-950/20 text-gray-400 hover:text-red-500 transition-colors"
        >
          <X className="h-6 w-6" />
        </Button>
      </div>

      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden rounded-3xl">
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-col sm:flex-row justify-between items-center gap-3 mb-6">
            <h4 className="font-bold text-gray-900 dark:text-gray-100 self-start sm:self-auto uppercase tracking-wide text-sm">Meus Turnos</h4>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button
                variant={showShiftFilters ? "default" : "outline"}
                size="sm"
                onClick={() => setShowShiftFilters(!showShiftFilters)}
                className={cn(
                  "flex-1 sm:flex-none rounded-xl",
                  showShiftFilters ? "bg-indigo-100 text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-900/50 dark:text-indigo-300 border-transparent shadow-none" : ""
                )}
              >
                <Filter className="h-4 w-4 mr-2" />
                Filtros
              </Button>
              {latestRepeatableShift && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleRepeatShift(latestRepeatableShift)}
                  className="flex-1 sm:flex-none rounded-xl border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                >
                  <Copy className="h-4 w-4 mr-2" />
                  Repetir último
                </Button>
              )}
              <Button onClick={handleOpenNewShift} size="sm" className="flex-1 sm:flex-none bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md">
                <Plus className="h-4 w-4 mr-2" />
                Adicionar
              </Button>
            </div>
          </div>

          {showShiftFilters && (
            <div className="mb-6 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-4 animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-indigo-500" /> Período
                  </label>
                  <CustomSelect
                    value={shiftFilterTime}
                    onChange={(val) => setShiftFilterTime(val as typeof shiftFilterTime)}
                    options={[
                      { value: 'today', label: 'Hoje' },
                      { value: 'week', label: 'Última semana' },
                      { value: 'month', label: 'Último mês' },
                      { value: 'year', label: 'Último ano' },
                      { value: 'custom', label: 'Personalizado' }
                    ]}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                    <Car className="h-4 w-4 text-indigo-500" /> Veículo
                  </label>
                  <CustomSelect
                    value={shiftFilterVehicle}
                    onChange={setShiftFilterVehicle}
                    options={[
                      { value: 'all', label: 'Todos os veículos' },
                      ...vehicles.map(v => ({ value: v.id, label: v.name }))
                    ]}
                  />
                </div>
              </div>

              {shiftFilterTime === 'custom' && (
                <div className="grid grid-cols-2 gap-4 pt-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Data Inicial</label>
                    <Input
                      type="date"
                      value={shiftFilterStartDate}
                      onChange={(e) => setShiftFilterStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Data Final</label>
                    <Input
                      type="date"
                      value={shiftFilterEndDate}
                      onChange={(e) => setShiftFilterEndDate(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {groupedShiftsByDate.length === 0 ? (
            <div className="text-center py-12 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-100 dark:border-gray-800">
              <Briefcase className="h-10 w-10 text-gray-300 mx-auto mb-3" />
              <p className="text-sm text-gray-500 dark:text-gray-400">Nenhum turno encontrado neste período.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 bg-indigo-50/50 dark:bg-indigo-900/10 rounded-2xl border border-indigo-100/50 dark:border-indigo-800/50">
                  <p className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-widest mb-1 font-mono">Horas Líquidas</p>
                  <p className="text-xl sm:text-2xl font-black text-indigo-900 dark:text-indigo-100 tabular-nums">
                    {formatMinutesDuration(summaryTotals.totalNetMinutes)}
                  </p>
                </div>
                <div className="p-4 bg-emerald-50/50 dark:bg-emerald-900/10 rounded-2xl border border-emerald-100/50 dark:border-emerald-800/50">
                  <p className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest mb-1 font-mono">Ganhos nos Turnos</p>
                  <p className="text-xl sm:text-2xl font-black text-emerald-900 dark:text-emerald-100 tabular-nums">
                    {formatCurrency(summaryTotals.totalAllocatedRevenue)}
                  </p>
                </div>
                <div className="p-4 bg-amber-50/50 dark:bg-amber-900/10 rounded-2xl border border-amber-100/50 dark:border-amber-800/50">
                  <p className="text-[10px] font-black text-amber-600 dark:text-amber-400 uppercase tracking-widest mb-1 font-mono">Ganho / Hora</p>
                  <p className="text-xl sm:text-2xl font-black text-amber-900 dark:text-amber-100 tabular-nums">
                    {formatCurrency(summaryTotals.hourlyRate)}/h
                  </p>
                </div>
                <div className="p-4 bg-blue-50/50 dark:bg-blue-900/10 rounded-2xl border border-blue-100/50 dark:border-blue-800/50">
                  <p className="text-[10px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-widest mb-1 font-mono">KM Rodado</p>
                  <p className="text-xl sm:text-2xl font-black text-blue-900 dark:text-blue-100 tabular-nums">
                    {Math.round(summaryTotals.totalDistanceKm).toLocaleString('pt-BR')} km
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                {groupedShiftsByDate.slice(0, visibleShiftsCount).map((group) => {
                  const isExpanded = expandedDate === group.date;
                  const hours = group.totalMinutes / 60;
                  const hourlyRate = hours > 0 ? group.revenue / hours : 0;
                  const totalGroupKm = Object.values(group.vehicleKM).reduce((sum, v) => sum + v.km, 0);

                  return (
                    <div key={group.date} className="overflow-hidden border border-gray-100 dark:border-gray-800 rounded-2xl bg-white dark:bg-gray-900 shadow-sm transition-all hover:border-indigo-100 dark:hover:border-indigo-900">
                      <button
                        type="button"
                        className="w-full p-4 text-left cursor-pointer flex items-center justify-between"
                        onClick={() => toggleDateExpansion(group.date)}
                        aria-expanded={isExpanded}
                      >
                        <div className="flex items-center gap-4">
                          <div className="p-3 bg-indigo-50 dark:bg-indigo-900/30 rounded-xl">
                            <Calendar className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                          </div>
                          <div>
                            <p className="font-bold text-gray-900 dark:text-gray-100">
                              {format(new Date(group.date + 'T12:00:00'), "dd 'de' MMMM", { locale: ptBR })}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                              <span className="flex items-center gap-1 tabular-nums">
                                <Clock className="h-3 w-3" /> {formatMinutesDuration(group.totalMinutes)}
                              </span>
                              <span className="flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                <DollarSign className="h-3 w-3" /> {formatCurrency(group.revenue)}
                              </span>
                              {hours > 0 && (
                                <span className="font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                                  {formatCurrency(hourlyRate)}/h
                                </span>
                              )}
                              {totalGroupKm > 0 && (
                                <span className="tabular-nums">{Math.round(totalGroupKm)} km</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] font-bold text-gray-400 uppercase hidden sm:inline">
                            {group.shifts.length} {group.shifts.length === 1 ? 'turno' : 'turnos'}
                          </span>
                          {isExpanded ? <ChevronUp className="h-5 w-5 text-gray-400" /> : <ChevronDown className="h-5 w-5 text-gray-400" />}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-4 pb-4 space-y-6 animate-in fade-in slide-in-from-top-1">
                          <div className="h-px bg-gray-100 dark:bg-gray-800 w-full" />

                          {/* Turnos Section */}
                          <div className="space-y-3">
                            <h5 className="text-[10px] uppercase tracking-widest font-black text-gray-400 dark:text-gray-500 flex items-center gap-2">
                              <Clock className="h-3 w-3 text-indigo-500" /> Turnos Registrados
                            </h5>
                            <div className="grid grid-cols-1 gap-2.5">
                              {group.shifts.map(shift => {
                                const alloc = group.allocationsByShiftId[shift.id];
                                const vehicle = vehicleById.get(shift.vehicle_id);
                                const overnight = isOvernightShift(shift);
                                const pauseMin = alloc?.pauseMinutes ?? (Number(shift.pause_duration_minutes) || 0);

                                return (
                                  <div key={shift.id} className="p-3.5 bg-gray-50/70 dark:bg-gray-800/40 rounded-xl border border-gray-100 dark:border-gray-800 space-y-2">
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="space-y-1 min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-sm font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                                            {shift.start_time.slice(0, 5)} — {shift.end_time ? shift.end_time.slice(0, 5) : 'Em aberto'}
                                          </span>
                                          {!shift.end_time && shift.status !== 'closed' && (
                                            <span className={cn(
                                              "px-1.5 py-0.5 rounded text-[10px] font-bold uppercase",
                                              shift.status === 'paused'
                                                ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"
                                                : "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300"
                                            )}>
                                              {shift.status === 'paused' ? 'Pausado' : 'Em andamento'}
                                            </span>
                                          )}
                                          {overnight && (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                                              <Moon className="h-2.5 w-2.5" /> +1 dia
                                            </span>
                                          )}
                                          {shift.type === 'personal' && (
                                            <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-[10px] font-bold uppercase">
                                              Particular
                                            </span>
                                          )}
                                          {vehicle && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-[10px] font-semibold text-gray-700 dark:text-gray-300">
                                              <Car className="h-2.5 w-2.5 text-indigo-500" />
                                              {vehicle.name}
                                            </span>
                                          )}
                                          <SyncStatusBadge syncStatus={shift.syncStatus} syncError={shift.syncError} />
                                        </div>

                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                                          {alloc && (
                                            <span>Líquido: <strong className="text-gray-700 dark:text-gray-200">{formatMinutesDuration(alloc.netMinutes)}</strong></span>
                                          )}
                                          {pauseMin > 0 && (
                                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                                              <Coffee className="h-3 w-3" /> Pausa {pauseMin}m
                                            </span>
                                          )}
                                          {(alloc?.distanceKm || calculateShiftDistanceKm(shift)) > 0 && (
                                            <span>{Math.round(alloc?.distanceKm || calculateShiftDistanceKm(shift))} km</span>
                                          )}
                                          {shift.start_odometer != null && shift.end_odometer != null && (
                                            <span className="text-[10px] text-gray-400 dark:text-gray-500">
                                              ({shift.start_odometer.toLocaleString('pt-BR')} → {shift.end_odometer.toLocaleString('pt-BR')})
                                            </span>
                                          )}
                                          {shift.type === 'work' && alloc && (
                                            <>
                                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                                {formatCurrency(alloc.allocatedRevenue)}
                                              </span>
                                              {alloc.netMinutes > 0 && (
                                                <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                                                  {formatCurrency(alloc.hourlyRate)}/h
                                                </span>
                                              )}
                                            </>
                                          )}
                                        </div>

                                        {alloc?.wasProportionallySplit && (
                                          <p className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">
                                            Rateio automático pelo tempo ({Math.round(alloc.proportionOfGroup * 100)}% das horas neste veículo no dia)
                                          </p>
                                        )}

                                        {shift.goal != null && shift.goal > 0 && alloc && (
                                          <div className="flex items-center gap-2 pt-1 text-[10px] text-gray-500 dark:text-gray-400">
                                            <Target className="h-3 w-3 text-indigo-500 shrink-0" />
                                            <span>Meta {formatCurrency(shift.goal)}:</span>
                                            <span className={cn(
                                              "font-bold",
                                              alloc.allocatedRevenue >= shift.goal ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                                            )}>
                                              {Math.round((alloc.allocatedRevenue / shift.goal) * 100)}%
                                            </span>
                                          </div>
                                        )}

                                        {shift.observacao && (
                                          <p className="text-xs text-gray-500 dark:text-gray-400 italic pt-0.5 break-words">
                                            "{shift.observacao}"
                                          </p>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        {!shift.end_time && shift.status !== 'closed' && (
                                          <Button
                                            variant="outline"
                                            size="sm"
                                            aria-label={`Encerrar turno de ${shift.start_time.slice(0, 5)}`}
                                            onClick={(e) => { e.stopPropagation(); handleEditShift(shift, true); }}
                                            className="h-8 px-2.5 rounded-lg text-xs font-bold text-emerald-700 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-950/30 gap-1"
                                          >
                                            <Square className="h-3 w-3" />
                                            <span className="hidden sm:inline">Encerrar</span>
                                          </Button>
                                        )}
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          title="Repetir este turno para hoje"
                                          aria-label={`Repetir turno de ${shift.start_time.slice(0, 5)}`}
                                          onClick={(e) => { e.stopPropagation(); handleRepeatShift(shift); }}
                                          className="h-8 w-8 rounded-lg text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/20"
                                        >
                                          <Copy className="h-4 w-4" />
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          aria-label={`Editar turno de ${shift.start_time.slice(0, 5)}`}
                                          onClick={(e) => { e.stopPropagation(); handleEditShift(shift); }}
                                          className="h-8 w-8 rounded-lg text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/20"
                                        >
                                          <Edit2 className="h-4 w-4" />
                                        </Button>
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          aria-label={`Excluir turno de ${shift.start_time.slice(0, 5)}`}
                                          onClick={(e) => { e.stopPropagation(); confirmDeleteShift(shift.id); }}
                                          className="h-8 w-8 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20"
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </Button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Detail Section */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                            {/* Categorias de Receita */}
                            <div className="space-y-3">
                              <h5 className="text-[10px] uppercase tracking-widest font-black text-gray-400 dark:text-gray-500 flex items-center gap-2">
                                <Tag className="h-3 w-3 text-emerald-500" /> Receitas nos Turnos
                              </h5>
                              {Object.keys(group.categoryBreakdown).length === 0 ? (
                                <p className="text-xs text-gray-400 italic">
                                  Nenhuma receita lançada para este dia/veículo ainda.
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {Object.entries(group.categoryBreakdown).map(([key, data]) => (
                                    <div key={key} className="flex items-center justify-between text-xs py-1.5 border-b border-gray-50 dark:border-gray-800 last:border-0">
                                      <span className="text-gray-600 dark:text-gray-400">{data.name}</span>
                                      <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                        {formatCurrency(data.value)}
                                      </span>
                                    </div>
                                  ))}
                                  <div className="pt-2 flex justify-between items-center mt-1">
                                    <span className="text-[10px] font-black text-gray-400 uppercase">Total Receitas</span>
                                    <span className="text-sm font-black text-gray-900 dark:text-white tabular-nums">
                                      {formatCurrency(group.revenue)}
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Performance */}
                            <div className="space-y-3">
                              <h5 className="text-[10px] uppercase tracking-widest font-black text-gray-400 dark:text-gray-500 flex items-center gap-2">
                                <BarChart2 className="h-3 w-3 text-blue-500" /> Desempenho do Dia
                              </h5>
                              <div className="grid grid-cols-2 gap-2">
                                <div className="p-3 bg-indigo-50/30 dark:bg-indigo-900/10 rounded-xl border border-indigo-100/30 dark:border-indigo-800/30">
                                  <p className="text-[8px] text-indigo-500 font-black uppercase mb-1">Ganho/Hora</p>
                                  <p className="text-sm font-black text-indigo-700 dark:text-indigo-300 tabular-nums">
                                    {formatCurrency(hourlyRate)}/h
                                  </p>
                                </div>
                                <div className="p-3 bg-emerald-50/30 dark:bg-emerald-900/10 rounded-xl border border-emerald-100/30 dark:border-emerald-800/30">
                                  <p className="text-[8px] text-emerald-500 font-black uppercase mb-1">Km Rodado</p>
                                  <div className="space-y-1">
                                    {Object.values(group.vehicleKM).length > 0 ? Object.entries(group.vehicleKM).map(([vId, data]) => (
                                      <div key={vId} className="flex justify-between items-center text-[10px]">
                                        <span className="text-emerald-600 font-medium truncate">{data.vehicleName.split(' ')[0]}:</span>
                                        <span className="font-bold text-gray-900 dark:text-white tabular-nums">{Math.round(data.km)} km</span>
                                      </div>
                                    )) : <p className="text-[10px] text-gray-400 italic">0 km</p>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {groupedShiftsByDate.length > visibleShiftsCount && (
                  <Button
                    variant="ghost"
                    className="w-full py-4 text-xs font-bold text-indigo-600 hover:text-indigo-700 uppercase tracking-widest"
                    onClick={() => setVisibleShiftsCount(prev => prev + 7)}
                  >
                    Carregar mais histórico
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add/Edit Shift Modal */}
      <Modal
        isOpen={shiftModalOpen}
        onClose={() => {
          setShiftModalOpen(false);
          setErrorMsg('');
        }}
        title={editingShiftId ? "Editar Turno" : "Novo Turno de Trabalho"}
        className="max-w-md rounded-3xl"
      >
        <form onSubmit={handleSaveShift} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 text-rose-600 text-xs font-medium rounded-xl border border-rose-100 animate-in shake">
              {errorMsg}
            </div>
          )}

          {vehicles.length === 0 && (
            <div className="p-3 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 text-xs rounded-xl border border-amber-200 dark:border-amber-800">
              Cadastre ao menos um veículo em <strong>Veículos, Manutenção e Seguros</strong> antes de registrar um turno.
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="shift-date-input" className="text-xs font-bold text-gray-500 uppercase ml-1">Data</label>
              <Input
                id="shift-date-input"
                type="date"
                value={shiftDate}
                onChange={(e) => handleModalDateChange(e.target.value)}
                required
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-gray-500 uppercase ml-1">Atividade</label>
              <CustomSelect
                value={shiftType}
                onChange={(val) => handleModalTypeChange(val as 'work' | 'personal')}
                options={[
                  { value: 'work', label: 'Trabalho' },
                  { value: 'personal', label: 'Particular' }
                ]}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-500 uppercase ml-1">Veículo Utilizado *</label>
            <CustomSelect
              value={shiftVehicleId}
              onChange={handleModalVehicleChange}
              options={vehicles
                .filter((v) => isVehicleAvailableForNewSelection(v) || v.id === shiftVehicleId)
                .map(v => ({ value: v.id, label: `${v.name} (${v.plate})` }))
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="shift-start-input" className="text-xs font-bold text-gray-500 uppercase ml-1">Horário Início</label>
              <Input
                id="shift-start-input"
                type="time"
                value={shiftStartTime}
                onChange={(e) => setShiftStartTime(e.target.value)}
                required
                className="rounded-xl"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="shift-end-input" className="text-xs font-bold text-gray-500 uppercase ml-1">Horário Fim</label>
              <Input
                id="shift-end-input"
                type="time"
                value={shiftEndTime}
                onChange={(e) => setShiftEndTime(e.target.value)}
                className="rounded-xl"
              />
            </div>
          </div>

          {modalPreview && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-indigo-50/70 dark:bg-indigo-900/20 rounded-xl border border-indigo-100 dark:border-indigo-800/40 text-xs">
              <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                Tempo líquido: {formatMinutesDuration(modalPreview.netMinutes)}
              </span>
              {modalPreview.overnight && (
                <span className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 font-medium">
                  <Moon className="h-3 w-3" /> Vira a madrugada (dia seguinte)
                </span>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="shift-pause-input" className="text-xs font-bold text-gray-500 uppercase ml-1">
              Pausa / Intervalo (minutos)
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {PAUSE_PRESETS.map((mins) => {
                const active = Number(shiftPauseMinutes || 0) === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setShiftPauseMinutes(String(mins))}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors",
                      active
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
                    )}
                  >
                    {mins === 0 ? 'Sem pausa' : mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 ? mins % 60 : ''}` : `${mins}m`}
                  </button>
                );
              })}
            </div>
            <Input
              id="shift-pause-input"
              type="number"
              min="0"
              step="5"
              value={shiftPauseMinutes}
              onChange={(e) => setShiftPauseMinutes(e.target.value)}
              placeholder="Ex: 30"
              className="rounded-xl"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-gray-500 uppercase ml-1">Distância (opcional)</span>
              <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDistanceMode('km')}
                  className={cn(
                    "px-2.5 py-1 rounded-md font-semibold transition-colors",
                    distanceMode === 'km'
                      ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-sm"
                      : "text-gray-500 dark:text-gray-400"
                  )}
                >
                  KM Rodado
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDistanceMode('odometer');
                    if (!shiftStartOdometer.trim() && selectedVehicleOdometerHint) {
                      setShiftStartOdometer(selectedVehicleOdometerHint);
                    }
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-md font-semibold transition-colors",
                    distanceMode === 'odometer'
                      ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-sm"
                      : "text-gray-500 dark:text-gray-400"
                  )}
                >
                  Odômetro
                </button>
              </div>
            </div>

            {distanceMode === 'odometer' ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label htmlFor="shift-start-odo-input" className="text-[11px] font-semibold text-gray-500 ml-1">
                      KM Inicial
                    </label>
                    <Input
                      id="shift-start-odo-input"
                      type="number"
                      step="0.1"
                      min="0"
                      value={shiftStartOdometer}
                      onChange={(e) => {
                        setIsStartOdometerEdited(true);
                        setShiftStartOdometer(e.target.value);
                      }}
                      placeholder={selectedVehicleOdometerHint ? `Ex: ${selectedVehicleOdometerHint}` : 'Ex: 45200'}
                      className="rounded-xl"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="shift-end-odo-input" className="text-[11px] font-semibold text-gray-500 ml-1">
                      KM Final
                    </label>
                    <Input
                      id="shift-end-odo-input"
                      type="number"
                      step="0.1"
                      min="0"
                      value={shiftEndOdometer}
                      onChange={(e) => setShiftEndOdometer(e.target.value)}
                      placeholder="Ex: 45320"
                      className="rounded-xl"
                    />
                  </div>
                </div>
                {shiftStartOdometer.trim() && shiftEndOdometer.trim() && Number(shiftEndOdometer) > Number(shiftStartOdometer) && (
                  <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 ml-1">
                    Distância calculada: {Math.round((Number(shiftEndOdometer) - Number(shiftStartOdometer)) * 10) / 10} km (atualiza o odômetro do veículo)
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <label htmlFor="shift-km-input" className="sr-only">KM Rodado (opcional)</label>
                <Input
                  id="shift-km-input"
                  type="number"
                  step="0.1"
                  min="0"
                  value={shiftOdometer}
                  onChange={(e) => setShiftOdometer(e.target.value)}
                  placeholder="Ex: 54.2 km rodados"
                  className="rounded-xl"
                />
              </div>
            )}
          </div>

          {shouldShowGoalField && (
            <div className="space-y-1.5">
              <label htmlFor="shift-goal-input" className="text-xs font-bold text-gray-500 uppercase ml-1">
                Meta R$ (Calculadora)
              </label>
              <Input
                id="shift-goal-input"
                type="number"
                step="0.01"
                min="0"
                value={shiftGoal}
                onChange={(e) => {
                  setIsShiftGoalEdited(true);
                  setShiftGoal(e.target.value);
                }}
                placeholder="Ex: 250"
                className="rounded-xl"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="shift-observacao-input" className="text-xs font-bold text-gray-500 uppercase ml-1">
              Observação (opcional)
            </label>
            <Input
              id="shift-observacao-input"
              type="text"
              maxLength={500}
              value={shiftObservacao}
              onChange={(e) => setShiftObservacao(e.target.value)}
              placeholder="Ex: Região centro, movimento forte..."
              className="rounded-xl"
            />
          </div>

          <div className="flex flex-col sm:flex-row justify-end pt-2 gap-2">
            <Button type="button" variant="ghost" onClick={() => setShiftModalOpen(false)} className="w-full sm:w-auto text-gray-500 font-bold">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={shiftLoading || vehicles.length === 0}
              className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold shadow-indigo-200 shadow-lg"
            >
              {shiftLoading ? 'Processando...' : editingShiftId ? 'Salvar Edição' : 'Registrar Turno'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={deleteShiftModalOpen}
        onClose={() => setDeleteShiftModalOpen(false)}
        title="Excluir Registro"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Tem certeza que deseja apagar permanentemente este turno?
          </p>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="ghost" onClick={() => setDeleteShiftModalOpen(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleDeleteShift} className="rounded-xl font-bold">Excluir Turno</Button>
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
