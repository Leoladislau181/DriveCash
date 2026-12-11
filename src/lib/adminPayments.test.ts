import { describe, expect, it } from 'vitest';
import { PaymentReceipt } from '@/types';
import {
  PLAN_PRICES,
  calculatePaymentMetrics,
  enrichPaymentReceipts,
  filterPaymentReceipts,
  getPlanLabel,
  getPlanPrice,
  isSafeReceiptImageUrl,
} from './adminPayments';

const makeReceipt = (overrides: Partial<PaymentReceipt> = {}): PaymentReceipt => ({
  id: 'rec_1',
  user_id: 'user_1',
  plan: 'monthly',
  status: 'pending',
  receipt_data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
  created_at: '2026-05-10T12:00:00.000Z',
  updated_at: '2026-05-10T12:00:00.000Z',
  ...overrides,
});

describe('adminPayments', () => {
  it('returns accurate plan prices and labels', () => {
    expect(getPlanPrice('monthly')).toBe(PLAN_PRICES.monthly);
    expect(getPlanPrice('yearly')).toBe(PLAN_PRICES.yearly);
    expect(getPlanPrice('monthly')).toBe(9.99);
    expect(getPlanPrice('yearly')).toBe(59.99);
    expect(getPlanLabel('monthly')).toBe('Mensal');
    expect(getPlanLabel('yearly')).toBe('Anual');
  });

  it('validates safe receipt image URLs strictly', () => {
    expect(isSafeReceiptImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeReceiptImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
    expect(isSafeReceiptImageUrl('data:image/webp;base64,UklGRh4=')).toBe(true);
    expect(isSafeReceiptImageUrl('https://storage.googleapis.com/bucket/receipt.jpg')).toBe(true);

    expect(isSafeReceiptImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeReceiptImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeReceiptImageUrl('http://insecure.example.com/receipt.png')).toBe(false);
    expect(isSafeReceiptImageUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isSafeReceiptImageUrl('')).toBe(false);
    expect(isSafeReceiptImageUrl(undefined)).toBe(false);
  });

  it('calculates payment KPIs including current-month revenue and conversion rate', () => {
    const receipts: PaymentReceipt[] = [
      makeReceipt({ id: 'r1', plan: 'monthly', status: 'pending', created_at: '2026-05-18T10:00:00.000Z' }),
      makeReceipt({ id: 'r2', plan: 'yearly', status: 'pending', created_at: '2026-05-19T10:00:00.000Z' }),
      makeReceipt({
        id: 'r3',
        plan: 'monthly',
        status: 'approved',
        created_at: '2026-05-02T10:00:00.000Z',
        reviewed_at: '2026-05-03T10:00:00.000Z',
      }),
      makeReceipt({
        id: 'r4',
        plan: 'yearly',
        status: 'approved',
        created_at: '2026-04-29T10:00:00.000Z',
        reviewed_at: '2026-05-01T15:00:00.000Z',
      }),
      makeReceipt({
        id: 'r5',
        plan: 'monthly',
        status: 'approved',
        created_at: '2026-04-10T10:00:00.000Z',
        reviewed_at: '2026-04-10T11:00:00.000Z',
      }),
      makeReceipt({
        id: 'r6',
        plan: 'yearly',
        status: 'rejected',
        rejection_reason: 'Comprovante ilegível',
        created_at: '2026-05-12T10:00:00.000Z',
      }),
    ];

    const metrics = calculatePaymentMetrics(receipts, 40, 10, new Date('2026-05-20T12:00:00.000Z'));

    expect(metrics.pendingCount).toBe(2);
    expect(metrics.pendingAmount).toBe(69.98);
    expect(metrics.approvedCount).toBe(3);
    expect(metrics.approvedTotalAmount).toBe(79.97);
    expect(metrics.approvedMonthCount).toBe(2);
    expect(metrics.approvedMonthAmount).toBe(69.98);
    expect(metrics.approvedMonthlyCount).toBe(2);
    expect(metrics.approvedYearlyCount).toBe(1);
    expect(metrics.rejectedCount).toBe(1);
    expect(metrics.conversionRate).toBe(25);
  });

  it('handles zero users without producing NaN conversion rate', () => {
    const metrics = calculatePaymentMetrics([], 0, 0, new Date('2026-05-20T12:00:00.000Z'));
    expect(metrics.conversionRate).toBe(0);
    expect(metrics.approvedTotalAmount).toBe(0);
    expect(metrics.pendingAmount).toBe(0);
  });

  it('filters by status, plan, search query, and orders pending receipts first', () => {
    const users = [
      { id: 'u1', nome: 'Carlos Silva', email: 'carlos@example.com' },
      { id: 'u2', nome: 'Mariana Souza', email: 'mariana@example.com' },
    ];
    const enriched = enrichPaymentReceipts(
      [
        makeReceipt({ id: 'rec_old_approved', user_id: 'u1', plan: 'yearly', status: 'approved', created_at: '2026-05-19T12:00:00.000Z' }),
        makeReceipt({ id: 'rec_pending_1', user_id: 'u2', plan: 'monthly', status: 'pending', created_at: '2026-05-15T12:00:00.000Z' }),
        makeReceipt({ id: 'rec_pending_2', user_id: 'u1', plan: 'yearly', status: 'pending', created_at: '2026-05-17T12:00:00.000Z' }),
        makeReceipt({ id: 'rec_rejected', user_id: 'u2', plan: 'monthly', status: 'rejected', rejection_reason: 'Valor divergente', created_at: '2026-05-20T12:00:00.000Z' }),
      ],
      users,
    );

    const allSorted = filterPaymentReceipts(enriched, { status: 'all', plan: 'all', search: '' });
    expect(allSorted.map((r) => r.id)).toEqual([
      'rec_pending_2',
      'rec_pending_1',
      'rec_rejected',
      'rec_old_approved',
    ]);

    const onlyYearlyCarlos = filterPaymentReceipts(enriched, {
      status: 'all',
      plan: 'yearly',
      search: 'carlos',
    });
    expect(onlyYearlyCarlos.map((r) => r.id)).toEqual(['rec_pending_2', 'rec_old_approved']);

    const byReceiptId = filterPaymentReceipts(enriched, {
      status: 'rejected',
      plan: 'all',
      search: 'divergente',
    });
    expect(byReceiptId.map((r) => r.id)).toEqual(['rec_rejected']);
  });
});
