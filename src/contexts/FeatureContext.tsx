import React, { createContext, useContext, useState, useEffect } from 'react';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { User, UserPreferences } from '@/types';
import { db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { isNetworkOnline, isOfflineNetworkError } from '@/lib/offlineStore';

interface FeatureContextType {
  preferences: UserPreferences;
  toggleFeature: (feature: keyof UserPreferences) => Promise<void>;
  loading: boolean;
}

const defaultPreferences: UserPreferences = {
  modulo_pessoal: true,
  modulo_turnos: false,
  modulo_abastecimento_detalhado: false,
  modulo_multiplas_categorias: true,
  alerta_manutencao: false,
  modulo_importacao: false,
  tema_escuro: false,
};

const FeatureContext = createContext<FeatureContextType | undefined>(undefined);

export function FeatureProvider({ children, user }: { children: React.ReactNode; user: User | null }) {
  const [preferences, setPreferences] = useState<UserPreferences>(defaultPreferences);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user?.id) {
      if (user.preferences) {
        setPreferences({ ...defaultPreferences, ...user.preferences });
      }
      void loadPreferences(user.id);
    } else {
      setPreferences(defaultPreferences);
      setLoading(false);
    }
  }, [user?.id]);

  const loadPreferences = async (userId: string) => {
    if (!isNetworkOnline()) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const snap = await getDoc(doc(db, 'profiles', userId));
      if (snap.exists()) {
        const data = snap.data();
        if (data?.preferences) {
          setPreferences({ ...defaultPreferences, ...(data.preferences as UserPreferences) });
        }
      }
    } catch (err) {
      if (!isOfflineNetworkError(err)) {
        handleFirestoreError(err, OperationType.GET, `profiles/${userId}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const toggleFeature = async (feature: keyof UserPreferences) => {
    if (!user?.id) return;

    const newPreferences = {
      ...preferences,
      [feature]: !preferences[feature],
    };

    setPreferences(newPreferences);

    try {
      await updateDoc(doc(db, 'profiles', user.id), {
        preferences: newPreferences,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setPreferences(preferences);
      handleFirestoreError(err, OperationType.UPDATE, `profiles/${user.id}`);
    }
  };

  return (
    <FeatureContext.Provider value={{ preferences, toggleFeature, loading }}>
      {children}
    </FeatureContext.Provider>
  );
}

export function useFeatures() {
  const context = useContext(FeatureContext);
  if (context === undefined) {
    throw new Error('useFeatures deve ser usado dentro de um FeatureProvider');
  }
  return context;
}
