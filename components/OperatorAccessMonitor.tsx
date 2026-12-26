import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { User, Branch, Client, Driver } from '../types';
import { UserProfile } from '../types';
import { supabase } from '../supabase';
import {
  operatorAccessService,
  OPERATOR_ACCESS_SYNC_CHANNEL,
  isOperatorTrackable,
  getUserAccessCategory,
  type AccessUserCategory,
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
  Truck,
  Globe,
  Phone,
} from 'lucide-react';

interface OperatorAccessMonitorProps {
  users?: User[];
  branches?: Branch[];
  clients?: Client[];
  drivers?: Driver[];
  currentUser?: User | null;
  onClose?: () => void;
  isModal?: boolean;
}

type MonitorTab = 'operators' | 'clients' | 'drivers' | 'history';

const ROUTE_LABELS: Record<string, string> = {
  '/': 'Dashboard',
  '/operational-loads': 'Cargas em Operação',
  '/shipments': 'Embarques',
  '/shipment-history': 'Histórico Embarques',
  '/load-history': 'Histórico Cargas',
  '/operational-map': 'Mapa Operacional',
  '/operational-intelligence': 'Inteligência Operacional',
  '/portal-motorista': 'Portal do Motorista',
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
  '/freight-offers-history': 'Ofertas de Frete',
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

const normalizeCpfDigits = (val?: string) => (val || '').replace(/\D/g, '');

interface MonitoredPersonRow {
  id: string;
  name: string;
  subtitle: string;
  primaryBadge: string;
  secondaryDetail: string;
  secondaryIcon: 'branch' | 'client' | 'phone';
  isOnline: boolean;
  presence?: OnlineOperatorPresence;
  lastSeen?: string;
}

export const OperatorAccessMonitor: React.FC<OperatorAccessMonitorProps> = ({
  users = [],
  branches = [],
  clients = [],
  drivers = [],
  currentUser,
  onClose,
  isModal = false,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<MonitorTab>('operators');
  const [onlineMap, setOnlineMap] = useState<Record<string, OnlineOperatorPresence>>({});
  const [legacyOnlineDrivers, setLegacyOnlineDrivers] = useState<Record<string, { driverName?: string }>>({});
  const [logs, setLogs] = useState<OperatorAccessLog[]>([]);
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [historyCategoryFilter, setHistoryCategoryFilter] = useState<'all' | AccessUserCategory>('all');
  const [eventFilter, setEventFilter] = useState<'all' | 'login' | 'session_restore' | 'logout'>('all');
  const [dateFilter, setDateFilter] = useState<string>('');

  const branchMap = useMemo(() => new Map(branches.map(b => [b.id, b.name])), [branches]);
  const clientMap = useMemo(
    () => new Map(clients.map(c => [c.id, c.nomeFantasia || c.razaoSocial || c.id])),
    [clients]
  );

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

    // Também acompanha o canal legado driver_tracking para motoristas em versões em cache do app
    const existingDriverTrack = supabase.getChannels().find(c => c.topic === 'realtime:driver_tracking');
    const driverTrackChannel = existingDriverTrack || supabase.channel('driver_tracking');
    const syncLegacyDriverPresence = () => {
      const state = driverTrackChannel.presenceState() || {};
      const next: Record<string, { driverName?: string }> = {};
      Object.entries(state).forEach(([key, presences]) => {
        if (Array.isArray(presences) && presences.length > 0) {
          const latest = presences[presences.length - 1] as any;
          next[key] = { driverName: latest?.driverName };
        }
      });
      setLegacyOnlineDrivers(next);
    };
    if (!existingDriverTrack) {
      driverTrackChannel
        .on('presence', { event: 'sync' }, syncLegacyDriverPresence)
        .on('presence', { event: 'join' }, syncLegacyDriverPresence)
        .on('presence', { event: 'leave' }, syncLegacyDriverPresence)
        .subscribe();
    } else {
      syncLegacyDriverPresence();
    }

    // Broadcast de novos eventos de login/logout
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
      syncLegacyDriverPresence();
    }, 30 * 1000);

    return () => {
      window.clearInterval(pollTimer);
      window.removeEventListener('transcunha:operator_presence_sync', syncPresenceState);
      if (!existingSync) {
        void supabase.removeChannel(syncChannel);
      }
      if (!existingDriverTrack) {
        void supabase.removeChannel(driverTrackChannel);
      }
    };
  }, [loadSnapshot]);

  // Último log registrado por usuário (id, e-mail ou CPF)
  const latestLogByUser = useMemo(() => {
    const map = new Map<string, string>();
    const setIfNewer = (key: string, ts: string) => {
      const cur = map.get(key);
      if (!cur || new Date(ts).getTime() > new Date(cur).getTime()) {
        map.set(key, ts);
      }
    };
    for (const log of logs) {
      if (!log.timestamp) continue;
      if (log.userId) setIfNewer(log.userId, log.timestamp);
      if (log.userEmail) {
        setIfNewer(`email:${log.userEmail.toLowerCase()}`, log.timestamp);
        const cpfDigits = normalizeCpfDigits(log.userEmail);
        if (cpfDigits.length === 11) setIfNewer(`cpf:${cpfDigits}`, log.timestamp);
      }
    }
    return map;
  }, [logs]);

  const visibleUsers = useMemo(() => filterVisibleUsers(users, currentUser), [users, currentUser]);

  // 1. Base de Operadores Internos
  const allOperatorsRows = useMemo<MonitoredPersonRow[]>(() => {
    return visibleUsers
      .filter(u => isOperatorTrackable(u))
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
          id: u.id,
          name: u.name,
          subtitle: `${u.email || 'Sem e-mail'} • ${u.id}`,
          primaryBadge: u.profile,
          secondaryDetail: (u.branchId && branchMap.get(u.branchId)) || 'Matriz',
          secondaryIcon: 'branch',
          isOnline,
          presence,
          lastSeen,
        };
      });
  }, [visibleUsers, onlineMap, lastSeenMap, latestLogByUser, branchMap]);

  // 2. Base de Clientes Externos
  const allClientsRows = useMemo<MonitoredPersonRow[]>(() => {
    const map = new Map<string, MonitoredPersonRow>();

    // Usuários com perfil Cliente cadastrados
    visibleUsers
      .filter(u => u.profile === UserProfile.Cliente)
      .forEach(u => {
        const presence = onlineMap[u.id];
        const isOnline = Boolean(presence);
        const candidates = [
          presence?.lastActiveAt,
          lastSeenMap[u.id],
          latestLogByUser.get(u.id),
          u.email ? latestLogByUser.get(`email:${u.email.toLowerCase()}`) : undefined,
        ].filter(Boolean) as string[];
        const lastSeen = candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];
        const linkedCompany =
          (u.clientId && clientMap.get(u.clientId)) || 'Portal do Cliente';

        map.set(u.id, {
          id: u.id,
          name: u.name,
          subtitle: `${u.email || 'Sem e-mail'} • ${u.id}`,
          primaryBadge: 'Cliente',
          secondaryDetail: linkedCompany,
          secondaryIcon: 'client',
          isOnline,
          presence,
          lastSeen,
        });
      });

    // Garante exibição se algum cliente online ou em log ainda não constar no array users
    Object.values(onlineMap).forEach(p => {
      if (getUserAccessCategory(p.profile) === 'client' && !map.has(p.userId)) {
        map.set(p.userId, {
          id: p.userId,
          name: p.name || 'Cliente',
          subtitle: `${p.email || ''} • ${p.userId}`,
          primaryBadge: 'Cliente',
          secondaryDetail: (p.clientId && clientMap.get(p.clientId)) || 'Portal do Cliente',
          secondaryIcon: 'client',
          isOnline: true,
          presence: p,
          lastSeen: p.lastActiveAt,
        });
      }
    });

    return Array.from(map.values());
  }, [visibleUsers, onlineMap, lastSeenMap, latestLogByUser, clientMap]);

  // 3. Base de Motoristas (une usuários Motorista + motoristas com app/acesso/online na tabela drivers)
  const allDriversRows = useMemo<MonitoredPersonRow[]>(() => {
    const map = new Map<string, MonitoredPersonRow>();
    const cpfToId = new Map<string, string>();

    const buildPresenceForDriver = (id: string, name: string, emailOrCpf: string): OnlineOperatorPresence | undefined => {
      if (onlineMap[id]) return onlineMap[id];
      const legacy = legacyOnlineDrivers[id];
      if (legacy) {
        return {
          userId: id,
          name: legacy.driverName || name,
          email: emailOrCpf,
          profile: UserProfile.Motorista,
          category: 'driver',
          currentPage: '/portal-motorista',
          onlineSince: new Date().toISOString(),
          lastActiveAt: new Date().toISOString(),
          deviceType: 'Mobile',
        };
      }
      return undefined;
    };

    const driverById = new Map(drivers.map(d => [d.id, d]));
    const driverByCpf = new Map<string, Driver>();
    drivers.forEach(d => {
      const cpf = normalizeCpfDigits(d.cpf);
      if (cpf.length === 11) driverByCpf.set(cpf, d);
    });

    // A) Usuários cadastrados com perfil Motorista
    visibleUsers
      .filter(u => u.profile === UserProfile.Motorista)
      .forEach(u => {
        const cpfDigits = normalizeCpfDigits(u.email);
        const linkedDriver = driverById.get(u.id) || (cpfDigits ? driverByCpf.get(cpfDigits) : undefined);
        const presence = buildPresenceForDriver(u.id, u.name, u.email || '') || (linkedDriver ? buildPresenceForDriver(linkedDriver.id, linkedDriver.name, linkedDriver.cpf) : undefined);
        const isOnline = Boolean(presence);
        const candidates = [
          presence?.lastActiveAt,
          lastSeenMap[u.id],
          linkedDriver ? lastSeenMap[linkedDriver.id] : undefined,
          latestLogByUser.get(u.id),
          linkedDriver ? latestLogByUser.get(linkedDriver.id) : undefined,
          u.email ? latestLogByUser.get(`email:${u.email.toLowerCase()}`) : undefined,
          cpfDigits ? latestLogByUser.get(`cpf:${cpfDigits}`) : undefined,
        ].filter(Boolean) as string[];
        const lastSeen = candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

        map.set(u.id, {
          id: u.id,
          name: u.name,
          subtitle: `${u.email || linkedDriver?.cpf || 'CPF não informado'} • ${u.id}`,
          primaryBadge: 'Motorista',
          secondaryDetail: u.phone || linkedDriver?.phone || 'Sem telefone',
          secondaryIcon: 'phone',
          isOnline,
          presence,
          lastSeen,
        });
        if (cpfDigits.length === 11) cpfToId.set(cpfDigits, u.id);
      });

    // B) Motoristas da tabela drivers que possuem App instalado (has_app), estão online ou já têm histórico de acesso
    drivers.forEach(d => {
      const cpfDigits = normalizeCpfDigits(d.cpf);
      if (map.has(d.id) || (cpfDigits && cpfToId.has(cpfDigits))) return;

      const presence = buildPresenceForDriver(d.id, d.name, d.cpf);
      const hasHistory = Boolean(
        presence ||
        d.has_app ||
        lastSeenMap[d.id] ||
        latestLogByUser.get(d.id) ||
        (cpfDigits && latestLogByUser.get(`cpf:${cpfDigits}`))
      );
      if (!hasHistory) return;

      const candidates = [
        presence?.lastActiveAt,
        lastSeenMap[d.id],
        latestLogByUser.get(d.id),
        d.cpf ? latestLogByUser.get(`email:${d.cpf.toLowerCase()}`) : undefined,
        cpfDigits ? latestLogByUser.get(`cpf:${cpfDigits}`) : undefined,
      ].filter(Boolean) as string[];
      const lastSeen = candidates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

      map.set(d.id, {
        id: d.id,
        name: d.name,
        subtitle: `${d.cpf || 'Sem CPF'} • ${d.id}`,
        primaryBadge: d.has_app ? 'Motorista (App)' : 'Motorista',
        secondaryDetail: d.phone || 'Sem telefone',
        secondaryIcon: 'phone',
        isOnline: Boolean(presence),
        presence,
        lastSeen,
      });
      if (cpfDigits.length === 11) cpfToId.set(cpfDigits, d.id);
    });

    // C) Motoristas presentes em tempo real ou no log que não estejam em users/drivers carregados
    Object.values(onlineMap).forEach(p => {
      if (getUserAccessCategory(p.profile) === 'driver' && !map.has(p.userId)) {
        map.set(p.userId, {
          id: p.userId,
          name: p.name || 'Motorista',
          subtitle: `${p.email || ''} • ${p.userId}`,
          primaryBadge: 'Motorista',
          secondaryDetail: 'Portal do Motorista',
          secondaryIcon: 'phone',
          isOnline: true,
          presence: p,
          lastSeen: p.lastActiveAt,
        });
      }
    });

    logs.forEach(l => {
      if (getUserAccessCategory(l.userCategory || l.userProfile) === 'driver' && l.userId && !map.has(l.userId)) {
        const cpfDigits = normalizeCpfDigits(l.userEmail);
        if (cpfDigits && cpfToId.has(cpfDigits)) return;
        map.set(l.userId, {
          id: l.userId,
          name: l.userName || 'Motorista',
          subtitle: `${l.userEmail || ''} • ${l.userId}`,
          primaryBadge: 'Motorista',
          secondaryDetail: 'Portal do Motorista',
          secondaryIcon: 'phone',
          isOnline: Boolean(onlineMap[l.userId] || legacyOnlineDrivers[l.userId]),
          presence: buildPresenceForDriver(l.userId, l.userName, l.userEmail),
          lastSeen: latestLogByUser.get(l.userId) || l.timestamp,
        });
      }
    });

    return Array.from(map.values());
  }, [visibleUsers, drivers, onlineMap, legacyOnlineDrivers, lastSeenMap, latestLogByUser, logs]);

  const filterAndSortRows = useCallback(
    (rows: MonitoredPersonRow[]) => {
      const q = searchTerm.trim().toLowerCase();
      return rows
        .filter(item => {
          if (statusFilter === 'online' && !item.isOnline) return false;
          if (statusFilter === 'offline' && item.isOnline) return false;
          if (q) {
            return (
              item.name.toLowerCase().includes(q) ||
              item.subtitle.toLowerCase().includes(q) ||
              item.primaryBadge.toLowerCase().includes(q) ||
              item.secondaryDetail.toLowerCase().includes(q)
            );
          }
          return true;
        })
        .sort((a, b) => {
          if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
          const tA = a.lastSeen ? new Date(a.lastSeen).getTime() : 0;
          const tB = b.lastSeen ? new Date(b.lastSeen).getTime() : 0;
          return tB - tA;
        });
    },
    [searchTerm, statusFilter]
  );

  const operatorsList = useMemo(() => filterAndSortRows(allOperatorsRows), [allOperatorsRows, filterAndSortRows]);
  const clientsList = useMemo(() => filterAndSortRows(allClientsRows), [allClientsRows, filterAndSortRows]);
  const driversList = useMemo(() => filterAndSortRows(allDriversRows), [allDriversRows, filterAndSortRows]);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter(log => {
      const cat = log.userCategory || getUserAccessCategory(log.userProfile);
      if (historyCategoryFilter !== 'all' && cat !== historyCategoryFilter) return false;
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
  }, [logs, historyCategoryFilter, eventFilter, dateFilter, searchTerm]);

  // Estatísticas globais e por aba
  const countsByGroup = useMemo(() => {
    const todayPrefix = toLocalYmd(new Date());
    const calcFor = (rows: MonitoredPersonRow[], category: AccessUserCategory) => {
      const onlineCount = rows.filter(r => r.isOnline).length;
      const offlineCount = Math.max(0, rows.length - onlineCount);
      const catLogs = logs.filter(l => (l.userCategory || getUserAccessCategory(l.userProfile)) === category);
      const todayLogins = catLogs.filter(l => l.timestamp && toLocalYmd(new Date(l.timestamp)) === todayPrefix).length;
      return { total: rows.length, onlineCount, offlineCount, todayLogins, totalLogs: catLogs.length };
    };

    const operators = calcFor(allOperatorsRows, 'operator');
    const clientsStats = calcFor(allClientsRows, 'client');
    const driversStats = calcFor(allDriversRows, 'driver');
    const allOnline = operators.onlineCount + clientsStats.onlineCount + driversStats.onlineCount;
    const allOffline = operators.offlineCount + clientsStats.offlineCount + driversStats.offlineCount;
    const allToday = logs.filter(l => l.timestamp && toLocalYmd(new Date(l.timestamp)) === todayPrefix).length;

    return {
      operators,
      clients: clientsStats,
      drivers: driversStats,
      all: {
        total: operators.total + clientsStats.total + driversStats.total,
        onlineCount: allOnline,
        offlineCount: allOffline,
        todayLogins: allToday,
        totalLogs: logs.length,
      },
    };
  }, [allOperatorsRows, allClientsRows, allDriversRows, logs]);

  const activeStats =
    activeSubTab === 'operators'
      ? countsByGroup.operators
      : activeSubTab === 'clients'
        ? countsByGroup.clients
        : activeSubTab === 'drivers'
          ? countsByGroup.drivers
          : countsByGroup.all;

  const activeRows =
    activeSubTab === 'operators'
      ? operatorsList
      : activeSubTab === 'clients'
        ? clientsList
        : driversList;

  const activePersonColLabel =
    activeSubTab === 'operators' ? 'Operador' : activeSubTab === 'clients' ? 'Cliente' : 'Motorista';

  const activeDetailColLabel =
    activeSubTab === 'operators'
      ? 'Perfil / Filial'
      : activeSubTab === 'clients'
        ? 'Perfil / Empresa'
        : 'Perfil / Telefone';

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

  const renderCategoryBadge = (cat: AccessUserCategory) => {
    if (cat === 'client') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
          <Globe className="w-3 h-3" /> Cliente
        </span>
      );
    }
    if (cat === 'driver') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
          <Truck className="w-3 h-3" /> Motorista
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
        <Users className="w-3 h-3" /> Operador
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
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
              <span>Monitoramento de Acessos em Tempo Real</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {countsByGroup.all.onlineCount} online no total
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acompanhamento em tempo real de Operadores, Clientes e Motoristas online e histórico completo de acessos com data e hora.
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

      {/* KPI Cards (Dinâmicos conforme a janela/aba ativa) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4 border-b border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900">
        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase block">Online Agora</span>
            <span className="text-2xl font-black text-emerald-900 dark:text-emerald-200">{activeStats.onlineCount}</span>
          </div>
          <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
        </div>

        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase block">Offline</span>
            <span className="text-2xl font-black text-slate-800 dark:text-slate-100">{activeStats.offlineCount}</span>
          </div>
          <Users className="w-5 h-5 text-slate-400" />
        </div>

        <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-blue-700 dark:text-blue-400 uppercase block">Acessos Hoje</span>
            <span className="text-2xl font-black text-blue-900 dark:text-blue-200">{activeStats.todayLogins}</span>
          </div>
          <LogIn className="w-5 h-5 text-blue-500" />
        </div>

        <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400 uppercase block">Histórico Total</span>
            <span className="text-2xl font-black text-indigo-900 dark:text-indigo-200">{activeStats.totalLogs}</span>
          </div>
          <Clock className="w-5 h-5 text-indigo-500" />
        </div>
      </div>

      {/* Tabs (Operadores | Clientes | Motoristas | Histórico) + Filtros */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/50">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('operators')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'operators'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Operadores (Online / Offline)</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              activeSubTab === 'operators'
                ? 'bg-white/20 text-white'
                : countsByGroup.operators.onlineCount > 0
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
            }`}>
              {countsByGroup.operators.onlineCount}/{countsByGroup.operators.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('clients')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'clients'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Clientes (Online / Offline)</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              activeSubTab === 'clients'
                ? 'bg-white/20 text-white'
                : countsByGroup.clients.onlineCount > 0
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
            }`}>
              {countsByGroup.clients.onlineCount}/{countsByGroup.clients.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('drivers')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'drivers'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Motoristas (Online / Offline)</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              activeSubTab === 'drivers'
                ? 'bg-white/20 text-white'
                : countsByGroup.drivers.onlineCount > 0
                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
            }`}>
              {countsByGroup.drivers.onlineCount}/{countsByGroup.drivers.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('history')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeSubTab === 'history'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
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
              placeholder={
                activeSubTab === 'clients'
                  ? 'Buscar cliente, empresa, e-mail...'
                  : activeSubTab === 'drivers'
                    ? 'Buscar motorista, CPF, telefone...'
                    : 'Buscar nome, e-mail, perfil...'
              }
              className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 w-52"
            />
          </div>

          {activeSubTab !== 'history' ? (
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
                value={historyCategoryFilter}
                onChange={(e) => setHistoryCategoryFilter(e.target.value as any)}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="all">Todos os Perfis</option>
                <option value="operator">Apenas Operadores</option>
                <option value="client">Apenas Clientes</option>
                <option value="driver">Apenas Motoristas</option>
              </select>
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
        {activeSubTab !== 'history' ? (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 sticky top-0 z-10">
              <tr>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Status</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">{activePersonColLabel}</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">{activeDetailColLabel}</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Tela Atual</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Dispositivo</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Último Acesso</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {activeRows.map(row => (
                <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.isOnline ? (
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
                    <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
                    <div className="text-[11px] text-slate-400">{row.subtitle}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">{row.primaryBadge}</div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1">
                      {row.secondaryIcon === 'phone' ? (
                        <Phone className="w-3 h-3" />
                      ) : row.secondaryIcon === 'client' ? (
                        <Globe className="w-3 h-3" />
                      ) : (
                        <Building2 className="w-3 h-3" />
                      )}
                      <span>{row.secondaryDetail}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.isOnline ? (
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/70 dark:border-blue-800/60">
                        {formatRouteLabel(row.presence?.currentPage)}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.presence?.deviceType ? (
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                        {row.presence.deviceType === 'Mobile' ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
                        {row.presence.deviceType}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {formatDateTime(row.lastSeen)}
                  </td>
                </tr>
              ))}
              {activeRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    {activeSubTab === 'clients'
                      ? 'Nenhum cliente cadastrado ou encontrado para os filtros selecionados.'
                      : activeSubTab === 'drivers'
                        ? 'Nenhum motorista com acesso ao portal/app encontrado para os filtros selecionados.'
                        : 'Nenhum operador encontrado para os filtros selecionados.'}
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
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Tipo</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Usuário</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Perfil</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Evento</th>
                <th className="px-4 py-2.5 text-left font-bold text-slate-500 uppercase">Dispositivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredLogs.map(log => {
                const cat = log.userCategory || getUserAccessCategory(log.userProfile);
                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap font-mono font-semibold text-slate-700 dark:text-slate-200">
                      {formatDateTime(log.timestamp)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {renderCategoryBadge(cat)}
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
                );
              })}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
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
