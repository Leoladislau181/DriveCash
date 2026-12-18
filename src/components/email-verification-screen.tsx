import React, { useState } from 'react';
import { User as FirebaseUser, sendEmailVerification } from 'firebase/auth';
import { MailCheck, RefreshCw, Send, LogOut, AlertCircle, CheckCircle2 } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { performSafeSignOut } from '@/lib/offlineSync';
import { Button } from '@/components/ui/button';
import { translateFirebaseAuthError } from '@/lib/authErrors';

interface EmailVerificationScreenProps {
  firebaseUser: FirebaseUser;
  onVerified: (refreshedUser: FirebaseUser) => Promise<void> | void;
}

export function EmailVerificationScreen({ firebaseUser, onVerified }: EmailVerificationScreenProps) {
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCheckVerified = async () => {
    setChecking(true);
    setError(null);
    setFeedback(null);
    try {
      const current = auth.currentUser || firebaseUser;
      await current.reload();
      const updated = auth.currentUser || current;
      if (!updated.emailVerified) {
        setError('Ainda não identificamos a confirmação. Abra o link enviado para o seu e-mail (confira também a caixa de spam) e tente novamente.');
        return;
      }
      await updated.getIdToken(true);
      await onVerified(updated);
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setError(null);
    setFeedback(null);
    try {
      const current = auth.currentUser || firebaseUser;
      await sendEmailVerification(current);
      setFeedback('Novo e-mail de confirmação enviado! Verifique sua caixa de entrada e a pasta de spam.');
    } catch (err) {
      setError(translateFirebaseAuthError(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-950 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-7 sm:p-8 text-center shadow-xl space-y-5">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500">
          <MailCheck className="h-8 w-8" />
        </div>

        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Confirme seu e-mail</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
            Enviamos um link de verificação para{' '}
            <strong className="text-gray-900 dark:text-white break-all">{firebaseUser.email}</strong>.
            Clique no link recebido e depois toque em <strong>Já confirmei meu e-mail</strong>.
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2 text-left">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {feedback && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2 text-left">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{feedback}</span>
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          <Button
            type="button"
            disabled={checking || resending}
            onClick={handleCheckVerified}
            className="w-full h-11 bg-amber-500 hover:bg-amber-600 text-white font-bold gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Verificando...' : 'Já confirmei meu e-mail'}
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={checking || resending}
            onClick={handleResend}
            className="w-full h-11 gap-2"
          >
            <Send className="h-4 w-4" />
            {resending ? 'Reenviando...' : 'Reenviar e-mail de verificação'}
          </Button>

          <Button
            type="button"
            variant="ghost"
            disabled={checking || resending}
            onClick={() => void performSafeSignOut(firebaseUser.uid)}
            className="w-full h-10 text-gray-500 hover:text-gray-800 dark:text-gray-400 gap-2"
          >
            <LogOut className="h-4 w-4" />
            Sair / Usar outra conta
          </Button>
        </div>
      </div>
    </div>
  );
}
