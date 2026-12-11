import { PaymentReceipt, User } from '@/types';

export const PLAN_PRICES: Record<'monthly' | 'yearly', number> = {
  monthly: 9.99,
  yearly: 59.99,
};

export const MAX_REJECTION_REASON_LENGTH = 500;

export const REJECTION_REASON_PRESETS: readonly string[] = [
  'Comprovante ilegível',
  'Valor divergente do plano selecionado',
  'Pagamento não localizado na conta',
  'Comprovante duplicado',
];

export type PaymentStatusFilter = 'all' | 'pending' | 'approved' | 'rejected';
export type PaymentPlanFilter = 'all' | 'monthly' | 'yearly';

export interface EnrichedPaymentReceipt extends PaymentReceipt {
  amount: number;
  user_name?: string;
  user_email?: string;
}

export interface PaymentMetrics {
  pendingCount: number;
  pendingAmount: number;
  approvedCount: number;
  approvedTotalAmount: number;
  approvedMonthCount: number;
  approvedMonthAmount: number;
  approvedMonthlyCount: number;
  approvedYearlyCount: number;
  rejectedCount: number;
  conversionRate: number;
}

export interface PaymentFilterOptions {
  status: PaymentStatusFilter;
  plan: PaymentPlanFilter;
  search: string;
}

export function getPlanPrice(
  plan: string | undefined,
  planPrices: Record<'monthly' | 'yearly', number> = PLAN_PRICES,
): number {
  return plan === 'yearly' ? planPrices.yearly : planPrices.monthly;
}

export function getPlanLabel(plan: string | undefined): string {
  return plan === 'yearly' ? 'Anual' : 'Mensal';
}

export function isSafeReceiptImageUrl(url: string | undefined | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function formatCurrencyBRL(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function enrichPaymentReceipts(
  receipts: PaymentReceipt[],
  users: Pick<User, 'id' | 'nome' | 'email'>[],
  planPrices: Record<'monthly' | 'yearly', number> = PLAN_PRICES,
): EnrichedPaymentReceipt[] {
  const userMap = new Map<string, Pick<User, 'id' | 'nome' | 'email'>>();
  for (const u of users) {
    userMap.set(u.id, u);
  }

  return receipts.map((receipt) => {
    const owner = userMap.get(receipt.user_id);
    return {
      ...receipt,
      amount: getPlanPrice(receipt.plan, planPrices),
      user_name: owner?.nome,
      user_email: owner?.email,
    };
  });
}

export function calculatePaymentMetrics(
  receipts: PaymentReceipt[],
  totalUsers: number,
  activePremiumUsers: number,
  referenceDate: Date = new Date(),
  planPrices: Record<'monthly' | 'yearly', number> = PLAN_PRICES,
): PaymentMetrics {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();

  let pendingCount = 0;
  let pendingAmount = 0;
  let approvedCount = 0;
  let approvedTotalAmount = 0;
  let approvedMonthCount = 0;
  let approvedMonthAmount = 0;
  let approvedMonthlyCount = 0;
  let approvedYearlyCount = 0;
  let rejectedCount = 0;

  for (const receipt of receipts) {
    const price = getPlanPrice(receipt.plan, planPrices);
    if (receipt.status === 'pending') {
      pendingCount += 1;
      pendingAmount += price;
    } else if (receipt.status === 'approved') {
      approvedCount += 1;
      approvedTotalAmount += price;
      if (receipt.plan === 'yearly') {
        approvedYearlyCount += 1;
      } else {
        approvedMonthlyCount += 1;
      }
      const dateStr = receipt.reviewed_at || receipt.updated_at || receipt.created_at;
      const parsed = new Date(dateStr);
      if (
        !Number.isNaN(parsed.getTime()) &&
        parsed.getFullYear() === refYear &&
        parsed.getMonth() === refMonth
      ) {
        approvedMonthCount += 1;
        approvedMonthAmount += price;
      }
    } else if (receipt.status === 'rejected') {
      rejectedCount += 1;
    }
  }

  const conversionRate =
    totalUsers > 0
      ? Math.round(((Math.max(0, activePremiumUsers) / totalUsers) * 100 + Number.EPSILON) * 10) / 10
      : 0;

  return {
    pendingCount,
    pendingAmount: roundMoney(pendingAmount),
    approvedCount,
    approvedTotalAmount: roundMoney(approvedTotalAmount),
    approvedMonthCount,
    approvedMonthAmount: roundMoney(approvedMonthAmount),
    approvedMonthlyCount,
    approvedYearlyCount,
    rejectedCount,
    conversionRate,
  };
}

export function filterPaymentReceipts(
  receipts: EnrichedPaymentReceipt[],
  filters: PaymentFilterOptions,
): EnrichedPaymentReceipt[] {
  const normalizedSearch = filters.search.trim().toLowerCase();

  return receipts
    .filter((receipt) => {
      if (filters.status !== 'all' && receipt.status !== filters.status) {
        return false;
      }
      if (filters.plan !== 'all' && receipt.plan !== filters.plan) {
        return false;
      }
      if (normalizedSearch.length > 0) {
        const haystacks = [
          receipt.id,
          receipt.user_id,
          receipt.user_name || '',
          receipt.user_email || '',
          receipt.rejection_reason || '',
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(normalizedSearch))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      // Pending receipts always appear first when showing all statuses
      if (filters.status === 'all' && a.status !== b.status) {
        if (a.status === 'pending') return -1;
        if (b.status === 'pending') return 1;
      }
      const timeA = new Date(a.created_at).getTime() || 0;
      const timeB = new Date(b.created_at).getTime() || 0;
      return timeB - timeA;
    });
}
