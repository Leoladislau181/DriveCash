import {
  PaymentReceipt,
  PremiumActivation,
  PremiumActivationDisplayOrigin,
  PremiumActivationOrigin,
  User,
} from '@/types';
import { tsToIso, truncateString } from '@/lib/firestoreHelpers';
import { PLAN_PRICES, getPlanPrice } from '@/lib/adminPayments';

export type ActivationOriginFilter = 'all' | PremiumActivationDisplayOrigin;

export const ALL_ACTIVATION_ORIGINS: readonly PremiumActivationOrigin[] = [
  'payment',
  'referral',
  'manual_bonus',
  'test',
];

export const SELECTABLE_MANUAL_ORIGINS: readonly PremiumActivationOrigin[] = [
  'manual_bonus',
  'test',
  'payment',
];

export const ACTIVATION_ORIGIN_META: Record<
  PremiumActivationDisplayOrigin,
  {
    label: string;
    description: string;
    tone: 'emerald' | 'blue' | 'indigo' | 'amber' | 'slate';
  }
> = {
  payment: {
    label: 'Pagamento',
    description: 'Entra na receita',
    tone: 'emerald',
  },
  referral: {
    label: 'Indicação',
    description: 'Não entra na receita',
    tone: 'blue',
  },
  manual_bonus: {
    label: 'Bônus manual',
    description: 'Não entra na receita',
    tone: 'indigo',
  },
  test: {
    label: 'Teste',
    description: 'Não entra na receita',
    tone: 'amber',
  },
  unclassified: {
    label: 'Sem origem definida',
    description: 'Não entra na receita até classificar',
    tone: 'slate',
  },
};

export interface DisplayPremiumActivation {
  id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  user_label?: string;
  displayOrigin: PremiumActivationDisplayOrigin;
  days_granted: number;
  new_premium_until?: string;
  amount: number | null;
  suggestedAmount: number | null;
  plan?: 'monthly' | 'yearly' | 'custom';
  receipt_id?: string;
  referral_id?: string;
  granted_by: string;
  granted_by_email?: string;
  note?: string;
  displayDate: string;
  isLegacy: boolean;
}

export interface ActivationRevenueMetrics {
  pendingCount: number;
  pendingAmount: number;
  rejectedCount: number;
  approvedCount: number;
  approvedTotalAmount: number;
  approvedMonthCount: number;
  approvedMonthAmount: number;
  approvedMonthlyCount: number;
  approvedYearlyCount: number;
  unclassifiedCount: number;
  conversionRate: number;
}

export interface ActivationCountsByOrigin {
  all: number;
  payment: number;
  referral: number;
  manual_bonus: number;
  test: number;
  unclassified: number;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isValidActivationOrigin(value: unknown): value is PremiumActivationOrigin {
  return value === 'payment' || value === 'referral' || value === 'manual_bonus' || value === 'test';
}

export function parseCurrencyInput(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 && raw <= 100000 ? roundMoney(raw) : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support "9,99", "9.99", "1.234,56"
  const normalized =
    trimmed.includes(',') && trimmed.includes('.')
      ? trimmed.replace(/\./g, '').replace(',', '.')
      : trimmed.replace(',', '.');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) return null;
  return roundMoney(parsed);
}

export function docToPremiumActivation(
  id: string,
  data: Record<string, unknown>,
): PremiumActivation {
  const origin: PremiumActivationOrigin = isValidActivationOrigin(data.origin)
    ? data.origin
    : 'manual_bonus';
  const rawDays = Math.trunc(Number(data.days_granted));
  const rawAmount = data.amount === null || data.amount === undefined ? null : Number(data.amount);
  const rawPlan = data.plan;
  const plan: PremiumActivation['plan'] =
    rawPlan === 'monthly' || rawPlan === 'yearly' || rawPlan === 'custom' ? rawPlan : undefined;

  return {
    id,
    user_id: String(data.user_id || ''),
    user_label: typeof data.user_label === 'string' ? data.user_label : undefined,
    origin,
    days_granted: Number.isFinite(rawDays) && rawDays >= 0 ? rawDays : 0,
    new_premium_until: typeof data.new_premium_until === 'string' ? data.new_premium_until : undefined,
    amount:
      rawAmount !== null && Number.isFinite(rawAmount) && rawAmount >= 0
        ? roundMoney(rawAmount)
        : null,
    plan,
    receipt_id: typeof data.receipt_id === 'string' ? data.receipt_id : undefined,
    referral_id: typeof data.referral_id === 'string' ? data.referral_id : undefined,
    granted_by: String(data.granted_by || ''),
    granted_by_email: typeof data.granted_by_email === 'string' ? data.granted_by_email : undefined,
    note: typeof data.note === 'string' ? data.note : undefined,
    activated_at: typeof data.activated_at === 'string' ? data.activated_at : undefined,
    created_at: tsToIso(data.createdAt),
    updated_at: tsToIso(data.updatedAt),
  };
}

export function getActivationDocIdForReceipt(receiptId: string): string {
  const safeId = receiptId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 110);
  return `receipt_${safeId}`;
}

export function mergeLegacyReceiptsWithActivations(
  activations: PremiumActivation[],
  receipts: PaymentReceipt[],
  users: Pick<User, 'id' | 'nome' | 'email'>[],
  planPrices: Record<'monthly' | 'yearly', number> = PLAN_PRICES,
): DisplayPremiumActivation[] {
  const userMap = new Map<string, Pick<User, 'id' | 'nome' | 'email'>>();
  for (const u of users) {
    userMap.set(u.id, u);
  }

  const classifiedReceiptIds = new Set<string>();
  const rows: DisplayPremiumActivation[] = [];

  for (const act of activations) {
    if (act.receipt_id) {
      classifiedReceiptIds.add(act.receipt_id);
    }
    const owner = userMap.get(act.user_id);
    const fallbackAmount =
      act.plan === 'monthly' || act.plan === 'yearly'
        ? getPlanPrice(act.plan, planPrices)
        : null;
    rows.push({
      id: act.id,
      user_id: act.user_id,
      user_name: owner?.nome,
      user_email: owner?.email,
      user_label: act.user_label,
      displayOrigin: act.origin,
      days_granted: act.days_granted,
      new_premium_until: act.new_premium_until,
      amount: act.origin === 'payment' ? act.amount ?? 0 : null,
      suggestedAmount: act.amount ?? fallbackAmount,
      plan: act.plan,
      receipt_id: act.receipt_id,
      referral_id: act.referral_id,
      granted_by: act.granted_by,
      granted_by_email: act.granted_by_email,
      note: act.note,
      displayDate: act.activated_at || act.created_at,
      isLegacy: false,
    });
  }

  for (const receipt of receipts) {
    if (receipt.status !== 'approved') continue;
    if (classifiedReceiptIds.has(receipt.id)) continue;
    const owner = userMap.get(receipt.user_id);
    const displayDate = receipt.reviewed_at || receipt.updated_at || receipt.created_at;
    rows.push({
      id: `legacy_receipt_${receipt.id}`,
      user_id: receipt.user_id,
      user_name: owner?.nome,
      user_email: owner?.email,
      user_label: owner?.nome || owner?.email || receipt.user_id,
      displayOrigin: 'unclassified',
      days_granted: receipt.plan === 'yearly' ? 365 : 30,
      amount: null,
      suggestedAmount: getPlanPrice(receipt.plan, planPrices),
      plan: receipt.plan,
      receipt_id: receipt.id,
      granted_by: '',
      granted_by_email: receipt.reviewed_by || undefined,
      note: 'Comprovante antigo anterior ao controle de origem',
      displayDate,
      isLegacy: true,
    });
  }

  rows.sort((a, b) => {
    const timeA = new Date(a.displayDate).getTime() || 0;
    const timeB = new Date(b.displayDate).getTime() || 0;
    return timeB - timeA;
  });

  return rows;
}

export function countActivationsByOrigin(
  items: DisplayPremiumActivation[],
): ActivationCountsByOrigin {
  const counts: ActivationCountsByOrigin = {
    all: items.length,
    payment: 0,
    referral: 0,
    manual_bonus: 0,
    test: 0,
    unclassified: 0,
  };
  for (const item of items) {
    counts[item.displayOrigin] += 1;
  }
  return counts;
}

/**
 * Calculates Admin revenue KPIs strictly from activations whose origin is 'payment'.
 * Referral bonuses, manual bonuses, tests, and unclassified legacy records NEVER count as revenue.
 */
export function calculateActivationRevenueMetrics(
  receipts: PaymentReceipt[],
  displayActivations: DisplayPremiumActivation[],
  totalUsers: number,
  activePremiumUsers: number,
  referenceDate: Date = new Date(),
  planPrices: Record<'monthly' | 'yearly', number> = PLAN_PRICES,
): ActivationRevenueMetrics {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();

  let pendingCount = 0;
  let pendingAmount = 0;
  let rejectedCount = 0;

  for (const receipt of receipts) {
    if (receipt.status === 'pending') {
      pendingCount += 1;
      pendingAmount += getPlanPrice(receipt.plan, planPrices);
    } else if (receipt.status === 'rejected') {
      rejectedCount += 1;
    }
  }

  let approvedCount = 0;
  let approvedTotalAmount = 0;
  let approvedMonthCount = 0;
  let approvedMonthAmount = 0;
  let approvedMonthlyCount = 0;
  let approvedYearlyCount = 0;
  let unclassifiedCount = 0;

  for (const act of displayActivations) {
    if (act.displayOrigin === 'unclassified') {
      unclassifiedCount += 1;
      continue;
    }
    if (act.displayOrigin !== 'payment') {
      continue;
    }

    const amount = act.amount !== null && Number.isFinite(act.amount) ? act.amount : 0;
    approvedCount += 1;
    approvedTotalAmount += amount;

    if (act.plan === 'yearly') {
      approvedYearlyCount += 1;
    } else if (act.plan === 'monthly') {
      approvedMonthlyCount += 1;
    }

    const parsed = new Date(act.displayDate);
    if (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getFullYear() === refYear &&
      parsed.getMonth() === refMonth
    ) {
      approvedMonthCount += 1;
      approvedMonthAmount += amount;
    }
  }

  const conversionRate =
    totalUsers > 0
      ? Math.round(((Math.max(0, activePremiumUsers) / totalUsers) * 100 + Number.EPSILON) * 10) / 10
      : 0;

  return {
    pendingCount,
    pendingAmount: roundMoney(pendingAmount),
    rejectedCount,
    approvedCount,
    approvedTotalAmount: roundMoney(approvedTotalAmount),
    approvedMonthCount,
    approvedMonthAmount: roundMoney(approvedMonthAmount),
    approvedMonthlyCount,
    approvedYearlyCount,
    unclassifiedCount,
    conversionRate,
  };
}

export function filterPremiumActivations(
  items: DisplayPremiumActivation[],
  filters: {
    origin: ActivationOriginFilter;
    search: string;
  },
): DisplayPremiumActivation[] {
  const normalized = filters.search.trim().toLowerCase();
  return items.filter((item) => {
    if (filters.origin !== 'all' && item.displayOrigin !== filters.origin) {
      return false;
    }
    if (normalized.length > 0) {
      const haystacks = [
        item.id,
        item.user_id,
        item.user_name || '',
        item.user_email || '',
        item.user_label || '',
        item.granted_by_email || '',
        item.note || '',
        item.receipt_id || '',
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(normalized))) {
        return false;
      }
    }
    return true;
  });
}

export interface ActivationPayloadInput {
  userId: string;
  userLabel?: string;
  origin: PremiumActivationOrigin;
  daysGranted: number;
  newPremiumUntil?: string;
  amount?: number | null;
  plan?: 'monthly' | 'yearly' | 'custom';
  receiptId?: string;
  referralId?: string;
  grantedBy: string;
  grantedByEmail?: string;
  note?: string;
  activatedAt?: string;
}

export function buildPremiumActivationFirestorePayload(
  input: ActivationPayloadInput,
  timestamps: { createdAt: unknown; updatedAt: unknown },
): Record<string, unknown> {
  const cleanNote = input.note ? truncateString(input.note, 500) : '';
  const safeDays = Math.max(0, Math.min(3650, Math.trunc(input.daysGranted)));
  const safeAmount =
    input.origin === 'payment' &&
    input.amount !== null &&
    input.amount !== undefined &&
    Number.isFinite(input.amount) &&
    input.amount >= 0
      ? roundMoney(Math.min(100000, input.amount))
      : null;

  return {
    user_id: truncateString(input.userId, 128),
    user_label: input.userLabel ? truncateString(input.userLabel, 255) : null,
    origin: input.origin,
    days_granted: safeDays,
    new_premium_until: input.newPremiumUntil ? truncateString(input.newPremiumUntil, 40) : null,
    amount: safeAmount,
    plan: input.plan ?? null,
    receipt_id: input.receiptId ? truncateString(input.receiptId, 128) : null,
    referral_id: input.referralId ? truncateString(input.referralId, 128) : null,
    granted_by: truncateString(input.grantedBy, 128),
    granted_by_email: input.grantedByEmail ? truncateString(input.grantedByEmail, 255) : null,
    note: cleanNote || null,
    activated_at: input.activatedAt ? truncateString(input.activatedAt, 40) : null,
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  };
}
