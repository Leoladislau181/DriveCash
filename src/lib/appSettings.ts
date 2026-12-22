import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  AdminAuditAction,
  AdminAuditLog,
  AppSettings,
  BannerAudience,
  BannerTone,
} from '@/types';
import { db } from '@/lib/firebase';
import { tsToIso, truncateString } from '@/lib/firestoreHelpers';

export const APP_SETTINGS_DOC_ID = 'global';
export const BANNER_DISMISS_STORAGE_KEY = 'drivecash_dismissed_banner_version';
export const BANNER_MAX_IMAGE_URL_LENGTH = 350000;
export const BANNER_MAX_EXTERNAL_URL_LENGTH = 2000;
export const BANNER_MAX_LINK_URL_LENGTH = 2000;
export const BANNER_UPLOAD_TARGET_LENGTH = 320000;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  monthly_price: 9.99,
  yearly_price: 59.99,
  pix_key: '65.242.056/0001-06',
  pix_key_label: 'CNPJ',
  referral_bonus_days: 30,
  referred_bonus_days: 15,
  banner_enabled: false,
  banner_title: '',
  banner_message: '',
  banner_image_url: '',
  banner_link_url: '',
  banner_as_modal: false,
  banner_audience: 'all',
  banner_tone: 'info',
  banner_updated_at: '',
};

export type AuditActionFilter = 'all' | AdminAuditAction;

export const AUDIT_ACTION_META: Record<
  AdminAuditAction,
  { label: string; tone: 'emerald' | 'red' | 'amber' | 'blue' | 'slate' }
> = {
  payment_approved: { label: 'Pagamento aprovado', tone: 'emerald' },
  payment_rejected: { label: 'Pagamento rejeitado', tone: 'red' },
  premium_adjusted: { label: 'Dias Premium ajustados', tone: 'blue' },
  premium_date_set: { label: 'Vencimento definido', tone: 'blue' },
  premium_removed: { label: 'Premium removido', tone: 'amber' },
  user_blocked: { label: 'Conta bloqueada', tone: 'red' },
  user_unblocked: { label: 'Conta desbloqueada', tone: 'emerald' },
  user_deleted: { label: 'Usuário excluído', tone: 'red' },
  admin_promoted: { label: 'Admin promovido', tone: 'blue' },
  admin_demoted: { label: 'Admin removido', tone: 'amber' },
  referral_bonus_released: { label: 'Bônus indicação', tone: 'emerald' },
  settings_updated: { label: 'Configurações salvas', tone: 'slate' },
  banner_updated: { label: 'Banner atualizado', tone: 'slate' },
  legal_updated: { label: 'Textos legais salvos', tone: 'slate' },
  premium_origin_updated: { label: 'Origem Premium alterada', tone: 'amber' },
};

function roundPrice(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function docToAppSettings(data: Record<string, unknown> | undefined | null): AppSettings {
  if (!data) return { ...DEFAULT_APP_SETTINGS };

  const monthly = Number(data.monthly_price);
  const yearly = Number(data.yearly_price);
  const bonusDays = Math.trunc(Number(data.referral_bonus_days));
  const rawReferredDays = data.referred_bonus_days;
  const referredBonusDays =
    rawReferredDays !== undefined && rawReferredDays !== null
      ? Number(rawReferredDays)
      : NaN;
  const audience: BannerAudience =
    data.banner_audience === 'free' || data.banner_audience === 'premium'
      ? data.banner_audience
      : 'all';
  const tone: BannerTone =
    data.banner_tone === 'promo' || data.banner_tone === 'warning' ? data.banner_tone : 'info';

  return {
    monthly_price:
      Number.isFinite(monthly) && monthly >= 0 && monthly <= 10000
        ? roundPrice(monthly)
        : DEFAULT_APP_SETTINGS.monthly_price,
    yearly_price:
      Number.isFinite(yearly) && yearly >= 0 && yearly <= 100000
        ? roundPrice(yearly)
        : DEFAULT_APP_SETTINGS.yearly_price,
    pix_key:
      typeof data.pix_key === 'string' && data.pix_key.trim().length > 0
        ? data.pix_key.trim().slice(0, 255)
        : DEFAULT_APP_SETTINGS.pix_key,
    pix_key_label:
      typeof data.pix_key_label === 'string' && data.pix_key_label.trim().length > 0
        ? data.pix_key_label.trim().slice(0, 60)
        : undefined,
    referral_bonus_days:
      Number.isFinite(bonusDays) && bonusDays >= 1 && bonusDays <= 365
        ? bonusDays
        : DEFAULT_APP_SETTINGS.referral_bonus_days,
    referred_bonus_days:
      Number.isInteger(referredBonusDays) && referredBonusDays >= 1 && referredBonusDays <= 365
        ? referredBonusDays
        : DEFAULT_APP_SETTINGS.referred_bonus_days,
    banner_enabled: Boolean(data.banner_enabled),
    banner_title: typeof data.banner_title === 'string' ? data.banner_title : '',
    banner_message: typeof data.banner_message === 'string' ? data.banner_message : '',
    banner_image_url:
      typeof data.banner_image_url === 'string' && isSafeBannerImageUrl(data.banner_image_url)
        ? data.banner_image_url.trim()
        : '',
    banner_link_url:
      typeof data.banner_link_url === 'string' && isSafeBannerLinkUrl(data.banner_link_url)
        ? data.banner_link_url.trim()
        : '',
    banner_as_modal: Boolean(data.banner_as_modal),
    banner_audience: audience,
    banner_tone: tone,
    banner_updated_at: typeof data.banner_updated_at === 'string' ? data.banner_updated_at : '',
    updated_by: typeof data.updated_by === 'string' ? data.updated_by : undefined,
    updated_at: data.updatedAt ? tsToIso(data.updatedAt) : undefined,
  };
}

export function docToAdminAuditLog(id: string, data: Record<string, unknown>): AdminAuditLog {
  const rawAction = String(data.action || 'settings_updated') as AdminAuditAction;
  const action: AdminAuditAction = rawAction in AUDIT_ACTION_META ? rawAction : 'settings_updated';

  return {
    id,
    action,
    actor_id: String(data.actor_id || ''),
    actor_email: String(data.actor_email || ''),
    target_user_id: typeof data.target_user_id === 'string' ? data.target_user_id : undefined,
    target_label: typeof data.target_label === 'string' ? data.target_label : undefined,
    details: String(data.details || ''),
    created_at: tsToIso(data.createdAt),
  };
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i;

function isHttpOrHttpsUrl(raw: string, maxLength: number): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSafeBannerLinkUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return isHttpOrHttpsUrl(raw, BANNER_MAX_LINK_URL_LENGTH);
}

export function isSafeBannerImageUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:')) {
    return trimmed.length <= BANNER_MAX_IMAGE_URL_LENGTH && SAFE_DATA_IMAGE_RE.test(trimmed);
  }
  return isHttpOrHttpsUrl(trimmed, BANNER_MAX_EXTERNAL_URL_LENGTH);
}

export function validateBannerLinkUrl(
  raw: string | undefined | null,
): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { valid: true, normalized: '' };
  if (!isSafeBannerLinkUrl(trimmed)) {
    return {
      valid: false,
      error: 'O link do banner deve começar com http:// ou https:// e ser um endereço válido.',
    };
  }
  return { valid: true, normalized: trimmed };
}

export function validateBannerImageUrl(
  raw: string | undefined | null,
): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { valid: true, normalized: '' };
  if (trimmed.startsWith('data:') && trimmed.length > BANNER_MAX_IMAGE_URL_LENGTH) {
    return {
      valid: false,
      error: 'A imagem enviada é muito grande mesmo após compactação. Escolha uma imagem menor.',
    };
  }
  if (!isSafeBannerImageUrl(trimmed)) {
    return {
      valid: false,
      error: 'A imagem deve ser uma URL válida (http:// ou https://) ou um arquivo enviado (JPG, PNG, WebP ou GIF).',
    };
  }
  return { valid: true, normalized: trimmed };
}

function hashBannerContent(input: string): string {
  // Fast deterministic 32-bit FNV-1a hashes (two passes for low collision risk, tiny localStorage key)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

export function getBannerVersionKey(
  settings: Pick<
    AppSettings,
    | 'banner_updated_at'
    | 'banner_title'
    | 'banner_message'
    | 'banner_image_url'
    | 'banner_link_url'
    | 'banner_as_modal'
    | 'banner_audience'
    | 'banner_tone'
  >,
): string {
  const contentHash = hashBannerContent(
    [
      settings.banner_audience,
      settings.banner_tone,
      settings.banner_as_modal ? 'modal' : 'banner',
      settings.banner_title?.trim() || '',
      settings.banner_message?.trim() || '',
      settings.banner_image_url?.trim() || '',
      settings.banner_link_url?.trim() || '',
    ].join('\u0001'),
  );
  return settings.banner_updated_at ? `${settings.banner_updated_at}|${contentHash}` : contentHash;
}

export function shouldShowBannerToUser(
  settings: AppSettings,
  userIsPremium: boolean,
  dismissedVersion: string | null,
): boolean {
  if (!settings.banner_enabled) return false;
  const hasContent =
    Boolean(settings.banner_title?.trim()) ||
    Boolean(settings.banner_message?.trim()) ||
    isSafeBannerImageUrl(settings.banner_image_url);
  if (!hasContent) return false;

  if (settings.banner_audience === 'free' && userIsPremium) return false;
  if (settings.banner_audience === 'premium' && !userIsPremium) return false;

  const version = getBannerVersionKey(settings);
  if (dismissedVersion && dismissedVersion === version) return false;

  return true;
}

export interface ModalAnnouncementGateState {
  initialized: boolean;
  allowedVersion: string | null;
  lastTab: string;
}

export interface ModalAnnouncementGateInput {
  state: ModalAnnouncementGateState;
  settingsLoading: boolean;
  settings: AppSettings;
  userIsPremium: boolean;
  dismissedVersion: string | null;
  activeTab: string;
  hasBlockingOverlay: boolean;
}

export interface ModalAnnouncementGateResult {
  nextState: ModalAnnouncementGateState;
  shouldShowModal: boolean;
  version: string | null;
}

export function createInitialModalGateState(initialTab: string = 'inicio'): ModalAnnouncementGateState {
  return {
    initialized: false,
    allowedVersion: null,
    lastTab: initialTab,
  };
}

export function hasOpenBlockingOverlayInDom(root?: ParentNode | null): boolean {
  const scope = root ?? (typeof document !== 'undefined' ? document : null);
  if (!scope) return false;
  return Boolean(
    scope.querySelector(
      '[data-app-modal="true"], [role="dialog"]:not([data-announcement-modal="true"]), [aria-modal="true"]:not([data-announcement-modal="true"])',
    ),
  );
}

/**
 * Decides whether a modal announcement can be displayed right now without interrupting the user.
 * - Non-modal banners are unaffected (returns shouldShowModal: false).
 * - Modal announcements only open on initial app load or when returning to `inicio` with no overlay/form open.
 * - Mid-session updates wait silently until the next app open or return to `inicio`.
 * - Never renders on top of an open modal, dialog, or form.
 */
export function evaluateModalAnnouncementGate({
  state,
  settingsLoading,
  settings,
  userIsPremium,
  dismissedVersion,
  activeTab,
  hasBlockingOverlay,
}: ModalAnnouncementGateInput): ModalAnnouncementGateResult {
  if (settingsLoading) {
    return {
      nextState: {
        initialized: state.initialized,
        allowedVersion: null,
        lastTab: activeTab,
      },
      shouldShowModal: false,
      version: null,
    };
  }

  if (!settings.banner_as_modal) {
    return {
      nextState: {
        initialized: true,
        allowedVersion: null,
        lastTab: activeTab,
      },
      shouldShowModal: false,
      version: null,
    };
  }

  const eligible = shouldShowBannerToUser(settings, userIsPremium, dismissedVersion);
  const version = eligible ? getBannerVersionKey(settings) : null;

  if (!eligible || !version) {
    return {
      nextState: {
        initialized: true,
        allowedVersion: null,
        lastTab: activeTab,
      },
      shouldShowModal: false,
      version: null,
    };
  }

  if (activeTab !== 'inicio' || hasBlockingOverlay) {
    return {
      nextState: {
        initialized: true,
        allowedVersion: null,
        lastTab: activeTab,
      },
      shouldShowModal: false,
      version,
    };
  }

  const isInitialArrival = !state.initialized;
  const returnedToInicio = state.initialized && state.lastTab !== 'inicio';
  const alreadyAllowed = state.allowedVersion === version;

  const canShow = alreadyAllowed || isInitialArrival || returnedToInicio;

  return {
    nextState: {
      initialized: true,
      allowedVersion: canShow ? version : null,
      lastTab: activeTab,
    },
    shouldShowModal: canShow,
    version,
  };
}

export function getYearlySavingsSummary(
  monthlyPrice: number,
  yearlyPrice: number,
): { monthlyEquivalent: number; discountPercent: number } {
  const safeMonthly = Number.isFinite(monthlyPrice) && monthlyPrice > 0 ? monthlyPrice : 0;
  const safeYearly = Number.isFinite(yearlyPrice) && yearlyPrice >= 0 ? yearlyPrice : 0;
  const monthlyEquivalent = roundPrice(safeYearly / 12);
  const fullYear = safeMonthly * 12;
  const discountPercent =
    fullYear > 0 && safeYearly < fullYear
      ? Math.round(((fullYear - safeYearly) / fullYear) * 100)
      : 0;
  return { monthlyEquivalent, discountPercent };
}

export function validateAppSettingsInput(
  input: Pick<
    AppSettings,
    | 'monthly_price'
    | 'yearly_price'
    | 'pix_key'
    | 'pix_key_label'
    | 'referral_bonus_days'
    | 'referred_bonus_days'
    | 'banner_enabled'
    | 'banner_title'
    | 'banner_message'
    | 'banner_image_url'
    | 'banner_link_url'
    | 'banner_as_modal'
    | 'banner_audience'
    | 'banner_tone'
  >,
): { valid: true; normalized: AppSettings } | { valid: false; error: string } {
  const monthly = Number(input.monthly_price);
  if (!Number.isFinite(monthly) || monthly < 0 || monthly > 10000) {
    return { valid: false, error: 'Informe um valor válido para o plano mensal (entre R$ 0 e R$ 10.000).' };
  }

  const yearly = Number(input.yearly_price);
  if (!Number.isFinite(yearly) || yearly < 0 || yearly > 100000) {
    return { valid: false, error: 'Informe um valor válido para o plano anual (entre R$ 0 e R$ 100.000).' };
  }

  const pixKey = truncateString(input.pix_key, 255);
  if (!pixKey) {
    return { valid: false, error: 'A chave PIX não pode ficar em branco.' };
  }

  const bonusDays = Number(input.referral_bonus_days);
  if (!Number.isInteger(bonusDays) || bonusDays < 1 || bonusDays > 365) {
    return { valid: false, error: 'Os dias de bônus por indicação devem ser um número inteiro entre 1 e 365.' };
  }

  const referredBonusDays =
    input.referred_bonus_days === undefined
      ? (DEFAULT_APP_SETTINGS.referred_bonus_days ?? 15)
      : Number(input.referred_bonus_days);
  if (!Number.isInteger(referredBonusDays) || referredBonusDays < 1 || referredBonusDays > 365) {
    return {
      valid: false,
      error: 'Os dias de Premium para quem entra por indicação devem ser um número inteiro entre 1 e 365.',
    };
  }

  const bannerTitle = truncateString(input.banner_title ?? '', 120);
  const bannerMessage = truncateString(input.banner_message ?? '', 500);

  const imageResult = validateBannerImageUrl(input.banner_image_url);
  if ('error' in imageResult) {
    return { valid: false, error: imageResult.error };
  }

  const linkResult = validateBannerLinkUrl(input.banner_link_url);
  if ('error' in linkResult) {
    return { valid: false, error: linkResult.error };
  }

  if (input.banner_enabled && !bannerTitle && !bannerMessage && !imageResult.normalized) {
    return {
      valid: false,
      error: 'Escreva um título, mensagem ou adicione uma imagem antes de ativar o banner de aviso.',
    };
  }

  return {
    valid: true,
    normalized: {
      monthly_price: roundPrice(monthly),
      yearly_price: roundPrice(yearly),
      pix_key: pixKey,
      pix_key_label: truncateString(input.pix_key_label ?? '', 60),
      referral_bonus_days: bonusDays,
      referred_bonus_days: referredBonusDays,
      banner_enabled: Boolean(input.banner_enabled),
      banner_title: bannerTitle,
      banner_message: bannerMessage,
      banner_image_url: imageResult.normalized,
      banner_link_url: linkResult.normalized,
      banner_as_modal: Boolean(input.banner_as_modal),
      banner_audience: input.banner_audience,
      banner_tone: input.banner_tone,
    },
  };
}

export function filterAuditLogs(
  logs: AdminAuditLog[],
  actionFilter: AuditActionFilter,
  search: string,
): AdminAuditLog[] {
  const normalized = search.trim().toLowerCase();
  return logs.filter((log) => {
    if (actionFilter !== 'all' && log.action !== actionFilter) return false;
    if (normalized.length > 0) {
      const metaLabel = AUDIT_ACTION_META[log.action]?.label || '';
      const haystacks = [
        metaLabel,
        log.actor_email,
        log.target_label || '',
        log.details,
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(normalized))) {
        return false;
      }
    }
    return true;
  });
}

export function getPixCopyValue(pixKey: string, pixKeyLabel?: string): string {
  const trimmed = pixKey.trim();
  const label = (pixKeyLabel || '').toLowerCase();
  if (label.includes('cnpj') || label.includes('cpf')) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 11 || digits.length === 14) return digits;
  }
  return trimmed;
}

export async function recordAdminAuditLog(params: {
  action: AdminAuditAction;
  actorId: string;
  actorEmail: string;
  targetUserId?: string;
  targetLabel?: string;
  details: string;
}): Promise<AdminAuditLog | null> {
  const cleanActorId = truncateString(params.actorId, 128);
  const cleanActorEmail = truncateString(params.actorEmail, 255);
  const cleanTargetUserId = params.targetUserId ? truncateString(params.targetUserId, 128) : undefined;
  const cleanTargetLabel = params.targetLabel ? truncateString(params.targetLabel, 255) : undefined;
  const cleanDetails = truncateString(params.details, 600) || params.action;

  try {
    const docRef = await addDoc(collection(db, 'admin_audit_logs'), {
      action: params.action,
      actor_id: cleanActorId,
      actor_email: cleanActorEmail,
      target_user_id: cleanTargetUserId ?? null,
      target_label: cleanTargetLabel ?? null,
      details: cleanDetails,
      createdAt: serverTimestamp(),
    });

    return {
      id: docRef.id,
      action: params.action,
      actor_id: cleanActorId,
      actor_email: cleanActorEmail,
      target_user_id: cleanTargetUserId,
      target_label: cleanTargetLabel,
      details: cleanDetails,
      created_at: new Date().toISOString(),
    };
  } catch (err) {
    console.error('Erro ao registrar auditoria administrativa:', err);
    return null;
  }
}
