// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DisplayPremiumActivation } from '@/lib/premiumActivations';
import { AdminActivationsTab } from './admin-activations-tab';

const sampleActivations: DisplayPremiumActivation[] = [
  {
    id: 'act_pay',
    user_id: 'u1',
    user_name: 'Carlos Pagante',
    user_email: 'carlos@example.com',
    displayOrigin: 'payment',
    days_granted: 30,
    amount: 9.99,
    suggestedAmount: 9.99,
    plan: 'monthly',
    granted_by: 'admin_1',
    granted_by_email: 'admin@drivecash.app',
    displayDate: '2026-06-16T12:00:00.000Z',
    isLegacy: false,
  },
  {
    id: 'act_bonus',
    user_id: 'u2',
    user_name: 'Ana Cortesia',
    user_email: 'ana@example.com',
    displayOrigin: 'manual_bonus',
    days_granted: 15,
    amount: null,
    suggestedAmount: null,
    plan: 'custom',
    granted_by: 'admin_1',
    granted_by_email: 'admin@drivecash.app',
    note: 'Suporte VIP',
    displayDate: '2026-06-15T12:00:00.000Z',
    isLegacy: false,
  },
  {
    id: 'legacy_receipt_r_old',
    user_id: 'u3',
    user_name: 'Bruno Antigo',
    user_email: 'bruno@example.com',
    displayOrigin: 'unclassified',
    days_granted: 365,
    amount: null,
    suggestedAmount: 99.9,
    plan: 'yearly',
    receipt_id: 'r_old',
    granted_by: '',
    granted_by_email: 'admin@drivecash.app',
    note: 'Comprovante antigo anterior ao controle de origem',
    displayDate: '2026-05-10T12:00:00.000Z',
    isLegacy: true,
  },
];

describe('AdminActivationsTab', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows confirmed revenue only for payment origin and filters by origin tabs', () => {
    render(
      <AdminActivationsTab
        activations={sampleActivations}
        isUpdating={false}
        onUpdateOrigin={() => {}}
      />,
    );

    expect(screen.getAllByText(/9,99/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/99,90/)).toBeNull();

    // Filter to Sem origem definida
    fireEvent.click(screen.getByRole('button', { name: /Sem origem definida/i }));
    expect(screen.getAllByText('Bruno Antigo').length).toBeGreaterThan(0);
    expect(screen.queryByText('Carlos Pagante')).toBeNull();
    expect(screen.queryByText('Ana Cortesia')).toBeNull();

    // Filter to Pagamento
    fireEvent.click(screen.getByRole('button', { name: /Pagamento/i }));
    expect(screen.getAllByText('Carlos Pagante').length).toBeGreaterThan(0);
    expect(screen.queryByText('Bruno Antigo')).toBeNull();
  });

  it('allows classifying a legacy activation as test without changing expiration', async () => {
    const onUpdateOrigin = vi.fn().mockResolvedValue(undefined);
    render(
      <AdminActivationsTab
        activations={sampleActivations}
        isUpdating={false}
        onUpdateOrigin={onUpdateOrigin}
      />,
    );

    // Filter to legacy unclassified item and open modal
    fireEvent.click(screen.getByRole('button', { name: /Sem origem definida/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Classificar' }));

    expect(
      screen.getByText(/O vencimento Premium do usuário não será alterado/i),
    ).toBeTruthy();

    // Default origin for legacy items is already 'test'
    const noteField = screen.getByLabelText('Observação (opcional)');
    fireEvent.change(noteField, { target: { value: 'Era conta de teste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação' }));

    await waitFor(() => {
      expect(onUpdateOrigin).toHaveBeenCalledWith(sampleActivations[2], {
        origin: 'test',
        amount: null,
        note: 'Era conta de teste',
      });
    });
  });

  it('allows editing an existing activation to payment and validates currency amount', async () => {
    const onUpdateOrigin = vi.fn().mockResolvedValue(undefined);
    render(
      <AdminActivationsTab
        activations={[sampleActivations[0]]}
        isUpdating={false}
        onUpdateOrigin={onUpdateOrigin}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Editar origem' })[0]);
    const amountInput = screen.getByLabelText('Valor do pagamento (R$)');
    fireEvent.change(amountInput, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação' }));

    expect(screen.getByRole('alert').textContent).toContain('Informe um valor válido em R$');
    expect(onUpdateOrigin).not.toHaveBeenCalled();

    fireEvent.change(amountInput, { target: { value: '14,90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação' }));

    await waitFor(() => {
      expect(onUpdateOrigin).toHaveBeenCalledWith(sampleActivations[0], {
        origin: 'payment',
        amount: 14.9,
        note: '',
      });
    });
  });
});
