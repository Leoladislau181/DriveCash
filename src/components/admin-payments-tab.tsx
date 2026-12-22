import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Receipt,
  Search,
  TrendingUp,
  Wallet,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PaymentReceipt, User } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import {
  EnrichedPaymentReceipt,
  MAX_REJECTION_REASON_LENGTH,
  PLAN_PRICES,
  PaymentPlanFilter,
  PaymentStatusFilter,
  REJECTION_REASON_PRESETS,
  calculatePaymentMetrics,
  enrichPaymentReceipts,
  filterPaymentReceipts,
  formatCurrencyBRL,
  getPlanLabel,
  isSafeReceiptImageUrl,
} from '@/lib/adminPayments';
import {
  DisplayPremiumActivation,
  calculateActivationRevenueMetrics,
} from '@/lib/premiumActivations';

interface AdminPaymentsTabProps {
  receipts: PaymentReceipt[];
  activations?: DisplayPremiumActivation[];
  users: User[];
  totalUsers: number;
  activePremiumUsers: number;
  processingReceiptId: string | null;
  planPrices?: Record<'monthly' | 'yearly', number>;
  onApprove: (userId: string, plan: 'monthly' | 'yearly', receiptId: string) => Promise<void> | void;
  onRequestReject: (receipt: EnrichedPaymentReceipt) => void;
  onOpenActivations?: () => void;
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, "dd/MM/yyyy 'às' HH:mm");
}

function StatusBadge({ status }: { status: PaymentReceipt['status'] }) {
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
        <Clock className="h-3 w-3" />
        Pendente
      </span>
    );
  }
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Aprovado
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300">
      <XCircle className="h-3 w-3" />
      Rejeitado
    </span>
  );
}

export function AdminPaymentsTab({
  receipts,
  activations,
  users,
  totalUsers,
  activePremiumUsers,
  processingReceiptId,
  planPrices = PLAN_PRICES,
  onApprove,
  onRequestReject,
  onOpenActivations,
}: AdminPaymentsTabProps) {
  const [statusFilter, setStatusFilter] = useState<PaymentStatusFilter>('all');
  const [planFilter, setPlanFilter] = useState<PaymentPlanFilter>('all');
  const [search, setSearch] = useState('');
  const [previewReceipt, setPreviewReceipt] = useState<EnrichedPaymentReceipt | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const enrichedReceipts = useMemo(
    () => enrichPaymentReceipts(receipts, users, planPrices),
    [receipts, users, planPrices],
  );

  const receiptCounts = useMemo(
    () => calculatePaymentMetrics(receipts, totalUsers, activePremiumUsers, new Date(), planPrices),
    [receipts, totalUsers, activePremiumUsers, planPrices],
  );

  const metrics = useMemo(() => {
    if (activations) {
      return calculateActivationRevenueMetrics(
        receipts,
        activations,
        totalUsers,
        activePremiumUsers,
        new Date(),
        planPrices,
      );
    }
    return {
      ...receiptCounts,
      unclassifiedCount: 0,
    };
  }, [receipts, activations, totalUsers, activePremiumUsers, planPrices, receiptCounts]);

  const approvedReceiptsCount = receiptCounts.approvedCount;

  const filteredReceipts = useMemo(
    () => filterPaymentReceipts(enrichedReceipts, { status: statusFilter, plan: planFilter, search }),
    [enrichedReceipts, statusFilter, planFilter, search],
  );

  const statusTabs: { value: PaymentStatusFilter; label: string; count: number }[] = [
    { value: 'all', label: 'Todos', count: receipts.length },
    { value: 'pending', label: 'Pendentes', count: receiptCounts.pendingCount },
    { value: 'approved', label: 'Aprovados', count: approvedReceiptsCount },
    { value: 'rejected', label: 'Rejeitados', count: receiptCounts.rejectedCount },
  ];

  const handleOpenPreview = (receipt: EnrichedPaymentReceipt) => {
    setZoomed(false);
    setPreviewReceipt(receipt);
  };

  const handleApproveFromModal = async (receipt: EnrichedPaymentReceipt) => {
    await onApprove(receipt.user_id, receipt.plan, receipt.id);
    setPreviewReceipt(null);
  };

  const handleRejectFromModal = (receipt: EnrichedPaymentReceipt) => {
    setPreviewReceipt(null);
    onRequestReject(receipt);
  };

  return (
    <div className="space-y-6">
      {/* Financial KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 rounded-xl shrink-0">
                <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Pendentes
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {receiptCounts.pendingCount}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 truncate">
                  {formatCurrencyBRL(receiptCounts.pendingAmount)} em análise
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl shrink-0">
                <Wallet className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Receita no Mês
                </p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                  {formatCurrencyBRL(metrics.approvedMonthAmount)}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {receiptCounts.approvedMonthCount}{' '}
                  {receiptCounts.approvedMonthCount === 1 ? 'aprovado este mês' : 'aprovados este mês'}
                  {receiptCounts.approvedMonthCount > metrics.approvedMonthCount
                    ? ` (${metrics.approvedMonthCount} pago${metrics.approvedMonthCount === 1 ? '' : 's'})`
                    : ''}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-blue-50 dark:bg-blue-900/20 rounded-xl shrink-0">
                <Receipt className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Total Aprovado
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {formatCurrencyBRL(metrics.approvedTotalAmount)}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {receiptCounts.approvedMonthlyCount} mensal • {receiptCounts.approvedYearlyCount} anual
                </p>
                {receiptCounts.approvedCount > metrics.approvedCount && (
                  <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5 truncate">
                    {metrics.approvedCount} na receita ({receiptCounts.approvedCount - metrics.approvedCount} teste/bônus)
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl shrink-0">
                <TrendingUp className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Taxa de Conversão
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {metrics.conversionRate.toFixed(1).replace('.', ',')}%
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {activePremiumUsers} de {totalUsers} usuários ativos Premium
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {metrics.unclassifiedCount > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-900/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <span>
            Existem <strong>{metrics.unclassifiedCount}</strong> comprovante(s) aprovado(s) antigo(s) sem origem definida. Eles não entram na receita até serem classificados como <strong>Pagamento</strong>.
          </span>
          {onOpenActivations && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenActivations}
              className="h-8 text-xs shrink-0 bg-white/70 dark:bg-gray-900/50 border-amber-300 dark:border-amber-700"
            >
              Classificar agora
            </Button>
          )}
        </div>
      )}

      {/* Queue & History Table */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="text-lg font-bold">Fila e Histórico de Pagamentos</CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {statusTabs.map((tab) => {
                const isActive = statusFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                      isActive
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative sm:col-span-2">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, e-mail, ID do comprovante ou motivo..."
                className="pl-9"
              />
            </div>
            <CustomSelect
              value={planFilter}
              onChange={(val) => setPlanFilter(val as PaymentPlanFilter)}
              options={[
                { value: 'all', label: 'Todos os planos' },
                { value: 'monthly', label: `Mensal (${formatCurrencyBRL(planPrices.monthly)})` },
                { value: 'yearly', label: `Anual (${formatCurrencyBRL(planPrices.yearly)})` },
              ]}
            />
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredReceipts.length === 0 ? (
            <div className="text-center py-12 px-4 text-gray-500 dark:text-gray-400">
              <Receipt className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm font-medium">Nenhum comprovante encontrado para os filtros atuais.</p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-gray-800 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 bg-gray-50/70 dark:bg-gray-950/40">
                      <th className="py-3 px-4">Usuário</th>
                      <th className="py-3 px-4">Plano / Valor</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Enviado / Revisado</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                    {filteredReceipts.map((receipt) => {
                      const isProcessing = processingReceiptId === receipt.id;
                      return (
                        <tr
                          key={receipt.id}
                          className={`hover:bg-gray-50/80 dark:hover:bg-gray-800/40 transition-colors ${
                            receipt.status === 'pending'
                              ? 'bg-amber-50/25 dark:bg-amber-900/5'
                              : ''
                          }`}
                        >
                          <td className="py-3.5 px-4">
                            <p className="font-semibold text-gray-900 dark:text-white truncate max-w-[220px]">
                              {receipt.user_name || 'Sem nome'}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[220px]">
                              {receipt.user_email || receipt.user_id}
                            </p>
                            <p className="text-[11px] text-gray-400 font-mono mt-0.5">
                              #{receipt.id.slice(0, 10)}
                            </p>
                          </td>
                          <td className="py-3.5 px-4">
                            <p className="font-medium text-gray-900 dark:text-gray-100">
                              {getPlanLabel(receipt.plan)}
                            </p>
                            <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                              {formatCurrencyBRL(receipt.amount)}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 max-w-[260px]">
                            <StatusBadge status={receipt.status} />
                            {receipt.status === 'rejected' && receipt.rejection_reason && (
                              <p
                                className="text-xs text-red-600 dark:text-red-400 mt-1 line-clamp-2"
                                title={receipt.rejection_reason}
                              >
                                Motivo: {receipt.rejection_reason}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-gray-600 dark:text-gray-300 space-y-0.5 whitespace-nowrap">
                            <p>{formatDateTime(receipt.created_at)}</p>
                            {receipt.reviewed_at && (
                              <p className="text-gray-400">
                                Rev.: {formatDateTime(receipt.reviewed_at)}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenPreview(receipt)}
                                className="h-8 px-2.5 text-xs"
                              >
                                <Eye className="h-3.5 w-3.5 mr-1" />
                                Ver
                              </Button>
                              {receipt.status === 'pending' && (
                                <>
                                  <Button
                                    size="sm"
                                    disabled={isProcessing}
                                    onClick={() => onApprove(receipt.user_id, receipt.plan, receipt.id)}
                                    className="h-8 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                    {isProcessing ? 'Salvando...' : 'Aprovar'}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={isProcessing}
                                    onClick={() => onRequestReject(receipt)}
                                    className="h-8 px-2.5 text-xs text-red-600 border-red-200 hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-900/20"
                                  >
                                    <XCircle className="h-3.5 w-3.5 mr-1" />
                                    Rejeitar
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-800">
                {filteredReceipts.map((receipt) => {
                  const isProcessing = processingReceiptId === receipt.id;
                  return (
                    <div
                      key={receipt.id}
                      className={`p-4 space-y-3 ${
                        receipt.status === 'pending'
                          ? 'bg-amber-50/25 dark:bg-amber-900/5'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 dark:text-white truncate">
                            {receipt.user_name || 'Sem nome'}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                            {receipt.user_email || receipt.user_id}
                          </p>
                        </div>
                        <StatusBadge status={receipt.status} />
                      </div>

                      <div className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-300">
                        <span>
                          Plano <strong>{getPlanLabel(receipt.plan)}</strong> •{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {formatCurrencyBRL(receipt.amount)}
                          </strong>
                        </span>
                        <span className="font-mono text-gray-400">#{receipt.id.slice(0, 8)}</span>
                      </div>

                      <div className="text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
                        <p>Enviado em {formatDateTime(receipt.created_at)}</p>
                        {receipt.reviewed_at && (
                          <p>Revisado em {formatDateTime(receipt.reviewed_at)}</p>
                        )}
                      </div>

                      {receipt.status === 'rejected' && receipt.rejection_reason && (
                        <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 rounded-lg px-3 py-2">
                          <strong>Motivo:</strong> {receipt.rejection_reason}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenPreview(receipt)}
                          className="flex-1 min-w-[100px] h-9 text-xs"
                        >
                          <Eye className="h-3.5 w-3.5 mr-1.5" />
                          Comprovante
                        </Button>
                        {receipt.status === 'pending' && (
                          <>
                            <Button
                              size="sm"
                              disabled={isProcessing}
                              onClick={() => onApprove(receipt.user_id, receipt.plan, receipt.id)}
                              className="flex-1 min-w-[90px] h-9 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                            >
                              {isProcessing ? 'Salvando...' : 'Aprovar'}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={isProcessing}
                              onClick={() => onRequestReject(receipt)}
                              className="flex-1 min-w-[90px] h-9 text-xs text-red-600 border-red-200 hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-900/20"
                            >
                              Rejeitar
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Receipt Preview Modal */}
      <Modal
        isOpen={!!previewReceipt}
        onClose={() => setPreviewReceipt(null)}
        title="Comprovante de Pagamento"
        className="max-w-2xl"
      >
        {previewReceipt && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="min-w-0">
                <p className="font-bold text-gray-900 dark:text-white">
                  {previewReceipt.user_name || 'Sem nome'}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {previewReceipt.user_email || previewReceipt.user_id}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Plano <strong>{getPlanLabel(previewReceipt.plan)}</strong> ({formatCurrencyBRL(previewReceipt.amount)}) • Enviado em{' '}
                  {formatDateTime(previewReceipt.created_at)}
                </p>
                {previewReceipt.reviewed_at && (
                  <p className="text-xs text-gray-400 mt-0.5">
                    Revisado em {formatDateTime(previewReceipt.reviewed_at)}
                    {previewReceipt.reviewed_by ? ` por ${previewReceipt.reviewed_by}` : ''}
                  </p>
                )}
              </div>
              <StatusBadge status={previewReceipt.status} />
            </div>

            {previewReceipt.status === 'rejected' && previewReceipt.rejection_reason && (
              <div className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/40 p-3 text-sm text-red-700 dark:text-red-300">
                <p className="text-xs font-bold uppercase tracking-wider mb-0.5">Motivo da rejeição</p>
                <p>{previewReceipt.rejection_reason}</p>
              </div>
            )}

            {isSafeReceiptImageUrl(previewReceipt.receipt_data) ? (
              <div className="space-y-2">
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setZoomed((prev) => !prev)}
                    className="h-8 text-xs text-gray-600 dark:text-gray-300"
                  >
                    {zoomed ? (
                      <>
                        <ZoomOut className="h-3.5 w-3.5 mr-1" />
                        Ajustar à tela
                      </>
                    ) : (
                      <>
                        <ZoomIn className="h-3.5 w-3.5 mr-1" />
                        Ampliar imagem
                      </>
                    )}
                  </Button>
                </div>
                <div className="overflow-auto max-h-[58vh] rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 p-2 flex items-center justify-center">
                  <img
                    src={previewReceipt.receipt_data}
                    alt={`Comprovante de ${previewReceipt.user_name || previewReceipt.user_id}`}
                    className={
                      zoomed
                        ? 'max-w-none w-auto rounded-lg'
                        : 'max-h-[54vh] w-auto object-contain rounded-lg'
                    }
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-900/20 p-6 text-center text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-7 w-7 mx-auto mb-2" />
                <p className="text-sm font-medium">
                  Não foi possível exibir este comprovante com segurança.
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => setPreviewReceipt(null)}
                className="w-full sm:w-auto"
              >
                Fechar
              </Button>
              {previewReceipt.status === 'pending' && (
                <>
                  <Button
                    variant="outline"
                    disabled={processingReceiptId === previewReceipt.id}
                    onClick={() => handleRejectFromModal(previewReceipt)}
                    className="w-full sm:w-auto text-red-600 border-red-200 hover:bg-red-50 dark:border-red-900/40 dark:hover:bg-red-900/20"
                  >
                    <XCircle className="h-4 w-4 mr-1.5" />
                    Rejeitar
                  </Button>
                  <Button
                    disabled={processingReceiptId === previewReceipt.id}
                    onClick={() => handleApproveFromModal(previewReceipt)}
                    className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <CheckCircle2 className="h-4 w-4 mr-1.5" />
                    {processingReceiptId === previewReceipt.id ? 'Aprovando...' : 'Aprovar Pagamento'}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export interface RejectPaymentTarget {
  userId: string;
  receiptId?: string;
  userName?: string;
  userEmail?: string;
  plan?: 'monthly' | 'yearly';
}

interface RejectPaymentModalProps {
  target: RejectPaymentTarget | null;
  submitting: boolean;
  planPrices?: Record<'monthly' | 'yearly', number>;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

export function RejectPaymentModal({
  target,
  submitting,
  planPrices = PLAN_PRICES,
  onClose,
  onConfirm,
}: RejectPaymentModalProps) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (target) {
      setReason('');
    }
  }, [target]);

  return (
    <Modal
      isOpen={!!target}
      onClose={onClose}
      title="Rejeitar Pagamento"
      className="max-w-md"
    >
      {target && (
        <div className="space-y-4">
          <div className="rounded-xl bg-gray-50 dark:bg-gray-800/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-0.5">
            <p className="font-semibold text-gray-900 dark:text-white text-sm">
              {target.userName || 'Sem nome'}
            </p>
            {target.userEmail && <p>{target.userEmail}</p>}
            {target.plan && (
              <p className="pt-0.5">
                Plano {getPlanLabel(target.plan)} •{' '}
                {formatCurrencyBRL(target.plan === 'yearly' ? planPrices.yearly : planPrices.monthly)}
              </p>
            )}
          </div>

          <p className="text-sm text-gray-600 dark:text-gray-400">
            O status do usuário voltará ao plano anterior. Você pode informar o motivo da rejeição para manter no histórico.
          </p>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
              Sugestões rápidas
            </p>
            <div className="flex flex-wrap gap-1.5">
              {REJECTION_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="rejection-reason-input"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Motivo da rejeição (opcional)
              </label>
              <span className="text-[11px] text-gray-400 tabular-nums">
                {reason.length}/{MAX_REJECTION_REASON_LENGTH}
              </span>
            </div>
            <textarea
              id="rejection-reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, MAX_REJECTION_REASON_LENGTH))}
              rows={3}
              placeholder="Ex.: Comprovante ilegível ou valor diferente do plano escolhido."
              className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
            />
          </div>

          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={onClose}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={submitting}
              onClick={() => onConfirm(reason)}
              className="w-full sm:w-auto"
            >
              {submitting ? 'Rejeitando...' : 'Confirmar Rejeição'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
