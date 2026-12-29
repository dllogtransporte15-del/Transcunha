import { supabase } from '../supabase';
import type {
  FinancialTransaction,
  TaxInstallment,
  TaxInstallmentCategory,
  TaxInstallmentOriginAttachment,
  TaxType,
  User,
} from '../types';
import { FinancialTransactionStatus, FinancialCategoryType } from '../types';
import type {
  ParsedTaxInstallmentAgreement,
  ParsedTaxInstallmentParcel,
  TaxInstallmentsParseResult,
} from '../utils/taxInstallmentImportParser';

export const SUPABASE_TAXES_RECORD_ID = 890;
export const SUPABASE_TAX_INSTALLMENTS_RECORD_ID = 898;
export const TAXES_STORAGE_KEY = 'transcunha_financial_transactions';
export const TAX_INSTALLMENTS_STORAGE_KEY = 'transcunha_tax_installments';
export const TAXES_REALTIME_CHANNEL = 'transcunha_taxes_realtime_channel';
export const TAX_INSTALLMENTS_REALTIME_CHANNEL = 'transcunha_tax_installments_realtime_channel';

const INSTALLMENT_MERGE_TOLERANCE_BRL = 0.05;
export const TAX_INSTALLMENT_ORIGIN_STORAGE_BUCKET = 'shipment_attachments';
export const TAX_INSTALLMENT_ORIGIN_STORAGE_PREFIX = 'tax_installments_origin';
let taxInstallmentsTableAvailable: boolean | null = null;
let taxInstallmentAttachmentsTableAvailable: boolean | null = null;
let taxTransactionsTableAvailable: boolean | null = null;

// Helper de logs defensivos
const logTaxes = (...args: any[]) => {
  console.log('[TaxTransactionService]', ...args);
};

export interface RemoteTaxesResponse {
  transactions: FinancialTransaction[];
  success: boolean;
  updatedAt?: string;
  error?: any;
}

/**
 * Lê transações armazenadas no localStorage de forma segura
 */
export function getLocalTransactions(): FinancialTransaction[] {
  try {
    const raw = localStorage.getItem(TAXES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao ler transactions do localStorage:', err);
  }
  return [];
}

/**
 * Salva transações no localStorage
 */
export function setLocalTransactions(list: FinancialTransaction[]): void {
  try {
    localStorage.setItem(TAXES_STORAGE_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao gravar transactions no localStorage:', err);
  }
}

/**
 * Dispara evento broadcast WebSocket via Supabase para todos os outros navegadores
 */
export async function broadcastTaxesChange(action: 'create' | 'update' | 'delete' | 'batch_create', itemIds?: string[]) {
  try {
    const channel = supabase.channel(TAXES_REALTIME_CHANNEL);
    await channel.send({
      type: 'broadcast',
      event: 'taxes_changed',
      payload: {
        action,
        itemIds: itemIds || [],
        timestamp: new Date().toISOString()
      }
    });
    // Remove canal efêmero após disparo
    setTimeout(() => {
      try { supabase.removeChannel(channel); } catch {}
    }, 1500);
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao disparar broadcast de tributos:', err);
  }
}

/**
 * Busca a lista remota compartilhada de transações no Supabase (row 890 de profile_permissions)
 */
export async function fetchRemoteTaxTransactions(): Promise<RemoteTaxesResponse> {
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_TAXES_RECORD_ID)
      .maybeSingle();

    if (!error && data?.permissions) {
      const p = data.permissions;
      const list = Array.isArray(p.transactions) ? p.transactions : [];
      return {
        transactions: list,
        updatedAt: p.updatedAt,
        success: true
      };
    }

    if (!error && !data) {
      // Row 890 ainda não existe, cria vazia
      await supabase.from('profile_permissions').upsert({
        id: SUPABASE_TAXES_RECORD_ID,
        permissions: {
          transactions: [],
          updatedAt: new Date().toISOString()
        }
      });
      return { transactions: [], success: true };
    }

    console.warn('[TaxTransactionService] Erro ao carregar row 890 no Supabase:', error);
    return { transactions: getLocalTransactions(), success: false, error };
  } catch (err) {
    console.warn('[TaxTransactionService] Exceção ao consultar row 890:', err);
    return { transactions: getLocalTransactions(), success: false, error: err };
  }
}

/**
 * Salva a lista consolidada de transações no Supabase (row 890) e no localStorage
 */
export async function persistTransactionsToCloud(
  transactions: FinancialTransaction[],
  action: 'create' | 'update' | 'delete' | 'batch_create' = 'update',
  affectedIds?: string[]
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  
  // 1. Atualiza cache local
  setLocalTransactions(transactions);

  // 2. Dispara CustomEvent local imediato (mesma aba/janela)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('taxes_transactions_updated', {
      detail: { action, affectedIds, timestamp: nowIso }
    }));
  }

  // 3. Salva na nuvem compartilhada Supabase (row 890)
  let cloudSuccess = false;
  try {
    const { error } = await supabase.from('profile_permissions').upsert({
      id: SUPABASE_TAXES_RECORD_ID,
      permissions: {
        transactions,
        updatedAt: nowIso
      }
    });

    if (!error) {
      cloudSuccess = true;
    } else {
      console.warn('[TaxTransactionService] Erro ao salvar row 890 no Supabase:', error);
    }
  } catch (err) {
    console.warn('[TaxTransactionService] Exceção ao persistir row 890 no Supabase:', err);
  }

  // 4. Dispara broadcast para todos os outros usuários conectados
  broadcastTaxesChange(action, affectedIds);

  return cloudSuccess;
}

/**
 * Cria ou salva uma única transação tributária ou manual
 */
export async function saveTaxTransaction(
  item: Omit<FinancialTransaction, 'id' | 'createdAt'> | FinancialTransaction,
  currentUser?: User | null
): Promise<FinancialTransaction> {
  const nowIso = new Date().toISOString();
  const remoteRes = await fetchRemoteTaxTransactions();
  const baseList = remoteRes.success ? remoteRes.transactions : getLocalTransactions();

  let finalItem: FinancialTransaction;
  let isEdit = false;

  if ('id' in item && item.id) {
    isEdit = true;
    finalItem = {
      ...(item as FinancialTransaction),
      updatedAt: nowIso
    };
  } else {
    const prefix = (item as any).taxType ? 'tax' : 'tx';
    const newId = `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    finalItem = {
      ...item,
      id: newId,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdById: currentUser?.id,
    } as FinancialTransaction;
  }

  let updatedList: FinancialTransaction[];
  if (isEdit) {
    updatedList = baseList.map(t => t.id === finalItem.id ? finalItem : t);
  } else {
    // Insere no topo
    updatedList = [finalItem, ...baseList.filter(t => t.id !== finalItem.id)];
  }

  await persistTransactionsToCloud(updatedList, isEdit ? 'update' : 'create', [finalItem.id]);
  return finalItem;
}

/**
 * Salva um lote de guias de impostos (ex: importação OCR de múltiplas guias)
 * Salva todas atomicamente na nuvem e no storage em um único upsert e broadcast!
 */
export async function saveTaxTransactionsBatch(
  newItems: Array<Omit<FinancialTransaction, 'id' | 'createdAt'> | FinancialTransaction>,
  currentUser?: User | null
): Promise<FinancialTransaction[]> {
  const nowIso = new Date().toISOString();
  const remoteRes = await fetchRemoteTaxTransactions();
  const baseList = remoteRes.success ? remoteRes.transactions : getLocalTransactions();

  const preparedItems: FinancialTransaction[] = newItems.map((item, idx) => {
    if ('id' in item && item.id) {
      return {
        ...(item as FinancialTransaction),
        updatedAt: nowIso
      };
    }
    const prefix = (item as any).taxType ? 'tax' : 'tx';
    return {
      ...item,
      id: `${prefix}_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdById: currentUser?.id,
    } as FinancialTransaction;
  });

  const newIds = new Set(preparedItems.map(p => p.id));
  const mergedList = [...preparedItems, ...baseList.filter(t => !newIds.has(t.id))];

  await persistTransactionsToCloud(mergedList, 'batch_create', Array.from(newIds));
  return preparedItems;
}

/**
 * Atualiza campos parciais de uma transação tributária existente
 */
export async function updateTaxTransaction(
  id: string,
  updates: Partial<FinancialTransaction>
): Promise<FinancialTransaction | null> {
  const nowIso = new Date().toISOString();
  const remoteRes = await fetchRemoteTaxTransactions();
  const baseList = remoteRes.success ? remoteRes.transactions : getLocalTransactions();

  let targetItem: FinancialTransaction | null = null;
  const updatedList: FinancialTransaction[] = baseList.map(t => {
    if (t.id === id) {
      const updated: FinancialTransaction = {
        ...t,
        ...updates,
        updatedAt: nowIso
      };
      targetItem = updated;
      return updated;
    }
    return t;
  });

  if (!targetItem) {
    // Item pode estar apenas no localStorage
    const local = getLocalTransactions();
    const localUpdated: FinancialTransaction[] = local.map(t => {
      if (t.id === id) {
        const updated: FinancialTransaction = { ...t, ...updates, updatedAt: nowIso };
        targetItem = updated;
        return updated;
      }
      return t;
    });
    if (targetItem) {
      await persistTransactionsToCloud(localUpdated, 'update', [id]);
      return targetItem;
    }
    return null;
  }

  await persistTransactionsToCloud(updatedList, 'update', [id]);
  return targetItem;
}

/**
 * Remove IDs da tabela SQL espelho `public.tax_transactions` quando disponível.
 */
async function deleteTaxTransactionsFromSqlTable(ids: string[]): Promise<void> {
  if (taxTransactionsTableAvailable === false || ids.length === 0) return;
  try {
    const { error } = await supabase
      .from('tax_transactions')
      .delete()
      .in('id', ids);
    if (!error) {
      taxTransactionsTableAvailable = true;
    } else if (error.code === 'PGRST205' || error.code === '42P01') {
      taxTransactionsTableAvailable = false;
    }
  } catch {
    taxTransactionsTableAvailable = false;
  }
}

/**
 * Exclui permanentemente um lançamento de imposto ou transação manual
 */
export async function deleteTaxTransaction(id: string): Promise<boolean> {
  const remoteRes = await fetchRemoteTaxTransactions();
  const baseList = remoteRes.success ? remoteRes.transactions : getLocalTransactions();

  const filtered = baseList.filter(t => t.id !== id);
  await persistTransactionsToCloud(filtered, 'delete', [id]);
  await deleteTaxTransactionsFromSqlTable([id]);
  return true;
}

/**
 * Exclui um lote de lançamentos tributários duplicados atomicamente na nuvem Supabase (row 890 + SQL espelho).
 * Proteção obrigatória: nunca exclui lançamentos marcados com `isReconciled` (Auditado OFX).
 */
export async function deleteTaxTransactionsBatch(ids: string[]): Promise<{
  success: boolean;
  deletedIds: string[];
  deletedCount: number;
  remainingTransactions: FinancialTransaction[];
  error?: string;
}> {
  const cleanIds = Array.from(new Set((ids || []).filter(Boolean)));
  if (cleanIds.length === 0) {
    return {
      success: false,
      deletedIds: [],
      deletedCount: 0,
      remainingTransactions: getLocalTransactions(),
      error: 'Nenhum lançamento selecionado para exclusão.',
    };
  }

  try {
    const remoteRes = await fetchRemoteTaxTransactions();
    const baseList = remoteRes.success ? remoteRes.transactions : getLocalTransactions();
    const targetSet = new Set(cleanIds);

    const actuallyDeletedIds: string[] = [];
    const remaining: FinancialTransaction[] = [];

    for (const tx of baseList) {
      if (targetSet.has(tx.id) && !tx.isReconciled) {
        actuallyDeletedIds.push(tx.id);
      } else {
        remaining.push(tx);
      }
    }

    if (actuallyDeletedIds.length === 0) {
      return {
        success: true,
        deletedIds: [],
        deletedCount: 0,
        remainingTransactions: baseList,
      };
    }

    const cloudOk = await persistTransactionsToCloud(remaining, 'delete', actuallyDeletedIds);
    await deleteTaxTransactionsFromSqlTable(actuallyDeletedIds);

    return {
      success: cloudOk,
      deletedIds: actuallyDeletedIds,
      deletedCount: actuallyDeletedIds.length,
      remainingTransactions: remaining,
      error: cloudOk ? undefined : 'Alteração salva localmente, mas houve falha ao confirmar no Supabase.',
    };
  } catch (err: any) {
    console.error('[TaxTransactionService] Erro ao excluir lote de duplicados:', err);
    return {
      success: false,
      deletedIds: [],
      deletedCount: 0,
      remainingTransactions: getLocalTransactions(),
      error: err?.message || 'Erro ao excluir lançamentos duplicados.',
    };
  }
}

/**
 * Assina atualizações em tempo real para sincronização instantânea entre todos os usuários conectados
 */
export function subscribeToTaxTransactions(onUpdate: (detail?: any) => void): () => void {
  let isMounted = true;
  const channelName = `taxes_rt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const channel = supabase.channel(channelName);

  // 1. WebSocket Broadcast: disparado explicitamente após qualquer create/update/delete
  channel.on('broadcast', { event: 'taxes_changed' }, (payload: any) => {
    if (isMounted) {
      logTaxes('⚡ [Realtime Broadcast] Alteração de tributos recebida:', payload);
      onUpdate(payload);
    }
  });

  // 2. Postgres Changes: escuta alterações diretas na tabela profile_permissions (row 890)
  channel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'profile_permissions' },
    (payload: any) => {
      if (isMounted) {
        const rowId = payload?.new?.id ?? payload?.old?.id;
        if (rowId === SUPABASE_TAXES_RECORD_ID || rowId === 890 || !rowId) {
          logTaxes('⚡ [Postgres Changes] Row 890 modificada no Supabase');
          onUpdate(payload);
        }
      }
    }
  );

  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      logTaxes('✅ Canal Realtime de Impostos e Tributos conectado com sucesso');
    }
  });

  // 3. Ouvinte de eventos no mesmo navegador (CustomEvent)
  const handleLocal = (e: Event) => {
    if (isMounted) {
      onUpdate((e as CustomEvent).detail);
    }
  };
  window.addEventListener('taxes_transactions_updated', handleLocal);

  // 4. Ouvinte de mudanças em outras abas do mesmo navegador (storage event)
  const handleStorage = (e: StorageEvent) => {
    if (e.key === TAXES_STORAGE_KEY && isMounted) {
      onUpdate({ action: 'storage_sync' });
    }
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    isMounted = false;
    try { supabase.removeChannel(channel); } catch {}
    window.removeEventListener('taxes_transactions_updated', handleLocal);
    window.removeEventListener('storage', handleStorage);
  };
}

// ============================================================================
// PARCELAMENTOS TRIBUTÁRIOS (tax_installments) + MERGE INTELIGENTE IDEMPOTENTE
// ============================================================================

export type TaxInstallmentDryRunAction = 'already_linked' | 'merge_link' | 'insert_new';

export interface TaxInstallmentMatchedTxSummary {
  id: string;
  description: string;
  dueDate: string;
  taxPeriod?: string;
  amount: number;
  status: FinancialTransactionStatus;
  isPaid: boolean;
  hasReceipt: boolean;
  isReconciled: boolean;
  amountDiff: number;
}

export interface TaxInstallmentDryRunParcelItem {
  parcel: ParsedTaxInstallmentParcel;
  action: TaxInstallmentDryRunAction;
  matchedTx?: TaxInstallmentMatchedTxSummary;
  /** Candidato opcional no mesmo mês/categoria com pequena diferença de atualização SELIC (> R$ 0,05) */
  possibleSelicMatch?: TaxInstallmentMatchedTxSummary;
  reason: string;
}

export interface TaxInstallmentDryRunAgreementSummary {
  agreement: ParsedTaxInstallmentAgreement['agreement'];
  sheetName: string;
  isExistingAgreement: boolean;
  parcels: TaxInstallmentDryRunParcelItem[];
  alreadyLinkedCount: number;
  mergeLinkCount: number;
  insertNewPaidCount: number;
  insertNewPendingCount: number;
  selicHintsCount: number;
}

export interface TaxInstallmentImportPreview {
  fileName: string;
  agreements: TaxInstallmentDryRunAgreementSummary[];
  totals: {
    agreementsCount: number;
    newAgreementsCount: number;
    updatedAgreementsCount: number;
    totalParcels: number;
    alreadyLinkedCount: number;
    mergeLinkCount: number;
    insertNewCount: number;
    insertNewPaidCount: number;
    insertNewPendingCount: number;
    preservedOfxCount: number;
    preservedReceiptCount: number;
    selicHintsCount: number;
    originalAmount: number;
    interestAmount: number;
    remainingBalance: number;
    monthlyForecastAmount: number;
    federalMonthlyForecast: number;
    icmsMonthlyForecast: number;
  };
  warnings: string[];
  errors: string[];
}

export interface TaxInstallmentApplyResult {
  success: boolean;
  cloudPersisted: boolean;
  agreementsUpserted: number;
  mergedCount: number;
  insertedCount: number;
  alreadyLinkedCount: number;
  installments: TaxInstallment[];
  transactions: FinancialTransaction[];
  affectedTransactions: FinancialTransaction[];
  error?: string;
}

export interface TaxInstallmentOriginUploadInput {
  file: File;
  description?: string;
  amount?: number;
  competencePeriod?: string;
}

export interface TaxInstallmentOriginAttachmentResult {
  success: boolean;
  attachments?: TaxInstallmentOriginAttachment[];
  installments: TaxInstallment[];
  error?: string;
}

function normalizeOriginAttachments(raw: any, fallbackInstallmentId?: string): TaxInstallmentOriginAttachment[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: TaxInstallmentOriginAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const fileUrl = String(item.fileUrl || item.file_url || '').trim();
    if (!id || !fileUrl || seen.has(id)) continue;
    seen.add(id);
    const parsedAmt = item.amount !== undefined && item.amount !== null && item.amount !== ''
      ? Number(item.amount)
      : undefined;
    list.push({
      id,
      installmentId: String(item.installmentId || item.installment_id || fallbackInstallmentId || ''),
      fileName: String(item.fileName || item.file_name || 'guia_original.pdf'),
      fileUrl,
      storagePath: item.storagePath || item.storage_path || undefined,
      fileSize: item.fileSize !== undefined ? Number(item.fileSize) : (item.file_size !== undefined ? Number(item.file_size) : undefined),
      mimeType: item.mimeType || item.mime_type || 'application/pdf',
      description: String(item.description || item.fileName || item.file_name || 'Guia original'),
      amount: parsedAmt !== undefined && Number.isFinite(parsedAmt) ? Number(parsedAmt.toFixed(2)) : undefined,
      competencePeriod: item.competencePeriod || item.competence_period || undefined,
      uploadedById: item.uploadedById || item.uploaded_by_id || undefined,
      uploadedByName: item.uploadedByName || item.uploaded_by_name || undefined,
      createdAt: String(item.createdAt || item.created_at || new Date().toISOString()),
    });
  }
  return list;
}

function mapInstallmentToDbRow(inst: TaxInstallment) {
  const computedTotal =
    inst.totalAmount !== undefined && Number.isFinite(inst.totalAmount)
      ? inst.totalAmount
      : Number(((inst.originalAmount || 0) + (inst.interestAmount || 0)).toFixed(2));
  return {
    id: inst.id,
    protocol_number: inst.protocolNumber,
    short_code: inst.shortCode || null,
    title: inst.title,
    category: inst.category,
    cnpj: inst.cnpj || null,
    taxes_included: Array.isArray(inst.taxesIncluded) ? inst.taxesIncluded : [],
    request_date: inst.requestDate || null,
    expected_end_date: inst.expectedEndDate || null,
    total_installments: inst.totalInstallments,
    paid_installments: inst.paidInstallments,
    original_amount: Number((inst.originalAmount || 0).toFixed(2)),
    interest_amount: Number((inst.interestAmount || 0).toFixed(2)),
    total_amount: Number((computedTotal || 0).toFixed(2)),
    paid_amount: Number((inst.paidAmount || 0).toFixed(2)),
    remaining_balance: Number((inst.remainingBalance || 0).toFixed(2)),
    original_installment_amount: Number((inst.originalInstallmentAmount || 0).toFixed(2)),
    monthly_forecast_amount: Number((inst.monthlyForecastAmount || 0).toFixed(2)),
    reference_date: inst.referenceDate || null,
    status: inst.status || 'Ativo',
    source_file_name: inst.sourceFileName || null,
    notes: inst.notes || null,
    origin_attachments: normalizeOriginAttachments(inst.originAttachments, inst.id),
    created_at: inst.createdAt,
    updated_at: inst.updatedAt || new Date().toISOString(),
  };
}

function mapDbRowToInstallment(row: any): TaxInstallment {
  const id = String(row.id);
  const originalAmount = Number(row.original_amount ?? row.originalAmount ?? 0);
  const interestAmount = Number(row.interest_amount ?? row.interestAmount ?? 0);
  const rawTotal = row.total_amount ?? row.totalAmount;
  const totalAmount =
    rawTotal !== undefined && rawTotal !== null && Number(rawTotal) > 0
      ? Number(rawTotal)
      : Number((originalAmount + interestAmount).toFixed(2));
  return {
    id,
    protocolNumber: String(row.protocol_number || row.protocolNumber || ''),
    shortCode: String(row.short_code || row.shortCode || row.protocol_number || ''),
    title: String(row.title || ''),
    category: (row.category === 'ICMS' ? 'ICMS' : 'FEDERAL') as TaxInstallmentCategory,
    cnpj: row.cnpj || undefined,
    taxesIncluded: Array.isArray(row.taxes_included)
      ? row.taxes_included
      : Array.isArray(row.taxesIncluded)
      ? row.taxesIncluded
      : [],
    requestDate: row.request_date || row.requestDate || undefined,
    expectedEndDate: row.expected_end_date || row.expectedEndDate || undefined,
    totalInstallments: Number(row.total_installments ?? row.totalInstallments ?? 0),
    paidInstallments: Number(row.paid_installments ?? row.paidInstallments ?? 0),
    originalAmount,
    interestAmount,
    totalAmount,
    paidAmount: Number(row.paid_amount ?? row.paidAmount ?? 0),
    remainingBalance: Number(row.remaining_balance ?? row.remainingBalance ?? 0),
    originalInstallmentAmount: Number(row.original_installment_amount ?? row.originalInstallmentAmount ?? 0),
    monthlyForecastAmount: Number(row.monthly_forecast_amount ?? row.monthlyForecastAmount ?? 0),
    referenceDate: row.reference_date || row.referenceDate || undefined,
    status: (row.status === 'Quitado' || row.status === 'Cancelado' ? row.status : 'Ativo'),
    sourceFileName: row.source_file_name || row.sourceFileName || undefined,
    notes: row.notes || undefined,
    originAttachments: normalizeOriginAttachments(row.origin_attachments ?? row.originAttachments, id),
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    updatedAt: row.updated_at || row.updatedAt || undefined,
  };
}

function mapAttachmentToDbRow(att: TaxInstallmentOriginAttachment) {
  return {
    id: att.id,
    installment_id: att.installmentId,
    file_name: att.fileName,
    file_url: att.fileUrl,
    storage_path: att.storagePath || null,
    file_size: att.fileSize ?? null,
    mime_type: att.mimeType || 'application/pdf',
    description: att.description || att.fileName,
    amount: att.amount !== undefined ? Number(att.amount.toFixed(2)) : null,
    competence_period: att.competencePeriod || null,
    uploaded_by_id: att.uploadedById || null,
    uploaded_by_name: att.uploadedByName || null,
    created_at: att.createdAt || new Date().toISOString(),
  };
}

function mapTxToTaxTransactionsDbRow(tx: FinancialTransaction) {
  return {
    id: tx.id,
    type: tx.type || 'payable',
    description: tx.description,
    amount: Number((tx.amount || 0).toFixed(2)),
    due_date: tx.dueDate,
    payment_date: tx.paymentDate || null,
    paid_amount: tx.paidAmount !== undefined ? Number(tx.paidAmount.toFixed(2)) : null,
    status: tx.status,
    category: tx.category || FinancialCategoryType.CustoImposto,
    cost_center: tx.costCenter || 'Fiscal / Tributário',
    document_number: tx.documentNumber || null,
    supplier_or_client_name: tx.supplierOrClientName || null,
    tax_type: tx.taxType || null,
    tax_uf: tx.taxUf || null,
    tax_code: tx.taxCode || null,
    tax_period: tx.taxPeriod || null,
    tax_principal_amount: tx.taxPrincipalAmount ?? null,
    tax_fine_amount: tx.taxFineAmount ?? null,
    tax_interest_amount: tx.taxInterestAmount ?? null,
    barcode: tx.barcode || null,
    attachment_url: tx.attachmentUrl || null,
    attachment_name: tx.attachmentName || null,
    receipt_file_url: tx.receiptFileUrl || null,
    receipt_file_name: tx.receiptFileName || null,
    is_reconciled: Boolean(tx.isReconciled),
    reconciled_at: tx.reconciledAt || null,
    ofx_transaction_id: tx.ofxTransactionId || null,
    installment_id: tx.installmentId || null,
    installment_number: tx.installmentNumber ?? null,
    installment_total: tx.installmentTotal ?? null,
    installment_protocol: tx.installmentProtocol || null,
    dedup_key: tx.dedupKey || null,
    notes: tx.notes || null,
    created_by_id: tx.createdById || null,
    created_at: tx.createdAt || new Date().toISOString(),
    updated_at: tx.updatedAt || new Date().toISOString(),
  };
}

export function getLocalTaxInstallments(): TaxInstallment[] {
  try {
    const raw = localStorage.getItem(TAX_INSTALLMENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao ler parcelamentos do localStorage:', err);
  }
  return [];
}

export function setLocalTaxInstallments(list: TaxInstallment[]): void {
  try {
    localStorage.setItem(TAX_INSTALLMENTS_STORAGE_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao gravar parcelamentos no localStorage:', err);
  }
}

async function broadcastTaxInstallmentsChange(action: 'upsert' | 'delete') {
  try {
    const channel = supabase.channel(TAX_INSTALLMENTS_REALTIME_CHANNEL);
    await channel.send({
      type: 'broadcast',
      event: 'tax_installments_changed',
      payload: { action, timestamp: new Date().toISOString() },
    });
    setTimeout(() => {
      try { supabase.removeChannel(channel); } catch {}
    }, 1500);
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao disparar broadcast de parcelamentos:', err);
  }
}

/**
 * Carrega acordos de parcelamento da tabela `public.tax_installments` (se já migrada)
 * com fallback transparente para `profile_permissions` (row 898) e `localStorage`.
 */
export async function fetchTaxInstallments(): Promise<{
  installments: TaxInstallment[];
  success: boolean;
  source: 'table' | 'cloud_mirror' | 'local';
}> {
  if (taxInstallmentsTableAvailable !== false) {
    try {
      const { data, error } = await supabase
        .from('tax_installments')
        .select('*')
        .order('category', { ascending: true })
        .order('protocol_number', { ascending: true });

      if (!error && Array.isArray(data)) {
        taxInstallmentsTableAvailable = true;
        let mapped = data.map(mapDbRowToInstallment);

        // Também busca anexos na tabela filha `public.tax_installment_attachments` se disponível
        if (mapped.length > 0 && taxInstallmentAttachmentsTableAvailable !== false) {
          try {
            const { data: attRows, error: attErr } = await supabase
              .from('tax_installment_attachments')
              .select('*')
              .order('created_at', { ascending: true });
            if (!attErr && Array.isArray(attRows)) {
              taxInstallmentAttachmentsTableAvailable = true;
              const byInst = new Map<string, TaxInstallmentOriginAttachment[]>();
              for (const r of attRows) {
                const norm = normalizeOriginAttachments([r], String(r.installment_id || ''))[0];
                if (!norm) continue;
                const arr = byInst.get(norm.installmentId) || [];
                arr.push(norm);
                byInst.set(norm.installmentId, arr);
              }
              mapped = mapped.map(inst => {
                const mergedAtts = normalizeOriginAttachments(
                  [...(inst.originAttachments || []), ...(byInst.get(inst.id) || [])],
                  inst.id
                );
                return { ...inst, originAttachments: mergedAtts };
              });
            } else if (attErr && (attErr.code === 'PGRST205' || attErr.code === '42P01')) {
              taxInstallmentAttachmentsTableAvailable = false;
            }
          } catch {
            taxInstallmentAttachmentsTableAvailable = false;
          }
        }

        if (mapped.length > 0) {
          setLocalTaxInstallments(mapped);
          return { installments: mapped, success: true, source: 'table' };
        }
        // Se tabela existe mas está vazia, checa se há dados no espelho row 898
      } else if (error && (error.code === 'PGRST205' || error.code === '42P01')) {
        taxInstallmentsTableAvailable = false;
      }
    } catch {
      taxInstallmentsTableAvailable = false;
    }
  }

  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_TAX_INSTALLMENTS_RECORD_ID)
      .maybeSingle();

    if (!error && data?.permissions) {
      const rawList = Array.isArray(data.permissions.installments)
        ? (data.permissions.installments as any[])
        : [];
      const list = rawList.map(mapDbRowToInstallment);
      setLocalTaxInstallments(list);
      return { installments: list, success: true, source: 'cloud_mirror' };
    }
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao consultar row 898 de parcelamentos:', err);
  }

  return { installments: getLocalTaxInstallments(), success: false, source: 'local' };
}

/**
 * Persiste acordos de parcelamento de forma idempotente (UPSERT por `protocol_number`)
 * na tabela `public.tax_installments` (quando disponível) + espelho nuvem row 898 + localStorage.
 */
export async function persistTaxInstallmentsToCloud(
  installments: TaxInstallment[]
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  // Deduplica estritamente por protocolNumber (UNIQUE)
  const byProtocol = new Map<string, TaxInstallment>();
  for (const inst of installments) {
    if (!inst?.protocolNumber) continue;
    byProtocol.set(inst.protocolNumber.trim(), { ...inst, updatedAt: inst.updatedAt || nowIso });
  }
  const deduped = Array.from(byProtocol.values());

  setLocalTaxInstallments(deduped);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tax_installments_updated', {
      detail: { count: deduped.length, timestamp: nowIso },
    }));
  }

  let tableOk = false;
  if (taxInstallmentsTableAvailable !== false && deduped.length > 0) {
    try {
      const dbRows = deduped.map(mapInstallmentToDbRow);
      const { error } = await supabase
        .from('tax_installments')
        .upsert(dbRows, { onConflict: 'protocol_number' });
      if (!error) {
        taxInstallmentsTableAvailable = true;
        tableOk = true;
      } else if (error.code === 'PGRST205' || error.code === '42P01') {
        taxInstallmentsTableAvailable = false;
      } else {
        console.warn('[TaxTransactionService] Erro ao fazer upsert em public.tax_installments:', error);
      }
    } catch {
      taxInstallmentsTableAvailable = false;
    }
  }

  let mirrorOk = false;
  try {
    const { error } = await supabase.from('profile_permissions').upsert({
      id: SUPABASE_TAX_INSTALLMENTS_RECORD_ID,
      permissions: {
        installments: deduped,
        updatedAt: nowIso,
      },
    });
    if (!error) mirrorOk = true;
  } catch (err) {
    console.warn('[TaxTransactionService] Erro ao salvar row 898:', err);
  }

  broadcastTaxInstallmentsChange('upsert');
  return tableOk || mirrorOk;
}

/**
 * Sincroniza opcionalmente guias fiscais na tabela SQL `public.tax_transactions` quando ela existir.
 */
async function mirrorTaxTransactionsToSqlTable(items: FinancialTransaction[]): Promise<void> {
  if (taxTransactionsTableAvailable === false || items.length === 0) return;
  try {
    const rows = items.map(mapTxToTaxTransactionsDbRow);
    const { error } = await supabase
      .from('tax_transactions')
      .upsert(rows, { onConflict: 'id' });
    if (!error) {
      taxTransactionsTableAvailable = true;
    } else if (error.code === 'PGRST205' || error.code === '42P01') {
      taxTransactionsTableAvailable = false;
    }
  } catch {
    taxTransactionsTableAvailable = false;
  }
}

export function subscribeToTaxInstallments(onUpdate: () => void): () => void {
  let isMounted = true;
  const channelName = `tax_inst_rt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const channel = supabase.channel(channelName);

  channel.on('broadcast', { event: 'tax_installments_changed' }, () => {
    if (isMounted) onUpdate();
  });

  channel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'profile_permissions' },
    (payload: any) => {
      if (!isMounted) return;
      const rowId = payload?.new?.id ?? payload?.old?.id;
      if (rowId === SUPABASE_TAX_INSTALLMENTS_RECORD_ID || rowId === 898) {
        onUpdate();
      }
    }
  );

  channel.subscribe();

  const handleLocal = () => { if (isMounted) onUpdate(); };
  const handleStorage = (e: StorageEvent) => {
    if (e.key === TAX_INSTALLMENTS_STORAGE_KEY && isMounted) onUpdate();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('tax_installments_updated', handleLocal);
    window.addEventListener('storage', handleStorage);
  }

  return () => {
    isMounted = false;
    try { supabase.removeChannel(channel); } catch {}
    if (typeof window !== 'undefined') {
      window.removeEventListener('tax_installments_updated', handleLocal);
      window.removeEventListener('storage', handleStorage);
    }
  };
}

/**
 * Classifica uma transação fiscal existente como 'ICMS' ou 'FEDERAL' para o merge anti-duplicidade.
 * Reconhece explicitamente guias DARF / código 1124 (Parcelamento Simplificado RFB) mesmo quando
 * o operador tenha salvo a guia avulsa sob outro taxType.
 */
export function resolveTxInstallmentCategory(tx: FinancialTransaction): TaxInstallmentCategory {
  const combined = `${tx.description || ''} ${tx.documentNumber || ''} ${tx.taxCode || ''} ${tx.notes || ''} ${tx.supplierOrClientName || ''}`
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // DARF 1124 ou menção explícita a DARF / Receita Federal -> FEDERAL
  if (
    /\b1124\b/.test(combined) ||
    /\bDARF\b/.test(combined) ||
    combined.includes('RECEITA FEDERAL') ||
    /\bRFB\b/.test(combined) ||
    combined.includes('DCTFWEB') ||
    combined.includes('SICALC')
  ) {
    return 'FEDERAL';
  }

  if (
    tx.taxType === 'ICMS' ||
    combined.includes('ICMS') ||
    /\bDARE\b/.test(combined) ||
    /\bDAE\b/.test(combined) ||
    /\bGNRE\b/.test(combined) ||
    combined.includes('ARRECADACAO ESTADUAL') ||
    combined.includes('SEFAZ')
  ) {
    return 'ICMS';
  }

  return 'FEDERAL';
}

function extractTxYearMonths(tx: FinancialTransaction): Set<string> {
  const months = new Set<string>();
  const due = String(tx.dueDate || '').trim();
  if (/^\d{4}-\d{2}/.test(due)) {
    months.add(due.slice(0, 7));
  }
  const period = String(tx.taxPeriod || '').trim();
  const mmYyyy = period.match(/^(\d{2})\/(\d{4})$/);
  if (mmYyyy) {
    months.add(`${mmYyyy[2]}-${mmYyyy[1]}`);
  }
  const ddMmYyyy = period.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (ddMmYyyy) {
    months.add(`${ddMmYyyy[3]}-${ddMmYyyy[2]}`);
  }
  return months;
}

function isTaxPayableCandidate(tx: FinancialTransaction): boolean {
  if (
    !tx ||
    tx.type !== 'payable' ||
    tx.status === FinancialTransactionStatus.Cancelado ||
    tx.status === FinancialTransactionStatus.Parcelado
  ) {
    return false;
  }
  if (tx.taxType) return true;
  const cat = String(tx.category || '').toLowerCase();
  const desc = String(tx.description || '').toLowerCase();
  return (
    cat.includes('imposto') ||
    cat.includes('tributo') ||
    /\b(?:darf|dare|dae|gnre|icms|pis|cofins|inss|fgts|irpj|csll|dctfweb|parcelamento)\b/i.test(desc)
  );
}

function toMatchedTxSummary(tx: FinancialTransaction, targetAmount: number): TaxInstallmentMatchedTxSummary {
  const txAmt = Number(tx.amount || 0);
  const txPaidAmt = Number(tx.paidAmount || 0);
  const diffMain = Math.abs(txAmt - targetAmount);
  const diffPaid = txPaidAmt > 0 ? Math.abs(txPaidAmt - targetAmount) : Number.POSITIVE_INFINITY;
  const bestDiff = Number(Math.min(diffMain, diffPaid).toFixed(2));
  const isPaid = tx.status === FinancialTransactionStatus.Pago || Boolean(tx.receiptFileUrl);

  return {
    id: tx.id,
    description: tx.description,
    dueDate: tx.dueDate,
    taxPeriod: tx.taxPeriod,
    amount: txAmt,
    status: tx.status,
    isPaid,
    hasReceipt: Boolean(tx.receiptFileUrl),
    isReconciled: Boolean(tx.isReconciled),
    amountDiff: bestDiff,
  };
}

/**
 * Executa a simulação completa (Dry-Run) de importação da planilha de parcelamentos
 * aplicando a regra estrita anti-duplicidade em 3 passos:
 * 1) `dedup_key` já existe -> `'already_linked'` (idempotente, sem duplicar);
 * 2) Guia sem `installment_id` no mesmo mês de vencimento/competência, mesma categoria (`ICMS`/`FEDERAL`)
 *    e mesmo valor (tolerância de R$ 0,05) -> `'merge_link'` (UPDATE preservando Pago, Comprovante e Auditado OFX);
 * 3) Caso contrário -> `'insert_new'` (`Pago` se quitada na planilha, `Pendente` se futura).
 *
 * O parâmetro opcional `manualMergeOverrides` (`dedupKey -> existingTxId`) permite ao operador,
 * durante a pré-visualização Dry-Run, optar manualmente por vincular uma guia sugerida com diferença de SELIC.
 */
export function buildTaxInstallmentImportPreview(
  parsed: TaxInstallmentsParseResult,
  existingTransactions: FinancialTransaction[],
  existingInstallments: TaxInstallment[],
  manualMergeOverrides: Record<string, string> = {}
): TaxInstallmentImportPreview {
  const existingByDedupKey = new Map<string, FinancialTransaction>();
  const existingById = new Map<string, FinancialTransaction>();
  const unlinkedCandidates: FinancialTransaction[] = [];

  for (const tx of existingTransactions || []) {
    if (!tx || !tx.id) continue;
    existingById.set(tx.id, tx);
    if (tx.dedupKey && tx.status !== FinancialTransactionStatus.Cancelado) {
      existingByDedupKey.set(tx.dedupKey.trim(), tx);
    }
    if (isTaxPayableCandidate(tx) && !tx.installmentId) {
      unlinkedCandidates.push(tx);
    }
  }

  const existingProtocolSet = new Set(
    (existingInstallments || []).map(i => String(i.protocolNumber || '').trim())
  );

  // Evita que duas parcelas do mesmo lote reclamem a mesma guia existente
  const claimedTxIds = new Set<string>();
  for (const [dKey, txId] of Object.entries(manualMergeOverrides || {})) {
    if (dKey && txId && existingById.has(txId)) {
      claimedTxIds.add(txId);
    }
  }

  const agreementSummaries: TaxInstallmentDryRunAgreementSummary[] = [];
  let alreadyLinkedCount = 0;
  let mergeLinkCount = 0;
  let insertNewPaidCount = 0;
  let insertNewPendingCount = 0;
  let preservedOfxCount = 0;
  let preservedReceiptCount = 0;
  let selicHintsCount = 0;

  for (const parsedAgr of parsed.agreements) {
    const parcelItems: TaxInstallmentDryRunParcelItem[] = [];
    let agrAlready = 0;
    let agrMerge = 0;
    let agrNewPaid = 0;
    let agrNewPending = 0;
    let agrSelicHints = 0;

    for (const parcel of parsedAgr.parcels) {
      // Passo 1: Verifica dedup_key existente (idempotência absoluta)
      const exactDedup = existingByDedupKey.get(parcel.dedupKey);
      if (exactDedup) {
        const matched = toMatchedTxSummary(exactDedup, parcel.amount);
        parcelItems.push({
          parcel,
          action: 'already_linked',
          matchedTx: matched,
          reason: `Já importada (chave única ${parcel.dedupKey})`,
        });
        agrAlready++;
        alreadyLinkedCount++;
        continue;
      }

      // Override manual explícito escolhido pelo operador no Dry-Run (ex.: guia com atualização SELIC)
      const manualTxId = manualMergeOverrides?.[parcel.dedupKey];
      if (manualTxId && existingById.has(manualTxId)) {
        const mTx = existingById.get(manualTxId)!;
        const matched = toMatchedTxSummary(mTx, parcel.amount);
        parcelItems.push({
          parcel,
          action: 'merge_link',
          matchedTx: matched,
          reason: `Vínculo manual confirmado no Dry-Run (Δ R$ ${matched.amountDiff.toFixed(2)}) — preservando status/anexos/OFX`,
        });
        agrMerge++;
        mergeLinkCount++;
        if (matched.isReconciled) preservedOfxCount++;
        if (matched.hasReceipt) preservedReceiptCount++;
        continue;
      }

      // Passo 2: Busca match inteligente (mesmo mês/competência + mesma categoria + valor ± R$ 0,05 + sem installment_id)
      const parcelMonth = parcel.dueDate.slice(0, 7);
      const exactMatches: Array<{ tx: FinancialTransaction; diff: number; score: number }> = [];
      const selicMatches: Array<{ tx: FinancialTransaction; diff: number; pctDiff: number }> = [];

      for (const cand of unlinkedCandidates) {
        if (claimedTxIds.has(cand.id)) continue;

        const candCat = resolveTxInstallmentCategory(cand);
        if (candCat !== parcel.category) continue;

        const candMonths = extractTxYearMonths(cand);
        if (!candMonths.has(parcelMonth)) continue;

        const txAmt = Number(cand.amount || 0);
        const txPaid = Number(cand.paidAmount || 0);
        const diffMain = Math.abs(txAmt - parcel.amount);
        const diffPaid = txPaid > 0 ? Math.abs(txPaid - parcel.amount) : Number.POSITIVE_INFINITY;
        const bestDiff = Math.min(diffMain, diffPaid);

        if (bestDiff <= INSTALLMENT_MERGE_TOLERANCE_BRL + 0.0001) {
          const score =
            (cand.isReconciled ? 100 : 0) +
            (cand.receiptFileUrl ? 40 : 0) +
            (cand.status === FinancialTransactionStatus.Pago ? 20 : 0) +
            (cand.dueDate === parcel.dueDate ? 10 : 0) -
            bestDiff * 100;
          exactMatches.push({ tx: cand, diff: bestDiff, score });
        } else if (parcel.amount > 0) {
          const pctDiff = bestDiff / parcel.amount;
          if (pctDiff <= 0.04 && bestDiff <= 150) {
            selicMatches.push({ tx: cand, diff: bestDiff, pctDiff });
          }
        }
      }

      if (exactMatches.length > 0) {
        exactMatches.sort((a, b) => b.score - a.score);
        const winner = exactMatches[0].tx;
        claimedTxIds.add(winner.id);
        const matched = toMatchedTxSummary(winner, parcel.amount);
        parcelItems.push({
          parcel,
          action: 'merge_link',
          matchedTx: matched,
          reason: `Match automático (mês ${parcel.taxPeriod}, ${parcel.category}, Δ R$ ${matched.amountDiff.toFixed(2)}) — preserva Pago/Comprovante/OFX`,
        });
        agrMerge++;
        mergeLinkCount++;
        if (matched.isReconciled) preservedOfxCount++;
        if (matched.hasReceipt) preservedReceiptCount++;
        continue;
      }

      // Passo 3: Não encontrou match exato -> inserir como nova guia
      let selicHint: TaxInstallmentMatchedTxSummary | undefined;
      if (selicMatches.length > 0) {
        selicMatches.sort((a, b) => a.diff - b.diff);
        selicHint = toMatchedTxSummary(selicMatches[0].tx, parcel.amount);
        agrSelicHints++;
        selicHintsCount++;
      }

      parcelItems.push({
        parcel,
        action: 'insert_new',
        possibleSelicMatch: selicHint,
        reason: parcel.isPaid
          ? 'Nova guia quitada na planilha (status PAGO)'
          : 'Nova guia futura/em aberto (status PENDENTE)',
      });
      if (parcel.isPaid) {
        agrNewPaid++;
        insertNewPaidCount++;
      } else {
        agrNewPending++;
        insertNewPendingCount++;
      }
    }

    agreementSummaries.push({
      agreement: parsedAgr.agreement,
      sheetName: parsedAgr.sheetName,
      isExistingAgreement: existingProtocolSet.has(parsedAgr.agreement.protocolNumber),
      parcels: parcelItems,
      alreadyLinkedCount: agrAlready,
      mergeLinkCount: agrMerge,
      insertNewPaidCount: agrNewPaid,
      insertNewPendingCount: agrNewPending,
      selicHintsCount: agrSelicHints,
    });
  }

  const newAgreementsCount = agreementSummaries.filter(a => !a.isExistingAgreement).length;
  const updatedAgreementsCount = agreementSummaries.filter(a => a.isExistingAgreement).length;

  return {
    fileName: parsed.fileName,
    agreements: agreementSummaries,
    totals: {
      agreementsCount: agreementSummaries.length,
      newAgreementsCount,
      updatedAgreementsCount,
      totalParcels: parsed.allParcels.length,
      alreadyLinkedCount,
      mergeLinkCount,
      insertNewCount: insertNewPaidCount + insertNewPendingCount,
      insertNewPaidCount,
      insertNewPendingCount,
      preservedOfxCount,
      preservedReceiptCount,
      selicHintsCount,
      originalAmount: parsed.totals.originalAmount,
      interestAmount: parsed.totals.interestAmount,
      remainingBalance: parsed.totals.remainingBalance,
      monthlyForecastAmount: parsed.totals.monthlyForecastAmount,
      federalMonthlyForecast: parsed.federalTotals.monthlyForecastAmount,
      icmsMonthlyForecast: parsed.icmsTotals.monthlyForecastAmount,
    },
    warnings: parsed.warnings,
    errors: parsed.errors,
  };
}

/**
 * Executa a importação idempotente confirmada após o Dry-Run:
 * - Faz UPSERT dos acordos em `tax_installments` (protocol_number UNIQUE);
 * - Faz UPDATE não-destrutivo nas guias existentes casadas pelo Merge Inteligente
 *   (preservando 100% status PAGO, comprovante anexo e flag AUDITADO OFX);
 * - Insere somente as parcelas novas ainda inexistentes (garantindo `dedup_key` UNIQUE);
 * - Dispara sincronização em tempo real para todos os usuários conectados.
 */
export async function applyTaxInstallmentsImport(params: {
  parsed: TaxInstallmentsParseResult;
  manualMergeOverrides?: Record<string, string>;
  currentUser?: User | null;
}): Promise<TaxInstallmentApplyResult> {
  const { parsed, manualMergeOverrides = {}, currentUser } = params;
  const nowIso = new Date().toISOString();

  try {
    // 1. Lê o estado mais recente da nuvem antes de aplicar (evita sobrescrita concorrente)
    const [remoteTxsRes, remoteInstRes] = await Promise.all([
      fetchRemoteTaxTransactions(),
      fetchTaxInstallments(),
    ]);
    const currentTxs = remoteTxsRes.success ? remoteTxsRes.transactions : getLocalTransactions();
    const currentInsts = remoteInstRes.installments;

    // 2. Recalcula o plano de merge deterministicamente sobre o estado remoto fresco
    const preview = buildTaxInstallmentImportPreview(
      parsed,
      currentTxs,
      currentInsts,
      manualMergeOverrides
    );

    const txById = new Map<string, FinancialTransaction>(currentTxs.map(t => [t.id, t]));
    const existingDedupKeys = new Set<string>(
      currentTxs
        .filter(t => t.dedupKey && t.status !== FinancialTransactionStatus.Cancelado)
        .map(t => t.dedupKey!.trim())
    );

    const mergedUpdatedIds = new Set<string>();
    const insertedTransactions: FinancialTransaction[] = [];
    const affectedTransactions: FinancialTransaction[] = [];

    let mergedCount = 0;
    let insertedCount = 0;
    let alreadyLinkedCount = 0;

    for (const agrSummary of preview.agreements) {
      for (const item of agrSummary.parcels) {
        const { parcel } = item;

        if (item.action === 'already_linked') {
          alreadyLinkedCount++;
          continue;
        }

        if (item.action === 'merge_link' && item.matchedTx) {
          const existing = txById.get(item.matchedTx.id);
          if (existing && !existingDedupKeys.has(parcel.dedupKey)) {
            // UPDATE estritamente não-destrutivo: vincula installment_id, installment_number e dedup_key,
            // PRESERVANDO status (Pago/Pendente), paymentDate, paidAmount, receiptFileUrl, attachmentUrl e isReconciled (Auditado OFX)
            const linkedTx: FinancialTransaction = {
              ...existing,
              installmentId: parcel.installmentId,
              installmentNumber: parcel.installmentNumber,
              installmentTotal: parcel.totalInstallments,
              installmentProtocol: parcel.protocolNumber,
              installmentCategory: parcel.category,
              dedupKey: parcel.dedupKey,
              taxPeriod: existing.taxPeriod || parcel.taxPeriod,
              updatedAt: nowIso,
            };
            txById.set(existing.id, linkedTx);
            existingDedupKeys.add(parcel.dedupKey);
            mergedUpdatedIds.add(existing.id);
            affectedTransactions.push(linkedTx);
            mergedCount++;
            continue;
          }
        }

        // insert_new (guardado por dedup_key UNIQUE)
        if (existingDedupKeys.has(parcel.dedupKey)) {
          alreadyLinkedCount++;
          continue;
        }

        const newId = `tax_inst_${parcel.dedupKey.replace(/[^a-z0-9]/gi, '_')}`;
        const newTx: FinancialTransaction = {
          id: txById.has(newId) ? `${newId}_${Date.now()}` : newId,
          type: 'payable',
          description: parcel.description,
          amount: parcel.amount,
          dueDate: parcel.dueDate,
          paymentDate: parcel.isPaid ? parcel.dueDate : undefined,
          paidAmount: parcel.isPaid ? parcel.amount : undefined,
          status: parcel.isPaid
            ? FinancialTransactionStatus.Pago
            : FinancialTransactionStatus.Pendente,
          category: FinancialCategoryType.CustoImposto,
          costCenter: 'Fiscal / Tributário',
          documentNumber: parcel.protocolNumber,
          supplierOrClientName: parcel.beneficiaryName,
          supplierOrClientCpfCnpj: parcel.cnpj,
          taxType: parcel.taxType,
          taxCode: parcel.taxCode,
          taxPeriod: parcel.taxPeriod,
          taxPrincipalAmount: parcel.originalAmount > 0 ? parcel.originalAmount : parcel.amount,
          taxInterestAmount: parcel.interestDelta > 0 ? parcel.interestDelta : undefined,
          installmentId: parcel.installmentId,
          installmentNumber: parcel.installmentNumber,
          installmentTotal: parcel.totalInstallments,
          installmentProtocol: parcel.protocolNumber,
          installmentCategory: parcel.category,
          dedupKey: parcel.dedupKey,
          notes: `[Parcelamento ${parcel.category}] Protocolo ${parcel.protocolNumber} • Parc. ${parcel.installmentNumber}/${parcel.totalInstallments} (${parcel.statusRaw})`,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdById: currentUser?.id,
        };

        txById.set(newTx.id, newTx);
        existingDedupKeys.add(parcel.dedupKey);
        insertedTransactions.push(newTx);
        affectedTransactions.push(newTx);
        insertedCount++;
      }
    }

    // 3. Upsert dos acordos em `tax_installments` (protocol_number UNIQUE)
    const instByProtocol = new Map<string, TaxInstallment>(
      currentInsts.map(i => [i.protocolNumber.trim(), i])
    );

    const allFinalTxs = [
      ...insertedTransactions,
      ...currentTxs.map(t => txById.get(t.id) || t),
    ];

    for (const agrSummary of preview.agreements) {
      const agr = agrSummary.agreement;
      const prev = instByProtocol.get(agr.protocolNumber.trim());

      // Reconta quantas parcelas deste acordo estão efetivamente pagas no sistema
      const linkedPaidInSystem = allFinalTxs.filter(
        t =>
          t.installmentId === agr.id &&
          t.status !== FinancialTransactionStatus.Cancelado &&
          (t.status === FinancialTransactionStatus.Pago || Boolean(t.receiptFileUrl))
      ).length;

      // Mantém `paidInstallments` alinhado à data-base da planilha importada (`originalAmount` / `remainingBalance`),
      // enquanto o frontend calcula dinamicamente em tempo real todas as baixas e reaberturas posteriores!
      const effectivePaidInstallments = Math.min(agr.totalInstallments, Math.max(0, agr.paidInstallments));
      const allPaidNow = linkedPaidInSystem >= agr.totalInstallments;

      const upsertedInst: TaxInstallment = {
        ...agr,
        totalAmount:
          agr.totalAmount ??
          Number(((agr.originalAmount || 0) + (agr.interestAmount || 0)).toFixed(2)),
        paidInstallments: effectivePaidInstallments,
        status: allPaidNow || effectivePaidInstallments >= agr.totalInstallments ? 'Quitado' : 'Ativo',
        // Preserva sempre os PDFs de guias originais já anexados ao parcelamento!
        originAttachments: normalizeOriginAttachments(prev?.originAttachments, agr.id),
        createdAt: prev?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      instByProtocol.set(upsertedInst.protocolNumber.trim(), upsertedInst);
    }

    const finalInstallments = Array.from(instByProtocol.values());

    // 4. Persiste acordos e transações PERMANENTEMENTE no banco Supabase + Realtime
    const instCloudOk = await persistTaxInstallmentsToCloud(finalInstallments);

    let txCloudOk = true;
    if (insertedCount > 0 || mergedCount > 0) {
      txCloudOk = await persistTransactionsToCloud(
        allFinalTxs,
        insertedCount > 0 ? 'batch_create' : 'update',
        affectedTransactions.map(t => t.id)
      );
      await mirrorTaxTransactionsToSqlTable(affectedTransactions);
    }

    const cloudPersisted = Boolean(instCloudOk && txCloudOk);
    if (!cloudPersisted) {
      return {
        success: false,
        cloudPersisted: false,
        agreementsUpserted: 0,
        mergedCount: 0,
        insertedCount: 0,
        alreadyLinkedCount,
        installments: currentInsts,
        transactions: currentTxs,
        affectedTransactions: [],
        error: 'Não foi possível confirmar a gravação permanente no banco de dados Supabase. Verifique sua conexão e tente novamente.',
      };
    }

    return {
      success: true,
      cloudPersisted: true,
      agreementsUpserted: preview.agreements.length,
      mergedCount,
      insertedCount,
      alreadyLinkedCount,
      installments: finalInstallments,
      transactions: allFinalTxs,
      affectedTransactions,
    };
  } catch (err: any) {
    console.error('[TaxTransactionService] Erro ao aplicar importação de parcelamentos:', err);
    return {
      success: false,
      cloudPersisted: false,
      agreementsUpserted: 0,
      mergedCount: 0,
      insertedCount: 0,
      alreadyLinkedCount: 0,
      installments: getLocalTaxInstallments(),
      transactions: getLocalTransactions(),
      affectedTransactions: [],
      error: err?.message || 'Erro desconhecido ao sincronizar parcelamentos.',
    };
  }
}

/**
 * Faz upload de um ou vários PDFs das guias originais que compõem o Valor Original
 * de um parcelamento diretamente para o Supabase Storage e persiste permanentemente
 * seus metadados/URLs no banco de dados Supabase (tabela + espelho nuvem Realtime).
 */
export async function uploadTaxInstallmentOriginAttachmentsBatch(params: {
  installmentId: string;
  items: TaxInstallmentOriginUploadInput[];
  currentUser?: User | null;
}): Promise<TaxInstallmentOriginAttachmentResult> {
  const { installmentId, items, currentUser } = params;
  if (!installmentId || !Array.isArray(items) || items.length === 0) {
    return {
      success: false,
      installments: getLocalTaxInstallments(),
      error: 'Selecione ao menos um arquivo PDF para anexar ao parcelamento.',
    };
  }

  const nowIso = new Date().toISOString();
  const uploadedAttachments: TaxInstallmentOriginAttachment[] = [];

  try {
    // 1. Upload de cada arquivo para o Supabase Storage (bucket shipment_attachments)
    for (let idx = 0; idx < items.length; idx++) {
      const entry = items[idx];
      const file = entry.file;
      if (!file) continue;

      const safeFileName = (file.name || `guia_original_${idx + 1}.pdf`)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      const uniqueToken = `${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 7)}`;
      const storagePath = `${TAX_INSTALLMENT_ORIGIN_STORAGE_PREFIX}/${installmentId}/${uniqueToken}_${safeFileName}`;
      const contentType = file.type || (safeFileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');

      const { data: uploadData, error: uploadError } = await supabase.storage
        .from(TAX_INSTALLMENT_ORIGIN_STORAGE_BUCKET)
        .upload(storagePath, file, {
          contentType,
          cacheControl: '31536000',
          upsert: true,
        });

      if (uploadError || !uploadData?.path) {
        throw new Error(
          `Falha ao enviar "${file.name}" para o Supabase Storage: ${uploadError?.message || 'erro desconhecido'}`
        );
      }

      const { data: pubData } = supabase.storage
        .from(TAX_INSTALLMENT_ORIGIN_STORAGE_BUCKET)
        .getPublicUrl(uploadData.path);

      if (!pubData?.publicUrl) {
        throw new Error(`Não foi possível obter a URL pública no Supabase Storage para "${file.name}".`);
      }

      const cleanDesc = (entry.description || '').trim() || file.name.replace(/\.[^/.]+$/, '');
      const cleanAmount =
        entry.amount !== undefined && Number.isFinite(entry.amount) && entry.amount > 0
          ? Number(entry.amount.toFixed(2))
          : undefined;

      uploadedAttachments.push({
        id: `att_${uniqueToken}`,
        installmentId,
        fileName: file.name,
        fileUrl: pubData.publicUrl,
        storagePath: uploadData.path,
        fileSize: file.size,
        mimeType: contentType,
        description: cleanDesc,
        amount: cleanAmount,
        competencePeriod: entry.competencePeriod?.trim() || undefined,
        uploadedById: currentUser?.id,
        uploadedByName: currentUser?.name,
        createdAt: nowIso,
      });
    }

    if (uploadedAttachments.length === 0) {
      return {
        success: false,
        installments: getLocalTaxInstallments(),
        error: 'Nenhum arquivo válido encontrado para upload.',
      };
    }

    // 2. Busca o estado remoto mais recente dos parcelamentos antes de salvar
    const remoteRes = await fetchTaxInstallments();
    const baseList = remoteRes.installments;
    const targetExists = baseList.some(i => i.id === installmentId);
    if (!targetExists) {
      return {
        success: false,
        installments: baseList,
        error: 'Acordo de parcelamento não encontrado no banco de dados.',
      };
    }

    const updatedInstallments = baseList.map(inst => {
      if (inst.id !== installmentId) return inst;
      const existing = normalizeOriginAttachments(inst.originAttachments, inst.id);
      return {
        ...inst,
        originAttachments: [...existing, ...uploadedAttachments],
        updatedAt: nowIso,
      };
    });

    // 3. Persiste na nuvem (row 898 + public.tax_installments) e na tabela filha (quando existir)
    const cloudOk = await persistTaxInstallmentsToCloud(updatedInstallments);
    if (!cloudOk) {
      return {
        success: false,
        installments: baseList,
        error: 'Arquivos enviados ao Storage, mas houve erro ao salvar os metadados no banco Supabase. Tente novamente.',
      };
    }

    if (taxInstallmentAttachmentsTableAvailable !== false) {
      try {
        const dbAttRows = uploadedAttachments.map(mapAttachmentToDbRow);
        const { error: attErr } = await supabase
          .from('tax_installment_attachments')
          .upsert(dbAttRows, { onConflict: 'id' });
        if (!attErr) {
          taxInstallmentAttachmentsTableAvailable = true;
        } else if (attErr.code === 'PGRST205' || attErr.code === '42P01') {
          taxInstallmentAttachmentsTableAvailable = false;
        }
      } catch {
        taxInstallmentAttachmentsTableAvailable = false;
      }
    }

    return {
      success: true,
      attachments: uploadedAttachments,
      installments: updatedInstallments,
    };
  } catch (err: any) {
    console.error('[TaxTransactionService] Erro no upload de anexos de origem:', err);
    return {
      success: false,
      installments: getLocalTaxInstallments(),
      error: err?.message || 'Erro ao enviar anexos de origem para o Supabase Storage.',
    };
  }
}

/**
 * Atualiza descrição, valor opcional ou competência de um PDF de guia original anexado.
 */
export async function updateTaxInstallmentOriginAttachment(params: {
  installmentId: string;
  attachmentId: string;
  description: string;
  amount?: number;
  competencePeriod?: string;
}): Promise<TaxInstallmentOriginAttachmentResult> {
  const { installmentId, attachmentId, description, amount, competencePeriod } = params;
  const nowIso = new Date().toISOString();

  try {
    const remoteRes = await fetchTaxInstallments();
    const baseList = remoteRes.installments;
    let updatedAtt: TaxInstallmentOriginAttachment | null = null;

    const updatedInstallments = baseList.map(inst => {
      if (inst.id !== installmentId) return inst;
      const list = normalizeOriginAttachments(inst.originAttachments, inst.id).map(att => {
        if (att.id !== attachmentId) return att;
        const cleanAmt =
          amount !== undefined && Number.isFinite(amount) && amount > 0
            ? Number(amount.toFixed(2))
            : undefined;
        updatedAtt = {
          ...att,
          description: description.trim() || att.fileName,
          amount: cleanAmt,
          competencePeriod: competencePeriod?.trim() || undefined,
        };
        return updatedAtt;
      });
      return { ...inst, originAttachments: list, updatedAt: nowIso };
    });

    if (!updatedAtt) {
      return {
        success: false,
        installments: baseList,
        error: 'Anexo não encontrado para edição.',
      };
    }

    const cloudOk = await persistTaxInstallmentsToCloud(updatedInstallments);
    if (!cloudOk) {
      return {
        success: false,
        installments: baseList,
        error: 'Falha ao salvar alteração do anexo no Supabase.',
      };
    }

    if (taxInstallmentAttachmentsTableAvailable !== false) {
      try {
        const att = updatedAtt as TaxInstallmentOriginAttachment;
        const { error } = await supabase
          .from('tax_installment_attachments')
          .update({
            description: att.description,
            amount: att.amount ?? null,
            competence_period: att.competencePeriod || null,
          })
          .eq('id', attachmentId);
        if (error && (error.code === 'PGRST205' || error.code === '42P01')) {
          taxInstallmentAttachmentsTableAvailable = false;
        }
      } catch {
        taxInstallmentAttachmentsTableAvailable = false;
      }
    }

    return {
      success: true,
      attachments: [updatedAtt],
      installments: updatedInstallments,
    };
  } catch (err: any) {
    return {
      success: false,
      installments: getLocalTaxInstallments(),
      error: err?.message || 'Erro ao atualizar anexo de origem.',
    };
  }
}

/**
 * Remove um PDF de guia original do Supabase Storage e do banco de dados do parcelamento.
 */
export async function removeTaxInstallmentOriginAttachment(params: {
  installmentId: string;
  attachmentId: string;
}): Promise<TaxInstallmentOriginAttachmentResult> {
  const { installmentId, attachmentId } = params;
  const nowIso = new Date().toISOString();

  try {
    const remoteRes = await fetchTaxInstallments();
    const baseList = remoteRes.installments;
    let removedAtt: TaxInstallmentOriginAttachment | null = null;

    const updatedInstallments = baseList.map(inst => {
      if (inst.id !== installmentId) return inst;
      const list = normalizeOriginAttachments(inst.originAttachments, inst.id);
      const remaining: TaxInstallmentOriginAttachment[] = [];
      for (const att of list) {
        if (att.id === attachmentId) {
          removedAtt = att;
        } else {
          remaining.push(att);
        }
      }
      return { ...inst, originAttachments: remaining, updatedAt: nowIso };
    });

    if (!removedAtt) {
      return {
        success: false,
        installments: baseList,
        error: 'Anexo não encontrado para remoção.',
      };
    }

    const cloudOk = await persistTaxInstallmentsToCloud(updatedInstallments);
    if (!cloudOk) {
      return {
        success: false,
        installments: baseList,
        error: 'Falha ao atualizar o registro no Supabase após remover o anexo.',
      };
    }

    // Remove arquivo físico no Supabase Storage (best-effort)
    const targetStoragePath = (removedAtt as TaxInstallmentOriginAttachment).storagePath;
    if (targetStoragePath) {
      try {
        await supabase.storage
          .from(TAX_INSTALLMENT_ORIGIN_STORAGE_BUCKET)
          .remove([targetStoragePath]);
      } catch (storageErr) {
        console.warn('[TaxTransactionService] Aviso ao remover arquivo no Storage:', storageErr);
      }
    }

    // Remove também da tabela filha SQL quando disponível
    if (taxInstallmentAttachmentsTableAvailable !== false) {
      try {
        const { error } = await supabase
          .from('tax_installment_attachments')
          .delete()
          .eq('id', attachmentId);
        if (error && (error.code === 'PGRST205' || error.code === '42P01')) {
          taxInstallmentAttachmentsTableAvailable = false;
        }
      } catch {
        taxInstallmentAttachmentsTableAvailable = false;
      }
    }

    return {
      success: true,
      attachments: [removedAtt],
      installments: updatedInstallments,
    };
  } catch (err: any) {
    return {
      success: false,
      installments: getLocalTaxInstallments(),
      error: err?.message || 'Erro ao remover anexo de origem.',
    };
  }
}

/**
 * Atualiza e persiste permanentemente no Supabase o campo `originalInstallmentAmount`
 * (e opcionalmente `monthlyForecastAmount`) de um acordo de parcelamento quando uma guia PDF
 * é importada via OCR ou editada com um Valor Original extraído.
 */
export async function syncInstallmentOriginalAmountFromGuide(params: {
  installmentId: string;
  originalAmount?: number;
  updatedMonthlyAmount?: number;
}): Promise<TaxInstallment[]> {
  const { installmentId, originalAmount, updatedMonthlyAmount } = params;
  const hasValidOrig = typeof originalAmount === 'number' && Number.isFinite(originalAmount) && originalAmount > 0;
  const hasValidUpd = typeof updatedMonthlyAmount === 'number' && Number.isFinite(updatedMonthlyAmount) && updatedMonthlyAmount > 0;
  if (!installmentId || (!hasValidOrig && !hasValidUpd)) {
    return getLocalTaxInstallments();
  }

  const remoteRes = await fetchTaxInstallments();
  const baseList = remoteRes.installments;
  let changed = false;
  const nowIso = new Date().toISOString();

  const updatedList = baseList.map(inst => {
    if (inst.id !== installmentId) return inst;
    const nextOrig = hasValidOrig ? Number(originalAmount!.toFixed(2)) : inst.originalInstallmentAmount;
    const nextMonthly = hasValidUpd ? Number(updatedMonthlyAmount!.toFixed(2)) : inst.monthlyForecastAmount;
    if (
      Math.abs((inst.originalInstallmentAmount || 0) - nextOrig) > 0.001 ||
      Math.abs((inst.monthlyForecastAmount || 0) - nextMonthly) > 0.001
    ) {
      changed = true;
      return {
        ...inst,
        originalInstallmentAmount: nextOrig,
        monthlyForecastAmount: nextMonthly,
        updatedAt: nowIso,
      };
    }
    return inst;
  });

  if (changed) {
    await persistTaxInstallmentsToCloud(updatedList);
  }
  return updatedList;
}

/**
 * Vincula PDF(s) já salvos de uma guia tributária marcada como PARCELADA diretamente aos
 * `originAttachments` (Anexos de Origem) do acordo de parcelamento escolhido, sem duplicar URLs.
 */
export async function linkExistingGuideAttachmentsToInstallment(params: {
  installmentId: string;
  attachments: Array<{ name?: string; url: string; size?: number; type?: string }>;
  guideDescription?: string;
  guideAmount?: number;
  guidePeriod?: string;
  currentUser?: User | null;
}): Promise<{
  success: boolean;
  addedCount: number;
  skippedCount: number;
  installments: TaxInstallment[];
  error?: string;
}> {
  const { installmentId, attachments, guideDescription, guideAmount, guidePeriod, currentUser } = params;
  const validAttachments = (attachments || []).filter(a => Boolean(a?.url && a.url.trim()));
  if (!installmentId || validAttachments.length === 0) {
    return {
      success: true,
      addedCount: 0,
      skippedCount: 0,
      installments: getLocalTaxInstallments(),
    };
  }

  try {
    const remoteRes = await fetchTaxInstallments();
    const baseList = remoteRes.installments;
    const target = baseList.find(i => i.id === installmentId);
    if (!target) {
      return {
        success: false,
        addedCount: 0,
        skippedCount: 0,
        installments: baseList,
        error: 'Acordo de parcelamento não encontrado.',
      };
    }

    const nowIso = new Date().toISOString();
    const existing = normalizeOriginAttachments(target.originAttachments, target.id);
    const existingUrls = new Set(existing.map(a => a.fileUrl.trim()));
    const toAppend: TaxInstallmentOriginAttachment[] = [];
    let skippedCount = 0;

    validAttachments.forEach((att, idx) => {
      const cleanUrl = att.url.trim();
      if (existingUrls.has(cleanUrl)) {
        skippedCount++;
        return;
      }
      existingUrls.add(cleanUrl);
      const uniqueToken = `${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 7)}`;
      const fallbackName = att.name?.trim() || `Guia_Original_${idx + 1}.pdf`;
      toAppend.push({
        id: `att_guide_${uniqueToken}`,
        installmentId,
        fileName: fallbackName,
        fileUrl: cleanUrl,
        fileSize: att.size,
        mimeType: att.type || 'application/pdf',
        description: (guideDescription || '').trim() || fallbackName.replace(/\.[^/.]+$/, ''),
        amount:
          validAttachments.length === 1 && guideAmount && guideAmount > 0
            ? Number(guideAmount.toFixed(2))
            : undefined,
        competencePeriod: guidePeriod?.trim() || undefined,
        uploadedById: currentUser?.id,
        uploadedByName: currentUser?.name,
        createdAt: nowIso,
      });
    });

    if (toAppend.length === 0) {
      return {
        success: true,
        addedCount: 0,
        skippedCount,
        installments: baseList,
      };
    }

    const updatedInstallments = baseList.map(inst => {
      if (inst.id !== installmentId) return inst;
      return {
        ...inst,
        originAttachments: [...existing, ...toAppend],
        updatedAt: nowIso,
      };
    });

    const cloudOk = await persistTaxInstallmentsToCloud(updatedInstallments);
    if (!cloudOk) {
      return {
        success: false,
        addedCount: 0,
        skippedCount,
        installments: baseList,
        error: 'Falha ao persistir o vínculo dos anexos no Supabase.',
      };
    }

    if (taxInstallmentAttachmentsTableAvailable !== false) {
      try {
        const dbAttRows = toAppend.map(mapAttachmentToDbRow);
        const { error: attErr } = await supabase
          .from('tax_installment_attachments')
          .upsert(dbAttRows, { onConflict: 'id' });
        if (!attErr) {
          taxInstallmentAttachmentsTableAvailable = true;
        } else if (attErr.code === 'PGRST205' || attErr.code === '42P01') {
          taxInstallmentAttachmentsTableAvailable = false;
        }
      } catch {
        taxInstallmentAttachmentsTableAvailable = false;
      }
    }

    return {
      success: true,
      addedCount: toAppend.length,
      skippedCount,
      installments: updatedInstallments,
    };
  } catch (err: any) {
    console.error('[TaxTransactionService] Erro ao vincular PDFs da guia ao parcelamento:', err);
    return {
      success: false,
      addedCount: 0,
      skippedCount: 0,
      installments: getLocalTaxInstallments(),
      error: err?.message || 'Erro ao vincular PDF(s) ao parcelamento.',
    };
  }
}

export const taxTransactionService = {
  fetchRemoteTaxTransactions,
  getLocalTransactions,
  setLocalTransactions,
  saveTaxTransaction,
  saveTaxTransactionsBatch,
  updateTaxTransaction,
  deleteTaxTransaction,
  deleteTaxTransactionsBatch,
  subscribeToTaxTransactions,
  persistTransactionsToCloud,
  // Parcelamentos
  fetchTaxInstallments,
  getLocalTaxInstallments,
  setLocalTaxInstallments,
  persistTaxInstallmentsToCloud,
  subscribeToTaxInstallments,
  resolveTxInstallmentCategory,
  buildTaxInstallmentImportPreview,
  applyTaxInstallmentsImport,
  syncInstallmentOriginalAmountFromGuide,
  // Múltiplos anexos PDF das guias originais do parcelamento
  uploadTaxInstallmentOriginAttachmentsBatch,
  updateTaxInstallmentOriginAttachment,
  removeTaxInstallmentOriginAttachment,
  linkExistingGuideAttachmentsToInstallment,
};
