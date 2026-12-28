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
import { ShipmentStatus, FinancialTransactionStatus } from '../../types';
import type { StayRecord } from '../../utils/toolStorage';
import {
  getShipmentEffectiveDate,
  parseDateToYmd,
  toLocalYmd,
  getShipmentCte,
  isCteApplicableForStatus,
  isStayForShipment,
  StandardPeriodFilter,
  getStandardPeriodRange,
} from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { getShipmentPixAdvanceAndBalance } from '../../utils/freightCalculation';
import { calculateShipmentExpenses } from '../../utils/operationalExpensesCalculator';
import { resolveTranscunhaBranch } from './ControlShipmentsTab';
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
  resolveReceivableControlStatus,
  findReceivableRecord,
  resolveReceivableStatusOverride,
  resolveReceivablePaymentDate,
  isGroupedAtuaReceivable,
  getReceivableRecordCtes,
  getAuthoritativeAtuaExcelCutoffDate,
  normalizeDateToYmd,
  type ReceivableInvoiceRecord,
} from '../../services/receivablesCloudService';
import {
  Landmark,
  Wallet,
  CreditCard,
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
} from 'lucide-react';
import { BankStatementSyncCard } from './BankStatementSyncCard';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';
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

  // Config persistida da Tesouraria (contas bancárias, limites, rótulos, toggle fatura)
  const [config, setConfig] = useState<TreasuryManagementConfig>(() => getLocalTreasuryConfig());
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

  const loadAllTreasuryData = useCallback(async () => {
    setIsSyncing(true);
    try {
      const [cfg, invs, recRes] = await Promise.all([
        fetchTreasuryConfig(),
        financialInvoiceService.getInvoices(users),
        fetchRemoteReceivablesState(),
      ]);
      setConfig(cfg);
      setInvoices(Array.isArray(invs) ? invs : []);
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

  const commitEditLabel = (key: string) => {
    const trimmed = editingLabelValue.trim();
    const prevVal = config.cardLabels?.[key] || config.bankAccounts.find(b => b.id === key)?.name || config.creditLimits.find(l => l.id === key)?.name || key;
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
    recordFinancialAuditLog({
      module: 'treasury',
      action: 'update',
      user: currentUser,
      entityLabel: key,
      fieldName: 'Rótulo / Nome',
      previousValue: prevVal,
      newValue: trimmed || '(padrão)',
      description: `Renomeou "${prevVal}" para "${trimmed || 'padrão'}" na Gestão Financeira / Tesouraria.`,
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
              if (e.key === 'Enter') commitEditLabel(key);
              if (e.key === 'Escape') setEditingLabelKey(null);
            }}
            autoFocus
            className="w-32 sm:w-40 px-1.5 py-0.5 text-[11px] font-bold rounded border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => commitEditLabel(key)}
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
      const label = target ? (config.cardLabels?.[target.id] || target.name) : id;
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
        previousValue: target ? formatBrlAudit(target.balance) : undefined,
        newValue: formatBrlAudit(safeVal),
        description: `Editou saldo da conta "${label}" na Tesouraria: ${target ? `${formatBrlAudit(target.balance)} → ` : ''}${formatBrlAudit(safeVal)}.`,
      });
    } else {
      const target = config.creditLimits.find(l => l.id === id);
      const label = target ? (config.cardLabels?.[target.id] || target.name) : id;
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
        previousValue: target ? formatBrlAudit(target.limitValue) : undefined,
        newValue: formatBrlAudit(safeVal),
        description: `Editou limite de crédito "${label}" na Tesouraria: ${target ? `${formatBrlAudit(target.limitValue)} → ` : ''}${formatBrlAudit(safeVal)}.`,
      });
    }
    setEditingBalanceId(null);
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
      persistConfig(applyStatementToTreasuryConfig(config, params));
      recordFinancialAuditLog({
        module: 'treasury',
        action: 'attachment',
        user: currentUser,
        entityLabel: label,
        fieldName: 'Extrato Bancário',
        previousValue: prevAcc ? formatBrlAudit(prevAcc.balance) : undefined,
        newValue: formatBrlAudit(params.newBalance),
        description: `Sincronizou extrato "${params.statementFileName}" na conta "${label}" (Tesouraria): ${prevAcc ? `${formatBrlAudit(prevAcc.balance)} → ` : ''}${formatBrlAudit(params.newBalance)}.`,
      });
    },
    [config, persistConfig, currentUser]
  );

  const [statementPanelAccId, setStatementPanelAccId] = useState<string | null>(null);

  // Intervalos de datas (período atual e mês anterior para o termômetro)
  const dateInfo = useMemo(() => {
    const now = new Date();
    const todayYmd = toLocalYmd(now);
    const range = getStandardPeriodRange(periodFilter, customStartDate, customEndDate, now);
    const startDate = range.startDate || toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
    const endDate = range.endDate || todayYmd;

    const [yStr, mStr] = startDate.split('-');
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

  // Cálculos principais da Tesouraria & Fluxo de Caixa Real (totalmente isolados de fórmulas fiscais de CT-e)
  const calc = useMemo(() => {
    const cargoMap = new Map(cargos.map(c => [c.id, c]));
    const clientMap = new Map(clients.map(c => [c.id, c]));
    const { todayYmd, startDate, endDate, prevStartDate, prevEndDate } = dateInfo;

    const inPeriod = (ymd?: string | null) => {
      if (!ymd) return false;
      const d = parseDateToYmd(ymd) || ymd.slice(0, 10);
      return d >= startDate && d <= endDate;
    };

    const inPrevPeriod = (ymd?: string | null) => {
      if (!ymd) return false;
      const d = parseDateToYmd(ymd) || ymd.slice(0, 10);
      return d >= prevStartDate && d <= prevEndDate;
    };

    const matchesCnpjFilter = (s: Shipment, cargo?: Cargo) => {
      if (selectedCnpj === 'all') return true;
      const br = resolveTranscunhaBranch(s, cargo, undefined, branches);
      const digits = br.cnpj.replace(/\D/g, '');
      return digits === selectedCnpj;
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
    // KPIs de Referência Somente Leitura (Faturamento Bruto & Lucro Operacional Pós-Etapa 2)
    // =========================================================================
    let refFaturamentoBruto = 0;
    let refLucroOperacionalEtapa2 = 0;

    // =========================================================================
    // BLOCO B: Contas a Receber (Previsto vs. Recebido — Boletos e Faturas)
    // =========================================================================
    const recBoletoAberto: TreasuryAuditItem[] = [];
    const recFaturaAberto: TreasuryAuditItem[] = [];
    const recBoletoVencido: TreasuryAuditItem[] = [];
    const recFaturaVencido: TreasuryAuditItem[] = [];
    const recBoletoPago: TreasuryAuditItem[] = [];
    const recFaturaPago: TreasuryAuditItem[] = [];
    let prevReceivedTotal = 0;
    const countedGroupedReceivableIds = new Set<string>();

    // 1. Títulos oriundos de CT-es emitidos (Contas a Receber — com deduplicação 1:N de faturas agrupadas Atua)
    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      if (!matchesCnpjFilter(s, cargo)) continue;

      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte) continue;

      const effDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : '') || s.createdAt?.slice(0, 10) || '';
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
      const sStays = (stays || []).filter(st => isStayForShipment(st, s));
      const demurrageRev = sStays.reduce((sum, st) => sum + (st.approvedValue || 0), 0);
      const baseFrete =
        (s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0)
          ? Number(s.realProfitData.companyFreight)
          : (exp.companyFreight > 0
              ? exp.companyFreight
              : (s.companyFreightRateSnapshot
                  ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0)
                  : (s.driverFreightValue || 0) * 1.15));
      const grossRev = Number(baseFrete.toFixed(2));

      // KPIs de referência (somente leitura)
      if (inPeriod(effDate)) {
        refFaturamentoBruto += grossRev;
        refLucroOperacionalEtapa2 += Number((exp.netProfit || 0).toFixed(2));
      }

      const clientObj = cargo?.clientId ? clientMap.get(cargo.clientId) : undefined;
      const shipmentClientName =
        (s.documents as any)?.cte_tomador ||
        clientObj?.nomeFantasia ||
        clientObj?.razaoSocial ||
        'Cliente Tomador';

      // Verifica fatura/boleto vinculado no Contas a Receber (base unificada 1:1 e 1:N com validação estrita de cliente e filial)
      const tcBranchForRec = resolveTranscunhaBranch(s, cargo, undefined, branches);
      const recRecord = findReceivableRecord(receivablesMap, s.id, cteVal, {
        clientName: shipmentClientName,
        clientCnpj: clientObj?.cnpj,
        expectedAmount: grossRev,
        filialName: tcBranchForRec.unitName,
      });
      const isGroupedParent = isGroupedAtuaReceivable(recRecord);
      if (isGroupedParent && recRecord) {
        const grpId = recRecord.id || recRecord.invoiceNumber;
        // Evita somar N vezes o mesmo título pai 1:N (ex: 1 boleto de R$ 79k com 16 CT-es)
        if (countedGroupedReceivableIds.has(grpId)) {
          continue;
        }
        countedGroupedReceivableIds.add(grpId);
      } else if (!recRecord) {
        // Quando o relatório autoritativo de títulos do Atua está sincronizado, evita dupla contagem
        // de embarques finalizados até a data de corte cujo tomador no TMS usa nome fantasia/fazenda diferente
        const atuaCutoffYmd = getAuthoritativeAtuaExcelCutoffDate(receivablesMap);
        if (atuaCutoffYmd && s.status === ShipmentStatus.Finalizado && effDate && effDate <= atuaCutoffYmd) {
          continue;
        }
      }

      const resolvedDocs = resolveReceivableDocs(recRecord);
      const overrideStatus = resolveReceivableStatusOverride(
        receivablesStatusOverrides,
        recRecord,
        isGroupedParent ? undefined : s.id
      );
      const controlStatus = resolveReceivableControlStatus({
        invoice: recRecord,
        statusOverride: overrideStatus,
        todayYmd,
      });
      const isReceived = controlStatus === 'RECEBIDO';
      const paymentDateYmd = resolveReceivablePaymentDate(
        receivablesPaymentDates,
        recRecord,
        isGroupedParent ? undefined : s.id
      );
      const normalizedDue = normalizeDateToYmd(recRecord?.dueDate);
      const normalizedIssue = normalizeDateToYmd(recRecord?.issueDate) || effDate;
      const refDate = isReceived
        ? (normalizeDateToYmd(paymentDateYmd) || normalizedDue || effDate)
        : (normalizedDue || effDate);
      const recEffectiveAmount = isReceived
        ? (recRecord?.paidAmount && recRecord.paidAmount > 0
            ? Number(recRecord.paidAmount)
            : (recRecord?.amount && recRecord.amount > 0 ? Number(recRecord.amount) : 0))
        : (recRecord?.balanceAmount && recRecord.balanceAmount > 0
            ? Number(recRecord.balanceAmount)
            : (recRecord?.amount && recRecord.amount > 0 ? Number(recRecord.amount) : 0));
      const amount = recEffectiveAmount > 0 ? recEffectiveAmount : grossRev;
      const clientName = (isGroupedParent && recRecord?.clientName) || shipmentClientName;

      // Classifica com precisão Boleto vs Fatura/Depósito conforme os documentos/modalidade sincronizados
      const clientMethodUpper = String(clientObj?.paymentMethod || 'BOLETO').toUpperCase();
      const isBoleto = resolvedDocs.hasAnyBillingDoc
        ? (resolvedDocs.modality === 'BOLETO' || resolvedDocs.modality === 'BOLETO / FATURA')
        : (!clientMethodUpper.includes('FATURA') || clientMethodUpper.includes('BOLETO'));

      const docUrl = resolvedDocs.boletoPdfUrl || resolvedDocs.faturaPdfUrl;
      const ctesCount = recRecord ? getReceivableRecordCtes(recRecord).length : 0;
      const auditEntry: TreasuryAuditItem = {
        id: isGroupedParent && recRecord ? recRecord.id : s.id,
        source: isGroupedParent && recRecord
          ? `${recRecord.invoiceNumber}${ctesCount > 1 ? ` (${ctesCount} CT-es)` : ''}`
          : `CT-e ${cteVal}`,
        party: clientName,
        description: recRecord?.invoiceNumber
          ? `${resolvedDocs.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : resolvedDocs.modality} • ${recRecord.invoiceNumber}`
          : `Frete CT-e ${cteVal}`,
        date: refDate,
        status: controlStatus === 'RECEBIDO' ? 'Recebido' : controlStatus === 'VENCIDO' ? 'Vencido' : 'A Receber',
        amount,
        hasReceipt: Boolean(docUrl),
        receiptUrl: docUrl,
      };

      const matchesOpenInPeriod = !isReceived && (inPeriod(refDate) || Boolean(normalizedIssue && inPeriod(normalizedIssue)));
      if ((isReceived && inPeriod(refDate)) || matchesOpenInPeriod) {
        if (isReceived) {
          if (isBoleto) recBoletoPago.push(auditEntry);
          else recFaturaPago.push(auditEntry);
        } else {
          if (isBoleto) recBoletoAberto.push(auditEntry);
          else recFaturaAberto.push(auditEntry);
        }
      } else if (inPrevPeriod(refDate) && isReceived) {
        prevReceivedTotal += amount;
      }

      // Vencidos do Contas a Receber (alerta imediato para qualquer boleto/fatura vencido até o fim do período)
      if (controlStatus === 'VENCIDO' && (!refDate || refDate <= endDate)) {
        if (isBoleto) recBoletoVencido.push(auditEntry);
        else recFaturaVencido.push(auditEntry);
      }
    }

    // 1b. Títulos Analíticos do Atua (1:N) importados em Contas a Receber que ainda não tenham CT-e localizado nos embarques acima
    if (selectedCnpj === 'all') {
      for (const recRecord of Object.values(receivablesMap || {})) {
        if (!recRecord || !isGroupedAtuaReceivable(recRecord)) continue;
        const grpId = recRecord.id || recRecord.invoiceNumber;
        if (countedGroupedReceivableIds.has(grpId)) continue;
        countedGroupedReceivableIds.add(grpId);

        const resolvedDocs = resolveReceivableDocs(recRecord);
        const overrideStatus = resolveReceivableStatusOverride(receivablesStatusOverrides, recRecord);
        const controlStatus = resolveReceivableControlStatus({
          invoice: recRecord,
          statusOverride: overrideStatus,
          todayYmd,
        });
        const isReceived = controlStatus === 'RECEBIDO';
        const paymentDateYmd = resolveReceivablePaymentDate(receivablesPaymentDates, recRecord);
        const normalizedDue = normalizeDateToYmd(recRecord.dueDate) || '';
        const normalizedIssue = normalizeDateToYmd(recRecord.issueDate) || '';
        const refDate = isReceived
          ? (normalizeDateToYmd(paymentDateYmd) || normalizedDue)
          : normalizedDue;
        const amount = isReceived
          ? Number(recRecord.paidAmount && recRecord.paidAmount > 0 ? recRecord.paidAmount : recRecord.amount) || 0
          : Number(recRecord.balanceAmount && recRecord.balanceAmount > 0 ? recRecord.balanceAmount : recRecord.amount) || 0;
        if (amount <= 0) continue;

        const isBoleto = resolvedDocs.modality === 'BOLETO' || resolvedDocs.modality === 'BOLETO / FATURA';
        const docUrl = resolvedDocs.boletoPdfUrl || resolvedDocs.faturaPdfUrl;
        const ctesCount = getReceivableRecordCtes(recRecord).length;
        const auditEntry: TreasuryAuditItem = {
          id: grpId,
          source: `${recRecord.invoiceNumber}${ctesCount > 0 ? ` (${ctesCount} CT-e${ctesCount > 1 ? 's' : ''})` : ' (Atua)'}`,
          party: recRecord.clientName || 'Cliente Atua',
          description: `${resolvedDocs.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : resolvedDocs.modality} • ${recRecord.invoiceNumber}${recRecord.bankNumber ? ` • ${recRecord.bankNumber}` : ''}`,
          date: refDate,
          status: controlStatus === 'RECEBIDO' ? 'Recebido' : controlStatus === 'VENCIDO' ? 'Vencido' : 'A Receber',
          amount,
          hasReceipt: Boolean(docUrl),
          receiptUrl: docUrl,
        };

        const matchesOpenAtuaPeriod = !isReceived && (inPeriod(refDate) || Boolean(normalizedIssue && inPeriod(normalizedIssue)));
        if ((isReceived && inPeriod(refDate)) || matchesOpenAtuaPeriod) {
          if (isReceived) {
            if (isBoleto) recBoletoPago.push(auditEntry);
            else recFaturaPago.push(auditEntry);
          } else {
            if (isBoleto) recBoletoAberto.push(auditEntry);
            else recFaturaAberto.push(auditEntry);
          }
        } else if (inPrevPeriod(refDate) && isReceived) {
          prevReceivedTotal += amount;
        }

        if (controlStatus === 'VENCIDO' && (!refDate || refDate <= endDate)) {
          if (isBoleto) recBoletoVencido.push(auditEntry);
          else recFaturaVencido.push(auditEntry);
        }
      }
    }

    // 2. Transações manuais de Receita (type === 'receivable')
    for (const tx of transactions) {
      if (tx.type !== 'receivable') continue;
      const txRec = receivablesMap[tx.id];
      const txDocs = resolveReceivableDocs(txRec);
      const isReceived =
        tx.status === FinancialTransactionStatus.Pago ||
        tx.status === FinancialTransactionStatus.Recebido;
      const txDueDate = txRec?.dueDate || tx.dueDate || tx.createdAt?.slice(0, 10) || '';
      const txDate = isReceived ? (tx.paymentDate || txDueDate) : txDueDate;
      const amt = txRec?.amount && txRec.amount > 0 ? Number(txRec.amount) : Number(tx.amount || 0);
      if (amt <= 0) continue;

      const isOverdueTx = !isReceived && Boolean(txDueDate && todayYmd > txDueDate);
      const isBoleto = txDocs.hasAnyBillingDoc
        ? (txDocs.modality === 'BOLETO' || txDocs.modality === 'BOLETO / FATURA')
        : /boleto/i.test(`${(tx as any).paymentMethod || ''} ${tx.description || ''}`);
      const txDocUrl = txDocs.boletoPdfUrl || txDocs.faturaPdfUrl || tx.receiptFileUrl;
      const auditEntry: TreasuryAuditItem = {
        id: tx.id,
        source: 'Recebível Manual',
        party: tx.supplierOrClientName || 'Cliente',
        description: txRec?.invoiceNumber ? `${txDocs.modality} • ${txRec.invoiceNumber}` : (tx.description || 'Recebimento'),
        date: txDate,
        status: isReceived ? 'Recebido' : isOverdueTx ? 'Vencido' : 'A Receber',
        amount: amt,
        hasReceipt: Boolean(txDocUrl),
        receiptUrl: txDocUrl,
      };

      if (inPeriod(txDate)) {
        if (isReceived) {
          if (isBoleto) recBoletoPago.push(auditEntry);
          else recFaturaPago.push(auditEntry);
        } else {
          if (isBoleto) recBoletoAberto.push(auditEntry);
          else recFaturaAberto.push(auditEntry);
        }
      } else if (inPrevPeriod(txDate) && isReceived) {
        prevReceivedTotal += amt;
      }

      if (isOverdueTx && (!txDueDate || txDueDate <= endDate)) {
        if (isBoleto) recBoletoVencido.push(auditEntry);
        else recFaturaVencido.push(auditEntry);
      }
    }

    const sumItems = (arr: TreasuryAuditItem[]) => Number(arr.reduce((s, i) => s + (i.amount || 0), 0).toFixed(2));

    const totalReceberBoleto = sumItems(recBoletoAberto);
    const totalReceberFatura = sumItems(recFaturaAberto);
    const totalReceberGeral = Number((totalReceberBoleto + totalReceberFatura).toFixed(2));

    const totalReceberBoletoVencido = sumItems(recBoletoVencido);
    const totalReceberFaturaVencido = sumItems(recFaturaVencido);
    const totalReceberVencidoGeral = Number((totalReceberBoletoVencido + totalReceberFaturaVencido).toFixed(2));

    const totalRecebidoBoleto = sumItems(recBoletoPago);
    const totalRecebidoFatura = sumItems(recFaturaPago);
    const totalRecebidoGeral = Number((totalRecebidoBoleto + totalRecebidoFatura).toFixed(2));

    // =========================================================================
    // BLOCO C: Contas a Pagar — Obrigações em Aberto & Vencidos
    // BLOCO D: Saídas Efetivadas (SOMENTE Pagos com Comprovante Bancário!)
    // =========================================================================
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

    // Classificador de saídas de NFs / Transações pagas com comprovante
    const routeExpenseBucket = (text: string, item: TreasuryAuditItem) => {
      const upper = text.toUpperCase();
      if (/REFORMA|ESTRUTURA|CASA|OBRA|CONSTRU|PREDIAL|ALUGUEL|IM[OÓ]VEL/.test(upper)) {
        outReformaEstrutura.push(item);
      } else if (/ESPECIAL|MOTORISTA|DI[AÁ]RIA|ESTADIA|B[OÔ]NUS|DIRETO|FRETE/.test(upper)) {
        outEspecialMotorista.push(item);
      } else if (/ENERGIA|AGUA|ÁGUA|INTERNET|TELEFON|ESCRIT[OÓ]RIO|LIMPEZA|ADMIN|CONTAB|JUR[IÍ]D/.test(upper)) {
        outDespesasGerais1.push(item);
      } else if (/MANUTEN|PE[CÇ]A|PNEU|COMBUST|DIESEL|FROTA|OFICINA|MEC[AÂ]N/.test(upper)) {
        outDespesasGerais2.push(item);
      } else {
        outDespesasGerais3.push(item);
      }
    };

    // 1. Adiantamentos e Saldos de Motoristas (com comprovante bancário anexado!)
    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      if (!matchesCnpjFilter(s, cargo)) continue;

      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte) continue;

      const effDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : '') || s.createdAt?.slice(0, 10) || '';
      const docs: any = s.documents || {};
      const { advancePix, balancePix } = getShipmentPixAdvanceAndBalance(s, cargo);

      const advReceiptUrl =
        hasDocUrl(docs['Comprovante de Adiantamento']) ||
        hasDocUrl(docs.comprovante_adiantamento);
      const balReceiptUrl =
        hasDocUrl(docs['Comprovante de Pagamento de Saldo']) ||
        hasDocUrl(docs['Comprovante de Saldo']) ||
        hasDocUrl(docs.comprovante_saldo);

      const advDate =
        parseDateToYmd(docs.data_liberacao_adiantamento) ||
        parseDateToYmd(docs.advance_released_at) ||
        effDate;
      const balDate =
        parseDateToYmd(docs.data_liberacao_saldo) ||
        parseDateToYmd(docs.balance_released_at) ||
        effDate;

      if (advancePix > 0 && advReceiptUrl) {
        if (inPeriod(advDate)) {
          outAdiantamentos.push({
            id: `${s.id}_adv`,
            source: `CT-e ${cteVal}`,
            party: s.driverName || 'Motorista',
            description: `Adiantamento pago (${s.id})`,
            date: advDate,
            status: 'Pago c/ Comprovante',
            amount: advancePix,
            hasReceipt: true,
            receiptUrl: advReceiptUrl,
          });
        } else if (inPrevPeriod(advDate)) {
          prevPaidTotal += advancePix;
        }
      }

      if (balancePix > 0 && balReceiptUrl) {
        if (inPeriod(balDate)) {
          outSaldos.push({
            id: `${s.id}_bal`,
            source: `CT-e ${cteVal}`,
            party: s.driverName || 'Motorista',
            description: `Saldo pago (${s.id})`,
            date: balDate,
            status: 'Pago c/ Comprovante',
            amount: balancePix,
            hasReceipt: true,
            receiptUrl: balReceiptUrl,
          });
        } else if (inPrevPeriod(balDate)) {
          prevPaidTotal += balancePix;
        }
      }

      // Acréscimos avulsos ao motorista pagos com comprovante (Especial / Motorista / Direto)
      if (Array.isArray(s.driverExtraPayments)) {
        for (const extra of s.driverExtraPayments) {
          const exVal = Number(extra.amount || 0);
          const exReceipt = hasDocUrl((extra as any).receiptUrl || (extra as any).receiptFileUrl);
          const exDate = parseDateToYmd(extra.paidAt) || effDate;
          if (exVal > 0 && exReceipt) {
            if (inPeriod(exDate)) {
              outEspecialMotorista.push({
                id: `${s.id}_ex_${extra.id || exDate}`,
                source: `Extra ${s.id}`,
                party: s.driverName || 'Motorista',
                description: extra.reason || 'Pagamento Direto / Motorista',
                date: exDate,
                status: 'Pago c/ Comprovante',
                amount: exVal,
                hasReceipt: true,
                receiptUrl: exReceipt,
              });
            } else if (inPrevPeriod(exDate)) {
              prevPaidTotal += exVal;
            }
          }
        }
      }
    }

    // 2. Notas Fiscais e Faturas do Contas a Pagar (financialInvoiceService)
    for (const inv of invoices) {
      if (!inv) continue;
      const amt = Number(inv.payableAmount ?? inv.totalAmount ?? 0);
      if (amt <= 0) continue;

      const isPaid = inv.status === 'Pago';
      const hasReceipt = Boolean(inv.receiptFileUrl || inv.paymentAuthCode);
      const dueYmd = parseDateToYmd(inv.dueDate) || inv.dueDate?.slice(0, 10) || '';
      const payYmd = parseDateToYmd(inv.paymentDate) || dueYmd;
      const isFaturaDoc = inv.documentType === 'Fatura' && !inv.boletoFileUrl && !/boleto/i.test(String(inv.paymentMethod || ''));

      const auditEntry: TreasuryAuditItem = {
        id: inv.id,
        source: inv.documentType || 'Nota Fiscal',
        party: inv.supplierName || 'Fornecedor',
        description: `${inv.invoiceNumber ? `Doc ${inv.invoiceNumber} • ` : ''}${inv.description || inv.costTypeName || ''}`,
        date: isPaid ? payYmd : dueYmd,
        status: isPaid ? (hasReceipt ? 'Pago c/ Comprovante' : 'Pago (sem comprovante)') : dueYmd && dueYmd < todayYmd ? 'Vencido' : 'A Vencer',
        amount: amt,
        hasReceipt,
        receiptUrl: inv.receiptFileUrl || undefined,
        bankAccount: isPaid ? inv.bankAccount || undefined : undefined,
      };

      if (isPaid && hasReceipt) {
        if (inPeriod(payYmd)) {
          routeExpenseBucket(`${inv.costCenterName || ''} ${inv.costTypeName || ''} ${inv.description || ''} ${inv.supplierName || ''}`, auditEntry);
        } else if (inPrevPeriod(payYmd)) {
          prevPaidTotal += amt;
        }
      } else if (!isPaid) {
        // Obrigação em aberto (Vencido ou A Vencer)
        if (dueYmd && dueYmd < todayYmd) {
          // Vencidos sempre aparecem para alerta imediato (independente do mês, ou dentro do período até endDate)
          if (dueYmd <= endDate) {
            if (isFaturaDoc) vencidosFatura.push(auditEntry);
            else vencidosBoleto.push(auditEntry);
          }
        } else if (inPeriod(dueYmd)) {
          aVencerTodos.push(auditEntry);
        }
      }
    }

    // 3. Transações do Contas a Pagar (Guias Tributárias / Impostos e Lançamentos Manuais)
    for (const tx of transactions) {
      if (tx.type !== 'payable') continue;
      const amt = Number(tx.amount || 0);
      if (amt <= 0) continue;

      const isPaid = tx.status === FinancialTransactionStatus.Pago;
      const hasReceipt = Boolean(tx.receiptFileUrl || (tx as any).paymentAuthCode);
      const dueYmd = parseDateToYmd(tx.dueDate) || tx.dueDate?.slice(0, 10) || '';
      const payYmd = parseDateToYmd(tx.paymentDate) || dueYmd;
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
        date: isPaid ? payYmd : dueYmd,
        status: isPaid ? (hasReceipt ? 'Pago c/ Comprovante' : 'Pago (sem comprovante)') : dueYmd && dueYmd < todayYmd ? 'Vencido' : 'A Vencer',
        amount: amt,
        hasReceipt,
        receiptUrl: tx.receiptFileUrl,
        bankAccount: isPaid ? (tx as any).bankAccount || undefined : undefined,
      };

      if (isPaid && hasReceipt) {
        if (inPeriod(payYmd)) {
          if (isTax) {
            outImpostosPagos.push(auditEntry);
          } else {
            routeExpenseBucket(`${tx.category || ''} ${tx.costCenter || ''} ${tx.description || ''} ${tx.supplierOrClientName || ''}`, auditEntry);
          }
        } else if (inPrevPeriod(payYmd)) {
          prevPaidTotal += amt;
        }
      } else if (!isPaid) {
        if (dueYmd && dueYmd < todayYmd) {
          if (dueYmd <= endDate) {
            if (isTax || /fatura/i.test(`${(tx as any).paymentMethod || ''} ${tx.description || ''}`)) {
              vencidosFatura.push(auditEntry);
            } else {
              vencidosBoleto.push(auditEntry);
            }
          }
        } else if (inPeriod(dueYmd)) {
          aVencerTodos.push(auditEntry);
        }
      }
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
    // FECHAMENTO: Denominador Real do Caixa
    // =========================================================================
    const caixaRealAtual = Number((totalEmCaixa + totalRecebidoGeral - totalPagoPeriodo).toFixed(2));
    const projecaoFechamentoMes = Number((totalEmCaixa + totalReceberGeral - totalGeralAPagar).toFixed(2));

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
      refLucroOperacionalEtapa2,
      // Recebíveis
      recBoletoAberto,
      recFaturaAberto,
      recBoletoVencido,
      recFaturaVencido,
      recBoletoPago,
      recFaturaPago,
      totalReceberBoleto,
      totalReceberFatura,
      totalReceberGeral,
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
      // Saídas efetivadas (com comprovante)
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
      projecaoFechamentoMes,
      evolutionDiff,
      evolutionPct,
      hasPrevSnapshot: Boolean(prevSnapshot),
    };
  }, [
    config,
    shipments,
    cargos,
    clients,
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
    setAuditDrawer({ title, subtitle, tone, items });
  };

  const filteredDrawerItems = useMemo(() => {
    if (!auditDrawer) return [];
    const q = drawerSearch.trim().toLowerCase();
    if (!q) return auditDrawer.items;
    return auditDrawer.items.filter(
      it =>
        it.id.toLowerCase().includes(q) ||
        it.party.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.source.toLowerCase().includes(q)
    );
  }, [auditDrawer, drawerSearch]);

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
                Saldos bancários, contas a receber, obrigações em aberto e saídas efetivadas com comprovante bancário.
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
                  `Todos os títulos a receber e recebidos no período (${fmtDateBr(dateInfo.startDate)} a ${fmtDateBr(dateInfo.endDate)})`,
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
                      sub: `Recebido: ${fmtCurrency(calc.totalRecebidoGeral)} • Pago: ${fmtCurrency(calc.totalPagoPeriodo)}`,
                    },
                    {
                      label: 'Projeção de Fechamento Líquido',
                      value: fmtCurrency(calc.projecaoFechamentoMes),
                      sub: calc.projecaoFechamentoMes >= 0 ? 'Superávit projetado' : 'Déficit projetado',
                      highlight: calc.projecaoFechamentoMes >= 0,
                    },
                  ],
                  sections: [
                    {
                      sectionTitle: 'Bloco A — Disponibilidade Bancária & Limites',
                      rows: [
                        ...config.bankAccounts.map((acc) => ({
                          label: acc.label,
                          detail: acc.lastStatementSyncAt ? `Extrato sinc.: ${fmtDateBr(acc.lastStatementSyncAt.slice(0, 10))}` : 'Saldo em conta',
                          value: fmtCurrency(acc.balance),
                        })),
                        { label: 'Total em Caixa (Saldo Real)', value: fmtCurrency(calc.totalEmCaixa), isTotal: true },
                        { label: 'Limites / Crédito Disponível', value: fmtCurrency(calc.totalLimites) },
                        { label: 'Disponível Total (Caixa + Limites)', value: fmtCurrency(calc.disponivelTotal), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco B — Contas a Receber (Previsto vs. Recebido)',
                      rows: [
                        { label: 'A Receber em Aberto (Boletos)', value: fmtCurrency(calc.totalReceberBoleto) },
                        { label: 'A Receber em Aberto (Faturas)', value: fmtCurrency(calc.totalReceberFatura) },
                        { label: 'Total a Receber em Aberto', value: fmtCurrency(calc.totalReceberGeral), isTotal: true },
                        { label: 'Total de Boletos Vencidos (Contas a Receber)', value: fmtCurrency(calc.totalReceberBoletoVencido) },
                        { label: 'Total de Faturas Vencidas (Contas a Receber)', value: fmtCurrency(calc.totalReceberFaturaVencido) },
                        { label: 'Total Vencido a Receber (Boletos + Faturas)', value: fmtCurrency(calc.totalReceberVencidoGeral) },
                        { label: 'Total Recebido no Período (Boletos + Faturas)', value: fmtCurrency(calc.totalRecebidoGeral), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco C — Contas a Pagar (Vencidos & A Vencer)',
                      rows: [
                        { label: 'Boletos a Pagar Vencidos', value: fmtCurrency(calc.totalVencidoBoleto) },
                        { label: 'Faturas / Guias a Pagar Vencidas', value: fmtCurrency(calc.totalVencidoFatura) },
                        { label: 'Total Vencido a Pagar Geral', value: fmtCurrency(calc.totalVencidoGeral) },
                        { label: 'Total a Vencer (Boletos + Faturas)', value: fmtCurrency(calc.totalAVencer) },
                        { label: 'Total Geral a Pagar em Aberto', value: fmtCurrency(calc.totalGeralAPagar), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: 'Bloco D — Saídas Efetivadas com Comprovante',
                      rows: [
                        { label: 'Adiantamentos Pagos', value: fmtCurrency(calc.totalOutAdiantamentos) },
                        { label: 'Saldos Pagos', value: fmtCurrency(calc.totalOutSaldos) },
                        { label: 'Especial / Motorista / Direto', value: fmtCurrency(calc.totalOutEspecial) },
                        { label: 'Reforma / Estrutura / Casa', value: fmtCurrency(calc.totalOutReforma) },
                        { label: 'Total Impostos Pagos (Guias)', value: fmtCurrency(calc.totalOutImpostos) },
                        { label: config.labels.despesasGerais1 || 'Despesas Gerais 1', value: fmtCurrency(calc.totalOutDesp1) },
                        { label: config.labels.despesasGerais2 || 'Despesas Gerais 2', value: fmtCurrency(calc.totalOutDesp2) },
                        { label: config.labels.despesasGerais3 || 'Despesas Gerais 3', value: fmtCurrency(calc.totalOutDesp3) },
                        { label: 'Total Pago no Período (Saídas Reais)', value: fmtCurrency(calc.totalPagoPeriodo), isTotal: true },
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
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Faturamento Bruto (Ref.)
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                Somente Leitura
              </span>
            </div>
            <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
              {fmtCurrency(calc.refFaturamentoBruto)}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Informativo do período • não entra na soma do caixa
            </span>
          </div>

          {/* KPI 2: Lucro Bruto Operacional (Pós-Etapa 2) */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Lucro Bruto Operacional (Pós-Etapa 2)
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                Benchmark
              </span>
            </div>
            <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-1">
              {fmtCurrency(calc.refLucroOperacionalEtapa2)}
            </div>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Referência operacional • isolado do fluxo de caixa real
            </span>
          </div>

          {/* KPI 3: Termômetro de Evolução (Mês a Mês) */}
          <div
            className={`p-3.5 rounded-2xl border ${
              calc.evolutionDiff >= 0
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70'
                : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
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
          <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-100 block">
              Total em Caixa (Saldo Real)
            </span>
            <div className="text-2xl font-black mt-0.5">{fmtCurrency(calc.totalEmCaixa)}</div>
            <span className="text-[10px] text-blue-100/80 block mt-0.5">
              Soma automática de {config.bankAccounts.length} conta(s) bancária(s)
            </span>
          </div>

          {/* Limites / Crédito */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5 text-indigo-400" />
              Limites / Crédito Disponível
            </span>

            {config.creditLimits.map(lim => {
              const isEditingVal = editingBalanceId === `limit:${lim.id}`;
              return (
                <div
                  key={lim.id}
                  className="p-3 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-800/50 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                    {renderEditableLabel(lim.id, lim.name)}
                  </span>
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
                </div>
              );
            })}

            <div className="p-3.5 rounded-2xl bg-slate-900 dark:bg-slate-950 text-white border border-indigo-500/40">
              <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 block">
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
          {/* BLOCO B — Contas a Receber: Previsto vs. Recebido               */}
          {/* =============================================================== */}
          <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ArrowUpCircle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Contas a Receber — Previsto vs. Recebido
                  </h3>
                  <span className="text-[10px] text-slate-400">Clique em qualquer card para auditar os títulos</span>
                </div>
              </div>
              {calc.totalReceberVencidoGeral > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/40 animate-pulse">
                  <AlertTriangle className="w-3 h-3" />
                  {calc.recBoletoVencido.length + calc.recFaturaVencido.length} título(s) vencido(s)
                </span>
              )}
            </div>

            {/* Subgrupo 1: A Receber (Em Aberto) */}
            <div className="space-y-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                A Receber (Em Aberto)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => openAudit('Total a Receber (Boletos)', 'Boletos em aberto no período', 'blue', calc.recBoletoAberto)}
                  className="text-left p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-blue-400 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 block">
                    Total a Receber (Boletos)
                  </span>
                  <span className="text-lg font-black text-slate-900 dark:text-white mt-1 block">
                    {fmtCurrency(calc.totalReceberBoleto)}
                  </span>
                  <span className="text-[10px] text-slate-400">{calc.recBoletoAberto.length} título(s)</span>
                </button>

                <div
                  onClick={() => openAudit('Total a Receber (Faturas)', 'Faturas em aberto no período', 'blue', calc.recFaturaAberto)}
                  className="text-left p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-blue-400 transition-all cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      Total a Receber (Faturas)
                    </span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        persistConfig({ ...config, faturaAtualizada: !config.faturaAtualizada });
                      }}
                      className={`px-1.5 py-0.5 rounded-full text-[9px] font-black border cursor-pointer transition-colors ${
                        config.faturaAtualizada
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                      }`}
                      title="Clique para alternar se a fatura está atualizada"
                    >
                      Atualizada: {config.faturaAtualizada ? 'Sim' : 'Não'}
                    </button>
                  </div>
                  <span className="text-lg font-black text-slate-900 dark:text-white mt-1 block">
                    {fmtCurrency(calc.totalReceberFatura)}
                  </span>
                  <span className="text-[10px] text-slate-400">{calc.recFaturaAberto.length} título(s)</span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    openAudit('Total a Receber (Boleto + Fatura)', 'Todos os recebíveis em aberto', 'blue', [
                      ...calc.recBoletoAberto,
                      ...calc.recFaturaAberto,
                    ])
                  }
                  className="text-left p-3.5 rounded-2xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-300 dark:border-blue-800 hover:border-blue-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-black uppercase text-blue-700 dark:text-blue-300 block">
                    Total a Receber (Boleto + Fatura)
                  </span>
                  <span className="text-xl font-black text-blue-700 dark:text-blue-200 mt-1 block">
                    {fmtCurrency(calc.totalReceberGeral)}
                  </span>
                  <span className="text-[10px] text-blue-600/80 dark:text-blue-400">
                    {calc.recBoletoAberto.length + calc.recFaturaAberto.length} título(s) em aberto
                  </span>
                </button>
              </div>
            </div>

            {/* Subgrupo 2: Vencidos em Atraso (Contas a Receber) */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400 block">
                Vencidos em Atraso (Contas a Receber)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => openAudit('Total de Boletos Vencidos', 'Boletos do Contas a Receber vencidos e sem baixa', 'rose', calc.recBoletoVencido)}
                  className="text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 block">
                    Total de Boletos Vencidos
                  </span>
                  <span className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block">
                    {fmtCurrency(calc.totalReceberBoletoVencido)}
                  </span>
                  <span className="text-[10px] text-rose-500/80">{calc.recBoletoVencido.length} boleto(s) vencido(s)</span>
                </button>

                <button
                  type="button"
                  onClick={() => openAudit('Total de Faturas Vencidas', 'Faturas do Contas a Receber vencidas e sem baixa', 'rose', calc.recFaturaVencido)}
                  className="text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 block">
                    Total de Faturas Vencidas
                  </span>
                  <span className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block">
                    {fmtCurrency(calc.totalReceberFaturaVencido)}
                  </span>
                  <span className="text-[10px] text-rose-500/80">{calc.recFaturaVencido.length} fatura(s) vencida(s)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openAudit('Total Vencido a Receber (Boleto + Fatura)', 'Todos os títulos do Contas a Receber vencidos', 'rose', [
                      ...calc.recBoletoVencido,
                      ...calc.recFaturaVencido,
                    ])
                  }
                  className="text-left p-3.5 rounded-2xl bg-rose-600 text-white shadow-sm hover:bg-rose-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-black uppercase text-rose-100 block">
                    Total Vencido a Receber (Boleto + Fatura)
                  </span>
                  <span className="text-xl font-black text-white mt-1 block">
                    {fmtCurrency(calc.totalReceberVencidoGeral)}
                  </span>
                  <span className="text-[10px] text-rose-100/85">
                    {calc.recBoletoVencido.length + calc.recFaturaVencido.length} título(s) em atraso
                  </span>
                </button>
              </div>
            </div>

            {/* Subgrupo 3: Já Recebido (Baixado no Caixa) */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block">
                Já Recebido (Baixado no Caixa)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => openAudit('Total Boleto Recebido', 'Boletos baixados no período', 'emerald', calc.recBoletoPago)}
                  className="text-left p-3.5 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 block">
                    Total Boleto Recebido
                  </span>
                  <span className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-1 block">
                    {fmtCurrency(calc.totalRecebidoBoleto)}
                  </span>
                  <span className="text-[10px] text-slate-400">{calc.recBoletoPago.length} baixado(s)</span>
                </button>

                <button
                  type="button"
                  onClick={() => openAudit('Total Fatura Recebida', 'Faturas baixadas no período', 'emerald', calc.recFaturaPago)}
                  className="text-left p-3.5 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 block">
                    Total Fatura Recebida
                  </span>
                  <span className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-1 block">
                    {fmtCurrency(calc.totalRecebidoFatura)}
                  </span>
                  <span className="text-[10px] text-slate-400">{calc.recFaturaPago.length} baixada(s)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openAudit('Total Recebido no Período', 'Todas as entradas baixadas no caixa', 'emerald', [
                      ...calc.recBoletoPago,
                      ...calc.recFaturaPago,
                    ])
                  }
                  className="text-left p-3.5 rounded-2xl bg-emerald-600 text-white shadow-sm hover:bg-emerald-500 transition-all cursor-pointer"
                >
                  <span className="text-[10px] font-black uppercase text-emerald-100 block">
                    Total Recebido no Período
                  </span>
                  <span className="text-xl font-black text-white mt-1 block">
                    {fmtCurrency(calc.totalRecebidoGeral)}
                  </span>
                  <span className="text-[10px] text-emerald-100/85">
                    {calc.recBoletoPago.length + calc.recFaturaPago.length} recebimento(s) efetivado(s)
                  </span>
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
                  <span className="text-[10px] text-slate-400">Baixas com comprovante no Contas a Pagar abatem automaticamente</span>
                </div>
              </div>
              {calc.totalVencidoGeral > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/40 animate-pulse">
                  <AlertTriangle className="w-3 h-3" />
                  {calc.vencidosBoleto.length + calc.vencidosFatura.length} título(s) vencido(s)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => openAudit('Boletos a Pagar Vencidos', 'Boletos do Contas a Pagar vencidos e não baixados', 'rose', calc.vencidosBoleto)}
                className="text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
              >
                <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 block">
                  Boletos a Pagar Vencidos
                </span>
                <span className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 block">
                  {fmtCurrency(calc.totalVencidoBoleto)}
                </span>
                <span className="text-[10px] text-rose-500/80">{calc.vencidosBoleto.length} boleto(s)</span>
              </button>

              <button
                type="button"
                onClick={() => openAudit('Faturas / Guias a Pagar Vencidas', 'Faturas e guias do Contas a Pagar vencidas e não baixadas', 'rose', calc.vencidosFatura)}
                className="text-left p-3.5 rounded-2xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800/70 hover:border-rose-500 transition-all cursor-pointer"
              >
                <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 block">
                  Faturas / Guias a Pagar Vencidas
                </span>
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
                className="text-left p-3.5 rounded-2xl bg-rose-600 text-white shadow-sm hover:bg-rose-500 transition-all cursor-pointer"
              >
                <span className="text-[10px] font-black uppercase text-rose-100 block">
                  Total Vencido a Pagar (Boleto + Fatura)
                </span>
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
                className="text-left p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 hover:border-amber-500 transition-all cursor-pointer"
              >
                <span className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-300 block">
                  Total a Vencer (Boleto + Fatura)
                </span>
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
                className="text-left p-3.5 rounded-2xl bg-slate-900 dark:bg-slate-950 text-white border border-rose-500/40 hover:border-rose-400 transition-all cursor-pointer"
              >
                <span className="text-[10px] font-black uppercase text-rose-300 block">
                  Total Geral a Pagar (Vencido + A Vencer)
                </span>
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
      {/* BLOCO D — Saídas Efetivadas (Somente Pagos com Comprovante Bancário)  */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-900/90 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-rose-600/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <ArrowDownCircle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Saídas Efetivadas — Pagos com Comprovante Bancário
              </h3>
              <span className="text-[10px] text-slate-400">
                Integração automática: soma apenas lançamentos baixados com comprovante anexado no Contas a Pagar / Embarques
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              openAudit('Total Pago no Período (Saídas Reais do Banco)', 'Todas as saídas com comprovante anexado', 'rose', [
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
            className="px-4 py-2 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-right cursor-pointer transition-all shadow-sm"
          >
            <span className="text-[9.5px] font-black uppercase text-rose-100 block">
              Total Pago no Período (Saídas Reais do Banco)
            </span>
            <span className="text-lg font-black">{fmtCurrency(calc.totalPagoPeriodo)}</span>
          </button>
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
          ].map(card => (
            <div
              key={card.key}
              onClick={() => openAudit(getLabel(card.key, card.label), 'Lançamentos pagos com comprovante anexado', 'rose', card.items)}
              className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-rose-400 transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10.5px] font-bold uppercase text-slate-600 dark:text-slate-300 truncate">
                  {renderEditableLabel(card.key, card.label)}
                </span>
                <Receipt className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              </div>
              <div className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1">
                {fmtCurrency(card.value)}
              </div>
              <span className="text-[10px] text-slate-400 block mt-0.5">
                {card.items.length} comprovante(s) baixado(s)
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 3. CARD DE FECHAMENTO: "DENOMINADOR REAL DO CAIXA"                    */}
      {/* ===================================================================== */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-indigo-500/40 p-6 shadow-xl text-white">
        <div className="flex items-center gap-2.5 mb-4">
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

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Caixa Real Atual */}
          <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-indigo-300 block">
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
              (Total em Caixa {fmtCurrency(calc.totalEmCaixa)} + Recebido {fmtCurrency(calc.totalRecebidoGeral)}) − Pago c/ Comprovante {fmtCurrency(calc.totalPagoPeriodo)}
            </p>
          </div>

          {/* Projeção de Fechamento do Mês */}
          <div
            className={`p-5 rounded-2xl border space-y-1.5 ${
              calc.projecaoFechamentoMes >= 0
                ? 'bg-emerald-500/15 border-emerald-400/40'
                : 'bg-rose-500/15 border-rose-400/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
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
              (Total em Caixa {fmtCurrency(calc.totalEmCaixa)} + A Receber {fmtCurrency(calc.totalReceberGeral)}) − (Vencido + A Vencer {fmtCurrency(calc.totalGeralAPagar)})
            </p>
          </div>
        </div>
      </div>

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

            <div className="p-4 border-b border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={drawerSearch}
                  onChange={e => setDrawerSearch(e.target.value)}
                  placeholder="Buscar por ID, cliente, fornecedor, motorista ou descrição..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder-slate-400 outline-none focus:border-indigo-500"
                />
              </div>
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
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                          {item.source}
                        </span>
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
