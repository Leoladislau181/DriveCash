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

export interface MissingVehiclePlannedCategoryDraft {
  docId: string;
  payload: {
    user_id: string;
    nome: string;
    tipo: 'despesa';
    is_system_default: true;
    is_deductible: boolean;
  };
  displayCategoria: Categoria;
}

/**
 * Returns default category drafts missing from `categorias` that are required to generate
 * automatic planned entries for active financed or rented vehicles.
 */
export function getMissingVehiclePlannedCategoryDrafts(params: {
  userId: string;
  vehicles: Vehicle[];
  categorias: Categoria[];
  nowIso?: string;
}): MissingVehiclePlannedCategoryDraft[] {
  const { userId, vehicles, categorias, nowIso = new Date().toISOString() } = params;
  if (!userId || vehicles.length === 0) return [];

  const needsFinancing = vehicles.some((v) => {
    if (!v || !v.id) return false;
    if (v.status && v.status !== 'active') return false;
    if (resolveVehicleOwnershipType(v) !== 'financed') return false;
    const value = Number(v.installment_value) || 0;
    const financing = calculateFinancingSummary(v);
    const dueDay = Number(v.payment_due_day) || 0;
    return value > 0 && financing.remainingInstallments > 0 && dueDay >= 1 && dueDay <= 31;
  });

  const needsRental = vehicles.some((v) => {
    if (!v || !v.id) return false;
    if (v.status && v.status !== 'active') return false;
    if (resolveVehicleOwnershipType(v) !== 'rented') return false;
    return (Number(v.contract_value) || 0) > 0;
  });

  const missing: MissingVehiclePlannedCategoryDraft[] = [];

  if (needsFinancing && !findVehicleInstallmentCategory(categorias)) {
    const docId = `${userId}_default_parcela_veiculo`;
    missing.push({
      docId,
      payload: {
        user_id: userId,
        nome: VEHICLE_INSTALLMENT_CATEGORY_NAME,
        tipo: 'despesa',
        is_system_default: true,
        is_deductible: false,
      },
      displayCategoria: {
        id: docId,
        user_id: userId,
        nome: VEHICLE_INSTALLMENT_CATEGORY_NAME,
        tipo: 'despesa',
        is_system_default: true,
        is_deductible: false,
        created_at: nowIso,
      },
    });
  }

  if (needsRental && !findRentalCategory(categorias)) {
    const docId = `${userId}_default_aluguel`;
    missing.push({
      docId,
      payload: {
        user_id: userId,
        nome: VEHICLE_RENTAL_CATEGORY_NAME,
        tipo: 'despesa',
        is_system_default: true,
        is_deductible: true,
      },
      displayCategoria: {
        id: docId,
        user_id: userId,
        nome: VEHICLE_RENTAL_CATEGORY_NAME,
        tipo: 'despesa',
        is_system_default: true,
        is_deductible: true,
        created_at: nowIso,
      },
    });
  }

  return missing;
}

function getMonthlyOccurrences(
  dueDay: number,
  today: Date,
  maxDate: Date,
  minStartDate?: Date | null
): string[] {
  const results: string[] = [];
  const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const baseDate = minStartDate && minStartDate > currentMonthStart ? minStartDate : currentMonthStart;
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
    if (candidate < currentMonthStart) continue;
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

function isRentalCategoryName(name: string | undefined | null): boolean {
  const norm = normalizeText(name);
  return norm === 'aluguel' || norm.includes('aluguel') || norm.includes('locacao') || norm === 'rent';
}

function isInstallmentCategoryName(name: string | undefined | null): boolean {
  const norm = normalizeText(name);
  return (
    norm.includes('parcela do veiculo') ||
    norm.includes('parcela veiculo') ||
    norm.includes('parcela financiamento') ||
    norm.includes('parcela do carro') ||
    norm.includes('parcela da moto') ||
    norm === 'parcela' ||
    norm === 'parcelas' ||
    norm === 'financiamento' ||
    norm.includes('financiamento')
  );
}

function isLancamentoMatchingSource(
  item: Lancamento,
  source: 'vehicle_rental' | 'vehicle_financing',
  categoriasById: Map<string, Categoria>,
  targetCategoryId?: string,
): boolean {
  if (item.tipo !== 'despesa') return false;
  if (item.planned_source === source) return true;
  if (targetCategoryId && item.categoria_id === targetCategoryId) return true;
  const catName = item.categorias?.nome ?? categoriasById.get(item.categoria_id)?.nome;
  return source === 'vehicle_rental'
    ? isRentalCategoryName(catName)
    : isInstallmentCategoryName(catName);
}

export function isAutoPlannedForVehicle(
  lancamento: Pick<Lancamento, 'id' | 'vehicle_id' | 'status' | 'planned_source' | 'planned_key'>,
  vehicleId: string,
  source?: 'vehicle_rental' | 'vehicle_financing',
): boolean {
  if (!vehicleId || lancamento.vehicle_id !== vehicleId) return false;
  if (!isPlannedLancamento(lancamento)) return false;

  const matchesFinancing =
    lancamento.planned_source === 'vehicle_financing' &&
    (Boolean(lancamento.planned_key?.startsWith(`financing_${vehicleId}_`)) ||
      lancamento.id.startsWith(truncateId(`plan_fin_${vehicleId}_`, 128)));
  const matchesRental =
    lancamento.planned_source === 'vehicle_rental' &&
    (Boolean(lancamento.planned_key?.startsWith(`rental_${vehicleId}_`)) ||
      lancamento.id.startsWith(truncateId(`plan_rent_${vehicleId}_`, 128)));

  if (source === 'vehicle_financing') return matchesFinancing;
  if (source === 'vehicle_rental') return matchesRental;
  return matchesFinancing || matchesRental;
}

function buildInstallmentObservation(
  vehicleName: string,
  installmentNumber: number,
  total: number,
): string {
  return total > 0
    ? `Parcela ${installmentNumber}/${total} - ${vehicleName}`
    : `Parcela do financiamento - ${vehicleName}`;
}

function buildRentalObservation(vehicleName: string, isWeekly: boolean): string {
  return `Aluguel ${isWeekly ? 'semanal' : 'mensal'} previsto - ${vehicleName}`;
}

function computeRentalDatesForVehicle(
  vehicle: Vehicle,
  today: Date,
  defaultMaxDate: Date,
  firstOnly: boolean,
): { dates: string[]; isWeekly: boolean } {
  const contractStart = parseDateSafe(vehicle.contract_start_date);
  const contractEnd = parseDateSafe(vehicle.contract_end_date);
  const effectiveMaxDate =
    contractEnd && contractEnd < defaultMaxDate ? contractEnd : defaultMaxDate;

  if (effectiveMaxDate < today) {
    return { dates: [], isWeekly: vehicle.rental_billing_period === 'weekly' };
  }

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
      const fallbackStart = contractStart && contractStart > today ? contractStart : today;
      if (!contractEnd || fallbackStart <= contractEnd) {
        dates = [formatDateSafe(fallbackStart)];
      }
    } else {
      dates = [dates[0]];
    }
  }

  return { dates, isWeekly };
}

/**
 * Generates idempotent upcoming planned entries for active rented and financed vehicles.
 * - Never generates entries with dates before todayStr.
 * - Caps horizon to monthsAhead (default: 3 months).
 * - Avoids duplicates against BOTH realized and planned existing entries (including manual/imported entries in the same month for monthly payments).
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

  const currentMonthStartStr = `${todayStr.slice(0, 7)}-01`;
  const cappedMonths = Math.max(1, Math.min(3, Math.floor(monthsAhead)));
  const defaultMaxDate = addMonths(today, cappedMonths);

  const rentalCategory = findRentalCategory(categorias);
  const installmentCategory = findVehicleInstallmentCategory(categorias);
  const categoriasById = new Map<string, Categoria>(categorias.map((c) => [c.id, c]));

  const existingKeys = new Set<string>();
  const existingDocIds = new Set<string>();
  const existingVehicleCatDate = new Set<string>();
  const existingRentalDates = new Set<string>();
  const existingRentalMonths = new Set<string>();
  const existingInstallmentRealizedMonths = new Set<string>();
  const existingInstallmentPlannedMonths = new Set<string>();

  for (const item of existingLancamentos) {
    if (item.id) existingDocIds.add(item.id);
    if (item.planned_key) existingKeys.add(item.planned_key);
    const d = (item.data || '').slice(0, 10);
    const ym = d.slice(0, 7);
    if (item.vehicle_id && item.categoria_id && d) {
      existingVehicleCatDate.add(`${item.vehicle_id}__${item.categoria_id}__${d}`);
    }
    if (item.vehicle_id && d) {
      if (isLancamentoMatchingSource(item, 'vehicle_rental', categoriasById, rentalCategory?.id)) {
        existingRentalDates.add(`${item.vehicle_id}__${d}`);
        if (ym.length === 7) existingRentalMonths.add(`${item.vehicle_id}__${ym}`);
      }
      if (isLancamentoMatchingSource(item, 'vehicle_financing', categoriasById, installmentCategory?.id)) {
        if (ym.length === 7) {
          if (isPlannedLancamento(item)) {
            existingInstallmentPlannedMonths.add(`${item.vehicle_id}__${ym}`);
          } else {
            existingInstallmentRealizedMonths.add(`${item.vehicle_id}__${ym}`);
          }
        }
      }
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

      const { dates, isWeekly } = computeRentalDatesForVehicle(
        vehicle,
        today,
        defaultMaxDate,
        firstOnly,
      );

      for (const dateStr of dates) {
        if (isWeekly ? dateStr < todayStr : dateStr < currentMonthStartStr) continue;
        const ym = dateStr.slice(0, 7);
        const plannedKey = buildPlannedKey('vehicle_rental', vehicle.id, dateStr);
        const docId = buildPlannedDocId('vehicle_rental', vehicle.id, dateStr);
        const comboKey = `${vehicle.id}__${rentalCategory.id}__${dateStr}`;
        const dateKey = `${vehicle.id}__${dateStr}`;
        const monthKey = `${vehicle.id}__${ym}`;

        if (
          existingDocIds.has(docId) ||
          existingKeys.has(plannedKey) ||
          existingVehicleCatDate.has(comboKey) ||
          existingRentalDates.has(dateKey) ||
          (!isWeekly && existingRentalMonths.has(monthKey))
        ) {
          continue;
        }

        existingDocIds.add(docId);
        existingKeys.add(plannedKey);
        existingVehicleCatDate.add(comboKey);
        existingRentalDates.add(dateKey);
        if (!isWeekly) existingRentalMonths.add(monthKey);

        drafts.push({
          docId,
          payload: {
            user_id: userId,
            tipo: 'despesa',
            categoria_id: rentalCategory.id,
            vehicle_id: vehicle.id,
            valor: value,
            data: dateStr,
            observacao: buildRentalObservation(vehicle.name, isWeekly),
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
      }

      let scheduledOffset = 0;
      for (const dateStr of dates) {
        if (dateStr < currentMonthStartStr) continue;
        if (scheduledOffset >= remaining) break;

        const ym = dateStr.slice(0, 7);
        const monthKey = `${vehicle.id}__${ym}`;
        const plannedKey = buildPlannedKey('vehicle_financing', vehicle.id, dateStr);
        const docId = buildPlannedDocId('vehicle_financing', vehicle.id, dateStr);
        const comboKey = `${vehicle.id}__${installmentCategory.id}__${dateStr}`;

        // A realized/manual entry already paid in this month prevents duplicate generation
        // without consuming one of the remaining unpaid future installments.
        if (existingInstallmentRealizedMonths.has(monthKey)) {
          continue;
        }

        // An existing planned entry for this month occupies one of the remaining slots.
        if (
          existingInstallmentPlannedMonths.has(monthKey) ||
          existingDocIds.has(docId) ||
          existingKeys.has(plannedKey) ||
          existingVehicleCatDate.has(comboKey)
        ) {
          scheduledOffset += 1;
          continue;
        }

        const installmentNumber = paid + scheduledOffset + 1;
        scheduledOffset += 1;

        existingDocIds.add(docId);
        existingKeys.add(plannedKey);
        existingVehicleCatDate.add(comboKey);
        existingInstallmentPlannedMonths.add(monthKey);

        drafts.push({
          docId,
          payload: {
            user_id: userId,
            tipo: 'despesa',
            categoria_id: installmentCategory.id,
            vehicle_id: vehicle.id,
            valor: value,
            data: dateStr,
            observacao: buildInstallmentObservation(vehicle.name, installmentNumber, total),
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

export interface VehiclePlannedDiagnostic {
  todayStr: string;
  currentMonthStartStr: string;
  maxDateStr: string;
  userIdPresent: boolean;
  vehicleId: string;
  vehicleName: string;
  status: string;
  rawType: string;
  rawOwnershipType: string | null;
  resolvedOwnership: string;
  isActive: boolean;
  installmentValue: number;
  installmentsTotal: number;
  installmentsPaid: number;
  remainingInstallments: number;
  paymentDueDay: number;
  contractValue: number;
  rentalBillingPeriod: string | null;
  rentalDueDay: number | null;
  contractStartDate: string | null;
  contractEndDate: string | null;
  targetCategoryFound: boolean;
  targetCategoryId: string | null;
  targetCategoryName: string | null;
  targetCategoryTipo: string | null;
  availableCategoriesCount: number;
  sampleCategoryNames: string[];
  existingLancamentosCount: number;
  existingForVehicleCount: number;
  candidateDates: string[];
  skippedDates: Array<{ dateStr: string; reason: string }>;
  globalSkipReason: string | null;
  wouldCreateDates: string[];
}

/**
 * Pure diagnostic explainer detailing exactly why planned entries would be created
 * or skipped for a single vehicle (never mutates state or throws).
 */
export function explainVehiclePlannedGeneration(params: {
  userId: string;
  vehicle: Vehicle;
  categorias: Categoria[];
  existingLancamentos: Lancamento[];
  todayStr?: string;
  monthsAhead?: number;
}): VehiclePlannedDiagnostic {
  const {
    userId,
    vehicle,
    categorias,
    existingLancamentos,
    todayStr = getTodayDateString(),
    monthsAhead = DEFAULT_PLANNED_HORIZON_MONTHS,
  } = params;

  const today = parseDateSafe(todayStr);
  const currentMonthStartStr = `${todayStr.slice(0, 7)}-01`;
  const cappedMonths = Math.max(1, Math.min(3, Math.floor(monthsAhead)));
  const maxDate = today ? addMonths(today, cappedMonths) : null;
  const maxDateStr = maxDate ? formatDateSafe(maxDate) : '';

  const ownership = resolveVehicleOwnershipType(vehicle);
  const isActive = !vehicle.status || vehicle.status === 'active';
  const financing = calculateFinancingSummary(vehicle);
  const rentalCategory = findRentalCategory(categorias);
  const installmentCategory = findVehicleInstallmentCategory(categorias);
  const targetCat = ownership === 'rented' ? rentalCategory : ownership === 'financed' ? installmentCategory : undefined;
  const categoriasById = new Map<string, Categoria>(categorias.map((c) => [c.id, c]));

  const existingForVehicle = existingLancamentos.filter((l) => l.vehicle_id === vehicle.id);

  const base: VehiclePlannedDiagnostic = {
    todayStr,
    currentMonthStartStr,
    maxDateStr,
    userIdPresent: Boolean(userId),
    vehicleId: vehicle.id || '',
    vehicleName: vehicle.name || '',
    status: vehicle.status || 'undefined(active)',
    rawType: vehicle.type || 'undefined',
    rawOwnershipType: vehicle.ownership_type ?? null,
    resolvedOwnership: ownership,
    isActive,
    installmentValue: Number(vehicle.installment_value) || 0,
    installmentsTotal: financing.totalInstallments,
    installmentsPaid: financing.paidInstallments,
    remainingInstallments: financing.remainingInstallments,
    paymentDueDay: Number(vehicle.payment_due_day) || 0,
    contractValue: Number(vehicle.contract_value) || 0,
    rentalBillingPeriod: vehicle.rental_billing_period ?? null,
    rentalDueDay: vehicle.rental_due_day ?? null,
    contractStartDate: vehicle.contract_start_date ?? null,
    contractEndDate: vehicle.contract_end_date ?? null,
    targetCategoryFound: Boolean(targetCat),
    targetCategoryId: targetCat?.id ?? null,
    targetCategoryName: targetCat?.nome ?? null,
    targetCategoryTipo: targetCat?.tipo ?? null,
    availableCategoriesCount: categorias.length,
    sampleCategoryNames: categorias.slice(0, 12).map((c) => `${c.nome}(${c.tipo})`),
    existingLancamentosCount: existingLancamentos.length,
    existingForVehicleCount: existingForVehicle.length,
    candidateDates: [],
    skippedDates: [],
    globalSkipReason: null,
    wouldCreateDates: [],
  };

  if (!userId) return { ...base, globalSkipReason: 'missing_user_id' };
  if (!vehicle?.id) return { ...base, globalSkipReason: 'missing_vehicle_id' };
  if (!today || !maxDate) return { ...base, globalSkipReason: 'invalid_today' };
  if (!isActive) return { ...base, globalSkipReason: 'inactive_status' };
  if (ownership === 'paid_off') return { ...base, globalSkipReason: 'paid_off_ownership' };

  const existingKeys = new Set<string>();
  const existingDocIds = new Set<string>();
  const existingVehicleCatDate = new Set<string>();
  const existingRentalDates = new Set<string>();
  const existingRentalMonths = new Set<string>();
  const existingInstallmentRealizedMonths = new Set<string>();
  const existingInstallmentPlannedMonths = new Set<string>();

  for (const item of existingLancamentos) {
    if (item.id) existingDocIds.add(item.id);
    if (item.planned_key) existingKeys.add(item.planned_key);
    const d = (item.data || '').slice(0, 10);
    const ym = d.slice(0, 7);
    if (item.vehicle_id && item.categoria_id && d) {
      existingVehicleCatDate.add(`${item.vehicle_id}__${item.categoria_id}__${d}`);
    }
    if (item.vehicle_id && d) {
      if (isLancamentoMatchingSource(item, 'vehicle_rental', categoriasById, rentalCategory?.id)) {
        existingRentalDates.add(`${item.vehicle_id}__${d}`);
        if (ym.length === 7) existingRentalMonths.add(`${item.vehicle_id}__${ym}`);
      }
      if (isLancamentoMatchingSource(item, 'vehicle_financing', categoriasById, installmentCategory?.id)) {
        if (ym.length === 7) {
          if (isPlannedLancamento(item)) {
            existingInstallmentPlannedMonths.add(`${item.vehicle_id}__${ym}`);
          } else {
            existingInstallmentRealizedMonths.add(`${item.vehicle_id}__${ym}`);
          }
        }
      }
    }
  }

  if (ownership === 'financed') {
    if (base.installmentValue <= 0) return { ...base, globalSkipReason: 'non_positive_installment_value' };
    if (base.remainingInstallments <= 0) return { ...base, globalSkipReason: 'no_remaining_installments' };
    if (base.paymentDueDay < 1 || base.paymentDueDay > 31) return { ...base, globalSkipReason: 'invalid_due_day' };
    if (!installmentCategory) return { ...base, globalSkipReason: 'missing_category' };

    const candidateDates = getMonthlyOccurrences(base.paymentDueDay, today, maxDate);
    base.candidateDates = candidateDates;
    if (candidateDates.length === 0) return { ...base, globalSkipReason: 'no_dates_in_window' };

    let scheduledOffset = 0;
    for (const dateStr of candidateDates) {
      if (dateStr < currentMonthStartStr) {
        base.skippedDates.push({ dateStr, reason: 'before_current_month' });
        continue;
      }
      if (scheduledOffset >= base.remainingInstallments) {
        base.skippedDates.push({ dateStr, reason: 'exceeds_remaining_installments' });
        break;
      }
      const ym = dateStr.slice(0, 7);
      const monthKey = `${vehicle.id}__${ym}`;
      const plannedKey = buildPlannedKey('vehicle_financing', vehicle.id, dateStr);
      const docId = buildPlannedDocId('vehicle_financing', vehicle.id, dateStr);
      const comboKey = `${vehicle.id}__${installmentCategory.id}__${dateStr}`;

      if (existingInstallmentRealizedMonths.has(monthKey)) {
        base.skippedDates.push({ dateStr, reason: 'existing_realized_month' });
        continue;
      }
      if (existingInstallmentPlannedMonths.has(monthKey)) {
        base.skippedDates.push({ dateStr, reason: 'existing_planned_month' });
        scheduledOffset += 1;
        continue;
      }
      if (existingDocIds.has(docId)) {
        base.skippedDates.push({ dateStr, reason: 'existing_doc_id' });
        scheduledOffset += 1;
        continue;
      }
      if (existingKeys.has(plannedKey)) {
        base.skippedDates.push({ dateStr, reason: 'existing_planned_key' });
        scheduledOffset += 1;
        continue;
      }
      if (existingVehicleCatDate.has(comboKey)) {
        base.skippedDates.push({ dateStr, reason: 'existing_vehicle_cat_date' });
        scheduledOffset += 1;
        continue;
      }
      scheduledOffset += 1;
      base.wouldCreateDates.push(dateStr);
    }

    if (base.wouldCreateDates.length === 0) {
      base.globalSkipReason = 'all_dates_skipped';
    }
    return base;
  }

  // Rented
  if (base.contractValue <= 0) return { ...base, globalSkipReason: 'non_positive_contract_value' };
  if (!rentalCategory) return { ...base, globalSkipReason: 'missing_category' };

  const contractEnd = parseDateSafe(vehicle.contract_end_date);
  const effectiveMaxDate = contractEnd && contractEnd < maxDate ? contractEnd : maxDate;
  if (effectiveMaxDate < today) return { ...base, globalSkipReason: 'contract_ended' };

  const { dates, isWeekly } = computeRentalDatesForVehicle(vehicle, today, maxDate, false);
  base.candidateDates = dates;
  if (dates.length === 0) return { ...base, globalSkipReason: 'no_dates_in_window' };

  for (const dateStr of dates) {
    if (isWeekly ? dateStr < todayStr : dateStr < currentMonthStartStr) {
      base.skippedDates.push({ dateStr, reason: isWeekly ? 'before_today' : 'before_current_month' });
      continue;
    }
    const ym = dateStr.slice(0, 7);
    const plannedKey = buildPlannedKey('vehicle_rental', vehicle.id, dateStr);
    const docId = buildPlannedDocId('vehicle_rental', vehicle.id, dateStr);
    const comboKey = `${vehicle.id}__${rentalCategory.id}__${dateStr}`;
    const dateKey = `${vehicle.id}__${dateStr}`;
    const monthKey = `${vehicle.id}__${ym}`;

    if (existingDocIds.has(docId)) {
      base.skippedDates.push({ dateStr, reason: 'existing_doc_id' });
      continue;
    }
    if (existingKeys.has(plannedKey)) {
      base.skippedDates.push({ dateStr, reason: 'existing_planned_key' });
      continue;
    }
    if (existingVehicleCatDate.has(comboKey)) {
      base.skippedDates.push({ dateStr, reason: 'existing_vehicle_cat_date' });
      continue;
    }
    if (existingRentalDates.has(dateKey)) {
      base.skippedDates.push({ dateStr, reason: 'existing_rental_date' });
      continue;
    }
    if (!isWeekly && existingRentalMonths.has(monthKey)) {
      base.skippedDates.push({ dateStr, reason: 'existing_rental_month' });
      continue;
    }
    base.wouldCreateDates.push(dateStr);
  }

  if (base.wouldCreateDates.length === 0) {
    base.globalSkipReason = 'all_dates_skipped';
  }
  return base;
}

export interface VehiclePlannedSyncPlan {
  toCreate: PlannedEntryDraft[];
  toUpdate: Array<{
    id: string;
    updates: {
      valor: number;
      data: string;
      observacao: string;
      categoria_id: string;
    };
  }>;
  toDeleteIds: string[];
}

/**
 * Computes an idempotent create/update/delete plan for future auto-generated planned
 * entries of a single vehicle (used on vehicle creation, edit, ownership change, or deactivation).
 * Never modifies realized, manual, imported, insurance, or past entries.
 */
export function buildVehiclePlannedSyncPlan(params: {
  userId: string;
  vehicle: Vehicle;
  categorias: Categoria[];
  existingLancamentos: Lancamento[];
  todayStr?: string;
  monthsAhead?: number;
}): VehiclePlannedSyncPlan {
  const {
    userId,
    vehicle,
    categorias,
    existingLancamentos,
    todayStr = getTodayDateString(),
    monthsAhead = DEFAULT_PLANNED_HORIZON_MONTHS,
  } = params;

  const today = parseDateSafe(todayStr);
  if (!userId || !vehicle?.id || !today) {
    return { toCreate: [], toUpdate: [], toDeleteIds: [] };
  }

  const currentMonthStartStr = `${todayStr.slice(0, 7)}-01`;
  const isWeeklyRental =
    resolveVehicleOwnershipType(vehicle) === 'rented' &&
    vehicle.rental_billing_period === 'weekly';
  const rentalManagedFloor = isWeeklyRental ? todayStr : currentMonthStartStr;

  const autoFutureFinancing = existingLancamentos
    .filter(
      (item) =>
        isAutoPlannedForVehicle(item, vehicle.id, 'vehicle_financing') &&
        (item.data || '').slice(0, 10) >= currentMonthStartStr,
    )
    .sort((a, b) => (a.data || '').localeCompare(b.data || ''));

  const autoFutureRental = existingLancamentos
    .filter(
      (item) =>
        isAutoPlannedForVehicle(item, vehicle.id, 'vehicle_rental') &&
        (item.data || '').slice(0, 10) >= rentalManagedFloor,
    )
    .sort((a, b) => (a.data || '').localeCompare(b.data || ''));

  const autoManagedIds = new Set<string>([
    ...autoFutureFinancing.map((i) => i.id),
    ...autoFutureRental.map((i) => i.id),
  ]);

  const nonManagedLancamentos = existingLancamentos.filter((i) => !autoManagedIds.has(i.id));

  const ownership = resolveVehicleOwnershipType(vehicle);
  const isActive = !vehicle.status || vehicle.status === 'active';

  // Inactive or paid-off vehicles must never keep/generate future auto-planned financing/rental entries.
  if (!isActive || ownership === 'paid_off') {
    return {
      toCreate: [],
      toUpdate: [],
      toDeleteIds: [...autoManagedIds],
    };
  }

  const desiredDrafts = generateMissingPlannedVehicleEntries({
    userId,
    vehicles: [vehicle],
    categorias,
    existingLancamentos: nonManagedLancamentos,
    todayStr,
    monthsAhead,
    onlyVehicleId: vehicle.id,
  });

  const targetSource = ownership === 'rented' ? 'vehicle_rental' : 'vehicle_financing';
  const sameSourceExisting =
    ownership === 'rented' ? autoFutureRental : autoFutureFinancing;
  const otherSourceExisting =
    ownership === 'rented' ? autoFutureFinancing : autoFutureRental;

  const toDeleteIds: string[] = otherSourceExisting.map((item) => item.id);
  const toUpdate: VehiclePlannedSyncPlan['toUpdate'] = [];
  const toCreate: PlannedEntryDraft[] = [];

  const matchedExistingIds = new Set<string>();

  for (const draft of desiredDrafts) {
    const draftDate = draft.payload.data.slice(0, 10);
    const draftYm = draftDate.slice(0, 7);

    const match = sameSourceExisting.find((item) => {
      if (matchedExistingIds.has(item.id)) return false;
      const itemDate = (item.data || '').slice(0, 10);
      return isWeeklyRental ? itemDate === draftDate : itemDate.slice(0, 7) === draftYm;
    });

    if (match) {
      matchedExistingIds.add(match.id);
      const changed =
        Math.abs((Number(match.valor) || 0) - (Number(draft.payload.valor) || 0)) > 0.001 ||
        (match.data || '').slice(0, 10) !== draftDate ||
        (match.observacao || '') !== (draft.payload.observacao || '') ||
        match.categoria_id !== draft.payload.categoria_id;

      if (changed) {
        toUpdate.push({
          id: match.id,
          updates: {
            valor: draft.payload.valor,
            data: draftDate,
            observacao: draft.payload.observacao,
            categoria_id: draft.payload.categoria_id,
          },
        });
      }
    } else if (draft.payload.planned_source === targetSource) {
      toCreate.push(draft);
    }
  }

  for (const item of sameSourceExisting) {
    if (!matchedExistingIds.has(item.id)) {
      toDeleteIds.push(item.id);
    }
  }

  return { toCreate, toUpdate, toDeleteIds };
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
