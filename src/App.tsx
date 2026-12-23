import React, { useState, useEffect, Suspense, useCallback, useRef, useMemo } from 'react';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { docToProfile, ensureUserProfile, redeemEligibleReferrals, sanitizeLancamentoInput } from '@/lib/firestoreHelpers';
import {
  enqueueOfflineItem,
  isNetworkOnline,
  isOfflineNetworkError,
  loadOfflineSnapshot,
  updateOfflineUserInSnapshot,
} from '@/lib/offlineStore';
import { performSafeSignOut, syncOfflineQueue } from '@/lib/offlineSync';
import {
  explainVehiclePlannedGeneration,
  findRentalCategory,
  findVehicleInstallmentCategory,
  generateMissingPlannedVehicleEntries,
  getMissingVehiclePlannedCategoryDrafts,
} from '@/lib/plannedTransactions';
import {
  findInsuranceCategory,
  generateMissingPlannedInsuranceEntries,
} from '@/lib/vehicleInsurance';
import { notifyFinancePatch } from '@/lib/appFeedback';
import { Lancamento, User } from '@/types';
import { isPremium, parseLocalDate } from '@/lib/utils';
import { getLegalPageKindFromPath, LEGAL_NAVIGATE_EVENT, navigateToPath } from '@/lib/legal';
import { Auth } from '@/pages/auth';
import { LegalPage } from '@/pages/legal_page';
import { EmailVerificationScreen } from '@/components/email-verification-screen';
import { Layout } from '@/components/layout';
import { useFinanceData } from '@/hooks/useFinanceData';
import { useMaintenanceAlerts } from '@/hooks/useMaintenanceAlerts';
import { ThemeProvider } from '@/components/theme-provider';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { PremiumModal } from '@/components/premium-modal';
import { WelcomeWizard } from '@/components/welcome-wizard';
import { AppToastHost } from '@/components/AppToastHost';
import { ShieldAlert, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AnnouncementBanner } from '@/components/announcement-banner';
import { useAppSettings } from '@/hooks/useAppSettings';
import { safeSessionStorageGet, safeSessionStorageRemove } from '@/lib/safeStorage';
import { shouldShowWelcomeWizard } from '@/lib/onboarding';
import {
  APP_SETTINGS_DOC_ID,
  BANNER_DISMISS_STORAGE_KEY,
  ModalAnnouncementGateState,
  createInitialModalGateState,
  docToAppSettings,
  evaluateModalAnnouncementGate,
  getBannerVersionKey,
  hasOpenBlockingOverlayInDom,
  shouldShowBannerToUser,
} from '@/lib/appSettings';

const Dashboard = React.lazy(() => import('@/pages/dashboard').then((m) => ({ default: m.Dashboard })));
const Lancamentos = React.lazy(() => import('@/pages/lancamentos').then((m) => ({ default: m.Lancamentos })));
const Relatorios = React.lazy(() => import('@/pages/relatorios').then((m) => ({ default: m.Relatorios })));
const Configuracoes = React.lazy(() => import('@/pages/configuracoes').then((m) => ({ default: m.Configuracoes })));
const VeiculosManutencaoPage = React.lazy(() =>
  import('@/pages/veiculos_manutencao_page').then((m) => ({ default: m.VeiculosManutencaoPage })),
);
const Funcionalidades = React.lazy(() =>
  import('@/pages/funcionalidades').then((m) => ({ default: m.Funcionalidades })),
);
const CategoriasPage = React.lazy(() =>
  import('@/pages/categorias_page').then((m) => ({ default: m.CategoriasPage })),
);
const Premium = React.lazy(() => import('@/pages/premium').then((m) => ({ default: m.Premium })));
const Admin = React.lazy(() => import('@/pages/admin').then((m) => ({ default: m.Admin })));
const Suporte = React.lazy(() => import('@/pages/suporte').then((m) => ({ default: m.Suporte })));
const PlanoIndicacoesPage = React.lazy(() =>
  import('@/pages/plano_indicacoes').then((m) => ({ default: m.PlanoIndicacoesPage })),
);
const PerfilPage = React.lazy(() => import('@/pages/perfil_page').then((m) => ({ default: m.PerfilPage })));
const CalculadoraGanhos = React.lazy(() =>
  import('@/pages/calculadora_ganhos').then((m) => ({ default: m.CalculadoraGanhos })),
);
const TurnosPage = React.lazy(() => import('@/pages/turnos_page').then((m) => ({ default: m.TurnosPage })));

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );
  const [authReady, setAuthReady] = useState(false);
  const [unverifiedUser, setUnverifiedUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  useEffect(() => {
    const syncPath = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', syncPath);
    window.addEventListener(LEGAL_NAVIGATE_EVENT, syncPath);
    return () => {
      window.removeEventListener('popstate', syncPath);
      window.removeEventListener(LEGAL_NAVIGATE_EVENT, syncPath);
    };
  }, []);

  const completeUserLogin = useCallback(async (firebaseUser: FirebaseUser) => {
    const refCode = safeSessionStorageGet('drivecash_referred_by');
    let profile: User;
    if (!isNetworkOnline()) {
      const cached = await loadOfflineSnapshot(firebaseUser.uid);
      if (cached?.user) {
        profile = cached.user;
      } else {
        profile = {
          id: firebaseUser.uid,
          email: firebaseUser.email || '',
          nome: firebaseUser.displayName || undefined,
          foto_url: firebaseUser.photoURL || undefined,
          role: 'user',
          status: 'active',
          premium_status: 'none',
        };
      }
    } else {
      try {
        profile = await ensureUserProfile(firebaseUser, refCode);
        if (refCode) {
          safeSessionStorageRemove('drivecash_referred_by');
        }
      } catch (err) {
        if (!isOfflineNetworkError(err)) throw err;
        const cached = await loadOfflineSnapshot(firebaseUser.uid);
        if (cached?.user) {
          profile = cached.user;
        } else {
          throw err;
        }
      }

      // Check and redeem any newly eligible referral rewards using configured bonus days
      try {
        let bonusDays = 30;
        try {
          const settingsSnap = await getDoc(doc(db, 'app_settings', APP_SETTINGS_DOC_ID));
          if (settingsSnap.exists()) {
            bonusDays = docToAppSettings(settingsSnap.data()).referral_bonus_days;
          }
        } catch {
          // Fallback to default 30 days
        }
        const rewardRes = await redeemEligibleReferrals(profile, bonusDays);
        if (rewardRes.redeemedCount > 0 && rewardRes.updatedPremiumUntil) {
          profile.premium_until = rewardRes.updatedPremiumUntil;
        }
      } catch {
        // Non-blocking on login
      }

      try {
        await updateOfflineUserInSnapshot(profile);
      } catch {
        // Non-blocking local cache update
      }
    }

    setUnverifiedUser(null);
    setUser(profile);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUnverifiedUser(null);
        setUser(null);
        setAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        setUnverifiedUser(firebaseUser);
        setUser(null);
        setAuthReady(true);
        return;
      }

      try {
        await completeUserLogin(firebaseUser);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [completeUserLogin]);

  useEffect(() => {
    if (user?.foto_url) {
      const link = (document.querySelector("link[rel~='icon']") as HTMLLinkElement) || document.createElement('link');
      link.type = 'image/x-icon';
      link.rel = 'icon';
      link.href = user.foto_url;
      document.getElementsByTagName('head')[0].appendChild(link);
    }
  }, [user?.foto_url]);

  const legalKind = getLegalPageKindFromPath(pathname);
  if (legalKind) {
    return (
      <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
        <LegalPage
          kind={legalKind}
          onBack={() => navigateToPath('/')}
          onSwitchKind={(next) => navigateToPath(next === 'privacidade' ? '/privacidade' : '/termos')}
        />
      </ThemeProvider>
    );
  }

  if (fatalError) {
    throw fatalError;
  }

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] dark:bg-gray-950">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-amber-500/20 border-t-amber-500" />
      </div>
    );
  }

  if (unverifiedUser) {
    return (
      <EmailVerificationScreen
        firebaseUser={unverifiedUser}
        onVerified={async (refreshed) => {
          try {
            await completeUserLogin(refreshed);
          } catch (err) {
            setFatalError(err instanceof Error ? err : new Error(String(err)));
          }
        }}
      />
    );
  }

  if (!user) {
    return <Auth />;
  }

  if (user.status === 'blocked') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-950 p-4">
        <div className="w-full max-w-md rounded-3xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-8 text-center shadow-xl space-y-5">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/10 text-red-500">
            <ShieldAlert className="h-8 w-8" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Conta Suspensa</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Sua conta está temporariamente bloqueada pelo administrador. Entre em contato com o suporte para mais detalhes.
          </p>
          <Button variant="outline" className="w-full" onClick={() => void performSafeSignOut(user.id)}>
            <LogOut className="mr-2 h-4 w-4" />
            Sair da conta
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ThemeProvider defaultTheme="light" storageKey="drivecash-theme">
      <FeatureProvider user={user}>
        <MainApp user={user} setUser={setUser} />
      </FeatureProvider>
    </ThemeProvider>
  );
}

function MainApp({ user, setUser }: { user: User; setUser: (u: User) => void }) {
  const [activeTab, setActiveTab] = useState('inicio');
  const {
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
    refetch,
  } = useFinanceData(user.id, user);
  const [isNewLancamentoOpen, setIsNewLancamentoOpen] = useState(false);
  const [forceOpenProfile, setForceOpenProfile] = useState(false);
  const [forceOpenVehicle, setForceOpenVehicle] = useState(false);
  const [forceOpenMaintenanceTab, setForceOpenMaintenanceTab] = useState(false);
  const [forceOpenInsuranceTab, setForceOpenInsuranceTab] = useState(false);
  const [forceOpenCategory, setForceOpenCategory] = useState(false);
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [isWizardOpen, setIsWizardOpen] = useState(false);

  useMaintenanceAlerts({
    userId: user.id,
    manutencoes: loading ? [] : manutencoes,
    vehicles,
    lancamentos,
    workShifts,
  });
  const { settings: appSettings, loading: appSettingsLoading } = useAppSettings(true);
  const [dismissedBanner, setDismissedBanner] = useState<string | null>(() => {
    try {
      return localStorage.getItem(BANNER_DISMISS_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [domHasOpenOverlay, setDomHasOpenOverlay] = useState(false);
  const modalGateRef = useRef<ModalAnnouncementGateState>(createInitialModalGateState('inicio'));
  const [canShowModalBanner, setCanShowModalBanner] = useState(false);

  const userIsPremium = isPremium(user);
  const wizardWillOpen = useMemo(() => {
    if (loading || !user) return false;
    try {
      const wizardDismissed = Boolean(
        localStorage.getItem(`drivecash_wizard_completed_${user.id}`) ||
        localStorage.getItem(`atlas_wizard_completed_${user.id}`),
      );
      return shouldShowWelcomeWizard({
        user,
        vehicles,
        categorias,
        wizardDismissed,
      });
    } catch {
      return false;
    }
  }, [loading, user, vehicles, categorias]);

  const hasBlockingStateOverlay =
    isNewLancamentoOpen ||
    isPremiumModalOpen ||
    isWizardOpen ||
    wizardWillOpen ||
    forceOpenProfile ||
    forceOpenVehicle ||
    forceOpenMaintenanceTab ||
    forceOpenInsuranceTab ||
    forceOpenCategory;
  const hasBlockingAppOverlay = hasBlockingStateOverlay || domHasOpenOverlay;

  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    const syncOverlayState = () => {
      const open = hasOpenBlockingOverlayInDom(document);
      setDomHasOpenOverlay((prev) => (prev === open ? prev : open));
    };
    syncOverlayState();
    const observer = new MutationObserver(syncOverlayState);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-app-modal', 'role', 'aria-modal'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const blockingNow = hasBlockingStateOverlay || hasOpenBlockingOverlayInDom();
    const { nextState, shouldShowModal } = evaluateModalAnnouncementGate({
      state: modalGateRef.current,
      settingsLoading: appSettingsLoading || loading,
      settings: appSettings,
      userIsPremium,
      dismissedVersion: dismissedBanner,
      activeTab,
      hasBlockingOverlay: blockingNow,
    });
    modalGateRef.current = nextState;
    setCanShowModalBanner(shouldShowModal);
  }, [
    appSettingsLoading,
    loading,
    appSettings,
    userIsPremium,
    dismissedBanner,
    activeTab,
    hasBlockingStateOverlay,
    domHasOpenOverlay,
  ]);

  const handleDismissBanner = () => {
    const version = getBannerVersionKey(appSettings);
    setDismissedBanner(version);
    setCanShowModalBanner(false);
    modalGateRef.current = {
      ...modalGateRef.current,
      allowedVersion: null,
    };
    try {
      localStorage.setItem(BANNER_DISMISS_STORAGE_KEY, version);
    } catch {
      // Ignore storage unavailability
    }
  };

  const refetchAll = useCallback(async () => {
    if (isNetworkOnline()) {
      try {
        const profileSnap = await getDoc(doc(db, 'profiles', user.id));
        if (profileSnap.exists()) {
          const refreshed = docToProfile(profileSnap.id, profileSnap.data());
          setUser(refreshed);
          void updateOfflineUserInSnapshot(refreshed);
        }
      } catch (err) {
        if (!isOfflineNetworkError(err)) {
          handleFirestoreError(err, OperationType.GET, `profiles/${user.id}`);
        }
      }
    }
    await refetch();
  }, [user.id, setUser, refetch]);

  useEffect(() => {
    if (!user.id) return;
    if (isNetworkOnline()) {
      void syncOfflineQueue(user.id, { includeFailed: true });
    }
    const handleOnline = () => {
      void syncOfflineQueue(user.id, { includeFailed: true }).then(() => {
        void refetchAll();
      });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user.id, refetchAll]);

  const plannedGenKeyRef = useRef<string>('');
  const plannedGenAttemptsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (loading || !user.id || vehicles.length === 0) return;
    const nowLocal = new Date();
    const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
    const vehiclesSig = vehicles
      .map(
        (v) =>
          `${v.id}:${v.status}:${v.ownership_type || v.type}:${v.contract_value || 0}:${v.rental_billing_period || ''}:${v.rental_due_day || ''}:${v.contract_start_date || ''}:${v.contract_end_date || ''}:${v.installment_value || 0}:${v.installments_total || 0}:${v.installments_paid || 0}:${v.payment_due_day || ''}`,
      )
      .sort()
      .join('|');
    const insurancesSig = insurances
      .map(
        (ins) =>
          `${ins.id}:${ins.status}:${ins.vehicle_id}:${ins.billing_type}:${ins.monthly_amount || 0}:${ins.annual_total || 0}:${ins.installments_count || 0}:${ins.due_day}:${ins.start_date}:${ins.end_date || ''}`,
      )
      .sort()
      .join('|');
    const catsSig = `${findRentalCategory(categorias)?.id || ''}:${findVehicleInstallmentCategory(categorias)?.id || ''}:${findInsuranceCategory(categorias)?.id || ''}`;
    const runKey = `${user.id}__${todayStr}__${catsSig}__${vehiclesSig}__${insurancesSig}`;
    if (plannedGenKeyRef.current === runKey) return;
    const attempts = plannedGenAttemptsRef.current.get(runKey) || 0;
    if (attempts >= 2) return;

    const nowIso = nowLocal.toISOString();
    const missingCategoryDrafts = getMissingVehiclePlannedCategoryDrafts({
      userId: user.id,
      vehicles,
      categorias,
      nowIso,
    });
    const catsForGen =
      missingCategoryDrafts.length > 0
        ? [...categorias, ...missingCategoryDrafts.map((c) => c.displayCategoria)]
        : categorias;

    const vehicleDrafts = generateMissingPlannedVehicleEntries({
      userId: user.id,
      vehicles,
      categorias: catsForGen,
      existingLancamentos: lancamentos,
      todayStr,
      monthsAhead: 3,
    });
    const insuranceDrafts = generateMissingPlannedInsuranceEntries({
      userId: user.id,
      insurances,
      vehicles,
      categorias: catsForGen,
      existingLancamentos: lancamentos,
      todayStr,
      monthsAhead: 3,
    });
    const drafts = [...vehicleDrafts, ...insuranceDrafts];
    const vehicleDiagnostics = vehicles.map((v) =>
      explainVehiclePlannedGeneration({
        userId: user.id,
        vehicle: v,
        categorias: catsForGen,
        existingLancamentos: lancamentos,
        todayStr,
        monthsAhead: 3,
      }),
    );

    console.info('[planned-debug][app] run', {
      online: isNetworkOnline(),
      userId: user.id,
      todayStr,
      attempt: attempts + 1,
      vehiclesCount: vehicles.length,
      categoriasCount: categorias.length,
      lancamentosCount: lancamentos.length,
      missingCategoryDocIds: missingCategoryDrafts.map((c) => c.docId),
      vehicleDraftsCount: vehicleDrafts.length,
      vehicleDraftDates: vehicleDrafts.map((d) => ({ docId: d.docId, data: d.payload.data, valor: d.payload.valor })),
      insuranceDraftsCount: insuranceDrafts.length,
      vehicleDiagnostics,
    });

    if (drafts.length === 0) {
      plannedGenKeyRef.current = runKey;
      console.info('[planned-debug][app] result: no_drafts_needed', { userId: user.id, todayStr });
      return;
    }

    const usedCatIds = new Set(drafts.map((d) => d.payload.categoria_id));
    const categoriesToEnsure = missingCategoryDrafts.filter((c) => usedCatIds.has(c.docId));
    const sanitizedDrafts = drafts.map(({ docId, payload }) => ({
      docId,
      payload: sanitizeLancamentoInput(payload),
    }));

    plannedGenAttemptsRef.current.set(runKey, attempts + 1);
    let cancelled = false;

    const dispatchCreatedPatches = () => {
      categoriesToEnsure.forEach((cat) => {
        notifyFinancePatch(user.id, {
          collection: 'categorias',
          op: 'upsert',
          item: cat.displayCategoria,
        });
      });
      notifyFinancePatch(user.id, {
        collection: 'lancamentos',
        op: 'upsertMany',
        items: sanitizedDrafts.map(({ docId, payload }) => ({
          id: docId,
          ...payload,
          created_at: nowIso,
        } as Lancamento)),
      });
    };

    const enqueueDraftsOffline = async () => {
      await enqueueOfflineItem({
        userId: user.id,
        kind: 'create_lancamento',
        docIds: sanitizedDrafts.map((d) => d.docId),
        payloads: sanitizedDrafts.map((d) => d.payload),
        ensureCategory: categoriesToEnsure[0],
      });
    };

    const persistDrafts = async () => {
      try {
        if (!isNetworkOnline()) {
          await enqueueDraftsOffline();
          console.info('[planned-debug][app] result: enqueued_offline', {
            docIds: sanitizedDrafts.map((d) => d.docId),
            ensuredCategoryIds: categoriesToEnsure.map((c) => c.docId),
          });
        } else {
          const nowTs = serverTimestamp();
          const batch = writeBatch(db);
          categoriesToEnsure.forEach((cat) => {
            batch.set(doc(db, 'categorias', cat.docId), {
              ...cat.payload,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
          });
          sanitizedDrafts.forEach(({ docId, payload }) => {
            batch.set(doc(db, 'lancamentos', docId), {
              ...payload,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
          });
          await batch.commit();
          console.info('[planned-debug][app] result: committed_online', {
            docIds: sanitizedDrafts.map((d) => d.docId),
            ensuredCategoryIds: categoriesToEnsure.map((c) => c.docId),
          });
          const firstDocId = sanitizedDrafts[0]?.docId;
          if (firstDocId) {
            try {
              const verifySnap = await getDoc(doc(db, 'lancamentos', firstDocId));
              const verifyData = verifySnap.exists() ? verifySnap.data() : null;
              console.info('[planned-debug][app] verify', {
                docId: firstDocId,
                exists: verifySnap.exists(),
                fromCache: verifySnap.metadata?.fromCache ?? null,
                hasPendingWrites: verifySnap.metadata?.hasPendingWrites ?? null,
                status: verifyData?.status ?? null,
                data: verifyData?.data ?? null,
                valor: verifyData?.valor ?? null,
                vehicle_id: verifyData?.vehicle_id ?? null,
                categoria_id: verifyData?.categoria_id ?? null,
              });
            } catch (verifyErr) {
              console.warn('[planned-debug][app] verify error', {
                docId: firstDocId,
                error: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
                code: (verifyErr as { code?: unknown } | null)?.code ?? null,
              });
            }
          }
        }
        plannedGenKeyRef.current = runKey;
        dispatchCreatedPatches();
        if (!cancelled) {
          void refetch();
        }
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          await enqueueDraftsOffline();
          plannedGenKeyRef.current = runKey;
          console.warn('[planned-debug][app] result: offline_fallback_after_error', {
            docIds: sanitizedDrafts.map((d) => d.docId),
            error: err instanceof Error ? err.message : String(err),
          });
          if (!cancelled) {
            dispatchCreatedPatches();
            void refetch();
          }
        } else {
          console.error('[App] Falha ao gerar lançamentos previstos automaticamente:', err);
          console.error('[planned-debug][app] result: error', {
            error: err instanceof Error ? err.message : String(err),
            code: (err as { code?: unknown } | null)?.code ?? null,
          });
        }
      }
    };
    void persistDrafts();
    return () => {
      cancelled = true;
    };
  }, [loading, user.id, vehicles, insurances, categorias, lancamentos, refetch]);

  useEffect(() => {
    if (!loading && user) {
      const wizardDismissed = Boolean(
        localStorage.getItem(`drivecash_wizard_completed_${user.id}`) ||
        localStorage.getItem(`atlas_wizard_completed_${user.id}`),
      );

      const shouldOpen = shouldShowWelcomeWizard({
        user,
        vehicles,
        categorias,
        wizardDismissed,
      });

      if (shouldOpen) {
        setIsWizardOpen(true);
      } else if (isWizardOpen) {
        setIsWizardOpen(false);
      }
    }
  }, [loading, user?.nome, user?.telefone, vehicles, categorias, user?.id, isWizardOpen]);

  const handleWizardComplete = () => {
    localStorage.setItem(`drivecash_wizard_completed_${user.id}`, 'true');
    setIsWizardOpen(false);
    setActiveTab('inicio');
    void refetchAll();
  };

  const handleUserUpdate = (updatedUser: Partial<User>) => {
    setUser({ ...user, ...updatedUser });
  };

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col bg-[#F9FAFB] dark:bg-gray-950">
        <div className="h-16 w-full bg-white dark:bg-gray-900 border-b border-gray-100 dark:border-gray-800 animate-pulse" />
        <div className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-32 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 animate-pulse"
              />
            ))}
          </div>
          <div className="h-96 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 animate-pulse" />
        </div>
      </div>
    );
  }

  const handleNewLancamento = () => {
    if (!isPremium(user)) {
      const currentMonth = new Date().getMonth();
      const currentYear = new Date().getFullYear();
      const transactionsThisMonth = lancamentos.filter((l) => {
        const d = parseLocalDate(l.data);
        return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
      });

      if (transactionsThisMonth.length >= 50) {
        setPremiumFeatureName('Lançamentos Ilimitados');
        setIsPremiumModalOpen(true);
        return;
      }
    }
    setActiveTab('lancamentos');
    setIsNewLancamentoOpen(true);
  };

  const handleProfileClick = () => {
    setActiveTab('configuracoes');
    setForceOpenProfile(true);
  };

  const handleNavigateToNewVehicle = () => {
    setActiveTab('veiculos');
    setForceOpenVehicle(true);
  };

  const handleNavigateToManutencao = () => {
    setActiveTab('veiculos');
    setForceOpenMaintenanceTab(true);
  };

  const handleNavigateToSeguros = () => {
    setActiveTab('veiculos');
    setForceOpenInsuranceTab(true);
  };

  const handleNavigateToNewCategory = () => {
    setActiveTab('categorias');
    setForceOpenCategory(true);
  };

  return (
    <Layout
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      onNewLancamento={handleNewLancamento}
      onProfileClick={handleProfileClick}
      user={user}
    >
      {!appSettings.banner_as_modal &&
        shouldShowBannerToUser(appSettings, userIsPremium, dismissedBanner) && (
          <AnnouncementBanner
            title={appSettings.banner_title}
            message={appSettings.banner_message}
            imageUrl={appSettings.banner_image_url}
            linkUrl={appSettings.banner_link_url}
            asModal={false}
            tone={appSettings.banner_tone}
            onDismiss={handleDismissBanner}
            className="mb-4"
          />
        )}
      {appSettings.banner_as_modal &&
        canShowModalBanner &&
        activeTab === 'inicio' &&
        !hasBlockingAppOverlay &&
        shouldShowBannerToUser(appSettings, userIsPremium, dismissedBanner) && (
          <AnnouncementBanner
            title={appSettings.banner_title}
            message={appSettings.banner_message}
            imageUrl={appSettings.banner_image_url}
            linkUrl={appSettings.banner_link_url}
            asModal
            tone={appSettings.banner_tone}
            onDismiss={handleDismissBanner}
          />
        )}
      <Suspense
        fallback={
          <div className="flex h-[50vh] items-center justify-center">
            <div className="flex flex-col items-center gap-4">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-[#F59E0B] dark:border-gray-800 dark:border-t-[#F59E0B]" />
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Carregando interface...</p>
            </div>
          </div>
        }
      >
        {activeTab === 'inicio' && (
          <Dashboard
            lancamentos={lancamentos}
            categorias={categorias}
            vehicles={vehicles}
            manutencoes={manutencoes}
            workShifts={workShifts}
            calculatorGoals={calculatorGoals}
            insurances={insurances}
            lancamentosMeta={lancamentosMeta}
            refetch={refetchAll}
            user={user}
            onNavigate={setActiveTab}
            onNavigateToNewVehicle={handleNavigateToNewVehicle}
            onNavigateToNewCategory={handleNavigateToNewCategory}
            onNavigateToManutencao={handleNavigateToManutencao}
            onNavigateToSeguros={handleNavigateToSeguros}
            referredBonusDays={appSettings.referred_bonus_days}
          />
        )}
        {activeTab === 'lancamentos' && (
          <Lancamentos
            categorias={categorias}
            lancamentos={lancamentos}
            vehicles={vehicles}
            workShifts={workShifts}
            lancamentosMeta={lancamentosMeta}
            onEnsureDateRange={ensureLancamentosForRange}
            onLoadAllHistory={loadAllLancamentos}
            refetch={refetchAll}
            user={user}
            forceOpenForm={isNewLancamentoOpen}
            onFormClose={() => setIsNewLancamentoOpen(false)}
            onBack={() => setActiveTab('inicio')}
          />
        )}
        {activeTab === 'relatorios' && (
          <Relatorios
            lancamentos={lancamentos}
            vehicles={vehicles}
            categorias={categorias}
            workShifts={workShifts}
            lancamentosMeta={lancamentosMeta}
            onEnsureDateRange={ensureLancamentosForRange}
            onLoadAllHistory={loadAllLancamentos}
            user={user}
            refetch={refetchAll}
            onBack={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
          />
        )}
        {activeTab === 'veiculos' && (
          <VeiculosManutencaoPage
            user={user}
            vehicles={vehicles}
            categorias={categorias}
            lancamentos={lancamentos}
            manutencoes={manutencoes}
            workShifts={workShifts}
            insurances={insurances}
            refetch={refetchAll}
            onBack={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
            forceOpenAdd={forceOpenVehicle}
            onForceOpenReset={() => setForceOpenVehicle(false)}
            forceOpenManutencao={forceOpenMaintenanceTab}
            onForceOpenManutencaoReset={() => setForceOpenMaintenanceTab(false)}
            forceOpenSeguros={forceOpenInsuranceTab}
            onForceOpenSegurosReset={() => setForceOpenInsuranceTab(false)}
          />
        )}
        {activeTab === 'funcionalidades' && (
          <Funcionalidades
            user={user}
            onBackToConfig={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
            onNavigateToPremium={() => setActiveTab('premium')}
          />
        )}
        {activeTab === 'categorias' && (
          <CategoriasPage
            categorias={categorias}
            user={user}
            refetch={refetchAll}
            onBackToConfig={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
            onNavigateToPremium={() => setActiveTab('premium')}
            forceOpenAdd={forceOpenCategory}
            onForceOpenReset={() => setForceOpenCategory(false)}
          />
        )}
        {activeTab === 'premium' && <Premium user={user} refetch={refetchAll} />}
        {activeTab === 'admin' && <Admin user={user} onBack={() => setActiveTab('configuracoes')} />}
        {activeTab === 'suporte' && (
          <Suporte
            user={user}
            onBack={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
          />
        )}
        {activeTab === 'plano_indicacoes' && (
          <PlanoIndicacoesPage
            user={user}
            onBack={() => setActiveTab('configuracoes')}
            onNavigateToPremium={() => setActiveTab('premium')}
          />
        )}
        {activeTab === 'perfil' && (
          <PerfilPage
            user={user}
            refetch={refetchAll}
            onBackToConfig={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
          />
        )}
        {activeTab === 'calculadora' && (
          <CalculadoraGanhos
            user={user}
            vehicles={vehicles}
            lancamentos={lancamentos}
            insurances={insurances}
            onBack={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
            onGoalsChange={refetchAll}
          />
        )}
        {activeTab === 'turnos' && (
          <TurnosPage
            user={user}
            workShifts={workShifts}
            vehicles={vehicles}
            lancamentos={lancamentos}
            calculatorGoals={calculatorGoals}
            refetch={refetchAll}
            onBack={() => setActiveTab('configuracoes')}
            onBackToHome={() => setActiveTab('inicio')}
          />
        )}
        {activeTab === 'configuracoes' && (
          <Configuracoes
            categorias={categorias}
            workShifts={workShifts}
            vehicles={vehicles}
            lancamentos={lancamentos}
            user={user}
            refetch={refetchAll}
            onNavigateToRelatorios={() => setActiveTab('relatorios')}
            onNavigateToPremium={() => setActiveTab('premium')}
            onNavigateToVeiculos={() => setActiveTab('veiculos')}
            onNavigateToManutencao={handleNavigateToManutencao}
            onNavigateToFuncionalidades={() => setActiveTab('funcionalidades')}
            onNavigateToCategorias={() => setActiveTab('categorias')}
            onNavigateToSuporte={() => setActiveTab('suporte')}
            onNavigateToPlanoIndicacoes={() => setActiveTab('plano_indicacoes')}
            onNavigateToPerfil={() => setActiveTab('perfil')}
            onNavigateToCalculadora={() => setActiveTab('calculadora')}
            onNavigateToTurnos={() => setActiveTab('turnos')}
            onNavigateToAdmin={() => setActiveTab('admin')}
            forceOpenProfile={forceOpenProfile}
            onProfileOpened={() => setForceOpenProfile(false)}
          />
        )}
      </Suspense>

      <PremiumModal
        isOpen={isPremiumModalOpen}
        onClose={() => setIsPremiumModalOpen(false)}
        featureName={premiumFeatureName}
        user={user}
      />

      <WelcomeWizard
        user={user}
        vehicles={vehicles}
        categorias={categorias}
        refetch={refetchAll}
        onUserUpdate={handleUserUpdate}
        isOpen={isWizardOpen}
        onComplete={handleWizardComplete}
      />

      <AppToastHost />
    </Layout>
  );
}
