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
  // Vínculo 1:N (1 Fatura/Boleto ↔ N CT-es / Embarques)
  ctes?: string[];
  shipmentIds?: string[];
  transactionId?: string;
  invoiceNumber: string;
  /** Nr. Banco / Nosso Número (ex: 26/200412-1) */
  bankNumber?: string;
  /** Parcela (ex: 1/1, 3/3) */
  installment?: string;
  /** Portador original do Atua (ex: 15/BOLETO, 12/DEPOSIT) */
  portador?: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  /** Valor Saldo em aberto (quando importado do Atua) */
  balanceAmount?: number;
  paymentMethod: string;
  billingModality?: ReceivableBillingModality;
  /** Quando true, respeita explicitamente a forma de pagamento escolhida manualmente pelo operador */
  isManualModality?: boolean;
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
  // Metadados de origem Atua (Sincronização Analítica)
  atuaReportType?: 'a_vencer' | 'vencido' | 'misto' | 'manual';
  atuaImportedAt?: string;
  rawCtesObservation?: string;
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
  /** True quando o título não possui nenhum PDF anexado ainda (Fatura ou Boleto) */
  isPendingPdf: boolean;
  /** Rótulo discreto indicando qual(is) PDF(s) ainda faltam anexar */
  missingPdfHint: string | null;
}

export interface AtuaReceivableUpsertItem {
  canonicalKey: string;
  invoiceNumberRaw: string;
  invoiceDisplayNumber: string;
  dueDate: string;
  issueDate?: string;
  clientName: string;
  portador: string;
  modality: ReceivableBillingModality;
  bankNumber?: string;
  installment?: string;
  totalAmount: number;
  balanceAmount: number;
  ctes: string[];
  rawCtesText?: string;
  reportType: 'a_vencer' | 'vencido' | 'misto';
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
      isPendingPdf: false,
      missingPdfHint: null,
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
    } else if (record.billingModality === 'FATURA' || record.billingModality === 'DEPÓSITO / TRANSFERÊNCIA') {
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

  const methodUpper = `${record.billingModality || ''} ${record.paymentMethod || ''} ${record.isManualModality ? '' : (record.portador || '')}`
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const hasExplicitBoleto = Boolean(boletoPdfUrl || record.barcode?.trim());
  const hasExplicitFatura = Boolean(faturaPdfUrl);
  const isDepositMethod =
    record.billingModality === 'DEPÓSITO / TRANSFERÊNCIA' ||
    /\b(?:DEPOSIT|DEPOSITO|TRANSF|TRANSFERENCIA|12\/DEPOSIT)\b/.test(methodUpper);

  let modality: ReceivableBillingModality;
  if (
    record.isManualModality &&
    (record.billingModality === 'BOLETO' ||
      record.billingModality === 'FATURA' ||
      record.billingModality === 'BOLETO / FATURA' ||
      record.billingModality === 'DEPÓSITO / TRANSFERÊNCIA')
  ) {
    modality = record.billingModality;
  } else if (hasExplicitBoleto && hasExplicitFatura) {
    modality = 'BOLETO / FATURA';
  } else if (isDepositMethod && !hasExplicitBoleto) {
    modality = 'DEPÓSITO / TRANSFERÊNCIA';
  } else if (hasExplicitFatura && !hasExplicitBoleto) {
    modality = record.billingModality === 'BOLETO / FATURA' ? 'BOLETO / FATURA' : 'FATURA';
  } else if (hasExplicitBoleto && !hasExplicitFatura) {
    modality = record.billingModality === 'BOLETO / FATURA' ? 'BOLETO / FATURA' : 'BOLETO';
  } else if (
    record.billingModality === 'BOLETO' ||
    record.billingModality === 'FATURA' ||
    record.billingModality === 'BOLETO / FATURA' ||
    record.billingModality === 'DEPÓSITO / TRANSFERÊNCIA'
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

  const hasFatura = Boolean(
    faturaPdfUrl ||
    modality === 'FATURA' ||
    modality === 'BOLETO / FATURA' ||
    modality === 'DEPÓSITO / TRANSFERÊNCIA'
  );
  const hasBoleto = Boolean(
    boletoPdfUrl ||
    record.barcode?.trim() ||
    modality === 'BOLETO' ||
    modality === 'BOLETO / FATURA'
  );
  const hasAnyBillingDoc = Boolean(
    record.invoiceNumber?.trim() ||
    boletoPdfUrl ||
    faturaPdfUrl ||
    legacyUrl ||
    record.barcode?.trim()
  );

  const isPendingPdf = hasAnyBillingDoc && !faturaPdfUrl && !boletoPdfUrl;
  let missingPdfHint: string | null = null;
  if (hasAnyBillingDoc) {
    if (!faturaPdfUrl && !boletoPdfUrl) {
      missingPdfHint = modality === 'DEPÓSITO / TRANSFERÊNCIA'
        ? 'Pendente PDF Fatura'
        : 'Pendente PDF Fatura / Boleto';
    } else if (modality === 'BOLETO' && !boletoPdfUrl) {
      missingPdfHint = 'Pendente PDF Boleto';
    } else if ((modality === 'FATURA' || modality === 'DEPÓSITO / TRANSFERÊNCIA') && !faturaPdfUrl) {
      missingPdfHint = 'Pendente PDF Fatura';
    }
  }

  return {
    hasAnyBillingDoc,
    hasFatura,
    hasBoleto,
    faturaPdfUrl,
    faturaFileName,
    boletoPdfUrl,
    boletoFileName,
    modality,
    isPendingPdf,
    missingPdfHint,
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
 * Extrai tokens numéricos limpos de um número de CT-e (suporta substituições "60 / 64",
 * formatação "CT-e 00060", etc.).
 */
export function extractNormalizedCtes(raw?: string | null): string[] {
  if (!raw) return [];
  const str = String(raw).trim();
  if (!str || str === '-' || str.toUpperCase() === 'S/N') return [];
  const parts = str.split(/[,;/|\s]+/).map(p => p.replace(/\D/g, '').replace(/^0+/, '')).filter(Boolean);
  return Array.from(new Set(parts));
}

/**
 * Retorna todos os CT-es normalizados vinculados a um registro de Fatura/Boleto (1:1 ou 1:N).
 */
export function getReceivableRecordCtes(record?: ReceivableInvoiceRecord | null): string[] {
  if (!record) return [];
  const set = new Set<string>();
  if (Array.isArray(record.ctes)) {
    for (const c of record.ctes) {
      for (const norm of extractNormalizedCtes(c)) set.add(norm);
    }
  }
  if (record.cteNumber) {
    for (const norm of extractNormalizedCtes(record.cteNumber)) set.add(norm);
  }
  return Array.from(set);
}

/**
 * Normaliza a chave de busca de uma Fatura (Nr. Fatura + Parcela) para casamento seguro no Upsert.
 * Ex: "FAT-2155" + "1/1" -> "2155"; "FAT-2155 (2/3)" -> "2155__2/3".
 */
export function normalizeInvoiceLookupKey(invoiceNumber?: string | null, installment?: string): string {
  const raw = String(invoiceNumber || '').trim();
  if (!raw) return '';

  let parc = String(installment || '').trim();
  const inlineParc = raw.match(/\((\d{1,2}\/\d{1,2})\)/);
  if (!parc && inlineParc) parc = inlineParc[1];

  const base = raw
    .replace(/\(\d{1,2}\/\d{1,2}\)/g, '')
    .replace(/^FAT[-_\s]*/i, '')
    .trim();
  const digits = base.replace(/\D/g, '').replace(/^0+/, '');
  const cleanNum = digits || base.toUpperCase();

  const parcMatch = parc.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (parcMatch && parseInt(parcMatch[2], 10) > 1) {
    return `${cleanNum}__${parseInt(parcMatch[1], 10)}/${parseInt(parcMatch[2], 10)}`;
  }
  return cleanNum;
}

/**
 * Indica se o registro representa um título agrupado / importado do Atua (1:N).
 */
export function isGroupedAtuaReceivable(record?: ReceivableInvoiceRecord | null): boolean {
  if (!record) return false;
  if (record.atuaReportType && record.atuaReportType !== 'manual') return true;
  return Array.isArray(record.ctes) && record.ctes.length > 1;
}

/**
 * Contexto opcional do embarque/cliente para validação estrita de vínculo (evita colisão de CT-e entre clientes/filiais diferentes)
 */
export interface ReceivableMatchContext {
  clientName?: string;
  clientCnpj?: string;
  expectedAmount?: number;
}

const GENERIC_COMPANY_STOPWORDS = new Set([
  'LTDA', 'SA', 'ME', 'EPP', 'EIRELI', 'CIA', 'IND', 'COM',
  'COMERCIO', 'INDUSTRIA', 'TRANSPORTES', 'TRANSP', 'LOGISTICA',
  'SERVICOS', 'SERVICO', 'DO', 'DA', 'DE', 'DOS', 'DAS', 'E', 'EM',
  'FILIAL', 'MATRIZ', 'BRASIL', 'BRASILEIRA', 'GERAL', 'CLIENTE',
  'ALIMENTOS', 'AGRO', 'AGRONEGOCIOS', 'AGRONEGOCIO', 'FERTILIZANTES', 'FER',
  'PRODUTOS', 'DISTRIBUIDORA', 'IMPORTADORA', 'EXPORTADORA', 'GRUPO',
  'SP', 'MG', 'GO', 'PR', 'RS', 'SC', 'MT', 'MS', 'BA', 'RJ', 'ES', 'TO', 'PA', 'DF',
  'NAO', 'IDENTIFICADO', 'TOMADOR', 'PAGADOR', 'EMPRESA', 'ATUA'
]);

const MINIMAL_COMPANY_STOPWORDS = new Set([
  'LTDA', 'SA', 'ME', 'EPP', 'EIRELI', 'DO', 'DA', 'DE', 'DOS', 'DAS', 'E', 'CLIENTE', 'GERAL', 'NAO', 'IDENTIFICADO', 'TOMADOR'
]);

function normalizeCnpjDigits(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length === 14 ? digits : '';
}

function extractDistinctivePartyTokens(name?: string | null): string[] {
  const clean = String(name || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/S\/A/g, ' SA ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return [];

  const allTokens = clean.split(' ').filter(t => t.length >= 2);
  const strictTokens = allTokens.filter(t => t.length >= 3 && !GENERIC_COMPANY_STOPWORDS.has(t));
  if (strictTokens.length > 0) return strictTokens;

  return allTokens.filter(t => t.length >= 3 && !MINIMAL_COMPANY_STOPWORDS.has(t));
}

/**
 * Valida se duas partes (Cliente/Sacado de uma Fatura/Boleto vs Cliente Tomador de um Embarque/CT-e)
 * são compatíveis por CNPJ (raiz 8 dígitos) ou tokens distintivos da Razão Social / Nome Fantasia.
 * Impede vazamento de boleto/fatura entre clientes distintos (ex.: Avivar Alimentos × Organics).
 */
export function areReceivablePartiesCompatible(
  aName?: string | null,
  aCnpj?: string | null,
  bName?: string | null,
  bCnpj?: string | null
): boolean {
  const cnpjA = normalizeCnpjDigits(aCnpj);
  const cnpjB = normalizeCnpjDigits(bCnpj);

  // 1. Se ambos possuem CNPJ válido de 14 dígitos, compara a raiz (8 primeiros dígitos = mesma empresa/grupo)
  if (cnpjA && cnpjB) {
    return cnpjA.slice(0, 8) === cnpjB.slice(0, 8);
  }

  // 2. Compara tokens distintivos da Razão Social / Nome Fantasia
  const tokensA = extractDistinctivePartyTokens(aName);
  const tokensB = extractDistinctivePartyTokens(bName);

  // Se um dos lados não possui identificação de cliente (ex.: legado sem clientName), não bloqueia
  if (tokensA.length === 0 || tokensB.length === 0) {
    return true;
  }

  // Match exato de token distintivo (ex.: "AVIVAR" == "AVIVAR", "ORGANICS" == "ORGANICS", "SUDOESTE" == "SUDOESTE")
  const hasTokenMatch = tokensA.some(tA =>
    tokensB.some(tB => {
      if (tA === tB) return true;
      // Suporta abreviação/truncamento de relatórios do Atua (ex.: "ORGANICS" vs "ORGAN" >= 5 chars)
      if (tA.length >= 5 && tB.length >= 5 && (tA.startsWith(tB) || tB.startsWith(tA))) {
        return true;
      }
      return false;
    })
  );

  return hasTokenMatch;
}

/**
 * Verifica se um registro de Fatura/Boleto pertence ao cliente informado no contexto.
 */
export function doesReceivableMatchClient(
  record?: ReceivableInvoiceRecord | null,
  context?: ReceivableMatchContext
): boolean {
  if (!record || !context) return true;
  if (!context.clientName && !context.clientCnpj) return true;
  if (!record.clientName && !record.clientCnpj) return true;
  return areReceivablePartiesCompatible(
    record.clientName,
    record.clientCnpj,
    context.clientName,
    context.clientCnpj
  );
}

/**
 * Encontra a entrada `{ key, record }` de Fatura/Boleto associada a um embarque ou CT-e,
 * suportando tanto registros 1:1 quanto títulos agrupados 1:N (`ctes[]` e `shipmentIds[]`),
 * com validação estrita de Cliente/CNPJ + número exato de CT-e + consistência de valor.
 */
export function findReceivableEntry(
  invoicesMap: Record<string, ReceivableInvoiceRecord>,
  shipmentId?: string,
  cteNumber?: string,
  context?: ReceivableMatchContext
): { key: string; record: ReceivableInvoiceRecord } | undefined {
  if (!invoicesMap || typeof invoicesMap !== 'object') return undefined;

  const targetCtes = extractNormalizedCtes(cteNumber);

  // 0ª passagem: registro 1:1 salvo diretamente na chave do shipmentId (prioridade máxima se cliente compatível)
  if (shipmentId) {
    const directCandidates: Array<{ key: string; record: ReceivableInvoiceRecord }> = [];
    if (invoicesMap[shipmentId]) {
      directCandidates.push({ key: shipmentId, record: invoicesMap[shipmentId] });
    }
    const cteKey = `cte_${shipmentId}`;
    if (invoicesMap[cteKey]) {
      directCandidates.push({ key: cteKey, record: invoicesMap[cteKey] });
    }
    const validDirect = directCandidates.find(c => doesReceivableMatchClient(c.record, context));
    if (validDirect) {
      // Se existir também um título agrupado canônico com o MESMO Nº de Fatura e mesmo cliente
      // (ex.: registro 1:1 antigo + título 1:N atua_fat_2197), unifica a modalidade/anexos para garantir
      // que TODOS os CT-es da mesma fatura exibam exatamente a mesma Forma de Pagamento.
      const directLookup = normalizeInvoiceLookupKey(validDirect.record.invoiceNumber, validDirect.record.installment);
      if (directLookup) {
        const canonicalGroupedEntry = Object.entries(invoicesMap).find(([k, inv]) => {
          if (!inv || k === validDirect.key || !isGroupedAtuaReceivable(inv)) return false;
          const invLookup = normalizeInvoiceLookupKey(inv.invoiceNumber, inv.installment);
          if (!invLookup || invLookup !== directLookup) return false;
          return doesReceivableMatchClient(inv, context);
        });

        if (canonicalGroupedEntry) {
          const [grpKey, grpRec] = canonicalGroupedEntry;
          const useDirectManual = Boolean(validDirect.record.isManualModality && !grpRec.isManualModality);
          const unifiedRecord: ReceivableInvoiceRecord = {
            ...grpRec,
            billingModality: useDirectManual ? validDirect.record.billingModality : grpRec.billingModality,
            paymentMethod: useDirectManual ? validDirect.record.paymentMethod : grpRec.paymentMethod,
            isManualModality: useDirectManual ? true : grpRec.isManualModality,
            faturaFileUrl: grpRec.faturaFileUrl || validDirect.record.faturaFileUrl,
            faturaFileName: grpRec.faturaFileName || validDirect.record.faturaFileName,
            faturaFileType: grpRec.faturaFileType || validDirect.record.faturaFileType,
            boletoFileUrl: grpRec.boletoFileUrl || validDirect.record.boletoFileUrl,
            boletoFileName: grpRec.boletoFileName || validDirect.record.boletoFileName,
            boletoFileType: grpRec.boletoFileType || validDirect.record.boletoFileType,
          };
          return { key: grpKey, record: unifiedRecord };
        }
      }
      return validDirect;
    }
  }

  // Pontua candidatos para escolher o vínculo mais confiável em caso de múltiplos matches válidos
  const scoreCandidate = (inv: ReceivableInvoiceRecord): number => {
    let score = 0;
    const isGrouped = isGroupedAtuaReceivable(inv);
    const invCtes = getReceivableRecordCtes(inv);
    if (shipmentId && inv.shipmentId === shipmentId && !isGrouped) score += 1000;
    if (shipmentId && Array.isArray(inv.shipmentIds) && inv.shipmentIds.includes(shipmentId)) score += 300;
    if (targetCtes.length > 0 && targetCtes.some(t => invCtes.includes(t))) score += 200;

    // Consistência de valor (muito forte em faturas individuais 1:1)
    if (context?.expectedAmount && context.expectedAmount > 0 && invCtes.length <= 1) {
      const invAmt = Number(inv.balanceAmount && inv.balanceAmount > 0 ? inv.balanceAmount : inv.amount) || 0;
      if (invAmt > 0) {
        const diff = Math.abs(invAmt - context.expectedAmount);
        if (diff <= 1.0) score += 250;
        else if (diff <= context.expectedAmount * 0.05) score += 80;
      }
    }

    const docs = resolveReceivableDocs(inv);
    if (docs.faturaPdfUrl && docs.boletoPdfUrl) score += 40;
    else if (docs.faturaPdfUrl || docs.boletoPdfUrl) score += 20;

    if (!isGrouped) score += 15;
    return score;
  };

  // 1ª passagem: match direto por shipmentId ou shipmentIds[] COM validação estrita de cliente
  const shipmentCandidates: Array<{ key: string; record: ReceivableInvoiceRecord }> = [];
  if (shipmentId) {
    for (const [key, inv] of Object.entries(invoicesMap)) {
      if (!inv) continue;
      const matchesShip =
        inv.shipmentId === shipmentId ||
        (Array.isArray(inv.shipmentIds) && inv.shipmentIds.includes(shipmentId));
      if (!matchesShip) continue;
      if (!doesReceivableMatchClient(inv, context)) continue;

      // Proteção extra: se o registro possui lista de CT-es e o embarque possui CT-e emitido, exige correspondência exata do CT-e
      const invCtes = getReceivableRecordCtes(inv);
      if (targetCtes.length > 0 && invCtes.length > 0 && !targetCtes.some(t => invCtes.includes(t))) {
        continue;
      }

      shipmentCandidates.push({ key, record: inv });
    }
  }
  if (shipmentCandidates.length > 0) {
    shipmentCandidates.sort((a, b) => scoreCandidate(b.record) - scoreCandidate(a.record));
    return shipmentCandidates[0];
  }

  // 2ª passagem: match 1:N por número EXATO de CT-e normalizado em `ctes[]` ou `cteNumber` + validação estrita de cliente
  if (targetCtes.length > 0) {
    const cteCandidates: Array<{ key: string; record: ReceivableInvoiceRecord }> = [];
    for (const [key, inv] of Object.entries(invoicesMap)) {
      if (!inv) continue;
      const invCtes = getReceivableRecordCtes(inv);
      if (invCtes.length === 0) continue;
      if (!targetCtes.some(t => invCtes.includes(t))) continue;
      if (!doesReceivableMatchClient(inv, context)) continue;
      cteCandidates.push({ key, record: inv });
    }
    if (cteCandidates.length > 0) {
      cteCandidates.sort((a, b) => scoreCandidate(b.record) - scoreCandidate(a.record));
      return cteCandidates[0];
    }
  }

  return undefined;
}

/**
 * Encontra o registro de Fatura/Boleto associado a um embarque ou lançamento no mapa de recebíveis (1:1 ou 1:N)
 */
export function findReceivableRecord(
  invoicesMap: Record<string, ReceivableInvoiceRecord>,
  shipmentId?: string,
  cteNumber?: string,
  context?: ReceivableMatchContext
): ReceivableInvoiceRecord | undefined {
  return findReceivableEntry(invoicesMap, shipmentId, cteNumber, context)?.record;
}

/**
 * Resolve o status de baixa ('Pendente' | 'Recebido' | 'Atrasado') propagado do título pai 1:N para seus CT-es
 */
export function resolveReceivableStatusOverride(
  statusOverrides: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'> | undefined,
  record?: ReceivableInvoiceRecord | null,
  shipmentId?: string
): 'Pendente' | 'Recebido' | 'Atrasado' | undefined {
  if (!statusOverrides) return undefined;
  if (shipmentId && statusOverrides[shipmentId]) return statusOverrides[shipmentId];
  if (record) {
    if (record.id && statusOverrides[record.id]) return statusOverrides[record.id];
    const lookup = normalizeInvoiceLookupKey(record.invoiceNumber, record.installment);
    if (lookup && statusOverrides[`atua_fat_${lookup}`]) return statusOverrides[`atua_fat_${lookup}`];
    if (record.shipmentId && statusOverrides[record.shipmentId]) return statusOverrides[record.shipmentId];
  }
  return undefined;
}

/**
 * Resolve a data efetiva de pagamento/baixa propagada do título pai 1:N para seus CT-es
 */
export function resolveReceivablePaymentDate(
  paymentDates: Record<string, string> | undefined,
  record?: ReceivableInvoiceRecord | null,
  shipmentId?: string
): string | undefined {
  if (shipmentId && paymentDates?.[shipmentId]) return paymentDates[shipmentId];
  if (record) {
    if (record.id && paymentDates?.[record.id]) return paymentDates[record.id];
    const lookup = normalizeInvoiceLookupKey(record.invoiceNumber, record.installment);
    if (lookup && paymentDates?.[`atua_fat_${lookup}`]) return paymentDates[`atua_fat_${lookup}`];
    if (record.paymentDate) return record.paymentDate;
    if (record.shipmentId && paymentDates?.[record.shipmentId]) return paymentDates[record.shipmentId];
  }
  return undefined;
}

/**
 * Upsert inteligente em lote para títulos importados do "Relatório de Títulos de Crédito - Analítico" do Atua.
 * - Atualiza vencimento, valor, nosso número, parcela, modalidade e lista 1:N de CT-es sem apagar PDFs anexados.
 * - Cria novos lançamentos prontos para receber PDF da Fatura e PDF do Boleto posteriormente.
 */
export function upsertAtuaReceivablesBatch(params: {
  currentInvoicesMap: Record<string, ReceivableInvoiceRecord>;
  titles: AtuaReceivableUpsertItem[];
  cteToShipmentIds: Map<string, string[]>;
  shipmentMetaMap?: Map<string, { clientName?: string; clientCnpj?: string }>;
}): {
  nextInvoicesMap: Record<string, ReceivableInvoiceRecord>;
  deletedKeys: string[];
  createdCount: number;
  updatedCount: number;
  linkedShipmentsCount: number;
} {
  const { currentInvoicesMap, titles, cteToShipmentIds, shipmentMetaMap } = params;
  const nextInvoicesMap: Record<string, ReceivableInvoiceRecord> = { ...currentInvoicesMap };
  const deletedKeys: string[] = [];
  const nowIso = new Date().toISOString();

  // Índice rápido de registros existentes por chave de fatura normalizada
  const existingByInvoiceKey = new Map<string, Array<{ key: string; record: ReceivableInvoiceRecord }>>();
  for (const [key, rec] of Object.entries(nextInvoicesMap)) {
    if (!rec) continue;
    const lookup = normalizeInvoiceLookupKey(rec.invoiceNumber, rec.installment);
    if (!lookup) continue;
    const list = existingByInvoiceKey.get(lookup) || [];
    list.push({ key, record: rec });
    existingByInvoiceKey.set(lookup, list);
  }

  let createdCount = 0;
  let updatedCount = 0;
  const linkedShipmentSet = new Set<string>();

  const isShipmentCompatibleWithTitle = (sid: string, titleClientName?: string): boolean => {
    if (!shipmentMetaMap || !titleClientName) return true;
    const meta = shipmentMetaMap.get(sid);
    if (!meta) return true;
    return areReceivablePartiesCompatible(titleClientName, undefined, meta.clientName, meta.clientCnpj);
  };

  for (const title of titles) {
    const lookupKey = title.canonicalKey || normalizeInvoiceLookupKey(title.invoiceDisplayNumber, title.installment);
    const canonicalMapKey = `atua_fat_${lookupKey}`;

    // Resolve apenas shipmentIds correspondentes aos CT-es da fatura CUJO CLIENTE seja compatível com o Sacado/Pagador do título
    const matchedShipmentIds = new Set<string>();
    const normalizedCtes = Array.from(new Set((title.ctes || []).map(c => c.trim()).filter(Boolean)));
    for (const cte of normalizedCtes) {
      const ids = cteToShipmentIds.get(cte) || [];
      ids.forEach(id => {
        if (!isShipmentCompatibleWithTitle(id, title.clientName)) return;
        matchedShipmentIds.add(id);
        linkedShipmentSet.add(id);
      });
    }

    // Procura registros existentes com a mesma Nr. Fatura (+ parcela) e cliente compatível
    const existingMatches = (existingByInvoiceKey.get(lookupKey) || []).filter(m =>
      areReceivablePartiesCompatible(title.clientName, undefined, m.record.clientName, m.record.clientCnpj)
    );
    const primaryExisting =
      existingMatches.find(m => m.key === canonicalMapKey) ||
      existingMatches[0];

    if (primaryExisting) {
      const prev = primaryExisting.record;
      // Agrega PDFs de todas as entradas duplicadas legadas para NUNCA perder anexos
      const prevFaturaUrl = prev.faturaFileUrl || existingMatches.find(m => m.record.faturaFileUrl)?.record.faturaFileUrl;
      const prevFaturaName = prev.faturaFileName || existingMatches.find(m => m.record.faturaFileName)?.record.faturaFileName;
      const prevFaturaType = prev.faturaFileType || existingMatches.find(m => m.record.faturaFileType)?.record.faturaFileType;
      const prevBoletoUrl = prev.boletoFileUrl || existingMatches.find(m => m.record.boletoFileUrl)?.record.boletoFileUrl;
      const prevBoletoName = prev.boletoFileName || existingMatches.find(m => m.record.boletoFileName)?.record.boletoFileName;
      const prevBoletoType = prev.boletoFileType || existingMatches.find(m => m.record.boletoFileType)?.record.boletoFileType;
      const prevLegacyUrl = (!prevFaturaUrl && !prevBoletoUrl) ? (prev.fileUrl || existingMatches.find(m => m.record.fileUrl)?.record.fileUrl) : undefined;
      const prevLegacyName = prevLegacyUrl ? (prev.fileName || existingMatches.find(m => m.record.fileName)?.record.fileName) : undefined;
      const prevLegacyType = prevLegacyUrl ? (prev.fileType || existingMatches.find(m => m.record.fileType)?.record.fileType) : undefined;

      // Mantém BOLETO / FATURA se ambos PDFs já estiverem anexados
      const effectiveModality: ReceivableBillingModality =
        prevFaturaUrl && prevBoletoUrl
          ? 'BOLETO / FATURA'
          : title.modality;

      const mergedCtes = Array.from(new Set([...getReceivableRecordCtes(prev), ...normalizedCtes]));
      // Filtra eventuais shipmentIds legados de clientes incompatíveis (limpeza automática de vínculos cruzados)
      const sanitizedPrevShipmentIds = [
        ...(prev.shipmentIds || []),
        ...(prev.shipmentId ? [prev.shipmentId] : []),
      ].filter(sid => isShipmentCompatibleWithTitle(sid, title.clientName || prev.clientName));

      const mergedShipmentIds = Array.from(new Set([
        ...sanitizedPrevShipmentIds,
        ...Array.from(matchedShipmentIds),
      ]));

      const updatedRecord: ReceivableInvoiceRecord = {
        ...prev,
        id: prev.id || canonicalMapKey,
        invoiceNumber: title.invoiceDisplayNumber,
        issueDate: title.issueDate || prev.issueDate || title.dueDate,
        dueDate: title.dueDate,
        amount: title.balanceAmount > 0 ? title.balanceAmount : title.totalAmount,
        balanceAmount: title.balanceAmount,
        bankNumber: title.bankNumber || prev.bankNumber,
        installment: title.installment || prev.installment || '1/1',
        portador: title.portador || prev.portador,
        billingModality: effectiveModality,
        paymentMethod: effectiveModality,
        clientName: title.clientName || prev.clientName,
        ctes: mergedCtes,
        cteNumber: mergedCtes.length === 1 ? mergedCtes[0] : (mergedCtes.length > 1 ? mergedCtes.join(', ') : prev.cteNumber),
        shipmentIds: mergedShipmentIds,
        shipmentId: mergedShipmentIds.length === 1 ? mergedShipmentIds[0] : prev.shipmentId,
        // Preserva estritamente os anexos PDF existentes
        faturaFileUrl: prevFaturaUrl,
        faturaFileName: prevFaturaName,
        faturaFileType: prevFaturaType,
        boletoFileUrl: prevBoletoUrl,
        boletoFileName: prevBoletoName,
        boletoFileType: prevBoletoType,
        fileUrl: prevLegacyUrl,
        fileName: prevLegacyName,
        fileType: prevLegacyType,
        atuaReportType: title.reportType,
        atuaImportedAt: nowIso,
        rawCtesObservation: title.rawCtesText || prev.rawCtesObservation,
      };

      // Consolida na chave canônica e limpa eventuais chaves legadas duplicadas da mesma fatura
      nextInvoicesMap[canonicalMapKey] = updatedRecord;
      for (const m of existingMatches) {
        if (m.key !== canonicalMapKey) {
          delete nextInvoicesMap[m.key];
          deletedKeys.push(m.key);
        }
      }
      updatedCount++;
    } else {
      const shipmentIdsArr = Array.from(matchedShipmentIds);
      const createdRecord: ReceivableInvoiceRecord = {
        id: canonicalMapKey,
        invoiceNumber: title.invoiceDisplayNumber,
        issueDate: title.issueDate || title.dueDate,
        dueDate: title.dueDate,
        amount: title.balanceAmount > 0 ? title.balanceAmount : title.totalAmount,
        balanceAmount: title.balanceAmount,
        bankNumber: title.bankNumber,
        installment: title.installment || '1/1',
        portador: title.portador,
        billingModality: title.modality,
        paymentMethod: title.modality,
        clientName: title.clientName,
        ctes: normalizedCtes,
        cteNumber: normalizedCtes.length === 1 ? normalizedCtes[0] : (normalizedCtes.length > 1 ? normalizedCtes.join(', ') : undefined),
        shipmentIds: shipmentIdsArr,
        shipmentId: shipmentIdsArr.length === 1 ? shipmentIdsArr[0] : undefined,
        atuaReportType: title.reportType,
        atuaImportedAt: nowIso,
        rawCtesObservation: title.rawCtesText,
        createdAt: nowIso,
      };

      nextInvoicesMap[canonicalMapKey] = createdRecord;
      createdCount++;
    }
  }

  return {
    nextInvoicesMap,
    deletedKeys: Array.from(new Set(deletedKeys)),
    createdCount,
    updatedCount,
    linkedShipmentsCount: linkedShipmentSet.size,
  };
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
