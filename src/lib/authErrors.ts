export type EmailAuthMode = 'signin' | 'signup' | 'reset';

export interface EmailFormInput {
  mode: EmailAuthMode;
  name?: string;
  email: string;
  password?: string;
  confirmPassword?: string;
  acceptedLegal?: boolean;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmailPasswordForm(
  input: EmailFormInput,
): { valid: true } | { valid: false; error: string } {
  const email = input.email.trim();
  if (!email || !SIMPLE_EMAIL_REGEX.test(email)) {
    return { valid: false, error: 'Informe um endereço de e-mail válido.' };
  }

  if (input.mode === 'reset') {
    return { valid: true };
  }

  if (input.mode === 'signup') {
    const cleanName = (input.name || '').trim();
    if (cleanName.length < 2) {
      return { valid: false, error: 'Informe seu nome (mínimo de 2 letras).' };
    }
  }

  const password = input.password || '';
  if (password.length < 6) {
    return { valid: false, error: 'A senha deve ter pelo menos 6 caracteres.' };
  }

  if (input.mode === 'signup' && password !== (input.confirmPassword || '')) {
    return { valid: false, error: 'As senhas não coincidem.' };
  }

  if (input.mode === 'signup' && !input.acceptedLegal) {
    return {
      valid: false,
      error: 'Você precisa ler e concordar com os Termos de Uso e a Política de Privacidade para criar sua conta.',
    };
  }

  return { valid: true };
}

export function translateFirebaseAuthError(err: unknown): string {
  const errorObj = err as { code?: string; message?: string } | null | undefined;
  const code = errorObj?.code || '';
  const messageLower = String(errorObj?.message || '').toLowerCase();

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Login cancelado. Clique novamente para continuar.';
  }
  if (code === 'auth/popup-blocked') {
    return 'O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.';
  }
  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    messageLower.includes('sessionstorage') ||
    messageLower.includes('initial state')
  ) {
    return 'Não foi possível salvar os dados temporários de login neste navegador (sessionStorage bloqueado). No iPhone/iPad, abra o DriveCash diretamente no Safari em modo normal.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Domínio ainda não autorizado no Firebase Authentication. Adicione este domínio em Domínios Autorizados no Console do Firebase.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'O login com e-mail e senha ainda não está ativado no Console do Firebase (Authentication > Método de login > E-mail/senha).';
  }
  if (code === 'auth/invalid-email') {
    return 'Informe um endereço de e-mail válido.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'E-mail ou senha incorretos.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Este e-mail já está cadastrado. Tente entrar ou use "Esqueci minha senha".';
  }
  if (code === 'auth/weak-password') {
    return 'A senha é muito fraca. Use pelo menos 6 caracteres.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.';
  }
  if (code === 'auth/user-disabled') {
    return 'Esta conta foi desativada.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Sem conexão com a internet. Verifique sua rede e tente novamente.';
  }

  return errorObj?.message || 'Erro ao autenticar. Tente novamente.';
}

export interface AccountSecuritySummary {
  provider: 'google' | 'password' | 'both';
  title: string;
  description: string;
}

export function getAccountSecuritySummary(
  providerIds?: Array<string | null | undefined> | null,
): AccountSecuritySummary {
  const normalized = new Set((providerIds || []).filter((id): id is string => Boolean(id)));
  const hasGoogle = normalized.has('google.com');
  const hasPassword = normalized.has('password');

  if (hasGoogle && hasPassword) {
    return {
      provider: 'both',
      title: 'Conta Protegida (Google e E-mail/Senha)',
      description:
        'Seu acesso é autenticado com segurança tanto pela sua conta Google quanto por e-mail e senha.',
    };
  }

  if (hasGoogle) {
    return {
      provider: 'google',
      title: 'Conta Protegida pelo Google',
      description:
        'Seu acesso e autenticação são gerenciados com segurança diretamente pela sua conta Google.',
    };
  }

  return {
    provider: 'password',
    title: 'Conta Protegida por E-mail e Senha',
    description:
      'Seu acesso e autenticação são protegidos por senha criptografada e verificação do seu e-mail.',
  };
}

