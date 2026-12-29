import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Landmark, Calendar, DollarSign, Barcode, FileText, 
  Upload, Trash2, Check, AlertCircle, Loader2, ExternalLink, Paperclip, Plus, Layers
} from 'lucide-react';
import type { FinancialTransaction, FinancialTransactionAttachment, TaxInstallment, TaxType, User } from '../../types';
import { FinancialCategoryType, FinancialTransactionStatus } from '../../types';
import { uploadInvoiceAttachmentToStorage } from '../../services/financialInvoiceService';
import { openDocumentInNewTab } from '../../utils/documentViewer';
import { BRAZILIAN_TAX_UFS, detectTaxUfFromFields } from '../../utils/taxInvoiceParser';
import { formatBrl } from '../../utils/financialCalculations';

interface TaxManualModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    taxData: Partial<FinancialTransaction>,
    file?: File,
    options?: { linkAttachmentsToInstallmentId?: string }
  ) => Promise<void>;
  initialData?: FinancialTransaction | null;
  currentUser?: User | null;
  taxInstallments?: TaxInstallment[];
  onOpenInstallmentDetails?: (installmentId: string) => void;
}

interface TaxPreset {
  label: string;
  defaultBeneficiary: string;
  defaultCode: string;
  defaultDescription: string;
  badgeBg: string;
  badgeText: string;
}

const TAX_PRESETS: Record<TaxType, TaxPreset> = {
  PIS_COFINS: {
    label: 'PIS / COFINS (DARF)',
    defaultBeneficiary: 'Receita Federal do Brasil',
    defaultCode: '5856',
    defaultDescription: 'DARF Sicalc PIS / COFINS',
    badgeBg: 'bg-blue-100 dark:bg-blue-950/60',
    badgeText: 'text-blue-700 dark:text-blue-300'
  },
  ICMS: {
    label: 'ICMS Transporte (DARE/GNRE)',
    defaultBeneficiary: 'Secretaria da Fazenda de SP (SEFAZ)',
    defaultCode: '111-9',
    defaultDescription: 'DARE-SP ICMS Frete Transporte',
    badgeBg: 'bg-purple-100 dark:bg-purple-950/60',
    badgeText: 'text-purple-700 dark:text-purple-300'
  },
  CSLL: {
    label: 'CSLL Estimativa (DARF)',
    defaultBeneficiary: 'Receita Federal do Brasil',
    defaultCode: '2484',
    defaultDescription: 'DARF CSLL Estimativa Mensal',
    badgeBg: 'bg-emerald-100 dark:bg-emerald-950/60',
    badgeText: 'text-emerald-700 dark:text-emerald-300'
  },
  IRPJ: {
    label: 'IRPJ Estimativa (DARF)',
    defaultBeneficiary: 'Receita Federal do Brasil',
    defaultCode: '5993',
    defaultDescription: 'DARF IRPJ Estimativa Mensal',
    badgeBg: 'bg-amber-100 dark:bg-amber-950/60',
    badgeText: 'text-amber-700 dark:text-amber-300'
  },
  FGTS: {
    label: 'FGTS Digital',
    defaultBeneficiary: 'Caixa Econômica Federal / FGTS Digital',
    defaultCode: 'FGTS',
    defaultDescription: 'Guia FGTS Digital Mensal',
    badgeBg: 'bg-teal-100 dark:bg-teal-950/60',
    badgeText: 'text-teal-700 dark:text-teal-300'
  },
  INSS: {
    label: 'INSS / DCTFWeb',
    defaultBeneficiary: 'Receita Federal do Brasil / DCTFWeb',
    defaultCode: 'DCTF',
    defaultDescription: 'DARF Previdenciário DCTFWeb INSS',
    badgeBg: 'bg-rose-100 dark:bg-rose-950/60',
    badgeText: 'text-rose-700 dark:text-rose-300'
  },
  OUTROS: {
    label: 'Outro Tributo / Taxa',
    defaultBeneficiary: 'Órgão Arrecadador / Fisco',
    defaultCode: '',
    defaultDescription: 'Guia de Recolhimento Tributário',
    badgeBg: 'bg-slate-100 dark:bg-slate-800',
    badgeText: 'text-slate-700 dark:text-slate-300'
  }
};

export const TaxManualModal: React.FC<TaxManualModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
  currentUser,
  taxInstallments = [],
  onOpenInstallmentDetails,
}) => {
  const isEditing = Boolean(initialData && initialData.id);

  const [taxType, setTaxType] = useState<TaxType>('PIS_COFINS');
  const [taxUf, setTaxUf] = useState<string>('');
  const [description, setDescription] = useState('');
  const [beneficiary, setBeneficiary] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [taxPeriod, setTaxPeriod] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [principalAmount, setPrincipalAmount] = useState<string>('');
  const [fineAmount, setFineAmount] = useState<string>('');
  const [interestAmount, setInterestAmount] = useState<string>('');
  const [totalAmount, setTotalAmount] = useState<string>('');
  const [barcode, setBarcode] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<FinancialTransactionStatus>(FinancialTransactionStatus.Pendente);
  const [paymentDate, setPaymentDate] = useState('');
  const [settledByInstallmentId, setSettledByInstallmentId] = useState('');
  const [settledByInstallmentProtocol, setSettledByInstallmentProtocol] = useState('');
  const [linkPdfsToInstallment, setLinkPdfsToInstallment] = useState(true);

  // Múltiplos Boletos / Documentos anexados
  const [existingAttachments, setExistingAttachments] = useState<FinancialTransactionAttachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const boletoInputRef = useRef<HTMLInputElement>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inicializa dados quando o modal abre ou initialData muda
  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        setTaxType(initialData.taxType || 'OUTROS');
        setTaxUf(
          detectTaxUfFromFields({
            taxUf: initialData.taxUf,
            description: initialData.description,
            beneficiary: initialData.supplierOrClientName,
            notes: initialData.notes,
            documentNumber: initialData.documentNumber,
            attachmentName: initialData.attachmentName,
          })
        );
        setDescription(initialData.description || '');
        setBeneficiary(initialData.supplierOrClientName || '');
        setDocumentNumber(initialData.documentNumber || '');
        setTaxCode(initialData.taxCode || '');
        const resolvedInitialPeriod = initialData.taxPeriod || 
          initialData.description?.match(/Ref:?\s*(\d{2}\/\d{4})/i)?.[1] ||
          initialData.notes?.match(/PA:?\s*(\d{2}\/\d{4})/i)?.[1] ||
          initialData.notes?.match(/Ref:?\s*(\d{2}\/\d{4})/i)?.[1] ||
          '';
        setTaxPeriod(resolvedInitialPeriod);
        setDueDate(initialData.dueDate || new Date().toISOString().split('T')[0]);
        setPrincipalAmount(initialData.taxPrincipalAmount ? String(initialData.taxPrincipalAmount) : '');
        setFineAmount(initialData.taxFineAmount ? String(initialData.taxFineAmount) : '');
        setInterestAmount(initialData.taxInterestAmount ? String(initialData.taxInterestAmount) : '');
        setTotalAmount(initialData.amount ? String(initialData.amount) : '');
        setBarcode(initialData.barcode || '');
        setNotes(initialData.notes || '');
        setStatus(initialData.status || FinancialTransactionStatus.Pendente);
        setPaymentDate(initialData.paymentDate || '');
        setSettledByInstallmentId(initialData.settledByInstallmentId || '');
        setSettledByInstallmentProtocol(initialData.settledByInstallmentProtocol || '');
        setLinkPdfsToInstallment(true);

        // Hidrata múltiplos boletos salvos (mantendo compatibilidade com attachmentUrl único legado)
        const savedList: FinancialTransactionAttachment[] = [];
        if (Array.isArray(initialData.attachments) && initialData.attachments.length > 0) {
          initialData.attachments.forEach((att, idx) => {
            if (att && att.url) {
              savedList.push({
                id: att.id || `bol_saved_${idx}`,
                name: att.name || `Boleto ${idx + 1}.pdf`,
                url: att.url,
                size: att.size,
                type: att.type,
                uploadedAt: att.uploadedAt,
              });
            }
          });
        } else if (initialData.attachmentUrl) {
          savedList.push({
            id: `bol_legacy_${initialData.id || '1'}`,
            name: initialData.attachmentName || 'Boleto / Guia Tributária.pdf',
            url: initialData.attachmentUrl,
          });
        }
        setExistingAttachments(savedList);
        setPendingFiles([]);
      } else {
        const todayStr = new Date().toISOString().split('T')[0];
        setTaxType('PIS_COFINS');
        setTaxUf('');
        setDescription(TAX_PRESETS.PIS_COFINS.defaultDescription);
        setBeneficiary(TAX_PRESETS.PIS_COFINS.defaultBeneficiary);
        setDocumentNumber('');
        setTaxCode(TAX_PRESETS.PIS_COFINS.defaultCode);
        setTaxPeriod('');
        setDueDate(todayStr);
        setPrincipalAmount('');
        setFineAmount('');
        setInterestAmount('');
        setTotalAmount('');
        setBarcode('');
        setNotes('');
        setStatus(FinancialTransactionStatus.Pendente);
        setPaymentDate('');
        setSettledByInstallmentId('');
        setSettledByInstallmentProtocol('');
        setLinkPdfsToInstallment(true);
        setExistingAttachments([]);
        setPendingFiles([]);
      }
      setErrorMsg(null);
    }
  }, [isOpen, initialData]);

  if (!isOpen || typeof document === 'undefined') return null;

  // Troca de tipo de tributo: auto-preenche padrões se campos estiverem vazios ou forem os padrões anteriores
  const handleTaxTypeChange = (newType: TaxType) => {
    setTaxType(newType);
    const preset = TAX_PRESETS[newType];
    if (!description || Object.values(TAX_PRESETS).some(p => p.defaultDescription === description)) {
      setDescription(preset.defaultDescription);
    }
    if (!beneficiary || Object.values(TAX_PRESETS).some(p => p.defaultBeneficiary === beneficiary)) {
      setBeneficiary(preset.defaultBeneficiary);
    }
    if (!taxCode || Object.values(TAX_PRESETS).some(p => p.defaultCode === taxCode)) {
      setTaxCode(preset.defaultCode);
    }
  };

  // Recalcula o valor total automaticamente quando o usuário altera principal, multa ou juros
  const handlePrincipalChange = (val: string) => {
    setPrincipalAmount(val);
    recalcTotal(val, fineAmount, interestAmount);
  };

  const handleFineChange = (val: string) => {
    setFineAmount(val);
    recalcTotal(principalAmount, val, interestAmount);
  };

  const handleInterestChange = (val: string) => {
    setInterestAmount(val);
    recalcTotal(principalAmount, fineAmount, val);
  };

  const recalcTotal = (pStr: string, fStr: string, iStr: string) => {
    const p = parseFloat(pStr.replace(',', '.')) || 0;
    const f = parseFloat(fStr.replace(',', '.')) || 0;
    const i = parseFloat(iStr.replace(',', '.')) || 0;
    const sum = p + f + i;
    if (sum > 0) {
      setTotalAmount(sum.toFixed(2));
    }
  };

  const handleAddBoletoFiles = (files: FileList | File[]) => {
    const incoming = Array.from(files || []);
    if (incoming.length === 0) return;
    setPendingFiles(prev => [...prev, ...incoming]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const numTotal = parseFloat(totalAmount.replace(',', '.'));
    if (!numTotal || numTotal <= 0) {
      setErrorMsg('Informe um valor total a pagar válido maior que zero.');
      return;
    }

    if (!dueDate) {
      setErrorMsg('A data de vencimento da guia é obrigatória.');
      return;
    }

    if (!description.trim()) {
      setErrorMsg('Informe a descrição ou nome da guia.');
      return;
    }

    setIsSubmitting(true);
    try {
      const uploadedNow: FinancialTransactionAttachment[] = [];
      const baseId = initialData?.id || `tax_${Date.now()}`;
      const nowIso = new Date().toISOString();

      // Upload de todos os novos boletos selecionados para o Supabase Storage
      for (let idx = 0; idx < pendingFiles.length; idx++) {
        const file = pendingFiles[idx];
        try {
          const uploadedUrl = await uploadInvoiceAttachmentToStorage(
            file,
            baseId,
            `boleto_imposto_${idx + 1}`,
            file.name,
            file.type
          );
          if (uploadedUrl) {
            uploadedNow.push({
              id: `bol_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              name: file.name,
              url: uploadedUrl,
              size: file.size,
              type: file.type,
              uploadedAt: nowIso,
            });
          }
        } catch (uploadErr: any) {
          console.warn(`[TaxManualModal] Erro ao enviar boleto "${file.name}":`, uploadErr);
        }
      }

      const finalAttachments = [...existingAttachments, ...uploadedNow];
      const primaryAttachment = finalAttachments[0];

      const pVal = parseFloat(principalAmount.replace(',', '.')) || undefined;
      const fVal = parseFloat(fineAmount.replace(',', '.')) || undefined;
      const iVal = parseFloat(interestAmount.replace(',', '.')) || undefined;

      const isParceladoStatus = status === FinancialTransactionStatus.Parcelado;
      const selectedAgreement = isParceladoStatus && settledByInstallmentId
        ? taxInstallments.find(inst => inst.id === settledByInstallmentId)
        : undefined;
      const resolvedSettledProtocol = isParceladoStatus
        ? (selectedAgreement?.protocolNumber || settledByInstallmentProtocol.trim() || undefined)
        : undefined;

      const payload: Partial<FinancialTransaction> = {
        type: 'payable',
        description: description.trim(),
        amount: numTotal,
        dueDate,
        status,
        paymentDate: status === FinancialTransactionStatus.Pago ? (paymentDate || dueDate) : undefined,
        category: FinancialCategoryType.CustoImposto,
        costCenter: 'Fiscal / Tributário',
        documentNumber: documentNumber.trim() || undefined,
        supplierOrClientName: beneficiary.trim() || TAX_PRESETS[taxType].defaultBeneficiary,
        taxType,
        taxUf: taxUf.trim().toUpperCase() || undefined,
        taxCode: taxCode.trim() || undefined,
        taxPeriod: taxPeriod.trim() || undefined,
        taxPrincipalAmount: pVal,
        taxFineAmount: fVal,
        taxInterestAmount: iVal,
        barcode: barcode.trim() || undefined,
        notes: notes.trim() || `[Imposto] ${TAX_PRESETS[taxType].label}`,
        attachmentUrl: primaryAttachment?.url,
        attachmentName: primaryAttachment?.name,
        attachments: finalAttachments,
        settledByInstallmentId: isParceladoStatus ? (settledByInstallmentId || undefined) : undefined,
        settledByInstallmentProtocol: resolvedSettledProtocol,
      };

      await onSave(
        payload,
        pendingFiles[0] || undefined,
        isParceladoStatus && linkPdfsToInstallment && settledByInstallmentId && finalAttachments.length > 0
          ? { linkAttachmentsToInstallmentId: settledByInstallmentId }
          : undefined
      );
      onClose();
    } catch (err: any) {
      console.error('[TaxManualModal] Erro ao salvar guia:', err);
      setErrorMsg(err?.message || 'Erro ao salvar guia de imposto. Tente novamente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalBoletosCount = existingAttachments.length + pendingFiles.length;

  return createPortal(
    <div
      className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-[880px] max-h-[95vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Cabeçalho */}
        <div className="flex items-center justify-between px-7 py-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-2xl bg-purple-600/10 text-purple-600 dark:bg-purple-500/20 dark:text-purple-400">
              <Landmark className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white flex items-center gap-2.5 flex-wrap">
                {isEditing ? 'Editar Guia de Imposto / Tributo' : 'Novo Lançamento de Imposto / Tributo'}
                <span className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${TAX_PRESETS[taxType].badgeBg} ${TAX_PRESETS[taxType].badgeText}`}>
                  {TAX_PRESETS[taxType].label}
                </span>
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {isEditing 
                  ? 'Atualize os valores, código de barras ou boletos anexados da guia tributária.' 
                  : 'Cadastre guias fiscais e tributárias com sincronização em tempo real na nuvem.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            type="button"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulário */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-7 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Seleção do Tipo de Tributo */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              Tipo de Tributo / Guia Fiscal *
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(Object.keys(TAX_PRESETS) as TaxType[]).map((type) => {
                const isSelected = taxType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleTaxTypeChange(type)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold transition-all text-left border cursor-pointer ${
                      isSelected
                        ? 'bg-purple-600 text-white border-purple-600 shadow-md shadow-purple-600/25 ring-2 ring-purple-500/20'
                        : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-purple-300'
                    }`}
                  >
                    <div className="truncate">{TAX_PRESETS[type].label.split(' ')[0]}</div>
                    <div className={`text-[10px] truncate ${isSelected ? 'text-purple-100' : 'text-slate-400'}`}>
                      {TAX_PRESETS[type].defaultCode ? `Cód: ${TAX_PRESETS[type].defaultCode}` : 'Geral'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Linha 1: Descrição e Órgão Favorecido */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Descrição da Guia *
              </label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex: DARF Sicalc PIS/COFINS 02/2026"
                className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Órgão Favorecido / Beneficiário *
              </label>
              <input
                type="text"
                required
                value={beneficiary}
                onChange={(e) => setBeneficiary(e.target.value)}
                placeholder="Ex: Receita Federal do Brasil"
                className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
          </div>

          {/* Linha 2: Vencimento, UF, Código do Tributo, Período de Apuração e Nº Documento */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1 whitespace-nowrap">
                <Calendar className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                Vencimento *
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                UF (Estado)
              </label>
              <select
                value={taxUf}
                onChange={(e) => setTaxUf(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-bold cursor-pointer"
              >
                <option value="">Federal / Sem UF</option>
                {BRAZILIAN_TAX_UFS.map(uf => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Cód. Receita
              </label>
              <input
                type="text"
                value={taxCode}
                onChange={(e) => setTaxCode(e.target.value)}
                placeholder="Ex: 5856"
                className="w-full px-3 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Competência (PA)
              </label>
              <input
                type="text"
                value={taxPeriod}
                onChange={(e) => setTaxPeriod(e.target.value)}
                placeholder="Ex: 03/2026"
                className="w-full px-3 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 whitespace-nowrap">
                Nº Guia / Documento
              </label>
              <input
                type="text"
                value={documentNumber}
                onChange={(e) => setDocumentNumber(e.target.value)}
                placeholder="Ex: DARF-9812"
                className="w-full px-3 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
              />
            </div>
          </div>

          {/* Linha 3: Composição de Valores (Principal, Multa, Juros e Total) */}
          <div className="p-3.5 rounded-2xl bg-purple-50/50 dark:bg-purple-950/20 border border-purple-100 dark:border-purple-900/50 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-purple-900 dark:text-purple-200 flex items-center gap-1.5">
                <DollarSign className="w-3.5 h-3.5 text-purple-600" />
                Composição do Valor da Guia
              </span>
              <span className="text-[11px] text-purple-600 dark:text-purple-400 font-medium">
                Auto-soma ativada
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Valor Principal (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={principalAmount}
                  onChange={(e) => handlePrincipalChange(e.target.value)}
                  placeholder="0,00"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Multa (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={fineAmount}
                  onChange={(e) => handleFineChange(e.target.value)}
                  placeholder="0,00"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Juros / Encargos (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={interestAmount}
                  onChange={(e) => handleInterestChange(e.target.value)}
                  placeholder="0,00"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-purple-700 dark:text-purple-300 mb-1">
                  Total a Pagar (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full px-3 py-2 rounded-xl text-xs border-2 border-purple-500 bg-white dark:bg-slate-800 text-purple-700 dark:text-purple-300 outline-none font-mono font-black shadow-xs"
                />
              </div>
            </div>
          </div>

          {/* Linha 4: Código de Barras / Linha Digitável */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Barcode className="w-3.5 h-3.5 text-purple-500" />
                Linha Digitável / Código de Barras de Arrecadação
              </span>
              <span className="text-[10px] text-slate-400">
                Geralmente começa com o dígito 8
              </span>
            </label>
            <input
              type="text"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="85880000000-0 00000000000-0 00000000000-0 00000000000-0"
              className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500 font-mono tracking-wider"
            />
          </div>

          {/* Linha 5: Anexos de Múltiplos Boletos (PDF ou Imagem) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 uppercase tracking-wide">
                <FileText className="w-3.5 h-3.5 text-purple-500" />
                Boletos / Documentos (PDF ou Imagem — Múltiplos Boletos)
              </label>
              {totalBoletosCount > 0 && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-200 border border-purple-200 dark:border-purple-800">
                  {totalBoletosCount} {totalBoletosCount === 1 ? 'boleto anexado' : 'boletos anexados'}
                </span>
              )}
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleAddBoletoFiles(e.dataTransfer.files);
                }
              }}
              className="p-3.5 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-3"
            >
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => boletoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wide bg-purple-600/15 hover:bg-purple-600/25 dark:bg-purple-500/20 dark:hover:bg-purple-500/30 text-purple-700 dark:text-purple-200 border border-purple-400/60 dark:border-purple-600/70 cursor-pointer transition-all shrink-0 active:scale-95"
                >
                  {totalBoletosCount > 0 ? (
                    <Plus className="w-4 h-4 text-purple-600 dark:text-purple-300" />
                  ) : (
                    <Upload className="w-4 h-4 text-purple-600 dark:text-purple-300" />
                  )}
                  <span>{totalBoletosCount > 0 ? 'Anexar Boleto (+)' : 'Anexar Boleto'}</span>
                </button>
                <input
                  ref={boletoInputRef}
                  type="file"
                  multiple
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleAddBoletoFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {totalBoletosCount === 0
                    ? 'Nenhum boleto anexado — clique em "Anexar Boleto" ou arraste 1 ou vários PDFs/imagens aqui.'
                    : 'Você pode selecionar ou arrastar mais boletos para anexar vários arquivos nesta mesma guia.'}
                </span>
              </div>

              {/* Lista de Boletos Já Salvos no Supabase */}
              {(existingAttachments.length > 0 || pendingFiles.length > 0) && (
                <div className="space-y-1.5 pt-2 border-t border-slate-200/80 dark:border-slate-700/70 max-h-44 overflow-y-auto pr-1">
                  {existingAttachments.map((att, idx) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900/90 border border-emerald-200 dark:border-emerald-800/60 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                        <Paperclip className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="font-bold text-slate-800 dark:text-slate-100 truncate" title={att.name}>
                          {att.name || `Boleto ${idx + 1}.pdf`}
                        </span>
                        {att.size ? (
                          <span className="text-[10.5px] text-slate-400 font-mono shrink-0">
                            ({(att.size / 1024).toFixed(0)} KB)
                          </span>
                        ) : null}
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 shrink-0">
                          Salvo
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openDocumentInNewTab(att.url, att.name)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                          title="Visualizar boleto"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Abrir</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExistingAttachments(prev => prev.filter(item => item.id !== att.id))
                          }
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                          title="Remover este boleto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {pendingFiles.map((file, idx) => (
                    <div
                      key={`${file.name}_${file.size}_${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/70 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Check className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                        <span className="font-bold text-purple-900 dark:text-purple-200 truncate" title={file.name}>
                          {file.name}
                        </span>
                        <span className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono shrink-0">
                          ({(file.size / 1024).toFixed(0)} KB)
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-200/80 text-purple-900 dark:bg-purple-900/70 dark:text-purple-200 shrink-0">
                          Novo
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingFiles(prev => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer shrink-0"
                        title="Remover da fila"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Linha 6: Status da Guia e Observações */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Status de Quitação
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as FinancialTransactionStatus)}
                className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none cursor-pointer font-semibold"
              >
                <option value={FinancialTransactionStatus.Pendente}>Pendente (A recolher)</option>
                <option value={FinancialTransactionStatus.Pago}>Pago (Já quitado)</option>
                <option value={FinancialTransactionStatus.Atrasado}>Atrasado (Vencido)</option>
                <option value={FinancialTransactionStatus.Parcelado}>
                  Parcelada / Agregada a Parcelamento
                </option>
              </select>
            </div>

            {status === FinancialTransactionStatus.Pago && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Data do Pagamento
                </label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none font-bold"
                />
              </div>
            )}

            {status === FinancialTransactionStatus.Parcelado && (
              <div>
                <label className="block text-xs font-bold text-violet-700 dark:text-violet-300 mb-1 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  <span>Protocolo do Acordo de Parcelamento (Opcional)</span>
                </label>
                <select
                  value={settledByInstallmentId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSettledByInstallmentId(nextId);
                    const found = taxInstallments.find(i => i.id === nextId);
                    setSettledByInstallmentProtocol(found ? found.protocolNumber : '');
                  }}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-violet-300 dark:border-violet-700 bg-violet-50/70 dark:bg-violet-950/40 text-violet-900 dark:text-violet-100 outline-none cursor-pointer font-semibold"
                >
                  <option value="" className="bg-white dark:bg-slate-900">
                    — Selecionar acordo em Parcelamentos Ativos —
                  </option>
                  {taxInstallments.map(inst => (
                    <option key={inst.id} value={inst.id} className="bg-white dark:bg-slate-900">
                      [{inst.category}] {inst.protocolNumber} • {formatBrl(inst.monthlyForecastAmount)}/mês ({inst.paidInstallments}/{inst.totalInstallments})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {status === FinancialTransactionStatus.Parcelado && (
            <div className="p-3.5 rounded-2xl bg-violet-50/80 dark:bg-violet-950/35 border border-violet-200 dark:border-violet-800/70 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5 text-violet-900 dark:text-violet-200">
                <Layers className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <p className="font-bold">
                    Baixada p/ Acordo de Parcelamento — Sem Duplicidade no Financeiro
                  </p>
                  <p className="text-[11px] text-violet-700 dark:text-violet-300 leading-relaxed">
                    Esta guia sairá automaticamente de <strong>Contas em Atraso</strong>, <strong>Impostos a Pagar</strong> e <strong>A Pagar</strong>, evitando duplicar o débito já contabilizado em <strong>Parcelamentos Ativos</strong>.
                  </p>
                </div>
              </div>

              {!settledByInstallmentId && (
                <div>
                  <label className="block text-[11px] font-bold text-violet-800 dark:text-violet-300 mb-1">
                    Ou informe manualmente o nº do protocolo (opcional):
                  </label>
                  <input
                    type="text"
                    value={settledByInstallmentProtocol}
                    onChange={(e) => setSettledByInstallmentProtocol(e.target.value)}
                    placeholder="Ex.: 13.0699853800-10"
                    className="w-full px-3 py-1.5 rounded-xl text-xs font-mono border border-violet-300 dark:border-violet-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              )}

              {settledByInstallmentId && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-violet-200/80 dark:border-violet-800/60">
                  {totalBoletosCount > 0 ? (
                    <label className="inline-flex items-center gap-2 text-[11.5px] font-semibold text-violet-900 dark:text-violet-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={linkPdfsToInstallment}
                        onChange={(e) => setLinkPdfsToInstallment(e.target.checked)}
                        className="w-4 h-4 rounded border-violet-400 text-violet-600 focus:ring-violet-500 cursor-pointer"
                      />
                      <span>
                        Anexar automaticamente os {totalBoletosCount} PDF(s) desta guia nos{' '}
                        <strong>Anexos de Origem</strong> do acordo selecionado
                      </span>
                    </label>
                  ) : (
                    <span className="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                      Dica: anexe um boleto PDF acima para vinculá-lo também aos Anexos de Origem deste acordo.
                    </span>
                  )}

                  {onOpenInstallmentDetails && (
                    <button
                      type="button"
                      onClick={() => onOpenInstallmentDetails(settledByInstallmentId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-violet-600 hover:bg-violet-700 text-white shadow-2xs transition-colors cursor-pointer shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Ver Acordo / Anexos</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Observações Adicionais
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Ex: Guia referente à competência 02/2026. Recolhimento via conta Sicredi..."
              className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Botões de Ação */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-5 py-2.5 bg-linear-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-xs font-bold shadow-lg shadow-purple-600/30 transition-all cursor-pointer disabled:opacity-50 active:scale-95"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Salvando na nuvem...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{isEditing ? 'Salvar Alterações' : 'Salvar Guia'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
