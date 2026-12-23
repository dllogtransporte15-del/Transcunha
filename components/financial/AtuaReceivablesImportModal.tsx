import React, { useState, useMemo, useRef } from 'react';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  Search,
  Check,
  Loader2,
  Layers,
  Paperclip,
  Sparkles,
  FileText,
  Trash2,
} from 'lucide-react';
import type { Shipment } from '../../types';
import { getShipmentCte } from '../../utils';
import { formatBrl } from '../../utils/financialCalculations';
import {
  parseAtuaReceivablesPdfFile,
  type AtuaReceivablesParseResult,
  type AtuaReceivableTitle,
} from '../../utils/atuaReceivablesReportParser';
import {
  extractNormalizedCtes,
  normalizeInvoiceLookupKey,
  resolveReceivableDocs,
  type ReceivableInvoiceRecord,
} from '../../services/receivablesCloudService';

interface AtuaReceivablesImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  shipments: Shipment[];
  existingInvoicesMap: Record<string, ReceivableInvoiceRecord>;
  isSyncing: boolean;
  onConfirmImport: (
    selectedTitles: AtuaReceivableTitle[],
    cteToShipmentIds: Map<string, string[]>
  ) => Promise<void>;
}

interface EnrichedPreviewTitle extends AtuaReceivableTitle {
  existingRecord?: ReceivableInvoiceRecord;
  isUpdate: boolean;
  hasExistingPdf: boolean;
  matchedCtes: string[];
  unmatchedCtes: string[];
  matchedShipmentCount: number;
}

export const AtuaReceivablesImportModal: React.FC<AtuaReceivablesImportModalProps> = ({
  isOpen,
  onClose,
  shipments,
  existingInvoicesMap,
  isSyncing,
  onConfirmImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsedFiles, setParsedFiles] = useState<AtuaReceivablesParseResult[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [previewFilter, setPreviewFilter] = useState<'all' | 'a_vencer' | 'vencido' | 'new' | 'update'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Mapa de todos os CT-es existentes na Planilha de Embarques (normalizado -> shipmentIds[])
  const { knownCteSet, cteToShipmentIds } = useMemo(() => {
    const known = new Set<string>();
    const map = new Map<string, string[]>();
    for (const s of shipments || []) {
      const candidates = [getShipmentCte(s), s.cteNumber, (s.documents as any)?.cte_number];
      const addedForShipment = new Set<string>();
      for (const cand of candidates) {
        for (const norm of extractNormalizedCtes(cand)) {
          known.add(norm);
          if (!addedForShipment.has(norm)) {
            addedForShipment.add(norm);
            const list = map.get(norm) || [];
            list.push(s.id);
            map.set(norm, list);
          }
        }
      }
    }
    return { knownCteSet: known, cteToShipmentIds: map };
  }, [shipments]);

  // Índice de faturas já cadastradas em Contas a Receber (para detectar NOVO vs ATUALIZAR)
  const existingByLookupKey = useMemo(() => {
    const map = new Map<string, ReceivableInvoiceRecord>();
    for (const rec of Object.values(existingInvoicesMap || {})) {
      if (!rec) continue;
      const key = normalizeInvoiceLookupKey(rec.invoiceNumber, rec.installment);
      if (key && !map.has(key)) {
        map.set(key, rec);
      }
    }
    return map;
  }, [existingInvoicesMap]);

  // Consolida títulos de todos os PDFs carregados (sem duplicar mesma fatura/parcela)
  const enrichedTitles = useMemo<EnrichedPreviewTitle[]>(() => {
    const dedupMap = new Map<string, AtuaReceivableTitle>();
    for (const pf of parsedFiles) {
      for (const t of pf.titles) {
        const prev = dedupMap.get(t.canonicalKey);
        if (!prev) {
          dedupMap.set(t.canonicalKey, t);
        } else {
          // Mescla CT-es caso o mesmo título apareça nos dois relatórios
          const mergedCtes = Array.from(new Set([...prev.ctes, ...t.ctes]));
          dedupMap.set(t.canonicalKey, {
            ...prev,
            ...t,
            ctes: mergedCtes,
            cteSplitRepairs: Array.from(new Set([...prev.cteSplitRepairs, ...t.cteSplitRepairs])),
          });
        }
      }
    }

    return Array.from(dedupMap.values())
      .map(t => {
        const existingRecord = existingByLookupKey.get(t.canonicalKey);
        const resolvedExisting = existingRecord ? resolveReceivableDocs(existingRecord) : null;
        const hasExistingPdf = Boolean(resolvedExisting?.faturaPdfUrl || resolvedExisting?.boletoPdfUrl);
        const matchedCtes = t.ctes.filter(c => knownCteSet.has(c));
        const unmatchedCtes = t.ctes.filter(c => !knownCteSet.has(c));
        const shipmentSet = new Set<string>();
        matchedCtes.forEach(c => (cteToShipmentIds.get(c) || []).forEach(id => shipmentSet.add(id)));

        return {
          ...t,
          existingRecord,
          isUpdate: Boolean(existingRecord),
          hasExistingPdf,
          matchedCtes,
          unmatchedCtes,
          matchedShipmentCount: shipmentSet.size,
        };
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [parsedFiles, existingByLookupKey, knownCteSet, cteToShipmentIds]);

  const summary = useMemo(() => {
    const aVencerList = enrichedTitles.filter(t => t.computedStatus === 'A RECEBER');
    const vencidosList = enrichedTitles.filter(t => t.computedStatus === 'VENCIDO');
    const newList = enrichedTitles.filter(t => !t.isUpdate);
    const updateList = enrichedTitles.filter(t => t.isUpdate);
    const pendingPdfList = enrichedTitles.filter(t => !t.hasExistingPdf);

    const matchedCteSet = new Set<string>();
    const unmatchedCteSet = new Set<string>();
    let totalRepairs = 0;

    for (const t of enrichedTitles) {
      t.matchedCtes.forEach(c => matchedCteSet.add(c));
      t.unmatchedCtes.forEach(c => unmatchedCteSet.add(c));
      totalRepairs += t.cteSplitRepairs.length;
    }

    const sumVal = (list: EnrichedPreviewTitle[]) =>
      Number(list.reduce((s, t) => s + (t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount), 0).toFixed(2));

    return {
      totalCount: enrichedTitles.length,
      totalSum: sumVal(enrichedTitles),
      aVencerCount: aVencerList.length,
      aVencerSum: sumVal(aVencerList),
      vencidosCount: vencidosList.length,
      vencidosSum: sumVal(vencidosList),
      newCount: newList.length,
      updateCount: updateList.length,
      pendingPdfCount: pendingPdfList.length,
      matchedCtesCount: matchedCteSet.size,
      unmatchedCtesCount: unmatchedCteSet.size,
      totalRepairs,
    };
  }, [enrichedTitles]);

  const filteredPreviewTitles = useMemo(() => {
    return enrichedTitles.filter(t => {
      if (previewFilter === 'a_vencer' && t.computedStatus !== 'A RECEBER') return false;
      if (previewFilter === 'vencido' && t.computedStatus !== 'VENCIDO') return false;
      if (previewFilter === 'new' && t.isUpdate) return false;
      if (previewFilter === 'update' && !t.isUpdate) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const hit =
          t.invoiceDisplayNumber.toLowerCase().includes(q) ||
          t.clientName.toLowerCase().includes(q) ||
          (t.bankNumber && t.bankNumber.toLowerCase().includes(q)) ||
          t.portador.toLowerCase().includes(q) ||
          t.ctes.some(c => c.includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [enrichedTitles, previewFilter, searchQuery]);

  if (!isOpen) return null;

  const handleFilesSelected = async (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return;
    setIsParsing(true);
    setParseError(null);

    try {
      const nextResults: AtuaReceivablesParseResult[] = [];
      const errorsAcc: string[] = [];

      for (const file of Array.from(filesList)) {
        if (!file.name.toLowerCase().endsWith('.pdf')) {
          errorsAcc.push(`"${file.name}" não é um arquivo PDF.`);
          continue;
        }
        try {
          const parsed = await parseAtuaReceivablesPdfFile(file, knownCteSet);
          nextResults.push(parsed);
          if (parsed.errors.length > 0) {
            errorsAcc.push(...parsed.errors);
          }
        } catch (err: any) {
          errorsAcc.push(err?.message || `Falha ao ler "${file.name}".`);
        }
      }

      if (nextResults.length > 0) {
        setParsedFiles(prev => {
          const byName = new Map(prev.map(p => [p.fileName, p]));
          nextResults.forEach(r => byName.set(r.fileName, r));
          const merged = Array.from(byName.values());
          // Seleciona automaticamente todos os novos títulos lidos
          const nextSelected = new Set(selectedKeys);
          merged.forEach(m => m.titles.forEach(t => nextSelected.add(t.canonicalKey)));
          setSelectedKeys(nextSelected);
          return merged;
        });
      }

      if (errorsAcc.length > 0) {
        setParseError(errorsAcc.join(' | '));
      }
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveFile = (fileName: string) => {
    setParsedFiles(prev => {
      const remaining = prev.filter(p => p.fileName !== fileName);
      const validKeys = new Set<string>();
      remaining.forEach(r => r.titles.forEach(t => validKeys.add(t.canonicalKey)));
      setSelectedKeys(validKeys);
      return remaining;
    });
  };

  const toggleSelectOne = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const allFilteredSelected =
      filteredPreviewTitles.length > 0 &&
      filteredPreviewTitles.every(t => selectedKeys.has(t.canonicalKey));
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        filteredPreviewTitles.forEach(t => next.delete(t.canonicalKey));
      } else {
        filteredPreviewTitles.forEach(t => next.add(t.canonicalKey));
      }
      return next;
    });
  };

  const selectedTitlesList = enrichedTitles.filter(t => selectedKeys.has(t.canonicalKey));
  const selectedTotalAmount = Number(
    selectedTitlesList.reduce((s, t) => s + (t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount), 0).toFixed(2)
  );

  const handleConfirm = async () => {
    if (selectedTitlesList.length === 0 || isSyncing) return;
    await onConfirmImport(selectedTitlesList, cteToShipmentIds);
    setParsedFiles([]);
    setSelectedKeys(new Set());
    setParseError(null);
    setSearchQuery('');
    setPreviewFilter('all');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-6xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* HEADER */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-50 via-white to-sky-50 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-600/30">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Importar Relatório Atua — Títulos de Crédito (Analítico)
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  Vínculo 1:N Automático
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Suba os PDFs <strong>A Vencer</strong> e/ou <strong>Vencidos</strong> do Atua para sincronizar Contas a Receber e propagar status, vencimento e PDFs para todos os CT-es da Planilha.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSyncing}
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* CONTEÚDO PRINCIPAL */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* ÁREA DE UPLOAD (1 OU AMBOS OS PDFs) */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <label className="flex-1 flex items-center justify-center gap-3 p-4 border-2 border-dashed border-indigo-300 dark:border-indigo-700/80 hover:border-indigo-500 rounded-2xl cursor-pointer bg-indigo-50/40 dark:bg-indigo-950/20 transition-all">
              {isParsing ? (
                <Loader2 className="w-6 h-6 text-indigo-600 animate-spin shrink-0" />
              ) : (
                <UploadCloud className="w-6 h-6 text-indigo-600 dark:text-indigo-400 shrink-0" />
              )}
              <div className="text-left">
                <span className="block text-xs sm:text-sm font-black text-indigo-900 dark:text-indigo-200">
                  {isParsing
                    ? 'Analisando PDF(s) do Atua...'
                    : parsedFiles.length > 0
                    ? 'Adicionar outro PDF do Atua (ex: Vencidos ou A Vencer)'
                    : 'Selecionar PDF(s) do Atua — A Vencer e/ou Vencidos'}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Você pode selecionar os 2 arquivos PDF juntos de uma vez • Upsert inteligente preserva PDFs já anexados
                </span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                onChange={(e) => handleFilesSelected(e.target.files)}
                className="hidden"
              />
            </label>
          </div>

          {/* LISTA DE ARQUIVOS CARREGADOS */}
          {parsedFiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {parsedFiles.map(pf => (
                <div
                  key={pf.fileName}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="font-bold text-slate-800 dark:text-slate-100 max-w-[220px] truncate" title={pf.fileName}>
                    {pf.fileName}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-black uppercase ${
                    pf.reportType === 'vencido'
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                      : pf.reportType === 'a_vencer'
                      ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                      : 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300'
                  }`}>
                    {pf.reportType === 'vencido' ? 'Vencidos' : pf.reportType === 'a_vencer' ? 'A Vencer' : 'Misto'}
                  </span>
                  <span className="font-mono font-bold text-slate-600 dark:text-slate-300">
                    {pf.titles.length} títulos • {formatBrl(pf.totalBalanceAmount)}
                  </span>
                  {pf.reportedFooterAmount && Math.abs(pf.reportedFooterAmount - pf.totalBalanceAmount) <= 0.05 && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400" title="Soma bateu centavo por centavo com o rodapé do Atua">
                      <CheckCircle2 className="w-3 h-3" />
                      Rodapé OK
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRemoveFile(pf.fileName)}
                    className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Remover arquivo da prévia"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* ERROS / AVISOS DE LEITURA */}
          {parseError && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {parsedFiles.some(pf => pf.warnings.length > 0) && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {parsedFiles.flatMap(pf => pf.warnings).map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            </div>
          )}

          {/* CARDS DE CONFERÊNCIA CENTAVO A CENTAVO */}
          {enrichedTitles.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-300 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    A Vencer ({summary.aVencerCount} títulos)
                  </span>
                  <div className="text-lg font-black text-sky-700 dark:text-sky-300 mt-1 font-mono">
                    {formatBrl(summary.aVencerSum)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Vencidos ({summary.vencidosCount} títulos)
                  </span>
                  <div className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 font-mono">
                    {formatBrl(summary.vencidosSum)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5" />
                    Total Geral ({summary.totalCount} títulos)
                  </span>
                  <div className="text-lg font-black text-indigo-700 dark:text-indigo-300 mt-1 font-mono">
                    {formatBrl(summary.totalSum)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Novos / Atualizar:</span>
                    <span className="font-black text-slate-800 dark:text-white">
                      <span className="text-emerald-600 dark:text-emerald-400">{summary.newCount} novos</span>
                      {' • '}
                      <span className="text-indigo-600 dark:text-indigo-400">{summary.updateCount} atual.</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">CT-es na Planilha:</span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400">
                      {summary.matchedCtesCount} encontrados
                      {summary.unmatchedCtesCount > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold"> ({summary.unmatchedCtesCount} fora)</span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Pendentes de PDF:</span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      {summary.pendingPdfCount} título(s)
                    </span>
                  </div>
                </div>
              </div>

              {summary.totalRepairs > 0 && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>
                    {summary.totalRepairs} número(s) de CT-e colados por quebra de linha do PDF foram corrigidos automaticamente validando contra os CT-es do banco.
                  </span>
                </div>
              )}

              {/* FILTROS DA PRÉVIA */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: 'all', label: `Todos (${summary.totalCount})` },
                    { id: 'a_vencer', label: `A Vencer (${summary.aVencerCount})` },
                    { id: 'vencido', label: `Vencidos (${summary.vencidosCount})` },
                    { id: 'new', label: `Novos (${summary.newCount})` },
                    { id: 'update', label: `Atualizar (${summary.updateCount})` },
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewFilter(tab.id as any)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        previewFilter === tab.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar fatura, cliente ou CT-e..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* TABELA DE PRÉVIA E CONCILIAÇÃO */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 text-center w-9">
                          <input
                            type="checkbox"
                            checked={
                              filteredPreviewTitles.length > 0 &&
                              filteredPreviewTitles.every(t => selectedKeys.has(t.canonicalKey))
                            }
                            onChange={toggleSelectAllFiltered}
                            className="rounded cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-3">Fatura / Banco</th>
                        <th className="py-2.5 px-3">Vencimento</th>
                        <th className="py-2.5 px-3">Cliente / Modalidade</th>
                        <th className="py-2.5 px-3 text-right">Valor</th>
                        <th className="py-2.5 px-3">CT-es Vinculados (1:N)</th>
                        <th className="py-2.5 px-3 text-center">Conciliação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredPreviewTitles.map(t => {
                        const isChecked = selectedKeys.has(t.canonicalKey);
                        const isOverdue = t.computedStatus === 'VENCIDO';
                        const val = t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount;

                        return (
                          <tr
                            key={t.canonicalKey}
                            onClick={() => toggleSelectOne(t.canonicalKey)}
                            className={`cursor-pointer transition-colors ${
                              isChecked
                                ? 'bg-white dark:bg-slate-900 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20'
                                : 'bg-slate-50/70 dark:bg-slate-950/50 opacity-55'
                            }`}
                          >
                            <td className="py-2.5 px-3 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectOne(t.canonicalKey)}
                                className="rounded cursor-pointer"
                              />
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="font-mono font-black text-purple-700 dark:text-purple-300 block">
                                {t.invoiceDisplayNumber}
                              </span>
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                                <span>Parc. {t.installment || '1/1'}</span>
                                {t.bankNumber && (
                                  <span className="font-mono text-slate-500 dark:text-slate-400">
                                    • {t.bankNumber}
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`font-bold block ${isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                {new Date(t.dueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                              </span>
                              <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                isOverdue
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                  : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                              }`}>
                                {t.computedStatus}
                              </span>
                            </td>

                            <td className="py-2.5 px-3">
                              <span className="font-bold text-slate-900 dark:text-white block max-w-[230px] truncate" title={t.clientName}>
                                {t.clientName}
                              </span>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                  t.modality === 'DEPÓSITO / TRANSFERÊNCIA'
                                    ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300'
                                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                }`}>
                                  {t.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : t.modality}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">{t.portador}</span>
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className="font-mono font-black text-slate-900 dark:text-white">
                                {formatBrl(val)}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 max-w-[260px]">
                              {t.ctes.length === 0 ? (
                                <span className="text-[10px] italic text-slate-400">Sem CT-es informados</span>
                              ) : (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap gap-1">
                                    {t.ctes.slice(0, 12).map(cte => {
                                      const found = knownCteSet.has(cte);
                                      return (
                                        <span
                                          key={cte}
                                          title={found ? `CT-e ${cte} localizado na Planilha de Embarques` : `CT-e ${cte} ainda não localizado na Planilha`}
                                          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${
                                            found
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                              : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                                          }`}
                                        >
                                          {cte}
                                        </span>
                                      );
                                    })}
                                    {t.ctes.length > 12 && (
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold text-[10px]">
                                        +{t.ctes.length - 12} CT-es
                                      </span>
                                    )}
                                  </div>
                                  {t.cteSplitRepairs.length > 0 && (
                                    <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-semibold block">
                                      Auto-corrigido: {t.cteSplitRepairs.join('; ')}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <div className="flex flex-col items-center gap-1">
                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                  t.isUpdate
                                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                }`}>
                                  {t.isUpdate ? 'Atualizar' : 'Novo Título'}
                                </span>
                                {t.hasExistingPdf ? (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                                    <Paperclip className="w-2.5 h-2.5" />
                                    PDF preservado
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-400">
                                    Pendente PDF
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* RODAPÉ */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {selectedTitlesList.length > 0 ? (
              <span>
                <strong>{selectedTitlesList.length}</strong> título(s) selecionado(s) • Total a sincronizar:{' '}
                <strong className="font-mono text-indigo-700 dark:text-indigo-300">{formatBrl(selectedTotalAmount)}</strong>
              </span>
            ) : (
              <span>Selecione 1 ou mais PDFs do Atua (A Vencer / Vencidos) para iniciar a conferência.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSyncing}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={selectedTitlesList.length === 0 || isSyncing}
              onClick={handleConfirm}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-md shadow-indigo-600/30 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSyncing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sincronizando na nuvem...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Confirmar e Sincronizar ({selectedTitlesList.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
