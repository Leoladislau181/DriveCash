import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { LegalSettings } from '@/types';
import {
  DEFAULT_LEGAL_SETTINGS,
  docToLegalSettings,
  LEGAL_SETTINGS_DOC_ID,
  loadLegalSettingsFromCache,
  saveLegalSettingsToCache,
} from '@/lib/legal';
import { isNetworkOnline } from '@/lib/offlineStore';

export function useLegalSettings(enabled: boolean = true): {
  legalSettings: LegalSettings;
  loading: boolean;
} {
  const [legalSettings, setLegalSettings] = useState<LegalSettings>(
    () => loadLegalSettingsFromCache() || DEFAULT_LEGAL_SETTINGS,
  );
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    if (!isNetworkOnline()) {
      setLegalSettings(loadLegalSettingsFromCache() || DEFAULT_LEGAL_SETTINGS);
      setLoading(false);
      return;
    }

    const ref = doc(db, 'app_settings', LEGAL_SETTINGS_DOC_ID);
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const parsed = docToLegalSettings(snap.data());
          saveLegalSettingsToCache(parsed);
          setLegalSettings(parsed);
        } else {
          setLegalSettings(loadLegalSettingsFromCache() || DEFAULT_LEGAL_SETTINGS);
        }
        setLoading(false);
      },
      () => {
        setLegalSettings(loadLegalSettingsFromCache() || DEFAULT_LEGAL_SETTINGS);
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, [enabled]);

  return { legalSettings, loading };
}
