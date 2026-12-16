import { describe, expect, it } from 'vitest';
import { translateFirebaseAuthError, validateEmailPasswordForm } from './authErrors';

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
});
