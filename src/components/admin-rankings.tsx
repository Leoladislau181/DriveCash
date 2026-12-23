import React, { useState } from 'react';
import { Award, ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { User } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getNewestUsers, getTopUsersByLancamentos } from '@/lib/adminEngagement';

interface AdminRankingsProps {
  users: User[];
  totalLancamentos: number;
  onSelectUser: (user: User) => void;
  limitCount?: number;
}

function formatDateBr(value: string | undefined | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() <= 1971) return '—';
  return parsed.toLocaleDateString('pt-BR');
}

export function AdminRankings({
  users,
  totalLancamentos,
  onSelectUser,
  limitCount = 10,
}: AdminRankingsProps) {
  const [topExpanded, setTopExpanded] = useState(false);
  const [newestExpanded, setNewestExpanded] = useState(false);

  const topByEntries = getTopUsersByLancamentos(users, limitCount);
  const newestUsers = getNewestUsers(users, limitCount);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start" data-testid="admin-rankings">
      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader
          className={`px-5 py-3.5 ${
            topExpanded ? 'border-b border-gray-100 dark:border-gray-800' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-gray-900 dark:text-gray-100">
              <Award className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Ranking: mais lançamentos</span>
            </CardTitle>
            <button
              type="button"
              aria-expanded={topExpanded}
              onClick={() => setTopExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white transition-colors shrink-0"
            >
              <span>{topExpanded ? 'Minimizar' : 'Expandir'}</span>
              {topExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </CardHeader>
        {topExpanded && (
          <CardContent className="p-0">
            {topByEntries.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-gray-500 dark:text-gray-400">
                Nenhuma conta encontrada.
              </p>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {topByEntries.map((u, idx) => {
                  const count = Number(u.lancamentos_count ?? 0);
                  const share =
                    totalLancamentos > 0 ? Math.min(100, (count / totalLancamentos) * 100) : 0;
                  return (
                    <li key={u.id}>
                      <button
                        type="button"
                        onClick={() => onSelectUser(u)}
                        className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-6 text-xs font-bold tabular-nums text-gray-400 shrink-0">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                              {u.nome || 'Sem nome'}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                              {u.email}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                            {count.toLocaleString('pt-BR')}
                          </p>
                          {totalLancamentos > 0 && (
                            <p className="text-[10px] text-gray-400 tabular-nums">
                              {share.toFixed(1).replace('.', ',')}%
                            </p>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        )}
      </Card>

      <Card className="border-none shadow-sm bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader
          className={`px-5 py-3.5 ${
            newestExpanded ? 'border-b border-gray-100 dark:border-gray-800' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-gray-900 dark:text-gray-100">
              <Clock className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Ranking: contas mais novas</span>
            </CardTitle>
            <button
              type="button"
              aria-expanded={newestExpanded}
              onClick={() => setNewestExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white transition-colors shrink-0"
            >
              <span>{newestExpanded ? 'Minimizar' : 'Expandir'}</span>
              {newestExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </CardHeader>
        {newestExpanded && (
          <CardContent className="p-0">
            {newestUsers.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-gray-500 dark:text-gray-400">
                Nenhuma conta encontrada.
              </p>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {newestUsers.map((u, idx) => {
                  const count = Number(u.lancamentos_count ?? 0);
                  return (
                    <li key={u.id}>
                      <button
                        type="button"
                        onClick={() => onSelectUser(u)}
                        className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-6 text-xs font-bold tabular-nums text-gray-400 shrink-0">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                              {u.nome || 'Sem nome'}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                              {u.email}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 tabular-nums">
                            {formatDateBr(u.created_at)}
                          </p>
                          <p className="text-[10px] text-gray-400 tabular-nums">
                            {count.toLocaleString('pt-BR')} lanç.
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  );
}
