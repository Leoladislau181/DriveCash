import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearPendingLegalAcceptance,
  DEFAULT_LEGAL_SETTINGS,
  docToLegalSettings,
  formatLegalDate,
  getLegalPageKindFromPath,
  LEGAL_MAX_TEXT_LENGTH,
  loadLegalSettingsFromCache,
  loadPendingLegalAcceptance,
  saveLegalSettingsToCache,
  savePendingLegalAcceptance,
  validateLegalSettingsInput,
} from './legal';

describe('legal helpers', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('detects /privacidade and /termos public routes cleanly', () => {
    expect(getLegalPageKindFromPath('/privacidade')).toBe('privacidade');
    expect(getLegalPageKindFromPath('/privacidade/')).toBe('privacidade');
    expect(getLegalPageKindFromPath('/termos')).toBe('termos');
    expect(getLegalPageKindFromPath('/TERMOS/')).toBe('termos');
    expect(getLegalPageKindFromPath('/')).toBeNull();
    expect(getLegalPageKindFromPath('/configuracoes')).toBeNull();
  });

  it('validates legal texts and blocks empty fields', () => {
    expect(
      validateLegalSettingsInput({
        privacy_text: '   ',
        terms_text: 'Termos válidos',
      }),
    ).toEqual({
      valid: false,
      error: 'O texto da Política de Privacidade não pode ficar em branco.',
    });

    expect(
      validateLegalSettingsInput({
        privacy_text: 'Privacidade válida',
        terms_text: '',
      }),
    ).toEqual({
      valid: false,
      error: 'O texto dos Termos de Uso não pode ficar em branco.',
    });

    const ok = validateLegalSettingsInput({
      privacy_text: '  Privacidade atualizada  ',
      terms_text: 'A'.repeat(LEGAL_MAX_TEXT_LENGTH + 50),
    });
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.normalized.privacy_text).toBe('Privacidade atualizada');
      expect(ok.normalized.terms_text).toHaveLength(LEGAL_MAX_TEXT_LENGTH);
    }
  });

  it('parses Firestore legal document and formats dates safely', () => {
    const parsed = docToLegalSettings({
      privacy_text: 'Texto Privacidade v2',
      terms_text: 'Texto Termos v2',
      privacy_updated_at: '2026-12-18T10:30:00.000Z',
      terms_updated_at: '2026-12-18T11:00:00.000Z',
      version: 2,
    });
    expect(parsed.version).toBe(2);
    expect(parsed.privacy_text).toBe('Texto Privacidade v2');
    expect(parsed.terms_text).toBe('Texto Termos v2');
    expect(formatLegalDate('2026-12-18T10:30:00.000Z')).toContain('2026');
    expect(formatLegalDate('invalid')).toBe('—');
  });

  it('persists cache and pending signup legal acceptance with cleanup', () => {
    saveLegalSettingsToCache({
      ...DEFAULT_LEGAL_SETTINGS,
      version: 3,
      privacy_text: 'Cache privacidade',
    });
    const cached = loadLegalSettingsFromCache();
    expect(cached?.version).toBe(3);
    expect(cached?.privacy_text).toBe('Cache privacidade');

    savePendingLegalAcceptance({
      version: 3,
      acceptedAt: '2026-12-18T12:00:00.000Z',
    });
    expect(loadPendingLegalAcceptance()).toEqual({
      version: 3,
      acceptedAt: '2026-12-18T12:00:00.000Z',
    });

    clearPendingLegalAcceptance();
    expect(loadPendingLegalAcceptance()).toBeNull();
  });
});
