import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import {
  FileText,
  History,
  Image as ImageIcon,
  Link2,
  Megaphone,
  Save,
  Search,
  Settings2,
  Trash2,
  Upload,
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
  BANNER_MAX_IMAGE_URL_LENGTH,
  BANNER_UPLOAD_TARGET_LENGTH,
  filterAuditLogs,
  getYearlySavingsSummary,
  isSafeBannerImageUrl,
  validateAppSettingsInput,
  validateBannerImageUrl,
  validateBannerLinkUrl,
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

async function compressBannerImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Escolha um arquivo de imagem válido (JPG, PNG, WebP ou GIF).');
  }
  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedTypes.includes(file.type.toLowerCase())) {
    throw new Error('Formato não suportado. Envie uma imagem JPG, PNG, WebP ou GIF.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      el.src = objectUrl;
    });

    const maxWidth = 1200;
    const maxHeight = 1200;
    let scale = Math.min(1, maxWidth / Math.max(1, img.naturalWidth), maxHeight / Math.max(1, img.naturalHeight));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Não foi possível processar a imagem neste navegador.');
    }

    const render = (currentScale: number, quality: number): string => {
      const w = Math.max(1, Math.round(img.naturalWidth * currentScale));
      const h = Math.max(1, Math.round(img.naturalHeight * currentScale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    };

    let dataUrl = render(scale, 0.82);
    let quality = 0.72;
    while (dataUrl.length > BANNER_UPLOAD_TARGET_LENGTH && quality >= 0.32) {
      dataUrl = render(scale, quality);
      quality -= 0.1;
    }

    while (dataUrl.length > BANNER_UPLOAD_TARGET_LENGTH && scale > 0.35) {
      scale *= 0.75;
      dataUrl = render(scale, 0.6);
    }

    if (dataUrl.length > BANNER_MAX_IMAGE_URL_LENGTH) {
      throw new Error('A imagem é muito grande mesmo após compactação. Escolha uma imagem menor.');
    }

    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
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
  const [bannerImageUrl, setBannerImageUrl] = useState(settings.banner_image_url || '');
  const [bannerLinkUrl, setBannerLinkUrl] = useState(settings.banner_link_url || '');
  const [bannerAsModal, setBannerAsModal] = useState(Boolean(settings.banner_as_modal));
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [bannerAudience, setBannerAudience] = useState<BannerAudience>(settings.banner_audience);
  const [bannerTone, setBannerTone] = useState<BannerTone>(settings.banner_tone);
  const [bannerUploadLoading, setBannerUploadLoading] = useState(false);
  const [bannerImageError, setBannerImageError] = useState('');
  const bannerFileInputRef = useRef<HTMLInputElement>(null);

  const [monthlyPrice, setMonthlyPrice] = useState(String(settings.monthly_price));
  const [yearlyPrice, setYearlyPrice] = useState(String(settings.yearly_price));
  const [pixKeyLabel, setPixKeyLabel] = useState(settings.pix_key_label || '');
  const [pixKey, setPixKey] = useState(settings.pix_key);
  const [referralBonusDays, setReferralBonusDays] = useState(String(settings.referral_bonus_days));
  const [referredBonusDays, setReferredBonusDays] = useState(
    String(settings.referred_bonus_days ?? 15),
  );

  const [privacyText, setPrivacyText] = useState(legalSettings.privacy_text);
  const [termsText, setTermsText] = useState(legalSettings.terms_text);

  const [formError, setFormError] = useState('');
  const [actionFilter, setActionFilter] = useState<AuditActionFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');

  useEffect(() => {
    setBannerEnabled(settings.banner_enabled);
    setBannerTitle(settings.banner_title || '');
    setBannerMessage(settings.banner_message || '');
    setBannerImageUrl(settings.banner_image_url || '');
    setBannerLinkUrl(settings.banner_link_url || '');
    setBannerAsModal(Boolean(settings.banner_as_modal));
    setBannerImageError('');
    setBannerAudience(settings.banner_audience);
    setBannerTone(settings.banner_tone);
    setMonthlyPrice(String(settings.monthly_price));
    setYearlyPrice(String(settings.yearly_price));
    setPixKeyLabel(settings.pix_key_label || '');
    setPixKey(settings.pix_key);
    setReferralBonusDays(String(settings.referral_bonus_days));
    setReferredBonusDays(String(settings.referred_bonus_days ?? 15));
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

  const bannerLinkValidation = useMemo(
    () => validateBannerLinkUrl(bannerLinkUrl),
    [bannerLinkUrl],
  );
  const bannerImageValidation = useMemo(
    () => validateBannerImageUrl(bannerImageUrl),
    [bannerImageUrl],
  );
  const isUploadedBannerImage = bannerImageUrl.startsWith('data:image/');

  const handleBannerImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBannerImageError('');
    setFormError('');
    setBannerUploadLoading(true);
    try {
      const dataUrl = await compressBannerImageFile(file);
      setBannerImageUrl(dataUrl);
    } catch (err) {
      setBannerImageError(err instanceof Error ? err.message : 'Erro ao processar a imagem.');
    } finally {
      setBannerUploadLoading(false);
    }
  };

  const handleRemoveBannerImage = () => {
    setBannerImageUrl('');
    setBannerImageError('');
    if (bannerFileInputRef.current) {
      bannerFileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (kind: 'banner' | 'pricing') => {
    setFormError('');
    const result = validateAppSettingsInput({
      monthly_price: Number(monthlyPrice.replace(',', '.')),
      yearly_price: Number(yearlyPrice.replace(',', '.')),
      pix_key: pixKey,
      pix_key_label: pixKeyLabel,
      referral_bonus_days: Number.parseInt(referralBonusDays, 10),
      referred_bonus_days:
        referredBonusDays.trim() === ''
          ? NaN
          : Number(referredBonusDays.trim().replace(',', '.')),
      banner_enabled: bannerEnabled,
      banner_title: bannerTitle,
      banner_message: bannerMessage,
      banner_image_url: bannerImageUrl,
      banner_link_url: bannerLinkUrl,
      banner_as_modal: bannerAsModal,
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="admin-banner-image-url"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-gray-500 dark:text-gray-400" />
                  Imagem do banner (opcional)
                </label>
                {bannerImageUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveBannerImage}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remover imagem
                  </button>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  id="admin-banner-image-url"
                  type="text"
                  value={isUploadedBannerImage ? '' : bannerImageUrl}
                  onChange={(e) => {
                    setBannerImageError('');
                    setBannerImageUrl(e.target.value);
                  }}
                  placeholder={
                    isUploadedBannerImage
                      ? 'Imagem enviada do aparelho'
                      : 'https://exemplo.com/banner.jpg'
                  }
                  disabled={isUploadedBannerImage}
                  className="flex-1"
                />
                <input
                  ref={bannerFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleBannerImageFileChange}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={bannerUploadLoading}
                  onClick={() => bannerFileInputRef.current?.click()}
                  className="shrink-0 gap-1.5"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {bannerUploadLoading ? 'Enviando...' : 'Enviar imagem'}
                </Button>
              </div>
              {bannerImageError ? (
                <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  {bannerImageError}
                </p>
              ) : !isUploadedBannerImage && 'error' in bannerImageValidation ? (
                <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  {bannerImageValidation.error}
                </p>
              ) : (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Envie uma imagem do aparelho (compactada automaticamente) ou cole uma URL com http:// ou https://.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="admin-banner-link-url"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5"
              >
                <Link2 className="h-3.5 w-3.5 text-gray-500 dark:text-gray-400" />
                Link ao clicar (opcional)
              </label>
              <Input
                id="admin-banner-link-url"
                type="url"
                value={bannerLinkUrl}
                onChange={(e) => setBannerLinkUrl(e.target.value)}
                placeholder="https://exemplo.com/promocao"
              />
              {'error' in bannerLinkValidation ? (
                <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  {bannerLinkValidation.error}
                </p>
              ) : (
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Se preenchido, clicar no banner abre o endereço em nova aba. Se vazio, não navega.
                </p>
              )}
            </div>

            <label
              htmlFor="admin-banner-as-modal"
              className="flex items-start gap-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/40 px-3.5 py-2.5 cursor-pointer select-none"
            >
              <input
                id="admin-banner-as-modal"
                type="checkbox"
                checked={bannerAsModal}
                onChange={(e) => {
                  setBannerAsModal(e.target.checked);
                  if (!e.target.checked) setPreviewModalOpen(false);
                }}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                  Mostrar como janela (modal)
                </p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Quando ligado, o aviso abre por cima da tela com fundo escurecido em vez de aparecer no topo.
                </p>
              </div>
            </label>

            {(bannerTitle.trim() || bannerMessage.trim() || isSafeBannerImageUrl(bannerImageUrl)) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    Pré-visualização
                  </p>
                  {bannerAsModal && (
                    <button
                      type="button"
                      onClick={() => setPreviewModalOpen(true)}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                    >
                      Testar janela modal
                    </button>
                  )}
                </div>
                <AnnouncementBanner
                  title={bannerTitle}
                  message={bannerMessage}
                  imageUrl={bannerImageUrl}
                  linkUrl={bannerLinkUrl}
                  asModal={bannerAsModal}
                  inlinePreview={bannerAsModal}
                  tone={bannerTone}
                  onDismiss={bannerAsModal ? () => undefined : undefined}
                />
                {bannerAsModal && previewModalOpen && (
                  <AnnouncementBanner
                    title={bannerTitle}
                    message={bannerMessage}
                    imageUrl={bannerImageUrl}
                    linkUrl={bannerLinkUrl}
                    asModal
                    tone={bannerTone}
                    onDismiss={() => setPreviewModalOpen(false)}
                  />
                )}
              </div>
            )}

            <Button
              type="button"
              disabled={saving || bannerUploadLoading}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              <div className="space-y-1">
                <label
                  htmlFor="admin-referred-bonus-days"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Dias de Premium para quem entra por indicação
                </label>
                <Input
                  id="admin-referred-bonus-days"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={referredBonusDays}
                  onChange={(e) => setReferredBonusDays(e.target.value)}
                  className="tabular-nums"
                />
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Vale apenas para novos cadastros. Quem já ganhou Premium antes não muda.
                </p>
              </div>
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
