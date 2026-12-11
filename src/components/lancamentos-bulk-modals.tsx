import React from 'react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/custom-select';
import { cn, formatCurrency } from '@/lib/utils';
import { Vehicle } from '@/types';
import {
  MAX_OBSERVACAO_LENGTH,
  MergeBuildResult,
  MergeEligibility,
  ObservacaoBulkMode,
} from '@/lib/lancamentosBulk';
import {
  Car,
  CheckSquare,
  GitMerge,
  Layers,
  MessageSquarePlus,
  Square,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';

interface LancamentosBulkBarProps {
  selectedRowCount: number;
  totalFilteredRowCount: number;
  allSelected: boolean;
  selectedTotalValue: number;
  mergeEligibility: MergeEligibility;
  onToggleSelectAll: () => void;
  onExitSelection: () => void;
  onOpenDelete: () => void;
  onOpenVehicle: () => void;
  onOpenObservacao: () => void;
  onOpenMerge: () => void;
}

export function LancamentosBulkBar({
  selectedRowCount,
  totalFilteredRowCount,
  allSelected,
  selectedTotalValue,
  mergeEligibility,
  onToggleSelectAll,
  onExitSelection,
  onOpenDelete,
  onOpenVehicle,
  onOpenObservacao,
  onOpenMerge,
}: LancamentosBulkBarProps) {
  const hasSelection = selectedRowCount > 0;
  const showMergeHint = selectedRowCount >= 2 && !mergeEligibility.canMerge && mergeEligibility.reason;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 px-3 sm:px-6 pb-4 sm:pb-5 pt-2 bg-gradient-to-t from-[#F9FAFB] via-[#F9FAFB]/95 to-transparent dark:from-gray-950 dark:via-gray-950/95">
      <div className="mx-auto max-w-3xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xl rounded-2xl p-3 sm:p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onToggleSelectAll}
              disabled={totalFilteredRowCount === 0}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:text-[#F59E0B] dark:hover:text-[#FBBF24] disabled:opacity-40 transition-colors cursor-pointer"
            >
              {allSelected && totalFilteredRowCount > 0 ? (
                <CheckSquare className="h-4 w-4 text-[#F59E0B]" />
              ) : (
                <Square className="h-4 w-4 text-gray-400" />
              )}
              <span>{allSelected && totalFilteredRowCount > 0 ? 'Desmarcar' : 'Todos'}</span>
            </button>
            <span className="text-gray-300 dark:text-gray-700">•</span>
            <span className="text-xs sm:text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
              {selectedRowCount} {selectedRowCount === 1 ? 'selecionado' : 'selecionados'}
            </span>
            {hasSelection && (
              <span className="hidden xs:inline sm:inline text-xs font-semibold text-gray-500 dark:text-gray-400 tabular-nums">
                ({formatCurrency(selectedTotalValue)})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onExitSelection}
            aria-label="Sair do modo de seleção"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
            <span className="hidden sm:inline">Cancelar</span>
          </button>
        </div>

        {showMergeHint && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200/70 dark:border-amber-800/40 rounded-lg px-2.5 py-1.5">
            {mergeEligibility.reason}
          </p>
        )}

        <div className="grid grid-cols-4 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasSelection}
            onClick={onOpenVehicle}
            className="h-10 sm:h-11 px-2 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 rounded-xl text-[10px] sm:text-xs font-semibold"
          >
            <Car className="h-4 w-4 shrink-0" />
            <span>Veículo</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!hasSelection}
            onClick={onOpenObservacao}
            className="h-10 sm:h-11 px-2 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 rounded-xl text-[10px] sm:text-xs font-semibold"
          >
            <MessageSquarePlus className="h-4 w-4 shrink-0" />
            <span>Obs.</span>
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={!mergeEligibility.canMerge}
            onClick={onOpenMerge}
            title={mergeEligibility.reason || 'Mesclar lançamentos selecionados'}
            className={cn(
              'h-10 sm:h-11 px-2 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 rounded-xl text-[10px] sm:text-xs font-semibold',
              mergeEligibility.canMerge
                ? 'bg-[#F59E0B] hover:bg-[#D97706] text-white'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500',
            )}
          >
            <GitMerge className="h-4 w-4 shrink-0" />
            <span>Mesclar</span>
          </Button>

          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={!hasSelection}
            onClick={onOpenDelete}
            className="h-10 sm:h-11 px-2 flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 rounded-xl text-[10px] sm:text-xs font-semibold"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            <span>Excluir</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

interface LancamentosBulkModalsProps {
  bulkLoading: boolean;
  selectedRowCount: number;
  selectedRawCount: number;
  hasLinkedGroups: boolean;
  vehicles: Vehicle[];

  // Delete modal
  isDeleteOpen: boolean;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;

  // Vehicle modal
  isVehicleOpen: boolean;
  bulkVehicleId: string;
  onChangeBulkVehicleId: (val: string) => void;
  onCloseVehicle: () => void;
  onConfirmVehicle: () => void;

  // Observacao modal
  isObservacaoOpen: boolean;
  bulkObservacao: string;
  bulkObservacaoMode: ObservacaoBulkMode;
  onChangeBulkObservacao: (val: string) => void;
  onChangeBulkObservacaoMode: (mode: ObservacaoBulkMode) => void;
  onCloseObservacao: () => void;
  onConfirmObservacao: () => void;

  // Merge modal
  isMergeOpen: boolean;
  mergeTipo: 'receita' | 'despesa' | null;
  mergeDate: string;
  mergeVehicleId: string;
  mergeObservacao: string;
  mergePreview: MergeBuildResult | null;
  onChangeMergeDate: (val: string) => void;
  onChangeMergeVehicleId: (val: string) => void;
  onChangeMergeObservacao: (val: string) => void;
  onCloseMerge: () => void;
  onConfirmMerge: () => void;
}

export function LancamentosBulkModals({
  bulkLoading,
  selectedRowCount,
  selectedRawCount,
  hasLinkedGroups,
  vehicles,
  isDeleteOpen,
  onCloseDelete,
  onConfirmDelete,
  isVehicleOpen,
  bulkVehicleId,
  onChangeBulkVehicleId,
  onCloseVehicle,
  onConfirmVehicle,
  isObservacaoOpen,
  bulkObservacao,
  bulkObservacaoMode,
  onChangeBulkObservacao,
  onChangeBulkObservacaoMode,
  onCloseObservacao,
  onConfirmObservacao,
  isMergeOpen,
  mergeTipo,
  mergeDate,
  mergeVehicleId,
  mergeObservacao,
  mergePreview,
  onChangeMergeDate,
  onChangeMergeVehicleId,
  onChangeMergeObservacao,
  onCloseMerge,
  onConfirmMerge,
}: LancamentosBulkModalsProps) {
  const vehicleOptions = [
    { value: '', label: 'Sem veículo (remover vínculo)' },
    ...vehicles.map((v) => ({
      value: v.id,
      label: v.plate ? `${v.name} (${v.plate})` : v.name,
    })),
  ];

  return (
    <>
      {/* Bulk Delete Modal */}
      <Modal
        isOpen={isDeleteOpen}
        onClose={() => !bulkLoading && onCloseDelete()}
        title="Excluir Lançamentos"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Tem certeza que deseja excluir{' '}
            <strong className="text-gray-900 dark:text-gray-100">
              {selectedRowCount} {selectedRowCount === 1 ? 'lançamento' : 'lançamentos'}
            </strong>
            {selectedRawCount > selectedRowCount ? ` (${selectedRawCount} itens no total)` : ''}? Esta ação não poderá ser desfeita.
          </p>
          {hasLinkedGroups && (
            <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200/70 dark:border-amber-800/40 rounded-xl p-3">
              Turnos vinculados diretamente aos lançamentos múltiplos selecionados também serão removidos.
            </p>
          )}
          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={bulkLoading}
              onClick={onCloseDelete}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={bulkLoading}
              onClick={onConfirmDelete}
              className="w-full sm:w-auto"
            >
              {bulkLoading ? 'Excluindo...' : 'Confirmar Exclusão'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Bulk Assign Vehicle Modal */}
      <Modal
        isOpen={isVehicleOpen}
        onClose={() => !bulkLoading && onCloseVehicle()}
        title="Atribuir a um Veículo"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Escolha o veículo que será vinculado aos{' '}
            <strong className="text-gray-900 dark:text-gray-100">
              {selectedRowCount} {selectedRowCount === 1 ? 'lançamento selecionado' : 'lançamentos selecionados'}
            </strong>
            .
          </p>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
              Veículo
            </label>
            <CustomSelect
              value={bulkVehicleId}
              onChange={onChangeBulkVehicleId}
              className="h-11 rounded-xl border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
              options={vehicleOptions}
            />
          </div>
          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={bulkLoading}
              onClick={onCloseVehicle}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={bulkLoading}
              onClick={onConfirmVehicle}
              className="w-full sm:w-auto bg-[#F59E0B] hover:bg-[#D97706] text-white"
            >
              {bulkLoading ? 'Salvando...' : 'Aplicar Veículo'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Bulk Observation Modal */}
      <Modal
        isOpen={isObservacaoOpen}
        onClose={() => !bulkLoading && onCloseObservacao()}
        title="Adicionar Observação"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Atualize a observação de{' '}
            <strong className="text-gray-900 dark:text-gray-100">
              {selectedRowCount} {selectedRowCount === 1 ? 'lançamento' : 'lançamentos'}
            </strong>
            .
          </p>

          <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl">
            <button
              type="button"
              onClick={() => onChangeBulkObservacaoMode('append')}
              className={cn(
                'py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                bulkObservacaoMode === 'append'
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400',
              )}
            >
              Acrescentar
            </button>
            <button
              type="button"
              onClick={() => onChangeBulkObservacaoMode('replace')}
              className={cn(
                'py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                bulkObservacaoMode === 'replace'
                  ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'text-gray-500 dark:text-gray-400',
              )}
            >
              Substituir
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                Observação
              </label>
              <span className="text-[11px] text-gray-400 tabular-nums">
                {bulkObservacao.length}/{MAX_OBSERVACAO_LENGTH}
              </span>
            </div>
            <textarea
              value={bulkObservacao}
              onChange={(e) => onChangeBulkObservacao(e.target.value.slice(0, MAX_OBSERVACAO_LENGTH))}
              rows={3}
              placeholder={
                bulkObservacaoMode === 'append'
                  ? 'Texto a acrescentar após a observação atual...'
                  : 'Nova observação (deixe vazio para limpar)...'
              }
              className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 px-3 py-2.5 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#F59E0B] resize-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={bulkLoading}
              onClick={onCloseObservacao}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={bulkLoading || (bulkObservacaoMode === 'append' && !bulkObservacao.trim())}
              onClick={onConfirmObservacao}
              className="w-full sm:w-auto bg-[#F59E0B] hover:bg-[#D97706] text-white"
            >
              {bulkLoading ? 'Salvando...' : 'Aplicar Observação'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Bulk Merge Modal */}
      <Modal
        isOpen={isMergeOpen}
        onClose={() => !bulkLoading && onCloseMerge()}
        title={mergeTipo === 'receita' ? 'Mesclar Receitas' : 'Mesclar Despesas'}
      >
        {mergePreview && (
          <div className="space-y-4">
            <div className="rounded-xl border border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-gray-600 dark:text-gray-300">
                  <Layers className="h-4 w-4 text-[#F59E0B]" />
                  <span>
                    {mergePreview.isMultiple
                      ? `Resultado: lançamento múltiplo (${mergePreview.summaries.length} categorias)`
                      : 'Resultado: 1 lançamento consolidado'}
                  </span>
                </div>
                <span
                  className={cn(
                    'text-base font-bold tabular-nums',
                    mergeTipo === 'receita'
                      ? 'text-[#059568] dark:text-[#10B981]'
                      : 'text-[#EF4444] dark:text-[#F87171]',
                  )}
                >
                  {mergeTipo === 'receita' ? '+' : '-'}
                  {formatCurrency(mergePreview.totalValue)}
                </span>
              </div>

              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {mergePreview.summaries.map((item) => (
                  <div
                    key={item.categoria_id}
                    className="flex items-center justify-between bg-white dark:bg-gray-900 border border-gray-100 dark:border-gray-800 rounded-lg px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-gray-900 dark:text-gray-100">
                        {item.categoria_nome}
                      </span>
                      {item.sourceCount > 1 && (
                        <span className="ml-1.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                          ({item.sourceCount} somados)
                        </span>
                      )}
                      {item.fuel_liters != null && (
                        <span className="ml-1.5 text-[10px] text-blue-600 dark:text-blue-400">
                          • {item.fuel_liters.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} L
                        </span>
                      )}
                    </div>
                    <span className="font-bold text-gray-900 dark:text-gray-100 tabular-nums shrink-0 ml-2">
                      {formatCurrency(item.valor)}
                    </span>
                  </div>
                ))}
              </div>

              {mergePreview.totalKmRodados !== null && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-200/70 dark:border-gray-700/60 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400">
                    <TrendingUp className="h-3.5 w-3.5" />
                    Soma dos KM rodados: {mergePreview.totalKmRodados.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} km
                  </span>
                  {mergePreview.latestOdometer !== null && (
                    <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                      Último odômetro: {mergePreview.latestOdometer.toLocaleString('pt-BR')} km
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Data
                </label>
                <Input
                  type="date"
                  value={mergeDate}
                  onChange={(e) => onChangeMergeDate(e.target.value)}
                  className="h-11 rounded-xl border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Veículo
                </label>
                <CustomSelect
                  value={mergeVehicleId}
                  onChange={onChangeMergeVehicleId}
                  className="h-11 rounded-xl border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50"
                  options={vehicleOptions}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Observação
                </label>
                <span className="text-[11px] text-gray-400 tabular-nums">
                  {mergeObservacao.length}/{MAX_OBSERVACAO_LENGTH}
                </span>
              </div>
              <textarea
                value={mergeObservacao}
                onChange={(e) => onChangeMergeObservacao(e.target.value.slice(0, MAX_OBSERVACAO_LENGTH))}
                rows={2}
                placeholder="Observação do lançamento mesclado..."
                className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#F59E0B]/40 focus:border-[#F59E0B] resize-none"
              />
            </div>

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={bulkLoading}
                onClick={onCloseMerge}
                className="w-full sm:w-auto"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={bulkLoading || !mergeDate}
                onClick={onConfirmMerge}
                className="w-full sm:w-auto bg-[#F59E0B] hover:bg-[#D97706] text-white"
              >
                {bulkLoading ? 'Mesclando...' : 'Confirmar Mesclagem'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
