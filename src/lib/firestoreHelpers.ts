import { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import {
  CalculatorGoal,
  Categoria,
  Lancamento,
  Manutencao,
  PaymentReceipt,
  ReferralRecord,
  SupportMessage,
  SupportTicket,
  User,
  Vehicle,
  VehicleInsurance,
  WorkShift,
} from '@/types';
import { db, handleFirestoreError, OperationType, stripUndefined } from '@/lib/firebase';
import { REFERRAL_WELCOME_DAYS } from '@/lib/utils';
import {
  clearPendingLegalAcceptance,
  DEFAULT_LEGAL_SETTINGS,
  docToLegalSettings,
  LEGAL_SETTINGS_DOC_ID,
  loadPendingLegalAcceptance,
} from '@/lib/legal';

export const ADMIN_BOOTSTRAP_EMAIL = 'leoladislau181@gmail.com';

export function tsToIso(val: unknown, fallback: string = new Date().toISOString()): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const secs = Number((val as { seconds: number }).seconds);
    if (!Number.isNaN(secs)) return new Date(secs * 1000).toISOString();
  }
  return fallback;
}

export function generateReferralCode(seed?: string): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 8; i++) {
    const idx = Math.floor(Math.random() * chars.length);
    result += chars[idx];
  }
  if (seed && seed.length >= 2) {
    const clean = seed.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 3);
    if (clean.length >= 2) {
      return `${clean}${result.slice(0, 8 - clean.length)}`;
    }
  }
  return result;
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function truncateString(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return String(val).trim().slice(0, maxLen);
}

export function calculateExtendedPremiumUntil(currentPremiumUntil?: string, daysToAdd: number = 30): string {
  const now = new Date();
  let baseDate = now;
  if (currentPremiumUntil) {
    const parsed = new Date(currentPremiumUntil);
    if (!Number.isNaN(parsed.getTime()) && parsed > now) {
      baseDate = parsed;
    }
  }
  const next = new Date(baseDate.getTime() + daysToAdd * 24 * 60 * 60 * 1000);
  return next.toISOString();
}

export function sanitizeLancamentoInput(
  input: Omit<Lancamento, 'id' | 'created_at' | 'categorias' | 'vehicles'>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    user_id: input.user_id,
    tipo: input.tipo,
    categoria_id: input.categoria_id,
    valor: Math.max(0, Number(input.valor) || 0),
    data: truncateString(input.data, 20),
    observacao: truncateString(input.observacao ?? '', 500),
  };

  if (input.vehicle_id) payload.vehicle_id = truncateString(input.vehicle_id, 128);
  if (input.shift_id) payload.shift_id = truncateString(input.shift_id, 128);
  if (input.odometer !== undefined && input.odometer !== null && !Number.isNaN(Number(input.odometer))) {
    payload.odometer = Number(input.odometer);
  }
  if (input.fuel_liters !== undefined && input.fuel_liters !== null && !Number.isNaN(Number(input.fuel_liters))) {
    payload.fuel_liters = Number(input.fuel_liters);
  }
  if (
    input.fuel_price_per_liter !== undefined &&
    input.fuel_price_per_liter !== null &&
    !Number.isNaN(Number(input.fuel_price_per_liter))
  ) {
    payload.fuel_price_per_liter = Number(input.fuel_price_per_liter);
  }
  if (input.fuel_type) payload.fuel_type = truncateString(input.fuel_type, 20);
  if (input.is_full_tank !== undefined && input.is_full_tank !== null) {
    payload.is_full_tank = Boolean(input.is_full_tank);
  }
  if (input.group_id) payload.group_id = truncateString(input.group_id, 128);
  if (
    input.odometro_receita !== undefined &&
    input.odometro_receita !== null &&
    !Number.isNaN(Number(input.odometro_receita))
  ) {
    payload.odometro_receita = Number(input.odometro_receita);
  }
  if (input.km_rodados !== undefined && input.km_rodados !== null && !Number.isNaN(Number(input.km_rodados))) {
    payload.km_rodados = Number(input.km_rodados);
  }
  if (input.status === 'planned' || input.status === 'realized') {
    payload.status = input.status;
  }
  if (
    input.planned_source === 'manual' ||
    input.planned_source === 'vehicle_rental' ||
    input.planned_source === 'vehicle_financing' ||
    input.planned_source === 'vehicle_insurance'
  ) {
    payload.planned_source = input.planned_source;
  }
  if (input.planned_key) {
    payload.planned_key = truncateString(input.planned_key, 128);
  }

  return stripUndefined(payload);
}

export function docToProfile(id: string, data: Record<string, unknown>): User {
  return {
    id: (data.id as string) || id,
    email: String(data.email || ''),
    nome: (data.nome as string | undefined) || undefined,
    telefone: (data.telefone as string | undefined) || undefined,
    foto_url: (data.foto_url as string | undefined) || undefined,
    referral_code: (data.referral_code as string | undefined) || undefined,
    referred_by: (data.referred_by as string | undefined) || undefined,
    referred_bonus_days_snapshot:
      typeof data.referred_bonus_days_snapshot === 'number' &&
      Number.isInteger(data.referred_bonus_days_snapshot) &&
      data.referred_bonus_days_snapshot >= 1 &&
      data.referred_bonus_days_snapshot <= 365
        ? data.referred_bonus_days_snapshot
        : undefined,
    premium_until: (data.premium_until as string | undefined) || undefined,
    premium_status: (data.premium_status as User['premium_status']) || 'none',
    premium_plan: (data.premium_plan as User['premium_plan']) || undefined,
    payment_receipt_id: (data.payment_receipt_id as string | undefined) || undefined,
    was_premium_before_renewal: Boolean(data.was_premium_before_renewal),
    last_rewarded_referral_id: (data.last_rewarded_referral_id as string | undefined) || undefined,
    role: (data.role as User['role']) || 'user',
    status: (data.status as User['status']) || 'active',
    preferences: (data.preferences as User['preferences']) || {},
    legal_accepted_version:
      typeof data.legal_accepted_version === 'number' && Number.isFinite(data.legal_accepted_version)
        ? Math.trunc(data.legal_accepted_version)
        : undefined,
    legal_accepted_at:
      typeof data.legal_accepted_at === 'string' && data.legal_accepted_at.trim().length > 0
        ? data.legal_accepted_at
        : undefined,
    created_at: tsToIso(data.createdAt),
  };
}

export function docToCategoria(id: string, data: Record<string, unknown>): Categoria {
  return {
    id,
    user_id: String(data.user_id || ''),
    nome: String(data.nome || ''),
    tipo: (data.tipo as Categoria['tipo']) || 'despesa',
    is_system_default: Boolean(data.is_system_default),
    is_deductible: data.is_deductible !== undefined ? Boolean(data.is_deductible) : undefined,
    created_at: tsToIso(data.createdAt),
  };
}

export function docToVehicle(id: string, data: Record<string, unknown>): Vehicle {
  const toOptionalNumber = (value: unknown): number | undefined =>
    value !== undefined && value !== null ? Number(value) : undefined;
  const rawOwnership = data.ownership_type;
  const ownership_type: Vehicle['ownership_type'] =
    rawOwnership === 'paid_off' || rawOwnership === 'financed' || rawOwnership === 'rented'
      ? rawOwnership
      : undefined;
  const rawBillingPeriod = data.rental_billing_period;
  const rental_billing_period: Vehicle['rental_billing_period'] =
    rawBillingPeriod === 'weekly' || rawBillingPeriod === 'monthly'
      ? rawBillingPeriod
      : undefined;

  return {
    id,
    user_id: String(data.user_id || ''),
    name: String(data.name || ''),
    plate: String(data.plate || ''),
    type: (data.type as Vehicle['type']) || 'own',
    ownership_type,
    vehicle_category: (data.vehicle_category as Vehicle['vehicle_category']) || 'car',
    status: (data.status as Vehicle['status']) || 'active',
    initial_odometer: Number(data.initial_odometer || 0),
    fuel_type: (data.fuel_type as Vehicle['fuel_type']) || undefined,
    home_energy_rate: toOptionalNumber(data.home_energy_rate),
    estimated_value: toOptionalNumber(data.estimated_value),
    purchase_date: (data.purchase_date as string | undefined) || undefined,
    installment_value: toOptionalNumber(data.installment_value),
    installments_total: toOptionalNumber(data.installments_total),
    installments_paid: toOptionalNumber(data.installments_paid),
    payment_due_day: toOptionalNumber(data.payment_due_day),
    down_payment: toOptionalNumber(data.down_payment),
    total_vehicle_value: toOptionalNumber(data.total_vehicle_value),
    contract_value: toOptionalNumber(data.contract_value),
    contract_start_date: (data.contract_start_date as string | undefined) || undefined,
    contract_end_date: (data.contract_end_date as string | undefined) || undefined,
    contract_initial_km: toOptionalNumber(data.contract_initial_km),
    contract_km_limit: toOptionalNumber(data.contract_km_limit),
    rental_billing_period,
    rental_due_day: toOptionalNumber(data.rental_due_day),
    excess_km_rate: toOptionalNumber(data.excess_km_rate),
    rental_company: (data.rental_company as string | undefined) || undefined,
    profit_goal: toOptionalNumber(data.profit_goal),
    maintenance_reserve: toOptionalNumber(data.maintenance_reserve),
    created_at: tsToIso(data.createdAt),
  };
}

export function docToManutencao(id: string, data: Record<string, unknown>): Manutencao {
  return {
    id,
    user_id: String(data.user_id || ''),
    vehicle_id: String(data.vehicle_id || ''),
    tipo: String(data.tipo || ''),
    intervalo_km: Number(data.intervalo_km || 0),
    ultimo_km_realizado: Number(data.ultimo_km_realizado || 0),
    aviso_km_antes: Number(data.aviso_km_antes || 0),
    created_at: tsToIso(data.createdAt),
  };
}

export function docToWorkShift(id: string, data: Record<string, unknown>): WorkShift {
  return {
    id,
    user_id: String(data.user_id || ''),
    vehicle_id: String(data.vehicle_id || ''),
    type: (data.type as WorkShift['type']) || 'work',
    date: String(data.date || ''),
    start_time: String(data.start_time || ''),
    end_time: (data.end_time as string | undefined) || undefined,
    odometer: data.odometer !== undefined && data.odometer !== null ? Number(data.odometer) : undefined,
    start_odometer:
      data.start_odometer !== undefined && data.start_odometer !== null ? Number(data.start_odometer) : undefined,
    end_odometer:
      data.end_odometer !== undefined && data.end_odometer !== null ? Number(data.end_odometer) : undefined,
    status: (data.status as WorkShift['status']) || undefined,
    paused_at: (data.paused_at as string | undefined) || undefined,
    pause_duration_minutes:
      data.pause_duration_minutes !== undefined && data.pause_duration_minutes !== null
        ? Number(data.pause_duration_minutes)
        : undefined,
    goal: data.goal !== undefined && data.goal !== null ? Number(data.goal) : undefined,
    observacao: typeof data.observacao === 'string' && data.observacao.trim().length > 0 ? data.observacao : undefined,
    group_id: (data.group_id as string | undefined) || undefined,
    created_at: tsToIso(data.createdAt),
  };
}

export function docToLancamento(id: string, data: Record<string, unknown>): Lancamento {
  return {
    id,
    user_id: String(data.user_id || ''),
    tipo: (data.tipo as Lancamento['tipo']) || 'despesa',
    categoria_id: String(data.categoria_id || ''),
    valor: Number(data.valor || 0),
    data: String(data.data || ''),
    observacao: String(data.observacao || ''),
    status: data.status === 'planned' ? 'planned' : 'realized',
    planned_source:
      data.planned_source === 'manual' ||
      data.planned_source === 'vehicle_rental' ||
      data.planned_source === 'vehicle_financing' ||
      data.planned_source === 'vehicle_insurance'
        ? data.planned_source
        : undefined,
    planned_key: (data.planned_key as string | undefined) || undefined,
    created_at: tsToIso(data.createdAt),
    vehicle_id: (data.vehicle_id as string | undefined) || undefined,
    shift_id: (data.shift_id as string | undefined) || undefined,
    odometer: data.odometer !== undefined && data.odometer !== null ? Number(data.odometer) : undefined,
    fuel_liters: data.fuel_liters !== undefined && data.fuel_liters !== null ? Number(data.fuel_liters) : undefined,
    fuel_price_per_liter:
      data.fuel_price_per_liter !== undefined && data.fuel_price_per_liter !== null
        ? Number(data.fuel_price_per_liter)
        : undefined,
    fuel_type: (data.fuel_type as Lancamento['fuel_type']) || undefined,
    is_full_tank: data.is_full_tank !== undefined && data.is_full_tank !== null ? Boolean(data.is_full_tank) : undefined,
    group_id: (data.group_id as string | undefined) || undefined,
    odometro_receita:
      data.odometro_receita !== undefined && data.odometro_receita !== null ? Number(data.odometro_receita) : undefined,
    km_rodados: data.km_rodados !== undefined && data.km_rodados !== null ? Number(data.km_rodados) : undefined,
  };
}

export function docToCalculatorGoal(id: string, data: Record<string, unknown>): CalculatorGoal {
  const toOptionalNonNegativeNumber = (value: unknown): number | undefined => {
    if (value === undefined || value === null) return undefined;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const rawOwnership = data.ownership_type_snapshot;
  const ownership_type_snapshot: CalculatorGoal['ownership_type_snapshot'] =
    rawOwnership === 'paid_off' || rawOwnership === 'financed' || rawOwnership === 'rented'
      ? rawOwnership
      : undefined;
  const rawFuel = data.fuel_type_simulated;
  const fuel_type_simulated: CalculatorGoal['fuel_type_simulated'] =
    rawFuel === 'gasolina' ||
    rawFuel === 'etanol' ||
    rawFuel === 'diesel' ||
    rawFuel === 'gnv' ||
    rawFuel === 'eletrico'
      ? rawFuel
      : undefined;

  return {
    id,
    user_id: String(data.user_id || ''),
    vehicle_id: String(data.vehicle_id || ''),
    mode: (data.mode as CalculatorGoal['mode']) || 'weekly',
    days_per_week: Number(data.days_per_week || 0),
    km_per_day: Number(data.km_per_day || 0),
    profit_goal: Number(data.profit_goal || 0),
    fuel_price: Number(data.fuel_price || 0),
    consumption: Number(data.consumption || 0),
    other_fixed: Number(data.other_fixed || 0),
    min_price_per_km: Number(data.min_price_per_km || 0),
    total_revenue_needed: Number(data.total_revenue_needed || 0),
    daily_gross_target: Number(data.daily_gross_target || 0),
    start_date: String(data.start_date || ''),
    end_date: String(data.end_date || ''),
    created_at: tsToIso(data.createdAt),
    ownership_type_snapshot,
    vehicle_cost_period: toOptionalNonNegativeNumber(data.vehicle_cost_period),
    insurance_cost_period: toOptionalNonNegativeNumber(data.insurance_cost_period),
    depreciation_percent: toOptionalNonNegativeNumber(data.depreciation_percent),
    maintenance_reserve_per_km: toOptionalNonNegativeNumber(data.maintenance_reserve_per_km),
    break_even_price_per_km: toOptionalNonNegativeNumber(data.break_even_price_per_km),
    fuel_type_simulated,
  };
}

export function sanitizeInsuranceInput(
  input: Omit<VehicleInsurance, 'id' | 'created_at' | 'updated_at' | 'syncStatus' | 'syncError' | 'offlineQueueId'>,
): Record<string, unknown> {
  const billingType =
    input.billing_type === 'annual_installments' ? 'annual_installments' : 'monthly_recurring';
  const status = input.status === 'ended' ? 'ended' : 'active';
  const payload: Record<string, unknown> = {
    user_id: truncateString(input.user_id, 128),
    vehicle_id: truncateString(input.vehicle_id, 128),
    insurer: truncateString(input.insurer, 100),
    billing_type: billingType,
    due_day: Math.min(31, Math.max(1, Math.trunc(Number(input.due_day) || 1))),
    start_date: truncateString(input.start_date, 20),
    status,
  };

  if (billingType === 'monthly_recurring') {
    payload.monthly_amount = Math.max(0, Number(input.monthly_amount) || 0);
  } else {
    const annualTotal = Math.max(0, Number(input.annual_total) || 0);
    const installmentsCount = Math.min(120, Math.max(1, Math.trunc(Number(input.installments_count) || 1)));
    payload.annual_total = annualTotal;
    payload.installments_count = installmentsCount;
    payload.monthly_amount = Math.round((annualTotal / installmentsCount) * 100) / 100;
  }

  if (input.end_date && input.end_date.trim().length > 0) {
    payload.end_date = truncateString(input.end_date, 20);
  }
  if (input.ended_at && input.ended_at.trim().length > 0) {
    payload.ended_at = truncateString(input.ended_at, 40);
  }

  return stripUndefined(payload);
}

export function docToInsurance(id: string, data: Record<string, unknown>): VehicleInsurance {
  const billing_type: VehicleInsurance['billing_type'] =
    data.billing_type === 'annual_installments' ? 'annual_installments' : 'monthly_recurring';
  const status: VehicleInsurance['status'] = data.status === 'ended' ? 'ended' : 'active';
  const toOptionalNumber = (value: unknown): number | undefined => {
    if (value === undefined || value === null) return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    id,
    user_id: String(data.user_id || ''),
    vehicle_id: String(data.vehicle_id || ''),
    insurer: String(data.insurer || ''),
    billing_type,
    monthly_amount: toOptionalNumber(data.monthly_amount),
    annual_total: toOptionalNumber(data.annual_total),
    installments_count: toOptionalNumber(data.installments_count),
    due_day: Math.min(31, Math.max(1, Math.trunc(Number(data.due_day) || 1))),
    start_date: String(data.start_date || ''),
    end_date:
      typeof data.end_date === 'string' && data.end_date.trim().length > 0
        ? data.end_date.trim()
        : undefined,
    status,
    ended_at:
      typeof data.ended_at === 'string' && data.ended_at.trim().length > 0
        ? data.ended_at.trim()
        : undefined,
    created_at: tsToIso(data.createdAt),
    updated_at: data.updatedAt ? tsToIso(data.updatedAt) : undefined,
  };
}

export function docToSupportTicket(id: string, data: Record<string, unknown>): SupportTicket {
  return {
    id,
    user_id: String(data.user_id || ''),
    subject: String(data.subject || ''),
    status: (data.status as SupportTicket['status']) || 'open',
    priority: (data.priority as SupportTicket['priority']) || 'normal',
    created_at: tsToIso(data.createdAt),
    updated_at: tsToIso(data.updatedAt),
  };
}

export function docToSupportMessage(id: string, data: Record<string, unknown>): SupportMessage {
  return {
    id,
    ticket_id: String(data.ticket_id || ''),
    user_id: String(data.user_id || ''),
    message: String(data.message || ''),
    is_admin_reply: Boolean(data.is_admin_reply),
    created_at: tsToIso(data.createdAt),
  };
}

export function docToPaymentReceipt(id: string, data: Record<string, unknown>): PaymentReceipt {
  return {
    id,
    user_id: String(data.user_id || ''),
    plan: data.plan === 'yearly' ? 'yearly' : 'monthly',
    status:
      data.status === 'approved' || data.status === 'rejected'
        ? data.status
        : 'pending',
    receipt_data: String(data.receipt_data || ''),
    rejection_reason:
      typeof data.rejection_reason === 'string' && data.rejection_reason.trim().length > 0
        ? data.rejection_reason
        : undefined,
    reviewed_by:
      typeof data.reviewed_by === 'string' && data.reviewed_by.trim().length > 0
        ? data.reviewed_by
        : undefined,
    reviewed_at: data.reviewed_at ? tsToIso(data.reviewed_at) : undefined,
    created_at: tsToIso(data.createdAt),
    updated_at: tsToIso(data.updatedAt),
  };
}

export function docToReferral(id: string, data: Record<string, unknown>): ReferralRecord {
  return {
    id,
    referrer_id: String(data.referrer_id || ''),
    referrer_code: typeof data.referrer_code === 'string' && data.referrer_code ? data.referrer_code : undefined,
    referred_id: String(data.referred_id || id),
    referred_name: String(data.referred_name || ''),
    lancamentos_count: Math.max(0, Number(data.lancamentos_count || 0)),
    last_lancamento_id: typeof data.last_lancamento_id === 'string' && data.last_lancamento_id ? data.last_lancamento_id : undefined,
    rewarded: Boolean(data.rewarded),
    bonus_requested: Boolean(data.bonus_requested),
    bonus_requested_at: data.bonus_requested_at ? tsToIso(data.bonus_requested_at) : undefined,
    created_at: tsToIso(data.createdAt),
    updated_at: tsToIso(data.updatedAt),
  };
}

export async function ensureUserProfile(
  firebaseUser: FirebaseUser,
  referredByCode?: string | null,
): Promise<User> {
  const uid = firebaseUser.uid;
  const profileRef = doc(db, 'profiles', uid);
  const isBootstrapAdmin =
    firebaseUser.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL && firebaseUser.emailVerified === true;

  let existingSnap;
  try {
    existingSnap = await getDoc(profileRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `profiles/${uid}`);
  }

  if (existingSnap && existingSnap.exists()) {
    const profile = docToProfile(existingSnap.id, existingSnap.data());
    if (isBootstrapAdmin && profile.role !== 'admin') {
      profile.role = 'admin';
    }
    return profile;
  }

  // Generate unique referral_code
  const displayName = truncateString(firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Motorista', 120);
  let myCode = generateReferralCode(displayName);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const codeSnap = await getDoc(doc(db, 'referral_codes', myCode));
      if (!codeSnap.exists()) break;
      myCode = generateReferralCode();
    } catch {
      break;
    }
  }

  let validReferrerCode: string | null = null;
  if (referredByCode && /^[a-zA-Z0-9_-]{4,16}$/.test(referredByCode.trim())) {
    const normalizedCode = referredByCode.trim().toUpperCase();
    if (normalizedCode !== myCode) {
      try {
        const refCodeSnap = await getDoc(doc(db, 'referral_codes', normalizedCode));
        if (refCodeSnap.exists()) {
          validReferrerCode = normalizedCode;
        }
      } catch {
        // ignore invalid or unavailable code lookup
      }
    }
  }

  let acceptedVersion = DEFAULT_LEGAL_SETTINGS.version;
  let acceptedAt = new Date().toISOString();
  const pendingLegal = loadPendingLegalAcceptance();
  if (pendingLegal) {
    acceptedVersion = pendingLegal.version;
    acceptedAt = pendingLegal.acceptedAt;
  } else {
    try {
      const legalSnap = await getDoc(doc(db, 'app_settings', LEGAL_SETTINGS_DOC_ID));
      if (legalSnap.exists()) {
        acceptedVersion = docToLegalSettings(legalSnap.data()).version;
      }
    } catch {
      // Fallback to default legal version
    }
  }

  const batch = writeBatch(db);
  const nowTs = serverTimestamp();

  batch.set(doc(db, 'referral_codes', myCode), {
    code: myCode,
    createdAt: nowTs,
  });

  const profileData: Record<string, unknown> = {
    id: uid,
    email: truncateString(firebaseUser.email || `${uid}@drivecash.local`, 255),
    nome: displayName,
    referral_code: myCode,
    role: isBootstrapAdmin ? 'admin' : 'user',
    status: 'active',
    premium_status: 'none',
    legal_accepted_version: acceptedVersion,
    legal_accepted_at: truncateString(acceptedAt, 40),
    preferences: {
      modulo_pessoal: true,
      modulo_turnos: true,
      modulo_abastecimento_detalhado: true,
      modulo_multiplas_categorias: true,
      alerta_manutencao: true,
      modulo_importacao: true,
    },
    createdAt: nowTs,
    updatedAt: nowTs,
  };

  if (firebaseUser.photoURL && firebaseUser.photoURL.length <= 65536) {
    profileData.foto_url = firebaseUser.photoURL;
  }

  let referredBonusDaysSnapshot: number | undefined;
  if (validReferrerCode) {
    let configuredWelcomeDays = REFERRAL_WELCOME_DAYS;
    try {
      const globalSettingsSnap = await getDoc(doc(db, 'app_settings', 'global'));
      if (globalSettingsSnap.exists()) {
        const rawDays = Number(globalSettingsSnap.data()?.referred_bonus_days);
        if (Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 365) {
          configuredWelcomeDays = rawDays;
        }
      }
    } catch {
      // Fallback to default REFERRAL_WELCOME_DAYS (15)
    }

    referredBonusDaysSnapshot = configuredWelcomeDays;
    profileData.referred_by = validReferrerCode;
    profileData.referred_bonus_days_snapshot = referredBonusDaysSnapshot;

    batch.set(doc(db, 'referrals', uid), {
      referrer_code: validReferrerCode,
      referred_id: uid,
      referred_name: truncateString(displayName, 80) || 'Motorista',
      lancamentos_count: 0,
      rewarded: false,
      bonus_requested: false,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  }

  batch.set(profileRef, profileData);

  try {
    await batch.commit();
    clearPendingLegalAcceptance();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${uid}`);
  }

  return {
    id: uid,
    email: String(profileData.email),
    nome: displayName,
    foto_url: (profileData.foto_url as string | undefined) || undefined,
    referral_code: myCode,
    referred_by: validReferrerCode || undefined,
    referred_bonus_days_snapshot: referredBonusDaysSnapshot,
    premium_until: undefined,
    premium_status: 'none',
    role: isBootstrapAdmin ? 'admin' : 'user',
    status: 'active',
    legal_accepted_version: acceptedVersion,
    legal_accepted_at: truncateString(acceptedAt, 40),
    preferences: profileData.preferences as User['preferences'],
    created_at: new Date().toISOString(),
  };
}

export async function attachReferralProgressToBatch(
  batch: WriteBatch,
  userId: string,
  lancamentoId: string,
): Promise<void> {
  if (!userId || !lancamentoId) return;
  try {
    const refDoc = doc(db, 'referrals', userId);
    const snap = await getDoc(refDoc);
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.referred_id !== userId) return;
    if (data.rewarded === true) return;
    const prevCount = Math.max(0, Math.trunc(Number(data.lancamentos_count || 0)));
    if (prevCount >= 10) return;
    if (data.last_lancamento_id === lancamentoId) return;

    batch.update(refDoc, {
      lancamentos_count: prevCount + 1,
      last_lancamento_id: lancamentoId,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical referral progress tracking; never block lancamento creation
  }
}

export async function redeemEligibleReferrals(
  user: User,
  _bonusDays: number = 30,
): Promise<{ redeemedCount: number; requestedCount: number; updatedPremiumUntil?: string }> {
  const path = 'referrals';
  try {
    const snapshots = await Promise.all([
      user.referral_code
        ? getDocs(query(collection(db, path), where('referrer_code', '==', user.referral_code), limit(100))).catch(() => null)
        : Promise.resolve(null),
      getDocs(query(collection(db, path), where('referrer_id', '==', user.id), limit(100))).catch(() => null),
    ]);

    const seenIds = new Set<string>();
    const eligibleDocs: Array<{ id: string }> = [];

    for (const snap of snapshots) {
      if (!snap) continue;
      for (const d of snap.docs) {
        if (seenIds.has(d.id)) continue;
        seenIds.add(d.id);
        const data = d.data();
        if (
          data.rewarded === false &&
          Number(data.lancamentos_count || 0) >= 10 &&
          data.bonus_requested !== true
        ) {
          eligibleDocs.push({ id: d.id });
        }
      }
    }

    if (eligibleDocs.length === 0) {
      return { redeemedCount: 0, requestedCount: 0, updatedPremiumUntil: user.premium_until };
    }

    const batch = writeBatch(db);
    const nowTs = serverTimestamp();
    for (const refDoc of eligibleDocs) {
      batch.update(doc(db, 'referrals', refDoc.id), {
        bonus_requested: true,
        bonus_requested_at: nowTs,
        updatedAt: nowTs,
      });
    }
    await batch.commit();

    return {
      redeemedCount: 0,
      requestedCount: eligibleDocs.length,
      updatedPremiumUntil: user.premium_until,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
