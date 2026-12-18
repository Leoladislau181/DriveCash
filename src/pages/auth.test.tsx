import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Auth } from './auth';
import { resetPwaStoreForTests } from '@/lib/pwaPromptStore';

const signInWithPopupMock = vi.fn();
const signInWithEmailAndPasswordMock = vi.fn();
const createUserWithEmailAndPasswordMock = vi.fn();
const sendEmailVerificationMock = vi.fn();
const sendPasswordResetEmailMock = vi.fn();
const updateProfileMock = vi.fn();

vi.mock('firebase/auth', () => ({
  signInWithPopup: (...args: unknown[]) => signInWithPopupMock(...args),
  signInWithEmailAndPassword: (...args: unknown[]) => signInWithEmailAndPasswordMock(...args),
  createUserWithEmailAndPassword: (...args: unknown[]) => createUserWithEmailAndPasswordMock(...args),
  sendEmailVerification: (...args: unknown[]) => sendEmailVerificationMock(...args),
  sendPasswordResetEmail: (...args: unknown[]) => sendPasswordResetEmailMock(...args),
  updateProfile: (...args: unknown[]) => updateProfileMock(...args),
}));

vi.mock('@/lib/firebase', () => ({
  auth: {},
  googleProvider: {},
  db: {},
}));

vi.mock('@/hooks/useLegalSettings', () => ({
  useLegalSettings: () => ({
    loading: false,
    legalSettings: {
      privacy_text: 'Privacidade',
      terms_text: 'Termos',
      privacy_updated_at: '2026-12-18T00:00:00.000Z',
      terms_updated_at: '2026-12-18T00:00:00.000Z',
      version: 2,
    },
  }),
}));

function mockMatchMedia(standalone: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: standalone && query.includes('standalone'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('Auth page iOS, Google & Email/Password flows', () => {
  beforeEach(() => {
    signInWithPopupMock.mockReset();
    signInWithEmailAndPasswordMock.mockReset();
    createUserWithEmailAndPasswordMock.mockReset();
    sendEmailVerificationMock.mockReset();
    sendPasswordResetEmailMock.mockReset();
    updateProfileMock.mockReset();
    resetPwaStoreForTests();
    mockMatchMedia(false);
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36',
    });
    Object.defineProperty(window.navigator, 'platform', {
      configurable: true,
      value: 'Linux armv8l',
    });
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    });
    Object.defineProperty(window.navigator, 'standalone', {
      configurable: true,
      value: undefined,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows standard Google login button and translates sessionStorage/initial state errors cleanly', async () => {
    signInWithPopupMock.mockRejectedValueOnce(
      new Error('Unable to save initial state. This may happen if browser sessionStorage is inaccessible.'),
    );

    render(<Auth />);

    const btn = screen.getByRole('button', { name: /Entrar com Google/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByText(/sessionStorage bloqueado/i)).toBeTruthy();
    });
  });

  it('shows Safari launch guidance instead of broken popup inside iOS standalone PWA', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1',
    });
    Object.defineProperty(window.navigator, 'standalone', {
      configurable: true,
      value: true,
    });
    mockMatchMedia(true);

    render(<Auth />);

    expect(screen.getByText('Abra no Safari para entrar')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Abrir no Safari para entrar/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Entrar com Google/i })).toBeNull();
  });

  it('shows Safari launch guidance when opened inside an iOS in-app browser like WhatsApp', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 WhatsApp/24.5',
    });

    render(<Auth />);

    expect(screen.getByText('Abra no Safari para entrar')).toBeTruthy();
    expect(screen.getByText(/WhatsApp ou Instagram/i)).toBeTruthy();
  });

  it('preserves ?ref=CODE inside the Safari launch link when opened from an iOS in-app browser', () => {
    window.history.replaceState({}, '', '/?ref=joao1234');
    Object.defineProperty(window.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 WhatsApp/24.5',
    });

    render(<Auth />);

    expect(screen.getByText('Convite especial ativado!')).toBeTruthy();
    expect(screen.getByText('JOAO1234')).toBeTruthy();
    const safariLink = screen.getByRole('link', { name: /Abrir no Safari para entrar/i }) as HTMLAnchorElement;
    expect(safariLink.getAttribute('href')).toContain('/?ref=JOAO1234');
  });

  it('validates signup password mismatch before calling Firebase', async () => {
    render(<Auth />);

    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    fireEvent.change(screen.getByLabelText('Nome completo'), { target: { value: 'João Motorista' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'joao@example.com' } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta com e-mail' }));

    expect(screen.getByText('As senhas não coincidem.')).toBeTruthy();
    expect(createUserWithEmailAndPasswordMock).not.toHaveBeenCalled();
  });

  it('blocks signup when legal consent checkbox is unchecked, allows when checked, and exposes Privacidade/Termos links', async () => {
    const fakeUser = { uid: 'u-email-1', email: 'joao@example.com' };
    createUserWithEmailAndPasswordMock.mockResolvedValueOnce({ user: fakeUser });
    updateProfileMock.mockResolvedValueOnce(undefined);
    sendEmailVerificationMock.mockResolvedValueOnce(undefined);

    render(<Auth />);

    expect(screen.getByRole('link', { name: 'Privacidade' }).getAttribute('href')).toBe('/privacidade');
    expect(screen.getByRole('link', { name: 'Termos' }).getAttribute('href')).toBe('/termos');

    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    fireEvent.change(screen.getByLabelText('Nome completo'), { target: { value: 'João Motorista' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: ' joao@example.com ' } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'segredo123' } });
    fireEvent.change(screen.getByLabelText('Confirmar senha'), { target: { value: 'segredo123' } });

    fireEvent.click(screen.getByRole('button', { name: 'Criar conta com e-mail' }));
    expect(screen.getByText(/precisa ler e concordar com os Termos de Uso e a Política de Privacidade/i)).toBeTruthy();
    expect(createUserWithEmailAndPasswordMock).not.toHaveBeenCalled();

    const checkbox = screen.getByRole('checkbox', { name: /Li e concordo com os Termos de Uso e a Política de Privacidade/i });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta com e-mail' }));

    await waitFor(() => {
      expect(createUserWithEmailAndPasswordMock).toHaveBeenCalledWith({}, 'joao@example.com', 'segredo123');
      expect(updateProfileMock).toHaveBeenCalledWith(fakeUser, { displayName: 'João Motorista' });
      expect(sendEmailVerificationMock).toHaveBeenCalledWith(fakeUser);
    });
  });

  it('signs in with email/password and shows clear guidance if provider is disabled in Firebase Console', async () => {
    signInWithEmailAndPasswordMock.mockRejectedValueOnce({ code: 'auth/operation-not-allowed' });

    render(<Auth />);

    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'teste@example.com' } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar com e-mail' }));

    await waitFor(() => {
      expect(signInWithEmailAndPasswordMock).toHaveBeenCalledWith({}, 'teste@example.com', '123456');
      expect(screen.getByText(/ainda não está ativado no Console do Firebase/i)).toBeTruthy();
    });
  });

  it('sends password reset email when user requests recovery', async () => {
    sendPasswordResetEmailMock.mockResolvedValueOnce(undefined);

    render(<Auth />);

    fireEvent.click(screen.getByRole('button', { name: 'Esqueci minha senha' }));
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'recuperar@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar link de recuperação' }));

    await waitFor(() => {
      expect(sendPasswordResetEmailMock).toHaveBeenCalledWith({}, 'recuperar@example.com');
      expect(screen.getByText(/Enviamos um link para redefinir sua senha/i)).toBeTruthy();
    });
  });
});
