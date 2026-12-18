import { describe, expect, it } from 'vitest';
import {
  getAccountSecuritySummary,
  translateFirebaseAuthError,
  validateEmailPasswordForm,
} from './authErrors';

describe('authErrors', () => {
  it('validates signin, signup, and password reset form inputs', () => {
    expect(validateEmailPasswordForm({ mode: 'signin', email: 'invalid', password: '123456' })).toEqual({
      valid: false,
      error: 'Informe um endereço de e-mail válido.',
    });

    expect(
      validateEmailPasswordForm({
        mode: 'signup',
        name: 'A',
        email: 'driver@example.com',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    ).toEqual({
      valid: false,
      error: 'Informe seu nome (mínimo de 2 letras).',
    });

    expect(
      validateEmailPasswordForm({
        mode: 'signup',
        name: 'Carlos Silva',
        email: 'driver@example.com',
        password: 'password123',
        confirmPassword: 'password999',
      }),
    ).toEqual({
      valid: false,
      error: 'As senhas não coincidem.',
    });

    expect(
      validateEmailPasswordForm({
        mode: 'signup',
        name: 'Carlos Silva',
        email: 'driver@example.com',
        password: 'password123',
        confirmPassword: 'password123',
        acceptedLegal: false,
      }),
    ).toEqual({
      valid: false,
      error: 'Você precisa ler e concordar com os Termos de Uso e a Política de Privacidade para criar sua conta.',
    });

    expect(
      validateEmailPasswordForm({
        mode: 'signup',
        name: 'Carlos Silva',
        email: 'driver@example.com',
        password: 'password123',
        confirmPassword: 'password123',
        acceptedLegal: true,
      }),
    ).toEqual({ valid: true });

    expect(validateEmailPasswordForm({ mode: 'reset', email: 'driver@example.com' })).toEqual({
      valid: true,
    });
  });

  it('translates Firebase Auth errors into clear Portuguese guidance', () => {
    expect(translateFirebaseAuthError({ code: 'auth/operation-not-allowed' })).toContain(
      'Console do Firebase',
    );
    expect(translateFirebaseAuthError({ code: 'auth/invalid-credential' })).toBe(
      'E-mail ou senha incorretos.',
    );
    expect(translateFirebaseAuthError({ code: 'auth/email-already-in-use' })).toContain(
      'já está cadastrado',
    );
    expect(translateFirebaseAuthError({ code: 'auth/weak-password' })).toContain('6 caracteres');
  });

  it('derives account security label based on authentication provider(s)', () => {
    const googleOnly = getAccountSecuritySummary(['google.com']);
    expect(googleOnly.provider).toBe('google');
    expect(googleOnly.title).toBe('Conta Protegida pelo Google');

    const emailOnly = getAccountSecuritySummary(['password']);
    expect(emailOnly.provider).toBe('password');
    expect(emailOnly.title).toBe('Conta Protegida por E-mail e Senha');

    const both = getAccountSecuritySummary(['password', 'google.com']);
    expect(both.provider).toBe('both');
    expect(both.title).toBe('Conta Protegida (Google e E-mail/Senha)');

    // Fallback when provider list is empty defaults to email/password (never mislabels as Google)
    expect(getAccountSecuritySummary([]).provider).toBe('password');
  });
});
