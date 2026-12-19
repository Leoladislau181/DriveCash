import React, { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { User } from '@/types';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from '@/lib/firebase';
import { getAccountSecuritySummary } from '@/lib/authErrors';
import { truncateString } from '@/lib/firestoreHelpers';
import { formatLegalDate, navigateToPath } from '@/lib/legal';
import {
  BrowserNotificationPermission,
  getBrowserNotificationPermission,
  getMaintenanceAlertsEnabled,
  MAINTENANCE_PREFS_EVENT,
  requestBrowserNotificationPermission,
  setMaintenanceAlertsEnabled,
} from '@/lib/maintenanceAlerts';
import { ChevronLeft, X, Moon, Sun, ShieldCheck, FileText, Bell } from 'lucide-react';
import { ProfilePhotoUpload } from '@/components/profile-photo-upload';
import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

interface PerfilPageProps {
  user: User;
  refetch: () => void;
  onBackToConfig: () => void;
  onBackToHome: () => void;
}

export function PerfilPage({ user, refetch, onBackToConfig, onBackToHome }: PerfilPageProps) {
  const [profileNome, setProfileNome] = useState(user.nome || '');
  const [profileTelefone, setProfileTelefone] = useState(user.telefone || '');
  const [profileLoading, setProfileLoading] = useState(false);

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  
  const { theme, setTheme } = useTheme();
  const [maintenanceAlertsEnabled, setMaintenanceAlertsEnabledState] = useState<boolean>(() =>
    getMaintenanceAlertsEnabled(user.id),
  );
  const [notificationPermission, setNotificationPermission] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission(),
  );
  const providerIds = auth?.currentUser?.providerData?.map((provider) => provider?.providerId) || [];
  const securitySummary = getAccountSecuritySummary(providerIds);

  useEffect(() => {
    setProfileNome(user.nome || '');
    setProfileTelefone(user.telefone || '');
    setMaintenanceAlertsEnabledState(getMaintenanceAlertsEnabled(user.id));
    setNotificationPermission(getBrowserNotificationPermission());
  }, [user]);

  useEffect(() => {
    const syncPrefs = () => {
      setMaintenanceAlertsEnabledState(getMaintenanceAlertsEnabled(user.id));
      setNotificationPermission(getBrowserNotificationPermission());
    };
    window.addEventListener(MAINTENANCE_PREFS_EVENT, syncPrefs);
    return () => window.removeEventListener(MAINTENANCE_PREFS_EVENT, syncPrefs);
  }, [user.id]);

  const handleToggleMaintenanceAlerts = () => {
    const next = !maintenanceAlertsEnabled;
    setMaintenanceAlertsEnabled(user.id, next);
    setMaintenanceAlertsEnabledState(next);
  };

  const handleRequestBrowserNotifications = async () => {
    const nextPerm = await requestBrowserNotificationPermission();
    setNotificationPermission(nextPerm);
  };

  const handleProfileUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileLoading(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      try {
        await updateDoc(doc(db, 'profiles', user.id), {
          nome: truncateString(profileNome, 120) || null,
          telefone: truncateString(profileTelefone, 30) || null,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `profiles/${user.id}`);
      }

      setSuccessMsg('Perfil atualizado com sucesso!');
      refetch();
    } catch {
      setErrorMsg('Erro ao atualizar perfil.');
    } finally {
      setProfileLoading(false);
    }
  };

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={onBackToConfig}
            className="h-10 w-10 p-0 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <ChevronLeft className="h-6 w-6 text-gray-600 dark:text-gray-400" />
          </Button>
          <div>
            <h2 className="text-xl font-black text-gray-900 dark:text-gray-100 uppercase tracking-tight">
              Meu Perfil
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Gerencie suas informações pessoais</p>
          </div>
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          onClick={onBackToHome}
          className="h-10 w-10 p-0 rounded-full hover:bg-red-50 dark:hover:bg-red-950/20 text-gray-400 hover:text-red-500 transition-colors"
        >
          <X className="h-6 w-6" />
        </Button>
      </div>

      {(errorMsg || successMsg) && (
        <div className={`p-4 rounded-2xl border animate-in fade-in slide-in-from-top-2 duration-300 ${
          errorMsg 
            ? 'bg-red-50 border-red-100 text-red-600 dark:bg-red-900/20 dark:border-red-800/50' 
            : 'bg-emerald-50 border-emerald-100 text-emerald-600 dark:bg-emerald-900/20 dark:border-emerald-800/50'
        }`}>
          <p className="text-sm font-bold text-center">{errorMsg || successMsg}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6">
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900 rounded-3xl overflow-hidden">
          <CardContent className="p-6 sm:p-8">
            <div className="flex flex-col items-center mb-8">
              <ProfilePhotoUpload user={user} onUpdate={refetch} />
              <div className="mt-4 text-center">
                <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">{user.nome || 'Usuário DriveCash'}</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400">{user.email}</p>
              </div>
            </div>

            <form onSubmit={handleProfileUpdate} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500 ml-1">Nome Completo</label>
                  <Input 
                    type="text" 
                    value={profileNome} 
                    onChange={(e) => setProfileNome(e.target.value)} 
                    placeholder="Seu nome"
                    className="h-12 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border-transparent focus:border-amber-500 transition-all font-medium"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500 ml-1">WhatsApp / Telefone</label>
                  <Input 
                    type="tel" 
                    inputMode="tel"
                    value={profileTelefone} 
                    onChange={(e) => setProfileTelefone(e.target.value)} 
                    placeholder="(00) 00000-0000"
                    className="h-12 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border-transparent focus:border-amber-500 transition-all font-medium"
                  />
                </div>
              </div>
              
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500 ml-1">E-mail de Acesso</label>
                <Input 
                  type="email" 
                  value={user.email} 
                  disabled 
                  className="h-12 rounded-2xl bg-gray-100 dark:bg-gray-800/80 text-gray-400 dark:text-gray-500 border-none cursor-not-allowed opacity-80" 
                />
                <p className="text-[10px] text-gray-400 ml-2 italic">O e-mail de login não pode ser alterado por segurança.</p>
              </div>

              <Button type="submit" disabled={profileLoading} className="w-full bg-blue-600 hover:bg-blue-700 text-white h-14 rounded-2xl shadow-lg shadow-blue-500/20 font-black transition-all active:scale-[0.98]">
                {profileLoading ? 'SALVANDO ALTERAÇÕES...' : 'SALVAR DADOS DO PERFIL'}
              </Button>
            </form>

            {/* Preferences Section */}
            <div className="mt-12 pt-8 border-t border-gray-100 dark:border-gray-800 space-y-3">
              <h4 className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500 mb-4 ml-1">Preferências</h4>
              <div 
                onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                className="flex items-center justify-between p-5 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-100 dark:border-gray-800 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-all group"
              >
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-white dark:bg-gray-700 rounded-xl shadow-sm text-amber-500">
                    {theme === 'dark' ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-gray-900 dark:text-gray-100">Tema do Aplicativo</p>
                    <p className="text-[10px] text-gray-500 dark:text-gray-400 uppercase font-black tracking-wide">
                      Atualmente: {theme === 'dark' ? 'MODO ESCURO' : 'MODO CLARO'}
                    </p>
                  </div>
                </div>
                <div className="h-6 w-11 bg-gray-200 dark:bg-gray-700 rounded-full relative p-1 transition-colors group-hover:bg-amber-400/20">
                   <div className={cn(
                     "h-4 w-4 rounded-full bg-white dark:bg-amber-500 shadow-sm transition-all duration-300",
                     theme === "dark" ? "translate-x-5" : "translate-x-0"
                   )} />
                </div>
              </div>

              <div className="p-5 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="p-3 bg-white dark:bg-gray-700 rounded-xl shadow-sm text-amber-500 shrink-0">
                      <Bell className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-gray-900 dark:text-gray-100">Avisos de manutenção</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        Mostra alerta no Início e notificação quando faltarem 500 km ou menos.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={maintenanceAlertsEnabled}
                    aria-label="Avisos de manutenção"
                    onClick={handleToggleMaintenanceAlerts}
                    className={cn(
                      "h-6 w-11 shrink-0 rounded-full relative p-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500",
                      maintenanceAlertsEnabled ? "bg-amber-500" : "bg-gray-200 dark:bg-gray-700"
                    )}
                  >
                    <span
                      className={cn(
                        "block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200",
                        maintenanceAlertsEnabled ? "translate-x-5" : "translate-x-0"
                      )}
                    />
                  </button>
                </div>

                {maintenanceAlertsEnabled && (
                  <div className="pl-0 sm:pl-14 flex flex-wrap items-center justify-between gap-2 pt-1">
                    {notificationPermission === 'default' && (
                      <>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          Notificações do navegador ainda não ativadas.
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleRequestBrowserNotifications()}
                          className="border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-900/30"
                        >
                          <Bell className="h-3.5 w-3.5 mr-1.5" />
                          Ativar avisos
                        </Button>
                      </>
                    )}
                    {notificationPermission === 'granted' && (
                      <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                        Notificações do navegador ativadas (máx. 1x por dia por manutenção).
                      </span>
                    )}
                    {notificationPermission === 'denied' && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        Notificações bloqueadas no navegador — os avisos dentro do app continuam ativos.
                      </span>
                    )}
                    {notificationPermission === 'unsupported' && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        Notificações externas indisponíveis neste navegador — os avisos no app continuam funcionando normalmente.
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Account Security Section */}
            <div className="mt-8 pt-8 border-t border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-4 p-4 rounded-2xl bg-blue-50/50 dark:bg-blue-900/10 border border-blue-100/70 dark:border-blue-800/30">
                <div className="p-3 bg-blue-50 dark:bg-blue-900/30 rounded-xl text-blue-600 dark:text-blue-400 shrink-0">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold text-gray-900 dark:text-gray-100">{securitySummary.title}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {securitySummary.description}
                  </p>
                </div>
              </div>
            </div>

            {/* Legal Documents Section */}
            <div className="mt-6 pt-6 border-t border-gray-100 dark:border-gray-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-500 ml-1">
                  <FileText className="h-3.5 w-3.5" />
                  <span>Documentos Legais</span>
                </div>
                {(() => {
                  const acceptedDateLabel =
                    user.legal_accepted_version && user.legal_accepted_at
                      ? formatLegalDate(user.legal_accepted_at)
                      : '—';
                  if (user.legal_accepted_version && acceptedDateLabel !== '—') {
                    return (
                      <span className="text-[11px] text-gray-500 dark:text-gray-400">
                        Versão {user.legal_accepted_version} aceita em {acceptedDateLabel}
                      </span>
                    );
                  }
                  return (
                    <span className="text-[11px] text-gray-400 dark:text-gray-500">
                      Aceite ainda não registrado — será solicitado em breve.
                    </span>
                  );
                })()}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href="/privacidade"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigateToPath('/privacidade');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
                >
                  Privacidade
                </a>
                <a
                  href="/termos"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigateToPath('/termos');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
                >
                  Termos
                </a>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
