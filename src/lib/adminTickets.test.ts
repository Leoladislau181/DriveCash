import { describe, expect, it } from 'vitest';
import { SupportTicket } from '@/types';
import {
  SUPPORT_QUICK_REPLIES,
  countTicketsByStatus,
  filterSupportTickets,
} from './adminTickets';

const makeTicket = (overrides: Partial<SupportTicket> = {}): SupportTicket => ({
  id: 't1',
  user_id: 'u1',
  subject: 'Dúvida sobre PIX',
  status: 'open',
  priority: 'normal',
  created_at: '2026-06-10T10:00:00.000Z',
  updated_at: '2026-06-10T12:00:00.000Z',
  ...overrides,
});

describe('adminTickets', () => {
  const users = [
    { id: 'u1', nome: 'Lucas Pereira', email: 'lucas@example.com' },
    { id: 'u2', nome: 'Fernanda Costa', email: 'fernanda@example.com' },
  ];

  const tickets: SupportTicket[] = [
    makeTicket({ id: 't_resolved', user_id: 'u1', status: 'resolved', priority: 'high', updated_at: '2026-06-15T12:00:00.000Z' }),
    makeTicket({ id: 't_open_low', user_id: 'u2', subject: 'Sugestão de categoria', status: 'open', priority: 'low', updated_at: '2026-06-12T12:00:00.000Z' }),
    makeTicket({ id: 't_prog_high', user_id: 'u1', subject: 'Erro no comprovante', status: 'in_progress', priority: 'high', updated_at: '2026-06-14T12:00:00.000Z' }),
  ];

  it('counts tickets by status accurately', () => {
    expect(countTicketsByStatus(tickets)).toEqual({
      all: 3,
      open: 1,
      in_progress: 1,
      resolved: 1,
    });
  });

  it('places active tickets before resolved ones when showing all', () => {
    const result = filterSupportTickets(tickets, users, {
      status: 'all',
      priority: 'all',
      search: '',
    });
    expect(result.map((t) => t.id)).toEqual(['t_prog_high', 't_open_low', 't_resolved']);
  });

  it('filters by status, priority, and search matching user or subject', () => {
    expect(
      filterSupportTickets(tickets, users, { status: 'all', priority: 'high', search: 'lucas' }).map(
        (t) => t.id,
      ),
    ).toEqual(['t_prog_high', 't_resolved']);

    expect(
      filterSupportTickets(tickets, users, {
        status: 'open',
        priority: 'low',
        search: 'categoria',
      }).map((t) => t.id),
    ).toEqual(['t_open_low']);

    expect(
      filterSupportTickets(tickets, users, {
        status: 'open',
        priority: 'high',
        search: '',
      }),
    ).toEqual([]);
  });

  it('exposes non-empty Portuguese quick reply templates', () => {
    expect(SUPPORT_QUICK_REPLIES.length).toBeGreaterThanOrEqual(4);
    for (const tpl of SUPPORT_QUICK_REPLIES) {
      expect(tpl.label.trim().length).toBeGreaterThan(0);
      expect(tpl.text.trim().length).toBeGreaterThan(10);
    }
  });
});
