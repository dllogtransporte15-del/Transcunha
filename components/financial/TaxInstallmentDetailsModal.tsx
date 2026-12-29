import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  X,
  Upload,
  FileText,
  ExternalLink,
  Download,
  Trash2,
  Edit3,
  Check,
  Loader2,
  Paperclip,
  Plus,
  Layers,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Clock,
  Lock,
  Sparkles,
  Filter,
  Receipt,
  Barcode,
  Copy,
  FileCheck,
  Search,
} from 'lucide-react';
import type {
  FinancialTransaction,
  FinancialTransactionAttachment,
  TaxInstallment,
  TaxInstallmentOriginAttachment,
  User,
} from '../../types';
import {
  uploadTaxInstallmentOriginAttachmentsBatch,
  updateTaxInstallmentOriginAttachment,
  removeTaxInstallmentOriginAttachment,
} from '../../services/taxTransactionService';
import { formatBrl, parseBrazilianCurrency } from '../../utils/financialCalculations';
import { openDocumentInNewTab } from '../../utils/documentViewer';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';

export interface LiveInstallmentMetrics {
  livePaidCount: number;
  liveOpenCount: number;
  liveOverdueCount: number;
  isFullyPaid: boolean;
  liveOriginalAmount: number;
  liveInterestAmount: number;
  liveRemainingBalance: number;
  liveOriginalInstallmentAmount: number;
  liveMonthlyForecast: number;
  liveAbatedTotal: number;
  newlyPaidCount: number;
  reopenedCount: number;
}

export interface LinkedInstallmentParcelPreview {
  id: string;
  description?: string;
  documentNumber?: string;
  beneficiaryName?: string;
  category?: string;
  costCenter?: string;
  taxType?: string;
  taxCode?: string;
  installmentNumber?: number;
  installmentTotal?: number;
  dueDate: string;
  paymentDate?: string;
  taxPeriod?: string;
  taxPrincipalAmount?: number;
  totalAmount?: number;
  payableAmount: number;
  paidAmount?: number;
  status: string;
  barcode?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachments?: FinancialTransactionAttachment[];
  receiptFileUrl?: string;
  receiptFileName?: string;
  isReconciled?: boolean;
  originalItem?: FinancialTransaction;
}

interface TaxInstallmentDetailsModalProps {
  isOpen: boolean;
  initialTab?: 'attachments' | 'parcels';
  installment: TaxInstallment | null;
  liveMetrics?: LiveInstallmentMetrics;
  linkedParcels: LinkedInstallmentParcelPreview[];
  currentUser?: User | null;
  onClose: () => void;
  onInstallmentsUpdated: (updatedList: TaxInstallment[]) => void;
  onFilterInTable: (installmentId: string) => void;
  onEditGuide?: (guide: LinkedInstallmentParcelPreview) => void;
  onSettleGuide?: (guide: LinkedInstallmentParcelPreview) => void;
  onReopenGuide?: (guide: LinkedInstallmentParcelPreview) => void;
  onAttachReceiptToGuide?: (taxId: string, taxTotal: number, file: File) => void;
  onDeleteGuide?: (guide: LinkedInstallmentParcelPreview) => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

interface QueuedOriginFile {
  localId: string;
  file: File;
  description: string;
  amountInput: string;
  competencePeriod: string;
}

const fmtDateBr = (ymd?: string) => {
  if (!ymd) return '-';
  const clean = String(ymd).slice(0, 10);
  if (!clean.includes('-')) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};

const fmtFileSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatInputFromNumber = (n?: number) => {
  if (n === undefined || n === null || !Number.isFinite(n) || n <= 0) return '';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const TaxInstallmentDetailsModal: React.FC<TaxInstallmentDetailsModalProps> = ({
  isOpen,
  initialTab = 'attachments',
  installment,
  liveMetrics,
  linkedParcels,
  currentUser,
  onClose,
  onInstallmentsUpdated,
  onFilterInTable,
  onEditGuide,
  onSettleGuide,
  onReopenGuide,
  onAttachReceiptToGuide,
  onDeleteGuide,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<'attachments' | 'parcels'>(initialTab);
  const [guideStatusFilter, setGuideStatusFilter] = useState<'all' | 'Pendente' | 'Pago' | 'Atrasado'>('all');
  const [guideSearchTerm, setGuideSearchTerm] = useState('');
  const [queuedFiles, setQueuedFiles] = useState<QueuedOriginFile[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setGuideStatusFilter('all');
      setGuideSearchTerm('');
      setErrorMsg(null);
    }
  }, [isOpen, initialTab, installment?.id]);

  // Edição inline de anexo já salvo
  const [editingAttId, setEditingAttId] = useState<string | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [editAmountInput, setEditAmountInput] = useState('');
  const [editCompetence, setEditCompetence] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Remoção com confirmação inline (2 cliques)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingAttId, setDeletingAttId] = useState<string | null>(null);

  const attachments: TaxInstallmentOriginAttachment[] = useMemo(
    () => (Array.isArray(installment?.originAttachments) ? installment!.originAttachments! : []),
    [installment]
  );

  const sortedParcels = useMemo(
    () =>
      [...(linkedParcels || [])].sort((a, b) => {
        const na = Number(a.installmentNumber || 0);
        const nb = Number(b.installmentNumber || 0);
        if (na > 0 && nb > 0 && na !== nb) return na - nb;
        return String(a.dueDate || '').localeCompare(String(b.dueDate || ''));
      }),
    [linkedParcels]
  );

  const guideCounts = useMemo(() => {
    let paid = 0;
    let pending = 0;
    let overdue = 0;
    for (const p of sortedParcels) {
      if (p.status === 'Pago') paid++;
      else if (p.status === 'Atrasado') overdue++;
      else pending++;
    }
    return { all: sortedParcels.length, paid, pending, overdue };
  }, [sortedParcels]);

  const filteredModalParcels = useMemo(() => {
    return sortedParcels.filter(p => {
      if (guideStatusFilter !== 'all' && p.status !== guideStatusFilter) return false;
      if (guideSearchTerm.trim()) {
        const q = guideSearchTerm.trim().toLowerCase();
        const parcStr = `parc. ${p.installmentNumber || ''}/${p.installmentTotal || ''}`;
        const hit =
          parcStr.includes(q) ||
          String(p.installmentNumber || '').includes(q) ||
          String(p.taxPeriod || '').toLowerCase().includes(q) ||
          String(p.dueDate || '').includes(q) ||
          fmtDateBr(p.dueDate).includes(q) ||
          String(p.description || '').toLowerCase().includes(q) ||
          String(p.barcode || '').toLowerCase().includes(q) ||
          String(p.documentNumber || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [sortedParcels, guideStatusFilter, guideSearchTerm]);

  const filteredGuidesTotal = useMemo(
    () =>
      filteredModalParcels.reduce(
        (sum, p) => sum + (p.status === 'Pago' && p.paidAmount ? p.paidAmount : p.payableAmount || 0),
        0
      ),
    [filteredModalParcels]
  );

  if (!isOpen || !installment) return null;

  const originalAmountBase = Number(installment.originalAmount || 0);
  const liveOriginal = liveMetrics ? liveMetrics.liveOriginalAmount : originalAmountBase;
  const liveInterest = liveMetrics ? liveMetrics.liveInterestAmount : Number(installment.interestAmount || 0);
  const liveBalance = liveMetrics ? liveMetrics.liveRemainingBalance : Number(installment.remainingBalance || 0);
  const liveOriginalInstallment = liveMetrics
    ? liveMetrics.liveOriginalInstallmentAmount
    : Number(installment.originalInstallmentAmount || 0);
  const liveMonthly = liveMetrics ? liveMetrics.liveMonthlyForecast : Number(installment.monthlyForecastAmount || 0);
  const totalPayable =
    installment.totalAmount && installment.totalAmount > 0
      ? installment.totalAmount
      : Number((originalAmountBase + Number(installment.interestAmount || 0)).toFixed(2));
  const paidCount = liveMetrics ? liveMetrics.livePaidCount : installment.paidInstallments;
  const isDone = liveMetrics ? liveMetrics.isFullyPaid : installment.status === 'Quitado';
  const pctPaid =
    installment.totalInstallments > 0
      ? Math.min(100, Math.round((paidCount / installment.totalInstallments) * 100))
      : 0;

  // Soma dos valores informados nos PDFs das guias originais anexadas
  const attachmentsWithValueCount = attachments.filter(a => (a.amount || 0) > 0).length;
  const attachmentsSum = Number(
    attachments.reduce((acc, a) => acc + (Number(a.amount) || 0), 0).toFixed(2)
  );
  const queuedSum = Number(
    queuedFiles.reduce((acc, q) => acc + (parseBrazilianCurrency(q.amountInput) || 0), 0).toFixed(2)
  );
  const combinedSum = Number((attachmentsSum + queuedSum).toFixed(2));
  const coveragePct =
    originalAmountBase > 0
      ? Math.min(100, Math.round((attachmentsSum / originalAmountBase) * 100))
      : 0;
  const remainingUnmapped = Number((originalAmountBase - attachmentsSum).toFixed(2));

  const addFilesToQueue = (files: FileList | File[]) => {
    const arr = Array.from(files || []);
    if (arr.length === 0) return;
    setErrorMsg(null);
    const prepared: QueuedOriginFile[] = arr.map((file, idx) => {
      const cleanBase = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const compMatch = file.name.match(/(0[1-9]|1[0-2])[._/-](20\d{2})/);
      return {
        localId: `q_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        description: cleanBase || `Guia Original ${attachments.length + queuedFiles.length + idx + 1}`,
        amountInput: '',
        competencePeriod: compMatch ? `${compMatch[1]}/${compMatch[2]}` : '',
      };
    });
    setQueuedFiles(prev => [...prev, ...prepared]);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToQueue(e.dataTransfer.files);
    }
  };

  const handleUploadQueue = async () => {
    if (queuedFiles.length === 0) return;
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const payload = queuedFiles.map(q => {
        const parsedAmt = parseBrazilianCurrency(q.amountInput);
        return {
          file: q.file,
          description: q.description.trim() || q.file.name,
          amount: parsedAmt > 0 ? parsedAmt : undefined,
          competencePeriod: q.competencePeriod.trim() || undefined,
        };
      });

      const res = await uploadTaxInstallmentOriginAttachmentsBatch({
        installmentId: installment.id,
        items: payload,
        currentUser,
      });

      if (!res.success) {
        setErrorMsg(res.error || 'Não foi possível enviar os PDFs para o Supabase Storage.');
        onNotify?.(res.error || 'Erro ao salvar anexos de origem.', 'error');
        return;
      }

      onInstallmentsUpdated(res.installments);
      const count = res.attachments?.length || payload.length;
      const uploadedSum = (res.attachments || []).reduce((s, a) => s + (a.amount || 0), 0);
      recordFinancialAuditLog({
        module: 'payables',
        action: 'create',
        user: currentUser,
        entityLabel: `Parcelamento ${installment.shortCode || installment.protocolNumber}`,
        fieldName: 'Anexos de Guias Originais (PDF)',
        newValue: `+${count} PDF(s)${uploadedSum > 0 ? ` (${formatBrlAudit(uploadedSum)})` : ''}`,
        description: `Anexou ${count} PDF(s) de guias originais no parcelamento ${installment.category} ${installment.protocolNumber}: ${(res.attachments || []).map(a => a.description).join(', ')}.`,
      });
      setQueuedFiles([]);
      onNotify?.(
        `${count} PDF(s) de guia original salvo(s) permanentemente no Supabase Storage!`,
        'success'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro inesperado ao enviar arquivos.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleStartEdit = (att: TaxInstallmentOriginAttachment) => {
    setEditingAttId(att.id);
    setEditDesc(att.description || att.fileName);
    setEditAmountInput(formatInputFromNumber(att.amount));
    setEditCompetence(att.competencePeriod || '');
    setConfirmDeleteId(null);
  };

  const handleSaveEdit = async (attId: string) => {
    setIsSavingEdit(true);
    setErrorMsg(null);
    try {
      const parsedAmt = parseBrazilianCurrency(editAmountInput);
      const res = await updateTaxInstallmentOriginAttachment({
        installmentId: installment.id,
        attachmentId: attId,
        description: editDesc,
        amount: parsedAmt > 0 ? parsedAmt : undefined,
        competencePeriod: editCompetence,
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Falha ao salvar alteração do anexo.');
        return;
      }
      onInstallmentsUpdated(res.installments);
      setEditingAttId(null);
      recordFinancialAuditLog({
        module: 'payables',
        action: 'update',
        user: currentUser,
        entityLabel: `Parcelamento ${installment.shortCode || installment.protocolNumber}`,
        fieldName: 'Anexo Guia Original',
        newValue: `${editDesc}${parsedAmt > 0 ? ` (${formatBrlAudit(parsedAmt)})` : ''}`,
        description: `Atualizou identificação/valor do anexo de guia original no parcelamento ${installment.protocolNumber}.`,
      });
      onNotify?.('Dados do anexo atualizados no Supabase!', 'success');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleRemoveAttachment = async (att: TaxInstallmentOriginAttachment) => {
    setDeletingAttId(att.id);
    setErrorMsg(null);
    try {
      const res = await removeTaxInstallmentOriginAttachment({
        installmentId: installment.id,
        attachmentId: att.id,
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Falha ao remover anexo.');
        return;
      }
      onInstallmentsUpdated(res.installments);
      setConfirmDeleteId(null);
      recordFinancialAuditLog({
        module: 'payables',
        action: 'delete',
        user: currentUser,
        entityLabel: `Parcelamento ${installment.shortCode || installment.protocolNumber}`,
        fieldName: 'Anexo Guia Original',
        previousValue: `${att.description}${att.amount ? ` (${formatBrlAudit(att.amount)})` : ''}`,
        description: `Removeu o PDF de guia original "${att.description}" (${att.fileName}) do parcelamento ${installment.protocolNumber}.`,
      });
      onNotify?.(`Anexo "${att.description}" removido do Supabase.`, 'info');
    } finally {
      setDeletingAttId(null);
    }
  };

  const handleDownloadAttachment = async (att: TaxInstallmentOriginAttachment) => {
    try {
      const resp = await fetch(att.fileUrl);
      if (resp.ok) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = att.fileName || `${att.description}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return;
      }
    } catch {
      // fallback abaixo
    }
    window.open(att.fileUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div
        className={`bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700/80 shadow-2xl w-full ${
          activeTab === 'parcels' ? 'max-w-[1340px]' : 'max-w-5xl'
        } max-h-[94vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 transition-all`}
      >
        {/* Cabeçalho do Acordo */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white border-b border-indigo-500/30 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border ${
                  installment.category === 'ICMS'
                    ? 'bg-purple-500/25 text-purple-200 border-purple-400/50'
                    : 'bg-blue-500/25 text-blue-200 border-blue-400/50'
                }`}
              >
                {installment.category}
              </span>
              <h2 className="text-base sm:text-lg font-black font-mono tracking-tight text-white truncate">
                Protocolo {installment.protocolNumber}
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                  isDone
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                    : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                }`}
              >
                {isDone ? '✓ Quitado' : `Ativo • ${paidCount}/${installment.totalInstallments} (${pctPaid}%)`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-indigo-200/80 mt-1">
              <span>{installment.title}</span>
              {installment.taxesIncluded?.length > 0 && (
                <span>• Tributos: <strong className="text-white">{installment.taxesIncluded.join(', ')}</strong></span>
              )}
              {installment.cnpj && (
                <span className="font-mono">• CNPJ: {installment.cnpj}</span>
              )}
              {(installment.requestDate || installment.expectedEndDate) && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" />
                  {fmtDateBr(installment.requestDate)} → {fmtDateBr(installment.expectedEndDate)}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/10 text-indigo-200 hover:text-white transition-colors cursor-pointer shrink-0"
            title="Fechar detalhes"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Faixa Financeira em Tempo Real — Destaque no Valor Original + Parcela Original vs Parcela Mensal */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-6 gap-3">
          {/* Valor Original em destaque com atalho imediato para anexar PDFs */}
          <div className="col-span-2 lg:col-span-1 p-3 rounded-2xl bg-indigo-600/10 dark:bg-indigo-950/50 border-2 border-indigo-400/60 dark:border-indigo-500/60 flex flex-col justify-between">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                <Paperclip className="w-3 h-3" />
                Valor Original
              </span>
              <strong className="text-base sm:text-lg font-black font-mono text-indigo-950 dark:text-white block mt-0.5">
                {formatBrl(liveOriginal)}
              </strong>
              {liveOriginal !== originalAmountBase && (
                <span className="text-[9.5px] text-slate-500 dark:text-slate-400 font-mono block">
                  Base planilha: {formatBrl(originalAmountBase)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab('attachments');
                fileInputRef.current?.click();
              }}
              className="mt-2 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold transition-colors cursor-pointer"
            >
              <Upload className="w-3 h-3" />
              <span>Anexar PDFs ({attachments.length})</span>
            </button>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 block">
              Juros Incidentes
            </span>
            <strong className="text-base font-black font-mono text-amber-700 dark:text-amber-300 block mt-0.5">
              {formatBrl(liveInterest)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">Sobre saldo consolidado</span>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Total a Pagar
            </span>
            <strong className="text-base font-black font-mono text-slate-900 dark:text-white block mt-0.5">
              {formatBrl(totalPayable)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">Originário + Juros</span>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-rose-200/80 dark:border-rose-900/60">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 block">
              Saldo Devedor
            </span>
            <strong className="text-base font-black font-mono text-rose-600 dark:text-rose-300 block mt-0.5">
              {formatBrl(liveBalance)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {liveMetrics ? `${liveMetrics.liveOpenCount} parc. em aberto` : `${Math.max(0, installment.totalInstallments - paidCount)} restantes`}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-cyan-200/90 dark:border-cyan-800/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-300 block">
              Parcela Original
            </span>
            <strong className="text-base font-black font-mono text-cyan-800 dark:text-cyan-200 block mt-0.5">
              {formatBrl(liveOriginalInstallment)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              Sem juros / multa
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-emerald-200/80 dark:border-emerald-900/60">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block">
              Parcela Mensal
            </span>
            <strong className="text-base font-black font-mono text-emerald-700 dark:text-emerald-300 block mt-0.5">
              {formatBrl(liveMonthly)}
            </strong>
            <span className="text-[10px] text-slate-400 block mt-0.5">
              {liveMonthly > liveOriginalInstallment && liveOriginalInstallment > 0
                ? `+${formatBrl(liveMonthly - liveOriginalInstallment)} juros/enc.`
                : 'Atualizada a pagar'}
            </span>
          </div>
        </div>

        {/* Seletor de Abas Internas: Guias do Parcelamento vs Guias Originais (Múltiplos PDFs) */}
        <div className="px-6 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <button
              type="button"
              onClick={() => setActiveTab('parcels')}
              className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'parcels'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Guias do Parcelamento ({sortedParcels.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('attachments')}
              className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'attachments'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>Guias Originais — Múltiplos PDFs ({attachments.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onFilterInTable(installment.id);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 dark:bg-slate-800 dark:hover:bg-indigo-950/60 dark:text-slate-200 dark:hover:text-indigo-300 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Abrir na Planilha Principal</span>
          </button>
        </div>

        {/* Corpo com Scroll */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong className="font-bold block">Atenção</strong>
                <span>{errorMsg}</span>
              </div>
            </div>
          )}

          {activeTab === 'attachments' ? (
            <>
              {/* Barra de Composição do Valor Original (Soma dos PDFs Anexados vs Valor Original) */}
              <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/25 border border-indigo-200 dark:border-indigo-800/70 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-black text-indigo-950 dark:text-indigo-100 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      Composição Documental do Valor Original ({formatBrl(originalAmountBase)})
                    </h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      Anexe quantos PDFs forem necessários (ex.: 2, 3 ou mais guias que somadas originaram este parcelamento). Todos os arquivos ficam salvos permanentemente no <strong>Supabase Storage</strong>.
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-300 block">
                      Soma das Guias Anexadas ({attachmentsWithValueCount} c/ valor)
                    </span>
                    <strong className="text-base font-black font-mono text-indigo-900 dark:text-white">
                      {formatBrl(attachmentsSum)}
                    </strong>
                    {attachmentsSum > 0 && originalAmountBase > 0 && (
                      <span
                        className={`text-[10px] font-bold block ${
                          Math.abs(remainingUnmapped) <= 0.05
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : remainingUnmapped > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {Math.abs(remainingUnmapped) <= 0.05
                          ? '✓ 100% do Valor Original comprovado'
                          : remainingUnmapped > 0
                          ? `Faltam ${formatBrl(remainingUnmapped)} p/ fechar o Valor Original`
                          : `+${formatBrl(Math.abs(remainingUnmapped))} acima do saldo consolidado`}
                      </span>
                    )}
                  </div>
                </div>

                {attachmentsSum > 0 && originalAmountBase > 0 && (
                  <div className="w-full h-2 rounded-full bg-indigo-200/70 dark:bg-indigo-900/60 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        Math.abs(remainingUnmapped) <= 0.05 ? 'bg-emerald-500' : 'bg-indigo-600'
                      }`}
                      style={{ width: `${coveragePct}%` }}
                    />
                  </div>
                )}
              </div>

              {/* Zona de Upload Múltiplo (Vários PDFs de uma vez) */}
              <div
                onDragOver={e => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => !isUploading && fileInputRef.current?.click()}
                className="border-2 border-dashed border-indigo-300 dark:border-indigo-700 hover:border-indigo-500 dark:hover:border-indigo-500 bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-5 text-center cursor-pointer transition-all group"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={e => {
                    if (e.target.files) addFilesToQueue(e.target.files);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/25 group-hover:scale-105 transition-transform">
                    <Upload className="w-5 h-5" />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    Clique ou arraste 1, 2, 3 ou mais PDFs das guias originais deste parcelamento
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Após selecionar, você pode informar a descrição/identificação e o valor opcional de cada guia antes de salvar no Supabase.
                  </p>
                </div>
              </div>

              {/* Fila de Arquivos Selecionados (Antes de Enviar ao Supabase Storage) */}
              {queuedFiles.length > 0 && (
                <div className="rounded-2xl border-2 border-indigo-400/70 dark:border-indigo-600/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white">
                        {queuedFiles.length} arquivo(s) na fila
                      </span>
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        Informe descrição e valor opcional de cada PDF
                      </span>
                      {queuedSum > 0 && (
                        <span className="text-[11px] font-mono font-bold text-indigo-700 dark:text-indigo-300">
                          • Fila: {formatBrl(queuedSum)} (Total c/ anexos: {formatBrl(combinedSum)})
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploading}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Adicionar mais PDFs</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {queuedFiles.map((q, idx) => (
                      <div
                        key={q.localId}
                        className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
                      >
                        <div className="md:col-span-5">
                          <label className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 block mb-1">
                            Descrição / Identificação da Guia #{idx + 1} *
                          </label>
                          <input
                            type="text"
                            value={q.description}
                            onChange={e =>
                              setQueuedFiles(prev =>
                                prev.map(item =>
                                  item.localId === q.localId ? { ...item, description: e.target.value } : item
                                )
                              )
                            }
                            placeholder="Ex.: Guia ICMS Origem 08/2025 - Filial MG"
                            className="w-full px-3 py-1.5 rounded-lg text-xs border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-[10px] text-slate-400 block mt-0.5 truncate" title={q.file.name}>
                            Arquivo: {q.file.name} ({fmtFileSize(q.file.size)})
                          </span>
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 block mb-1">
                            Valor da Guia (Opcional R$)
                          </label>
                          <input
                            type="text"
                            value={q.amountInput}
                            onChange={e =>
                              setQueuedFiles(prev =>
                                prev.map(item =>
                                  item.localId === q.localId ? { ...item, amountInput: e.target.value } : item
                                )
                              )
                            }
                            placeholder="Ex.: 38.000,00"
                            className="w-full px-3 py-1.5 rounded-lg text-xs font-mono border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>

                        <div className="md:col-span-3">
                          <label className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 block mb-1">
                            Competência (Opcional)
                          </label>
                          <input
                            type="text"
                            value={q.competencePeriod}
                            onChange={e =>
                              setQueuedFiles(prev =>
                                prev.map(item =>
                                  item.localId === q.localId ? { ...item, competencePeriod: e.target.value } : item
                                )
                              )
                            }
                            placeholder="Ex.: 08/2025"
                            className="w-full px-3 py-1.5 rounded-lg text-xs font-mono border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>

                        <div className="md:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setQueuedFiles(prev => prev.filter(item => item.localId !== q.localId))
                            }
                            disabled={isUploading}
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                            title="Remover da fila"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setQueuedFiles([])}
                      disabled={isUploading}
                      className="px-3 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Limpar Fila
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUploadQueue()}
                      disabled={isUploading}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-600/25 transition-all cursor-pointer disabled:opacity-50"
                    >
                      {isUploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Enviando para Supabase Storage...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Salvar {queuedFiles.length} PDF(s) Permanentemente</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Lista de Anexos das Guias Originais Já Salvos no Banco / Supabase Storage */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-indigo-500" />
                    PDFs das Guias Originais Salvos no Banco ({attachments.length})
                  </h4>
                  {attachments.length > 0 && (
                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Persistidos no Supabase Storage • Acesso permanente
                    </span>
                  )}
                </div>

                {attachments.length === 0 ? (
                  <div className="p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 text-center text-slate-400">
                    <Paperclip className="w-9 h-9 mx-auto mb-2 opacity-35" />
                    <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      Nenhuma guia original anexada a este parcelamento ainda
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-md mx-auto">
                      Use a área acima para enviar 2, 3 ou mais PDFs das guias que compõem o Valor Original de{' '}
                      <strong className="text-slate-600 dark:text-slate-200">{formatBrl(originalAmountBase)}</strong>.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {attachments.map(att => {
                      const isEditing = editingAttId === att.id;
                      const isConfirmingDel = confirmDeleteId === att.id;
                      const isDeleting = deletingAttId === att.id;

                      return (
                        <div
                          key={att.id}
                          className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/70 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                        >
                          {isEditing ? (
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                              <div className="md:col-span-5">
                                <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                                  Descrição / Identificação
                                </label>
                                <input
                                  type="text"
                                  value={editDesc}
                                  onChange={e => setEditDesc(e.target.value)}
                                  className="w-full px-3 py-1.5 rounded-lg text-xs border border-indigo-400 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                                />
                              </div>
                              <div className="md:col-span-3">
                                <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                                  Valor (Opcional R$)
                                </label>
                                <input
                                  type="text"
                                  value={editAmountInput}
                                  onChange={e => setEditAmountInput(e.target.value)}
                                  placeholder="Ex.: 80.000,00"
                                  className="w-full px-3 py-1.5 rounded-lg text-xs font-mono border border-indigo-400 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="text-[10px] font-bold uppercase text-slate-500 block mb-1">
                                  Competência
                                </label>
                                <input
                                  type="text"
                                  value={editCompetence}
                                  onChange={e => setEditCompetence(e.target.value)}
                                  placeholder="MM/AAAA"
                                  className="w-full px-3 py-1.5 rounded-lg text-xs font-mono border border-indigo-400 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                                />
                              </div>
                              <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingAttId(null)}
                                  disabled={isSavingEdit}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEdit(att.id)}
                                  disabled={isSavingEdit}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                                >
                                  {isSavingEdit ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                                  <span>Salvar</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/80 shrink-0">
                                  <FileText className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                      {att.description}
                                    </span>
                                    {att.amount !== undefined && att.amount > 0 && (
                                      <span className="px-2 py-0.5 rounded-md text-[11px] font-black font-mono bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                                        {formatBrl(att.amount)}
                                      </span>
                                    )}
                                    {att.competencePeriod && (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                        Comp.: {att.competencePeriod}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 flex-wrap text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    <span className="truncate max-w-[260px]" title={att.fileName}>
                                      {att.fileName}
                                    </span>
                                    {att.fileSize ? <span>• {fmtFileSize(att.fileSize)}</span> : null}
                                    <span>• Enviado em {fmtDateBr(att.createdAt)}</span>
                                    {att.uploadedByName && <span>por {att.uploadedByName}</span>}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => openDocumentInNewTab(att.fileUrl, att.fileName)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                                  title="Visualizar PDF em nova aba"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>Visualizar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadAttachment(att)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200 transition-colors cursor-pointer"
                                  title="Baixar arquivo PDF"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Baixar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(att)}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-700 dark:bg-slate-700 dark:hover:bg-amber-950/60 dark:text-slate-300 dark:hover:text-amber-300 transition-colors cursor-pointer"
                                  title="Editar descrição, valor ou competência"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                {isConfirmingDel ? (
                                  <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 px-2 py-1 rounded-lg border border-rose-300 dark:border-rose-700">
                                    <button
                                      type="button"
                                      onClick={() => void handleRemoveAttachment(att)}
                                      disabled={isDeleting}
                                      className="text-[10.5px] font-black text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                                    >
                                      {isDeleting ? 'Removendo...' : 'Confirmar'}
                                    </button>
                                    <span className="text-slate-300">|</span>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      disabled={isDeleting}
                                      className="text-[10.5px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(att.id)}
                                    className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-400 border border-rose-200 dark:border-rose-800/70 transition-colors cursor-pointer"
                                    title="Remover PDF do parcelamento"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Aba Interna 2: Lista Exclusiva e Interativa das Guias deste Parcelamento */
            <div className="space-y-3">
              {/* Barra de Filtros Rápidos exclusiva deste parcelamento */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `Todas (${guideCounts.all})`, activeClass: 'bg-purple-600 text-white border-purple-600' },
                      { id: 'Pendente', label: `Pendentes (${guideCounts.pending})`, activeClass: 'bg-amber-600 text-white border-amber-600' },
                      { id: 'Pago', label: `Pagas (${guideCounts.paid})`, activeClass: 'bg-emerald-600 text-white border-emerald-600' },
                      { id: 'Atrasado', label: `Atrasadas (${guideCounts.overdue})`, activeClass: 'bg-rose-600 text-white border-rose-600' },
                    ] as const
                  ).map(chip => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setGuideStatusFilter(chip.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        guideStatusFilter === chip.id
                          ? `${chip.activeClass} shadow-xs`
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-400'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 flex-1 justify-end min-w-[240px]">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={guideSearchTerm}
                      onChange={e => setGuideSearchTerm(e.target.value)}
                      placeholder="Buscar parcela, competência, barra..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      Total ({filteredModalParcels.length} guia{filteredModalParcels.length === 1 ? '' : 's'})
                    </span>
                    <strong className="text-sm font-black font-mono text-purple-600 dark:text-purple-300">
                      {formatBrl(filteredGuidesTotal)}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Tabela Exclusiva das Guias do Parcelamento Selecionado */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900">
                <div className="overflow-x-auto max-h-[54vh] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 uppercase font-bold border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="py-3 px-4">Parcela / Guia</th>
                        <th className="py-3 px-3 text-center whitespace-nowrap">Competência</th>
                        <th className="py-3 px-3 whitespace-nowrap">Vencimento</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Valor Original</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Valor Atualizado</th>
                        <th className="py-3 px-3 text-center">Status</th>
                        <th className="py-3 px-3 text-center">Documentos (Boleto • Barra • Comprovante)</th>
                        <th className="py-3 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredModalParcels.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-slate-400">
                            Nenhuma guia encontrada para este filtro neste parcelamento.
                          </td>
                        </tr>
                      ) : (
                        filteredModalParcels.map(p => {
                          const isP = p.status === 'Pago';
                          const isO = p.status === 'Atrasado';
                          const boletos =
                            Array.isArray(p.attachments) && p.attachments.length > 0
                              ? p.attachments
                              : p.attachmentUrl
                              ? [{ id: `bol_${p.id}`, name: p.attachmentName || `Boleto_Parc_${p.installmentNumber}.pdf`, url: p.attachmentUrl }]
                              : [];
                          const visibleBoletos = boletos.slice(0, 3);
                          const extraBoletos = boletos.length - visibleBoletos.length;

                          return (
                            <tr key={p.id} className="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors">
                              {/* 1. Parcela / Descrição */}
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-black font-mono bg-violet-100 text-violet-900 dark:bg-violet-950/80 dark:text-violet-200 border border-violet-300 dark:border-violet-700 shrink-0">
                                    Parc. {p.installmentNumber || '?'}/{p.installmentTotal || installment.totalInstallments}
                                  </span>
                                  {p.taxCode && (
                                    <span className="text-[10px] font-mono text-slate-400">
                                      Cód. {p.taxCode}
                                    </span>
                                  )}
                                </div>
                                {p.description && (
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate max-w-[270px]" title={p.description}>
                                    {p.description}
                                  </span>
                                )}
                              </td>

                              {/* 2. Competência */}
                              <td className="py-3 px-3 text-center whitespace-nowrap">
                                {p.taxPeriod ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold font-mono bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                    <Calendar className="w-3 h-3 text-indigo-500" />
                                    {p.taxPeriod}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 font-mono">-</span>
                                )}
                              </td>

                              {/* 3. Vencimento */}
                              <td className="py-3 px-3 whitespace-nowrap">
                                <span
                                  className={`font-bold ${
                                    isP
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : isO
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {fmtDateBr(p.dueDate)}
                                </span>
                                {isP && p.paymentDate && (
                                  <span className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 block">
                                    Pago: {fmtDateBr(p.paymentDate)}
                                  </span>
                                )}
                              </td>

                              {/* 4. Valor Original (sem juros/multa) */}
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                {(() => {
                                  const origVal = Number(
                                    p.taxPrincipalAmount && p.taxPrincipalAmount > 0
                                      ? p.taxPrincipalAmount
                                      : installment.originalInstallmentAmount || p.payableAmount
                                  );
                                  return (
                                    <div>
                                      <strong className="font-mono font-bold text-xs sm:text-sm text-cyan-700 dark:text-cyan-300 block">
                                        {formatBrl(origVal)}
                                      </strong>
                                      <span className="text-[9.5px] text-slate-400 block">
                                        sem juros
                                      </span>
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* 5. Valor Atualizado (a pagar / pago com juros/multa/honorários) */}
                              <td className="py-3 px-3 text-right whitespace-nowrap">
                                {(() => {
                                  const origVal = Number(
                                    p.taxPrincipalAmount && p.taxPrincipalAmount > 0
                                      ? p.taxPrincipalAmount
                                      : installment.originalInstallmentAmount || 0
                                  );
                                  const updatedVal = Number(isP && p.paidAmount ? p.paidAmount : p.payableAmount);
                                  const encDelta = origVal > 0 ? Number((updatedVal - origVal).toFixed(2)) : 0;
                                  return (
                                    <div>
                                      <strong className="font-mono font-black text-sm text-emerald-600 dark:text-emerald-400 block">
                                        {formatBrl(updatedVal)}
                                      </strong>
                                      {encDelta > 0.01 && (
                                        <span className="text-[9.5px] text-amber-600 dark:text-amber-400 font-mono font-semibold block">
                                          +{formatBrl(encDelta)} enc.
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* 5. Status + Auditado OFX */}
                              <td className="py-3 px-3 text-center whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                    isP
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                                      : isO
                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                                  }`}
                                >
                                  {isP ? <CheckCircle2 className="w-3 h-3" /> : isO ? <AlertCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                                  <span>{p.status}</span>
                                </span>
                                {p.isReconciled && (
                                  <div className="mt-1 flex justify-center">
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-extrabold bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                      <Lock className="w-2.5 h-2.5" /> OFX
                                    </span>
                                  </div>
                                )}
                              </td>

                              {/* 6. Documentos: Boleto(s) • Barra • Comprovante */}
                              <td className="py-3 px-3 text-center whitespace-nowrap">
                                <div className="inline-flex items-center justify-center gap-1.5 flex-wrap max-w-[290px]">
                                  {/* Boletos */}
                                  {boletos.length === 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => onEditGuide?.(p)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 hover:bg-purple-50 text-slate-500 hover:text-purple-700 dark:bg-slate-800 dark:hover:bg-purple-950/60 dark:text-slate-400 dark:hover:text-purple-300 border border-slate-200 dark:border-slate-700 cursor-pointer"
                                      title="Clique para anexar 1 ou mais boletos nesta guia"
                                    >
                                      <Receipt className="w-3 h-3 opacity-60" />
                                      <span>Boleto: -</span>
                                    </button>
                                  ) : boletos.length === 1 ? (
                                    <button
                                      type="button"
                                      onClick={() => openDocumentInNewTab(boletos[0].url, boletos[0].name)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 hover:bg-purple-200 text-purple-800 dark:bg-purple-950/80 dark:hover:bg-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-700 cursor-pointer"
                                      title={`Abrir boleto: ${boletos[0].name}`}
                                    >
                                      <Receipt className="w-3 h-3" />
                                      <span>Boleto: OK</span>
                                      <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                                    </button>
                                  ) : (
                                    <div className="inline-flex items-center gap-1 flex-wrap">
                                      {visibleBoletos.map((bol, idx) => (
                                        <button
                                          key={bol.id || idx}
                                          type="button"
                                          onClick={() => openDocumentInNewTab(bol.url, bol.name)}
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-100 hover:bg-purple-200 text-purple-800 dark:bg-purple-950/80 dark:text-purple-200 border border-purple-300 dark:border-purple-700 cursor-pointer"
                                          title={`Abrir boleto ${idx + 1}: ${bol.name}`}
                                        >
                                          <Receipt className="w-2.5 h-2.5" />
                                          <span>Bol. {idx + 1}</span>
                                        </button>
                                      ))}
                                      {extraBoletos > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => onEditGuide?.(p)}
                                          className="px-1.5 py-0.5 rounded text-[10px] font-black bg-purple-600/15 text-purple-700 dark:text-purple-300 border border-purple-400/50 cursor-pointer"
                                          title={`Ver todos os ${boletos.length} boletos anexados`}
                                        >
                                          +{extraBoletos}
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  {/* Código de Barras */}
                                  {p.barcode ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(p.barcode!.replace(/[\s.-]/g, ''));
                                        onNotify?.('Código de barras copiado!', 'success');
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                                      title={`Copiar código de barras: ${p.barcode}`}
                                    >
                                      <Barcode className="w-3 h-3" />
                                      <span>Barra: OK</span>
                                      <Copy className="w-2.5 h-2.5 opacity-60" />
                                    </button>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 border border-slate-200 dark:border-slate-700">
                                      Barra: -
                                    </span>
                                  )}

                                  {/* Comprovante */}
                                  {p.receiptFileUrl ? (
                                    <button
                                      type="button"
                                      onClick={() => openDocumentInNewTab(p.receiptFileUrl!, p.receiptFileName || `Comprovante_Parc_${p.installmentNumber}`)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 cursor-pointer"
                                      title="Visualizar comprovante de pagamento"
                                    >
                                      <FileCheck className="w-3 h-3" />
                                      <span>Comprov: OK</span>
                                      <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                                    </button>
                                  ) : onAttachReceiptToGuide ? (
                                    <label
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500 hover:bg-amber-600 text-white border border-amber-600 cursor-pointer transition-colors"
                                      title="Anexar comprovante bancário (baixa automática para Pago)"
                                    >
                                      <Upload className="w-3 h-3" />
                                      <span>Comprovante</span>
                                      <input
                                        type="file"
                                        accept="application/pdf,image/*"
                                        className="hidden"
                                        onChange={e => {
                                          const f = e.target.files?.[0];
                                          if (f) onAttachReceiptToGuide(p.id, p.payableAmount, f);
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                  ) : null}
                                </div>
                              </td>

                              {/* 7. Ações */}
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {isP ? (
                                    <>
                                      {onSettleGuide && (
                                        <button
                                          type="button"
                                          onClick={() => onSettleGuide(p)}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200 cursor-pointer"
                                          title="Editar dados da baixa ou comprovante"
                                        >
                                          <Edit3 className="w-3 h-3" />
                                          <span>Baixa</span>
                                        </button>
                                      )}
                                      {p.isReconciled ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-400 border border-slate-200 dark:border-slate-700 cursor-not-allowed">
                                          <Lock className="w-3 h-3 text-amber-500" />
                                        </span>
                                      ) : onReopenGuide ? (
                                        <button
                                          type="button"
                                          onClick={() => onReopenGuide(p)}
                                          className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                          title="Reabrir guia para Pendente"
                                        >
                                          Reabrir
                                        </button>
                                      ) : null}
                                    </>
                                  ) : (
                                    onSettleGuide && (
                                      <button
                                        type="button"
                                        onClick={() => onSettleGuide(p)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer"
                                        title="Dar baixa nesta guia"
                                      >
                                        <Check className="w-3 h-3" />
                                        <span>Dar Baixa</span>
                                      </button>
                                    )
                                  )}

                                  {onEditGuide && (
                                    <button
                                      type="button"
                                      onClick={() => onEditGuide(p)}
                                      className="p-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 text-purple-700 dark:bg-purple-950/50 dark:hover:bg-purple-900/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800 cursor-pointer"
                                      title="Editar guia / Anexar múltiplos boletos"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  {onDeleteGuide && !p.isReconciled && (
                                    <button
                                      type="button"
                                      onClick={() => onDeleteGuide(p)}
                                      className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-400 border border-rose-200 dark:border-rose-800 cursor-pointer"
                                      title="Excluir guia"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">
            Fonte importada: <strong className="text-slate-700 dark:text-slate-200">{installment.sourceFileName || 'Planilha de Parcelamentos'}</strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
