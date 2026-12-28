import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  History,
  X,
  Search,
  RefreshCw,
  Download,
  User as UserIcon,
  ArrowRight,
  Clock,
  Filter,
  Loader2,
  FileText,
} from 'lucide-react';
import {
  fetchFinancialAuditLogs,
  getLocalFinancialAuditLogs,
  subscribeToFinancialAuditLogs,
  FINANCIAL_AUDIT_MODULE_META,
  FINANCIAL_AUDIT_ACTION_META,
  type FinancialAuditLogEntry,
  type FinancialAuditModule,
  type FinancialAuditActionType,
} from '../../services/financialAuditLogService';
import type { User } from '../../types';

interface FinancialAuditLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultModule?: FinancialAuditModule | 'all';
  defaultAction?: FinancialAuditActionType | 'all';
  initialSearch?: string;
  users?: User[];
  title?: string;
}

const ALL_MODULES: FinancialAuditModule[] = [
  'payables',
  'receivables',
  'result-1',
  'result-2',
  'result-3',
  'control-shipments',
  'control-fiscal',
  'control-banking',
  'treasury',
];

const ALL_ACTIONS: FinancialAuditActionType[] = [
  'create',
  'update',
  'payment',
  'reopen',
  'delete',
  'import',
  'reconcile',
  'attachment',
];

const formatDateTimeBr = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

export const FinancialAuditLogModal: React.FC<FinancialAuditLogModalProps> = ({
  isOpen,
  onClose,
  defaultModule = 'all',
  defaultAction = 'all',
  initialSearch = '',
  users = [],
  title,
}) => {
  const [entries, setEntries] = useState<FinancialAuditLogEntry[]>(() => getLocalFinancialAuditLogs());
  const [isLoading, setIsLoading] = useState(false);
  const [moduleFilter, setModuleFilter] = useState<FinancialAuditModule | 'all'>(defaultModule);
  const [actionFilter, setActionFilter] = useState<FinancialAuditActionType | 'all'>(defaultAction);
  const [userFilter, setUserFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [visibleCount, setVisibleCount] = useState(40);

  useEffect(() => {
    if (isOpen) {
      setModuleFilter(defaultModule);
      setActionFilter(defaultAction);
      setSearchTerm(initialSearch);
      setVisibleCount(40);
      setIsLoading(true);
      fetchFinancialAuditLogs()
        .then(setEntries)
        .finally(() => setIsLoading(false));
    }
  }, [isOpen, defaultModule, defaultAction, initialSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = subscribeToFinancialAuditLogs(setEntries);
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      unsub();
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen, onClose]);

  const userNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users || []) {
      if (u?.id && u?.name) m.set(u.id, u.name);
    }
    return m;
  }, [users]);

  const resolveDisplayUser = (entry: FinancialAuditLogEntry) => {
    if (entry.userName && entry.userName !== 'Sistema / Operador') return entry.userName;
    if (entry.userId && userNameMap.has(entry.userId)) return userNameMap.get(entry.userId)!;
    return entry.userName || 'Sistema';
  };

  const countByModule = useMemo(() => {
    const counts: Record<string, number> = { all: entries.length };
    for (const m of ALL_MODULES) counts[m] = 0;
    for (const e of entries) {
      if (counts[e.module] !== undefined) counts[e.module] += 1;
    }
    return counts;
  }, [entries]);

  const uniqueUsersInLogs = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of entries) {
      const name = resolveDisplayUser(e);
      if (name) map.set(name, name);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [entries, userNameMap]);

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries.filter(e => {
      if (moduleFilter !== 'all' && e.module !== moduleFilter) return false;
      if (actionFilter !== 'all' && e.action !== actionFilter) return false;
      if (userFilter !== 'all' && resolveDisplayUser(e) !== userFilter) return false;

      if (startDate || endDate) {
        const ymd = (e.timestamp || '').slice(0, 10);
        if (startDate && ymd < startDate) return false;
        if (endDate && ymd > endDate) return false;
      }

      if (q) {
        const haystack = [
          resolveDisplayUser(e),
          e.description,
          e.entityLabel,
          e.fieldName,
          e.previousValue,
          e.newValue,
          FINANCIAL_AUDIT_MODULE_META[e.module]?.label,
          FINANCIAL_AUDIT_ACTION_META[e.action]?.label,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [entries, moduleFilter, actionFilter, userFilter, startDate, endDate, searchTerm, userNameMap]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const handleRefresh = async () => {
    setIsLoading(true);
    try {
      const fresh = await fetchFinancialAuditLogs();
      setEntries(fresh);
    } finally {
      setIsLoading(false);
    }
  };

  const handleExportCsv = () => {
    const esc = (v?: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Data/Hora',
      'Módulo',
      'Ação',
      'Usuário',
      'Perfil',
      'Registro',
      'Campo',
      'Valor Anterior',
      'Novo Valor',
      'Descrição',
    ];
    const rows = filteredEntries.map(e => [
      esc(formatDateTimeBr(e.timestamp)),
      esc(FINANCIAL_AUDIT_MODULE_META[e.module]?.label || e.module),
      esc(FINANCIAL_AUDIT_ACTION_META[e.action]?.label || e.action),
      esc(resolveDisplayUser(e)),
      esc(e.userRole || ''),
      esc(e.entityLabel || ''),
      esc(e.fieldName || ''),
      esc(e.previousValue || ''),
      esc(e.newValue || ''),
      esc(e.description),
    ]);
    const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `log_alteracoes_financeiro_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const modalHeading =
    title ||
    (moduleFilter === 'all'
      ? 'Log de Alterações — Módulo Financeiro'
      : `Log de Alterações — ${FINANCIAL_AUDIT_MODULE_META[moduleFilter]?.label || 'Financeiro'}`);

  return createPortal(
    <div
      className="fixed inset-0 z-[999999] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 text-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black tracking-tight truncate">{modalHeading}</h2>
              <p className="text-xs text-slate-300 truncate">
                Auditoria em tempo real de criações, edições, baixas, reaberturas, importações e exclusões do Financeiro
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
              title="Sincronizar registros mais recentes da nuvem"
            >
              {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredEntries.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition-colors cursor-pointer disabled:opacity-40"
              title="Exportar log filtrado em CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exportar CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/10 hover:bg-rose-600 text-slate-200 hover:text-white transition-colors cursor-pointer"
              title="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Pills de Módulos do Financeiro */}
        <div className="px-5 py-2.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setModuleFilter('all');
              setVisibleCount(40);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
              moduleFilter === 'all'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
            }`}
          >
            <span>Todos</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${moduleFilter === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>
              {countByModule.all || 0}
            </span>
          </button>

          {ALL_MODULES.map(mod => {
            const meta = FINANCIAL_AUDIT_MODULE_META[mod];
            const active = moduleFilter === mod;
            const cnt = countByModule[mod] || 0;
            return (
              <button
                key={mod}
                type="button"
                onClick={() => {
                  setModuleFilter(mod);
                  setVisibleCount(40);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer border ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-500 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                }`}
              >
                <span>{meta.shortLabel}</span>
                {cnt > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>
                    {cnt}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Barra de Filtros */}
        <div className="px-5 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Buscar por usuário, fatura, CT-e, conta, campo ou valor..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={actionFilter}
            onChange={e => setActionFilter(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 outline-none cursor-pointer"
          >
            <option value="all">Todas as Ações</option>
            {ALL_ACTIONS.map(a => (
              <option key={a} value={a}>
                {FINANCIAL_AUDIT_ACTION_META[a].label}
              </option>
            ))}
          </select>

          <select
            value={userFilter}
            onChange={e => setUserFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 outline-none cursor-pointer max-w-[180px]"
          >
            <option value="all">Todos os Usuários</option>
            {uniqueUsersInLogs.map(u => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="px-2 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 outline-none"
              title="Data inicial"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="px-2 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 outline-none"
              title="Data final"
            />
          </div>

          {(searchTerm || actionFilter !== 'all' || userFilter !== 'all' || startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setActionFilter('all');
                setUserFilter('all');
                setStartDate('');
                setEndDate('');
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-500/15 hover:bg-rose-500 text-rose-600 dark:text-rose-300 hover:text-white border border-rose-500/30 transition-colors cursor-pointer"
            >
              Limpar
            </button>
          )}
        </div>

        {/* Timeline de Logs */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/30">
          {filteredEntries.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <History className="w-10 h-10 mx-auto mb-2.5 opacity-35" />
              <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
                Nenhuma alteração registrada neste filtro ainda.
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                Todas as criações, edições, baixas, reaberturas, importações, anexos e exclusões feitas no Financeiro passarão a aparecer aqui automaticamente com usuário, data/hora e valores alterados.
              </p>
            </div>
          ) : (
            <>
              {visibleEntries.map(entry => {
                const modMeta = FINANCIAL_AUDIT_MODULE_META[entry.module] || {
                  label: entry.module,
                  shortLabel: entry.module,
                  badgeClass: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
                };
                const actMeta = FINANCIAL_AUDIT_ACTION_META[entry.action] || {
                  label: entry.action,
                  badgeClass: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
                };
                const hasDiff =
                  (entry.previousValue !== undefined && entry.previousValue !== '') ||
                  (entry.newValue !== undefined && entry.newValue !== '');

                return (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xs hover:border-indigo-400/50 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border ${modMeta.badgeClass}`}>
                          {modMeta.shortLabel}
                        </span>
                        <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${actMeta.badgeClass}`}>
                          {actMeta.label}
                        </span>
                        {entry.entityLabel && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[10px] font-bold border border-slate-200 dark:border-slate-700">
                            <FileText className="w-2.5 h-2.5 opacity-70" />
                            {entry.entityLabel}
                          </span>
                        )}
                        {entry.fieldName && (
                          <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                            • {entry.fieldName}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200">
                          <UserIcon className="w-3 h-3 text-indigo-500" />
                          {resolveDisplayUser(entry)}
                          {entry.userRole && (
                            <span className="text-[10px] font-normal text-slate-400">({entry.userRole})</span>
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                          <Clock className="w-3 h-3 opacity-70" />
                          {formatDateTimeBr(entry.timestamp)}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-200 leading-relaxed">
                      {entry.description}
                    </p>

                    {hasDiff && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono bg-slate-50 dark:bg-slate-950/70 px-2.5 py-1.5 rounded-xl border border-slate-200/70 dark:border-slate-800">
                        {entry.previousValue !== undefined && entry.previousValue !== '' && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-300 line-through">
                            {entry.previousValue}
                          </span>
                        )}
                        {entry.previousValue !== undefined &&
                          entry.previousValue !== '' &&
                          entry.newValue !== undefined &&
                          entry.newValue !== '' && (
                            <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                        {entry.newValue !== undefined && entry.newValue !== '' && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                            {entry.newValue}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {visibleCount < filteredEntries.length && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount(prev => prev + 40)}
                    className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    Carregar mais ({filteredEntries.length - visibleCount} restantes)
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <div className="flex items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-indigo-500" />
            <span>
              Exibindo <strong className="text-slate-800 dark:text-white">{visibleEntries.length}</strong> de{' '}
              <strong className="text-slate-800 dark:text-white">{filteredEntries.length}</strong> registro(s)
              {filteredEntries.length !== entries.length && ` (total no histórico: ${entries.length})`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

interface FinancialAuditLogButtonProps {
  module?: FinancialAuditModule | 'all';
  defaultAction?: FinancialAuditActionType | 'all';
  initialSearch?: string;
  title?: string;
  users?: User[];
  variant?: 'default' | 'header' | 'compact' | 'icon';
  className?: string;
  label?: string;
}

/**
 * Botão reutilizável "Log de Alterações" para embutir em cada aba/campo do Módulo Financeiro.
 * Abre o modal já filtrado na aba/campo correspondente (com opção de alternar para todos os módulos).
 */
export const FinancialAuditLogButton: React.FC<FinancialAuditLogButtonProps> = ({
  module = 'all',
  defaultAction = 'all',
  initialSearch = '',
  title,
  users = [],
  variant = 'default',
  className = '',
  label = 'Log de Alterações',
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const btnClasses =
    variant === 'icon'
      ? 'inline-flex items-center justify-center p-1 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-500/10 transition-colors cursor-pointer shrink-0'
      : variant === 'header'
      ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-sm transition-all cursor-pointer active:scale-95 whitespace-nowrap'
      : variant === 'compact'
      ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white dark:bg-slate-800 dark:hover:bg-indigo-600 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer whitespace-nowrap'
      : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white dark:bg-slate-800 dark:hover:bg-indigo-600 dark:text-slate-200 border border-slate-300 dark:border-slate-700 shadow-2xs transition-all cursor-pointer active:scale-95 whitespace-nowrap';

  return (
    <>
      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          setIsOpen(true);
        }}
        className={`${btnClasses} ${className}`}
        title={
          title ||
          (module === 'all'
            ? 'Abrir Log de Alterações completo do Módulo Financeiro'
            : `Abrir Log de Alterações de ${FINANCIAL_AUDIT_MODULE_META[module]?.label || 'Financeiro'}`)
        }
      >
        <History className={variant === 'icon' ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
        {variant !== 'icon' && <span>{label}</span>}
      </button>

      {isOpen && (
        <FinancialAuditLogModal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          defaultModule={module}
          defaultAction={defaultAction}
          initialSearch={initialSearch}
          title={title}
          users={users}
        />
      )}
    </>
  );
};
