import React, { useState, useEffect, useCallback } from 'react';
import type { BankAccount, FinancialTransaction, User } from '../../types';
import {
  Landmark,
  Plus,
  CheckCircle2,
  Paperclip,
  ExternalLink,
  Building2,
  Pencil,
  Trash2,
  FileSpreadsheet,
} from 'lucide-react';
import {
  fetchTreasuryConfig,
  getLocalTreasuryConfig,
  saveTreasuryConfig,
  subscribeToTreasuryConfig,
  applyStatementToTreasuryConfig,
  type ApplyStatementParams,
  type TreasuryManagementConfig,
  type TreasuryBankAccountItem,
} from '../../services/treasuryManagementService';
import { BankStatementSyncCard } from './BankStatementSyncCard';
import { OfxReconciliationTab } from './OfxReconciliationTab';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';

interface ControlBankingTabProps {
  accounts: BankAccount[];
  onAddAccount: (acc: Omit<BankAccount, 'id' | 'createdAt'>) => void;
  onUpdateAccountBalance: (id: string, newBalance: number) => void;
  initialSubTab?: 'accounts' | 'ofx';
  canAccessOfx?: boolean;
  transactions?: FinancialTransaction[];
  users?: User[];
  currentUser?: User | null;
  onUpdateTransaction?: (id: string, updates: Partial<FinancialTransaction>) => void;
  onAddTransaction?: (t: Omit<FinancialTransaction, 'id' | 'createdAt'>) => void;
  onReconcileTransaction?: (ofxId: string) => void;
}

const fmtDateBr = (ymd?: string) => {
  if (!ymd) return '-';
  const clean = ymd.slice(0, 10);
  if (!clean.includes('-')) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};

export const ControlBankingTab: React.FC<ControlBankingTabProps> = ({
  accounts,
  onAddAccount,
  onUpdateAccountBalance,
  initialSubTab = 'accounts',
  canAccessOfx = true,
  transactions = [],
  users = [],
  currentUser,
  onUpdateTransaction,
  onAddTransaction,
  onReconcileTransaction,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'accounts' | 'ofx'>(
    initialSubTab === 'ofx' && canAccessOfx ? 'ofx' : 'accounts'
  );

  useEffect(() => {
    if (initialSubTab === 'ofx' && canAccessOfx) {
      setActiveSubTab('ofx');
    } else if (initialSubTab === 'accounts') {
      setActiveSubTab('accounts');
    }
  }, [initialSubTab, canAccessOfx]);

  const [treasuryConfig, setTreasuryConfig] = useState<TreasuryManagementConfig>(() =>
    getLocalTreasuryConfig()
  );
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTreasuryAcc, setEditingTreasuryAcc] = useState<TreasuryBankAccountItem | null>(null);
  const [editingLegacyAcc, setEditingLegacyAcc] = useState<BankAccount | null>(null);
  const [newBalanceInput, setNewBalanceInput] = useState('');

  // Form State
  const [bankName, setBankName] = useState('');
  const [agency, setAgency] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountType, setAccountType] = useState<'corrente' | 'poupanca' | 'aplicacao'>('corrente');
  const [initialBalance, setInitialBalance] = useState('');
  const [pixKey, setPixKey] = useState('');

  useEffect(() => {
    fetchTreasuryConfig().then(setTreasuryConfig);
    const unsub = subscribeToTreasuryConfig(() => {
      fetchTreasuryConfig().then(setTreasuryConfig);
    });
    return unsub;
  }, []);

  const persistTreasury = useCallback((next: TreasuryManagementConfig) => {
    setTreasuryConfig(next);
    saveTreasuryConfig(next);
  }, []);

  const formatCurrency = (val: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

  const treasuryTotal = treasuryConfig.bankAccounts.reduce(
    (s, b) => s + (Number(b.balance) || 0),
    0
  );
  const legacyTotal = accounts.reduce((s, a) => s + (a.active ? a.currentBalance : 0), 0);
  const totalCurrentBalance = treasuryConfig.bankAccounts.length > 0 ? treasuryTotal : legacyTotal;

  const [statementPanelAccId, setStatementPanelAccId] = useState<string | null>(null);

  const handleApplySyncedStatement = useCallback(
    (params: ApplyStatementParams) => {
      const prevAcc = treasuryConfig.bankAccounts.find(b => b.id === params.accountId);
      const label = prevAcc ? (treasuryConfig.cardLabels?.[prevAcc.id] || prevAcc.name) : (params.newBankNameIfCreated || 'Nova Conta');
      persistTreasury(applyStatementToTreasuryConfig(treasuryConfig, params));
      recordFinancialAuditLog({
        module: 'control-banking',
        action: 'attachment',
        user: currentUser,
        entityLabel: label,
        fieldName: 'Extrato Bancário',
        previousValue: prevAcc ? formatBrlAudit(prevAcc.balance) : undefined,
        newValue: formatBrlAudit(params.newBalance),
        description: `Sincronizou extrato "${params.statementFileName}" na conta "${label}": saldo ${prevAcc ? `${formatBrlAudit(prevAcc.balance)} → ` : ''}${formatBrlAudit(params.newBalance)}${params.statementDate ? ` (ref. ${params.statementDate})` : ''}.`,
      });
    },
    [treasuryConfig, persistTreasury, currentUser]
  );



  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankName.trim()) return;

    const numericBal = parseFloat(initialBalance.replace(',', '.')) || 0;

    // Salva também na Tesouraria Unificada (Supabase)
    const nextItem: TreasuryBankAccountItem = {
      id: `bank_${Date.now()}`,
      name: bankName.trim(),
      balance: Number(numericBal.toFixed(2)),
      agency: agency.trim() || undefined,
      accountNumber: accountNumber.trim() || undefined,
    };
    persistTreasury({
      ...treasuryConfig,
      bankAccounts: [...treasuryConfig.bankAccounts, nextItem],
    });
    recordFinancialAuditLog({
      module: 'control-banking',
      action: 'create',
      user: currentUser,
      entityLabel: nextItem.name,
      fieldName: 'Conta Bancária',
      newValue: formatBrlAudit(nextItem.balance),
      description: `Cadastrou conta bancária "${nextItem.name}" na Controladoria Bancária com saldo ${formatBrlAudit(nextItem.balance)}.`,
    });

    if (agency && accountNumber) {
      onAddAccount({
        bankName: bankName.trim(),
        agency: agency.trim(),
        accountNumber: accountNumber.trim(),
        accountType,
        initialBalance: numericBal,
        currentBalance: numericBal,
        active: true,
        pixKey: pixKey || undefined,
      });
    }

    setBankName('');
    setAgency('');
    setAccountNumber('');
    setInitialBalance('');
    setPixKey('');
    setIsModalOpen(false);
  };

  const handleSaveBalanceAdjustment = () => {
    const val = parseFloat(newBalanceInput.replace(',', '.'));
    if (!isNaN(val)) {
      if (editingTreasuryAcc) {
        const prevBal = editingTreasuryAcc.balance;
        const label = treasuryConfig.cardLabels?.[editingTreasuryAcc.id] || editingTreasuryAcc.name;
        persistTreasury({
          ...treasuryConfig,
          bankAccounts: treasuryConfig.bankAccounts.map(b =>
            b.id === editingTreasuryAcc.id ? { ...b, balance: Number(val.toFixed(2)) } : b
          ),
        });
        recordFinancialAuditLog({
          module: 'control-banking',
          action: 'update',
          user: currentUser,
          entityLabel: label,
          fieldName: 'Saldo Bancário',
          previousValue: formatBrlAudit(prevBal),
          newValue: formatBrlAudit(val),
          description: `Ajustou saldo da conta "${label}" de ${formatBrlAudit(prevBal)} para ${formatBrlAudit(val)}.`,
        });
      } else if (editingLegacyAcc) {
        onUpdateAccountBalance(editingLegacyAcc.id, val);
      }
    }
    setEditingTreasuryAcc(null);
    setEditingLegacyAcc(null);
    setNewBalanceInput('');
  };

  const handleDeleteTreasuryAcc = (id: string) => {
    if (treasuryConfig.bankAccounts.length <= 1) return;
    const target = treasuryConfig.bankAccounts.find(b => b.id === id);
    const label = target ? (treasuryConfig.cardLabels?.[target.id] || target.name) : id;
    persistTreasury({
      ...treasuryConfig,
      bankAccounts: treasuryConfig.bankAccounts.filter(b => b.id !== id),
    });
    recordFinancialAuditLog({
      module: 'control-banking',
      action: 'delete',
      user: currentUser,
      entityLabel: label,
      fieldName: 'Conta Bancária',
      previousValue: target ? formatBrlAudit(target.balance) : undefined,
      description: `Removeu conta bancária "${label}" da Controladoria Bancária.`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Seletor Interno da Controladoria Bancária: Contas & Saldos | Conciliação Bancária OFX */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-2 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-1.5 overflow-x-auto p-1">
          <button
            type="button"
            onClick={() => setActiveSubTab('accounts')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSubTab === 'accounts'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
          >
            <Landmark className="w-4 h-4" />
            <span>Contas, Extratos &amp; Saldos</span>
          </button>

          {canAccessOfx && (
            <button
              type="button"
              onClick={() => setActiveSubTab('ofx')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
                activeSubTab === 'ofx'
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Conciliação Bancária OFX</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                  activeSubTab === 'ofx'
                    ? 'bg-white/20 text-white border-white/30'
                    : 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-400/30'
                }`}
              >
                OFX
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 pr-1">
          <FinancialAuditLogButton module="control-banking" users={users} />
          <span className="text-[11px] font-semibold text-slate-400 px-2 hidden md:inline">
            Controladoria Bancária Unificada
          </span>
        </div>
      </div>

      {activeSubTab === 'ofx' && canAccessOfx ? (
        <OfxReconciliationTab
          transactions={transactions}
          bankAccounts={accounts}
          currentUser={currentUser}
          onUpdateTransaction={onUpdateTransaction || (() => {})}
          onAddTransaction={onAddTransaction || (() => {})}
          onReconcileTransaction={onReconcileTransaction || (() => {})}
        />
      ) : (
        <>
      {/* Top Banner */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="p-3.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 rounded-2xl">
            <Landmark className="w-7 h-7" />
          </div>
          <div>
            <span className="text-xs uppercase font-bold text-slate-400 tracking-wider">
              Controladoria Bancária • Integrada à Gestão Financeira
            </span>
            <h3 className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
              Conferência de Contas, Extratos e Saldos
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Anexe o extrato bancário (OFX, PDF, Planilha ou Imagem) para sincronizar automaticamente o saldo com a Tesouraria.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="relative text-right pr-7">
            <CalcInfoTooltip
              title="Saldo Consolidado em Contas"
              formula="Σ Saldo Atual de Todas as Contas Bancárias da Tesouraria"
              placement="top-right"
              items={[
                ...treasuryConfig.bankAccounts.slice(0, 6).map(acc => ({
                  label: treasuryConfig.cardLabels?.[acc.id] || acc.name,
                  value: formatCurrency(Number(acc.balance) || 0),
                  sign: '+' as const,
                  highlight: 'emerald' as const,
                })),
                { label: 'Total Consolidado', value: formatCurrency(totalCurrentBalance), sign: '=', highlight: 'emerald' },
              ]}
              description="Soma automática de todos os saldos reais das contas bancárias sincronizadas com a Tesouraria (exclui limites de crédito como Rotativo e Cheque Especial)."
            />
            <span className="text-xs text-slate-400 font-semibold block">Saldo Consolidado em Contas</span>
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
              {formatCurrency(totalCurrentBalance)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-600/20 transition-all active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Nova Conta
          </button>
        </div>
      </div>

      {/* Área de Anexo e Sincronização Automática de Extrato Bancário */}
      <BankStatementSyncCard
        accounts={treasuryConfig.bankAccounts}
        onApplySyncedAccount={handleApplySyncedStatement}
      />

      {/* Contas Sincronizadas da Tesouraria */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {treasuryConfig.bankAccounts.map(acc => {
          const displayLabel = treasuryConfig.cardLabels?.[acc.id] || acc.name;
          return (
            <div
              key={acc.id}
              className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-md transition-shadow relative space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5" />
                      Conta Tesouraria
                    </span>
                    <h4 className="text-lg font-black text-slate-900 dark:text-white mt-0.5 truncate">
                      {displayLabel}
                    </h4>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      Ativa
                    </span>
                    {treasuryConfig.bankAccounts.length > 1 && !acc.id.startsWith('bank_sicoob') && (
                      <button
                        type="button"
                        onClick={() => handleDeleteTreasuryAcc(acc.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                        title="Remover conta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5 bg-slate-50 dark:bg-slate-900/60 p-3.5 rounded-2xl">
                  <div className="flex justify-between">
                    <span>Agência:</span>
                    <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                      {acc.agency || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Conta:</span>
                    <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                      {acc.accountNumber || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center pt-1 border-t border-slate-200/70 dark:border-slate-800">
                    <span>Último Extrato:</span>
                    {acc.lastStatementFileUrl ? (
                      <a
                        href={acc.lastStatementFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                        title={acc.lastStatementFileName || 'Ver extrato anexado'}
                      >
                        <Paperclip className="w-3 h-3" />
                        <span>{acc.lastStatementDate ? fmtDateBr(acc.lastStatementDate) : 'Ver Extrato'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : acc.lastStatementFileName ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{acc.lastStatementDate ? fmtDateBr(acc.lastStatementDate) : 'Sincronizado'}</span>
                      </span>
                    ) : (
                      <span className="text-slate-400 italic">Sem extrato anexado</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-700 space-y-3">
                <button
                  type="button"
                  onClick={() => setStatementPanelAccId(prev => (prev === acc.id ? null : acc.id))}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    statementPanelAccId === acc.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/20'
                  }`}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  {statementPanelAccId === acc.id ? 'Fechar' : `Anexar Extrato da ${displayLabel}`}
                </button>
                {statementPanelAccId === acc.id && (
                  <div className="space-y-2">
                    <BankStatementSyncCard
                      accounts={treasuryConfig.bankAccounts.map(b => ({ ...b, name: treasuryConfig.cardLabels?.[b.id] || b.name }))}
                      preselectedAccountId={acc.id}
                      lockAccount
                      compact
                      onApplySyncedAccount={handleApplySyncedStatement}
                    />
                    {(acc.statementHistory?.length || 0) > 0 && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 space-y-1 max-h-40 overflow-y-auto">
                        <span className="text-[9.5px] font-black uppercase tracking-wider text-slate-400 block">
                          Histórico de extratos ({acc.statementHistory!.length})
                        </span>
                        {acc.statementHistory!.map((h, idx) => (
                          <div key={`${h.syncedAt}-${idx}`} className="flex items-center justify-between gap-2 text-[10.5px]">
                            {h.fileUrl ? (
                              <a
                                href={h.fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 min-w-0 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                                title={h.fileName}
                              >
                                <Paperclip className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate">{fmtDateBr(h.statementDate || h.syncedAt)} • {h.fileName}</span>
                              </a>
                            ) : (
                              <span className="truncate text-slate-500">{fmtDateBr(h.statementDate || h.syncedAt)} • {h.fileName}</span>
                            )}
                            <span className="font-mono font-black shrink-0">{formatCurrency(h.balance)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs text-slate-400 block font-semibold">Saldo Atual</span>
                  <span
                    className={`text-xl font-extrabold font-mono ${
                      acc.balance >= 0 ? 'text-slate-900 dark:text-white' : 'text-rose-600'
                    }`}
                  >
                    {formatCurrency(acc.balance)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTreasuryAcc(acc);
                    setEditingLegacyAcc(null);
                    setNewBalanceInput(String(acc.balance || 0));
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                  Ajustar Saldo
                </button>
              </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal Nova Conta */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Adicionar Conta Bancária</h3>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Nome do Banco / Instituição *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Conta Sicredi, Banco do Brasil, Itaú..."
                  value={bankName}
                  onChange={e => setBankName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Agência (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="0000"
                    value={agency}
                    onChange={e => setAgency(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Conta Corrente (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="00000-0"
                    value={accountNumber}
                    onChange={e => setAccountNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Tipo de Conta
                  </label>
                  <select
                    value={accountType}
                    onChange={e => setAccountType(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  >
                    <option value="corrente">Conta Corrente</option>
                    <option value="aplicacao">Aplicação</option>
                    <option value="poupanca">Poupança</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Saldo Inicial (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0,00"
                    value={initialBalance}
                    onChange={e => setInitialBalance(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Chave PIX (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="CNPJ, E-mail ou Telefone"
                  value={pixKey}
                  onChange={e => setPixKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold cursor-pointer"
                >
                  Salvar Conta
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Ajuste de Saldo */}
      {(editingTreasuryAcc || editingLegacyAcc) && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">Conferência de Saldo</h3>
            <p className="text-xs text-slate-500 mb-4">
              {editingTreasuryAcc
                ? treasuryConfig.cardLabels?.[editingTreasuryAcc.id] || editingTreasuryAcc.name
                : `${editingLegacyAcc?.bankName} - Ag: ${editingLegacyAcc?.agency} / Cc: ${editingLegacyAcc?.accountNumber}`}
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Novo Saldo Real Conferido (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={newBalanceInput}
                  onChange={e => setNewBalanceInput(e.target.value)}
                  autoFocus
                  className="w-full px-3 py-2 rounded-xl text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-4 mt-4 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setEditingTreasuryAcc(null);
                  setEditingLegacyAcc(null);
                }}
                className="px-4 py-2 rounded-xl text-sm font-semibold border border-slate-300 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveBalanceAdjustment}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold cursor-pointer"
              >
                Atualizar Saldo
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
