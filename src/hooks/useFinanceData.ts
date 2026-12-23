import { useState, useEffect, useCallback, useRef } from 'react';
import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  startAfter,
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

const LANCAMENTOS_PAGE_SIZE = 1000;
const LANCAMENTOS_MAX_PAGES = 10;

export interface FetchAllLancamentosResult {
  docs: Array<{ id: string; data: () => Record<string, unknown> }>;
  pagesFetched: number;
  hitMaxPages: boolean;
  usedFallback: boolean;
}

function isMissingIndexError(err: unknown): boolean {
  const code =
    typeof (err as { code?: unknown } | null)?.code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return code === 'failed-precondition' || msg.includes('requires an index');
}

export async function fetchAllUserLancamentos(
  userId: string,
  fetchPage?: (
    cursor: QueryDocumentSnapshot | null,
    pageSize: number,
  ) => Promise<{ docs: Array<{ id: string; data: () => Record<string, unknown> }> }>,
  fetchFallback?: (
    maxRows: number,
  ) => Promise<{ docs: Array<{ id: string; data: () => Record<string, unknown> }> }>,
): Promise<FetchAllLancamentosResult> {
  const runPage =
    fetchPage ??
    (async (cursor: QueryDocumentSnapshot | null, pageSize: number) => {
      const constraints: QueryConstraint[] = [
        where('user_id', '==', userId),
        orderBy(documentId()),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ];
      return getDocs(query(collection(db, 'lancamentos'), ...constraints));
    });

  const runFallback =
    fetchFallback ??
    (async (maxRows: number) =>
      getDocs(query(collection(db, 'lancamentos'), where('user_id', '==', userId), limit(maxRows))));

  const byId = new Map<string, { id: string; data: () => Record<string, unknown> }>();
  let cursor: QueryDocumentSnapshot | null = null;
  let pagesFetched = 0;
  let hitMaxPages = false;

  while (pagesFetched < LANCAMENTOS_MAX_PAGES) {
    let snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> };
    try {
      snap = await runPage(cursor, LANCAMENTOS_PAGE_SIZE);
    } catch (err) {
      if (pagesFetched === 0 && isMissingIndexError(err)) {
        const fallbackSnap = await runFallback(LANCAMENTOS_PAGE_SIZE);
        for (const d of fallbackSnap.docs) {
          byId.set(d.id, d);
        }
        return {
          docs: Array.from(byId.values()),
          pagesFetched: 1,
          hitMaxPages: fallbackSnap.docs.length >= LANCAMENTOS_PAGE_SIZE,
          usedFallback: true,
        };
      }
      throw err;
    }

    pagesFetched += 1;
    for (const d of snap.docs) {
      byId.set(d.id, d);
    }

    if (snap.docs.length < LANCAMENTOS_PAGE_SIZE) {
      break;
    }

    if (pagesFetched >= LANCAMENTOS_MAX_PAGES) {
      hitMaxPages = true;
      break;
    }

    cursor = snap.docs[snap.docs.length - 1] as QueryDocumentSnapshot;
  }

  return {
    docs: Array.from(byId.values()),
    pagesFetched,
    hitMaxPages,
    usedFallback: false,
  };
}

export function useFinanceData(overrideUserId?: string, userProfile?: User) {
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [manutencoes, setManutencoes] = useState<Manutencao[]>([]);
  const [workShifts, setWorkShifts] = useState<WorkShift[]>([]);
  const [calculatorGoals, setCalculatorGoals] = useState<CalculatorGoal[]>([]);
  const [insurances, setInsurances] = useState<VehicleInsurance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const hasLoadedRef = useRef(false);
  const loadedUserRef = useRef<string | undefined>(undefined);

  const serverDataRef = useRef<FinanceBaseData | null>(null);
  const mutationEpochRef = useRef(0);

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

      const [catSnap, vehSnap, manSnap, lanSnap, shiftSnap, goalsSnap, insSnap] = await Promise.all([
        fetchCollection('categorias', 200),
        fetchCollection('vehicles', 100),
        fetchCollection('manutencoes', 300),
        fetchAllUserLancamentos(userId).catch((err) => {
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
        lancamentosCount: lanSnap.docs.length,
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

      const lanList = lanSnap.docs
        .map((d) => {
          const item = docToLancamento(d.id, d.data());
          if (item.categoria_id) item.categorias = catMap.get(item.categoria_id);
          if (item.vehicle_id) item.vehicles = vehMap.get(item.vehicle_id);
          return item;
        })
        .sort((a, b) => {
          if (b.data !== a.data) return b.data.localeCompare(a.data);
          return b.created_at.localeCompare(a.created_at);
        });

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
      const nextBase = applyFinancePatch(serverDataRef.current, patch);
      serverDataRef.current = nextBase;
      void applyMergedFromBase(userId, nextBase);
    });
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
    loading,
    error,
    refetch: fetchData,
  };
}
