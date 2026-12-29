import React, { useState, useMemo, useEffect, useCallback } from 'react';
import type {
  Shipment,
  Cargo,
  Client,
  FinancialTransaction,
  FinancialInvoice,
  User,
  Branch,
} from '../../types';
import { ShipmentStatus, FinancialTransactionStatus, UserProfile, RISK_QUERY_COST_MAP } from '../../types';
import type { StayRecord } from '../../utils/toolStorage';
import {
  getShipmentEffectiveDate,
  parseDateToYmd,
  toLocalYmd,
  getShipmentCte,
  getShipmentCteCount,
  isShipmentFaturado,
  isCteApplicableForStatus,
  isStayForShipment,
  StandardPeriodFilter,
  getStandardPeriodRange,
} from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import {
  calculateTacTaxDeductions,
  getShipmentPixAdvanceAndBalance,
  isDriverFreightPlusToll,
  isShipment100PercentAdvance,
} from '../../utils/freightCalculation';
import { calculateShipmentExpenses } from '../../utils/operationalExpensesCalculator';
import { resolveTranscunhaBranch } from './ControlShipmentsTab';
import {
  fetchSecondResultConfig,
  getLocalSecondResultConfig,
  type SecondResultPersistedConfig,
} from '../../services/secondResultService';
import {
  fetchTreasuryConfig,
  getLocalTreasuryConfig,
  saveTreasuryConfig,
  subscribeToTreasuryConfig,
  resolveTreasuryBankAccountId,
  applyStatementToTreasuryConfig,
  type ApplyStatementParams,
  type TreasuryManagementConfig,
  type TreasuryBankAccountItem,
} from '../../services/treasuryManagementService';
import {
  financialInvoiceService,
  subscribeToFinancialInvoices,
} from '../../services/financialInvoiceService';
import {
  fetchRemoteReceivablesState,
  getLocalReceivablesState,
  subscribeToReceivablesUpdates,
  resolveReceivableDocs,
  classifyReceivableBillingBucket,
  formatAtuaPortadorLabel,
  resolveReceivableControlStatus,
  findReceivableRecord,
  resolveReceivableStatusOverride,
  resolveReceivablePaymentDate,
  isGroupedAtuaReceivable,
  getReceivableRecordCtes,
  getAuthoritativeAtuaExcelCutoffDate,
  areReceivablePartiesCompatible,
  extractNormalizedCtes,
  getLocalTodayYmd,
  normalizeDateToYmd,
  type ReceivableInvoiceRecord,
} from '../../services/receivablesCloudService';
import {
  Landmark,
  Wallet,
  CreditCard,
  Calendar,
  TrendingUp,
  TrendingDown,
  ArrowUpCircle,
  ArrowDownCircle,
  AlertTriangle,
  CheckCircle2,
  Pencil,
  Check,
  X,
  Plus,
  Trash2,
  FileCheck2,
  Search,
  ExternalLink,
  Receipt,
  Building2,
  ShieldCheck,
  Scale,
  RefreshCw,
  Paperclip,
  Download,
  History,
  Clock,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  List,
} from 'lucide-react';
import { BankStatementSyncCard } from './BankStatementSyncCard';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import {
  recordFinancialAuditLog,
  formatBrlAudit,
  fetchFinancialAuditLogs,
  getLocalFinancialAuditLogs,
  subscribeToFinancialAuditLogs,
  FINANCIAL_AUDIT_ACTION_META,
  FINANCIAL_AUDIT_MODULE_META,
  type FinancialAuditLogEntry,
} from '../../services/financialAuditLogService';
import {
  generateTreasuryAuditDrawerPdf,
  generateExecutiveResultSectionsPdf,
} from '../../utils/financialBreakdownPdfGenerator';

interface FinancialManagementTabProps {
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  transactions?: FinancialTransaction[];
  users?: User[];
  branches?: Branch[];
  stays?: StayRecord[];
  currentUser?: User | null;
  sharedPeriodFilter?: StandardPeriodFilter;
  sharedCustomStartDate?: string;
  sharedCustomEndDate?: string;
  onSharedPeriodFilterChange?: (val: StandardPeriodFilter) => void;
  onSharedCustomStartDateChange?: (val: string) => void;
  onSharedCustomEndDateChange?: (val: string) => void;
}

interface TreasuryAuditItem {
  id: string;
  source: string;
  party: string;
  description: string;
  date: string;
  status: string;
  amount: number;
  hasReceipt?: boolean;
  receiptUrl?: string;
  bankAccount?: string;
  portador?: string;
  billingBucket?: 'BOLETO' | 'FATURA';
  bankNumber?: string;
}

const fmtCurrency = (val: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

const fmtDateBr = (ymd?: string) => {
  if (!ymd) return '-';
  const clean = ymd.slice(0, 10);
  if (!clean.includes('-')) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};

const LEGACY_MOCK_TX_IDS = new Set(['tx_pay_folha_1', 'tx_pay_ti_2', 'tx_pay_gr_3']);
const isLegacyMockFinancialTx = (t?: FinancialTransaction | null): boolean => {
  if (!t || !t.id) return false;
  if (LEGACY_MOCK_TX_IDS.has(t.id)) return true;
  if (t.id.startsWith('tx_pay_ship_') || t.id.startsWith('tx_rec_ship_')) return true;
  return false;
};

const hasDocUrl = (val: unknown): string | undefined => {
  if (!val) return undefined;
  if (typeof val === 'string' && val.trim() && val.trim() !== '-') return val.trim();
  if (Array.isArray(val) && val.length > 0) {
    const first = val[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (first && typeof first === 'object' && typeof (first as any).url === 'string') {
      return (first as any).url.trim();
    }
  }
  return undefined;
};

export const FinancialManagementTab: React.FC<FinancialManagementTabProps> = ({
  shipments = [],
  cargos = [],
  clients = [],
  transactions = [],
  users = [],
  branches = [],
  stays = [],
  currentUser,
  sharedPeriodFilter,
  sharedCustomStartDate,
  sharedCustomEndDate,
  onSharedPeriodFilterChange,
  onSharedCustomStartDateChange,
  onSharedCustomEndDateChange,
}) => {
  // Período sincronizado com filtro global do Financeiro
  const [localPeriodFilter, setLocalPeriodFilter] = useState<StandardPeriodFilter>(sharedPeriodFilter ?? 'mes');
  const [localCustomStartDate, setLocalCustomStartDate] = useState<string>(() => {
    if (sharedCustomStartDate) return sharedCustomStartDate;
    const now = new Date();
    return toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [localCustomEndDate, setLocalCustomEndDate] = useState<string>(() => sharedCustomEndDate || toLocalYmd(new Date()));

  const periodFilter = sharedPeriodFilter ?? localPeriodFilter;
  const customStartDate = sharedCustomStartDate ?? localCustomStartDate;
  const customEndDate = sharedCustomEndDate ?? localCustomEndDate;

  const setPeriodFilter = (val: StandardPeriodFilter) => {
    setLocalPeriodFilter(val);
    onSharedPeriodFilterChange?.(val);
  };
  const setCustomStartDate = (val: string) => {
    setLocalCustomStartDate(val);
    onSharedCustomStartDateChange?.(val);
  };
  const setCustomEndDate = (val: string) => {
    setLocalCustomEndDate(val);
    onSharedCustomEndDateChange?.(val);
  };

  // Filtro por Empresa / CNPJ
  const [selectedCnpj, setSelectedCnpj] = useState<string>('all');

  // Config persistida da Tesouraria (contas bancárias, limites, rótulos, toggle fatura) e do 2º Resultado
  const [config, setConfig] = useState<TreasuryManagementConfig>(() => getLocalTreasuryConfig());
  const [secondResultConfig, setSecondResultConfig] = useState<SecondResultPersistedConfig>(() =>
    getLocalSecondResultConfig()
  );
  const [invoices, setInvoices] = useState<FinancialInvoice[]>([]);
  const [receivablesMap, setReceivablesMap] = useState<Record<string, ReceivableInvoiceRecord>>(() => getLocalReceivablesState().invoicesMap);
  const [receivablesStatusOverrides, setReceivablesStatusOverrides] = useState<Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>>(() => getLocalReceivablesState().statusOverrides);
  const [receivablesPaymentDates, setReceivablesPaymentDates] = useState<Record<string, string>>(() => getLocalReceivablesState().paymentDates || {});
  const [isSyncing, setIsSyncing] = useState(false);

  // Edição inline de rótulos (ícone de lápis)
  const [editingLabelKey, setEditingLabelKey] = useState<string | null>(null);
  const [editingLabelValue, setEditingLabelValue] = useState<string>('');

  // Edição inline de saldos bancários e limites
  const [editingBalanceId, setEditingBalanceId] = useState<string | null>(null);
  const [editingBalanceVal, setEditingBalanceVal] = useState<string>('');
  const [isAddingBank, setIsAddingBank] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [newBankBalance, setNewBankBalance] = useState('');

  // Drawer analítico lateral
  const [auditDrawer, setAuditDrawer] = useState<{
    title: string;
    subtitle: string;
    tone: 'emerald' | 'rose' | 'blue' | 'amber' | 'slate';
    items: TreasuryAuditItem[];
  } | null>(null);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [drawerBucketFilter, setDrawerBucketFilter] = useState<'all' | 'BOLETO' | 'FATURA'>('all');

  // Histórico ao vivo de Log de Alterações exibido na Gestão Financeira
  const [recentAuditLogs, setRecentAuditLogs] = useState<FinancialAuditLogEntry[]>(() =>
    getLocalFinancialAuditLogs()
  );
  const [auditFeedScope, setAuditFeedScope] = useState<'treasury' | 'all'>('treasury');
  const [isAuditFeedExpanded, setIsAuditFeedExpanded] = useState<boolean>(true);

  const loadAllTreasuryData = useCallback(async () => {
    setIsSyncing(true);
    try {
      const [cfg, srCfg, invs, recRes, logs] = await Promise.all([
        fetchTreasuryConfig(),
        fetchSecondResultConfig(),
        financialInvoiceService.getInvoices(users),
        fetchRemoteReceivablesState(),
        fetchFinancialAuditLogs(),
      ]);
      setConfig(cfg);
      setSecondResultConfig(srCfg);
      setInvoices(Array.isArray(invs) ? invs : []);
      setRecentAuditLogs(Array.isArray(logs) ? logs : []);
      if (recRes.ok && recRes.state) {
        setReceivablesMap(recRes.state.invoicesMap || {});
        setReceivablesStatusOverrides(recRes.state.statusOverrides || {});
        setReceivablesPaymentDates(recRes.state.paymentDates || {});
      }
    } catch (err) {
      console.warn('[Gestão Financeira] Erro ao sincronizar dados:', err);
    } finally {
      setIsSyncing(false);
    }
  }, [users]);

  useEffect(() => {
    loadAllTreasuryData();
    const unsubTreasury = subscribeToTreasuryConfig(() => {
      fetchTreasuryConfig().then(setConfig);
    });
    const unsubAudit = subscribeToFinancialAuditLogs(setRecentAuditLogs);
    const unsubInvoices = subscribeToFinancialInvoices(() => {
      financialInvoiceService.getInvoices(users).then(list => setInvoices(Array.isArray(list) ? list : []));
    });
    const unsubReceivables = subscribeToReceivablesUpdates((incoming) => {
      if (incoming) {
        setReceivablesMap(incoming.invoicesMap || {});
        setReceivablesStatusOverrides(incoming.statusOverrides || {});
        setReceivablesPaymentDates(incoming.paymentDates || {});
      } else {
        fetchRemoteReceivablesState().then(recRes => {
          if (recRes.ok && recRes.state) {
            setReceivablesMap(recRes.state.invoicesMap || {});
            setReceivablesStatusOverrides(recRes.state.statusOverrides || {});
            setReceivablesPaymentDates(recRes.state.paymentDates || {});
          }
        });
      }
    });
    return () => {
      unsubTreasury();
      unsubAudit();
      unsubInvoices();
      unsubReceivables();
    };
  }, [loadAllTreasuryData, users]);

  const persistConfig = useCallback((next: TreasuryManagementConfig) => {
    setConfig(next);
    saveTreasuryConfig(next);
  }, []);

  // Helpers de edição de rótulos (ícone de lápis)
  const getLabel = (key: string, defaultLabel: string) => config.cardLabels[key] || defaultLabel;

  const startEditLabel = (key: string, defaultLabel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingLabelKey(key);
    setEditingLabelValue(getLabel(key, defaultLabel));
  };

  const commitEditLabel = (key: string, defaultLabel?: string) => {
    const trimmed = editingLabelValue.trim();
    const bankMatch = config.bankAccounts.find(b => b.id === key);
    const limitMatch = config.creditLimits.find(l => l.id === key);
    const prevVal = config.cardLabels?.[key] || bankMatch?.name || limitMatch?.name || defaultLabel || key;
    const nextVal = trimmed || defaultLabel || prevVal;

    if (nextVal === prevVal) {
      setEditingLabelKey(null);
      return;
    }

    const nextLabels = { ...(config.cardLabels || {}) };
    if (trimmed) nextLabels[key] = trimmed;
    else delete nextLabels[key];

    // Se for conta bancária ou limite, sincroniza também o nome na lista
    const nextBanks = config.bankAccounts.map(b => (b.id === key && trimmed ? { ...b, name: trimmed } : b));
    const nextLimits = config.creditLimits.map(l => (l.id === key && trimmed ? { ...l, name: trimmed } : l));

    persistConfig({
      ...config,
      bankAccounts: nextBanks,
      creditLimits: nextLimits,
      cardLabels: nextLabels,
    });
    const fieldLabel = bankMatch
      ? 'Nome da Conta Bancária'
      : limitMatch
      ? 'Nome do Limite de Crédito'
      : 'Rótulo do Card (Saídas Efetivadas)';
    recordFinancialAuditLog({
      module: 'treasury',
      action: 'update',
      user: currentUser,
      entityLabel: nextVal,
      fieldName: fieldLabel,
      previousValue: prevVal,
      newValue: nextVal,
      description: `Renomeou ${fieldLabel.toLowerCase()} de "${prevVal}" para "${nextVal}" na Gestão Financeira / Tesouraria.`,
    });
    setEditingLabelKey(null);
  };

  const renderEditableLabel = (key: string, defaultLabel: string, className = '') => {
    const current = getLabel(key, defaultLabel);
    if (editingLabelKey === key) {
      return (
        <span className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
          <input
            type="text"
            value={editingLabelValue}
            onChange={e => setEditingLabelValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') commitEditLabel(key, defaultLabel);
              if (e.key === 'Escape') setEditingLabelKey(null);
            }}
            autoFocus
            className="w-32 sm:w-40 px-1.5 py-0.5 text-[11px] font-bold rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => commitEditLabel(key, defaultLabel)}
            className="p-0.5 text-emerald-500 hover:text-emerald-400 cursor-pointer"
            title="Salvar título"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setEditingLabelKey(null)}
            className="p-0.5 text-rose-500 hover:text-rose-400 cursor-pointer"
            title="Cancelar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </span>
      );
    }
    return (
      <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
        <span className="truncate">{current}</span>
        <button
          type="button"
          onClick={e => startEditLabel(key, defaultLabel, e)}
          className="opacity-45 hover:opacity-100 text-slate-400 hover:text-indigo-400 transition-opacity cursor-pointer shrink-0"
          title={`Renomear "${current}"`}
        >
          <Pencil className="w-3 h-3" />
        </button>
      </span>
    );
  };

  // Salvar edição de saldo bancário ou limite
  const commitBalanceEdit = (id: string, kind: 'bank' | 'limit') => {
    const parsed = parseFloat(editingBalanceVal.replace(',', '.'));
    const safeVal = isNaN(parsed) ? 0 : Number(parsed.toFixed(2));
    if (kind === 'bank') {
      const target = config.bankAccounts.find(b => b.id === id);
      const prevBal = Number(target?.balance || 0);
      if (target && Math.abs(safeVal - prevBal) < 0.005) {
        setEditingBalanceId(null);
        return;
      }
      const label = target ? (config.cardLabels?.[target.id] || target.name) : id;
      const delta = Number((safeVal - prevBal).toFixed(2));
      persistConfig({
        ...config,
        bankAccounts: config.bankAccounts.map(b => (b.id === id ? { ...b, balance: safeVal } : b)),
      });
      recordFinancialAuditLog({
        module: 'treasury',
        action: 'update',
        user: currentUser,
        entityLabel: label,
        fieldName: 'Saldo Bancário',
        previousValue: formatBrlAudit(prevBal),
        newValue: formatBrlAudit(safeVal),
        description: `Editou saldo da conta "${label}" na Tesouraria: ${formatBrlAudit(prevBal)} → ${formatBrlAudit(safeVal)} (${delta >= 0 ? '+' : ''}${formatBrlAudit(delta)}).`,
      });
    } else {
      const target = config.creditLimits.find(l => l.id === id);
      const prevLim = Number(target?.limitValue || 0);
      if (target && Math.abs(safeVal - prevLim) < 0.005) {
        setEditingBalanceId(null);
        return;
      }
      const label = target ? (config.cardLabels?.[target.id] || target.name) : id;
      const delta = Number((safeVal - prevLim).toFixed(2));
      persistConfig({
        ...config,
        creditLimits: config.creditLimits.map(l => (l.id === id ? { ...l, limitValue: safeVal } : l)),
      });
      recordFinancialAuditLog({
        module: 'treasury',
        action: 'update',
        user: currentUser,
        entityLabel: label,
        fieldName: 'Limite de Crédito',
        previousValue: formatBrlAudit(prevLim),
        newValue: formatBrlAudit(safeVal),
        description: `Editou limite de crédito "${label}" na Tesouraria: ${formatBrlAudit(prevLim)} → ${formatBrlAudit(safeVal)} (${delta >= 0 ? '+' : ''}${formatBrlAudit(delta)}).`,
      });
    }
    setEditingBalanceId(null);
  };

  const handleToggleFaturaAtualizada = (e: React.MouseEvent) => {
    e.stopPropagation();
    const prev = Boolean(config.faturaAtualizada);
    const next = !prev;
    persistConfig({ ...config, faturaAtualizada: next });
    recordFinancialAuditLog({
      module: 'treasury',
      action: 'update',
      user: currentUser,
      entityLabel: 'A Receber (Faturas)',
      fieldName: 'Status Fatura Atualizada',
      previousValue: prev ? 'Sim' : 'Não',
      newValue: next ? 'Sim' : 'Não',
      description: `Alterou indicador "Fatura Atualizada" em Contas a Receber da Tesouraria: ${prev ? 'Sim' : 'Não'} → ${next ? 'Sim' : 'Não'}.`,
    });
  };

  const handleAddBankAccount = () => {
    const name = newBankName.trim();
    if (!name) return;
    const bal = parseFloat(newBankBalance.replace(',', '.'));
    const nextItem: TreasuryBankAccountItem = {
      id: `bank_${Date.now()}`,
      name,
      balance: isNaN(bal) ? 0 : Number(bal.toFixed(2)),
    };
    persistConfig({
      ...config,
      bankAccounts: [...config.bankAccounts, nextItem],
    });
    recordFinancialAuditLog({
      module: 'treasury',
      action: 'create',
      user: currentUser,
      entityLabel: name,
      fieldName: 'Conta Bancária',
      newValue: formatBrlAudit(nextItem.balance),
      description: `Adicionou conta bancária "${name}" na Tesouraria com saldo inicial ${formatBrlAudit(nextItem.balance)}.`,
    });
    setNewBankName('');
    setNewBankBalance('');
    setIsAddingBank(false);
  };

  const handleRemoveBankAccount = (id: string) => {
    if (config.bankAccounts.length <= 1) return;
    const target = config.bankAccounts.find(b => b.id === id);
    const label = target ? (config.cardLabels?.[target.id] || target.name) : id;
    persistConfig({
      ...config,
      bankAccounts: config.bankAccounts.filter(b => b.id !== id),
    });
    recordFinancialAuditLog({
      module: 'treasury',
      action: 'delete',
      user: currentUser,
      entityLabel: label,
      fieldName: 'Conta Bancária',
      previousValue: target ? formatBrlAudit(target.balance) : undefined,
      description: `Removeu conta bancária "${label}" da Tesouraria.`,
    });
  };

  const handleApplySyncedStatement = useCallback(
    (params: ApplyStatementParams) => {
      const prevAcc = config.bankAccounts.find(b => b.id === params.accountId);
      const label = prevAcc ? (config.cardLabels?.[prevAcc.id] || prevAcc.name) : (params.newBankNameIfCreated || 'Nova Conta');
      const prevBal = prevAcc ? Number(prevAcc.balance || 0) : 0;
      const delta = Number((params.newBalance - prevBal).toFixed(2));
      const metaParts = [
        params.statementDate ? `Data extrato: ${fmtDateBr(params.statementDate)}` : '',
        params.agency || params.accountNumber ? `Ag ${params.agency || '-'} / Cc ${params.accountNumber || '-'}` : '',
      ].filter(Boolean);
      persistConfig(applyStatementToTreasuryConfig(config, params));
      recordFinancialAuditLog({
        module: 'treasury',
        action: prevAcc ? 'attachment' : 'create',
        user: currentUser,
        entityLabel: label,
        fieldName: 'Extrato Bancário',
        previousValue: prevAcc ? formatBrlAudit(prevBal) : undefined,
        newValue: formatBrlAudit(params.newBalance),
        description: `${prevAcc ? 'Sincronizou extrato' : 'Criou conta via extrato'} "${params.statementFileName}" na conta "${label}" (Tesouraria): ${prevAcc ? `${formatBrlAudit(prevBal)} → ` : ''}${formatBrlAudit(params.newBalance)}${prevAcc ? ` (${delta >= 0 ? '+' : ''}${formatBrlAudit(delta)})` : ''}${metaParts.length ? ` • ${metaParts.join(' • ')}` : ''}.`,
      });
    },
    [config, persistConfig, currentUser]
  );

  const [statementPanelAccId, setStatementPanelAccId] = useState<string | null>(null);

  // Intervalos de datas (período atual e mês anterior para o termômetro — alinhado ao cabeçalho do Financeiro)
  const dateInfo = useMemo(() => {
    const now = new Date();
    const todayYmd = getLocalTodayYmd();
    const range = getStandardPeriodRange(periodFilter, customStartDate, customEndDate, now);
    const startDate: string | null = range.startDate;
    const endDate: string | null = range.endDate;

    const anchorDate = startDate || todayYmd;
    const [yStr, mStr] = anchorDate.split('-');
    const yNum = Number(yStr) || now.getFullYear();
    const mNum = Number(mStr) || now.getMonth() + 1;
    const monthKey = `${yNum}-${String(mNum).padStart(2, '0')}`;

    const prevStartObj = new Date(yNum, mNum - 2, 1);
    const prevEndObj = new Date(yNum, mNum - 1, 0);
    const prevStartDate = toLocalYmd(prevStartObj);
    const prevEndDate = toLocalYmd(prevEndObj);
    const prevMonthKey = `${prevStartObj.getFullYear()}-${String(prevStartObj.getMonth() + 1).padStart(2, '0')}`;

    return { todayYmd, startDate, endDate, monthKey, prevStartDate, prevEndDate, prevMonthKey };
  }, [periodFilter, customStartDate, customEndDate]);

  // Cálculos principais da Tesouraria & Fluxo de Caixa Real — 100% sincronizados com Planilha Embarque, Resultado Financeiro, Contas a Receber e Contas a Pagar
  const calc = useMemo(() => {
    const cargoMap = new Map(cargos.map(c => [c.id, c]));
    const clientMap = new Map(clients.map(c => [c.id, c]));
    const shipmentByIdMap = new Map(shipments.map(s => [s.id, s]));
    const { todayYmd, startDate, endDate, monthKey, prevStartDate, prevEndDate, prevMonthKey } = dateInfo;

    const inPeriod = (ymd?: string | null) => {
      if (!startDate && !endDate) return true;
      const d = ymd ? (parseDateToYmd(ymd) || String(ymd).slice(0, 10)) : '';
      if (!d) return false;
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    };

    const inPrevPeriod = (ymd?: string | null) => {
      if (!ymd) return false;
      const d = parseDateToYmd(ymd) || String(ymd).slice(0, 10);
      return d >= prevStartDate && d <= prevEndDate;
    };

    const matchesCnpjFilter = (s: Shipment, cargo?: Cargo) => {
      if (selectedCnpj === 'all') return true;
      const br = resolveTranscunhaBranch(s, cargo, undefined, branches);
      const digits = br.cnpj.replace(/\D/g, '');
      return digits === selectedCnpj;
    };

    const resolveCteUf = (s: Shipment, cargo?: Cargo): 'GO' | 'PR' | 'SP' | 'MG' => {
      const docs: any = s.documents || {};
      const rawKey = String(
        docs.cte_access_key || docs.accessKey || docs.chave_acesso || docs.chaveCte || docs.cteKey || ''
      ).replace(/\D/g, '');
      const keyCnpj = rawKey.length === 44 ? rawKey.substring(6, 20) : '';
      const rawIssuerCnpj = String(
        docs.cte_issuer_cnpj ||
          docs.issuer_cnpj ||
          docs.emitente_cnpj ||
          docs.cte_data?.emitente?.cnpj ||
          docs.emitente?.cnpj ||
          keyCnpj ||
          ''
      ).replace(/\D/g, '');

      if (rawIssuerCnpj === '36203306000435') return 'GO';
      if (rawIssuerCnpj === '36203306000273') return 'SP';
      if (rawIssuerCnpj === '36203306000354') return 'PR';
      if (rawIssuerCnpj === '36203306000192') return 'MG';

      return resolveTranscunhaBranch(s, cargo, undefined, branches).uf;
    };

    const matchesGroupedAtuaCnpj = (rec: ReceivableInvoiceRecord): boolean => {
      if (selectedCnpj === 'all') return true;
      const filialUpper = String(rec.filialName || '').toUpperCase();
      if (filialUpper) {
        if (selectedCnpj === '36203306000435' && (filialUpper.includes('GO') || filialUpper.includes('CATAL'))) return true;
        if (selectedCnpj === '36203306000273' && (filialUpper.includes('SP') || filialUpper.includes('PAULO'))) return true;
        if (selectedCnpj === '36203306000354' && (filialUpper.includes('PR') || filialUpper.includes('PARAN') || filialUpper.includes('CAMBAR'))) return true;
        if (selectedCnpj === '36203306000192' && (filialUpper.includes('MG') || filialUpper.includes('MATRIZ') || filialUpper.includes('MINAS'))) return true;
      }
      const linkedIds = [
        ...(Array.isArray(rec.shipmentIds) ? rec.shipmentIds : []),
        ...(rec.shipmentId ? [rec.shipmentId] : []),
      ];
      for (const sid of linkedIds) {
        const s = shipmentByIdMap.get(sid);
        if (s) {
          const c = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
          if (matchesCnpjFilter(s, c)) return true;
        }
      }
      return false;
    };

    // =========================================================================
    // BLOCO A: Disponibilidade Bancária & Limites
    // =========================================================================
    const totalEmCaixa = Number(
      config.bankAccounts.reduce((sum, b) => sum + (Number(b.balance) || 0), 0).toFixed(2)
    );
    const totalLimites = Number(
      config.creditLimits.reduce((sum, l) => sum + (Number(l.limitValue) || 0), 0).toFixed(2)
    );
    const disponivelTotal = Number((totalEmCaixa + totalLimites).toFixed(2));

    // =========================================================================
    // KPIs de Referência Somente Leitura (100% sincronizados com Planilha Embarque, 1º e 2º Resultado)
    // =========================================================================
    let refFaturamentoBrutoRaw = 0;
    let refCtesCount = 0;
    let refLoadedVehiclesCount = 0;

    // Variáveis de cascata do 2º Resultado (Etapa 1 + Etapa 2) para Lucro Bruto Operacional (Pós-Etapa 2)
    let srDebitoPisCofins = 0;
    let srCreditoPisCofinsPeriodo = 0;
    let srInssPatronal = 0;
    let srInssSestSenatPf = 0;
    let srAdiantamentoLiquido = 0;
    let srSaldoLiquido = 0;
    let srIcmsMgBruto = 0;
    let srIcmsSpBruto = 0;
    let srIcmsGoBruto = 0;
    let srIcmsPrBruto = 0;
    let srPedagio = 0;
    let srSeguroRcv = 0;
    let srSeguroAcidente = 0;
    let srSeguroRoubo = 0;
    let srCiot = 0;
    let srGr = 0;
    let srBonusVeiculo = 0;
    let srPrejuizo = 0;
    let srComissaoAgencias = 0;
    let srComissaoComercial = 0;
    let srComissaoUnidade = 0;
    let srComissaoEmbarcador = 0;
    let srComissaoCliente = 0;
    let srComissaoVendedorExplicit = 0;

    for (const s of shipments) {
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      if (!matchesCnpjFilter(s, cargo)) continue;

      const sDate =
        getShipmentEffectiveDate(s) ||
        (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
        s.createdAt?.split('T')[0] ||
        '';
      if (!inPeriod(sDate)) continue;

      // GR (inclui cancelados/em andamento no período, idêntico ao 2º Resultado)
      const hasRiskInfo =
        Boolean(s.riskQueryType) ||
        Boolean(s.riskReleaseCode) ||
        (s.riskQueryCost !== undefined && s.riskQueryCost !== null && Number(s.riskQueryCost) > 0);
      if (hasRiskInfo) {
        let queryCost = 0;
        if (s.riskQueryCost !== undefined && s.riskQueryCost !== null && Number(s.riskQueryCost) > 0) {
          queryCost = Number(s.riskQueryCost);
        } else if (s.riskQueryType && s.riskQueryType !== 'Pendente de Definição') {
          const qType = String(s.riskQueryType).trim();
          queryCost = RISK_QUERY_COST_MAP[qType] ?? RISK_QUERY_COST_MAP[qType.toLowerCase()] ?? 0;
        } else if (s.riskReleaseCode) {
          queryCost = 6.5;
        }
        srGr += queryCost;
      }

      if (s.status === ShipmentStatus.Cancelado) continue;
      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte) continue;

      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
      const sStays = (stays || []).filter(st => isStayForShipment(st, s));
      const demurrageRev = sStays.reduce((sum, st) => sum + (st.approvedValue || 0), 0);
      const demurragePaid = sStays.reduce((sum, st) => sum + (st.driverPaidValue || 0), 0);

      const baseFreightBruto =
        (s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0)
          ? Number(s.realProfitData.companyFreight)
          : (exp.companyFreight > 0
              ? exp.companyFreight
              : (s.companyFreightRateSnapshot
                  ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0)
                  : (s.driverFreightValue || 0) * 1.15));

      refFaturamentoBrutoRaw += baseFreightBruto;
      refLoadedVehiclesCount += 1;
      refCtesCount += getShipmentCteCount(s);

      const rawToll = Number(
        s.tollValue ??
          (s.realProfitData as any)?.tollValue ??
          (s.documents as any)?.toll_value ??
          (s.documents as any)?.pedagio ??
          0
      );
      const safeToll = !isNaN(rawToll) && rawToll > 0 && rawToll <= 25000 ? rawToll : 0;
      const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
      const isPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
      const tollPaidSeparately = isDriverFreightPlusToll(cargo, isPf ? 'PF' : 'PJ', s);
      const effectiveToll = tollPaidSeparately ? 0 : safeToll;
      srPedagio += effectiveToll;

      srDebitoPisCofins += Number(exp.impostoFederal ?? 0) + Number(exp.stayFederalTaxTotal || 0);
      const autoOrRealCredit = s.realProfitData?.generatedCredit ?? (s.documents as any)?.generated_credit;
      srCreditoPisCofinsPeriodo +=
        autoOrRealCredit !== undefined && Number(autoOrRealCredit) > 0
          ? Number(autoOrRealCredit)
          : Number(exp.generatedCredit || 0);
      srInssPatronal += Number(exp.inssPatronal || 0);

      if (isPf) {
        const driverVal = exp.driverFreight || Number(s.driverFreightValue || 0);
        const tac = calculateTacTaxDeductions(driverVal, effectiveToll);
        srInssSestSenatPf += Number(tac.inss || 0) + Number(tac.sestSenat || 0);
      }

      const { advancePix, balancePix } = getShipmentPixAdvanceAndBalance(s, cargo);
      srAdiantamentoLiquido += advancePix;
      srSaldoLiquido += balancePix;

      const icmsVal = Number(exp.icms || 0);
      const uf = resolveCteUf(s, cargo);
      if (uf === 'GO') srIcmsGoBruto += icmsVal;
      else if (uf === 'PR') srIcmsPrBruto += icmsVal;
      else if (uf === 'SP') srIcmsSpBruto += icmsVal;
      else srIcmsMgBruto += icmsVal;

      srSeguroRcv += 5.0;
      srSeguroAcidente += Number(exp.insuranceAcidente || 0);
      srSeguroRoubo += Number(exp.insuranceRoubo || 0);
      srCiot += Number(exp.ciot || 0);

      const rawExtras = Array.isArray(s.driverExtraPayments) ? s.driverExtraPayments : [];
      for (const extra of rawExtras) {
        if (/b[oô]nus|usina/i.test(String(extra.reason || ''))) {
          srBonusVeiculo += Number(extra.amount || 0);
        }
      }

      const netProfitWithStay = Number((exp.netProfit + (demurrageRev - demurragePaid)).toFixed(2));
      const isNegativeNetProfit = netProfitWithStay < -0.01;
      const lossFromNet = isNegativeNetProfit ? Math.abs(netProfitWithStay) : 0;
      const explicitAddCost = Number(
        s.additionalCostValue ?? s.additionalCost?.value ?? (s.documents as any)?.additional_cost?.value ?? 0
      );
      if (explicitAddCost > 0 || isNegativeNetProfit) {
        srPrejuizo +=
          explicitAddCost > 0 && isNegativeNetProfit
            ? Math.max(explicitAddCost, lossFromNet)
            : isNegativeNetProfit
            ? lossFromNet
            : explicitAddCost;
      }

      const requesterUser = users.find(u => u.id === s.embarcadorId || u.id === s.createdById);
      const isAgenciadorRequester =
        requesterUser?.profile === UserProfile.Agenciador ||
        (requesterUser?.profile as string) === 'Agenciador';
      const isShipperCommEnabled = Boolean(
        s.shipperCommissionEnabled === true ||
          (s.documents as any)?.shipper_commission_enabled === true ||
          s.realProfitData?.shipperCommissionEnabled === true
      );
      const shipperCommRate =
        s.shipperCommissionRatePerTon !== undefined && s.shipperCommissionRatePerTon !== null
          ? Number(s.shipperCommissionRatePerTon)
          : (s.documents as any)?.shipper_commission_rate_per_ton !== undefined &&
            (s.documents as any)?.shipper_commission_rate_per_ton !== null
          ? Number((s.documents as any).shipper_commission_rate_per_ton)
          : s.realProfitData?.shipperCommissionRatePerTon !== undefined &&
            s.realProfitData?.shipperCommissionRatePerTon !== null
          ? Number(s.realProfitData.shipperCommissionRatePerTon)
          : requesterUser?.shipperCommissionRatePerTon || 0;
      const tonnageVal = s.shipmentTonnage || cargo?.totalVolume || 0;
      const shipperCommissionVal =
        isShipperCommEnabled && shipperCommRate > 0 && tonnageVal > 0
          ? Number((shipperCommRate * tonnageVal).toFixed(2))
          : isShipperCommEnabled && s.shipperCommissionValue !== undefined && s.shipperCommissionValue !== null
          ? Number(s.shipperCommissionValue)
          : isShipperCommEnabled &&
            s.realProfitData?.shipperCommission !== undefined &&
            s.realProfitData?.shipperCommission !== null
          ? Number(s.realProfitData.shipperCommission)
          : exp.shipperCommission || 0;

      const isAgencyCommEnabled = Boolean(
        s.agencyCommissionEnabled !== undefined
          ? s.agencyCommissionEnabled
          : (s.documents as any)?.agency_commission_enabled !== undefined
          ? Boolean((s.documents as any).agency_commission_enabled)
          : isAgenciadorRequester
      );
      const effectiveAgencyPercentage =
        s.agencyCommissionPercentage ?? requesterUser?.agencyCommissionPercentage ?? 30;
      const opProfitBeforeAgency = Math.max(0, netProfitWithStay - shipperCommissionVal);
      const agencyCommissionVal =
        isAgencyCommEnabled && opProfitBeforeAgency > 0
          ? Number((opProfitBeforeAgency * (effectiveAgencyPercentage / 100)).toFixed(2))
          : isAgencyCommEnabled && s.agencyCommissionValue !== undefined && s.agencyCommissionValue !== null
          ? Number(s.agencyCommissionValue)
          : exp.agencyCommission || 0;

      srComissaoAgencias += agencyCommissionVal;
      srComissaoComercial += exp.comissaoComercial || s.commercialCommission || 0;
      srComissaoUnidade += baseFreightBruto * 0.0035;
      srComissaoEmbarcador += shipperCommissionVal;
      srComissaoCliente += s.realProfitData?.commission || 0;
      srComissaoVendedorExplicit += exp.salespersonCommission || 0;
    }

    const normalizePersonName = (val?: string) =>
      String(val || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    const isEmbarcadorVehicleUser = (u: User) =>
      u.profile === UserProfile.Embarcador || normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO');
    const embarcadorVehicleRate =
      users
        .filter(u => u.active !== false && isEmbarcadorVehicleUser(u))
        .reduce((sum, u) => {
          const val = Number(u.vehicleCommissionValue || 0);
          if (val > 0) return sum + val;
          if (normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO')) return sum + 3.0;
          return sum;
        }, 0) || 3.0;
    const srComissaoEmbarcadorPorVeiculo = Number((refLoadedVehiclesCount * embarcadorVehicleRate).toFixed(2));
    const unitVehicleCommissionRate = users
      .filter(u => u.active !== false && !isEmbarcadorVehicleUser(u) && u.vehicleCommissionValue !== undefined && Number(u.vehicleCommissionValue) > 0)
      .reduce((sum, u) => sum + Number(u.vehicleCommissionValue || 0), 0);
    const srComissaoPorVeiculoTotal =
      unitVehicleCommissionRate > 0
        ? Number((refLoadedVehiclesCount * unitVehicleCommissionRate).toFixed(2))
        : srComissaoVendedorExplicit;
    const srTotalComissoes =
      srComissaoAgencias +
      srComissaoComercial +
      srComissaoUnidade +
      srComissaoEmbarcador +
      srComissaoEmbarcadorPorVeiculo +
      srComissaoCliente +
      srComissaoPorVeiculoTotal;

    const srSobraMesAnterior =
      periodFilter === 'mes' || periodFilter === 'mes_anterior'
        ? Number(secondResultConfig.pisCofinsCreditCarryoverByMonth?.[prevMonthKey] || 0)
        : 0;
    const srPisCofinsAPagar = Math.max(
      0,
      Number((srDebitoPisCofins - (srCreditoPisCofinsPeriodo + srSobraMesAnterior)).toFixed(2))
    );
    const srTotalIcmsLiquido =
      Number((srIcmsMgBruto * 0.8).toFixed(2)) +
      Number((srIcmsSpBruto * 0.8).toFixed(2)) +
      Number((srIcmsGoBruto * 0.8).toFixed(2)) +
      Number((srIcmsPrBruto * 0.8).toFixed(2));
    const srLucroDepoisImpostos =
      refFaturamentoBrutoRaw -
      srPisCofinsAPagar -
      srInssPatronal -
      srInssSestSenatPf -
      srAdiantamentoLiquido -
      srSaldoLiquido -
      srTotalIcmsLiquido;
    const srSeguroAmbiental =
      secondResultConfig.seguroAmbientalByMonth?.[monthKey] ??
      secondResultConfig.defaultSeguroAmbiental ??
      630;
    const srTotalDespesasOp =
      srPedagio +
      srSeguroRcv +
      srSeguroAcidente +
      srSeguroRoubo +
      srSeguroAmbiental +
      srCiot +
      srGr +
      srBonusVeiculo +
      srPrejuizo +
      srTotalComissoes;

    const refFaturamentoBruto = Number(refFaturamentoBrutoRaw.toFixed(2));
    const refLucroOperacionalEtapa2 = Number((srLucroDepoisImpostos - srTotalDespesasOp).toFixed(2));
    const refMargemOperacionalPercent =
      refFaturamentoBruto > 0 ? (refLucroOperacionalEtapa2 / refFaturamentoBruto) * 100 : 0;

    // =========================================================================
    // BLOCO B: Contas a Receber — 100% sincronizado com o cabeçalho do Financeiro e Contas a Receber (1A -> 1B -> 1C)
    // =========================================================================
    const recBoletoAberto: TreasuryAuditItem[] = [];
    const recFaturaAberto: TreasuryAuditItem[] = [];
    const recBoletoAVencer: TreasuryAuditItem[] = [];
    const recFaturaAVencer: TreasuryAuditItem[] = [];
    const recBoletoVencido: TreasuryAuditItem[] = [];
    const recFaturaVencido: TreasuryAuditItem[] = [];
    const recBoletoPago: TreasuryAuditItem[] = [];
    const recFaturaPago: TreasuryAuditItem[] = [];
    let prevReceivedTotal = 0;

    const countedGroupedIds = new Set<string>();
    const coveredShipmentIds = new Set<string>();
    const coveredCteClientPairs: Array<{ cte: string; clientName?: string; clientCnpj?: string }> = [];
    const atuaExcelCutoffYmd = getAuthoritativeAtuaExcelCutoffDate(receivablesMap);

    // 1A. Títulos Agrupados / Importados do Atua (1:N) — iterados PRIMEIRO para evitar dupla contagem com CT-es legados
    for (const [mapKey, recRecord] of Object.entries(receivablesMap || {})) {
      if (!recRecord || !isGroupedAtuaReceivable(recRecord)) continue;
      const grpId = recRecord.id || mapKey;
      if (countedGroupedIds.has(grpId)) continue;
      countedGroupedIds.add(grpId);

      const recCtes = getReceivableRecordCtes(recRecord);
      recCtes.forEach(c =>
        coveredCteClientPairs.push({ cte: c, clientName: recRecord.clientName, clientCnpj: recRecord.clientCnpj })
      );
      if (Array.isArray(recRecord.shipmentIds)) {
        recRecord.shipmentIds.forEach(sid => coveredShipmentIds.add(sid));
      }
      if (recRecord.shipmentId) coveredShipmentIds.add(recRecord.shipmentId);

      if (!matchesGroupedAtuaCnpj(recRecord)) continue;

      const resolvedDocs = resolveReceivableDocs(recRecord);
      const overrideStatus = resolveReceivableStatusOverride(receivablesStatusOverrides, recRecord);
      const controlStatus = resolveReceivableControlStatus({
        invoice: recRecord,
        statusOverride: overrideStatus,
        todayYmd,
      });
      const isReceived = controlStatus === 'RECEBIDO';
      const paymentDateYmd = normalizeDateToYmd(resolveReceivablePaymentDate(receivablesPaymentDates, recRecord));
      const dueYmd = normalizeDateToYmd(recRecord.dueDate) || normalizeDateToYmd(recRecord.issueDate) || '';
      const issueYmd = normalizeDateToYmd(recRecord.issueDate) || '';
      const refDate = isReceived ? (paymentDateYmd || dueYmd) : dueYmd;
      const amount = isReceived
        ? Number(recRecord.paidAmount && recRecord.paidAmount > 0 ? recRecord.paidAmount : recRecord.amount) || 0
        : Number(recRecord.balanceAmount && recRecord.balanceAmount > 0 ? recRecord.balanceAmount : recRecord.amount) || 0;
      if (amount <= 0) continue;

      const billingBucket = classifyReceivableBillingBucket(recRecord, resolvedDocs);
      const isBoleto = billingBucket === 'BOLETO';
      const portadorLabel = formatAtuaPortadorLabel(recRecord, resolvedDocs);
      const docUrl = resolvedDocs.boletoPdfUrl || resolvedDocs.faturaPdfUrl;
      const ctesCount = recCtes.length;
      const auditEntry: TreasuryAuditItem = {
        id: grpId,
        source: `${recRecord.invoiceNumber || grpId}${ctesCount > 0 ? ` (${ctesCount} CT-e${ctesCount > 1 ? 's' : ''})` : ' (Atua)'}`,
        party: recRecord.clientName || 'Cliente Atua',
        description: `Portador: ${portadorLabel} • ${billingBucket === 'BOLETO' ? 'BOLETO' : 'FATURA (DEPÓSITO)'} • ${recRecord.invoiceNumber || grpId}${recRecord.bankNumber ? ` • Banco: ${recRecord.bankNumber}` : ''}`,
        date: refDate,
        status: controlStatus === 'RECEBIDO' ? 'Recebido' : controlStatus === 'VENCIDO' ? 'Vencido' : 'A Receber',
        amount,
        hasReceipt: Boolean(docUrl),
        receiptUrl: docUrl,
        portador: recRecord.portador || portadorLabel,
        billingBucket,
        bankNumber: recRecord.bankNumber,
      };

      if (isReceived) {
        if (inPeriod(refDate)) {
          if (isBoleto) recBoletoPago.push(auditEntry);
          else recFaturaPago.push(auditEntry);
        } else if (inPrevPeriod(refDate)) {
          prevReceivedTotal += amount;
        }
      } else {
        const countsInUpcoming = controlStatus === 'A RECEBER';
        const countsInOverdue =
          controlStatus === 'VENCIDO' && (!endDate || !refDate || refDate <= endDate);
        if (countsInUpcoming) {
          if (isBoleto) recBoletoAVencer.push(auditEntry);
          else recFaturaAVencer.push(auditEntry);
        }
        if (countsInOverdue) {
          if (isBoleto) recBoletoVencido.push(auditEntry);
          else recFaturaVencido.push(auditEntry);
        }
        if (countsInUpcoming || countsInOverdue) {
          if (isBoleto) recBoletoAberto.push(auditEntry);
          else recFaturaAberto.push(auditEntry);
        }
      }
    }

    // 1B. CT-es de Embarques NÃO cobertos por título agrupado Atua (deduplicação estrita idêntica ao Financeiro)
    // + 2A. Fretes de Motoristas (A Pagar em aberto vs Pago — sincronizado com Planilha Embarque e Contas a Pagar)
    const vencidosBoleto: TreasuryAuditItem[] = [];
    const vencidosFatura: TreasuryAuditItem[] = [];
    const aVencerTodos: TreasuryAuditItem[] = [];

    const outAdiantamentos: TreasuryAuditItem[] = [];
    const outSaldos: TreasuryAuditItem[] = [];
    const outEspecialMotorista: TreasuryAuditItem[] = [];
    const outReformaEstrutura: TreasuryAuditItem[] = [];
    const outImpostosPagos: TreasuryAuditItem[] = [];
    const outDespesasGerais1: TreasuryAuditItem[] = [];
    const outDespesasGerais2: TreasuryAuditItem[] = [];
    const outDespesasGerais3: TreasuryAuditItem[] = [];
    let prevPaidTotal = 0;

    const countedDriverShipmentIds = new Set<string>();

    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      if (!matchesCnpjFilter(s, cargo)) continue;

      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte && !isShipmentFaturado(s)) continue;

      const sDate =
        getShipmentEffectiveDate(s) ||
        (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
        s.createdAt?.split('T')[0] ||
        '';
      const clientObj = cargo?.clientId ? clientMap.get(cargo.clientId) : undefined;
      const clientName =
        (s.documents as any)?.cte_tomador ||
        clientObj?.nomeFantasia ||
        clientObj?.razaoSocial ||
        'Cliente Tomador';
      const tcBranch = resolveTranscunhaBranch(s, cargo, undefined, branches);

      const ton = Number(s.shipmentTonnage) || 0;
      const companyRate = s.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0;
      const companyFreightTotal =
        s.realProfitData?.companyFreight && s.realProfitData.companyFreight > 0
          ? Number(s.realProfitData.companyFreight)
          : (companyRate > 0 ? companyRate * ton : (Number(s.driverFreightValue) || 0) * 1.15);

      const normCtes = extractNormalizedCtes(cteVal);
      const coveredByAuthoritativeCutoff = Boolean(
        atuaExcelCutoffYmd &&
          s.status === ShipmentStatus.Finalizado &&
          sDate &&
          sDate <= atuaExcelCutoffYmd
      );
      const alreadyCoveredByGroup =
        coveredByAuthoritativeCutoff ||
        coveredShipmentIds.has(s.id) ||
        normCtes.some(n =>
          coveredCteClientPairs.some(
            p => p.cte === n && areReceivablePartiesCompatible(p.clientName, p.clientCnpj, clientName, clientObj?.cnpj)
          )
        );

      if (!alreadyCoveredByGroup && companyFreightTotal > 0) {
        const recRecord = findReceivableRecord(receivablesMap, s.id, cteVal, {
          clientName,
          clientCnpj: clientObj?.cnpj,
          expectedAmount: companyFreightTotal,
          filialName: tcBranch.unitName,
        });
        const resolvedDocs = resolveReceivableDocs(recRecord);
        const overrideStatus = resolveReceivableStatusOverride(receivablesStatusOverrides, recRecord, s.id);
        const controlStatus = resolveReceivableControlStatus({
          invoice: recRecord,
          statusOverride: overrideStatus,
          todayYmd,
        });
        const isReceived = controlStatus === 'RECEBIDO';
        const payDateYmd = normalizeDateToYmd(resolveReceivablePaymentDate(receivablesPaymentDates, recRecord, s.id));
        const dueYmd = normalizeDateToYmd(recRecord?.dueDate) || sDate;
        const refDate = isReceived ? (payDateYmd || dueYmd || sDate) : (dueYmd || sDate);
        const amt = recRecord?.amount && recRecord.amount > 0 ? Number(recRecord.amount) : companyFreightTotal;

        const clientMethodUpper = String(clientObj?.paymentMethod || 'BOLETO').toUpperCase();
        const billingBucket: 'BOLETO' | 'FATURA' = resolvedDocs.hasAnyBillingDoc
          ? classifyReceivableBillingBucket(recRecord, resolvedDocs)
          : (!clientMethodUpper.includes('FATURA') && !clientMethodUpper.includes('DEPOSIT') && !clientMethodUpper.includes('TRANSF')) ||
            clientMethodUpper.includes('BOLETO')
          ? 'BOLETO'
          : 'FATURA';
        const isBoleto = billingBucket === 'BOLETO';
        const portadorLabel = recRecord
          ? formatAtuaPortadorLabel(recRecord, resolvedDocs)
          : (isBoleto ? '15 / BOLETO' : '12 / DEPOSIT');
        const docUrl = resolvedDocs.boletoPdfUrl || resolvedDocs.faturaPdfUrl;

        const auditEntry: TreasuryAuditItem = {
          id: s.id,
          source: `CT-e ${cteVal}`,
          party: clientName,
          description: recRecord?.invoiceNumber
            ? `Portador: ${portadorLabel} • ${billingBucket === 'BOLETO' ? 'BOLETO' : 'FATURA (DEPÓSITO)'} • ${recRecord.invoiceNumber}${recRecord.bankNumber ? ` • Banco: ${recRecord.bankNumber}` : ''}`
            : `Portador: ${portadorLabel} • Frete CT-e ${cteVal}`,
          date: refDate,
          status: controlStatus === 'RECEBIDO' ? 'Recebido' : controlStatus === 'VENCIDO' ? 'Vencido' : 'A Receber',
          amount: amt,
          hasReceipt: Boolean(docUrl),
          receiptUrl: docUrl,
          portador: recRecord?.portador || portadorLabel,
          billingBucket,
          bankNumber: recRecord?.bankNumber,
        };

        if (isReceived) {
          if (inPeriod(refDate)) {
            if (isBoleto) recBoletoPago.push(auditEntry);
            else recFaturaPago.push(auditEntry);
          } else if (inPrevPeriod(refDate)) {
            prevReceivedTotal += amt;
          }
        } else {
          const countsInUpcoming = controlStatus === 'A RECEBER';
          const countsInOverdue =
            controlStatus === 'VENCIDO' && (!endDate || !refDate || refDate <= endDate);
          if (countsInUpcoming) {
            if (isBoleto) recBoletoAVencer.push(auditEntry);
            else recFaturaAVencer.push(auditEntry);
          }
          if (countsInOverdue) {
            if (isBoleto) recBoletoVencido.push(auditEntry);
            else recFaturaVencido.push(auditEntry);
          }
          if (countsInUpcoming || countsInOverdue) {
            if (isBoleto) recBoletoAberto.push(auditEntry);
            else recFaturaAberto.push(auditEntry);
          }
        }
      }

      // 2A. Fretes de Motoristas (A Pagar em aberto vs Pago — inclui embarques finalizados / importados da Planilha Embarque!)
      const shipInPeriod = inPeriod(sDate);
      const shipInPrevPeriod = !shipInPeriod && inPrevPeriod(sDate);
      if (!shipInPeriod && !shipInPrevPeriod) continue;

      const offSystemDriverPaid =
        Number(s.offSystemDriverPayment ?? (s.documents as any)?.off_system_driver_payment ?? 0) || 0;
      const isZeroAtuaDriver = Boolean(
        s.driverFreightValue === 0 &&
          (s.isComplementar ||
            (s.documents as any)?.is_complementar ||
            offSystemDriverPaid > 0 ||
            s.driverFreightRateSnapshot === 0)
      );
      const driverRate = isZeroAtuaDriver ? 0 : (s.driverFreightRateSnapshot ?? cargo?.driverFreightValuePerTon ?? 0);
      const driverFreightBase =
        s.driverFreightValue && Number(s.driverFreightValue) > 0
          ? Number(s.driverFreightValue)
          : (driverRate > 0 ? driverRate * ton : 0);
      const driverFreightTotal = Number((driverFreightBase + offSystemDriverPaid).toFixed(2));
      if (driverFreightTotal <= 0) continue;

      if (shipInPeriod) countedDriverShipmentIds.add(s.id);

      const docs: any = s.documents || {};
      const advReceiptUrl =
        hasDocUrl(docs['Comprovante de Adiantamento']) ||
        hasDocUrl(docs.comprovante_adiantamento) ||
        hasDocUrl(docs['Comprovante Adiantamento']);
      const balReceiptUrl =
        hasDocUrl((s as any).balancePaymentReceiptUrl) ||
        hasDocUrl(docs['Comprovante de Pagamento de Saldo']) ||
        hasDocUrl(docs['Comprovante de Saldo']) ||
        hasDocUrl(docs.comprovante_saldo) ||
        hasDocUrl(docs.comprovante_pagamento_saldo);
      const hasAdvanceProof = Boolean(advReceiptUrl);
      const hasBalanceProof = Boolean(balReceiptUrl);

      let remainingDriverPayable = driverFreightTotal;
      if (s.status === ShipmentStatus.Finalizado) {
        remainingDriverPayable = 0;
      } else if (isShipment100PercentAdvance(s)) {
        if (hasAdvanceProof || hasBalanceProof) {
          remainingDriverPayable = 0;
        }
      } else if (hasAdvanceProof && hasBalanceProof) {
        remainingDriverPayable = 0;
      } else if (hasAdvanceProof) {
        const pixInfo = getShipmentPixAdvanceAndBalance(s, cargo);
        const advPct = s.advancePercentage !== undefined && s.advancePercentage !== null ? Number(s.advancePercentage) : 70;
        const paidAdvance =
          s.advanceValue && Number(s.advanceValue) > 0
            ? Number(s.advanceValue)
            : (pixInfo.advancePix > 0 ? pixInfo.advancePix : Number((driverFreightTotal * (advPct / 100)).toFixed(2)));
        remainingDriverPayable = Math.max(0, Number((driverFreightTotal - Math.min(driverFreightTotal, paidAdvance)).toFixed(2)));
      } else if (hasBalanceProof) {
        const pixInfo = getShipmentPixAdvanceAndBalance(s, cargo);
        const advPct = s.advancePercentage !== undefined && s.advancePercentage !== null ? Number(s.advancePercentage) : 70;
        const paidBalance =
          pixInfo.balancePix > 0
            ? pixInfo.balancePix
            : Number((driverFreightTotal * ((100 - advPct) / 100)).toFixed(2));
        remainingDriverPayable = Math.max(0, Number((driverFreightTotal - Math.min(driverFreightTotal, paidBalance)).toFixed(2)));
      }

      const paidPortion = Math.max(0, Number((driverFreightTotal - remainingDriverPayable).toFixed(2)));

      if (shipInPrevPeriod) {
        prevPaidTotal += paidPortion;
        continue;
      }

      // Passivo em aberto de frete motorista (Bloco C)
      if (remainingDriverPayable > 0) {
        const openDriverEntry: TreasuryAuditItem = {
          id: `pay_drv_${s.id}`,
          source: `Frete CT-e ${cteVal || '-'}`,
          party: s.driverName || 'Motorista',
          description: `Embarque ${s.id} (${s.status}) • Placa ${s.horsePlate || '-'}`,
          date: sDate,
          status: sDate && sDate < todayYmd ? 'Vencido' : 'A Vencer',
          amount: remainingDriverPayable,
          hasReceipt: false,
        };
        if (sDate && sDate < todayYmd) vencidosFatura.push(openDriverEntry);
        else aVencerTodos.push(openDriverEntry);
      }

      // Parcelas efetivamente pagas de frete motorista (Bloco D — Adiantamentos + Saldos + Por Fora = paidPortion exato)
      if (paidPortion > 0) {
        const advDate =
          parseDateToYmd(docs.data_liberacao_adiantamento) ||
          parseDateToYmd(docs.advance_released_at) ||
          sDate;
        const balDate =
          parseDateToYmd(docs.data_liberacao_saldo) ||
          parseDateToYmd(docs.balance_released_at) ||
          sDate;

        const offSysShare =
          offSystemDriverPaid > 0 && paidPortion >= offSystemDriverPaid
            ? Number(offSystemDriverPaid.toFixed(2))
            : 0;
        const basePaid = Number((paidPortion - offSysShare).toFixed(2));

        let advShare = 0;
        let balShare = 0;
        if (basePaid > 0) {
          if (s.status !== ShipmentStatus.Finalizado && hasAdvanceProof && !hasBalanceProof) {
            advShare = basePaid;
          } else if (s.status !== ShipmentStatus.Finalizado && !hasAdvanceProof && hasBalanceProof) {
            balShare = basePaid;
          } else if (isShipment100PercentAdvance(s)) {
            advShare = basePaid;
          } else {
            const pixInfo = getShipmentPixAdvanceAndBalance(s, cargo);
            const advPct = s.advancePercentage !== undefined && s.advancePercentage !== null ? Number(s.advancePercentage) : 70;
            const advCandidate =
              s.advanceValue && Number(s.advanceValue) > 0
                ? Number(s.advanceValue)
                : (pixInfo.advancePix > 0 ? pixInfo.advancePix : Number((basePaid * (advPct / 100)).toFixed(2)));
            advShare = Math.min(basePaid, Math.max(0, Number(advCandidate.toFixed(2))));
            balShare = Math.max(0, Number((basePaid - advShare).toFixed(2)));
          }
        }

        if (advShare > 0) {
          outAdiantamentos.push({
            id: `${s.id}_adv`,
            source: `CT-e ${cteVal || '-'}`,
            party: s.driverName || 'Motorista',
            description: `Adiantamento pago (${s.id}) • Placa ${s.horsePlate || '-'}`,
            date: advDate,
            status: hasAdvanceProof ? 'Pago c/ Comprovante' : 'Pago (Planilha / Finalizado)',
            amount: advShare,
            hasReceipt: hasAdvanceProof,
            receiptUrl: advReceiptUrl,
          });
        }
        if (balShare > 0) {
          outSaldos.push({
            id: `${s.id}_bal`,
            source: `CT-e ${cteVal || '-'}`,
            party: s.driverName || 'Motorista',
            description: `Saldo pago (${s.id}) • Placa ${s.horsePlate || '-'}`,
            date: balDate,
            status: hasBalanceProof ? 'Pago c/ Comprovante' : 'Pago (Planilha / Finalizado)',
            amount: balShare,
            hasReceipt: hasBalanceProof,
            receiptUrl: balReceiptUrl,
          });
        }
        if (offSysShare > 0) {
          outEspecialMotorista.push({
            id: `${s.id}_offsys`,
            source: `CT-e ${cteVal || '-'}`,
            party: s.driverName || 'Motorista',
            description: `Pagamento motorista por fora (${s.id})`,
            date: sDate,
            status: 'Pago (Por Fora / Planilha)',
            amount: offSysShare,
            hasReceipt: Boolean(advReceiptUrl || balReceiptUrl),
            receiptUrl: balReceiptUrl || advReceiptUrl,
          });
        }
      }
    }

    // 1C. Transações manuais de Receita (type === 'receivable' — exclui tx_rec_ship_ e cancelados, idêntico ao Financeiro)
    if (selectedCnpj === 'all') {
      for (const tx of transactions) {
        if (
          tx.type !== 'receivable' ||
          tx.id.startsWith('tx_rec_ship_') ||
          tx.status === FinancialTransactionStatus.Cancelado
        ) {
          continue;
        }
        const txRec = receivablesMap[tx.id];
        const txDocs = resolveReceivableDocs(txRec);
        const isReceived =
          tx.status === FinancialTransactionStatus.Pago ||
          tx.status === FinancialTransactionStatus.Recebido;
        const txDueDate = normalizeDateToYmd(txRec?.dueDate || tx.dueDate || tx.createdAt) || '';
        const txDate = isReceived ? (normalizeDateToYmd(tx.paymentDate) || txDueDate) : txDueDate;
        const amt = txRec?.amount && txRec.amount > 0 ? Number(txRec.amount) : Number(tx.amount || 0);
        if (amt <= 0) continue;

        const isOverdueTx = !isReceived && Boolean(txDueDate && todayYmd > txDueDate);
        const billingBucket: 'BOLETO' | 'FATURA' = txDocs.hasAnyBillingDoc
          ? classifyReceivableBillingBucket(txRec, txDocs)
          : /boleto/i.test(`${(tx as any).paymentMethod || ''} ${tx.description || ''}`)
          ? 'BOLETO'
          : 'FATURA';
        const isBoleto = billingBucket === 'BOLETO';
        const portadorLabel = txRec
          ? formatAtuaPortadorLabel(txRec, txDocs)
          : (isBoleto ? '15 / BOLETO' : '12 / DEPOSIT');
        const txDocUrl = txDocs.boletoPdfUrl || txDocs.faturaPdfUrl || tx.receiptFileUrl;
        const auditEntry: TreasuryAuditItem = {
          id: tx.id,
          source: 'Recebível Manual',
          party: tx.supplierOrClientName || 'Cliente',
          description: txRec?.invoiceNumber
            ? `Portador: ${portadorLabel} • ${billingBucket === 'BOLETO' ? 'BOLETO' : 'FATURA (DEPÓSITO)'} • ${txRec.invoiceNumber}`
            : `Portador: ${portadorLabel} • ${tx.description || 'Recebimento'}`,
          date: txDate,
          status: isReceived ? 'Recebido' : isOverdueTx ? 'Vencido' : 'A Receber',
          amount: amt,
          hasReceipt: Boolean(txDocUrl),
          receiptUrl: txDocUrl,
          portador: txRec?.portador || portadorLabel,
          billingBucket,
          bankNumber: txRec?.bankNumber,
        };

        if (isReceived) {
          if (inPeriod(txDate)) {
            if (isBoleto) recBoletoPago.push(auditEntry);
            else recFaturaPago.push(auditEntry);
          } else if (inPrevPeriod(txDate)) {
            prevReceivedTotal += amt;
          }
        } else {
          const countsInUpcoming = !txDueDate || txDueDate >= todayYmd;
          const countsInOverdue = Boolean(isOverdueTx && (!endDate || !txDueDate || txDueDate <= endDate));
          if (countsInUpcoming) {
            if (isBoleto) recBoletoAVencer.push(auditEntry);
            else recFaturaAVencer.push(auditEntry);
          }
          if (countsInOverdue) {
            if (isBoleto) recBoletoVencido.push(auditEntry);
            else recFaturaVencido.push(auditEntry);
          }
          if (countsInUpcoming || countsInOverdue) {
            if (isBoleto) recBoletoAberto.push(auditEntry);
            else recFaturaAberto.push(auditEntry);
          }
        }
      }
    }

    const sumItems = (arr: TreasuryAuditItem[]) => Number(arr.reduce((s, i) => s + (i.amount || 0), 0).toFixed(2));

    const totalReceberBoleto = sumItems(recBoletoAberto);
    const totalReceberFatura = sumItems(recFaturaAberto);
    const totalReceberGeral = Number((totalReceberBoleto + totalReceberFatura).toFixed(2));

    const totalReceberBoletoAVencer = sumItems(recBoletoAVencer);
    const totalReceberFaturaAVencer = sumItems(recFaturaAVencer);
    const totalReceberAVencerGeral = Number((totalReceberBoletoAVencer + totalReceberFaturaAVencer).toFixed(2));

    const totalReceberBoletoVencido = sumItems(recBoletoVencido);
    const totalReceberFaturaVencido = sumItems(recFaturaVencido);
    const totalReceberVencidoGeral = Number((totalReceberBoletoVencido + totalReceberFaturaVencido).toFixed(2));

    const totalRecebidoBoleto = sumItems(recBoletoPago);
    const totalRecebidoFatura = sumItems(recFaturaPago);
    const totalRecebidoGeral = Number((totalRecebidoBoleto + totalRecebidoFatura).toFixed(2));

    // Classificador de saídas de NFs / Transações pagas
    const routeExpenseBucket = (text: string, item: TreasuryAuditItem) => {
      const upper = text.toUpperCase();
      if (/REFORMA|ESTRUTURA|CASA|OBRA|CONSTRU|PREDIAL|ALUGUEL|IM[OÓ]VEL/.test(upper)) {
        outReformaEstrutura.push(item);
      } else if (/ESPECIAL|MOTORISTA|DI[AÁ]RIA|ESTADIA|B[OÔ]NUS|DIRETO|FRETE/.test(upper)) {
        outEspecialMotorista.push(item);
      } else if (/ENERGIA|AGUA|ÁGUA|INTERNET|TELEFON|ESCRIT[OÓ]RIO|LIMPEZA|ADMIN|CONTAB|JUR[IÍ]D|FOLHA|SAL[AÁ]RIO|COMISS[AÃ]O|VALE/.test(upper)) {
        outDespesasGerais1.push(item);
      } else if (/MANUTEN|PE[CÇ]A|PNEU|COMBUST|DIESEL|FROTA|OFICINA|MEC[AÂ]N/.test(upper)) {
        outDespesasGerais2.push(item);
      } else {
        outDespesasGerais3.push(item);
      }
    };

    // 2B. Transações do Contas a Pagar (Guias Tributárias / Impostos e Lançamentos Manuais)
    if (selectedCnpj === 'all') {
      for (const tx of transactions) {
        if (
          tx.type !== 'payable' ||
          isLegacyMockFinancialTx(tx) ||
          tx.status === FinancialTransactionStatus.Cancelado ||
          tx.status === FinancialTransactionStatus.Parcelado
        ) {
          continue;
        }
        if (tx.shipmentId && countedDriverShipmentIds.has(tx.shipmentId)) continue;
        const amt = Number(tx.amount || 0);
        if (amt <= 0) continue;

        const isPaid = tx.status === FinancialTransactionStatus.Pago || Boolean(tx.receiptFileUrl);
        const hasReceipt = Boolean(tx.receiptFileUrl || (tx as any).paymentAuthCode);
        const dueYmd = parseDateToYmd(tx.dueDate) || tx.dueDate?.slice(0, 10) || '';
        const payYmd = parseDateToYmd(tx.paymentDate) || dueYmd || tx.createdAt?.slice(0, 10) || '';
        const refDate = isPaid ? payYmd : (dueYmd || parseDateToYmd(tx.paymentDate) || tx.createdAt?.slice(0, 10) || '');
        const isTax = Boolean(
          tx.taxType ||
            /imposto|tributo|darf|gnre|dare|icms|pis|cofins|irpj|csll|fgts|inss|dctfweb|guia/i.test(
              `${tx.category || ''} ${tx.description || ''} ${tx.notes || ''}`
            )
        );

        const auditEntry: TreasuryAuditItem = {
          id: tx.id,
          source: isTax ? 'Guia Tributária' : 'Conta a Pagar',
          party: tx.supplierOrClientName || (isTax ? 'Órgão Arrecadador' : 'Fornecedor'),
          description: tx.description || tx.category || 'Lançamento',
          date: refDate,
          status: isPaid ? (hasReceipt ? 'Pago c/ Comprovante' : 'Pago (Baixado)') : refDate && refDate < todayYmd ? 'Vencido' : 'A Vencer',
          amount: amt,
          hasReceipt,
          receiptUrl: tx.receiptFileUrl,
          bankAccount: isPaid ? (tx as any).bankAccount || undefined : undefined,
        };

        if (isPaid) {
          if (inPeriod(refDate)) {
            if (isTax) {
              outImpostosPagos.push(auditEntry);
            } else {
              routeExpenseBucket(`${tx.category || ''} ${tx.costCenter || ''} ${tx.description || ''} ${tx.supplierOrClientName || ''}`, auditEntry);
            }
          } else if (inPrevPeriod(refDate)) {
            prevPaidTotal += amt;
          }
        } else if (inPeriod(refDate)) {
          if (refDate && refDate < todayYmd) {
            if (isTax || /fatura/i.test(`${(tx as any).paymentMethod || ''} ${tx.description || ''}`)) {
              vencidosFatura.push(auditEntry);
            } else {
              vencidosBoleto.push(auditEntry);
            }
          } else {
            aVencerTodos.push(auditEntry);
          }
        }
      }

      // 2C. Notas Fiscais e Faturas do Contas a Pagar (exclui Cancelado e Somente Volume — idêntico ao Financeiro)
      for (const inv of invoices) {
        if (!inv || inv.status === 'Cancelado' || inv.status === 'Somente Volume') continue;
        const amt =
          inv.payableAmount !== undefined && Number(inv.payableAmount) > 0
            ? Number(inv.payableAmount)
            : Number(inv.totalAmount || 0);
        if (amt <= 0) continue;

        const isPaid = inv.status === 'Pago' || Boolean(inv.receiptFileUrl);
        const hasReceipt = Boolean(inv.receiptFileUrl || inv.paymentAuthCode);
        const dueYmd = parseDateToYmd(inv.dueDate) || inv.dueDate?.slice(0, 10) || parseDateToYmd(inv.issueDate) || inv.createdAt?.slice(0, 10) || '';
        const payYmd = parseDateToYmd(inv.paymentDate) || dueYmd;
        const refDate = isPaid ? payYmd : dueYmd;
        const isFaturaDoc =
          inv.documentType === 'Fatura' &&
          !inv.boletoFileUrl &&
          !/boleto/i.test(String(inv.paymentMethod || ''));

        const auditEntry: TreasuryAuditItem = {
          id: inv.id,
          source: inv.documentType || 'Nota Fiscal',
          party: inv.supplierName || 'Fornecedor',
          description: `${inv.invoiceNumber ? `Doc ${inv.invoiceNumber} • ` : ''}${inv.description || inv.costTypeName || ''}`,
          date: refDate,
          status: isPaid ? (hasReceipt ? 'Pago c/ Comprovante' : 'Pago (Baixado)') : refDate && refDate < todayYmd ? 'Vencido' : 'A Vencer',
          amount: amt,
          hasReceipt,
          receiptUrl: inv.receiptFileUrl || undefined,
          bankAccount: isPaid ? inv.bankAccount || undefined : undefined,
        };

        if (isPaid) {
          if (inPeriod(refDate)) {
            routeExpenseBucket(
              `${inv.costCenterName || ''} ${inv.costTypeName || ''} ${inv.description || ''} ${inv.supplierName || ''}`,
              auditEntry
            );
          } else if (inPrevPeriod(refDate)) {
            prevPaidTotal += amt;
          }
        } else if (inPeriod(refDate)) {
          if (refDate && refDate < todayYmd) {
            if (isFaturaDoc) vencidosFatura.push(auditEntry);
            else vencidosBoleto.push(auditEntry);
          } else {
            aVencerTodos.push(auditEntry);
          }
        }
      }

      // 2D. Folha de Pagamento e Vales (idêntico ao FinancialPage.tsx)
      try {
        const readJson = (key: string, fallback: any) => {
          const raw = localStorage.getItem(key);
          return raw ? JSON.parse(raw) : fallback;
        };
        const userNameMap = new Map(users.map(u => [u.id, u.name]));
        const excludedUsers = new Set<string>(readJson('transcunha_payroll_excluded_users', []));
        const payrollDocs: Record<string, any> = readJson('transcunha_payroll_docs_v2', {});
        const startYm = startDate ? startDate.slice(0, 7) : null;
        const endYm = endDate ? endDate.slice(0, 7) : null;
        const refMonthKey = endYm || todayYmd.slice(0, 7);

        const isMonthInRange = (mk?: string) => {
          if (!mk) return !startYm && !endYm;
          if (startYm && mk < startYm) return false;
          if (endYm && mk > endYm) return false;
          return true;
        };

        const isUserPayrollPaid = (userId: string, mk: string) => {
          const doc = payrollDocs[`${userId}_${mk}`];
          if (mk === '2026-09' && doc?.isPaid !== false) return true;
          return Boolean(doc?.isPaid || doc?.isCompleted || doc?.receiptFileUrl);
        };

        const accumulateUserMap = (key: string, label: string) => {
          const parsed = readJson(key, {});
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
          for (const [userId, v] of Object.entries(parsed)) {
            if (excludedUsers.has(userId)) continue;
            const val = Number(v) || 0;
            if (val <= 0) continue;
            const uName = userNameMap.get(userId) || userId;
            const pDate = `${refMonthKey}-05`;
            const doc = payrollDocs[`${userId}_${refMonthKey}`];
            if (isUserPayrollPaid(userId, refMonthKey)) {
              outDespesasGerais1.push({
                id: `paid_pay_${key}_${userId}`,
                source: 'Folha de Pagamento',
                party: uName,
                description: `${label} • Ref ${refMonthKey}`,
                date: pDate,
                status: doc?.receiptFileUrl ? 'Pago c/ Comprovante' : 'Pago (Folha)',
                amount: val,
                hasReceipt: Boolean(doc?.receiptFileUrl),
                receiptUrl: doc?.receiptFileUrl,
              });
            } else {
              const entry: TreasuryAuditItem = {
                id: `pay_pay_${key}_${userId}`,
                source: 'Folha de Pagamento',
                party: uName,
                description: `${label} • Ref ${refMonthKey}`,
                date: pDate,
                status: pDate < todayYmd ? 'Vencido' : 'A Vencer',
                amount: val,
              };
              if (pDate < todayYmd) vencidosFatura.push(entry);
              else aVencerTodos.push(entry);
            }
          }
        };

        accumulateUserMap('transcunha_payroll_salaries', 'Salário Fixo');
        accumulateUserMap('transcunha_payroll_commissions', 'Comissão');
        accumulateUserMap('transcunha_payroll_taxes', 'Encargos / Tributos CLT');

        const advanceItems = readJson('transcunha_payroll_advance_items_v1', []);
        if (Array.isArray(advanceItems)) {
          for (const item of advanceItems) {
            if (!item) continue;
            if (item.userId && excludedUsers.has(item.userId)) continue;
            const uName = (item.userId && userNameMap.get(item.userId)) || item.userId || 'Colaborador';

            if (item.receiptFileUrl) {
              const mk = item.startMonthKey || (item.issueDate ? String(item.issueDate).slice(0, 7) : refMonthKey);
              if (isMonthInRange(mk) || inPeriod(item.issueDate)) {
                const val = Number(item.amount ?? item.value) || 0;
                if (val > 0) {
                  outDespesasGerais1.push({
                    id: `paid_vale_${item.id || mk}`,
                    source: 'Folha / Vale',
                    party: uName,
                    description: item.description || `Vale Salarial (${mk})`,
                    date: item.issueDate || `${mk}-05`,
                    status: 'Pago c/ Comprovante',
                    amount: val,
                    hasReceipt: true,
                    receiptUrl: item.receiptFileUrl,
                  });
                }
              }
              continue;
            }

            if (Array.isArray(item.installments) && item.installments.length > 0) {
              for (const inst of item.installments) {
                if (!inst) continue;
                const mk = inst.monthKey || item.startMonthKey || refMonthKey;
                if (!isMonthInRange(mk)) continue;
                const val = Number(inst.amount) || 0;
                if (val <= 0) continue;
                const instDate = `${mk}-05`;
                if (inst.isSettled || (item.userId && isUserPayrollPaid(item.userId, mk))) {
                  outDespesasGerais1.push({
                    id: `paid_vale_${item.id}_${inst.installmentNumber}`,
                    source: 'Folha / Vale',
                    party: uName,
                    description: `${item.description || 'Vale Salarial'} • Parc ${inst.installmentNumber}/${inst.totalInstallments}`,
                    date: instDate,
                    status: 'Pago (Folha)',
                    amount: val,
                  });
                } else {
                  const entry: TreasuryAuditItem = {
                    id: `pay_vale_${item.id}_${inst.installmentNumber}`,
                    source: 'Folha / Vale',
                    party: uName,
                    description: `${item.description || 'Vale Salarial'} • Parc ${inst.installmentNumber}/${inst.totalInstallments}`,
                    date: instDate,
                    status: instDate < todayYmd ? 'Vencido' : 'A Vencer',
                    amount: val,
                  };
                  if (instDate < todayYmd) vencidosFatura.push(entry);
                  else aVencerTodos.push(entry);
                }
              }
            } else {
              const mk = item.startMonthKey || (item.issueDate ? String(item.issueDate).slice(0, 7) : refMonthKey);
              if (!isMonthInRange(mk)) continue;
              const val = Number(item.amount ?? item.value) || 0;
              if (val <= 0) continue;
              const valeDate = (item.issueDate ? String(item.issueDate).slice(0, 10) : '') || `${mk}-05`;
              if (item.userId && isUserPayrollPaid(item.userId, mk)) {
                outDespesasGerais1.push({
                  id: `paid_vale_${item.id || mk}`,
                  source: 'Folha / Vale',
                  party: uName,
                  description: item.description || 'Vale Salarial',
                  date: valeDate,
                  status: 'Pago (Folha)',
                  amount: val,
                });
              } else {
                const entry: TreasuryAuditItem = {
                  id: `pay_vale_${item.id || mk}`,
                  source: 'Folha / Vale',
                  party: uName,
                  description: item.description || 'Vale Salarial',
                  date: valeDate,
                  status: valeDate < todayYmd ? 'Vencido' : 'A Vencer',
                  amount: val,
                };
                if (valeDate < todayYmd) vencidosFatura.push(entry);
                else aVencerTodos.push(entry);
              }
            }
          }
        }
      } catch {}
    }

    const totalVencidoBoleto = sumItems(vencidosBoleto);
    const totalVencidoFatura = sumItems(vencidosFatura);
    const totalVencidoGeral = Number((totalVencidoBoleto + totalVencidoFatura).toFixed(2));
    const totalAVencer = sumItems(aVencerTodos);
    const totalGeralAPagar = Number((totalVencidoGeral + totalAVencer).toFixed(2));

    const totalOutAdiantamentos = sumItems(outAdiantamentos);
    const totalOutSaldos = sumItems(outSaldos);
    const totalOutEspecial = sumItems(outEspecialMotorista);
    const totalOutReforma = sumItems(outReformaEstrutura);
    const totalOutImpostos = sumItems(outImpostosPagos);
    const totalOutDesp1 = sumItems(outDespesasGerais1);
    const totalOutDesp2 = sumItems(outDespesasGerais2);
    const totalOutDesp3 = sumItems(outDespesasGerais3);

    const totalPagoPeriodo = Number(
      (
        totalOutAdiantamentos +
        totalOutSaldos +
        totalOutEspecial +
        totalOutReforma +
        totalOutImpostos +
        totalOutDesp1 +
        totalOutDesp2 +
        totalOutDesp3
      ).toFixed(2)
    );

    // Vinculação das saídas pagas às contas bancárias da Tesouraria (Banco de Saída informado na baixa)
    const allPaidOutflows = [
      ...outAdiantamentos,
      ...outSaldos,
      ...outEspecialMotorista,
      ...outReformaEstrutura,
      ...outImpostosPagos,
      ...outDespesasGerais1,
      ...outDespesasGerais2,
      ...outDespesasGerais3,
    ];
    const outflowsByBank: Record<string, TreasuryAuditItem[]> = {};
    const outflowsUnlinked: TreasuryAuditItem[] = [];
    for (const it of allPaidOutflows) {
      const accId = resolveTreasuryBankAccountId(it.bankAccount, config);
      if (accId) {
        (outflowsByBank[accId] ||= []).push(it);
      } else {
        outflowsUnlinked.push(it);
      }
    }

    // =========================================================================
    // FECHAMENTO: Denominador Real do Caixa (Valor atual em contas e projeção de receita)
    // =========================================================================
    const caixaRealAtual = Number(totalEmCaixa.toFixed(2));
    // Soma explicitamente A Vencer (Boleto + Fatura) + Vencidos a Receber (Boleto + Fatura), sem deduções de A Pagar
    const totalRecebiveisProjecao = Number((totalReceberAVencerGeral + totalReceberVencidoGeral).toFixed(2));
    const projecaoFechamentoMes = Number((totalEmCaixa + totalRecebiveisProjecao).toFixed(2));

    // Termômetro de Evolução (Mês a Mês)
    const prevSnapshot = config.monthlySnapshots?.[dateInfo.prevMonthKey];
    const currentNetFlow = Number((totalRecebidoGeral - totalPagoPeriodo).toFixed(2));
    const prevNetFlow = Number((prevReceivedTotal - prevPaidTotal).toFixed(2));
    const baseComparison = prevSnapshot ? prevSnapshot.caixaReal : prevNetFlow;
    const currentComparison = prevSnapshot ? caixaRealAtual : currentNetFlow;
    const evolutionDiff = Number((currentComparison - baseComparison).toFixed(2));
    const evolutionPct =
      Math.abs(baseComparison) > 0.01
        ? Number(((evolutionDiff / Math.abs(baseComparison)) * 100).toFixed(1))
        : currentComparison !== 0
        ? 100
        : 0;

    return {
      totalEmCaixa,
      totalLimites,
      disponivelTotal,
      refFaturamentoBruto,
      refCtesCount,
      refLucroOperacionalEtapa2,
      refMargemOperacionalPercent,
      // Recebíveis
      recBoletoAberto,
      recFaturaAberto,
      recBoletoAVencer,
      recFaturaAVencer,
      recBoletoVencido,
      recFaturaVencido,
      recBoletoPago,
      recFaturaPago,
      totalReceberBoleto,
      totalReceberFatura,
      totalReceberGeral,
      totalReceberBoletoAVencer,
      totalReceberFaturaAVencer,
      totalReceberAVencerGeral,
      totalReceberBoletoVencido,
      totalReceberFaturaVencido,
      totalReceberVencidoGeral,
      totalRecebidoBoleto,
      totalRecebidoFatura,
      totalRecebidoGeral,
      // Passivo aberto
      vencidosBoleto,
      vencidosFatura,
      aVencerTodos,
      totalVencidoBoleto,
      totalVencidoFatura,
      totalVencidoGeral,
      totalAVencer,
      totalGeralAPagar,
      // Saídas efetivadas (sincronizadas com Planilha Embarque e Contas a Pagar)
      outAdiantamentos,
      outSaldos,
      outEspecialMotorista,
      outReformaEstrutura,
      outImpostosPagos,
      outDespesasGerais1,
      outDespesasGerais2,
      outDespesasGerais3,
      totalOutAdiantamentos,
      totalOutSaldos,
      totalOutEspecial,
      totalOutReforma,
      totalOutImpostos,
      totalOutDesp1,
      totalOutDesp2,
      totalOutDesp3,
      totalPagoPeriodo,
      outflowsByBank,
      outflowsUnlinked,
      // Fechamento
      caixaRealAtual,
      totalRecebiveisProjecao,
      projecaoFechamentoMes,
      evolutionDiff,
      evolutionPct,
      hasPrevSnapshot: Boolean(prevSnapshot),
    };
  }, [
    config,
    secondResultConfig,
    periodFilter,
    shipments,
    cargos,
    clients,
    users,
    transactions,
    invoices,
    receivablesMap,
    receivablesStatusOverrides,
    receivablesPaymentDates,
    branches,
    stays,
    dateInfo,
    selectedCnpj,
  ]);

  const openAudit = (
    title: string,
    subtitle: string,
    tone: 'emerald' | 'rose' | 'blue' | 'amber' | 'slate',
    items: TreasuryAuditItem[]
  ) => {
    setDrawerSearch('');
    setDrawerBucketFilter('all');
    setAuditDrawer({ title, subtitle, tone, items });
  };

  const renderExtractIcon = (
    count: number,
    variant: 'blue' | 'rose' | 'emerald' | 'amber' | 'violet' | 'solid' = 'blue',
    tooltip = 'Ver extrato detalhado'
  ) => {
    const colorCls =
      variant === 'solid'
        ? 'text-white/90 bg-white/15 group-hover:bg-white/25'
        : variant === 'rose'
        ? count > 0
          ? 'text-rose-500 dark:text-rose-400 bg-rose-500/10 group-hover:bg-rose-500/20'
          : 'text-slate-300 dark:text-slate-600'
        : variant === 'emerald'
        ? count > 0
          ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 group-hover:bg-emerald-500/20'
          : 'text-slate-300 dark:text-slate-600'
        : variant === 'amber'
        ? count > 0
          ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 group-hover:bg-amber-500/20'
          : 'text-slate-300 dark:text-slate-600'
        : variant === 'violet'
        ? count > 0
          ? 'text-violet-600 dark:text-violet-300 bg-violet-500/10 group-hover:bg-violet-500/20'
          : 'text-slate-300 dark:text-slate-600'
        : count > 0
        ? 'text-blue-500 dark:text-blue-400 bg-blue-500/10 group-hover:bg-blue-500/20'
        : 'text-slate-300 dark:text-slate-600';

    return (
      <span
        className={`inline-flex items-center justify-center p-1 rounded-md transition-colors shrink-0 ${colorCls}`}
        title={`${tooltip} (${count} registro${count === 1 ? '' : 's'})`}
      >
        <List className="w-3.5 h-3.5" />
      </span>
    );
  };

  const drawerBucketSummary = useMemo(() => {
    if (!auditDrawer) return null;
    let boletoCount = 0;
    let boletoTotal = 0;
    let faturaCount = 0;
    let faturaTotal = 0;
    for (const it of auditDrawer.items) {
      if (it.billingBucket === 'BOLETO') {
        boletoCount++;
        boletoTotal += Number(it.amount || 0);
      } else if (it.billingBucket === 'FATURA') {
        faturaCount++;
        faturaTotal += Number(it.amount || 0);
      }
    }
    if (boletoCount === 0 && faturaCount === 0) return null;
    return {
      boletoCount,
      boletoTotal: Number(boletoTotal.toFixed(2)),
      faturaCount,
      faturaTotal: Number(faturaTotal.toFixed(2)),
    };
  }, [auditDrawer]);

  const filteredDrawerItems = useMemo(() => {
    if (!auditDrawer) return [];
    const base =
      drawerBucketFilter === 'all'
        ? auditDrawer.items
        : auditDrawer.items.filter(it => it.billingBucket === drawerBucketFilter);
    const q = drawerSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      it =>
        it.id.toLowerCase().includes(q) ||
        it.party.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.source.toLowerCase().includes(q) ||
        (it.portador && it.portador.toLowerCase().includes(q)) ||
        (it.billingBucket && it.billingBucket.toLowerCase().includes(q)) ||
        (it.bankNumber && it.bankNumber.toLowerCase().includes(q))
    );
  }, [auditDrawer, drawerSearch, drawerBucketFilter]);

  const drawerTotal = useMemo(
    () => Number(filteredDrawerItems.reduce((sum, it) => sum + (it.amount || 0), 0).toFixed(2)),
    [filteredDrawerItems]
  );

  return (
    <div className="space-y-5">
      {/* ===================================================================== */}
      {/* 1. BARRA SUPERIOR DE FILTROS + AÇÃO RÁPIDA + INDICADORES DE REF.      */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-md shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Gestão Financeira — Tesouraria & Fluxo de Caixa Real
                </h2>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30">
                  Módulo Independente
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Saldos bancários, contas a receber, obrigações em aberto e saídas efetivadas — sincronizado com Planilha Embarque e Resultado Financeiro.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCnpj}
              onChange={e => setSelectedCnpj(e.target.value)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none cursor-pointer"
              title="Filtrar por Empresa / CNPJ"
            >
              <option value="all">Empresa / CNPJ: Todas</option>
              <option value="36203306000192">Matriz MG (36.203.306/0001-92)</option>
              <option value="36203306000273">Filial SP (36.203.306/0002-73)</option>
              <option value="36203306000435">Filial GO (36.203.306/0004-35)</option>
              <option value="36203306000354">Filial PR (36.203.306/0003-54)</option>
            </select>

            <button
              type="button"
              onClick={() =>
                openAudit(
                  'Conferência: Boleto + Fatura (Sistema / Planilha)',
                  dateInfo.startDate && dateInfo.endDate
                    ? `Todos os títulos a receber e recebidos no período (${fmtDateBr(dateInfo.startDate)} a ${fmtDateBr(dateInfo.endDate)})`
                    : 'Todos os títulos a receber e recebidos (Todos os Períodos)',
                  'blue',
                  [
                    ...calc.recBoletoAberto,
                    ...calc.recFaturaAberto,
                    ...calc.recBoletoPago,
                    ...calc.recFaturaPago,
                  ]
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition-all cursor-pointer active:scale-95"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              Conferir Boleto + Fatura (Sistema / Planilha)
            </button>

            <button
              type="button"
              onClick={() => {
                const pLabel =
                  dateInfo.startDate && dateInfo.endDate
                    ? `${fmtDateBr(dateInfo.startDate)} a ${fmtDateBr(dateInfo.endDate)}`
                    : 'Todos os Períodos';
                generateExecutiveResultSectionsPdf({
                  moduleLabel: 'Transcunha • Gestão Financeira & Tesouraria',
                  title: 'Gestão Financeira — Fluxo de Caixa Real & Tesouraria',
                  subtitle: selectedCnpj === 'all' ? 'Todas as Filiais / CNPJs' : `Filtro CNPJ: ${selectedCnpj}`,
                  periodLabel: pLabel,
                  fileNamePrefix: 'gestao_financeira_tesouraria',
                  kpis: [
                    {
                      label: 'Total em Caixa (Saldo Real)',
                      value: fmtCurrency(calc.totalEmCaixa),
                      sub: `Disponível c/ Limites: ${fmtCurrency(calc.disponivelTotal)}`,
                    },
                    {
                      label: 'Caixa Real Atual',
                      value: fmtCurrency(calc.caixaRealAtual),
                      sub: `Saldo atual somado nas ${config.bankAccounts.length} conta(s) bancária(s)`,
                    },
                    {
                      label: 'Projeção de Fechamento (Receita)',
                      value: fmtCurrency(calc.projecaoFechamentoMes),
                      sub: `Caixa (${fmtCurrency(calc.totalEmCaixa)}) + A Vencer (${fmtCurrency(calc.totalReceberAVencerGeral)}) + Vencidos (${fmtCurrency(calc.totalReceberVencidoGeral)})`,
                      highlight: calc.projecaoFechamentoMes >= 0,
                    },
                  ],
                  sections: [
                    {
                      sectionTitle: 'Bloco A — Disponibilidade Bancária & Limites',
                      rows: [
                        ...config.bankAccounts.map((acc) => ({
                          label: getLabel(acc.id, acc.name),
                          detail: (acc.lastStatementDate || acc.lastSyncedAt)
                            ? `Extrato sinc.: ${fmtDateBr((acc.lastStatementDate || acc.lastSyncedAt || '').slice(0, 10))}`
                            : 'Saldo em conta',
                          value: fmtCurrency(acc.balance),
                        })),
                        { label: 'Total em Caixa (Saldo Real)', value: fmtCurrency(calc.totalEmCaixa), isTotal: true },
                        { label: 'Limites / Crédito Disponível', value: fmtCurrency(calc.totalLimites) },
                        { label: 'Disponível Total (Caixa + Limites)', value: fmtCurrency(calc.disponivelTotal), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco B — Contas a Receber em Aberto (A Vencer + Vencidos)',
                      rows: [
                        { label: 'A Receber / A Vencer (Boletos)', value: fmtCurrency(calc.totalReceberBoletoAVencer) },
                        { label: 'A Receber / A Vencer (Faturas)', value: fmtCurrency(calc.totalReceberFaturaAVencer) },
                        { label: 'Total A Vencer (Boletos + Faturas • CreditoAVencer)', value: fmtCurrency(calc.totalReceberAVencerGeral) },
                        { label: 'Total de Boletos Vencidos (Contas a Receber)', value: fmtCurrency(calc.totalReceberBoletoVencido) },
                        { label: 'Total de Faturas Vencidas (Contas a Receber)', value: fmtCurrency(calc.totalReceberFaturaVencido) },
                        { label: 'Total Vencido a Receber (Boletos + Faturas)', value: fmtCurrency(calc.totalReceberVencidoGeral) },
                        { label: 'Total Consolidado a Receber (A Vencer + Vencidos)', value: fmtCurrency(calc.totalRecebiveisProjecao), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Demonstrativo — Recebimentos Realizados no Período (Já Recebido)',
                      rows: [
                        { label: 'Total Boleto Recebido no Período', value: fmtCurrency(calc.totalRecebidoBoleto) },
                        { label: 'Total Fatura Recebida no Período', value: fmtCurrency(calc.totalRecebidoFatura) },
                        { label: 'Total Recebido no Período (Baixado no Caixa)', value: fmtCurrency(calc.totalRecebidoGeral), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco C — Contas a Pagar (Vencidos & A Vencer)',
                      rows: [
                        { label: 'Boletos a Pagar Vencidos', value: fmtCurrency(calc.totalVencidoBoleto) },
                        { label: 'Faturas / Guias / Fretes a Pagar Vencidos', value: fmtCurrency(calc.totalVencidoFatura) },
                        { label: 'Total Vencido a Pagar Geral', value: fmtCurrency(calc.totalVencidoGeral) },
                        { label: 'Total a Vencer (Boletos + Faturas)', value: fmtCurrency(calc.totalAVencer) },
                        { label: 'Total Geral a Pagar em Aberto', value: fmtCurrency(calc.totalGeralAPagar), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco D — Saídas Efetivadas (Planilha & Contas a Pagar)',
                      rows: [
                        { label: getLabel('out_adiantamentos', 'Adiantamentos Pagos'), value: fmtCurrency(calc.totalOutAdiantamentos) },
                        { label: getLabel('out_saldos', 'Saldos Pagos'), value: fmtCurrency(calc.totalOutSaldos) },
                        { label: getLabel('out_especial', 'Especial / Motorista / Direto'), value: fmtCurrency(calc.totalOutEspecial) },
                        { label: getLabel('out_reforma', 'Reforma / Estrutura / Casa'), value: fmtCurrency(calc.totalOutReforma) },
                        { label: getLabel('out_impostos', 'Total Impostos Pagos (Guias)'), value: fmtCurrency(calc.totalOutImpostos) },
                        { label: getLabel('out_desp_1', 'Despesas Gerais 1'), value: fmtCurrency(calc.totalOutDesp1) },
                        { label: getLabel('out_desp_2', 'Despesas Gerais 2'), value: fmtCurrency(calc.totalOutDesp2) },
                        { label: getLabel('out_desp_3', 'Despesas Gerais 3'), value: fmtCurrency(calc.totalOutDesp3) },
                        { label: 'Total Pago no Período (Saídas Efetivadas)', value: fmtCurrency(calc.totalPagoPeriodo), isTotal: true },
                      ],
                    },
                  ],
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-xs transition-all cursor-pointer active:scale-95"
              title="Gerar PDF executivo da Gestão Financeira / Tesouraria"
            >
              <Download className="w-3.5 h-3.5" />
              Gerar PDF
            </button>

            <FinancialAuditLogButton module="treasury" users={users} />

            <button
              type="button"
              onClick={loadAllTreasuryData}
              disabled={isSyncing}
              className="p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-indigo-500 cursor-pointer disabled:opacity-50"
              title="Atualizar dados da Tesouraria"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Barra de Período Unificada */}
        <PeriodFilterBar
          includeAll
          value={periodFilter}
          onChange={setPeriodFilter}
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          onCustomStartChange={setCustomStartDate}
          onCustomEndChange={setCustomEndDate}
          startDate={dateInfo.startDate}
          endDate={dateInfo.endDate}
        />

        {/* KPIs de Referência (Somente Leitura) + Termômetro de Evolução */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* KPI 1: Faturamento Bruto (Ref.) */}
          <div className="relative p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <CalcInfoTooltip
              title="Faturamento Bruto (Referência)"
              formula="Σ Frete Bruto Empresa dos CT-es Emitidos no Período"
              placement="top-left"
              items={[
                { label: 'CT-es Emitidos', value: `${calc.refCtesCount} CT-e(s)`, sign: 'info', highlight: 'cyan' },
                { label: 'Faturamento Bruto', value: fmtCurrency(calc.refFaturamentoBruto), sign: '=', highlight: 'indigo' },
              ]}
              description="Referência gerencial sincronizada com Planilha Embarque e 1º Resultado. Não entra na soma direta do saldo bancário."
            />
            <div className="flex items-center justify-between gap-2 pl-6">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Faturamento Bruto (Ref.)
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                Planilha / 1º Res.
              </span>
            </div>
            <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
              {fmtCurrency(calc.refFaturamentoBruto)}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {calc.refCtesCount} CT-e(s) no período • não entra na soma do caixa
            </span>
          </div>

          {/* KPI 2: Lucro Bruto Operacional (Pós-Etapa 2) */}
          <div className="relative p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <CalcInfoTooltip
              title="Lucro Bruto Operacional (Pós-Etapa 2)"
              formula="Lucro Pós-Impostos (Etapa 1) − Despesas Operacionais Reais (Etapa 2)"
              placement="top-left"
              items={[
                { label: 'Faturamento Bruto', value: fmtCurrency(calc.refFaturamentoBruto), sign: 'info', highlight: 'cyan' },
                { label: 'Lucro Operacional Real', value: fmtCurrency(calc.refLucroOperacionalEtapa2), sign: '=', highlight: calc.refLucroOperacionalEtapa2 >= 0 ? 'emerald' : 'rose' },
                { label: 'Margem Operacional', value: `${calc.refMargemOperacionalPercent.toFixed(1)}%`, sign: 'info', highlight: 'indigo' },
              ]}
              description="Espelho exato do 2º Resultado Financeiro para o período e CNPJ selecionados, mantido isolado do fluxo de caixa real."
            />
            <div className="flex items-center justify-between gap-2 pl-6">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Lucro Bruto Operacional (Pós-Etapa 2)
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                2º Resultado
              </span>
            </div>
            <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
              {fmtCurrency(calc.refLucroOperacionalEtapa2)}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Margem {calc.refMargemOperacionalPercent.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% • isolado do fluxo de caixa real
            </span>
          </div>

          {/* KPI 3: Termômetro de Evolução (Mês a Mês) */}
          <div
            className={`relative p-3.5 rounded-2xl border ${
              calc.evolutionDiff >= 0
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
                : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70'
            }`}
          >
            <CalcInfoTooltip
              title="Termômetro de Evolução (Mês a Mês)"
              formula={calc.hasPrevSnapshot ? 'Caixa Real Atual − Snapshot do Mês Anterior' : 'Fluxo Líquido Atual − Fluxo Líquido do Mês Anterior'}
              placement="top-left"
              items={[
                { label: 'Variação Absoluta', value: `${calc.evolutionDiff >= 0 ? '+' : ''}${fmtCurrency(calc.evolutionDiff)}`, sign: '=', highlight: calc.evolutionDiff >= 0 ? 'emerald' : 'rose' },
                { label: 'Variação Percentual', value: `${calc.evolutionPct >= 0 ? '+' : ''}${calc.evolutionPct.toFixed(1)}%`, sign: 'info', highlight: 'cyan' },
              ]}
              description="Compara o desempenho de caixa do período selecionado com o mês imediatamente anterior."
            />
            <div className="flex items-center justify-between gap-2 pl-6">
              <span
                className={`text-[10px] font-black uppercase tracking-wider ${
                  calc.evolutionDiff >= 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                Termômetro de Evolução (Mês a Mês)
              </span>
              {calc.evolutionDiff >= 0 ? (
                <TrendingUp className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <TrendingDown className="w-4 h-4 text-rose-500 shrink-0" />
              )}
            </div>
            <div
              className={`text-xl font-black mt-1 flex items-baseline gap-2 ${
                calc.evolutionDiff >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              <span>
                {calc.evolutionDiff >= 0 ? '+' : ''}
                {fmtCurrency(calc.evolutionDiff)}
              </span>
              <span className="text-xs font-extrabold">
                ({calc.evolutionPct >= 0 ? '+' : ''}
                {calc.evolutionPct.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%)
              </span>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
              {calc.evolutionDiff >= 0 ? 'Caixa em alta' : 'Caixa em queda'} vs. mês anterior ({dateInfo.prevMonthKey})
            </span>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 2. GRID EXECUTIVO DE 4 GRANDES BLOCOS                                 */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* ================================================================= */}
        {/* BLOCO A — Disponibilidade Bancária & Limites (Coluna Esquerda)    */}
        {/* ================================================================= */}
        <div className="xl:col-span-4 bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Disponibilidade Bancária & Limites
                </h3>
                <span className="text-[10px] text-slate-400">Clique em "Extrato" em cada conta para anexar e sincronizar o saldo</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <FinancialAuditLogButton
                module="treasury"
                users={users}
                variant="compact"
                label="Log"
                title="Log de Alterações — Disponibilidade Bancária, Extratos e Limites"
              />
              <button
                type="button"
                onClick={() => setIsAddingBank(v => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 border border-blue-500/30 cursor-pointer"
                title="Adicionar nova conta bancária"
              >
                <Plus className="w-3 h-3" />
                Conta
              </button>
            </div>
          </div>

          {isAddingBank && (
            <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-2">
              <input
                type="text"
                value={newBankName}
                onChange={e => setNewBankName(e.target.value)}
                placeholder="Nome da conta (ex: Conta Inter)"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
              />
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={newBankBalance}
                  onChange={e => setNewBankBalance(e.target.value)}
                  placeholder="Saldo atual (R$)"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddBankAccount}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
                >
                  Adicionar
                </button>
              </div>
            </div>
          )}

          {/* Campo de Anexo de Extrato Bancário com Sincronização Automática de Saldo */}
          <BankStatementSyncCard
            accounts={config.bankAccounts}
            compact
            onApplySyncedAccount={handleApplySyncedStatement}
          />

          {/* Lista de Contas Bancárias */}
          <div className="space-y-2">
            {config.bankAccounts.map(bank => {
              const isEditingVal = editingBalanceId === `bank:${bank.id}`;
              return (
                <div
                  key={bank.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Building2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        {renderEditableLabel(bank.id, bank.name)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setStatementPanelAccId(prev => (prev === bank.id ? null : bank.id))}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                          statementPanelAccId === bank.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : bank.lastStatementFileName
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                            : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/20'
                        }`}
                        title={`Anexar extrato bancário da ${getLabel(bank.id, bank.name)}`}
                      >
                        <Paperclip className="w-2.5 h-2.5" />
                        {bank.lastStatementFileName ? 'Extrato ✓' : 'Extrato'}
                      </button>
                      {isEditingVal ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step="0.01"
                            value={editingBalanceVal}
                            onChange={e => setEditingBalanceVal(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') commitBalanceEdit(bank.id, 'bank');
                              if (e.key === 'Escape') setEditingBalanceId(null);
                            }}
                            autoFocus
                            className="w-24 px-1.5 py-0.5 text-xs font-mono font-bold rounded border border-blue-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none text-right"
                          />
                          <button
                            type="button"
                            onClick={() => commitBalanceEdit(bank.id, 'bank')}
                            className="p-1 rounded bg-emerald-600 text-white cursor-pointer"
                            title="Salvar saldo"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBalanceId(`bank:${bank.id}`);
                            setEditingBalanceVal(String(bank.balance || 0));
                          }}
                          className="text-xs font-mono font-black text-blue-700 dark:text-blue-300 hover:underline cursor-pointer"
                          title="Clique para editar saldo manualmente"
                        >
                          {fmtCurrency(bank.balance)}
                        </button>
                      )}

                      <FinancialAuditLogButton
                        module="treasury"
                        initialSearch={getLabel(bank.id, bank.name)}
                        title={`Log de Alterações — ${getLabel(bank.id, bank.name)}`}
                        users={users}
                        variant="icon"
                      />

                      {config.bankAccounts.length > 1 && !bank.id.startsWith('bank_sicoob') && (
                        <button
                          type="button"
                          onClick={() => handleRemoveBankAccount(bank.id)}
                          className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                          title="Remover conta"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {statementPanelAccId === bank.id && (
                    <div className="pt-1.5 space-y-2">
                      <BankStatementSyncCard
                        accounts={config.bankAccounts.map(b => ({ ...b, name: getLabel(b.id, b.name) }))}
                        preselectedAccountId={bank.id}
                        lockAccount
                        compact
                        onApplySyncedAccount={handleApplySyncedStatement}
                      />
                      {(bank.statementHistory?.length || 0) > 0 && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/60 p-2 space-y-1">
                          <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400 block">
                            Histórico de extratos desta conta ({bank.statementHistory!.length})
                          </span>
                          {bank.statementHistory!.map((h, idx) => (
                            <div key={`${h.syncedAt}-${idx}`} className="flex items-center justify-between gap-2 text-[10px]">
                              {h.fileUrl ? (
                                <a
                                  href={h.fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 min-w-0 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                                  title={h.fileName}
                                >
                                  <Paperclip className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{h.statementDate ? fmtDateBr(h.statementDate) : fmtDateBr(h.syncedAt)} • {h.fileName}</span>
                                </a>
                              ) : (
                                <span className="truncate text-slate-500" title={h.fileName}>
                                  {h.statementDate ? fmtDateBr(h.statementDate) : fmtDateBr(h.syncedAt)} • {h.fileName}
                                </span>
                              )}
                              <span className="font-mono font-black text-slate-700 dark:text-slate-200 shrink-0">
                                {fmtCurrency(h.balance)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(calc.outflowsByBank[bank.id]?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        openAudit(
                          `Saídas Pagas • ${getLabel(bank.id, bank.name)}`,
                          'Pagamentos baixados com esta conta como Banco de Saída no período',
                          'rose',
                          calc.outflowsByBank[bank.id]
                        )
                      }
                      className="w-full flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-700/50 text-[10px] text-slate-500 dark:text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Ver gastos pagos por esta conta"
                    >
                      <span className="inline-flex items-center gap-1">
                        <ArrowDownCircle className="w-2.5 h-2.5 text-rose-500" />
                        Saídas no período ({calc.outflowsByBank[bank.id].length})
                      </span>
                      <span className="font-mono font-black text-rose-600 dark:text-rose-400">
                        -{fmtCurrency(calc.outflowsByBank[bank.id].reduce((s, i) => s + (i.amount || 0), 0))}
                      </span>
                    </button>
                  )}

                  {(bank.lastStatementFileName || bank.agency || bank.accountNumber) && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-700/50 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="truncate font-mono">
                        {bank.agency || bank.accountNumber
                          ? `Ag ${bank.agency || '-'} • Cc ${bank.accountNumber || '-'}`
                          : 'Sincronizado via extrato'}
                      </span>
                      {bank.lastStatementFileUrl ? (
                        <a
                          href={bank.lastStatementFileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                          title={`Abrir extrato anexado: ${bank.lastStatementFileName || 'Extrato'}`}
                        >
                          <Paperclip className="w-2.5 h-2.5" />
                          <span>
                            Extrato {bank.lastStatementDate ? fmtDateBr(bank.lastStatementDate) : 'OK'}
                          </span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      ) : bank.lastStatementFileName ? (
                        <span
                          className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400 shrink-0"
                          title={bank.lastStatementFileName}
                        >
                          <Paperclip className="w-2.5 h-2.5" />
                          <span>Extrato {bank.lastStatementDate ? fmtDateBr(bank.lastStatementDate) : 'Sincronizado'}</span>
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
            {calc.outflowsUnlinked.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  openAudit(
                    'Saídas sem Conta Bancária Vinculada',
                    'Pagamentos sem Banco de Saída correspondente a uma conta da Tesouraria',
                    'amber',
                    calc.outflowsUnlinked
                  )
                }
                className="w-full p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2 text-[10.5px] text-amber-700 dark:text-amber-300 cursor-pointer hover:bg-amber-100/70"
                title="Ver pagamentos sem conta bancária vinculada"
              >
                <span className="inline-flex items-center gap-1 font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  Saídas sem conta vinculada ({calc.outflowsUnlinked.length})
                </span>
                <span className="font-mono font-black">
                  {fmtCurrency(calc.outflowsUnlinked.reduce((s, i) => s + (i.amount || 0), 0))}
                </span>
              </button>
            )}
          </div>

          {/* Consolidado: Total em Caixa (Saldo Real) */}
          <div className="relative p-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md">
            <CalcInfoTooltip
              title="Total em Caixa (Saldo Real)"
              formula="Σ Saldos Atuais de Todas as Contas Bancárias"
              placement="top-right"
              tone="dark"
              items={[
                ...config.bankAccounts.slice(0, 6).map(b => ({
                  label: getLabel(b.id, b.name),
                  value: fmtCurrency(b.balance),
                  sign: '+' as const,
                  highlight: 'cyan' as const,
                })),
                { label: 'Total em Caixa', value: fmtCurrency(calc.totalEmCaixa), sign: '=', highlight: 'emerald' },
              ]}
              description="Soma automática de todas as contas bancárias cadastradas acima. Não inclui limites de crédito."
            />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-100 block pr-6">
              Total em Caixa (Saldo Real)
            </span>
            <div className="text-2xl font-black mt-0.5">{fmtCurrency(calc.totalEmCaixa)}</div>
            <span className="text-[10px] text-blue-100/80 block mt-0.5">
              Soma automática de {config.bankAccounts.length} conta(s) bancária(s)
            </span>
          </div>

          {/* Limites / Crédito */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-indigo-400" />
                Limites / Crédito Disponível
              </span>
              <FinancialAuditLogButton
                module="treasury"
                initialSearch="Limite de Crédito"
                title="Log de Alterações — Limites / Crédito Disponível"
                users={users}
                variant="icon"
              />
            </div>

            {config.creditLimits.map(lim => {
              const isEditingVal = editingBalanceId === `limit:${lim.id}`;
              const limitLabel = getLabel(lim.id, lim.name);
              return (
                <div
                  key={lim.id}
                  className="p-3 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-800/50 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                    {renderEditableLabel(lim.id, lim.name)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {isEditingVal ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          step="0.01"
                          value={editingBalanceVal}
                          onChange={e => setEditingBalanceVal(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitBalanceEdit(lim.id, 'limit');
                            if (e.key === 'Escape') setEditingBalanceId(null);
                          }}
                          autoFocus
                          className="w-24 px-1.5 py-0.5 text-xs font-mono font-bold rounded border border-indigo-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none text-right"
                        />
                        <button
                          type="button"
                          onClick={() => commitBalanceEdit(lim.id, 'limit')}
                          className="p-1 rounded bg-emerald-600 text-white cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBalanceId(`limit:${lim.id}`);
                          setEditingBalanceVal(String(lim.limitValue || 0));
                        }}
                        className="text-xs font-mono font-black text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer shrink-0"
                        title="Clique para editar limite"
                      >
                        {fmtCurrency(lim.limitValue)}
                      </button>
                    )}
                    <FinancialAuditLogButton
                      module="treasury"
                      initialSearch={limitLabel}
                      title={`Log de Alterações — ${limitLabel}`}
                      users={users}
                      variant="icon"
                    />
                  </div>
                </div>
              );
            })}

            <div className="relative p-3.5 rounded-2xl bg-slate-900 dark:bg-slate-950 text-white border border-indigo-500/40">
              <CalcInfoTooltip
                title="Disponível Total (Caixa + Limites)"
                formula="Total em Caixa (Saldo Real) + Σ Limites de Crédito Disponíveis"
                placement="top-right"
                tone="dark"
                items={[
                  { label: 'Total em Caixa (Saldo Real)', value: fmtCurrency(calc.totalEmCaixa), sign: '+', highlight: 'emerald' },
                  { label: 'Total de Limites / Crédito', value: fmtCurrency(calc.totalLimites), sign: '+', highlight: 'indigo' },
                  { label: 'Disponível Total', value: fmtCurrency(calc.disponivelTotal), sign: '=', highlight: 'cyan' },
                ]}
                description="Liquidez imediata máxima considerando os saldos reais em conta somados às linhas de crédito disponíveis."
              />
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 block pr-6">
                Disponível Total (Caixa + Limites)
              </span>
              <div className="text-xl font-black text-white mt-0.5">{fmtCurrency(calc.disponivelTotal)}</div>
            </div>
          </div>
        </div>

        {/* ================================================================= */}
        {/* COLUNA CENTRAL + DIREITA (BLOCOS B, C E D)                        */}
        {/* ================================================================= */}
        <div className="xl:col-span-8 space-y-5">
          {/* =============================================================== */}
          {/* BLOCO B — Contas a Receber em Aberto (A Vencer + Vencidos)      */}
          {/* =============================================================== */}
          <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <ArrowUpCircle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Contas a Receber — Em Aberto (A Vencer + Vencidos)
                  </h3>
                  <span className="text-[10px] text-slate-400">
                    Recebíveis futuros e em atraso que compõem a projeção de caixa • clique em qualquer card para auditar
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <FinancialAuditLogButton
                  module="receivables"
                  users={users}
                  variant="compact"
                  label="Log"
                  title="Log de Alterações — Contas a Receber"
                />
                {calc.totalReceberVencidoGeral > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/40 animate-pulse">
                    <AlertTriangle className="w-3 h-3" />
                    {calc.recBoletoVencido.length + calc.recFaturaVencido.length} título(s) vencido(s)
                  </span>
                )}
              </div>
            </div>

            {/* Agrupamento visual: Linhas 1 e 2 à esquerda + Resumo Consolidado (A Vencer + Vencidos) ao lado */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
              <div className="lg:col-span-9 space-y-3">
                {/* Linha 1: A Vencer (Em Aberto — Relatório CreditoAVencer) */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-violet-600 dark:text-violet-300 flex items-center gap-1.5">
                    <Calendar className="w-3 h-3" />
                    A Receber / A Vencer (Em Aberto — Relatório CreditoAVencer)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => openAudit('Boletos A Vencer', 'Boletos em aberto (Portador 15 / BOLETO) com vencimento a partir de hoje (CreditoAVencer)', 'blue', calc.recBoletoAVencer)}
                      className="relative group text-left p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-blue-400 transition-all cursor-pointer"
                    >
                      <CalcInfoTooltip
                        title="A Receber — Boletos (A Vencer)"
                        formula="Σ Títulos em Aberto (Portador 15 / BOLETO) com Vencimento ≥ Hoje"
                        placement="top-left"
                        items={[
                          { label: 'Qtd. Boletos', value: `${calc.recBoletoAVencer.length} título(s)`, sign: 'info', highlight: 'cyan' },
                          { label: 'Total Boletos A Vencer', value: fmtCurrency(calc.totalReceberBoletoAVencer), sign: '=', highlight: 'cyan' },
                        ]}
                        description="Classificado pelo portador do relatório Atua (15 / BOLETO). Exclui títulos já baixados ou vencidos."
                      />
                      <div className="flex items-center justify-between gap-1 pl-6">
                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 truncate">
                          A Receber (Boletos)
                        </span>
                        {renderExtractIcon(calc.recBoletoAVencer.length, 'blue', 'Ver extrato de Boletos A Vencer')}
                      </div>
                      <span className="text-base xl:text-lg font-black text-slate-900 dark:text-white mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberBoletoAVencer)}
                      </span>
                      <span className="text-[10px] text-slate-400">{calc.recBoletoAVencer.length} boleto(s) • 15 / BOLETO</span>
                    </button>

                    <div
                      onClick={() => openAudit('Faturas A Vencer', 'Faturas / Depósito em Conta (Portador 12 / DEPOSIT) em aberto com vencimento a partir de hoje (CreditoAVencer)', 'blue', calc.recFaturaAVencer)}
                      className="relative group text-left p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-blue-400 transition-all cursor-pointer"
                    >
                      <CalcInfoTooltip
                        title="A Receber — Faturas (A Vencer)"
                        formula="Σ Títulos em Aberto (Portador 12 / DEPOSIT) com Vencimento ≥ Hoje"
                        placement="top-left"
                        items={[
                          { label: 'Qtd. Faturas', value: `${calc.recFaturaAVencer.length} título(s)`, sign: 'info', highlight: 'indigo' },
                          { label: 'Total Faturas A Vencer', value: fmtCurrency(calc.totalReceberFaturaAVencer), sign: '=', highlight: 'indigo' },
                        ]}
                        description="Classificado pelo portador do relatório Atua (12 / DEPOSIT — depósito em conta / fatura)."
                      />
                      <div className="flex items-center justify-between gap-1 pl-6">
                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 truncate">
                          A Receber (Faturas)
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={handleToggleFaturaAtualizada}
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-black border cursor-pointer transition-colors shrink-0 ${
                              config.faturaAtualizada
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                            }`}
                            title="Clique para alternar se a fatura está atualizada"
                          >
                            At.: {config.faturaAtualizada ? 'Sim' : 'Não'}
                          </button>
                          {renderExtractIcon(calc.recFaturaAVencer.length, 'blue', 'Ver extrato de Faturas A Vencer')}
                        </div>
                      </div>
                      <span className="text-base xl:text-lg font-black text-slate-900 dark:text-white mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberFaturaAVencer)}
                      </span>
                      <span className="text-[10px] text-slate-400">{calc.recFaturaAVencer.length} fatura(s) • 12 / DEPOSIT</span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openAudit('Total A Vencer (Boleto + Fatura)', 'Todos os títulos a vencer em aberto — espelho do Relatório CreditoAVencer', 'blue', [
                          ...calc.recBoletoAVencer,
                          ...calc.recFaturaAVencer,
                        ].sort((a, b) => (a.date || '').localeCompare(b.date || '')))
                      }
                      className="relative group text-left p-3 rounded-2xl bg-violet-50/90 dark:bg-violet-950/40 border border-violet-300 dark:border-violet-700 hover:border-violet-500 transition-all cursor-pointer"
                    >
                      <CalcInfoTooltip
                        title="Total A Vencer (Bol. + Fat.)"
                        formula="Boletos A Vencer + Faturas A Vencer"
                        placement="top-left"
                        items={[
                          { label: `Boletos (${calc.recBoletoAVencer.length})`, value: fmtCurrency(calc.totalReceberBoletoAVencer), sign: '+', highlight: 'cyan' },
                          { label: `Faturas (${calc.recFaturaAVencer.length})`, value: fmtCurrency(calc.totalReceberFaturaAVencer), sign: '+', highlight: 'indigo' },
                          { label: 'Total A Vencer', value: fmtCurrency(calc.totalReceberAVencerGeral), sign: '=', highlight: 'indigo' },
                        ]}
                        description="Espelho exato do card A Vencer do Financeiro (Relatório CreditoAVencer)."
                      />
                      <div className="flex items-center justify-between gap-1 pl-6">
                        <span className="text-[10px] font-black uppercase text-violet-700 dark:text-violet-300 truncate">
                          Total A Vencer (Bol. + Fat.)
                        </span>
                        {renderExtractIcon(calc.recBoletoAVencer.length + calc.recFaturaAVencer.length, 'violet', 'Ver extrato completo A Vencer')}
                      </div>
                      <span className="text-base xl:text-lg font-black text-violet-800 dark:text-violet-200 mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberAVencerGeral)}
                      </span>
                      <span className="text-[10px] text-violet-600/85 dark:text-violet-300/80">
                        {calc.recBoletoAVencer.length + calc.recFaturaAVencer.length} título(s) a vencer
                      </span>
                    </button>
                  </div>
                </div>

                {/* Linha 2: Vencidos em Atraso (Contas a Receber) */}
                <div className="space-y-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400 block">
                    Vencidos em Atraso (Contas a Receber)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => openAudit('Total de Boletos Vencidos', 'Boletos vencidos (Portador 15 / BOLETO) do Contas a Receber sem baixa', 'rose', calc.recBoletoVencido)}
                      className="group text-left p-3 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 truncate">
                          Boletos Vencidos
                        </span>
                        {renderExtractIcon(calc.recBoletoVencido.length, 'rose', 'Ver extrato de Boletos Vencidos')}
                      </div>
                      <span className="text-base xl:text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberBoletoVencido)}
                      </span>
                      <span className="text-[10px] text-rose-500/80">{calc.recBoletoVencido.length} boleto(s) • 15 / BOLETO</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openAudit('Total de Faturas Vencidas', 'Faturas / Depósito em Conta vencidas (Portador 12 / DEPOSIT) sem baixa', 'rose', calc.recFaturaVencido)}
                      className="group text-left p-3 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 truncate">
                          Faturas Vencidas
                        </span>
                        {renderExtractIcon(calc.recFaturaVencido.length, 'rose', 'Ver extrato de Faturas Vencidas')}
                      </div>
                      <span className="text-base xl:text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberFaturaVencido)}
                      </span>
                      <span className="text-[10px] text-rose-500/80">{calc.recFaturaVencido.length} fatura(s) • 12 / DEPOSIT</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        openAudit('Total Vencido a Receber (Boleto + Fatura)', 'Todos os títulos do Contas a Receber vencidos', 'rose', [
                          ...calc.recBoletoVencido,
                          ...calc.recFaturaVencido,
                        ])
                      }
                      className="relative group text-left p-3 rounded-2xl bg-rose-600 text-white shadow-sm hover:bg-rose-500 transition-all cursor-pointer"
                    >
                      <CalcInfoTooltip
                        title="Total Vencido a Receber"
                        formula="Boletos Vencidos + Faturas Vencidas (Em Aberto < Hoje)"
                        placement="top-left"
                        tone="dark"
                        items={[
                          { label: `Boletos Vencidos (${calc.recBoletoVencido.length})`, value: fmtCurrency(calc.totalReceberBoletoVencido), sign: '+', highlight: 'amber' },
                          { label: `Faturas Vencidas (${calc.recFaturaVencido.length})`, value: fmtCurrency(calc.totalReceberFaturaVencido), sign: '+', highlight: 'rose' },
                          { label: 'Total Vencido a Receber', value: fmtCurrency(calc.totalReceberVencidoGeral), sign: '=', highlight: 'rose' },
                        ]}
                        description="Acumulado de títulos vencidos ainda não recebidos (inclui anos anteriores)."
                      />
                      <div className="flex items-center justify-between gap-1 pl-6">
                        <span className="text-[10px] font-black uppercase text-rose-100 truncate">
                          Total Vencido (Bol. + Fat.)
                        </span>
                        {renderExtractIcon(calc.recBoletoVencido.length + calc.recFaturaVencido.length, 'solid', 'Ver extrato completo de Vencidos')}
                      </div>
                      <span className="text-base xl:text-lg font-black text-white mt-1 block whitespace-nowrap">
                        {fmtCurrency(calc.totalReceberVencidoGeral)}
                      </span>
                      <span className="text-[10px] text-rose-100/85">
                        {calc.recBoletoVencido.length + calc.recFaturaVencido.length} título(s) em atraso
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Card Resumo Consolidado (A Vencer + Vencidos) ao lado das duas linhas */}
              <div className="lg:col-span-3 flex">
                <button
                  type="button"
                  onClick={() =>
                    openAudit(
                      'Recebíveis Totais em Aberto (A Vencer + Vencidos)',
                      'Soma consolidada de todos os títulos a vencer e vencidos que compõem a projeção de caixa',
                      'blue',
                      [
                        ...calc.recBoletoVencido,
                        ...calc.recFaturaVencido,
                        ...calc.recBoletoAVencer,
                        ...calc.recFaturaAVencer,
                      ].sort((a, b) => (a.date || '').localeCompare(b.date || ''))
                    )
                  }
                  className="relative group w-full text-left p-4 rounded-2xl bg-gradient-to-br from-blue-600 via-indigo-600 to-blue-700 text-white border border-blue-400/40 shadow-md hover:brightness-110 transition-all cursor-pointer flex flex-col justify-between gap-3"
                  title="Clique para auditar todos os recebíveis em aberto (A Vencer + Vencidos)"
                >
                  <CalcInfoTooltip
                    title="Total Consolidado (A Receber + Vencidos)"
                    formula="Total A Vencer (Bol. + Fat.) + Total Vencido a Receber (Bol. + Fat.)"
                    placement="top-left"
                    tone="dark"
                    items={[
                      { label: `A Vencer (${calc.recBoletoAVencer.length + calc.recFaturaAVencer.length} tít.)`, value: fmtCurrency(calc.totalReceberAVencerGeral), sign: '+', highlight: 'cyan' },
                      { label: `Vencidos (${calc.recBoletoVencido.length + calc.recFaturaVencido.length} tít.)`, value: fmtCurrency(calc.totalReceberVencidoGeral), sign: '+', highlight: 'rose' },
                      { label: 'Recebíveis Totais em Aberto', value: fmtCurrency(calc.totalRecebiveisProjecao), sign: '=', highlight: 'emerald' },
                    ]}
                    description="Soma exata de todos os recebíveis futuros e vencidos que entram na Projeção de Fechamento do Mês."
                  />
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5 pl-6">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-white/15 text-blue-100 border border-white/20">
                        Consolidado • Projeção
                      </span>
                      {renderExtractIcon(
                        calc.recBoletoAVencer.length + calc.recFaturaAVencer.length + calc.recBoletoVencido.length + calc.recFaturaVencido.length,
                        'solid',
                        'Ver extrato consolidado (A Vencer + Vencidos)'
                      )}
                    </div>
                    <span className="text-[10.5px] font-black uppercase tracking-wider text-blue-100 block leading-tight">
                      Total A Receber + Vencidos
                    </span>
                  </div>

                  <div>
                    <span className="text-xl 2xl:text-2xl font-black text-white tracking-tight block whitespace-nowrap">
                      {fmtCurrency(calc.totalRecebiveisProjecao)}
                    </span>
                    <span className="text-[10.5px] font-bold text-blue-100/90 block mt-0.5">
                      {calc.recBoletoAVencer.length + calc.recFaturaAVencer.length + calc.recBoletoVencido.length + calc.recFaturaVencido.length} título(s) em aberto
                    </span>
                  </div>

                  <div className="pt-2.5 border-t border-white/20 space-y-1 text-[10px] text-blue-100/90">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate">A Vencer ({calc.recBoletoAVencer.length + calc.recFaturaAVencer.length})</span>
                      <span className="font-mono font-bold text-white whitespace-nowrap">{fmtCurrency(calc.totalReceberAVencerGeral)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate">+ Vencidos ({calc.recBoletoVencido.length + calc.recFaturaVencido.length})</span>
                      <span className="font-mono font-bold text-rose-200 whitespace-nowrap">{fmtCurrency(calc.totalReceberVencidoGeral)}</span>
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* =============================================================== */}
          {/* BLOCO C — Contas a Pagar: Obrigações em Aberto & Vencidos       */}
          {/* =============================================================== */}
          <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Contas a Pagar — Obrigações em Aberto & Vencidos
                  </h3>
                  <span className="text-[10px] text-slate-400">Sincronizado com Contas a Pagar, Fretes em Aberto e Folha — baixas abatem automaticamente</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <FinancialAuditLogButton
                  module="payables"
                  users={users}
                  variant="compact"
                  label="Log"
                  title="Log de Alterações — Contas a Pagar"
                />
                {calc.totalVencidoGeral > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/40 animate-pulse">
                    <AlertTriangle className="w-3 h-3" />
                    {calc.vencidosBoleto.length + calc.vencidosFatura.length} título(s) vencido(s)
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => openAudit('Boletos a Pagar Vencidos', 'Boletos do Contas a Pagar vencidos e não baixados', 'rose', calc.vencidosBoleto)}
                className="group text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 truncate">
                    Boletos a Pagar Vencidos
                  </span>
                  {renderExtractIcon(calc.vencidosBoleto.length, 'rose', 'Ver extrato de Boletos a Pagar Vencidos')}
                </div>
                <span className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block">
                  {fmtCurrency(calc.totalVencidoBoleto)}
                </span>
                <span className="text-[10px] text-rose-500/80">{calc.vencidosBoleto.length} boleto(s)</span>
              </button>

              <button
                type="button"
                onClick={() => openAudit('Faturas / Guias / Fretes a Pagar Vencidos', 'Faturas, guias tributárias e fretes em aberto vencidos no Contas a Pagar', 'rose', calc.vencidosFatura)}
                className="group text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 truncate">
                    Faturas / Guias / Fretes Vencidos
                  </span>
                  {renderExtractIcon(calc.vencidosFatura.length, 'rose', 'Ver extrato de Faturas / Guias / Fretes Vencidos')}
                </div>
                <span className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block">
                  {fmtCurrency(calc.totalVencidoFatura)}
                </span>
                <span className="text-[10px] text-rose-500/80">{calc.vencidosFatura.length} documento(s)</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  openAudit('Total Vencido a Pagar (Boleto + Fatura)', 'Todos os títulos do Contas a Pagar vencidos em aberto', 'rose', [
                    ...calc.vencidosBoleto,
                    ...calc.vencidosFatura,
                  ])
                }
                className="relative group text-left p-3.5 rounded-2xl bg-rose-600 text-white shadow-sm hover:bg-rose-500 transition-all cursor-pointer"
              >
                <CalcInfoTooltip
                  title="Total Vencido a Pagar"
                  formula="Boletos a Pagar Vencidos + Faturas / Guias / Fretes Vencidos"
                  placement="top-left"
                  tone="dark"
                  items={[
                    { label: `Boletos Vencidos (${calc.vencidosBoleto.length})`, value: fmtCurrency(calc.totalVencidoBoleto), sign: '+', highlight: 'amber' },
                    { label: `Faturas/Guias/Fretes (${calc.vencidosFatura.length})`, value: fmtCurrency(calc.totalVencidoFatura), sign: '+', highlight: 'rose' },
                    { label: 'Total Vencido a Pagar', value: fmtCurrency(calc.totalVencidoGeral), sign: '=', highlight: 'rose' },
                  ]}
                  description="Todas as obrigações vencidas em aberto no período (desconsidera itens já baixados ou cancelados)."
                />
                <div className="flex items-center justify-between gap-1 pl-6">
                  <span className="text-[10px] font-black uppercase text-rose-100 truncate">
                    Total Vencido a Pagar (Boleto + Fatura)
                  </span>
                  {renderExtractIcon(calc.vencidosBoleto.length + calc.vencidosFatura.length, 'solid', 'Ver extrato completo de Vencidos a Pagar')}
                </div>
                <span className="text-xl font-black text-white mt-1 block">
                  {fmtCurrency(calc.totalVencidoGeral)}
                </span>
                <span className="text-[10px] text-rose-100/85">
                  {calc.vencidosBoleto.length + calc.vencidosFatura.length} pendência(s) vencida(s)
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => openAudit('Total a Vencer (Boleto + Fatura)', 'Obrigações futuras dentro do período', 'amber', calc.aVencerTodos)}
                className="group text-left p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 hover:border-amber-500 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-300 truncate">
                    Total a Vencer (Boleto + Fatura)
                  </span>
                  {renderExtractIcon(calc.aVencerTodos.length, 'amber', 'Ver extrato de Obrigações a Vencer')}
                </div>
                <span className="text-xl font-black text-amber-800 dark:text-amber-200 mt-1 block">
                  {fmtCurrency(calc.totalAVencer)}
                </span>
                <span className="text-[10px] text-amber-600/80 dark:text-amber-400">
                  {calc.aVencerTodos.length} título(s) a vencer
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  openAudit('Total Geral a Pagar (Vencido + A Vencer)', 'Passivo aberto consolidado', 'rose', [
                    ...calc.vencidosBoleto,
                    ...calc.vencidosFatura,
                    ...calc.aVencerTodos,
                  ])
                }
                className="relative group text-left p-3.5 rounded-2xl bg-slate-900 dark:bg-slate-950 text-white border border-rose-500/40 hover:border-rose-400 transition-all cursor-pointer"
              >
                <CalcInfoTooltip
                  title="Total Geral a Pagar"
                  formula="Total Vencido a Pagar + Total a Vencer (No Prazo)"
                  placement="top-left"
                  tone="dark"
                  items={[
                    { label: 'Total Vencido a Pagar', value: fmtCurrency(calc.totalVencidoGeral), sign: '+', highlight: 'rose' },
                    { label: 'Total a Vencer', value: fmtCurrency(calc.totalAVencer), sign: '+', highlight: 'amber' },
                    { label: 'Passivo Aberto Total', value: fmtCurrency(calc.totalGeralAPagar), sign: '=', highlight: 'rose' },
                  ]}
                  description="Consolida todas as contas a pagar abertas (Fretes, Guias Tributárias, Notas Fiscais, Avulsos e Folha)."
                />
                <div className="flex items-center justify-between gap-1 pl-6">
                  <span className="text-[10px] font-black uppercase text-rose-300 truncate">
                    Total Geral a Pagar (Vencido + A Vencer)
                  </span>
                  {renderExtractIcon(
                    calc.vencidosBoleto.length + calc.vencidosFatura.length + calc.aVencerTodos.length,
                    'solid',
                    'Ver extrato completo do Contas a Pagar'
                  )}
                </div>
                <span className="text-xl font-black text-white mt-1 block">
                  {fmtCurrency(calc.totalGeralAPagar)}
                </span>
                <span className="text-[10px] text-slate-400">Passivo aberto total no período</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* DEMONSTRATIVO INDEPENDENTE — Já Recebido no Período (Baixado no Caixa) */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-emerald-200/80 dark:border-emerald-900/60 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Demonstrativo de Recebimentos Realizados no Período (Já Recebido)
                </h3>
                <span className="text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  Demonstrativo • Informativo
                </span>
              </div>
              <span className="text-[10px] text-slate-400 block mt-0.5">
                Entradas de boletos e faturas já baixadas no caixa no período selecionado • bloco informativo (não entra na soma de recebíveis futuros da projeção)
              </span>
            </div>
          </div>
          <FinancialAuditLogButton
            module="receivables"
            defaultAction="payment"
            users={users}
            variant="compact"
            label="Log de Recebimentos"
            title="Log de Alterações — Recebimentos Baixados"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => openAudit('Total Boleto Recebido', 'Boletos baixados no período (Portador 15 / BOLETO)', 'emerald', calc.recBoletoPago)}
            className="group text-left p-3.5 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-500 transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 truncate">
                Total Boleto Recebido
              </span>
              {renderExtractIcon(calc.recBoletoPago.length, 'emerald', 'Ver extrato de Boletos Recebidos')}
            </div>
            <span className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-1 block">
              {fmtCurrency(calc.totalRecebidoBoleto)}
            </span>
            <span className="text-[10px] text-slate-400">{calc.recBoletoPago.length} baixado(s) • 15 / BOLETO</span>
          </button>

          <button
            type="button"
            onClick={() => openAudit('Total Fatura Recebida', 'Faturas / Depósito em Conta baixadas no período (Portador 12 / DEPOSIT)', 'emerald', calc.recFaturaPago)}
            className="group text-left p-3.5 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-500 transition-all cursor-pointer"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 truncate">
                Total Fatura Recebida
              </span>
              {renderExtractIcon(calc.recFaturaPago.length, 'emerald', 'Ver extrato de Faturas Recebidas')}
            </div>
            <span className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-1 block">
              {fmtCurrency(calc.totalRecebidoFatura)}
            </span>
            <span className="text-[10px] text-slate-400">{calc.recFaturaPago.length} baixada(s) • 12 / DEPOSIT</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openAudit('Total Recebido no Período', 'Todas as entradas baixadas no caixa (Boletos + Faturas/Depósito)', 'emerald', [
                ...calc.recBoletoPago,
                ...calc.recFaturaPago,
              ])
            }
            className="relative group text-left p-3.5 rounded-2xl bg-emerald-600 text-white shadow-sm hover:bg-emerald-500 transition-all cursor-pointer"
          >
            <CalcInfoTooltip
              title="Total Recebido no Período (Demonstrativo)"
              formula="Total Boleto Recebido + Total Fatura Recebida"
              placement="top-left"
              tone="dark"
              items={[
                { label: `Boletos Recebidos (${calc.recBoletoPago.length})`, value: fmtCurrency(calc.totalRecebidoBoleto), sign: '+', highlight: 'emerald' },
                { label: `Faturas Recebidas (${calc.recFaturaPago.length})`, value: fmtCurrency(calc.totalRecebidoFatura), sign: '+', highlight: 'cyan' },
                { label: 'Total Recebido', value: fmtCurrency(calc.totalRecebidoGeral), sign: '=', highlight: 'emerald' },
              ]}
              description="Bloco demonstrativo das entradas já liquidadas no período; não entra na soma de recebíveis futuros da projeção."
            />
            <div className="flex items-center justify-between gap-1 pl-6">
              <span className="text-[10px] font-black uppercase text-emerald-100 truncate">
                Total Recebido no Período
              </span>
              {renderExtractIcon(calc.recBoletoPago.length + calc.recFaturaPago.length, 'solid', 'Ver extrato completo de Recebimentos')}
            </div>
            <span className="text-xl font-black text-white mt-1 block">
              {fmtCurrency(calc.totalRecebidoGeral)}
            </span>
            <span className="text-[10px] text-emerald-100/85">
              {calc.recBoletoPago.length + calc.recFaturaPago.length} recebimento(s) efetivado(s)
            </span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* BLOCO D — Saídas Efetivadas (Sincronizadas com Planilha & Contas a Pagar) */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-rose-600/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <ArrowDownCircle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Saídas Efetivadas — Pagamentos Realizados (Planilha & Contas a Pagar)
              </h3>
              <span className="text-[10px] text-slate-400">
                Sincronizado com Planilha Embarque, Resultado Financeiro e Contas a Pagar (embarques finalizados/importados e títulos baixados)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <FinancialAuditLogButton
              module="payables"
              defaultAction="payment"
              users={users}
              variant="compact"
              label="Log de Baixas"
              title="Log de Alterações — Saídas Efetivadas / Baixas Pagas"
            />
            <button
              type="button"
              onClick={() =>
                openAudit('Total Pago no Período (Saídas Efetivadas)', 'Todos os pagamentos efetivados na Planilha Embarque e Contas a Pagar', 'rose', [
                  ...calc.outAdiantamentos,
                  ...calc.outSaldos,
                  ...calc.outEspecialMotorista,
                  ...calc.outReformaEstrutura,
                  ...calc.outImpostosPagos,
                  ...calc.outDespesasGerais1,
                  ...calc.outDespesasGerais2,
                  ...calc.outDespesasGerais3,
                ])
              }
              className="relative pl-8 px-4 py-2 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-right cursor-pointer transition-all shadow-sm"
            >
              <CalcInfoTooltip
                title="Total Pago no Período (Saídas Efetivadas)"
                formula="Adiantamentos + Saldos + Especial + Reforma + Impostos + Desp. Gerais (1, 2 e 3)"
                placement="top-left"
                tone="dark"
                items={[
                  { label: 'Adiantamentos + Saldos', value: fmtCurrency(calc.totalOutAdiantamentos + calc.totalOutSaldos), sign: '+', highlight: 'amber' },
                  { label: 'Especial + Reforma', value: fmtCurrency(calc.totalOutEspecial + calc.totalOutReforma), sign: '+', highlight: 'cyan' },
                  { label: 'Impostos Pagos (Guias)', value: fmtCurrency(calc.totalOutImpostos), sign: '+', highlight: 'indigo' },
                  { label: 'Despesas Gerais (1+2+3)', value: fmtCurrency(calc.totalOutDesp1 + calc.totalOutDesp2 + calc.totalOutDesp3), sign: '+', highlight: 'rose' },
                  { label: 'Total Pago no Período', value: fmtCurrency(calc.totalPagoPeriodo), sign: '=', highlight: 'rose' },
                ]}
                description="Soma de todos os pagamentos efetivamente quitados no período, sincronizado com a Planilha de Embarques e Contas a Pagar."
              />
              <span className="text-[9.5px] font-black uppercase text-rose-100 block">
                Total Pago no Período (Sincronizado Financeiro)
              </span>
              <span className="text-lg font-black">{fmtCurrency(calc.totalPagoPeriodo)}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { key: 'out_adiantamentos', label: 'Adiantamentos Pagos', value: calc.totalOutAdiantamentos, items: calc.outAdiantamentos },
            { key: 'out_saldos', label: 'Saldos Pagos', value: calc.totalOutSaldos, items: calc.outSaldos },
            { key: 'out_especial', label: 'Especial / Motorista / Direto', value: calc.totalOutEspecial, items: calc.outEspecialMotorista },
            { key: 'out_reforma', label: 'Reforma / Estrutura / Casa', value: calc.totalOutReforma, items: calc.outReformaEstrutura },
            { key: 'out_impostos', label: 'Total Impostos Pagos (Guias)', value: calc.totalOutImpostos, items: calc.outImpostosPagos },
            { key: 'out_desp_1', label: 'Despesas Gerais 1', value: calc.totalOutDesp1, items: calc.outDespesasGerais1 },
            { key: 'out_desp_2', label: 'Despesas Gerais 2', value: calc.totalOutDesp2, items: calc.outDespesasGerais2 },
            { key: 'out_desp_3', label: 'Despesas Gerais 3', value: calc.totalOutDesp3, items: calc.outDespesasGerais3 },
          ].map(card => {
            const withReceiptCount = card.items.filter(it => it.hasReceipt).length;
            const cardDisplayLabel = getLabel(card.key, card.label);
            return (
              <div
                key={card.key}
                onClick={() => openAudit(cardDisplayLabel, 'Pagamentos efetivados sincronizados com Planilha Embarque e Contas a Pagar', 'rose', card.items)}
                className="group p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-rose-400 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10.5px] font-bold uppercase text-slate-600 dark:text-slate-300 truncate">
                    {renderEditableLabel(card.key, card.label)}
                  </span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <FinancialAuditLogButton
                      module="treasury"
                      initialSearch={cardDisplayLabel}
                      title={`Log de Alterações — ${cardDisplayLabel}`}
                      users={users}
                      variant="icon"
                    />
                    {renderExtractIcon(card.items.length, 'rose', `Ver extrato de ${cardDisplayLabel}`)}
                  </div>
                </div>
                <div className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1">
                  {fmtCurrency(card.value)}
                </div>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  {card.items.length} pagamento(s) • {withReceiptCount} c/ comprovante
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 3. CARD DE FECHAMENTO: "DENOMINADOR REAL DO CAIXA"                    */}
      {/* ===================================================================== */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-indigo-500/40 p-6 shadow-xl text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                Denominador Real do Caixa
              </h3>
              <p className="text-xs text-indigo-200/75">
                Fechamento executivo de tesouraria — saldo real atual e projeção de sobra ou déficit do período
              </p>
            </div>
          </div>
          <FinancialAuditLogButton
            module="all"
            users={users}
            variant="header"
            label="Log de Alterações (Geral)"
            title="Log de Alterações — Fluxo de Caixa Completo"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Caixa Real Atual */}
          <div className="relative p-5 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
            <CalcInfoTooltip
              title="1. Caixa Real Atual"
              formula="Σ Saldos Atuais das Contas Bancárias da Tesouraria"
              placement="top-right"
              tone="dark"
              items={[
                ...config.bankAccounts.slice(0, 6).map(b => ({
                  label: getLabel(b.id, b.name),
                  value: fmtCurrency(b.balance),
                  sign: '+' as const,
                  highlight: 'emerald' as const,
                })),
                { label: 'Caixa Real Atual', value: fmtCurrency(calc.caixaRealAtual), sign: '=', highlight: 'emerald' },
              ]}
              description="Representa exatamente o valor atual disponível somado nas contas bancárias da empresa (sem somar valores já recebidos anteriormente para não duplicar o saldo)."
            />
            <span className="text-[11px] font-black uppercase tracking-wider text-indigo-300 block pr-6">
              1. Caixa Real Atual
            </span>
            <div
              className={`text-2xl sm:text-3xl font-black ${
                calc.caixaRealAtual >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {fmtCurrency(calc.caixaRealAtual)}
            </div>
            <p className="text-[11px] text-slate-300/80">
              Saldo atual somado nas {config.bankAccounts.length} conta(s) bancária(s) (Total em Caixa {fmtCurrency(calc.totalEmCaixa)})
            </p>
          </div>

          {/* Projeção de Fechamento do Mês */}
          <div
            className={`relative p-5 rounded-2xl border space-y-1.5 ${
              calc.projecaoFechamentoMes >= 0
                ? 'bg-emerald-500/15 border-emerald-400/40'
                : 'bg-rose-500/15 border-rose-400/40'
            }`}
          >
            <CalcInfoTooltip
              title="2. Projeção de Fechamento do Mês"
              formula="Total em Caixa (Saldo Real) + A Vencer (Bol.+Fat.) + Vencidos a Receber (Bol.+Fat.)"
              placement="top-left"
              tone="dark"
              items={[
                { label: 'Total em Caixa (Saldo Real)', value: fmtCurrency(calc.totalEmCaixa), sign: '+', highlight: 'emerald' },
                { label: 'A Vencer (Boletos + Faturas)', value: fmtCurrency(calc.totalReceberAVencerGeral), sign: '+', highlight: 'cyan' },
                { label: 'Vencidos a Receber (Bol. + Fat.)', value: fmtCurrency(calc.totalReceberVencidoGeral), sign: '+', highlight: 'amber' },
                { label: 'Projeção de Receita Total', value: fmtCurrency(calc.projecaoFechamentoMes), sign: '=', highlight: calc.projecaoFechamentoMes >= 0 ? 'emerald' : 'rose' },
              ]}
              description="Projeção pura de receita em caixa somando o saldo atual bancário com todos os recebíveis em aberto (a vencer e vencidos), sem deduções de contas a pagar."
            />
            <div className="flex items-center justify-between gap-2 pl-6">
              <span className="text-[11px] font-black uppercase tracking-wider text-white block">
                2. Projeção de Fechamento do Mês (Saldo Líquido)
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                  calc.projecaoFechamentoMes >= 0
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-rose-500 text-white'
                }`}
              >
                {calc.projecaoFechamentoMes >= 0 ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> Sobra Prevista
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" /> Déficit Previsto
                  </>
                )}
              </span>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-black ${
                calc.projecaoFechamentoMes >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {fmtCurrency(calc.projecaoFechamentoMes)}
            </div>
            <p className="text-[11px] text-slate-200/80">
              Total em Caixa {fmtCurrency(calc.totalEmCaixa)} + A Vencer {fmtCurrency(calc.totalReceberAVencerGeral)} + Vencidos a Receber {fmtCurrency(calc.totalReceberVencidoGeral)}
            </p>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 3B. PAINEL AO VIVO: LOG DE ALTERAÇÕES — GESTÃO FINANCEIRA & TESOURARIA */}
      {/* ===================================================================== */}
      {(() => {
        const scopedLogs =
          auditFeedScope === 'treasury'
            ? recentAuditLogs.filter(e => e.module === 'treasury')
            : recentAuditLogs;
        const latestLogs = scopedLogs.slice(0, 8);
        const treasuryTotalCount = recentAuditLogs.filter(e => e.module === 'treasury').length;

        return (
          <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsAuditFeedExpanded(v => !v)}
                className="flex items-center gap-2.5 text-left cursor-pointer group"
              >
                <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors">
                      Log de Alterações — Gestão Financeira & Tesouraria
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30 font-mono">
                      {scopedLogs.length} registro(s)
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 block">
                    Auditoria em tempo real de saldos bancários, extratos, limites, rótulos, status de faturas e baixas financeiras
                  </span>
                </div>
                {isAuditFeedExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 ml-1 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 ml-1 shrink-0" />
                )}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setAuditFeedScope('treasury')}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                      auditFeedScope === 'treasury'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-indigo-500'
                    }`}
                  >
                    Tesouraria ({treasuryTotalCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditFeedScope('all')}
                    className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                      auditFeedScope === 'all'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-indigo-500'
                    }`}
                  >
                    Todo Financeiro ({recentAuditLogs.length})
                  </button>
                </div>

                <FinancialAuditLogButton
                  module={auditFeedScope === 'treasury' ? 'treasury' : 'all'}
                  users={users}
                  variant="compact"
                  label="Histórico Completo / CSV"
                />
              </div>
            </div>

            {isAuditFeedExpanded && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                {latestLogs.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    Nenhuma alteração registrada ainda neste escopo. Edições de saldos, extratos, limites, rótulos e status aparecerão aqui automaticamente.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {latestLogs.map(entry => {
                      const modMeta = FINANCIAL_AUDIT_MODULE_META[entry.module];
                      const actMeta = FINANCIAL_AUDIT_ACTION_META[entry.action];
                      const dtObj = new Date(entry.timestamp);
                      const dtText = isNaN(dtObj.getTime())
                        ? entry.timestamp
                        : dtObj.toLocaleString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          });
                      return (
                        <div
                          key={entry.id}
                          className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
                                <Clock className="w-3 h-3" />
                                {dtText}
                              </span>
                              {modMeta && (
                                <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-black border ${modMeta.badgeClass}`}>
                                  {modMeta.shortLabel}
                                </span>
                              )}
                              {actMeta && (
                                <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-black border ${actMeta.badgeClass}`}>
                                  {actMeta.label}
                                </span>
                              )}
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {entry.userName || 'Sistema'}
                              </span>
                              {entry.entityLabel && (
                                <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                                  • {entry.entityLabel}
                                  {entry.fieldName ? ` (${entry.fieldName})` : ''}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                              {entry.description}
                            </p>
                          </div>

                          {(entry.previousValue || entry.newValue) && (
                            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono shrink-0 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1">
                              {entry.previousValue && (
                                <span className="text-slate-400 line-through">{entry.previousValue}</span>
                              )}
                              {entry.previousValue && entry.newValue && (
                                <ArrowRight className="w-3 h-3 text-indigo-400 shrink-0" />
                              )}
                              {entry.newValue && (
                                <span className="font-black text-emerald-600 dark:text-emerald-400">
                                  {entry.newValue}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* 4. DRAWER LATERAL ANALÍTICO PARA AUDITORIA RÁPIDA                     */}
      {/* ===================================================================== */}
      {auditDrawer && (
        <div
          className="fixed inset-0 z-[999999] bg-slate-950/70 backdrop-blur-xs flex justify-end"
          onClick={() => setAuditDrawer(null)}
        >
          <div
            className="w-full max-w-2xl h-full bg-slate-900 border-l border-slate-800 text-slate-100 shadow-2xl flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-base font-black text-white truncate">{auditDrawer.title}</h4>
                <p className="text-xs text-slate-400 truncate">{auditDrawer.subtitle}</p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Total</span>
                  <span className="text-base font-black text-indigo-300">{fmtCurrency(drawerTotal)}</span>
                </div>
                <button
                  type="button"
                  disabled={filteredDrawerItems.length === 0}
                  onClick={() =>
                    generateTreasuryAuditDrawerPdf({
                      title: auditDrawer.title,
                      subtitle: auditDrawer.subtitle,
                      periodLabel:
                        dateInfo.startDate && dateInfo.endDate
                          ? `${fmtDateBr(dateInfo.startDate)} a ${fmtDateBr(dateInfo.endDate)}`
                          : 'Todos os Períodos',
                      searchTerm: drawerSearch,
                      items: filteredDrawerItems,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-all cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Gerar PDF analítico desta listagem"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Gerar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAuditDrawer(null)}
                  className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 border-b border-slate-800 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={drawerSearch}
                  onChange={e => setDrawerSearch(e.target.value)}
                  placeholder="Buscar por fatura, portador (15/BOLETO ou 12/DEPOSIT), banco, cliente ou descrição..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-400 outline-none focus:border-indigo-500"
                />
              </div>

              {drawerBucketSummary && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setDrawerBucketFilter('all')}
                    className={`px-2.5 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                      drawerBucketFilter === 'all'
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:border-indigo-400'
                    }`}
                  >
                    Todos ({auditDrawer.items.length})
                  </button>
                  {drawerBucketSummary.boletoCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDrawerBucketFilter(prev => (prev === 'BOLETO' ? 'all' : 'BOLETO'))}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                        drawerBucketFilter === 'BOLETO'
                          ? 'bg-blue-600 text-white border-blue-400'
                          : 'bg-blue-500/10 text-blue-300 border-blue-500/30 hover:bg-blue-500/20'
                      }`}
                    >
                      Boletos • 15/BOLETO ({drawerBucketSummary.boletoCount} • {fmtCurrency(drawerBucketSummary.boletoTotal)})
                    </button>
                  )}
                  {drawerBucketSummary.faturaCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDrawerBucketFilter(prev => (prev === 'FATURA' ? 'all' : 'FATURA'))}
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                        drawerBucketFilter === 'FATURA'
                          ? 'bg-purple-600 text-white border-purple-400'
                          : 'bg-purple-500/10 text-purple-300 border-purple-500/30 hover:bg-purple-500/20'
                      }`}
                    >
                      Faturas • 12/DEPOSIT ({drawerBucketSummary.faturaCount} • {fmtCurrency(drawerBucketSummary.faturaTotal)})
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {filteredDrawerItems.length === 0 ? (
                <div className="py-16 text-center text-slate-500 text-xs">
                  Nenhum título encontrado neste bloco para o período selecionado.
                </div>
              ) : (
                filteredDrawerItems.map(item => (
                  <div
                    key={`${item.source}-${item.id}`}
                    className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/70 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                          {item.source}
                        </span>
                        {item.billingBucket && (
                          <span
                            className={`text-[9.5px] font-black px-1.5 py-0.5 rounded border ${
                              item.billingBucket === 'BOLETO'
                                ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                            }`}
                          >
                            {item.billingBucket === 'BOLETO' ? 'BOLETO' : 'FATURA (DEPÓSITO)'}
                          </span>
                        )}
                        {item.portador && (
                          <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-700/80 text-slate-200 border border-slate-600/80">
                            {item.portador}
                          </span>
                        )}
                        <span className="text-xs font-bold text-white truncate">{item.party}</span>
                      </div>
                      <p className="text-[11px] text-slate-300 truncate">{item.description}</p>
                      <div className="flex items-center gap-2 text-[10px] text-slate-400">
                        <span>Data: {fmtDateBr(item.date)}</span>
                        <span>•</span>
                        <span>{item.status}</span>
                        {item.bankAccount && (
                          <>
                            <span>•</span>
                            <span className="inline-flex items-center gap-0.5 text-blue-300 font-bold">
                              <Landmark className="w-3 h-3" /> {item.bankAccount}
                            </span>
                          </>
                        )}
                        {item.receiptUrl && (
                          <a
                            href={item.receiptUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-emerald-400 hover:underline font-bold"
                          >
                            <ShieldCheck className="w-3 h-3" /> Comprovante <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-sm font-mono font-black text-white">{fmtCurrency(item.amount)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between text-xs text-slate-400">
              <span>{filteredDrawerItems.length} registro(s) listado(s)</span>
              <span className="font-black text-white">Total: {fmtCurrency(drawerTotal)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FinancialManagementTab;
