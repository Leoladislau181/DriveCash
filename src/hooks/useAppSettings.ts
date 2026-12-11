import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { AppSettings } from '@/types';
import {
  APP_SETTINGS_DOC_ID,
  DEFAULT_APP_SETTINGS,
  docToAppSettings,
} from '@/lib/appSettings';

export function useAppSettings(enabled: boolean = true): {
  settings: AppSettings;
  loading: boolean;
} {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    const ref = doc(db, 'app_settings', APP_SETTINGS_DOC_ID);
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          setSettings(docToAppSettings(snap.data()));
        } else {
          setSettings({ ...DEFAULT_APP_SETTINGS });
        }
        setLoading(false);
      },
      () => {
        setSettings({ ...DEFAULT_APP_SETTINGS });
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, [enabled]);

  return { settings, loading };
}
