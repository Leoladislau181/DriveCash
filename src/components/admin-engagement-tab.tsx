import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Car,
  Clock,
  Search,
  Star,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { PaymentReceipt, User } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  EngagementSegment,
  EngagementStatus,
  GrowthGranularity,
  INACTIVITY_WINDOW_OPTIONS,
  InactivityWindowDays,
  PlatformTotals,
  buildGrowthSeries,
  computeEngagementSummary,
  filterEngagementRows,
} from '@/lib/adminEngagement';
import { DisplayPremiumActivation } from '@/lib/premiumActivations';
import { AdminRankings } from '@/components/admin-rankings';

interface AdminEngagementTabProps {
  users: User[];
  receipts: PaymentReceipt[];
  activations?: DisplayPremiumActivation[];
  platformTotals: PlatformTotals;
  onSelectUser: (user: User) => void;
}

function EngagementBadge({ status }: { status: EngagementStatus }) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
        <Activity className="h-3 w-3" />
        Ativo
      </span>
    );
  }
  if (status === 'inactive') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
        <UserMinus className="h-3 w-3" />
        Inativo
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400">
      Sem lançamentos
    </span>
  );
}

function formatDaysAgo(days: number | null): string {
  if (days === null) return 'Nenhum registro';
  if (days === 0) return 'Hoje';
  if (days === 1) return 'Há 1 dia';
  return `Há ${days} dias`;
}

export function AdminEngagementTab({
  users,
  receipts,
  activations,
  platformTotals,
  onSelectUser,
}: AdminEngagementTabProps) {
  const [granularity, setGranularity] = useState<GrowthGranularity>('weekly');
  const [windowDays, setWindowDays] = useState<InactivityWindowDays>(30);
  const [segment, setSegment] = useState<EngagementSegment>('all');
  const [search, setSearch] = useState('');

  const growthSeries = useMemo(
    () => buildGrowthSeries(users, receipts, granularity, new Date(), granularity === 'weekly' ? 8 : 6, activations),
    [users, receipts, granularity, activations],
  );

  const periodTotals = useMemo(
    () =>
      growthSeries.reduce(
        (acc, b) => ({
          newUsers: acc.newUsers + b.newUsers,
          premiumActivations: acc.premiumActivations + b.premiumActivations,
        }),
        { newUsers: 0, premiumActivations: 0 },
      ),
    [growthSeries],
  );

  const summary = useMemo(
    () => computeEngagementSummary(users, platformTotals, windowDays),
    [users, platformTotals, windowDays],
  );

  const filteredRows = useMemo(
    () => filterEngagementRows(summary.rows, segment, search),
    [summary.rows, segment, search],
  );

  const totalForBar = summary.totalUsers || 1;
  const activePct = (summary.activeCount / totalForBar) * 100;
  const inactivePct = (summary.inactiveCount / totalForBar) * 100;
  const neverPct = (summary.neverCount / totalForBar) * 100;

  return (
    <div className="space-y-6">
      {/* Platform KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl shrink-0">
                <UserCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Usuários Ativos
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {summary.activeCount}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 truncate">
                  {summary.activeRate.toFixed(1).replace('.', ',')}% nos últimos {windowDays} dias
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 rounded-xl shrink-0">
                <UserMinus className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Inativos / Sem Uso
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {summary.inactiveCount + summary.neverCount}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 truncate">
                  {summary.inactiveCount} parados • {summary.neverCount} sem lançamentos
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-blue-50 dark:bg-blue-900/20 rounded-xl shrink-0">
                <Car className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Veículos Registrados
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {platformTotals.totalVehicles}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 truncate">
                  {platformTotals.activeVehicles} ativos na plataforma
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardContent className="p-5">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 bg-indigo-50 dark:bg-indigo-900/20 rounded-xl shrink-0">
                <Clock className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Turnos Registrados
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                  {platformTotals.totalShifts}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5 truncate">
                  {platformTotals.openShifts} em andamento •{' '}
                  {platformTotals.totalLancamentosUnavailable
                    ? 'contagem indisponível'
                    : `${platformTotals.totalLancamentos.toLocaleString('pt-BR')} lançamentos`}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Rankings */}
      <AdminRankings
        users={users}
        totalLancamentos={platformTotals.totalLancamentos}
        onSelectUser={onSelectUser}
      />

      {/* Growth Charts Header & Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-gray-900 dark:text-white">
            Evolução de Cadastros e Ativações Premium
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {granularity === 'weekly' ? 'Últimas 8 semanas' : 'Últimos 6 meses'} • Ativações contabilizadas somente com origem Pagamento
          </p>
        </div>
        <div className="inline-flex rounded-xl bg-gray-100 dark:bg-gray-800 p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setGranularity('weekly')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              granularity === 'weekly'
                ? 'bg-white dark:bg-gray-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            Semanal
          </button>
          <button
            type="button"
            onClick={() => setGranularity('monthly')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              granularity === 'monthly'
                ? 'bg-white dark:bg-gray-900 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
            }`}
          >
            Mensal
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* New Users Chart */}
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Novos Cadastros
              </CardTitle>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                {periodTotals.newUsers} no período selecionado
              </p>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={growthSeries} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" opacity={0.5} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#6b7280' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#6b7280' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [Number(value ?? 0), 'Novos cadastros']}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="newUsers" fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={38} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Premium Activations Chart */}
        <Card className="border-none shadow-sm bg-white dark:bg-gray-900">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Star className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Ativações Premium
              </CardTitle>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                {periodTotals.premiumActivations} no período selecionado
              </p>
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={growthSeries} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <defs>
                    <linearGradient id="premiumActivationsFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" opacity={0.5} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#6b7280' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#6b7280' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [Number(value ?? 0), 'Ativações Premium']}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="premiumActivations"
                    stroke="#059669"
                    strokeWidth={2.5}
                    fill="url(#premiumActivationsFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Active vs Inactive Users Breakdown */}
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b border-gray-100 dark:border-gray-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg font-bold">Ativos vs. Inativos</CardTitle>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Classificação pela data do último lançamento financeiro registrado
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500 dark:text-gray-400 mr-1">Considerar ativo até:</span>
              {INACTIVITY_WINDOW_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setWindowDays(days)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                    windowDays === days
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300'
                  }`}
                >
                  {days}d
                </button>
              ))}
            </div>
          </div>

          {/* Stacked Proportion Bar */}
          {summary.totalUsers > 0 && (
            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full overflow-hidden bg-gray-100 dark:bg-gray-800 flex">
                {activePct > 0 && (
                  <div
                    className="bg-emerald-500 h-full transition-all duration-300"
                    style={{ width: `${activePct}%` }}
                  />
                )}
                {inactivePct > 0 && (
                  <div
                    className="bg-amber-500 h-full transition-all duration-300"
                    style={{ width: `${inactivePct}%` }}
                  />
                )}
                {neverPct > 0 && (
                  <div
                    className="bg-gray-300 dark:bg-gray-600 h-full transition-all duration-300"
                    style={{ width: `${neverPct}%` }}
                  />
                )}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  Ativos: {summary.activeCount} ({activePct.toFixed(0)}%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  Inativos (&gt;{windowDays}d): {summary.inactiveCount} ({inactivePct.toFixed(0)}%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-gray-300 dark:bg-gray-600" />
                  Sem lançamentos: {summary.neverCount} ({neverPct.toFixed(0)}%)
                </span>
              </div>
            </div>
          )}

          {/* Segment Tabs + Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {([
                { value: 'all', label: 'Todos', count: summary.totalUsers },
                { value: 'active', label: 'Ativos', count: summary.activeCount },
                { value: 'inactive', label: 'Inativos', count: summary.inactiveCount },
                { value: 'never', label: 'Sem lançamentos', count: summary.neverCount },
              ] as const).map((tab) => {
                const isActive = segment === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setSegment(tab.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 ${
                      isActive
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300'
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
            <div className="relative w-full sm:w-64">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar usuário..."
                className="pl-9 h-9 text-sm"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredRows.length === 0 ? (
            <div className="text-center py-10 px-4 text-sm text-gray-500 dark:text-gray-400">
              Nenhum usuário encontrado neste segmento.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="text-gray-500 dark:text-gray-400 bg-gray-50/60 dark:bg-gray-800/30 text-xs uppercase tracking-wider">
                    <th className="px-6 py-3 font-semibold">Usuário</th>
                    <th className="px-4 py-3 font-semibold">Engajamento</th>
                    <th className="px-4 py-3 font-semibold">Último Lançamento</th>
                    <th className="px-4 py-3 font-semibold text-right">Lançamentos</th>
                    <th className="px-6 py-3 font-semibold text-right">Veículos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {filteredRows.map(({ user: u, status, lastActivityAt, daysSinceLastActivity }) => (
                    <tr
                      key={u.id}
                      onClick={() => onSelectUser(u)}
                      className="hover:bg-gray-50/80 dark:hover:bg-gray-800/40 transition-colors cursor-pointer"
                    >
                      <td className="px-6 py-3.5">
                        <p className="font-semibold text-gray-900 dark:text-white truncate max-w-[220px]">
                          {u.nome || 'Sem nome'}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[220px]">
                          {u.email}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <EngagementBadge status={status} />
                      </td>
                      <td className="px-4 py-3.5 text-xs text-gray-600 dark:text-gray-300 tabular-nums whitespace-nowrap">
                        <p>
                          {lastActivityAt
                            ? new Date(lastActivityAt).toLocaleDateString('pt-BR')
                            : '—'}
                        </p>
                        <p className="text-[11px] text-gray-400">
                          {formatDaysAgo(daysSinceLastActivity)}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                        {Number(u.lancamentos_count ?? 0).toLocaleString('pt-BR')}
                      </td>
                      <td className="px-6 py-3.5 text-right text-gray-600 dark:text-gray-300 tabular-nums">
                        {u.vehicle_count ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
