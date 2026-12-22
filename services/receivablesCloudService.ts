import { supabase } from '../supabase';
import type { ReceivableBillingModality, ReceivableControlStatus } from '../types';

export const SUPABASE_RECEIVABLES_RECORD_ID = 895;
const STORAGE_BUCKET = 'shipment_attachments';

export const STORAGE_CTE_RECEIVABLES_STATUS_KEY = 'transcunha_cte_receivables_status_v1';
export const STORAGE_CTE_INVOICES_KEY = 'transcunha_cte_invoices_v1';
export const STORAGE_CTE_PAYMENT_DATES_KEY = 'transcunha_cte_receivables_payment_dates_v1';
export const RECEIVABLES_UPDATED_EVENT = 'transcunha:receivables_updated';

export interface ReceivableInvoiceRecord {
  id: string;
  shipmentId?: string;
  cteNumber?: string;
  transactionId?: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  paymentMethod: string;
  billingModality?: ReceivableBillingModality;
  barcode?: string;
  pixKey?: string;
  // Campo legado (mantido para compatibilidade com registros antigos)
  fileUrl?: string;
  fileName?: string;
  fileType?: string;
  // Anexos distintos: PDF do Boleto Bancário e PDF da Fatura
  boletoFileUrl?: string;
  boletoFileName?: string;
  boletoFileType?: string;
  faturaFileUrl?: string;
  faturaFileName?: string;
  faturaFileType?: string;
  // Data efetiva do pagamento/baixa (separada do vencimento)
  paymentDate?: string;
  notes?: string;
  clientName?: string;
  clientCnpj?: string;
  origin?: string;
  destination?: string;
  tonnage?: number;
  driverName?: string;
  horsePlate?: string;
  createdAt: string;
}

export interface ReceivablesCloudState {
  invoicesMap: Record<string, ReceivableInvoiceRecord>;
  statusOverrides: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>;
  paymentDates?: Record<string, string>;
  updatedAt?: string;
}

export interface ResolvedReceivableDocs {
  hasAnyBillingDoc: boolean;
  hasFatura: boolean;
  hasBoleto: boolean;
  faturaPdfUrl?: string;
  faturaFileName?: string;
  boletoPdfUrl?: string;
  boletoFileName?: string;
  modality: ReceivableBillingModality;
}

/**
 * Retorna a data local atual (fuso do navegador/Brasília) no formato YYYY-MM-DD,
 * evitando virada prematura de dia por UTC após 21h.
 */
export function getLocalTodayYmd(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normaliza qualquer formato de data (YYYY-MM-DD, DD/MM/AAAA, DD-MM-AAAA, DD.MM.AAAA, ISO) para YYYY-MM-DD
 */
export function normalizeDateToYmd(dateStr?: string | null): string | undefined {
  if (!dateStr) return undefined;
  const trimmed = String(dateStr).trim().split(' ')[0].split('T')[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(/^(\d{1,2})[\/\.-](\d{1,2})[\/\.-](\d{2,4})$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    let year = parseInt(m[3], 10);
    if (year < 100) year = year < 50 ? 2000 + year : 1900 + year;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1990 && year <= 2099) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return undefined;
}

/**
 * Resolve de forma unificada os anexos (Boleto x Fatura) e a modalidade de pagamento
 * de um título de Contas a Receber, SEM fallback cruzado entre Fatura e Boleto.
 *
 * - Quando `faturaFileUrl` ou `boletoFileUrl` existem explicitamente, o campo legado `fileUrl`
 *   é ignorado para impedir qualquer mistura ou inversão entre Fatura e Boleto.
 * - Para registros antigos que só possuíam `fileUrl`, classifica estritamente pelo nome do arquivo/URL
 *   e presença de código de barras (sem depender do antigo default `paymentMethod: 'Boleto Bancário'`).
 */
export function resolveReceivableDocs(record?: ReceivableInvoiceRecord | null): ResolvedReceivableDocs {
  if (!record) {
    return {
      hasAnyBillingDoc: false,
      hasFatura: false,
      hasBoleto: false,
      modality: 'BOLETO',
    };
  }

  let boletoPdfUrl = record.boletoFileUrl?.trim() || undefined;
  let boletoFileName = record.boletoFileName?.trim() || undefined;
  let faturaPdfUrl = record.faturaFileUrl?.trim() || undefined;
  let faturaFileName = record.faturaFileName?.trim() || undefined;

  // Retrocompatibilidade estrita APENAS para registros antigos que não possuem nenhum dos campos separados
  const legacyUrl = record.fileUrl?.trim() || undefined;
  const legacyName = record.fileName?.trim() || undefined;
  if (legacyUrl && !boletoPdfUrl && !faturaPdfUrl) {
    const fileHint = `${legacyName || ''} ${legacyUrl}`.toLowerCase();
    const looksExplicitlyBoleto =
      /(?:boleto|bloqueto|cobranca|cobrança|\bbol[-_.\s\d]|sicoob|sicredi|bradesco|itau|itaú|santander|caixa)/i.test(fileHint);
    const looksExplicitlyFatura =
      /(?:fatura|\bfat[-_.\s\d]|demonstrativo|espelho|recibo|nota|\bnf[-_.\s\d])/i.test(fileHint);

    if (looksExplicitlyFatura && !looksExplicitlyBoleto) {
      faturaPdfUrl = legacyUrl;
      faturaFileName = legacyName;
    } else if (looksExplicitlyBoleto && !looksExplicitlyFatura) {
      boletoPdfUrl = legacyUrl;
      boletoFileName = legacyName;
    } else if (record.barcode?.trim()) {
      boletoPdfUrl = legacyUrl;
      boletoFileName = legacyName;
    } else if (record.billingModality === 'FATURA') {
      faturaPdfUrl = legacyUrl;
      faturaFileName = legacyName;
    } else if (record.billingModality === 'BOLETO') {
      boletoPdfUrl = legacyUrl;
      boletoFileName = legacyName;
    } else if (record.invoiceNumber && /^fat/i.test(record.invoiceNumber.trim())) {
      // Registros legados gerados no fluxo "+ Adicionar Fatura" sem linha digitável
      faturaPdfUrl = legacyUrl;
      faturaFileName = legacyName;
    } else {
      boletoPdfUrl = legacyUrl;
      boletoFileName = legacyName;
    }
  }

  const methodUpper = `${record.billingModality || ''} ${record.paymentMethod || ''}`.toUpperCase();
  const hasExplicitBoleto = Boolean(boletoPdfUrl || record.barcode?.trim());
  const hasExplicitFatura = Boolean(faturaPdfUrl);

  let modality: ReceivableBillingModality;
  if (hasExplicitBoleto && hasExplicitFatura) {
    modality = 'BOLETO / FATURA';
  } else if (hasExplicitFatura && !hasExplicitBoleto) {
    modality = record.billingModality === 'BOLETO / FATURA' ? 'BOLETO / FATURA' : 'FATURA';
  } else if (hasExplicitBoleto && !hasExplicitFatura) {
    modality = record.billingModality === 'BOLETO / FATURA' ? 'BOLETO / FATURA' : 'BOLETO';
  } else if (
    record.billingModality === 'BOLETO' ||
    record.billingModality === 'FATURA' ||
    record.billingModality === 'BOLETO / FATURA'
  ) {
    modality = record.billingModality;
  } else if (methodUpper.includes('BOLETO') && methodUpper.includes('FATURA')) {
    modality = 'BOLETO / FATURA';
  } else if (methodUpper.includes('FATURA') && !methodUpper.includes('BOLETO')) {
    modality = 'FATURA';
  } else if (methodUpper.includes('BOLETO')) {
    modality = 'BOLETO';
  } else if (record.invoiceNumber?.trim()) {
    modality = 'FATURA';
  } else {
    modality = 'BOLETO';
  }

  const hasFatura = Boolean(faturaPdfUrl || modality === 'FATURA' || modality === 'BOLETO / FATURA');
  const hasBoleto = Boolean(boletoPdfUrl || record.barcode?.trim() || modality === 'BOLETO' || modality === 'BOLETO / FATURA');
  const hasAnyBillingDoc = Boolean(
    record.invoiceNumber?.trim() ||
    boletoPdfUrl ||
    faturaPdfUrl ||
    legacyUrl ||
    record.barcode?.trim()
  );

  return {
    hasAnyBillingDoc,
    hasFatura,
    hasBoleto,
    faturaPdfUrl,
    faturaFileName,
    boletoPdfUrl,
    boletoFileName,
    modality,
  };
}

/**
 * Calcula o status sincronizado de recebimento para a Planilha de Embarques (Controladoria)
 * e Gestão Financeira:
 * - Padrão: 'A RECEBER'
 * - Só passa para 'RECEBIDO' quando houver baixa registrada em Contas a Receber / conciliação
 * - Se a data local atual ultrapassar a DATA VENCIM e não estiver recebido -> 'VENCIDO' automaticamente
 */
export function resolveReceivableControlStatus(params: {
  invoice?: ReceivableInvoiceRecord | null;
  statusOverride?: 'Pendente' | 'Recebido' | 'Atrasado';
  fallbackDueDate?: string | null;
  todayYmd?: string;
}): ReceivableControlStatus {
  const { invoice, statusOverride, fallbackDueDate } = params;
  if (statusOverride === 'Recebido') return 'RECEBIDO';

  const today = params.todayYmd || getLocalTodayYmd();
  const dueYmd = normalizeDateToYmd(invoice?.dueDate) || normalizeDateToYmd(fallbackDueDate);

  if (statusOverride === 'Atrasado') return 'VENCIDO';
  if (dueYmd && today > dueYmd) return 'VENCIDO';

  return 'A RECEBER';
}

/**
 * Versão equivalente para exibição na tela Contas a Receber ('Pendente' | 'Recebido' | 'Atrasado'),
 * garantindo 100% de paridade com 'A RECEBER' | 'RECEBIDO' | 'VENCIDO' na Planilha de Embarques.
 */
export function resolveReceivableDisplayStatus(params: {
  invoice?: ReceivableInvoiceRecord | null;
  statusOverride?: 'Pendente' | 'Recebido' | 'Atrasado';
  fallbackDueDate?: string | null;
  todayYmd?: string;
}): 'Pendente' | 'Recebido' | 'Atrasado' {
  const controlStatus = resolveReceivableControlStatus(params);
  if (controlStatus === 'RECEBIDO') return 'Recebido';
  if (controlStatus === 'VENCIDO') return 'Atrasado';
  return 'Pendente';
}

/**
 * Encontra o registro de Fatura/Boleto associado a um embarque ou lançamento no mapa de recebíveis
 */
export function findReceivableRecord(
  invoicesMap: Record<string, ReceivableInvoiceRecord>,
  shipmentId?: string,
  cteNumber?: string
): ReceivableInvoiceRecord | undefined {
  if (!invoicesMap || typeof invoicesMap !== 'object') return undefined;
  if (shipmentId) {
    const direct = invoicesMap[shipmentId] || invoicesMap[`cte_${shipmentId}`];
    if (direct) return direct;
  }
  const cleanCte = cteNumber && cteNumber !== '-' && cteNumber !== 'S/N' ? String(cteNumber).trim() : '';
  if (cleanCte) {
    return Object.values(invoicesMap).find(
      inv => inv && (
        (shipmentId && inv.shipmentId === shipmentId) ||
        (inv.cteNumber && String(inv.cteNumber).trim() === cleanCte)
      )
    );
  }
  return undefined;
}

/**
 * Lê o estado mais recente de Contas a Receber do cache local (localStorage)
 */
export function getLocalReceivablesState(): ReceivablesCloudState {
  if (typeof window === 'undefined') {
    return { invoicesMap: {}, statusOverrides: {}, paymentDates: {} };
  }
  let invoicesMap: Record<string, ReceivableInvoiceRecord> = {};
  let statusOverrides: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'> = {};
  let paymentDates: Record<string, string> = {};
  try {
    const rawInv = localStorage.getItem(STORAGE_CTE_INVOICES_KEY);
    if (rawInv) invoicesMap = JSON.parse(rawInv) || {};
  } catch { /* ignore */ }
  try {
    const rawSt = localStorage.getItem(STORAGE_CTE_RECEIVABLES_STATUS_KEY);
    if (rawSt) statusOverrides = JSON.parse(rawSt) || {};
  } catch { /* ignore */ }
  try {
    const rawPay = localStorage.getItem(STORAGE_CTE_PAYMENT_DATES_KEY);
    if (rawPay) paymentDates = JSON.parse(rawPay) || {};
  } catch { /* ignore */ }
  return { invoicesMap, statusOverrides, paymentDates };
}

/**
 * Dispara evento local imediato para manter todas as abas financeiras sincronizadas em tempo real
 */
export function notifyReceivablesUpdated(state: ReceivablesCloudState): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(RECEIVABLES_UPDATED_EVENT, { detail: state }));
  } catch { /* ignore */ }
}

/**
 * Inscreve componentes para receber atualizações em tempo real de Contas a Receber
 * (tanto alterações na mesma aba, entre abas do navegador e via Supabase Realtime)
 */
export function subscribeToReceivablesUpdates(
  onUpdate: (state?: ReceivablesCloudState) => void
): () => void {
  const handleCustom = (ev: Event) => {
    const customEv = ev as CustomEvent<ReceivablesCloudState>;
    onUpdate(customEv.detail);
  };

  const handleStorage = (ev: StorageEvent) => {
    if (
      ev.key === STORAGE_CTE_INVOICES_KEY ||
      ev.key === STORAGE_CTE_RECEIVABLES_STATUS_KEY ||
      ev.key === STORAGE_CTE_PAYMENT_DATES_KEY
    ) {
      onUpdate(getLocalReceivablesState());
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(RECEIVABLES_UPDATED_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
  }

  const channel = supabase
    .channel(`receivables_sync_${Math.random().toString(36).slice(2, 9)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'profile_permissions',
        filter: `id=eq.${SUPABASE_RECEIVABLES_RECORD_ID}`,
      },
      (payload: any) => {
        const perms = payload?.new?.permissions as Partial<ReceivablesCloudState> | undefined;
        if (perms && typeof perms === 'object') {
          const nextState: ReceivablesCloudState = {
            invoicesMap: perms.invoicesMap && typeof perms.invoicesMap === 'object' ? perms.invoicesMap : {},
            statusOverrides: perms.statusOverrides && typeof perms.statusOverrides === 'object' ? perms.statusOverrides : {},
            paymentDates: perms.paymentDates && typeof perms.paymentDates === 'object' ? perms.paymentDates : {},
            updatedAt: perms.updatedAt,
          };
          safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, nextState.invoicesMap);
          safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, nextState.statusOverrides);
          safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, nextState.paymentDates || {});
          onUpdate(nextState);
        } else {
          onUpdate(undefined);
        }
      }
    )
    .subscribe();

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(RECEIVABLES_UPDATED_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    }
    supabase.removeChannel(channel);
  };
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { blob: new Blob([bytes], { type: mimeType }), mimeType };
}

/**
 * Comprime imagens no cliente (máx. 1600px, WebP/JPEG qualidade 0.78) antes do upload
 * para gastar o mínimo possível de armazenamento. Só retorna a versão comprimida se for menor.
 */
export async function optimizeAttachmentBlob(
  input: Blob,
  fileName: string,
  mimeType: string
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const lowerMime = (mimeType || input.type || '').toLowerCase();
  if (!lowerMime.startsWith('image/') || lowerMime.includes('svg') || lowerMime.includes('gif')) {
    return { blob: input, fileName, mimeType: lowerMime || 'application/octet-stream' };
  }

  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return { blob: input, fileName, mimeType: lowerMime };
  }

  try {
    const bitmap = await createImageBitmap(input);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return { blob: input, fileName, mimeType: lowerMime };
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close?.();

    const tryEncode = (targetMime: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, targetMime, quality));

    const webpBlob = await tryEncode('image/webp', 0.78);
    if (webpBlob && webpBlob.size > 0 && webpBlob.size < input.size) {
      const nextName = fileName.replace(/\.[^.]+$/, '') + '.webp';
      return { blob: webpBlob, fileName: nextName, mimeType: 'image/webp' };
    }

    const jpegBlob = await tryEncode('image/jpeg', 0.78);
    if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size < input.size) {
      const nextName = fileName.replace(/\.[^.]+$/, '') + '.jpg';
      return { blob: jpegBlob, fileName: nextName, mimeType: 'image/jpeg' };
    }
  } catch (err) {
    console.warn('[Receivables] Falha ao comprimir imagem, usando original:', err);
  }

  return { blob: input, fileName, mimeType: lowerMime };
}

export async function uploadReceivableInvoiceAttachment(
  fileOrDataUrl: File | string,
  itemKey: string,
  originalFileName?: string,
  originalMimeType?: string
): Promise<{ ok: true; url: string; fileName: string; fileType: string } | { ok: false; error: string }> {
  try {
    if (typeof fileOrDataUrl === 'string') {
      if (!fileOrDataUrl.startsWith('data:')) {
        return {
          ok: true,
          url: fileOrDataUrl,
          fileName: originalFileName || 'anexo',
          fileType: originalMimeType || 'application/octet-stream',
        };
      }
      const decoded = dataUrlToBlob(fileOrDataUrl);
      if (!decoded) {
        return { ok: false, error: 'Arquivo em base64 inválido para envio.' };
      }
      const rawName = originalFileName || `fatura_${itemKey}.${decoded.mimeType.includes('pdf') ? 'pdf' : 'png'}`;
      const optimized = await optimizeAttachmentBlob(decoded.blob, rawName, decoded.mimeType);
      const safeKey = String(itemKey).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeName = optimized.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `receivables_invoices/${safeKey}_${Date.now()}_${safeName}`;

      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, optimized.blob, {
          contentType: optimized.mimeType,
          cacheControl: '31536000',
          upsert: true,
        });

      if (error || !data?.path) {
        return { ok: false, error: error?.message || 'Erro desconhecido ao enviar anexo para o Storage.' };
      }

      const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(data.path);
      if (!pubData?.publicUrl) {
        return { ok: false, error: 'Não foi possível obter a URL pública do anexo enviado.' };
      }
      return { ok: true, url: pubData.publicUrl, fileName: optimized.fileName, fileType: optimized.mimeType };
    }

    const optimized = await optimizeAttachmentBlob(
      fileOrDataUrl,
      originalFileName || fileOrDataUrl.name,
      originalMimeType || fileOrDataUrl.type || 'application/octet-stream'
    );
    const safeKey = String(itemKey).replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeName = optimized.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `receivables_invoices/${safeKey}_${Date.now()}_${safeName}`;

    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, optimized.blob, {
        contentType: optimized.mimeType,
        cacheControl: '31536000',
        upsert: true,
      });

    if (error || !data?.path) {
      return { ok: false, error: error?.message || 'Erro desconhecido ao enviar anexo para o Storage.' };
    }

    const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(data.path);
    if (!pubData?.publicUrl) {
      return { ok: false, error: 'Não foi possível obter a URL pública do anexo enviado.' };
    }
    return { ok: true, url: pubData.publicUrl, fileName: optimized.fileName, fileType: optimized.mimeType };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Falha de rede ao enviar o arquivo para a nuvem.' };
  }
}

export async function fetchRemoteReceivablesState(): Promise<{
  ok: boolean;
  state: ReceivablesCloudState;
  error?: string;
}> {
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_RECEIVABLES_RECORD_ID)
      .maybeSingle();

    if (error) {
      return { ok: false, state: { invoicesMap: {}, statusOverrides: {}, paymentDates: {} }, error: error.message };
    }

    const perms = (data?.permissions || {}) as Partial<ReceivablesCloudState>;
    return {
      ok: true,
      state: {
        invoicesMap: perms.invoicesMap && typeof perms.invoicesMap === 'object' ? perms.invoicesMap : {},
        statusOverrides: perms.statusOverrides && typeof perms.statusOverrides === 'object' ? perms.statusOverrides : {},
        paymentDates: perms.paymentDates && typeof perms.paymentDates === 'object' ? perms.paymentDates : {},
        updatedAt: perms.updatedAt,
      },
    };
  } catch (err: any) {
    return { ok: false, state: { invoicesMap: {}, statusOverrides: {}, paymentDates: {} }, error: err?.message || 'Erro ao buscar Contas a Receber.' };
  }
}

export async function saveRemoteReceivablesState(
  localInvoicesMap: Record<string, ReceivableInvoiceRecord>,
  localStatusOverrides: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>,
  deletedInvoiceKeys: string[] = [],
  localPaymentDates?: Record<string, string>,
  deletedPaymentDateKeys: string[] = []
): Promise<{ ok: boolean; state?: ReceivablesCloudState; error?: string }> {
  try {
    const remoteRes = await fetchRemoteReceivablesState();
    if (!remoteRes.ok) {
      return { ok: false, error: remoteRes.error || 'Falha ao sincronizar estado remoto antes de salvar.' };
    }

    const mergedInvoices: Record<string, ReceivableInvoiceRecord> = {
      ...remoteRes.state.invoicesMap,
      ...localInvoicesMap,
    };
    for (const key of deletedInvoiceKeys) {
      delete mergedInvoices[key];
    }

    const mergedStatuses: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'> = {
      ...remoteRes.state.statusOverrides,
      ...localStatusOverrides,
    };

    const mergedPaymentDates: Record<string, string> = {
      ...(remoteRes.state.paymentDates || {}),
      ...(localPaymentDates || {}),
    };
    for (const key of deletedPaymentDateKeys) {
      delete mergedPaymentDates[key];
    }

    const nextState: ReceivablesCloudState = {
      invoicesMap: mergedInvoices,
      statusOverrides: mergedStatuses,
      paymentDates: mergedPaymentDates,
      updatedAt: new Date().toISOString(),
    };

    const { error } = await supabase.from('profile_permissions').upsert({
      id: SUPABASE_RECEIVABLES_RECORD_ID,
      permissions: nextState,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, nextState.invoicesMap);
    safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, nextState.statusOverrides);
    safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, nextState.paymentDates || {});
    notifyReceivablesUpdated(nextState);

    return { ok: true, state: nextState };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao salvar Contas a Receber na nuvem.' };
  }
}

export function safeSaveLocalStorageJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    // Se estourar cota local, remove apenas URLs base64 pesadas do cache local (na nuvem já está salvo)
    try {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const compact: Record<string, any> = {};
        for (const [k, v] of Object.entries(value as Record<string, any>)) {
          if (v && typeof v === 'object') {
            const copy = { ...v };
            if (typeof copy.fileUrl === 'string' && copy.fileUrl.startsWith('data:')) copy.fileUrl = undefined;
            if (typeof copy.boletoFileUrl === 'string' && copy.boletoFileUrl.startsWith('data:')) copy.boletoFileUrl = undefined;
            if (typeof copy.faturaFileUrl === 'string' && copy.faturaFileUrl.startsWith('data:')) copy.faturaFileUrl = undefined;
            compact[k] = copy;
          } else {
            compact[k] = v;
          }
        }
        localStorage.setItem(key, JSON.stringify(compact));
      }
    } catch {
      console.warn('[Receivables] Cache local indisponível:', err);
    }
  }
}
