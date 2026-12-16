import React, { useState, useEffect, useMemo } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Clock,
  Car,
  Wrench,
  FileText,
  BarChart3,
  ShieldCheck,
  ArrowRight,
  Gift,
  Sparkles,
  ExternalLink,
  Copy,
  Check,
  AlertTriangle,
} from 'lucide-react';
import { InstallPWAButton } from '@/components/InstallPWAButton';
import { detectIOSDevice, detectStandaloneMode } from '@/lib/pwaPromptStore';
import {
  isIOSInAppBrowser,
  isSessionStorageAccessible,
  safeSessionStorageGet,
  safeSessionStorageSet,
} from '@/lib/safeStorage';
import { buildReferralUrl } from '@/lib/referralShare';

export function Auth() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [referredBy, setReferredBy] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const iosEnvironment = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        isIOSStandalone: false,
        isIOSInApp: false,
        storageBlocked: false,
        safariUrl: '/',
      };
    }
    const ua = window.navigator?.userAgent || '';
    const platform = window.navigator?.platform || '';
    const maxTouchPoints = window.navigator?.maxTouchPoints || 0;
    const isIOS = detectIOSDevice(ua, platform, maxTouchPoints);
    const isStandalone = detectStandaloneMode(window);
    return {
      isIOSStandalone: isIOS && isStandalone,
      isIOSInApp: isIOSInAppBrowser(ua),
      storageBlocked: !isSessionStorageAccessible(),
      safariUrl: window.location.origin + window.location.pathname,
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) {
      const cleanRef = ref.trim().toUpperCase();
      if (/^[A-Z0-9_-]{4,16}$/.test(cleanRef)) {
        setReferredBy(cleanRef);
        safeSessionStorageSet('drivecash_referred_by', cleanRef);
      }
      window.history.replaceState({}, document.title, window.location.pathname);
    } else {
      const savedRef = safeSessionStorageGet('drivecash_referred_by');
      if (savedRef) {
        setReferredBy(savedRef);
      }
    }
  }, []);

  const safariLaunchUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/';
    return buildReferralUrl(window.location.origin, referredBy || undefined);
  }, [referredBy]);

  const features = [
    {
      icon: <Clock className="h-5 w-5 text-amber-500" />,
      title: 'Gestão de Turnos',
      description: 'Registre sua jornada e saiba exatamente quanto ganha por hora trabalhada.',
    },
    {
      icon: <Car className="h-5 w-5 text-blue-500" />,
      title: 'Controle de Veículos',
      description: 'Gestão completa para frotas próprias ou alugadas com metas de lucro.',
    },
    {
      icon: <Wrench className="h-5 w-5 text-rose-500" />,
      title: 'Alertas de Manutenção',
      description: 'Avisos automáticos de troca de óleo e revisões baseados no seu odômetro.',
    },
    {
      icon: <FileText className="h-5 w-5 text-emerald-500" />,
      title: 'Relatórios Profissionais',
      description: 'Exporte seus dados em PDF ou Excel para uma análise financeira profunda.',
    },
    {
      icon: <BarChart3 className="h-5 w-5 text-indigo-500" />,
      title: 'Dashboard em Tempo Real',
      description: 'Visão clara e instantânea do seu saldo, receitas e despesas mensais.',
    },
  ];

  const handleCopySafariLink = async () => {
    try {
      await navigator.clipboard?.writeText(safariLaunchUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      const code = err?.code || '';
      const messageLower = String(err?.message || '').toLowerCase();
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Login cancelado. Clique novamente para continuar.');
      } else if (code === 'auth/popup-blocked') {
        setError('O navegador bloqueou a janela de login. Permita pop-ups e tente novamente.');
      } else if (
        code === 'auth/web-storage-unsupported' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        messageLower.includes('sessionstorage') ||
        messageLower.includes('initial state')
      ) {
        setError(
          'Não foi possível salvar os dados temporários de login neste navegador (sessionStorage bloqueado). No iPhone/iPad, abra o DriveCash diretamente no Safari em modo normal.',
        );
      } else if (code === 'auth/unauthorized-domain') {
        setError('Domínio ainda não autorizado no Firebase Authentication. Adicione este domínio em Domínios Autorizados no Console do Firebase.');
      } else {
        setError(err?.message || 'Erro ao autenticar com o Google. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-gray-50 dark:bg-gray-950 transition-colors duration-200">
      {/* Left Side: Features (Desktop Only) */}
      <div className="hidden lg:flex lg:w-1/2 bg-gray-900 relative overflow-hidden flex-col justify-center p-12 text-white">
        <div className="absolute inset-0 bg-gradient-to-br from-gray-900 via-gray-900 to-amber-900/25" />
        <div
          className="absolute inset-0 opacity-10"
          style={{
            backgroundImage: 'radial-gradient(#F59E0B 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />

        <div className="relative z-10 space-y-12 max-w-lg">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="h-12 w-12 rounded-xl bg-amber-500 flex items-center justify-center shadow-lg shadow-amber-500/20">
                <BarChart3 className="h-7 w-7 text-white" />
              </div>
              <h1 className="text-3xl font-bold tracking-tight">DriveCash</h1>
            </div>
            <h2 className="text-4xl font-extrabold tracking-tight leading-tight">
              A gestão definitiva para quem vive na estrada.
            </h2>
            <p className="mt-4 text-lg text-gray-400">
              Controle seus ganhos, despesas e a saúde do seu veículo em um só lugar. Feito por motoristas, para motoristas.
            </p>
          </div>

          <div className="space-y-6">
            {features.map((feature, index) => (
              <div key={index} className="flex gap-4 group">
                <div className="flex-shrink-0 h-10 w-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center group-hover:bg-white/10 transition-colors">
                  {feature.icon}
                </div>
                <div>
                  <h3 className="font-semibold text-gray-100">{feature.title}</h3>
                  <p className="text-sm text-gray-400">{feature.description}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-8 border-t border-white/10 flex items-center gap-4">
            <div className="flex -space-x-2">
              {['JS', 'MR', 'LC', 'PA'].map((initials) => (
                <div
                  key={initials}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/20 text-xs font-bold text-amber-300 ring-2 ring-gray-900"
                >
                  {initials}
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-400">
              <span className="text-white font-semibold">Centenas de motoristas</span> já estão otimizando seus ganhos.
            </p>
          </div>
        </div>
      </div>

      {/* Right Side: Google Auth */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md space-y-8">
          <div className="lg:hidden text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-lg mb-4 overflow-hidden">
              <img
                src="/logo.svg"
                alt="DriveCash Logo"
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
              DriveCash
            </h2>
          </div>

          <div className="text-center lg:text-left">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
              Acesse sua conta
            </h2>
            <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
              Entre com segurança usando sua conta Google para gerenciar suas finanças e veículos.
            </p>
          </div>

          {referredBy && (
            <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-5 space-y-3 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-1 opacity-10 group-hover:scale-110 transition-transform">
                <Sparkles className="h-20 w-20 text-amber-500" />
              </div>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                  <Gift className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                </div>
                <h3 className="font-bold text-amber-900 dark:text-amber-300">Convite especial ativado!</h3>
              </div>
              <p className="text-sm text-amber-800 dark:text-amber-400 leading-relaxed">
                Graças à indicação do código <strong>{referredBy}</strong>, novos cadastros recebem{' '}
                <strong>15 dias de Acesso Premium</strong> grátis!
              </p>
              <div className="flex items-center gap-2 pt-1">
                <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Bônus de Indicação Ativado
                </span>
              </div>
            </div>
          )}

          <Card className="border border-gray-100 dark:border-gray-800 shadow-xl bg-white dark:bg-gray-900 rounded-2xl overflow-hidden">
            <CardContent className="p-6 sm:p-8 space-y-6">
              {error && (
                <div className="p-4 rounded-xl bg-red-50 dark:bg-red-900/20 text-sm text-red-600 dark:text-red-400 border border-red-100 dark:border-red-800 flex items-center gap-3">
                  <div className="h-2 w-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {iosEnvironment.isIOSStandalone || iosEnvironment.isIOSInApp ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200 space-y-2">
                    <div className="flex items-center gap-2 font-bold">
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>Abra no Safari para entrar</span>
                    </div>
                    <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                      {iosEnvironment.isIOSStandalone
                        ? 'No iPhone e iPad, o login com Google não funciona no modo tela cheia por uma restrição de segurança do iOS (sessionStorage). Abra no Safari para continuar — se já tinha um atalho antigo, remova-o da Tela de Início e adicione novamente pelo Safari.'
                        : 'Navegadores internos de aplicativos (como WhatsApp ou Instagram) bloqueiam o login com Google no iOS. Abra diretamente no Safari para continuar.'}
                    </p>
                  </div>

                  <a
                    href={safariLaunchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full h-13 text-base font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/20 transition-all active:scale-[0.98] flex items-center justify-center gap-2 rounded-xl"
                  >
                    <ExternalLink className="h-5 w-5" />
                    <span>Abrir no Safari para entrar</span>
                  </a>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCopySafariLink}
                    className="w-full rounded-xl gap-2 cursor-pointer"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-500" />
                        <span>Link copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        <span>Copiar link para abrir no Safari</span>
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                <>
                  {iosEnvironment.storageBlocked && (
                    <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        O armazenamento de sessão (sessionStorage) está bloqueado neste navegador. Se o login falhar, desative a navegação privada ou o bloqueio total de cookies.
                      </span>
                    </div>
                  )}

                  <Button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="w-full h-13 text-base font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/20 transition-all active:scale-[0.98] flex items-center justify-center gap-3 rounded-xl cursor-pointer"
                  >
                    {loading ? (
                      <div className="flex items-center gap-2">
                        <div className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Conectando...
                      </div>
                    ) : (
                      <>
                        <svg className="h-5 w-5 bg-white rounded-full p-0.5" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                          />
                        </svg>
                        <span>Entrar com Google</span>
                        <ArrowRight className="h-5 w-5" />
                      </>
                    )}
                  </Button>
                </>
              )}

              <div className="flex items-center gap-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 p-4 text-xs text-gray-600 dark:text-gray-400">
                <ShieldCheck className="h-5 w-5 text-emerald-500 shrink-0" />
                <span>
                  Seus lançamentos, veículos e relatórios ficam sincronizados na nuvem com criptografia e acesso rápido.
                </span>
              </div>
            </CardContent>
          </Card>

          <InstallPWAButton variant="compact" />
        </div>
      </div>
    </div>
  );
}
