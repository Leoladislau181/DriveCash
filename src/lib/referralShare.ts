import { REFERRAL_WELCOME_DAYS } from '@/lib/utils';

export function buildReferralUrl(origin: string, referralCode?: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const code = referralCode?.trim();
  if (!code) {
    return `${cleanOrigin}/`;
  }
  return `${cleanOrigin}/?ref=${encodeURIComponent(code)}`;
}

export function buildWhatsAppReferralUrl(
  origin: string,
  referralCode?: string,
  referredBonusDays: number = REFERRAL_WELCOME_DAYS,
): string {
  const referralUrl = buildReferralUrl(origin, referralCode);
  const safeDays =
    Number.isInteger(referredBonusDays) && referredBonusDays >= 1 && referredBonusDays <= 365
      ? referredBonusDays
      : REFERRAL_WELCOME_DAYS;
  const dayLabel = safeDays === 1 ? '1 dia' : `${safeDays} dias`;
  const message = `Fala parceiro! Estou usando o DriveCash para controlar meus ganhos e ele é fera! No link abaixo você já ganha ${dayLabel} de Acesso Premium grátis: ${referralUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export async function copyReferralLink(link: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
      return true;
    }
  } catch {
    // Fallback below if Clipboard API is blocked
  }

  try {
    if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
      const textarea = document.createElement('textarea');
      textarea.value = link;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    }
  } catch {
    // Ignore clipboard unavailability
  }

  return false;
}
