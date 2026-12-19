import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Gift,
  History,
  Search,
  Wallet,
} from 'lucide-react';
import { PremiumActivationDisplayOrigin, PremiumActivationOrigin } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { Modal } from '@/components/ui/modal';
import { formatCurrencyBRL, getPlanLabel } from '@/lib/adminPayments';
import {
  ACTIVATION_ORIGIN_META,
  ALL_ACTIVATION_ORIGINS,
  ActivationOriginFilter,
  DisplayPremiumActivation,
  countActivationsByOrigin,
  filterPremiumActivations,
  parseCurrencyInput,
} from '@/lib/premiumActivations';

export interface ActivationOriginUpdateInput {
  origin: PremiumActivationOrigin;
  amount: number | null;
  note: string;
}

interface AdminActivationsTabProps {
  activations: DisplayPremiumActivation[];
  isUpdating: boolean;
  onUpdateOrigin: (
    item: DisplayPremiumActivation,
    updates: ActivationOriginUpdateInput,
  ) => Promise<void> | void;
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, "dd/MM/yyyy 'às' HH:mm");
}

function OriginBadge({ origin }: { origin: PremiumActivationDisplayOrigin }) {
  const meta = ACTIVATION_ORIGIN_META[origin];
  const toneClasses: Record<typeof meta.tone, string> = {
    emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
    slate: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${toneClasses[meta.tone]}`}
    >
      {meta.label}
    </span>
  );
}

export function AdminActivationsTab({
  activations,
  isUpdating,
  onUpdateOrigin,
}: AdminActivationsTabProps) {
  const [originFilter, setOriginFilter] = useState<ActivationOriginFilter>('all');
  const [search, setSearch] = useState('');
  const [editingItem, setEditingItem] = useState<DisplayPremiumActivation | null>(null);
  const [editOrigin, setEditOrigin] = useState<PremiumActivationOrigin>('test');
  const [editAmount, setEditAmount] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState('');

  const counts = useMemo(() => countActivationsByOrigin(activations), [activations]);

  const confirmedRevenue = useMemo(
    () =>
      activations.reduce(
        (sum, item) =>
          item.displayOrigin === 'payment' && item.amount !== null ? sum + item.amount : sum,
        0,
      ),
    [activations],
  );

  const filtered = useMemo(
    () => filterPremiumActivations(activations, { origin: originFilter, search }),
    [activations, originFilter, search],
  );

  useEffect(() => {
    if (editingItem) {
      setEditOrigin(
        editingItem.displayOrigin === 'unclassified' ? 'test' : editingItem.displayOrigin,
      );
      const initialAmount = editingItem.amount ?? editingItem.suggestedAmount;
      setEditAmount(initialAmount !== null ? initialAmount.toFixed(2).replace('.', ',') : '');
      setEditNote(editingItem.isLegacy ? '' : editingItem.note || '');
      setEditError('');
    }
  }, [editingItem]);

  const filterTabs: { value: ActivationOriginFilter; label: string; count: number }[] = [
    { value: 'all', label: 'Todas', count: counts.all },
    { value: 'payment', label: 'Pagamento', count: counts.payment },
    { value: 'referral', label: 'Indicação', count: counts.referral },
    { value: 'manual_bonus', label: 'Bônus manual', count: counts.manual_bonus },
    { value: 'test', label: 'Teste', count: counts.test },
    ...(counts.unclassified > 0
      ? [{ value: 'unclassified' as const, label: 'Sem origem definida', count: counts.unclassified }]
      : []),
  ];

  const handleSaveEdit = async () => {
    if (!editingItem) return;
    setEditError('');
    let parsedAmount: number | null = null;
    if (editOrigin === 'payment') {
      parsedAmount = parseCurrencyInput(editAmount);
      if (parsedAmount === null) {
        setEditError('Informe um valor válido em R$ para ativações de origem Pagamento.');
        return;
      }
    }
    await onUpdateOrigin(editingItem, {
      origin: editOrigin,
      amount: parsedAmount,
      note: editNote.trim(),
    });
    setEditingItem(null);
  };

  return (
    <div className="space-y-6">
      {/* Compact KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-blue-50 dark:bg-blue-900/20 rounded-xl shrink-0">
                <History className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Total de Ativações
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {counts.all}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {counts.payment} pagto • {counts.referral} indic. • {counts.manual_bonus + counts.test} bônus/teste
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
                  Receita Confirmada
                </p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                  {formatCurrencyBRL(confirmedRevenue)}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  Somente origem Pagamento
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 rounded-xl shrink-0">
                <Gift className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Sem Origem Definida
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {counts.unclassified}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {counts.unclassified > 0
                    ? 'Aguardando classificação manual'
                    : 'Todos os registros classificados'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Activations History Card */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg font-bold">Histórico de Ativações Premium</CardTitle>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Apenas ativações com origem Pagamento entram nos totais e gráficos de receita. Editar a origem não altera o vencimento do usuário.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {filterTabs.map((tab) => {
              const isActive = originFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setOriginFilter(tab.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : tab.value === 'unclassified' && tab.count > 0
                        ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-900/20 dark:text-amber-300'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                      isActive ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por usuário, e-mail, responsável ou observação..."
              className="pl-9"
            />
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="text-center py-12 px-4 text-gray-500 dark:text-gray-400">
              <History className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm font-medium">Nenhuma ativação encontrada para os filtros atuais.</p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-gray-800 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 bg-gray-50/70 dark:bg-gray-950/40">
                      <th className="py-3 px-4">Usuário</th>
                      <th className="py-3 px-4">Origem</th>
                      <th className="py-3 px-4 text-right">Dias</th>
                      <th className="py-3 px-4 text-right">Valor</th>
                      <th className="py-3 px-4">Data</th>
                      <th className="py-3 px-4">Concedido por</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                    {filtered.map((item) => (
                      <tr
                        key={item.id}
                        className={`hover:bg-gray-50/80 dark:hover:bg-gray-800/40 transition-colors ${
                          item.displayOrigin === 'unclassified'
                            ? 'bg-amber-50/20 dark:bg-amber-900/5'
                            : ''
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-gray-900 dark:text-white truncate max-w-[200px]">
                            {item.user_name || item.user_label || 'Sem nome'}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[200px]">
                            {item.user_email || item.user_id}
                          </p>
                          {item.note && (
                            <p className="text-[11px] text-gray-400 mt-0.5 truncate max-w-[240px]" title={item.note}>
                              {item.note}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <OriginBadge origin={item.displayOrigin} />
                          {item.plan && item.plan !== 'custom' && (
                            <p className="text-[11px] text-gray-400 mt-1">
                              Plano {getPlanLabel(item.plan)}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold text-gray-900 dark:text-gray-100 tabular-nums whitespace-nowrap">
                          +{item.days_granted}d
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                          {item.displayOrigin === 'payment' && item.amount !== null ? (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              {formatCurrencyBRL(item.amount)}
                            </span>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap tabular-nums">
                          {formatDateTime(item.displayDate)}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-gray-500 dark:text-gray-400 truncate max-w-[170px]">
                          {item.granted_by_email || item.granted_by || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isUpdating}
                            onClick={() => setEditingItem(item)}
                            className="h-8 px-2.5 text-xs gap-1"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            {item.isLegacy ? 'Classificar' : 'Editar origem'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-800">
                {filtered.map((item) => (
                  <div
                    key={item.id}
                    className={`p-4 space-y-2.5 ${
                      item.displayOrigin === 'unclassified'
                        ? 'bg-amber-50/20 dark:bg-amber-900/5'
                        : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-900 dark:text-white truncate">
                          {item.user_name || item.user_label || 'Sem nome'}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                          {item.user_email || item.user_id}
                        </p>
                      </div>
                      <OriginBadge origin={item.displayOrigin} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                      <span>
                        <strong>+{item.days_granted} dias</strong>
                        {item.displayOrigin === 'payment' && item.amount !== null && (
                          <>
                            {' '}•{' '}
                            <strong className="text-emerald-600 dark:text-emerald-400">
                              {formatCurrencyBRL(item.amount)}
                            </strong>
                          </>
                        )}
                      </span>
                      <span>{formatDateTime(item.displayDate)}</span>
                    </div>

                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                      Concedido por: {item.granted_by_email || item.granted_by || '—'}
                    </p>

                    {item.note && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/60 rounded-lg px-2.5 py-1.5 break-words">
                        {item.note}
                      </p>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isUpdating}
                      onClick={() => setEditingItem(item)}
                      className="w-full h-9 text-xs gap-1.5"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {item.isLegacy ? 'Classificar origem' : 'Editar origem'}
                    </Button>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Edit / Classify Origin Modal */}
      <Modal
        isOpen={Boolean(editingItem)}
        onClose={() => !isUpdating && setEditingItem(null)}
        title={editingItem?.isLegacy ? 'Classificar Origem da Ativação' : 'Editar Origem da Ativação'}
        className="max-w-md"
      >
        {editingItem && (
          <div className="space-y-4">
            <div className="rounded-xl bg-gray-50 dark:bg-gray-800/60 p-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
              <p className="font-semibold text-gray-900 dark:text-white text-sm">
                {editingItem.user_name || editingItem.user_label || 'Sem nome'}
              </p>
              <p>{editingItem.user_email || editingItem.user_id}</p>
              <p className="tabular-nums">
                +{editingItem.days_granted} dias • {formatDateTime(editingItem.displayDate)}
              </p>
            </div>

            <div className="rounded-xl border border-blue-100 bg-blue-50/70 dark:border-blue-900/40 dark:bg-blue-900/20 p-3 text-xs text-blue-800 dark:text-blue-200 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Alterar a origem atualiza somente os relatórios e a receita do Admin. O vencimento Premium do usuário não será alterado.
              </span>
            </div>

            {editError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 dark:border-red-900/40 dark:bg-red-900/20 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="activation-edit-origin"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Origem da ativação
              </label>
              <CustomSelect
                value={editOrigin}
                onChange={(val) => setEditOrigin(val as PremiumActivationOrigin)}
                options={ALL_ACTIVATION_ORIGINS.map((origin) => ({
                  value: origin,
                  label: `${ACTIVATION_ORIGIN_META[origin].label} — ${ACTIVATION_ORIGIN_META[origin].description}`,
                }))}
              />
            </div>

            {editOrigin === 'payment' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="activation-edit-amount"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Valor do pagamento (R$)
                </label>
                <Input
                  id="activation-edit-amount"
                  inputMode="decimal"
                  placeholder="Ex.: 9,99"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="activation-edit-note"
                className="text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Observação (opcional)
              </label>
              <textarea
                id="activation-edit-note"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value.slice(0, 500))}
                rows={3}
                placeholder="Ex.: Reclassificado — pagamento antigo era conta de teste."
                className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={isUpdating}
                onClick={() => setEditingItem(null)}
                className="w-full sm:w-auto"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={isUpdating}
                onClick={handleSaveEdit}
                className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white"
              >
                {isUpdating ? 'Salvando...' : 'Salvar classificação'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
