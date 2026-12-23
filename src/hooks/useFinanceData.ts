import { useState, useEffect, useCallback, useRef } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '@/lib/firebase';
import {
  docToCalculatorGoal,
  docToCategoria,
  docToInsurance,
  docToLancamento,
  docToManutencao,
  docToVehicle,
  docToWorkShift,
} from '@/lib/firestoreHelpers';
import {
  CalculatorGoal,
  Categoria,
  Lancamento,
  Vehicle,
  VehicleInsurance,
  Manutencao,
  User,
  WorkShift,
} from '@/types';
import { ELECTRIC_CATEGORY_NAME } from '@/lib/vehicleEnergy';
import { INSURANCE_CATEGORY_NAME } from '@/lib/vehicleInsurance';
import {
  isNetworkOnline,
  isOfflineNetworkError,
  loadOfflineQueue,
  loadOfflineSnapshot,
  mergeCategoriasWithQueue,
  mergeInsurancesWithQueue,
  mergeLancamentosWithQueue,
  mergeManutencoesWithQueue,
  mergeVehiclesWithQueue,
  mergeWorkShiftsWithQueue,
  saveOfflineSnapshot,
  subscribeOfflineStore,
} from '@/lib/offlineStore';
import { subscribeOfflineSyncComplete } from '@/lib/offlineSync';
import {
  applyFinancePatch,
  FinanceBaseData,
  subscribeFinancePatch,
} from '@/lib/appFeedback';
import {
  createInitialLancamentosMeta,
  fetchAllUserLancamentos,
  fetchUserLancamentosByDateRange,
  fetchWindowedUserLancamentos,
  getMissingMonthsForRange,
  getMonthDateBounds,
  getRecentWindowCutoffDate,
  LancamentosWindowMeta,
} from '@/lib/lancamentosQuery';

export { fetchAllUserLancamentos } from '@/lib/lancamentosQuery';

let initPromise: Promise<Categoria[]> | null = null;
let initUserId: string | null = null;

const DEFAULT_CATEGORIES: Array<{
  slug: string;
  nome: string;
  tipo: 'receita' | 'despesa';
  is_system_default: boolean;
  is_deductible: boolean;
}> = [
  { slug: 'manutencao', nome: 'Manutenção', tipo: 'despesa', is_system_default: true, is_deductible: true },
  { slug: 'combustivel', nome: 'Combustível', tipo: 'despesa', is_system_default: true, is_deductible: true },
  { slug: 'recarga_energia', nome: ELECTRIC_CATEGORY_NAME, tipo: 'despesa', is_system_default: true, is_deductible: true },
  { slug: 'particular', nome: 'Particular', tipo: 'receita', is_system_default: true, is_deductible: false },
  { slug: 'aluguel', nome: 'Aluguel', tipo: 'despesa', is_system_default: true, is_deductible: true },
  { slug: 'parcela_veiculo', nome: 'Parcela do veículo', tipo: 'despesa', is_system_default: true, is_deductible: false },
  { slug: 'seguro', nome: INSURANCE_CATEGORY_NAME, tipo: 'despesa', is_system_default: true, is_deductible: true },
];

function sortLancamentosDesc(list: Lancamento[]): Lancamento[] {
  return list.slice().sort((a, b) => {
    if (b.data !== a.data) return b.data.localeCompare(a.data);
    return (b.created_at || '').localeCompare(a.created_at || '');
  });
}

function enrichLancamento(
  item: Lancamento,
  catMap: Map<string, Categoria>,
  vehMap: Map<string, Vehicle>,
): Lancamento {
  const next: Lancamento = { ...item };
  if (next.categoria_id) next.categorias = catMap.get(next.categoria_id) || next.categorias;
  if (next.vehicle_id) next.vehicles = vehMap.get(next.vehicle_id) || next.vehicles;
  return next;
}

export function useFinanceData(overrideUserId?: string, userProfile?: User) {
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [manutencoes, setManutencoes] = useState<Manutencao[]>([]);
  const [workShifts, setWorkShifts] = useState<WorkShift[]>([]);
  const [calculatorGoals, setCalculatorGoals] = useState<CalculatorGoal[]>([]);
  const [insurances, setInsurances] = useState<VehicleInsurance[]>([]);
  const [lancamentosMeta, setLancamentosMeta] = useState<LancamentosWindowMeta>(() =>
    createInitialLancamentosMeta(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const hasLoadedRef = useRef(false);
  const loadedUserRef = useRef<string | undefined>(undefined);

  const serverDataRef = useRef<FinanceBaseData | null>(null);
  const mutationEpochRef = useRef(0);
  const loadedExtraDocsRef = useRef<Map<string, Lancamento>>(new Map());
  const loadedMonthsRef = useRef<Set<string>>(new Set());
  const metaRef = useRef<LancamentosWindowMeta>(lancamentosMeta);
  metaRef.current = lancamentosMeta;
  const inFlightRangesRef = useRef<Set<string>>(new Set());

  const userId = overrideUserId || auth.currentUser?.uid;
  const userProfileRef = useRef<User | undefined>(userProfile);
  userProfileRef.current = userProfile;

  const applyMergedFromBase = useCallback(
    async (
      uid: string,
      base: {
        categorias: Categoria[];
        vehicles: Vehicle[];
        manutencoes: Manutencao[];
        lancamentos: Lancamento[];
        workShifts: WorkShift[];
        calculatorGoals: CalculatorGoal[];
        insurances: VehicleInsurance[];
      },
    ) => {
      const queue = await loadOfflineQueue(uid);
      const mergedCats = mergeCategoriasWithQueue(base.categorias, queue);
      const mergedVehs = mergeVehiclesWithQueue(base.vehicles, queue);
      const mergedMans = mergeManutencoesWithQueue(base.manutencoes, queue);
      const mergedLancs = mergeLancamentosWithQueue(base.lancamentos, queue, mergedCats, mergedVehs);
      const mergedShifts = mergeWorkShiftsWithQueue(base.workShifts, queue);
      const mergedInsurances = mergeInsurancesWithQueue(base.insurances || [], queue);

      setCategorias(mergedCats);
      setVehicles(mergedVehs);
      setManutencoes(mergedMans);
      setLancamentos(mergedLancs);
      setWorkShifts(mergedShifts);
      setCalculatorGoals(base.calculatorGoals);
      setInsurances(mergedInsurances);
    },
    [],
  );

  const loadFromLocalCache = useCallback(
    async (uid: string) => {
      const snapshot = await loadOfflineSnapshot(uid);
      const base = snapshot || {
        categorias: [],
        vehicles: [],
        manutencoes: [],
        lancamentos: [],
        workShifts: [],
        calculatorGoals: [],
        insurances: [],
      };
      serverDataRef.current = {
        categorias: base.categorias,
        vehicles: base.vehicles,
        manutencoes: base.manutencoes,
        lancamentos: base.lancamentos,
        workShifts: base.workShifts,
        calculatorGoals: base.calculatorGoals,
        insurances: base.insurances || [],
      };
      await applyMergedFromBase(uid, serverDataRef.current);
      hasLoadedRef.current = true;
    },
    [applyMergedFromBase],
  );

  const fetchData = useCallback(async () => {
    if (!userId) {
      hasLoadedRef.current = false;
      loadedUserRef.current = undefined;
      serverDataRef.current = null;
      setLoading(false);
      return;
    }

    if (loadedUserRef.current !== userId) {
      hasLoadedRef.current = false;
      loadedUserRef.current = userId;
      serverDataRef.current = null;
      loadedExtraDocsRef.current = new Map();
      loadedMonthsRef.current = new Set();
      inFlightRangesRef.current = new Set();
      const freshMeta = createInitialLancamentosMeta();
      metaRef.current = freshMeta;
      setLancamentosMeta(freshMeta);
    }

    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);

    if (!isNetworkOnline()) {
      try {
        await loadFromLocalCache(userId);
      } finally {
        setLoading(false);
      }
      return;
    }

    const startEpoch = mutationEpochRef.current;

    try {
      const fetchCollection = async (colName: string, maxRows: number) => {
        try {
          const q = query(collection(db, colName), where('user_id', '==', userId), limit(maxRows));
          return await getDocs(q);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      };

      const cutoffDate = getRecentWindowCutoffDate();
      const wantFullReload = metaRef.current.mode === 'full_loaded';

      const [catSnap, vehSnap, manSnap, lanSnap, shiftSnap, goalsSnap, insSnap] = await Promise.all([
        fetchCollection('categorias', 200),
        fetchCollection('vehicles', 100),
        fetchCollection('manutencoes', 300),
        (wantFullReload
          ? fetchAllUserLancamentos(userId).then((res) => ({
              ...res,
              cutoffDate,
              mode: 'full_loaded' as const,
              totalCountOnServer: res.docs.length,
              vehicleHistoryCount: res.docs.filter((d) => {
                const src = d.data().planned_source;
                return (
                  src === 'vehicle_financing' ||
                  src === 'vehicle_insurance' ||
                  src === 'vehicle_rental'
                );
              }).length,
            }))
          : fetchWindowedUserLancamentos(userId, cutoffDate)
        ).catch((err) => {
          handleFirestoreError(err, OperationType.LIST, 'lancamentos');
        }),
        fetchCollection('work_shifts', 500),
        fetchCollection('calculator_goals', 100),
        fetchCollection('insurances', 100).catch((err) => {
          // Graceful fallback if rules aren't deployed yet in an environment
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          if (msg.includes('permission') || msg.includes('insufficient')) {
            return { docs: [] };
          }
          throw err;
        }),
      ]);

      const plannedDocs = lanSnap.docs.filter((d) => {
        const raw = d.data();
        return raw.status === 'planned';
      });
      console.info('[planned-debug][fetch]', {
        userId,
        mode: lanSnap.mode,
        cutoffDate: lanSnap.cutoffDate,
        lancamentosCount: lanSnap.docs.length,
        totalCountOnServer: lanSnap.totalCountOnServer,
        vehicleHistoryCount: lanSnap.vehicleHistoryCount,
        pagesFetched: lanSnap.pagesFetched,
        hitMaxPages: lanSnap.hitMaxPages,
        usedFallback: lanSnap.usedFallback,
        plannedCount: plannedDocs.length,
        samplePlannedIds: plannedDocs.slice(0, 8).map((d) => d.id),
      });

      let catList = catSnap.docs.map((d) => docToCategoria(d.id, d.data()));

      const missingDefaults = DEFAULT_CATEGORIES.filter(
        (def) => !catList.some((c) => c.nome.toLowerCase() === def.nome.toLowerCase() && c.tipo === def.tipo),
      );

      if (missingDefaults.length > 0) {
        if (initUserId !== userId || !initPromise) {
          initUserId = userId;
          initPromise = (async () => {
            try {
              const batch = writeBatch(db);
              const createdNow: Categoria[] = [];
              for (const def of missingDefaults) {
                const docId = `${userId}_default_${def.slug}`;
                const nowIso = new Date().toISOString();
                batch.set(doc(db, 'categorias', docId), {
                  user_id: userId,
                  nome: def.nome,
                  tipo: def.tipo,
                  is_system_default: def.is_system_default,
                  is_deductible: def.is_deductible,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                createdNow.push({
                  id: docId,
                  user_id: userId,
                  nome: def.nome,
                  tipo: def.tipo,
                  is_system_default: def.is_system_default,
                  is_deductible: def.is_deductible,
                  created_at: nowIso,
                });
              }
              await batch.commit();
              return [...catList, ...createdNow];
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, 'categorias');
            } finally {
              if (initUserId === userId) {
                initPromise = null;
              }
            }
          })();
        }
        catList = await initPromise;
      }

      catList.sort((a, b) => a.nome.localeCompare(b.nome));
      const vehList = vehSnap.docs.map((d) => docToVehicle(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
      const manList = manSnap.docs
        .map((d) => docToManutencao(d.id, d.data()))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));

      const catMap = new Map(catList.map((c) => [c.id, c]));
      const vehMap = new Map(vehList.map((v) => [v.id, v]));

      const lanById = new Map<string, Lancamento>();
      for (const [id, extraItem] of loadedExtraDocsRef.current.entries()) {
        lanById.set(id, enrichLancamento(extraItem, catMap, vehMap));
      }
      for (const d of lanSnap.docs) {
        const item = docToLancamento(d.id, d.data());
        lanById.set(item.id, enrichLancamento(item, catMap, vehMap));
      }
      const lanList = sortLancamentosDesc(Array.from(lanById.values()));

      const nextMeta: LancamentosWindowMeta = {
        cutoffDate: lanSnap.cutoffDate,
        mode: lanSnap.mode,
        loadedMonths: Array.from(loadedMonthsRef.current).sort(),
        loadingRange: false,
        hitMaxPages: lanSnap.hitMaxPages,
        totalCountOnServer: lanSnap.totalCountOnServer,
        loadedCount: lanList.length,
        vehicleHistoryCount: lanSnap.vehicleHistoryCount,
        usedFallback: lanSnap.usedFallback,
        rangeError: null,
      };

      const shiftList = shiftSnap.docs
        .map((d) => docToWorkShift(d.id, d.data()))
        .sort((a, b) => {
          if (b.date !== a.date) return b.date.localeCompare(a.date);
          return (b.start_time || '').localeCompare(a.start_time || '');
        });

      const goalsList = goalsSnap.docs
        .map((d) => {
          const goal = docToCalculatorGoal(d.id, d.data());
          if (goal.vehicle_id) goal.vehicles = vehMap.get(goal.vehicle_id);
          return goal;
        })
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

      const insList = insSnap.docs
        .map((d) => docToInsurance(d.id, d.data()))
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

      const base: FinanceBaseData = {
        categorias: catList,
        vehicles: vehList,
        manutencoes: manList,
        lancamentos: lanList,
        workShifts: shiftList,
        calculatorGoals: goalsList,
        insurances: insList,
      };
      if (startEpoch !== mutationEpochRef.current) {
        return;
      }
      serverDataRef.current = base;

      await saveOfflineSnapshot({
        userId,
        savedAt: new Date().toISOString(),
        user: userProfileRef.current,
        ...base,
      });

      if (startEpoch !== mutationEpochRef.current) {
        return;
      }

      await applyMergedFromBase(userId, base);
      metaRef.current = nextMeta;
      setLancamentosMeta(nextMeta);
      hasLoadedRef.current = true;
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        await loadFromLocalCache(userId);
      } else {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        setError(errorObj.message || 'Erro ao carregar dados do banco de dados.');
        setFatalError(errorObj);
      }
    } finally {
      setLoading(false);
    }
  }, [userId, applyMergedFromBase, loadFromLocalCache]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!userId) return;
    return subscribeOfflineStore(() => {
      if (serverDataRef.current) {
        void applyMergedFromBase(userId, serverDataRef.current);
      } else {
        void loadFromLocalCache(userId);
      }
    });
  }, [userId, applyMergedFromBase, loadFromLocalCache]);

  useEffect(() => {
    if (!userId) return;
    return subscribeFinancePatch((patchedUserId, patch) => {
      if (patchedUserId !== userId) return;
      mutationEpochRef.current += 1;
      if (!serverDataRef.current) return;
      if (patch.collection === 'lancamentos') {
        if (patch.op === 'delete') {
          loadedExtraDocsRef.current.delete(patch.id);
        } else if (patch.op === 'deleteMany') {
          patch.ids.forEach((id) => loadedExtraDocsRef.current.delete(id));
        } else if (patch.op === 'upsert' && loadedExtraDocsRef.current.has(patch.item.id)) {
          loadedExtraDocsRef.current.set(patch.item.id, {
            ...loadedExtraDocsRef.current.get(patch.item.id)!,
            ...patch.item,
          });
        } else if (patch.op === 'upsertMany') {
          patch.items.forEach((item) => {
            if (loadedExtraDocsRef.current.has(item.id)) {
              loadedExtraDocsRef.current.set(item.id, {
                ...loadedExtraDocsRef.current.get(item.id)!,
                ...item,
              });
            }
          });
        }
      }
      const nextBase = applyFinancePatch(serverDataRef.current, patch);
      serverDataRef.current = nextBase;
      void applyMergedFromBase(userId, nextBase);
    });
  }, [userId, applyMergedFromBase]);

  const ensureLancamentosForRange = useCallback(
    async (startDate: string, endDate: string) => {
      if (!userId || !isNetworkOnline()) return;
      const missingMonths = getMissingMonthsForRange(startDate, endDate, metaRef.current);
      if (missingMonths.length === 0) return;

      const sortedMissing = [...missingMonths].sort();
      const firstBounds = getMonthDateBounds(sortedMissing[0]);
      const lastBounds = getMonthDateBounds(sortedMissing[sortedMissing.length - 1]);
      const rangeKey = `${firstBounds.startDate}__${lastBounds.endDate}`;
      if (inFlightRangesRef.current.has(rangeKey)) return;

      inFlightRangesRef.current.add(rangeKey);
      setLancamentosMeta((prev) => ({ ...prev, loadingRange: true, rangeError: null }));

      try {
        const res = await fetchUserLancamentosByDateRange(
          userId,
          firstBounds.startDate,
          lastBounds.endDate,
        );
        if (loadedUserRef.current !== userId) return;

        sortedMissing.forEach((m) => loadedMonthsRef.current.add(m));

        const currentBase = serverDataRef.current;
        if (currentBase) {
          const catMap = new Map(currentBase.categorias.map((c) => [c.id, c]));
          const vehMap = new Map(currentBase.vehicles.map((v) => [v.id, v]));
          const lanById = new Map(currentBase.lancamentos.map((l) => [l.id, l]));

          for (const d of res.docs) {
            const parsed = enrichLancamento(docToLancamento(d.id, d.data()), catMap, vehMap);
            loadedExtraDocsRef.current.set(parsed.id, parsed);
            lanById.set(parsed.id, parsed);
          }

          const mergedList = sortLancamentosDesc(Array.from(lanById.values()));
          const nextBase: FinanceBaseData = {
            ...currentBase,
            lancamentos: mergedList,
          };
          serverDataRef.current = nextBase;
          await applyMergedFromBase(userId, nextBase);

          setLancamentosMeta((prev) => {
            const updated: LancamentosWindowMeta = {
              ...prev,
              loadedMonths: Array.from(loadedMonthsRef.current).sort(),
              loadingRange: false,
              hitMaxPages: prev.hitMaxPages || res.hitMaxPages,
              usedFallback: prev.usedFallback || res.usedFallback,
              loadedCount: mergedList.length,
              mode: res.usedFallback ? 'full_fallback' : prev.mode,
              rangeError: null,
            };
            metaRef.current = updated;
            return updated;
          });
        } else {
          setLancamentosMeta((prev) => ({ ...prev, loadingRange: false }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLancamentosMeta((prev) => ({
          ...prev,
          loadingRange: false,
          rangeError: `Não foi possível carregar lançamentos antigos: ${msg}`,
        }));
      } finally {
        inFlightRangesRef.current.delete(rangeKey);
      }
    },
    [userId, applyMergedFromBase],
  );

  const loadAllLancamentos = useCallback(async () => {
    if (!userId || !isNetworkOnline()) return;
    setLancamentosMeta((prev) => ({ ...prev, loadingRange: true, rangeError: null }));
    try {
      const res = await fetchAllUserLancamentos(userId);
      if (loadedUserRef.current !== userId) return;

      const currentBase = serverDataRef.current;
      if (currentBase) {
        const catMap = new Map(currentBase.categorias.map((c) => [c.id, c]));
        const vehMap = new Map(currentBase.vehicles.map((v) => [v.id, v]));
        const fullList = sortLancamentosDesc(
          res.docs.map((d) => enrichLancamento(docToLancamento(d.id, d.data()), catMap, vehMap)),
        );
        loadedExtraDocsRef.current = new Map();
        const nextBase: FinanceBaseData = {
          ...currentBase,
          lancamentos: fullList,
        };
        serverDataRef.current = nextBase;
        await applyMergedFromBase(userId, nextBase);
        await saveOfflineSnapshot({
          userId,
          savedAt: new Date().toISOString(),
          user: userProfileRef.current,
          ...nextBase,
        });

        const updated: LancamentosWindowMeta = {
          ...metaRef.current,
          mode: 'full_loaded',
          loadingRange: false,
          hitMaxPages: res.hitMaxPages,
          usedFallback: res.usedFallback,
          totalCountOnServer: fullList.length,
          loadedCount: fullList.length,
          rangeError: null,
        };
        metaRef.current = updated;
        setLancamentosMeta(updated);
      } else {
        setLancamentosMeta((prev) => ({ ...prev, loadingRange: false }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLancamentosMeta((prev) => ({
        ...prev,
        loadingRange: false,
        rangeError: `Não foi possível carregar o histórico completo: ${msg}`,
      }));
    }
  }, [userId, applyMergedFromBase]);

  useEffect(() => {
    if (!userId) return;
    return subscribeOfflineSyncComplete((syncedUserId) => {
      if (syncedUserId === userId) {
        void fetchData();
      }
    });
  }, [userId, fetchData]);

  if (fatalError) {
    throw fatalError;
  }

  return {
    categorias,
    lancamentos,
    vehicles,
    manutencoes,
    workShifts,
    calculatorGoals,
    insurances,
    lancamentosMeta,
    ensureLancamentosForRange,
    loadAllLancamentos,
    loading,
    error,
    refetch: fetchData,
  };
}
