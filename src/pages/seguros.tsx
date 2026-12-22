import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteField,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Calendar,
  Car,
  CheckCircle2,
  Edit2,
  Plus,
  Shield,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { db } from '@/lib/firebase';
import { sanitizeInsuranceInput, sanitizeLancamentoInput } from '@/lib/firestoreHelpers';
import {
  enqueueOfflineInsuranceDelete,
  enqueueOfflineItem,
  enqueueOfflineLancamentoDeletes,
  generateOfflineDocId,
  isNetworkOnline,
  isOfflineNetworkError,
  OfflineEnsureCategory,
  upsertOfflineInsuranceUpdate,
  upsertOfflineLancamentoUpdate,
} from '@/lib/offlineStore';
import { getLocalTodayStr, resolveClampedDueDate } from '@/lib/plannedTransactions';
import {
  buildInsuranceEntryObservation,
  countDueDatesInPolicyPeriod,
  findInsuranceCategory,
  formatInsuranceBillingSummary,
  formatInsuranceRenewalText,
  generateMissingPlannedInsuranceEntries,
  getFuturePlannedLancamentosForInsurance,
  getInsuranceMonthlyAmount,
  getInsuranceRenewalAlerts,
  INSURANCE_CATEGORY_NAME,
  MAX_INSURANCE_INSTALLMENTS,
  RENEWAL_TAB_ALERT_DAYS,
  validateInsuranceDraft,
} from '@/lib/vehicleInsurance';
import {
  Categoria,
  InsuranceBillingType,
  Lancamento,
  User,
  Vehicle,
  VehicleInsurance,
} from '@/types';
import { formatCurrency, formatCurrencyInput, parseCurrency, parseLocalDate } from '@/lib/utils';
import { isVehicleEligibleForInsurance, resolveVehicleOwnershipType } from '@/lib/vehicleOwnership';
import { notifyFinancePatch, showAppToast } from '@/lib/appFeedback';

const Label: React.FC<React.LabelHTMLAttributes<HTMLLabelElement>> = ({
  className = '',
  ...props
}) => (
  <label
    className={`block font-medium text-slate-700 dark:text-slate-200 ${className}`}
    {...props}
  />
);

function formatDate(dateStr: string): string {
  if (!dateStr) return '—';
  const d = parseLocalDate(dateStr.slice(0, 10));
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export interface SegurosPageProps {
  user: User;
  vehicles: Vehicle[];
  categorias: Categoria[];
  lancamentos: Lancamento[];
  insurances: VehicleInsurance[];
  refetch: () => void;
  preselectedVehicleId?: string | null;
  onPreselectedVehicleConsumed?: () => void;
  forceOpenAdd?: boolean;
  onForceOpenAddReset?: () => void;
}

interface InsuranceFormState {
  vehicle_id: string;
  insurer: string;
  billing_type: InsuranceBillingType;
  monthly_amount: string;
  annual_total: string;
  installment_value: string;
  installments_count: string;
  due_day: string;
  start_date: string;
  end_date: string;
}

function buildEmptyForm(defaultVehicleId: string = ''): InsuranceFormState {
  const today = getLocalTodayStr();
  const dueDay = Number(today.slice(8, 10)) || 10;
  return {
    vehicle_id: defaultVehicleId,
    insurer: '',
    billing_type: 'monthly_recurring',
    monthly_amount: '',
    annual_total: '',
    installment_value: '',
    installments_count: '12',
    due_day: String(dueDay),
    start_date: today,
    end_date: '',
  };
}

function buildEditForm(insurance: VehicleInsurance): InsuranceFormState {
  const isInstallments = insurance.billing_type === 'annual_installments';
  const count =
    isInstallments && insurance.installments_count
      ? Math.min(MAX_INSURANCE_INSTALLMENTS, Math.max(1, Math.trunc(insurance.installments_count)))
      : 12;
  const totalValue = isInstallments ? Number(insurance.annual_total) || 0 : 0;
  const perInstallment = isInstallments && totalValue > 0 ? getInsuranceMonthlyAmount(insurance) : 0;

  return {
    vehicle_id: insurance.vehicle_id,
    insurer: insurance.insurer,
    billing_type: insurance.billing_type,
    monthly_amount:
      !isInstallments && insurance.monthly_amount && insurance.monthly_amount > 0
        ? formatCurrency(insurance.monthly_amount)
        : '',
    annual_total: totalValue > 0 ? formatCurrency(totalValue) : '',
    installment_value: perInstallment > 0 ? formatCurrency(perInstallment) : '',
    installments_count: String(count),
    due_day: String(insurance.due_day || 10),
    start_date: (insurance.start_date || getLocalTodayStr()).slice(0, 10),
    end_date: (insurance.end_date || '').slice(0, 10),
  };
}

function parseLocaleNumber(raw: string): number {
  const normalized = (raw || '').trim().replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : NaN;
}

function buildEnsureInsuranceCategory(
  userId: string,
  categorias: Categoria[],
): { categoria: Categoria; ensureCategory?: OfflineEnsureCategory } {
  const existing = findInsuranceCategory(categorias);
  if (existing) return { categoria: existing };
  const docId = `${userId}_default_seguro`;
  const nowIso = new Date().toISOString();
  const fallbackCat: Categoria = {
    id: docId,
    user_id: userId,
    nome: INSURANCE_CATEGORY_NAME,
    tipo: 'despesa',
    is_system_default: true,
    is_deductible: true,
    created_at: nowIso,
  };
  return {
    categoria: fallbackCat,
    ensureCategory: {
      docId,
      payload: {
        user_id: userId,
        nome: INSURANCE_CATEGORY_NAME,
        tipo: 'despesa',
        is_system_default: true,
        is_deductible: true,
      },
      displayCategoria: fallbackCat,
    },
  };
}

export function SegurosPage({
  user,
  vehicles,
  categorias,
  lancamentos,
  insurances,
  refetch,
  preselectedVehicleId,
  onPreselectedVehicleConsumed,
  forceOpenAdd = false,
  onForceOpenAddReset,
}: SegurosPageProps) {
  const todayStr = getLocalTodayStr();
  const eligibleVehicles = useMemo(
    () => vehicles.filter((v) => isVehicleEligibleForInsurance(v, todayStr)),
    [vehicles, todayStr],
  );
  const hasOnlyRentedVehicles = useMemo(
    () =>
      eligibleVehicles.length === 0 &&
      vehicles.some(
        (v) => (v.status === 'active' || !v.status) && resolveVehicleOwnershipType(v) === 'rented',
      ),
    [eligibleVehicles.length, vehicles],
  );
  const vehiclesById = useMemo(
    () => new Map(vehicles.map((v) => [v.id, v])),
    [vehicles],
  );

  // Mirror server insurances locally so create/edit/end/delete reflect immediately
  // without waiting for a tab switch or slow refetch.
  const [displayInsurances, setDisplayInsurances] = useState<VehicleInsurance[]>(insurances);
  useEffect(() => {
    setDisplayInsurances(insurances);
  }, [insurances]);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingInsurance, setEditingInsurance] = useState<VehicleInsurance | null>(null);
  const [form, setForm] = useState<InsuranceFormState>(() =>
    buildEmptyForm(eligibleVehicles[0]?.id || ''),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [endingTarget, setEndingTarget] = useState<VehicleInsurance | null>(null);
  const [isEnding, setIsEnding] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<VehicleInsurance | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const activeInsurances = useMemo(
    () => displayInsurances.filter((i) => i.status === 'active'),
    [displayInsurances],
  );
  const endedInsurances = useMemo(
    () => displayInsurances.filter((i) => i.status === 'ended'),
    [displayInsurances],
  );

  const renewalAlerts = useMemo(
    () => getInsuranceRenewalAlerts(displayInsurances, vehicles, todayStr, RENEWAL_TAB_ALERT_DAYS),
    [displayInsurances, vehicles, todayStr],
  );

  useEffect(() => {
    if (forceOpenAdd || preselectedVehicleId) {
      const preselectedEligible =
        preselectedVehicleId && eligibleVehicles.some((v) => v.id === preselectedVehicleId)
          ? preselectedVehicleId
          : '';
      const targetVehId = preselectedEligible || eligibleVehicles[0]?.id || '';
      setEditingInsurance(null);
      setForm(buildEmptyForm(targetVehId));
      setFormError(null);
      setIsFormOpen(true);
      onForceOpenAddReset?.();
      onPreselectedVehicleConsumed?.();
    }
  }, [
    forceOpenAdd,
    preselectedVehicleId,
    eligibleVehicles,
    onForceOpenAddReset,
    onPreselectedVehicleConsumed,
  ]);

  const openNewForm = (vehicleId?: string) => {
    setFeedback(null);
    setEditingInsurance(null);
    const preferredEligible =
      vehicleId && eligibleVehicles.some((v) => v.id === vehicleId) ? vehicleId : '';
    setForm(buildEmptyForm(preferredEligible || eligibleVehicles[0]?.id || ''));
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (insurance: VehicleInsurance) => {
    setFeedback(null);
    setEditingInsurance(insurance);
    setForm(buildEditForm(insurance));
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    if (isSaving) return;
    setIsFormOpen(false);
    setEditingInsurance(null);
    setFormError(null);
  };

  const parsedInstallmentsCount = useMemo(() => {
    const raw = Math.trunc(parseLocaleNumber(form.installments_count));
    if (!Number.isFinite(raw) || raw < 1) return null;
    return Math.min(MAX_INSURANCE_INSTALLMENTS, raw);
  }, [form.installments_count]);

  const previewInstallmentAmount = useMemo(() => {
    if (form.billing_type !== 'annual_installments') return null;
    const total = parseCurrency(form.annual_total);
    if (total <= 0 || !parsedInstallmentsCount) return null;
    return Math.round((total / parsedInstallmentsCount) * 100) / 100;
  }, [form.billing_type, form.annual_total, parsedInstallmentsCount]);

  const previewMonthlyPeriodTotal = useMemo(() => {
    if (form.billing_type !== 'monthly_recurring') return null;
    const monthly = parseCurrency(form.monthly_amount);
    if (monthly <= 0) return null;
    const dueDay = Math.trunc(parseLocaleNumber(form.due_day)) || 10;
    const count = countDueDatesInPolicyPeriod(form.start_date, form.end_date, dueDay);
    if (!count || count <= 0) return null;
    return {
      count,
      total: Math.round(monthly * count * 100) / 100,
    };
  }, [form.billing_type, form.monthly_amount, form.start_date, form.end_date, form.due_day]);

  const handleTotalChange = (raw: string) => {
    const maskedTotal = formatCurrencyInput(raw);
    const totalNum = parseCurrency(maskedTotal);
    setForm((f) => {
      const count = Math.trunc(parseLocaleNumber(f.installments_count));
      const nextInstallment =
        totalNum > 0 && Number.isFinite(count) && count >= 1
          ? formatCurrency(Math.round((totalNum / Math.min(MAX_INSURANCE_INSTALLMENTS, count)) * 100) / 100)
          : '';
      return {
        ...f,
        annual_total: maskedTotal,
        installment_value: nextInstallment,
      };
    });
  };

  const handleInstallmentCountChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 3);
    setForm((f) => {
      const count = Math.trunc(Number(digitsOnly));
      const totalNum = parseCurrency(f.annual_total);
      const installmentNum = parseCurrency(f.installment_value);
      let nextInstallment = f.installment_value;
      let nextTotal = f.annual_total;
      if (Number.isFinite(count) && count >= 1 && count <= MAX_INSURANCE_INSTALLMENTS) {
        if (totalNum > 0) {
          nextInstallment = formatCurrency(Math.round((totalNum / count) * 100) / 100);
        } else if (installmentNum > 0) {
          nextTotal = formatCurrency(Math.round(installmentNum * count * 100) / 100);
        }
      }
      return {
        ...f,
        installments_count: digitsOnly,
        installment_value: nextInstallment,
        annual_total: nextTotal,
      };
    });
  };

  const handleInstallmentValueChange = (raw: string) => {
    const maskedInstallment = formatCurrencyInput(raw);
    const installmentNum = parseCurrency(maskedInstallment);
    setForm((f) => {
      const count = Math.trunc(parseLocaleNumber(f.installments_count));
      const nextTotal =
        installmentNum > 0 && Number.isFinite(count) && count >= 1
          ? formatCurrency(Math.round(installmentNum * Math.min(MAX_INSURANCE_INSTALLMENTS, count) * 100) / 100)
          : '';
      return {
        ...f,
        installment_value: maskedInstallment,
        annual_total: nextTotal,
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFeedback(null);

    const draft = {
      vehicle_id: form.vehicle_id,
      insurer: form.insurer.trim(),
      billing_type: form.billing_type,
      monthly_amount:
        form.billing_type === 'monthly_recurring' ? parseCurrency(form.monthly_amount) : undefined,
      annual_total:
        form.billing_type === 'annual_installments' ? parseCurrency(form.annual_total) : undefined,
      installments_count:
        form.billing_type === 'annual_installments'
          ? Math.trunc(parseLocaleNumber(form.installments_count))
          : undefined,
      due_day: Math.trunc(parseLocaleNumber(form.due_day)),
      start_date: form.start_date.trim(),
      end_date: form.end_date.trim() || undefined,
    };

    const validationError = validateInsuranceDraft(draft);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSaving(true);
    try {
      const sanitizedPayload = sanitizeInsuranceInput({
        user_id: user.id,
        vehicle_id: draft.vehicle_id,
        insurer: draft.insurer,
        billing_type: draft.billing_type,
        monthly_amount: draft.monthly_amount,
        annual_total: draft.annual_total,
        installments_count: draft.installments_count,
        due_day: draft.due_day,
        start_date: draft.start_date,
        end_date: draft.end_date,
        status: editingInsurance?.status || 'active',
        ended_at: editingInsurance?.ended_at,
      });

      const { categoria: insuranceCat, ensureCategory } = buildEnsureInsuranceCategory(user.id, categorias);
      const catsForGen = findInsuranceCategory(categorias) ? categorias : [...categorias, insuranceCat];
      const vehicleName = vehiclesById.get(draft.vehicle_id)?.name;

      if (!editingInsurance) {
        const newDocId = isNetworkOnline()
          ? doc(collection(db, 'insurances')).id
          : generateOfflineDocId('ins');

        const createdObj: VehicleInsurance = {
          id: newDocId,
          user_id: user.id,
          vehicle_id: draft.vehicle_id,
          insurer: draft.insurer,
          billing_type: draft.billing_type,
          monthly_amount: sanitizedPayload.monthly_amount as number | undefined,
          annual_total: sanitizedPayload.annual_total as number | undefined,
          installments_count: sanitizedPayload.installments_count as number | undefined,
          due_day: Number(sanitizedPayload.due_day) || draft.due_day,
          start_date: draft.start_date,
          end_date: draft.end_date,
          status: 'active',
          created_at: new Date().toISOString(),
        };

        const plannedDrafts = generateMissingPlannedInsuranceEntries({
          userId: user.id,
          insurances: [createdObj],
          vehicles,
          categorias: catsForGen,
          existingLancamentos: lancamentos,
          todayStr,
          monthsAhead: 3,
        });

        const persistOfflineCreate = async () => {
          await enqueueOfflineItem({
            userId: user.id,
            kind: 'create_insurance',
            docIds: [newDocId],
            payloads: [sanitizedPayload],
          });
          if (plannedDrafts.length > 0) {
            await enqueueOfflineItem({
              userId: user.id,
              kind: 'create_lancamento',
              docIds: plannedDrafts.map((d) => d.docId),
              payloads: plannedDrafts.map((d) => sanitizeLancamentoInput(d.payload)),
              ensureCategory,
            });
          }
        };

        if (!isNetworkOnline()) {
          await persistOfflineCreate();
        } else {
          try {
            const batch = writeBatch(db);
            const nowTs = serverTimestamp();
            if (ensureCategory) {
              batch.set(doc(db, 'categorias', ensureCategory.docId), {
                ...ensureCategory.payload,
                createdAt: nowTs,
                updatedAt: nowTs,
              });
            }
            batch.set(doc(db, 'insurances', newDocId), {
              ...sanitizedPayload,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
            plannedDrafts.forEach(({ docId, payload }) => {
              batch.set(doc(db, 'lancamentos', docId), {
                ...sanitizeLancamentoInput(payload),
                createdAt: nowTs,
                updatedAt: nowTs,
              });
            });
            await batch.commit();
          } catch (err) {
            if (isOfflineNetworkError(err)) {
              await persistOfflineCreate();
            } else {
              throw err;
            }
          }
        }

        if (isNetworkOnline()) {
          if (ensureCategory) {
            notifyFinancePatch(user.id, {
              collection: 'categorias',
              op: 'upsert',
              item: {
                id: ensureCategory.docId,
                user_id: user.id,
                nome: String(ensureCategory.payload.nome || INSURANCE_CATEGORY_NAME),
                tipo: ensureCategory.payload.tipo === 'receita' ? 'receita' : 'despesa',
                is_system_default: Boolean(ensureCategory.payload.is_system_default),
                is_deductible: Boolean(ensureCategory.payload.is_deductible),
                created_at: new Date().toISOString(),
              },
            });
          }
          notifyFinancePatch(user.id, {
            collection: 'insurances',
            op: 'upsert',
            item: createdObj,
          });
          if (plannedDrafts.length > 0) {
            const nowIso = new Date().toISOString();
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsertMany',
              items: plannedDrafts.map(({ docId, payload }) => ({
                id: docId,
                ...sanitizeLancamentoInput(payload),
                created_at: nowIso,
              } as Lancamento)),
            });
          }
        }

        setDisplayInsurances((prev) => [
          createdObj,
          ...prev.filter((item) => item.id !== createdObj.id),
        ]);
        setFeedback({
          type: 'success',
          message: 'Seguro cadastrado. Os lançamentos previstos foram gerados automaticamente.',
        });
        showAppToast('Seguro salvo!');
      } else {
        const updatedObj: VehicleInsurance = {
          ...editingInsurance,
          vehicle_id: draft.vehicle_id,
          insurer: draft.insurer,
          billing_type: draft.billing_type,
          monthly_amount: sanitizedPayload.monthly_amount as number | undefined,
          annual_total: sanitizedPayload.annual_total as number | undefined,
          installments_count: sanitizedPayload.installments_count as number | undefined,
          due_day: Number(sanitizedPayload.due_day) || draft.due_day,
          start_date: draft.start_date,
          end_date: draft.end_date,
        };
        const nextMonthlyAmount = getInsuranceMonthlyAmount(updatedObj);
        const futurePlanned = getFuturePlannedLancamentosForInsurance(
          lancamentos,
          editingInsurance.id,
          todayStr,
        );

        const persistOfflineUpdate = async () => {
          const offlineUpdateFields: Record<string, unknown> = { ...sanitizedPayload };
          if (!draft.end_date) {
            offlineUpdateFields.end_date = '';
          }
          await upsertOfflineInsuranceUpdate(user.id, editingInsurance.id, offlineUpdateFields);
          for (const planned of futurePlanned) {
            const yearMonth = (planned.data || '').slice(0, 7);
            const [yStr, mStr] = yearMonth.split('-');
            const y = Number(yStr);
            const m0 = Number(mStr) - 1;
            const nextDueDate =
              Number.isFinite(y) && Number.isFinite(m0) && m0 >= 0 && m0 <= 11
                ? resolveClampedDueDate(y, m0, updatedObj.due_day)
                : planned.data;
            const matchParcela = /parcela\s+(\d+)\//i.exec(planned.observacao || '');
            const parcelaNum = matchParcela ? Number(matchParcela[1]) : undefined;
            await upsertOfflineLancamentoUpdate(user.id, planned.id, {
              valor: nextMonthlyAmount,
              vehicle_id: updatedObj.vehicle_id,
              data: nextDueDate,
              observacao: buildInsuranceEntryObservation(updatedObj, vehicleName, parcelaNum),
            });
          }
        };

        if (!isNetworkOnline()) {
          await persistOfflineUpdate();
        } else {
          try {
            const batch = writeBatch(db);
            const nowTs = serverTimestamp();
            const updateFields: Record<string, unknown> = {
              ...sanitizedPayload,
              updatedAt: nowTs,
            };
            if (!draft.end_date) {
              updateFields.end_date = deleteField();
            }
            if (draft.billing_type === 'monthly_recurring') {
              updateFields.annual_total = deleteField();
              updateFields.installments_count = deleteField();
            }
            batch.update(doc(db, 'insurances', editingInsurance.id), updateFields);

            // Update ONLY future planned entries — NEVER realized ones
            for (const planned of futurePlanned) {
              const yearMonth = (planned.data || '').slice(0, 7);
              const [yStr, mStr] = yearMonth.split('-');
              const y = Number(yStr);
              const m0 = Number(mStr) - 1;
              const nextDueDate =
                Number.isFinite(y) && Number.isFinite(m0) && m0 >= 0 && m0 <= 11
                  ? resolveClampedDueDate(y, m0, updatedObj.due_day)
                  : planned.data;
              const matchParcela = /parcela\s+(\d+)\//i.exec(planned.observacao || '');
              const parcelaNum = matchParcela ? Number(matchParcela[1]) : undefined;
              batch.update(doc(db, 'lancamentos', planned.id), {
                valor: nextMonthlyAmount,
                vehicle_id: updatedObj.vehicle_id,
                data: nextDueDate,
                observacao: buildInsuranceEntryObservation(updatedObj, vehicleName, parcelaNum),
                updatedAt: nowTs,
              });
            }

            // Also ensure missing future planned entries exist if start/end changed
            const missingFuture = generateMissingPlannedInsuranceEntries({
              userId: user.id,
              insurances: [updatedObj],
              vehicles,
              categorias: catsForGen,
              existingLancamentos: lancamentos,
              todayStr,
              monthsAhead: 3,
            });
            if (missingFuture.length > 0 && ensureCategory) {
              batch.set(doc(db, 'categorias', ensureCategory.docId), {
                ...ensureCategory.payload,
                createdAt: nowTs,
                updatedAt: nowTs,
              });
            }
            missingFuture.forEach(({ docId, payload }) => {
              batch.set(doc(db, 'lancamentos', docId), {
                ...sanitizeLancamentoInput(payload),
                createdAt: nowTs,
                updatedAt: nowTs,
              });
            });

            await batch.commit();
          } catch (err) {
            if (isOfflineNetworkError(err)) {
              await persistOfflineUpdate();
            } else {
              throw err;
            }
          }
        }

        if (isNetworkOnline()) {
          notifyFinancePatch(user.id, {
            collection: 'insurances',
            op: 'upsert',
            item: updatedObj,
          });
          if (futurePlanned.length > 0) {
            notifyFinancePatch(user.id, {
              collection: 'lancamentos',
              op: 'upsertMany',
              items: futurePlanned.map((planned) => {
                const yearMonth = (planned.data || '').slice(0, 7);
                const [yStr, mStr] = yearMonth.split('-');
                const y = Number(yStr);
                const m0 = Number(mStr) - 1;
                const nextDueDate =
                  Number.isFinite(y) && Number.isFinite(m0) && m0 >= 0 && m0 <= 11
                    ? resolveClampedDueDate(y, m0, updatedObj.due_day)
                    : planned.data;
                const matchParcela = /parcela\s+(\d+)\//i.exec(planned.observacao || '');
                const parcelaNum = matchParcela ? Number(matchParcela[1]) : undefined;
                return {
                  ...planned,
                  valor: nextMonthlyAmount,
                  vehicle_id: updatedObj.vehicle_id,
                  data: nextDueDate,
                  observacao: buildInsuranceEntryObservation(updatedObj, vehicleName, parcelaNum),
                };
              }),
            });
          }
        }

        setDisplayInsurances((prev) =>
          prev.map((item) => (item.id === updatedObj.id ? updatedObj : item)),
        );
        setFeedback({
          type: 'success',
          message: 'Seguro atualizado. Apenas os lançamentos previstos futuros foram ajustados.',
        });
        showAppToast('Seguro atualizado!');
      }

      setIsFormOpen(false);
      setEditingInsurance(null);
      refetch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar seguro.';
      setFormError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmEnd = async () => {
    if (!endingTarget) return;
    setIsEnding(true);
    setFeedback(null);

    try {
      const futurePlanned = getFuturePlannedLancamentosForInsurance(
        lancamentos,
        endingTarget.id,
        todayStr,
      );
      const futureIds = futurePlanned.map((l) => l.id);

      const persistOfflineEnd = async () => {
        await upsertOfflineInsuranceUpdate(user.id, endingTarget.id, {
          status: 'ended',
          ended_at: todayStr,
        });
        if (futureIds.length > 0) {
          await enqueueOfflineLancamentoDeletes(user.id, futureIds);
        }
      };

      if (!isNetworkOnline()) {
        await persistOfflineEnd();
      } else {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'insurances', endingTarget.id), {
            status: 'ended',
            ended_at: todayStr,
            updatedAt: serverTimestamp(),
          });
          // Delete ONLY future unpaid planned entries — keep realized history intact
          for (const id of futureIds) {
            batch.delete(doc(db, 'lancamentos', id));
          }
          await batch.commit();
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await persistOfflineEnd();
          } else {
            throw err;
          }
        }
      }

      const endedId = endingTarget.id;
      const endedObj: VehicleInsurance = { ...endingTarget, status: 'ended', ended_at: todayStr };
      if (isNetworkOnline()) {
        notifyFinancePatch(user.id, {
          collection: 'insurances',
          op: 'upsert',
          item: endedObj,
        });
        if (futureIds.length > 0) {
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'deleteMany',
            ids: futureIds,
          });
        }
      }
      setDisplayInsurances((prev) =>
        prev.map((item) => (item.id === endedId ? endedObj : item)),
      );
      setEndingTarget(null);
      setFeedback({
        type: 'success',
        message: 'Seguro encerrado. Previsões futuras foram removidas e o histórico pago foi mantido.',
      });
      showAppToast('Seguro encerrado!');
      refetch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao encerrar seguro.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsEnding(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTarget || deletingTarget.status !== 'ended') return;
    setIsDeleting(true);
    setFeedback(null);

    try {
      const futurePlanned = getFuturePlannedLancamentosForInsurance(
        lancamentos,
        deletingTarget.id,
        todayStr,
      );
      const futureIds = futurePlanned.map((l) => l.id);

      const persistOfflineDelete = async () => {
        await enqueueOfflineInsuranceDelete(user.id, deletingTarget.id);
        if (futureIds.length > 0) {
          await enqueueOfflineLancamentoDeletes(user.id, futureIds);
        }
      };

      if (!isNetworkOnline()) {
        await persistOfflineDelete();
      } else {
        try {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'insurances', deletingTarget.id));
          // Delete ONLY future unpaid planned entries — keep realized history intact
          for (const id of futureIds) {
            batch.delete(doc(db, 'lancamentos', id));
          }
          await batch.commit();
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await persistOfflineDelete();
          } else {
            throw err;
          }
        }
      }

      const deletedId = deletingTarget.id;
      if (isNetworkOnline()) {
        notifyFinancePatch(user.id, {
          collection: 'insurances',
          op: 'delete',
          id: deletedId,
        });
        if (futureIds.length > 0) {
          notifyFinancePatch(user.id, {
            collection: 'lancamentos',
            op: 'deleteMany',
            ids: futureIds,
          });
        }
      }
      setDisplayInsurances((prev) => prev.filter((item) => item.id !== deletedId));
      setDeletingTarget(null);
      setFeedback({
        type: 'success',
        message: 'Seguro excluído. Previsões futuras foram removidas e os lançamentos já realizados foram mantidos.',
      });
      showAppToast('Seguro excluído!');
      refetch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao excluir seguro.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="seguros-tab-content">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">Seguros</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Custo fixo de ter o veículo. Gera previsão mensal automática sem duplicar.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => openNewForm()}
          disabled={eligibleVehicles.length === 0}
          className="bg-amber-500 hover:bg-amber-600 text-gray-950 font-semibold"
          data-testid="add-insurance-btn"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Cadastrar seguro
        </Button>
      </div>

      {hasOnlyRentedVehicles && displayInsurances.length > 0 && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50/80 dark:border-amber-900/50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
          data-testid="insurance-rented-only-notice"
        >
          Seguro é para veículo próprio (quitado ou financiado). No veículo alugado, o seguro já costuma estar incluso no aluguel.
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
          }`}
          data-testid="seguros-feedback"
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Fechar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 30-day Renewal Alerts inside Seguros tab */}
      {renewalAlerts.length > 0 && (
        <div
          className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50/90 p-3 dark:border-amber-800/70 dark:bg-amber-950/30"
          data-testid="seguros-renewal-alerts"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Renovação próxima ({renewalAlerts.length})</span>
          </div>
          <div className="space-y-1.5">
            {renewalAlerts.map((alert) => (
              <div
                key={alert.insuranceId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 dark:bg-gray-900/60 px-3 py-2 text-xs border border-amber-200/70 dark:border-amber-900/50"
                data-testid={`seguro-renewal-alert-${alert.insuranceId}`}
              >
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 dark:text-gray-100 truncate">
                    {alert.insurer} — {alert.vehicleName}
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Vigência até {formatDate(alert.endDate)}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    alert.status === 'expired'
                      ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      : alert.status === 'urgent'
                        ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                  }`}
                >
                  {formatInsuranceRenewalText(alert.daysRemaining)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Empty state */}
      {displayInsurances.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/40 p-6 text-center space-y-3"
          data-testid="seguros-empty-state"
        >
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400">
            <Shield className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {hasOnlyRentedVehicles
                ? 'Seguro é para veículo próprio'
                : 'Nenhum seguro cadastrado'}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400" data-testid="seguros-empty-message">
              {hasOnlyRentedVehicles
                ? 'No veículo alugado, o seguro já está incluso no aluguel. Cadastre um veículo próprio (quitado ou financiado) para controlar o seguro aqui.'
                : eligibleVehicles.length === 0
                  ? 'Cadastre um veículo próprio (quitado ou financiado) ativo primeiro para vincular o seguro.'
                  : 'Cadastre o seguro do veículo para gerar o previsto mensal e incluir no custo de ter.'}
            </p>
          </div>
          {eligibleVehicles.length > 0 && (
            <Button
              size="sm"
              onClick={() => openNewForm()}
              className="bg-amber-500 hover:bg-amber-600 text-gray-950 font-semibold"
              data-testid="empty-add-insurance-btn"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Cadastrar seguro
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Active Insurances */}
          {activeInsurances.length > 0 && (
            <div className="space-y-2.5">
              {activeInsurances.map((ins) => {
                const vehicle = vehiclesById.get(ins.vehicle_id);
                const alert = renewalAlerts.find((a) => a.insuranceId === ins.id);
                return (
                  <Card
                    key={ins.id}
                    className="border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 rounded-2xl shadow-none"
                    data-testid={`insurance-card-${ins.id}`}
                  >
                    <CardContent className="p-3.5 sm:p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <h4 className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
                              {ins.insurer}
                            </h4>
                            <span className="inline-flex items-center rounded-full bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Ativo
                            </span>
                            {alert && (
                              <span className="inline-flex items-center rounded-full bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                {formatInsuranceRenewalText(alert.daysRemaining)}
                              </span>
                            )}
                          </div>
                          <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                            <Car className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {vehicle ? `${vehicle.name}${vehicle.plate ? ` (${vehicle.plate})` : ''}` : 'Veículo não encontrado'}
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditForm(ins)}
                            className="h-8 px-2 text-xs text-gray-600 hover:text-blue-600 dark:text-gray-300"
                            data-testid={`edit-insurance-btn-${ins.id}`}
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" />
                            Editar
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setEndingTarget(ins)}
                            className="h-8 px-2 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                            data-testid={`end-insurance-btn-${ins.id}`}
                          >
                            <ShieldOff className="h-3.5 w-3.5 mr-1" />
                            Encerrar
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 dark:border-gray-800 pt-2 text-xs">
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatInsuranceBillingSummary(ins)}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                          <Calendar className="h-3 w-3 shrink-0" />
                          Venc. dia {ins.due_day} • Início {formatDate(ins.start_date)}
                          {ins.end_date ? ` • Fim ${formatDate(ins.end_date)}` : ' • Sem data fim'}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Ended Insurances History */}
          {endedInsurances.length > 0 && (
            <div className="space-y-2 pt-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Encerrados ({endedInsurances.length})
              </p>
              <div className="space-y-2">
                {endedInsurances.map((ins) => {
                  const vehicle = vehiclesById.get(ins.vehicle_id);
                  return (
                    <div
                      key={ins.id}
                      className="rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      data-testid={`insurance-ended-card-${ins.id}`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-700 dark:text-gray-300 truncate">
                          {ins.insurer} — {vehicle?.name || 'Veículo'}
                        </p>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          {formatInsuranceBillingSummary(ins)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="inline-flex items-center rounded-full bg-gray-200/80 dark:bg-gray-700 px-2 py-0.5 text-[10px] font-semibold text-gray-600 dark:text-gray-300">
                          Encerrado{ins.ended_at ? ` em ${formatDate(ins.ended_at)}` : ''}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeletingTarget(ins)}
                          className="h-8 px-2 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                          data-testid={`delete-insurance-btn-${ins.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1" />
                          Excluir
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          data-testid="insurance-form-modal"
        >
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 px-4 py-3">
              <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                {editingInsurance ? 'Editar seguro' : 'Cadastrar seguro'}
              </h3>
              <button
                type="button"
                onClick={closeForm}
                className="rounded-full p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label="Fechar modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-4 space-y-3">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="insurance-insurer" className="text-xs">Seguradora</Label>
                <Input
                  id="insurance-insurer"
                  placeholder="Ex.: Porto Seguro, Azul, Tokio Marine"
                  value={form.insurer}
                  onChange={(e) => setForm((f) => ({ ...f, insurer: e.target.value }))}
                  maxLength={100}
                  required
                  data-testid="insurance-insurer-input"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="insurance-vehicle" className="text-xs">Veículo</Label>
                {eligibleVehicles.length === 0 ? (
                  <div
                    className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                    data-testid="insurance-no-eligible-vehicle-msg"
                  >
                    {hasOnlyRentedVehicles
                      ? 'Seguro é para veículo próprio (quitado ou financiado). No veículo alugado, o seguro já está incluso no aluguel.'
                      : 'Nenhum veículo próprio ativo disponível para vincular o seguro.'}
                  </div>
                ) : (
                  <select
                    id="insurance-vehicle"
                    value={form.vehicle_id}
                    onChange={(e) => setForm((f) => ({ ...f, vehicle_id: e.target.value }))}
                    className="flex h-10 w-full rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
                    required
                    data-testid="insurance-vehicle-select"
                  >
                    <option value="">Selecione um veículo</option>
                    {eligibleVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.plate ? `(${v.plate})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Vigência livre — separada da forma de cobrança */}
              <div className="rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/30 p-2.5 space-y-2">
                <Label className="text-xs font-semibold">Vigência (datas livres)</Label>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="insurance-start" className="text-[11px] text-gray-500 dark:text-gray-400">
                      Início
                    </Label>
                    <Input
                      id="insurance-start"
                      type="date"
                      value={form.start_date}
                      onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))}
                      required
                      data-testid="insurance-start-input"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="insurance-end" className="text-[11px] text-gray-500 dark:text-gray-400">
                      Fim / Renovação (opc.)
                    </Label>
                    <Input
                      id="insurance-end"
                      type="date"
                      value={form.end_date}
                      onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
                      data-testid="insurance-end-input"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Forma de cobrança</Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, billing_type: 'monthly_recurring' }))}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      form.billing_type === 'monthly_recurring'
                        ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300'
                        : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                    }`}
                    data-testid="insurance-billing-monthly"
                  >
                    Mensal recorrente
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, billing_type: 'annual_installments' }))}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      form.billing_type === 'annual_installments'
                        ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300'
                        : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                    }`}
                    data-testid="insurance-billing-annual"
                  >
                    Parcelado
                  </button>
                </div>
              </div>

              {form.billing_type === 'monthly_recurring' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="insurance-monthly" className="text-xs">Valor mensal</Label>
                  <Input
                    id="insurance-monthly"
                    type="text"
                    inputMode="numeric"
                    placeholder="R$ 0,00"
                    value={form.monthly_amount}
                    onChange={(e) => setForm((f) => ({ ...f, monthly_amount: formatCurrencyInput(e.target.value) }))}
                    required
                    data-testid="insurance-monthly-input"
                  />
                  {previewMonthlyPeriodTotal && (
                    <p
                      className="text-[11px] text-gray-500 dark:text-gray-400"
                      data-testid="insurance-period-total-preview"
                    >
                      Total no período ({previewMonthlyPeriodTotal.count}{' '}
                      {previewMonthlyPeriodTotal.count === 1 ? 'mês' : 'meses'}):{' '}
                      <strong className="text-gray-800 dark:text-gray-200">
                        {formatCurrency(previewMonthlyPeriodTotal.total)}
                      </strong>
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="insurance-annual-total" className="text-xs">Valor total</Label>
                      <Input
                        id="insurance-annual-total"
                        type="text"
                        inputMode="numeric"
                        placeholder="R$ 0,00"
                        value={form.annual_total}
                        onChange={(e) => handleTotalChange(e.target.value)}
                        required
                        data-testid="insurance-annual-input"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="insurance-installments" className="text-xs">Nº de parcelas</Label>
                      <Input
                        id="insurance-installments"
                        type="number"
                        min="1"
                        max={String(MAX_INSURANCE_INSTALLMENTS)}
                        step="1"
                        value={form.installments_count}
                        onChange={(e) => handleInstallmentCountChange(e.target.value)}
                        required
                        data-testid="insurance-installments-input"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="insurance-installment-value" className="text-xs">Valor da parcela</Label>
                    <Input
                      id="insurance-installment-value"
                      type="text"
                      inputMode="numeric"
                      placeholder="R$ 0,00"
                      value={form.installment_value}
                      onChange={(e) => handleInstallmentValueChange(e.target.value)}
                      data-testid="insurance-installment-value-input"
                    />
                  </div>
                  {previewInstallmentAmount !== null && parsedInstallmentsCount && (
                    <p
                      className="text-[11px] text-gray-500 dark:text-gray-400"
                      data-testid="insurance-installment-preview"
                    >
                      {parsedInstallmentsCount}x de{' '}
                      <strong className="text-gray-800 dark:text-gray-200">
                        {formatCurrency(previewInstallmentAmount)}
                      </strong>{' '}
                      (total {formatCurrency(parseCurrency(form.annual_total))})
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="insurance-due-day" className="text-xs">Dia de vencimento mensal (1 a 31)</Label>
                <Input
                  id="insurance-due-day"
                  type="number"
                  min="1"
                  max="31"
                  step="1"
                  placeholder="Ex.: 10"
                  value={form.due_day}
                  onChange={(e) => setForm((f) => ({ ...f, due_day: e.target.value }))}
                  required
                  data-testid="insurance-due-day-input"
                />
              </div>

              {editingInsurance && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg px-2.5 py-2 border border-amber-200/70 dark:border-amber-900/50">
                  Alterar o valor atualiza apenas os lançamentos previstos futuros. Lançamentos já pagos não mudam.
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={closeForm} disabled={isSaving}>
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSaving}
                  className="bg-amber-500 hover:bg-amber-600 text-gray-950 font-semibold"
                  data-testid="save-insurance-btn"
                >
                  {isSaving ? 'Salvando...' : editingInsurance ? 'Salvar alterações' : 'Salvar seguro'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* End Insurance Confirmation Modal */}
      {endingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          data-testid="end-insurance-modal"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400">
                <ShieldOff className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                  Encerrar seguro?
                </h3>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  <strong>{endingTarget.insurer}</strong> será encerrado. Os lançamentos previstos futuros serão
                  removidos e o histórico já pago será preservado.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEndingTarget(null)}
                disabled={isEnding}
              >
                Voltar
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleConfirmEnd}
                disabled={isEnding}
                className="bg-red-600 hover:bg-red-700 text-white"
                data-testid="confirm-end-insurance-btn"
              >
                {isEnding ? 'Encerrando...' : 'Encerrar seguro'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {/* Delete Ended Insurance Confirmation Modal */}
      {deletingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          data-testid="delete-insurance-modal"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                  Excluir seguro encerrado?
                </h3>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  O registro de <strong>{deletingTarget.insurer}</strong> e quaisquer lançamentos previstos
                  futuros não pagos serão excluídos permanentemente. Lançamentos já realizados serão mantidos.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDeletingTarget(null)}
                disabled={isDeleting}
              >
                Voltar
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="bg-red-600 hover:bg-red-700 text-white"
                data-testid="confirm-delete-insurance-btn"
              >
                {isDeleting ? 'Excluindo...' : 'Excluir seguro'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
