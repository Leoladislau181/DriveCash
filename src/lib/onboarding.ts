import { Categoria, User, Vehicle } from '@/types';

export function extractPhoneDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 11);
}

export function formatPhoneBR(value: string): string {
  const digits = extractPhoneDigits(value);
  if (!digits) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function isValidPhoneBR(value: string): boolean {
  const digits = extractPhoneDigits(value);
  if (digits.length < 10 || digits.length > 11) return false;
  // Brazilian DDDs never start with 0
  if (digits.startsWith('0')) return false;
  return true;
}

export function getInitialOnboardingStep({
  user,
  vehicles,
}: {
  user: Pick<User, 'nome' | 'telefone'>;
  vehicles: Vehicle[];
}): 1 | 2 | 3 {
  if (!user.nome?.trim() || !isValidPhoneBR(user.telefone || '')) {
    return 1;
  }
  if (vehicles.length === 0) {
    return 2;
  }
  return 3;
}

export function shouldShowWelcomeWizard({
  user,
  vehicles,
  categorias,
  wizardDismissed,
}: {
  user: Pick<User, 'nome' | 'telefone'>;
  vehicles: Vehicle[];
  categorias: Categoria[];
  wizardDismissed: boolean;
}): boolean {
  if (wizardDismissed) return false;
  const hasVehicles = vehicles.length > 0;
  const hasCustomCategory = categorias.some((c) => !c.is_system_default);
  // Returning users who already set up a vehicle and custom category should not be prompted again
  if (hasVehicles && hasCustomCategory) return false;
  return !user.nome?.trim() || !isValidPhoneBR(user.telefone || '') || !hasVehicles || !hasCustomCategory;
}

export const FIRST_CATEGORY_SUGGESTIONS = ['Uber', '99', 'Indrive', 'iFood'] as const;

export function getFirstTimeCategorySuggestions(
  categorias: Pick<Categoria, 'nome' | 'is_system_default'>[],
): string[] {
  const hasCustomCategory = categorias.some((c) => !c.is_system_default);
  if (hasCustomCategory) return [];

  const existingNames = new Set(categorias.map((c) => c.nome.trim().toLowerCase()));
  return FIRST_CATEGORY_SUGGESTIONS.filter(
    (suggestion) => !existingNames.has(suggestion.toLowerCase()),
  );
}

