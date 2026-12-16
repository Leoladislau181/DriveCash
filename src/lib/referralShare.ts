export function buildReferralUrl(origin: string, referralCode?: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const code = referralCode?.trim();
  if (!code) {
    return `${cleanOrigin}/`;
  }
  return `${cleanOrigin}/?ref=${encodeURIComponent(code)}`;
}

export function buildWhatsAppReferralUrl(origin: string, referralCode?: string): string {
  const referralUrl = buildReferralUrl(origin, referralCode);
  const message = `Fala parceiro! Estou usando o DriveCash para controlar meus ganhos e ele é fera! No link abaixo você já ganha 15 dias de Acesso Premium grátis: ${referralUrl}`;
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
