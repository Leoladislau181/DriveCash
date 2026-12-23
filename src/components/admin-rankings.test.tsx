// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminRankings } from '@/components/admin-rankings';
import type { User } from '@/types';

afterEach(cleanup);

const sampleUsers: User[] = [
  {
    id: 'u1',
    email: 'maria@example.com',
    nome: 'Maria Silva',
    role: 'user',
    status: 'active',
    premium_status: 'none',
    created_at: '2025-05-10T10:00:00.000Z',
    lancamentos_count: 1500,
  },
  {
    id: 'u2',
    email: 'joao@example.com',
    nome: 'João Souza',
    role: 'user',
    status: 'active',
    premium_status: 'none',
    created_at: '2026-12-20T10:00:00.000Z',
    lancamentos_count: 12,
  },
];

describe('AdminRankings', () => {
  it('renders both rankings collapsed by default and toggles each independently', () => {
    const onSelectUser = vi.fn();
    render(
      <AdminRankings users={sampleUsers} totalLancamentos={1512} onSelectUser={onSelectUser} />,
    );

    expect(screen.getByText('Ranking: mais lançamentos')).toBeTruthy();
    expect(screen.getByText('Ranking: contas mais novas')).toBeTruthy();
    expect(screen.queryByText('Maria Silva')).toBeNull();
    expect(screen.queryByText('João Souza')).toBeNull();

    const expandButtons = screen.getAllByRole('button', { name: 'Expandir' });
    expect(expandButtons).toHaveLength(2);
    expect(expandButtons[0].getAttribute('aria-expanded')).toBe('false');
    expect(expandButtons[1].getAttribute('aria-expanded')).toBe('false');

    // Expand only the first ranking ("mais lançamentos")
    fireEvent.click(expandButtons[0]);
    expect(screen.getByText('Maria Silva')).toBeTruthy();
    expect(screen.getByText('1.500')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Minimizar' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Expandir' })).toHaveLength(1);

    // Clicking a user still calls onSelectUser
    fireEvent.click(screen.getByText('Maria Silva'));
    expect(onSelectUser).toHaveBeenCalledWith(sampleUsers[0]);

    // Collapse the first ranking back
    fireEvent.click(screen.getByRole('button', { name: 'Minimizar' }));
    expect(screen.queryByText('Maria Silva')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Expandir' })).toHaveLength(2);

    // Expand the second ranking ("contas mais novas")
    fireEvent.click(screen.getAllByRole('button', { name: 'Expandir' })[1]);
    expect(screen.getByText('João Souza')).toBeTruthy();
    expect(screen.getByText('20/12/2026')).toBeTruthy();
  });
});
