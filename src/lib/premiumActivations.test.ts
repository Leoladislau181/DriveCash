import { describe, expect, it } from 'vitest';
import { PaymentReceipt, PremiumActivation, User } from '@/types';
import {
  buildPremiumActivationFirestorePayload,
  calculateActivationRevenueMetrics,
  countActivationsByOrigin,
  filterPremiumActivations,
  getActivationDocIdForReceipt,
  mergeLegacyReceiptsWithActivations,
  parseCurrencyInput,
} from './premiumActivations';

const REF_DATE = new Date(2026, 5, 17, 12, 0, 0, 0); // June 2026

const users: Pick<User, 'id' | 'nome' | 'email'>[] = [
  { id: 'u1', nome: 'Carlos', email: 'carlos@example.com' },
  { id: 'u2', nome: 'Ana', email: 'ana@example.com' },
  { id: 'u3', nome: 'Bruno', email: 'bruno@example.com' },
];

const makeReceipt = (overrides: Partial<PaymentReceipt> = {}): PaymentReceipt => ({
  id: 'rcpt_1',
  user_id: 'u1',
  plan: 'monthly',
  status: 'approved',
  receipt_data: 'data:image/png;base64,abc=',
  created_at: new Date(2026, 5, 10, 10, 0, 0).toISOString(),
  updated_at: new Date(2026, 5, 10, 10, 0, 0).toISOString(),
  reviewed_at: new Date(2026, 5, 12, 10, 0, 0).toISOString(),
  reviewed_by: 'admin@drivecash.app',
  ...overrides,
});

const makeActivation = (overrides: Partial<PremiumActivation> = {}): PremiumActivation => ({
  id: 'act_1',
  user_id: 'u1',
  origin: 'payment',
  days_granted: 30,
  amount: 9.99,
  plan: 'monthly',
  granted_by: 'admin_1',
  granted_by_email: 'admin@drivecash.app',
  activated_at: new Date(2026, 5, 12, 10, 0, 0).toISOString(),
  created_at: new Date(2026, 5, 12, 10, 0, 0).toISOString(),
  updated_at: new Date(2026, 5, 12, 10, 0, 0).toISOString(),
  ...overrides,
});

describe('premiumActivations', () => {
  it('counts receipt approval with origin payment in total and monthly revenue', () => {
    const payload = buildPremiumActivationFirestorePayload(
      {
        userId: 'u1',
        userLabel: 'Carlos',
        origin: 'payment',
        daysGranted: 30,
        newPremiumUntil: new Date(2026, 6, 12).toISOString(),
        amount: 14.99,
        plan: 'monthly',
        receiptId: 'rcpt_1',
        grantedBy: 'admin_1',
        grantedByEmail: 'admin@drivecash.app',
        activatedAt: new Date(2026, 5, 12, 10, 0, 0).toISOString(),
      },
      { createdAt: 'ts', updatedAt: 'ts' },
    );

    expect(payload.origin).toBe('payment');
    expect(payload.amount).toBe(14.99);
    expect(payload.receipt_id).toBe('rcpt_1');
    expect(getActivationDocIdForReceipt('rcpt_1')).toBe('receipt_rcpt_1');

    const receipt = makeReceipt({ id: 'rcpt_1' });
    const display = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({
          id: 'receipt_rcpt_1',
          receipt_id: 'rcpt_1',
          origin: 'payment',
          amount: 14.99,
        }),
      ],
      [receipt],
      users,
    );

    // Deduplicated by receipt_id: only the classified activation remains
    expect(display).toHaveLength(1);
    expect(display[0].displayOrigin).toBe('payment');
    expect(display[0].isLegacy).toBe(false);

    const metrics = calculateActivationRevenueMetrics([receipt], display, 10, 2, REF_DATE);
    expect(metrics.approvedCount).toBe(1);
    expect(metrics.approvedTotalAmount).toBe(14.99);
    expect(metrics.approvedMonthCount).toBe(1);
    expect(metrics.approvedMonthAmount).toBe(14.99);
    expect(metrics.unclassifiedCount).toBe(0);
    expect(metrics.conversionRate).toBe(20);
  });

  it('never counts referral, manual_bonus, or test activations in revenue and strips amount in payload', () => {
    const referralPayload = buildPremiumActivationFirestorePayload(
      {
        userId: 'u2',
        origin: 'referral',
        daysGranted: 15,
        amount: 99,
        grantedBy: 'admin_1',
      },
      { createdAt: 'ts', updatedAt: 'ts' },
    );
    expect(referralPayload.amount).toBeNull();

    const display = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({ id: 'a_ref', user_id: 'u2', origin: 'referral', amount: 50, plan: 'custom' }),
        makeActivation({ id: 'a_bonus', user_id: 'u3', origin: 'manual_bonus', amount: 30, plan: 'custom' }),
        makeActivation({ id: 'a_test', user_id: 'u1', origin: 'test', amount: 10, plan: 'monthly' }),
        makeActivation({ id: 'a_pay', user_id: 'u1', origin: 'payment', amount: 9.99, plan: 'monthly' }),
      ],
      [],
      users,
    );

    const metrics = calculateActivationRevenueMetrics([], display, 10, 4, REF_DATE);
    expect(metrics.approvedCount).toBe(1);
    expect(metrics.approvedTotalAmount).toBe(9.99);
    expect(metrics.approvedMonthAmount).toBe(9.99);

    const counts = countActivationsByOrigin(display);
    expect(counts).toEqual({
      all: 4,
      payment: 1,
      referral: 1,
      manual_bonus: 1,
      test: 1,
      unclassified: 0,
    });
  });

  it('shows legacy approved receipts as unclassified without counting in revenue until classified as payment, and updates revenue on reclassification', () => {
    const legacyReceipt = makeReceipt({
      id: 'rcpt_old',
      user_id: 'u2',
      plan: 'yearly',
      reviewed_at: new Date(2026, 4, 15, 10, 0, 0).toISOString(), // May 2026
    });
    const currentReceipt = makeReceipt({
      id: 'rcpt_jun',
      user_id: 'u1',
      plan: 'monthly',
      reviewed_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(), // June 2026
    });

    // Before classification: legacy receipt is unclassified and excluded from revenue
    const before = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({
          id: 'receipt_rcpt_jun',
          receipt_id: 'rcpt_jun',
          origin: 'payment',
          amount: 9.99,
          activated_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
        }),
      ],
      [legacyReceipt, currentReceipt],
      users,
      { monthly: 9.99, yearly: 99.9 },
    );

    const legacyItem = before.find((item) => item.receipt_id === 'rcpt_old');
    expect(legacyItem?.displayOrigin).toBe('unclassified');
    expect(legacyItem?.isLegacy).toBe(true);
    expect(legacyItem?.amount).toBeNull();
    expect(legacyItem?.suggestedAmount).toBe(99.9);

    const metricsBefore = calculateActivationRevenueMetrics(
      [legacyReceipt, currentReceipt],
      before,
      10,
      2,
      REF_DATE,
    );
    expect(metricsBefore.unclassifiedCount).toBe(1);
    expect(metricsBefore.approvedTotalAmount).toBe(9.99);
    expect(metricsBefore.approvedMonthAmount).toBe(9.99);

    // Reclassify legacy receipt as payment -> enters total revenue (May, not June month revenue)
    const afterClassifyPayment = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({
          id: 'receipt_rcpt_jun',
          receipt_id: 'rcpt_jun',
          origin: 'payment',
          amount: 9.99,
          activated_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
        }),
        makeActivation({
          id: 'receipt_rcpt_old',
          receipt_id: 'rcpt_old',
          user_id: 'u2',
          origin: 'payment',
          days_granted: 365,
          amount: 99.9,
          plan: 'yearly',
          activated_at: legacyReceipt.reviewed_at,
        }),
      ],
      [legacyReceipt, currentReceipt],
      users,
    );
    const metricsAfterPayment = calculateActivationRevenueMetrics(
      [legacyReceipt, currentReceipt],
      afterClassifyPayment,
      10,
      2,
      REF_DATE,
    );
    expect(metricsAfterPayment.unclassifiedCount).toBe(0);
    expect(metricsAfterPayment.approvedTotalAmount).toBe(109.89);
    expect(metricsAfterPayment.approvedMonthAmount).toBe(9.99);
    expect(metricsAfterPayment.approvedYearlyCount).toBe(1);

    // Reclassify June payment to test -> removes it from total & monthly revenue
    const afterReclassifyToTest = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({
          id: 'receipt_rcpt_jun',
          receipt_id: 'rcpt_jun',
          origin: 'test',
          amount: null,
          activated_at: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
        }),
        makeActivation({
          id: 'receipt_rcpt_old',
          receipt_id: 'rcpt_old',
          user_id: 'u2',
          origin: 'payment',
          days_granted: 365,
          amount: 99.9,
          plan: 'yearly',
          activated_at: legacyReceipt.reviewed_at,
        }),
      ],
      [legacyReceipt, currentReceipt],
      users,
    );
    const metricsAfterTest = calculateActivationRevenueMetrics(
      [legacyReceipt, currentReceipt],
      afterReclassifyToTest,
      10,
      2,
      REF_DATE,
    );
    expect(metricsAfterTest.approvedCount).toBe(1);
    expect(metricsAfterTest.approvedTotalAmount).toBe(99.9);
    expect(metricsAfterTest.approvedMonthAmount).toBe(0);
  });

  it('filters activations by origin and search term and parses BRL currency strings', () => {
    const items = mergeLegacyReceiptsWithActivations(
      [
        makeActivation({ id: 'a1', user_id: 'u1', origin: 'payment', note: 'Pix confirmado' }),
        makeActivation({ id: 'a2', user_id: 'u2', origin: 'test', note: 'Conta teste QA' }),
        makeActivation({ id: 'a3', user_id: 'u3', origin: 'manual_bonus', note: 'Cortesia suporte' }),
      ],
      [],
      users,
    );

    expect(filterPremiumActivations(items, { origin: 'test', search: '' }).map((i) => i.id)).toEqual(['a2']);
    expect(filterPremiumActivations(items, { origin: 'all', search: 'cortesia' }).map((i) => i.id)).toEqual(['a3']);
    expect(filterPremiumActivations(items, { origin: 'all', search: 'carlos@example.com' }).map((i) => i.id)).toEqual(['a1']);

    expect(parseCurrencyInput('9,99')).toBe(9.99);
    expect(parseCurrencyInput('1.234,56')).toBe(1234.56);
    expect(parseCurrencyInput('19.90')).toBe(19.9);
    expect(parseCurrencyInput('')).toBeNull();
    expect(parseCurrencyInput('-5')).toBeNull();
    expect(parseCurrencyInput('abc')).toBeNull();
  });
});
