import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AdminPaymentsTab } from './admin-payments-tab';
import { PaymentReceipt, User } from '@/types';
import { mergeLegacyReceiptsWithActivations } from '@/lib/premiumActivations';

const makeUser = (id: string, nome: string, email: string): User => ({
  id,
  nome,
  email,
  role: 'user',
  status: 'active',
  premium_status: 'active',
  created_at: new Date().toISOString(),
});

describe('AdminPaymentsTab', () => {
  it('keeps test-origin receipts out of revenue R$ while matching approved counts with the list', () => {
    const nowIso = new Date().toISOString();
    const users = [
      makeUser('u1', 'Carlos Teste', 'carlos@example.com'),
      makeUser('u2', 'Ana Pagante', 'ana@example.com'),
    ];
    const receipts: PaymentReceipt[] = [
      {
        id: 'rcpt_test',
        user_id: 'u1',
        plan: 'monthly',
        status: 'approved',
        receipt_data: 'data:image/png;base64,abc=',
        created_at: nowIso,
        updated_at: nowIso,
        reviewed_at: nowIso,
      },
      {
        id: 'rcpt_pay',
        user_id: 'u2',
        plan: 'yearly',
        status: 'approved',
        receipt_data: 'data:image/png;base64,abc=',
        created_at: nowIso,
        updated_at: nowIso,
        reviewed_at: nowIso,
      },
      {
        id: 'rcpt_pend',
        user_id: 'u1',
        plan: 'monthly',
        status: 'pending',
        receipt_data: 'data:image/png;base64,abc=',
        created_at: nowIso,
        updated_at: nowIso,
      },
    ];

    const activations = mergeLegacyReceiptsWithActivations(
      [
        {
          id: 'receipt_rcpt_test',
          receipt_id: 'rcpt_test',
          user_id: 'u1',
          origin: 'test',
          days_granted: 30,
          amount: null,
          plan: 'monthly',
          granted_by: 'admin_1',
          activated_at: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 'receipt_rcpt_pay',
          receipt_id: 'rcpt_pay',
          user_id: 'u2',
          origin: 'payment',
          days_granted: 365,
          amount: 59.99,
          plan: 'yearly',
          granted_by: 'admin_1',
          activated_at: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      receipts,
      users,
      { monthly: 9.99, yearly: 59.99 },
    );

    render(
      <AdminPaymentsTab
        receipts={receipts}
        activations={activations}
        users={users}
        totalUsers={2}
        activePremiumUsers={2}
        processingReceiptId={null}
        planPrices={{ monthly: 9.99, yearly: 59.99 }}
        onApprove={vi.fn()}
        onRequestReject={vi.fn()}
      />,
    );

    // Revenue R$ counts ONLY the payment-origin receipt (R$ 59,99), NOT the test receipt
    expect(screen.getAllByText(/R\$\s*59,99/).length).toBeGreaterThanOrEqual(2);
    // Counts on the cards match the displayed list (2 approved this month: 1 monthly + 1 yearly)
    expect(screen.getByText(/2 aprovados este mês \(1 pago\)/i)).toBeTruthy();
    expect(screen.getByText(/1 mensal • 1 anual/i)).toBeTruthy();
    expect(screen.getByText(/1 na receita \(1 teste\/bônus\)/i)).toBeTruthy();
  });

  it('shows R$ 0,00 revenue when all approved receipts are origin test while still showing their count', () => {
    const nowIso = new Date().toISOString();
    const users = [makeUser('u1', 'Carlos Teste', 'carlos@example.com')];
    const receipts: PaymentReceipt[] = [
      {
        id: 'rcpt_only_test',
        user_id: 'u1',
        plan: 'monthly',
        status: 'approved',
        receipt_data: 'data:image/png;base64,abc=',
        created_at: nowIso,
        updated_at: nowIso,
        reviewed_at: nowIso,
      },
    ];

    const activations = mergeLegacyReceiptsWithActivations(
      [
        {
          id: 'receipt_rcpt_only_test',
          receipt_id: 'rcpt_only_test',
          user_id: 'u1',
          origin: 'test',
          days_granted: 30,
          amount: null,
          plan: 'monthly',
          granted_by: 'admin_1',
          activated_at: nowIso,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      receipts,
      users,
      { monthly: 9.99, yearly: 59.99 },
    );

    render(
      <AdminPaymentsTab
        receipts={receipts}
        activations={activations}
        users={users}
        totalUsers={1}
        activePremiumUsers={1}
        processingReceiptId={null}
        planPrices={{ monthly: 9.99, yearly: 59.99 }}
        onApprove={vi.fn()}
        onRequestReject={vi.fn()}
      />,
    );

    expect(screen.getByText(/1 aprovado este mês \(0 pagos\)/i)).toBeTruthy();
    expect(screen.getByText(/1 mensal • 0 anual/i)).toBeTruthy();
    expect(screen.getByText(/0 na receita \(1 teste\/bônus\)/i)).toBeTruthy();
  });
});
