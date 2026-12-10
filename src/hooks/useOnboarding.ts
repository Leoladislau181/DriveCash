import { useState, useEffect } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { User } from '@/types';

export function useOnboarding(user: User | null) {
  const [hasVehicles, setHasVehicles] = useState<boolean>(true);
  const [hasCategories, setHasCategories] = useState<boolean>(true);
  const [hasTransactions, setHasTransactions] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }

    const checkOnboardingStatus = async () => {
      setIsLoading(true);
      try {
        const checkAny = async (colName: string) => {
          try {
            const snap = await getDocs(query(collection(db, colName), where('user_id', '==', user.id), limit(1)));
            return !snap.empty;
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, colName);
          }
        };

        const [veh, cat, tx] = await Promise.all([
          checkAny('vehicles'),
          checkAny('categorias'),
          checkAny('lancamentos'),
        ]);

        setHasVehicles(veh);
        setHasCategories(cat);
        setHasTransactions(tx);
      } catch (error) {
        console.error('Error checking onboarding status:', error);
      } finally {
        setIsLoading(false);
      }
    };

    void checkOnboardingStatus();
  }, [user]);

  return { hasVehicles, hasCategories, hasTransactions, isLoading };
}
