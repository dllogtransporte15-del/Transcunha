import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sparkles,
  FileText,
  ArrowRight,
  X,
  RefreshCw,
} from 'lucide-react';
import { parseBankStatementFile, type ParsedBankStatement } from '../../utils/bankStatementParser';
import {
  uploadBankStatementAttachment,
  type TreasuryBankAccountItem,
} from '../../services/treasuryManagementService';

interface BankStatementSyncCardProps {
  accounts: TreasuryBankAccountItem[];
  preselectedAccountId?: string;
  /** Quando true, o extrato fica vinculado obrigatoriamente à conta preselecionada */
  lockAccount?: boolean;
  compact?: boolean;
  onApplySyncedAccount: (params: {
    accountId: string;
    newBankNameIfCreated?: string;
    newBalance: number;
    statementFileUrl?: string;
    statementFileName: string;
    statementDate?: string;
    agency?: string;
    accountNumber?: string;
  }) => Promise<void> | void;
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

export const BankStatementSyncCard: React.FC<BankStatementSyncCardProps> = ({
  accounts,
  preselectedAccountId,
  lockAccount = false,
  compact = false,
  onApplySyncedAccount,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedBankStatement | null>(null);
  const [targetAccountId, setTargetAccountId] = useState<string>(preselectedAccountId || 'auto');
  const [editableBalance, setEditableBalance] = useState<string>('');

  const handleFileSelected = async (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsParsing(true);
    setPendingFile(file);

    try {
      const parsed = await parseBankStatementFile(file, accounts);
      setParsedResult(parsed);
      setEditableBalance(parsed.balance.toFixed(2));

      if (preselectedAccountId && accounts.some(a => a.id === preselectedAccountId)) {
        setTargetAccountId(preselectedAccountId);
      } else if (parsed.matchedTreasuryAccountId && accounts.some(a => a.id === parsed.matchedTreasuryAccountId)) {
        setTargetAccountId(parsed.matchedTreasuryAccountId);
      } else if (parsed.detectedBankName) {
        setTargetAccountId('__create_new__');
      } else if (accounts[0]) {
        setTargetAccountId(accounts[0].id);
      }
    } catch (err: any) {
      setParsedResult(null);
      setErrorMsg(err?.message || 'Não foi possível ler o extrato bancário.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleConfirmSync = async () => {
    if (!pendingFile || !parsedResult) return;
    const numericBalance = parseFloat(editableBalance.replace(',', '.'));
    if (isNaN(numericBalance)) {
      setErrorMsg('Informe um valor numérico válido para o saldo.');
      return;
    }

    const finalAccountId =
      targetAccountId === '__create_new__'
        ? `bank_${Date.now()}`
        : targetAccountId === 'auto'
        ? accounts[0]?.id || `bank_${Date.now()}`
        : targetAccountId;

    setIsSaving(true);
    setErrorMsg(null);
    try {
      const uploadedUrl = await uploadBankStatementAttachment(pendingFile, finalAccountId);
      await onApplySyncedAccount({
        accountId: finalAccountId,
        newBankNameIfCreated:
          targetAccountId === '__create_new__'
            ? `Conta ${parsedResult.detectedBankName || 'Bancária'}`
            : undefined,
        newBalance: Number(numericBalance.toFixed(2)),
        statementFileUrl: uploadedUrl || undefined,
        statementFileName: pendingFile.name,
        statementDate: parsedResult.statementDate,
        agency: parsedResult.agency,
        accountNumber: parsedResult.accountNumber,
      });

      const targetName =
        targetAccountId === '__create_new__'
          ? `Conta ${parsedResult.detectedBankName || 'Bancária'}`
          : accounts.find(a => a.id === finalAccountId)?.name || 'Conta';

      setSuccessMsg(`Saldo de ${targetName} sincronizado para ${fmtCurrency(numericBalance)}!`);
      setPendingFile(null);
      setParsedResult(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao sincronizar saldo bancário.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedAccObj = accounts.find(a => a.id === targetAccountId);
  const lockedAcc = lockAccount && preselectedAccountId ? accounts.find(a => a.id === preselectedAccountId) : undefined;
  const bankMismatch = Boolean(
    lockedAcc &&
      parsedResult?.matchedTreasuryAccountId &&
      parsedResult.matchedTreasuryAccountId !== lockedAcc.id
  );
  const previousBalance = selectedAccObj ? Number(selectedAccObj.balance || 0) : 0;
  const previewNewBalance = parseFloat(editableBalance.replace(',', '.'));
  const balanceDelta = !isNaN(previewNewBalance) ? Number((previewNewBalance - previousBalance).toFixed(2)) : 0;

  return (
    <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-gradient-to-br from-indigo-50/70 via-white to-blue-50/50 dark:from-indigo-950/35 dark:via-slate-900 dark:to-blue-950/25 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <UploadCloud className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-black text-slate-900 dark:text-white truncate">
              {lockedAcc ? `Extrato da ${lockedAcc.name}` : 'Sincronizar Saldo via Extrato Bancário'}
            </h4>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              Anexe OFX, PDF, Planilha (CSV/Excel) ou Imagem do extrato
            </p>
          </div>
        </div>

        {parsedResult && (
          <button
            type="button"
            onClick={() => {
              setPendingFile(null);
              setParsedResult(null);
              setErrorMsg(null);
            }}
            className="p-1 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
            title="Cancelar leitura"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".ofx,.qfx,.pdf,.csv,.xlsx,.xls,image/*"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) handleFileSelected(f);
          e.target.value = '';
        }}
      />

      {!parsedResult && (
        <div
          onDragOver={e => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={e => {
            e.preventDefault();
            setIsDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFileSelected(f);
          }}
          onClick={() => !isParsing && fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl text-center transition-all cursor-pointer ${
            compact ? 'p-3' : 'p-4'
          } ${
            isDragging
              ? 'border-indigo-500 bg-indigo-500/10'
              : 'border-indigo-300/80 dark:border-indigo-700/60 hover:border-indigo-500 hover:bg-indigo-500/5'
          }`}
        >
          {isParsing ? (
            <div className="flex items-center justify-center gap-2 py-1 text-indigo-600 dark:text-indigo-300">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="text-xs font-bold">Lendo extrato e identificando saldo final...</span>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex items-center justify-center gap-1.5 text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                <UploadCloud className="w-4 h-4" />
                <span>{lockedAcc ? `Anexar extrato da ${lockedAcc.name}` : 'Clique ou arraste o Extrato Bancário aqui'}</span>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                Suporta <strong>.OFX</strong>, <strong>.PDF</strong>, <strong>.CSV/.XLSX</strong> ou <strong>Foto/Print</strong> (Sicoob, Itaú, Bradesco, Caixa, Santander)
              </p>
            </div>
          )}
        </div>
      )}

      {/* Prévia de Conferência antes de gravar */}
      {parsedResult && pendingFile && (
        <div className="p-3 rounded-xl bg-white dark:bg-slate-800/90 border border-indigo-200 dark:border-indigo-700/70 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 truncate">
              <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate">{pendingFile.name}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[9.5px] font-black shrink-0">
              <Sparkles className="w-2.5 h-2.5" />
              {parsedResult.sourceMethod === 'ofx'
                ? 'OFX Oficial'
                : parsedResult.sourceMethod === 'spreadsheet'
                ? 'Planilha'
                : parsedResult.sourceMethod === 'gemini_ai'
                ? 'IA Gemini'
                : 'PDF'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[9.5px] font-black uppercase text-slate-400 mb-0.5">
                Conta Bancária de Destino
              </label>
              {lockedAcc ? (
                <div className="w-full px-2 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-white">
                  🔒 {lockedAcc.name}
                </div>
              ) : (
              <select
                value={targetAccountId}
                onChange={e => setTargetAccountId(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
              >
                {accounts.map(acc => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({fmtCurrency(acc.balance)})
                  </option>
                ))}
                <option value="__create_new__">
                  + Criar nova conta ({parsedResult.detectedBankName || 'Novo Banco'})
                </option>
              </select>
              )}
            </div>

            <div>
              <label className="block text-[9.5px] font-black uppercase text-slate-400 mb-0.5">
                Saldo Extraído ({fmtDateBr(parsedResult.statementDate)})
              </label>
              <input
                type="number"
                step="0.01"
                value={editableBalance}
                onChange={e => setEditableBalance(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg text-xs font-mono font-black border border-indigo-400 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 outline-none"
              />
            </div>
          </div>

          {bankMismatch && (
            <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Atenção: este extrato parece ser do banco {parsedResult?.detectedBankName || 'diferente'} e não da {lockedAcc?.name}. Confira antes de confirmar.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 text-[10.5px]">
            <span className="text-slate-500 dark:text-slate-400">
              Anterior: <strong className="text-slate-700 dark:text-slate-200">{fmtCurrency(previousBalance)}</strong>
            </span>
            <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
            <span
              className={`font-mono font-black ${
                balanceDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {balanceDelta >= 0 ? '+' : ''}
              {fmtCurrency(balanceDelta)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleConfirmSync}
            disabled={isSaving}
            className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Salvando extrato e sincronizando...
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                Confirmar e Sincronizar Saldo
              </>
            )}
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
    </div>
  );
};

export default BankStatementSyncCard;
