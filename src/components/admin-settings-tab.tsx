import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  FileText,
  History,
  Megaphone,
  Save,
  Search,
  Settings2,
} from 'lucide-react';
import {
  AdminAuditAction,
  AdminAuditLog,
  AppSettings,
  BannerAudience,
  BannerTone,
  LegalSettings,
} from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { AnnouncementBanner } from '@/components/announcement-banner';
import {
  AUDIT_ACTION_META,
  AuditActionFilter,
  filterAuditLogs,
  getYearlySavingsSummary,
  validateAppSettingsInput,
} from '@/lib/appSettings';
import {
  DEFAULT_LEGAL_SETTINGS,
  LEGAL_MAX_TEXT_LENGTH,
  validateLegalSettingsInput,
} from '@/lib/legal';
import { formatCurrencyBRL } from '@/lib/adminPayments';

interface AdminSettingsTabProps {
  settings: AppSettings;
  auditLogs: AdminAuditLog[];
  saving: boolean;
  onSaveSettings: (
    next: AppSettings,
    kind: 'banner' | 'pricing',
  ) => Promise<void> | void;
  legalSettings?: LegalSettings;
  savingLegal?: boolean;
  onSaveLegalSettings?: (next: { privacy_text: string; terms_text: string }) => Promise<void> | void;
}

function AuditBadge({ action }: { action: AdminAuditAction }) {
  const meta = AUDIT_ACTION_META[action] || { label: action, tone: 'slate' };
  const toneClasses: Record<typeof meta.tone, string> = {
    emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    slate: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  };
  return (
    <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${toneClasses[meta.tone]}`}>
      {meta.label}
    </span>
  );
}

function formatAuditDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, "dd/MM/yyyy 'às' HH:mm");
}

export function AdminSettingsTab({
  settings,
  auditLogs,
  saving,
  onSaveSettings,
  legalSettings = DEFAULT_LEGAL_SETTINGS,
  savingLegal = false,
  onSaveLegalSettings,
}: AdminSettingsTabProps) {
  const [bannerEnabled, setBannerEnabled] = useState(settings.banner_enabled);
  const [bannerTitle, setBannerTitle] = useState(settings.banner_title || '');
  const [bannerMessage, setBannerMessage] = useState(settings.banner_message || '');
  const [bannerAudience, setBannerAudience] = useState<BannerAudience>(settings.banner_audience);
  const [bannerTone, setBannerTone] = useState<BannerTone>(settings.banner_tone);

  const [monthlyPrice, setMonthlyPrice] = useState(String(settings.monthly_price));
  const [yearlyPrice, setYearlyPrice] = useState(String(settings.yearly_price));
  const [pixKeyLabel, setPixKeyLabel] = useState(settings.pix_key_label || '');
  const [pixKey, setPixKey] = useState(settings.pix_key);
  const [referralBonusDays, setReferralBonusDays] = useState(String(settings.referral_bonus_days));

  const [privacyText, setPrivacyText] = useState(legalSettings.privacy_text);
  const [termsText, setTermsText] = useState(legalSettings.terms_text);

  const [formError, setFormError] = useState('');
  const [actionFilter, setActionFilter] = useState<AuditActionFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');

  useEffect(() => {
    setBannerEnabled(settings.banner_enabled);
    setBannerTitle(settings.banner_title || '');
    setBannerMessage(settings.banner_message || '');
    setBannerAudience(settings.banner_audience);
    setBannerTone(settings.banner_tone);
    setMonthlyPrice(String(settings.monthly_price));
    setYearlyPrice(String(settings.yearly_price));
    setPixKeyLabel(settings.pix_key_label || '');
    setPixKey(settings.pix_key);
    setReferralBonusDays(String(settings.referral_bonus_days));
  }, [settings]);

  useEffect(() => {
    setPrivacyText(legalSettings.privacy_text);
    setTermsText(legalSettings.terms_text);
  }, [legalSettings]);

  const parsedMonthly = Number(monthlyPrice.replace(',', '.'));
  const parsedYearly = Number(yearlyPrice.replace(',', '.'));
  const savings = getYearlySavingsSummary(parsedMonthly, parsedYearly);

  const filteredLogs = useMemo(
    () => filterAuditLogs(auditLogs, actionFilter, auditSearch),
    [auditLogs, actionFilter, auditSearch],
  );

  const handleSubmit = async (kind: 'banner' | 'pricing') => {
    setFormError('');
    const result = validateAppSettingsInput({
      monthly_price: Number(monthlyPrice.replace(',', '.')),
      yearly_price: Number(yearlyPrice.replace(',', '.')),
      pix_key: pixKey,
      pix_key_label: pixKeyLabel,
      referral_bonus_days: Number.parseInt(referralBonusDays, 10),
      banner_enabled: bannerEnabled,
      banner_title: bannerTitle,
      banner_message: bannerMessage,
      banner_audience: bannerAudience,
      banner_tone: bannerTone,
    });

    if ('error' in result) {
      setFormError(result.error);
      return;
    }

    await onSaveSettings(
      {
        ...result.normalized,
        banner_updated_at:
          kind === 'banner' ? new Date().toISOString() : settings.banner_updated_at || '',
      },
      kind,
    );
  };

  const handleSaveLegal = async () => {
    setFormError('');
    const result = validateLegalSettingsInput({
      privacy_text: privacyText,
      terms_text: termsText,
    });
    if ('error' in result) {
      setFormError(result.error);
      return;
    }
    if (onSaveLegalSettings) {
      await onSaveLegalSettings(result.normalized);
    }
  };

  const actionOptions = [
    { value: 'all', label: 'Todas as ações' },
    ...(Object.keys(AUDIT_ACTION_META) as AdminAuditAction[]).map((key) => ({
      value: key,
      label: AUDIT_ACTION_META[key].label,
    })),
  ];

  return (
    <div className="space-y-6">
      {formError && (
        <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm font-medium text-red-700 dark:text-red-300">
          {formError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Announcement Banner Card */}
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardHeader className="border-b border-gray-100 dark:border-gray-800">
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-bold flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  Banner de Aviso no App
                </CardTitle>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Exibe um comunicado no topo da tela dos usuários selecionados.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={bannerEnabled}
                  onChange={(e) => setBannerEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {bannerEnabled ? 'Ativo' : 'Desativado'}
                </span>
              </label>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Público-alvo
                </label>
                <CustomSelect
                  value={bannerAudience}
                  onChange={(val) => setBannerAudience(val as BannerAudience)}
                  options={[
                    { value: 'all', label: 'Todos os usuários' },
                    { value: 'free', label: 'Apenas plano Gratuito' },
                    { value: 'premium', label: 'Apenas plano Premium' },
                  ]}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Estilo do aviso
                </label>
                <CustomSelect
                  value={bannerTone}
                  onChange={(val) => setBannerTone(val as BannerTone)}
                  options={[
                    { value: 'info', label: 'Novidade / Informativo' },
                    { value: 'promo', label: 'Promoção' },
                    { value: 'warning', label: 'Manutenção / Alerta' },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="admin-banner-title"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Título (opcional)
              </label>
              <Input
                id="admin-banner-title"
                value={bannerTitle}
                onChange={(e) => setBannerTitle(e.target.value.slice(0, 120))}
                placeholder="Ex.: Novidade no DriveCash"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="admin-banner-message"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Mensagem
                </label>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  {bannerMessage.length}/500
                </span>
              </div>
              <textarea
                id="admin-banner-message"
                value={bannerMessage}
                onChange={(e) => setBannerMessage(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="Escreva o aviso que aparecerá para os motoristas..."
                className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            {(bannerTitle.trim() || bannerMessage.trim()) && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                  Pré-visualização
                </p>
                <AnnouncementBanner
                  title={bannerTitle}
                  message={bannerMessage}
                  tone={bannerTone}
                />
              </div>
            )}

            <Button
              type="button"
              disabled={saving}
              onClick={() => handleSubmit('banner')}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white gap-2"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Salvando...' : 'Salvar Banner'}
            </Button>
          </CardContent>
        </Card>

        {/* Dynamic Pricing, PIX & Referrals Card */}
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardHeader className="border-b border-gray-100 dark:border-gray-800">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Planos, PIX e Indicações
            </CardTitle>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Alterações entram em vigor imediatamente nas telas do app e nos cálculos financeiros.
            </p>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="admin-monthly-price"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Plano Mensal (R$)
                </label>
                <Input
                  id="admin-monthly-price"
                  type="number"
                  min={0}
                  max={10000}
                  step="0.01"
                  value={monthlyPrice}
                  onChange={(e) => setMonthlyPrice(e.target.value)}
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="admin-yearly-price"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Plano Anual (R$)
                </label>
                <Input
                  id="admin-yearly-price"
                  type="number"
                  min={0}
                  max={100000}
                  step="0.01"
                  value={yearlyPrice}
                  onChange={(e) => setYearlyPrice(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            </div>

            {Number.isFinite(parsedYearly) && parsedYearly > 0 && (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl px-3 py-2 tabular-nums">
                Anual equivale a <strong>{formatCurrencyBRL(savings.monthlyEquivalent)}/mês</strong>
                {savings.discountPercent > 0 ? ` (${savings.discountPercent}% de economia)` : ''}.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="admin-pix-label"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Tipo da Chave
                </label>
                <Input
                  id="admin-pix-label"
                  value={pixKeyLabel}
                  onChange={(e) => setPixKeyLabel(e.target.value.slice(0, 60))}
                  placeholder="Ex.: CNPJ, E-mail"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="admin-pix-key"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Chave PIX de Recebimento
                </label>
                <Input
                  id="admin-pix-key"
                  value={pixKey}
                  onChange={(e) => setPixKey(e.target.value.slice(0, 255))}
                  placeholder="Digite a chave PIX exibida aos clientes"
                  className="font-mono text-sm"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="admin-bonus-days"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Dias de bônus por indicação concluída
              </label>
              <Input
                id="admin-bonus-days"
                type="number"
                min={1}
                max={365}
                step={1}
                value={referralBonusDays}
                onChange={(e) => setReferralBonusDays(e.target.value)}
                className="tabular-nums"
              />
            </div>

            {settings.updated_at && (
              <p className="text-[11px] text-gray-400">
                Última atualização em {formatAuditDate(settings.updated_at)}
                {settings.updated_by ? ` por ${settings.updated_by}` : ''}.
              </p>
            )}

            <Button
              type="button"
              disabled={saving}
              onClick={() => handleSubmit('pricing')}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white gap-2"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Salvando...' : 'Salvar Configurações'}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Textos Legais Card */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <FileText className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                Textos legais
              </CardTitle>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Edite os textos públicos exibidos em /privacidade e /termos. Ao salvar, a data de atualização e a versão são atualizadas automaticamente.
              </p>
            </div>
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-semibold text-gray-600 dark:text-gray-300 tabular-nums">
              Versão {legalSettings.version}
            </span>
          </div>
        </CardHeader>
        <CardContent className="p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="admin-legal-privacy"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Política de Privacidade
                </label>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  Última atualização: {formatAuditDate(legalSettings.privacy_updated_at || legalSettings.updated_at || '')}
                </span>
              </div>
              <textarea
                id="admin-legal-privacy"
                value={privacyText}
                onChange={(e) => setPrivacyText(e.target.value.slice(0, LEGAL_MAX_TEXT_LENGTH))}
                rows={10}
                placeholder="Digite o texto completo da Política de Privacidade..."
                className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="admin-legal-terms"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Termos de Uso
                </label>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  Última atualização: {formatAuditDate(legalSettings.terms_updated_at || legalSettings.updated_at || '')}
                </span>
              </div>
              <textarea
                id="admin-legal-terms"
                value={termsText}
                onChange={(e) => setTermsText(e.target.value.slice(0, LEGAL_MAX_TEXT_LENGTH))}
                rows={10}
                placeholder="Digite o texto completo dos Termos de Uso..."
                className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>
          </div>

          <Button
            type="button"
            disabled={savingLegal}
            onClick={handleSaveLegal}
            className="w-full sm:w-auto bg-amber-600 hover:bg-amber-700 text-white gap-2"
          >
            <Save className="h-4 w-4" />
            {savingLegal ? 'Salvando...' : 'Salvar Textos Legais'}
          </Button>
        </CardContent>
      </Card>

      {/* Admin Audit Trail Card */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
          <div>
            <CardTitle className="text-lg font-bold flex items-center gap-2">
              <History className="h-5 w-5 text-gray-600 dark:text-gray-300" />
              Histórico de Ações Administrativas
            </CardTitle>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Registro permanente de aprovações, rejeições, ajustes de plano, bloqueios, permissões e alterações de configuração.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative sm:col-span-2">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Buscar por responsável, usuário ou detalhe..."
                className="pl-9"
              />
            </div>
            <CustomSelect
              value={actionFilter}
              onChange={(val) => setActionFilter(val as AuditActionFilter)}
              options={actionOptions}
            />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {filteredLogs.length === 0 ? (
            <div className="text-center py-10 px-4 text-sm text-gray-500 dark:text-gray-400">
              Nenhuma ação registrada para os filtros atuais.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-gray-50/70 dark:hover:bg-gray-800/30 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <AuditBadge action={log.action} />
                      {log.target_label && (
                        <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate max-w-[260px]">
                          {log.target_label}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-gray-700 dark:text-gray-300 break-words">
                      {log.details}
                    </p>
                  </div>
                  <div className="text-xs text-gray-400 sm:text-right shrink-0 space-y-0.5 tabular-nums">
                    <p>{formatAuditDate(log.created_at)}</p>
                    <p className="truncate max-w-[220px]">{log.actor_email || log.actor_id}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
