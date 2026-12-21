import type { Categoria, InsuranceBillingType, Lancamento, Vehicle, VehicleInsurance } from '@/types';
import {
  formatYearMonth,
  getLocalTodayStr,
  parseIsoDateOnly,
  PlannedEntryDraft,
  resolveClampedDueDate,
} from '@/lib/plannedTransactions';

export const INSURANCE_CATEGORY_NAME = 'Seguro';
export const RENEWAL_TAB_ALERT_DAYS = 30;
export const RENEWAL_HOME_ALERT_DAYS = 7;
export const MAX_INSURANCE_INSTALLMENTS = 120;

export interface InsuranceDraft {
  vehicle_id: string;
  insurer: string;
  billing_type: InsuranceBillingType;
  monthly_amount?: number;
  annual_total?: number;
  installments_count?: number;
  due_day: number;
  start_date: string;
  end_date?: string;
}

export interface InsuranceRenewalAlert {
  insuranceId: string;
  vehicleId: string;
  vehicleName: string;
  insurer: string;
  endDate: string;
  daysRemaining: number;
  status: 'expired' | 'urgent' | 'warning';
}

function normalizeLabel(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function getInsuranceMonthlyAmount(
  insurance: Pick<VehicleInsurance, 'billing_type' | 'monthly_amount' | 'annual_total' | 'installments_count'>,
): number {
  if (insurance.billing_type === 'annual_installments') {
    const total = Math.max(0, Number(insurance.annual_total) || 0);
    const count = Math.min(
      MAX_INSURANCE_INSTALLMENTS,
      Math.max(1, Math.trunc(Number(insurance.installments_count) || 1)),
    );
    return roundCurrency(total / count);
  }
  return roundCurrency(Math.max(0, Number(insurance.monthly_amount) || 0));
}

export function getActiveInsuranceForVehicle(
  insurances: VehicleInsurance[],
  vehicleId: string | null | undefined,
): VehicleInsurance | null {
  if (!vehicleId) return null;
  const matches = insurances
    .filter((i) => i.vehicle_id === vehicleId && i.status === 'active')
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  return matches[0] ?? null;
}

export function validateInsuranceDraft(draft: InsuranceDraft): string | null {
  if (!draft.insurer || draft.insurer.trim().length === 0) {
    return 'Informe o nome da seguradora.';
  }
  if (draft.insurer.trim().length > 100) {
    return 'O nome da seguradora deve ter no máximo 100 caracteres.';
  }
  if (!draft.vehicle_id || draft.vehicle_id.trim().length === 0) {
    return 'Selecione o veículo segurado.';
  }
  if (draft.billing_type === 'monthly_recurring') {
    const amount = Number(draft.monthly_amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return 'Informe um valor mensal maior que zero.';
    }
  } else {
    const annual = Number(draft.annual_total);
    const installments = Math.trunc(Number(draft.installments_count));
    if (!Number.isFinite(annual) || annual <= 0) {
      return 'Informe o valor total maior que zero.';
    }
    if (!Number.isFinite(installments) || installments < 1 || installments > MAX_INSURANCE_INSTALLMENTS) {
      return `Informe um número de parcelas entre 1 e ${MAX_INSURANCE_INSTALLMENTS}.`;
    }
  }
  const dueDay = Math.trunc(Number(draft.due_day));
  if (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 31) {
    return 'Informe o dia de vencimento entre 1 e 31.';
  }
  const startDate = parseIsoDateOnly(draft.start_date);
  if (!startDate) {
    return 'Informe uma data de início da vigência válida.';
  }
  if (draft.end_date && draft.end_date.trim().length > 0) {
    const endDate = parseIsoDateOnly(draft.end_date);
    if (!endDate) {
      return 'Informe uma data de fim da vigência válida.';
    }
    if (endDate < startDate) {
      return 'A data de fim da vigência não pode ser anterior ao início.';
    }
  }
  return null;
}

export function findInsuranceCategory(categorias: Categoria[]): Categoria | undefined {
  const expenseCats = categorias.filter((c) => c.tipo === 'despesa');
  const exact = expenseCats.find((c) => normalizeLabel(c.nome) === 'seguro');
  if (exact) return exact;
  return expenseCats.find((c) => normalizeLabel(c.nome).includes('seguro'));
}

export function buildInsurancePlannedKey(insuranceId: string, yearMonth: string): string {
  return `insurance_${insuranceId}_${yearMonth}`.slice(0, 128);
}

export function buildInsurancePlannedDocId(insuranceId: string, yearMonth: string): string {
  const raw = `plan_ins_${insuranceId}_${yearMonth}`;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function isInsurancePlannedForId(lancamento: Lancamento, insuranceId: string): boolean {
  const keyPrefix = `insurance_${insuranceId}_`;
  const idPrefix = `plan_ins_${insuranceId}_`.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (lancamento.planned_source === 'vehicle_insurance' && lancamento.planned_key?.startsWith(keyPrefix)) {
    return true;
  }
  return lancamento.id.startsWith(idPrefix);
}

function getMonthIndex(year: number, monthIndex0: number): number {
  return year * 12 + monthIndex0;
}

/**
 * Counts how many monthly due dates fall strictly within [start_date, end_date]
 * for a given due_day. Returns null when start_date or end_date is missing/invalid.
 */
export function countDueDatesInPolicyPeriod(
  startDateStr: string | undefined,
  endDateStr: string | undefined,
  dueDay: number,
): number | null {
  if (!startDateStr || !endDateStr) return null;
  const startDate = parseIsoDateOnly(startDateStr);
  const endDate = parseIsoDateOnly(endDateStr);
  if (!startDate || !endDate || endDate < startDate) return null;

  const cleanStart = startDateStr.slice(0, 10);
  const cleanEnd = endDateStr.slice(0, 10);
  const startMonthIdx = getMonthIndex(startDate.getFullYear(), startDate.getMonth());
  const endMonthIdx = getMonthIndex(endDate.getFullYear(), endDate.getMonth());
  const safeDueDay = Math.min(31, Math.max(1, Math.trunc(Number(dueDay) || 1)));

  let count = 0;
  for (let mIdx = startMonthIdx; mIdx <= endMonthIdx && count < 600; mIdx += 1) {
    const year = Math.floor(mIdx / 12);
    const month0 = mIdx % 12;
    const dueStr = resolveClampedDueDate(year, month0, safeDueDay);
    if (dueStr >= cleanStart && dueStr <= cleanEnd) {
      count += 1;
    }
  }
  return count;
}

export function buildInsuranceEntryObservation(
  insurance: Pick<VehicleInsurance, 'insurer' | 'billing_type' | 'installments_count'>,
  vehicleName: string | undefined,
  installmentNumber?: number,
): string {
  const insurer = insurance.insurer.trim();
  const vehSuffix = vehicleName ? ` (${vehicleName})` : '';
  if (insurance.billing_type === 'annual_installments' && installmentNumber) {
    const total = Math.min(
      MAX_INSURANCE_INSTALLMENTS,
      Math.max(1, Math.trunc(Number(insurance.installments_count) || 1)),
    );
    return `Seguro ${insurer}${vehSuffix} — parcela ${installmentNumber}/${total}`.slice(0, 500);
  }
  return `Seguro ${insurer}${vehSuffix}`.slice(0, 500);
}

export function generateMissingPlannedInsuranceEntries(params: {
  userId: string;
  insurances: VehicleInsurance[];
  vehicles: Vehicle[];
  categorias: Categoria[];
  existingLancamentos: Lancamento[];
  todayStr?: string;
  monthsAhead?: number;
}): PlannedEntryDraft[] {
  const {
    userId,
    insurances,
    vehicles,
    categorias,
    existingLancamentos,
    todayStr = getLocalTodayStr(),
    monthsAhead = 3,
  } = params;

  if (!userId || insurances.length === 0) return [];
  const insuranceCat = findInsuranceCategory(categorias);
  if (!insuranceCat) return [];

  const todayDate = parseIsoDateOnly(todayStr);
  if (!todayDate) return [];

  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();
  for (const l of existingLancamentos) {
    existingIds.add(l.id);
    if (l.planned_key) existingKeys.add(l.planned_key);
  }

  const vehiclesById = new Map(vehicles.map((v) => [v.id, v]));
  const result: PlannedEntryDraft[] = [];

  for (const ins of insurances) {
    if (ins.status !== 'active') continue;
    const monthlyAmount = getInsuranceMonthlyAmount(ins);
    if (monthlyAmount <= 0) continue;

    const startDate = parseIsoDateOnly(ins.start_date);
    if (!startDate) continue;
    const startDateStr = ins.start_date.slice(0, 10);
    const endDate = ins.end_date ? parseIsoDateOnly(ins.end_date) : null;
    const endDateStr = endDate ? ins.end_date!.slice(0, 10) : null;
    const vehicle = vehiclesById.get(ins.vehicle_id);
    const startMonthIdx = getMonthIndex(startDate.getFullYear(), startDate.getMonth());
    const startMonthDueStr = resolveClampedDueDate(
      startDate.getFullYear(),
      startDate.getMonth(),
      ins.due_day,
    );
    const firstBillableMonthIdx =
      startMonthDueStr < startDateStr ? startMonthIdx + 1 : startMonthIdx;
    const maxInstallments =
      ins.billing_type === 'annual_installments'
        ? Math.min(
            MAX_INSURANCE_INSTALLMENTS,
            Math.max(1, Math.trunc(Number(ins.installments_count) || 1)),
          )
        : null;

    for (let offset = 0; offset < monthsAhead; offset += 1) {
      const targetYear = todayDate.getFullYear();
      const targetMonth0 = todayDate.getMonth() + offset;
      const year = targetYear + Math.floor(targetMonth0 / 12);
      const monthIndex0 = ((targetMonth0 % 12) + 12) % 12;
      const targetMonthIdx = getMonthIndex(year, monthIndex0);

      if (targetMonthIdx < firstBillableMonthIdx) continue;
      const installmentNumber = targetMonthIdx - firstBillableMonthIdx + 1;
      if (maxInstallments !== null && installmentNumber > maxInstallments) continue;

      const dueDateStr = resolveClampedDueDate(year, monthIndex0, ins.due_day);
      if (dueDateStr < startDateStr) continue;
      if (endDateStr && dueDateStr > endDateStr) continue;

      const yearMonth = formatYearMonth(year, monthIndex0);
      const plannedKey = buildInsurancePlannedKey(ins.id, yearMonth);
      const docId = buildInsurancePlannedDocId(ins.id, yearMonth);

      if (existingKeys.has(plannedKey) || existingIds.has(docId)) continue;

      existingKeys.add(plannedKey);
      existingIds.add(docId);

      result.push({
        docId,
        payload: {
          user_id: userId,
          tipo: 'despesa',
          categoria_id: insuranceCat.id,
          vehicle_id: ins.vehicle_id,
          valor: monthlyAmount,
          data: dueDateStr,
          observacao: buildInsuranceEntryObservation(
            ins,
            vehicle?.name,
            maxInstallments !== null ? installmentNumber : undefined,
          ),
          status: 'planned',
          planned_source: 'vehicle_insurance',
          planned_key: plannedKey,
        },
      });
    }
  }

  return result;
}

export function getFuturePlannedLancamentosForInsurance(
  lancamentos: Lancamento[],
  insuranceId: string,
  todayStr: string = getLocalTodayStr(),
): Lancamento[] {
  return lancamentos.filter((l) => {
    if (l.status !== 'planned') return false;
    if (!isInsurancePlannedForId(l, insuranceId)) return false;
    const dateOnly = (l.data || '').slice(0, 10);
    return dateOnly >= todayStr;
  });
}

export function getInsuranceRenewalAlerts(
  insurances: VehicleInsurance[],
  vehicles: Vehicle[],
  todayStr: string = getLocalTodayStr(),
  maxDays: number = RENEWAL_TAB_ALERT_DAYS,
): InsuranceRenewalAlert[] {
  const today = parseIsoDateOnly(todayStr);
  if (!today) return [];
  const vehiclesById = new Map(vehicles.map((v) => [v.id, v]));
  const msPerDay = 1000 * 60 * 60 * 24;

  const alerts: InsuranceRenewalAlert[] = [];

  for (const ins of insurances) {
    if (ins.status !== 'active') continue;
    // Monthly recurring without end_date NEVER generates renewal alerts
    if (!ins.end_date || ins.end_date.trim().length === 0) continue;
    const endDate = parseIsoDateOnly(ins.end_date);
    if (!endDate) continue;

    const daysRemaining = Math.round((endDate.getTime() - today.getTime()) / msPerDay);
    if (daysRemaining > maxDays) continue;

    const status: InsuranceRenewalAlert['status'] =
      daysRemaining < 0 ? 'expired' : daysRemaining <= RENEWAL_HOME_ALERT_DAYS ? 'urgent' : 'warning';

    alerts.push({
      insuranceId: ins.id,
      vehicleId: ins.vehicle_id,
      vehicleName: vehiclesById.get(ins.vehicle_id)?.name || 'Veículo',
      insurer: ins.insurer,
      endDate: ins.end_date.slice(0, 10),
      daysRemaining,
      status,
    });
  }

  return alerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
}

export function formatInsuranceRenewalText(daysRemaining: number): string {
  if (daysRemaining < 0) {
    const overdue = Math.abs(daysRemaining);
    return overdue === 1 ? 'Vencido há 1 dia' : `Vencido há ${overdue} dias`;
  }
  if (daysRemaining === 0) return 'Vence hoje';
  if (daysRemaining === 1) return 'Vence em 1 dia';
  return `Vence em ${daysRemaining} dias`;
}

export function formatInsuranceBillingSummary(
  insurance: Pick<VehicleInsurance, 'billing_type' | 'monthly_amount' | 'annual_total' | 'installments_count'>,
): string {
  const monthly = getInsuranceMonthlyAmount(insurance);
  const formattedMonthly = monthly.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  if (insurance.billing_type === 'annual_installments') {
    const count = Math.min(
      MAX_INSURANCE_INSTALLMENTS,
      Math.max(1, Math.trunc(Number(insurance.installments_count) || 1)),
    );
    const total = Math.max(0, Number(insurance.annual_total) || 0).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });
    return `Parcelado ${count}x de ${formattedMonthly} (total ${total})`;
  }
  return `Mensal recorrente — ${formattedMonthly}/mês`;
}
