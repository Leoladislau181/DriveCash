import { describe, expect, it } from 'vitest';
import {
  extractPhoneDigits,
  formatPhoneBR,
  getFirstTimeCategorySuggestions,
  getInitialOnboardingStep,
  isValidPhoneBR,
  shouldShowWelcomeWizard,
} from './onboarding';
import { Categoria, Vehicle } from '@/types';

const sampleVehicle: Vehicle = {
  id: 'v1',
  user_id: 'u1',
  name: 'Onix',
  plate: 'ABC-1234',
  type: 'own',
  vehicle_category: 'car',
  status: 'active',
  initial_odometer: 1000,
  created_at: '2026-01-01T00:00:00Z',
};

const defaultCat: Categoria = {
  id: 'c_def',
  user_id: 'u1',
  nome: 'Combustível',
  tipo: 'despesa',
  is_system_default: true,
  created_at: '2026-01-01T00:00:00Z',
};

const customCat: Categoria = {
  id: 'c_usr',
  user_id: 'u1',
  nome: 'Uber',
  tipo: 'receita',
  is_system_default: false,
  created_at: '2026-01-01T00:00:00Z',
};

describe('onboarding helpers', () => {
  it('formats and validates Brazilian phone numbers with DDD', () => {
    expect(extractPhoneDigits('(11) 98765-4321')).toBe('11987654321');
    expect(formatPhoneBR('11987654321')).toBe('(11) 98765-4321');
    expect(formatPhoneBR('1134567890')).toBe('(11) 3456-7890');
    expect(formatPhoneBR('11987')).toBe('(11) 987');

    expect(isValidPhoneBR('(11) 98765-4321')).toBe(true);
    expect(isValidPhoneBR('(21) 3456-7890')).toBe(true);
    expect(isValidPhoneBR('1198765')).toBe(false);
    expect(isValidPhoneBR('(01) 98765-4321')).toBe(false);
  });

  it('starts at step 1 when Google pre-filled nome exists but telefone is missing', () => {
    expect(
      getInitialOnboardingStep({
        user: { nome: 'João Google', telefone: undefined },
        vehicles: [],
      }),
    ).toBe(1);

    expect(
      getInitialOnboardingStep({
        user: { nome: 'João Google', telefone: '(11) 98765-4321' },
        vehicles: [],
      }),
    ).toBe(2);

    expect(
      getInitialOnboardingStep({
        user: { nome: 'João Google', telefone: '(11) 98765-4321' },
        vehicles: [sampleVehicle],
      }),
    ).toBe(3);
  });

  it('shows wizard on first access even with default system categories, and hides when dismissed or fully set up', () => {
    expect(
      shouldShowWelcomeWizard({
        user: { nome: 'João Google', telefone: undefined },
        vehicles: [],
        categorias: [defaultCat],
        wizardDismissed: false,
      }),
    ).toBe(true);

    expect(
      shouldShowWelcomeWizard({
        user: { nome: 'João Google', telefone: '(11) 98765-4321' },
        vehicles: [sampleVehicle],
        categorias: [defaultCat],
        wizardDismissed: false,
      }),
    ).toBe(true);

    expect(
      shouldShowWelcomeWizard({
        user: { nome: 'João Google', telefone: undefined },
        vehicles: [sampleVehicle],
        categorias: [defaultCat, customCat],
        wizardDismissed: false,
      }),
    ).toBe(false);

    expect(
      shouldShowWelcomeWizard({
        user: { nome: 'João Google', telefone: undefined },
        vehicles: [],
        categorias: [defaultCat],
        wizardDismissed: true,
      }),
    ).toBe(false);
  });

  it('suggests Uber, 99, Indrive, and iFood only when creating custom categories for the first time', () => {
    expect(getFirstTimeCategorySuggestions([])).toEqual(['Uber', '99', 'Indrive', 'iFood']);
    expect(getFirstTimeCategorySuggestions([defaultCat])).toEqual(['Uber', '99', 'Indrive', 'iFood']);
    expect(getFirstTimeCategorySuggestions([defaultCat, customCat])).toEqual([]);
  });
});
