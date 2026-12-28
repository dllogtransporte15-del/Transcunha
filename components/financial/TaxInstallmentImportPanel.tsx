import React, { useState, useMemo, useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Link2,
  PlusCircle,
  ShieldCheck,
  Lock,
  Paperclip,
  ChevronDown,
  ChevronUp,
  Sparkles,
  RotateCcw,
  Calendar,
  Landmark,
} from 'lucide-react';
import type { FinancialTransaction, TaxInstallment, User } from '../../types';
import {
  parseTaxInstallmentsExcelFile,
  type TaxInstallmentsParseResult,
} from '../../utils/taxInstallmentImportParser';
import {
  buildTaxInstallmentImportPreview,
  applyTaxInstallmentsImport,
  type TaxInstallmentApplyResult,
  type TaxInstallmentDryRunAction,
} from '../../services/taxTransactionService';
import { formatBrl } from '../../utils/financialCalculations';

interface TaxInstallmentImportPanelProps {
  existingTransactions: FinancialTransaction[];
  existingInstallments: TaxInstallment[];
  currentUser?: User | null;
  onSuccess: (result: TaxInstallmentApplyResult) => void;
  onClose: () => void;
}

type PreviewFilterMode = 'all' | 'merge_link' | 'insert_new' | 'already_linked' | 'selic_hints';

const fmtDateBr = (ymd?: string) => {
  if (!ymd) return '-';
  const clean = ymd.slice(0, 10);
  if (!clean.includes('-')) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};

export const TaxInstallmentImportPanel: React.FC<TaxInstallmentImportPanelProps> = ({
  existingTransactions,
  existingInstallments,
  currentUser,
  onSuccess,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<TaxInstallmentsParseResult | null>(null);
  const [manualMergeOverrides, setManualMergeOverrides] = useState<Record<string, string>>({});
  const [expandedProtocols, setExpandedProtocols] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<PreviewFilterMode>('all');

  const preview = useMemo(() => {
    if (!parsedResult) return null;
    return buildTaxInstallmentImportPreview(
      parsedResult,
      existingTransactions,
      existingInstallments,
      manualMergeOverrides
    );
  }, [parsedResult, existingTransactions, existingInstallments, manualMergeOverrides]);

  const handleFileSelected = async (file?: File | null) => {
    if (!file) return;
    setIsParsing(true);
    setParseError(null);
    setManualMergeOverrides({});
    setFilterMode('all');
    try {
      const result = await parseTaxInstallmentsExcelFile(file);
      if (result.errors.length > 0 && result.agreements.length === 0) {
        setParseError(result.errors.join(' '));
        setParsedResult(null);
      } else {
        setParsedResult(result);
        // Expande automaticamente acordos que tenham vínculos (merge) ou alertas SELIC
        const autoPreview = buildTaxInstallmentImportPreview(
          result,
          existingTransactions,
          existingInstallments,
          {}
        );
        const toExpand = new Set<string>();
        autoPreview.agreements.forEach(a => {
          if (a.mergeLinkCount > 0 || a.selicHintsCount > 0) {
            toExpand.add(a.agreement.protocolNumber);
          }
        });
        if (toExpand.size === 0 && autoPreview.agreements[0]) {
          toExpand.add(autoPreview.agreements[0].agreement.protocolNumber);
        }
        setExpandedProtocols(toExpand);
      }
    } catch (err: any) {
      console.error('[TaxInstallmentImportPanel] Erro ao ler planilha:', err);
      setParseError(err?.message || 'Não foi possível ler o arquivo Excel informado.');
      setParsedResult(null);
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  };

  const toggleExpand = (protocolNumber: string) => {
    setExpandedProtocols(prev => {
      const next = new Set(prev);
      if (next.has(protocolNumber)) next.delete(protocolNumber);
      else next.add(protocolNumber);
      return next;
    });
  };

  const toggleManualSelicMerge = (dedupKey: string, txId: string) => {
    setManualMergeOverrides(prev => {
      const next = { ...prev };
      if (next[dedupKey] === txId) {
        delete next[dedupKey];
      } else {
        next[dedupKey] = txId;
      }
      return next;
    });
  };

  const handleConfirmApply = async () => {
    if (!parsedResult || !preview) return;
    setIsApplying(true);
    setParseError(null);
    try {
      const result = await applyTaxInstallmentsImport({
        parsed: parsedResult,
        manualMergeOverrides,
        currentUser,
      });
      if (!result.success) {
        setParseError(result.error || 'Falha ao gravar parcelamentos no Supabase.');
        return;
      }
      onSuccess(result);
      onClose();
    } catch (err: any) {
      setParseError(err?.message || 'Erro inesperado ao sincronizar parcelamentos.');
    } finally {
      setIsApplying(false);
    }
  };

  const actionBadge = (action: TaxInstallmentDryRunAction, isPaid: boolean) => {
    if (action === 'merge_link') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
          <Link2 className="w-3 h-3" />
          Vincular (Merge)
        </span>
      );
    }
    if (action === 'already_linked') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
          <ShieldCheck className="w-3 h-3 text-slate-400" />
          Já Sincronizada
        </span>
      );
    }
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black border ${
          isPaid
            ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border-blue-300 dark:border-blue-700'
            : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700'
        }`}
      >
        <PlusCircle className="w-3 h-3" />
        Nova ({isPaid ? 'PAGA' : 'PENDENTE'})
      </span>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {/* Dropzone de Upload da Planilha */}
        <div
          onDragOver={e => e.preventDefault()}
          onDrop={handleDrop}
          onClick={() => !isParsing && fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-3xl p-5 text-center cursor-pointer transition-all group ${
            parsedResult
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/15 hover:border-emerald-500'
              : 'border-purple-300 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/20 hover:border-purple-500'
          }`}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={e => void handleFileSelected(e.target.files?.[0])}
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="hidden"
          />
          <div className="flex flex-col items-center gap-2">
            {isParsing ? (
              <Loader2 className="w-9 h-9 text-purple-600 animate-spin" />
            ) : (
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-purple-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-purple-600/25 group-hover:scale-105 transition-transform">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
            )}
            <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
              {parsedResult
                ? `Planilha carregada: ${parsedResult.fileName} (clique para trocar)`
                : 'Arraste a planilha "Parcelamentos transcunha.xlsx" ou clique para selecionar'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
              Lê automaticamente todas as abas de <strong>Parcelamentos Federais</strong> (Demonstrativo das Parcelas) e <strong>Parcelamento ICMS</strong> em modo <strong>Dry-Run (Pré-Visualização)</strong> com regra anti-duplicidade.
            </p>
          </div>
        </div>

        {/* Erro de Leitura */}
        {parseError && (
          <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 flex items-start gap-3 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold block">Erro na importação</strong>
              <span>{parseError}</span>
            </div>
          </div>
        )}

        {/* Pré-Visualização Dry-Run */}
        {preview && (
          <div className="space-y-4">
            {/* Banner Dry-Run */}
            <div className="px-4 py-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  <strong>Modo Pré-Visualização (Dry-Run):</strong> nenhum registro foi gravado ainda. Ao confirmar, <strong>100% do histórico</strong> (acordos, parcelas pagas, em atraso e futuras) será <strong>salvo permanentemente no banco Supabase</strong> sem duplicidade e preservando anexos existentes.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setParsedResult(null);
                  setManualMergeOverrides({});
                  setParseError(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-rose-600 border border-amber-200 dark:border-slate-700 font-bold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Limpar
              </button>
            </div>

            {/* KPIs do Dry-Run (Ações Anti-Duplicidade) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                  Acordos / Parcelas
                </span>
                <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
                  {preview.totals.agreementsCount} acordos
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {preview.totals.totalParcels} parcelas lidas ({preview.totals.newAgreementsCount} novo(s), {preview.totals.updatedAgreementsCount} atualiz.)
                </span>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                  <Link2 className="w-3 h-3" />
                  Merge Inteligente (UPDATE)
                </span>
                <div className="text-xl font-black text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {preview.totals.mergeLinkCount} guia(s)
                </div>
                <span className="text-[11px] text-emerald-700/80 dark:text-emerald-400 block">
                  {preview.totals.preservedOfxCount} Auditado OFX • {preview.totals.preservedReceiptCount} c/ comprovante preservados
                </span>
              </div>

              <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                  <PlusCircle className="w-3 h-3" />
                  Novas Guias (INSERT)
                </span>
                <div className="text-xl font-black text-indigo-700 dark:text-indigo-300 mt-0.5">
                  {preview.totals.insertNewCount} guia(s)
                </div>
                <span className="text-[11px] text-indigo-700/80 dark:text-indigo-400 block">
                  {preview.totals.insertNewPaidCount} quitadas (PAGO) • {preview.totals.insertNewPendingCount} futuras (PENDENTE)
                </span>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-slate-400" />
                  Já Sincronizadas (dedup_key)
                </span>
                <div className="text-xl font-black text-slate-700 dark:text-slate-200 mt-0.5">
                  {preview.totals.alreadyLinkedCount} ignorada(s)
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  Idempotência garantida • zero duplicidade
                </span>
              </div>
            </div>

            {/* Resumo Financeiro Consolidado da Planilha */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-2xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white border border-indigo-800/60">
              <div>
                <span className="text-[10px] uppercase font-bold text-indigo-200/80 block">Valor Originário (Saldo Consol.)</span>
                <strong className="text-base font-black font-mono text-white">{formatBrl(preview.totals.originalAmount)}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-amber-200/80 block">Total de Juros</span>
                <strong className="text-base font-black font-mono text-amber-300">{formatBrl(preview.totals.interestAmount)}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-rose-200/80 block">Saldo Devedor Total</span>
                <strong className="text-base font-black font-mono text-rose-300">{formatBrl(preview.totals.remainingBalance)}</strong>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-emerald-200/80 block">Previsão Mensal (Atualizada)</span>
                <strong className="text-base font-black font-mono text-emerald-300">{formatBrl(preview.totals.monthlyForecastAmount)}</strong>
                <span className="text-[10px] text-slate-300 block">
                  ICMS: {formatBrl(preview.totals.icmsMonthlyForecast)} • Fed.: {formatBrl(preview.totals.federalMonthlyForecast)}
                </span>
              </div>
            </div>

            {/* Avisos opcionais sobre possíveis guias atualizadas pela SELIC */}
            {preview.totals.selicHintsCount > 0 && (
              <div className="p-3.5 rounded-2xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 flex items-start gap-2.5 text-xs text-blue-900 dark:text-blue-200">
                <AlertTriangle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <strong className="font-bold">
                    {preview.totals.selicHintsCount} parcela(s) têm uma guia semelhante já lançada no mesmo mês com variação de juros SELIC (&gt; R$ 0,05):
                  </strong>{' '}
                  pela regra padrão (± R$ 0,05) elas serão inseridas como novas, mas você pode clicar em <strong>&quot;Alertas SELIC&quot;</strong> abaixo e optar por vinculá-las manualmente se forem a mesma guia já emitida.
                </div>
              </div>
            )}

            {/* Filtros de visualização do Dry-Run */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Todas as Parcelas (${preview.totals.totalParcels})` },
                  { id: 'merge_link', label: `Vínculos Merge (${preview.totals.mergeLinkCount})` },
                  { id: 'insert_new', label: `Novas Guias (${preview.totals.insertNewCount})` },
                  { id: 'already_linked', label: `Já Sincronizadas (${preview.totals.alreadyLinkedCount})` },
                  ...(preview.totals.selicHintsCount > 0
                    ? [{ id: 'selic_hints', label: `Alertas SELIC (${preview.totals.selicHintsCount})` }]
                    : []),
                ] as Array<{ id: PreviewFilterMode; label: string }>
              ).map(chip => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilterMode(chip.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    filterMode === chip.id
                      ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Lista de Acordos e Parcelas */}
            <div className="space-y-3">
              {preview.agreements.map(agr => {
                const isExpanded = expandedProtocols.has(agr.agreement.protocolNumber);
                const visibleParcels = agr.parcels.filter(item => {
                  if (filterMode === 'all') return true;
                  if (filterMode === 'selic_hints') return Boolean(item.possibleSelicMatch || manualMergeOverrides[item.parcel.dedupKey]);
                  return item.action === filterMode;
                });

                if (filterMode !== 'all' && visibleParcels.length === 0) return null;

                const pctPaid =
                  agr.agreement.totalInstallments > 0
                    ? Math.round((agr.agreement.paidInstallments / agr.agreement.totalInstallments) * 100)
                    : 0;

                return (
                  <div
                    key={agr.agreement.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 overflow-hidden shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => toggleExpand(agr.agreement.protocolNumber)}
                      className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border shrink-0 ${
                            agr.agreement.category === 'ICMS'
                              ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border-purple-300 dark:border-purple-700'
                              : 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border-blue-300 dark:border-blue-700'
                          }`}
                        >
                          {agr.agreement.category}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-black font-mono text-slate-900 dark:text-white">
                              {agr.agreement.protocolNumber}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                              {agr.agreement.paidInstallments}/{agr.agreement.totalInstallments} pagas ({pctPaid}%)
                            </span>
                            {agr.agreement.taxesIncluded.length > 0 && (
                              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                {agr.agreement.taxesIncluded.join(', ')}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 flex-wrap text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            <span>Originário: <strong className="font-mono text-slate-700 dark:text-slate-200">{formatBrl(agr.agreement.originalAmount)}</strong></span>
                            <span>Juros: <strong className="font-mono text-amber-600 dark:text-amber-400">{formatBrl(agr.agreement.interestAmount)}</strong></span>
                            <span>Saldo: <strong className="font-mono text-rose-600 dark:text-rose-400">{formatBrl(agr.agreement.remainingBalance)}</strong></span>
                            <span>Mensal: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{formatBrl(agr.agreement.monthlyForecastAmount)}</strong></span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {agr.mergeLinkCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                            {agr.mergeLinkCount} merge
                          </span>
                        )}
                        {agr.insertNewPaidCount + agr.insertNewPendingCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700">
                            +{agr.insertNewPaidCount + agr.insertNewPendingCount} nova(s)
                          </span>
                        )}
                        {agr.alreadyLinkedCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                            {agr.alreadyLinkedCount} já import.
                          </span>
                        )}
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-100 dark:border-slate-700/80 overflow-x-auto max-h-80 overflow-y-auto">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 uppercase font-bold border-b border-slate-200 dark:border-slate-700">
                            <tr>
                              <th className="py-2 px-3">Parcela</th>
                              <th className="py-2 px-3">Vencimento</th>
                              <th className="py-2 px-3 text-right">Valor</th>
                              <th className="py-2 px-3 text-center">Planilha</th>
                              <th className="py-2 px-3 text-center">Ação Dry-Run</th>
                              <th className="py-2 px-3">Detalhes / Vínculo Existente</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                            {visibleParcels.map(item => {
                              const p = item.parcel;
                              const isManualOverride = Boolean(manualMergeOverrides[p.dedupKey]);
                              return (
                                <tr key={p.dedupKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/60">
                                  <td className="py-2 px-3 font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                    Parc. {p.installmentNumber}/{p.totalInstallments}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                                    <span className="inline-flex items-center gap-1">
                                      <Calendar className="w-3 h-3 text-slate-400" />
                                      {fmtDateBr(p.dueDate)}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                    {formatBrl(p.amount)}
                                  </td>
                                  <td className="py-2 px-3 text-center whitespace-nowrap">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        p.isPaid
                                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                      }`}
                                    >
                                      {p.statusRaw}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-center whitespace-nowrap">
                                    {actionBadge(item.action, p.isPaid)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                                    {item.matchedTx ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[200px]" title={item.matchedTx.description}>
                                          {item.matchedTx.description}
                                        </span>
                                        <span className="font-mono text-[10px] text-slate-500">
                                          ({formatBrl(item.matchedTx.amount)} • {fmtDateBr(item.matchedTx.dueDate)})
                                        </span>
                                        {item.matchedTx.isPaid && (
                                          <span className="px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-black">
                                            PAGO preservado
                                          </span>
                                        )}
                                        {item.matchedTx.hasReceipt && (
                                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 text-[9.5px] font-black">
                                            <Paperclip className="w-2.5 h-2.5" /> Comprovante
                                          </span>
                                        )}
                                        {item.matchedTx.isReconciled && (
                                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[9.5px] font-black">
                                            <Lock className="w-2.5 h-2.5" /> Auditado OFX
                                          </span>
                                        )}
                                        {isManualOverride && (
                                          <button
                                            type="button"
                                            onClick={() => toggleManualSelicMerge(p.dedupKey, item.matchedTx!.id)}
                                            className="text-[10px] font-bold text-rose-500 hover:underline cursor-pointer"
                                          >
                                            Desfazer vínculo
                                          </button>
                                        )}
                                      </div>
                                    ) : item.possibleSelicMatch ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-amber-700 dark:text-amber-300 font-semibold">
                                          Guia semelhante no mês: &quot;{item.possibleSelicMatch.description}&quot; ({formatBrl(item.possibleSelicMatch.amount)}, Δ {formatBrl(item.possibleSelicMatch.amountDiff)})
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => toggleManualSelicMerge(p.dedupKey, item.possibleSelicMatch!.id)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 border border-amber-400/50 text-[10px] font-black cursor-pointer"
                                        >
                                          <Link2 className="w-3 h-3" />
                                          Vincular a esta guia (SELIC)
                                        </button>
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">{item.reason}</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Rodapé de Confirmação */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
        <button
          type="button"
          onClick={onClose}
          disabled={isApplying}
          className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
        >
          Cancelar
        </button>

        <div className="flex items-center gap-3">
          {preview && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
              <strong className="text-emerald-600 dark:text-emerald-400">{preview.totals.mergeLinkCount}</strong> vínculo(s) •{' '}
              <strong className="text-indigo-600 dark:text-indigo-400">{preview.totals.insertNewCount}</strong> nova(s) •{' '}
              <strong>{preview.totals.alreadyLinkedCount}</strong> já sincronizada(s)
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleConfirmApply()}
            disabled={!preview || isApplying || preview.agreements.length === 0}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white shadow-lg shadow-purple-600/25 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
          >
            {isApplying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Sincronizando com Supabase...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {preview && preview.totals.mergeLinkCount === 0 && preview.totals.insertNewCount === 0
                    ? 'Atualizar Resumo dos Acordos (0 Duplicidades)'
                    : `Confirmar Importação (${preview ? preview.totals.mergeLinkCount + preview.totals.insertNewCount : 0} alterações)`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
