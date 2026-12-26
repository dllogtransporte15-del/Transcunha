import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { User, Branch } from '../types';
import { UserProfile } from '../types';
import { supabase } from '../supabase';
import {
  operatorAccessService,
  OPERATOR_PRESENCE_CHANNEL,
  OPERATOR_ACCESS_SYNC_CHANNEL,
  isOperatorTrackable,
  type OperatorAccessLog,
  type OnlineOperatorPresence,
} from '../services/operatorAccessService';
import { filterVisibleUsers } from '../auth';
import { toLocalYmd } from '../utils';
import {
  Users,
  Activity,
  Clock,
  RefreshCw,
  Search,
  Monitor,
  Smartphone,
  LogIn,
  LogOut,
  RotateCcw,
  Building2,
  Eye,
  X,
} from 'lucide-react';

interface OperatorAccessMonitorProps {
  users?: User[];
  branches?: Branch[];
  currentUser?: User | null;
  onClose?: () => void;
  isModal?: boolean;
}

const ROUTE_LABELS: Record<string, string> = {
  '/': 'Dashboard',
  '/operational-loads': 'Cargas em Operação',
  '/shipments': 'Embarques',
  '/operational-map': 'Mapa Operacional',
  '/operational-intelligence': 'Inteligência Operacional',
  '/loads': 'Cadastro de Cargas',
  '/clients': 'Clientes',
  '/drivers': 'Motoristas',
  '/vehicles': 'Veículos',
  '/owners': 'Proprietários',
  '/products': 'Produtos',
  '/locations': 'Expedidor / Recebedor',
  '/financial': 'Financeiro',
  '/reports': 'Relatórios',
  '/users-register': 'Gerenciar Usuários',
  '/corporate-email': 'E-mail Corporativo',
  '/system-monitor': 'Monitoramento',
};

const formatRouteLabel = (path?: string) => {
  if (!path) return 'Sistema';
  const base = '/' + (path.split('/')[1] || '');
  return ROUTE_LABELS[base] || path;
};

const formatDateTime = (iso?: string) => {
  if (!iso) return 'Sem registro';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Sem registro';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

export const OperatorAccessMonitor: React.FC<OperatorAccessMonitorProps> = ({
  users = [],
  branches = [],
  currentUser,
  onClose,
  isModal = false,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'status' | 'history'>('status');
  const [onlineMap, setOnlineMap] = useState<Record<string, OnlineOperatorPresence>>({});
  const [logs, setLogs] = useState<OperatorAccessLog[]>([]);
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [eventFilter, setEventFilter] = useState<'all' | 'login' | 'session_restore' | 'logout'>('all');
  const [dateFilter, setDateFilter] = useState<string>('');

  const branchMap = useMemo(() => new Map(branches.map(b => [b.id, b.name])), [branches]);

  const loadSnapshot = useCallback(async () => {
    setIsLoading(true);
    try {
      const snap = await operatorAccessService.fetchRemoteSnapshot();
      setLogs(snap.logs);
      setLastSeenMap(snap.lastSeenMap);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();

    // Presence em tempo real (reutiliza o canal já inscrito no App.tsx via eventos globais)
    const syncPresenceState = () => {
      setOnlineMap({ ...operatorAccessService.getOnlineOperatorsMap() });
    };
    syncPresenceState();
    window.addEventListener('transcunha:operator_presence_sync', syncPresenceState);

    // Broadcast de novos eventos de login/logout (evita re-registrar .on() em canal já inscrito)
    const existingSync = supabase.getChannels().find(c => c.topic === `realtime:${OPERATOR_ACCESS_SYNC_CHANNEL}`);
    const syncChannel = existingSync || supabase.channel(OPERATOR_ACCESS_SYNC_CHANNEL);
    if (!existingSync) {
      syncChannel
        .on('broadcast', { event: 'access_log_updated' }, () => {
          void loadSnapshot();
        })
        .subscribe();
    }

    const pollTimer = window.setInterval(() => {
      void loadSnapshot();
    }, 30 * 1000);

    return () => {
      window.clearInterval(pollTimer);
      window.removeEventListener('transcunha:operator_presence_sync', syncPresenceState);
      if (!existingSync) {
        void supabase.removeChannel(syncChannel);
      }
    };
  }, [loadSnapshot]);

  // Último log registrado por usuário (fallback caso lastSeenMap esteja defasado)
  const latestLogByUser = useMemo(() => {
    const map = new Map<string, string>();
    for (const log of logs) {
      if (!log.timestamp) continue;
      if (log.userId) {
        const cur = map.get(log.userId);
        if (!cur || new Date(log.timestamp).getTime() > new Date(cur).getTime()) {
          map.set(log.userId, log.timestamp);
        }
      }
      if (log.userEmail) {
        const emailKey = `email:${log.userEmail.toLowerCase()}`;
        const curE = map.get(emailKey);
        if (!curE || new Date(log.timestamp).getTime() > new Date(curE).getTime()) {
          map.set(emailKey, log.timestamp);
        }
      }
    }
    return map;
  }, [logs]);

  // Lista de operadores internos visíveis
  const operatorsList = useMemo(() => {
    const visible = filterVisibleUsers(users, currentUser).filter(u => isOperatorTrackable(u));
    const q = searchTerm.trim().toLowerCase();

    return visible
      .map(u => {
        const presence = onlineMap[u.id];
        const isOnline = Boolean(presence);
        const candidates = [
          presence?.lastActiveAt,
          lastSeenMap[u.id],
          latestLogByUser.get(u.id),
          u.email ? latestLogByUser.get(`email:${u.email.toLowerCase()}`) : undefined,
        ].filter(Boolean) as string[];
        const lastSeen = candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];
        return {
          user: u,
          isOnline,
          presence,
          lastSeen,
          branchName: (u.branchId && branchMap.get(u.branchId)) || 'Matriz',
        };
      })
      .filter(item => {
        if (statusFilter === 'online' && !item.isOnline) return false;
        if (statusFilter === 'offline' && item.isOnline) return false;
        if (q) {
          const matchName = item.user.name.toLowerCase().includes(q);
          const matchEmail = (item.user.email || '').toLowerCase().includes(q);
          const matchProfile = (item.user.profile || '').toLowerCase().includes(q);
          return matchName || matchEmail || matchProfile;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        const tA = a.lastSeen ? new Date(a.lastSeen).getTime() : 0;
        const tB = b.lastSeen ? new Date(b.lastSeen).getTime() : 0;
        return tB - tA;
      });
  }, [users, currentUser, onlineMap, lastSeenMap, latestLogByUser, branchMap, searchTerm, statusFilter]);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter(log => {
      if (eventFilter !== 'all' && log.event !== eventFilter) return false;
      if (dateFilter) {
        const logLocalYmd = log.timestamp ? toLocalYmd(new Date(log.timestamp)) : '';
        if (logLocalYmd !== dateFilter) return false;
      }
      if (q) {
        const matchName = (log.userName || '').toLowerCase().includes(q);
        const matchEmail = (log.userEmail || '').toLowerCase().includes(q);
        const matchProfile = (log.userProfile || '').toLowerCase().includes(q);
        return matchName || matchEmail || matchProfile;
      }
      return true;
    });
  }, [logs, eventFilter, dateFilter, searchTerm]);

  const stats = useMemo(() => {
    const allOps = filterVisibleUsers(users, currentUser).filter(u => isOperatorTrackable(u));
    const onlineCount = allOps.filter(u => Boolean(onlineMap[u.id])).length;
    const offlineCount = Math.max(0, allOps.length - onlineCount);
    const todayPrefix = toLocalYmd(new Date());
    const todayLogins = logs.filter(l => l.timestamp && toLocalYmd(new Date(l.timestamp)) === todayPrefix).length;
    return {
      totalOps: allOps.length,
      onlineCount,
      offlineCount,
      todayLogins,
      totalLogs: logs.length,
    };
  }, [users, currentUser, onlineMap, logs]);

  const renderEventBadge = (event: OperatorAccessLog['event']) => {
    if (event === 'login') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
          <LogIn className="w-3 h-3" /> Login
        </span>
      );
    }
    if (event === 'logout') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300">
          <LogOut className="w-3 h-3" /> Logout
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300">
        <RotateCcw className="w-3 h-3" /> Sessão Ativa
      </span>
    );
  };

  return (
    <div className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden ${isModal ? 'max-h-[90vh] flex flex-col' : ''}`}>
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/90">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/25 shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              Monitoramento de Acessos dos Operadores
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {stats.onlineCount} online
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acompanhamento em tempo real de operadores online e histórico completo de acessos com data e hora.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Fechar monitoramento"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4 border-b border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900">
        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase block">Online Agora</span>
            <span className="text-2xl font-black text-emerald-900 dark:text-emerald-200">{stats.onlineCount}</span>
          </div>
          <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
        </div>

        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase block">Offline</span>
            <span className="text-2xl font-black text-slate-800 dark:text-slate-100">{stats.offlineCount}</span>
          </div>
          <Users className="w-5 h-5 text-slate-400" />
        </div>

        <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-blue-700 dark:text-blue-400 uppercase block">Acessos Hoje</span>
            <span className="text-2xl font-black text-blue-900 dark:text-blue-200">{stats.todayLogins}</span>
          </div>
          <LogIn className="w-5 h-5 text-blue-500" />
        </div>

        <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400 uppercase block">Histórico Total</span>
            <span className="text-2xl font-black text-indigo-900 dark:text-indigo-200">{stats.totalLogs}</span>
          </div>
          <Clock className="w-5 h-5 text-indigo-500" />
        </div>
      </div>

      {/* Tabs + Filtros */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/50">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('status')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'status'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Operadores (Online / Offline)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('history')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'history'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Histórico de Acessos ({filteredLogs.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar operador, e-mail, perfil..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 w-56"
            />
          </div>

          {activeSubTab === 'status' ? (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <option value="all">Todos os Status</option>
              <option value="online">Apenas Online</option>
              <option value="offline">Apenas Offline</option>
            </select>
          ) : (
            <>
              <select
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value as any)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="all">Todos Eventos</option>
                <option value="login">Login</option>
                <option value="session_restore">Sessão Ativa</option>
                <option value="logout">Logout</option>
              </select>
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              />
            </>
          )}
        </div>
      </div>

      {/* Content */}
      <div className={`overflow-auto ${isModal ? 'flex-1' : 'max-h-[520px]'}`}>
        {activeSubTab === 'status' ? (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Status</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Operador</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Perfil / Filial</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Tela Atual</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Dispositivo</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Último Acesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {operatorsList.map(({ user, isOnline, presence, lastSeen, branchName }) => (
                <tr key={user.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="px-4 py-3 whitespace-nowrap">
                    {isOnline ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        Online
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        <span className="w-2 h-2 rounded-full bg-slate-400" />
                        Offline
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900 dark:text-white">{user.name}</div>
                    <div className="text-[11px] text-slate-400">{user.email} • {user.id}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">{user.profile}</div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Building2 className="w-3 h-3" /> {branchName}
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {isOnline ? (
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/70 dark:border-blue-800/60">
                        {formatRouteLabel(presence?.currentPage)}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {presence?.deviceType ? (
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                        {presence.deviceType === 'Mobile' ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
                        {presence.deviceType}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {formatDateTime(lastSeen)}
                  </td>
                </tr>
              ))}
              {operatorsList.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    Nenhum operador encontrado para os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Data e Hora</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Operador</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Perfil</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Evento</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Dispositivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredLogs.map(log => (
                <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="px-4 py-2.5 whitespace-nowrap font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-bold text-slate-900 dark:text-white">{log.userName}</div>
                    <div className="text-[11px] text-slate-400">{log.userEmail} • {log.userId}</div>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">
                    {log.userProfile}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {renderEventBadge(log.event)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                      {log.deviceType === 'Mobile' ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
                      {log.deviceType}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    Nenhum registro de acesso encontrado até o momento.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
