import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { LegalSettings } from '@/types';
import { tsToIso, truncateString } from '@/lib/firestoreHelpers';
import { safeSessionStorageGet, safeSessionStorageRemove, safeSessionStorageSet } from '@/lib/safeStorage';

export const LEGAL_SETTINGS_DOC_ID = 'legal';
export const LEGAL_MAX_TEXT_LENGTH = 40000;
export const LEGAL_CACHE_STORAGE_KEY = 'drivecash_legal_settings_cache_v1';
export const PENDING_LEGAL_ACCEPTANCE_KEY = 'drivecash_pending_legal_acceptance_v1';
export const LEGAL_NAVIGATE_EVENT = 'drivecash:navigate';

export type LegalPageKind = 'privacidade' | 'termos';

export interface PendingLegalAcceptance {
  version: number;
  acceptedAt: string;
}

export const DEFAULT_PRIVACY_POLICY_TEXT = `Política de Privacidade do DriveCash

1. Dados coletados
O DriveCash coleta apenas os dados necessários para o funcionamento da sua conta e gestão financeira como motorista, incluindo nome, e-mail, telefone (opcional), registros de veículos, lançamentos financeiros, turnos de trabalho e manutenções cadastradas por você.

2. Uso das informações
Seus dados são utilizados exclusivamente para exibir seus relatórios, cálculos de desempenho, alertas de manutenção e manter sua sincronização na nuvem com acesso entre dispositivos.

3. Armazenamento e segurança
As informações ficam protegidas por autenticação e regras de acesso restritas à sua conta. Quando o modo offline está ativo, uma cópia local dos seus registros fica salva no aparelho para consulta e fila de envio, sem armazenar senhas ou chaves secretas, sendo removida ao sair da conta.

4. Compartilhamento
O DriveCash não vende nem compartilha seus dados financeiros pessoais com terceiros para fins publicitários.

5. Seus direitos e contato
Você pode atualizar ou excluir seus registros a qualquer momento pelo aplicativo ou solicitar atendimento pela Central de Suporte.`;

export const DEFAULT_TERMS_OF_USE_TEXT = `Termos de Uso do DriveCash

1. Aceitação dos termos
Ao criar uma conta e utilizar o DriveCash, você concorda com estes Termos de Uso e com a nossa Política de Privacidade.

2. Finalidade do aplicativo
O DriveCash é uma ferramenta de organização financeira, controle de veículos, turnos e manutenções voltada para motoristas. Os cálculos e relatórios têm caráter auxiliar e dependem dos dados informados pelo usuário.

3. Responsabilidade da conta
Você é responsável pela veracidade dos dados cadastrados e por manter a confidencialidade de seu acesso.

4. Planos e recursos
O aplicativo oferece recursos gratuitos e funcionalidades adicionais no plano Premium, conforme condições exibidas na área de assinatura do próprio app.

5. Atualizações destes termos
Estes Termos de Uso podem ser atualizados para refletir melhorias no serviço ou exigências legais, sempre exibindo a data da última atualização nesta página.`;

export const DEFAULT_LEGAL_SETTINGS: LegalSettings = {
  privacy_text: DEFAULT_PRIVACY_POLICY_TEXT,
  terms_text: DEFAULT_TERMS_OF_USE_TEXT,
  privacy_updated_at: '2026-12-18T00:00:00.000Z',
  terms_updated_at: '2026-12-18T00:00:00.000Z',
  version: 1,
};

export function getLegalPageKindFromPath(pathname: string): LegalPageKind | null {
  const normalized = pathname.trim().toLowerCase().replace(/\/+$/, '');
  if (normalized === '/privacidade') return 'privacidade';
  if (normalized === '/termos') return 'termos';
  return null;
}

export function navigateToPath(targetPath: string): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname !== targetPath) {
    window.history.pushState({}, '', targetPath);
  }
  window.dispatchEvent(new CustomEvent(LEGAL_NAVIGATE_EVENT, { detail: { pathname: targetPath } }));
}

export function docToLegalSettings(data: Record<string, unknown> | undefined | null): LegalSettings {
  if (!data) return { ...DEFAULT_LEGAL_SETTINGS };

  const versionNum = Math.trunc(Number(data.version));
  const privacyText =
    typeof data.privacy_text === 'string' && data.privacy_text.trim().length > 0
      ? data.privacy_text.slice(0, LEGAL_MAX_TEXT_LENGTH)
      : DEFAULT_PRIVACY_POLICY_TEXT;
  const termsText =
    typeof data.terms_text === 'string' && data.terms_text.trim().length > 0
      ? data.terms_text.slice(0, LEGAL_MAX_TEXT_LENGTH)
      : DEFAULT_TERMS_OF_USE_TEXT;

  const updatedIso = data.updatedAt ? tsToIso(data.updatedAt) : undefined;
  const privacyUpdatedAt =
    typeof data.privacy_updated_at === 'string' && data.privacy_updated_at.trim().length >= 10
      ? data.privacy_updated_at
      : updatedIso || DEFAULT_LEGAL_SETTINGS.privacy_updated_at;
  const termsUpdatedAt =
    typeof data.terms_updated_at === 'string' && data.terms_updated_at.trim().length >= 10
      ? data.terms_updated_at
      : updatedIso || DEFAULT_LEGAL_SETTINGS.terms_updated_at;

  return {
    privacy_text: privacyText,
    terms_text: termsText,
    privacy_updated_at: privacyUpdatedAt,
    terms_updated_at: termsUpdatedAt,
    version: Number.isFinite(versionNum) && versionNum >= 1 ? versionNum : 1,
    updated_at: updatedIso,
  };
}

export function validateLegalSettingsInput(input: {
  privacy_text: string;
  terms_text: string;
}): { valid: true; normalized: { privacy_text: string; terms_text: string } } | { valid: false; error: string } {
  const privacyText = truncateString(input.privacy_text, LEGAL_MAX_TEXT_LENGTH);
  const termsText = truncateString(input.terms_text, LEGAL_MAX_TEXT_LENGTH);

  if (!privacyText) {
    return { valid: false, error: 'O texto da Política de Privacidade não pode ficar em branco.' };
  }
  if (!termsText) {
    return { valid: false, error: 'O texto dos Termos de Uso não pode ficar em branco.' };
  }

  return {
    valid: true,
    normalized: {
      privacy_text: privacyText,
      terms_text: termsText,
    },
  };
}

export function formatLegalDate(iso: string | undefined | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, "dd 'de' MMMM 'de' yyyy 'às' HH:mm", { locale: ptBR });
}

export function saveLegalSettingsToCache(settings: LegalSettings): void {
  try {
    localStorage.setItem(LEGAL_CACHE_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage unavailability
  }
}

export function loadLegalSettingsFromCache(): LegalSettings | null {
  try {
    const raw = localStorage.getItem(LEGAL_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return docToLegalSettings(parsed);
  } catch {
    return null;
  }
}

export function savePendingLegalAcceptance(acceptance: PendingLegalAcceptance): void {
  const serialized = JSON.stringify({
    version: Math.max(1, Math.trunc(Number(acceptance.version) || 1)),
    acceptedAt: acceptance.acceptedAt || new Date().toISOString(),
  });
  safeSessionStorageSet(PENDING_LEGAL_ACCEPTANCE_KEY, serialized);
  try {
    localStorage.setItem(PENDING_LEGAL_ACCEPTANCE_KEY, serialized);
  } catch {
    // Ignore storage unavailability
  }
}

export function loadPendingLegalAcceptance(): PendingLegalAcceptance | null {
  const tryParse = (raw: string | null): PendingLegalAcceptance | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<PendingLegalAcceptance>;
      const version = Math.trunc(Number(parsed.version));
      if (!Number.isFinite(version) || version < 1) return null;
      if (typeof parsed.acceptedAt !== 'string' || parsed.acceptedAt.length < 10) return null;
      return {
        version,
        acceptedAt: parsed.acceptedAt,
      };
    } catch {
      return null;
    }
  };

  const fromSession = tryParse(safeSessionStorageGet(PENDING_LEGAL_ACCEPTANCE_KEY));
  if (fromSession) return fromSession;

  try {
    return tryParse(localStorage.getItem(PENDING_LEGAL_ACCEPTANCE_KEY));
  } catch {
    return null;
  }
}

export function clearPendingLegalAcceptance(): void {
  safeSessionStorageRemove(PENDING_LEGAL_ACCEPTANCE_KEY);
  try {
    localStorage.removeItem(PENDING_LEGAL_ACCEPTANCE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}
