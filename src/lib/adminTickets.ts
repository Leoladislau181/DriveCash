import { SupportTicket, User } from '@/types';

export type TicketStatusFilter = 'all' | SupportTicket['status'];
export type TicketPriorityFilter = 'all' | SupportTicket['priority'];

export interface TicketFilterOptions {
  status: TicketStatusFilter;
  priority: TicketPriorityFilter;
  search: string;
}

export interface TicketStatusCounts {
  all: number;
  open: number;
  in_progress: number;
  resolved: number;
}

export interface QuickReplyTemplate {
  id: string;
  label: string;
  text: string;
}

export const SUPPORT_QUICK_REPLIES: readonly QuickReplyTemplate[] = [
  {
    id: 'analyzing',
    label: 'Em análise',
    text: 'Olá! Recebemos sua mensagem e já estamos analisando o seu caso. Assim que tivermos um retorno, avisamos por aqui.',
  },
  {
    id: 'pix_approved',
    label: 'PIX aprovado',
    text: 'Olá! Seu comprovante foi conferido e o acesso Premium já foi liberado na sua conta. Caso não apareça de imediato, atualize o aplicativo.',
  },
  {
    id: 'pix_resend',
    label: 'Reenviar PIX',
    text: 'Olá! Não conseguimos validar o comprovante enviado. Poderia reenviar uma imagem nítida mostrando valor, data e dados do pagamento?',
  },
  {
    id: 'referral_rule',
    label: 'Indicações',
    text: 'Olá! No programa de indicações, o bônus de 30 dias Premium é liberado assim que o motorista indicado completa 10 lançamentos no aplicativo.',
  },
  {
    id: 'import_help',
    label: 'Importação',
    text: 'Olá! Para importar seu relatório, envie o arquivo em Excel ou CSV na tela de Relatórios. Veículos e categorias novos são cadastrados automaticamente.',
  },
  {
    id: 'closing',
    label: 'Encerramento',
    text: 'Ficamos felizes em ajudar! Vou encerrar este chamado por enquanto, mas se precisar de algo novo é só nos chamar. Boas corridas!',
  },
];

export function countTicketsByStatus(tickets: SupportTicket[]): TicketStatusCounts {
  const counts: TicketStatusCounts = {
    all: tickets.length,
    open: 0,
    in_progress: 0,
    resolved: 0,
  };
  for (const t of tickets) {
    if (t.status === 'open') counts.open += 1;
    else if (t.status === 'in_progress') counts.in_progress += 1;
    else if (t.status === 'resolved') counts.resolved += 1;
  }
  return counts;
}

export function filterSupportTickets(
  tickets: SupportTicket[],
  users: Pick<User, 'id' | 'nome' | 'email'>[],
  options: TicketFilterOptions,
): SupportTicket[] {
  const userMap = new Map<string, Pick<User, 'id' | 'nome' | 'email'>>();
  for (const u of users) {
    userMap.set(u.id, u);
  }

  const normalized = options.search.trim().toLowerCase();

  return tickets
    .filter((ticket) => {
      if (options.status !== 'all' && ticket.status !== options.status) return false;
      if (options.priority !== 'all' && ticket.priority !== options.priority) return false;
      if (normalized.length > 0) {
        const owner = userMap.get(ticket.user_id);
        const haystacks = [
          ticket.subject || '',
          ticket.id || '',
          owner?.nome || '',
          owner?.email || '',
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(normalized))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (options.status === 'all') {
        const resolvedA = a.status === 'resolved' ? 1 : 0;
        const resolvedB = b.status === 'resolved' ? 1 : 0;
        if (resolvedA !== resolvedB) return resolvedA - resolvedB;
      }
      const timeA = new Date(a.updated_at).getTime() || 0;
      const timeB = new Date(b.updated_at).getTime() || 0;
      return timeB - timeA;
    });
}
