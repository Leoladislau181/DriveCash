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
  docToLancamento,
  docToManutencao,
  docToVehicle,
  docToWorkShift,
  syncReferralLancamentosCount,
} from '@/lib/firestoreHelpers';
import { CalculatorGoal, Categoria, Lancamento, Vehicle, Manutencao, WorkShift } from '@/types';
import { ELECTRIC_CATEGORY_NAME } from '@/lib/vehicleEnergy';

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
];

export function useFinanceData(overrideUserId?: string) {
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [manutencoes, setManutencoes] = useState<Manutencao[]>([]);
  const [workShifts, setWorkShifts] = useState<WorkShift[]>([]);
  const [calculatorGoals, setCalculatorGoals] = useState<CalculatorGoal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const hasLoadedRef = useRef(false);
  const loadedUserRef = useRef<string | undefined>(undefined);

  const userId = overrideUserId || auth.currentUser?.uid;

  const fetchData = useCallback(async () => {
    if (!userId) {
      hasLoadedRef.current = false;
      loadedUserRef.current = undefined;
      setLoading(false);
      return;
    }

    if (loadedUserRef.current !== userId) {
      hasLoadedRef.current = false;
      loadedUserRef.current = userId;
    }

    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);

    try {
      const fetchCollection = async (colName: string, maxRows: number) => {
        try {
          const q = query(collection(db, colName), where('user_id', '==', userId), limit(maxRows));
          return await getDocs(q);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      };

      const [catSnap, vehSnap, manSnap, lanSnap, shiftSnap, goalsSnap] = await Promise.all([
        fetchCollection('categorias', 200),
        fetchCollection('vehicles', 100),
        fetchCollection('manutencoes', 300),
        fetchCollection('lancamentos', 1000),
        fetchCollection('work_shifts', 500),
        fetchCollection('calculator_goals', 100),
      ]);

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
      setCategorias(catList);

      const vehList = vehSnap.docs.map((d) => docToVehicle(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
      setVehicles(vehList);

      const manList = manSnap.docs
        .map((d) => docToManutencao(d.id, d.data()))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      setManutencoes(manList);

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
      setLancamentos(lanList);

      const shiftList = shiftSnap.docs
        .map((d) => docToWorkShift(d.id, d.data()))
        .sort((a, b) => {
          if (b.date !== a.date) return b.date.localeCompare(a.date);
          return (b.start_time || '').localeCompare(a.start_time || '');
        });
      setWorkShifts(shiftList);

      const goalsList = goalsSnap.docs
        .map((d) => {
          const goal = docToCalculatorGoal(d.id, d.data());
          if (goal.vehicle_id) goal.vehicles = vehMap.get(goal.vehicle_id);
          return goal;
        })
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
      setCalculatorGoals(goalsList);

      if (lanList.length > 0) {
        void syncReferralLancamentosCount(userId, lanList.length);
      }
      hasLoadedRef.current = true;
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      setError(errorObj.message || 'Erro ao carregar dados do banco de dados.');
      setFatalError(errorObj);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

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
    loading,
    error,
    refetch: fetchData,
  };
}
