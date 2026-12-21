import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  enqueueOfflineItem,
  generateOfflineDocId,
  isNetworkOnline,
  isOfflineNetworkError,
  removeOfflineQueueItem,
  upsertOfflineShiftUpdate,
} from '@/lib/offlineStore';
import { SyncStatusBadge } from '@/components/OfflineBanner';
import { isVehicleAvailableForNewSelection } from '@/lib/vehicleOwnership';
import { format } from 'date-fns';
import {
  Briefcase,
  Car,
  ChevronRight,
  Clock,
  Coffee,
  Pause,
  Play,
  Square,
  Target,
  Trash2,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { cn, formatCurrency, getMostUsedVehicleId, parseLocalDate } from '@/lib/utils';
import { CalculatorGoal, Lancamento, User, Vehicle, WorkShift } from '@/types';
import { useFeatures } from '@/contexts/FeatureContext';
import {
  allocateRevenuesToShifts,
  calculateLiveShiftElapsedSeconds,
  calculatePausedExtraMinutes,
  calculateShiftNetMinutes,
  findActiveWorkShift,
  formatElapsedSecondsClock,
  formatGoalInputValue,
  formatMinutesDuration,
  getActiveCalculatorGoalForVehicle,
  getDateVehicleRevenueTotal,
  getVehicleCurrentOdometer,
} from '@/lib/workShifts';

interface ShiftTimerCardProps {
  user: User;
  vehicles: Vehicle[];
  workShifts: WorkShift[];
  lancamentos: Lancamento[];
  calculatorGoals?: CalculatorGoal[];
  refetch: () => void | Promise<void>;
  onNavigateToTurnos?: () => void;
  onNavigateToNewVehicle?: () => void;
}

export function ShiftTimerCard({
  user,
  vehicles,
  workShifts,
  lancamentos,
  calculatorGoals = [],
  refetch,
  onNavigateToTurnos,
  onNavigateToNewVehicle,
}: ShiftTimerCardProps) {
  const { preferences } = useFeatures();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Start modal state
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [startVehicleId, setStartVehicleId] = useState('');
  const [startType, setStartType] = useState<'work' | 'personal'>('work');
  const [startOdometer, setStartOdometer] = useState('');
  const [isStartOdometerEdited, setIsStartOdometerEdited] = useState(false);
  const [startGoal, setStartGoal] = useState('');
  const [isStartGoalEdited, setIsStartGoalEdited] = useState(false);
  const [startObservacao, setStartObservacao] = useState('');

  // Finish modal state
  const [finishModalOpen, setFinishModalOpen] = useState(false);
  const [finishEndTime, setFinishEndTime] = useState('');
  const [finishPauseMinutes, setFinishPauseMinutes] = useState('0');
  const [finishEndOdometer, setFinishEndOdometer] = useState('');
  const [finishKm, setFinishKm] = useState('');
  const [finishGoal, setFinishGoal] = useState('');
  const [finishObservacao, setFinishObservacao] = useState('');
  const [discardConfirm, setDiscardConfirm] = useState(false);

  const todayStr = format(new Date(nowMs), 'yyyy-MM-dd');
  const activeVehicles = useMemo(
    () => vehicles.filter((v) => isVehicleAvailableForNewSelection(v)),
    [vehicles],
  );
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const mostUsedVehicleId = useMemo(() => getMostUsedVehicleId(vehicles, lancamentos), [vehicles, lancamentos]);

  const activeShift = useMemo(() => findActiveWorkShift(workShifts), [workShifts]);

  // Tick every second only when an active shift is running (not paused)
  useEffect(() => {
    setNowMs(Date.now());
    if (!activeShift || activeShift.status === 'paused') return;

    const timerId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [activeShift?.id, activeShift?.status, activeShift?.paused_at, activeShift?.pause_duration_minutes]);

  const getVehiclePrefillOdometer = (vehicleId: string): string => {
    if (!vehicleId) return '';
    const v = vehicleById.get(vehicleId);
    if (!v) return '';
    const best = getVehicleCurrentOdometer(v, lancamentos, workShifts);
    return best > 0 ? String(best) : '';
  };

  const activeStartGoal = useMemo(() => {
    if (startType !== 'work') return null;
    return getActiveCalculatorGoalForVehicle({
      calculatorGoals,
      vehicleId: startVehicleId,
      date: todayStr,
    });
  }, [calculatorGoals, startVehicleId, startType, todayStr]);

  const activeFinishGoal = useMemo(() => {
    if (!activeShift || activeShift.type !== 'work') return null;
    return getActiveCalculatorGoalForVehicle({
      calculatorGoals,
      vehicleId: activeShift.vehicle_id,
      date: activeShift.date,
    });
  }, [activeShift, calculatorGoals]);

  // Pre-select vehicle & defaults if vehicles arrive while Start modal is open
  useEffect(() => {
    if (startModalOpen && vehicles.length > 0 && !startVehicleId) {
      const defaultVehId = mostUsedVehicleId || activeVehicles[0]?.id || vehicles[0]?.id || '';
      setStartVehicleId(defaultVehId);
      if (!isStartOdometerEdited) {
        setStartOdometer(getVehiclePrefillOdometer(defaultVehId));
      }
      if (!isStartGoalEdited) {
        const goal = getActiveCalculatorGoalForVehicle({
          calculatorGoals,
          vehicleId: defaultVehId,
          date: todayStr,
        });
        setStartGoal(formatGoalInputValue(goal));
      }
    }
  }, [
    startModalOpen,
    vehicles,
    activeVehicles,
    mostUsedVehicleId,
    startVehicleId,
    isStartOdometerEdited,
    isStartGoalEdited,
    calculatorGoals,
    todayStr,
  ]);

  const liveTimer = useMemo(() => {
    if (!activeShift) return { elapsedSeconds: 0, totalPauseMinutes: 0 };
    return calculateLiveShiftElapsedSeconds(activeShift, nowMs);
  }, [activeShift, nowMs]);

  const todaySummary = useMemo(() => {
    const closedToday = workShifts.filter(
      (s) => s.type === 'work' && s.date === todayStr && s.status !== 'open' && s.status !== 'paused' && Boolean(s.end_time),
    );
    if (closedToday.length === 0) {
      return { count: 0, netMinutes: 0, revenue: 0 };
    }
    const alloc = allocateRevenuesToShifts({
      workShifts: closedToday,
      lancamentos,
    });
    return {
      count: closedToday.length,
      netMinutes: alloc.totals.totalNetMinutes,
      revenue: alloc.totals.totalAllocatedRevenue,
    };
  }, [workShifts, lancamentos, todayStr]);

  const activeShiftVehicle = activeShift ? vehicleById.get(activeShift.vehicle_id) : undefined;

  const activeShiftLinkedRevenue = useMemo(() => {
    if (!activeShift || activeShift.type !== 'work') return 0;
    const sameDateVehicles = new Set(
      workShifts
        .filter((s) => s.type === 'work' && s.date === activeShift.date && s.vehicle_id)
        .map((s) => s.vehicle_id),
    );
    return getDateVehicleRevenueTotal({
      lancamentos,
      date: activeShift.date,
      vehicleId: activeShift.vehicle_id,
      hasSingleVehicleOnDate: sameDateVehicles.size <= 1,
    });
  }, [activeShift, workShifts, lancamentos]);

  const latestVehicleOdometerHint = useMemo(() => {
    if (!startVehicleId) return '';
    const v = vehicleById.get(startVehicleId);
    if (!v) return '';
    const best = getVehicleCurrentOdometer(v, lancamentos, workShifts);
    return best > 0 ? String(best) : '';
  }, [startVehicleId, vehicleById, lancamentos, workShifts]);

  const finishPreviewMinutes = useMemo(() => {
    if (!activeShift || !finishEndTime) return null;
    const pauseMin = Math.max(0, Number(finishPauseMinutes) || 0);
    return calculateShiftNetMinutes({
      start_time: activeShift.start_time,
      end_time: finishEndTime,
      pause_duration_minutes: pauseMin,
    });
  }, [activeShift, finishEndTime, finishPauseMinutes]);

  const handleOpenStartModal = () => {
    setErrorMsg('');
    const defaultVehId = mostUsedVehicleId || activeVehicles[0]?.id || vehicles[0]?.id || '';
    const goal = getActiveCalculatorGoalForVehicle({
      calculatorGoals,
      vehicleId: defaultVehId,
      date: todayStr,
    });
    setStartVehicleId(defaultVehId);
    setStartType('work');
    setIsStartOdometerEdited(false);
    setIsStartGoalEdited(false);
    setStartOdometer(getVehiclePrefillOdometer(defaultVehId));
    setStartGoal(formatGoalInputValue(goal));
    setStartObservacao('');
    setStartModalOpen(true);
  };

  const handleStartVehicleChange = (nextVehicleId: string) => {
    setStartVehicleId(nextVehicleId);
    if (!isStartOdometerEdited) {
      setStartOdometer(getVehiclePrefillOdometer(nextVehicleId));
    }
    const nextGoal =
      startType === 'work'
        ? getActiveCalculatorGoalForVehicle({
            calculatorGoals,
            vehicleId: nextVehicleId,
            date: todayStr,
          })
        : null;
    if (!nextGoal || !isStartGoalEdited) {
      setStartGoal(formatGoalInputValue(nextGoal));
    }
  };

  const handleStartTypeChange = (nextType: 'work' | 'personal') => {
    setStartType(nextType);
    if (nextType === 'personal') {
      setStartGoal('');
    } else if (!isStartGoalEdited) {
      const nextGoal = getActiveCalculatorGoalForVehicle({
        calculatorGoals,
        vehicleId: startVehicleId,
        date: todayStr,
      });
      setStartGoal(formatGoalInputValue(nextGoal));
    }
  };

  const handleStartShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (activeShift) {
      setErrorMsg('Já existe um turno em andamento.');
      return;
    }
    if (!startVehicleId) {
      setErrorMsg('Selecione o veículo utilizado neste turno.');
      return;
    }

    const parsedStartOdo = startOdometer.trim() ? Number(startOdometer) : null;
    if (parsedStartOdo !== null && (Number.isNaN(parsedStartOdo) || parsedStartOdo < 0)) {
      setErrorMsg('Informe um odômetro inicial válido.');
      return;
    }

    const parsedGoal = activeStartGoal && startGoal.trim() ? Number(startGoal) : null;
    if (parsedGoal !== null && (Number.isNaN(parsedGoal) || parsedGoal < 0)) {
      setErrorMsg('Informe uma meta válida.');
      return;
    }

    const now = new Date();
    setActionLoading(true);
    try {
      const payload: Record<string, unknown> = {
        user_id: user.id,
        vehicle_id: startVehicleId,
        type: startType,
        date: format(now, 'yyyy-MM-dd'),
        start_time: format(now, 'HH:mm:ss'),
        status: 'open',
        pause_duration_minutes: 0,
      };

      if (parsedStartOdo !== null) {
        payload.start_odometer = parsedStartOdo;
      }
      if (parsedGoal !== null && parsedGoal > 0) {
        payload.goal = parsedGoal;
      }
      const trimmedStartObs = startObservacao.trim().slice(0, 500);
      if (trimmedStartObs) {
        payload.observacao = trimmedStartObs;
      }

      if (!isNetworkOnline()) {
        await enqueueOfflineItem({
          userId: user.id,
          kind: 'create_work_shift',
          docIds: [generateOfflineDocId('shf')],
          payloads: [payload],
        });
      } else {
        try {
          await addDoc(collection(db, 'work_shifts'), {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_work_shift',
              docIds: [generateOfflineDocId('shf')],
              payloads: [payload],
            });
          } else {
            handleFirestoreError(err, OperationType.CREATE, 'work_shifts');
          }
        }
      }

      setStartModalOpen(false);
      await refetch();
    } catch {
      setErrorMsg('Erro ao iniciar cronômetro do turno.');
    } finally {
      setActionLoading(false);
    }
  };

  const handlePauseShift = async () => {
    if (!activeShift || actionLoading) return;
    setErrorMsg('');
    setActionLoading(true);
    try {
      const pauseFields = {
        status: 'paused',
        paused_at: new Date().toISOString(),
      };
      if (!isNetworkOnline() || activeShift.offlineQueueId) {
        await upsertOfflineShiftUpdate(user.id, activeShift.id, pauseFields);
      } else {
        try {
          await updateDoc(doc(db, 'work_shifts', activeShift.id), {
            ...pauseFields,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await upsertOfflineShiftUpdate(user.id, activeShift.id, pauseFields);
          } else {
            handleFirestoreError(err, OperationType.UPDATE, `work_shifts/${activeShift.id}`);
          }
        }
      }
      await refetch();
    } catch {
      setErrorMsg('Erro ao pausar turno.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleResumeShift = async () => {
    if (!activeShift || actionLoading) return;
    setErrorMsg('');
    const currentNow = Date.now();
    const extraPause = calculatePausedExtraMinutes(activeShift.paused_at, currentNow);
    const nextPauseMinutes = Math.round(((Number(activeShift.pause_duration_minutes) || 0) + extraPause) * 10) / 10;

    setActionLoading(true);
    try {
      const resumeFields = {
        status: 'open',
        paused_at: null,
        pause_duration_minutes: nextPauseMinutes,
      };
      if (!isNetworkOnline() || activeShift.offlineQueueId) {
        await upsertOfflineShiftUpdate(user.id, activeShift.id, resumeFields);
      } else {
        try {
          await updateDoc(doc(db, 'work_shifts', activeShift.id), {
            ...resumeFields,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await upsertOfflineShiftUpdate(user.id, activeShift.id, resumeFields);
          } else {
            handleFirestoreError(err, OperationType.UPDATE, `work_shifts/${activeShift.id}`);
          }
        }
      }
      await refetch();
    } catch {
      setErrorMsg('Erro ao retomar turno.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleOpenFinishModal = () => {
    if (!activeShift) return;
    setErrorMsg('');
    const currentNow = Date.now();
    const timerSnapshot = calculateLiveShiftElapsedSeconds(activeShift, currentNow);
    setFinishEndTime(format(new Date(currentNow), 'HH:mm'));
    setFinishPauseMinutes(String(Math.round(timerSnapshot.totalPauseMinutes)));
    setFinishEndOdometer('');
    setFinishKm('');
    setFinishGoal(
      activeShift.goal != null && activeShift.goal > 0
        ? String(activeShift.goal)
        : formatGoalInputValue(activeFinishGoal),
    );
    setFinishObservacao(activeShift.observacao || '');
    setDiscardConfirm(false);
    setFinishModalOpen(true);
  };

  const handleConfirmFinishShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setErrorMsg('');

    if (!finishEndTime) {
      setErrorMsg('Informe o horário de término.');
      return;
    }

    const parsedPause = finishPauseMinutes.trim() ? Math.max(0, Math.round(Number(finishPauseMinutes) || 0)) : 0;
    const parsedGoal = finishGoal.trim() ? Math.max(0, Number(finishGoal)) : null;

    if (parsedGoal !== null && Number.isNaN(parsedGoal)) {
      setErrorMsg('Informe uma meta válida.');
      return;
    }

    const trimmedFinishObs = finishObservacao.trim().slice(0, 500);
    const baseFinishFields: Record<string, unknown> = {
      status: 'closed',
      end_time: finishEndTime,
      paused_at: null,
      pause_duration_minutes: parsedPause,
      goal: parsedGoal && parsedGoal > 0 ? parsedGoal : null,
      observacao: trimmedFinishObs || null,
    };

    if (activeShift.start_odometer != null) {
      if (finishEndOdometer.trim()) {
        const endOdo = Number(finishEndOdometer);
        if (Number.isNaN(endOdo) || endOdo <= activeShift.start_odometer) {
          setErrorMsg(`O odômetro final deve ser maior que o inicial (${activeShift.start_odometer} km).`);
          return;
        }
        baseFinishFields.end_odometer = endOdo;
        baseFinishFields.odometer = Math.round((endOdo - activeShift.start_odometer) * 10) / 10;
      }
    } else if (finishKm.trim()) {
      const kmVal = Number(finishKm);
      if (Number.isNaN(kmVal) || kmVal < 0) {
        setErrorMsg('Informe uma quilometragem válida.');
        return;
      }
      baseFinishFields.odometer = kmVal;
    }

    setActionLoading(true);
    try {
      if (!isNetworkOnline() || activeShift.offlineQueueId) {
        await upsertOfflineShiftUpdate(user.id, activeShift.id, baseFinishFields);
      } else {
        try {
          await updateDoc(doc(db, 'work_shifts', activeShift.id), {
            ...baseFinishFields,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await upsertOfflineShiftUpdate(user.id, activeShift.id, baseFinishFields);
          } else {
            handleFirestoreError(err, OperationType.UPDATE, `work_shifts/${activeShift.id}`);
          }
        }
      }
      setFinishModalOpen(false);
      await refetch();
    } catch {
      setErrorMsg('Erro ao encerrar turno.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDiscardActiveShift = async () => {
    if (!activeShift || actionLoading) return;
    setActionLoading(true);
    setErrorMsg('');
    try {
      if (activeShift.offlineQueueId && activeShift.syncStatus) {
        await removeOfflineQueueItem(activeShift.offlineQueueId);
      } else {
        try {
          await deleteDoc(doc(db, 'work_shifts', activeShift.id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `work_shifts/${activeShift.id}`);
        }
      }
      setFinishModalOpen(false);
      setDiscardConfirm(false);
      await refetch();
    } catch {
      setErrorMsg('Erro ao descartar turno.');
    } finally {
      setActionLoading(false);
    }
  };

  const isPaused = activeShift?.status === 'paused';
  const isDifferentDay = Boolean(activeShift && activeShift.date !== todayStr);
  const activeGoal = activeShift?.goal && activeShift.goal > 0 ? activeShift.goal : 0;
  const activeGoalPct = activeGoal > 0 ? Math.min(100, Math.round((activeShiftLinkedRevenue / activeGoal) * 100)) : 0;

  return (
    <>
      {activeShift ? (
        <Card
          className={cn(
            'border-none shadow-sm overflow-hidden transition-all duration-200 border-l-4',
            isPaused
              ? 'bg-amber-50/60 dark:bg-amber-950/20 border-l-amber-500'
              : 'bg-indigo-50/70 dark:bg-indigo-950/30 border-l-indigo-600',
          )}
        >
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider',
                    isPaused
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300',
                  )}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      isPaused ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse',
                    )}
                  />
                  {isPaused ? 'Turno Pausado' : 'Turno em Andamento'}
                </span>

                {activeShiftVehicle && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/90 dark:bg-gray-900/80 border border-gray-200/80 dark:border-gray-700 text-xs font-semibold text-gray-800 dark:text-gray-200">
                    <Car className="h-3.5 w-3.5 text-indigo-500" />
                    {activeShiftVehicle.name}
                  </span>
                )}

                {activeShift.type === 'personal' && (
                  <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 text-[10px] font-bold uppercase">
                    Particular
                  </span>
                )}

                {isDifferentDay && (
                  <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                    Aberto desde {format(parseLocalDate(activeShift.date), 'dd/MM')}
                  </span>
                )}

                <SyncStatusBadge syncStatus={activeShift.syncStatus} syncError={activeShift.syncError} />
              </div>

              {onNavigateToTurnos && (
                <button
                  type="button"
                  onClick={onNavigateToTurnos}
                  className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Meus Turnos
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div
                  className="text-3xl sm:text-4xl font-black tracking-tight text-gray-900 dark:text-white font-mono tabular-nums"
                  aria-live="off"
                >
                  {formatElapsedSecondsClock(liveTimer.elapsedSeconds)}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-indigo-500" />
                    Início {activeShift.start_time.slice(0, 5)}
                  </span>

                  {liveTimer.totalPauseMinutes > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                      <Coffee className="h-3.5 w-3.5" />
                      Pausa: {Math.round(liveTimer.totalPauseMinutes)}m
                    </span>
                  )}

                  {activeShift.start_odometer != null && (
                    <span>KM inicial: {activeShift.start_odometer.toLocaleString('pt-BR')}</span>
                  )}

                  {activeShift.type === 'work' && activeShiftLinkedRevenue > 0 && (
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      Receitas hoje ({activeShiftVehicle?.name?.split(' ')[0] || 'veículo'}): {formatCurrency(activeShiftLinkedRevenue)}
                    </span>
                  )}
                </div>

                {activeShift.observacao && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 italic break-words">
                    "{activeShift.observacao}"
                  </p>
                )}

                {activeGoal > 0 && activeShift.type === 'work' && (
                  <div className="pt-1 max-w-sm space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-gray-600 dark:text-gray-300">
                      <span className="inline-flex items-center gap-1">
                        <Target className="h-3 w-3 text-indigo-500" />
                        Meta do turno: {formatCurrency(activeGoal)}
                      </span>
                      <span className={activeShiftLinkedRevenue >= activeGoal ? 'text-emerald-600 dark:text-emerald-400 font-bold' : ''}>
                        {activeGoalPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/80 dark:bg-gray-800 overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-500',
                          activeShiftLinkedRevenue >= activeGoal ? 'bg-emerald-500' : 'bg-indigo-600',
                        )}
                        style={{ width: `${activeGoalPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 sm:shrink-0">
                {isPaused ? (
                  <Button
                    type="button"
                    disabled={actionLoading}
                    onClick={handleResumeShift}
                    className="flex-1 sm:flex-none bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold gap-2"
                  >
                    <Play className="h-4 w-4" />
                    Retomar
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={actionLoading}
                    onClick={handlePauseShift}
                    className="flex-1 sm:flex-none border-amber-300 dark:border-amber-700 bg-white/90 dark:bg-gray-900 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 rounded-xl font-bold gap-2"
                  >
                    <Pause className="h-4 w-4" />
                    Pausar
                  </Button>
                )}

                <Button
                  type="button"
                  disabled={actionLoading}
                  onClick={handleOpenFinishModal}
                  className="flex-1 sm:flex-none bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold gap-2 shadow-sm"
                >
                  <Square className="h-4 w-4" />
                  Encerrar
                </Button>
              </div>
            </div>

            {errorMsg && !startModalOpen && !finishModalOpen && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{errorMsg}</p>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 shrink-0">
                <Briefcase className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Controle de Turnos</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {todaySummary.count > 0
                    ? `Hoje: ${todaySummary.count} ${todaySummary.count === 1 ? 'turno' : 'turnos'} • ${formatMinutesDuration(todaySummary.netMinutes)} • ${formatCurrency(todaySummary.revenue)}`
                    : 'Inicie o cronômetro ou registre tudo ao final do dia'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onNavigateToTurnos && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onNavigateToTurnos}
                  className="flex-1 sm:flex-none rounded-xl font-semibold text-gray-700 dark:text-gray-200"
                >
                  Meus Turnos
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={handleOpenStartModal}
                className="flex-1 sm:flex-none bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold gap-1.5 shadow-sm"
              >
                <Play className="h-3.5 w-3.5" />
                Iniciar Turno
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Start Shift Modal */}
      <Modal
        isOpen={startModalOpen}
        onClose={() => {
          setStartModalOpen(false);
          setErrorMsg('');
        }}
        title="Iniciar Turno"
        className="max-w-md rounded-3xl"
      >
        <form onSubmit={handleStartShift} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 text-xs font-medium rounded-xl border border-rose-100 dark:border-rose-800/50">
              {errorMsg}
            </div>
          )}

          {vehicles.length === 0 ? (
            <div className="space-y-4">
              <div className="p-4 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 text-sm rounded-xl border border-amber-200 dark:border-amber-800">
                Cadastre um veículo primeiro para vincular seus turnos e calcular seus ganhos automaticamente.
              </div>
              {onNavigateToNewVehicle && (
                <Button
                  type="button"
                  onClick={() => {
                    setStartModalOpen(false);
                    onNavigateToNewVehicle();
                  }}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold"
                >
                  Cadastrar Veículo
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                  Veículo Utilizado *
                </label>
                <CustomSelect
                  value={startVehicleId}
                  onChange={handleStartVehicleChange}
                  options={activeVehicles.map((v) => ({
                    value: v.id,
                    label: `${v.name} (${v.plate})`,
                  }))}
                />
              </div>

              {preferences.modulo_pessoal && (
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                    Atividade
                  </label>
                  <CustomSelect
                    value={startType}
                    onChange={(val) => handleStartTypeChange(val as 'work' | 'personal')}
                    options={[
                      { value: 'work', label: 'Trabalho' },
                      { value: 'personal', label: 'Particular' },
                    ]}
                  />
                </div>
              )}

              <div className={cn('grid gap-4', activeStartGoal ? 'grid-cols-2' : 'grid-cols-1')}>
                <div className="space-y-1.5">
                  <label htmlFor="timer-start-odometer" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                    KM Inicial (opcional)
                  </label>
                  <Input
                    id="timer-start-odometer"
                    type="number"
                    min="0"
                    step="0.1"
                    value={startOdometer}
                    onChange={(e) => {
                      setIsStartOdometerEdited(true);
                      setStartOdometer(e.target.value);
                    }}
                    placeholder={latestVehicleOdometerHint ? `Ex: ${latestVehicleOdometerHint}` : 'Ex: 45200'}
                    className="rounded-xl"
                  />
                </div>

                {activeStartGoal && (
                  <div className="space-y-1.5">
                    <label htmlFor="timer-start-goal" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                      Meta R$ (Calculadora)
                    </label>
                    <Input
                      id="timer-start-goal"
                      type="number"
                      min="0"
                      step="0.01"
                      value={startGoal}
                      onChange={(e) => {
                        setIsStartGoalEdited(true);
                        setStartGoal(e.target.value);
                      }}
                      placeholder="Ex: 250"
                      className="rounded-xl"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="timer-start-observacao" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                  Observação (opcional)
                </label>
                <Input
                  id="timer-start-observacao"
                  type="text"
                  maxLength={500}
                  value={startObservacao}
                  onChange={(e) => setStartObservacao(e.target.value)}
                  placeholder="Ex: Região centro, horário de pico..."
                  className="rounded-xl"
                />
              </div>

              <p className="text-xs text-gray-500 dark:text-gray-400">
                As receitas lançadas hoje para este veículo serão vinculadas automaticamente a este turno.
              </p>

              <div className="flex flex-col sm:flex-row justify-end pt-2 gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setStartModalOpen(false)}
                  className="w-full sm:w-auto text-gray-500 font-bold"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={actionLoading}
                  className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold gap-2"
                >
                  <Play className="h-4 w-4" />
                  {actionLoading ? 'Iniciando...' : 'Iniciar Cronômetro'}
                </Button>
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* Finish Shift Modal */}
      <Modal
        isOpen={finishModalOpen}
        onClose={() => {
          setFinishModalOpen(false);
          setErrorMsg('');
          setDiscardConfirm(false);
        }}
        title="Encerrar Turno"
        className="max-w-md rounded-3xl"
      >
        <form onSubmit={handleConfirmFinishShift} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 text-xs font-medium rounded-xl border border-rose-100 dark:border-rose-800/50">
              {errorMsg}
            </div>
          )}

          {activeShift && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-indigo-50/70 dark:bg-indigo-900/20 rounded-xl border border-indigo-100 dark:border-indigo-800/40 text-xs">
              <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                Início: {activeShift.start_time.slice(0, 5)}
              </span>
              {finishPreviewMinutes !== null && (
                <span className="font-bold text-indigo-700 dark:text-indigo-300">
                  Tempo líquido: {formatMinutesDuration(finishPreviewMinutes)}
                </span>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="timer-finish-end-time" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                Horário Fim *
              </label>
              <Input
                id="timer-finish-end-time"
                type="time"
                value={finishEndTime}
                onChange={(e) => setFinishEndTime(e.target.value)}
                required
                className="rounded-xl"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="timer-finish-pause" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                Pausa Total (min)
              </label>
              <Input
                id="timer-finish-pause"
                type="number"
                min="0"
                step="1"
                value={finishPauseMinutes}
                onChange={(e) => setFinishPauseMinutes(e.target.value)}
                className="rounded-xl"
              />
            </div>
          </div>

          <div className={cn(
            'grid gap-4',
            activeShift?.type === 'work' && ((activeShift.goal != null && activeShift.goal > 0) || activeFinishGoal)
              ? 'grid-cols-2'
              : 'grid-cols-1',
          )}>
            {activeShift?.start_odometer != null ? (
              <div className="space-y-1.5">
                <label htmlFor="timer-finish-end-odometer" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                  KM Final (opcional)
                </label>
                <Input
                  id="timer-finish-end-odometer"
                  type="number"
                  min="0"
                  step="0.1"
                  value={finishEndOdometer}
                  onChange={(e) => setFinishEndOdometer(e.target.value)}
                  placeholder={`Inicial: ${activeShift.start_odometer}`}
                  className="rounded-xl"
                />
                {finishEndOdometer.trim() && Number(finishEndOdometer) > activeShift.start_odometer && (
                  <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 ml-1">
                    Rodado: {Math.round((Number(finishEndOdometer) - activeShift.start_odometer) * 10) / 10} km
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="timer-finish-km" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                  KM Rodado (opcional)
                </label>
                <Input
                  id="timer-finish-km"
                  type="number"
                  min="0"
                  step="0.1"
                  value={finishKm}
                  onChange={(e) => setFinishKm(e.target.value)}
                  placeholder="Ex: 85"
                  className="rounded-xl"
                />
              </div>
            )}

            {activeShift?.type === 'work' && ((activeShift.goal != null && activeShift.goal > 0) || activeFinishGoal) && (
              <div className="space-y-1.5">
                <label htmlFor="timer-finish-goal" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
                  Meta R$ (Calculadora)
                </label>
                <Input
                  id="timer-finish-goal"
                  type="number"
                  min="0"
                  step="0.01"
                  value={finishGoal}
                  onChange={(e) => setFinishGoal(e.target.value)}
                  placeholder="Ex: 250"
                  className="rounded-xl"
                />
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="timer-finish-observacao" className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase ml-1">
              Observação (opcional)
            </label>
            <Input
              id="timer-finish-observacao"
              type="text"
              maxLength={500}
              value={finishObservacao}
              onChange={(e) => setFinishObservacao(e.target.value)}
              placeholder="Ex: Movimento fraco à tarde, chuva..."
              className="rounded-xl"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pt-2">
            <div>
              {discardConfirm ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={actionLoading}
                  onClick={handleDiscardActiveShift}
                  className="w-full sm:w-auto rounded-xl font-bold gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Confirmar Descarte
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDiscardConfirm(true)}
                  className="w-full sm:w-auto text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/20 font-semibold"
                >
                  Descartar turno
                </Button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setFinishModalOpen(false)}
                className="w-full sm:w-auto text-gray-500 font-bold"
              >
                Voltar
              </Button>
              <Button
                type="submit"
                disabled={actionLoading}
                className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold"
              >
                {actionLoading ? 'Salvando...' : 'Finalizar e Salvar'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </>
  );
}
