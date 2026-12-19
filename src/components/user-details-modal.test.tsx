// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { User } from '@/types';
import { UserDetailsModal } from './user-details-modal';

const targetUser: User = {
  id: 'u_driver_1',
  email: 'motorista@example.com',
  nome: 'Carlos Motorista',
  role: 'user',
  status: 'active',
  premium_status: 'none',
  created_at: '2026-06-01T12:00:00.000Z',
};

describe('UserDetailsModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders errorMsg visibly inside the modal alert when an action fails', () => {
    render(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={targetUser}
        currentAdminId="admin_1"
        errorMsg="Permissão negada ao excluir usuário."
        onToggleStatus={() => {}}
        onAdjustPremiumDays={() => {}}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={() => {}}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Permissão negada ao excluir usuário.');
  });

  it('triggers onDeleteUser on click and disables actions while updating', () => {
    const onDeleteUser = vi.fn();
    const { rerender } = render(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={targetUser}
        currentAdminId="admin_1"
        isUpdating={false}
        onToggleStatus={() => {}}
        onAdjustPremiumDays={() => {}}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={onDeleteUser}
      />,
    );

    const deleteBtn = screen.getByRole('button', { name: 'Excluir Usuário' });
    fireEvent.click(deleteBtn);
    expect(onDeleteUser).toHaveBeenCalledWith('u_driver_1');

    rerender(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={targetUser}
        currentAdminId="admin_1"
        isUpdating={true}
        onToggleStatus={() => {}}
        onAdjustPremiumDays={() => {}}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={onDeleteUser}
      />,
    );

    expect((screen.getByRole('button', { name: 'Excluir Usuário' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('displays derived 15-day welcome trial with Remover Premium action and switches to Gratis when revoked', () => {
    const referredActive: User = {
      ...targetUser,
      referred_by: 'JOAO1234',
      premium_until: undefined,
      created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    };

    const { rerender } = render(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={referredActive}
        currentAdminId="admin_1"
        onToggleStatus={() => {}}
        onAdjustPremiumDays={() => {}}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={() => {}}
      />,
    );

    expect(screen.getByText('Premium')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remover Premium' })).toBeTruthy();

    rerender(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={{ ...referredActive, premium_until: '1970-01-01T00:00:00.000Z' }}
        currentAdminId="admin_1"
        onToggleStatus={() => {}}
        onAdjustPremiumDays={() => {}}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={() => {}}
      />,
    );

    expect(screen.getByText('Grátis')).toBeTruthy();
    expect(screen.getByText('Sem vencimento')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remover Premium' })).toBeNull();
  });

  it('requires choosing an origin before confirming manual positive day grants', () => {
    const onAdjustPremiumDays = vi.fn();
    render(
      <UserDetailsModal
        isOpen={true}
        onClose={() => {}}
        user={targetUser}
        currentAdminId="admin_1"
        onToggleStatus={() => {}}
        onAdjustPremiumDays={onAdjustPremiumDays}
        onSetExactPremiumDate={() => {}}
        onRemovePremium={() => {}}
        onToggleAdminRole={() => {}}
        onDeleteUser={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+30d' }));
    const confirmBtn = screen.getByRole('button', { name: 'Confirmar +30d' }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    expect(onAdjustPremiumDays).not.toHaveBeenCalled();

    // Select Pagamento origin
    fireEvent.click(screen.getByRole('button', { name: 'Selecione a origem...' }));
    fireEvent.click(screen.getByRole('button', { name: /Pagamento \(Entra na receita\)/i }));

    fireEvent.change(screen.getByLabelText('Valor pago (R$)'), { target: { value: '12,50' } });
    fireEvent.change(screen.getByLabelText('Observação (opcional)'), {
      target: { value: 'Pix recebido fora do fluxo' },
    });

    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    expect(onAdjustPremiumDays).toHaveBeenCalledWith('u_driver_1', 30, {
      origin: 'payment',
      amount: 12.5,
      note: 'Pix recebido fora do fluxo',
    });
  });
});
