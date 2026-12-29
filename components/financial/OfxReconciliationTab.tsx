import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type { 
  FinancialTransaction, 
  FinancialInvoice, 
  BankAccount, 
  User, 
  OfxTransaction, 
  OfxImportLog 
} from '../../types';
import { FinancialTransactionStatus } from '../../types';
import { parseOfxFileContent } from '../../utils/ofxParser';
import {
  buildReconciliationResults,
  rankSystemCandidatesForOfx,
  rankOfxCandidatesForSystem,
  type NormalizedSystemItem,
  type ReconciliationSuggestion
} from '../../utils/ofxMatching';
import { financialInvoiceService } from '../../services/financialInvoiceService';
import { canUnreconcileTransaction, isDemoUser } from '../../auth';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { 
  UploadCloud, 
  CheckCircle2, 
  AlertCircle, 
  FileText, 
  ArrowUpRight, 
  ArrowDownLeft, 
  RefreshCw, 
  Link2,
  Lock,
  Unlock,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Plus,
  Check,
  X,
  Search,
  Filter,
  DollarSign,
  Building2,
  ArrowRight,
  ArrowLeftRight,
  AlertTriangle,
  RotateCcw,
  ExternalLink,
  Layers,
  ChevronRight,
  Info,
  Unlink,
  CheckCheck
} from 'lucide-react';

interface OfxReconciliationTabProps {
  transactions: FinancialTransaction[];
  invoices?: FinancialInvoice[];
  bankAccounts?: BankAccount[];
  currentUser?: User | null;
  onUpdateTransaction?: (id: string, updates: Partial<FinancialTransaction>) => void;
  onAddTransaction?: (transaction: Omit<FinancialTransaction, 'id' | 'createdAt'>) => void;
  onReconcileTransaction?: (ofxTrnId: string) => void;
  onRefreshInvoices?: () => void;
}

type ReconciliationViewMode = 'matches' | 'split' | 'bank_only' | 'system_only' | 'reconciled';

const STORAGE_OFX_KEY = 'transcunha_ofx_current_import';

function formatBrl(val: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

function formatDateBrSafe(dateStr?: string): string {
  if (!dateStr) return '-';
  const clean = dateStr.split('T')[0];
  const d = new Date(clean + 'T00:00:00');
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('pt-BR');
}

export const OfxReconciliationTab: React.FC<OfxReconciliationTabProps> = ({
  transactions = [],
  invoices: initialInvoices,
  bankAccounts = [],
  currentUser,
  onUpdateTransaction,
  onAddTransaction,
  onReconcileTransaction,
  onRefreshInvoices
}) => {
  // Estado do Extrato Importado (com persistência local)
  const [importLog, setImportLog] = useState<OfxImportLog | null>(() => {
    if (isDemoUser(currentUser)) return null;
    try {
      const saved = localStorage.getItem(STORAGE_OFX_KEY);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Erro ao carregar extrato salvo:', e);
    }
    return null;
  });

  // Estado de Invoices
  const [invoices, setInvoices] = useState<FinancialInvoice[]>(initialInvoices || []);
  const [isDragging, setIsDragging] = useState(false);
  const [viewMode, setViewMode] = useState<ReconciliationViewMode>('matches');
  const [searchTerm, setSearchTerm] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Estados dos Modais
  const [quickExpenseModalOpen, setQuickExpenseModalOpen] = useState(false);
  const [quickExpenseItem, setQuickExpenseItem] = useState<OfxTransaction | null>(null);
  const [quickExpenseCategory, setQuickExpenseCategory] = useState('Tarifas e Despesas Bancárias');
  const [quickExpenseCostCenter, setQuickExpenseCostCenter] = useState('Administrativo');
  const [quickExpenseNotes, setQuickExpenseNotes] = useState('');

  // Modal de Desconciliação
  const [unreconcileModalOpen, setUnreconcileModalOpen] = useState(false);
  const [unreconcileTarget, setUnreconcileTarget] = useState<{
    ofxTrn?: OfxTransaction;
    systemItem?: NormalizedSystemItem;
  } | null>(null);
  const [unreconcileReason, setUnreconcileReason] = useState('');
  const [permissionDeniedModalOpen, setPermissionDeniedModalOpen] = useState(false);

  // Estados de Associação Manual (Seleção Cruzada Esquerda <-> Direita)
  const [manualOverrides, setManualOverrides] = useState<Record<string, string>>({});
  const [activePairOfxId, setActivePairOfxId] = useState<string | null>(null);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateOnlySameValue, setCandidateOnlySameValue] = useState(false);

  // Estados de Seleção Cruzada no Espelho Lado a Lado (Split View)
  const [splitSelectedOfxId, setSplitSelectedOfxId] = useState<string | null>(null);
  const [splitSelectedSysId, setSplitSelectedSysId] = useState<string | null>(null);
  const [splitBankSearch, setSplitBankSearch] = useState('');
  const [splitSysSearch, setSplitSysSearch] = useState('');

  // Modal de Confirmação Segura para Conciliar Automaticamente
  const [autoReconcileModalOpen, setAutoReconcileModalOpen] = useState(false);
  const [isAutoReconciling, setIsAutoReconciling] = useState(false);

  // Carrega / Sincroniza Invoices
  const reloadInvoices = useCallback(async () => {
    try {
      const invs = await financialInvoiceService.getInvoices();
      setInvoices(invs);
    } catch (e) {
      console.error('Erro ao carregar invoices:', e);
    }
  }, []);

  useEffect(() => {
    if (!initialInvoices || initialInvoices.length === 0) {
      reloadInvoices();
    } else {
      setInvoices(initialInvoices);
    }
    const unsub = financialInvoiceService.subscribeInvoicesChange(() => {
      reloadInvoices();
      if (onRefreshInvoices) onRefreshInvoices();
    });
    return unsub;
  }, [reloadInvoices, initialInvoices, onRefreshInvoices]);

  // Salva no localStorage sempre que o importLog mudar
  useEffect(() => {
    if (importLog) {
      try {
        localStorage.setItem(STORAGE_OFX_KEY, JSON.stringify(importLog));
      } catch (e) {
        console.warn('Erro ao salvar importLog no localStorage:', e);
      }
    }
  }, [importLog]);

  // Upload e Processamento de OFX
  const handleFileUpload = (file: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (!content) return;

      try {
        const parsed = parseOfxFileContent(content);
        const log: OfxImportLog = {
          id: `ofx_log_${Date.now()}`,
          filename: file.name,
          importDate: new Date().toISOString(),
          bankAccountId: parsed.bankId || 'Sicredi',
          accountNumber: parsed.accountNumber || 'Empresarial',
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          totalTransactions: parsed.transactions.length,
          reconciledCount: 0,
          transactions: parsed.transactions,
        };
        setImportLog(log);
        setManualOverrides({});
        setActivePairOfxId(null);
        setSplitSelectedOfxId(null);
        setSplitSelectedSysId(null);
        setViewMode('matches');
        recordFinancialAuditLog({
          module: 'control-banking',
          action: 'import',
          user: currentUser,
          entityLabel: file.name,
          fieldName: 'Extrato OFX',
          newValue: `${parsed.transactions.length} lançamentos`,
          description: `Importou extrato OFX "${file.name}" (${log.bankAccountId} • ${parsed.transactions.length} transações no período ${log.startDate || '-'} a ${log.endDate || '-'}).`,
        });
      } catch (err) {
        console.error('Erro ao ler arquivo OFX:', err);
        alert('Não foi possível processar o arquivo OFX selecionado. Verifique a formatação do extrato bancário.');
      }
    };
    reader.readAsText(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileUpload(file);
  };

  const handleResetImport = () => {
    if (confirm('Deseja realmente carregar outro arquivo de extrato bancário?')) {
      setImportLog(null);
      setManualOverrides({});
      setActivePairOfxId(null);
      setSplitSelectedOfxId(null);
      setSplitSelectedSysId(null);
      try {
        localStorage.removeItem(STORAGE_OFX_KEY);
      } catch {}
    }
  };

  // Normalização de Itens do ERP para Comparativo
  const normalizedSystemItems = useMemo(() => {
    const list: NormalizedSystemItem[] = [];

    // 1. Transações Financeiras (Contas Avulsas, Fretes, Recebíveis)
    transactions.forEach(t => {
      list.push({
        id: t.id,
        kind: 'transaction',
        docNumber: t.documentNumber || t.id,
        entityName: t.supplierOrClientName || 'Lançamento do Sistema',
        description: t.description,
        amount: t.type === 'payable' ? -Math.abs(t.paidAmount || t.amount) : Math.abs(t.paidAmount || t.amount),
        effectiveDate: t.paymentDate || t.dueDate,
        dueDate: t.dueDate,
        status: t.status,
        category: t.category,
        isReconciled: Boolean(t.isReconciled),
        ofxTransactionId: t.ofxTransactionId,
        rawItem: t
      });
    });

    // 2. Notas Fiscais e Faturas
    invoices.forEach(inv => {
      const payableVal = inv.paidAmount || inv.payableAmount || inv.totalAmount;
      list.push({
        id: inv.id,
        kind: 'invoice',
        docNumber: inv.documentType === 'Fatura' ? `FAT ${inv.invoiceNumber}` : `NF ${inv.invoiceNumber}`,
        entityName: inv.supplierName,
        description: inv.description || `NF-e ${inv.invoiceNumber} - ${inv.supplierName}`,
        amount: -Math.abs(payableVal),
        effectiveDate: inv.paymentDate || inv.dueDate,
        dueDate: inv.dueDate,
        status: inv.status,
        category: `${inv.costCenterName} • ${inv.costTypeName}`,
        isReconciled: Boolean(inv.isReconciled),
        ofxTransactionId: inv.ofxTransactionId,
        rawItem: inv
      });
    });

    return list;
  }, [transactions, invoices]);

  // Motor de Pareamento Inteligente (Valor + Data + Compatibilidade de Favorecido + Vínculos Manuais)
  const autoMatchResults = useMemo(() => {
    if (!importLog) {
      return {
        matches: [] as ReconciliationSuggestion[],
        bankOnly: [] as OfxTransaction[],
        systemOnly: [] as NormalizedSystemItem[],
        reconciled: [] as Array<{ ofxTrn: OfxTransaction; systemItem?: NormalizedSystemItem }>,
        autoEligibleMatches: [] as ReconciliationSuggestion[],
        autoBlockedMatches: [] as ReconciliationSuggestion[]
      };
    }

    return buildReconciliationResults(
      importLog.transactions,
      normalizedSystemItems,
      manualOverrides
    );
  }, [importLog, normalizedSystemItems, manualOverrides]);

  // Todos os lançamentos pendentes do sistema (não conciliados) disponíveis para associação manual
  const unreconciledSystemItems = useMemo(
    () => normalizedSystemItems.filter(s => !s.isReconciled),
    [normalizedSystemItems]
  );

  // Mapa reverso: qual sugestão atual está usando cada item do ERP (para mostrar badge e liberar ao trocar)
  const systemItemUsageMap = useMemo(() => {
    const map = new Map<string, ReconciliationSuggestion>();
    autoMatchResults.matches.forEach(m => {
      map.set(m.systemItem.id, m);
    });
    return map;
  }, [autoMatchResults.matches]);

  // Item OFX atualmente selecionado para troca manual de vínculo
  const activePairOfxTrn = useMemo(() => {
    if (!activePairOfxId || !importLog) return null;
    return importLog.transactions.find(t => t.id === activePairOfxId && !t.reconciled) || null;
  }, [activePairOfxId, importLog]);

  // Candidatos do sistema ranqueados e filtrados para o item OFX selecionado
  const rankedCandidatesForActiveOfx = useMemo(() => {
    if (!activePairOfxTrn) return [];
    const ranked = rankSystemCandidatesForOfx(activePairOfxTrn, unreconciledSystemItems);
    const term = candidateSearch.trim().toLowerCase();

    return ranked.filter(c => {
      if (candidateOnlySameValue && !c.sameAmount) return false;
      if (!term) return true;
      const haystack = [
        c.item.entityName,
        c.item.description,
        c.item.docNumber,
        c.item.category,
        formatBrl(c.item.amount),
        Math.abs(c.item.amount).toFixed(2),
        formatDateBrSafe(c.item.effectiveDate)
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [activePairOfxTrn, unreconciledSystemItems, candidateSearch, candidateOnlySameValue]);

  // Definir ou trocar vínculo manual (libera automaticamente qualquer par anterior)
  const handleSelectManualPair = useCallback((ofxId: string, systemItemId: string) => {
    setManualOverrides(prev => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        // Se outro item OFX estava manualmente vinculado a este mesmo lançamento do ERP, libera-o
        if (v !== systemItemId && k !== ofxId) {
          next[k] = v;
        }
      }
      next[ofxId] = systemItemId;
      return next;
    });
    setActivePairOfxId(null);
    setCandidateSearch('');
    setCandidateOnlySameValue(false);
  }, []);

  // Remover vínculo manual (volta para sugestão automática ou livre)
  const handleClearManualPair = useCallback((ofxId: string) => {
    setManualOverrides(prev => {
      const next = { ...prev };
      delete next[ofxId];
      return next;
    });
  }, []);

  const handleTogglePairPicker = useCallback((ofxId: string) => {
    setActivePairOfxId(prev => (prev === ofxId ? null : ofxId));
    setCandidateSearch('');
    setCandidateOnlySameValue(false);
  }, []);

  // Efetuar Conciliação de 1 Par
  const handleReconcilePair = async (ofxTrn: OfxTransaction, systemItem: NormalizedSystemItem) => {
    if (!importLog) return;
    const nowIso = new Date().toISOString();
    const userName = currentUser?.name || 'Administrador';
    const userId = currentUser?.id || 'USR-001';

    try {
      if (systemItem.kind === 'invoice') {
        await financialInvoiceService.reconcileInvoice(systemItem.id, {
          ofxTransactionId: ofxTrn.id,
          checkNum: ofxTrn.checkNum,
          userId,
          userName
        });
      } else {
        if (onUpdateTransaction) {
          onUpdateTransaction(systemItem.id, {
            isReconciled: true,
            reconciledAt: nowIso,
            ofxTransactionId: ofxTrn.id,
            ofxCheckNum: ofxTrn.checkNum,
            reconciledByUserId: userId,
            reconciledByUserName: userName,
            status: FinancialTransactionStatus.Pago,
            paymentDate: systemItem.rawItem?.paymentDate || ofxTrn.date
          });
        }
      }

      // Atualiza o estado do extrato
      setImportLog(prev => {
        if (!prev) return null;
        const updated = prev.transactions.map(t => {
          if (t.id === ofxTrn.id) {
            return {
              ...t,
              reconciled: true,
              matchedTransactionId: systemItem.id,
              matchedKind: systemItem.kind,
              reconciledAt: nowIso,
              reconciledByUserName: userName
            };
          }
          return t;
        });
        const reconciledCount = updated.filter(t => t.reconciled).length;
        return { ...prev, transactions: updated, reconciledCount };
      });

      // Limpa override manual deste par (e libera qualquer outro que apontasse para o mesmo item)
      setManualOverrides(prev => {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (k !== ofxTrn.id && v !== systemItem.id) {
            next[k] = v;
          }
        }
        return next;
      });
      if (activePairOfxId === ofxTrn.id) setActivePairOfxId(null);
      if (splitSelectedOfxId === ofxTrn.id) setSplitSelectedOfxId(null);
      if (splitSelectedSysId === systemItem.id) setSplitSelectedSysId(null);

      if (onReconcileTransaction) {
        onReconcileTransaction(ofxTrn.id);
      }
      recordFinancialAuditLog({
        module: 'control-banking',
        action: 'reconcile',
        user: currentUser,
        entityLabel: systemItem.docNumber || systemItem.entityName,
        fieldName: 'Conciliação OFX',
        newValue: formatBrlAudit(Math.abs(ofxTrn.amount)),
        description: `Conciliou lançamento OFX "${ofxTrn.description}" (${formatBrlAudit(Math.abs(ofxTrn.amount))} • ${ofxTrn.date}) com "${systemItem.docNumber} — ${systemItem.entityName}".`,
      });
    } catch (err) {
      console.error('Erro ao conciliar par:', err);
      alert('Erro ao registrar conciliação.');
    }
  };

  // Abre modal de confirmação segura para Conciliar Automaticamente (somente Alta Confiança / Manuais)
  const handleReconcileAllMatches = () => {
    if (!autoMatchResults.matches.length) return;
    setAutoReconcileModalOpen(true);
  };

  const handleConfirmAutoReconcile = async () => {
    const eligible = autoMatchResults.autoEligibleMatches;
    if (!eligible.length) {
      setAutoReconcileModalOpen(false);
      return;
    }

    setIsAutoReconciling(true);
    try {
      for (const m of eligible) {
        await handleReconcilePair(m.ofxTrn, m.systemItem);
      }
      setAutoReconcileModalOpen(false);
    } finally {
      setIsAutoReconciling(false);
    }
  };

  // Abertura do Modal de Desconciliação com Verificação de Permissão
  const handleOpenUnreconcile = (target: { ofxTrn?: OfxTransaction; systemItem?: any }) => {
    if (!canUnreconcileTransaction(currentUser)) {
      setPermissionDeniedModalOpen(true);
      return;
    }
    setUnreconcileTarget(target);
    setUnreconcileReason('');
    setUnreconcileModalOpen(true);
  };

  // Confirmar Desconciliação com Justificativa Gravada
  const handleConfirmUnreconcile = async () => {
    if (!unreconcileTarget) return;
    if (!unreconcileReason.trim() || unreconcileReason.trim().length < 8) {
      alert('Por favor, informe uma justificativa válida com no mínimo 8 caracteres explicando o motivo da desconciliação contábil.');
      return;
    }

    const userName = currentUser?.name || 'Administrador';
    const userId = currentUser?.id || 'USR-001';
    const sys = unreconcileTarget.systemItem;
    const trn = unreconcileTarget.ofxTrn;

    try {
      if (sys) {
        if (sys.kind === 'invoice') {
          await financialInvoiceService.unreconcileInvoice(sys.id, {
            reason: unreconcileReason.trim(),
            userId,
            userName
          });
        } else if (onUpdateTransaction) {
          onUpdateTransaction(sys.id, {
            isReconciled: false,
            unreconciledReason: unreconcileReason.trim(),
            unreconciledAt: new Date().toISOString(),
            unreconciledByUserName: userName
          });
        }
      }

      if (trn) {
        setImportLog(prev => {
          if (!prev) return null;
          const updated = prev.transactions.map(t => {
            if (t.id === trn.id) {
              return {
                ...t,
                reconciled: false,
                matchedTransactionId: undefined,
                matchedKind: undefined,
                unreconciledReason: unreconcileReason.trim()
              };
            }
            return t;
          });
          const reconciledCount = updated.filter(t => t.reconciled).length;
          return { ...prev, transactions: updated, reconciledCount };
        });
      }

      setUnreconcileModalOpen(false);
      setUnreconcileTarget(null);
      setUnreconcileReason('');
      recordFinancialAuditLog({
        module: 'control-banking',
        action: 'reopen',
        user: currentUser,
        entityLabel: sys?.docNumber || trn?.description || 'Lançamento OFX',
        fieldName: 'Desconciliação OFX',
        previousValue: 'Conciliado',
        newValue: 'Desconciliado',
        description: `Desconciliou "${sys?.docNumber || trn?.description || 'lançamento'}" — Justificativa: "${unreconcileReason.trim()}".`,
      });
      alert('Lançamento desconciliado com sucesso. A trava contábil foi removida.');
    } catch (err) {
      console.error('Erro ao desconciliar:', err);
      alert('Erro ao processar desconciliação.');
    }
  };

  // Lançamento Rápido no Sistema a partir do Extrato
  const handleOpenQuickExpense = (trn: OfxTransaction) => {
    setQuickExpenseItem(trn);
    setQuickExpenseCategory(
      trn.amount < 0 
        ? (trn.description.toUpperCase().includes('TAR') ? 'Tarifas e Despesas Bancárias' : 'Despesas Operacionais')
        : 'Outras Receitas Operacionais'
    );
    setQuickExpenseCostCenter('Administrativo');
    setQuickExpenseNotes(`Criado via Conciliação OFX: ${trn.description}`);
    setQuickExpenseModalOpen(true);
  };

  const handleSaveQuickExpense = () => {
    if (!quickExpenseItem || !onAddTransaction) return;
    const isDebit = quickExpenseItem.amount < 0;
    const absVal = Math.abs(quickExpenseItem.amount);
    const nowIso = new Date().toISOString();
    const userName = currentUser?.name || 'Administrador';

    const newTxPayload: Omit<FinancialTransaction, 'id' | 'createdAt'> = {
      type: isDebit ? 'payable' : 'receivable',
      description: quickExpenseNotes.trim() || quickExpenseItem.description,
      amount: absVal,
      paidAmount: absVal,
      dueDate: quickExpenseItem.date,
      paymentDate: quickExpenseItem.date,
      status: FinancialTransactionStatus.Pago,
      category: quickExpenseCategory,
      costCenter: quickExpenseCostCenter,
      supplierOrClientName: isDebit ? (importLog?.bankAccountId || 'Banco Sicredi') : 'Recebimento Bancário',
      documentNumber: quickExpenseItem.checkNum || `OFX-${quickExpenseItem.date.replace(/-/g, '')}`,
      bankAccount: importLog?.bankAccountId || 'Sicredi',
      isReconciled: true,
      reconciledAt: nowIso,
      reconciledByUserName: userName,
      ofxTransactionId: quickExpenseItem.id,
      ofxCheckNum: quickExpenseItem.checkNum
    };

    onAddTransaction(newTxPayload);

    // Marca imediatamente no extrato
    setImportLog(prev => {
      if (!prev) return null;
      const updated = prev.transactions.map(t => {
        if (t.id === quickExpenseItem.id) {
          return {
            ...t,
            reconciled: true,
            reconciledAt: nowIso,
            reconciledByUserName: userName
          };
        }
        return t;
      });
      const reconciledCount = updated.filter(t => t.reconciled).length;
      return { ...prev, transactions: updated, reconciledCount };
    });

    setQuickExpenseModalOpen(false);
    setQuickExpenseItem(null);
  };

  // Seleção Cruzada no Espelho Lado a Lado (Split View)
  const splitSelectedOfxTrn = useMemo(() => {
    if (!splitSelectedOfxId || !importLog) return null;
    return importLog.transactions.find(t => t.id === splitSelectedOfxId && !t.reconciled) || null;
  }, [splitSelectedOfxId, importLog]);

  const splitSelectedSysItem = useMemo(() => {
    if (!splitSelectedSysId) return null;
    return unreconciledSystemItems.find(s => s.id === splitSelectedSysId) || null;
  }, [splitSelectedSysId, unreconciledSystemItems]);

  const splitRankedSysMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof rankSystemCandidatesForOfx>[number]>();
    if (!splitSelectedOfxTrn) return map;
    rankSystemCandidatesForOfx(splitSelectedOfxTrn, unreconciledSystemItems).forEach(r => {
      map.set(r.item.id, r);
    });
    return map;
  }, [splitSelectedOfxTrn, unreconciledSystemItems]);

  const splitRankedOfxMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof rankOfxCandidatesForSystem>[number]>();
    if (!splitSelectedSysItem || !importLog) return map;
    const pendingOfx = importLog.transactions.filter(t => !t.reconciled);
    rankOfxCandidatesForSystem(splitSelectedSysItem, pendingOfx).forEach(r => {
      map.set(r.item.id, r);
    });
    return map;
  }, [splitSelectedSysItem, importLog]);

  const splitFilteredBankItems = useMemo(() => {
    if (!importLog) return [];
    const term = splitBankSearch.trim().toLowerCase();
    const list = importLog.transactions.filter(t => {
      if (!term) return true;
      return [t.description, t.memo, t.checkNum, formatBrl(t.amount), Math.abs(t.amount).toFixed(2), formatDateBrSafe(t.date)]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });

    if (splitSelectedSysItem) {
      return [...list].sort((a, b) => {
        if (a.reconciled !== b.reconciled) return a.reconciled ? 1 : -1;
        const ra = splitRankedOfxMap.get(a.id)?.rankScore ?? -1;
        const rb = splitRankedOfxMap.get(b.id)?.rankScore ?? -1;
        return rb - ra;
      });
    }
    return list;
  }, [importLog, splitBankSearch, splitSelectedSysItem, splitRankedOfxMap]);

  const splitFilteredSysItems = useMemo(() => {
    const term = splitSysSearch.trim().toLowerCase();
    const list = normalizedSystemItems.filter(sys => {
      if (!term) return true;
      return [sys.entityName, sys.description, sys.docNumber, sys.category, formatBrl(sys.amount), Math.abs(sys.amount).toFixed(2), formatDateBrSafe(sys.effectiveDate)]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });

    if (splitSelectedOfxTrn) {
      return [...list].sort((a, b) => {
        if (a.isReconciled !== b.isReconciled) return a.isReconciled ? 1 : -1;
        const ra = splitRankedSysMap.get(a.id)?.rankScore ?? -1;
        const rb = splitRankedSysMap.get(b.id)?.rankScore ?? -1;
        return rb - ra;
      });
    }
    return list;
  }, [normalizedSystemItems, splitSysSearch, splitSelectedOfxTrn, splitRankedSysMap]);

  // Painel Inline de Seleção Manual de Lançamento do Sistema (ERP) para um item do Extrato
  const renderInlineCandidatePicker = (ofxTrn: OfxTransaction, currentSystemItemId?: string) => {
    const sameValueCount = unreconciledSystemItems.filter(s => {
      const trnIsDebit = ofxTrn.amount < 0 || ofxTrn.type === 'DEBIT';
      const sysIsDebit = s.amount < 0;
      return trnIsDebit === sysIsDebit && Math.abs(Math.abs(ofxTrn.amount) - Math.abs(s.amount)) <= 0.05;
    }).length;

    return (
      <div className="mt-3 pt-3.5 border-t border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/40 dark:bg-indigo-950/20 -mx-4.5 -mb-4.5 px-4.5 pb-4.5 rounded-b-2xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-indigo-600 text-white shrink-0">
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </div>
            <div>
              <h5 className="text-xs font-black text-slate-900 dark:text-white">
                Selecionar lançamento do sistema para vincular a este item do extrato
              </h5>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Candidatos com mesmo valor e nome compatível aparecem no topo. Ao trocar o vínculo, o lançamento anterior volta a ficar livre automaticamente.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActivePairOfxId(null)}
            className="self-end sm:self-auto px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            Fechar
          </button>
        </div>

        {/* Barra de busca e filtro rápido */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={candidateSearch}
              onChange={(e) => setCandidateSearch(e.target.value)}
              placeholder="Buscar por fornecedor/favorecido, descrição, NF ou valor..."
              className="w-full pl-8 pr-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setCandidateOnlySameValue(prev => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5 ${
              candidateOnlySameValue
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Apenas mesmo valor ({sameValueCount})</span>
          </button>
        </div>

        {/* Lista de candidatos pendentes do ERP */}
        <div className="max-h-72 overflow-y-auto custom-scrollbar space-y-2 pr-1">
          {rankedCandidatesForActiveOfx.length === 0 ? (
            <div className="p-6 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Nenhum lançamento pendente encontrado com os filtros atuais.
            </div>
          ) : (
            rankedCandidatesForActiveOfx.map((cand) => {
              const isCurrent = cand.item.id === currentSystemItemId;
              const usedByOther = systemItemUsageMap.get(cand.item.id);
              const isUsedElsewhere = Boolean(usedByOther && usedByOther.ofxTrn.id !== ofxTrn.id);

              const cardStyle = isCurrent
                ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-400 dark:border-blue-600'
                : cand.highlightTier === 'best'
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700 hover:border-emerald-500'
                : cand.highlightTier === 'value'
                ? 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-300/80 dark:border-amber-800 hover:border-amber-500'
                : cand.highlightTier === 'name'
                ? 'bg-indigo-50/50 dark:bg-indigo-950/20 border-indigo-300/80 dark:border-indigo-800 hover:border-indigo-500'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-400';

              return (
                <div
                  key={cand.item.id}
                  className={`p-3 rounded-xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 ${cardStyle}`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase">
                        {cand.item.kind === 'invoice' ? 'Nota Fiscal' : 'Lançamento ERP'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {formatDateBrSafe(cand.item.effectiveDate)}
                      </span>
                      <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        {cand.item.docNumber}
                      </span>

                      {isCurrent && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-600 text-white">
                          Vínculo Atual
                        </span>
                      )}
                      {cand.highlightTier === 'best' && !isCurrent && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                          Mesmo valor + Nome compatível
                        </span>
                      )}
                      {cand.highlightTier === 'value' && !isCurrent && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                          Mesmo valor
                        </span>
                      )}
                      {cand.highlightTier === 'name' && !isCurrent && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700">
                          Nome parecido
                        </span>
                      )}
                      {isUsedElsewhere && (
                        <span
                          className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                          title={`Atualmente sugerido para "${usedByOther?.ofxTrn.description}". Ao escolher, o outro item será liberado automaticamente.`}
                        >
                          Em outra sugestão (libera ao trocar)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-black text-xs sm:text-sm text-slate-900 dark:text-white truncate" title={cand.item.entityName}>
                          {cand.item.entityName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate" title={cand.item.description}>
                          {cand.item.description} • {cand.item.category}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-sm font-black ${cand.item.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {formatBrl(cand.item.amount)}
                        </div>
                        {!cand.sameAmount && (
                          <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            Dif: {formatBrl(cand.diffAmount)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleSelectManualPair(ofxTrn.id, cand.item.id)}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-all cursor-pointer flex items-center gap-1 active:scale-95"
                        title="Associar este lançamento ao item do extrato (liberando o par anterior)"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Vincular</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleReconcilePair(ofxTrn, cand.item)}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-black bg-emerald-600 hover:bg-emerald-700 text-white transition-all cursor-pointer flex items-center gap-1 active:scale-95"
                      title="Vincular e conciliar imediatamente com trava de auditoria"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Conciliar</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  };

  // Métricas do Topo
  const totalCredits = (importLog?.transactions || []).filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const totalDebits = (importLog?.transactions || []).filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
  const netExtractBalance = totalCredits - totalDebits;

  const totalReconciledErp = useMemo(() => {
    return autoMatchResults.reconciled.reduce((acc, r) => acc + (r.ofxTrn.amount || 0), 0);
  }, [autoMatchResults.reconciled]);

  const balanceDifference = netExtractBalance - totalReconciledErp;
  const isFullyReconciled = importLog && importLog.totalTransactions > 0 && autoMatchResults.bankOnly.length === 0 && Math.abs(balanceDifference) < 0.01;

  return (
    <div className="space-y-6">
      {/* 1. SELETOR / CAIXA DE UPLOAD DO ARQUIVO OFX */}
      {!importLog ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleFileUpload(file);
          }}
          className={`relative overflow-hidden border-2 border-dashed rounded-3xl p-10 sm:p-12 text-center transition-all duration-200 bg-white dark:bg-slate-900 shadow-sm ${
            isDragging 
              ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20 scale-[1.01] shadow-lg' 
              : 'border-slate-300 dark:border-slate-700 hover:border-blue-400 hover:shadow-md'
          }`}
        >
          <div className="w-16 h-16 mx-auto mb-4 bg-gradient-to-tr from-blue-600 to-indigo-500 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-blue-600/25">
            <UploadCloud className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-black text-slate-900 dark:text-white mb-2">
            Importar Extrato Bancário (.OFX)
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto mb-4">
            Arraste seu arquivo .OFX emitido pelo Internet Banking da empresa para iniciar a Conciliação Comparativa com trava de auditoria.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2 mb-6">
            {['Sicredi', 'Itaú', 'Bradesco', 'Banco do Brasil', 'Sicoob'].map(bank => (
              <span key={bank} className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                {bank}
              </span>
            ))}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".ofx,.txt"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-8 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white rounded-xl text-sm font-black shadow-lg shadow-blue-600/25 transition-all cursor-pointer active:scale-95"
          >
            Selecionar Arquivo OFX
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl mx-auto mt-8 pt-6 border-t border-slate-100 dark:border-slate-800 text-left">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
              <span className="text-[10px] font-black uppercase text-blue-600 dark:text-blue-400 block">1. Upload OFX</span>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Leitura instantânea do extrato bancário</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
              <span className="text-[10px] font-black uppercase text-indigo-600 dark:text-indigo-400 block">2. Cruzamento Inteligente</span>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Sugestões por valor e dias úteis</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60">
              <span className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-400 block">3. Baixa Auditada</span>
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Conciliação com trava de segurança</span>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* 2. CABEÇALHO RESUMO & DADOS DO ARQUIVO */}
          <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="p-3.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-2xl border border-blue-200/60 dark:border-blue-800/60">
                <FileText className="w-7 h-7" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-lg font-black text-slate-900 dark:text-white">
                    {importLog.filename}
                  </h3>
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    Conta: {importLog.accountNumber || 'Empresarial'} • {importLog.bankAccountId}
                  </span>
                  {isFullyReconciled && (
                    <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      100% Conciliado e Auditado
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Período: {importLog.startDate || 'Início'} até {importLog.endDate || 'Fim'} • {importLog.totalTransactions} transações importadas
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={handleResetImport}
                className="flex items-center gap-2 px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Trocar Arquivo
              </button>
            </div>
          </div>

          {/* 3. CARDS MÉTRICOS COMPARATIVOS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Saldo Líquido do Extrato */}
            <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <CalcInfoTooltip
                title="Saldo Extrato Bancário (OFX)"
                formula="Total de Créditos (OFX) − Total de Débitos (OFX)"
                placement="top-right"
                items={[
                  { label: 'Total Créditos (Entradas)', value: formatBrl(totalCredits), sign: '+', highlight: 'emerald' },
                  { label: 'Total Débitos (Saídas)', value: formatBrl(totalDebits), sign: '-', highlight: 'rose' },
                  { label: 'Saldo Líquido do Extrato', value: formatBrl(netExtractBalance), sign: '=', highlight: netExtractBalance >= 0 ? 'emerald' : 'rose' },
                ]}
                description="Movimentação líquida apurada diretamente a partir dos lançamentos contidos no arquivo OFX importado."
              />
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider pr-6 block">Saldo Extrato Bancário</span>
              <div className={`text-xl font-black mt-1.5 ${netExtractBalance >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {formatBrl(netExtractBalance)}
              </div>
              <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span className="text-emerald-600">+{formatBrl(totalCredits)}</span>
                <span className="text-rose-500">-{formatBrl(totalDebits)}</span>
              </div>
            </div>

            {/* Saldo Conciliado no ERP */}
            <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <CalcInfoTooltip
                title="Saldo ERP Conciliado"
                formula="Σ Valores Líquidos dos Títulos do ERP Vinculados ao Extrato"
                placement="top-right"
                items={[
                  { label: 'Títulos Conciliados', value: `${autoMatchResults.reconciled.length} título(s)`, sign: 'info', highlight: 'cyan' },
                  { label: 'Saldo Conciliado ERP', value: formatBrl(totalReconciledErp), sign: '=', highlight: totalReconciledErp >= 0 ? 'cyan' : 'rose' },
                ]}
                description="Soma líquida (entradas menos saídas) dos lançamentos do sistema que já tiveram conciliação confirmada com o extrato bancário."
              />
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider pr-6 block">Saldo ERP Conciliado</span>
              <div className={`text-xl font-black mt-1.5 ${totalReconciledErp >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-rose-600'}`}>
                {formatBrl(totalReconciledErp)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 font-medium">
                {autoMatchResults.reconciled.length} títulos fechados
              </div>
            </div>

            {/* Diferença Contábil */}
            <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <CalcInfoTooltip
                title="Diferença de Saldo (OFX vs ERP)"
                formula="Saldo Extrato Bancário − Saldo ERP Conciliado"
                placement="top-right"
                items={[
                  { label: 'Saldo Extrato Bancário', value: formatBrl(netExtractBalance), sign: '+', highlight: 'emerald' },
                  { label: 'Saldo ERP Conciliado', value: formatBrl(totalReconciledErp), sign: '-', highlight: 'cyan' },
                  { label: 'Diferença a Conciliar', value: formatBrl(balanceDifference), sign: '=', highlight: Math.abs(balanceDifference) < 0.01 ? 'emerald' : 'amber' },
                ]}
                description="Quando igual a R$ 0,00 indica que 100% do movimento financeiro do extrato OFX está refletido e conciliado no ERP."
              />
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider pr-6 block">Diferença de Saldo</span>
              <div className={`text-xl font-black mt-1.5 flex items-center gap-2 ${
                Math.abs(balanceDifference) < 0.01 
                  ? 'text-emerald-600 dark:text-emerald-400' 
                  : 'text-amber-600 dark:text-amber-400'
              }`}>
                {formatBrl(balanceDifference)}
                {Math.abs(balanceDifference) < 0.01 && <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />}
              </div>
              <div className="text-[11px] font-semibold mt-2">
                {Math.abs(balanceDifference) < 0.01 ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">Extrato 100% batido com ERP</span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-400">Pendente de conciliação</span>
                )}
              </div>
            </div>

            {/* Progresso de Conciliação */}
            <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <CalcInfoTooltip
                title="Progresso de Conciliação"
                formula="(Transações Conciliadas ÷ Total de Transações do OFX) × 100"
                placement="top-right"
                items={[
                  { label: 'Conciliadas', value: `${importLog.reconciledCount}`, sign: 'info', highlight: 'emerald' },
                  { label: 'Total no Extrato', value: `${importLog.totalTransactions}`, sign: 'info', highlight: 'slate' },
                  { label: 'Percentual Concluído', value: `${Math.round((importLog.reconciledCount / (importLog.totalTransactions || 1)) * 100)}%`, sign: '=', highlight: 'emerald' },
                ]}
                description="Percentual de itens do arquivo OFX que já possuem vínculo fechado com lançamentos do Financeiro."
              />
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider pr-6 block">Status Geral</span>
              <div className="text-xl font-black text-slate-900 dark:text-white mt-1.5">
                {importLog.reconciledCount} / {importLog.totalTransactions}
                <span className="text-xs text-slate-400 font-normal ml-2">
                  ({Math.round((importLog.reconciledCount / (importLog.totalTransactions || 1)) * 100)}%)
                </span>
              </div>
              <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full mt-3 overflow-hidden">
                <div 
                  className="bg-emerald-500 h-full rounded-full transition-all duration-300" 
                  style={{ width: `${Math.min(100, (importLog.reconciledCount / (importLog.totalTransactions || 1)) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          {/* 4. BARRA DE NAVEGAÇÃO ENTRE VISÕES (ABAS DO MÓDULO) */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                onClick={() => setViewMode('matches')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'matches'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Sugestões de Vínculo ({autoMatchResults.matches.length})</span>
              </button>

              <button
                onClick={() => setViewMode('split')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'split'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Espelho Lado a Lado (Split View)</span>
              </button>

              <button
                onClick={() => setViewMode('bank_only')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'bank_only'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
                <span>No Banco sem ERP ({autoMatchResults.bankOnly.length})</span>
              </button>

              <button
                onClick={() => setViewMode('system_only')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'system_only'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                <span>No ERP não Compensado ({autoMatchResults.systemOnly.length})</span>
              </button>

              <button
                onClick={() => setViewMode('reconciled')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'reconciled'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
                <span>Conciliados & Fechados ({autoMatchResults.reconciled.length})</span>
              </button>
            </div>

            {/* Ações em lote e busca rápida */}
            <div className="flex items-center gap-2.5">
              {viewMode === 'matches' && autoMatchResults.matches.length > 0 && (
                <button
                  type="button"
                  onClick={handleReconcileAllMatches}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black shadow-md transition-all cursor-pointer active:scale-95 ${
                    autoMatchResults.autoEligibleMatches.length > 0
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/25'
                      : 'bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-300 dark:border-amber-800 shadow-none'
                  }`}
                  title={
                    autoMatchResults.autoEligibleMatches.length > 0
                      ? `Conciliar automaticamente apenas os ${autoMatchResults.autoEligibleMatches.length} pares seguros (alta confiança ou vínculo manual)`
                      : 'Nenhum item elegível para conciliação automática segura — clique para ver os detalhes'
                  }
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Conciliar Automaticamente ({autoMatchResults.autoEligibleMatches.length}/{autoMatchResults.matches.length})
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* 5. VISÃO 1: SUGESTÕES DE VÍNCULO (AUTO-MATCH COM FAVORECIDO + SELEÇÃO MANUAL) */}
          {viewMode === 'matches' && (
            <div className="space-y-4">
              <div className="bg-blue-50/70 dark:bg-blue-950/30 p-4 rounded-2xl border border-blue-200/60 dark:border-blue-800/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex items-start sm:items-center gap-2.5 text-blue-900 dark:text-blue-200">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
                  <span>
                    As sugestões priorizam <strong>favorecido/descrição + valor + data (até 3 dias úteis)</strong>. Clique em qualquer item do extrato ou em <strong>Trocar vínculo</strong> para associar manualmente outro lançamento do sistema.
                  </span>
                </div>
                {autoMatchResults.matches.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                      {autoMatchResults.autoEligibleMatches.length} prontos p/ automático
                    </span>
                    {autoMatchResults.autoBlockedMatches.length > 0 && (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                        {autoMatchResults.autoBlockedMatches.length} requerem conferência
                      </span>
                    )}
                  </div>
                )}
              </div>

              {autoMatchResults.matches.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-12 text-center border border-slate-200 dark:border-slate-800">
                  <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
                  <h4 className="font-black text-slate-800 dark:text-white text-base">Nenhum match pendente no momento</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Todos os lançamentos compatíveis já foram conciliados ou estão nas abas de itens exclusivos do Banco ou do ERP.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {autoMatchResults.matches.map((suggestion) => {
                    const {
                      ofxTrn,
                      systemItem,
                      diffDays,
                      diffAmount,
                      isExact,
                      isManual,
                      confidence,
                      hasPayeeDivergence,
                      autoReconcileBlockReason
                    } = suggestion;
                    const isPickerOpen = activePairOfxId === ofxTrn.id;

                    const borderClass = isPickerOpen
                      ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                      : confidence === 'warning'
                      ? 'border-rose-300/90 dark:border-rose-800/70 hover:border-rose-400'
                      : confidence === 'manual'
                      ? 'border-indigo-300 dark:border-indigo-700 hover:border-indigo-500'
                      : confidence === 'high'
                      ? 'border-emerald-200 dark:border-emerald-900/60 hover:border-emerald-400'
                      : 'border-slate-200 dark:border-slate-800 hover:border-blue-400';

                    return (
                      <div
                        key={ofxTrn.id}
                        className={`bg-white dark:bg-slate-900 rounded-2xl p-4.5 border shadow-xs transition-all ${borderClass}`}
                      >
                        <div className="flex flex-col lg:flex-row items-center justify-between gap-4">
                          {/* Lado Esquerdo: Extrato Bancário (clicável para seleção cruzada) */}
                          <button
                            type="button"
                            onClick={() => handleTogglePairPicker(ofxTrn.id)}
                            className={`flex-1 min-w-0 w-full text-left p-2.5 -m-2.5 rounded-xl transition-colors cursor-pointer ${
                              isPickerOpen
                                ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                            title="Clique para escolher manualmente outro lançamento do sistema para este item do extrato"
                          >
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase">
                                Banco ({importLog.bankAccountId})
                              </span>
                              <span className="text-xs text-slate-400 font-mono">
                                {formatDateBrSafe(ofxTrn.date)}
                              </span>
                              {ofxTrn.checkNum && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  Doc: {ofxTrn.checkNum}
                                </span>
                              )}
                              {isPickerOpen && (
                                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                                  Selecionado
                                </span>
                              )}
                            </div>
                            <h4 className="font-black text-sm text-slate-900 dark:text-white truncate" title={ofxTrn.description}>
                              {ofxTrn.description}
                            </h4>
                            <div className={`text-base font-black mt-1 ${
                              ofxTrn.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}>
                              {formatBrl(ofxTrn.amount)}
                            </div>
                          </button>

                          {/* Conexão Central com Nível de Confiança */}
                          <div className="flex flex-col items-center justify-center shrink-0 px-2 text-center max-w-[210px]">
                            {confidence === 'manual' ? (
                              <div className="px-3 py-1 rounded-full text-[11px] font-black border bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-700 flex items-center gap-1.5">
                                <Link2 className="w-3.5 h-3.5" />
                                <span>Vínculo Manual</span>
                              </div>
                            ) : confidence === 'high' ? (
                              <div className="px-3 py-1 rounded-full text-[11px] font-black border bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 flex items-center gap-1.5">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Alta Confiança</span>
                              </div>
                            ) : confidence === 'warning' ? (
                              <div className="px-3 py-1 rounded-full text-[11px] font-black border bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800 flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>{hasPayeeDivergence ? 'Favorecido Divergente' : 'Conferir Valor Igual'}</span>
                              </div>
                            ) : (
                              <div className="px-3 py-1 rounded-full text-[11px] font-black border bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800 flex items-center gap-1.5">
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Match de Valor</span>
                              </div>
                            )}

                            <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-medium leading-tight">
                              {diffAmount > 0.05
                                ? `Dif. valor ${formatBrl(diffAmount)}`
                                : isExact
                                ? 'Mesmo valor • Mesmo dia'
                                : `Mesmo valor • D+${diffDays} úteis`}
                            </span>

                            {!suggestion.autoReconcileEligible && autoReconcileBlockReason && (
                              <span
                                className="text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-0.5 leading-tight"
                                title={autoReconcileBlockReason}
                              >
                                Excluído do automático
                              </span>
                            )}
                          </div>

                          {/* Lado Direito: Sistema Transcunha (ERP) + Botão Trocar Vínculo */}
                          <div className={`flex-1 min-w-0 w-full p-3 rounded-xl border transition-colors ${
                            confidence === 'warning'
                              ? 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200/80 dark:border-rose-900/60'
                              : confidence === 'manual'
                              ? 'bg-indigo-50/50 dark:bg-indigo-950/25 border-indigo-200 dark:border-indigo-800'
                              : 'bg-slate-50/80 dark:bg-slate-800/50 border-slate-200/60 dark:border-slate-700/60'
                          }`}>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 uppercase shrink-0">
                                  ERP • {systemItem.kind === 'invoice' ? 'Nota Fiscal' : 'Contas a Pagar/Receber'}
                                </span>
                                <span className="text-xs text-slate-400 font-mono">
                                  {formatDateBrSafe(systemItem.effectiveDate)}
                                </span>
                                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 truncate">
                                  {systemItem.docNumber}
                                </span>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {isManual && (
                                  <button
                                    type="button"
                                    onClick={() => handleClearManualPair(ofxTrn.id)}
                                    className="px-2 py-0.5 rounded-lg text-[10px] font-bold text-slate-500 hover:text-rose-600 hover:bg-white dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer flex items-center gap-1"
                                    title="Desfazer vínculo manual e voltar à sugestão automática"
                                  >
                                    <Unlink className="w-3 h-3" />
                                    <span>Desfazer</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleTogglePairPicker(ofxTrn.id)}
                                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-colors cursor-pointer flex items-center gap-1 ${
                                    isPickerOpen
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                                  }`}
                                  title="Escolher manualmente outro lançamento do sistema para este item do extrato"
                                >
                                  <ArrowLeftRight className="w-3 h-3" />
                                  <span>{isPickerOpen ? 'Escolhendo...' : 'Trocar vínculo'}</span>
                                </button>
                              </div>
                            </div>

                            <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate" title={systemItem.entityName}>
                              {systemItem.entityName}
                            </h4>
                            <div className="flex items-center justify-between mt-1 gap-2">
                              <span className="text-xs text-slate-500 dark:text-slate-400 truncate" title={systemItem.description}>
                                {systemItem.category}
                              </span>
                              <span className={`text-base font-black shrink-0 ${
                                systemItem.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                              }`}>
                                {formatBrl(systemItem.amount)}
                              </span>
                            </div>
                          </div>

                          {/* Botão de Ação */}
                          <div className="shrink-0 flex items-center">
                            <button
                              type="button"
                              onClick={() => handleReconcilePair(ofxTrn, systemItem)}
                              className={`flex items-center gap-2 px-5 py-2.5 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer active:scale-95 ${
                                confidence === 'warning'
                                  ? 'bg-slate-700 hover:bg-slate-800 shadow-slate-700/20'
                                  : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                              }`}
                              title="Confirmar conciliação e travar lançamento no sistema"
                            >
                              <Check className="w-4 h-4" />
                              <span>Conciliar</span>
                            </button>
                          </div>
                        </div>

                        {/* Seletor Inline de Associação Manual (quando o usuário clica no item ou em Trocar vínculo) */}
                        {isPickerOpen && renderInlineCandidatePicker(ofxTrn, systemItem.id)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 6. VISÃO 2: ESPELHO COMPARATIVO LADO A LADO (SELEÇÃO CRUZADA ESQUERDA <-> DIREITA) */}
          {viewMode === 'split' && (
            <div className="space-y-4">
              {/* Barra de Pareamento Cruzado no Topo */}
              <div className={`p-4 rounded-2xl border transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                splitSelectedOfxTrn && splitSelectedSysItem
                  ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 shadow-sm'
                  : 'bg-slate-50/80 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}>
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-xl shrink-0 ${
                    splitSelectedOfxTrn && splitSelectedSysItem
                      ? 'bg-indigo-600 text-white'
                      : 'bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  }`}>
                    <ArrowLeftRight className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 text-xs">
                    {!splitSelectedOfxTrn && !splitSelectedSysItem ? (
                      <>
                        <div className="font-black text-slate-900 dark:text-white">
                          Seleção Cruzada Manual (Extrato ↔ Sistema)
                        </div>
                        <p className="text-slate-500 dark:text-slate-400">
                          Clique em um lançamento pendente do <strong>Extrato (esquerda)</strong> e em um do <strong>Sistema (direita)</strong> para destacá-los, vincular e conciliar.
                        </p>
                      </>
                    ) : (
                      <div className="space-y-1">
                        <div className="font-black text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                          <span className="truncate max-w-[260px]">
                            Banco: {splitSelectedOfxTrn ? `${splitSelectedOfxTrn.description} (${formatBrl(splitSelectedOfxTrn.amount)})` : 'Selecione um item à esquerda...'}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span className="truncate max-w-[260px]">
                            ERP: {splitSelectedSysItem ? `${splitSelectedSysItem.entityName} (${formatBrl(splitSelectedSysItem.amount)})` : 'Selecione um item à direita...'}
                          </span>
                        </div>
                        {splitSelectedOfxTrn && splitSelectedSysItem && (
                          <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                            {Math.abs(Math.abs(splitSelectedOfxTrn.amount) - Math.abs(splitSelectedSysItem.amount)) <= 0.05
                              ? 'Valores idênticos — pronto para vincular ou conciliar.'
                              : `Atenção: diferença de valor de ${formatBrl(Math.abs(Math.abs(splitSelectedOfxTrn.amount) - Math.abs(splitSelectedSysItem.amount)))}.`}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {(splitSelectedOfxTrn || splitSelectedSysItem) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSplitSelectedOfxId(null);
                        setSplitSelectedSysId(null);
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 cursor-pointer"
                    >
                      Limpar seleção
                    </button>
                  )}
                  {splitSelectedOfxTrn && splitSelectedSysItem && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectManualPair(splitSelectedOfxTrn.id, splitSelectedSysItem.id);
                          setSplitSelectedOfxId(null);
                          setSplitSelectedSysId(null);
                          setViewMode('matches');
                        }}
                        className="px-3.5 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer flex items-center gap-1.5"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Definir Vínculo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReconcilePair(splitSelectedOfxTrn, splitSelectedSysItem)}
                        className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 cursor-pointer flex items-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Conciliar Par Selecionado</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Coluna Esquerda: Extrato Bancário Real */}
                <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden flex flex-col">
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-blue-600" />
                          Extrato Bancário Real ({importLog.bankAccountId})
                        </h4>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {splitFilteredBankItems.length} de {importLog.transactions.length} registros
                        </span>
                      </div>
                      <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                        Saldo: {formatBrl(netExtractBalance)}
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={splitBankSearch}
                        onChange={(e) => setSplitBankSearch(e.target.value)}
                        placeholder="Filtrar extrato por descrição, favorecido ou valor..."
                        className="w-full pl-8 pr-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto max-h-[600px] custom-scrollbar">
                    {splitFilteredBankItems.map((t) => {
                      const isSelected = splitSelectedOfxId === t.id;
                      const ranked = !t.reconciled ? splitRankedOfxMap.get(t.id) : undefined;
                      const highlightClass = isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 ring-1 ring-inset ring-indigo-500'
                        : ranked?.highlightTier === 'best'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                        : ranked?.highlightTier === 'value'
                        ? 'bg-amber-50/50 dark:bg-amber-950/20'
                        : ranked?.highlightTier === 'name'
                        ? 'bg-blue-50/50 dark:bg-blue-950/20'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40';

                      return (
                        <div
                          key={t.id}
                          onClick={() => {
                            if (t.reconciled) return;
                            setSplitSelectedOfxId(prev => (prev === t.id ? null : t.id));
                          }}
                          className={`p-4 transition-colors flex items-center justify-between gap-3 ${highlightClass} ${
                            t.reconciled ? 'opacity-70' : 'cursor-pointer'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono mb-0.5 flex-wrap">
                              <span>{formatDateBrSafe(t.date)}</span>
                              {t.checkNum && <span>• Doc: {t.checkNum}</span>}
                              {isSelected && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                                  Selecionado
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'best' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  Candidato ideal
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'value' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                  Mesmo valor
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'name' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                                  Nome parecido
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-sm text-slate-900 dark:text-white truncate" title={t.description}>
                              {t.description}
                            </div>
                            <div className={`text-xs font-black mt-1 ${
                              t.amount < 0 ? 'text-rose-600' : 'text-emerald-600'
                            }`}>
                              {formatBrl(t.amount)}
                            </div>
                          </div>

                          <div className="shrink-0 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                            {t.reconciled ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                                <Lock className="w-3 h-3" />
                                Fechado
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenQuickExpense(t)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800 transition-colors cursor-pointer"
                              >
                                + Lançar ERP
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Coluna Direita: Lançamentos do ERP */}
                <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden flex flex-col">
                  <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
                          <FileText className="w-4 h-4 text-emerald-600" />
                          Sistema Transcunha (ERP)
                        </h4>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {splitFilteredSysItems.length} títulos ({unreconciledSystemItems.length} pendentes)
                        </span>
                      </div>
                      <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                        Conciliado: {formatBrl(totalReconciledErp)}
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={splitSysSearch}
                        onChange={(e) => setSplitSysSearch(e.target.value)}
                        placeholder="Filtrar sistema por fornecedor, NF, categoria ou valor..."
                        className="w-full pl-8 pr-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 overflow-y-auto max-h-[600px] custom-scrollbar">
                    {splitFilteredSysItems.map((sys) => {
                      const isSelected = splitSelectedSysId === sys.id;
                      const ranked = !sys.isReconciled ? splitRankedSysMap.get(sys.id) : undefined;
                      const highlightClass = isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 ring-1 ring-inset ring-indigo-500'
                        : ranked?.highlightTier === 'best'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                        : ranked?.highlightTier === 'value'
                        ? 'bg-amber-50/50 dark:bg-amber-950/20'
                        : ranked?.highlightTier === 'name'
                        ? 'bg-blue-50/50 dark:bg-blue-950/20'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40';

                      return (
                        <div
                          key={sys.id}
                          onClick={() => {
                            if (sys.isReconciled) return;
                            setSplitSelectedSysId(prev => (prev === sys.id ? null : sys.id));
                          }}
                          className={`p-4 transition-colors flex items-center justify-between gap-3 ${highlightClass} ${
                            sys.isReconciled ? 'opacity-70' : 'cursor-pointer'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono mb-0.5 flex-wrap">
                              <span>{formatDateBrSafe(sys.effectiveDate)}</span>
                              <span>• {sys.docNumber}</span>
                              {isSelected && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                                  Selecionado
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'best' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  Mesmo valor + Nome compatível
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'value' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                                  Mesmo valor
                                </span>
                              )}
                              {!isSelected && ranked?.highlightTier === 'name' && (
                                <span className="font-sans text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                                  Nome parecido
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-sm text-slate-900 dark:text-white truncate" title={sys.entityName}>
                              {sys.entityName}
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-xs text-slate-500 truncate">{sys.category}</span>
                              <span className={`text-xs font-black ${
                                sys.amount < 0 ? 'text-rose-600' : 'text-emerald-600'
                              }`}>
                                {formatBrl(sys.amount)}
                              </span>
                            </div>
                          </div>

                          <div className="shrink-0">
                            {sys.isReconciled ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                <Lock className="w-3 h-3" />
                                Conciliado
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                Pendente Banco
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 7. VISÃO 3: NO BANCO SEM LANÇAMENTO NO ERP (COM VÍNCULO MANUAL OU AÇÃO 1-CLIQUE) */}
          {viewMode === 'bank_only' && (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h4 className="font-black text-base text-slate-900 dark:text-white">
                    Movimentações no Banco sem Lançamento no ERP ({autoMatchResults.bankOnly.length})
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Tarifas bancárias, IOF, juros, ou lançamentos fora da janela de 3 dias úteis. Você pode vincular manualmente a um lançamento existente ou lançar no sistema.
                  </p>
                </div>
              </div>

              {autoMatchResults.bankOnly.length === 0 ? (
                <div className="p-12 text-center">
                  <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
                  <h4 className="font-black text-slate-800 dark:text-white text-base">Nenhuma pendência bancária exclusiva</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Todas as transações do extrato já possuem lançamento ou foram conciliadas.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {autoMatchResults.bankOnly.map((t) => {
                    const isPickerOpen = activePairOfxId === t.id;
                    return (
                      <div key={t.id} className="p-4.5 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-xs text-slate-400 font-mono mb-0.5">
                              <span>{formatDateBrSafe(t.date)}</span>
                              {t.checkNum && <span>• Identificador: {t.checkNum}</span>}
                            </div>
                            <h5 className="font-black text-sm text-slate-900 dark:text-white truncate">
                              {t.description}
                            </h5>
                            <div className={`text-sm font-black mt-1 ${
                              t.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}>
                              {formatBrl(t.amount)}
                            </div>
                          </div>

                          <div className="shrink-0 flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleTogglePairPicker(t.id)}
                              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black border transition-all cursor-pointer active:scale-95 ${
                                isPickerOpen
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                              }`}
                              title="Associar este item do extrato a um lançamento já existente no sistema"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>{isPickerOpen ? 'Fechar Seletor' : 'Vincular ao ERP'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenQuickExpense(t)}
                              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/20 transition-all cursor-pointer active:scale-95"
                              title="Criar lançamento correspondente no sistema já com baixa e conciliação"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Lançar no Sistema com 1 Clique</span>
                            </button>
                          </div>
                        </div>

                        {isPickerOpen && renderInlineCandidatePicker(t)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 8. VISÃO 4: NO ERP NÃO COMPENSADO */}
          {viewMode === 'system_only' && (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
                <h4 className="font-black text-base text-slate-900 dark:text-white">
                  Títulos no ERP Aguardando Compensação Bancária ({autoMatchResults.systemOnly.length})
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Lançamentos marcados como pagos/liquidados no sistema que ainda não caíram no extrato bancário importado.
                </p>
              </div>

              {autoMatchResults.systemOnly.length === 0 ? (
                <div className="p-12 text-center">
                  <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
                  <h4 className="font-black text-slate-800 dark:text-white text-base">Nenhum título pendente de compensação</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Todos os pagamentos registrados no sistema foram encontrados no extrato bancário.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {autoMatchResults.systemOnly.map((sys) => (
                    <div key={sys.id} className="p-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-slate-400 font-mono mb-0.5">
                          <span>{new Date(sys.effectiveDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                          <span>• {sys.docNumber}</span>
                          <span className="px-2 py-0.2 rounded font-bold uppercase text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {sys.kind === 'invoice' ? 'Nota Fiscal' : 'Contas a Pagar'}
                          </span>
                        </div>
                        <h5 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {sys.entityName}
                        </h5>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs text-slate-500">{sys.category}</span>
                          <span className={`text-sm font-black ${
                            sys.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                          }`}>
                            {formatBrl(sys.amount)}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                          Aguardando Compensação
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 9. VISÃO 5: CONCILIADOS & FECHADOS (COM FLUXO SEGURO DE DESCONCILIAÇÃO) */}
          {viewMode === 'reconciled' && (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h4 className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-emerald-600" />
                    Lançamentos Auditados & Fechados ({autoMatchResults.reconciled.length})
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Estes títulos possuem trava contábil ativa no Contas a Pagar/Receber. Desconciliação permitida apenas para Administradores, Diretoria e Master.
                  </p>
                </div>
              </div>

              {autoMatchResults.reconciled.length === 0 ? (
                <div className="p-12 text-center">
                  <AlertCircle className="w-12 h-12 text-slate-400 mx-auto mb-3" />
                  <h4 className="font-black text-slate-800 dark:text-white text-base">Nenhum lançamento conciliado ainda</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Utilize a aba de Auto-Match ou Espelho para conciliar os títulos do extrato.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {autoMatchResults.reconciled.map(({ ofxTrn, systemItem }) => (
                    <div key={ofxTrn.id} className="p-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-slate-400 font-mono mb-0.5">
                          <span>{new Date(ofxTrn.date + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                          {ofxTrn.checkNum && <span>• Doc: {ofxTrn.checkNum}</span>}
                          {ofxTrn.reconciledByUserName && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                              • Auditado por {ofxTrn.reconciledByUserName}
                            </span>
                          )}
                        </div>
                        <h5 className="font-black text-sm text-slate-900 dark:text-white truncate">
                          {ofxTrn.description}
                        </h5>
                        <div className="flex items-center gap-3 mt-1">
                          <span className={`text-sm font-black ${
                            ofxTrn.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                          }`}>
                            {formatBrl(ofxTrn.amount)}
                          </span>
                          {systemItem && (
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              ↔ Par ERP: {systemItem.entityName} ({systemItem.docNumber})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Fechado & Blindado
                        </span>

                        <button
                          type="button"
                          onClick={() => handleOpenUnreconcile({ ofxTrn, systemItem })}
                          className="flex items-center gap-1.5 px-3 py-1.5 border border-rose-300 dark:border-rose-800/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl text-xs font-bold transition-all cursor-pointer"
                          title="Desfazer conciliação (requer permissão de Administrador/Diretoria e justificativa obrigatória)"
                        >
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Desconciliar</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 10. MODAL: LANÇAMENTO RÁPIDO A PARTIR DO EXTRATO (1-CLIQUE) */}
      {quickExpenseModalOpen && quickExpenseItem && (
        <div className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-black text-lg text-slate-900 dark:text-white flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-600" />
                Lançar Despesa / Receita do Banco
              </h3>
              <button
                onClick={() => setQuickExpenseModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-1.5">
                <span className="text-[10px] font-bold uppercase text-slate-400">Origem Extrato OFX</span>
                <div className="font-black text-sm text-slate-900 dark:text-white">{quickExpenseItem.description}</div>
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-slate-500">Data: {new Date(quickExpenseItem.date + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                  <span className={`font-black ${quickExpenseItem.amount < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {formatBrl(Math.abs(quickExpenseItem.amount))}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Categoria Contábil
                </label>
                <select
                  value={quickExpenseCategory}
                  onChange={(e) => setQuickExpenseCategory(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
                >
                  <option value="Tarifas e Despesas Bancárias">Tarifas e Despesas Bancárias</option>
                  <option value="Tributos / Impostos / IOF">Tributos / Impostos / IOF</option>
                  <option value="Despesas Operacionais">Despesas Operacionais</option>
                  <option value="Honorários e Serviços">Honorários e Serviços</option>
                  <option value="Juros e Encargos Financeiros">Juros e Encargos Financeiros</option>
                  <option value="Outras Receitas Operacionais">Outras Receitas Operacionais</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Centro de Custo
                </label>
                <select
                  value={quickExpenseCostCenter}
                  onChange={(e) => setQuickExpenseCostCenter(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
                >
                  <option value="Administrativo">Administrativo</option>
                  <option value="Operacional">Operacional</option>
                  <option value="Diretoria & Gestão">Diretoria & Gestão</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Descrição / Observação do Lançamento
                </label>
                <input
                  type="text"
                  value={quickExpenseNotes}
                  onChange={(e) => setQuickExpenseNotes(e.target.value)}
                  placeholder="Ex: Tarifa de emissão de boletos Sicredi"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
                />
              </div>

              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800/60 text-[11px] text-emerald-800 dark:text-emerald-300">
                O título será criado no ERP com status <strong>Pago</strong> e já <strong>Conciliado</strong> com este lançamento do banco.
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setQuickExpenseModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveQuickExpense}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/20 cursor-pointer"
              >
                Salvar e Conciliar Imediatamente
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 11. MODAL: DESCONCILIAÇÃO AUDITADA (REQUER JUSTIFICATIVA) */}
      {unreconcileModalOpen && unreconcileTarget && (
        <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="p-2.5 bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-2xl border border-rose-200 dark:border-rose-800">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-black text-base text-slate-900 dark:text-white">
                  Confirmar Desconciliação Bancária
                </h3>
                <span className="text-xs text-rose-600 dark:text-rose-400 font-bold">
                  Ação Auditada • Altera o Fechamento Contábil
                </span>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              <div className="p-3.5 bg-amber-50 dark:bg-amber-950/40 rounded-2xl border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                <strong>Atenção:</strong> Ao desconciliar, o lançamento será destravado no Contas a Pagar/Receber, permitindo que qualquer operador reabra ou edite o valor. A justificativa informada abaixo será gravada permanentemente no log de auditoria.
              </div>

              {unreconcileTarget.ofxTrn && (
                <div className="bg-slate-50 dark:bg-slate-800/60 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                  <div className="font-bold text-slate-800 dark:text-slate-100">{unreconcileTarget.ofxTrn.description}</div>
                  <div className="text-slate-500">
                    Data: {new Date(unreconcileTarget.ofxTrn.date + 'T00:00:00').toLocaleDateString('pt-BR')} • Valor: {formatBrl(unreconcileTarget.ofxTrn.amount)}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1.5">
                  Motivo / Justificativa da Desconciliação <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={unreconcileReason}
                  onChange={(e) => setUnreconcileReason(e.target.value)}
                  placeholder="Informe detalhadamente por que este lançamento está sendo desconciliado (ex: Valor baixado incorretamente, juros adicionais não conferidos, etc.)"
                  className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-rose-500"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  Mínimo de 8 caracteres exigido.
                </span>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setUnreconcileModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmUnreconcile}
                className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black shadow-md shadow-rose-600/20 cursor-pointer"
              >
                Confirmar Desconciliação
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 12. MODAL: ALERTA DE PERMISSÃO INSUFICIENTE */}
      {permissionDeniedModalOpen && (
        <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-rose-200 dark:border-rose-900/60 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-3 bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 rounded-2xl">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-black text-base text-slate-900 dark:text-white">
                  Acesso Restrito: Permissão Insuficiente
                </h3>
                <span className="text-xs text-rose-600 font-bold">
                  Trava de Auditoria Ativa
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
              A desconciliação bancária altera o fechamento contábil e só pode ser executada por usuários com perfil de <strong>Administrador</strong>, <strong>Diretoria</strong> ou <strong>Master</strong>. Caso precise retificar esta conta, solicite a autorização de um gestor responsável.
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPermissionDeniedModalOpen(false)}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-800 dark:hover:bg-slate-700 rounded-xl text-xs font-black transition-all cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 13. MODAL: CONFIRMAÇÃO SEGURA DE CONCILIAÇÃO AUTOMÁTICA */}
      {autoReconcileModalOpen && (
        <div className="fixed inset-0 z-[9999] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in zoom-in-95 duration-150 flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-2xl border border-emerald-200 dark:border-emerald-800">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-base text-slate-900 dark:text-white">
                    Conciliação Automática Segura
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Somente pares com favorecido compatível (Alta Confiança) ou vinculados manualmente serão conciliados
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isAutoReconciling && setAutoReconcileModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 overflow-y-auto custom-scrollbar pr-1">
              {/* Resumo de Segurança */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70">
                  <span className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-400 block">
                    Serão conciliados automaticamente
                  </span>
                  <div className="text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {autoMatchResults.autoEligibleMatches.length}
                    <span className="text-xs font-semibold ml-1.5">lançamento(s)</span>
                  </div>
                  <span className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                    Alta confiança (valor + data + favorecido) ou vínculo manual
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70">
                  <span className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-400 block">
                    Ignorados por segurança (Revisão Manual)
                  </span>
                  <div className="text-2xl font-black text-amber-700 dark:text-amber-300 mt-0.5">
                    {autoMatchResults.autoBlockedMatches.length}
                    <span className="text-xs font-semibold ml-1.5">lançamento(s)</span>
                  </div>
                  <span className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                    Apenas Match de Valor, favorecido divergente ou valores duplicados
                  </span>
                </div>
              </div>

              {autoMatchResults.autoEligibleMatches.length === 0 ? (
                <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 space-y-1.5">
                  <div className="font-black flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Nenhum lançamento elegível para conciliação automática segura</span>
                  </div>
                  <p>
                    Os itens listados possuem apenas <strong>Match de Valor</strong> sem confirmação de favorecido ou apresentam favorecidos divergentes. Para evitar conciliações invertidas, revise os pares usando o botão <strong>Trocar vínculo</strong> e concilie manualmente.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-black text-slate-700 dark:text-slate-300">
                    Prévia dos pares que serão conciliados ({autoMatchResults.autoEligibleMatches.length}):
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto custom-scrollbar pr-1">
                    {autoMatchResults.autoEligibleMatches.map((m) => (
                      <div
                        key={m.ofxTrn.id}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 dark:text-white truncate">
                            {m.ofxTrn.description}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            ↔ {m.systemItem.entityName} ({m.systemItem.docNumber})
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className={`font-black ${m.ofxTrn.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            {formatBrl(m.ofxTrn.amount)}
                          </div>
                          <span className={`text-[10px] font-bold ${
                            m.isManual ? 'text-indigo-600 dark:text-indigo-400' : 'text-emerald-600 dark:text-emerald-400'
                          }`}>
                            {m.isManual ? 'Vínculo Manual' : 'Alta Confiança'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {autoMatchResults.autoBlockedMatches.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200">
                  <strong>Proteção ativa:</strong> Os {autoMatchResults.autoBlockedMatches.length} itens marcados com <em>Favorecido Divergente</em> ou <em>Match de Valor</em> permanecerão pendentes na aba <strong>Sugestões de Vínculo</strong> para conferência ou troca manual.
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isAutoReconciling}
                onClick={() => setAutoReconcileModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              {autoMatchResults.autoEligibleMatches.length > 0 && (
                <button
                  type="button"
                  disabled={isAutoReconciling}
                  onClick={handleConfirmAutoReconcile}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/20 cursor-pointer flex items-center gap-2 disabled:opacity-50"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>
                    {isAutoReconciling
                      ? 'Conciliando...'
                      : `Confirmar e Conciliar ${autoMatchResults.autoEligibleMatches.length} Itens Seguros`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
