import { supabase } from '../supabase';

const SUPABASE_RECEIVABLES_RECORD_ID = 895;
const STORAGE_BUCKET = 'shipment_attachments';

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
  barcode?: string;
  pixKey?: string;
  fileUrl?: string;
  fileName?: string;
  fileType?: string;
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
  updatedAt?: string;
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
      return { ok: false, state: { invoicesMap: {}, statusOverrides: {} }, error: error.message };
    }

    const perms = (data?.permissions || {}) as Partial<ReceivablesCloudState>;
    return {
      ok: true,
      state: {
        invoicesMap: perms.invoicesMap && typeof perms.invoicesMap === 'object' ? perms.invoicesMap : {},
        statusOverrides: perms.statusOverrides && typeof perms.statusOverrides === 'object' ? perms.statusOverrides : {},
        updatedAt: perms.updatedAt,
      },
    };
  } catch (err: any) {
    return { ok: false, state: { invoicesMap: {}, statusOverrides: {} }, error: err?.message || 'Erro ao buscar Contas a Receber.' };
  }
}

export async function saveRemoteReceivablesState(
  localInvoicesMap: Record<string, ReceivableInvoiceRecord>,
  localStatusOverrides: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>,
  deletedInvoiceKeys: string[] = []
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

    const nextState: ReceivablesCloudState = {
      invoicesMap: mergedInvoices,
      statusOverrides: mergedStatuses,
      updatedAt: new Date().toISOString(),
    };

    const { error } = await supabase.from('profile_permissions').upsert({
      id: SUPABASE_RECEIVABLES_RECORD_ID,
      profile_name: 'SYSTEM_RECEIVABLES_INVOICES',
      permissions: nextState,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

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
          if (v && typeof v === 'object' && typeof v.fileUrl === 'string' && v.fileUrl.startsWith('data:')) {
            compact[k] = { ...v, fileUrl: undefined };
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
