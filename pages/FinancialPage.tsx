import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Shipment, Cargo, Client, User, FinancialTransaction, BankAccount, FinancialTab, Branch, Product, Vehicle, Owner, FinancialInvoice, ProfilePermissions, Page } from '../types';
import type { StayRecord } from '../utils/toolStorage';
import { FinancialTransactionStatus, ShipmentStatus } from '../types';
import { 
  DollarSign, 
  ArrowDownCircle, 
  ArrowUpCircle, 
  FileSpreadsheet, 
  PieChart, 
  Layers, 
  TrendingUp, 
  Landmark,
  FileText,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Wallet
} from 'lucide-react';
import { isDemoUser, can, INITIAL_PERMISSIONS } from '../auth';
import { useToast } from '../hooks/useToast';

import { AccountsPayableTab } from '../components/financial/AccountsPayableTab';
import { AccountsReceivableTab } from '../components/financial/AccountsReceivableTab';
import { FirstResultTab } from '../components/financial/FirstResultTab';
import { SecondResultTab } from '../components/financial/SecondResultTab';
import { ThirdResultTab } from '../components/financial/ThirdResultTab';
import { ControlShipmentsTab, resolveTranscunhaBranch } from '../components/financial/ControlShipmentsTab';
import { ControlBankingTab } from '../components/financial/ControlBankingTab';
import { ControlFiscalTab } from '../components/financial/ControlFiscalTab';
import { FinancialManagementTab } from '../components/financial/FinancialManagementTab';
import {
  ProjectedBalanceReportModal,
  type ProjectedBalanceBreakdown,
  type ProjectedBalanceLineItem,
} from '../components/financial/ProjectedBalanceReportModal';
import { FinancialAuditLogButton } from '../components/financial/FinancialAuditLogModal';
import {
  recordFinancialAuditLog,
  formatBrlAudit,
} from '../services/financialAuditLogService';

import { 
  calculateFirstResult, 
  calculateSecondResult, 
  calculateThirdResult, 
  buildShipmentControlSheet 
} from '../utils/financialCalculations';
import { isShipmentFaturado, getShipmentCte, isCteApplicableForStatus, getStandardPeriodRange, StandardPeriodFilter, getShipmentEffectiveDate, parseDateToYmd, toLocalYmd } from '../utils';
import { PeriodFilterBar } from '../components/common/PeriodFilterBar';
import { CalcInfoTooltip } from '../components/common/CalcInfoTooltip';
import { getShipmentPixAdvanceAndBalance, isShipment100PercentAdvance } from '../utils/freightCalculation';
import { taxTransactionService } from '../services/taxTransactionService';
import { financialInvoiceService } from '../services/financialInvoiceService';
import {
  fetchTreasuryConfig,
  getLocalTreasuryConfig,
  subscribeToTreasuryConfig,
  type TreasuryManagementConfig,
} from '../services/treasuryManagementService';
import {
  fetchRemoteReceivablesState,
  getLocalReceivablesState,
  notifyReceivablesUpdated,
  subscribeToReceivablesUpdates,
  findReceivableRecord,
  resolveReceivableControlStatus,
  resolveReceivableStatusOverride,
  resolveReceivablePaymentDate,
  isGroupedAtuaReceivable,
  getReceivableRecordCtes,
  getAuthoritativeAtuaExcelCutoffDate,
  areReceivablePartiesCompatible,
  extractNormalizedCtes,
  getLocalTodayYmd,
  normalizeDateToYmd,
  safeSaveLocalStorageJson,
  STORAGE_CTE_INVOICES_KEY,
  STORAGE_CTE_RECEIVABLES_STATUS_KEY,
  STORAGE_CTE_PAYMENT_DATES_KEY,
  type ReceivablesCloudState,
} from '../services/receivablesCloudService';

interface FinancialPageProps {
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  users: User[];
  currentUser?: User | null;
  branches?: Branch[];
  products?: Product[];
  vehicles?: Vehicle[];
  owners?: Owner[];
  stays?: StayRecord[];
  profilePermissions?: ProfilePermissions;
  onUpdateShipmentData?: (shipmentId: string, data: Partial<Shipment>, options?: { silent?: boolean }) => Promise<void> | void;
}

const STORAGE_TRANSACTIONS_KEY = 'transcunha_financial_transactions';
const STORAGE_ACCOUNTS_KEY = 'transcunha_financial_bank_accounts';

const INITIAL_BANK_ACCOUNTS: BankAccount[] = [];
const LEGACY_MOCK_TX_IDS = new Set(['tx_pay_folha_1', 'tx_pay_ti_2', 'tx_pay_gr_3']);
const isLegacyMockFinancialTx = (t?: FinancialTransaction | null): boolean => {
  if (!t || !t.id) return false;
  if (LEGACY_MOCK_TX_IDS.has(t.id)) return true;
  if (t.id.startsWith('tx_pay_ship_') || t.id.startsWith('tx_rec_ship_')) return true;
  return false;
};

export const FinancialPage: React.FC<FinancialPageProps> = ({
  shipments,
  cargos,
  clients,
  users,
  currentUser: _currentUser,
  branches = [],
  products = [],
  vehicles = [],
  owners = [],
  stays = [],
  profilePermissions = INITIAL_PERMISSIONS,
  onUpdateShipmentData,
}) => {
  const { showToast } = useToast();
  const isDemo = isDemoUser(_currentUser);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab') as FinancialTab | null;

  const validTabs: FinancialTab[] = [
    'payables', 
    'receivables', 
    'invoices', 
    'ofx', 
    'treasury',
    'result-1', 
    'result-2', 
    'result-3', 
    'control-shipments', 
    'control-fiscal',
    'control-banking'
  ];

  const activeTab: FinancialTab = (urlTab && validTabs.includes(urlTab)) ? urlTab : 'payables';

  const handleTabChange = (tab: FinancialTab) => {
    setSearchParams({ tab });
  };

  // State: Bank Accounts - Apenas saldos reais vindo do banco/integração (R$ 0,00 caso vazio)
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>(() => {
    if (isDemoUser(_currentUser)) return [];
    try {
      const saved = localStorage.getItem(STORAGE_ACCOUNTS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          // Remove contas mockadas legadas para garantir fidelidade de saldos
          return parsed.filter((a: any) => 
            a && a.id !== 'acc_bradesco_1' && a.id !== 'acc_santander_2' && a.id !== 'acc_itau_3'
          );
        }
      }
    } catch (e) {
      console.error('Erro ao ler contas bancárias do localStorage', e);
    }
    return INITIAL_BANK_ACCOUNTS;
  });

  // Saldos bancários sincronizados via Extrato Bancário / Tesouraria (Supabase)
  const [treasuryConfig, setTreasuryConfig] = useState<TreasuryManagementConfig>(() =>
    getLocalTreasuryConfig()
  );
  // Estado em tempo real de Contas a Receber (Supabase id=895)
  const [receivablesState, setReceivablesState] = useState<ReceivablesCloudState>(() =>
    isDemo ? { invoicesMap: {}, statusOverrides: {}, paymentDates: {} } : getLocalReceivablesState()
  );
  // Modal do Relatório Analítico do Saldo Projetado
  const [isProjectedReportOpen, setIsProjectedReportOpen] = useState(false);
  // Navegação contextual do cabeçalho para sub-aba / filtro específico em Contas a Receber
  const [receivablesNavRequest, setReceivablesNavRequest] = useState<{
    section: 'all' | 'a_vencer' | 'atua_group' | 'cte' | 'manual';
    statusFilter?: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (isDemo) return;
    fetchTreasuryConfig().then(setTreasuryConfig);
    const unsub = subscribeToTreasuryConfig(() => {
      fetchTreasuryConfig().then(setTreasuryConfig);
    });
    return unsub;
  }, [isDemo, activeTab]);

  useEffect(() => {
    if (isDemo) return;
    let active = true;
    fetchRemoteReceivablesState().then(res => {
      if (active && res.ok && res.state) {
        setReceivablesState(res.state);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, res.state.invoicesMap || {});
        safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, res.state.statusOverrides || {});
        safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, res.state.paymentDates || {});
        notifyReceivablesUpdated(res.state);
      }
    });
    const unsub = subscribeToReceivablesUpdates((incoming) => {
      if (!active) return;
      if (incoming) {
        setReceivablesState(incoming);
      } else {
        fetchRemoteReceivablesState().then(res => {
          if (active && res.ok && res.state) setReceivablesState(res.state);
        });
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [isDemo]);

  // State: Transactions (apenas lançamentos reais; remove qualquer resíduo mockado legado)
  const [transactions, setTransactions] = useState<FinancialTransaction[]>(() => {
    if (isDemoUser(_currentUser)) return [];
    try {
      const saved = localStorage.getItem(STORAGE_TRANSACTIONS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((t: FinancialTransaction) => {
            if (isLegacyMockFinancialTx(t)) return false;
            if (t.type === 'payable' && shipments && shipments.length > 0) {
              let shipId = t.shipmentId;
              if (!shipId && t.description) {
                const match = t.description.match(/Embarque\s+([A-Za-z0-9\-]+)/i);
                if (match && match[1]) {
                  shipId = match[1].trim();
                }
              }
              if (shipId) {
                const ship = shipments.find(s => s.id === shipId || String((s as any).sequenceId) === String(shipId));
                if (ship) {
                  return isShipmentFaturado(ship);
                }
              }
            }
            return true;
          });
        }
      }
    } catch (e) {
      console.error('Erro ao ler transações financeiras do localStorage', e);
    }

    return [];
  });

  // Notificação automática para perfil Demonstração ao acessar o módulo Financeiro
  useEffect(() => {
    if (isDemo) {
      showToast(
        'Área restrita: o módulo Financeiro contém dados particulares da empresa. O histórico e os valores reais estão ocultos para o perfil Demonstração, mas você pode visualizar todas as funções.',
        'warning',
        8000
      );
    }
  }, [isDemo, showToast]);

  // Sync to local storage
  useEffect(() => {
    if (isDemo) return;
    try {
      localStorage.setItem(STORAGE_ACCOUNTS_KEY, JSON.stringify(bankAccounts));
    } catch (e) {
      console.error(e);
    }
  }, [bankAccounts, isDemo]);

  useEffect(() => {
    if (isDemo) return;
    try {
      localStorage.setItem(STORAGE_TRANSACTIONS_KEY, JSON.stringify(transactions));
    } catch (e) {
      console.error(e);
    }
  }, [transactions, isDemo]);

  // Carrega transações compartilhadas na nuvem (Supabase row 890) e escuta em Tempo Real
  useEffect(() => {
    if (isDemo) return;
    let isMounted = true;

    const loadRemoteTransactions = async () => {
      try {
        const res = await taxTransactionService.fetchRemoteTaxTransactions();
        if (isMounted && res.success && Array.isArray(res.transactions)) {
          setTransactions(prev => {
            const txSignature = (t: FinancialTransaction) =>
              t.dedupKey
                ? `dedup:${t.dedupKey}`
                : [
                    t.type || '',
                    String(t.description || '').trim().toLowerCase(),
                    Number(t.amount || 0).toFixed(2),
                    t.dueDate || '',
                    t.taxType || '',
                  ].join('|');

            // Deduplica os próprios registros remotos caso existam cópias criadas em paralelo pelo bug anterior (< 5s de diferença)
            const remoteById = new Map<string, FinancialTransaction>();
            const remoteBySig = new Map<string, FinancialTransaction>();
            const dedupedRemote: FinancialTransaction[] = [];

            // Prioriza registros já pagos ou com comprovante anexado
            const sortedRemote = [...res.transactions].sort((a, b) => {
              const scoreA = (a.status === FinancialTransactionStatus.Pago ? 4 : 0) + (a.receiptFileUrl ? 2 : 0) + (a.attachmentUrl ? 1 : 0);
              const scoreB = (b.status === FinancialTransactionStatus.Pago ? 4 : 0) + (b.receiptFileUrl ? 2 : 0) + (b.attachmentUrl ? 1 : 0);
              return scoreB - scoreA;
            });

            for (const t of sortedRemote) {
              if (!t || !t.id || isLegacyMockFinancialTx(t) || remoteById.has(t.id)) continue;
              const sig = txSignature(t);
              const existing = remoteBySig.get(sig);
              if (existing) {
                const tsA = Date.parse(existing.createdAt || '') || 0;
                const tsB = Date.parse(t.createdAt || '') || 0;
                // Chave única dedupKey ou cópia idêntica criada no mesmo minuto (< 60s) -> descarta duplicidade
                if (t.dedupKey || (tsA > 0 && tsB > 0 && Math.abs(tsA - tsB) < 60000)) {
                  continue;
                }
              }
              remoteById.set(t.id, t);
              remoteBySig.set(sig, t);
              dedupedRemote.push(t);
            }

            // Mantém apenas transações locais não-tributárias que ainda não estejam na nuvem;
            // guias fiscais e parcelas de parcelamentos seguem 100% a verdade do Supabase (sem ressuscitar excluídas ou duplicar)
            const merged = [...dedupedRemote];
            prev.forEach(p => {
              if (!p || !p.id || isLegacyMockFinancialTx(p)) return;
              if (remoteById.has(p.id)) return;
              if (remoteBySig.has(txSignature(p))) return;
              const isCloudManagedTax = Boolean(
                p.taxType || p.installmentId || p.dedupKey || p.id.startsWith('tax_')
              );
              if (isCloudManagedTax) return;
              merged.push(p);
            });
            return merged;
          });
        }
      } catch (err) {
        console.warn('[FinancialPage] Erro ao sincronizar tributos remotos:', err);
      }
    };

    loadRemoteTransactions();

    // Sincronização em tempo real instantânea (WebSocket Broadcast + Postgres Changes)
    const unsubscribe = taxTransactionService.subscribeToTaxTransactions(() => {
      loadRemoteTransactions();
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // Financial Handlers
  const handleAddTransaction = (t: Omit<FinancialTransaction, 'id' | 'createdAt'> & { id?: string; createdAt?: string }) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const alreadyPersistedId = typeof (t as any)?.id === 'string' && (t as any).id.trim() !== '' ? (t as any).id.trim() : '';
    const isTax = (t as any).taxType || (t.category && t.category.toLowerCase().includes('imposto'));
    const prefix = isTax ? 'tax' : 'tx';
    const newTx: FinancialTransaction = {
      ...t,
      id: alreadyPersistedId || `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: (t as any)?.createdAt || new Date().toISOString()
    };
    setTransactions(prev => {
      if (prev.some(item => item.id === newTx.id)) {
        return prev.map(item => item.id === newTx.id ? newTx : item);
      }
      return [newTx, ...prev];
    });

    // Só persiste na nuvem se ainda NÃO veio salvo do taxTransactionService (evita gravar 2 cópias com IDs diferentes!)
    if (!alreadyPersistedId) {
      taxTransactionService.saveTaxTransaction(newTx, _currentUser).catch(err => {
        console.warn('[FinancialPage] Erro ao persistir transação na nuvem:', err);
      });
    }

    const auditMod = newTx.type === 'receivable' ? 'receivables' : 'payables';
    recordFinancialAuditLog({
      module: auditMod,
      action: 'create',
      user: _currentUser,
      entityLabel: newTx.documentNumber || newTx.category || newTx.id,
      fieldName: newTx.type === 'receivable' ? 'Lançamento a Receber' : 'Lançamento a Pagar',
      newValue: formatBrlAudit(newTx.amount),
      description: `Criou lançamento ${newTx.type === 'receivable' ? 'a receber' : 'a pagar'}: "${newTx.description}" (${newTx.category}) — ${formatBrlAudit(newTx.amount)} • Vencimento: ${newTx.dueDate || '-'}.`,
    });
  };

  const handleUpdateStatus = (id: string, status: FinancialTransactionStatus) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const existing = transactions.find(t => t.id === id);
    const paymentDate = status === FinancialTransactionStatus.Pago || status === FinancialTransactionStatus.Recebido
      ? new Date().toISOString().split('T')[0]
      : undefined;
    setTransactions(prev => prev.map(t => {
      if (t.id === id) {
        return {
          ...t,
          status,
          paymentDate
        };
      }
      return t;
    }));

    // Sincroniza atualização de status na nuvem e em tempo real
    taxTransactionService.updateTaxTransaction(id, { status, paymentDate }).catch(err => {
      console.warn('[FinancialPage] Erro ao atualizar status na nuvem:', err);
    });

    if (existing) {
      const isPaidAction = status === FinancialTransactionStatus.Pago || status === FinancialTransactionStatus.Recebido;
      recordFinancialAuditLog({
        module: existing.type === 'receivable' ? 'receivables' : 'payables',
        action: isPaidAction ? 'payment' : 'reopen',
        user: _currentUser,
        entityLabel: existing.documentNumber || existing.description || existing.id,
        fieldName: 'Status',
        previousValue: String(existing.status),
        newValue: String(status),
        description: `${isPaidAction ? 'Deu baixa em' : 'Reabriu'} "${existing.description}" (${formatBrlAudit(existing.amount)}): ${existing.status} → ${status}.`,
      });
    }
  };

  const handleUpdateTransaction = (id: string, updates: Partial<FinancialTransaction>) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const existing = transactions.find(t => t.id === id);
    setTransactions(prev => prev.map(t => {
      if (t.id === id) {
        return {
          ...t,
          ...updates
        };
      }
      return t;
    }));

    // Sincroniza campos atualizados na nuvem e em tempo real
    taxTransactionService.updateTaxTransaction(id, updates).catch(err => {
      console.warn('[FinancialPage] Erro ao atualizar transação na nuvem:', err);
    });

    if (existing) {
      const changedFields: string[] = [];
      if (updates.status !== undefined && updates.status !== existing.status) changedFields.push(`Status: ${existing.status} → ${updates.status}`);
      if (updates.amount !== undefined && updates.amount !== existing.amount) changedFields.push(`Valor: ${formatBrlAudit(existing.amount)} → ${formatBrlAudit(updates.amount)}`);
      if (updates.dueDate !== undefined && updates.dueDate !== existing.dueDate) changedFields.push(`Vencimento: ${existing.dueDate || '-'} → ${updates.dueDate}`);
      if (updates.description !== undefined && updates.description !== existing.description) changedFields.push(`Descrição alterada`);
      if (updates.isReconciled !== undefined && updates.isReconciled !== existing.isReconciled) {
        changedFields.push(updates.isReconciled ? 'Conciliado com OFX' : 'Desconciliado do OFX');
      }
      const isReconcileOp = updates.isReconciled !== undefined && updates.isReconciled !== existing.isReconciled;
      const isPaymentOp =
        updates.status !== undefined &&
        updates.status !== existing.status &&
        (updates.status === FinancialTransactionStatus.Pago || updates.status === FinancialTransactionStatus.Recebido);
      const isReopenOp =
        updates.status !== undefined &&
        updates.status !== existing.status &&
        (existing.status === FinancialTransactionStatus.Pago || existing.status === FinancialTransactionStatus.Recebido);

      recordFinancialAuditLog({
        module: isReconcileOp ? 'control-banking' : (existing.type === 'receivable' ? 'receivables' : 'payables'),
        action: isReconcileOp ? 'reconcile' : isPaymentOp ? 'payment' : isReopenOp ? 'reopen' : 'update',
        user: _currentUser,
        entityLabel: existing.documentNumber || existing.description || existing.id,
        fieldName: changedFields.length === 1 ? changedFields[0].split(':')[0] : 'Lançamento',
        previousValue: updates.amount !== undefined && updates.amount !== existing.amount ? formatBrlAudit(existing.amount) : (updates.status !== undefined && updates.status !== existing.status ? String(existing.status) : undefined),
        newValue: updates.amount !== undefined && updates.amount !== existing.amount ? formatBrlAudit(updates.amount) : (updates.status !== undefined && updates.status !== existing.status ? String(updates.status) : undefined),
        description: `Atualizou "${existing.description}"${changedFields.length > 0 ? ` (${changedFields.join(' | ')})` : ''}.`,
      });
    }
  };

  const handleDeleteTransaction = (id: string) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const existing = transactions.find(t => t.id === id);
    setTransactions(prev => prev.filter(t => t.id !== id));

    // Exclui na nuvem Supabase e propaga para todos os usuários
    taxTransactionService.deleteTaxTransaction(id).catch(err => {
      console.warn('[FinancialPage] Erro ao excluir transação na nuvem:', err);
    });

    if (existing) {
      recordFinancialAuditLog({
        module: existing.type === 'receivable' ? 'receivables' : 'payables',
        action: 'delete',
        user: _currentUser,
        entityLabel: existing.documentNumber || existing.description || existing.id,
        fieldName: 'Lançamento',
        previousValue: formatBrlAudit(existing.amount),
        description: `Excluiu lançamento ${existing.type === 'receivable' ? 'a receber' : 'a pagar'}: "${existing.description}" (${formatBrlAudit(existing.amount)}).`,
      });
    }
  };

  const handleAddBankAccount = (acc: Omit<BankAccount, 'id' | 'createdAt'>) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const newAcc: BankAccount = {
      ...acc,
      id: `acc_${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    setBankAccounts(prev => [...prev, newAcc]);
    recordFinancialAuditLog({
      module: 'control-banking',
      action: 'create',
      user: _currentUser,
      entityLabel: newAcc.bankName,
      fieldName: 'Conta Bancária',
      newValue: formatBrlAudit(newAcc.currentBalance),
      description: `Cadastrou conta bancária "${newAcc.bankName}" (Ag: ${newAcc.agency || '-'} / Conta: ${newAcc.accountNumber || '-'}) com saldo inicial ${formatBrlAudit(newAcc.currentBalance)}.`,
    });
  };

  const handleUpdateAccountBalance = (id: string, newBalance: number) => {
    if (isDemo) {
      showToast('Acesso restrito: alterações financeiras não são permitidas no perfil Demonstração.', 'warning');
      return;
    }
    const existing = bankAccounts.find(a => a.id === id);
    setBankAccounts(prev => prev.map(a => a.id === id ? { ...a, currentBalance: newBalance } : a));
    if (existing) {
      recordFinancialAuditLog({
        module: 'control-banking',
        action: 'update',
        user: _currentUser,
        entityLabel: existing.bankName,
        fieldName: 'Saldo Bancário',
        previousValue: formatBrlAudit(existing.currentBalance),
        newValue: formatBrlAudit(newBalance),
        description: `Atualizou saldo da conta "${existing.bankName}" de ${formatBrlAudit(existing.currentBalance)} para ${formatBrlAudit(newBalance)}.`,
      });
    }
  };

  // Dados efetivos: no perfil Demonstração, oculta históricos e registros particulares da empresa mantendo todas as funções visíveis
  const effectiveTransactions = isDemo ? [] : transactions;
  const effectiveBankAccounts = isDemo ? [] : bankAccounts;
  const effectiveShipments = isDemo ? [] : shipments;
  const effectiveCargos = isDemo ? [] : cargos;
  const effectiveClients = isDemo ? [] : clients;
  const effectiveUsers = isDemo ? [] : users;
  const effectiveBranches = isDemo ? [] : branches;
  const effectiveProducts = isDemo ? [] : products;
  const effectiveVehicles = isDemo ? [] : vehicles;
  const effectiveOwners = isDemo ? [] : owners;
  const effectiveStays = isDemo ? [] : stays;

  // State: Notas Fiscais (Invoices) do Contas a Pagar
  const [invoices, setInvoices] = useState<FinancialInvoice[]>([]);

  useEffect(() => {
    if (isDemo) {
      setInvoices([]);
      return;
    }
    let mounted = true;
    void financialInvoiceService.getInvoices(users).then(data => {
      if (mounted && Array.isArray(data)) {
        setInvoices(data);
      }
    }).catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isDemo, users, activeTab]);

  // Filtro de período global do Módulo Financeiro (fixado ao navegar entre todas as abas)
  const [summaryPeriod, setSummaryPeriod] = useState<StandardPeriodFilter>(() => {
    try {
      const saved = sessionStorage.getItem('transcunha_fin_period_v1') as StandardPeriodFilter | null;
      if (saved && ['todos', 'ano', 'hoje', 'semana', 'mes', 'mes_anterior', 'personalizado'].includes(saved)) {
        return saved;
      }
    } catch {}
    return 'mes';
  });
  const [summaryCustomStart, setSummaryCustomStart] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem('transcunha_fin_custom_start_v1');
      if (saved) return saved;
    } catch {}
    const now = new Date();
    return toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [summaryCustomEnd, setSummaryCustomEnd] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem('transcunha_fin_custom_end_v1');
      if (saved) return saved;
    } catch {}
    return toLocalYmd(new Date());
  });

  useEffect(() => {
    try {
      sessionStorage.setItem('transcunha_fin_period_v1', summaryPeriod);
      sessionStorage.setItem('transcunha_fin_custom_start_v1', summaryCustomStart);
      sessionStorage.setItem('transcunha_fin_custom_end_v1', summaryCustomEnd);
    } catch {}
  }, [summaryPeriod, summaryCustomStart, summaryCustomEnd]);

  const summaryDateRange = useMemo<{ startDate: string | null; endDate: string | null }>(() => {
    return getStandardPeriodRange(summaryPeriod, summaryCustomStart, summaryCustomEnd);
  }, [summaryPeriod, summaryCustomStart, summaryCustomEnd]);

  // High level Financial KPIs + Auditoria Analítica completa para o Relatório do Saldo Projetado
  const summaryKpis = useMemo(() => {
    const bankItems: ProjectedBalanceLineItem[] = [];
    const receivableItems: ProjectedBalanceLineItem[] = [];
    const payableItems: ProjectedBalanceLineItem[] = [];
    const receivedItems: ProjectedBalanceLineItem[] = [];
    const paidItems: ProjectedBalanceLineItem[] = [];
    const futureReceivableItems: ProjectedBalanceLineItem[] = [];

    const todayYmd = getLocalTodayYmd();

    const treasuryBanks = isDemo ? [] : (treasuryConfig.bankAccounts || []);
    const treasuryBankTotal = treasuryBanks.reduce((sum, b) => sum + (Number(b.balance) || 0), 0);
    const activeLegacyBanks = isDemo ? [] : bankAccounts.filter(a => a.active);
    const legacyBankTotal = activeLegacyBanks.reduce((sum, a) => sum + (Number(a.currentBalance) || 0), 0);
    const useTreasuryBanks = treasuryBanks.length > 0;
    const totalBankBalance = useTreasuryBanks ? treasuryBankTotal : legacyBankTotal;

    if (useTreasuryBanks && treasuryBanks.length > 0) {
      for (const b of treasuryBanks) {
        bankItems.push({
          id: `bank_${b.id}`,
          group: 'bank',
          category: 'Conta Bancária (Tesouraria)',
          document: b.name,
          party: b.name,
          description: b.lastStatementDate ? `Último extrato: ${b.lastStatementDate}` : 'Saldo configurado em Tesouraria',
          date: b.lastStatementDate || todayYmd,
          status: 'Ativa',
          amount: Number(b.balance) || 0,
        });
      }
    } else {
      for (const a of activeLegacyBanks) {
        const legacyLabel = a.bankName || (a as any).name || a.accountNumber || 'Conta Bancária';
        bankItems.push({
          id: `bank_${a.id}`,
          group: 'bank',
          category: 'Conta Bancária',
          document: legacyLabel,
          party: legacyLabel,
          description: a.accountNumber ? `Ag ${a.agency || '-'} / CC ${a.accountNumber}` : 'Conta bancária',
          date: todayYmd,
          status: 'Ativa',
          amount: Number(a.currentBalance) || 0,
        });
      }
    }

    const isInSummaryRange = (dateStr?: string | null) => {
      if (!summaryDateRange.startDate && !summaryDateRange.endDate) return true;
      const ymd = dateStr ? (parseDateToYmd(dateStr) || String(dateStr).slice(0, 10)) : '';
      if (!ymd) return false;
      if (summaryDateRange.startDate && ymd < summaryDateRange.startDate) return false;
      if (summaryDateRange.endDate && ymd > summaryDateRange.endDate) return false;
      return true;
    };

    const cargoMap = new Map(cargos.map(c => [c.id, c]));
    const clientMap = new Map(clients.map(c => [c.id, c]));

    const invoicesMap = isDemo ? {} : (receivablesState.invoicesMap || {});
    const statusOverrides = isDemo ? {} : (receivablesState.statusOverrides || {});
    const paymentDates = isDemo ? {} : (receivablesState.paymentDates || {});

    // 1A. A RECEBER / RECEBIDO — Títulos Agrupados / Importados do Atua (1:N e Excel título_credito_detalhado)
    let billedCompanyFreightReceivable = 0;
    let receivedCompanyFreight = 0;
    let futureReceivablesOutsidePeriod = 0;
    // Vencidos acumulados (inclui títulos vencidos de períodos/anos anteriores ainda em aberto até o fim do período selecionado)
    let overdueReceivablesTotal = 0;
    let overdueReceivablesCount = 0;
    // Títulos A Vencer (em aberto com vencimento >= hoje, alinhado ao Relatório CreditoAVencer do Atua)
    let upcomingReceivablesTotal = 0;
    let upcomingReceivablesCount = 0;
    let overduePriorYearsTotal = 0;
    let overduePriorYearsCount = 0;
    const overduePriorYearsTitles: Array<{
      id: string;
      invoiceNumber: string;
      clientName: string;
      dueDate: string;
      amount: number;
      ctes: string[];
    }> = [];
    const countedGroupedIds = new Set<string>();
    const coveredShipmentIds = new Set<string>();
    const coveredCteClientPairs: Array<{ cte: string; clientName?: string; clientCnpj?: string }> = [];
    const atuaExcelCutoffYmd = getAuthoritativeAtuaExcelCutoffDate(invoicesMap);

    for (const [mapKey, rec] of Object.entries(invoicesMap)) {
      if (!rec || !isGroupedAtuaReceivable(rec)) continue;
      const grpId = rec.id || mapKey;
      if (countedGroupedIds.has(grpId)) continue;
      countedGroupedIds.add(grpId);

      const recCtes = getReceivableRecordCtes(rec);
      recCtes.forEach(c =>
        coveredCteClientPairs.push({ cte: c, clientName: rec.clientName, clientCnpj: rec.clientCnpj })
      );
      if (Array.isArray(rec.shipmentIds)) {
        rec.shipmentIds.forEach(sid => coveredShipmentIds.add(sid));
      }
      if (rec.shipmentId) coveredShipmentIds.add(rec.shipmentId);

      const override = resolveReceivableStatusOverride(statusOverrides, rec);
      const controlStatus = resolveReceivableControlStatus({
        invoice: rec,
        statusOverride: override,
        todayYmd,
      });
      const isReceived = controlStatus === 'RECEBIDO';
      const payDateYmd = normalizeDateToYmd(resolveReceivablePaymentDate(paymentDates, rec));
      const dueYmd = normalizeDateToYmd(rec.dueDate) || normalizeDateToYmd(rec.issueDate) || '';
      const issueYmd = normalizeDateToYmd(rec.issueDate) || '';
      const refDate = isReceived ? (payDateYmd || dueYmd) : dueYmd;
      const amt = isReceived
        ? Number(rec.paidAmount && rec.paidAmount > 0 ? rec.paidAmount : rec.amount) || 0
        : Number(rec.balanceAmount && rec.balanceAmount > 0 ? rec.balanceAmount : rec.amount) || 0;
      if (amt <= 0) continue;

      const ctesDesc =
        recCtes.length > 1
          ? `${recCtes.length} CT-es (${recCtes.slice(0, 4).join(', ')}${recCtes.length > 4 ? '...' : ''})`
          : recCtes.length === 1
          ? `CT-e ${recCtes[0]}`
          : 'Título Atua';

      if (isReceived) {
        if (isInSummaryRange(refDate)) {
          receivedCompanyFreight += amt;
          receivedItems.push({
            id: `rec_paid_${grpId}`,
            group: 'received',
            category: 'Fatura / Boleto Atua',
            document: rec.invoiceNumber || grpId,
            party: rec.clientName || 'Cliente',
            description: ctesDesc,
            date: refDate,
            status: 'Recebido',
            amount: amt,
          });
        }
      } else {
        // Títulos A Vencer (em aberto com vencimento >= hoje) + Vencidos acumulados (até o fim do período)
        // A RECEBER sempre reflete exatamente a soma de VENCIDOS + A VENCER
        const countsInUpcoming = controlStatus === 'A RECEBER';
        const countsInOverdue =
          controlStatus === 'VENCIDO' && (!summaryDateRange.endDate || !refDate || refDate <= summaryDateRange.endDate);

        if (countsInUpcoming) {
          upcomingReceivablesTotal += amt;
          upcomingReceivablesCount += 1;
        }
        if (countsInOverdue) {
          overdueReceivablesTotal += amt;
          overdueReceivablesCount += 1;
          if (summaryDateRange.startDate && refDate && refDate < summaryDateRange.startDate && (!issueYmd || issueYmd < summaryDateRange.startDate)) {
            overduePriorYearsTotal += amt;
            overduePriorYearsCount += 1;
            overduePriorYearsTitles.push({
              id: grpId,
              invoiceNumber: rec.invoiceNumber || grpId,
              clientName: rec.clientName || 'Cliente',
              dueDate: refDate,
              amount: Number(amt.toFixed(2)),
              ctes: recCtes,
            });
          }
        }
        if (countsInUpcoming || countsInOverdue) {
          billedCompanyFreightReceivable += amt;
          receivableItems.push({
            id: `rec_open_${grpId}`,
            group: 'receivable',
            category: countsInOverdue ? 'Faturas / Boletos Vencidos' : 'Faturas / Boletos a Vencer',
            document: rec.invoiceNumber || grpId,
            party: rec.clientName || 'Cliente',
            description: ctesDesc,
            date: refDate,
            status: countsInOverdue ? 'Vencido' : 'A Receber',
            amount: amt,
          });
        }
      }
    }

    // 1B. CT-es de Embarques não cobertos por título pai 1:N + 2A. Fretes de Motoristas
    let driverFreightPayable = 0;
    let driverFreightPaid = 0;
    const countedDriverShipmentIds = new Set<string>();

    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte && !isShipmentFaturado(s)) continue;

      const sDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) || s.createdAt?.split('T')[0] || '';
      const cargo = cargoMap.get(s.cargoId);
      const clientObj = cargo?.clientId ? clientMap.get(cargo.clientId) : undefined;
      const clientName =
        (s.documents as any)?.cte_tomador ||
        clientObj?.nomeFantasia ||
        clientObj?.razaoSocial ||
        'Cliente Tomador';
      const tcBranch = resolveTranscunhaBranch(s, cargo, undefined, branches);

      const ton = Number(s.shipmentTonnage) || 0;
      const companyRate = s.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0;
      const companyFreightTotal = (s.realProfitData?.companyFreight && s.realProfitData.companyFreight > 0)
        ? Number(s.realProfitData.companyFreight)
        : (companyRate > 0 ? companyRate * ton : (Number(s.driverFreightValue) || 0) * 1.15);

      // Verifica se o embarque/CT-e já foi contabilizado em um título agrupado Atua (evita duplicidade)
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
        const recRecord = findReceivableRecord(invoicesMap, s.id, cteVal, {
          clientName,
          clientCnpj: clientObj?.cnpj,
          expectedAmount: companyFreightTotal,
          filialName: tcBranch.unitName,
        });
        const overrideStatus = resolveReceivableStatusOverride(statusOverrides, recRecord, s.id);
        const controlStatus = resolveReceivableControlStatus({
          invoice: recRecord,
          statusOverride: overrideStatus,
          todayYmd,
        });
        const isReceivablePaid = controlStatus === 'RECEBIDO';
        const payDateYmd = normalizeDateToYmd(resolveReceivablePaymentDate(paymentDates, recRecord, s.id));
        const dueYmd = normalizeDateToYmd(recRecord?.dueDate) || sDate;
        const refDate = isReceivablePaid ? (payDateYmd || dueYmd || sDate) : (dueYmd || sDate);
        const amt = recRecord?.amount && recRecord.amount > 0 ? Number(recRecord.amount) : companyFreightTotal;

        if (isReceivablePaid) {
          if (isInSummaryRange(refDate)) {
            receivedCompanyFreight += amt;
            receivedItems.push({
              id: `cte_paid_${s.id}`,
              group: 'received',
              category: 'CT-e Recebido',
              document: recRecord?.invoiceNumber ? `${recRecord.invoiceNumber} (CT-e ${cteVal})` : `CT-e ${cteVal}`,
              party: clientName,
              description: `${cargo?.origin || '-'} → ${cargo?.destination || '-'}`,
              date: refDate,
              status: 'Recebido',
              amount: amt,
            });
          }
        } else {
          const countsInUpcoming = controlStatus === 'A RECEBER';
          const countsInOverdue =
            controlStatus === 'VENCIDO' && (!summaryDateRange.endDate || !refDate || refDate <= summaryDateRange.endDate);
          if (countsInUpcoming) {
            upcomingReceivablesTotal += amt;
            upcomingReceivablesCount += 1;
          }
          if (countsInOverdue) {
            overdueReceivablesTotal += amt;
            overdueReceivablesCount += 1;
            if (summaryDateRange.startDate && refDate && refDate < summaryDateRange.startDate && (!sDate || sDate < summaryDateRange.startDate)) {
              overduePriorYearsTotal += amt;
              overduePriorYearsCount += 1;
              overduePriorYearsTitles.push({
                id: `cte_${s.id}`,
                invoiceNumber: recRecord?.invoiceNumber || `CT-e ${cteVal}`,
                clientName,
                dueDate: refDate,
                amount: Number(amt.toFixed(2)),
                ctes: normCtes,
              });
            }
          }
          if (countsInUpcoming || countsInOverdue) {
            billedCompanyFreightReceivable += amt;
            receivableItems.push({
              id: `cte_open_${s.id}`,
              group: 'receivable',
              category: countsInOverdue ? 'CT-es Vencidos (sem baixa)' : 'CT-es a Receber (em aberto)',
              document: recRecord?.invoiceNumber ? `${recRecord.invoiceNumber} (CT-e ${cteVal})` : `CT-e ${cteVal}`,
              party: clientName,
              description: `${cargo?.origin || '-'} → ${cargo?.destination || '-'}`,
              date: refDate,
              status: countsInOverdue ? 'Vencido' : 'A Receber',
              amount: amt,
            });
          }
        }
      }

      // 2A. Fretes Motoristas (A Pagar vs Pago) — somente dentro do período filtrado
      if (!isInSummaryRange(sDate)) continue;

      const offSystemDriverPaid = Number(s.offSystemDriverPayment ?? (s.documents as any)?.off_system_driver_payment ?? 0) || 0;
      const isZeroAtuaDriver = Boolean(
        s.driverFreightValue === 0 &&
        (s.isComplementar || (s.documents as any)?.is_complementar || offSystemDriverPaid > 0 || s.driverFreightRateSnapshot === 0)
      );
      const driverRate = isZeroAtuaDriver ? 0 : (s.driverFreightRateSnapshot ?? cargo?.driverFreightValuePerTon ?? 0);
      const driverFreightBase = (s.driverFreightValue && Number(s.driverFreightValue) > 0)
        ? Number(s.driverFreightValue)
        : (driverRate > 0 ? driverRate * ton : 0);
      const driverFreightTotal = Number((driverFreightBase + offSystemDriverPaid).toFixed(2));

      if (driverFreightTotal <= 0) continue;
      countedDriverShipmentIds.add(s.id);

      const docs: any = s.documents || {};
      const hasDoc = (val: any) => Array.isArray(val) ? val.length > 0 : Boolean(val && String(val).trim() !== '');
      const hasAdvanceProof = Boolean(
        hasDoc(docs['Comprovante de Adiantamento']) ||
        hasDoc(docs.comprovante_adiantamento) ||
        hasDoc(docs['Comprovante Adiantamento'])
      );
      const hasBalanceProof = Boolean(
        Boolean((s as any).balancePaymentReceiptUrl) ||
        hasDoc(docs['Comprovante de Pagamento de Saldo']) ||
        hasDoc(docs['Comprovante de Saldo']) ||
        hasDoc(docs.comprovante_saldo) ||
        hasDoc(docs.comprovante_pagamento_saldo)
      );

      let remainingDriverPayable = driverFreightTotal;
      // Regra consistente com Contas a Pagar: embarque Finalizado está integralmente liquidado (0 a pagar)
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
        const advPct = (s.advancePercentage !== undefined && s.advancePercentage !== null) ? Number(s.advancePercentage) : 70;
        const paidAdvance = (s.advanceValue && Number(s.advanceValue) > 0)
          ? Number(s.advanceValue)
          : (pixInfo.advancePix > 0 ? pixInfo.advancePix : Number((driverFreightTotal * (advPct / 100)).toFixed(2)));
        remainingDriverPayable = Math.max(0, Number((driverFreightTotal - Math.min(driverFreightTotal, paidAdvance)).toFixed(2)));
      } else if (hasBalanceProof) {
        const pixInfo = getShipmentPixAdvanceAndBalance(s, cargo);
        const advPct = (s.advancePercentage !== undefined && s.advancePercentage !== null) ? Number(s.advancePercentage) : 70;
        const paidBalance = pixInfo.balancePix > 0
          ? pixInfo.balancePix
          : Number((driverFreightTotal * ((100 - advPct) / 100)).toFixed(2));
        remainingDriverPayable = Math.max(0, Number((driverFreightTotal - Math.min(driverFreightTotal, paidBalance)).toFixed(2)));
      }

      const paidPortion = Math.max(0, Number((driverFreightTotal - remainingDriverPayable).toFixed(2)));
      if (remainingDriverPayable > 0) {
        driverFreightPayable += remainingDriverPayable;
        payableItems.push({
          id: `pay_drv_${s.id}`,
          group: 'payable',
          category: 'Fretes de Motoristas (em aberto)',
          document: `CT-e ${cteVal}`,
          party: s.driverName || 'Motorista',
          description: `Embarque ${s.id} (${s.status}) • Placa ${s.horsePlate || '-'}`,
          date: sDate,
          status: s.status,
          amount: remainingDriverPayable,
        });
      }
      if (paidPortion > 0) {
        driverFreightPaid += paidPortion;
        paidItems.push({
          id: `paid_drv_${s.id}`,
          group: 'paid',
          category: 'Fretes de Motoristas (pagos)',
          document: `CT-e ${cteVal}`,
          party: s.driverName || 'Motorista',
          description: `Embarque ${s.id} • Placa ${s.horsePlate || '-'}`,
          date: sDate,
          status: 'Pago',
          amount: paidPortion,
        });
      }
    }

    // 1C. Recebíveis Manuais
    let manualReceivables = 0;
    let manualReceived = 0;
    for (const t of transactions) {
      if (t.type !== 'receivable' || t.id.startsWith('tx_rec_ship_') || t.status === FinancialTransactionStatus.Cancelado) continue;
      const amt = Number(t.amount) || 0;
      if (amt <= 0) continue;
      const isPaidTx = t.status === FinancialTransactionStatus.Pago || t.status === FinancialTransactionStatus.Recebido;
      const dt = isPaidTx ? (t.paymentDate || t.dueDate || t.createdAt) : (t.dueDate || t.paymentDate || t.createdAt);
      const dtYmd = dt ? (parseDateToYmd(dt) || String(dt).slice(0, 10)) : '';

      if (isPaidTx) {
        if (!isInSummaryRange(dt)) continue;
        manualReceived += amt;
        receivedItems.push({
          id: `man_rec_paid_${t.id}`,
          group: 'received',
          category: 'Recebível Manual',
          document: t.documentNumber || 'Avulso',
          party: t.supplierOrClientName || 'Cliente',
          description: t.description || t.category || 'Recebimento',
          date: String(dt || '').slice(0, 10),
          status: 'Recebido',
          amount: amt,
        });
      } else {
        const countsInUpcoming = !dtYmd || dtYmd >= todayYmd;
        const countsInOverdue = Boolean(dtYmd && dtYmd < todayYmd && (!summaryDateRange.endDate || dtYmd <= summaryDateRange.endDate));
        if (countsInUpcoming) {
          upcomingReceivablesTotal += amt;
          upcomingReceivablesCount += 1;
        }
        if (countsInOverdue) {
          overdueReceivablesTotal += amt;
          overdueReceivablesCount += 1;
          if (summaryDateRange.startDate && dtYmd < summaryDateRange.startDate) {
            overduePriorYearsTotal += amt;
            overduePriorYearsCount += 1;
            overduePriorYearsTitles.push({
              id: `man_${t.id}`,
              invoiceNumber: t.documentNumber || 'Avulso',
              clientName: t.supplierOrClientName || 'Cliente',
              dueDate: dtYmd,
              amount: Number(amt.toFixed(2)),
              ctes: [],
            });
          }
        }
        if (countsInUpcoming || countsInOverdue) {
          manualReceivables += amt;
          receivableItems.push({
            id: `man_rec_open_${t.id}`,
            group: 'receivable',
            category: 'Recebíveis Manuais / Avulsos',
            document: t.documentNumber || 'Avulso',
            party: t.supplierOrClientName || 'Cliente',
            description: t.description || t.category || 'Recebível',
            date: String(dt || '').slice(0, 10),
            status: countsInOverdue ? 'Vencido' : 'A Receber',
            amount: amt,
          });
        }
      }
    }

    const pendingReceivables = billedCompanyFreightReceivable + manualReceivables;
    const totalReceived = receivedCompanyFreight + manualReceived;

    // 2B. Lançamentos Manuais / Guias de Tributos a Pagar
    let manualAndTaxPayables = 0;
    let manualAndTaxPaid = 0;
    for (const t of transactions) {
      if (
        t.type !== 'payable' ||
        isLegacyMockFinancialTx(t) ||
        t.status === FinancialTransactionStatus.Cancelado ||
        t.status === FinancialTransactionStatus.Parcelado
      ) continue;
      if (t.shipmentId && countedDriverShipmentIds.has(t.shipmentId)) continue;
      const amt = Number(t.amount) || 0;
      if (amt <= 0) continue;
      const isPaidTx = t.status === FinancialTransactionStatus.Pago || Boolean(t.receiptFileUrl);
      const dt = isPaidTx ? (t.paymentDate || t.dueDate || t.createdAt) : (t.dueDate || t.paymentDate || t.createdAt);
      if (!isInSummaryRange(dt)) continue;

      const isTax = Boolean(
        t.taxType ||
          /imposto|tributo|darf|gnre|dare|icms|pis|cofins|irpj|csll|fgts|inss|dctfweb|guia/i.test(
            `${t.category || ''} ${t.description || ''}`
          )
      );
      const catLabel = isTax ? 'Guias de Impostos / Tributos' : (t.category || 'Contas a Pagar Avulsas');

      if (isPaidTx) {
        manualAndTaxPaid += amt;
        paidItems.push({
          id: `paid_tx_${t.id}`,
          group: 'paid',
          category: catLabel,
          document: t.documentNumber || 'Lançamento',
          party: t.supplierOrClientName || 'Fornecedor',
          description: t.description || catLabel,
          date: String(dt || '').slice(0, 10),
          status: 'Pago',
          amount: amt,
        });
      } else {
        manualAndTaxPayables += amt;
        payableItems.push({
          id: `pay_tx_${t.id}`,
          group: 'payable',
          category: catLabel,
          document: t.documentNumber || 'Lançamento',
          party: t.supplierOrClientName || 'Fornecedor',
          description: t.description || catLabel,
          date: String(dt || '').slice(0, 10),
          status: dt && String(dt).slice(0, 10) < todayYmd ? 'Vencido' : 'Pendente',
          amount: amt,
        });
      }
    }

    // 2C. Notas Fiscais (Invoices)
    let pendingInvoicesPayable = 0;
    let paidInvoices = 0;
    for (const inv of invoices) {
      if (!inv || inv.status === 'Cancelado' || inv.status === 'Somente Volume') continue;
      const amt = (inv.payableAmount !== undefined && Number(inv.payableAmount) > 0)
        ? Number(inv.payableAmount)
        : (Number(inv.totalAmount) || 0);
      if (amt <= 0) continue;
      const isPaidInv = inv.status === 'Pago' || Boolean((inv as any).receiptFileUrl);
      const dt = isPaidInv
        ? ((inv as any).paymentDate || inv.dueDate || inv.issueDate || inv.createdAt)
        : (inv.dueDate || inv.issueDate || inv.createdAt);
      if (!isInSummaryRange(dt)) continue;

      if (isPaidInv) {
        paidInvoices += amt;
        paidItems.push({
          id: `paid_inv_${inv.id}`,
          group: 'paid',
          category: 'Notas Fiscais / Despesas',
          document: inv.invoiceNumber ? `NF ${inv.invoiceNumber}` : 'NF',
          party: inv.supplierName || 'Fornecedor',
          description: `${inv.costCenterName || ''} ${inv.costTypeName ? `• ${inv.costTypeName}` : ''}`.trim() || inv.description || 'Nota Fiscal',
          date: String(dt || '').slice(0, 10),
          status: 'Pago',
          amount: amt,
        });
      } else {
        pendingInvoicesPayable += amt;
        payableItems.push({
          id: `pay_inv_${inv.id}`,
          group: 'payable',
          category: 'Notas Fiscais a Pagar',
          document: inv.invoiceNumber ? `NF ${inv.invoiceNumber}` : 'NF',
          party: inv.supplierName || 'Fornecedor',
          description: `${inv.costCenterName || ''} ${inv.costTypeName ? `• ${inv.costTypeName}` : ''}`.trim() || inv.description || 'Nota Fiscal',
          date: String(dt || '').slice(0, 10),
          status: dt && String(dt).slice(0, 10) < todayYmd ? 'Vencido' : 'Pendente',
          amount: amt,
        });
      }
    }

    // 2D. Folha de Pagamento e Vales
    let payrollPayable = 0;
    let payrollPayableFuture = 0;
    let payrollPayableOverdue = 0;
    let payrollPayableOverdueCount = 0;
    let payrollPaid = 0;
    const addPayrollOpen = (val: number, dueDateYmd: string) => {
      payrollPayable += val;
      if (dueDateYmd && dueDateYmd < todayYmd) {
        payrollPayableOverdue += val;
        payrollPayableOverdueCount += 1;
      } else {
        payrollPayableFuture += val;
      }
    };
    try {
      const readJson = (key: string, fallback: any) => {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      };

      const userNameMap = new Map(users.map(u => [u.id, u.name]));
      const excludedUsers = new Set<string>(readJson('transcunha_payroll_excluded_users', []));
      const payrollDocs: Record<string, any> = readJson('transcunha_payroll_docs_v2', {});
      const startYm = summaryDateRange.startDate ? summaryDateRange.startDate.slice(0, 7) : null;
      const endYm = summaryDateRange.endDate ? summaryDateRange.endDate.slice(0, 7) : null;
      const refMonthKey = endYm || toLocalYmd(new Date()).slice(0, 7);

      const isMonthInRange = (mk?: string) => {
        if (!mk) return !startYm && !endYm;
        if (startYm && mk < startYm) return false;
        if (endYm && mk > endYm) return false;
        return true;
      };

      const isUserPayrollPaid = (userId: string, monthKey: string) => {
        const doc = payrollDocs[`${userId}_${monthKey}`];
        if (monthKey === '2026-09' && doc?.isPaid !== false) return true;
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
          if (isUserPayrollPaid(userId, refMonthKey)) {
            payrollPaid += val;
            paidItems.push({
              id: `paid_pay_${key}_${userId}`,
              group: 'paid',
              category: 'Folha de Pagamento',
              document: `Ref ${refMonthKey}`,
              party: uName,
              description: label,
              date: `${refMonthKey}-05`,
              status: 'Pago',
              amount: val,
            });
          } else {
            const pDate = `${refMonthKey}-05`;
            addPayrollOpen(val, pDate);
            payableItems.push({
              id: `pay_pay_${key}_${userId}`,
              group: 'payable',
              category: 'Folha de Pagamento / Comissões',
              document: `Ref ${refMonthKey}`,
              party: uName,
              description: label,
              date: pDate,
              status: pDate < todayYmd ? 'Vencido' : 'Pendente',
              amount: val,
            });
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
            if (isMonthInRange(mk) || isInSummaryRange(item.issueDate)) {
              const val = Number(item.amount ?? item.value) || 0;
              if (val > 0) {
                payrollPaid += val;
                paidItems.push({
                  id: `paid_vale_${item.id || mk}`,
                  group: 'paid',
                  category: 'Vales / Adiantamento Salarial',
                  document: `Vale ${mk}`,
                  party: uName,
                  description: item.description || 'Vale Salarial',
                  date: item.issueDate || `${mk}-05`,
                  status: 'Pago',
                  amount: val,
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
              if (inst.isSettled || (item.userId && isUserPayrollPaid(item.userId, mk))) {
                payrollPaid += val;
              } else {
                const instDate = `${mk}-05`;
                addPayrollOpen(val, instDate);
                payableItems.push({
                  id: `pay_vale_${item.id}_${inst.installmentNumber}`,
                  group: 'payable',
                  category: 'Folha de Pagamento / Vales',
                  document: `Parc ${inst.installmentNumber}/${inst.totalInstallments}`,
                  party: uName,
                  description: item.description || 'Vale Salarial',
                  date: instDate,
                  status: instDate < todayYmd ? 'Vencido' : 'Pendente',
                  amount: val,
                });
              }
            }
          } else {
            const mk = item.startMonthKey || (item.issueDate ? String(item.issueDate).slice(0, 7) : refMonthKey);
            if (!isMonthInRange(mk)) continue;
            const val = Number(item.amount ?? item.value) || 0;
            if (val <= 0) continue;
            if (item.userId && isUserPayrollPaid(item.userId, mk)) {
              payrollPaid += val;
            } else {
              const valeDate = (item.issueDate ? String(item.issueDate).slice(0, 10) : '') || `${mk}-05`;
              addPayrollOpen(val, valeDate);
              payableItems.push({
                id: `pay_vale_${item.id || mk}`,
                group: 'payable',
                category: 'Folha de Pagamento / Vales',
                document: `Vale ${mk}`,
                party: uName,
                description: item.description || 'Vale Salarial',
                date: valeDate,
                status: valeDate < todayYmd ? 'Vencido' : 'Pendente',
                amount: val,
              });
            }
          }
        }
      }
    } catch {}

    const pendingPayables = Number((driverFreightPayable + manualAndTaxPayables + pendingInvoicesPayable + payrollPayable).toFixed(2));
    const totalPaid = Number((driverFreightPaid + manualAndTaxPaid + paidInvoices + payrollPaid).toFixed(2));
    const roundedPendingReceivables = Number(pendingReceivables.toFixed(2));
    const roundedTotalReceived = Number(totalReceived.toFixed(2));
    const overdueReceivables = Number(overdueReceivablesTotal.toFixed(2));
    const upcomingReceivables = Number(upcomingReceivablesTotal.toFixed(2));
    const projectedCashBalance = Number((totalBankBalance + roundedPendingReceivables - pendingPayables).toFixed(2));
    const realizedCashFlow = Number((roundedTotalReceived - totalPaid).toFixed(2));

    const groupTotals = (list: ProjectedBalanceLineItem[]) => {
      const m = new Map<string, { category: string; count: number; total: number }>();
      for (const item of list) {
        const prev = m.get(item.category) || { category: item.category, count: 0, total: 0 };
        prev.count += 1;
        prev.total = Number((prev.total + (item.amount || 0)).toFixed(2));
        m.set(item.category, prev);
      }
      return Array.from(m.values());
    };

    const periodLabel =
      summaryDateRange.startDate && summaryDateRange.endDate
        ? `${summaryDateRange.startDate.split('-').reverse().join('/')} até ${summaryDateRange.endDate.split('-').reverse().join('/')}`
        : 'Todos os períodos';

    const breakdown: ProjectedBalanceBreakdown = {
      periodLabel,
      startDate: summaryDateRange.startDate,
      endDate: summaryDateRange.endDate,
      totalBankBalance,
      pendingReceivables: roundedPendingReceivables,
      totalReceived: roundedTotalReceived,
      pendingPayables,
      totalPaid,
      projectedCashBalance,
      realizedCashFlow,
      futureReceivablesOutsidePeriod: Number(futureReceivablesOutsidePeriod.toFixed(2)),
      receivablesByCategory: groupTotals(receivableItems),
      payablesByCategory: groupTotals(payableItems),
      bankItems,
      receivableItems,
      payableItems,
      receivedItems,
      paidItems,
      futureReceivableItems,
    };

    return {
      totalBankBalance,
      pendingReceivables: roundedPendingReceivables,
      pendingReceivablesCount: upcomingReceivablesCount + overdueReceivablesCount,
      upcomingReceivables,
      upcomingReceivablesCount,
      overdueReceivables,
      overdueReceivablesCount,
      overdueSummary: {
        amount: overdueReceivables,
        count: overdueReceivablesCount,
        priorYearsAmount: Number(overduePriorYearsTotal.toFixed(2)),
        priorYearsCount: overduePriorYearsCount,
        priorYearsTitles: overduePriorYearsTitles.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      },
      totalReceived: roundedTotalReceived,
      pendingPayables,
      totalPaid,
      payablesPayrollSummary: {
        pendingFuture: Number(payrollPayableFuture.toFixed(2)),
        overdue: Number(payrollPayableOverdue.toFixed(2)),
        overdueCount: payrollPayableOverdueCount,
        paid: Number(payrollPaid.toFixed(2)),
      },
      projectedCashBalance,
      breakdown,
    };
  }, [bankAccounts, treasuryConfig, receivablesState, transactions, shipments, cargos, clients, branches, users, invoices, summaryDateRange, isDemo]);

  // Calculations for 1st, 2nd, and 3rd Results + Control Shipments
  const firstLevelResult = useMemo(() => {
    return calculateFirstResult(effectiveShipments, effectiveCargos);
  }, [effectiveShipments, effectiveCargos]);

  const secondLevelResult = useMemo(() => {
    return calculateSecondResult(firstLevelResult, effectiveTransactions);
  }, [firstLevelResult, effectiveTransactions]);

  const thirdLevelResult = useMemo(() => {
    return calculateThirdResult(secondLevelResult, effectiveTransactions);
  }, [secondLevelResult, effectiveTransactions]);

  const shipmentControlItems = useMemo(() => {
    return buildShipmentControlSheet(effectiveShipments, effectiveCargos, effectiveClients);
  }, [effectiveShipments, effectiveCargos, effectiveClients]);

  // Tab definitions filtered by granular user/profile permissions
  // Conciliação Bancária OFX foi unificada dentro de Controladoria Bancária
  const allTabsConfig: { id: FinancialTab; label: string; icon: React.ElementType; badge?: string; group?: string }[] = [
    { id: 'payables', label: 'Contas a Pagar', icon: ArrowDownCircle },
    { id: 'receivables', label: 'Contas a Receber', icon: ArrowUpCircle },
    { id: 'result-1', label: '1º Resultado', icon: PieChart },
    { id: 'result-2', label: '2º Resultado', icon: Layers },
    { id: 'result-3', label: '3º Resultado', icon: TrendingUp },
    { id: 'control-shipments', label: 'Planilha Embarque', icon: FileSpreadsheet, group: 'Controladoria' },
    { id: 'control-fiscal', label: 'Controladoria Fiscal', icon: ShieldCheck, badge: 'Apólices & Docs', group: 'Controladoria' },
    { id: 'control-banking', label: 'Controladoria Bancária', icon: Landmark, badge: 'OFX', group: 'Controladoria' }
  ];

  const canAccessOfx = useMemo(() => {
    if (!_currentUser) return true;
    return (
      can('read', _currentUser, 'financial-ofx', profilePermissions) ||
      can('read', _currentUser, 'financial-control-banking', profilePermissions)
    );
  }, [_currentUser, profilePermissions]);

  const tabsConfig = useMemo(() => {
    if (!_currentUser) return allTabsConfig;
    return allTabsConfig.filter(tab => {
      const pageKey = `financial-${tab.id}` as Page;
      if (can('read', _currentUser, pageKey, profilePermissions)) return true;
      if (tab.id === 'control-banking' && can('read', _currentUser, 'financial-ofx', profilePermissions)) {
        return true;
      }
      if (tab.id === 'treasury') {
        return (
          can('read', _currentUser, 'financial-payables', profilePermissions) ||
          can('read', _currentUser, 'financial-result-1', profilePermissions)
        );
      }
      return false;
    });
  }, [_currentUser, profilePermissions]);

  useEffect(() => {
    if (activeTab === 'treasury') return;
    // Links legados ?tab=ofx continuam abrindo Controladoria Bancária direto na sub-aba OFX
    if (activeTab === 'ofx' && canAccessOfx) return;
    if (tabsConfig.length > 0 && !tabsConfig.some(t => t.id === activeTab)) {
      handleTabChange(tabsConfig[0].id);
    }
  }, [tabsConfig, activeTab, canAccessOfx]);

  // Janela totalmente independente para Gestão Financeira / Tesouraria (sem o banner e sem a barra de subjanelas do Financeiro)
  if (activeTab === 'treasury') {
    return (
      <div className="space-y-6">
        <FinancialManagementTab
          shipments={effectiveShipments}
          cargos={effectiveCargos}
          clients={effectiveClients}
          transactions={effectiveTransactions}
          users={effectiveUsers}
          branches={effectiveBranches}
          stays={effectiveStays}
          currentUser={_currentUser}
          sharedPeriodFilter={summaryPeriod}
          sharedCustomStartDate={summaryCustomStart}
          sharedCustomEndDate={summaryCustomEnd}
          onSharedPeriodFilterChange={setSummaryPeriod}
          onSharedCustomStartDateChange={setSummaryCustomStart}
          onSharedCustomEndDateChange={setSummaryCustomEnd}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner / Header with Gradient Glassmorphism */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 border border-blue-900/40 p-6 sm:p-8 shadow-2xl text-white">
        <div className="absolute -top-24 -right-24 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="p-3 bg-gradient-to-tr from-blue-600 to-sky-500 rounded-2xl shadow-lg shadow-blue-500/30">
                <DollarSign className="w-8 h-8 text-white" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-center gap-2">
                    Módulo Financeiro & Controladoria
                  </h1>
                  {!isDemo && (
                    <FinancialAuditLogButton
                      module="all"
                      users={effectiveUsers}
                      variant="header"
                    />
                  )}
                </div>
                <p className="text-sm text-slate-300 mt-0.5">
                  Gestão integrada de contas a pagar, receber, conciliação OFX, DREs em 3 níveis e auditoria de embarques.
                </p>
              </div>
            </div>
          </div>

          {/* Quick Realtime Interactive KPI Badges + Filtro de Período */}
          <div className="flex flex-col gap-2">
            <PeriodFilterBar
              variant="dark"
              includeAll
              value={summaryPeriod}
              onChange={setSummaryPeriod}
              customStartDate={summaryCustomStart}
              customEndDate={summaryCustomEnd}
              onCustomStartChange={setSummaryCustomStart}
              onCustomEndChange={setSummaryCustomEnd}
              startDate={summaryDateRange.startDate}
              endDate={summaryDateRange.endDate}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-1.5 bg-white/5 border border-white/10 rounded-2xl p-2 backdrop-blur-md">
            <button
              type="button"
              onClick={() => handleTabChange('control-banking')}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 transition-all duration-200 cursor-pointer group"
              title="Abrir Controladoria Bancária"
            >
              <CalcInfoTooltip
                title="Saldo Bancário"
                formula="Σ Saldos Atuais das Contas Bancárias Ativas"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : summaryKpis.breakdown.bankItems.length > 0
                    ? [
                        ...summaryKpis.breakdown.bankItems.slice(0, 6).map(b => ({
                          label: b.document || b.party,
                          value: `R$ ${b.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+' as const,
                          highlight: 'emerald' as const,
                        })),
                        {
                          label: 'Total em Contas',
                          value: `R$ ${summaryKpis.totalBankBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=' as const,
                          highlight: 'emerald' as const,
                        },
                      ]
                    : undefined
                }
                description="Soma dos saldos reais cadastrados na Tesouraria (contas bancárias) ou nas contas ativas da Controladoria Bancária. Não inclui limites de crédito."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-emerald-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                Saldo Bancário
              </span>
              <span className="text-sm sm:text-base font-black text-emerald-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.totalBankBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReceivablesNavRequest({ section: 'all', statusFilter: 'Aberto', nonce: Date.now() });
                handleTabChange('receivables');
              }}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title={`Total em aberto (Vencidos: ${summaryKpis.overdueReceivablesCount} + A Vencer: ${summaryKpis.upcomingReceivablesCount})`}
            >
              <CalcInfoTooltip
                title="A Receber (Total em Aberto)"
                formula="A Vencer (Pendentes) + Vencidos em Atraso"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        {
                          label: `A Vencer (${summaryKpis.upcomingReceivablesCount} tít.)`,
                          value: `R$ ${summaryKpis.upcomingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+',
                          highlight: 'indigo',
                        },
                        {
                          label: `Vencidos (${summaryKpis.overdueReceivablesCount} tít.)`,
                          value: `R$ ${summaryKpis.overdueReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+',
                          highlight: 'rose',
                        },
                        {
                          label: 'Total A Receber',
                          value: `R$ ${summaryKpis.pendingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: 'cyan',
                        },
                      ]
                }
                description="Soma dos títulos de Faturas Atua (1:N), CT-es não agrupados e recebíveis manuais ainda não baixados (sem duplicidade). Sincronizado com Contas a Receber."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-sky-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                A Receber
              </span>
              <span className="text-sm sm:text-base font-black text-sky-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.pendingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
              {!isDemo && (
                <span className="text-[10px] font-bold text-sky-300/80 block mt-0.5 whitespace-nowrap">
                  {summaryKpis.pendingReceivablesCount} título{summaryKpis.pendingReceivablesCount === 1 ? '' : 's'}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setReceivablesNavRequest({ section: 'a_vencer', statusFilter: 'all', nonce: Date.now() });
                handleTabChange('receivables');
              }}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 sm:border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Abrir janela A Vencer com os títulos a vencer em aberto (Relatório CreditoAVencer)"
            >
              <CalcInfoTooltip
                title="Títulos A Vencer"
                formula="Σ Títulos em Aberto com Vencimento ≥ Hoje"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        {
                          label: 'Qtd. de Títulos',
                          value: `${summaryKpis.upcomingReceivablesCount} título(s)`,
                          sign: 'info',
                          highlight: 'indigo',
                        },
                        {
                          label: 'Total A Vencer',
                          value: `R$ ${summaryKpis.upcomingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: 'indigo',
                        },
                      ]
                }
                description="Considera apenas recebíveis pendentes com data de vencimento igual ou posterior à data atual (espelho do relatório CreditoAVencer do Atua)."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-violet-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-violet-400 shrink-0" />
                A Vencer
              </span>
              <span className="text-sm sm:text-base font-black text-violet-300 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.upcomingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
              {!isDemo && (
                <span className="text-[10px] font-bold text-violet-300/80 block mt-0.5 whitespace-nowrap">
                  {summaryKpis.upcomingReceivablesCount} título{summaryKpis.upcomingReceivablesCount === 1 ? '' : 's'}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setReceivablesNavRequest({ section: 'all', statusFilter: 'Atrasado', nonce: Date.now() });
                handleTabChange('receivables');
              }}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 sm:border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Soma dos títulos vencidos em aberto em Contas a Receber"
            >
              <CalcInfoTooltip
                title="Títulos Vencidos (Inadimplência)"
                formula="Σ Títulos em Aberto com Vencimento < Hoje (incl. anos anteriores)"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        ...(summaryKpis.overdueSummary.priorYearsCount > 0
                          ? [
                              {
                                label: `Anos Anteriores (${summaryKpis.overdueSummary.priorYearsCount} tít.)`,
                                value: `R$ ${summaryKpis.overdueSummary.priorYearsAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                                sign: '+' as const,
                                highlight: 'amber' as const,
                              },
                              {
                                label: `Período Atual (${summaryKpis.overdueReceivablesCount - summaryKpis.overdueSummary.priorYearsCount} tít.)`,
                                value: `R$ ${(summaryKpis.overdueReceivables - summaryKpis.overdueSummary.priorYearsAmount).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                                sign: '+' as const,
                                highlight: 'rose' as const,
                              },
                            ]
                          : []),
                        {
                          label: `Total Vencido (${summaryKpis.overdueReceivablesCount} tít.)`,
                          value: `R$ ${summaryKpis.overdueReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: 'rose',
                        },
                      ]
                }
                description="Soma acumulada de todos os títulos vencidos ainda não recebidos até o fim do período filtrado, incluindo pendências de anos anteriores."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-red-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                Vencidos
              </span>
              <span className="text-sm sm:text-base font-black text-red-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.overdueReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
              {!isDemo && (
                <span className="text-[10px] font-bold text-red-300/80 block mt-0.5 whitespace-nowrap">
                  {summaryKpis.overdueReceivablesCount} título{summaryKpis.overdueReceivablesCount === 1 ? '' : 's'}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setReceivablesNavRequest({ section: 'all', statusFilter: 'Recebido', nonce: Date.now() });
                handleTabChange('receivables');
              }}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Ver Títulos Recebidos em Contas a Receber"
            >
              <CalcInfoTooltip
                title="Total Recebido no Período"
                formula="Σ Títulos Baixados (Recebidos) no Período Selecionado"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        {
                          label: 'Lançamentos Baixados',
                          value: `${summaryKpis.breakdown.receivedItems.length} registro(s)`,
                          sign: 'info',
                          highlight: 'emerald',
                        },
                        {
                          label: 'Total Recebido',
                          value: `R$ ${summaryKpis.totalReceived.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: 'emerald',
                        },
                      ]
                }
                description="Considera faturas Atua (1:N), CT-es individuais e lançamentos manuais com status Recebido cuja data de pagamento (ou vencimento) esteja dentro do filtro de período."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-teal-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-400 shrink-0" />
                Recebido
              </span>
              <span className="text-sm sm:text-base font-black text-teal-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.totalReceived.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('payables')}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 sm:border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Abrir Contas a Pagar"
            >
              <CalcInfoTooltip
                title="A Pagar (Total em Aberto)"
                formula="Fretes Motorista + Guias/Despesas + Notas Fiscais + Folha/Vales (Pendentes)"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        ...summaryKpis.breakdown.payablesByCategory.slice(0, 6).map(cat => ({
                          label: `${cat.category} (${cat.count})`,
                          value: `R$ ${cat.total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+' as const,
                          highlight: 'rose' as const,
                        })),
                        {
                          label: 'Total A Pagar',
                          value: `R$ ${summaryKpis.pendingPayables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=' as const,
                          highlight: 'rose' as const,
                        },
                      ]
                }
                description="Consolida todas as obrigações pendentes e atrasadas no período (desconsidera itens já pagos ou cancelados)."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-rose-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                A Pagar
              </span>
              <span className="text-sm sm:text-base font-black text-rose-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.pendingPayables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('payables')}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 sm:border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Ver Títulos Pagos em Contas a Pagar"
            >
              <CalcInfoTooltip
                title="Total Pago (Saídas Efetivadas)"
                formula="Fretes Pagos + Despesas/Tributos Pagos + Notas Pagas + Folha/Vales Pagos"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        {
                          label: 'Lançamentos Liquidados',
                          value: `${summaryKpis.breakdown.paidItems.length} registro(s)`,
                          sign: 'info',
                          highlight: 'amber',
                        },
                        {
                          label: 'Total Pago no Período',
                          value: `R$ ${summaryKpis.totalPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: 'amber',
                        },
                      ]
                }
                description="Soma todas as contas a pagar efetivamente quitadas dentro do intervalo de datas selecionado."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-orange-300 flex items-center gap-1.5 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="w-1.5 h-1.5 rounded-full bg-orange-400 shrink-0" />
                Pago
              </span>
              <span className="text-sm sm:text-base font-black text-orange-400 block mt-0.5 whitespace-nowrap">
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.totalPaid.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isDemo) setIsProjectedReportOpen(true);
              }}
              className="relative text-left px-2.5 py-2 rounded-xl hover:bg-white/10 border-l border-white/10 transition-all duration-200 cursor-pointer group"
              title="Abrir Relatório Analítico do Saldo Projetado (composição detalhada + PDF/Excel)"
            >
              <CalcInfoTooltip
                title="Saldo Projetado"
                formula="Saldo Bancário + A Receber (Em Aberto) − A Pagar (Em Aberto)"
                placement="top-right"
                tone="dark"
                items={
                  isDemo
                    ? undefined
                    : [
                        {
                          label: 'Saldo Bancário',
                          value: `R$ ${summaryKpis.totalBankBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+',
                          highlight: 'emerald',
                        },
                        {
                          label: 'A Receber (A Vencer + Vencidos)',
                          value: `R$ ${summaryKpis.pendingReceivables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '+',
                          highlight: 'cyan',
                        },
                        {
                          label: 'A Pagar (Pendente)',
                          value: `R$ ${summaryKpis.pendingPayables.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '-',
                          highlight: 'rose',
                        },
                        {
                          label: 'Saldo Projetado',
                          value: `R$ ${summaryKpis.projectedCashBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                          sign: '=',
                          highlight: summaryKpis.projectedCashBalance < 0 ? 'rose' : 'amber',
                        },
                      ]
                }
                description="Estimativa líquida do caixa após a quitação de todos os recebíveis e contas a pagar em aberto no período. Clique no card para abrir o Relatório Analítico completo."
              />
              <span className="text-[10.5px] font-semibold text-slate-400 group-hover:text-amber-300 flex items-center gap-1 uppercase tracking-wider transition-colors whitespace-nowrap pr-5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                  Saldo Projetado
                </span>
                <FileText className="w-3 h-3 text-amber-300/80 group-hover:text-amber-200 shrink-0" />
              </span>
              <span className={`text-sm sm:text-base font-black block mt-0.5 whitespace-nowrap ${summaryKpis.projectedCashBalance < 0 ? 'text-rose-400' : 'text-amber-400'}`}>
                {isDemo ? 'R$ ••••••' : `R$ ${summaryKpis.projectedCashBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              </span>
              {!isDemo && (
                <span className="text-[10px] font-bold text-amber-300/80 group-hover:text-amber-200 flex items-center gap-1 mt-0.5 whitespace-nowrap">
                  Ver Relatório Analítico →
                </span>
              )}
            </button>
            </div>
          </div>
        </div>

        {/* Tab Selector Navigation Bar */}
        <div className="mt-8 pt-5 border-t border-slate-700/60 flex items-center justify-start overflow-x-auto gap-2 scrollbar-none pb-1">
          {tabsConfig.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id || (tab.id === 'control-banking' && activeTab === 'ofx');
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/40 scale-[1.02]'
                    : 'bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/5'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-400/20 text-sky-300 border border-sky-400/30">
                    {tab.badge}
                  </span>
                )}
                {tab.group && (
                  <span className="hidden xl:inline text-[10px] uppercase font-bold text-slate-400 bg-slate-800/80 px-1.5 py-0.5 rounded">
                    {tab.group}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Aviso de Área Restrita para Perfil Demonstração */}
      {isDemo && (
        <div className="rounded-2xl border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/40 p-4 flex items-start gap-3 shadow-sm">
          <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              Campo Restrito — Dados Particulares da Empresa
            </h2>
            <p className="text-xs sm:text-sm text-amber-800 dark:text-amber-300/90 leading-relaxed">
              O módulo <strong>Financeiro</strong> contém informações e históricos particulares da empresa. No perfil <strong>Demonstração</strong>, você pode navegar e visualizar todas as funções, abas e ferramentas disponíveis, porém o histórico de lançamentos, saldos e registros financeiros reais permanece oculto.
            </p>
          </div>
        </div>
      )}

      {/* Tab Content Display */}
      <div className="transition-all duration-200">
        {(activeTab === 'payables' || activeTab === 'invoices') && (
          <AccountsPayableTab
            transactions={effectiveTransactions}
            onAddTransaction={handleAddTransaction}
            onUpdateStatus={handleUpdateStatus}
            onUpdateTransaction={handleUpdateTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            clients={effectiveClients}
            users={effectiveUsers}
            branches={effectiveBranches}
            currentUser={_currentUser}
            initialSection={urlTab === 'invoices' ? 'invoices' : 'all'}
            sharedPayablesPayroll={summaryKpis.payablesPayrollSummary}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'receivables' && (
          <AccountsReceivableTab
            transactions={effectiveTransactions}
            onAddTransaction={handleAddTransaction}
            onUpdateStatus={handleUpdateStatus}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            clients={effectiveClients}
            users={effectiveUsers}
            branches={effectiveBranches}
            currentUser={_currentUser}
            requestedSection={receivablesNavRequest}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'result-1' && (
          <FirstResultTab
            data={firstLevelResult}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            clients={effectiveClients}
            users={effectiveUsers}
            branches={effectiveBranches}
            stays={effectiveStays}
            currentUser={_currentUser}
            onUpdateShipmentData={onUpdateShipmentData}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'result-2' && (
          <SecondResultTab
            data={secondLevelResult}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            transactions={effectiveTransactions}
            users={effectiveUsers}
            branches={effectiveBranches}
            stays={effectiveStays}
            currentUser={_currentUser}
            onUpdateShipmentData={onUpdateShipmentData}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'result-3' && (
          <ThirdResultTab
            data={thirdLevelResult}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            transactions={effectiveTransactions}
            users={effectiveUsers}
            currentUser={_currentUser}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'control-shipments' && (
          <ControlShipmentsTab
            items={shipmentControlItems}
            shipments={effectiveShipments}
            cargos={effectiveCargos}
            clients={effectiveClients}
            users={effectiveUsers}
            currentUser={_currentUser}
            products={effectiveProducts}
            vehicles={effectiveVehicles}
            owners={effectiveOwners}
            branches={effectiveBranches}
            stays={effectiveStays}
            onUpdateShipmentData={onUpdateShipmentData}
            onNavigateToFiscal={() => handleTabChange('control-fiscal')}
            onNavigateToReceivables={() => handleTabChange('receivables')}
            sharedReceivablesState={receivablesState}
            sharedOverdueSummary={summaryKpis.overdueSummary}
            sharedPeriodFilter={summaryPeriod}
            sharedCustomStartDate={summaryCustomStart}
            sharedCustomEndDate={summaryCustomEnd}
            onSharedPeriodFilterChange={setSummaryPeriod}
            onSharedCustomStartDateChange={setSummaryCustomStart}
            onSharedCustomEndDateChange={setSummaryCustomEnd}
          />
        )}

        {activeTab === 'control-fiscal' && (
          <ControlFiscalTab
            branches={effectiveBranches}
            clients={effectiveClients}
            users={effectiveUsers}
            currentUser={_currentUser}
          />
        )}

        {(activeTab === 'control-banking' || activeTab === 'ofx') && (
          <ControlBankingTab
            accounts={effectiveBankAccounts}
            onAddAccount={handleAddBankAccount}
            onUpdateAccountBalance={handleUpdateAccountBalance}
            initialSubTab={activeTab === 'ofx' ? 'ofx' : 'accounts'}
            canAccessOfx={canAccessOfx}
            transactions={effectiveTransactions}
            users={effectiveUsers}
            currentUser={_currentUser}
            onUpdateTransaction={handleUpdateTransaction}
            onAddTransaction={handleAddTransaction}
            onReconcileTransaction={(ofxId) => {
              console.log('Reconciled OFX trn:', ofxId);
            }}
          />
        )}
      </div>

      {/* Modal do Relatório Analítico do Saldo Projetado */}
      {!isDemo && (
        <ProjectedBalanceReportModal
          isOpen={isProjectedReportOpen}
          onClose={() => setIsProjectedReportOpen(false)}
          breakdown={summaryKpis.breakdown}
          onNavigateTab={(tab) => handleTabChange(tab)}
        />
      )}
    </div>
  );
};

export default FinancialPage;
