import { ReferralRecord, User } from '@/types';

export const REFERRAL_GOAL_LANCAMENTOS = 10;
export const REFERRAL_BONUS_DAYS = 30;
export const BURST_WINDOW_HOURS = 24;
export const BURST_THRESHOLD_COUNT = 3;
export const FAST_COMPLETION_MINUTES = 15;

export type ReferralStatus = 'in_progress' | 'eligible' | 'rewarded';
export type ReferralStatusFilter = 'all' | ReferralStatus | 'flagged';

export interface ReferralAbuseFlag {
  code: 'same_phone' | 'email_alias' | 'referred_blocked' | 'signup_burst' | 'fast_completion';
  label: string;
}

export interface EnrichedReferral extends ReferralRecord {
  referrer?: User;
  referred?: User;
  referrer_name: string;
  referrer_email: string;
  referred_display_name: string;
  referred_email: string;
  effective_lancamentos_count: number;
  progress_pct: number;
  status: ReferralStatus;
  flags: ReferralAbuseFlag[];
}

export interface ReferralMetrics {
  total: number;
  inProgress: number;
  eligible: number;
  rewarded: number;
  flagged: number;
  totalBonusDaysGranted: number;
}

export interface ReferrerRankRow {
  referrer_id: string;
  referrer?: User;
  name: string;
  email: string;
  referral_code?: string;
  total: number;
  inProgress: number;
  eligible: number;
  rewarded: number;
  flagged: number;
}

function normalizePhoneDigits(phone: string | undefined | null): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export function normalizeCanonicalEmail(email: string | undefined | null): string {
  if (!email) return '';
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return trimmed;
  let local = trimmed.slice(0, atIndex);
  let domain = trimmed.slice(atIndex + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plusIndex = local.indexOf('+');
  if (plusIndex > 0) {
    local = local.slice(0, plusIndex);
  }
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

function parseMs(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function enrichReferrals(
  referrals: ReferralRecord[],
  users: User[],
): EnrichedReferral[] {
  const userMap = new Map<string, User>();
  const userByCode = new Map<string, User>();
  for (const u of users) {
    userMap.set(u.id, u);
    if (u.referral_code) {
      userByCode.set(u.referral_code.trim().toUpperCase(), u);
    }
  }

  const resolveReferrerKey = (r: ReferralRecord): string => {
    if (r.referrer_id) return r.referrer_id;
    const code = r.referrer_code?.trim().toUpperCase();
    if (!code) return '';
    return userByCode.get(code)?.id || `code:${code}`;
  };

  // Group created_at timestamps by referrer for 24h signup burst detection
  const timestampsByReferrer = new Map<string, number[]>();
  for (const r of referrals) {
    const ms = parseMs(r.created_at);
    const referrerKey = resolveReferrerKey(r);
    if (ms === null || !referrerKey) continue;
    const list = timestampsByReferrer.get(referrerKey) || [];
    list.push(ms);
    timestampsByReferrer.set(referrerKey, list);
  }

  const burstWindowMs = BURST_WINDOW_HOURS * 60 * 60 * 1000;
  const fastCompletionMs = FAST_COMPLETION_MINUTES * 60 * 1000;

  return referrals.map((ref) => {
    const normalizedCode = ref.referrer_code?.trim().toUpperCase();
    const referrer =
      (ref.referrer_id ? userMap.get(ref.referrer_id) : undefined) ||
      (normalizedCode ? userByCode.get(normalizedCode) : undefined);
    const resolvedReferrerId =
      referrer?.id || ref.referrer_id || (normalizedCode ? `code:${normalizedCode}` : '');
    const referred = userMap.get(ref.referred_id);
    const effectiveCount = Math.max(
      ref.lancamentos_count,
      Number(referred?.lancamentos_count ?? 0),
    );
    const progressPct = Math.min(
      100,
      Math.round((effectiveCount / REFERRAL_GOAL_LANCAMENTOS) * 100),
    );
    const status: ReferralStatus = ref.rewarded
      ? 'rewarded'
      : effectiveCount >= REFERRAL_GOAL_LANCAMENTOS
        ? 'eligible'
        : 'in_progress';

    const flags: ReferralAbuseFlag[] = [];

    const referrerPhone = normalizePhoneDigits(referrer?.telefone);
    const referredPhone = normalizePhoneDigits(referred?.telefone);
    if (referrerPhone.length >= 8 && referrerPhone === referredPhone) {
      flags.push({ code: 'same_phone', label: 'Mesmo telefone' });
    }

    const referrerCanon = normalizeCanonicalEmail(referrer?.email);
    const referredCanon = normalizeCanonicalEmail(referred?.email);
    if (referrerCanon && referredCanon && referrerCanon === referredCanon) {
      flags.push({ code: 'email_alias', label: 'E-mail semelhante (alias)' });
    }

    if (referred?.status === 'blocked') {
      flags.push({ code: 'referred_blocked', label: 'Indicado bloqueado' });
    }

    const createdMs = parseMs(ref.created_at);
    if (createdMs !== null) {
      const siblingTimes = resolvedReferrerId ? (timestampsByReferrer.get(resolvedReferrerId) || []) : [];
      const in24h = siblingTimes.filter((t) => Math.abs(t - createdMs) <= burstWindowMs).length;
      if (in24h >= BURST_THRESHOLD_COUNT) {
        flags.push({ code: 'signup_burst', label: `${in24h} indicações em 24h` });
      }

      const updatedMs = parseMs(ref.updated_at);
      if (
        effectiveCount >= REFERRAL_GOAL_LANCAMENTOS &&
        updatedMs !== null &&
        updatedMs > createdMs &&
        updatedMs - createdMs <= fastCompletionMs
      ) {
        flags.push({ code: 'fast_completion', label: '10 lançamentos em <15 min' });
      }
    }

    return {
      ...ref,
      referrer_id: resolvedReferrerId || ref.referrer_id,
      referrer,
      referred,
      referrer_name: referrer?.nome || (normalizedCode ? `Código ${normalizedCode}` : 'Sem nome'),
      referrer_email: referrer?.email || ref.referrer_id || normalizedCode || '',
      referred_display_name: referred?.nome || ref.referred_name || 'Sem nome',
      referred_email: referred?.email || ref.referred_id,
      effective_lancamentos_count: effectiveCount,
      progress_pct: progressPct,
      status,
      flags,
    };
  });
}

export function calculateReferralMetrics(
  referrals: EnrichedReferral[],
  bonusDays: number = REFERRAL_BONUS_DAYS,
): ReferralMetrics {
  let inProgress = 0;
  let eligible = 0;
  let rewarded = 0;
  let flagged = 0;

  for (const r of referrals) {
    if (r.status === 'rewarded') rewarded += 1;
    else if (r.status === 'eligible') eligible += 1;
    else inProgress += 1;

    if (r.flags.length > 0) flagged += 1;
  }

  return {
    total: referrals.length,
    inProgress,
    eligible,
    rewarded,
    flagged,
    totalBonusDaysGranted: rewarded * bonusDays,
  };
}

export function buildReferrerRanking(
  referrals: EnrichedReferral[],
  maxRows: number = 8,
): ReferrerRankRow[] {
  const map = new Map<string, ReferrerRankRow>();

  for (const r of referrals) {
    let entry = map.get(r.referrer_id);
    if (!entry) {
      entry = {
        referrer_id: r.referrer_id,
        referrer: r.referrer,
        name: r.referrer_name,
        email: r.referrer_email,
        referral_code: r.referrer?.referral_code,
        total: 0,
        inProgress: 0,
        eligible: 0,
        rewarded: 0,
        flagged: 0,
      };
      map.set(r.referrer_id, entry);
    }
    entry.total += 1;
    if (r.status === 'rewarded') entry.rewarded += 1;
    else if (r.status === 'eligible') entry.eligible += 1;
    else entry.inProgress += 1;
    if (r.flags.length > 0) entry.flagged += 1;
  }

  return Array.from(map.values())
    .sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      const qualDiff = b.rewarded + b.eligible - (a.rewarded + a.eligible);
      if (qualDiff !== 0) return qualDiff;
      return b.rewarded - a.rewarded;
    })
    .slice(0, maxRows);
}

export function filterReferrals(
  referrals: EnrichedReferral[],
  statusFilter: ReferralStatusFilter,
  search: string,
): EnrichedReferral[] {
  const normalized = search.trim().toLowerCase();

  return referrals
    .filter((r) => {
      if (statusFilter === 'flagged' && r.flags.length === 0) return false;
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'flagged' &&
        r.status !== statusFilter
      ) {
        return false;
      }
      if (normalized.length > 0) {
        const haystacks = [
          r.referrer_name,
          r.referrer_email,
          r.referrer?.referral_code || '',
          r.referred_display_name,
          r.referred_email,
        ];
        if (!haystacks.some((h) => h.toLowerCase().includes(normalized))) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (statusFilter === 'all' && a.status !== b.status) {
        const order: Record<ReferralStatus, number> = {
          eligible: 0,
          in_progress: 1,
          rewarded: 2,
        };
        return order[a.status] - order[b.status];
      }
      return (parseMs(b.created_at) ?? 0) - (parseMs(a.created_at) ?? 0);
    });
}
