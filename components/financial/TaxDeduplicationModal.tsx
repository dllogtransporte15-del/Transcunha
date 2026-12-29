import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Loader2,
  Lock,
  ExternalLink,
  ShieldCheck,
  Calendar,
  Layers,
  CheckSquare,
  Square,
  FileText,
} from 'lucide-react';
import type { TaxDeduplicationSummary } from '../../utils/taxDeduplication';
import { formatBrl } from '../../utils/financialCalculations';
import { openDocumentInNewTab } from '../../utils/documentViewer';

interface TaxDeduplicationModalProps {
  isOpen: boolean;
  onClose: () => void;
  summary: TaxDeduplicationSummary;
  onConfirmDelete: (ids: string[]) => Promise<void>;
}

function formatDateBr(ymd?: string): string {
  if (!ymd) return '-';
  const clean = String(ymd).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-');
    return `${d}/${m}/${y}`;
  }
  return clean;
}

function formatDateTimeBr(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const TaxDeduplicationModal: React.FC<TaxDeduplicationModalProps> = ({
  isOpen,
  onClose,
  summary,
  onConfirmDelete,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allRemovableIds = useMemo(() => {
    const ids: string[] = [];
    summary.groups.forEach(group => {
      group.duplicates.forEach(dup => {
        if (!dup.isProtectedOfx) {
          ids.push(dup.transaction.id);
        }
      });
    });
    return ids;
  }, [summary]);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(new Set(allRemovableIds));
      setErrorMsg(null);
      setIsDeleting(false);
    }
  }, [isOpen, allRemovableIds]);

  const selectedAmount = useMemo(() => {
    let sum = 0;
    summary.groups.forEach(group => {
      group.duplicates.forEach(dup => {
        if (selectedIds.has(dup.transaction.id)) {
          sum += Number(dup.transaction.amount || 0);
        }
      });
    });
    return Number(sum.toFixed(2));
  }, [summary, selectedIds]);

  if (!isOpen || typeof document === 'undefined') return null;

  const toggleId = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === allRemovableIds.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allRemovableIds));
    }
  };

  const handleConfirm = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setIsDeleting(true);
    setErrorMsg(null);
    try {
      await onConfirmDelete(ids);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao excluir lançamentos duplicados no Supabase.');
    } finally {
      setIsDeleting(false);
    }
  };

  const statusBadgeClass = (st: string) => {
    if (st === 'Pago') {
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
    }
    if (st === 'Atrasado') {
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    }
    if (st === 'Parcelado') {
      return 'bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300 border-violet-300 dark:border-violet-800';
    }
    return 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-300 dark:border-amber-800';
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700/80 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-400/40 shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                Desfragmentar Lançamentos Duplicados
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                  Pré-visualização (Dry-Run)
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Chave de detecção: <strong>mesma descrição / código de receita + mesmo vencimento + mesmo valor principal/total + mesmo status</strong>. O registro mais completo (Auditado OFX, Comprovante ou Parcelamento) é sempre preservado.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Barra de Resumo */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 px-6 py-4 bg-slate-50/40 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Grupos com Duplicidade
            </span>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5 font-mono">
              {summary.totalGroups}
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-amber-200 dark:border-amber-800/60">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Cópias Marcadas p/ Exclusão
            </span>
            <div className="text-xl font-black text-amber-600 dark:text-amber-400 mt-0.5 font-mono">
              {selectedIds.size}{' '}
              <span className="text-xs font-semibold text-slate-400">
                / {summary.totalDuplicates} detectada(s)
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-rose-200 dark:border-rose-800/60">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Valor Duplicado a Limpar
            </span>
            <div className="text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5 font-mono">
              {formatBrl(selectedAmount)}
            </div>
          </div>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {errorMsg && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {summary.totalGroups === 0 ? (
            <div className="py-12 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200 dark:border-emerald-800">
                <ShieldCheck className="w-8 h-8" />
              </div>
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Base 100% Limpa — Nenhum Lançamento Duplicado Encontrado!
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Todas as guias de Impostos & Tributos analisadas possuem combinação única de descrição/código de receita, vencimento, valor e status.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Revise abaixo cada grupo. Desmarque qualquer cópia que prefira manter antes de confirmar.
                </span>
                {allRemovableIds.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
                  >
                    {selectedIds.size === allRemovableIds.length ? (
                      <>
                        <Square className="w-3.5 h-3.5" />
                        <span>Desmarcar Todas</span>
                      </>
                    ) : (
                      <>
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>Selecionar Todas ({allRemovableIds.length})</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="space-y-3.5">
                {summary.groups.map((group, gIdx) => (
                  <div
                    key={group.groupKey}
                    className="rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-800/40 overflow-hidden"
                  >
                    {/* Cabeçalho do Grupo */}
                    <div className="px-4 py-3 bg-slate-100/80 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="text-[10.5px] font-black font-mono px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                          #{gIdx + 1}
                        </span>
                        <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                          {group.label}
                        </span>
                        {group.taxCode && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                            Cód. {group.taxCode}
                          </span>
                        )}
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadgeClass(group.effectiveStatus)}`}>
                          {group.effectiveStatus}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-xs shrink-0">
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-semibold">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Venc.: {formatDateBr(group.dueDate)}</span>
                        </span>
                        <span className="font-mono font-black text-purple-600 dark:text-purple-400">
                          {formatBrl(group.amount)}
                        </span>
                        <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                          +{group.duplicates.length} cópia(s)
                        </span>
                      </div>
                    </div>

                    <div className="p-3 space-y-2">
                      {/* Registro Principal a MANTER */}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-600 text-white">
                                Manter (Principal)
                              </span>
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                                {group.keep.transaction.supplierOrClientName || 'Órgão Arrecadador'}
                              </span>
                              {group.keep.transaction.taxPeriod && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                  PA: {group.keep.transaction.taxPeriod}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              {group.keep.reasons.map(reason => (
                                <span
                                  key={reason}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200"
                                >
                                  {reason}
                                </span>
                              ))}
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                Criado em: {formatDateTimeBr(group.keep.transaction.createdAt)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {(group.keep.transaction.attachmentUrl || group.keep.transaction.attachments?.[0]?.url) && (
                          <button
                            type="button"
                            onClick={() => {
                              const url =
                                group.keep.transaction.attachmentUrl ||
                                group.keep.transaction.attachments?.[0]?.url;
                              if (url) openDocumentInNewTab(url, group.keep.transaction.description);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100/60 cursor-pointer shrink-0"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Ver PDF</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>

                      {/* Cópias Duplicadas para REMOVER */}
                      {group.duplicates.map((dup, dIdx) => {
                        const isChecked = selectedIds.has(dup.transaction.id);
                        const docUrl =
                          dup.transaction.attachmentUrl || dup.transaction.attachments?.[0]?.url;
                        return (
                          <div
                            key={dup.transaction.id}
                            className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border transition-colors ${
                              dup.isProtectedOfx
                                ? 'bg-slate-100 dark:bg-slate-900/70 border-slate-300 dark:border-slate-700 opacity-75'
                                : isChecked
                                ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/80'
                                : 'bg-white dark:bg-slate-900/40 border-slate-200 dark:border-slate-700/70'
                            }`}
                          >
                            <label
                              className={`flex items-start gap-2.5 min-w-0 flex-1 ${
                                dup.isProtectedOfx ? 'cursor-not-allowed' : 'cursor-pointer'
                              }`}
                            >
                              {dup.isProtectedOfx ? (
                                <Lock className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleId(dup.transaction.id)}
                                  className="mt-0.5 w-4 h-4 rounded border-rose-400 text-rose-600 focus:ring-rose-500 cursor-pointer shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-rose-600 text-white">
                                    Cópia #{dIdx + 1}
                                  </span>
                                  {dup.isProtectedOfx && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                                      Bloqueada (Auditado OFX)
                                    </span>
                                  )}
                                  {dup.transaction.installmentNumber && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300">
                                      <Layers className="w-2.5 h-2.5" />
                                      Parc. {dup.transaction.installmentNumber}/{dup.transaction.installmentTotal || '?'}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                                    {dup.transaction.supplierOrClientName || 'Órgão Arrecadador'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap mt-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                                  <span className="font-mono">
                                    Criado em: {formatDateTimeBr(dup.transaction.createdAt)}
                                  </span>
                                  <span>•</span>
                                  <span className="font-mono">ID: {dup.transaction.id.slice(0, 18)}</span>
                                  {dup.reasons.length > 0 && (
                                    <>
                                      <span>•</span>
                                      <span>{dup.reasons.join(', ')}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </label>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-mono font-bold text-rose-600 dark:text-rose-400">
                                {formatBrl(dup.transaction.amount)}
                              </span>
                              {docUrl && (
                                <button
                                  type="button"
                                  onClick={() => openDocumentInNewTab(docUrl, dup.transaction.description)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>PDF</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {summary.totalGroups > 0
              ? 'As cópias selecionadas serão removidas definitivamente do banco Supabase. Os registros marcados como MANTER permanecem intactos.'
              : 'Nenhuma ação necessária no banco de dados.'}
          </p>
          <div className="flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isDeleting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              {summary.totalGroups === 0 ? 'Fechar' : 'Cancelar'}
            </button>
            {summary.totalGroups > 0 && (
              <button
                type="button"
                disabled={isDeleting || selectedIds.size === 0}
                onClick={handleConfirm}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-600/30 transition-all cursor-pointer disabled:opacity-50 active:scale-95"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Excluindo no Supabase...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>
                      Excluir {selectedIds.size} Duplicada{selectedIds.size === 1 ? '' : 's'} ({formatBrl(selectedAmount)})
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
