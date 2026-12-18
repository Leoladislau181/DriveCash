import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Gift,
  Search,
  Trophy,
  Users,
} from 'lucide-react';
import { ReferralRecord, User } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  EnrichedReferral,
  REFERRAL_BONUS_DAYS,
  REFERRAL_GOAL_LANCAMENTOS,
  ReferralStatus,
  ReferralStatusFilter,
  buildReferrerRanking,
  calculateReferralMetrics,
  enrichReferrals,
  filterReferrals,
} from '@/lib/adminReferrals';

interface AdminReferralsTabProps {
  referrals: ReferralRecord[];
  users: User[];
  processingReferralId: string | null;
  bonusDays?: number;
  onReleaseBonus: (referral: EnrichedReferral) => void;
  onSelectUser: (user: User) => void;
}

function ReferralStatusBadge({ status }: { status: ReferralStatus }) {
  if (status === 'rewarded') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Recompensada
      </span>
    );
  }
  if (status === 'eligible') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
        <Award className="h-3 w-3" />
        Elegível
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
      <Clock className="h-3 w-3" />
      Em andamento
    </span>
  );
}

function formatDateShort(iso: string | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('pt-BR');
}

export function AdminReferralsTab({
  referrals,
  users,
  processingReferralId,
  bonusDays = REFERRAL_BONUS_DAYS,
  onReleaseBonus,
  onSelectUser,
}: AdminReferralsTabProps) {
  const [statusFilter, setStatusFilter] = useState<ReferralStatusFilter>('all');
  const [search, setSearch] = useState('');

  const enriched = useMemo(() => enrichReferrals(referrals, users), [referrals, users]);
  const metrics = useMemo(() => calculateReferralMetrics(enriched, bonusDays), [enriched, bonusDays]);
  const ranking = useMemo(() => buildReferrerRanking(enriched, 8), [enriched]);
  const filtered = useMemo(
    () => filterReferrals(enriched, statusFilter, search),
    [enriched, statusFilter, search],
  );

  const filterButtons: { value: ReferralStatusFilter; label: string; count: number; alert?: boolean }[] = [
    { value: 'all', label: 'Todas', count: metrics.total },
    { value: 'eligible', label: 'Elegíveis', count: metrics.eligible },
    { value: 'in_progress', label: 'Em andamento', count: metrics.inProgress },
    { value: 'rewarded', label: 'Recompensadas', count: metrics.rewarded },
    { value: 'flagged', label: 'Com alerta', count: metrics.flagged, alert: metrics.flagged > 0 },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-blue-50 dark:bg-blue-900/20 rounded-xl shrink-0">
                <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Total de Indicações
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {metrics.total}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5">
                  {metrics.inProgress} em andamento
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl shrink-0">
                <Award className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Elegíveis
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {metrics.eligible}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Prontas para +{bonusDays} dias
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl shrink-0">
                <Gift className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Recompensadas
                </p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                  {metrics.rewarded}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5">
                  {metrics.totalBonusDaysGranted} dias de bônus concedidos
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 rounded-xl shrink-0">
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Sinais de Atenção
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {metrics.flagged}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                  {metrics.flagged > 0 ? 'Clique em "Com alerta" p/ revisar' : 'Nenhuma anomalia detectada'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Top Referrers Leaderboard */}
      {ranking.length > 0 && (
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
          <CardHeader className="border-b border-gray-100 dark:border-gray-800 py-4">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-500" />
              Ranking de Quem Mais Indica
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wider text-gray-500 dark:text-gray-400 bg-gray-50/60 dark:bg-gray-800/30">
                    <th className="py-2.5 px-4 w-12">#</th>
                    <th className="py-2.5 px-4">Indicador</th>
                    <th className="py-2.5 px-4">Código</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4 text-right">Elegíveis</th>
                    <th className="py-2.5 px-4 text-right">Recompensadas</th>
                    <th className="py-2.5 px-4 text-right">Alertas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {ranking.map((row, idx) => (
                    <tr
                      key={row.referrer_id}
                      onClick={() => row.referrer && onSelectUser(row.referrer)}
                      className={`transition-colors ${
                        row.referrer
                          ? 'hover:bg-gray-50/80 dark:hover:bg-gray-800/40 cursor-pointer'
                          : ''
                      }`}
                    >
                      <td className="py-3 px-4 font-bold tabular-nums text-xs text-gray-500 dark:text-gray-400">
                        {idx === 0 ? '1º' : idx === 1 ? '2º' : idx === 2 ? '3º' : `${idx + 1}º`}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-gray-900 dark:text-white truncate max-w-[210px]">
                          {row.name}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[210px]">
                          {row.email}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-gray-600 dark:text-gray-300">
                        {row.referral_code || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-gray-900 dark:text-gray-100 tabular-nums">
                        {row.total}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                        {row.eligible}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {row.rewarded}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        {row.flagged > 0 ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/30 px-2 py-0.5 rounded-full">
                            <AlertTriangle className="h-3 w-3" />
                            {row.flagged}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* All Referrals Table */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="text-lg font-bold">Acompanhamento de Indicações</CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {filterButtons.map((btn) => {
                const active = statusFilter === btn.value;
                return (
                  <button
                    key={btn.value}
                    type="button"
                    onClick={() => setStatusFilter(btn.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                      active
                        ? 'bg-blue-600 text-white'
                        : btn.alert
                          ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-900/25 dark:text-amber-300'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300'
                    }`}
                  >
                    <span>{btn.label}</span>
                    <span
                      className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10'
                      }`}
                    >
                      {btn.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por indicador, indicado, e-mail ou código..."
              className="pl-9"
            />
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <div className="text-center py-12 px-4 text-gray-500 dark:text-gray-400">
              <Gift className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm font-medium">Nenhuma indicação encontrada para os filtros atuais.</p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 bg-gray-50/70 dark:bg-gray-950/40 border-b border-gray-100 dark:border-gray-800">
                      <th className="py-3 px-4">Indicador</th>
                      <th className="py-3 px-4">Indicado</th>
                      <th className="py-3 px-4">Progresso</th>
                      <th className="py-3 px-4">Status / Revisão</th>
                      <th className="py-3 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {filtered.map((ref) => {
                      const isProcessing = processingReferralId === ref.id;
                      const isFlagged = ref.flags.length > 0;
                      return (
                        <tr
                          key={ref.id}
                          className={`hover:bg-gray-50/80 dark:hover:bg-gray-800/40 transition-colors ${
                            isFlagged ? 'bg-amber-50/25 dark:bg-amber-900/5' : ''
                          }`}
                        >
                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              disabled={!ref.referrer}
                              onClick={() => ref.referrer && onSelectUser(ref.referrer)}
                              className="text-left group disabled:cursor-default"
                            >
                              <p className="font-semibold text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-[190px]">
                                {ref.referrer_name}
                              </p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[190px]">
                                {ref.referrer_email}
                              </p>
                            </button>
                          </td>
                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              disabled={!ref.referred}
                              onClick={() => ref.referred && onSelectUser(ref.referred)}
                              className="text-left group disabled:cursor-default"
                            >
                              <p className="font-medium text-gray-900 dark:text-gray-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-[190px]">
                                {ref.referred_display_name}
                              </p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[190px]">
                                {ref.referred_email}
                              </p>
                              <p className="text-[11px] text-gray-400 tabular-nums mt-0.5">
                                Cadastro: {formatDateShort(ref.created_at)}
                              </p>
                            </button>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="w-32 space-y-1">
                              <div className="flex items-center justify-between text-xs tabular-nums">
                                <span className="font-semibold text-gray-800 dark:text-gray-200">
                                  {Math.min(ref.effective_lancamentos_count, REFERRAL_GOAL_LANCAMENTOS)}/{REFERRAL_GOAL_LANCAMENTOS}
                                </span>
                                <span className="text-[11px] text-gray-400">{ref.progress_pct}%</span>
                              </div>
                              <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    ref.status === 'rewarded'
                                      ? 'bg-emerald-500'
                                      : ref.status === 'eligible'
                                        ? 'bg-blue-600'
                                        : 'bg-gray-400 dark:bg-gray-500'
                                  }`}
                                  style={{ width: `${ref.progress_pct}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 space-y-1.5 max-w-[240px]">
                            <ReferralStatusBadge status={ref.status} />
                            {ref.bonus_requested && !ref.rewarded && (
                              <div>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                                  Pedido enviado
                                </span>
                              </div>
                            )}
                            {isFlagged && (
                              <div className="flex flex-col gap-0.5">
                                {ref.flags.map((flag) => (
                                  <span
                                    key={flag.code}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                                  >
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    {flag.label}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {ref.rewarded ? (
                              <span className="text-xs text-gray-400">
                                +{bonusDays}d liberados
                              </span>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant={ref.status === 'eligible' ? 'default' : 'outline'}
                                disabled={isProcessing || !ref.referrer}
                                onClick={() => onReleaseBonus(ref)}
                                className={
                                  ref.status === 'eligible'
                                    ? 'h-8 px-3 text-xs bg-emerald-600 hover:bg-emerald-700 text-white'
                                    : 'h-8 px-3 text-xs'
                                }
                              >
                                <Gift className="h-3.5 w-3.5 mr-1" />
                                {isProcessing ? 'Liberando...' : `Liberar +${bonusDays}d`}
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-gray-100 dark:divide-gray-800">
                {filtered.map((ref) => {
                  const isProcessing = processingReferralId === ref.id;
                  const isFlagged = ref.flags.length > 0;
                  return (
                    <div
                      key={ref.id}
                      className={`p-4 space-y-3 ${
                        isFlagged ? 'bg-amber-50/25 dark:bg-amber-900/5' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 text-xs space-y-0.5">
                          <p className="text-gray-400">Indicador</p>
                          <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                            {ref.referrer_name}
                          </p>
                          <p className="text-gray-500 dark:text-gray-400 truncate">
                            Indicou: <strong>{ref.referred_display_name}</strong> ({formatDateShort(ref.created_at)})
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <ReferralStatusBadge status={ref.status} />
                          {ref.bonus_requested && !ref.rewarded && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                              Pedido enviado
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="text-gray-600 dark:text-gray-300">
                            Progresso: {Math.min(ref.effective_lancamentos_count, REFERRAL_GOAL_LANCAMENTOS)}/{REFERRAL_GOAL_LANCAMENTOS} lançamentos
                          </span>
                          <span className="text-gray-400">{ref.progress_pct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              ref.status === 'rewarded'
                                ? 'bg-emerald-500'
                                : ref.status === 'eligible'
                                  ? 'bg-blue-600'
                                  : 'bg-gray-400'
                            }`}
                            style={{ width: `${ref.progress_pct}%` }}
                          />
                        </div>
                      </div>

                      {isFlagged && (
                        <div className="rounded-lg bg-amber-50 dark:bg-amber-900/20 px-3 py-2 space-y-0.5">
                          {ref.flags.map((flag) => (
                            <p
                              key={flag.code}
                              className="text-xs font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5"
                            >
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              {flag.label}
                            </p>
                          ))}
                        </div>
                      )}

                      {!ref.rewarded && (
                        <Button
                          type="button"
                          size="sm"
                          variant={ref.status === 'eligible' ? 'default' : 'outline'}
                          disabled={isProcessing || !ref.referrer}
                          onClick={() => onReleaseBonus(ref)}
                          className={`w-full h-9 text-xs ${
                            ref.status === 'eligible'
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              : ''
                          }`}
                        >
                          <Gift className="h-3.5 w-3.5 mr-1.5" />
                          {isProcessing ? 'Liberando...' : `Liberar bônus (+${bonusDays} dias)`}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
