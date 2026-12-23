import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { PremiumModal } from '@/components/premium-modal';
import { formatCurrency, formatCurrencyInput, parseCurrency, isPremium, parseLocalDate } from '@/lib/utils';
import { allocateRevenuesToShifts, getVehicleCurrentOdometer } from '@/lib/workShifts';
import {
  DEFAULT_EV_EFFICIENCY_KM_PER_KWH,
  DEFAULT_EV_ENERGY_RATE,
  isElectricFuel,
  isElectricVehicle,
} from '@/lib/vehicleEnergy';
import { formatFuelTypeLabel } from '@/lib/reportExport';
import { calculateVehicleConsumption } from '@/lib/vehicleConsumption';
import {
  RENTAL_BILLING_PERIOD_OPTIONS,
  VEHICLE_OWNERSHIP_OPTIONS,
  calculateFinancingSummary,
  getContractValueLabel,
  getRentalBillingPeriodLabel,
  getVehicleOwnershipLabel,
  ownershipTypeToLegacyType,
  resolveVehicleOwnershipType,
  validateVehicleOwnershipFields,
  isVehicleEligibleForInsurance,
} from '@/lib/vehicleOwnership';
import { calculateCompoundDepreciationProjection } from '@/lib/vehicleCostBreakdown';
import { DEFAULT_MONTHLY_DEPRECIATION_PERCENT } from '@/lib/calculatorGoal';
import { Categoria, Lancamento, Vehicle, Manutencao, User, WorkShift, FuelType, RentalBillingPeriod, VehicleOwnershipType, VehicleInsurance } from '@/types';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, stripUndefined } from '@/lib/firebase';
import { docToCategoria, sanitizeLancamentoInput, truncateString } from '@/lib/firestoreHelpers';
import {
  buildVehiclePlannedSyncPlan,
  explainVehiclePlannedGeneration,
  findRentalCategory,
  findVehicleInstallmentCategory,
  getFuturePlannedLancamentosForVehicle,
  isPlannedLancamento,
  VEHICLE_INSTALLMENT_CATEGORY_NAME,
  VEHICLE_RENTAL_CATEGORY_NAME,
} from '@/lib/plannedTransactions';
import { getActiveInsuranceForVehicle } from '@/lib/vehicleInsurance';
import { Edit2, Trash2, Car, Bike, Truck, RefreshCw, Plus, ChevronDown, ChevronUp, Wrench, Lock, X, ArrowLeft, Zap, Shield } from 'lucide-react';
import { format } from 'date-fns';
import { OnboardingGuide } from '@/components/onboarding-guide';
import { useFeatures } from '@/contexts/FeatureContext';

import { PremiumLockedOverlay } from '@/components/PremiumLockedOverlay';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';
import {
  enqueueOfflineItem,
  isNetworkOnline,
  isOfflineNetworkError,
} from '@/lib/offlineStore';

interface VeiculosProps {
  vehicles: Vehicle[];
  categorias?: Categoria[];
  lancamentos: Lancamento[];
  manutencoes: Manutencao[];
  workShifts: WorkShift[];
  insurances?: VehicleInsurance[];
  onOpenInsuranceForVehicle?: (vehicleId: string) => void;
  refetch: () => void;
  user: User;
  onBackToConfig?: () => void;
  onBackToHome?: () => void;
  isEmbedded?: boolean;
  forceOpenAdd?: boolean;
  onForceOpenReset?: () => void;
}

export function Veiculos({ vehicles, categorias = [], lancamentos, manutencoes, workShifts, insurances = [], onOpenInsuranceForVehicle, refetch, user, onBackToConfig, onBackToHome, isEmbedded = false, forceOpenAdd = false, onForceOpenReset }: VeiculosProps) {
  const { preferences } = useFeatures();
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [vehicleCategory, setVehicleCategory] = useState<'car' | 'motorcycle' | 'truck' | 'other'>('car');
  const [ownershipType, setOwnershipType] = useState<VehicleOwnershipType>('paid_off');
  const [status, setStatus] = useState<'active' | 'sold' | 'deactivated'>('active');
  const [initialOdometer, setInitialOdometer] = useState('');
  const [fuelType, setFuelType] = useState<FuelType>('gasolina');
  const [homeEnergyRateStr, setHomeEnergyRateStr] = useState('');

  // Paid-off specific (optional)
  const [estimatedValueStr, setEstimatedValueStr] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');

  // Local editable depreciation % per paid-off vehicle (display-only estimate, never a transaction)
  const [depreciationPercents, setDepreciationPercents] = useState<Record<string, string>>({});

  const getVehicleDepreciationStorageKey = (vehicleId: string) =>
    `drivecash:vehicle-depreciation:${user.id}:${vehicleId}`;

  const getVehicleDepreciationInput = (vehicleId: string): string => {
    if (depreciationPercents[vehicleId] !== undefined) {
      return depreciationPercents[vehicleId];
    }
    try {
      const saved = localStorage.getItem(getVehicleDepreciationStorageKey(vehicleId));
      if (saved !== null && saved.trim() !== '') return saved;
    } catch {
      // Ignore storage access errors
    }
    return String(DEFAULT_MONTHLY_DEPRECIATION_PERCENT);
  };

  const setVehicleDepreciationInput = (vehicleId: string, rawValue: string) => {
    const cleaned = rawValue.replace(/[^0-9.,]/g, '');
    setDepreciationPercents((prev) => ({ ...prev, [vehicleId]: cleaned }));
    try {
      localStorage.setItem(getVehicleDepreciationStorageKey(vehicleId), cleaned);
    } catch {
      // Ignore storage access errors
    }
  };

  const parseDepreciationPercentValue = (raw: string): number => {
    const normalized = raw.replace(',', '.').trim();
    if (normalized === '') return 0;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return DEFAULT_MONTHLY_DEPRECIATION_PERCENT;
    return Math.max(0, Math.min(100, parsed));
  };

  const formatDepreciationRateShort = (pct: number): string => {
    const formatted = pct.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
    return pct > 0 ? `(-${formatted}%/mês)` : '(0%/mês)';
  };

  // Financed specific
  const [installmentValueStr, setInstallmentValueStr] = useState('');
  const [installmentsTotalStr, setInstallmentsTotalStr] = useState('');
  const [installmentsPaidStr, setInstallmentsPaidStr] = useState('');
  const [paymentDueDayStr, setPaymentDueDayStr] = useState('');
  const [downPaymentStr, setDownPaymentStr] = useState('');
  const [totalVehicleValueStr, setTotalVehicleValueStr] = useState('');

  // Rented specific
  const [contractValueStr, setContractValueStr] = useState('');
  const [contractStartDate, setContractStartDate] = useState('');
  const [contractEndDate, setContractEndDate] = useState('');
  const [contractInitialKm, setContractInitialKm] = useState('');
  const [contractKmLimit, setContractKmLimit] = useState('');
  const [rentalBillingPeriod, setRentalBillingPeriod] = useState<RentalBillingPeriod | ''>('');
  const [rentalDueDayStr, setRentalDueDayStr] = useState('');
  const [excessKmRateStr, setExcessKmRateStr] = useState('');
  const [rentalCompany, setRentalCompany] = useState('');
  
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteFuturePlanned, setDeleteFuturePlanned] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(forceOpenAdd);

  useEffect(() => {
    if (forceOpenAdd) {
      setIsFormOpen(true);
      if (onForceOpenReset) onForceOpenReset();
    }
  }, [forceOpenAdd, onForceOpenReset]);

  // Renew Contract specific
  const [renewModalOpen, setRenewModalOpen] = useState(false);
  const [renewingVehicle, setRenewingVehicle] = useState<Vehicle | null>(null);
  const [renewContractValueStr, setRenewContractValueStr] = useState('');
  const [renewStartDate, setRenewStartDate] = useState('');
  const [renewEndDate, setRenewEndDate] = useState('');
  const [renewInitialKm, setRenewInitialKm] = useState('');
  const [renewContractKmLimit, setRenewContractKmLimit] = useState('');
  const [addRemainingKm, setAddRemainingKm] = useState(false);
  
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isPremiumModalOpen, setIsPremiumModalOpen] = useState(false);
  const [premiumFeatureName, setPremiumFeatureName] = useState('');
  const [insurancePromptVehicle, setInsurancePromptVehicle] = useState<{ id: string; name: string } | null>(null);

  const toggleInfo = (id: string) => {
    setExpandedId(prev => prev === id ? null : id);
  };

  const getDaysRemaining = (endDate?: string) => {
    if (!endDate) return 0;
    const end = parseLocalDate(endDate);
    const today = new Date();
    const diffTime = end.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? diffDays : 0;
  };

  const parseOptionalCurrencyField = (raw: string): number | null =>
    raw.trim() ? parseCurrency(raw) : null;

  const parseOptionalNumberField = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  };

  const extractReadableError = (err: unknown, fallback: string): string => {
    if (err instanceof Error && err.message) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          return parsed.error.trim();
        }
      } catch {
        return err.message;
      }
      return err.message;
    }
    return fallback;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim() || !plate.trim() || !initialOdometer.trim()) {
      setErrorMsg('Preencha os campos obrigatórios.');
      return;
    }

    const parsedInitialOdometer = Number(initialOdometer);
    if (!Number.isFinite(parsedInitialOdometer) || parsedInitialOdometer < 0) {
      setErrorMsg('O odômetro inicial não pode ser negativo.');
      return;
    }

    const estimatedValue = parseOptionalCurrencyField(estimatedValueStr);
    const installmentValue = parseOptionalCurrencyField(installmentValueStr);
    const installmentsTotal = parseOptionalNumberField(installmentsTotalStr);
    const installmentsPaid = parseOptionalNumberField(installmentsPaidStr);
    const paymentDueDay = parseOptionalNumberField(paymentDueDayStr);
    const downPayment = parseOptionalCurrencyField(downPaymentStr);
    const totalVehicleValue = parseOptionalCurrencyField(totalVehicleValueStr);

    const contractValue = parseOptionalCurrencyField(contractValueStr);
    const parsedContractInitialKm = parseOptionalNumberField(contractInitialKm);
    const parsedContractKmLimit = parseOptionalNumberField(contractKmLimit);
    const rentalDueDay = parseOptionalNumberField(rentalDueDayStr);
    const excessKmRate = parseOptionalCurrencyField(excessKmRateStr);
    const trimmedRentalCompany = rentalCompany.trim();

    const ownershipValidation = validateVehicleOwnershipFields(ownershipType, {
      estimatedValue,
      purchaseDate: purchaseDate || null,
      installmentValue,
      installmentsTotal,
      installmentsPaid,
      paymentDueDay,
      downPayment,
      totalVehicleValue,
      contractValue,
      contractInitialKm: parsedContractInitialKm,
      contractKmLimit: parsedContractKmLimit,
      rentalBillingPeriod: rentalBillingPeriod || null,
      rentalDueDay,
      excessKmRate,
      rentalCompany: trimmedRentalCompany || null,
    });

    if (!ownershipValidation.valid) {
      setErrorMsg(ownershipValidation.error || 'Revise os campos de posse do veículo.');
      return;
    }

    if (!editingId && !isPremium(user) && vehicles.length >= 1) {
      setPremiumFeatureName('Múltiplos Veículos');
      setIsPremiumModalOpen(true);
      return;
    }

    const legacyType = ownershipTypeToLegacyType(ownershipType);

    setLoading(true);
    try {
      if (!editingId && !isPremium(user) && vehicles.filter(v => v.status === 'active').length >= 1) {
        setPremiumFeatureName('Múltiplos Veículos Ativos');
        setIsPremiumModalOpen(true);
        setLoading(false);
        return;
      }
      const parsedHomeEnergyRate = fuelType === 'eletrico' && homeEnergyRateStr ? parseCurrency(homeEnergyRateStr) : 0;

      // Keep all ownership-specific fields intact so switching ownership never erases previously entered data.
      const vehiclePayload = stripUndefined({
        name: truncateString(name.trim(), 100),
        plate: truncateString(plate.trim(), 20),
        type: legacyType,
        ownership_type: ownershipType,
        vehicle_category: vehicleCategory,
        status,
        initial_odometer: Math.max(0, parsedInitialOdometer),
        fuel_type: fuelType,
        home_energy_rate: fuelType === 'eletrico' && parsedHomeEnergyRate > 0 ? parsedHomeEnergyRate : null,
        estimated_value: estimatedValue,
        purchase_date: purchaseDate || null,
        installment_value: installmentValue,
        installments_total: installmentsTotal,
        installments_paid: installmentsPaid,
        payment_due_day: paymentDueDay,
        down_payment: downPayment,
        total_vehicle_value: totalVehicleValue,
        contract_value: contractValue,
        contract_start_date: contractStartDate || null,
        contract_end_date: contractEndDate || null,
        contract_initial_km: parsedContractInitialKm,
        contract_km_limit: parsedContractKmLimit,
        rental_billing_period: rentalBillingPeriod || null,
        rental_due_day: rentalDueDay,
        excess_km_rate: excessKmRate,
        rental_company: trimmedRentalCompany ? truncateString(trimmedRentalCompany, 100) : null,
      });

      const resolveCatsWithEnsure = async (targetOwnership: VehicleOwnershipType): Promise<{
        catsForPlan: Categoria[];
        createdCategory?: Categoria;
        ensureCategoryPayload?: { docId: string; payload: Record<string, unknown>; displayCategoria: Categoria };
      }> => {
        let userCats = categorias;

        if (targetOwnership !== 'financed' && targetOwnership !== 'rented') {
          console.info('[planned-debug][veiculos] category: skipped (ownership not financed/rented)', {
            targetOwnership,
          });
          return { catsForPlan: userCats };
        }

        const findTarget = (list: Categoria[]) =>
          targetOwnership === 'financed'
            ? findVehicleInstallmentCategory(list)
            : findRentalCategory(list);

        let existingTarget = findTarget(userCats);
        let queriedRemote = false;
        let remoteCount = 0;

        if (!existingTarget && isNetworkOnline()) {
          queriedRemote = true;
          const catSnap = await getDocs(
            query(collection(db, 'categorias'), where('user_id', '==', user.id), limit(200)),
          );
          const remoteCats = catSnap.docs.map((d) => docToCategoria(d.id, d.data()));
          remoteCount = remoteCats.length;
          if (remoteCats.length > 0) {
            userCats = remoteCats;
            existingTarget = findTarget(userCats);
          }
        }

        if (existingTarget) {
          console.info('[planned-debug][veiculos] category: found existing', {
            targetOwnership,
            queriedRemote,
            remoteCount,
            categoryId: existingTarget.id,
            categoryName: existingTarget.nome,
            categoryTipo: existingTarget.tipo,
            localCount: categorias.length,
          });
          return { catsForPlan: userCats };
        }

        const slug = targetOwnership === 'financed' ? 'parcela_veiculo' : 'aluguel';
        const nome =
          targetOwnership === 'financed'
            ? VEHICLE_INSTALLMENT_CATEGORY_NAME
            : VEHICLE_RENTAL_CATEGORY_NAME;
        const isDeductible = targetOwnership === 'rented';
        const docId = `${user.id}_default_${slug}`;
        const nowIso = new Date().toISOString();
        const rawPayload = {
          user_id: user.id,
          nome,
          tipo: 'despesa',
          is_system_default: true,
          is_deductible: isDeductible,
        };
        const createdCategory: Categoria = {
          id: docId,
          user_id: user.id,
          nome,
          tipo: 'despesa',
          is_system_default: true,
          is_deductible: isDeductible,
          created_at: nowIso,
        };

        if (!isNetworkOnline()) {
          console.info('[planned-debug][veiculos] category: offline, queued fallback', {
            targetOwnership,
            docId,
            nome,
          });
          return {
            catsForPlan: [...userCats, createdCategory],
            createdCategory,
            ensureCategoryPayload: {
              docId,
              payload: rawPayload,
              displayCategoria: createdCategory,
            },
          };
        }

        const nowTs = serverTimestamp();
        console.info('[planned-debug][veiculos] category: creating default in Firestore', {
          targetOwnership,
          queriedRemote,
          remoteCount,
          docId,
          nome,
        });
        // Persist category before batch-creating lancamentos so Firestore Rules get()/getAfter() passes.
        await setDoc(doc(db, 'categorias', docId), {
          ...rawPayload,
          createdAt: nowTs,
          updatedAt: nowTs,
        });

        console.info('[planned-debug][veiculos] category: created default OK', { docId });

        return {
          catsForPlan: [...userCats, createdCategory],
          createdCategory,
          ensureCategoryPayload: {
            docId,
            payload: rawPayload,
            displayCategoria: createdCategory,
          },
        };
      };

      const syncPlannedForVehicle = async (
        vehicleRecord: Vehicle,
        mode: 'create' | 'edit',
      ): Promise<{
        warning: string;
        createdCategory?: Categoria;
        upsertedLancamentos: Lancamento[];
        deletedLancamentoIds: string[];
      }> => {
        const upsertedLancamentos: Lancamento[] = [];
        let deletedLancamentoIds: string[] = [];
        let createdCategory: Categoria | undefined;
        let ensureCategoryPayload: { docId: string; payload: Record<string, unknown>; displayCategoria: Categoria } | undefined;
        let plannedToCreateForOffline: Array<{ docId: string; payload: Record<string, unknown> }> = [];
        try {
          const targetOwnership = resolveVehicleOwnershipType(vehicleRecord);
          const shouldEnsureCategory =
            (!vehicleRecord.status || vehicleRecord.status === 'active') &&
            (targetOwnership === 'financed' || targetOwnership === 'rented');

          console.info('[planned-debug][veiculos] sync start', {
            mode,
            online: isNetworkOnline(),
            userId: user.id,
            vehicleId: vehicleRecord.id,
            status: vehicleRecord.status,
            rawType: vehicleRecord.type,
            rawOwnershipType: vehicleRecord.ownership_type ?? null,
            resolvedOwnership: targetOwnership,
            shouldEnsureCategory,
            installment_value: vehicleRecord.installment_value ?? null,
            installments_total: vehicleRecord.installments_total ?? null,
            installments_paid: vehicleRecord.installments_paid ?? null,
            payment_due_day: vehicleRecord.payment_due_day ?? null,
            contract_value: vehicleRecord.contract_value ?? null,
            rental_billing_period: vehicleRecord.rental_billing_period ?? null,
            rental_due_day: vehicleRecord.rental_due_day ?? null,
            categoriasCount: categorias.length,
            lancamentosCount: lancamentos.length,
          });

          const catResult = shouldEnsureCategory
            ? await resolveCatsWithEnsure(targetOwnership)
            : { catsForPlan: categorias };
          createdCategory = catResult.createdCategory;
          ensureCategoryPayload = catResult.ensureCategoryPayload;

          const todayStr = format(new Date(), 'yyyy-MM-dd');
          const diagnostic = explainVehiclePlannedGeneration({
            userId: user.id,
            vehicle: vehicleRecord,
            categorias: catResult.catsForPlan,
            existingLancamentos: lancamentos,
            todayStr,
            monthsAhead: 3,
          });
          const syncPlan = buildVehiclePlannedSyncPlan({
            userId: user.id,
            vehicle: vehicleRecord,
            categorias: catResult.catsForPlan,
            existingLancamentos: lancamentos,
            todayStr,
            monthsAhead: 3,
          });

          console.info('[planned-debug][veiculos] sync plan', {
            mode,
            diagnostic,
            toCreateCount: syncPlan.toCreate.length,
            toCreate: syncPlan.toCreate.map((d) => ({
              docId: d.docId,
              data: d.payload.data,
              valor: d.payload.valor,
              categoria_id: d.payload.categoria_id,
              observacao: d.payload.observacao,
              status: d.payload.status,
              planned_source: d.payload.planned_source,
            })),
            toUpdateCount: syncPlan.toUpdate.length,
            toUpdateIds: syncPlan.toUpdate.map((u) => u.id),
            toDeleteCount: syncPlan.toDeleteIds.length,
            toDeleteIds: syncPlan.toDeleteIds,
          });

          if (
            syncPlan.toCreate.length === 0 &&
            syncPlan.toUpdate.length === 0 &&
            syncPlan.toDeleteIds.length === 0
          ) {
            console.warn('[planned-debug][veiculos] sync result: no_changes_to_commit', {
              mode,
              vehicleId: vehicleRecord.id,
              globalSkipReason: diagnostic.globalSkipReason,
              skippedDates: diagnostic.skippedDates,
            });
            return { warning: '', createdCategory, upsertedLancamentos, deletedLancamentoIds };
          }

          const nowIso = new Date().toISOString();
          const existingById = new Map(lancamentos.map((l) => [l.id, l]));
          const sanitizedCreates = syncPlan.toCreate.map(({ docId, payload: draftPayload }) => ({
            docId,
            payload: sanitizeLancamentoInput(draftPayload),
          }));
          plannedToCreateForOffline = sanitizedCreates;

          if (!isNetworkOnline()) {
            if (sanitizedCreates.length > 0) {
              await enqueueOfflineItem({
                userId: user.id,
                kind: 'create_lancamento',
                docIds: sanitizedCreates.map((c) => c.docId),
                payloads: sanitizedCreates.map((c) => c.payload),
                ensureCategory: ensureCategoryPayload,
              });
              sanitizedCreates.forEach(({ docId, payload: sanitizedDraft }) => {
                upsertedLancamentos.push({
                  id: docId,
                  ...sanitizedDraft,
                  created_at: nowIso,
                } as Lancamento);
              });
            }
            console.info('[planned-debug][veiculos] sync result: enqueued_offline', {
              mode,
              count: sanitizedCreates.length,
              docIds: sanitizedCreates.map((c) => c.docId),
            });
            return { warning: '', createdCategory, upsertedLancamentos, deletedLancamentoIds };
          }

          const plannedBatch = writeBatch(db);
          const nowTs = serverTimestamp();

          sanitizedCreates.forEach(({ docId, payload: sanitizedDraft }) => {
            plannedBatch.set(doc(db, 'lancamentos', docId), {
              ...sanitizedDraft,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
            upsertedLancamentos.push({
              id: docId,
              ...sanitizedDraft,
              created_at: nowIso,
            } as Lancamento);
          });

          syncPlan.toUpdate.forEach(({ id, updates }) => {
            plannedBatch.update(doc(db, 'lancamentos', id), {
              ...updates,
              updatedAt: nowTs,
            });
            const prev = existingById.get(id);
            if (prev) {
              upsertedLancamentos.push({
                ...prev,
                ...updates,
              });
            }
          });

          syncPlan.toDeleteIds.forEach((id) => {
            plannedBatch.delete(doc(db, 'lancamentos', id));
          });
          deletedLancamentoIds = syncPlan.toDeleteIds;

          await plannedBatch.commit();
          console.info('[planned-debug][veiculos] sync result: committed_online', {
            mode,
            vehicleId: vehicleRecord.id,
            createdDocIds: sanitizedCreates.map((c) => c.docId),
            updatedIds: syncPlan.toUpdate.map((u) => u.id),
            deletedIds: deletedLancamentoIds,
          });
          const firstCreatedId = sanitizedCreates[0]?.docId;
          if (firstCreatedId) {
            try {
              const verifySnap = await getDoc(doc(db, 'lancamentos', firstCreatedId));
              const verifyData = verifySnap.exists() ? verifySnap.data() : null;
              console.info('[planned-debug][veiculos] verify', {
                docId: firstCreatedId,
                exists: verifySnap.exists(),
                fromCache: verifySnap.metadata?.fromCache ?? null,
                hasPendingWrites: verifySnap.metadata?.hasPendingWrites ?? null,
                status: verifyData?.status ?? null,
                data: verifyData?.data ?? null,
                valor: verifyData?.valor ?? null,
              });
            } catch (verifyErr) {
              console.warn('[planned-debug][veiculos] verify error', {
                docId: firstCreatedId,
                error: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
                code: (verifyErr as { code?: unknown } | null)?.code ?? null,
              });
            }
          }
          return { warning: '', createdCategory, upsertedLancamentos, deletedLancamentoIds };
        } catch (err) {
          if (isOfflineNetworkError(err) && plannedToCreateForOffline.length > 0) {
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_lancamento',
              docIds: plannedToCreateForOffline.map((c) => c.docId),
              payloads: plannedToCreateForOffline.map((c) => c.payload),
              ensureCategory: ensureCategoryPayload,
            });
            console.warn('[planned-debug][veiculos] sync result: offline_fallback_after_error', {
              mode,
              count: plannedToCreateForOffline.length,
              error: err instanceof Error ? err.message : String(err),
            });
            return { warning: '', createdCategory, upsertedLancamentos, deletedLancamentoIds: [] };
          }
          console.error('[veiculos] Falha ao sincronizar lançamentos previstos:', err);
          console.error('[planned-debug][veiculos] sync result: error', {
            mode,
            vehicleId: vehicleRecord.id,
            error: err instanceof Error ? err.message : String(err),
            code: (err as { code?: unknown } | null)?.code ?? null,
          });
          return {
            warning:
              mode === 'create'
                ? `Veículo salvo, mas não foi possível gerar o lançamento previsto automaticamente: ${extractReadableError(err, 'erro ao gravar lançamento previsto.')}`
                : `Veículo salvo, mas não foi possível atualizar os lançamentos previstos automaticamente: ${extractReadableError(err, 'erro ao gravar lançamentos previstos.')}`,
            createdCategory,
            upsertedLancamentos: [],
            deletedLancamentoIds: [],
          };
        }
      };

      const dispatchPlannedPatches = (result: {
        createdCategory?: Categoria;
        upsertedLancamentos: Lancamento[];
        deletedLancamentoIds: string[];
      }) => {
        if (result.createdCategory) {
          notifyFinancePatch(user.id, {
            collection: 'categorias',
            op: 'upsert',
            item: result.createdCategory,
          });
        }
        if (result.deletedLancamentoIds.length > 0) {
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'deleteMany',
            ids: result.deletedLancamentoIds,
          });
        }
        if (result.upsertedLancamentos.length > 0) {
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'upsertMany',
            items: result.upsertedLancamentos,
          });
        }
      };

      if (editingId) {
        try {
          await updateDoc(doc(db, 'vehicles', editingId), {
            ...vehiclePayload,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `vehicles/${editingId}`);
        }
        const existingVeh = vehicles.find((v) => v.id === editingId);
        const updatedVehicleRecord = {
          ...(existingVeh || ({ id: editingId, user_id: user.id } as Vehicle)),
          ...vehiclePayload,
          id: editingId,
          user_id: user.id,
          created_at: existingVeh?.created_at || new Date().toISOString(),
        } as Vehicle;

        const syncResult = await syncPlannedForVehicle(updatedVehicleRecord, 'edit');

        notifyFinancePatch(user.id, {
          collection: 'vehicles',
          op: 'upsert',
          item: updatedVehicleRecord,
        });
        dispatchPlannedPatches(syncResult);

        resetForm();
        setIsFormOpen(false);
        if (syncResult.warning) {
          setErrorMsg(syncResult.warning);
          showAppToast('Veículo atualizado, mas falhou ao gerar previstos.', 'error', 7000);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          showAppToast('Veículo atualizado!');
        }
        refetch();
        return;
      } else {
        let newVehicleId = '';
        try {
          const docRef = await addDoc(collection(db, 'vehicles'), {
            user_id: user.id,
            ...vehiclePayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          newVehicleId = docRef.id;
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'vehicles');
        }

        const newVehicleRecord: Vehicle | null = newVehicleId
          ? ({
              id: newVehicleId,
              user_id: user.id,
              ...vehiclePayload,
              created_at: new Date().toISOString(),
            } as Vehicle)
          : null;

        let postSaveWarning = '';
        const newOwnership = newVehicleRecord ? resolveVehicleOwnershipType(newVehicleRecord) : ownershipType;
        const isNewActive = newVehicleRecord
          ? !newVehicleRecord.status || newVehicleRecord.status === 'active'
          : status === 'active';
        if (newVehicleRecord && (newOwnership === 'rented' || newOwnership === 'financed') && isNewActive) {
          const syncResult = await syncPlannedForVehicle(newVehicleRecord, 'create');
          postSaveWarning = syncResult.warning;
          notifyFinancePatch(user.id, {
            collection: 'vehicles',
            op: 'upsert',
            item: newVehicleRecord,
          });
          dispatchPlannedPatches(syncResult);
          console.info('[planned-debug][veiculos] create post-save dispatched', {
            vehicleId: newVehicleRecord.id,
            createdCategoryId: syncResult.createdCategory?.id ?? null,
            upsertedCount: syncResult.upsertedLancamentos.length,
            deletedCount: syncResult.deletedLancamentoIds.length,
            warning: syncResult.warning || null,
          });
        } else if (newVehicleRecord) {
          console.warn('[planned-debug][veiculos] create skipped planned sync', {
            vehicleId: newVehicleRecord.id,
            newOwnership,
            isNewActive,
            rawOwnershipType: ownershipType,
            rawStatus: status,
          });
          notifyFinancePatch(user.id, {
            collection: 'vehicles',
            op: 'upsert',
            item: newVehicleRecord,
          });
        }

        const createdName = name.trim();
        resetForm();
        setIsFormOpen(false);
        if (postSaveWarning) {
          setErrorMsg(postSaveWarning);
          showAppToast('Veículo salvo, mas falhou ao gerar previstos.', 'error', 7000);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          showAppToast('Veículo salvo!');
          if (newVehicleId && isNewActive && newOwnership !== 'rented') {
            setInsurancePromptVehicle({ id: newVehicleId, name: createdName });
          }
        }
        refetch();
        return;
      }
    } catch (err) {
      setErrorMsg(extractReadableError(err, 'Erro ao salvar veículo.'));
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setName('');
    setPlate('');
    setVehicleCategory('car');
    setOwnershipType('paid_off');
    setStatus('active');
    setInitialOdometer('');
    setFuelType('gasolina');
    setHomeEnergyRateStr('');
    setEstimatedValueStr('');
    setPurchaseDate('');
    setInstallmentValueStr('');
    setInstallmentsTotalStr('');
    setInstallmentsPaidStr('');
    setPaymentDueDayStr('');
    setDownPaymentStr('');
    setTotalVehicleValueStr('');
    setContractValueStr('');
    setContractStartDate('');
    setContractEndDate('');
    setContractInitialKm('');
    setContractKmLimit('');
    setRentalBillingPeriod('');
    setRentalDueDayStr('');
    setExcessKmRateStr('');
    setRentalCompany('');
    setErrorMsg('');
    setEditingId(null);
    setIsFormOpen(false);
  };

  const handleEdit = (vehicle: Vehicle) => {
    setErrorMsg('');
    setEditingId(vehicle.id);
    setIsFormOpen(true);
    setName(vehicle.name);
    setPlate(vehicle.plate);
    setVehicleCategory(vehicle.vehicle_category || 'car');
    setOwnershipType(resolveVehicleOwnershipType(vehicle));
    setStatus(vehicle.status || 'active');
    setInitialOdometer(vehicle.initial_odometer.toString());
    setFuelType(vehicle.fuel_type || 'gasolina');
    setHomeEnergyRateStr(
      vehicle.home_energy_rate !== undefined && vehicle.home_energy_rate !== null && vehicle.home_energy_rate > 0
        ? formatCurrency(vehicle.home_energy_rate)
        : '',
    );

    // Load all ownership fields so switching ownership while editing preserves existing data
    setEstimatedValueStr(
      vehicle.estimated_value !== undefined && vehicle.estimated_value !== null
        ? formatCurrency(vehicle.estimated_value)
        : '',
    );
    setPurchaseDate(vehicle.purchase_date || '');

    setInstallmentValueStr(
      vehicle.installment_value !== undefined && vehicle.installment_value !== null
        ? formatCurrency(vehicle.installment_value)
        : '',
    );
    setInstallmentsTotalStr(
      vehicle.installments_total !== undefined && vehicle.installments_total !== null
        ? vehicle.installments_total.toString()
        : '',
    );
    setInstallmentsPaidStr(
      vehicle.installments_paid !== undefined && vehicle.installments_paid !== null
        ? vehicle.installments_paid.toString()
        : '',
    );
    setPaymentDueDayStr(
      vehicle.payment_due_day !== undefined && vehicle.payment_due_day !== null
        ? vehicle.payment_due_day.toString()
        : '',
    );
    setDownPaymentStr(
      vehicle.down_payment !== undefined && vehicle.down_payment !== null
        ? formatCurrency(vehicle.down_payment)
        : '',
    );
    setTotalVehicleValueStr(
      vehicle.total_vehicle_value !== undefined && vehicle.total_vehicle_value !== null
        ? formatCurrency(vehicle.total_vehicle_value)
        : '',
    );

    setContractValueStr(
      vehicle.contract_value !== undefined && vehicle.contract_value !== null
        ? formatCurrency(vehicle.contract_value)
        : '',
    );
    setContractStartDate(vehicle.contract_start_date || '');
    setContractEndDate(vehicle.contract_end_date || '');
    setContractInitialKm(
      vehicle.contract_initial_km !== undefined && vehicle.contract_initial_km !== null
        ? vehicle.contract_initial_km.toString()
        : '',
    );
    setContractKmLimit(
      vehicle.contract_km_limit !== undefined && vehicle.contract_km_limit !== null
        ? vehicle.contract_km_limit.toString()
        : '',
    );
    setRentalBillingPeriod(vehicle.rental_billing_period || '');
    setRentalDueDayStr(
      vehicle.rental_due_day !== undefined && vehicle.rental_due_day !== null
        ? vehicle.rental_due_day.toString()
        : '',
    );
    setExcessKmRateStr(
      vehicle.excess_km_rate !== undefined && vehicle.excess_km_rate !== null
        ? formatCurrency(vehicle.excess_km_rate)
        : '',
    );
    setRentalCompany(vehicle.rental_company || '');

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenRenew = (vehicle: Vehicle) => {
    setRenewingVehicle(vehicle);
    setRenewContractValueStr(formatCurrency(vehicle.contract_value || 0));
    setRenewStartDate(vehicle.contract_end_date || ''); // Default to previous end date
    setRenewEndDate('');
    
    // Get the last known odometer to use as the new initial KM
    const metrics = calculateMetrics(vehicle);
    setRenewInitialKm(metrics.lastOdometer.toString());
    
    setRenewContractKmLimit(vehicle.contract_km_limit?.toString() || '');
    setAddRemainingKm(false);
    setRenewModalOpen(true);
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewingVehicle) return;

    setLoading(true);
    try {
      let finalKmLimit = renewContractKmLimit ? Number(renewContractKmLimit) : null;

      if (addRemainingKm && finalKmLimit !== null) {
        const metrics = calculateMetrics(renewingVehicle);
        const kmRodadoContrato = metrics.lastOdometer - (renewingVehicle.contract_initial_km || renewingVehicle.initial_odometer);
        const kmRestante = (renewingVehicle.contract_km_limit || 0) - kmRodadoContrato;
        
        if (kmRestante > 0) {
          finalKmLimit += kmRestante;
        }
      }

      const payload = {
        contract_value: parseCurrency(renewContractValueStr),
        contract_start_date: renewStartDate || null,
        contract_end_date: renewEndDate || null,
        contract_initial_km: renewInitialKm ? Number(renewInitialKm) : null,
        contract_km_limit: finalKmLimit,
        updatedAt: serverTimestamp(),
      };

      try {
        await updateDoc(doc(db, 'vehicles', renewingVehicle.id), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `vehicles/${renewingVehicle.id}`);
      }

      notifyFinancePatch(user.id, {
        collection: 'vehicles',
        op: 'upsert',
        item: {
          ...renewingVehicle,
          contract_value: payload.contract_value,
          contract_start_date: payload.contract_start_date || undefined,
          contract_end_date: payload.contract_end_date || undefined,
          contract_initial_km: payload.contract_initial_km ?? undefined,
          contract_km_limit: payload.contract_km_limit ?? undefined,
        },
      });

      let postRenewWarning = '';
      try {
        const catSnap = await getDocs(query(collection(db, 'categorias'), where('user_id', '==', user.id), limit(100)));
        const rentCat = catSnap.docs.find((d) => String(d.data().nome || '').toLowerCase() === 'aluguel');
        if (rentCat) {
          const todayStr = format(new Date(), 'yyyy-MM-dd');
          const dueDate = renewStartDate && renewStartDate >= todayStr ? renewStartDate : todayStr;
          const renewBatch = writeBatch(db);
          const renewRef = doc(collection(db, 'lancamentos'));
          const sanitizedRenewLanc = sanitizeLancamentoInput({
            user_id: user.id,
            tipo: 'despesa',
            categoria_id: rentCat.id,
            vehicle_id: renewingVehicle.id,
            valor: parseCurrency(renewContractValueStr),
            data: dueDate,
            observacao: `Pagamento de renovação de contrato - ${renewingVehicle.name}`,
            status: 'planned',
            planned_source: 'vehicle_rental',
          });
          renewBatch.set(renewRef, {
            ...sanitizedRenewLanc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await renewBatch.commit();
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'upsert',
            item: {
              id: renewRef.id,
              ...sanitizedRenewLanc,
              created_at: new Date().toISOString(),
            } as Lancamento,
          });
        }
      } catch (err) {
        postRenewWarning = `Contrato renovado, mas não foi possível gerar o lançamento previsto automaticamente: ${extractReadableError(err, 'erro ao gravar lançamento previsto.')}`;
      }

      setRenewModalOpen(false);
      setRenewingVehicle(null);
      showAppToast('Contrato renovado!');
      refetch();
      if (postRenewWarning) {
        setErrorMsg(postRenewWarning);
      }
    } catch (err) {
      setErrorMsg(extractReadableError(err, 'Erro ao renovar contrato.'));
    } finally {
      setLoading(false);
    }
  };

  const futurePlannedForDeletingVehicle = deletingId
    ? getFuturePlannedLancamentosForVehicle(lancamentos, deletingId, format(new Date(), 'yyyy-MM-dd'))
    : [];

  const confirmDelete = (id: string) => {
    setDeletingId(id);
    setDeleteFuturePlanned(true);
    setDeleteModalOpen(true);
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      const removedVehicleId = deletingId;
      const futurePlanned = getFuturePlannedLancamentosForVehicle(
        lancamentos,
        removedVehicleId,
        format(new Date(), 'yyyy-MM-dd'),
      );
      try {
        if (deleteFuturePlanned && futurePlanned.length > 0) {
          const delBatch = writeBatch(db);
          delBatch.delete(doc(db, 'vehicles', removedVehicleId));
          futurePlanned.forEach((item) => {
            delBatch.delete(doc(db, 'lancamentos', item.id));
          });
          await delBatch.commit();
        } else {
          await deleteDoc(doc(db, 'vehicles', removedVehicleId));
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `vehicles/${removedVehicleId}`);
      }
      notifyFinancePatch(user.id, {
        collection: 'vehicles',
        op: 'delete',
        id: removedVehicleId,
      });
      if (deleteFuturePlanned && futurePlanned.length > 0) {
        notifyFinancePatch(user.id, {
          collection: 'lancamentos',
          op: 'deleteMany',
          ids: futurePlanned.map((item) => item.id),
        });
      }
      setDeleteModalOpen(false);
      setDeletingId(null);
      showAppToast('Veículo excluído!');
      refetch();
    } catch {
      setErrorMsg('Erro ao excluir veículo.');
    }
  };

  const calculateMetrics = (vehicle: Vehicle) => {
    const vLancamentos = lancamentos.filter(
      (l) => l.vehicle_id === vehicle.id && !isPlannedLancamento(l),
    );
    
    let totalReceitas = 0;
    let totalDespesas = 0;
    let totalCombustivel = 0;
    let maxOdometer = getVehicleCurrentOdometer(vehicle, vLancamentos, workShifts);

    // Identify contracts for rented vehicles
    const contracts: {
      id: string;
      name: string;
      start_date: string;
      end_date: string | null;
      start_lancamento_id: string;
      receitas: number;
      despesas: number;
      saldo: number;
    }[] = [];

    if (vehicle.type === 'rented') {
      const contractStarts = vLancamentos
        .filter(l => l.observacao && (l.observacao.startsWith('Pagamento inicial do contrato') || l.observacao.startsWith('Pagamento de renovação de contrato')))
        .sort((a, b) => parseLocalDate(a.data).getTime() - parseLocalDate(b.data).getTime());

      contractStarts.forEach((startL, index) => {
        const nextStart = contractStarts[index + 1];
        contracts.push({
          id: startL.id,
          name: index === 0 ? '1º Contrato' : `${index + 1}º Contrato`,
          start_date: startL.data,
          end_date: nextStart ? nextStart.data : vehicle.contract_end_date || null,
          start_lancamento_id: startL.id,
          receitas: 0,
          despesas: 0,
          saldo: 0
        });
      });
    }

    vLancamentos.forEach(l => {
      const valor = Number(l.valor);
      if (l.tipo === 'receita') {
        totalReceitas += valor;
      } else {
        totalDespesas += valor;
        
        if (l.odometer && l.odometer > maxOdometer) {
          maxOdometer = l.odometer;
        }

        if (l.fuel_liters && l.fuel_liters > 0) {
          totalCombustivel += valor;
        }
      }

      // Assign to contract if rented
      if (vehicle.type === 'rented' && contracts.length > 0) {
        // First check if it's a start lancamento for any contract (prioritize the contract it starts)
        const startContract = contracts.find(c => c.start_lancamento_id === l.id);
        if (startContract) {
          if (l.tipo === 'receita') startContract.receitas += valor;
          else startContract.despesas += valor;
        } else {
          // Date based assignment for other lancamentos
          for (let i = 0; i < contracts.length; i++) {
            const c = contracts[i];
            const isLast = i === contracts.length - 1;
            
            if (i === 0) {
              if (isLast || !c.end_date || l.data <= c.end_date) {
                if (l.tipo === 'receita') c.receitas += valor;
                else c.despesas += valor;
                break;
              }
            } else {
              if (l.data > c.start_date && (isLast || !c.end_date || l.data <= c.end_date)) {
                if (l.tipo === 'receita') c.receitas += valor;
                else c.despesas += valor;
                break;
              }
            }
          }
        }
      }
    });

    contracts.forEach(c => {
      c.saldo = c.receitas - c.despesas;
    });

    const lucroLiquido = totalReceitas - totalDespesas;
    const kmRodadoTotal = maxOdometer - vehicle.initial_odometer;

    const { mediaKmL, consumptionByFuelType } = calculateVehicleConsumption(
      vehicle,
      vLancamentos,
    );

    const vehicleShiftAlloc = allocateRevenuesToShifts({
      workShifts,
      lancamentos,
      selectedVehicleId: vehicle.id,
    });
    const vHours = vehicleShiftAlloc.totals.totalHours;
    let vOdometer = vehicleShiftAlloc.totals.totalDistanceKm;
    const vReceitasTurno = vehicleShiftAlloc.totals.totalAllocatedRevenue;

    let totalLiters = 0;
    let totalFuelCost = 0;
    let vKmLancamentos = 0;

    vLancamentos.forEach(l => {
      // Sum up work KM from revenues
      if (l.tipo === 'receita' && l.km_rodados) {
        vKmLancamentos += Number(l.km_rodados);
      }

      if (l.tipo === 'despesa' && l.fuel_liters && l.fuel_liters > 0) {
        totalLiters += Number(l.fuel_liters);
        totalFuelCost += Number(l.valor || 0);
      }
    });

    // If shift odometer from workShifts is zero or much less than lancamento KM, use the lancamento KM
    if (vOdometer < vKmLancamentos) {
      vOdometer = vKmLancamentos;
    }

    const vGanhoHora = vHours > 0 ? vReceitasTurno / vHours : 0;
    const isEv = isElectricVehicle(vehicle);
    const fallbackRate = isEv ? (vehicle.home_energy_rate || DEFAULT_EV_ENERGY_RATE) : 5.50;
    const fallbackEfficiency = isEv ? DEFAULT_EV_EFFICIENCY_KM_PER_KWH : 10;
    const averageFuelPrice = totalLiters > 0 ? totalFuelCost / totalLiters : fallbackRate;
    const averageKmL = Number(mediaKmL) > 0 ? Number(mediaKmL) : fallbackEfficiency;
    const estimatedFuelCost = (vOdometer / averageKmL) * averageFuelPrice;

    return {
      totalReceitas,
      totalDespesas,
      lucroLiquido,
      totalCombustivel,
      mediaKmL,
      consumptionByFuelType,
      kmRodado: kmRodadoTotal,
      lastOdometer: maxOdometer,
      contracts,
      shiftHours: vHours,
      shiftOdometer: vOdometer,
      shiftGanhoHora: vGanhoHora,
      shiftEstimatedFuelCost: estimatedFuelCost
    };
  };

  const sortedVehicles = [...vehicles].sort((a, b) => {
    const getOrder = (v: Vehicle) => {
      if (v.status === 'sold' || v.status === 'deactivated') return 3;
      if (v.type === 'own') return 1;
      if (v.type === 'rented') return 2;
      return 4;
    };
    return getOrder(a) - getOrder(b);
  });

  return (
    <div className="space-y-6">
      {!isEmbedded && (
        <div className="flex items-center justify-between -mb-2 bg-white dark:bg-gray-900 p-2 rounded-xl shadow-sm sm:shadow-none sm:bg-transparent">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={onBackToConfig}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <ArrowLeft className="h-6 w-6" />
          </Button>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Meus Veículos</h2>
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={onBackToHome}
            className="text-gray-500 hover:text-red-500 dark:text-gray-400 dark:hover:text-red-400"
          >
            <X className="h-6 w-6" />
          </Button>
        </div>
      )}

      {vehicles.length === 0 && (
        <OnboardingGuide
          step="vehicle"
          title="Cadastre seu primeiro veículo"
          description="Para começar a controlar seus gastos, adicione o carro ou moto que você utiliza."
          onClick={() => setIsFormOpen(true)}
          buttonText="Adicionar Veículo"
        />
      )}

      {!isFormOpen && !renewModalOpen && errorMsg && (
        <div
          role="alert"
          data-testid="vehicle-page-error-banner"
          className="flex items-start justify-between gap-3 p-3 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-sm rounded-lg border border-red-200 dark:border-red-800/50"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            aria-label="Fechar aviso"
            className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <Card className="overflow-hidden border-none shadow-sm bg-white dark:bg-gray-900">
        <div 
          className="p-4 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
          onClick={() => {
            if (!isFormOpen && !editingId && !isPremium(user) && vehicles.length >= 1) {
              setPremiumFeatureName('Cadastro de Múltiplos Veículos');
              setIsPremiumModalOpen(true);
              return;
            }
            setIsFormOpen(true);
          }}
        >
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#F59E0B]/10 rounded-lg">
              {!isPremium(user) && vehicles.length >= 1 ? (
                <Lock className="h-5 w-5 text-amber-500" />
              ) : (
                <Car className="h-5 w-5 text-[#F59E0B]" />
              )}
            </div>
            <div className="hidden sm:block">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">
                {editingId ? 'Editar Veículo' : 'Novo Veículo'}
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {isFormOpen ? 'Preencha os dados abaixo' : 'Clique para cadastrar um novo veículo'}
              </p>
            </div>
            <div className="sm:hidden">
              <h3 className="font-bold text-gray-900 dark:text-gray-100">
                {editingId ? 'Editar Veículo' : 'Cadastrar veículo'}
              </h3>
            </div>
          </div>
          <div className="text-[#F59E0B] sm:hidden">
            {isFormOpen ? <ChevronUp className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
          </div>
          <Button 
            variant="ghost" 
            size="sm" 
            className="hidden sm:flex text-[#F59E0B] hover:text-[#D97706] hover:bg-[#F59E0B]/5 dark:hover:bg-[#F59E0B]/10"
          >
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4" />
              <span>Cadastrar Veículo</span>
            </div>
          </Button>
        </div>
      </Card>

      <Modal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          resetForm();
          setErrorMsg('');
        }}
        title={editingId ? 'Editar Veículo' : 'Novo Veículo'}
        className="max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex justify-center -mt-2 mb-2">
            <div className="w-16 h-16 bg-indigo-50 dark:bg-indigo-900/20 rounded-2xl flex items-center justify-center text-indigo-600 dark:text-indigo-400 border border-indigo-100/50 dark:border-indigo-800/30">
              {vehicleCategory === 'motorcycle' ? (
                <Bike className="h-9 w-9" />
              ) : vehicleCategory === 'truck' ? (
                <Truck className="h-9 w-9" />
              ) : (
                <Car className="h-9 w-9" />
              )}
            </div>
          </div>
          {errorMsg && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-100 dark:border-red-800/50">
              {errorMsg}
            </div>
          )}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Nome do Veículo *</label>
                  <Input
                    type="text"
                    placeholder="Ex: Corolla 2015"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Placa *</label>
                  <Input
                    type="text"
                    placeholder="ABC-1234"
                    value={plate}
                    onChange={(e) => setPlate(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Tipo de Veículo *</label>
                  <CustomSelect 
                    value={vehicleCategory} 
                    onChange={(val) => setVehicleCategory(val as any)}
                    options={[
                      { value: 'car', label: 'Carro' },
                      { value: 'motorcycle', label: 'Moto' },
                      { value: 'truck', label: 'Caminhão' },
                      { value: 'other', label: 'Outro' }
                    ]}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Posse *</label>
                  <CustomSelect
                    value={ownershipType}
                    onChange={(val) => {
                      const nextOwnership = val as VehicleOwnershipType;
                      setOwnershipType(nextOwnership);
                      setErrorMsg('');
                      const nextLegacy = ownershipTypeToLegacyType(nextOwnership);
                      if (nextLegacy === 'own' && status === 'deactivated') setStatus('active');
                      if (nextLegacy === 'rented' && status === 'sold') setStatus('active');
                    }}
                    options={VEHICLE_OWNERSHIP_OPTIONS.map((opt) => ({
                      value: opt.value,
                      label: opt.label,
                    }))}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Status *</label>
                  <CustomSelect 
                    value={status} 
                    onChange={(val) => setStatus(val as any)}
                    options={[
                      { value: 'active', label: 'Ativo' },
                      ...(ownershipType === 'rented'
                        ? [{ value: 'deactivated', label: 'Desativado' }]
                        : [{ value: 'sold', label: 'Vendido' }])
                    ]}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Odômetro Inicial (KM) *</label>
                  <Input
                    type="number"
                    inputMode="numeric"
                    placeholder="Ex: 50000"
                    value={initialOdometer}
                    onChange={(e) => setInitialOdometer(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Combustível / Propulsão *</label>
                  <CustomSelect 
                    value={fuelType} 
                    onChange={(val) => setFuelType(val as FuelType)}
                    options={[
                      { value: 'gasolina', label: 'Gasolina' },
                      { value: 'etanol', label: 'Álcool / Etanol' },
                      { value: 'diesel', label: 'Diesel' },
                      { value: 'flex', label: 'Flex (Gasolina/Álcool)' },
                      { value: 'gnv', label: 'GNV' },
                      { value: 'eletrico', label: 'Elétrico (kWh)' }
                    ]}
                  />
                </div>
                {fuelType === 'eletrico' && (
                  <div className="space-y-2 md:col-span-2 p-4 bg-emerald-50/70 dark:bg-emerald-950/20 rounded-xl border border-emerald-200/70 dark:border-emerald-800/40">
                    <div className="flex items-center gap-2">
                      <Zap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <label className="text-sm font-medium text-gray-800 dark:text-gray-200">
                        Tarifa Residencial (R$/kWh) — Opcional
                      </label>
                    </div>
                    <Input
                      type="text"
                      inputMode="decimal"
                      placeholder="Ex: R$ 0,90"
                      value={homeEnergyRateStr}
                      onChange={(e) => setHomeEnergyRateStr(formatCurrencyInput(e.target.value))}
                    />
                    <p className="text-xs text-emerald-700/80 dark:text-emerald-300/80">
                      Se você recarrega em casa, informe o valor do kWh da sua conta de luz para pré-preencher o custo automático por recarga. Se preferir, pode deixar em branco.
                    </p>
                  </div>
                )}
              </div>

              {ownershipType === 'paid_off' && (
                <div className="mt-4 p-4 bg-blue-50/50 dark:bg-blue-950/20 rounded-lg border border-blue-100 dark:border-blue-900/40 space-y-4">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                      Dados do Veículo Quitado (opcional)
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Nenhum campo abaixo é obrigatório. Preencha se quiser registrar essas informações.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="space-y-2">
                      <label htmlFor="estimated-value" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Valor estimado do veículo (R$)
                      </label>
                      <Input
                        id="estimated-value"
                        type="text"
                        inputMode="decimal"
                        placeholder="R$ 0,00"
                        value={estimatedValueStr}
                        onChange={(e) => setEstimatedValueStr(formatCurrencyInput(e.target.value))}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Valor aproximado de mercado ou de revenda (opcional).
                      </p>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="purchase-date" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Data de compra
                      </label>
                      <Input
                        id="purchase-date"
                        type="date"
                        value={purchaseDate}
                        onChange={(e) => setPurchaseDate(e.target.value)}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Data em que você adquiriu o veículo (opcional).
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {ownershipType === 'financed' && (() => {
                const preview = calculateFinancingSummary({
                  installment_value: parseOptionalCurrencyField(installmentValueStr) ?? undefined,
                  installments_total: parseOptionalNumberField(installmentsTotalStr) ?? undefined,
                  installments_paid: parseOptionalNumberField(installmentsPaidStr) ?? undefined,
                  payment_due_day: parseOptionalNumberField(paymentDueDayStr) ?? undefined,
                });
                return (
                  <div className="mt-4 p-4 bg-orange-50/50 dark:bg-orange-950/20 rounded-lg border border-orange-100 dark:border-orange-900/40 space-y-4">
                    <div>
                      <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                        Dados do Financiamento
                      </h4>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        O app calcula automaticamente quantas parcelas faltam e o total restante a pagar.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                      <div className="space-y-2">
                        <label htmlFor="installment-value" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Valor da parcela (R$) *
                        </label>
                        <Input
                          id="installment-value"
                          type="text"
                          inputMode="decimal"
                          placeholder="R$ 0,00"
                          value={installmentValueStr}
                          onChange={(e) => setInstallmentValueStr(formatCurrencyInput(e.target.value))}
                        />
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="installments-total" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Número total de parcelas *
                        </label>
                        <Input
                          id="installments-total"
                          type="number"
                          inputMode="numeric"
                          placeholder="Ex: 48"
                          value={installmentsTotalStr}
                          onChange={(e) => setInstallmentsTotalStr(e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="installments-paid" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Parcelas já pagas *
                        </label>
                        <Input
                          id="installments-paid"
                          type="number"
                          inputMode="numeric"
                          placeholder="Ex: 12"
                          value={installmentsPaidStr}
                          onChange={(e) => setInstallmentsPaidStr(e.target.value)}
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Informe de 0 até o número total de parcelas.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="payment-due-day" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Dia de vencimento da parcela (1 a 31) *
                        </label>
                        <Input
                          id="payment-due-day"
                          type="number"
                          inputMode="numeric"
                          placeholder="Ex: 10"
                          value={paymentDueDayStr}
                          onChange={(e) => setPaymentDueDayStr(e.target.value)}
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Dia do mês em que a parcela vence.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="down-payment" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Valor de entrada (R$) — opcional
                        </label>
                        <Input
                          id="down-payment"
                          type="text"
                          inputMode="decimal"
                          placeholder="R$ 0,00"
                          value={downPaymentStr}
                          onChange={(e) => setDownPaymentStr(formatCurrencyInput(e.target.value))}
                        />
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="total-vehicle-value" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Valor total do veículo (R$) — opcional
                        </label>
                        <Input
                          id="total-vehicle-value"
                          type="text"
                          inputMode="decimal"
                          placeholder="R$ 0,00"
                          value={totalVehicleValueStr}
                          onChange={(e) => setTotalVehicleValueStr(formatCurrencyInput(e.target.value))}
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Valor total combinado na compra do veículo (opcional).
                        </p>
                      </div>
                      <div className="space-y-2 md:col-span-2">
                        <label htmlFor="estimated-value" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Valor estimado do veículo (R$) — opcional
                        </label>
                        <Input
                          id="estimated-value"
                          type="text"
                          inputMode="decimal"
                          placeholder="R$ 0,00"
                          value={estimatedValueStr}
                          onChange={(e) => setEstimatedValueStr(formatCurrencyInput(e.target.value))}
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Valor aproximado de mercado ou de revenda (opcional). Usado só para exibir patrimônio estimado dentro do card expandido.
                        </p>
                      </div>
                    </div>
                    {preview.hasData && (
                      <div className="p-3 bg-white dark:bg-gray-900 rounded-lg border border-orange-200/70 dark:border-orange-800/40 text-xs text-gray-700 dark:text-gray-300 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Parcelas restantes: <strong>{preview.remainingInstallments}</strong>
                        </span>
                        <span>
                          Total restante: <strong>{formatCurrency(preview.remainingAmount)}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {ownershipType === 'rented' && (
                <div className="mt-4 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-100 dark:border-gray-800 space-y-4">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                      Dados do Contrato de Aluguel
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Periodicidade do aluguel
                      </label>
                      <CustomSelect
                        value={rentalBillingPeriod}
                        onChange={(val) => setRentalBillingPeriod(val as RentalBillingPeriod)}
                        placeholder="Selecione..."
                        options={RENTAL_BILLING_PERIOD_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Define se o valor do contrato é pago por semana ou por mês.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contract-value" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {getContractValueLabel(rentalBillingPeriod)}
                      </label>
                      <Input
                        id="contract-value"
                        type="text"
                        inputMode="decimal"
                        placeholder="R$ 0,00"
                        value={contractValueStr}
                        onChange={(e) => setContractValueStr(formatCurrencyInput(e.target.value))}
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="rental-due-day" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Dia de vencimento (1 a 31)
                      </label>
                      <Input
                        id="rental-due-day"
                        type="number"
                        inputMode="numeric"
                        placeholder="Ex: 5"
                        value={rentalDueDayStr}
                        onChange={(e) => setRentalDueDayStr(e.target.value)}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Dia de pagamento do aluguel.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="rental-company" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Nome da locadora — opcional
                      </label>
                      <Input
                        id="rental-company"
                        type="text"
                        placeholder="Ex: Localiza, Movida, Kovi"
                        value={rentalCompany}
                        onChange={(e) => setRentalCompany(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contract-start-date" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Data Início Contrato
                      </label>
                      <Input
                        id="contract-start-date"
                        type="date"
                        value={contractStartDate}
                        onChange={(e) => setContractStartDate(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contract-end-date" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Data Fim Contrato
                      </label>
                      <Input
                        id="contract-end-date"
                        type="date"
                        value={contractEndDate}
                        onChange={(e) => setContractEndDate(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contract-initial-km" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        KM Inicial Contrato
                      </label>
                      <Input
                        id="contract-initial-km"
                        type="number"
                        inputMode="numeric"
                        placeholder="Ex: 50000"
                        value={contractInitialKm}
                        onChange={(e) => setContractInitialKm(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="contract-km-limit" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Franquia de KM (Limite)
                      </label>
                      <Input
                        id="contract-km-limit"
                        type="number"
                        inputMode="numeric"
                        placeholder="Ex: 5000"
                        value={contractKmLimit}
                        onChange={(e) => setContractKmLimit(e.target.value)}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Limite de km incluído no contrato.
                      </p>
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label htmlFor="excess-km-rate" className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Valor do km excedente (R$/km) — opcional
                      </label>
                      <Input
                        id="excess-km-rate"
                        type="text"
                        inputMode="decimal"
                        placeholder="R$ 0,00"
                        value={excessKmRateStr}
                        onChange={(e) => setExcessKmRateStr(formatCurrencyInput(e.target.value))}
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Valor cobrado pela locadora para cada km rodado acima da franquia (opcional).
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row justify-end pt-4 gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setIsFormOpen(false);
                    resetForm();
                  }}
                  className="w-full sm:w-auto"
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={loading} className="w-full sm:w-auto bg-[#F59E0B] hover:bg-[#D97706] text-white">
                  {loading ? 'Salvando...' : editingId ? 'Atualizar Veículo' : 'Salvar Veículo'}
                </Button>
              </div>
            </form>
      </Modal>

      <div className="flex flex-col gap-4">
        {sortedVehicles.map((v) => {
          const metrics = calculateMetrics(v);
          const ownership = resolveVehicleOwnershipType(v);
          const financingSummary = calculateFinancingSummary(v);
          const hasPaidOffPatrimonio =
            ownership === 'paid_off' && typeof v.estimated_value === 'number' && v.estimated_value > 0;
          const hasFinancedPatrimonio =
            ownership === 'financed' && typeof v.estimated_value === 'number' && v.estimated_value > 0;
          const hasAnyPatrimonio = hasPaidOffPatrimonio || hasFinancedPatrimonio;
          const rawDepreciationPct = hasAnyPatrimonio ? getVehicleDepreciationInput(v.id) : '';
          const depreciationPct = hasAnyPatrimonio ? parseDepreciationPercentValue(rawDepreciationPct) : 0;
          const patrimonioProjection = hasAnyPatrimonio
            ? calculateCompoundDepreciationProjection(v.estimated_value!, depreciationPct, 12)
            : null;
          const financedPatrimonioLiquido = hasFinancedPatrimonio
            ? v.estimated_value! - financingSummary.remainingAmount
            : 0;
          const ownershipBadgeClasses =
            ownership === 'financed'
              ? 'bg-orange-50 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400'
              : ownership === 'rented'
                ? 'bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400'
                : 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400';
          return (
            <Card key={v.id} className={`overflow-hidden transition-all duration-200 bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 ${v.status !== 'active' ? 'opacity-75 grayscale-[0.5]' : 'hover:shadow-md'}`}>
              <div 
                className="bg-white dark:bg-gray-900 px-4 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 sm:gap-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors"
                onClick={() => toggleInfo(v.id)}
              >
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className={`p-2 sm:p-3 rounded-xl shadow-sm border ${v.status === 'sold' ? 'bg-red-50 dark:bg-red-900/20 border-red-100 dark:border-red-800' : v.status === 'deactivated' ? 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700' : 'bg-[#F59E0B]/10 border-[#F59E0B]/20'}`}>
                    {v.vehicle_category === 'motorcycle' ? (
                      <Bike className={`h-5 w-5 sm:h-6 sm:w-6 ${v.status === 'sold' ? 'text-red-500 dark:text-red-400' : v.status === 'deactivated' ? 'text-gray-500 dark:text-gray-400' : 'text-[#F59E0B]'}`} />
                    ) : v.vehicle_category === 'truck' ? (
                      <Truck className={`h-5 w-5 sm:h-6 sm:w-6 ${v.status === 'sold' ? 'text-red-500 dark:text-red-400' : v.status === 'deactivated' ? 'text-gray-500 dark:text-gray-400' : 'text-[#F59E0B]'}`} />
                    ) : (
                      <Car className={`h-5 w-5 sm:h-6 sm:w-6 ${v.status === 'sold' ? 'text-red-500 dark:text-red-400' : v.status === 'deactivated' ? 'text-gray-500 dark:text-gray-400' : 'text-[#F59E0B]'}`} />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-0.5 sm:mb-1">
                      <h3 className="font-bold text-base sm:text-lg text-gray-900 dark:text-gray-100 truncate">{v.name}</h3>
                      {expandedId === v.id ? (
                        <ChevronUp className="h-4 w-4 sm:h-5 sm:w-5 text-gray-400 dark:text-gray-500 shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 sm:h-5 sm:w-5 text-gray-400 dark:text-gray-500 shrink-0" />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
                      <span className="bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 px-2 py-1 rounded-md uppercase tracking-wider">{v.plate}</span>
                      <span className="bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 px-2 py-1 rounded-md uppercase tracking-wider">
                        {v.vehicle_category === 'motorcycle' ? 'Moto' : v.vehicle_category === 'truck' ? 'Caminhão' : v.vehicle_category === 'other' ? 'Outro' : 'Carro'}
                      </span>
                      <span className={`px-2 py-1 rounded-md uppercase tracking-wider ${ownershipBadgeClasses}`}>
                        {getVehicleOwnershipLabel(ownership)}
                      </span>
                      {isElectricVehicle(v) && (
                        <span className="inline-flex items-center gap-1 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 px-2 py-1 rounded-md uppercase tracking-wider">
                          <Zap className="h-3 w-3" />
                          Elétrico
                        </span>
                      )}
                      {v.status === 'sold' && <span className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-2 py-1 rounded-md uppercase tracking-wider">Vendido</span>}
                      {v.status === 'deactivated' && <span className="bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 px-2 py-1 rounded-md uppercase tracking-wider">Desativado</span>}
                    </div>
                    {ownership === 'financed' && financingSummary.hasData && (
                      <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-300">
                        <span className="font-semibold">
                          {financingSummary.remainingInstallments === 0
                            ? 'Financiamento quitado'
                            : `${financingSummary.remainingInstallments} ${financingSummary.remainingInstallments === 1 ? 'parcela restante' : 'parcelas restantes'}`}
                        </span>
                        {!(hasFinancedPatrimonio && expandedId === v.id) && (
                          <>
                            <span className="mx-1.5 text-gray-400">•</span>
                            <span>
                              Falta pagar: <span className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(financingSummary.remainingAmount)}</span>
                            </span>
                          </>
                        )}
                      </p>
                    )}
                    {hasPaidOffPatrimonio && expandedId !== v.id && (
                      <p
                        data-testid={`vehicle-patrimonio-summary-${v.id}`}
                        className="mt-1 text-xs text-gray-600 dark:text-gray-300 tabular-nums truncate"
                      >
                        Patrimônio{' '}
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(v.estimated_value!)}
                        </span>{' '}
                        <span className="text-gray-500 dark:text-gray-400">
                          {formatDepreciationRateShort(depreciationPct)}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
                
                <div className="flex items-center gap-2 self-end sm:self-auto" onClick={(e) => e.stopPropagation()}>
                  {v.type === 'rented' && (
                    <Button variant="outline" size="icon" onClick={() => handleOpenRenew(v)} className="text-[#059568] border-[#059568]/20 hover:bg-[#059568]/10 dark:text-[#10B981] dark:border-[#10B981]/20 dark:hover:bg-[#10B981]/10" title="Renovar Contrato">
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                  )}
                  <Button variant="outline" size="icon" onClick={() => handleEdit(v)} className="text-[#F59E0B] border-[#F59E0B]/20 hover:bg-[#F59E0B]/10 dark:text-[#FBBF24] dark:border-[#FBBF24]/20 dark:hover:bg-[#FBBF24]/10" title="Editar">
                    <Edit2 className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="icon" onClick={() => confirmDelete(v.id)} className="text-red-500 border-red-200 hover:bg-red-50 dark:text-red-400 dark:border-red-900/50 dark:hover:bg-red-900/20" title="Excluir">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              
              {expandedId === v.id && (
                <CardContent className="p-6 animate-in fade-in slide-in-from-top-2 duration-200 bg-gray-50/50 dark:bg-gray-800/20 border-t border-gray-100 dark:border-gray-800">
                  {/* Section: Financeiro */}
                  <div className="mb-8">
                    <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#059568] dark:bg-[#10B981]"></span>
                      Financeiro
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
                        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">Saldo</p>
                        <p className={`font-bold text-2xl ${metrics.lucroLiquido >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]'}`}>
                          {formatCurrency(metrics.lucroLiquido)}
                        </p>
                      </div>
                      <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
                        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">Receitas</p>
                        <p className="font-semibold text-xl text-[#059568] dark:text-[#10B981]">{formatCurrency(metrics.totalReceitas)}</p>
                      </div>
                      <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
                        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-2">Despesas</p>
                        <p className="font-semibold text-xl text-[#EF4444] dark:text-[#F87171]">{formatCurrency(metrics.totalDespesas)}</p>
                      </div>
                    </div>
                  </div>

          {/* Section: Histórico de Contratos */}
          {v.type === 'rented' && metrics.contracts && metrics.contracts.length > 0 && (
            <div className="mb-8">
              <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-indigo-500 dark:bg-indigo-400"></span>
                Histórico de Contratos
              </h4>
              <div className="space-y-3">
                {metrics.contracts.map((contract, idx) => (
                  <div key={contract.id} className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="font-bold text-gray-900 dark:text-gray-100">{contract.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {contract.start_date.split('-').reverse().join('/')} até {contract.end_date ? contract.end_date.split('-').reverse().join('/') : 'Atual'}
                      </p>
                    </div>
                    <div className="flex items-center gap-6">
                      <div>
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Receitas</p>
                        <p className="font-semibold text-sm text-[#059568] dark:text-[#10B981]">{formatCurrency(contract.receitas)}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Despesas</p>
                        <p className="font-semibold text-sm text-[#EF4444] dark:text-[#F87171]">{formatCurrency(contract.despesas)}</p>
                      </div>
                      <div className="bg-gray-50 dark:bg-gray-800/50 px-3 py-2 rounded-lg border border-gray-100 dark:border-gray-700">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Saldo</p>
                        <p className={`font-bold text-sm ${contract.saldo >= 0 ? 'text-[#059568] dark:text-[#10B981]' : 'text-[#EF4444] dark:text-[#F87171]'}`}>
                          {formatCurrency(contract.saldo)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

                  {/* Section: Turnos e Desempenho */}
                  <PremiumLockedOverlay
                    user={user}
                    onUnlock={() => { setPremiumFeatureName('Desempenho em Turnos'); setIsPremiumModalOpen(true); }}
                  >
                    <div className="mb-8">
                      <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-indigo-500 dark:bg-indigo-400"></span>
                        Desempenho em Turnos (Trabalho)
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-xl border border-indigo-100 dark:border-indigo-800/50">
                          <p className="text-xs font-medium text-indigo-600/80 dark:text-indigo-400/80 mb-1">Horas Trabalhadas</p>
                          <p className="font-bold text-lg text-indigo-700 dark:text-indigo-300">
                            {Math.floor(metrics.shiftHours)}h {Math.round((metrics.shiftHours % 1) * 60)}m
                          </p>
                        </div>
                        <div className="bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-xl border border-indigo-100 dark:border-indigo-800/50">
                          <p className="text-xs font-medium text-indigo-600/80 dark:text-indigo-400/80 mb-1">Ganho por Hora</p>
                          <p className="font-bold text-lg text-indigo-700 dark:text-indigo-300">
                            {formatCurrency(metrics.shiftGanhoHora)}/h
                          </p>
                        </div>
                        <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">KM em Turnos</p>
                          <p className="font-semibold text-gray-900 dark:text-gray-100">{Math.round(metrics.shiftOdometer).toLocaleString('pt-BR')} km</p>
                        </div>
                        <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
                            {isElectricVehicle(v) ? 'Custo Energia Estimado' : 'Custo Combustível Estimado'}
                          </p>
                          <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(metrics.shiftEstimatedFuelCost)}</p>
                        </div>
                      </div>
                    </div>
                  </PremiumLockedOverlay>

                  {/* Section: Dados de Posse (Quitado / Financiado) */}
                  {ownership === 'paid_off' && (hasPaidOffPatrimonio || v.purchase_date) && (
                    <div className="mb-8">
                      <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-500 dark:bg-blue-400"></span>
                        Veículo Quitado
                      </h4>
                      {hasPaidOffPatrimonio && patrimonioProjection ? (
                        <div
                          data-testid={`vehicle-patrimonio-card-${v.id}`}
                          className="rounded-xl border border-blue-100 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                              Patrimônio estimado
                            </span>
                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`depreciation-pct-${v.id}`}
                                className="text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap"
                              >
                                Depreciação/mês (%)
                              </label>
                              <Input
                                id={`depreciation-pct-${v.id}`}
                                data-testid={`vehicle-depreciation-input-${v.id}`}
                                type="text"
                                inputMode="decimal"
                                value={rawDepreciationPct}
                                onChange={(e) => setVehicleDepreciationInput(v.id, e.target.value)}
                                className="w-16 h-8 px-2 text-xs text-right bg-white dark:bg-gray-900"
                              />
                              <button
                                type="button"
                                data-testid={`vehicle-depreciation-zero-${v.id}`}
                                onClick={() => setVehicleDepreciationInput(v.id, '0')}
                                className="h-8 px-2.5 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
                              >
                                Zerar
                              </button>
                            </div>
                          </div>

                          <div className={`grid grid-cols-2 ${v.purchase_date ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3 tabular-nums`}>
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Valor atual estimado</p>
                              <p
                                data-testid={`vehicle-patrimonio-atual-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-gray-900 dark:text-gray-100"
                              >
                                {formatCurrency(patrimonioProjection.currentValue)}
                              </p>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Depreciação no mês</p>
                              <p
                                data-testid={`vehicle-patrimonio-mes-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-amber-700 dark:text-amber-400"
                              >
                                {formatCurrency(patrimonioProjection.monthlyDepreciation)}
                              </p>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Em 12 meses</p>
                              <p
                                data-testid={`vehicle-patrimonio-12m-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-blue-700 dark:text-blue-300"
                              >
                                {formatCurrency(patrimonioProjection.projectedValue12Months)}
                              </p>
                            </div>
                            {v.purchase_date && (
                              <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Data de Compra</p>
                                <p className="font-semibold text-sm sm:text-base text-gray-900 dark:text-gray-100">
                                  {v.purchase_date.split('-').reverse().join('/')}
                                </p>
                              </div>
                            )}
                          </div>

                          <p className="text-xs leading-snug text-gray-500 dark:text-gray-400">
                            Estimativa sobre o valor que cai mês a mês: não é lançamento, não altera o saldo e o valor real de mercado pode ser diferente.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                          {v.purchase_date && (
                            <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Data de Compra</p>
                              <p className="font-semibold text-gray-900 dark:text-gray-100">{v.purchase_date.split('-').reverse().join('/')}</p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {ownership === 'financed' && (financingSummary.hasData || hasFinancedPatrimonio) && (
                    <div className="mb-8 space-y-4">
                      <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-orange-500 dark:bg-orange-400"></span>
                        Financiamento
                      </h4>
                      {financingSummary.hasData && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                          <div className="bg-orange-50 dark:bg-orange-900/20 p-4 rounded-xl border border-orange-100 dark:border-orange-800/50">
                            <p className="text-xs font-medium text-orange-700/80 dark:text-orange-400/80 mb-1">Parcelas Restantes</p>
                            <p className="font-bold text-lg text-orange-700 dark:text-orange-300">
                              {financingSummary.remainingInstallments} / {financingSummary.totalInstallments}
                            </p>
                          </div>
                          {!hasFinancedPatrimonio && (
                            <div className="bg-orange-50 dark:bg-orange-900/20 p-4 rounded-xl border border-orange-100 dark:border-orange-800/50">
                              <p className="text-xs font-medium text-orange-700/80 dark:text-orange-400/80 mb-1">Total Restante</p>
                              <p className="font-bold text-lg text-orange-700 dark:text-orange-300">
                                {formatCurrency(financingSummary.remainingAmount)}
                              </p>
                            </div>
                          )}
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Valor da Parcela</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(financingSummary.installmentValue)}</p>
                          </div>
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Vencimento</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">
                              {financingSummary.dueDay ? `Dia ${financingSummary.dueDay}` : '-'}
                            </p>
                          </div>
                          {v.down_payment !== undefined && (
                            <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Entrada</p>
                              <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(v.down_payment)}</p>
                            </div>
                          )}
                          {v.total_vehicle_value !== undefined && (
                            <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Valor Total</p>
                              <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(v.total_vehicle_value)}</p>
                            </div>
                          )}
                        </div>
                      )}

                      {hasFinancedPatrimonio && patrimonioProjection && (
                        <div
                          data-testid={`vehicle-patrimonio-card-${v.id}`}
                          className="rounded-xl border border-orange-200/70 dark:border-orange-900/50 bg-orange-50/40 dark:bg-orange-950/15 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                              Patrimônio estimado
                            </span>
                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`depreciation-pct-${v.id}`}
                                className="text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap"
                              >
                                Depreciação/mês (%)
                              </label>
                              <Input
                                id={`depreciation-pct-${v.id}`}
                                data-testid={`vehicle-depreciation-input-${v.id}`}
                                type="text"
                                inputMode="decimal"
                                value={rawDepreciationPct}
                                onChange={(e) => setVehicleDepreciationInput(v.id, e.target.value)}
                                className="w-16 h-8 px-2 text-xs text-right bg-white dark:bg-gray-900"
                              />
                              <button
                                type="button"
                                data-testid={`vehicle-depreciation-zero-${v.id}`}
                                onClick={() => setVehicleDepreciationInput(v.id, '0')}
                                className="h-8 px-2.5 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
                              >
                                Zerar
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Valor estimado</p>
                              <p
                                data-testid={`vehicle-patrimonio-atual-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-gray-900 dark:text-gray-100"
                              >
                                {formatCurrency(patrimonioProjection.currentValue)}
                              </p>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-orange-200/70 dark:border-orange-900/40">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Falta pagar</p>
                              <p
                                data-testid={`vehicle-patrimonio-divida-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-orange-700 dark:text-orange-300"
                              >
                                {formatCurrency(financingSummary.remainingAmount)}
                              </p>
                            </div>
                            <div
                              className={`p-3 rounded-xl border ${
                                financedPatrimonioLiquido < 0
                                  ? 'bg-red-50/70 dark:bg-red-950/25 border-red-200 dark:border-red-800/60'
                                  : 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200/70 dark:border-emerald-800/50'
                              }`}
                            >
                              <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">Patrimônio líquido</p>
                              <p
                                data-testid={`vehicle-patrimonio-liquido-${v.id}`}
                                className={`font-bold text-sm sm:text-base ${
                                  financedPatrimonioLiquido < 0
                                    ? 'text-[#EF4444] dark:text-[#F87171]'
                                    : 'text-[#059568] dark:text-[#10B981]'
                                }`}
                              >
                                {formatCurrency(financedPatrimonioLiquido)}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5 tabular-nums">
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Depreciação no mês</p>
                              <p
                                data-testid={`vehicle-patrimonio-mes-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-amber-700 dark:text-amber-400"
                              >
                                {formatCurrency(patrimonioProjection.monthlyDepreciation)}
                              </p>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-3 rounded-xl border border-gray-200 dark:border-gray-800">
                              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Valor em 12 meses</p>
                              <p
                                data-testid={`vehicle-patrimonio-12m-${v.id}`}
                                className="font-semibold text-sm sm:text-base text-blue-700 dark:text-blue-300"
                              >
                                {formatCurrency(patrimonioProjection.projectedValue12Months)}
                              </p>
                            </div>
                          </div>

                          <p className="text-xs leading-snug text-gray-500 dark:text-gray-400">
                            Estimativa de patrimônio: não é lançamento, não altera o saldo e não é somada aos Relatórios nem à Calculadora (lá entra só a parcela). O valor real de mercado pode ser diferente.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Section: Contrato */}
                  {v.type === 'rented' && (
                    <div className="mb-8">
                      <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-500 dark:bg-blue-400"></span>
                        Contrato de Aluguel
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-xl border border-blue-100 dark:border-blue-800/50">
                          <p className="text-xs font-medium text-blue-600/80 dark:text-blue-400/80 mb-1">Dias Restantes</p>
                          <p className="font-bold text-lg text-blue-700 dark:text-blue-300">{getDaysRemaining(v.contract_end_date)} dias</p>
                        </div>
                        <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-xl border border-blue-100 dark:border-blue-800/50">
                          <p className="text-xs font-medium text-blue-600/80 dark:text-blue-400/80 mb-1">KM Restante</p>
                          <p className="font-bold text-lg text-blue-700 dark:text-blue-300">
                            {v.contract_km_limit ? Math.round((v.contract_km_limit - (metrics.lastOdometer - (v.contract_initial_km || v.initial_odometer)))).toLocaleString('pt-BR') : '-'} km
                          </p>
                        </div>
                        <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Franquia de KM</p>
                          <p className="font-semibold text-gray-900 dark:text-gray-100">{v.contract_km_limit ? Math.round(v.contract_km_limit).toLocaleString('pt-BR') : '-'} km</p>
                        </div>
                        <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">KM Inicial Contrato</p>
                          <p className="font-semibold text-gray-900 dark:text-gray-100">{v.contract_initial_km ? Math.round(v.contract_initial_km).toLocaleString('pt-BR') : '-'}</p>
                        </div>
                        {v.rental_billing_period && (
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Periodicidade</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">{getRentalBillingPeriodLabel(v.rental_billing_period)}</p>
                          </div>
                        )}
                        {v.rental_due_day !== undefined && (
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Vencimento</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">Dia {v.rental_due_day}</p>
                          </div>
                        )}
                        {v.excess_km_rate !== undefined && (
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">KM Excedente</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(v.excess_km_rate)}/km</p>
                          </div>
                        )}
                        {v.rental_company && (
                          <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Locadora</p>
                            <p className="font-semibold text-gray-900 dark:text-gray-100">{v.rental_company}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Section: Uso e Consumo */}
                  <div>
                    <h4 className="text-sm font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-purple-500 dark:bg-purple-400"></span>
                      Uso e Consumo
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Último Odômetro</p>
                        <p className="font-semibold text-gray-900 dark:text-gray-100">{Math.round(metrics.lastOdometer).toLocaleString('pt-BR')}</p>
                      </div>
                      <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">KM Rodado</p>
                        <p className="font-semibold text-gray-900 dark:text-gray-100">{Math.round(metrics.kmRodado).toLocaleString('pt-BR')} km</p>
                      </div>
                      <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Média Consumo</p>
                        <p className="font-semibold text-gray-900 dark:text-gray-100">
                          {metrics.mediaKmL} {isElectricVehicle(v) ? 'km/kWh' : 'km/l'}
                        </p>
                        {Object.entries(metrics.consumptionByFuelType).map(([type, data]) => {
                          if (data.litros > 0 && data.km > 0 && type !== 'unknown') {
                            const avg = (data.km / data.litros).toFixed(2);
                            const unit = isElectricFuel(type) ? 'km/kWh' : 'km/l';
                            const label = formatFuelTypeLabel(type as FuelType);
                            return (
                              <p key={type} className="text-[10px] text-gray-500 dark:text-gray-400 mt-1">
                                {label === '-' ? type : label}: {avg} {unit}
                              </p>
                            );
                          }
                          return null;
                        })}
                      </div>
                      <div className="bg-white dark:bg-gray-900 p-4 rounded-xl border border-gray-200 dark:border-gray-800">
                        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
                          {isElectricVehicle(v) ? 'Gasto com Recargas' : 'Gasto Combustível'}
                        </p>
                        <p className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(metrics.totalCombustivel)}</p>
                        {isElectricVehicle(v) && v.home_energy_rate !== undefined && v.home_energy_rate > 0 && (
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
                            Tarifa casa: {formatCurrency(v.home_energy_rate)}/kWh
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Discrete insurance discovery card inside expanded view when own active vehicle has no active insurance */}
                  {isVehicleEligibleForInsurance(v) && !getActiveInsuranceForVehicle(insurances, v.id) && (
                    <div
                      data-testid={`vehicle-no-insurance-card-${v.id}`}
                      className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-gray-900/60 px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2 text-gray-600 dark:text-gray-300 min-w-0">
                        <Shield className="h-4 w-4 text-gray-400 shrink-0" />
                        <span className="truncate">Sem seguro cadastrado</span>
                      </div>
                      {onOpenInsuranceForVehicle && (
                        <button
                          type="button"
                          onClick={() => onOpenInsuranceForVehicle(v.id)}
                          className="font-semibold text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300 cursor-pointer shrink-0"
                          data-testid={`vehicle-register-insurance-btn-${v.id}`}
                        >
                          Cadastrar
                        </button>
                      )}
                    </div>
                  )}
                </CardContent>
              )}
            </Card>
          );
        })}
        
        {vehicles.length === 0 && (
          <div className="py-12 text-center text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-900 rounded-xl border border-dashed dark:border-gray-800">
            Nenhum veículo cadastrado ainda.
          </div>
        )}
      </div>

      <Modal
        isOpen={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title="Confirmar Exclusão"
      >
        <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
          Tem certeza que deseja excluir este veículo? Os lançamentos realizados nunca são apagados, apenas perdem o vínculo.
        </p>
        {futurePlannedForDeletingVehicle.length > 0 && (
          <label className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 p-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              data-testid="delete-future-planned-checkbox"
              checked={deleteFuturePlanned}
              onChange={(e) => setDeleteFuturePlanned(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#F59E0B]"
            />
            <span className="text-amber-900 dark:text-amber-200">
              Excluir também{' '}
              <strong>
                {futurePlannedForDeletingVehicle.length}{' '}
                {futurePlannedForDeletingVehicle.length === 1
                  ? 'lançamento previsto futuro'
                  : 'lançamentos previstos futuros'}
              </strong>{' '}
              deste veículo.
            </span>
          </label>
        )}
        <div className="flex flex-col sm:flex-row justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleteModalOpen(false)} className="w-full sm:w-auto">
            Cancelar
          </Button>
          <Button variant="destructive" onClick={handleDelete} className="w-full sm:w-auto">
            Confirmar Exclusão
          </Button>
        </div>
      </Modal>

      <Modal
        isOpen={renewModalOpen}
        onClose={() => {
          setRenewModalOpen(false);
          setErrorMsg('');
        }}
        title={`Renovar Contrato - ${renewingVehicle?.name}`}
        className="max-w-lg"
      >
        <form onSubmit={handleRenewSubmit} className="space-y-6">
          {errorMsg && (
            <div className="p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-sm rounded-lg border border-red-100 dark:border-red-800/50">
              {errorMsg}
            </div>
          )}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Novo Valor do Contrato</label>
              <Input
                type="text"
                inputMode="decimal"
                placeholder="R$ 0,00"
                value={renewContractValueStr}
                onChange={(e) => setRenewContractValueStr(formatCurrencyInput(e.target.value))}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Nova Data Início</label>
              <Input
                type="date"
                value={renewStartDate}
                onChange={(e) => setRenewStartDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Nova Data Fim</label>
              <Input
                type="date"
                value={renewEndDate}
                onChange={(e) => setRenewEndDate(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Novo KM Inicial do Contrato</label>
              <Input
                type="number"
                inputMode="numeric"
                placeholder="Ex: 50000"
                value={renewInitialKm}
                onChange={(e) => setRenewInitialKm(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Nova Franquia de KM (Limite)</label>
              <Input
                type="number"
                inputMode="numeric"
                placeholder="Ex: 5000"
                value={renewContractKmLimit}
                onChange={(e) => setRenewContractKmLimit(e.target.value)}
              />
            </div>
          </div>
          
          <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">O KM inicial foi preenchido automaticamente com o último odômetro registrado.</p>
          <div className="flex items-center space-x-2 pt-2">
            <input
              type="checkbox"
              id="addRemainingKm"
              checked={addRemainingKm}
              onChange={(e) => setAddRemainingKm(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-[#F59E0B] focus:ring-[#F59E0B] dark:bg-gray-700"
            />
            <label htmlFor="addRemainingKm" className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Somar KM restante do contrato anterior ao novo contrato?
            </label>
          </div>
          <div className="flex flex-col sm:flex-row justify-end pt-4 gap-2">
            <Button type="button" variant="outline" onClick={() => setRenewModalOpen(false)} className="w-full sm:w-auto">
              Cancelar
            </Button>
            <Button type="submit" disabled={loading} className="w-full sm:w-auto bg-[#F59E0B] hover:bg-[#D97706] text-white">
              {loading ? 'Salvando...' : 'Confirmar Renovação'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(insurancePromptVehicle)}
        onClose={() => setInsurancePromptVehicle(null)}
        title="Tem seguro deste veículo?"
        className="max-w-sm"
      >
        <div className="space-y-4" data-testid="new-vehicle-insurance-prompt">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400">
              <Shield className="h-5 w-5" />
            </div>
            <p className="text-xs leading-relaxed text-gray-600 dark:text-gray-300">
              Veículo salvo! Se <strong>{insurancePromptVehicle?.name}</strong> tiver seguro, você pode cadastrar agora (opcional) para gerar o previsto mensal e somar no custo de ter o veículo.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInsurancePromptVehicle(null)}
              data-testid="insurance-prompt-later-btn"
            >
              Depois
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const targetId = insurancePromptVehicle?.id;
                setInsurancePromptVehicle(null);
                if (targetId && onOpenInsuranceForVehicle) {
                  onOpenInsuranceForVehicle(targetId);
                }
              }}
              className="bg-[#F59E0B] hover:bg-[#D97706] text-white"
              data-testid="insurance-prompt-register-btn"
            >
              Cadastrar agora
            </Button>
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
