import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { EmailVerificationScreen } from './email-verification-screen';

const sendEmailVerificationMock = vi.fn();
const signOutMock = vi.fn();

const mockFirebaseAuth = vi.hoisted(() => ({
  currentUser: null as FirebaseUser | null,
}));

vi.mock('firebase/auth', () => ({
  sendEmailVerification: (...args: unknown[]) => sendEmailVerificationMock(...args),
  signOut: (...args: unknown[]) => signOutMock(...args),
}));

vi.mock('@/lib/firebase', () => ({
  auth: mockFirebaseAuth,
}));

describe('EmailVerificationScreen', () => {
  beforeEach(() => {
    sendEmailVerificationMock.mockReset();
    signOutMock.mockReset();
    mockFirebaseAuth.currentUser = null;
  });

  afterEach(() => {
    cleanup();
  });

  it('shows warning when user clicks already verified before confirming email link', async () => {
    const userObj = {
      uid: 'u1',
      email: 'motorista@example.com',
      emailVerified: false,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue('tok'),
    } as unknown as FirebaseUser;
    mockFirebaseAuth.currentUser = userObj;
    const onVerified = vi.fn();

    render(<EmailVerificationScreen firebaseUser={userObj} onVerified={onVerified} />);

    fireEvent.click(screen.getByRole('button', { name: /Já confirmei meu e-mail/i }));

    await waitFor(() => {
      expect(userObj.reload).toHaveBeenCalledTimes(1);
      expect(onVerified).not.toHaveBeenCalled();
      expect(screen.getByText(/Ainda não identificamos a confirmação/i)).toBeTruthy();
    });
  });

  it('reloads user, refreshes ID token, and invokes onVerified when emailVerified becomes true', async () => {
    const userObj = {
      uid: 'u2',
      email: 'confirmado@example.com',
      emailVerified: false,
      reload: vi.fn().mockImplementation(async () => {
        (userObj as { emailVerified: boolean }).emailVerified = true;
      }),
      getIdToken: vi.fn().mockResolvedValue('fresh-token'),
    } as unknown as FirebaseUser;
    mockFirebaseAuth.currentUser = userObj;
    const onVerified = vi.fn();

    render(<EmailVerificationScreen firebaseUser={userObj} onVerified={onVerified} />);

    fireEvent.click(screen.getByRole('button', { name: /Já confirmei meu e-mail/i }));

    await waitFor(() => {
      expect(userObj.reload).toHaveBeenCalledTimes(1);
      expect(userObj.getIdToken).toHaveBeenCalledWith(true);
      expect(onVerified).toHaveBeenCalledWith(userObj);
    });
  });

  it('resends verification email and supports sign out', async () => {
    sendEmailVerificationMock.mockResolvedValueOnce(undefined);
    signOutMock.mockResolvedValueOnce(undefined);

    const userObj = {
      uid: 'u3',
      email: 'reenvio@example.com',
      emailVerified: false,
      reload: vi.fn(),
      getIdToken: vi.fn(),
    } as unknown as FirebaseUser;
    mockFirebaseAuth.currentUser = userObj;

    render(<EmailVerificationScreen firebaseUser={userObj} onVerified={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Reenviar e-mail de verificação/i }));

    await waitFor(() => {
      expect(sendEmailVerificationMock).toHaveBeenCalledWith(userObj);
      expect(screen.getByText(/Novo e-mail de confirmação enviado/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Sair \/ Usar outra conta/i }));
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith(mockFirebaseAuth);
    });
  });
});
