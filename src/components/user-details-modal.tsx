import React, { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/modal';
import { PremiumActivationOrigin, User } from '@/types';
import {
  AlertCircle,
  Calendar,
  Car,
  Database,
  DollarSign,
  Phone,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  User as UserIcon,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isSafeReceiptImageUrl } from '@/lib/adminPayments';
import {
  MAX_CUSTOM_DAYS_ADJUSTMENT,
  PREMIUM_DAY_PRESETS,
  canManageAdminRole,
  getSubscriptionStatusLabel,
  isUserPremiumActive,
  toDateInputValue,
} from '@/lib/adminUsers';
import { getEffectivePremiumUntil } from '@/lib/utils';
import { CustomSelect } from '@/components/ui/custom-select';
import {
  ACTIVATION_ORIGIN_META,
  SELECTABLE_MANUAL_ORIGINS,
  parseCurrencyInput,
} from '@/lib/premiumActivations';

export interface ManualPremiumGrantMeta {
  origin: PremiumActivationOrigin;
  amount: number | null;
  note: string;
}

interface UserDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  currentAdminId: string;
  isUpdating?: boolean;
  errorMsg?: string;
  onToggleStatus: (userId: string, currentStatus: string) => void;
  onAdjustPremiumDays: (userId: string, deltaDays: number, grantMeta?: ManualPremiumGrantMeta) => void;
  onSetExactPremiumDate: (userId: string, dateInput: string) => void;
  onRemovePremium: (userId: string) => void;
  onToggleAdminRole: (targetUser: User) => void;
  onDeleteUser: (userId: string) => void;
  onApprovePayment?: (userId: string, plan: string) => void;
  onRejectPayment?: (userId: string) => void;
}

export function UserDetailsModal({
  isOpen,
  onClose,
  user,
  currentAdminId,
  isUpdating = false,
  errorMsg = '',
  onToggleStatus,
  onAdjustPremiumDays,
  onSetExactPremiumDate,
  onRemovePremium,
  onToggleAdminRole,
  onDeleteUser,
  onApprovePayment,
  onRejectPayment,
}: UserDetailsModalProps) {
  const [customDays, setCustomDays] = useState('');
  const [exactDate, setExactDate] = useState('');
  const [pendingGrantDays, setPendingGrantDays] = useState<number | null>(null);
  const [grantOrigin, setGrantOrigin] = useState<PremiumActivationOrigin | ''>('');
  const [grantAmount, setGrantAmount] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [grantError, setGrantError] = useState('');

  useEffect(() => {
    if (user) {
      setCustomDays('');
      setExactDate(toDateInputValue(getEffectivePremiumUntil(user)));
      setPendingGrantDays(null);
      setGrantOrigin('');
      setGrantAmount('');
      setGrantNote('');
      setGrantError('');
    }
  }, [user]);

  if (!user) return null;

  const effectivePremiumUntil = getEffectivePremiumUntil(user);
  const isPremium = isUserPremiumActive(user);
  const isBlocked = user.status === 'blocked';
  const isTargetAdmin = user.role === 'admin';
  const roleGuard = canManageAdminRole({ id: currentAdminId }, user);
  const parsedCustomDays = Number.parseInt(customDays, 10);
  const canApplyCustomDays =
    Number.isFinite(parsedCustomDays) &&
    parsedCustomDays !== 0 &&
    Math.abs(parsedCustomDays) <= MAX_CUSTOM_DAYS_ADJUSTMENT;

  const presetLabel = (days: number) => (days === 365 ? '+1 ano' : `+${days}d`);

  const handleRequestDaysChange = (days: number) => {
    if (days > 0) {
      setPendingGrantDays(days);
      setGrantOrigin('');
      setGrantAmount('');
      setGrantNote('');
      setGrantError('');
      return;
    }
    onAdjustPremiumDays(user.id, days);
  };

  const handleConfirmGrant = () => {
    if (!pendingGrantDays || !grantOrigin) {
      setGrantError('Escolha a origem da concessão antes de confirmar.');
      return;
    }
    let parsedAmount: number | null = null;
    if (grantOrigin === 'payment') {
      parsedAmount = parseCurrencyInput(grantAmount);
      if (parsedAmount === null) {
        setGrantError('Informe um valor válido em R$ para origem Pagamento.');
        return;
      }
    }
    setGrantError('');
    onAdjustPremiumDays(user.id, pendingGrantDays, {
      origin: grantOrigin,
      amount: parsedAmount,
      note: grantNote.trim(),
    });
    setPendingGrantDays(null);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Detalhes do Usuário" className="max-w-lg">
      <div className="space-y-5 max-h-[78vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl border bg-red-50 border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800/50 dark:text-red-300 flex items-start gap-2 text-xs font-medium break-words"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap">{errorMsg}</span>
          </div>
        )}
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-700 shrink-0">
            {user.foto_url ? (
              <img src={user.foto_url} alt={user.nome || 'Avatar'} className="h-full w-full object-cover" />
            ) : (
              <UserIcon className="h-8 w-8 text-gray-400" />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white truncate">
              {user.nome || 'Sem nome'}
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{user.email}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <DetailItem icon={Phone} label="Telefone" value={user.telefone || 'Não informado'} />
          <DetailItem
            icon={Calendar}
            label="Criado em"
            value={user.created_at ? new Date(user.created_at).toLocaleDateString('pt-BR') : 'N/A'}
          />
          <DetailItem icon={Shield} label="Permissão" value={isTargetAdmin ? 'Administrador' : 'Usuário'} />
          <DetailItem icon={UserCheck} label="Status" value={isBlocked ? 'Bloqueado' : 'Ativo'} />
          <DetailItem
            icon={Star}
            label="Assinatura"
            value={getSubscriptionStatusLabel(user)}
          />
          <DetailItem
            icon={Calendar}
            label="Vencimento"
            value={
              effectivePremiumUntil
                ? new Date(effectivePremiumUntil).toLocaleDateString('pt-BR')
                : 'Sem vencimento'
            }
          />
          <DetailItem icon={Car} label="Veículos" value={String(user.vehicle_count ?? 0)} />
          <DetailItem icon={Database} label="Lançamentos" value={String(user.lancamentos_count ?? 0)} />
          <div className="col-span-2">
            <DetailItem
              icon={DollarSign}
              label="Total Movimentado"
              value={new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
                user.total_movimentado || 0,
              )}
            />
          </div>
          <div className="col-span-2">
            <DetailItem
              icon={ShieldCheck}
              label="Aceite Legal"
              value={
                user.legal_accepted_version && user.legal_accepted_at
                  ? `Versão ${user.legal_accepted_version} em ${new Date(user.legal_accepted_at).toLocaleString('pt-BR')}`
                  : 'Não registrado'
              }
            />
          </div>
        </div>

        {user.premium_status === 'pending' && (
          <div className="p-4 bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-100 dark:border-amber-800/50 space-y-3">
            <h4 className="text-sm font-bold text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              Pagamento Pendente ({user.premium_plan === 'yearly' ? 'Anual' : 'Mensal'})
            </h4>
            {isSafeReceiptImageUrl(user.payment_receipt_url) ? (
              <div className="rounded-lg overflow-hidden border border-amber-200 dark:border-amber-800 bg-white dark:bg-gray-900 p-2">
                <img
                  src={user.payment_receipt_url}
                  alt="Comprovante de pagamento"
                  className="max-h-56 w-full object-contain rounded"
                />
              </div>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Comprovante indisponível ou aguardando carregamento.
              </p>
            )}
            <div className="flex gap-2">
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={isUpdating}
                onClick={() => onApprovePayment && onApprovePayment(user.id, user.premium_plan || 'monthly')}
              >
                Aprovar
              </Button>
              <Button
                variant="destructive"
                className="flex-1"
                disabled={isUpdating}
                onClick={() => onRejectPayment && onRejectPayment(user.id)}
              >
                Rejeitar
              </Button>
            </div>
          </div>
        )}

        {/* Flexible Subscription Management */}
        <div className="pt-4 border-t border-gray-100 dark:border-gray-800 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
              <Star className="h-3.5 w-3.5 text-amber-500" />
              Ajuste de Assinatura Premium
            </h4>
            {(isPremium || effectivePremiumUntil) && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => onRemovePremium(user.id)}
                className="text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400 disabled:opacity-50"
              >
                Remover Premium
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 gap-2">
            {PREMIUM_DAY_PRESETS.map((days) => (
              <Button
                key={days}
                type="button"
                variant={pendingGrantDays === days ? 'default' : 'outline'}
                size="sm"
                disabled={isUpdating}
                onClick={() => handleRequestDaysChange(days)}
                className="text-xs font-semibold tabular-nums"
              >
                {presetLabel(days)}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label
                htmlFor="custom-premium-days"
                className="text-[11px] font-medium text-gray-500 dark:text-gray-400"
              >
                Dias personalizados (use - para reduzir)
              </label>
              <div className="flex gap-1.5">
                <Input
                  id="custom-premium-days"
                  type="number"
                  min={-MAX_CUSTOM_DAYS_ADJUSTMENT}
                  max={MAX_CUSTOM_DAYS_ADJUSTMENT}
                  step={1}
                  placeholder="Ex.: 10 ou -5"
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value)}
                  className="h-9 text-sm tabular-nums"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isUpdating || !canApplyCustomDays}
                  onClick={() => canApplyCustomDays && handleRequestDaysChange(parsedCustomDays)}
                  className="h-9 px-3 shrink-0 text-xs"
                >
                  Aplicar
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="exact-premium-date"
                className="text-[11px] font-medium text-gray-500 dark:text-gray-400"
              >
                Data exata de vencimento
              </label>
              <div className="flex gap-1.5">
                <Input
                  id="exact-premium-date"
                  type="date"
                  value={exactDate}
                  onChange={(e) => setExactDate(e.target.value)}
                  className="h-9 text-sm"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isUpdating || !exactDate}
                  onClick={() => exactDate && onSetExactPremiumDate(user.id, exactDate)}
                  className="h-9 px-3 shrink-0 text-xs"
                >
                  Salvar
                </Button>
              </div>
            </div>
          </div>

          {pendingGrantDays !== null && (
            <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/70 dark:border-blue-800/60 dark:bg-blue-900/20 space-y-3">
              <p className="text-xs font-bold text-blue-900 dark:text-blue-200">
                Confirmar +{pendingGrantDays} dia(s) Premium — escolha a origem
              </p>

              {grantError && (
                <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                  {grantError}
                </p>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="manual-grant-origin"
                  className="text-[11px] font-semibold text-gray-700 dark:text-gray-300"
                >
                  Origem obrigatória
                </label>
                <CustomSelect
                  value={grantOrigin}
                  onChange={(val) => {
                    setGrantOrigin(val as PremiumActivationOrigin);
                    setGrantError('');
                  }}
                  options={[
                    { value: '', label: 'Selecione a origem...' },
                    ...SELECTABLE_MANUAL_ORIGINS.map((origin) => ({
                      value: origin,
                      label: `${ACTIVATION_ORIGIN_META[origin].label} (${ACTIVATION_ORIGIN_META[origin].description})`,
                    })),
                  ]}
                />
              </div>

              {grantOrigin === 'payment' && (
                <div className="space-y-1">
                  <label
                    htmlFor="manual-grant-amount"
                    className="text-[11px] font-semibold text-gray-700 dark:text-gray-300"
                  >
                    Valor pago (R$)
                  </label>
                  <Input
                    id="manual-grant-amount"
                    inputMode="decimal"
                    placeholder="Ex.: 9,99"
                    value={grantAmount}
                    onChange={(e) => setGrantAmount(e.target.value)}
                    className="h-9 text-sm bg-white dark:bg-gray-900"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="manual-grant-note"
                  className="text-[11px] font-semibold text-gray-700 dark:text-gray-300"
                >
                  Observação (opcional)
                </label>
                <Input
                  id="manual-grant-note"
                  placeholder="Ex.: Conta de teste ou cortesia de suporte"
                  value={grantNote}
                  onChange={(e) => setGrantNote(e.target.value.slice(0, 500))}
                  className="h-9 text-sm bg-white dark:bg-gray-900"
                />
              </div>

              <div className="flex gap-2 pt-0.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isUpdating}
                  onClick={() => setPendingGrantDays(null)}
                  className="flex-1 h-8 text-xs bg-white dark:bg-gray-900"
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isUpdating || !grantOrigin}
                  onClick={handleConfirmGrant}
                  className="flex-1 h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Confirmar +{pendingGrantDays}d
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Admin Role Management */}
        <div className="pt-4 border-t border-gray-100 dark:border-gray-800 space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            Permissão de Administrador
          </h4>
          {roleGuard.allowed ? (
            <Button
              type="button"
              variant="outline"
              disabled={isUpdating}
              onClick={() => onToggleAdminRole(user)}
              className={`w-full justify-center gap-2 ${
                isTargetAdmin
                  ? 'text-amber-700 border-amber-200 hover:bg-amber-50 dark:text-amber-300 dark:border-amber-800/60 dark:hover:bg-amber-900/20'
                  : 'text-blue-700 border-blue-200 hover:bg-blue-50 dark:text-blue-300 dark:border-blue-800/60 dark:hover:bg-blue-900/20'
              }`}
            >
              {isTargetAdmin ? (
                <>
                  <ShieldAlert className="h-4 w-4" />
                  Remover Permissão de Admin
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  Promover a Administrador
                </>
              )}
            </Button>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/70 rounded-lg px-3 py-2">
              {roleGuard.reason}
            </p>
          )}
        </div>

        {/* Account Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-4 border-t border-gray-100 dark:border-gray-800">
          <Button
            type="button"
            variant="outline"
            disabled={isUpdating || !roleGuard.allowed}
            onClick={() => onToggleStatus(user.id, user.status || 'active')}
          >
            {isBlocked ? 'Desbloquear Conta' : 'Bloquear Conta'}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isUpdating || !roleGuard.allowed}
            onClick={() => onDeleteUser(user.id)}
          >
            Excluir Usuário
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DetailItem({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="bg-gray-50 dark:bg-gray-800/80 p-3 rounded-lg">
      <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 mb-0.5">
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="text-[11px] font-medium uppercase tracking-wider truncate">{label}</span>
      </div>
      <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{value}</p>
    </div>
  );
}
