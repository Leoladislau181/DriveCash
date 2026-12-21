import { addDays, addMonths, format, getDaysInMonth, isValid, parseISO } from 'date-fns';
import {
  Categoria,
  Lancamento,
  LancamentoStatus,
  PlannedTransactionSource,
  Vehicle,
} from '@/types';
import {
  calculateFinancingSummary,
  resolveVehicleOwnershipType,
} from '@/lib/vehicleOwnership';

export const VEHICLE_INSTALLMENT_CATEGORY_NAME = 'Parcela do veículo';
export const VEHICLE_RENTAL_CATEGORY_NAME = 'Aluguel';
export const DEFAULT_PLANNED_HORIZON_MONTHS = 3;
export const DEFAULT_UPCOMING_ALERT_DAYS = 7;

export interface BalanceBreakdown {
  realizedReceitas: number;
  realizedDespesas: number;
  realizedSaldo: number;
  plannedReceitas: number;
  plannedDespesas: number;
  plannedSaldo: number;
  projectedReceitas: number;
  projectedDespesas: number;
  projectedSaldo: number;
  plannedCount: number;
  realizedCount: number;
}

export interface PlannedEntryDraft {
  docId: string;
  payload: Omit<Lancamento, 'id' | 'created_at' | 'syncStatus' | 'syncError' | 'offlineQueueId'>;
}

export interface GeneratePlannedVehicleEntriesParams {
  userId: string;
  vehicles: Vehicle[];
  categorias: Categoria[];
  existingLancamentos: Lancamento[];
  todayStr?: string;
  monthsAhead?: number;
  onlyVehicleId?: string;
  firstOnly?: boolean;
}

function normalizeText(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function truncateId(raw: string, max = 128): string {
  const clean = sanitizeIdPart(raw);
  return clean.length > max ? clean.slice(0, max) : clean;
}

export function getTodayDateString(now: Date = new Date()): string {
  return format(now, 'yyyy-MM-dd');
}

export const getLocalTodayStr = getTodayDateString;

function parseDateSafe(dateStr: string | null | undefined): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = parseISO(trimmed);
  return isValid(parsed) ? parsed : null;
}

export const parseIsoDateOnly = parseDateSafe;

function formatDateSafe(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

export function formatYearMonth(year: number, monthIndex0: number): string {
  return `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;
}

function clampDayToMonth(year: number, monthIndex0: number, targetDay: number): Date {
  const maxDay = getDaysInMonth(new Date(year, monthIndex0, 1));
  const safeDay = Math.max(1, Math.min(Math.floor(targetDay), maxDay));
  return new Date(year, monthIndex0, safeDay);
}

export function resolveClampedDueDate(
  year: number,
  monthIndex0: number,
  targetDay: number,
): string {
  return formatDateSafe(clampDayToMonth(year, monthIndex0, targetDay));
}

/**
 * Legacy transactions without a status field are always treated as realized.
 */
export function resolveLancamentoStatus(
  lancamento: Pick<Lancamento, 'status'> | null | undefined
): LancamentoStatus {
  return lancamento?.status === 'planned' ? 'planned' : 'realized';
}

export function isPlannedLancamento(
  lancamento: Pick<Lancamento, 'status'> | null | undefined
): boolean {
  return resolveLancamentoStatus(lancamento) === 'planned';
}

export function isRealizedLancamento(
  lancamento: Pick<Lancamento, 'status'> | null | undefined
): boolean {
  return resolveLancamentoStatus(lancamento) === 'realized';
}

/**
 * Suggests 'planned' for future dates and 'realized' for today or past dates.
 */
export function suggestStatusForDate(
  dateStr: string,
  todayStr: string = getTodayDateString()
): LancamentoStatus {
  const clean = (dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'realized';
  return clean > todayStr ? 'planned' : 'realized';
}

export function calculateBalanceBreakdown(lancamentos: Lancamento[]): BalanceBreakdown {
  let realizedReceitas = 0;
  let realizedDespesas = 0;
  let plannedReceitas = 0;
  let plannedDespesas = 0;
  let realizedCount = 0;
  let plannedCount = 0;

  for (const item of lancamentos) {
    const val = Number(item.valor) || 0;
    const isPlanned = isPlannedLancamento(item);

    if (isPlanned) {
      plannedCount += 1;
      if (item.tipo === 'receita') {
        plannedReceitas += val;
      } else if (item.tipo === 'despesa') {
        plannedDespesas += val;
      }
    } else {
      realizedCount += 1;
      if (item.tipo === 'receita') {
        realizedReceitas += val;
      } else if (item.tipo === 'despesa') {
        realizedDespesas += val;
      }
    }
  }

  const realizedSaldo = realizedReceitas - realizedDespesas;
  const plannedSaldo = plannedReceitas - plannedDespesas;
  const projectedReceitas = realizedReceitas + plannedReceitas;
  const projectedDespesas = realizedDespesas + plannedDespesas;

  return {
    realizedReceitas,
    realizedDespesas,
    realizedSaldo,
    plannedReceitas,
    plannedDespesas,
    plannedSaldo,
    projectedReceitas,
    projectedDespesas,
    projectedSaldo: projectedReceitas - projectedDespesas,
    plannedCount,
    realizedCount,
  };
}

/**
 * Returns planned entries due between todayStr and todayStr + daysAhead (inclusive),
 * sorted chronologically by date ascending.
 */
export function getUpcomingPlannedTransactions(
  lancamentos: Lancamento[],
  todayStr: string = getTodayDateString(),
  daysAhead: number = DEFAULT_UPCOMING_ALERT_DAYS
): Lancamento[] {
  const today = parseDateSafe(todayStr);
  if (!today) return [];
  const limitStr = formatDateSafe(addDays(today, Math.max(0, daysAhead)));

  return lancamentos
    .filter((item) => {
      if (!isPlannedLancamento(item)) return false;
      const d = (item.data || '').slice(0, 10);
      return d >= todayStr && d <= limitStr;
    })
    .sort((a, b) => {
      const cmp = (a.data || '').localeCompare(b.data || '');
      if (cmp !== 0) return cmp;
      return (a.valor || 0) - (b.valor || 0);
    });
}

export function getFuturePlannedLancamentosForVehicle(
  lancamentos: Lancamento[],
  vehicleId: string,
  todayStr: string = getTodayDateString()
): Lancamento[] {
  if (!vehicleId) return [];
  return lancamentos.filter((item) => {
    if (item.vehicle_id !== vehicleId) return false;
    if (!isPlannedLancamento(item)) return false;
    return (item.data || '').slice(0, 10) >= todayStr;
  });
}

export function findRentalCategory(categorias: Categoria[]): Categoria | undefined {
  const byExact = categorias.find(
    (c) => c.tipo === 'despesa' && normalizeText(c.nome) === 'aluguel'
  );
  if (byExact) return byExact;
  return categorias.find(
    (c) => c.tipo === 'despesa' && normalizeText(c.nome).includes('aluguel')
  );
}

export function findVehicleInstallmentCategory(categorias: Categoria[]): Categoria | undefined {
  const target = normalizeText(VEHICLE_INSTALLMENT_CATEGORY_NAME);
  const byExact = categorias.find(
    (c) => c.tipo === 'despesa' && normalizeText(c.nome) === target
  );
  if (byExact) return byExact;
  return categorias.find(
    (c) => c.tipo === 'despesa' && normalizeText(c.nome).includes('parcela do veiculo')
  );
}

function getMonthlyOccurrences(
  dueDay: number,
  today: Date,
  maxDate: Date,
  minStartDate?: Date | null
): string[] {
  const results: string[] = [];
  const baseDate = minStartDate && minStartDate > today ? minStartDate : today;
  const startYear = baseDate.getFullYear();
  const startMonth = baseDate.getMonth();

  for (let offset = 0; offset <= 12; offset += 1) {
    const cursorMonthDate = new Date(startYear, startMonth + offset, 1);
    const candidate = clampDayToMonth(
      cursorMonthDate.getFullYear(),
      cursorMonthDate.getMonth(),
      dueDay
    );
    if (candidate < baseDate) continue;
    if (candidate < today) continue;
    if (candidate > maxDate) break;
    results.push(formatDateSafe(candidate));
  }

  return results;
}

function getWeeklyOccurrences(
  anchorDate: Date,
  today: Date,
  maxDate: Date
): string[] {
  const results: string[] = [];
  let cursor = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());

  // Never emit past dates: fast-forward in 7-day steps until >= today.
  let safety = 0;
  while (cursor < today && safety < 2000) {
    cursor = addDays(cursor, 7);
    safety += 1;
  }

  while (cursor <= maxDate && safety < 2500) {
    results.push(formatDateSafe(cursor));
    cursor = addDays(cursor, 7);
    safety += 1;
  }

  return results;
}

function buildPlannedKey(
  source: Exclude<PlannedTransactionSource, 'manual'>,
  vehicleId: string,
  dateStr: string
): string {
  const prefix = source === 'vehicle_rental' ? 'rental' : 'financing';
  return truncateId(`${prefix}_${vehicleId}_${dateStr}`, 128);
}

function buildPlannedDocId(
  source: Exclude<PlannedTransactionSource, 'manual'>,
  vehicleId: string,
  dateStr: string
): string {
  const prefix = source === 'vehicle_rental' ? 'plan_rent' : 'plan_fin';
  return truncateId(`${prefix}_${vehicleId}_${dateStr}`, 128);
}

/**
 * Generates idempotent upcoming planned entries for active rented and financed vehicles.
 * - Never generates entries with dates before todayStr.
 * - Caps horizon to monthsAhead (default: 3 months).
 * - Avoids duplicates against BOTH realized and planned existing entries.
 */
export function generateMissingPlannedVehicleEntries({
  userId,
  vehicles,
  categorias,
  existingLancamentos,
  todayStr = getTodayDateString(),
  monthsAhead = DEFAULT_PLANNED_HORIZON_MONTHS,
  onlyVehicleId,
  firstOnly = false,
}: GeneratePlannedVehicleEntriesParams): PlannedEntryDraft[] {
  const today = parseDateSafe(todayStr);
  if (!userId || !today) return [];

  const cappedMonths = Math.max(1, Math.min(3, Math.floor(monthsAhead)));
  const defaultMaxDate = addMonths(today, cappedMonths);

  const rentalCategory = findRentalCategory(categorias);
  const installmentCategory = findVehicleInstallmentCategory(categorias);

  const existingKeys = new Set<string>();
  const existingDocIds = new Set<string>();
  const existingVehicleCatDate = new Set<string>();

  for (const item of existingLancamentos) {
    if (item.id) existingDocIds.add(item.id);
    if (item.planned_key) existingKeys.add(item.planned_key);
    const d = (item.data || '').slice(0, 10);
    if (item.vehicle_id && item.categoria_id && d) {
      existingVehicleCatDate.add(`${item.vehicle_id}__${item.categoria_id}__${d}`);
    }
  }

  const drafts: PlannedEntryDraft[] = [];

  for (const vehicle of vehicles) {
    if (!vehicle || !vehicle.id) continue;
    if (onlyVehicleId && vehicle.id !== onlyVehicleId) continue;
    if (vehicle.status && vehicle.status !== 'active') continue;

    const ownership = resolveVehicleOwnershipType(vehicle);

    if (ownership === 'rented') {
      const value = Number(vehicle.contract_value) || 0;
      if (value <= 0 || !rentalCategory) continue;

      const contractStart = parseDateSafe(vehicle.contract_start_date);
      const contractEnd = parseDateSafe(vehicle.contract_end_date);
      const effectiveMaxDate =
        contractEnd && contractEnd < defaultMaxDate ? contractEnd : defaultMaxDate;

      if (effectiveMaxDate < today) continue;

      const isWeekly = vehicle.rental_billing_period === 'weekly';
      let dates: string[] = [];

      if (isWeekly) {
        const anchor = contractStart || today;
        const startFloor = contractStart && contractStart > today ? contractStart : today;
        dates = getWeeklyOccurrences(anchor, startFloor, effectiveMaxDate);
      } else {
        const dueDay =
          vehicle.rental_due_day && vehicle.rental_due_day >= 1 && vehicle.rental_due_day <= 31
            ? vehicle.rental_due_day
            : contractStart
              ? contractStart.getDate()
              : today.getDate();
        dates = getMonthlyOccurrences(dueDay, today, effectiveMaxDate, contractStart);
      }

      if (firstOnly) {
        if (dates.length === 0) {
          // Ensure a newly created rented vehicle always has its first due date as planned
          // on or after today if contractEnd allows.
          dates = [formatDateSafe(contractStart && contractStart > today ? contractStart : today)];
        } else {
          dates = [dates[0]];
        }
      }

      for (const dateStr of dates) {
        if (dateStr < todayStr) continue;
        const plannedKey = buildPlannedKey('vehicle_rental', vehicle.id, dateStr);
        const docId = buildPlannedDocId('vehicle_rental', vehicle.id, dateStr);
        const comboKey = `${vehicle.id}__${rentalCategory.id}__${dateStr}`;

        if (
          existingDocIds.has(docId) ||
          existingKeys.has(plannedKey) ||
          existingVehicleCatDate.has(comboKey)
        ) {
          continue;
        }

        existingDocIds.add(docId);
        existingKeys.add(plannedKey);
        existingVehicleCatDate.add(comboKey);

        const periodLabel = isWeekly ? 'semanal' : 'mensal';
        drafts.push({
          docId,
          payload: {
            user_id: userId,
            tipo: 'despesa',
            categoria_id: rentalCategory.id,
            vehicle_id: vehicle.id,
            valor: value,
            data: dateStr,
            observacao: `Aluguel ${periodLabel} previsto - ${vehicle.name}`,
            status: 'planned',
            planned_source: 'vehicle_rental',
            planned_key: plannedKey,
          },
        });
      }
    } else if (ownership === 'financed') {
      const value = Number(vehicle.installment_value) || 0;
      const financing = calculateFinancingSummary(vehicle);
      const total = financing.totalInstallments;
      const paid = financing.paidInstallments;
      const remaining = financing.remainingInstallments;
      const dueDay = Number(vehicle.payment_due_day) || 0;

      if (value <= 0 || remaining <= 0 || dueDay < 1 || dueDay > 31 || !installmentCategory) {
        continue;
      }

      let dates = getMonthlyOccurrences(dueDay, today, defaultMaxDate);
      if (firstOnly) {
        dates = dates.length > 0 ? [dates[0]] : [formatDateSafe(today)];
      } else {
        dates = dates.slice(0, remaining);
      }

      let installmentOffset = 0;
      for (const dateStr of dates) {
        if (dateStr < todayStr) continue;
        if (installmentOffset >= remaining) break;

        const plannedKey = buildPlannedKey('vehicle_financing', vehicle.id, dateStr);
        const docId = buildPlannedDocId('vehicle_financing', vehicle.id, dateStr);
        const comboKey = `${vehicle.id}__${installmentCategory.id}__${dateStr}`;

        if (
          existingDocIds.has(docId) ||
          existingKeys.has(plannedKey) ||
          existingVehicleCatDate.has(comboKey)
        ) {
          installmentOffset += 1;
          continue;
        }

        const installmentNumber = paid + installmentOffset + 1;
        installmentOffset += 1;

        existingDocIds.add(docId);
        existingKeys.add(plannedKey);
        existingVehicleCatDate.add(comboKey);

        drafts.push({
          docId,
          payload: {
            user_id: userId,
            tipo: 'despesa',
            categoria_id: installmentCategory.id,
            vehicle_id: vehicle.id,
            valor: value,
            data: dateStr,
            observacao:
              total > 0
                ? `Parcela ${installmentNumber}/${total} - ${vehicle.name}`
                : `Parcela do financiamento - ${vehicle.name}`,
            status: 'planned',
            planned_source: 'vehicle_financing',
            planned_key: plannedKey,
          },
        });
      }
    }
  }

  return drafts;
}

export function shouldIncrementPaidInstallmentOnConfirm(
  lancamento: Pick<Lancamento, 'status' | 'planned_source' | 'vehicle_id'> | null | undefined
): boolean {
  if (!lancamento) return false;
  if (!isPlannedLancamento(lancamento)) return false;
  return lancamento.planned_source === 'vehicle_financing' && Boolean(lancamento.vehicle_id);
}

export function getNextPaidInstallments(vehicle: Vehicle | undefined | null): number | null {
  if (!vehicle) return null;
  if (resolveVehicleOwnershipType(vehicle) !== 'financed') return null;
  const total = vehicle.installments_total;
  const currentPaid = Math.max(0, Number(vehicle.installments_paid) || 0);
  if (typeof total === 'number' && total > 0) {
    if (currentPaid >= total) return null;
    return currentPaid + 1;
  }
  return currentPaid + 1;
}

export function getPreviousPaidInstallments(vehicle: Vehicle | undefined | null): number | null {
  if (!vehicle) return null;
  if (resolveVehicleOwnershipType(vehicle) !== 'financed') return null;
  const currentPaid = Math.max(0, Number(vehicle.installments_paid) || 0);
  if (currentPaid <= 0) return null;
  return currentPaid - 1;
}

export function getFinancingInstallmentAdjustment(
  original: Pick<Lancamento, 'status' | 'planned_source' | 'vehicle_id'> | null | undefined,
  nextStatus: LancamentoStatus,
  vehicles: Vehicle[],
): { vehicleId: string; nextPaid: number } | null {
  if (!original) return null;
  if (original.planned_source !== 'vehicle_financing' || !original.vehicle_id) return null;

  const wasPlanned = isPlannedLancamento(original);
  const willBePlanned = nextStatus === 'planned';
  if (wasPlanned === willBePlanned) return null;

  const linkedVehicle = vehicles.find((v) => v.id === original.vehicle_id);
  if (!linkedVehicle) return null;

  const nextPaid = willBePlanned
    ? getPreviousPaidInstallments(linkedVehicle)
    : getNextPaidInstallments(linkedVehicle);

  if (nextPaid === null) return null;
  return { vehicleId: linkedVehicle.id, nextPaid };
}
