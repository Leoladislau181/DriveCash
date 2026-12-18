import * as XLSX from 'xlsx';
import { format } from 'date-fns';
import { User } from '@/types';
import { ADMIN_BOOTSTRAP_EMAIL } from '@/lib/firestoreHelpers';
import { getEffectivePremiumUntil } from '@/lib/utils';

export const PREMIUM_DAY_PRESETS = [7, 15, 30, 365] as const;
export const EXPIRING_SOON_DAYS = 7;
export const RECENTLY_EXPIRED_DAYS = 30;
export const MAX_CUSTOM_DAYS_ADJUSTMENT = 3650;

export type UserDateFilter = 'all' | '7days' | 'month' | '90days';
export type UserPlanStatusFilter =
  | 'all'
  | 'free'
  | 'premium'
  | 'expiringSoon'
  | 'recentlyExpired'
  | 'blocked'
  | 'admins';
export type UserSortBy = 'newest' | 'expiringAsc' | 'mostLancamentos' | 'highestVolume';

export interface UserFilterSortOptions {
  search: string;
  dateFilter: UserDateFilter;
  planFilter: UserPlanStatusFilter;
  sortBy: UserSortBy;
}

export interface UserQuickCounts {
  all: number;
  expiringSoon: number;
  recentlyExpired: number;
  blocked: number;
  admins: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateSafe(value: string | undefined | null): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() <= 1971) {
    return null;
  }
  return parsed;
}

export function isUserPremiumActive(
  user: Pick<User, 'premium_until' | 'referred_by' | 'created_at' | 'status'>,
  now: Date = new Date(),
): boolean {
  const until = parseDateSafe(getEffectivePremiumUntil(user));
  return until !== null && until.getTime() > now.getTime();
}

export function isUserExpiringSoon(
  user: Pick<User, 'premium_until' | 'referred_by' | 'created_at' | 'status'>,
  now: Date = new Date(),
  days: number = EXPIRING_SOON_DAYS,
): boolean {
  const until = parseDateSafe(getEffectivePremiumUntil(user));
  if (!until) return false;
  const diff = until.getTime() - now.getTime();
  return diff > 0 && diff <= days * MS_PER_DAY;
}

export function isUserRecentlyExpired(
  user: Pick<User, 'premium_until' | 'referred_by' | 'created_at' | 'status'>,
  now: Date = new Date(),
  days: number = RECENTLY_EXPIRED_DAYS,
): boolean {
  const until = parseDateSafe(getEffectivePremiumUntil(user));
  if (!until) return false;
  const elapsed = now.getTime() - until.getTime();
  return elapsed >= 0 && elapsed <= days * MS_PER_DAY;
}

export function getDaysRemaining(
  premiumUntil: string | undefined | null,
  now: Date = new Date(),
): number | null {
  const until = parseDateSafe(premiumUntil);
  if (!until) return null;
  return Math.ceil((until.getTime() - now.getTime()) / MS_PER_DAY);
}

export function getSubscriptionStatusLabel(
  user: Pick<User, 'premium_status' | 'premium_until' | 'referred_by' | 'created_at' | 'status'>,
  now: Date = new Date(),
): string {
  if (user.premium_status === 'pending') return 'Pendente';
  if (isUserExpiringSoon(user, now)) return 'Premium (Vence em breve)';
  if (isUserPremiumActive(user, now)) return 'Premium';
  if (isUserRecentlyExpired(user, now)) return 'Vencido recentemente';
  if (parseDateSafe(getEffectivePremiumUntil(user))) return 'Expirado';
  return 'Grátis';
}

export function calculateAdjustedPremiumUntil(
  currentPremiumUntil: string | undefined | null,
  deltaDays: number,
  now: Date = new Date(),
): { premium_until: string | null; premium_status: 'active' | 'none' } {
  const rounded = Math.trunc(deltaDays);
  if (!Number.isFinite(rounded) || rounded === 0) {
    const existing = parseDateSafe(currentPremiumUntil);
    if (existing && existing.getTime() > now.getTime()) {
      return { premium_until: existing.toISOString(), premium_status: 'active' };
    }
    return { premium_until: null, premium_status: 'none' };
  }

  const clamped = Math.max(-MAX_CUSTOM_DAYS_ADJUSTMENT, Math.min(MAX_CUSTOM_DAYS_ADJUSTMENT, rounded));
  const current = parseDateSafe(currentPremiumUntil);
  const baseMs = current && current.getTime() > now.getTime() ? current.getTime() : now.getTime();
  const nextMs = baseMs + clamped * MS_PER_DAY;

  if (nextMs <= now.getTime()) {
    return { premium_until: null, premium_status: 'none' };
  }

  return {
    premium_until: new Date(nextMs).toISOString(),
    premium_status: 'active',
  };
}

export function buildExactPremiumUntilIso(dateInput: string): string | null {
  const trimmed = dateInput.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);

  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date.toISOString();
}

export function toDateInputValue(iso: string | undefined | null): string {
  const parsed = parseDateSafe(iso);
  if (!parsed) return '';
  return format(parsed, 'yyyy-MM-dd');
}

export function isBootstrapAdminEmail(
  email: string | undefined | null,
  bootstrapEmail: string = ADMIN_BOOTSTRAP_EMAIL,
): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === bootstrapEmail.trim().toLowerCase();
}

export function canManageAdminRole(
  actor: Pick<User, 'id'>,
  target: Pick<User, 'id' | 'email'>,
  bootstrapEmail: string = ADMIN_BOOTSTRAP_EMAIL,
): { allowed: boolean; reason?: string } {
  if (actor.id === target.id) {
    return { allowed: false, reason: 'Você não pode alterar sua própria permissão.' };
  }
  if (isBootstrapAdminEmail(target.email, bootstrapEmail)) {
    return { allowed: false, reason: 'Administrador principal protegido.' };
  }
  return { allowed: true };
}

export function computeUserQuickCounts(
  users: User[],
  now: Date = new Date(),
): UserQuickCounts {
  let expiringSoon = 0;
  let recentlyExpired = 0;
  let blocked = 0;
  let admins = 0;

  for (const u of users) {
    if (isUserExpiringSoon(u, now)) expiringSoon += 1;
    if (isUserRecentlyExpired(u, now)) recentlyExpired += 1;
    if (u.status === 'blocked') blocked += 1;
    if (u.role === 'admin') admins += 1;
  }

  return {
    all: users.length,
    expiringSoon,
    recentlyExpired,
    blocked,
    admins,
  };
}

export function filterAndSortAdminUsers(
  users: User[],
  options: UserFilterSortOptions,
  now: Date = new Date(),
): User[] {
  const normalizedSearch = options.search.trim().toLowerCase();

  const filtered = users.filter((u) => {
    if (normalizedSearch.length > 0) {
      const haystacks = [u.email || '', u.nome || '', u.telefone || '', u.id || ''];
      if (!haystacks.some((h) => h.toLowerCase().includes(normalizedSearch))) {
        return false;
      }
    }

    const createdAt = parseDateSafe(u.created_at);
    if (options.dateFilter === 'month') {
      if (
        !createdAt ||
        createdAt.getMonth() !== now.getMonth() ||
        createdAt.getFullYear() !== now.getFullYear()
      ) {
        return false;
      }
    } else if (options.dateFilter === '90days') {
      const cutoff = now.getTime() - 90 * MS_PER_DAY;
      if (!createdAt || createdAt.getTime() < cutoff) return false;
    } else if (options.dateFilter === '7days') {
      const cutoff = now.getTime() - 7 * MS_PER_DAY;
      if (!createdAt || createdAt.getTime() < cutoff) return false;
    }

    const activePremium = isUserPremiumActive(u, now);
    if (options.planFilter === 'free' && activePremium) return false;
    if (options.planFilter === 'premium' && !activePremium) return false;
    if (options.planFilter === 'expiringSoon' && !isUserExpiringSoon(u, now)) return false;
    if (options.planFilter === 'recentlyExpired' && !isUserRecentlyExpired(u, now)) return false;
    if (options.planFilter === 'blocked' && u.status !== 'blocked') return false;
    if (options.planFilter === 'admins' && u.role !== 'admin') return false;

    return true;
  });

  return filtered.sort((a, b) => {
    const createdA = parseDateSafe(a.created_at)?.getTime() ?? 0;
    const createdB = parseDateSafe(b.created_at)?.getTime() ?? 0;

    if (options.sortBy === 'mostLancamentos') {
      const diff = (b.lancamentos_count ?? 0) - (a.lancamentos_count ?? 0);
      return diff !== 0 ? diff : createdB - createdA;
    }

    if (options.sortBy === 'highestVolume') {
      const diff = (b.total_movimentado ?? 0) - (a.total_movimentado ?? 0);
      return diff !== 0 ? diff : createdB - createdA;
    }

    if (options.sortBy === 'expiringAsc') {
      const untilA = parseDateSafe(getEffectivePremiumUntil(a))?.getTime() ?? null;
      const untilB = parseDateSafe(getEffectivePremiumUntil(b))?.getTime() ?? null;
      const nowMs = now.getTime();

      const rank = (ts: number | null): number => {
        if (ts === null) return 2;
        return ts > nowMs ? 0 : 1;
      };

      const rankDiff = rank(untilA) - rank(untilB);
      if (rankDiff !== 0) return rankDiff;

      if (untilA !== null && untilB !== null) {
        // Active subscriptions: soonest expiration first; expired: most recently expired first
        return untilA > nowMs ? untilA - untilB : untilB - untilA;
      }

      return createdB - createdA;
    }

    return createdB - createdA;
  });
}

export function sanitizeSpreadsheetCell(value: string): string {
  const trimmedStart = value.trimStart();
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    return `'${value}`;
  }
  return value;
}

function formatDateBR(iso: string | undefined | null): string {
  const parsed = parseDateSafe(iso);
  return parsed ? format(parsed, 'dd/MM/yyyy') : '';
}

export interface AdminUserExportRow {
  ID: string;
  Nome: string;
  'E-mail': string;
  Telefone: string;
  Permissão: string;
  'Status da Conta': string;
  Assinatura: string;
  Plano: string;
  'Vencimento Premium': string;
  Veículos: number;
  Lançamentos: number;
  'Volume Movimentado (R$)': number;
  'Código de Indicação': string;
  'Data de Cadastro': string;
}

export function buildUsersExportRows(
  users: User[],
  now: Date = new Date(),
): AdminUserExportRow[] {
  return users.map((u) => ({
    ID: sanitizeSpreadsheetCell(u.id || ''),
    Nome: sanitizeSpreadsheetCell(u.nome || ''),
    'E-mail': sanitizeSpreadsheetCell(u.email || ''),
    Telefone: sanitizeSpreadsheetCell(u.telefone || ''),
    Permissão: u.role === 'admin' ? 'Administrador' : 'Usuário',
    'Status da Conta': u.status === 'blocked' ? 'Bloqueado' : 'Ativo',
    Assinatura: getSubscriptionStatusLabel(u, now),
    Plano: u.premium_plan === 'yearly' ? 'Anual' : u.premium_plan === 'monthly' ? 'Mensal' : '',
    'Vencimento Premium': formatDateBR(getEffectivePremiumUntil(u)),
    Veículos: Number(u.vehicle_count ?? 0),
    Lançamentos: Number(u.lancamentos_count ?? 0),
    'Volume Movimentado (R$)': Math.round(((Number(u.total_movimentado ?? 0)) + Number.EPSILON) * 100) / 100,
    'Código de Indicação': sanitizeSpreadsheetCell(u.referral_code || ''),
    'Data de Cadastro': formatDateBR(u.created_at),
  }));
}

function escapeCsvField(raw: string | number): string {
  const str = typeof raw === 'number' ? raw.toFixed(Number.isInteger(raw) ? 0 : 2).replace('.', ',') : raw;
  if (/[;"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildUsersCsv(users: User[], now: Date = new Date()): string {
  const rows = buildUsersExportRows(users, now);
  const headers: (keyof AdminUserExportRow)[] = [
    'ID',
    'Nome',
    'E-mail',
    'Telefone',
    'Permissão',
    'Status da Conta',
    'Assinatura',
    'Plano',
    'Vencimento Premium',
    'Veículos',
    'Lançamentos',
    'Volume Movimentado (R$)',
    'Código de Indicação',
    'Data de Cadastro',
  ];

  const lines = [headers.join(';')];
  for (const row of rows) {
    lines.push(headers.map((key) => escapeCsvField(row[key])).join(';'));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadUsersExcel(users: User[], now: Date = new Date()): void {
  const rows = buildUsersExportRows(users, now);
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 24 },
    { wch: 24 },
    { wch: 30 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
    { wch: 10 },
    { wch: 18 },
    { wch: 10 },
    { wch: 13 },
    { wch: 22 },
    { wch: 18 },
    { wch: 16 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Usuarios');
  const stamp = format(now, 'yyyy-MM-dd');
  XLSX.writeFile(workbook, `drivecash-usuarios-${stamp}.xlsx`);
}

export function downloadUsersCsv(users: User[], now: Date = new Date()): void {
  const csv = buildUsersCsv(users, now);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `drivecash-usuarios-${format(now, 'yyyy-MM-dd')}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
