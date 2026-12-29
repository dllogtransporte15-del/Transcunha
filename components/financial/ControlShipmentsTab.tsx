import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { Shipment, Cargo, Client, ClientBranchCnpj, ShipmentStatus, User, Product, Owner, Vehicle, Branch } from '../../types';
import { isDemoUser } from '../../auth';
import { getShipmentCte, getShipmentCteCount, getShipmentCteEmissionDate, getShipmentEffectiveDate, hasCteAttached, getShipmentCiotNumber, normalizeWeightTonnage, getShipmentCteRemetente, StandardPeriodFilter, getStandardPeriodRange } from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { calculateRoadDistanceKm } from '../../utils/distance';
import { calculateTacTaxDeductions, getShipmentPixAdvanceAndBalance, isDriverFreightPlusToll } from '../../utils/freightCalculation';
import { calculateShipmentExpenses } from '../../utils/operationalExpensesCalculator';
import { resolveShipmentIcmsGuiaAntecipada, BILLING_BRANCH_OPTIONS } from '../../utils/billingBranch';
import type { StayRecord } from '../../utils/toolStorage';
import { fetchProducts, fetchOwners, fetchVehicles } from '../../lib/db';
import type { ShipmentControlItem } from '../../utils/financialCalculations';
import { 
  TranscunhaSpreadsheetRow, 
  parseNumberPtBr, 
  formatDatePtBr, 
  parseShipmentDate,
  formatCteAndHours
} from '../../utils/transcunhaSpreadsheetParser';
import { 
  Search, 
  Download, 
  Upload, 
  FileSpreadsheet, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw, 
  ArrowLeftRight,
  Sparkles, 
  Filter, 
  Plus, 
  Trash2, 
  Copy, 
  RotateCcw, 
  RotateCw, 
  Check, 
  ChevronDown, 
  ChevronUp, 
  ArrowUpDown, 
  X, 
  Maximize2, 
  Minimize2, 
  Move, 
  Loader2, 
  Calendar,
  Database,
  FileText,
  ExternalLink,
  Sun,
  Moon,
  AlignLeft,
  AlignCenter,
  AlignRight,
  ShieldCheck,
  ShieldAlert,
  Receipt,
  Barcode,
  Pencil
} from 'lucide-react';
import { 
  openDocumentInNewTab, 
  getShipmentCteFileUrl, 
  getShipmentDischargeTicketUrl, 
  getShipmentTmsOrderUrl,
  getShipmentAdvanceProofUrl,
  getShipmentBalanceProofUrl
} from '../../utils/documentViewer';
import { getShipmentOcNumber } from '../../utils/ocParser';
import { isGoiasOrigin, isMinasOrigin, isSpOrigin } from '../../utils/pdfGenerator';
import { ControlFiscalModal } from './ControlFiscalModal';
import { getFiscalDocuments, getFiscalKpisSummary, subscribeToFiscalControl } from '../../services/fiscalControlService';
import { computeFinancialParityReport } from '../../utils/financialParityChecker';
import { FinancialParityBanner } from './FinancialParityBanner';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog } from '../../services/financialAuditLogService';
import {
  fetchRemoteReceivablesState,
  saveRemoteReceivablesState,
  getLocalReceivablesState,
  safeSaveLocalStorageJson,
  notifyReceivablesUpdated,
  subscribeToReceivablesUpdates,
  resolveReceivableDocs,
  resolveReceivableControlStatus,
  findReceivableEntry,
  findReceivableRecord,
  createReceivablesLookupIndex,
  findReceivableRecordIndexed,
  isGroupedAtuaReceivable,
  extractNormalizedCtes,
  normalizeInvoiceLookupKey,
  doesReceivableMatchClient,
  resolveReceivableStatusOverride,
  resolveReceivablePaymentDate,
  getReceivableRecordCtes,
  getLocalTodayYmd,
  normalizeDateToYmd,
  STORAGE_CTE_INVOICES_KEY,
  type ReceivableInvoiceRecord,
  type ReceivablesCloudState,
} from '../../services/receivablesCloudService';
import {
  extractDataFromInvoiceFile,
  extractDataFromBoletoFile,
} from '../../utils/invoiceExtractionService';

export interface OverduePriorYearTitle {
  id: string;
  invoiceNumber: string;
  clientName: string;
  dueDate: string;
  amount: number;
  ctes: string[];
}

export interface SharedOverdueSummary {
  amount: number;
  count: number;
  priorYearsAmount: number;
  priorYearsCount: number;
  priorYearsTitles: OverduePriorYearTitle[];
}

interface ControlShipmentsTabProps {
  items: ShipmentControlItem[];
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  users?: User[];
  currentUser?: User | null;
  products?: Product[];
  vehicles?: Vehicle[];
  owners?: Owner[];
  branches?: Branch[];
  stays?: StayRecord[];
  onUpdateShipmentData?: (shipmentId: string, data: Partial<Shipment>, options?: { silent?: boolean }) => Promise<void> | void;
  onNavigateToFiscal?: () => void;
  onNavigateToReceivables?: () => void;
  sharedReceivablesState?: ReceivablesCloudState;
  sharedOverdueSummary?: SharedOverdueSummary;
  sharedPeriodFilter?: StandardPeriodFilter;
  sharedCustomStartDate?: string;
  sharedCustomEndDate?: string;
  onSharedPeriodFilterChange?: (val: StandardPeriodFilter) => void;
  onSharedCustomStartDateChange?: (val: string) => void;
  onSharedCustomEndDateChange?: (val: string) => void;
}

export interface TranscunhaBranchInfo {
  cnpj: string;
  name: string;
  unitName: string;
  displayValue: string;
  isMatriz: boolean;
  uf: 'MG' | 'SP' | 'GO' | 'PR';
}

export const TRANSCUNHA_BRANCH_INFO: Record<string, TranscunhaBranchInfo> = {
  matriz: {
    cnpj: '36.203.306/0001-92',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA LTDA',
    unitName: 'MATRIZ',
    displayValue: '36.203.306/0001-92 - MATRIZ',
    isMatriz: true,
    uf: 'MG',
  },
  sp: {
    cnpj: '36.203.306/0002-73',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA FILIAL SP',
    unitName: 'FILIAL SP',
    displayValue: '36.203.306/0002-73 - FILIAL SP',
    isMatriz: false,
    uf: 'SP',
  },
  go: {
    cnpj: '36.203.306/0004-35',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA GOIAS',
    unitName: 'FILIAL GO',
    displayValue: '36.203.306/0004-35 - FILIAL GO',
    isMatriz: false,
    uf: 'GO',
  },
  pr: {
    cnpj: '36.203.306/0003-54',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA PR',
    unitName: 'FILIAL PR',
    displayValue: '36.203.306/0003-54 - FILIAL PR',
    isMatriz: false,
    uf: 'PR',
  },
};

/**
 * Extrai a UF de origem da carga/embarque para fins de enquadramento da Filial Transcunha
 */
export function extractCargoOriginUf(
  cargo?: Cargo | null,
  s?: Shipment | null
): string {
  // 1. Checagem direta com os utilitários de origem de alta precisão
  if (isGoiasOrigin(cargo, s)) return 'GO';
  if (isSpOrigin(cargo, s)) return 'SP';
  if (isMinasOrigin(cargo, s)) return 'MG';

  // 2. Documentos fiscais anexados (CT-e / NF-e)
  const docs = (s?.documents || {}) as any;
  const docUf = docs.uf_origem || docs.ufOrigem || docs.UF_ORIGEM || docs.origem_uf || docs.remetente?.uf || docs.remetente_uf || docs.remetente?.state;
  if (docUf && typeof docUf === 'string' && docUf.trim().length === 2) {
    return docUf.trim().toUpperCase();
  }

  // 3. Chave de Acesso do CT-e (44 dígitos: os 2 primeiros dígitos indicam o cUF)
  const accessKey = String((s as any)?.accessKey || docs.accessKey || docs.chCTe || docs.chave_acesso || '').replace(/\D/g, '');
  if (accessKey.length === 44) {
    const cUf = accessKey.substring(0, 2);
    if (cUf === '52') return 'GO';
    if (cUf === '35') return 'SP';
    if (cUf === '31') return 'MG';
    if (cUf === '41') return 'PR';
    if (cUf === '51') return 'MT';
    if (cUf === '50') return 'MS';
    if (cUf === '29') return 'BA';
  }

  // 4. Analisar partes textuais da ORIGEM (cuidado para não pegar destino da rota)
  const originParts: string[] = [];
  if (cargo?.origin) originParts.push(cargo.origin);
  if (cargo?.originLocation) originParts.push(cargo.originLocation);
  if ((s as any)?.origin) originParts.push((s as any).origin);
  if ((s as any)?.originLocation) originParts.push((s as any).originLocation);

  const route = s?.route;
  if (route && typeof route === 'string') {
    const originFromRoute = route.split(/->|➔|>|→|\s+x\s+/i)[0]?.trim();
    if (originFromRoute) originParts.push(originFromRoute);
  }

  const originText = originParts.join(' ').trim();
  if (originText) {
    const normalized = originText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();

    // Regex para extrair UF brasileira de 2 letras na origem (ex: /MG, - MG, (MG), MG)
    const ufMatch = normalized.match(/(?:[\/\-\(\,\.\s]|^)(MG|GO|SP|PR|MT|MS|BA|RJ|ES|RS|SC|TO|PA|MA|PI|CE|RN|PB|PE|AL|SE|AM|RO|AC|RR|AP|DF)(?:[\/\-\)\,\.\s]|$)/);
    if (ufMatch && ufMatch[1]) {
      return ufMatch[1];
    }
  }

  return '';
}

/**
 * Identifica a Filial Transcunha e o CNPJ emissor de cada embarque conforme a regra oficial:
 * - Carga com UF MG -> "Matriz" (36.203.306/0001-92 - MATRIZ)
 * - Carga com UF GO -> "Filial GO" (36.203.306/0004-35 - FILIAL GO)
 * - Carga com UF SP -> "Filial SP" (36.203.306/0002-73 - FILIAL SP)
 * - Carga com UF PR -> "Filial PR" (36.203.306/0003-54 - FILIAL PR)
 * - Carga das demais UFs -> utiliza a Filial de Faturamento (billingBranchKey) informada no cadastro da carga,
 *   com fallback para "Matriz" apenas em cargas legadas sem filial faturadora definida.
 */
export function resolveTranscunhaBranch(
  s: Shipment,
  cargo?: Cargo | null,
  userMap?: Map<string, User>,
  branchesList?: Branch[]
): TranscunhaBranchInfo {
  // 1. Prioridade máxima: CNPJ emitente explícito extraído do CT-e anexado (ou chave de acesso de 44 dígitos)
  const docs: any = s.documents || {};
  const rawAccessKey = String(
    docs.cte_access_key ||
    docs.accessKey ||
    docs.chave_acesso ||
    docs.chaveCte ||
    docs.cteKey ||
    ''
  ).replace(/\D/g, '');
  const cnpjFromKey = rawAccessKey.length === 44 ? rawAccessKey.substring(6, 20) : '';

  const rawIssuerCnpj = String(
    docs.cte_issuer_cnpj ||
    docs.issuer_cnpj ||
    docs.emitente_cnpj ||
    docs.cte_data?.emitente?.cnpj ||
    docs.emitente?.cnpj ||
    cnpjFromKey ||
    ''
  ).replace(/\D/g, '');

  if (rawIssuerCnpj === '36203306000192') return TRANSCUNHA_BRANCH_INFO.matriz;
  if (rawIssuerCnpj === '36203306000273') return TRANSCUNHA_BRANCH_INFO.sp;
  if (rawIssuerCnpj === '36203306000435') return TRANSCUNHA_BRANCH_INFO.go;
  if (rawIssuerCnpj === '36203306000354') return TRANSCUNHA_BRANCH_INFO.pr;

  // 2. Fallback: UF de origem da carga/embarque
  const uf = extractCargoOriginUf(cargo, s);

  if (uf === 'GO') {
    return TRANSCUNHA_BRANCH_INFO.go;
  }
  if (uf === 'SP') {
    return TRANSCUNHA_BRANCH_INFO.sp;
  }
  if (uf === 'MG') {
    return TRANSCUNHA_BRANCH_INFO.matriz;
  }
  if (uf === 'PR') {
    return TRANSCUNHA_BRANCH_INFO.pr;
  }

  // Para UFs sem filial cadastrada, respeita obrigatoriamente o CNPJ da filial faturadora escolhida na carga
  const explicitKey = cargo?.billingBranchKey;
  if (explicitKey && TRANSCUNHA_BRANCH_INFO[explicitKey]) {
    return TRANSCUNHA_BRANCH_INFO[explicitKey];
  }

  // Fallback para cargas legadas sem filial faturadora definida
  return TRANSCUNHA_BRANCH_INFO.matriz;
}

/**
 * Identifica a Transportadora / Unidade Operacional vinculada ao USUÁRIO / AGÊNCIA do embarque
 * (preserva integralmente regras de comissão e vínculo de agências, independente do CNPJ emissor do CT-e).
 */
export function resolveUserOperationBranch(
  s: Shipment,
  cargo?: Cargo | null,
  userMap?: Map<string, User>,
  branchesList?: Branch[]
): { key: 'matriz' | 'sp' | 'go' | 'pr'; label: string; unitName: string; uf: 'MG' | 'SP' | 'GO' | 'PR' } {
  const sid = (s.id || '').toUpperCase();
  if (sid.startsWith('RAF-')) {
    return { key: 'sp', label: 'FILIAL SP (AG. SP)', unitName: 'FILIAL SP', uf: 'SP' };
  }
  if (sid.startsWith('MAU-') || sid.startsWith('MUR-')) {
    return { key: 'go', label: 'FILIAL GO (AG. GO)', unitName: 'FILIAL GO', uf: 'GO' };
  }

  const checkUser = (userId?: string): 'sp' | 'go' | 'pr' | null => {
    if (!userId || !userMap) return null;
    const u = userMap.get(userId);
    const leaderId = u?.agencyLeaderId;
    const leader = leaderId ? userMap.get(leaderId) : undefined;
    const name = `${u?.name || ''} ${leader?.name || ''}`
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const email = `${u?.email || ''} ${leader?.email || ''}`.toUpperCase();
    const id = userId.toUpperCase();
    const lid = (leaderId || '').toUpperCase();

    if (
      id === 'USR-294' ||
      lid === 'USR-294' ||
      id === 'USR-1007' ||
      name.includes('MAURICIO') ||
      name.includes('MURILO') ||
      email.includes('MAURICIO') ||
      email.includes('MURILO')
    ) {
      return 'go';
    }
    if (
      id === 'USR-106' ||
      id === 'USR-107' ||
      lid === 'USR-106' ||
      lid === 'USR-107' ||
      name.includes('RAFAEL PINHEIRO') ||
      name.includes('RAFAEL TARANTELLI') ||
      email.includes('PINHEIRO') ||
      email.includes('TARANTELLI')
    ) {
      return 'sp';
    }
    return null;
  };

  const byUser = checkUser(s.embarcadorId) || checkUser(s.createdById) || checkUser(cargo?.createdById);
  if (byUser === 'sp') return { key: 'sp', label: 'FILIAL SP (AG. SP)', unitName: 'FILIAL SP', uf: 'SP' };
  if (byUser === 'go') return { key: 'go', label: 'FILIAL GO (AG. GO)', unitName: 'FILIAL GO', uf: 'GO' };

  const opBranchId =
    s.branchId ||
    (s.embarcadorId ? userMap?.get(s.embarcadorId)?.branchId : undefined) ||
    (s.createdById ? userMap?.get(s.createdById)?.branchId : undefined) ||
    cargo?.branchId;

  if (opBranchId && branchesList && branchesList.length > 0) {
    const b = branchesList.find(item => item.id === opBranchId);
    if (b) {
      const txt = `${b.name || ''} ${b.city || ''} ${b.state || ''}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (txt.includes('goias') || txt.includes('catalao') || (b.state || '').toUpperCase() === 'GO') {
        return { key: 'go', label: 'FILIAL GO (AG. GO)', unitName: 'FILIAL GO', uf: 'GO' };
      }
      if (txt.includes('sao paulo') || (b.state || '').toUpperCase() === 'SP') {
        return { key: 'sp', label: 'FILIAL SP (AG. SP)', unitName: 'FILIAL SP', uf: 'SP' };
      }
      if (txt.includes('parana') || txt.includes('cambara') || (b.state || '').toUpperCase() === 'PR') {
        return { key: 'pr', label: 'FILIAL PR (AG. PR)', unitName: 'FILIAL PR', uf: 'PR' };
      }
    }
  }

  return { key: 'matriz', label: 'MATRIZ (MG)', unitName: 'MATRIZ', uf: 'MG' };
}

/**
 * Determina a quantidade de eixos do veículo do embarque conforme a regra operacional da Transcunha:
 * - TRUCK (3 EIXOS - 14 TON): 3 eixos
 * - BITRUCK (4 EIXOS - 20 TON): 4 eixos
 * - LS SIMPLES (5 EIXOS - 26,5 TON): 5 eixos
 * - LS TRUCADA (6 EIXOS - 32 TON) / VANDERLÉIA (6 EIXOS - 34 TON): 6 eixos
 * - BITREM (7 EIXOS - 38 TON) / CAVALO 4E (7 EIXOS - 38 TON) / CARRETA 4E (7 EIXOS - 40 TON): 7 eixos
 * - BITREM (8 EIXOS - 44 TON): 8 eixos
 * - RODOTREM (3X3) (9 EIXOS - 50 TON) / RODOTREM (9 EIXOS - 50 TON): 9 eixos
 */
export function getVehicleAxlesCount(setType?: string | null): string {
  if (!setType) return '7 eixos';
  const norm = setType
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  // Extrai diretamente quando a nomenclatura já traz "(X eixos ...)"
  const explicitMatch = norm.match(/(\d+)\s*eixos?/);
  if (explicitMatch && explicitMatch[1]) {
    return `${explicitMatch[1]} eixos`;
  }

  // Rodotrem / Rodotrem (3x3): 9 eixos
  if (norm.includes('rodotrem')) return '9 eixos';

  // Bitrem 8e: 8 eixos
  if (norm.includes('bitrem 8') || norm.includes('bitrem (8')) return '8 eixos';

  // Bitrem 7e / Cavalo 4e / Carreta 4e: 7 eixos
  if (norm.includes('bitrem 7') || norm.includes('bitrem (7') ||
      norm.includes('cavalo 4') ||
      norm.includes('carreta 4')) {
    return '7 eixos';
  }

  // LS Trucada / Vanderléia: 6 eixos
  if (norm.includes('ls trucada') || norm.includes('trucada') ||
      norm.includes('vanderleia')) {
    return '6 eixos';
  }

  // LS Simples: 5 eixos
  if (norm.includes('ls simples') || norm.includes('simples')) return '5 eixos';

  // Bitruck: 4 eixos
  if (norm.includes('bitruck')) return '4 eixos';

  // Caminhão Truck: 3 eixos
  if (norm.includes('truck')) return '3 eixos';

  return '7 eixos';
}

/**
 * Formata timestamps ISO em formato de data e hora legível (DD/MM/AAAA HH:mm)
 */
export function formatDateTimePtBr(isoString?: string | null): string {
  if (!isoString) return '-';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '-';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return '-';
  }
}

/**
 * Obtém a data e hora em que o comprovante de adiantamento foi anexado e o embarque avançou para o próximo status
 */
export function getAdvanceLiberationDateTime(s: Shipment): string {
  // 1. Timestamp direto gravado no documento ou embarque
  const direct = (s.documents as any)?.data_liberacao_adiantamento || 
                 (s.documents as any)?.hora_data_liberacao_adiantamento ||
                 (s.documents as any)?.advance_released_at ||
                 (s as any).advanceReleasedAt;
  if (direct) {
    const formatted = formatDateTimePtBr(direct);
    if (formatted !== '-') return formatted;
  }

  // 2. Status operacionais posteriores ao adiantamento
  const advancedStatuses: ShipmentStatus[] = [
    ShipmentStatus.AguardandoAgendamento,
    ShipmentStatus.AguardandoDescarga,
    ShipmentStatus.ValidacaoTicket,
    ShipmentStatus.AguardandoPagamentoSaldo,
    ShipmentStatus.Finalizado
  ];

  // 3. Busca no statusHistory a transição para status posterior
  if (s.statusHistory && s.statusHistory.length > 0) {
    const transition = s.statusHistory.find(sh => advancedStatuses.includes(sh.status));
    if (transition?.timestamp) {
      const formatted = formatDateTimePtBr(transition.timestamp);
      if (formatted !== '-') return formatted;
    }
  }

  // 4. Busca nos logs do histórico a anexação do comprovante ou avanço de status
  if (s.history && s.history.length > 0) {
    const logMatch = [...s.history].reverse().find(h => {
      const desc = h.description || '';
      return (
        desc.includes('Comprovante de Adiantamento') ||
        desc.includes('Adiantamento liberado') ||
        advancedStatuses.some(st => desc.includes(`Status alterado para "${st}"`))
      );
    });
    if (logMatch?.timestamp) {
      const formatted = formatDateTimePtBr(logMatch.timestamp);
      if (formatted !== '-') return formatted;
    }
  }

  // 5. Se já avançou além de AguardandoAdiantamento ou possui comprovante anexado
  const hasAdvanceProof = Boolean(
    (s.documents?.['Comprovante de Adiantamento'] && (s.documents['Comprovante de Adiantamento'] as any).length > 0) ||
    (s.documents as any)?.comprovante_adiantamento
  );

  const fallbackDate = (s as any).updatedAt || s.createdAt;
  if ((advancedStatuses.includes(s.status) || hasAdvanceProof) && fallbackDate) {
    const formatted = formatDateTimePtBr(fallbackDate);
    if (formatted !== '-') return formatted;
  }

  return '-';
}

/**
 * Obtém a data e hora em que o comprovante de saldo foi anexado e o embarque avançou para o próximo status
 */
export function getBalanceLiberationDateTime(s: Shipment): string {
  // 1. Timestamp direto gravado no documento ou embarque
  const direct = (s.documents as any)?.data_liberacao_saldo || 
                 (s.documents as any)?.hora_data_liberacao_saldo ||
                 (s.documents as any)?.balance_released_at ||
                 (s as any).balanceReleasedAt;
  if (direct) {
    const formatted = formatDateTimePtBr(direct);
    if (formatted !== '-') return formatted;
  }

  // 2. Busca no statusHistory a transição para Finalizado
  if (s.statusHistory && s.statusHistory.length > 0) {
    const transition = s.statusHistory.find(sh => sh.status === ShipmentStatus.Finalizado);
    if (transition?.timestamp) {
      const formatted = formatDateTimePtBr(transition.timestamp);
      if (formatted !== '-') return formatted;
    }
  }

  // 3. Busca nos logs do histórico o registro de pagamento ou finalização
  if (s.history && s.history.length > 0) {
    const logMatch = [...s.history].reverse().find(h => {
      const desc = h.description || '';
      return (
        desc.includes('Comprovante de Pagamento de Saldo') ||
        desc.includes('Pagamento de Saldo registrado') ||
        desc.includes(`Status alterado para "${ShipmentStatus.Finalizado}"`) ||
        desc.includes('Status alterado para "Finalizado"')
      );
    });
    if (logMatch?.timestamp) {
      const formatted = formatDateTimePtBr(logMatch.timestamp);
      if (formatted !== '-') return formatted;
    }
  }

  // 4. Se o status é Finalizado ou possui comprovante anexado
  const hasBalanceProof = Boolean(
    (s.documents?.['Comprovante de Pagamento de Saldo'] && (s.documents['Comprovante de Pagamento de Saldo'] as any).length > 0) ||
    (s.documents?.['Comprovante de Saldo'] && (s.documents['Comprovante de Saldo'] as any).length > 0) ||
    (s.documents as any)?.comprovante_saldo
  );

  const fallbackDate = (s as any).updatedAt || s.createdAt;
  if ((s.status === ShipmentStatus.Finalizado || hasBalanceProof) && fallbackDate) {
    const formatted = formatDateTimePtBr(fallbackDate);
    if (formatted !== '-') return formatted;
  }

  return '-';
}

export interface SpreadsheetColDef {
  key: keyof TranscunhaSpreadsheetRow;
  label: string;
  tooltip?: string;
  category: string;
  categoryColor: string;
  type: 'text' | 'number' | 'currency' | 'percent' | 'select';
  options?: string[];
  isCalculated?: boolean;
  isSynchronized?: boolean;
  width?: string;
  align?: 'left' | 'right' | 'center';
}

// 61 Colunas Oficiais da Controladoria Mapeadas com o Sistema (Compactas & Otimizadas)
export const SPREADSHEET_COLUMNS: SpreadsheetColDef[] = [
  // 0. Embarques do Sistema
  { key: 'idEmbarqueSistema', label: 'ID EMBARQUE SISTEMA', category: 'Embarques do Sistema', categoryColor: 'bg-emerald-600', type: 'text', width: 'w-[100px] min-w-[100px] max-w-[100px]', isSynchronized: true, align: 'center' },

  // 1. Faturamento & Recebimento Empresa
  { key: 'cteHoras', label: 'CTE', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[85px] max-w-[130px]', align: 'center' },
  { key: 'dataHoraEmissao', label: 'DATA/HORA DE EMISSÃO', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[105px] max-w-[120px]', align: 'center' },
  { key: 'jaFaturado', label: 'JÁ FATURADO', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'select', options: ['SIM', 'NÃO'], width: 'min-w-[72px] max-w-[88px]', align: 'center' },
  { key: 'numeroFatura', label: 'Nº DA FATURA', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[95px] max-w-[125px]', align: 'center' },
  { key: 'dataVencimento', label: 'DATA VENCIM', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[85px] max-w-[95px]', align: 'center' },
  { key: 'formaPagamento', label: 'FORMA DE PAGAMENTO', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[265px] max-w-[360px]', align: 'center' },
  { key: 'dataPagamento', label: 'DATA DO PAGAMENTO', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'text', width: 'min-w-[88px] max-w-[100px]', align: 'center' },
  { key: 'statusRecebimento', label: 'A RECEBER OU RECEBIDO', category: 'Faturamento & Recebimento Empresa', categoryColor: 'bg-sky-600', type: 'select', options: ['A RECEBER', 'RECEBIDO', 'VENCIDO'], width: 'min-w-[100px] max-w-[115px]', align: 'center' },

  // 2. Identificação & Motorista
  { key: 'dataEmbarque', label: 'DATA DO EMBARQUE', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', width: 'min-w-[85px] max-w-[95px]', align: 'center' },
  { key: 'placa', label: 'PLACA', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', width: 'min-w-[75px] max-w-[85px]', align: 'center' },
  { key: 'obsCavaloAntt', label: 'ENQUADRAMENTO ANTT', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', width: 'min-w-[105px] max-w-[130px]', align: 'center' },
  { key: 'codigoAtua', label: 'CODG. ATUA', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', width: 'min-w-[105px] max-w-[120px]', align: 'center' },
  { key: 'motorista', label: 'MOTORISTA A CARREGAR', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', width: 'min-w-[140px] max-w-[170px]' },
  { key: 'cpfMotorista', label: 'CPF MOTORISTA 🔄', category: 'Identificação & Motorista', categoryColor: 'bg-blue-700', type: 'text', isSynchronized: true, width: 'min-w-[105px] max-w-[115px]', align: 'center' },

  // 3. Carga, Pedido & Logística
  { key: 'proprietario', label: 'PROPRIETÁRIO VEÍCULO', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[130px] max-w-[160px]' },
  { key: 'anttContratoPix', label: 'ANTT / PIX 🔄', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', isSynchronized: true, width: 'min-w-[130px] max-w-[160px]' },
  { key: 'telefone', label: 'TELEFONE 🔄', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', isSynchronized: true, width: 'min-w-[95px] max-w-[110px]', align: 'center' },
  { key: 'solicitante', label: 'SOLICITANTE', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[110px] max-w-[130px]' },
  { key: 'carregarEmpresa', label: 'REMETENTE', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[125px] max-w-[155px]' },
  { key: 'numeroPedido', label: 'NºPEDIDO', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[85px] max-w-[110px]', align: 'center' },
  { key: 'saldoOriginalPedido', label: 'SALDO PEDIDO', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[85px] max-w-[105px]', align: 'center' },
  { key: 'produto', label: 'PRODUTO', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[110px] max-w-[140px]' },
  { key: 'tipoCarga', label: 'TIPO', category: 'Carga, Pedido & Logística', categoryColor: 'bg-cyan-700', type: 'text', width: 'min-w-[80px] max-w-[105px]', align: 'center' },

  // 4. Cadastros & Controles
  { key: 'transportadora', label: 'TRANSPORTADORA (FILTRO POR USUÁRIO)', tooltip: 'Unidade / Agência vinculada ao Usuário/Operação (preserva regras de comissão e agências)', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'text', width: 'min-w-[140px] max-w-[165px]', align: 'center' },
  { key: 'transportadoraCnpj', label: 'TRANSPORTADORA (FILTRO POR CNPJ)', tooltip: 'CNPJ Emissor oficial do CT-e (Matriz MG, Filial GO, Filial SP, Filial PR) — isola impostos e numeração sem misturar filiais', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'text', width: 'min-w-[155px] max-w-[180px]', align: 'center' },
  { key: 'cadastro', label: 'CADASTRO', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'select', options: ['LIBERADO', 'BLOQUEADO', 'PENDENTE'], width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'matrizFilial', label: 'MATRIZ FILIAL', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'select', options: ['MATRIZ', 'FILIAL'], width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'liberacao', label: 'LIBERAÇÃO', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'text', width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'gr', label: 'GR', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'text', width: 'min-w-[75px] max-w-[85px]', align: 'center' },
  { key: 'ordemCarregamento', label: 'ORDEM DE CARREG', category: 'Cadastros & Controles', categoryColor: 'bg-slate-700', type: 'text', width: 'min-w-[90px] max-w-[100px]', align: 'center' },

  // 5. Tomador, Rota & Pesagem
  { key: 'clienteTomadorPagador', label: 'CLIENTE TOMADOR PAGADOR', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'text', width: 'min-w-[150px] max-w-[220px]' },
  { key: 'freteEmpresaUnitario', label: 'FRETE EMPRESA', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'currency', width: 'min-w-[85px] max-w-[95px]', align: 'right' },
  { key: 'origem', label: 'ORIGEM', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'text', width: 'min-w-[95px] max-w-[115px]' },
  { key: 'kmDistancia', label: 'KM DISTÂNCIA', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'text', width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'destino', label: 'DESTINO', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'text', width: 'min-w-[95px] max-w-[115px]' },
  { key: 'eixo', label: 'EIXO', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'text', width: 'min-w-[75px] max-w-[85px]', align: 'center' },
  { key: 'pedagio', label: 'PEDÁGIO', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'currency', width: 'min-w-[80px] max-w-[90px]', align: 'right' },
  { key: 'peso', label: 'PESO', category: 'Tomador, Rota & Pesagem', categoryColor: 'bg-amber-600', type: 'number', width: 'min-w-[75px] max-w-[85px]', align: 'right' },

  // 6. Impostos & Deduções
  { key: 'freteBrutoEmpresa', label: 'FRETE BRUTO EMPRESA', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[95px] max-w-[110px]', isCalculated: true, align: 'right' },
  { key: 'icms', label: 'ICMS', tooltip: 'ICMS: ICMS Destacado no CT-e / Isento / Cálculo de ICMS', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[75px] max-w-[85px]', align: 'right' },
  { key: 'guiaIcms', label: 'GUIA ICMS', tooltip: 'GUIA ICMS: Guia Antecipada quando o embarque inicia em UF sem filial ativa (ou ajuste manual), sincronizada com os Resultados Financeiros', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'text', width: 'min-w-[120px] max-w-[140px]', align: 'center' },
  { key: 'debitoPisCofins', label: 'DÉBITO PIS/COFINS', tooltip: 'DÉBITO PIS/COFINS: Imposto Federal (Composição das Deduções)', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[85px] max-w-[95px]', align: 'right' },
  { key: 'creditoPisCofins', label: 'CRÉDITO PIS/COFINS', tooltip: 'CRÉDITO PIS/COFINS: Crédito Gerado (Exportação / Ajuste Manual)', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[85px] max-w-[95px]', align: 'right' },
  { key: 'patronal4', label: 'PATRONAL 4%', tooltip: 'PATRONAL 4%: INSS Patronal / CPRB (4% sobre Frete Motorista - Pedágio se PF)', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[80px] max-w-[90px]', align: 'right' },
  { key: 'inssSestSenat', label: 'INSS / SEST SENAT', tooltip: 'INSS / SEST SENAT (IN 22 PF): Soma de INSS (11%) + SEST/SENAT (2,5%) retidos sobre a base fiscal do TAC, igual ao Resultado Financeiro', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[85px] max-w-[95px]', align: 'right' },
  { key: 'valorTaxaCiot', label: 'VL. CIOT', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[80px] max-w-[90px]', align: 'right' },
  { key: 'custoFinanceiro', label: 'CUSTO FINANCEIRO', tooltip: 'CUSTO FINANCEIRO: Pro rata sobre Frete Empresa conforme taxa e prazo da carga', category: 'Impostos & Deduções', categoryColor: 'bg-purple-700', type: 'currency', width: 'min-w-[85px] max-w-[100px]', align: 'right' },

  // 7. Frete & Acerto Motorista
  { key: 'tarifaTonMotorista', label: 'TARIFA TON MOTORISTA', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'currency', width: 'min-w-[90px] max-w-[100px]', align: 'right' },
  { key: 'valorFreteMotorista', label: 'VALOR FRETE MOTORISTA', tooltip: 'VALOR FRETE MOTORISTA: Valor em conta bancária no CT-e/Atua (excluindo pedágio pago no tag)', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'currency', width: 'min-w-[95px] max-w-[105px]', align: 'right' },
  { key: 'valorPagoPorFora', label: 'PAGO POR FORA (FORA ATUA)', tooltip: 'PAGO POR FORA: Valor pago ao motorista por fora do Atua (ex: CT-e complementar zerado no Atua). Não gera divergência na conciliação Atua.', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'currency', width: 'min-w-[105px] max-w-[125px]', align: 'right' },
  { key: 'nfCliente', label: 'NF CLIENTE', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'text', width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'valorNf', label: 'VALOR DA NF', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'currency', width: 'min-w-[85px] max-w-[95px]', align: 'right' },
  { key: 'status', label: 'STATUS EMBARQUE', category: 'Frete & Acerto Motorista', categoryColor: 'bg-indigo-700', type: 'text', width: 'min-w-[90px] max-w-[100px]', align: 'center' },

  // 8. Adiantamentos & Saldo
  { key: 'percentualAdiantamento', label: '% ADIANT', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'percent', width: 'min-w-[65px] max-w-[75px]', align: 'right' },
  { key: 'valorAdiantamento', label: 'VALOR ADIANTAMENTO', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'currency', width: 'min-w-[90px] max-w-[100px]', align: 'right' },
  { key: 'horaDataLiberacaoAdiantamento', label: 'HORA/DATA LIBER. ADIANTA', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'text', width: 'min-w-[120px] max-w-[140px]', align: 'center' },
  { key: 'ticketDescarga', label: 'TICKET DESCARGA', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'select', options: ['SIM', 'NÃO'], width: 'min-w-[75px] max-w-[85px]', align: 'center' },
  { key: 'pesoChegada', label: 'PESO CHEGADA', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'number', width: 'min-w-[75px] max-w-[85px]', align: 'right' },
  { key: 'saldo', label: 'SALDO RESTANTE', category: 'Adiantamentos & Saldo', categoryColor: 'bg-emerald-700', type: 'currency', width: 'min-w-[85px] max-w-[95px]', isCalculated: true, align: 'right' },

  // 9. Fechamento, CIOT, Quebra & Valor Total
  { key: 'horaDataLiberacaoSaldo', label: 'HORA/DATA LIBER. SALDO', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'text', width: 'min-w-[110px] max-w-[130px]', align: 'center' },
  { key: 'tipoPagamentoSaldo', label: 'FORMA PGTO SALDO', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'text', width: 'min-w-[90px] max-w-[100px]', align: 'center' },
  { key: 'statusSaldo', label: 'STATUS SALDO', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'select', options: ['PAGO', 'PENDENTE'], width: 'min-w-[80px] max-w-[90px]', align: 'center' },
  { key: 'ciot', label: 'CIOT', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'text', width: 'min-w-[140px] max-w-[195px]', isCalculated: true, align: 'center' },
  { key: 'totalQuebra', label: 'TOTAL QUEBRA', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'number', width: 'min-w-[75px] max-w-[85px]', isCalculated: true, align: 'right' },
  { key: 'valorQuebraCiot', label: 'VALOR QUEBRA / DESC', category: 'Fechamento, CIOT, Quebra & Valor Total', categoryColor: 'bg-rose-700', type: 'currency', width: 'min-w-[90px] max-w-[100px]', align: 'right' },
];

const ROWS_PAGE_SIZE = 20;

export const ControlShipmentsTab: React.FC<ControlShipmentsTabProps> = ({ 
  items = [], 
  shipments = [], 
  cargos = [], 
  clients = [],
  users = [],
  currentUser,
  products = [],
  vehicles: propVehicles = [],
  owners: propOwners = [],
  branches = [],
  stays = [],
  onUpdateShipmentData,
  onNavigateToFiscal,
  onNavigateToReceivables,
  sharedReceivablesState,
  sharedOverdueSummary,
  sharedPeriodFilter,
  sharedCustomStartDate,
  sharedCustomEndDate,
  onSharedPeriodFilterChange,
  onSharedCustomStartDateChange,
  onSharedCustomEndDateChange,
}) => {
  // Estado de dados mapeados e carregamento
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isWindowOpen, setIsWindowOpen] = useState<boolean>(false);
  const [windowMode, setWindowMode] = useState<'fullscreen' | 'floating'>('fullscreen');
  const [windowPos, setWindowPos] = useState({ x: 20, y: 20 });
  const [windowSize, setWindowSize] = useState({ 
    width: typeof window !== 'undefined' ? Math.min(1600, window.innerWidth - 40) : 1200, 
    height: typeof window !== 'undefined' ? Math.min(900, window.innerHeight - 40) : 750 
  });
  const [isDraggingWindow, setIsDraggingWindow] = useState<boolean>(false);
  const [isResizingWindow, setIsResizingWindow] = useState<boolean>(false);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, windowX: 20, windowY: 20 });
  const resizeStartRef = useRef({ mouseX: 0, mouseY: 0, startW: 1200, startH: 750 });

  // Controladoria Fiscal Modal & Alertas
  const [isFiscalModalOpen, setIsFiscalModalOpen] = useState(false);
  const [fiscalUrgentCount, setFiscalUrgentCount] = useState(0);

  useEffect(() => {
    const updateFiscalUrgency = () => {
      try {
        const docs = getFiscalDocuments();
        const k = getFiscalKpisSummary(docs);
        setFiscalUrgentCount(k.urgentCount);
      } catch {}
    };
    updateFiscalUrgency();

    const unsubscribe = subscribeToFiscalControl(() => {
      updateFiscalUrgency();
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // Filtros e busca (sincronizado com o filtro global do Financeiro)
  const [searchTerm, setSearchTerm] = useState('');
  const [localPeriodFilter, setLocalPeriodFilter] = useState<StandardPeriodFilter>(sharedPeriodFilter ?? 'mes');
  const [dateFilterBasis, setDateFilterBasis] = useState<'smart' | 'emission' | 'boarding'>('smart');
  const [localCustomStartDate, setLocalCustomStartDate] = useState<string>(sharedCustomStartDate ?? '');
  const [localCustomEndDate, setLocalCustomEndDate] = useState<string>(sharedCustomEndDate ?? '');
  const periodFilter = sharedPeriodFilter ?? localPeriodFilter;
  const customStartDate = sharedCustomStartDate ?? localCustomStartDate;
  const customEndDate = sharedCustomEndDate ?? localCustomEndDate;
  const setPeriodFilter = (val: StandardPeriodFilter) => {
    setLocalPeriodFilter(val);
    onSharedPeriodFilterChange?.(val);
  };
  const setCustomStartDate = (val: string) => {
    setLocalCustomStartDate(val);
    onSharedCustomStartDateChange?.(val);
  };
  const setCustomEndDate = (val: string) => {
    setLocalCustomEndDate(val);
    onSharedCustomEndDateChange?.(val);
  };
  const [showDatePickerPopup, setShowDatePickerPopup] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [saldoFilter, setSaldoFilter] = useState('all');
  const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
  const [openFilterColumnKey, setOpenFilterColumnKey] = useState<string | null>(null);
  const [filterPopoverPos, setFilterPopoverPos] = useState<{ top: number; left: number } | null>(null);
  const [draftFilterSelection, setDraftFilterSelection] = useState<string[] | undefined>(undefined);
  const [filterSearchQuery, setFilterSearchQuery] = useState<string>('');
  const filterSearchInputRef = useRef<HTMLInputElement>(null);
  const [showFilterRow, setShowFilterRow] = useState<boolean>(true);
  const [onlyWithCte, setOnlyWithCte] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'full' | 'summary'>('full');

  // Modo de tema independente da planilha (Escuro ou Claro)
  const [sheetTheme, setSheetTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('control_shipments_theme_mode');
      if (saved === 'dark' || saved === 'light') return saved;
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'dark';
  });

  const isSheetDark = sheetTheme === 'dark';

  const toggleSheetTheme = useCallback(() => {
    setSheetTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        localStorage.setItem('control_shipments_theme_mode', next);
      }
      return next;
    });
  }, []);

  // Alinhamento do conteúdo das linhas da planilha (Esquerda, Centralizado por padrão, Direita)
  const [tableAlignment, setTableAlignment] = useState<'left' | 'center' | 'right'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('control_shipments_text_align');
      if (saved === 'left' || saved === 'center' || saved === 'right') return saved;
    }
    return 'center'; // Padrão: Centralizado conforme solicitado
  });

  const handleAlignmentChange = useCallback((align: 'left' | 'center' | 'right') => {
    setTableAlignment(align);
    if (typeof window !== 'undefined') {
      localStorage.setItem('control_shipments_text_align', align);
    }
  }, []);

  // Seleção e Navegação Ativa por Célula (Estilo Excel / Planilha com Setas)
  const [selectedCell, setSelectedCell] = useState<{ rowIdx: number; colIdx: number } | null>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);

  // Ordenação: CT-e decrescente por padrão (linhas organizadas pelo número de CTE)
  const [sortConfig, setSortConfig] = useState<{ key: keyof TranscunhaSpreadsheetRow; direction: 'asc' | 'desc' } | null>({
    key: 'cteHoras',
    direction: 'desc'
  });

  // Fechar popover de período ao clicar fora ou pressionar Escape
  useEffect(() => {
    if (!showDatePickerPopup) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-period-popover="true"]')) {
        setShowDatePickerPopup(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowDatePickerPopup(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showDatePickerPopup]);

  // Aplica o rascunho do filtro de coluna preservando a posição de rolagem horizontal da tabela
  const applyDraftColumnFilter = useCallback((colKey: string | null, draftVal: string[] | undefined) => {
    if (!colKey) return;
    const savedScrollLeft = tableContainerRef.current?.scrollLeft ?? 0;
    const savedScrollTop = tableContainerRef.current?.scrollTop ?? 0;
    setColumnFilters(prev => {
      if (draftVal === undefined) {
        if (!(colKey in prev)) return prev;
        const next = { ...prev };
        delete next[colKey];
        return next;
      }
      return { ...prev, [colKey]: draftVal };
    });
    setOpenFilterColumnKey(null);
    setFilterPopoverPos(null);
    requestAnimationFrame(() => {
      if (tableContainerRef.current) {
        tableContainerRef.current.scrollLeft = savedScrollLeft;
        tableContainerRef.current.scrollTop = savedScrollTop;
      }
    });
  }, []);

  // Fechamento do popover de filtro de coluna ao clicar fora (aplica seleção) ou pressionar Escape (cancela)
  useEffect(() => {
    if (!openFilterColumnKey) return;
    // Foca o campo de busca sem rolar a página
    requestAnimationFrame(() => {
      filterSearchInputRef.current?.focus({ preventScroll: true });
    });
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-filter-popover="true"]')) return;
      applyDraftColumnFilter(openFilterColumnKey, draftFilterSelection);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenFilterColumnKey(null);
        setFilterPopoverPos(null);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openFilterColumnKey, draftFilterSelection, applyDraftColumnFilter]);

  // Helper para identificar embarques cancelados
  const isShipmentCancelled = useCallback((s: Shipment): boolean => {
    if (s.status === ShipmentStatus.Cancelado) return true;
    const norm = String(s.status || '').toLowerCase().trim();
    return norm === 'cancelado' || norm.includes('cancel');
  }, []);

  // Total de embarques ativos com CT-e emitido e total real de CT-es ativos (considerando embarques multi-CT-e como FEL-818 e FEL-810)
  const totalComCte = useMemo(() => {
    return shipments.filter(s => !isShipmentCancelled(s) && hasCteAttached(s)).length;
  }, [shipments, isShipmentCancelled]);

  const totalCtesEmitidos = useMemo(() => {
    return shipments.reduce((sum, s) => {
      if (isShipmentCancelled(s) || !hasCteAttached(s)) return sum;
      return sum + Math.max(1, getShipmentCteCount(s));
    }, 0);
  }, [shipments, isShipmentCancelled]);

  // Filtragem dos embarques da planilha (exclui cancelados por padrão para nunca poluir a controladoria ativa)
  const shipmentsFiltered = useMemo(() => {
    const isExplicitlyLookingForCancelled = statusFilter && statusFilter.toLowerCase().includes('cancel');

    return shipments.filter(s => {
      const cancelled = isShipmentCancelled(s);
      
      // Se o usuário selecionou explicitamente ver 'Cancelado', filtra só os cancelados
      if (isExplicitlyLookingForCancelled) {
        if (!cancelled) return false;
      } else {
        // Por padrão (e para qualquer outro filtro operacional), embarques cancelados NUNCA aparecem
        if (cancelled) return false;
      }

      // Filtro de CT-e (apenas com CT-e por padrão)
      if (onlyWithCte && !hasCteAttached(s)) {
        return false;
      }

      return true;
    });
  }, [shipments, onlyWithCte, statusFilter, isShipmentCancelled]);

  // Estado sincronizado em tempo real com Contas a Receber (Faturas, Boletos, Vencimentos e Baixas)
  const [receivablesState, setReceivablesState] = useState<ReceivablesCloudState>(() => {
    if (
      sharedReceivablesState &&
      (Object.keys(sharedReceivablesState.invoicesMap || {}).length > 0 ||
        Object.keys(sharedReceivablesState.statusOverrides || {}).length > 0)
    ) {
      return sharedReceivablesState;
    }
    return getLocalReceivablesState();
  });

  // Mantém o estado local imediatamente alinhado quando o FinancialPage recebe os recebíveis da nuvem
  useEffect(() => {
    if (!sharedReceivablesState) return;
    const incomingInvCount = Object.keys(sharedReceivablesState.invoicesMap || {}).length;
    const incomingStCount = Object.keys(sharedReceivablesState.statusOverrides || {}).length;
    if (incomingInvCount > 0 || incomingStCount > 0) {
      setReceivablesState(prev => (prev === sharedReceivablesState ? prev : sharedReceivablesState));
    }
  }, [sharedReceivablesState]);

  // Paginação progressiva de 20 em 20 linhas na renderização (filtros e totais sempre operam sobre 100% do período)
  const [visibleRowsCount, setVisibleRowsCount] = useState<number>(ROWS_PAGE_SIZE);

  useEffect(() => {
    setVisibleRowsCount(ROWS_PAGE_SIZE);
    setSelectedCell(null);
  }, [
    periodFilter,
    customStartDate,
    customEndDate,
    dateFilterBasis,
    searchTerm,
    statusFilter,
    saldoFilter,
    columnFilters,
    onlyWithCte,
    sortConfig,
  ]);
  const [editingFaturaRowId, setEditingFaturaRowId] = useState<string | null>(null);
  const [editingFaturaValue, setEditingFaturaValue] = useState<string>('');
  const [savingFaturaRowId, setSavingFaturaRowId] = useState<string | null>(null);
  const [reExtractingFaturaRowId, setReExtractingFaturaRowId] = useState<string | null>(null);

  const handleSaveInlineInvoiceNumber = useCallback(async (row: TranscunhaSpreadsheetRow, rawNewNumber: string) => {
    const trimmed = rawNewNumber.trim();
    if (!trimmed) {
      setEditingFaturaRowId(null);
      return;
    }

    const formatted = /^\d+$/.test(trimmed) ? `FAT-${parseInt(trimmed, 10)}` : trimmed.toUpperCase();
    setSavingFaturaRowId(row.id);

    try {
      const currentMap = { ...(receivablesState.invoicesMap || {}) };
      const matchedEntry = findReceivableEntry(currentMap, row.id, row.cteHoras, {
        clientName: row.clienteTomadorPagador,
        expectedAmount: row.freteBrutoEmpresa,
      });

      const normCtes = extractNormalizedCtes(row.cteHoras);
      const todayYmd = getLocalTodayYmd();

      if (matchedEntry) {
        const prev = matchedEntry.record;
        const isGrouped = isGroupedAtuaReceivable(prev);
        const prevNorm = String(prev.invoiceNumber || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        const nextNorm = formatted.replace(/[^A-Z0-9]/g, '');

        if (isGrouped && prevNorm !== nextNorm) {
          // Desvincula este CT-e específico do agrupamento Atua antigo criando registro 1:1 com o Nº de Fatura correto
          const detachedRecord: ReceivableInvoiceRecord = {
            ...prev,
            id: `inv_${row.id}_${Date.now()}`,
            shipmentId: row.id,
            shipmentIds: [row.id],
            cteNumber: row.cteHoras !== '-' ? row.cteHoras : undefined,
            ctes: normCtes.length > 0 ? normCtes : undefined,
            invoiceNumber: formatted,
            amount: row.freteBrutoEmpresa > 0 ? row.freteBrutoEmpresa : prev.amount,
            balanceAmount: row.freteBrutoEmpresa > 0 ? row.freteBrutoEmpresa : prev.balanceAmount,
            bankNumber: undefined,
            installment: '1/1',
            atuaReportType: 'manual',
            atuaImportedAt: undefined,
            rawCtesObservation: undefined,
            clientName: row.clienteTomadorPagador || prev.clientName,
          };
          currentMap[row.id] = detachedRecord;
          currentMap[`cte_${row.id}`] = detachedRecord;
          if (Array.isArray(prev.shipmentIds)) {
            currentMap[matchedEntry.key] = {
              ...prev,
              shipmentIds: prev.shipmentIds.filter(sid => sid !== row.id),
            };
          }
        } else {
          const updatedRecord: ReceivableInvoiceRecord = {
            ...prev,
            invoiceNumber: formatted,
          };
          currentMap[matchedEntry.key] = updatedRecord;
          if (!isGrouped) {
            currentMap[row.id] = updatedRecord;
            if (currentMap[`cte_${row.id}`]) {
              currentMap[`cte_${row.id}`] = updatedRecord;
            }
          }
        }
      } else {
        const createdRecord: ReceivableInvoiceRecord = {
          id: `inv_${row.id}_${Date.now()}`,
          shipmentId: row.id,
          shipmentIds: [row.id],
          cteNumber: row.cteHoras !== '-' ? row.cteHoras : undefined,
          ctes: normCtes.length > 0 ? normCtes : undefined,
          invoiceNumber: formatted,
          issueDate: todayYmd,
          dueDate: todayYmd,
          amount: row.freteBrutoEmpresa || 0,
          balanceAmount: row.freteBrutoEmpresa || 0,
          paymentMethod: row.formaPagamento || 'BOLETO',
          billingModality: 'FATURA',
          clientName: row.clienteTomadorPagador || undefined,
          atuaReportType: 'manual',
          createdAt: new Date().toISOString(),
        };
        currentMap[row.id] = createdRecord;
      }

      const nextState: ReceivablesCloudState = {
        ...receivablesState,
        invoicesMap: currentMap,
        updatedAt: new Date().toISOString(),
      };

      if (!isDemoUser(currentUser)) {
        const saveRes = await saveRemoteReceivablesState(
          currentMap,
          receivablesState.statusOverrides || {},
          [],
          receivablesState.paymentDates || {}
        );
        if (!saveRes.ok) {
          setNotification({ type: 'error', message: `Erro ao salvar Nº da Fatura na nuvem: ${saveRes.error || 'verifique a conexão'}` });
          return;
        }
        const finalState = saveRes.state || nextState;
        setReceivablesState(finalState);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, finalState.invoicesMap);
      } else {
        setReceivablesState(nextState);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, nextState.invoicesMap);
        notifyReceivablesUpdated(nextState);
      }

      setNotification({ type: 'success', message: `Nº da Fatura do CT-e ${row.cteHoras} atualizado para ${formatted}.` });
      recordFinancialAuditLog({
        module: 'control-shipments',
        action: 'update',
        user: currentUser,
        entityLabel: `CT-e ${row.cteHoras} (#${row.id})`,
        fieldName: 'Nº da Fatura',
        previousValue: row.numeroFatura || '-',
        newValue: formatted,
        description: `Alterou Nº da Fatura do embarque #${row.id} (CT-e ${row.cteHoras} • ${row.clienteTomadorPagador}) de "${row.numeroFatura || '-'}" para "${formatted}".`,
      });
      setTimeout(() => setNotification(null), 3500);
      setEditingFaturaRowId(null);
    } finally {
      setSavingFaturaRowId(null);
    }
  }, [receivablesState, currentUser]);

  const handleReExtractRowFaturaNumber = useCallback(async (row: TranscunhaSpreadsheetRow) => {
    const pdfUrl = row.faturaFileUrl || row.boletoFileUrl;
    if (!pdfUrl) return;
    setReExtractingFaturaRowId(row.id);
    try {
      let extractedNum: string | undefined;
      if (row.faturaFileUrl) {
        const invData = await extractDataFromInvoiceFile(row.faturaFileUrl, row.faturaFileName || 'fatura.pdf').catch(() => null);
        extractedNum = invData?.faturaNumber || invData?.invoiceNumber;
      }
      if (!extractedNum && row.boletoFileUrl) {
        const bolData = await extractDataFromBoletoFile(row.boletoFileUrl, row.boletoFileName || 'boleto.pdf').catch(() => null);
        extractedNum = bolData?.faturaNumber || bolData?.documentNumber;
      }
      if (!extractedNum) {
        setNotification({ type: 'info', message: `Não foi possível detectar o campo "Nº FATURA" no PDF do CT-e ${row.cteHoras}. Digite o número manualmente.` });
        setTimeout(() => setNotification(null), 4000);
        return;
      }
      const formatted = /^FAT/i.test(extractedNum) ? extractedNum.toUpperCase() : `FAT-${extractedNum}`;
      setEditingFaturaValue(formatted);
      await handleSaveInlineInvoiceNumber(row, formatted);
    } catch (err) {
      console.warn('[ControlShipmentsTab] Erro ao re-ler PDF da fatura:', err);
      setNotification({ type: 'error', message: `Falha ao ler o PDF da Fatura do CT-e ${row.cteHoras}.` });
      setTimeout(() => setNotification(null), 4000);
    } finally {
      setReExtractingFaturaRowId(null);
    }
  }, [handleSaveInlineInvoiceNumber]);

  useEffect(() => {
    let active = true;
    const refreshReceivables = () => {
      fetchRemoteReceivablesState().then(res => {
        if (active && res.ok && res.state) {
          setReceivablesState(res.state);
        }
      }).catch(() => null);
    };
    refreshReceivables();
    const unsub = subscribeToReceivablesUpdates((incoming) => {
      if (!active) return;
      if (incoming) {
        setReceivablesState(incoming);
      } else {
        refreshReceivables();
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Formas de pagamento do cliente personalizadas por embarque (Boleto, Fatura, Boleto / Fatura, Pix, Transferência Bancária)
  const [clientPaymentMethodOverrides, setClientPaymentMethodOverrides] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem('transcunha_control_client_payment_methods');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const handlePaymentMethodChange = useCallback(async (row: TranscunhaSpreadsheetRow, method: string) => {
    const upperMethod = String(method || 'BOLETO').toUpperCase().trim();
    const mappedModality: 'BOLETO' | 'FATURA' | 'BOLETO / FATURA' | 'DEPÓSITO / TRANSFERÊNCIA' =
      upperMethod === 'BOLETO / FATURA'
        ? 'BOLETO / FATURA'
        : upperMethod === 'FATURA'
        ? 'FATURA'
        : upperMethod === 'DEPÓSITO' || upperMethod === 'DEPOSITO' || upperMethod.includes('TRANSF') || upperMethod === 'PIX'
        ? 'DEPÓSITO / TRANSFERÊNCIA'
        : 'BOLETO';

    // Atualiza override local imediato
    setClientPaymentMethodOverrides(prev => {
      const next = { ...prev, [row.id]: upperMethod };
      try {
        localStorage.setItem('transcunha_control_client_payment_methods', JSON.stringify(next));
      } catch {}
      return next;
    });

    // Sincroniza diretamente no registro de Contas a Receber (e em TODAS as entradas da mesma fatura)
    const currentMap = { ...(receivablesState.invoicesMap || {}) };
    const matchedEntry = findReceivableEntry(currentMap, row.id, row.cteHoras, {
      clientName: row.clienteTomadorPagador,
      expectedAmount: row.freteBrutoEmpresa,
    });

    if (!matchedEntry) return;

    const targetLookup = normalizeInvoiceLookupKey(
      matchedEntry.record.invoiceNumber || row.invoiceNumber,
      matchedEntry.record.installment
    );

    const updatedKeys: string[] = [];
    for (const [k, rec] of Object.entries(currentMap)) {
      if (!rec) continue;
      const isDirectKey = k === matchedEntry.key || k === row.id || k === `cte_${row.id}`;
      const recLookup = normalizeInvoiceLookupKey(rec.invoiceNumber, rec.installment);
      const isSameInvoice = Boolean(
        targetLookup &&
        recLookup &&
        recLookup === targetLookup &&
        doesReceivableMatchClient(rec, { clientName: row.clienteTomadorPagador })
      );

      if (isDirectKey || isSameInvoice) {
        currentMap[k] = {
          ...rec,
          billingModality: mappedModality,
          paymentMethod: upperMethod,
          isManualModality: true,
        };
        updatedKeys.push(k);
      }
    }

    if (updatedKeys.length === 0) return;

    const nextState: ReceivablesCloudState = {
      ...receivablesState,
      invoicesMap: currentMap,
      updatedAt: new Date().toISOString(),
    };

    // Atualiza otimisticamente para resposta instantânea na tela
    setReceivablesState(nextState);
    safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, currentMap);

    if (!isDemoUser(currentUser)) {
      const saveRes = await saveRemoteReceivablesState(
        currentMap,
        receivablesState.statusOverrides || {},
        [],
        receivablesState.paymentDates || {}
      );
      if (!saveRes.ok) {
        setNotification({
          type: 'error',
          message: `Erro ao salvar forma de pagamento na nuvem: ${saveRes.error || 'verifique sua conexão'}`,
        });
        return;
      }
      if (saveRes.state) {
        setReceivablesState(saveRes.state);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, saveRes.state.invoicesMap);
      }
    } else {
      notifyReceivablesUpdated(nextState);
    }

    const fatLabel = matchedEntry.record.invoiceNumber ? ` (${matchedEntry.record.invoiceNumber})` : '';
    recordFinancialAuditLog({
      module: 'control-shipments',
      action: 'update',
      user: currentUser,
      entityLabel: matchedEntry.record.invoiceNumber || `CT-e ${row.cteHoras}`,
      fieldName: 'Forma de Pagamento',
      previousValue: row.formaPagamento || '-',
      newValue: upperMethod,
      description: `Alterou Forma de Pagamento do CT-e ${row.cteHoras}${fatLabel} (${row.clienteTomadorPagador}) de "${row.formaPagamento || '-'}" para "${upperMethod}".`,
    });
    setNotification({
      type: 'success',
      message: `Forma de pagamento alterada para ${upperMethod}${fatLabel}.`,
    });
    setTimeout(() => setNotification(null), 3000);
  }, [receivablesState, currentUser]);

  // Mapeamento em tempo de execução dos embarques operacionais para as 61 colunas
  const [loadedProducts, setLoadedProducts] = useState<Product[]>([]);
  const [loadedOwners, setLoadedOwners] = useState<Owner[]>([]);
  const [loadedVehicles, setLoadedVehicles] = useState<Vehicle[]>([]);

  useEffect(() => {
    if (!products || products.length === 0) {
      fetchProducts().then(res => {
        if (res && res.length > 0) setLoadedProducts(res);
      }).catch(err => console.warn('[ControlShipmentsTab] Erro ao carregar produtos:', err));
    }
  }, [products]);

  useEffect(() => {
    if (!propOwners || propOwners.length === 0) {
      fetchOwners().then(res => {
        if (res && res.length > 0) setLoadedOwners(res);
      }).catch(err => console.warn('[ControlShipmentsTab] Erro ao carregar proprietários:', err));
    }
  }, [propOwners]);

  useEffect(() => {
    if (!propVehicles || propVehicles.length === 0) {
      fetchVehicles().then(res => {
        if (res && res.length > 0) setLoadedVehicles(res);
      }).catch(err => console.warn('[ControlShipmentsTab] Erro ao carregar veículos:', err));
    }
  }, [propVehicles]);

  const effectiveProducts = useMemo(() => {
    return (products && products.length > 0) ? products : loadedProducts;
  }, [products, loadedProducts]);

  const effectiveOwners = useMemo(() => {
    return (propOwners && propOwners.length > 0) ? propOwners : loadedOwners;
  }, [propOwners, loadedOwners]);

  const effectiveVehicles = useMemo(() => {
    return (propVehicles && propVehicles.length > 0) ? propVehicles : loadedVehicles;
  }, [propVehicles, loadedVehicles]);

  const productMap = useMemo(() => new Map(effectiveProducts.map(p => [p.id, p])), [effectiveProducts]);
  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const shipmentByIdMap = useMemo(() => new Map(shipments.map(s => [s.id, s])), [shipments]);

  // Auditoria de sincronia entre a Planilha Controladoria e os Resultados Financeiros (1º e 2º)
  const parityReport = useMemo(() => {
    const range = getStandardPeriodRange(periodFilter, customStartDate, customEndDate);
    return computeFinancialParityReport({
      shipments,
      cargos,
      branches,
      stays,
      startDate: range.startDate || '',
      endDate: range.endDate || '',
    });
  }, [shipments, cargos, branches, stays, periodFilter, customStartDate, customEndDate]);
  const clientMap = useMemo(() => new Map(clients.map(c => [c.id, c.razaoSocial || c.nomeFantasia || ''])), [clients]);
  const clientObjMap = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const userMap = useMemo(() => new Map(users.map(u => [u.id, u.name])), [users]);
  const fullUserMap = useMemo(() => new Map(users.map(u => [u.id, u])), [users]);

  // Índices O(1) para resolução instantânea do Proprietário do Veículo (evita O(N²) em períodos longos como "Ano")
  const ownerLookupIndexes = useMemo(() => {
    const ownerByDoc = new Map<string, string>();
    const ownerById = new Map<string, string>();
    for (const o of effectiveOwners || []) {
      const name = (o.name || '').trim().toUpperCase();
      if (!name) continue;
      if (o.id) ownerById.set(o.id, name);
      const oDoc = (o.cpfCnpj || (o as any).cpf_cnpj || (o as any).document || '').replace(/\D/g, '');
      if (oDoc && !ownerByDoc.has(oDoc)) ownerByDoc.set(oDoc, name);
    }

    const vehicleOwnerByPlate = new Map<string, string>();
    for (const v of effectiveVehicles || []) {
      const vPlate = (v.plate || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!vPlate || vehicleOwnerByPlate.has(vPlate)) continue;
      const directOwner = (v as any).ownerName;
      if (directOwner && typeof directOwner === 'string' && directOwner.trim()) {
        vehicleOwnerByPlate.set(vPlate, directOwner.trim().toUpperCase());
      } else if (v.ownerId && ownerById.has(v.ownerId)) {
        vehicleOwnerByPlate.set(vPlate, ownerById.get(v.ownerId)!);
      }
    }

    const shipmentOwnerByDoc = new Map<string, string>();
    const shipmentOwnerByPlate = new Map<string, string>();
    for (const other of shipments || []) {
      const rawName = other.ownerName || (other.documents as any)?.owner_name || (other.documents as any)?.ownerName;
      if (!rawName || typeof rawName !== 'string' || !rawName.trim()) continue;
      const cleanName = rawName.trim().toUpperCase();
      const otherDoc = (other.anttOwnerIdentifier || other.pixKey || '').replace(/\D/g, '');
      if (otherDoc && !shipmentOwnerByDoc.has(otherDoc)) {
        shipmentOwnerByDoc.set(otherDoc, cleanName);
      }
      const otherPlate = (other.horsePlate || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (otherPlate && !shipmentOwnerByPlate.has(otherPlate)) {
        shipmentOwnerByPlate.set(otherPlate, cleanName);
      }
    }

    return { ownerByDoc, vehicleOwnerByPlate, shipmentOwnerByDoc, shipmentOwnerByPlate };
  }, [effectiveOwners, effectiveVehicles, shipments]);

  // Função O(1) para resolver o Nome do Proprietário do Veículo
  const resolveOwnerName = useCallback((s: Shipment): string => {
    // 1. ownerName direto no embarque
    if (s.ownerName && s.ownerName.trim()) {
      return s.ownerName.trim().toUpperCase();
    }

    // 2. Campo nos documentos do embarque
    const docOwner = (s.documents as any)?.owner_name || 
                     (s.documents as any)?.ownerName || 
                     (s.documents as any)?.nome_proprietario || 
                     (s.documents as any)?.proprietario || 
                     (s.documents as any)?.favorecido ||
                     (s.documents as any)?.antt_owner_name ||
                     (s.documents as any)?.nomeFavorecido ||
                     (s.documents as any)?.razao_social ||
                     (s as any).favorecido;
    if (docOwner && typeof docOwner === 'string' && docOwner.trim()) {
      return docOwner.trim().toUpperCase();
    }

    const identifierClean = (s.anttOwnerIdentifier || s.pixKey || '').replace(/\D/g, '');

    // 3. Busca O(1) nos Proprietários cadastrados por documento
    if (identifierClean) {
      const fromOwner = ownerLookupIndexes.ownerByDoc.get(identifierClean);
      if (fromOwner) return fromOwner;
    }

    // 4. Busca O(1) no veículo cadastrado pela placa
    const horsePlateClean = (s.horsePlate || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (horsePlateClean) {
      const fromVehicle = ownerLookupIndexes.vehicleOwnerByPlate.get(horsePlateClean);
      if (fromVehicle) return fromVehicle;
    }

    // 5. Busca cruzada O(1) em outros embarques com o mesmo CNPJ/CPF ou placa
    if (identifierClean) {
      const fromShipDoc = ownerLookupIndexes.shipmentOwnerByDoc.get(identifierClean);
      if (fromShipDoc) return fromShipDoc;
    }
    if (horsePlateClean) {
      const fromShipPlate = ownerLookupIndexes.shipmentOwnerByPlate.get(horsePlateClean);
      if (fromShipPlate) return fromShipPlate;
    }

    // 6. Se for autônomo (TAC / PF) ou motorista proprietário
    if (s.driverName && s.driverName.trim()) {
      return s.driverName.trim().toUpperCase();
    }

    return '-';
  }, [ownerLookupIndexes]);

  // Função para resolver o Tomador / Cliente e Filial informada na carga
  const resolveTomadorClientName = useCallback((s: Shipment, cargo?: Cargo, clientObj?: Client): string => {
    if (!clientObj && !cargo) return 'CLIENTE GERAL';

    const branches = clientObj?.secondaryCnpjs || [];
    
    // Obter identificadores de filial na carga
    let branchId = cargo?.clientBranchId;
    let branchCnpj = cargo?.clientCnpj ? cargo.clientCnpj.replace(/\D/g, '') : '';

    // Se não estiver no topo do cargo, busca nos metadados do histórico da carga
    if (!branchId || !branchCnpj) {
      if (Array.isArray(cargo?.history)) {
        if (!branchId) {
          const bLog = cargo.history.find((h: any) => h.id === 'meta_client_branch_id');
          if (bLog?.description) branchId = bLog.description;
        }
        if (!branchCnpj) {
          const cLog = cargo.history.find((h: any) => h.id === 'meta_client_cnpj');
          if (cLog?.description) branchCnpj = cLog.description.replace(/\D/g, '');
        }
      }
    }

    // Também verifica se o documento do embarque extraiu o CNPJ do Tomador
    if (!branchCnpj && s.documents) {
      const docCnpj = (s.documents as any)?.cte_tomador_cnpj || (s.documents as any)?.cteTomadorCnpj;
      if (docCnpj) branchCnpj = String(docCnpj).replace(/\D/g, '');
    }

    // Se temos branches cadastradas no cliente, procuramos a filial correspondente
    if (branches.length > 0) {
      let matchedBranch: ClientBranchCnpj | undefined = undefined;

      // 1. Correspondência por ID da filial
      if (branchId) {
        matchedBranch = branches.find(b => b.id === branchId);
      }

      // 2. Correspondência por CNPJ da filial (se diferente do CNPJ da matriz)
      const mainCnpj = (clientObj?.cnpj || '').replace(/\D/g, '');
      if (!matchedBranch && branchCnpj && branchCnpj !== mainCnpj) {
        matchedBranch = branches.find(b => (b.cnpj || '').replace(/\D/g, '') === branchCnpj);
      }

      // 3. Correspondência pelo Destino da Carga (ex: Gurupi, Nazario, Aruana, Formosa, Campo Verde, etc.)
      if (!matchedBranch && cargo?.destination) {
        const normDest = cargo.destination.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        matchedBranch = branches.find(b => {
          if (!b.city) return false;
          const normCity = b.city.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          return normDest.includes(normCity) || normCity.includes(normDest.split(',')[0].trim());
        });
      }

      // Se encontrou a filial correspondente, formata o nome de exibição
      if (matchedBranch) {
        const cleanRazao = (matchedBranch.razaoSocial || '').replace(/^[\d\s\t\.\-]+/, '').trim().toUpperCase();
        const cleanFantasia = (matchedBranch.nomeFantasia || '').trim().toUpperCase();

        // Para filiais como "ORGANICS - GURUPI", se a razão social tiver o padrão "ORGANICS -", usa ela
        if (cleanRazao.startsWith('ORGANICS -')) {
          return cleanRazao;
        }

        // Se o nome fantasia estiver preenchido (ex: ORGANICS ARUANÃ, ORGANICS FORMOSA, etc.)
        if (cleanFantasia) {
          return cleanFantasia;
        }

        if (cleanRazao) {
          return cleanRazao;
        }

        if (matchedBranch.city) {
          const parentBase = (clientObj?.nomeFantasia || clientObj?.razaoSocial || 'CLIENTE').trim().toUpperCase();
          return `${parentBase} - ${matchedBranch.city.toUpperCase()}`;
        }
      }
    }

    // Se a carga for da Matriz ou não tiver filial específica:
    if (clientObj) {
      return (clientObj.razaoSocial || clientObj.nomeFantasia || 'CLIENTE GERAL').trim().toUpperCase();
    }

    return 'CLIENTE GERAL';
  }, []);

  // Índice O(1) do mapa de Contas a Receber para mapear 1.200+ embarques em milissegundos
  const receivablesLookupIndex = useMemo(
    () => createReceivablesLookupIndex(receivablesState.invoicesMap),
    [receivablesState.invoicesMap]
  );

  const mappedRows = useMemo<TranscunhaSpreadsheetRow[]>(() => {
    const todayYmd = getLocalTodayYmd();
    return shipmentsFiltered.map((s, index) => {
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      const clientObj = cargo?.clientId ? clientObjMap.get(cargo.clientId) : undefined;
      const clientName = resolveTomadorClientName(s, cargo, clientObj);

      // Embarcador Solicitante
      let solicitanteName = '';
      if (s.embarcadorId) {
        solicitanteName = userMap.get(s.embarcadorId) || clientMap.get(s.embarcadorId) || '';
      }
      if (!solicitanteName && s.createdById) {
        solicitanteName = userMap.get(s.createdById) || '';
      }
      if (!solicitanteName && (cargo as any)?.requesterName) {
        solicitanteName = (cargo as any).requesterName;
      }
      if (!solicitanteName && s.embarcadorId && !s.embarcadorId.startsWith('USR-') && s.embarcadorId !== 'Embarcador') {
        solicitanteName = s.embarcadorId;
      }
      if (!solicitanteName && s.id && s.id.includes('-')) {
        const prefix = s.id.split('-')[0].trim().toUpperCase();
        if (prefix.length >= 3) {
          const matchUser = users.find(u => (u.name || '').trim().toUpperCase().startsWith(prefix));
          if (matchUser?.name) {
            solicitanteName = matchUser.name;
          }
        }
      }
      if (!solicitanteName) {
        solicitanteName = 'Não Informado';
      }
      solicitanteName = solicitanteName.trim();

      const peso = normalizeWeightTonnage(s.loadedTonnage || s.shipmentTonnage || 0);
      const tarifaEmpresa = s.companyFreightRateSnapshot || cargo?.companyFreightValuePerTon || 0;
      const freteBruto = Number((peso * tarifaEmpresa).toFixed(2));
      const valorPagoPorFora = Number(s.offSystemDriverPayment ?? (s.documents as any)?.off_system_driver_payment ?? 0) || 0;
      const isZeroAtuaDriver = Boolean(
        s.driverFreightValue === 0 &&
        (s.isComplementar || (s.documents as any)?.is_complementar || valorPagoPorFora > 0 || s.driverFreightRateSnapshot === 0)
      );
      const tarifaMotorista = isZeroAtuaDriver ? 0 : (s.driverFreightRateSnapshot || cargo?.driverFreightValuePerTon || (peso > 0 ? Number((s.driverFreightValue / peso).toFixed(2)) : 0));
      const freteMotorista = isZeroAtuaDriver ? 0 : (s.driverFreightValue || Number((peso * tarifaMotorista).toFixed(2)));
      const isExplicitPjRow = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
      const isPfRow = !isExplicitPjRow && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
      const isTollClientPaid = isDriverFreightPlusToll(cargo, isPfRow ? 'PF' : 'PJ', s);
      const pedagioMotorista = isTollClientPaid ? 0 : (s.tollValue || 0);

      // Valor do Frete Motorista em Conta Bancária: abate pedágio apenas quando incluso no frete (não abate quando pago pelo cliente)
      const freteMotoristaConta = Math.max(0, freteMotorista - pedagioMotorista);

      const pesoChegada = normalizeWeightTonnage(s.unloadedTonnage || 0);
      const quebra = (peso > pesoChegada && pesoChegada > 0) ? Number((peso - pesoChegada).toFixed(3)) : 0;
      const { advancePix, balancePix } = getShipmentPixAdvanceAndBalance(s, cargo);
      const calculatedSaldo = balancePix;

      const effectiveYmd = getShipmentEffectiveDate(s);
      const dateStr = effectiveYmd ? formatDatePtBr(effectiveYmd) : (s.scheduledDate ? formatDatePtBr(s.scheduledDate) : formatDatePtBr(s.createdAt));
      const opExp = calculateShipmentExpenses(s, cargo, undefined, stays);
      const tcBranch = resolveTranscunhaBranch(s, cargo, fullUserMap, branches);
      const userOpBranch = resolveUserOperationBranch(s, cargo, fullUserMap, branches);
      const realCte = getShipmentCte(s);
      const cteNum = (realCte && realCte !== '-') ? realCte : (s.cteNumber || (s.documents as any)?.cte_number || s.id);
      
      // Data e hora de emissão separada do CT-e
      const rawEmission = getShipmentCteEmissionDate(s);
      const emissionDateStr = rawEmission || `${dateStr} 08:00`;

      // Origem e Destino do Embarque (cidade de origem e cidade de destino)
      let cidadeOrigem = cargo?.origin || '';
      let cidadeDestino = cargo?.destination || '';

      const routeStr = s.route && s.route.trim() !== '.' ? s.route.trim() : '';

      if ((!cidadeOrigem || cidadeOrigem === '-') && routeStr) {
        if (routeStr.includes('→')) {
          cidadeOrigem = routeStr.split('→')[0].trim();
        } else if (routeStr.includes('->')) {
          cidadeOrigem = routeStr.split('->')[0].trim();
        } else if (routeStr.includes('x')) {
          cidadeOrigem = routeStr.split('x')[0].trim();
        }
      }

      if ((!cidadeDestino || cidadeDestino === '-') && routeStr) {
        if (routeStr.includes('→')) {
          const raw = routeStr.split('→').slice(-1)[0].trim();
          cidadeDestino = raw.includes('/') ? raw.split('/')[0].trim() : raw;
        } else if (routeStr.includes('->')) {
          const raw = routeStr.split('->').slice(-1)[0].trim();
          cidadeDestino = raw.includes('/') ? raw.split('/')[0].trim() : raw;
        } else if (routeStr.includes('x')) {
          const raw = routeStr.split('x').slice(-1)[0].trim();
          cidadeDestino = raw.includes('/') ? raw.split('/')[0].trim() : raw;
        }
      }

      if (!cidadeOrigem) cidadeOrigem = '-';
      if (!cidadeDestino) cidadeDestino = '-';

      const distKm = calculateRoadDistanceKm(cidadeOrigem, cidadeDestino, routeStr);
      const kmFormatado = distKm > 0 ? `${distKm} km` : (cidadeOrigem !== '-' && cidadeDestino !== '-' ? `${cidadeOrigem} → ${cidadeDestino}` : '-');

      // Sincronização em tempo real com Contas a Receber (Fatura, Boleto, Vencimento e Baixa — suporta 1:1 e 1:N Atua com validação estrita de cliente e filial)
      const recRecord = findReceivableRecordIndexed(receivablesLookupIndex, s.id, realCte, {
        clientName,
        clientCnpj: clientObj?.cnpj,
        expectedAmount: freteBruto,
        filialName: tcBranch.unitName,
      });
      const resolvedRecDocs = resolveReceivableDocs(recRecord);
      const recStatusOverride = resolveReceivableStatusOverride(receivablesState.statusOverrides, recRecord, s.id);
      const recPaymentDateRaw = resolveReceivablePaymentDate(receivablesState.paymentDates, recRecord, s.id);

      const isJaFaturado = resolvedRecDocs.hasAnyBillingDoc;
      const normalizedDueYmd = normalizeDateToYmd(recRecord?.dueDate);
      const syncedDueDateStr = normalizedDueYmd ? formatDatePtBr(normalizedDueYmd) : (recRecord?.dueDate ? formatDatePtBr(recRecord.dueDate) : '-');
      const syncedStatusRecebimento = resolveReceivableControlStatus({
        invoice: recRecord,
        statusOverride: recStatusOverride,
        todayYmd,
      });
      const normalizedPayYmd = normalizeDateToYmd(recPaymentDateRaw);
      const syncedPaymentDateStr =
        syncedStatusRecebimento === 'RECEBIDO' && (normalizedPayYmd || recPaymentDateRaw)
          ? formatDatePtBr(normalizedPayYmd || recPaymentDateRaw)
          : '-';

      // Forma de Pagamento do Cliente: prioridade para modalidade sincronizada em Contas a Receber
      // (respeitando escolha manual salva no título, ex.: PIX / TRANSFERÊNCIA / DEPÓSITO / FATURA / BOLETO)
      let formaPagamentoCliente = '';
      if (isJaFaturado && recRecord?.isManualModality && recRecord.paymentMethod) {
        const manualUpper = String(recRecord.paymentMethod).toUpperCase().trim();
        formaPagamentoCliente =
          manualUpper === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : manualUpper;
      } else if (isJaFaturado) {
        formaPagamentoCliente =
          resolvedRecDocs.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : resolvedRecDocs.modality;
      }

      if (!formaPagamentoCliente) {
        formaPagamentoCliente = clientPaymentMethodOverrides[s.id] || '';
      }
      
      if (!formaPagamentoCliente && cargo?.clientId && clientPaymentMethodOverrides[cargo.clientId]) {
        formaPagamentoCliente = clientPaymentMethodOverrides[cargo.clientId];
      }

      if (!formaPagamentoCliente) {
        const clientMethodRaw = clientObj?.paymentMethod ? String(clientObj.paymentMethod).toUpperCase() : '';
        const docMethodRaw = (s.documents as any)?.client_payment_method ? String((s.documents as any).client_payment_method).toUpperCase() : '';
        const searchMethod = docMethodRaw || clientMethodRaw;

        if (searchMethod.includes('BOLETO') && searchMethod.includes('FATURA')) {
          formaPagamentoCliente = 'BOLETO / FATURA';
        } else if (searchMethod.includes('FATURA')) {
          formaPagamentoCliente = 'FATURA';
        } else if (searchMethod.includes('PIX')) {
          formaPagamentoCliente = 'PIX';
        } else if (searchMethod.includes('TRANSF') || searchMethod.includes('TED') || searchMethod.includes('DOC') || searchMethod.includes('CONTA') || searchMethod.includes('BANCA')) {
          formaPagamentoCliente = 'TRANSFERÊNCIA BANCÁRIA';
        } else {
          formaPagamentoCliente = 'BOLETO';
        }
      }

      return {
        id: s.id,
        orderIndex: index + 1,
        idEmbarqueSistema: s.id,
        cteHoras: cteNum,
        dataHoraEmissao: emissionDateStr,
        jaFaturado: isJaFaturado ? 'SIM' : 'NÃO',
        numeroFatura:
          recRecord?.invoiceNumber &&
          (resolvedRecDocs.faturaPdfUrl || (recRecord.atuaReportType && recRecord.atuaReportType !== 'manual'))
            ? String(recRecord.invoiceNumber).trim()
            : '-',
        dataVencimento: syncedDueDateStr,
        formaPagamento: formaPagamentoCliente,
        dataPagamento: syncedPaymentDateStr,
        statusRecebimento: syncedStatusRecebimento,

        dataEmbarque: dateStr,
        placa: s.horsePlate || '-',
        obsCavaloAntt: (() => {
          if (s.etcTaxRegime) return String(s.etcTaxRegime).toUpperCase();
          if ((s.documents as any)?.etc_tax_regime) return String((s.documents as any).etc_tax_regime).toUpperCase();
          if (s.driverFreightType === 'PF' || s.anttModality === 'TAC') return 'PF';
          if (s.driverFreightType === 'PJ' || s.anttModality === 'ETC') return 'PJ';
          return 'PJ';
        })(),
        codigoAtua: s.codigoAtua || (s.documents as any)?.codigo_atua || (s.documents as any)?.codg_atua || (s.documents as any)?.codigoAtua || '-',
        motorista: s.driverName || 'NÃO ATRIBUÍDO',
        cpfMotorista: s.driverCpf || '-',

        proprietario: resolveOwnerName(s),
        anttContratoPix: resolveOwnerName(s),
        telefone: s.driverContact || '-',
        solicitante: solicitanteName,
        carregarEmpresa: getShipmentCteRemetente(s, cargo),
        numeroPedido: (() => {
          const raw = (cargo?.orderNumber && cargo.orderNumber.trim() !== '')
            ? cargo.orderNumber.trim()
            : ((cargo as any)?.numeroPedido && String((cargo as any).numeroPedido).trim() !== '')
              ? String((cargo as any).numeroPedido).trim()
              : ((s as any)?.orderNumber && String((s as any).orderNumber).trim() !== '')
                ? String((s as any).orderNumber).trim()
                : ((s as any)?.numeroPedido && String((s as any).numeroPedido).trim() !== '')
                  ? String((s as any).numeroPedido).trim()
                  : '';
          if (!raw || raw === '-' || raw.toLowerCase() === 'não informado' || raw.toLowerCase() === 'n/a') return '';
          return raw;
        })(),
        saldoOriginalPedido: (() => {
          if (!cargo) return '-';
          const totalLancado = Number(cargo.totalVolume ?? (cargo as any).scheduledVolume ?? 0);
          if (totalLancado <= 0) return '-';
          return totalLancado % 1 === 0 ? String(totalLancado) : Number(totalLancado.toFixed(2)).toString();
        })(),
        produto: (() => {
          const p = cargo?.productId ? productMap.get(cargo.productId) : undefined;
          if (p?.name) return p.name.toUpperCase();
          if ((cargo as any)?.productName) return String((cargo as any).productName).toUpperCase();
          if (cargo?.productId && !cargo.productId.startsWith('prod_') && !cargo.productId.includes('-')) return cargo.productId.toUpperCase();
          return 'SOJA EM GRÃOS';
        })(),
        tipoCarga: (() => {
          const rawCandidates = [
            cargo?.packaging,
            (cargo as any)?.tipoEmbalagem,
            (cargo as any)?.embalagem,
            (s as any)?.packaging,
            (s as any)?.tipoEmbalagem,
            (s as any)?.tipoCarga,
            (s.documents as any)?.packaging,
            (s.documents as any)?.tipo_embalagem,
            cargo?.productId ? (productMap.get(cargo.productId) as any)?.packaging : undefined,
            cargo?.productId ? productMap.get(cargo.productId)?.name : undefined,
          ];
          for (const raw of rawCandidates) {
            if (!raw) continue;
            const norm = String(raw).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
            if (!norm) continue;
            if (norm.includes('bigbag') || norm.includes('big bag') || norm.includes('bag') || norm.includes('fibc')) {
              return 'Bigbag';
            }
            if (norm.includes('saco') || norm.includes('sacaria') || norm.includes('saca')) {
              return 'Sacos';
            }
            if (norm.includes('pallet') || norm.includes('palete') || norm.includes('palet') || norm.includes('paletizado')) {
              return 'Pallet';
            }
            if (norm.includes('granel') || norm.includes('cacamba') || norm.includes('graneleiro') || norm.includes('basculante')) {
              return 'Granel';
            }
          }
          return 'Granel';
        })(),

        transportadora: userOpBranch.label,
        transportadoraCnpj: tcBranch.displayValue,
        cadastro: 'LIBERADO',
        matrizFilial: tcBranch.isMatriz ? 'MATRIZ' : 'FILIAL',
        liberacao: (() => {
          if (s.riskReleaseCode && s.riskReleaseCode.trim() && s.riskReleaseCode !== '-') {
            return s.riskReleaseCode.trim();
          }
          const directCode = (s as any).risk_release_code || (s as any).codigoLiberacao || (s as any).codigo_liberacao;
          if (directCode && String(directCode).trim() && String(directCode).trim() !== '-') {
            return String(directCode).trim();
          }
          const docCode = (s.documents as any)?.riskReleaseCode || 
                          (s.documents as any)?.risk_release_code || 
                          (s.documents as any)?.codigo_liberacao || 
                          (s.documents as any)?.cod_liberacao ||
                          (s.documents as any)?.codigoLiberacao ||
                          (s.documents as any)?.liberacao;
          if (docCode && String(docCode).trim() && String(docCode).trim() !== '-') {
            return String(docCode).trim();
          }
          if (s.history && s.history.length > 0) {
            for (const h of [...s.history].reverse()) {
              const desc = h.description || '';
              const match = desc.match(/Liberação de Seguradora:\s*(?:Cód|Código)?\s*([^\(\n\r]+?)(?:\s*\(|$)/i) ||
                            desc.match(/Cód(?:igo)?\s+(?:de\s+)?Libera[çc][ãa]o[:\s]*([^\(\n\r]+?)(?:\s*\(|$)/i);
              if (match && match[1] && match[1].trim() && match[1].trim() !== '-') {
                return match[1].trim();
              }
            }
          }
          return '-';
        })(),
        gr: s.riskQueryType ? String(s.riskQueryType).toUpperCase() : 'BUONNY OK',
        ordemCarregamento: getShipmentOcNumber(s),

        clienteTomadorPagador: clientName || 'CLIENTE GERAL',
        freteEmpresaUnitario: tarifaEmpresa,
        origem: cidadeOrigem,
        kmDistancia: kmFormatado,
        destino: cidadeDestino,
        eixo: getVehicleAxlesCount(s.vehicleSetType),
        modeloVeiculo: s.vehicleSetType || '',
        pedagio: pedagioMotorista,
        peso,

        // --- Impostos & Deduções: sincronizados com a lógica do CteCostAutomationPanel e DocumentExtractedDataModal ---
        freteBrutoEmpresa: (() => {
          // Prioriza companyFreight salvo no realProfitData (mesma fonte do painel)
          if (s.realProfitData?.companyFreight !== undefined && s.realProfitData.companyFreight > 0) {
            return s.realProfitData.companyFreight;
          }
          if (opExp.companyFreight > 0) {
            return opExp.companyFreight;
          }
          // Fallback: cálculo local peso × tarifa
          return freteBruto;
        })(),

        // 1. ICMS: ICMS Destacado no CT-e / Isento / Cálculo de ICMS
        icms: (() => {
          const isCargoWithoutIcms = Boolean(
            cargo &&
            !cargo.hasIcms &&
            !(cargo.icmsPercentage && Number(cargo.icmsPercentage) > 0) &&
            !(cargo.freightLegs && cargo.freightLegs[0]?.hasIcms === true) &&
            !(cargo.freightLegs && Number(cargo.freightLegs[0]?.icmsPercentage) > 0) &&
            (cargo as any).freightCalculationType !== 'per_ton_plus_icms' &&
            !(cargo.freightLegs && (cargo.freightLegs[0] as any)?.freightCalculationType === 'per_ton_plus_icms') &&
            !(s as any)?.hasIcms
          );

          if (
            isCargoWithoutIcms ||
            (s as any)?.isIcmsExempt ||
            (s.documents as any)?.is_icms_exempt ||
            (s.documents as any)?.isIcmsExempt ||
            s.realProfitData?.isIcmsExempt ||
            s.icmsValue === 0 ||
            (s.documents as any)?.icms_value === 0 ||
            (s.documents as any)?.icms_value === '0' ||
            (s.documents as any)?.valor_icms === 0 ||
            s.realProfitData?.icmsDifference === 0
          ) {
            return 0;
          }
          // 1. Diferença de ICMS explicitamente registrada no realProfitData
          if (s.realProfitData?.icmsDifference !== undefined && s.realProfitData.icmsDifference > 0) {
            return s.realProfitData.icmsDifference;
          }
          // 2. ICMS Destacado nos documentos fiscais (CT-e / XML)
          const icmsDoc = Number((s.documents as any)?.icms_value) || 
                          Number((s.documents as any)?.vICMS) || 
                          Number((s.documents as any)?.valor_icms) || 
                          Number((s.documents as any)?.icms_destacado) || 
                          Number((s as any).icmsValue) || 
                          0;
          if (icmsDoc > 0) return icmsDoc;
          // 3. Informação do campo "ICMS Destacado" apurada pelo motor operacional
          return opExp.icms || 0;
        })(),

        // 1b. GUIA ICMS: Guia Antecipada (origem em UF sem filial ativa) vs Apuração Filial — sincronizado com 1º e 2º Resultado
        guiaIcms: (() => {
          const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
          const branchLabel = tcBranch.uf === 'MG' ? 'MATRIZ MG' : `FILIAL ${tcBranch.uf}`;
          if (guiaInfo.isGuiaAntecipada) {
            return `GUIA ANTECIPADA (${guiaInfo.originUf ? `${guiaInfo.originUf} • ` : ''}${branchLabel})`;
          }
          return `APURAÇÃO FILIAL (${tcBranch.uf})`;
        })(),

        // 2. DÉBITO PIS/CONFINS = Imposto Federal (Composição das Deduções — mesma fonte única do painel CT-e e Resultados 1/2)
        // opExp.impostoFederal já respeita edição manual (isFederalTaxManual), zera em Exportação e apura PJ/Simples/PF em Mercado Interno.
        debitoPisCofins: Number(opExp.impostoFederal ?? 0),

        // 3. CREDITO PIS/CONFINS = Crédito Gerado (Card CRÉDITO GERADO / Exportação / Ajuste Manual)
        creditoPisCofins: (() => {
          // 1. Respeita edição manual (isGeneratedCreditManual) — card "CRÉDITO GERADO (Manual)"
          if (s.isGeneratedCreditManual === true || s.realProfitData?.isGeneratedCreditManual === true || (s.documents as any)?.is_generated_credit_manual === true) {
            const manualVal = s.realProfitData?.generatedCredit !== undefined
              ? s.realProfitData.generatedCredit
              : ((s as any).generatedCredit !== undefined
                  ? Number((s as any).generatedCredit)
                  : (Number((s.documents as any)?.generated_credit) || Number((s.documents as any)?.credito_gerado) || 0));
            return manualVal;
          }
          // 2. Valor gravado no realProfitData ou nos dados do embarque
          if (s.realProfitData?.generatedCredit !== undefined && s.realProfitData.generatedCredit > 0) {
            return s.realProfitData.generatedCredit;
          }
          if ((s as any).generatedCredit !== undefined && Number((s as any).generatedCredit) > 0) {
            return Number((s as any).generatedCredit);
          }
          if ((s.documents as any)?.credito_gerado !== undefined && Number((s.documents as any).credito_gerado) > 0) {
            return Number((s.documents as any).credito_gerado);
          }
          if ((s.documents as any)?.generated_credit !== undefined && Number((s.documents as any).generated_credit) > 0) {
            return Number((s.documents as any).generated_credit);
          }
          // 3. Informação puxada do card "Crédito Gerado" via cálculo operacional de exportação (opExp.generatedCredit)
          return opExp.generatedCredit || 0;
        })(),

        // 4. PATRONAL = INSS Patronal / CPRB (4% s/ Frete Mot. - Pedágio se PF)
        patronal4: (() => {
          // 1. Se gravado explicitamente no realProfitData ou embarque
          if (s.realProfitData?.inssPatronal !== undefined && s.realProfitData.inssPatronal > 0) {
            return s.realProfitData.inssPatronal;
          }
          if ((s as any).inssPatronal !== undefined && Number((s as any).inssPatronal) > 0) {
            return Number((s as any).inssPatronal);
          }
          // 2. Informação calculada no campo "INSS Patronal / CPRB" via motor de despesas (opExp.inssPatronal)
          if (opExp.inssPatronal !== undefined && opExp.inssPatronal > 0) {
            return opExp.inssPatronal;
          }
          // 3. Fallback: 4% sobre (Frete Motorista - Pedágio) para PF / TAC; PJ = R$ 0
          const isShipmentPf = (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
          if (!isShipmentPf) return 0;
          const tollVal = isDriverFreightPlusToll(cargo, 'PF', s) ? 0 : (s.tollValue || 0);
          const baseInss = Math.max(0, freteMotorista - tollVal);
          return baseInss > 0 ? Number((baseInss * 0.04).toFixed(2)) : 0;
        })(),

        // 5. INSS / SEST SENAT = INSS + SEST/SENAT retidos em motoristas PF (TAC), alinhado ao card IN 22 (PF) do Resultado Financeiro
        inssSestSenat: (() => {
          const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
          const isShipmentPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
          if (!isShipmentPf || freteMotorista <= 0) return 0;

          const rawToll = Number(
            s.tollValue ??
            (s.realProfitData as any)?.tollValue ??
            (s.documents as any)?.toll_value ??
            (s.documents as any)?.pedagio ??
            0
          );
          const safeToll = (!isNaN(rawToll) && rawToll > 0 && rawToll <= 25000) ? rawToll : 0;
          const effectiveToll = isDriverFreightPlusToll(cargo, 'PF', s) ? 0 : safeToll;
          const tacTaxes = calculateTacTaxDeductions(freteMotorista, effectiveToll);
          return Number(((tacTaxes.inss || 0) + (tacTaxes.sestSenat || 0)).toFixed(2));
        })(),
        valorTaxaCiot: (() => {
          const isShipmentPf = (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
          // Valor salvo manualmente tem prioridade
          const isCiotManual = Boolean((s.realProfitData as any)?.isCiotManual);
          const savedCiotFee = (s as any).ciotFeeValue || 
            (s.documents as any)?.taxa_ciot || 
            (s.documents as any)?.ciotFeeValue || 
            (s.realProfitData as any)?.ciotFeeValue ||
            (isCiotManual ? (s.realProfitData as any)?.ciot : undefined);
          if (savedCiotFee !== undefined && savedCiotFee !== null && Number(savedCiotFee) > 0) {
            return Number(savedCiotFee);
          }
          // Cálculo 0,20% × base CIOT — mesma lógica do panel
          const tollVal = isDriverFreightPlusToll(cargo, isShipmentPf ? 'PF' : 'PJ', s) ? 0 : (s.tollValue || 0);
          const tacDeds = isShipmentPf ? calculateTacTaxDeductions(freteMotorista, tollVal) : null;
          const inssPf = tacDeds?.inss || 0;
          const sestSenatPf = tacDeds?.sestSenat || 0;
          const baseCiotFreight = isShipmentPf
            ? Math.max(0, freteMotorista - tollVal - inssPf - sestSenatPf)
            : Math.max(0, freteMotorista - tollVal);
          return baseCiotFreight > 0 ? Number((baseCiotFreight * 0.0020).toFixed(2)) : 0;
        })(),
        custoFinanceiro: (() => {
          const monthlyRate = s.financialCostMonthlyRate !== undefined ? s.financialCostMonthlyRate : (cargo?.financialCostMonthlyRate || 0);
          const daysTerm = s.financialCostDaysTerm !== undefined ? s.financialCostDaysTerm : (cargo?.financialCostDaysTerm || 0);
          const effectiveRate = s.financialCostRate !== undefined 
            ? s.financialCostRate 
            : (cargo?.financialCostEffectiveRate !== undefined ? cargo.financialCostEffectiveRate : ((monthlyRate * daysTerm) / 30));
          if (effectiveRate > 0) {
            const fb = (s.realProfitData?.companyFreight || opExp.companyFreight || freteBruto || 0);
            if (fb > 0) {
              return Number(((fb * effectiveRate) / 100).toFixed(2));
            }
          }
          if (s.financialCostValue !== undefined && s.financialCostValue > 0) {
            return s.financialCostValue;
          }
          if (opExp.financialCostValue !== undefined && opExp.financialCostValue > 0) {
            return opExp.financialCostValue;
          }
          return 0;
        })(),

        tarifaTonMotorista: tarifaMotorista,
        valorFreteMotorista: freteMotoristaConta,
        valorPagoPorFora,
        nfCliente: s.nfeNumber || (s.documents as any)?.nfe_number || (s.documents as any)?.numero_nfe || (s.documents as any)?.nfe || '-',
        valorNf: (s.nfeValue !== undefined && s.nfeValue > 0)
          ? s.nfeValue
          : ((s.realProfitData?.invoiceValue !== undefined && s.realProfitData.invoiceValue > 0)
              ? s.realProfitData.invoiceValue
              : ((s.documents as any)?.nfe_value !== undefined && (s.documents as any)?.nfe_value > 0
                  ? Number((s.documents as any).nfe_value)
                  : ((s.documents as any)?.valor_mercadoria !== undefined && (s.documents as any)?.valor_mercadoria > 0
                      ? Number((s.documents as any).valor_mercadoria)
                      : 0))),
        cte: (realCte && realCte !== '-') ? realCte : (s.cteNumber || s.id),
        controle: s.orderId || s.id,
        status: String(s.status).toUpperCase(),

        percentualAdiantamento: s.advancePercentage || 70,
        valorAdiantamento: advancePix,
        horaDataLiberacaoAdiantamento: getAdvanceLiberationDateTime(s),
        ticketDescarga: (getShipmentDischargeTicketUrl(s) || pesoChegada > 0) ? 'SIM' : 'NÃO',
        pesoChegada,
        saldo: calculatedSaldo,

        horaDataLiberacaoSaldo: getBalanceLiberationDateTime(s),
        tipoPagamentoSaldo: s.paymentMethod ? String(s.paymentMethod).toUpperCase() : 'PIX - E-FRETE',
        statusSaldo: s.status === ShipmentStatus.Finalizado ? 'PAGO' : 'PENDENTE',
        ciot: getShipmentCiotNumber(s),
        totalQuebra: quebra,
        valorQuebraCiot: s.discountValue || 0,

        // Metadata para atalhos diretos aos documentos
        shipmentId: s.id,
        cteCount: getShipmentCteCount(s),
        cteFileUrl: getShipmentCteFileUrl(s),
        ticketDescargaUrl: getShipmentDischargeTicketUrl(s),
        ordemCarregamentoUrl: getShipmentTmsOrderUrl(s),
        advanceProofUrl: getShipmentAdvanceProofUrl(s),
        balanceProofUrl: getShipmentBalanceProofUrl(s),
        boletoFileUrl: resolvedRecDocs.boletoPdfUrl || null,
        boletoFileName: resolvedRecDocs.boletoFileName || null,
        faturaFileUrl: resolvedRecDocs.faturaPdfUrl || null,
        faturaFileName: resolvedRecDocs.faturaFileName || null,
        invoiceNumber: recRecord?.invoiceNumber || null,
        invoiceCtesCount: recRecord ? getReceivableRecordCtes(recRecord).length : 0,
        invoiceBankNumber: recRecord?.bankNumber || null,
        receivableModality: isJaFaturado ? resolvedRecDocs.modality : null,
      };
    });
  }, [shipmentsFiltered, cargoMap, clientMap, clientObjMap, userMap, fullUserMap, users, clientPaymentMethodOverrides, receivablesState, receivablesLookupIndex, productMap, resolveTomadorClientName, resolveOwnerName, branches, stays]);

  // Limites temporais calculados para filtro de período padronizado
  const dateRangeBounds = useMemo(() => {
    const { startDate, endDate } = getStandardPeriodRange(periodFilter, customStartDate, customEndDate);
    let start: number | null = null;
    let end: number | null = null;
    if (startDate) {
      const [y, m, d] = startDate.split('-').map(Number);
      start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    }
    if (endDate) {
      const [y, m, d] = endDate.split('-').map(Number);
      end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
    }
    return { start, end };
  }, [periodFilter, customStartDate, customEndDate]);

  // Avaliação temporal para contemplar emissão do CT-e e data de embarque
  const isRowInPeriod = useCallback((
    row: TranscunhaSpreadsheetRow, 
    bounds: { start: number | null; end: number | null }, 
    basis: 'smart' | 'emission' | 'boarding'
  ): boolean => {
    if (bounds.start === null && bounds.end === null) return true;

    const embarqueTime = row.dataEmbarque ? parseShipmentDate(row.dataEmbarque) : 0;
    const emissionTime = (row as any).dataHoraEmissao ? parseShipmentDate((row as any).dataHoraEmissao) : 0;

    const checkTime = (t: number) => {
      if (!t || t <= 0) return false;
      if (bounds.start !== null && t < bounds.start) return false;
      if (bounds.end !== null && t > bounds.end) return false;
      return true;
    };

    if (basis === 'boarding') {
      return embarqueTime > 0 ? checkTime(embarqueTime) : checkTime(emissionTime);
    }

    // Tanto no modo 'smart' quanto no modo 'emission':
    // O faturamento e o fechamento de embarques com CT-e emitido devem SEMPRE ser contabilizados
    // para o dia/período em que o CT-e foi emitido.
    // Apenas se ainda não houver CT-e emitido é que utiliza a data de embarque/agendamento.
    const hasCte = row.cteHoras && row.cteHoras !== '-' && row.cteHoras !== row.id;
    if (hasCte && emissionTime > 0) {
      return checkTime(emissionTime);
    }
    if (emissionTime > 0) {
      return checkTime(emissionTime);
    }

    return checkTime(embarqueTime);
  }, []);

  const formatCurrency = (val: number) => {
    return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };

  // Normalização de texto para busca
  const normalize = (val: any): string => {
    if (val === null || val === undefined) return '';
    return String(val).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  };

  // Opções únicas de cada coluna calculadas a partir das linhas disponíveis (mappedRows)
  const columnUniqueOptions = useMemo<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    for (const col of SPREADSHEET_COLUMNS) {
      const set = new Set<string>();
      for (const row of mappedRows) {
        const val = (row as any)[col.key];
        if (val === null || val === undefined || val === '' || String(val).trim() === '-' || (typeof val === 'number' && val === 0)) {
          set.add('(Vazios)');
          continue;
        }

        if (col.type === 'currency' && typeof val === 'number') {
          if (val > 0) set.add(formatCurrency(val));
        } else if (col.type === 'percent' && typeof val === 'number') {
          if (val > 0) set.add(`${val}%`);
        } else if (col.type === 'number' && typeof val === 'number') {
          if (val > 0) set.add(val.toFixed(2));
        } else {
          const s = String(val).trim();
          if (s && s !== '-') set.add(s);
        }
      }
      map[col.key] = Array.from(set).sort((a, b) => {
        if (a === '(Vazios)') return 1;
        if (b === '(Vazios)') return -1;
        return a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
      });
    }
    return map;
  }, [mappedRows]);

  // Filtragem
  const filteredRows = useMemo(() => {
    const term = normalize(searchTerm);

    let result = mappedRows.filter(row => {
      // 1. Busca Global
      if (term) {
        const matchesSearch = 
          normalize(row.cteHoras).includes(term) ||
          normalize((row as any).dataHoraEmissao).includes(term) ||
          normalize(row.numeroFatura).includes(term) ||
          normalize(row.cte).includes(term) ||
          normalize(row.ciot).includes(term) ||
          normalize(row.placa).includes(term) ||
          normalize(row.motorista).includes(term) ||
          normalize(row.cpfMotorista).includes(term) ||
          normalize(row.clienteTomadorPagador).includes(term) ||
          normalize(row.origem).includes(term) ||
          normalize(row.destino).includes(term) ||
          normalize(row.produto).includes(term) ||
          normalize(row.transportadora).includes(term) ||
          normalize(row.transportadoraCnpj).includes(term) ||
          normalize(row.status).includes(term);

        if (!matchesSearch) return false;
      }

      const hasSpecificCteFilter = Boolean(columnFilters['cteHoras'] && columnFilters['cteHoras'].length > 0);
      const hasSpecificIdFilter = Boolean(columnFilters['idEmbarqueSistema'] && columnFilters['idEmbarqueSistema'].length > 0);
      const hasSpecificFaturaFilter = Boolean(columnFilters['numeroFatura'] && columnFilters['numeroFatura'].length > 0);
      const hasSpecificOverdueFilter = Boolean(
        columnFilters['statusRecebimento'] &&
        columnFilters['statusRecebimento'].length > 0 &&
        columnFilters['statusRecebimento'].every(v => normalize(v) === 'vencido')
      );

      // 2. Filtro de Período Temporal Inteligente
      // Se o usuário selecionou explicitamente CT-es, IDs ou Faturas específicas nas colunas,
      // não deve ser descartado pelo filtro temporal da toolbar (permite conferir soma total de faturas agrupadas entre meses).
      // Se filtrou especificamente por VENCIDO, inclui também embarques vencidos ainda em aberto de períodos/anos anteriores (<= fim do período).
      if (!hasSpecificCteFilter && !hasSpecificIdFilter && !hasSpecificFaturaFilter) {
        if (hasSpecificOverdueFilter) {
          if (dateRangeBounds.end !== null) {
            if (!isRowInPeriod(row, { start: null, end: dateRangeBounds.end }, dateFilterBasis)) return false;
          }
        } else if (dateRangeBounds.start !== null || dateRangeBounds.end !== null) {
          if (!isRowInPeriod(row, dateRangeBounds, dateFilterBasis)) return false;
        }
      }

      // 3. Filtros Toolbar
      if (statusFilter !== 'all' && !normalize(row.status).includes(normalize(statusFilter))) return false;
      if (saldoFilter !== 'all' && normalize(row.statusSaldo) !== normalize(saldoFilter)) return false;

      // 4. Filtros Individuais de Coluna (Múltipla Seleção)
      for (const [colKey, selectedList] of Object.entries(columnFilters)) {
        if (!selectedList) continue;
        if (selectedList.length === 0) return false;

        const rawCell = (row as any)[colKey];
        const isEmptyCell = rawCell === null || rawCell === undefined || rawCell === '' || String(rawCell).trim() === '-' || (typeof rawCell === 'number' && rawCell === 0);

        // Tratamento dedicado para CT-e (suporta múltiplos números, zeros à esquerda e correspondência EXATA)
        if (colKey === 'cteHoras') {
          const cteCandidates = [
            String(rawCell || '').trim(),
            String((row as any).cteNumber || '').trim(),
            String((row as any).cte || '').trim()
          ].filter(c => c && c !== '-');

          const matchesCte = selectedList.some(filterItem => {
            if (!filterItem) return false;
            if (filterItem === '(Vazios)') return isEmptyCell;
            if (isEmptyCell) return false;

            const normFilter = normalize(filterItem);
            const digitsFilter = filterItem.replace(/\D/g, '');

            return cteCandidates.some(candidate => {
              const normCandidate = normalize(candidate);
              if (normCandidate === normFilter) return true;

              // Múltiplos CT-es na mesma viagem separados por vírgula, ponto-e-vírgula ou barra (ex: "1, 2019")
              const parts = candidate.split(/[,;\/]+/).map(p => normalize(p)).filter(Boolean);
              if (parts.includes(normFilter)) return true;

              // Comparação numérica estrita (ex: "0001" bate com "1", mas "2019" ou "13" NÃO bate com "1")
              const candidateDigits = candidate.replace(/\D/g, '');
              if (digitsFilter && candidateDigits) {
                if (parseInt(digitsFilter, 10) === parseInt(candidateDigits, 10)) return true;
                if (parts.some(p => {
                  const pDigits = p.replace(/\D/g, '');
                  return pDigits && parseInt(digitsFilter, 10) === parseInt(pDigits, 10);
                })) return true;
              }

              return false;
            });
          });

          if (!matchesCte) return false;
          continue;
        }

        // Tratamento dedicado para Nº DA FATURA (correspondência exata, suportando "FAT-2157" ou "2157")
        if (colKey === 'numeroFatura') {
          const cellStr = String(rawCell || '').trim();
          const normCell = normalize(cellStr);
          const cleanCellNum = normCell.replace(/^fat[\s\-]*/i, '').replace(/^0+(?=\d)/, '');

          const matchesFatura = selectedList.some(filterItem => {
            if (!filterItem) return false;
            if (filterItem === '(Vazios)') return isEmptyCell;
            if (isEmptyCell) return false;

            const normFilter = normalize(filterItem);
            if (normCell === normFilter) return true;
            const cleanFilterNum = normFilter.replace(/^fat[\s\-]*/i, '').replace(/^0+(?=\d)/, '');
            return Boolean(cleanFilterNum && cleanCellNum && cleanCellNum === cleanFilterNum);
          });

          if (!matchesFatura) return false;
          continue;
        }

        // Tratamento dedicado para ID do Embarque (correspondência estrita)
        if (colKey === 'idEmbarqueSistema') {
          const idCandidates = [
            String(rawCell || '').trim(),
            String((row as any).id || '').trim()
          ].filter(Boolean);

          const matchesId = selectedList.some(filterItem => {
            if (!filterItem) return false;
            if (filterItem === '(Vazios)') return isEmptyCell;
            if (isEmptyCell) return false;

            const normFilter = normalize(filterItem);
            const digitsFilter = filterItem.replace(/\D/g, '');

            return idCandidates.some(candidate => {
              const normCandidate = normalize(candidate);
              if (normCandidate === normFilter) return true;
              const candidateDigits = candidate.replace(/\D/g, '');
              if (digitsFilter && candidateDigits && parseInt(digitsFilter, 10) === parseInt(candidateDigits, 10)) return true;
              return false;
            });
          });

          if (!matchesId) return false;
          continue;
        }

        // Tratamento dedicado para TRANSPORTADORA (FILTRO POR CNPJ) — estritamente pelo CNPJ emissor do CT-e
        if (colKey === 'transportadoraCnpj') {
          const cellStr = String(rawCell || '').trim();
          const cellDigits = cellStr.replace(/\D/g, '');

          const matchesCnpj = selectedList.some(filterItem => {
            if (!filterItem) return false;
            if (filterItem === '(Vazios)') return isEmptyCell;
            if (isEmptyCell) return false;

            const normFilter = normalize(filterItem);
            const normCell = normalize(cellStr);
            if (normCell === normFilter) return true;

            const filterDigits = filterItem.replace(/\D/g, '');
            if (filterDigits && cellDigits && filterDigits.length >= 14 && cellDigits.length >= 14) {
              return cellDigits === filterDigits;
            }
            if (filterDigits && cellDigits && (cellDigits.includes(filterDigits) || filterDigits.includes(cellDigits))) {
              return true;
            }
            return false;
          });

          if (!matchesCnpj) return false;
          continue;
        }

        // Tratamento dedicado para TRANSPORTADORA (FILTRO POR USUÁRIO / OPERAÇÃO)
        if (colKey === 'transportadora') {
          const cellStr = String(rawCell || '').trim();
          const matchesUserBranch = selectedList.some(filterItem => {
            if (!filterItem) return false;
            if (filterItem === '(Vazios)') return isEmptyCell;
            if (isEmptyCell) return false;

            const normFilter = normalize(filterItem);
            const normCell = normalize(cellStr);
            if (normCell === normFilter || normCell.includes(normFilter) || normFilter.includes(normCell)) {
              return true;
            }
            return false;
          });

          if (!matchesUserBranch) return false;
          continue;
        }

        const matchesAny = selectedList.some(filterItem => {
          if (!filterItem) return false;
          if (filterItem === '(Vazios)') {
            return isEmptyCell;
          }
          if (isEmptyCell) return false;

          const normFilter = normalize(filterItem);
          const normCell = normalize(rawCell);

          if (typeof rawCell === 'number') {
            const numRaw = String(rawCell).toLowerCase();
            const numPtBr = rawCell.toLocaleString('pt-BR');
            const currencyFmt = normalize(formatCurrency(rawCell));
            const percentFmt = `${rawCell}%`;
            return normCell === normFilter ||
                   numRaw === normFilter || numPtBr === normFilter ||
                   currencyFmt === normFilter || percentFmt === normFilter;
          }

          if (colKey === 'saldoOriginalPedido') {
            const cleanFilter = normFilter.replace(/\./g, '').replace(/,/g, '.');
            const cleanCell = normCell.replace(/\./g, '').replace(/,/g, '.');
            return normCell === normFilter || cleanCell === cleanFilter;
          }

          return normCell === normFilter;
        });

        if (!matchesAny) return false;
      }

      return true;
    });

    // Ordenação
    if (sortConfig) {
      result.sort((a, b) => {
        let valA = (a as any)[sortConfig.key];
        let valB = (b as any)[sortConfig.key];

        // Comparação numérica para números de CT-e (suporta histórico com barra ex: "2211/2233")
        if (sortConfig.key === 'cteHoras' || sortConfig.key === 'cte') {
          const partA = String(valA || '').split('/').pop() || '';
          const partB = String(valB || '').split('/').pop() || '';
          const numA = parseInt(partA.replace(/\D/g, ''), 10) || 0;
          const numB = parseInt(partB.replace(/\D/g, ''), 10) || 0;

          // Se um possui CT-e e o outro não (0/vazio), mantém os válidos no topo
          if (numA && !numB) return -1;
          if (!numA && numB) return 1;

          if (numA !== numB) {
            return sortConfig.direction === 'asc' ? numA - numB : numB - numA;
          }
        }

        if (sortConfig.key === 'dataEmbarque' || sortConfig.key === 'dataHoraEmissao') {
          valA = parseShipmentDate(valA);
          valB = parseShipmentDate(valB);
        } else if (typeof valA === 'string') {
          valA = valA.toLowerCase();
          valB = (valB || '').toLowerCase();
        }

        if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
        if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }

    return result;
  }, [mappedRows, searchTerm, dateRangeBounds, dateFilterBasis, isRowInPeriod, statusFilter, saldoFilter, columnFilters, sortConfig]);

  // Fatia paginada para renderização instantânea (20 em 20 linhas), enquanto filtros, ordenação, totais e exportação usam 100% de filteredRows
  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleRowsCount),
    [filteredRows, visibleRowsCount]
  );
  const remainingRowsCount = Math.max(0, filteredRows.length - visibleRows.length);
  const hasMoreRows = remainingRowsCount > 0;
  const nextBatchSize = Math.min(ROWS_PAGE_SIZE, remainingRowsCount);

  const handleLoadMoreRows = useCallback(() => {
    setVisibleRowsCount(prev => Math.min(filteredRows.length, prev + ROWS_PAGE_SIZE));
  }, [filteredRows.length]);

  const handleShowAllRows = useCallback(() => {
    setVisibleRowsCount(filteredRows.length);
  }, [filteredRows.length]);

  const handleCollapseRows = useCallback(() => {
    setVisibleRowsCount(ROWS_PAGE_SIZE);
    setSelectedCell(prev => (prev && prev.rowIdx >= ROWS_PAGE_SIZE ? null : prev));
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
  }, []);

  // Contagem de embarques com CT-e e Totais/KPIs calculados em passagem única sobre 100% de filteredRows do período
  const filteredTotals = useMemo(() => {
    let withCteCount = 0;
    let ctesCount = 0;
    let freteEmpresa = 0;
    let freteMotorista = 0;
    let pagoPorFora = 0;
    let tonnage = 0;
    let pedagio = 0;
    let icms = 0;
    let debitoPisCofins = 0;
    let creditoPisCofins = 0;
    let patronal = 0;
    let inssSestSenat = 0;
    let valorTaxaCiot = 0;
    let custoFinanceiro = 0;
    let valorNf = 0;
    let adiantamentos = 0;
    let saldos = 0;

    for (const r of filteredRows) {
      const hasRowCte = Boolean(r.cte && r.cte !== '-' && r.cteHoras && r.cteHoras !== '-');
      if (hasRowCte) {
        withCteCount++;
        ctesCount += (r.cteCount && r.cteCount > 0 ? r.cteCount : 1);
      }
      freteEmpresa += r.freteBrutoEmpresa || 0;
      freteMotorista += r.valorFreteMotorista || 0;
      pagoPorFora += r.valorPagoPorFora || 0;
      tonnage += r.peso || 0;
      pedagio += r.pedagio || 0;
      icms += r.icms || 0;
      debitoPisCofins += r.debitoPisCofins || 0;
      creditoPisCofins += r.creditoPisCofins || 0;
      patronal += r.patronal4 || 0;
      inssSestSenat += r.inssSestSenat || 0;
      valorTaxaCiot += r.valorTaxaCiot || 0;
      custoFinanceiro += r.custoFinanceiro || 0;
      valorNf += r.valorNf || 0;
      adiantamentos += r.valorAdiantamento || 0;
      saldos += r.saldo || 0;
    }

    return {
      withCteCount,
      ctesCount,
      freteEmpresa,
      freteMotorista,
      pagoPorFora,
      tonnage,
      pedagio,
      icms,
      debitoPisCofins,
      creditoPisCofins,
      patronal,
      inssSestSenat,
      valorTaxaCiot,
      custoFinanceiro,
      valorNf,
      adiantamentos,
      saldos,
    };
  }, [filteredRows]);

  const filteredWithCteCount = filteredTotals.withCteCount;
  const filteredCtesCount = filteredTotals.ctesCount;
  const totalFreteEmpresa = filteredTotals.freteEmpresa;
  const totalFreteMotorista = filteredTotals.freteMotorista;
  const totalPagoPorFora = filteredTotals.pagoPorFora;
  const margemBruta = totalFreteEmpresa - (totalFreteMotorista + totalPagoPorFora);
  const margemPercent = totalFreteEmpresa > 0 ? (margemBruta / totalFreteEmpresa) * 100 : 0;
  const totalTonnage = filteredTotals.tonnage;
  const totalPedagio = filteredTotals.pedagio;
  const totalIcms = filteredTotals.icms;
  const totalDebitoPisCofins = filteredTotals.debitoPisCofins;
  const totalCreditoPisCofins = filteredTotals.creditoPisCofins;
  const totalPatronal = filteredTotals.patronal;
  const totalInssSestSenat = filteredTotals.inssSestSenat;
  const totalValorTaxaCiot = filteredTotals.valorTaxaCiot;
  const totalCustoFinanceiro = filteredTotals.custoFinanceiro;
  const totalValorNf = filteredTotals.valorNf;
  const totalAdiantamentos = filteredTotals.adiantamentos;
  const totalSaldos = filteredTotals.saldos;

  // Card Vencidos acumulado: inclui SEMPRE títulos vencidos de anos anteriores ainda em aberto (sincronizado com o cabeçalho do Financeiro)
  const effectiveOverdueSummary = useMemo<SharedOverdueSummary>(() => {
    if (sharedOverdueSummary) return sharedOverdueSummary;

    const range = getStandardPeriodRange(periodFilter, customStartDate, customEndDate);
    const todayYmd = getLocalTodayYmd();
    const invMap = receivablesState.invoicesMap || {};
    const statusMap = receivablesState.statusOverrides || {};
    const counted = new Set<string>();
    let amount = 0;
    let count = 0;
    let priorYearsAmount = 0;
    let priorYearsCount = 0;
    const priorYearsTitles: OverduePriorYearTitle[] = [];

    for (const [k, rec] of Object.entries(invMap)) {
      if (!rec || !isGroupedAtuaReceivable(rec)) continue;
      const grpId = rec.id || k;
      if (counted.has(grpId)) continue;
      counted.add(grpId);

      const override = resolveReceivableStatusOverride(statusMap, rec);
      const ctrlStatus = resolveReceivableControlStatus({
        invoice: rec,
        statusOverride: override,
        todayYmd,
      });
      if (ctrlStatus !== 'VENCIDO') continue;

      const dueYmd = normalizeDateToYmd(rec.dueDate) || normalizeDateToYmd(rec.issueDate) || '';
      const issueYmd = normalizeDateToYmd(rec.issueDate) || '';
      if (range.endDate && dueYmd && dueYmd > range.endDate) continue;

      const amt = Number(rec.balanceAmount && rec.balanceAmount > 0 ? rec.balanceAmount : rec.amount) || 0;
      if (amt <= 0) continue;

      amount += amt;
      count += 1;

      if (range.startDate && dueYmd && dueYmd < range.startDate && (!issueYmd || issueYmd < range.startDate)) {
        priorYearsAmount += amt;
        priorYearsCount += 1;
        priorYearsTitles.push({
          id: grpId,
          invoiceNumber: rec.invoiceNumber || grpId,
          clientName: rec.clientName || 'Cliente',
          dueDate: dueYmd,
          amount: Number(amt.toFixed(2)),
          ctes: getReceivableRecordCtes(rec),
        });
      }
    }

    return {
      amount: Number(amount.toFixed(2)),
      count,
      priorYearsAmount: Number(priorYearsAmount.toFixed(2)),
      priorYearsCount,
      priorYearsTitles: priorYearsTitles.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    };
  }, [sharedOverdueSummary, receivablesState, periodFilter, customStartDate, customEndDate]);

  const isOverdueFilterActive = Boolean(
    columnFilters['statusRecebimento'] &&
    columnFilters['statusRecebimento'].length === 1 &&
    normalize(columnFilters['statusRecebimento'][0]) === 'vencido'
  );

  const handleToggleOverdueFilter = useCallback(() => {
    setColumnFilters(prev => {
      const curr = prev['statusRecebimento'];
      const alreadyOnlyOverdue =
        curr && curr.length === 1 && normalize(curr[0]) === 'vencido';
      if (alreadyOnlyOverdue) {
        const next = { ...prev };
        delete next['statusRecebimento'];
        return next;
      }
      return { ...prev, statusRecebimento: ['VENCIDO'] };
    });
  }, []);

  const activeColumnFiltersCount = useMemo(() => {
    let count = Object.values(columnFilters).filter(v => v !== undefined && v !== null && v.length > 0).length;
    if (periodFilter !== 'todos') count += 1;
    if (statusFilter !== 'all') count += 1;
    if (saldoFilter !== 'all') count += 1;
    return count;
  }, [columnFilters, periodFilter, statusFilter, saldoFilter]);

  const handleClearAllFilters = () => {
    setColumnFilters({});
    setSortConfig({ key: 'cteHoras', direction: 'desc' });
    setPeriodFilter('mes');
    setCustomStartDate('');
    setCustomEndDate('');
    setStatusFilter('all');
    setSaldoFilter('all');
    setSearchTerm('');
  };

  const handleSort = (key: keyof TranscunhaSpreadsheetRow) => {
    setSortConfig(current => {
      if (current?.key === key) {
        return {
          key,
          direction: current.direction === 'asc' ? 'desc' : 'asc'
        };
      }
      return { key, direction: (key === 'dataEmbarque' || key === 'cteHoras' || key === 'cte' || key === 'dataHoraEmissao') ? 'desc' : 'asc' };
    });
  };

  // Exportação XLSX
  const handleExportExcel = () => {
    setIsExporting(true);
    setNotification({
      type: 'info',
      message: `Exportando ${filteredRows.length} registros... Aguarde.`
    });

    setTimeout(() => {
      try {
        const headers = SPREADSHEET_COLUMNS.map(col => col.label.replace(' 🔄', ''));
        const rowsAoa = filteredRows.map(r => {
          return SPREADSHEET_COLUMNS.map(col => {
            const val = (r as any)[col.key];
            if (val === undefined || val === null) return '';
            return val;
          });
        });

        const aoaData = [headers, ...rowsAoa];
        const worksheet = XLSX.utils.aoa_to_sheet(aoaData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Controladoria');

        const fileName = `CONTROLADORIA_EMBARQUES_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(workbook, fileName);

        setNotification({
          type: 'success',
          message: `Planilha exportada com sucesso (${filteredRows.length} registros)!`
        });
        setTimeout(() => setNotification(null), 4000);
      } catch (err) {
        console.error('Erro ao exportar:', err);
      } finally {
        setIsExporting(false);
      }
    }, 100);
  };

  // Navegação por teclado na planilha (Setas, Tab, Home, End, PageUp, PageDown)
  const handleTableKeyDown = useCallback((e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') {
      if (target.closest('thead') || target.closest('[data-period-popover="true"]')) return;
    }

    const navigationKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Home', 'End', 'PageUp', 'PageDown', 'Escape'];
    if (!navigationKeys.includes(e.key)) return;

    if (!selectedCell) {
      if (visibleRows.length > 0 && ['ArrowDown', 'ArrowRight', 'Tab', 'Enter'].includes(e.key)) {
        e.preventDefault();
        setSelectedCell({ rowIdx: 0, colIdx: 0 });
      }
      return;
    }

    e.preventDefault();
    setSelectedCell(prev => {
      if (!prev) return { rowIdx: 0, colIdx: 0 };
      let { rowIdx, colIdx } = prev;
      const maxRow = Math.max(0, visibleRows.length - 1);
      const maxCol = SPREADSHEET_COLUMNS.length - 1;

      switch (e.key) {
        case 'ArrowUp':
          rowIdx = Math.max(0, rowIdx - 1);
          break;
        case 'ArrowDown':
          rowIdx = Math.min(maxRow, rowIdx + 1);
          break;
        case 'ArrowLeft':
          colIdx = Math.max(0, colIdx - 1);
          break;
        case 'ArrowRight':
          colIdx = Math.min(maxCol, colIdx + 1);
          break;
        case 'Tab':
          if (e.shiftKey) {
            if (colIdx > 0) colIdx -= 1;
            else if (rowIdx > 0) { rowIdx -= 1; colIdx = maxCol; }
          } else {
            if (colIdx < maxCol) colIdx += 1;
            else if (rowIdx < maxRow) { rowIdx += 1; colIdx = 0; }
          }
          break;
        case 'Home':
          colIdx = 0;
          break;
        case 'End':
          colIdx = maxCol;
          break;
        case 'PageUp':
          rowIdx = Math.max(0, rowIdx - 10);
          break;
        case 'PageDown':
          rowIdx = Math.min(maxRow, rowIdx + 10);
          break;
        case 'Escape':
          return null;
      }
      return { rowIdx, colIdx };
    });
  }, [selectedCell, visibleRows.length]);

  // Efeito para scrollIntoView automático da célula selecionada
  useEffect(() => {
    if (!selectedCell) return;
    const el = document.querySelector(`[data-cell-coord="${selectedCell.rowIdx}-${selectedCell.colIdx}"]`) as HTMLElement;
    if (el) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [selectedCell]);

  // Tabela renderizada
  const renderTable = () => {
    const isDark = isSheetDark;
    const borderCol = isDark ? 'border-slate-800' : 'border-black/35';

    // Classes de alinhamento dinâmico das linhas (Esquerda, Centralizado, Direita)
    const textAlignClass = 
      tableAlignment === 'center' 
        ? 'text-center' 
        : tableAlignment === 'right' 
        ? 'text-right' 
        : 'text-left';

    const justifyAlignClass = 
      tableAlignment === 'center' 
        ? 'items-center justify-center text-center' 
        : tableAlignment === 'right' 
        ? 'items-end justify-end text-right' 
        : 'items-start justify-start text-left';

    const btnJustifyClass = 
      tableAlignment === 'center' 
        ? 'justify-center' 
        : tableAlignment === 'right' 
        ? 'justify-end' 
        : 'justify-start';

    return (
      <div className={`flex-1 flex flex-col min-h-0 overflow-hidden w-full h-full ${isDark ? 'bg-slate-900 text-slate-100' : 'bg-[#00a8e5] text-black'}`}>
        <div 
          ref={tableContainerRef}
          tabIndex={0}
          onKeyDown={handleTableKeyDown}
          className="flex-1 min-h-0 overflow-auto outline-none focus:ring-1 focus:ring-indigo-500/40"
        >
          <table className={`w-full text-left text-[11px] whitespace-nowrap border-collapse ${isDark ? 'text-slate-100' : 'text-black'}`}>
            <thead className="sticky top-0 z-30 shadow-md select-none">
              {/* Linha 1: Setores com Cores Harmoniosas e Alto Destaque (com colunas fixas alinhadas) */}
              <tr className="text-center font-black tracking-wider uppercase text-[11px] sm:text-xs">
                <th className={`sticky left-0 z-50 ${isDark ? 'bg-slate-950 text-white border-slate-700' : 'bg-[#002b52] text-white border-black/40'} py-2 px-1 border-r w-10 min-w-[40px] max-w-[40px] text-center text-xs font-black shadow-xs`}>#</th>
                <th className={`sticky left-[40px] z-50 ${isDark ? 'bg-slate-950 text-emerald-400 border-slate-700' : 'bg-[#002b52] text-emerald-300 border-black/40'} py-2 px-1 border-r w-[100px] min-w-[100px] max-w-[100px] text-center text-[10px] font-black shadow-xs`}>SISTEMA</th>
                <th 
                  onClick={() => handleSort('cteHoras')}
                  title={`CT-e: Ordenação ${sortConfig?.key === 'cteHoras' && sortConfig.direction === 'asc' ? 'Crescente (▲)' : 'Decrescente (▼)'}. Clique para alternar.`}
                  className={`sticky left-[140px] z-50 ${isDark ? 'bg-slate-950 text-sky-400 border-slate-700 hover:bg-slate-900' : 'bg-[#002b52] text-sky-200 border-r-2 border-black hover:bg-[#00386b]'} py-2 px-1 border-r-2 ${isDark ? 'border-indigo-500/80 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.3)]' : 'border-black'} w-[75px] min-w-[75px] max-w-[75px] text-center text-[10px] font-black cursor-pointer select-none transition-colors`}
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>CTE</span>
                    {sortConfig?.key === 'cteHoras' && (
                      <span className="text-amber-300 font-black text-xs shrink-0 drop-shadow-sm">
                        {sortConfig.direction === 'asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </div>
                </th>
                <th colSpan={6} className={`${isDark ? 'bg-gradient-to-r from-sky-600 to-sky-500' : 'bg-[#0070c0]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Faturamento & Recebimento Empresa</th>
                <th colSpan={6} className={`${isDark ? 'bg-gradient-to-r from-blue-700 to-blue-600' : 'bg-[#005a9e]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Identificação & Motorista</th>
                <th colSpan={9} className={`${isDark ? 'bg-gradient-to-r from-cyan-700 to-cyan-600' : 'bg-[#006e82]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Carga, Pedido & Logística</th>
                <th colSpan={7} className={`${isDark ? 'bg-gradient-to-r from-slate-700 to-slate-600' : 'bg-[#475569]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Cadastros & Controles</th>
                <th colSpan={8} className={`${isDark ? 'bg-gradient-to-r from-amber-600 to-amber-500' : 'bg-[#b45309]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Tomador, Rota & Pesagem</th>
                <th colSpan={9} className={`${isDark ? 'bg-gradient-to-r from-purple-700 to-purple-600' : 'bg-[#6b21a8]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Impostos & Deduções</th>
                <th colSpan={6} className={`${isDark ? 'bg-gradient-to-r from-indigo-700 to-indigo-600' : 'bg-[#3730a3]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Frete & Acerto Motorista</th>
                <th colSpan={6} className={`${isDark ? 'bg-gradient-to-r from-emerald-700 to-emerald-600' : 'bg-[#15803d]'} text-white py-2.5 px-3 border-r ${isDark ? 'border-white/20' : 'border-black/30'} shadow-xs drop-shadow-sm font-black`}>Adiantamentos & Saldo</th>
                <th colSpan={6} className={`${isDark ? 'bg-gradient-to-r from-rose-700 to-rose-600' : 'bg-[#9f1239]'} text-white py-2.5 px-3 shadow-xs drop-shadow-sm font-black`}>Fechamento, CIOT, Quebra & Valor Total</th>
              </tr>

              {/* Linha 2: Cabeçalhos das Colunas com Quebra em 2 Linhas e Altura Compacta */}
              <tr className={`${isDark ? 'bg-slate-900 text-white border-b-2 border-indigo-500/70' : 'bg-[#004b87] text-white border-b-2 border-black'} font-black uppercase text-[10px] sm:text-[11px] tracking-tight shadow-sm`}>
                <th className={`sticky left-0 z-40 ${isDark ? 'bg-slate-900 text-slate-300 border-slate-800' : 'bg-[#00386b] text-white border-black/40'} px-1.5 py-2 border-r text-center font-black text-xs w-10 min-w-[40px] max-w-[40px]`}>#</th>
                {SPREADSHEET_COLUMNS.map(col => {
                  const isSorted = sortConfig?.key === col.key;
                  const isStickyId = col.key === 'idEmbarqueSistema';
                  const isStickyCte = col.key === 'cteHoras';
                  const stickyClass = isStickyId 
                    ? `sticky left-[40px] z-40 ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-[#004b87] border-black/40 text-white'} w-[100px] min-w-[100px] max-w-[100px]` 
                    : isStickyCte 
                    ? `sticky left-[140px] z-40 ${isDark ? 'bg-slate-900 border-r-2 border-indigo-500/80 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.3)]' : 'bg-[#004b87] text-yellow-300 border-r-2 border-black'} w-[75px] min-w-[75px] max-w-[75px]` 
                    : (col.width || 'min-w-[85px]');

                  const isParityDivergent = parityReport.divergentColKeys.has(col.key as string);
                  const parityFieldInfo = isParityDivergent
                    ? parityReport.fields.find(f => f.spreadsheetColKey === (col.key as string) && f.isDivergent)
                    : undefined;

                  return (
                    <th 
                      key={col.key}
                      onClick={() => handleSort(col.key)}
                      className={`px-1.5 py-1.5 border-r ${isDark ? 'border-slate-800 hover:bg-indigo-950/70 hover:text-indigo-300' : 'border-black/30 hover:bg-[#00386b] text-white font-black'} cursor-pointer transition-all select-none whitespace-normal text-center align-middle ${stickyClass} ${
                        isSorted ? (isDark ? 'bg-indigo-900/40 text-indigo-300 ring-1 ring-inset ring-indigo-500/40' : 'bg-[#00386b] text-yellow-300 ring-1 ring-inset ring-yellow-400') : ''
                      } ${isParityDivergent ? 'ring-1 ring-inset ring-amber-400/80' : ''}`}
                      title={
                        parityFieldInfo
                          ? `⚠ DIVERGÊNCIA COM RESULTADO FINANCEIRO: Planilha R$ ${parityFieldInfo.spreadsheetValue.toFixed(2)} vs Resultado R$ ${parityFieldInfo.resultValue.toFixed(2)} (Dif: R$ ${parityFieldInfo.diff.toFixed(2)})`
                          : (col.key === 'cteHoras' ? `CT-e: Ordenação ${sortConfig?.direction === 'asc' ? 'Crescente (▲)' : 'Decrescente (▼)'}. Clique para alternar.` : (col.tooltip || col.label))
                      }
                    >
                      <div className="flex items-center justify-center gap-1 text-center whitespace-normal leading-[1.15]">
                        <span className="break-words font-black tracking-tight">{col.label}</span>
                        {isParityDivergent && (
                          <span className="text-amber-400 font-black text-[10px] shrink-0" title="Campo com divergência em relação aos Resultados Financeiros">
                            ⚠
                          </span>
                        )}
                        {isSorted && (
                          <span className="text-amber-300 font-black text-xs shrink-0 drop-shadow-sm">
                            {sortConfig.direction === 'asc' ? '▲' : '▼'}
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>

              {/* Linha Fixa de Totais na Parte Superior da Planilha */}
              <tr className={`${isDark ? 'bg-slate-950 text-white border-indigo-500/80' : 'bg-[#00264d] text-white border-b-2 border-black'} font-mono text-[11px] font-black border-b shadow-md select-none`}>
                <th className={`sticky left-0 z-40 ${isDark ? 'bg-slate-950 text-indigo-400 border-slate-800' : 'bg-[#001c38] text-amber-300 border-black/40'} px-2 py-2 text-center text-[10px] font-black uppercase tracking-wider border-r w-10 min-w-[40px] max-w-[40px]`}>
                  ∑ TOTAIS
                </th>
                {SPREADSHEET_COLUMNS.map(col => {
                  let totalDisplay = '';
                  if (col.key === 'cteHoras') totalDisplay = filteredCtesCount > 0 ? `${filteredCtesCount} CT-ES` : `${filteredRows.length} VIAGENS`;
                  else if (col.key === 'pedagio') totalDisplay = formatCurrency(totalPedagio);
                  else if (col.key === 'peso') totalDisplay = `${totalTonnage.toFixed(2)} t`;
                  else if (col.key === 'freteBrutoEmpresa') totalDisplay = formatCurrency(totalFreteEmpresa);
                  else if (col.key === 'icms') totalDisplay = formatCurrency(totalIcms);
                  else if (col.key === 'debitoPisCofins') totalDisplay = formatCurrency(totalDebitoPisCofins);
                  else if (col.key === 'creditoPisCofins') totalDisplay = formatCurrency(totalCreditoPisCofins);
                  else if (col.key === 'patronal4') totalDisplay = formatCurrency(totalPatronal);
                  else if (col.key === 'inssSestSenat') totalDisplay = formatCurrency(totalInssSestSenat);
                  else if (col.key === 'valorTaxaCiot') totalDisplay = formatCurrency(totalValorTaxaCiot);
                  else if (col.key === 'valorFreteMotorista') totalDisplay = formatCurrency(totalFreteMotorista);
                  else if (col.key === 'valorPagoPorFora') totalDisplay = totalPagoPorFora > 0 ? formatCurrency(totalPagoPorFora) : '-';
                  else if (col.key === 'valorNf') totalDisplay = formatCurrency(totalValorNf);
                  else if (col.key === 'valorAdiantamento') totalDisplay = formatCurrency(totalAdiantamentos);
                  else if (col.key === 'saldo') totalDisplay = formatCurrency(totalSaldos);

                  const isStickyId = col.key === 'idEmbarqueSistema';
                  const isStickyCte = col.key === 'cteHoras';
                  const stickyClass = isStickyId 
                    ? `sticky left-[40px] z-40 ${isDark ? 'bg-slate-950' : 'bg-[#00264d] text-amber-300 border-black/40'} w-[100px] min-w-[100px] max-w-[100px]` 
                    : isStickyCte 
                    ? `sticky left-[140px] z-40 ${isDark ? 'bg-slate-950 border-r-2 border-indigo-500/80 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.3)]' : 'bg-[#00264d] text-yellow-300 border-r-2 border-black'} w-[75px] min-w-[75px] max-w-[75px]` 
                    : '';

                  return (
                    <th
                      key={`top-total-${col.key}`}
                      title={col.key === 'cteHoras' ? `${filteredCtesCount} CT-es ativos emitidos em ${filteredRows.length} viagens` : undefined}
                      className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-black/30'} font-black ${stickyClass} ${textAlignClass} ${totalDisplay ? (isDark ? 'bg-slate-900 text-amber-300 font-bold' : 'bg-[#001c38] text-amber-300 font-black') : (isDark ? 'text-slate-600' : 'text-slate-400')}`}
                    >
                      {totalDisplay || '-'}
                    </th>
                  );
                })}
              </tr>

              {/* Linha 3: Filtros por Coluna Refinados e Compactos */}
              {showFilterRow && (
                <tr className={`${isDark ? 'bg-slate-950 border-slate-800' : 'bg-[#005a9e] border-b border-black/40'} border-b`}>
                  <th className={`sticky left-0 z-40 ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-[#004b87] border-black/40'} px-1 py-1 text-center border-r text-slate-400 w-10 min-w-[40px] max-w-[40px]`}>
                    <Filter className={`w-3.5 h-3.5 mx-auto ${isDark ? 'text-indigo-400' : 'text-yellow-300'}`} />
                  </th>
                  {SPREADSHEET_COLUMNS.map((col, colIdx) => {
                    const isStickyId = col.key === 'idEmbarqueSistema';
                    const isStickyCte = col.key === 'cteHoras';
                    const stickyClass = isStickyId 
                      ? `sticky left-[40px] z-40 ${isDark ? 'bg-slate-950 border-slate-800' : 'bg-[#005a9e] border-black/40'} w-[100px] min-w-[100px] max-w-[100px]` 
                      : isStickyCte 
                      ? `sticky left-[140px] z-40 ${isDark ? 'bg-slate-950 border-r-2 border-indigo-500/80' : 'bg-[#005a9e] border-r-2 border-black'} w-[75px] min-w-[75px] max-w-[75px]` 
                      : '';

                    const opts = columnUniqueOptions[col.key] || [];
                    const selectedList = columnFilters[col.key];
                    const isFiltered = selectedList !== undefined;
                    const isOpen = openFilterColumnKey === col.key;
                    const selectedCount = selectedList ? selectedList.length : opts.length;
                    const isAllSelected = !isFiltered || (opts.length > 0 && selectedCount === opts.length);

                    return (
                      <th key={`filter-${col.key}`} className={`px-1 py-1 border-r ${isDark ? 'border-slate-800' : 'border-black/30'} ${stickyClass}`}>
                        <div className="relative w-full">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (openFilterColumnKey === col.key) {
                                applyDraftColumnFilter(col.key, draftFilterSelection);
                                return;
                              }
                              const rect = e.currentTarget.getBoundingClientRect();
                              const popoverWidth = 285;
                              const popoverHeight = 360;
                              const left = Math.max(8, Math.min(rect.left, window.innerWidth - popoverWidth - 8));
                              const spaceBelow = window.innerHeight - rect.bottom;
                              const top = spaceBelow >= popoverHeight || spaceBelow >= 220
                                ? rect.bottom + 4
                                : Math.max(8, rect.top - popoverHeight - 4);
                              setFilterPopoverPos({ top, left });
                              setDraftFilterSelection(columnFilters[col.key] !== undefined ? [...columnFilters[col.key]] : undefined);
                              setFilterSearchQuery('');
                              setOpenFilterColumnKey(col.key);
                            }}
                            className={`w-full flex items-center justify-between gap-1 px-1.5 py-0.5 text-[10px] rounded border outline-none font-bold transition-all shadow-xs cursor-pointer truncate ${
                              isDark 
                                ? (isFiltered ? 'border-indigo-400 bg-indigo-950 text-indigo-200 ring-1 ring-indigo-400' : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500') 
                                : (isFiltered ? 'border-blue-700 bg-yellow-200 text-black ring-1 ring-blue-700' : 'border-black/40 bg-white text-black font-bold hover:border-black/60')
                            }`}
                            title={isFiltered ? `Filtro ativo (${selectedCount} selecionados): ${selectedList.join(', ')}` : `Filtrar ${col.label} (${opts.length} opções)`}
                          >
                            <span className="truncate flex-1 text-center">
                              {!isFiltered
                                ? `(Todos${opts.length > 0 ? ` - ${opts.length}` : ''})`
                                : selectedList.length === 0
                                ? `(Nenhum)`
                                : selectedList.length === 1
                                ? selectedList[0]
                                : `(${selectedList.length} sel.)`
                              }
                            </span>
                            <span className="text-[8px] opacity-70 shrink-0">▼</span>
                          </button>

                          {/* Popover de Múltipla Seleção via Portal fixo (nunca desloca a tabela ao marcar/desmarcar) */}
                          {isOpen && filterPopoverPos && typeof document !== 'undefined' && createPortal(
                            (() => {
                              const draftIsFiltered = draftFilterSelection !== undefined;
                              const draftList = draftFilterSelection || [];
                              const draftIsAllSelected = !draftIsFiltered || (opts.length > 0 && draftList.length === opts.length);
                              const activeSearch = filterSearchQuery.trim();
                              const filteredOpts = activeSearch
                                ? opts.filter(o => normalize(o).includes(normalize(activeSearch)))
                                : opts;
                              const allFilteredChecked = filteredOpts.length > 0 && filteredOpts.every(o => !draftIsFiltered || draftList.includes(o));

                              return (
                                <div
                                  data-filter-popover="true"
                                  onClick={(e) => e.stopPropagation()}
                                  onMouseDown={(e) => e.stopPropagation()}
                                  style={{
                                    position: 'fixed',
                                    top: `${filterPopoverPos.top}px`,
                                    left: `${filterPopoverPos.left}px`,
                                    zIndex: 9999999,
                                  }}
                                  className={`w-[280px] rounded-xl shadow-2xl border p-2.5 text-left font-sans ${
                                    isDark 
                                      ? 'bg-slate-900 border-slate-700 text-slate-100 shadow-2xl ring-1 ring-white/10' 
                                      : 'bg-white border-slate-300 text-slate-900 shadow-2xl ring-1 ring-black/15'
                                  }`}
                                >
                                  {/* Topo do Popover */}
                                  <div className={`flex items-center justify-between pb-1.5 mb-1.5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'} gap-2`}>
                                    <div className="truncate">
                                      <p className={`text-[11px] font-extrabold truncate ${isDark ? 'text-white' : 'text-slate-900'}`} title={col.label}>
                                        {col.label}
                                      </p>
                                      <p className={`text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                        {draftIsFiltered ? `${draftList.length} de ${opts.length} selecionados` : `${opts.length} opções disponíveis`}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenFilterColumnKey(null);
                                        setFilterPopoverPos(null);
                                      }}
                                      className={`p-1 rounded-lg transition-colors cursor-pointer text-xs leading-none font-bold ${
                                        isDark 
                                          ? 'text-slate-400 hover:text-white hover:bg-slate-800' 
                                          : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                                      }`}
                                      title="Fechar sem alterar"
                                    >
                                      ✕
                                    </button>
                                  </div>

                                  {/* Campo de Busca Rápida */}
                                  {opts.length > 5 && (
                                    <div className="mb-2">
                                      <input
                                        ref={filterSearchInputRef}
                                        type="text"
                                        value={filterSearchQuery}
                                        onChange={(e) => setFilterSearchQuery(e.target.value)}
                                        placeholder="Pesquisar opções..."
                                        className={`w-full px-2 py-1 text-xs rounded-lg border outline-none font-sans font-medium ${
                                          isDark 
                                            ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-400 focus:border-indigo-500' 
                                            : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-500 focus:border-blue-600 focus:bg-white'
                                        }`}
                                      />
                                    </div>
                                  )}

                                  {/* Ações Rápidas: Marcar Tudo / Desmarcar Tudo */}
                                  <div className={`flex items-center justify-between gap-1 mb-2 pb-1.5 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'} text-[10px]`}>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (activeSearch) {
                                          setDraftFilterSelection(prev => {
                                            const current = prev !== undefined ? prev : [...opts];
                                            const combined = Array.from(new Set([...current, ...filteredOpts]));
                                            return combined.length === opts.length ? undefined : combined;
                                          });
                                        } else {
                                          setDraftFilterSelection(undefined);
                                        }
                                      }}
                                      className={`px-2 py-0.5 rounded font-bold transition-colors cursor-pointer ${
                                        isDark 
                                          ? 'text-blue-400 hover:bg-blue-950/60' 
                                          : 'text-blue-600 hover:bg-blue-50'
                                      }`}
                                    >
                                      {activeSearch ? 'Marcar Filtrados' : 'Marcar Todos'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (activeSearch) {
                                          setDraftFilterSelection(prev => {
                                            const current = prev !== undefined ? prev : [...opts];
                                            return current.filter(item => !filteredOpts.includes(item));
                                          });
                                        } else {
                                          setDraftFilterSelection([]);
                                        }
                                      }}
                                      className={`px-2 py-0.5 rounded font-bold transition-colors cursor-pointer ${
                                        isDark 
                                          ? 'text-rose-400 hover:bg-rose-950/60' 
                                          : 'text-rose-600 hover:bg-rose-50'
                                      }`}
                                    >
                                      {activeSearch ? 'Desmarcar Filtrados' : 'Desmarcar Todos'}
                                    </button>
                                  </div>

                                  {/* Lista de Checkboxes */}
                                  <div className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5 text-xs">
                                    {/* Opção Geral: (Selecionar Tudo) */}
                                    <label className={`flex items-center gap-2 px-1.5 py-1 rounded cursor-pointer font-bold ${
                                      isDark 
                                        ? 'text-slate-100 hover:bg-slate-800/80' 
                                        : 'text-slate-900 hover:bg-slate-100'
                                    }`}>
                                      <input
                                        type="checkbox"
                                        checked={activeSearch ? allFilteredChecked : draftIsAllSelected}
                                        onChange={(e) => {
                                          const checked = e.target.checked;
                                          if (activeSearch) {
                                            setDraftFilterSelection(prev => {
                                              const current = prev !== undefined ? prev : [...opts];
                                              const nextList = checked
                                                ? Array.from(new Set([...current, ...filteredOpts]))
                                                : current.filter(item => !filteredOpts.includes(item));
                                              return nextList.length === opts.length ? undefined : nextList;
                                            });
                                          } else {
                                            setDraftFilterSelection(checked ? undefined : []);
                                          }
                                        }}
                                        className={`rounded w-3.5 h-3.5 cursor-pointer shrink-0 ${
                                          isDark 
                                            ? 'border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500' 
                                            : 'border-slate-400 bg-white text-blue-600 focus:ring-blue-500'
                                        }`}
                                      />
                                      <span className="truncate">
                                        {activeSearch ? '(Selecionar Filtrados)' : '(Selecionar Tudo)'}
                                      </span>
                                    </label>

                                    {filteredOpts.length === 0 ? (
                                      <p className={`text-[11px] italic py-2 text-center ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                                        Nenhuma opção encontrada
                                      </p>
                                    ) : (
                                      filteredOpts.map(opt => {
                                        const isChecked = !draftIsFiltered ? true : draftList.includes(opt);

                                        return (
                                          <label 
                                            key={opt}
                                            className={`flex items-center gap-2 px-1.5 py-1 rounded cursor-pointer transition-colors ${
                                              isDark 
                                                ? 'text-slate-100 hover:bg-slate-800/80' 
                                                : 'text-slate-900 hover:bg-slate-100'
                                            }`}
                                            title={opt}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={isChecked}
                                              onChange={(e) => {
                                                const checked = e.target.checked;
                                                setDraftFilterSelection(prev => {
                                                  const current = prev !== undefined ? prev : [...opts];
                                                  const nextList = checked
                                                    ? Array.from(new Set([...current, opt]))
                                                    : current.filter(item => item !== opt);
                                                  return nextList.length === opts.length ? undefined : nextList;
                                                });
                                              }}
                                              className={`rounded w-3.5 h-3.5 cursor-pointer shrink-0 ${
                                                isDark 
                                                  ? 'border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500' 
                                                  : 'border-slate-400 bg-white text-blue-600 focus:ring-blue-500'
                                              }`}
                                            />
                                            <span className={`truncate flex-1 font-bold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                                              {opt}
                                            </span>
                                          </label>
                                        );
                                      })
                                    )}
                                  </div>

                                  {/* Rodapé com Reset e Botão OK */}
                                  <div className={`mt-2 pt-2 border-t flex items-center justify-between gap-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                                    {(draftIsFiltered || isFiltered) ? (
                                      <button
                                        type="button"
                                        onClick={() => applyDraftColumnFilter(col.key, undefined)}
                                        className={`text-[10px] underline font-bold cursor-pointer transition-colors ${
                                          isDark 
                                            ? 'text-slate-400 hover:text-white' 
                                            : 'text-slate-600 hover:text-slate-900'
                                        }`}
                                      >
                                        Limpar filtro
                                      </button>
                                    ) : <span />}
                                    <button
                                      type="button"
                                      onClick={() => applyDraftColumnFilter(col.key, draftFilterSelection)}
                                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors shadow-xs cursor-pointer ${
                                        isDark 
                                          ? 'bg-indigo-600 hover:bg-indigo-500 text-white' 
                                          : 'bg-blue-600 hover:bg-blue-700 text-white'
                                      }`}
                                    >
                                      OK
                                    </button>
                                  </div>
                                </div>
                              );
                            })(),
                            document.body
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              )}
            </thead>

            <tbody className={`divide-y font-mono text-[11px] ${
              isDark ? 'divide-slate-800 bg-slate-900 text-slate-100' : 'divide-slate-200 bg-white text-slate-900'
            }`}>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={SPREADSHEET_COLUMNS.length + 1} className="px-4 py-16 text-center text-slate-400 font-sans">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <AlertCircle className="w-8 h-8 text-amber-500 opacity-60" />
                      <span className={`font-semibold text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                        Nenhum embarque localizado com os filtros informados.
                      </span>
                      {/* Indicador de Auditoria de Sincronia (Planilha × Resultados Financeiros) */}
            <FinancialParityBanner
              report={parityReport}
              contextLabel="Planilha × Resultados"
              hasActiveExtraFilters={activeColumnFiltersCount > 0 || statusFilter !== 'all' || saldoFilter !== 'all' || Boolean(searchTerm.trim())}
            />

            {activeColumnFiltersCount > 0 && (
                        <button
                          onClick={handleClearAllFilters}
                          className="px-3 py-1 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-500 cursor-pointer mt-1"
                        >
                          Limpar Filtros
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                <>
                {visibleRows.map((row, idx) => {
                  const rowBg = isDark
                    ? (idx % 2 === 0 ? 'bg-slate-900' : 'bg-slate-900/60')
                    : (idx % 2 === 0 ? 'bg-[#00a8e5]' : 'bg-[#009ee0]');

                  const rowBgSticky = isDark
                    ? (idx % 2 === 0 ? 'bg-slate-900' : 'bg-slate-900')
                    : (idx % 2 === 0 ? 'bg-[#0096d8]' : 'bg-[#008dcf]');

                  const hoverBg = isDark ? 'hover:bg-indigo-950/40' : 'hover:bg-[#008ecb]/90';

                  return (
                    <tr 
                      key={row.id} 
                      className={`transition-colors ${hoverBg} ${rowBg}`}
                    >
                      <td className={`sticky left-0 z-20 ${rowBgSticky} px-2 py-1 text-center font-sans text-[10px] border-r ${borderCol} ${isDark ? 'text-slate-400' : 'text-black font-black'} w-10 min-w-[40px] max-w-[40px] select-none`}>
                        {idx + 1}
                      </td>
                    {SPREADSHEET_COLUMNS.map((col, colIndex) => {
                      const raw = (row as any)[col.key];
                      const isSelected = selectedCell?.rowIdx === idx && selectedCell?.colIdx === colIndex;
                      const isStickyId = col.key === 'idEmbarqueSistema';
                      const isStickyCte = col.key === 'cteHoras';

                      const cellFocusRing = isSelected
                        ? (isDark
                            ? 'ring-2 ring-indigo-500 ring-inset bg-indigo-950/90 font-bold z-30'
                            : 'ring-2 ring-yellow-400 ring-inset bg-yellow-300 text-black font-black z-30 shadow-md')
                        : '';

                      const stickyClass = isStickyId
                        ? `sticky left-[40px] ${isSelected ? 'z-30' : 'z-20'} ${rowBgSticky} w-[100px] min-w-[100px] max-w-[100px]`
                        : isStickyCte
                        ? `sticky left-[140px] ${isSelected ? 'z-30' : 'z-20'} ${rowBgSticky} w-[75px] min-w-[75px] max-w-[75px] border-r-2 border-indigo-500/80 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.3)]`
                        : '';

                      const cellCoord = `${idx}-${colIndex}`;
                      const handleCellClick = (e?: React.MouseEvent) => {
                        setSelectedCell({ rowIdx: idx, colIdx: colIndex });
                        const targetEl = e?.target as HTMLElement | null;
                        if (targetEl && targetEl.closest('select, input, textarea, button, option, a')) {
                          return;
                        }
                        tableContainerRef.current?.focus();
                      };

                      // Coluna Especial: ID EMBARQUE SISTEMA (Atalho rápido para Ordem de Carregamento)
                      if (col.key === 'idEmbarqueSistema') {
                        const idVal = String(raw || row.id || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${stickyClass} ${cellFocusRing}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (row.ordemCarregamentoUrl) {
                                  openDocumentInNewTab(row.ordemCarregamentoUrl, `OC_TMS_${idVal}`);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum arquivo de Ordem de Carregamento (OC TMS) anexado para o embarque #${idVal}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 font-bold cursor-pointer transition-colors ${
                                row.ordemCarregamentoUrl
                                  ? (isDark ? 'text-emerald-400 hover:text-emerald-300 hover:underline' : 'text-emerald-950 font-black hover:underline bg-emerald-300/40 px-1 py-0.5 rounded border border-emerald-600/50')
                                  : (isDark ? 'text-slate-400 hover:text-slate-200' : 'text-black font-black hover:text-slate-800')
                              }`}
                              title={row.ordemCarregamentoUrl ? `Clique para abrir a Ordem de Carregamento TMS (#${idVal})` : `Embarque #${idVal} (sem OC TMS anexada)`}
                            >
                              <span>#{idVal}</span>
                              {row.ordemCarregamentoUrl && <ExternalLink className="w-2.5 h-2.5 opacity-70" />}
                            </button>
                          </td>
                        );
                      }

                      // Coluna Especial: CTE (link direto para abrir PDF do CT-e)
                      if (col.key === 'cteHoras') {
                        const cteVal = String(raw || '-');
                        const isSubstituted = cteVal.includes('/');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 ${isDark ? 'border-r-2 border-indigo-500/80 shadow-[4px_0_8px_-2px_rgba(0,0,0,0.3)]' : 'border-r-2 border-black'} ${textAlignClass} font-bold font-mono text-[11px] cursor-pointer select-none ${stickyClass} ${cellFocusRing}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (row.cteFileUrl) {
                                  openDocumentInNewTab(row.cteFileUrl, `CTE_${cteVal}`);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum documento/PDF de CT-e anexado para o embarque ${cteVal}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 font-bold cursor-pointer transition-colors ${
                                row.cteFileUrl
                                  ? (isDark ? 'text-sky-400 hover:text-sky-300 hover:underline' : 'text-blue-950 font-black hover:underline bg-white/70 px-1.5 py-0.5 rounded border border-blue-900/40 shadow-xs')
                                  : (isDark ? 'text-slate-400 hover:text-slate-200' : 'text-black font-black hover:text-slate-800')
                              }`}
                              title={
                                row.cteFileUrl 
                                  ? (isSubstituted 
                                      ? `CT-e ${cteVal}: Contém substituição fiscal. Clique para abrir o CT-e substituto ativo.` 
                                      : `Clique para abrir o PDF do CT-e ${cteVal}`)
                                  : `CT-e: ${cteVal} (sem PDF anexado)`
                              }
                            >
                              <span className={isSubstituted ? 'tracking-tight' : ''}>{cteVal}</span>
                              {isSubstituted && (
                                <span className="text-[8px] font-black px-1 py-0 rounded bg-amber-500 text-white leading-tight uppercase shrink-0" title="Possui CT-e substituído">
                                  Subst
                                </span>
                              )}
                              {row.cteFileUrl && <ExternalLink className="w-2.5 h-2.5 opacity-70" />}
                            </button>
                          </td>
                        );
                      }

                      // Coluna Especial: DATA/HORA DE EMISSÃO
                      if (col.key === 'dataHoraEmissao') {
                        const dhVal = String(raw || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[10px] ${isDark ? 'text-slate-300' : 'text-black font-bold'} whitespace-nowrap cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                          >
                            {dhVal}
                          </td>
                        );
                      }

                      // Coluna Especial: Nº DA FATURA (exibe número quando há PDF da Fatura anexado OU título importado do Atua + filtro no cabeçalho + edição inline / re-leitura)
                      if (col.key === 'numeroFatura') {
                        const fatStr = String(raw || '').trim();
                        const hasFaturaPdf = Boolean(row.faturaFileUrl);
                        const hasFat = Boolean(fatStr && fatStr !== '-');
                        const isEditingThis = (hasFaturaPdf || hasFat) && editingFaturaRowId === row.id;
                        const isBusyThis = savingFaturaRowId === row.id || reExtractingFaturaRowId === row.id;
                        const hasAnyPdf = Boolean(row.faturaFileUrl || row.boletoFileUrl);
                        const groupInfo =
                          row.invoiceCtesCount && row.invoiceCtesCount > 1
                            ? ` • Fatura agrupada (${row.invoiceCtesCount} CT-es)`
                            : '';
                        return (
                          <td
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-1.5 py-1 border-r ${borderCol} ${textAlignClass} whitespace-nowrap cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={
                              hasFat
                                ? `${fatStr}${groupInfo}${row.invoiceBankNumber ? ` • Banco: ${row.invoiceBankNumber}` : ''} • Clique para editar ou re-ler do PDF`
                                : hasFaturaPdf
                                ? 'PDF da Fatura anexado sem número — clique para informar ou re-ler'
                                : 'Sem PDF da Fatura anexado'
                            }
                          >
                            {isEditingThis ? (
                              <div
                                className="inline-flex items-center gap-0.5 flex-nowrap whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  disabled={isBusyThis}
                                  value={editingFaturaValue}
                                  onChange={(e) => setEditingFaturaValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                      handleSaveInlineInvoiceNumber(row, editingFaturaValue);
                                    } else if (e.key === 'Escape') {
                                      setEditingFaturaRowId(null);
                                    }
                                  }}
                                  placeholder="Ex: 99"
                                  className={`w-[74px] px-1 py-0.5 rounded text-[10px] font-mono font-bold border outline-none ${
                                    isDark
                                      ? 'bg-slate-900 text-white border-purple-400'
                                      : 'bg-white text-slate-900 border-purple-700'
                                  }`}
                                />
                                {hasAnyPdf && (
                                  <button
                                    type="button"
                                    disabled={isBusyThis}
                                    onClick={() => handleReExtractRowFaturaNumber(row)}
                                    className="p-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer disabled:opacity-50"
                                    title="Re-ler Nº FATURA automaticamente do PDF anexado"
                                  >
                                    {reExtractingFaturaRowId === row.id ? (
                                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                    ) : (
                                      <Sparkles className="w-2.5 h-2.5" />
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusyThis}
                                  onClick={() => handleSaveInlineInvoiceNumber(row, editingFaturaValue)}
                                  className="p-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                                  title="Salvar Nº da Fatura"
                                >
                                  {savingFaturaRowId === row.id ? (
                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  ) : (
                                    <Check className="w-2.5 h-2.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusyThis}
                                  onClick={() => setEditingFaturaRowId(null)}
                                  className="p-0.5 rounded bg-slate-600 hover:bg-slate-500 text-white cursor-pointer"
                                  title="Cancelar"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1 flex-nowrap whitespace-nowrap group/fat">
                                {hasFat ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingFaturaRowId(row.id);
                                      setEditingFaturaValue(fatStr);
                                    }}
                                    className={`inline-flex items-center gap-1 font-mono text-[10px] font-black px-1.5 py-0.5 rounded border whitespace-nowrap cursor-pointer transition-opacity hover:opacity-90 ${
                                      isDark
                                        ? 'bg-purple-500/20 text-purple-300 border-purple-400/40'
                                        : 'bg-purple-700 text-white border-purple-900 shadow-xs'
                                    }`}
                                  >
                                    <span>{fatStr}</span>
                                    <Pencil className="w-2.5 h-2.5 opacity-60 group-hover/fat:opacity-100 shrink-0" />
                                  </button>
                                ) : hasFaturaPdf ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingFaturaRowId(row.id);
                                      setEditingFaturaValue('');
                                    }}
                                    className={`inline-flex items-center gap-0.5 cursor-pointer ${isDark ? 'text-slate-400 hover:text-purple-300' : 'text-slate-600 hover:text-purple-700 font-bold'}`}
                                  >
                                    <span>-</span>
                                  </button>
                                ) : (
                                  <span className={isDark ? 'text-slate-500' : 'text-slate-500 font-bold'}>-</span>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      }

                      // Coluna Especial: FORMA DE PAGAMENTO DO CLIENTE (layout compacto em linha única: Seletor + Fat [nº] + Bol)
                      if (col.key === 'formaPagamento') {
                        const currentVal = String(raw || 'BOLETO').toUpperCase();
                        const isBoletoFatura = currentVal.includes('BOLETO') && currentVal.includes('FATURA');
                        const isDeposit = currentVal.includes('DEPÓSITO') || currentVal.includes('DEPOSITO');
                        const isFaturaOnly = currentVal.includes('FATURA') && !currentVal.includes('BOLETO');
                        const isPix = currentVal === 'PIX';
                        const isTransf = !isDeposit && currentVal.includes('TRANSF');
                        const selectValue = isBoletoFatura
                          ? 'BOLETO / FATURA'
                          : isDeposit
                          ? 'DEPÓSITO'
                          : isFaturaOnly
                          ? 'FATURA'
                          : isPix
                          ? 'PIX'
                          : isTransf
                          ? 'TRANSFERÊNCIA BANCÁRIA'
                          : 'BOLETO';

                        const badgeColor = isDark
                          ? (isBoletoFatura
                              ? 'border-purple-500/40 text-purple-300 bg-purple-500/15'
                              : isDeposit
                              ? 'border-cyan-500/40 text-cyan-300 bg-cyan-500/15'
                              : isFaturaOnly
                              ? 'border-indigo-500/40 text-indigo-300 bg-indigo-500/15'
                              : isPix
                              ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                              : isTransf
                              ? 'border-sky-500/40 text-sky-400 bg-sky-500/10'
                              : 'border-amber-500/40 text-amber-400 bg-amber-500/10')
                          : (isBoletoFatura
                              ? 'border-purple-800 text-white bg-purple-700 shadow-xs'
                              : isDeposit
                              ? 'border-cyan-800 text-white bg-cyan-700 shadow-xs'
                              : isFaturaOnly
                              ? 'border-indigo-800 text-white bg-indigo-600 shadow-xs'
                              : isPix
                              ? 'border-teal-700 text-white bg-teal-600 shadow-xs'
                              : isTransf
                              ? 'border-blue-800 text-white bg-blue-700 shadow-xs'
                              : 'border-emerald-700 text-white bg-emerald-600 shadow-xs');

                        const shortFatNum = row.invoiceNumber
                          ? String(row.invoiceNumber).replace(/^FAT[\s\-]*/i, '').trim()
                          : '';

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-1.5 py-1 border-r ${borderCol} ${textAlignClass} whitespace-nowrap cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                          >
                            <div className={`inline-flex items-center gap-1 flex-nowrap whitespace-nowrap ${btnJustifyClass}`}>
                              <select
                                value={selectValue}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                onChange={(e) => handlePaymentMethodChange(row, e.target.value)}
                                className={`text-[10px] font-black py-0.5 px-1 rounded-lg border outline-none cursor-pointer transition-all shadow-xs shrink-0 ${badgeColor} ${isDark ? 'bg-slate-900 text-slate-100' : ''} max-w-[128px] truncate`}
                              >
                                <option value="BOLETO" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-emerald-700 text-white font-bold"}>BOLETO</option>
                                <option value="DEPÓSITO" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-cyan-700 text-white font-bold"}>DEPÓSITO</option>
                                <option value="FATURA" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-indigo-700 text-white font-bold"}>FATURA</option>
                                <option value="BOLETO / FATURA" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-purple-700 text-white font-bold"}>BOLETO / FATURA</option>
                                <option value="PIX" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-teal-700 text-white font-bold"}>PIX</option>
                                <option value="TRANSFERÊNCIA BANCÁRIA" className={isDark ? "bg-slate-900 text-slate-100 font-bold" : "bg-blue-800 text-white font-bold"}>TRANSF.</option>
                              </select>
                              {row.faturaFileUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDocumentInNewTab(row.faturaFileUrl!, `Fatura ${row.invoiceNumber || row.cteHoras}`);
                                  }}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-black transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                                    isDark
                                      ? 'bg-indigo-500/20 hover:bg-indigo-500/35 border-indigo-400/50 text-indigo-300'
                                      : 'bg-indigo-600 hover:bg-indigo-700 border-indigo-800 text-white'
                                  }`}
                                  title={`Abrir PDF da Fatura (${row.invoiceNumber || row.faturaFileName || 'Fatura'})`}
                                >
                                  <FileText className="w-2.5 h-2.5 shrink-0" />
                                  <span>{shortFatNum ? `Fat ${shortFatNum}` : 'Fat'}</span>
                                </button>
                              )}
                              {row.boletoFileUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDocumentInNewTab(row.boletoFileUrl!, `Boleto ${row.invoiceNumber || row.cteHoras}`);
                                  }}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-black transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                                    isDark
                                      ? 'bg-emerald-500/20 hover:bg-emerald-500/35 border-emerald-400/50 text-emerald-300'
                                      : 'bg-emerald-600 hover:bg-emerald-700 border-emerald-800 text-white'
                                  }`}
                                  title={`Abrir PDF do Boleto Bancário (${row.invoiceNumber || row.boletoFileName || 'Boleto'})`}
                                >
                                  <Barcode className="w-2.5 h-2.5 shrink-0" />
                                  <span>Bol</span>
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      }

                      // Coluna Especial: KM DISTÂNCIA (distância calculada entre cidade de origem e destino)
                      if (col.key === 'kmDistancia') {
                        const kmVal = String(raw || '-');
                        const rotaDireta = row.origem && row.destino && row.origem !== '-' && row.destino !== '-'
                          ? `${row.origem} → ${row.destino}`
                          : '';

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={`${rotaDireta ? rotaDireta + ' • ' : ''}${kmVal}`}
                          >
                            <div className={`flex flex-col ${justifyAlignClass} leading-tight`}>
                              <span className={`font-black ${isDark ? 'text-amber-500' : 'text-black'} text-[11px] whitespace-nowrap`}>
                                {kmVal}
                              </span>
                              {rotaDireta && rotaDireta !== kmVal && (
                                <span className={`text-[9px] ${isDark ? 'text-slate-500' : 'text-slate-900 font-semibold'} font-medium truncate max-w-[170px]`} title={rotaDireta}>
                                  {rotaDireta}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      }

                      // Coluna Especial: EIXO (quantidade de eixos do veículo)
                      if (col.key === 'eixo') {
                        const eixoVal = String(raw || '7 eixos');
                        const modelo = (row as any).modeloVeiculo || '';

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={modelo ? `${modelo} • ${eixoVal}` : eixoVal}
                          >
                            <div className={`flex flex-col ${justifyAlignClass} leading-tight`}>
                              <span className={`font-bold ${isDark ? 'text-slate-100' : 'text-black font-black'} text-[11px] whitespace-nowrap`}>
                                {eixoVal}
                              </span>
                              {modelo && (
                                <span className={`text-[9px] ${isDark ? 'text-slate-500' : 'text-slate-900 font-semibold'} font-medium truncate max-w-[95px]`} title={modelo}>
                                  {modelo}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      }

                      // Coluna Especial: CIOT (Código CIOT da Carta Frete / ANTT)
                      if (col.key === 'ciot') {
                        const sOrig = shipmentByIdMap.get(row.id);
                        const ciotDocNumber = sOrig ? getShipmentCiotNumber(sOrig) : (typeof raw === 'string' && raw !== '-' ? raw : '-');
                        const finalCiot = (ciotDocNumber && ciotDocNumber !== '-') ? ciotDocNumber : (typeof raw === 'string' && raw !== '-' ? raw : '-');
                        const hasCiotCode = finalCiot && finalCiot !== '-';

                        const isShipmentPf = (sOrig?.driverFreightType === 'PF' || sOrig?.anttModality === 'TAC');
                        const origCargo = sOrig?.cargoId ? cargoMap.get(sOrig.cargoId) : undefined;
                        const freteMot = sOrig?.driverFreightValue || 0;
                        const tollV = isDriverFreightPlusToll(origCargo, isShipmentPf ? 'PF' : 'PJ', sOrig) ? 0 : (sOrig?.tollValue || 0);
                        const tacDed = isShipmentPf ? calculateTacTaxDeductions(freteMot, tollV) : null;
                        const inssRet = tacDed?.inss || 0;
                        const sestRet = tacDed?.sestSenat || 0;
                        const baseFreightCiot = isShipmentPf ? Math.max(0, freteMot - tollV - inssRet - sestRet) : Math.max(0, freteMot - tollV);
                        const isCiotManual = Boolean((sOrig?.realProfitData as any)?.isCiotManual);
                        const calculatedCiotFee = isCiotManual && (sOrig?.realProfitData as any)?.ciot !== undefined
                          ? Number((sOrig?.realProfitData as any).ciot)
                          : (baseFreightCiot > 0 ? Number((baseFreightCiot * 0.0020).toFixed(2)) : 0);

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={hasCiotCode 
                              ? `Nº CIOT: ${finalCiot}${calculatedCiotFee > 0 ? ` • Taxa CIOT 0,20%: ${formatCurrency(calculatedCiotFee)}` : ''}` 
                              : (calculatedCiotFee > 0 ? `Taxa CIOT (0,20%): ${formatCurrency(calculatedCiotFee)}` : 'CIOT não informado')}
                          >
                            {hasCiotCode ? (
                              <span className={`font-mono font-bold ${isDark ? 'text-rose-300 bg-rose-950/40 border-rose-800/60' : 'text-rose-950 bg-rose-200 border-rose-400 font-black shadow-xs'} text-[11px] tracking-tight px-1.5 py-0.5 rounded border inline-block whitespace-nowrap`}>
                                {finalCiot}
                              </span>
                            ) : (
                              <span className={isDark ? "text-slate-500" : "text-slate-900 font-bold"}>
                                -
                              </span>
                            )}
                          </td>
                        );
                      }

                      // Coluna Especial: SALDO PEDIDO (Saldo total em ton lançado na carga)
                      if (col.key === 'saldoOriginalPedido') {
                        const valNum = Number(raw);
                        const isNum = !isNaN(valNum) && valNum > 0;
                        const displayVal = isNum 
                          ? (valNum % 1 === 0 ? valNum.toLocaleString('pt-BR') : valNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
                          : String(raw || '-');

                        const sOrig = shipmentByIdMap.get(row.id);
                        const matchedCargo = sOrig?.cargoId ? cargoMap.get(sOrig.cargoId) : undefined;
                        const totalLancado = matchedCargo ? Number(matchedCargo.totalVolume ?? (matchedCargo as any).scheduledVolume ?? 0) : valNum;
                        const carregado = matchedCargo ? Number(matchedCargo.loadedVolume || 0) : 0;
                        const saldoRestante = Math.max(0, totalLancado - carregado);

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={isNum ? `Saldo Total Lançado: ${displayVal} ton | Carregado: ${carregado.toLocaleString('pt-BR')} ton | Saldo Restante: ${saldoRestante.toLocaleString('pt-BR')} ton` : 'Saldo do pedido'}
                          >
                            <span className={isNum ? (isDark ? 'font-bold text-cyan-400' : 'font-black text-black') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {displayVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: NF CLIENTE (Número da Nota Fiscal)
                      if (col.key === 'nfCliente') {
                        const nfVal = String(raw || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={nfVal !== '-' ? `Nota Fiscal nº ${nfVal}` : 'Sem NF-e informada'}
                          >
                            <span className={nfVal !== '-' ? (isDark ? 'font-bold text-indigo-400' : 'font-black text-blue-950 bg-white/70 px-1 py-0.5 rounded border border-blue-900/40 shadow-xs') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {nfVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: VALOR DA NF (Valor da NF-e / Carga da Mercadoria)
                      if (col.key === 'valorNf') {
                        const valNum = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '-' ? parseNumberPtBr(raw) : 0);
                        const displayVal = valNum > 0 ? formatCurrency(valNum) : '-';
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={valNum > 0 ? `Valor da NF: ${formatCurrency(valNum)}` : 'Sem NF-e informada'}
                          >
                            <span className={valNum > 0 ? `font-bold ${isDark ? 'text-slate-100' : 'text-black font-black'} text-[11px]` : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {displayVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: ENQUADRAMENTO ANTT (Regime Tributário do Embarque)
                      if (col.key === 'obsCavaloAntt') {
                        const regimeVal = String(raw || 'PJ').toUpperCase();
                        const isPf = regimeVal === 'PF' || regimeVal.includes('TAC');
                        const isSimples = regimeVal.includes('SIMPLES');
                        const isReal = regimeVal.includes('REAL');
                        const isPresumido = regimeVal.includes('PRESUMIDO');
                        const isMei = regimeVal === 'MEI';

                        const badgeColor = isDark
                          ? (isPf
                              ? 'border-indigo-500/40 text-indigo-400 bg-indigo-500/10'
                              : isSimples
                              ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                              : isReal
                              ? 'border-purple-500/40 text-purple-400 bg-purple-500/10'
                              : isPresumido
                              ? 'border-sky-500/40 text-sky-400 bg-sky-500/10'
                              : isMei
                              ? 'border-teal-500/40 text-teal-400 bg-teal-500/10'
                              : 'border-slate-500/40 text-slate-300 bg-slate-500/10')
                          : (isPf
                              ? 'border-blue-600 text-blue-950 bg-blue-100 font-black shadow-xs'
                              : isSimples
                              ? 'border-emerald-600 text-emerald-950 bg-emerald-100 font-black shadow-xs'
                              : isReal
                              ? 'border-purple-600 text-purple-950 bg-purple-100 font-black shadow-xs'
                              : isPresumido
                              ? 'border-sky-600 text-sky-950 bg-sky-100 font-black shadow-xs'
                              : isMei
                              ? 'border-teal-600 text-teal-950 bg-teal-100 font-black shadow-xs'
                              : 'border-slate-500 text-slate-950 bg-slate-100 font-black shadow-xs');

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={`Enquadramento ANTT / Regime Tributário: ${regimeVal}`}
                          >
                            <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-black border uppercase tracking-wider ${badgeColor}`}>
                              {regimeVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: CODG. ATUA (Código de Atualização Cadastral)
                      if (col.key === 'codigoAtua') {
                        const atuaVal = String(raw || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={atuaVal !== '-' ? `Código ATUA: ${atuaVal}` : 'Sem código ATUA informado'}
                          >
                            <span className={atuaVal !== '-' ? (isDark ? 'font-bold text-sky-400' : 'font-black text-black') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {atuaVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: ANTT / PIX (Exibe Nome do Proprietário com Doc/PIX em tooltip)
                      if (col.key === 'anttContratoPix') {
                        const ownerVal = String(raw || '-');
                        const sOrig = shipmentByIdMap.get(row.id);
                        const docVal = sOrig?.anttOwnerIdentifier || sOrig?.pixKey || '';
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={docVal ? `Proprietário: ${ownerVal} • Doc/PIX: ${docVal}` : `Proprietário: ${ownerVal}`}
                          >
                            <span className={ownerVal !== '-' ? (isDark ? 'font-medium text-cyan-300' : 'text-black font-black') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {ownerVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: HORA/DATA LIBER. ADIANT (Atalho para abrir Comprovante de Adiantamento)
                      if (col.key === 'horaDataLiberacaoAdiantamento') {
                        const dhVal = String(raw || '-');
                        const sOrig = shipmentByIdMap.get(row.id);
                        const advanceUrl = row.advanceProofUrl || (sOrig ? getShipmentAdvanceProofUrl(sOrig) : null);
                        const hasDoc = Boolean(advanceUrl);

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-1.5 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[10px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={hasDoc ? `Clique para abrir o Comprovante de Adiantamento (${dhVal})` : (dhVal !== '-' ? `Adiantamento liberado em: ${dhVal} (sem comprovante)` : 'Adiantamento pendente de liberação')}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (advanceUrl) {
                                  openDocumentInNewTab(advanceUrl, `Comprovante_Adiantamento_${row.cte || row.id}`);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum Comprovante de Adiantamento anexado para o embarque ${row.cte || row.id}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border transition-all cursor-pointer ${
                                hasDoc
                                  ? (isDark ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300 hover:bg-emerald-500/40 shadow-xs' : 'bg-emerald-600 border-emerald-700 text-white font-black hover:bg-emerald-700 shadow-xs')
                                  : (dhVal !== '-' 
                                      ? (isDark ? 'bg-slate-800/80 border-slate-700 text-emerald-400 hover:bg-slate-700' : 'bg-emerald-100 border-emerald-300 text-emerald-950 font-black hover:bg-emerald-200')
                                      : (isDark ? 'bg-transparent border-transparent text-slate-500 hover:text-slate-300' : 'bg-transparent border-transparent text-slate-900 font-bold hover:text-black'))
                              }`}
                            >
                              <span>{dhVal}</span>
                              {hasDoc && <ExternalLink className="w-2.5 h-2.5 opacity-80 shrink-0" />}
                            </button>
                          </td>
                        );
                      }

                      // Coluna Especial: HORA/DATA LIBER. SALDO (Data/Hora de Liberação do Saldo)
                      if (col.key === 'horaDataLiberacaoSaldo') {
                        const dhVal = String(raw || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[10px] ${isDark ? 'text-slate-300' : 'text-black font-bold'} whitespace-nowrap cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={dhVal !== '-' ? `Saldo liberado / finalizado em: ${dhVal}` : 'Saldo pendente de liberação'}
                          >
                            <span className={dhVal !== '-' ? (isDark ? 'font-semibold text-purple-400' : 'font-black text-purple-950 bg-purple-300/60 px-1 py-0.5 rounded border border-purple-600/40 shadow-xs') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {dhVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: ORDEM DE CARREGAMENTO (link direto para abrir OC TMS)
                      if (col.key === 'ordemCarregamento') {
                        const ocVal = String(raw || '-');
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (row.ordemCarregamentoUrl) {
                                  openDocumentInNewTab(row.ordemCarregamentoUrl, `OC_${ocVal}`);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum arquivo de Ordem de Carregamento (OC TMS) anexado para o embarque ${row.cte || row.id}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 font-bold cursor-pointer transition-colors ${
                                row.ordemCarregamentoUrl
                                  ? (isDark ? 'text-indigo-400 hover:text-indigo-300 hover:underline' : 'text-black font-black bg-white/70 hover:bg-white px-1.5 py-0.5 rounded border border-black/30 shadow-xs')
                                  : (isDark ? 'text-slate-400 hover:text-slate-200' : 'text-black font-black hover:text-slate-800')
                              }`}
                              title={row.ordemCarregamentoUrl ? `Clique para abrir a Ordem de Carregamento TMS (Nº ${ocVal})` : `Nº ${ocVal} (sem OC TMS anexada)`}
                            >
                              <span>{ocVal}</span>
                              {row.ordemCarregamentoUrl && <ExternalLink className="w-2.5 h-2.5 opacity-70" />}
                            </button>
                          </td>
                        );
                      }

                      // Coluna Especial: TICKET DE DESCARGA (link direto para abrir foto/comprovante de descarga)
                      if (col.key === 'ticketDescarga') {
                        const sOrig = shipmentByIdMap.get(row.id);
                        const ticketUrl = row.ticketDescargaUrl || (sOrig ? getShipmentDischargeTicketUrl(sOrig) : null);
                        const hasDoc = Boolean(ticketUrl);
                        const ticketVal = String(raw || 'NÃO').toUpperCase();
                        const isSim = ticketVal === 'SIM' || hasDoc;
                        
                        return (
                          <td 
                            key={col.key} 
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-1.5 py-1 border-r ${borderCol} ${textAlignClass} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (ticketUrl) {
                                  const rawName = typeof ticketUrl === 'string' ? ticketUrl.split('/').pop()?.split('?')[0] : '';
                                  const cleanDocName = rawName ? decodeURIComponent(rawName) : `Comprovante_de_Descarga_${row.cte || row.id}`;
                                  openDocumentInNewTab(ticketUrl, cleanDocName);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum comprovante de descarga anexado para o embarque ${row.cte || row.id}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 px-2 py-0.5 rounded text-[10px] font-bold border transition-all cursor-pointer ${
                                isSim 
                                  ? (isDark ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 shadow-xs' : 'bg-emerald-600 border-emerald-700 text-white font-black hover:bg-emerald-700 shadow-xs')
                                  : (isDark ? 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700' : 'bg-white/70 border-black/30 text-slate-900 font-bold hover:bg-white')
                              }`}
                              title={ticketUrl ? "Clique para abrir o Comprovante de Descarga anexado" : "Nenhum comprovante de descarga anexado"}
                            >
                              <span>{isSim ? 'SIM' : 'NÃO'}</span>
                              {hasDoc && <ExternalLink className="w-2.5 h-2.5 opacity-80" />}
                            </button>
                          </td>
                        );
                      }

                      // Coluna Especial: VL. CIOT (Taxa de 0,20% s/ Frete Líquido do motorista)
                      if (col.key === 'valorTaxaCiot') {
                        const feeVal = typeof raw === 'number' ? raw : 0;
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={feeVal > 0 ? `Taxa CIOT (0,20%): ${formatCurrency(feeVal)}` : 'Sem taxa CIOT calculada'}
                          >
                            <span className={feeVal > 0 ? (isDark ? 'font-bold text-purple-400' : 'font-black text-red-700') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {feeVal > 0 ? formatCurrency(feeVal) : '-'}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: CUSTO FINANCEIRO (Pro rata s/ Frete Empresa)
                      if (col.key === 'custoFinanceiro') {
                        const costVal = typeof raw === 'number' ? raw : 0;
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={costVal > 0 ? `Custo Financeiro da Carga: ${formatCurrency(costVal)}` : 'Sem custo financeiro'}
                          >
                            <span className={costVal > 0 ? (isDark ? 'font-bold text-purple-400' : 'font-black text-red-700') : (isDark ? 'text-slate-500' : 'text-slate-900 font-bold')}>
                              {costVal > 0 ? formatCurrency(costVal) : '-'}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: Nº PEDIDO (Em branco caso não informado na carga)
                      if (col.key === 'numeroPedido') {
                        const pedidoVal = (raw && String(raw).trim() !== '-' && String(raw).trim() !== 'Não informado') ? String(raw).trim() : '';
                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-2 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={pedidoVal ? `Nº Pedido: ${pedidoVal}` : 'Nenhum pedido informado'}
                          >
                            <span className={pedidoVal ? (isDark ? 'font-medium text-cyan-300' : 'text-black font-black') : ''}>
                              {pedidoVal}
                            </span>
                          </td>
                        );
                      }

                      // Coluna Especial: SALDO RESTANTE (Atalho para abrir Comprovante de Pagamento de Saldo)
                      if (col.key === 'saldo') {
                        const sOrig = shipmentByIdMap.get(row.id);
                        const balanceUrl = row.balanceProofUrl || (sOrig ? getShipmentBalanceProofUrl(sOrig) : null);
                        const hasDoc = Boolean(balanceUrl);
                        const numVal = typeof raw === 'number' ? raw : 0;
                        const formattedSaldo = numVal > 0 ? formatCurrency(numVal) : (numVal === 0 ? 'R$ 0,00' : '-');

                        return (
                          <td 
                            key={col.key}
                            data-cell-coord={cellCoord}
                            onClick={handleCellClick}
                            className={`px-1.5 py-1 border-r ${borderCol} ${textAlignClass} font-mono text-[11px] cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''}`}
                            title={hasDoc ? `Clique para abrir o Comprovante de Pagamento de Saldo (${formattedSaldo})` : `Saldo Restante: ${formattedSaldo}`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCellClick();
                                if (balanceUrl) {
                                  openDocumentInNewTab(balanceUrl, `Comprovante_Pagamento_Saldo_${row.cte || row.id}`);
                                } else {
                                  setNotification({
                                    type: 'info',
                                    message: `Nenhum Comprovante de Pagamento de Saldo anexado para o embarque ${row.cte || row.id}.`
                                  });
                                }
                              }}
                              className={`inline-flex items-center ${btnJustifyClass} gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold border transition-all cursor-pointer ${
                                hasDoc
                                  ? (isDark ? 'bg-purple-500/25 border-purple-400 text-purple-200 hover:bg-purple-500/40 shadow-xs' : 'bg-purple-600 border-purple-700 text-white font-black hover:bg-purple-700 shadow-xs')
                                  : (numVal > 0
                                      ? (isDark ? 'bg-slate-800/80 border-slate-700 text-emerald-400 font-bold hover:bg-slate-700' : 'bg-slate-100 border-slate-300 text-emerald-950 font-black hover:bg-slate-200')
                                      : (isDark ? 'text-slate-400 border-transparent hover:text-slate-200' : 'text-slate-900 font-bold border-transparent hover:text-black'))
                              }`}
                            >
                              <span>{formattedSaldo}</span>
                              {hasDoc && <ExternalLink className="w-2.5 h-2.5 opacity-80 shrink-0" />}
                            </button>
                          </td>
                        );
                      }

                      let display = raw !== null && raw !== undefined ? String(raw) : '-';

                      if (col.type === 'currency' && typeof raw === 'number') {
                        display = raw > 0 ? formatCurrency(raw) : '-';
                      } else if (col.type === 'percent' && typeof raw === 'number') {
                        display = raw > 0 ? `${raw}%` : '-';
                      } else if (col.type === 'number' && typeof raw === 'number') {
                        display = raw > 0 ? raw.toFixed(2) : '-';
                      }

                      // Conteúdo formatado com base na paleta original do Excel em Modo Claro
                      let cellContent: React.ReactNode = display;

                      if (col.key === 'transportadora') {
                        const norm = String(raw || '').toUpperCase().trim();
                        const isSp = norm.includes('SP');
                        const isGo = norm.includes('GO');
                        const isPr = norm.includes('PR');
                        const badgeStyle = isSp
                          ? 'bg-amber-600/90 text-white border-amber-700'
                          : isGo
                          ? 'bg-violet-700/90 text-white border-violet-800'
                          : isPr
                          ? 'bg-sky-700/90 text-white border-sky-800'
                          : (isDark ? 'bg-slate-700 text-slate-100 border-slate-600' : 'bg-slate-800 text-white border-slate-900');

                        cellContent = (
                          <span
                            className={`text-[9px] font-black uppercase px-2 py-0.5 rounded inline-block shadow-xs border ${badgeStyle}`}
                            title={`Unidade / Agência do Usuário: ${display}`}
                          >
                            {display}
                          </span>
                        );
                      } else if (col.key === 'transportadoraCnpj') {
                        const norm = String(raw || '').toUpperCase().trim();
                        const isSp = norm.includes('0002-73') || norm.includes('FILIAL SP');
                        const isGo = norm.includes('0004-35') || norm.includes('FILIAL GO');
                        const isPr = norm.includes('0003-54') || norm.includes('FILIAL PR');

                        const cnpjStr = isSp 
                          ? '36.203.306/0002-73' 
                          : isGo 
                          ? '36.203.306/0004-35'
                          : isPr
                          ? '36.203.306/0003-54'
                          : '36.203.306/0001-92';

                        const branchTag = isSp 
                          ? 'FILIAL SP' 
                          : isGo 
                          ? 'FILIAL GO'
                          : isPr
                          ? 'FILIAL PR'
                          : 'MATRIZ';

                        const currentUf: 'MG' | 'SP' | 'GO' | 'PR' = isSp ? 'SP' : isGo ? 'GO' : isPr ? 'PR' : 'MG';

                        const badgeStyle = isSp
                          ? 'bg-[#ea580c] text-white border-orange-700'
                          : isGo
                          ? 'bg-purple-700 text-white border-purple-800'
                          : isPr
                          ? 'bg-cyan-700 text-white border-cyan-800'
                          : (isDark ? 'bg-emerald-800 text-yellow-300 border-emerald-600' : 'bg-[#005c00] text-yellow-300 border-green-800');

                        const shipmentObj = shipmentByIdMap.get(row.id);

                        cellContent = (
                          <div className="flex flex-col items-center justify-center text-center py-0.5 leading-tight select-text" title={`CNPJ Emissor CT-e: ${cnpjStr}\nFilial: ${branchTag}`}>
                            <span className={`font-mono font-black text-[10px] tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                              {cnpjStr}
                            </span>
                            {onUpdateShipmentData && shipmentObj ? (
                              <select
                                value={currentUf}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  const nextUf = e.target.value as 'MG' | 'SP' | 'GO' | 'PR';
                                  const opt = Object.values(BILLING_BRANCH_OPTIONS).find(o => o.uf === nextUf);
                                  if (!opt) return;
                                  const optCnpjDigits = opt.cnpj.replace(/\D/g, '');
                                  const nextDocs = {
                                    ...(shipmentObj.documents || {}),
                                    cte_issuer_cnpj: optCnpjDigits,
                                    issuer_cnpj: optCnpjDigits,
                                    emitente_cnpj: optCnpjDigits,
                                  };
                                  onUpdateShipmentData(shipmentObj.id, { documents: nextDocs }, { silent: true });
                                  recordFinancialAuditLog({
                                    module: 'control-shipments',
                                    action: 'update',
                                    user: currentUser,
                                    entityLabel: `CT-e ${row.cteHoras} (#${row.id})`,
                                    fieldName: 'Filial / CNPJ Emissor',
                                    previousValue: currentUf,
                                    newValue: `${nextUf} (${opt.cnpj})`,
                                    description: `Alterou CNPJ Emissor / Filial do embarque #${row.id} (CT-e ${row.cteHoras}) de ${currentUf} para ${nextUf} (${opt.cnpj}).`,
                                  });
                                }}
                                title="Alterar CNPJ Emissor / Filial Faturadora (sincroniza automaticamente com 1º e 2º Resultado)"
                                className={`text-[8.5px] font-black uppercase px-1.5 py-0.2 rounded mt-0.5 shadow-xs border cursor-pointer outline-none ${badgeStyle}`}
                              >
                                <option value="MG" className="bg-slate-900 text-white">MATRIZ (MG)</option>
                                <option value="SP" className="bg-slate-900 text-white">FILIAL SP</option>
                                <option value="GO" className="bg-slate-900 text-white">FILIAL GO</option>
                                <option value="PR" className="bg-slate-900 text-white">FILIAL PR</option>
                              </select>
                            ) : (
                              <span className={`text-[8.5px] font-black uppercase px-1.5 py-0.2 rounded mt-0.5 inline-block shadow-xs border ${badgeStyle}`}>
                                {branchTag}
                              </span>
                            )}
                          </div>
                        );
                      } else if (col.key === 'guiaIcms') {
                        const guiaStr = String(raw || '-');
                        const isAntecipada = guiaStr.toUpperCase().includes('ANTECIPADA');
                        const shipmentObj = shipmentByIdMap.get(row.id);

                        cellContent = onUpdateShipmentData && shipmentObj ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const nextVal = !isAntecipada;
                              const nextDocs = {
                                ...(shipmentObj.documents || {}),
                                icms_guia_antecipada: nextVal,
                              };
                              onUpdateShipmentData(shipmentObj.id, { documents: nextDocs }, { silent: true });
                              recordFinancialAuditLog({
                                module: 'control-shipments',
                                action: 'update',
                                user: currentUser,
                                entityLabel: `CT-e ${row.cteHoras} (#${row.id})`,
                                fieldName: 'Guia ICMS',
                                previousValue: isAntecipada ? 'Guia Antecipada' : 'Apuração Filial',
                                newValue: nextVal ? 'Guia Antecipada' : 'Apuração Filial',
                                description: `Alternou Guia ICMS do embarque #${row.id} (CT-e ${row.cteHoras}) para ${nextVal ? 'Guia Antecipada' : 'Apuração Filial'}.`,
                              });
                            }}
                            title="Clique para alternar entre Guia Antecipada e Apuração Filial (sincroniza com 1º e 2º Resultado)"
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase border transition-all cursor-pointer ${
                              isAntecipada
                                ? (isDark ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30' : 'bg-amber-200 text-amber-950 border-amber-600 hover:bg-amber-300')
                                : (isDark ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40 hover:bg-indigo-500/25' : 'bg-white/80 text-slate-900 border-slate-500 hover:bg-white')
                            }`}
                          >
                            {guiaStr}
                          </button>
                        ) : (
                          <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase border inline-block ${
                            isAntecipada
                              ? (isDark ? 'bg-amber-500/20 text-amber-300 border-amber-500/50' : 'bg-amber-200 text-amber-950 border-amber-600')
                              : (isDark ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40' : 'bg-white/80 text-slate-900 border-slate-500')
                          }`}>
                            {guiaStr}
                          </span>
                        );
                      } else if (!isDark) {
                        const normStr = String(raw || '').toUpperCase().trim();
                        const isTranscunha = normStr.includes('TRANSCUNHA');
                        const isRafael = normStr.includes('AGENCIA') || normStr.includes('RAFAEL');
                        const isFilialSp = normStr.includes('FILIAL SP');

                        if (isTranscunha) {
                          cellContent = (
                            <span className="bg-[#005c00] text-yellow-300 font-black px-1.5 py-0.5 rounded inline-block shadow-xs border border-green-800">
                              {display}
                            </span>
                          );
                        } else if (isRafael) {
                          cellContent = (
                            <span className="bg-[#e2d308] text-black font-black px-1.5 py-0.5 rounded inline-block shadow-xs border border-yellow-600">
                              {display}
                            </span>
                          );
                        } else if (isFilialSp) {
                          cellContent = (
                            <span className="bg-[#ea580c] text-white font-black px-1.5 py-0.5 rounded inline-block shadow-xs border border-orange-700">
                              {display}
                            </span>
                          );
                        } else if (col.key === 'jaFaturado') {
                          const groupInfo =
                            row.invoiceCtesCount && row.invoiceCtesCount > 1
                              ? ` • Fatura agrupada (${row.invoiceCtesCount} CT-es)`
                              : '';
                          cellContent = normStr === 'SIM' ? (
                            <span
                              className="bg-[#ffff00] text-black font-black px-1.5 py-0.5 rounded border border-yellow-600 shadow-xs inline-block whitespace-nowrap"
                              title={row.invoiceNumber ? `Faturado • ${row.invoiceNumber}${groupInfo}` : 'Faturado em Contas a Receber'}
                            >
                              SIM
                            </span>
                          ) : (
                            <span className="text-red-700 font-black whitespace-nowrap">NÃO</span>
                          );
                        } else if (col.key === 'statusRecebimento') {
                          cellContent = normStr === 'RECEBIDO' ? (
                            <span className="bg-[#d946ef] text-white font-black px-1.5 py-0.5 rounded shadow-xs inline-block">
                              RECEBIDO
                            </span>
                          ) : normStr === 'VENCIDO' ? (
                            <span className="bg-red-600 text-white font-black px-1.5 py-0.5 rounded border border-red-800 shadow-xs inline-block">
                              VENCIDO
                            </span>
                          ) : (
                            <span className="bg-[#f59e0b] text-black font-black px-1.5 py-0.5 rounded shadow-xs inline-block">
                              A RECEBER
                            </span>
                          );
                        } else if (col.key === 'matrizFilial') {
                          cellContent = normStr === 'MATRIZ' ? (
                            <span className="font-black italic underline text-black">MATRIZ</span>
                          ) : (
                            <span className="font-black italic underline text-blue-950">FILIAL</span>
                          );
                        } else if (col.key === 'cadastro') {
                          cellContent = normStr === 'LIBERADO' ? (
                            <span className="text-emerald-950 font-black italic underline bg-emerald-200/70 px-1.5 py-0.5 rounded border border-emerald-500/40 shadow-xs">
                              LIBERADO
                            </span>
                          ) : (
                            <span className="text-red-700 font-black">{display}</span>
                          );
                        } else if (col.key === 'liberacao') {
                          cellContent = display && display !== '-' ? (
                            <span className="font-mono text-emerald-950 font-black bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-400 shadow-xs inline-block">
                              {display}
                            </span>
                          ) : (
                            <span className="text-slate-500 font-bold">-</span>
                          );
                        } else if (['icms', 'debitoPisCofins', 'creditoPisCofins', 'patronal4', 'inssSestSenat', 'totalQuebra', 'valorQuebraCiot', 'custoFinanceiro'].includes(col.key as string)) {
                          cellContent = (
                            <span className="text-red-700 font-black drop-shadow-[0_1px_1px_rgba(255,255,255,0.4)]">
                              {display}
                            </span>
                          );
                        } else if (col.key === 'freteBrutoEmpresa' || col.key === 'valorFreteMotorista') {
                          const numV = typeof raw === 'number' ? raw : 0;
                          cellContent = numV > 8000 ? (
                            <span className="text-yellow-300 font-black drop-shadow-[0_1px_1px_rgba(0,0,0,0.95)] bg-slate-900/50 px-1.5 py-0.5 rounded inline-block">
                              {display}
                            </span>
                          ) : (
                            <span className="text-black font-black">{display}</span>
                          );
                        } else if (display.startsWith('-')) {
                          cellContent = <span className="text-red-700 font-black">{display}</span>;
                        } else {
                          cellContent = <span className="text-black font-bold">{display}</span>;
                        }
                      } else {
                        // Dark mode
                        const darkNormStr = String(display || '').toUpperCase().trim();
                        if (col.key === 'jaFaturado') {
                          const groupInfo =
                            row.invoiceCtesCount && row.invoiceCtesCount > 1
                              ? ` • Fatura agrupada (${row.invoiceCtesCount} CT-es)`
                              : '';
                          cellContent = darkNormStr === 'SIM' ? (
                            <span
                              className="bg-emerald-500/20 text-emerald-300 font-black px-1.5 py-0.5 rounded border border-emerald-500/40 inline-block whitespace-nowrap"
                              title={row.invoiceNumber ? `Faturado • ${row.invoiceNumber}${groupInfo}` : 'Faturado em Contas a Receber'}
                            >
                              SIM
                            </span>
                          ) : (
                            <span className="text-rose-400 font-bold whitespace-nowrap">NÃO</span>
                          );
                        } else if (col.key === 'statusRecebimento') {
                          cellContent = darkNormStr === 'RECEBIDO' ? (
                            <span className="bg-emerald-500/20 text-emerald-300 font-black px-1.5 py-0.5 rounded border border-emerald-500/40 inline-block">
                              RECEBIDO
                            </span>
                          ) : darkNormStr === 'VENCIDO' ? (
                            <span className="bg-rose-500/25 text-rose-300 font-black px-1.5 py-0.5 rounded border border-rose-500/50 inline-block">
                              VENCIDO
                            </span>
                          ) : (
                            <span className="bg-amber-500/20 text-amber-300 font-black px-1.5 py-0.5 rounded border border-amber-500/40 inline-block">
                              A RECEBER
                            </span>
                          );
                        } else if (col.key === 'liberacao') {
                          cellContent = display && display !== '-' ? (
                            <span className="font-mono text-emerald-300 font-bold bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-700/60 shadow-xs inline-block">
                              {display}
                            </span>
                          ) : (
                            <span className="text-slate-500">-</span>
                          );
                        } else {
                          cellContent = (
                            <span className={col.type === 'currency' ? 'text-amber-300 font-medium' : ''}>
                              {display}
                            </span>
                          );
                        }
                      }

                      return (
                        <td 
                          key={col.key}
                          data-cell-coord={cellCoord}
                          onClick={handleCellClick}
                          className={`px-2 py-1 border-r ${borderCol} cursor-pointer select-none ${cellFocusRing} ${isSelected ? 'relative z-10' : ''} ${textAlignClass}`}
                        >
                          {cellContent}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {hasMoreRows && (
                <tr className={isDark ? 'bg-slate-950/80' : 'bg-[#002b52]/95'}>
                  <td
                    colSpan={SPREADSHEET_COLUMNS.length + 1}
                    className={`py-2.5 px-3 font-sans border-t ${isDark ? 'border-slate-800' : 'border-black/40'}`}
                  >
                    <div className="sticky left-3 inline-flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleLoadMoreRows}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer shadow-sm active:scale-95 ${
                          isDark
                            ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/30'
                            : 'bg-yellow-400 hover:bg-yellow-300 text-slate-950 border border-black/30'
                        }`}
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>Exibir mais (+{nextBatchSize})</span>
                      </button>
                      <span className={`text-[11px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-200'}`}>
                        Exibindo <strong className={isDark ? 'text-white' : 'text-yellow-300'}>{visibleRows.length}</strong> de{' '}
                        <strong className={isDark ? 'text-white' : 'text-yellow-300'}>{filteredRows.length}</strong> embarques • Restam {remainingRowsCount}
                      </span>
                    </div>
                  </td>
                </tr>
              )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* Rodapé com Paginação Progressiva (20 em 20) — Filtros e Totais operam sobre 100% do período */}
      <div className={`${isDark ? 'bg-slate-950 border-slate-800 text-slate-400' : 'bg-[#002b52] border-t-2 border-black text-white'} px-4 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0 select-none text-xs`}>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={isDark ? 'text-slate-400' : 'text-slate-100 font-bold'}>
            {hasMoreRows ? (
              <>
                Exibindo <span className={`font-black ${isDark ? 'text-white' : 'text-yellow-300'}`}>{visibleRows.length}</span> de{' '}
                <span className={`font-black ${isDark ? 'text-white' : 'text-yellow-300'}`}>{filteredRows.length}</span> embarques
              </>
            ) : (
              <>
                Exibindo todos os <span className={`font-black ${isDark ? 'text-white' : 'text-yellow-300'}`}>{filteredRows.length}</span> embarques
              </>
            )}
            {filteredRows.length !== mappedRows.length && (
              <span className={isDark ? 'text-slate-500 font-normal' : 'text-slate-300 font-normal'}> (de {mappedRows.length} no histórico)</span>
            )}
          </span>
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
            isDark ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300' : 'bg-white/20 border-white/40 text-white'
          }`}>
            {periodFilter === 'semana' && '📆 Semana'}
            {periodFilter === 'hoje' && '📅 Dia'}
            {periodFilter === 'mes' && '🗓️ Mensal'}
            {periodFilter === 'mes_anterior' && '⏮️ Mês Anterior'}
            {periodFilter === 'ano' && '📊 Ano'}
            {periodFilter === 'personalizado' && '⚙️ Personalizado'}
            {periodFilter === 'todos' && '🌐 Todos'}
          </span>
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium ${isDark ? 'text-slate-400' : 'text-slate-200'}`}
            title="Os filtros globais, filtros por coluna, ordenação, KPIs, totais e exportação consideram 100% dos embarques do período selecionado."
          >
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            Filtros e totais consultam 100% do período
          </span>
        </div>

        <div className="flex items-center gap-2">
          {hasMoreRows ? (
            <>
              <button
                type="button"
                onClick={handleLoadMoreRows}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer shadow-xs active:scale-95 ${
                  isDark
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/25'
                    : 'bg-yellow-400 hover:bg-yellow-300 text-slate-950 border border-black/30'
                }`}
                title={`Carregar mais ${nextBatchSize} linhas na tabela`}
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Exibir mais (+{nextBatchSize})</span>
              </button>
              {remainingRowsCount > ROWS_PAGE_SIZE && (
                <button
                  type="button"
                  onClick={handleShowAllRows}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                    isDark
                      ? 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
                      : 'bg-white/10 hover:bg-white/20 text-white border-white/30'
                  }`}
                  title={`Exibir todos os ${filteredRows.length} embarques do período de uma vez`}
                >
                  <span>Exibir todos ({filteredRows.length})</span>
                </button>
              )}
            </>
          ) : (
            filteredRows.length > ROWS_PAGE_SIZE && (
              <button
                type="button"
                onClick={handleCollapseRows}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border ${
                  isDark
                    ? 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/30'
                }`}
                title="Voltar a exibir apenas as primeiras 20 linhas"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Recolher para {ROWS_PAGE_SIZE}</span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
  };

  return (
    <div className="space-y-3">
      {/* Toast de Notificação */}
      {notification && (
        <div className={`p-2.5 rounded-2xl border flex items-center justify-between text-xs font-semibold shadow-sm ${
          notification.type === 'success' 
            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-200' 
            : notification.type === 'info'
            ? 'bg-blue-500/15 border-blue-500/30 text-blue-700 dark:text-blue-200'
            : 'bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-200'
        }`}>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{notification.message}</span>
          </div>
          <button onClick={() => setNotification(null)} className="opacity-70 hover:opacity-100 text-slate-500">✕</button>
        </div>
      )}

      {/* PAINEL SUPERIOR DA CONTROLADORIA */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-3.5 space-y-3">
        {/* LINHA 1: TÍTULO & AÇÕES */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/30 shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Controladoria & Planilha de Embarques
                </h2>
                <span
                  className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold"
                  title={onlyWithCte ? `${totalCtesEmitidos} CT-es ativos emitidos em ${mappedRows.length} embarques (inclui viagens com múltiplos CT-es)` : `${mappedRows.length} embarques mapeados`}
                >
                  {onlyWithCte
                    ? `${totalCtesEmitidos} CT-es${totalCtesEmitidos !== mappedRows.length ? ` (${mappedRows.length} viag.)` : ''}`
                    : `${mappedRows.length} Embarques Mapeados`}
                </span>

                {/* BOTÃO DA CONTROLADORIA FISCAL */}
                <button
                  type="button"
                  onClick={() => onNavigateToFiscal ? onNavigateToFiscal() : setIsFiscalModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white shadow-sm shadow-indigo-600/30 transition-all cursor-pointer active:scale-95"
                  title="Abrir Controladoria Fiscal (Apólices de Seguro, Certidões e Validades)"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-200" />
                  <span>Controladoria Fiscal</span>
                  {fiscalUrgentCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                      {fiscalUrgentCount}
                    </span>
                  )}
                </button>

                <FinancialAuditLogButton module="control-shipments" users={users} />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Integração nativa com 61 colunas sincronizadas em tempo real com as tabelas de embarques e fretes.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* BOTÃO MODO CLARO / ESCURO INDEPENDENTE (MODO NORMAL) */}
            <button
              type="button"
              onClick={toggleSheetTheme}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border shadow-xs ${
                isSheetDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700 hover:border-amber-400/50 shadow-slate-900/30'
                  : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300 hover:border-indigo-400'
              }`}
              title={isSheetDark ? "Alternar planilha para Modo Claro (Paleta Original do Excel)" : "Alternar planilha para Modo Escuro (Navy)"}
            >
              {isSheetDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-600" />}
              <span>{isSheetDark ? "Modo Claro (Excel)" : "Modo Escuro (Navy)"}</span>
            </button>

            {/* GRUPO DE ALINHAMENTO DAS LINHAS DA PLANILHA (ESQUERDA, CENTRALIZAR, DIREITA) */}
            <div 
              className={`inline-flex items-center rounded-xl p-0.5 border shadow-xs ${
                isSheetDark 
                  ? 'bg-slate-800/90 border-slate-700 text-slate-300' 
                  : 'bg-slate-100 border-slate-300 text-slate-700'
              }`}
              role="group"
              aria-label="Alinhamento das linhas da planilha"
              title="Alinhamento das linhas da planilha"
            >
              <button
                type="button"
                onClick={() => handleAlignmentChange('left')}
                className={`p-1.5 rounded-lg text-xs transition-all cursor-pointer flex items-center justify-center ${
                  tableAlignment === 'left'
                    ? (isSheetDark 
                        ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400 font-bold' 
                        : 'bg-white text-indigo-700 shadow-sm border border-slate-300 font-bold')
                    : (isSheetDark 
                        ? 'hover:text-white hover:bg-slate-700/80 text-slate-400' 
                        : 'hover:text-slate-900 hover:bg-slate-200/80 text-slate-600')
                }`}
                title="Alinhar à Esquerda"
              >
                <AlignLeft className="w-4 h-4" />
                <span className="sr-only">Alinhar à Esquerda</span>
              </button>

              <button
                type="button"
                onClick={() => handleAlignmentChange('center')}
                className={`p-1.5 rounded-lg text-xs transition-all cursor-pointer flex items-center justify-center ${
                  tableAlignment === 'center'
                    ? (isSheetDark 
                        ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400 font-bold' 
                        : 'bg-white text-indigo-700 shadow-sm border border-slate-300 font-bold')
                    : (isSheetDark 
                        ? 'hover:text-white hover:bg-slate-700/80 text-slate-400' 
                        : 'hover:text-slate-900 hover:bg-slate-200/80 text-slate-600')
                }`}
                title="Centralizar (Padrão)"
              >
                <AlignCenter className="w-4 h-4" />
                <span className="sr-only">Centralizar</span>
              </button>

              <button
                type="button"
                onClick={() => handleAlignmentChange('right')}
                className={`p-1.5 rounded-lg text-xs transition-all cursor-pointer flex items-center justify-center ${
                  tableAlignment === 'right'
                    ? (isSheetDark 
                        ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400 font-bold' 
                        : 'bg-white text-indigo-700 shadow-sm border border-slate-300 font-bold')
                    : (isSheetDark 
                        ? 'hover:text-white hover:bg-slate-700/80 text-slate-400' 
                        : 'hover:text-slate-900 hover:bg-slate-200/80 text-slate-600')
                }`}
                title="Alinhar à Direita"
              >
                <AlignRight className="w-4 h-4" />
                <span className="sr-only">Alinhar à Direita</span>
              </button>
            </div>

            <button
              onClick={() => {
                setIsWindowOpen(true);
                setWindowMode('fullscreen');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/25 transition-all cursor-pointer active:scale-95"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Maximizar</span>
            </button>

            <button
              onClick={handleExportExcel}
              disabled={isExporting}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
            >
              {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{isExporting ? 'Exportando...' : 'Exportar Excel'}</span>
            </button>
          </div>
        </div>

        {/* LINHA 2: CARDS DE KPIS */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2 bg-slate-50 dark:bg-slate-950/70 p-2 sm:p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800/80">
          <div className="relative px-2.5 py-1 pr-7 border-r border-slate-200 dark:border-slate-800/80">
            <CalcInfoTooltip
              title="Frete Bruto Empresa"
              formula="Σ Frete Bruto Empresa dos Embarques Filtrados na Planilha"
              placement="top-right"
              items={[
                { label: 'CT-es Ativos', value: `${filteredCtesCount} CT-e(s)`, sign: 'info', highlight: 'cyan' },
                { label: 'Viagens Filtradas', value: `${filteredRows.length} viagem(ns)`, sign: 'info', highlight: 'slate' },
                { label: 'Peso Total', value: `${totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t`, sign: 'info', highlight: 'indigo' },
                { label: 'Total Frete Bruto', value: formatCurrency(totalFreteEmpresa), sign: '=', highlight: 'emerald' },
              ]}
              description="Soma do valor bruto cobrado do cliente (CT-e) de todas as linhas exibidas pelos filtros ativos na Planilha de Embarques."
            />
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Frete Bruto Empresa</span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white">{formatCurrency(totalFreteEmpresa)}</span>
              <span
                className="text-[10px] text-slate-500 dark:text-slate-400 truncate"
                title={`${filteredCtesCount} CT-es ativos em ${filteredRows.length} viagens • ${totalTonnage.toFixed(2)} t`}
              >
                ({filteredCtesCount > 0 ? `${filteredCtesCount} CT-es${filteredCtesCount !== filteredRows.length ? ` • ${filteredRows.length} viag.` : ''}` : `${filteredRows.length} viag.`} • {totalTonnage.toFixed(0)}t)
              </span>
            </div>
          </div>

          <div className="relative px-2.5 py-1 pr-7 border-r border-slate-200 dark:border-slate-800/80">
            <CalcInfoTooltip
              title="Custo Motorista"
              formula="Σ Frete Motorista dos Embarques Filtrados | % = (Custo ÷ Frete Bruto) × 100"
              placement="top-right"
              items={[
                { label: 'Custo Motorista', value: formatCurrency(totalFreteMotorista), sign: '=', highlight: 'rose' },
                {
                  label: '% sobre Frete Bruto',
                  value: `${totalFreteEmpresa > 0 ? ((totalFreteMotorista / totalFreteEmpresa) * 100).toFixed(1) : '0.0'}%`,
                  sign: 'info',
                  highlight: 'amber',
                },
              ]}
              description="Total contratado para pagamento aos motoristas/transportadores nas viagens filtradas, com percentual de comprometimento sobre o faturamento bruto."
            />
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Custo Motorista</span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-sm sm:text-base font-black text-rose-600 dark:text-rose-400">{formatCurrency(totalFreteMotorista)}</span>
              <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">
                ({totalFreteEmpresa > 0 ? ((totalFreteMotorista / totalFreteEmpresa) * 100).toFixed(1) : 0}%)
              </span>
            </div>
          </div>

          <div className="relative px-2.5 py-1 pr-7 border-r border-slate-200 dark:border-slate-800/80">
            <CalcInfoTooltip
              title="Margem Retida (Bruta)"
              formula="Frete Bruto Empresa − Custo Motorista"
              placement="top-right"
              items={[
                { label: 'Frete Bruto Empresa', value: formatCurrency(totalFreteEmpresa), sign: '+', highlight: 'cyan' },
                { label: 'Custo Motorista', value: formatCurrency(totalFreteMotorista), sign: '-', highlight: 'rose' },
                { label: `Margem Retida (${margemPercent.toFixed(1)}%)`, value: formatCurrency(margemBruta), sign: '=', highlight: 'emerald' },
              ]}
              description="Spread bruto retido pela transportadora antes da dedução de impostos, pedágios, seguros, GR e comissões."
            />
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Margem Retida</span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400">{formatCurrency(margemBruta)}</span>
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">({margemPercent.toFixed(1)}%)</span>
            </div>
          </div>

          <div className="relative px-2.5 py-1 pr-7 border-r border-slate-200 dark:border-slate-800/80">
            <CalcInfoTooltip
              title="Acertos Motoristas"
              formula="Σ Adiantamentos (PIX) e Σ Saldos Líquidos das Viagens Filtradas"
              placement="top-right"
              items={[
                { label: 'Adiantamentos (Ad)', value: formatCurrency(totalAdiantamentos), sign: '+', highlight: 'cyan' },
                { label: 'Saldos (Sld)', value: formatCurrency(totalSaldos), sign: '+', highlight: 'indigo' },
                { label: 'Total Acertos Líquidos', value: formatCurrency(totalAdiantamentos + totalSaldos), sign: '=', highlight: 'emerald' },
              ]}
              description="Soma líquida dos repasses de adiantamento e saldo devidos aos motoristas (já descontados pedágio direto, INSS/SEST-SENAT PF e retenções)."
            />
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Acertos Motoristas</span>
            <div className="flex items-center justify-between text-xs font-mono font-bold mt-0.5 gap-1">
              <span className="text-blue-600 dark:text-blue-400 truncate" title="Adiantamentos">Ad: {formatCurrency(totalAdiantamentos)}</span>
              <span className="text-indigo-600 dark:text-indigo-400 truncate" title="Saldos">Sld: {formatCurrency(totalSaldos)}</span>
            </div>
          </div>

          {/* CARD VENCIDOS ACUMULADO (SEMPRE INCLUI TÍTULOS VENCIDOS DE ANOS ANTERIORES EM ABERTO) */}
          <button
            type="button"
            onClick={handleToggleOverdueFilter}
            className={`relative px-2.5 py-1 pr-7 rounded-lg text-left transition-all cursor-pointer ${
              isOverdueFilterActive
                ? 'bg-rose-500/15 ring-1 ring-rose-500/60'
                : 'hover:bg-rose-500/10'
            }`}
            title={
              effectiveOverdueSummary.priorYearsCount > 0
                ? `Títulos vencidos em aberto acumulados (inclui ${effectiveOverdueSummary.priorYearsCount} título(s) de anos anteriores totalizando ${formatCurrency(effectiveOverdueSummary.priorYearsAmount)}): ${effectiveOverdueSummary.priorYearsTitles.map(t => `${t.invoiceNumber} (${formatDatePtBr(t.dueDate)}) ${formatCurrency(t.amount)}`).join(' | ')}. Clique para filtrar VENCIDO na planilha.`
                : 'Títulos vencidos em aberto acumulados até o período selecionado. Clique para filtrar VENCIDO na planilha.'
            }
          >
            <CalcInfoTooltip
              title="Vencidos Acumulados"
              formula="Σ Títulos Vencidos do Período + Títulos Vencidos de Anos Anteriores em Aberto"
              placement="top-right"
              items={[
                ...(effectiveOverdueSummary.priorYearsCount > 0
                  ? [
                      {
                        label: `Anos Anteriores (${effectiveOverdueSummary.priorYearsCount} tít.)`,
                        value: formatCurrency(effectiveOverdueSummary.priorYearsAmount),
                        sign: '+' as const,
                        highlight: 'amber' as const,
                      },
                      {
                        label: `Período Atual (${effectiveOverdueSummary.count - effectiveOverdueSummary.priorYearsCount} tít.)`,
                        value: formatCurrency(effectiveOverdueSummary.amount - effectiveOverdueSummary.priorYearsAmount),
                        sign: '+' as const,
                        highlight: 'rose' as const,
                      },
                    ]
                  : []),
                {
                  label: `Total Vencido (${effectiveOverdueSummary.count} tít.)`,
                  value: formatCurrency(effectiveOverdueSummary.amount),
                  sign: '=',
                  highlight: 'rose',
                },
              ]}
              description="Espelho exato do card Vencidos do Financeiro: inclui todos os títulos vencidos ainda não recebidos, inclusive de anos anteriores."
            />
            <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider flex items-center gap-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500"></span>
              <span>Vencidos</span>
              {isOverdueFilterActive && (
                <span className="ml-auto px-1.5 py-0 rounded bg-rose-500 text-white text-[9px] font-black">
                  FILTRO ATIVO
                </span>
              )}
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5 flex-wrap">
              <span className="text-sm sm:text-base font-black text-rose-600 dark:text-rose-400">
                {formatCurrency(effectiveOverdueSummary.amount)}
              </span>
              <span className="text-[10px] font-bold text-rose-500/90 dark:text-rose-300/90 whitespace-nowrap">
                {effectiveOverdueSummary.count} {effectiveOverdueSummary.count === 1 ? 'título' : 'títulos'}
                {effectiveOverdueSummary.priorYearsCount > 0 && (
                  <span className="text-rose-400/90 font-semibold">
                    {' '}• +{effectiveOverdueSummary.priorYearsCount} ano ant.
                  </span>
                )}
              </span>
            </div>
          </button>
        </div>

        {/* DETALHAMENTO DOS TÍTULOS VENCIDOS DE ANOS ANTERIORES EM ABERTO (QUANDO FILTRO VENCIDO ATIVO) */}
        {isOverdueFilterActive && effectiveOverdueSummary.priorYearsTitles.length > 0 && (
          <div className="px-3 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-rose-700 dark:text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              <span className="font-bold">
                Vencidos de anos anteriores ainda em aberto ({effectiveOverdueSummary.priorYearsCount} {effectiveOverdueSummary.priorYearsCount === 1 ? 'título' : 'títulos'} • {formatCurrency(effectiveOverdueSummary.priorYearsAmount)}):
              </span>
              {effectiveOverdueSummary.priorYearsTitles.map(t => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/30 font-mono text-[11px] font-bold text-rose-800 dark:text-rose-100"
                >
                  <span>{t.invoiceNumber}</span>
                  <span className="opacity-70">•</span>
                  <span>Venc. {formatDatePtBr(t.dueDate)}</span>
                  <span className="opacity-70">•</span>
                  <span className="font-sans truncate max-w-[180px]" title={t.clientName}>{t.clientName}</span>
                  <span className="opacity-70">•</span>
                  <span>{formatCurrency(t.amount)}</span>
                </span>
              ))}
            </div>
            {onNavigateToReceivables && (
              <button
                type="button"
                onClick={onNavigateToReceivables}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors cursor-pointer shrink-0"
              >
                Abrir em Contas a Receber →
              </button>
            )}
          </div>
        )}

        {/* LINHA 3: BARRA DE FILTROS & PERÍODOS */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800/60">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Pesquisar em todas as colunas..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* FILTRO RÁPIDO: APENAS COM CT-E */}
            <button
              type="button"
              onClick={() => setOnlyWithCte(prev => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                onlyWithCte
                  ? 'bg-blue-600/20 text-blue-300 border border-blue-500/60 shadow-sm shadow-blue-500/25 ring-1 ring-blue-500/40'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:border-slate-400'
              }`}
              title={onlyWithCte ? 'Mostrando apenas embarques com CT-e emitido (clique para ver todos)' : 'Mostrando todos os embarques (clique para filtrar apenas com CT-e)'}
            >
              <FileText className="w-3.5 h-3.5 text-blue-400" />
              <span>Apenas com CT-e</span>
              <span 
                className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                  onlyWithCte 
                    ? 'bg-blue-500 text-white shadow-sm' 
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
                title={`${filteredCtesCount} CT-es ativos (${filteredWithCteCount} viagens) no período/filtros atuais • ${totalCtesEmitidos} CT-es (${totalComCte} viagens) no total geral`}
              >
                {filteredCtesCount} / {totalCtesEmitidos}
              </span>
            </button>

            <button
              onClick={() => setShowFilterRow(prev => !prev)}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                showFilterRow
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{showFilterRow ? 'Filtros em Coluna' : 'Exibir Filtros'}</span>
            </button>

            {/* SELETOR DE PERÍODO PADRONIZADO */}
            <PeriodFilterBar
              variant="compact"
              includeAll
              value={periodFilter}
              onChange={setPeriodFilter}
              customStartDate={customStartDate}
              customEndDate={customEndDate}
              onCustomStartChange={setCustomStartDate}
              onCustomEndChange={setCustomEndDate}
              extraRight={
                <select
                  value={dateFilterBasis}
                  onChange={(e) => setDateFilterBasis(e.target.value as any)}
                  className="px-2.5 py-1 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none cursor-pointer font-semibold"
                  title="Critério de Data"
                >
                  <option value="smart">CT-e ou Embarque</option>
                  <option value="emission">Emissão CT-e</option>
                  <option value="boarding">Data Embarque</option>
                </select>
              }
            />

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none cursor-pointer focus:border-indigo-500 font-medium"
            >
              <option value="all" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Status: Todos (Ativos)</option>
              <option value="CARREGADO" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Carregado</option>
              <option value="Ag. Carregamento" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Ag. Carregamento</option>
              <option value="Em Viagem" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Em Viagem</option>
              <option value="Ag. Descarga" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Ag. Descarga</option>
              <option value="Finalizado" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Finalizado</option>
              <option value="Cancelado" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Cancelado</option>
            </select>

            <select
              value={saldoFilter}
              onChange={(e) => setSaldoFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none cursor-pointer focus:border-indigo-500 font-medium"
            >
              <option value="all" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Saldo: Todos</option>
              <option value="PAGO" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Pago</option>
              <option value="PENDENTE" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Pendente</option>
            </select>

            {/* Filtro 1: Transportadora (Filtro por Usuário / Operação) */}
            <select
              value={columnFilters['transportadora']?.[0] || 'all'}
              onChange={(e) => {
                const v = e.target.value;
                setColumnFilters(prev => {
                  if (v === 'all') {
                    const next = { ...prev };
                    delete next['transportadora'];
                    return next;
                  }
                  return { ...prev, transportadora: [v] };
                });
              }}
              className="px-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none cursor-pointer focus:border-indigo-500 font-medium"
              title="Transportadora (Filtro por Usuário / Operação — preserva vínculo de agências e comissões)"
            >
              <option value="all" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Transportadora (Usuário): Todas</option>
              <option value="MATRIZ (MG)" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Matriz (MG)</option>
              <option value="FILIAL SP (AG. SP)" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Filial SP (Ag. SP)</option>
              <option value="FILIAL GO (AG. GO)" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Filial GO (Ag. GO)</option>
              <option value="FILIAL PR (AG. PR)" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Filial PR (Ag. PR)</option>
            </select>

            {/* Filtro 2: Transportadora (Filtro por CNPJ Emissor do CT-e) */}
            <select
              value={columnFilters['transportadoraCnpj']?.[0] || 'all'}
              onChange={(e) => {
                const v = e.target.value;
                setColumnFilters(prev => {
                  if (v === 'all') {
                    const next = { ...prev };
                    delete next['transportadoraCnpj'];
                    return next;
                  }
                  return { ...prev, transportadoraCnpj: [v] };
                });
              }}
              className="px-3 py-1.5 rounded-xl text-xs border border-indigo-400/60 dark:border-indigo-500/50 bg-indigo-50/40 dark:bg-indigo-950/40 text-slate-900 dark:text-indigo-100 outline-none cursor-pointer focus:border-indigo-500 font-bold"
              title="Transportadora (Filtro por CNPJ Emissor do CT-e — isola exclusivamente CT-es e impostos daquele CNPJ)"
            >
              <option value="all" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">Transportadora (CNPJ): Todos</option>
              <option value="36.203.306/0001-92 - MATRIZ" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">36.203.306/0001-92 - Matriz (MG)</option>
              <option value="36.203.306/0002-73 - FILIAL SP" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">36.203.306/0002-73 - Filial SP</option>
              <option value="36.203.306/0004-35 - FILIAL GO" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">36.203.306/0004-35 - Filial GO</option>
              <option value="36.203.306/0003-54 - FILIAL PR" className="bg-slate-900 text-slate-100 dark:bg-slate-900 dark:text-slate-100">36.203.306/0003-54 - Filial PR</option>
            </select>

            {/* Alternador Rápido de Ordem do CT-e (Crescente / Decrescente) */}
            <button
              type="button"
              onClick={() => handleSort('cteHoras')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border font-bold transition-all cursor-pointer shadow-xs active:scale-95 ${
                sortConfig?.key === 'cteHoras'
                  ? 'bg-indigo-600/15 border-indigo-500/50 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-600/25 ring-1 ring-indigo-500/30'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-400'
              }`}
              title="Clique para alternar a ordenação das linhas por número de CT-e (Crescente ou Decrescente)"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span>
                CT-e: {sortConfig?.key === 'cteHoras' && sortConfig.direction === 'asc' ? 'Crescente (▲)' : 'Decrescente (▼)'}
              </span>
            </button>

            {/* Indicador de Auditoria de Sincronia (Planilha × Resultados Financeiros) */}
            <FinancialParityBanner
              report={parityReport}
              contextLabel="Planilha × Resultados"
              hasActiveExtraFilters={activeColumnFiltersCount > 0 || statusFilter !== 'all' || saldoFilter !== 'all' || Boolean(searchTerm.trim())}
            />

            {activeColumnFiltersCount > 0 && (
              <button
                onClick={handleClearAllFilters}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500 text-rose-600 dark:text-rose-300 hover:text-white border border-rose-500/30 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpar ({activeColumnFiltersCount})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ÁREA DA TABELA NO MODO NORMAL */}
      <div className={`h-[680px] flex flex-col rounded-2xl border shadow-sm overflow-hidden ${
        isSheetDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
      }`}>
        {renderTable()}
      </div>

      {/* MODAL MAXIMIZADO / FULLSCREEN (PORTAL) */}
      {isWindowOpen && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999999] bg-slate-950/80 backdrop-blur-sm flex p-0">
          <div className={`w-screen h-screen flex flex-col overflow-hidden ${
            isSheetDark ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-900'
          }`}>
            <div className={`px-4 py-2.5 border-b flex items-center justify-between gap-4 select-none shrink-0 ${
              isSheetDark 
                ? 'bg-slate-950 border-indigo-500/40 text-white' 
                : 'bg-white border-slate-200 text-slate-900 shadow-xs'
            }`}>
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                <span className="font-bold text-sm">Controladoria & Planilha de Embarques (Tela Cheia)</span>
                <span className={`text-xs ${isSheetDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {hasMoreRows ? `(Exibindo ${visibleRows.length} de ${filteredRows.length} embarques)` : `(${filteredRows.length} embarques)`}
                </span>
                <span className={`ml-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  isSheetDark 
                    ? 'bg-slate-800 border-slate-700 text-slate-300' 
                    : 'bg-[#002b52] border-black/40 text-yellow-300'
                }`}>
                  {isSheetDark ? '🌙 Modo Escuro' : '📊 Paleta Excel'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <FinancialAuditLogButton module="control-shipments" users={users} variant="compact" />
                {/* BOTÃO CONTROLADORIA FISCAL (TELA CHEIA) */}
                <button
                  type="button"
                  onClick={() => setIsFiscalModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition-all cursor-pointer"
                  title="Abrir Controladoria Fiscal"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-200" />
                  <span>Controladoria Fiscal</span>
                  {fiscalUrgentCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                      {fiscalUrgentCount}
                    </span>
                  )}
                </button>

                {/* BOTÃO MODO CLARO / ESCURO INDEPENDENTE (TELA CHEIA) */}
                <button
                  type="button"
                  onClick={toggleSheetTheme}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border shadow-xs ${
                    isSheetDark
                      ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700 hover:border-amber-400/50'
                      : 'bg-[#002b52] hover:bg-[#001f3d] text-white border-black/50 hover:border-yellow-400'
                  }`}
                  title={isSheetDark ? "Alternar planilha para Modo Claro (Paleta Original do Excel)" : "Alternar planilha para Modo Escuro (Navy)"}
                >
                  {isSheetDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-400" />}
                  <span>{isSheetDark ? "Modo Claro (Excel)" : "Modo Escuro (Navy)"}</span>
                </button>

                {/* GRUPO DE ALINHAMENTO DAS LINHAS DA PLANILHA (TELA CHEIA) */}
                <div 
                  className={`inline-flex items-center rounded-lg p-0.5 border shadow-xs ${
                    isSheetDark 
                      ? 'bg-slate-900 border-slate-700 text-slate-300' 
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                  role="group"
                  aria-label="Alinhamento das linhas da planilha"
                  title="Alinhamento das linhas da planilha"
                >
                  <button
                    type="button"
                    onClick={() => handleAlignmentChange('left')}
                    className={`p-1 rounded text-xs transition-all cursor-pointer flex items-center justify-center ${
                      tableAlignment === 'left'
                        ? (isSheetDark ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400' : 'bg-slate-100 text-indigo-700 shadow-sm border border-slate-300 font-bold')
                        : (isSheetDark ? 'hover:text-white hover:bg-slate-800 text-slate-400' : 'hover:text-slate-900 hover:bg-slate-200 text-slate-600')
                    }`}
                    title="Alinhar à Esquerda"
                  >
                    <AlignLeft className="w-3.5 h-3.5" />
                    <span className="sr-only">Alinhar à Esquerda</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleAlignmentChange('center')}
                    className={`p-1 rounded text-xs transition-all cursor-pointer flex items-center justify-center ${
                      tableAlignment === 'center'
                        ? (isSheetDark ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400' : 'bg-slate-100 text-indigo-700 shadow-sm border border-slate-300 font-bold')
                        : (isSheetDark ? 'hover:text-white hover:bg-slate-800 text-slate-400' : 'hover:text-slate-900 hover:bg-slate-200 text-slate-600')
                    }`}
                    title="Centralizar (Padrão)"
                  >
                    <AlignCenter className="w-3.5 h-3.5" />
                    <span className="sr-only">Centralizar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleAlignmentChange('right')}
                    className={`p-1 rounded text-xs transition-all cursor-pointer flex items-center justify-center ${
                      tableAlignment === 'right'
                        ? (isSheetDark ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400' : 'bg-slate-100 text-indigo-700 shadow-sm border border-slate-300 font-bold')
                        : (isSheetDark ? 'hover:text-white hover:bg-slate-800 text-slate-400' : 'hover:text-slate-900 hover:bg-slate-200 text-slate-600')
                    }`}
                    title="Alinhar à Direita"
                  >
                    <AlignRight className="w-3.5 h-3.5" />
                    <span className="sr-only">Alinhar à Direita</span>
                  </button>
                </div>

                {/* BOTÃO ORDEM CT-E (TELA CHEIA) */}
                <button
                  type="button"
                  onClick={() => handleSort('cteHoras')}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border shadow-xs ${
                    sortConfig?.key === 'cteHoras'
                      ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/50 hover:bg-indigo-600/30 ring-1 ring-indigo-500/30'
                      : (isSheetDark ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50')
                  }`}
                  title="Alternar ordenação por número de CT-e entre Crescente e Decrescente"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>CT-e: {sortConfig?.key === 'cteHoras' && sortConfig.direction === 'asc' ? 'Crescente (▲)' : 'Decrescente (▼)'}</span>
                </button>

                <button
                  onClick={handleExportExcel}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" /> Exportar
                </button>
                <button
                  onClick={() => setIsWindowOpen(false)}
                  className="flex items-center gap-1 px-3 py-1 bg-rose-600/20 hover:bg-rose-600 text-rose-500 hover:text-white border border-rose-500/40 rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" /> Fechar
                </button>
              </div>
            </div>
            <div className={`flex-1 min-h-0 flex flex-col relative overflow-hidden ${
              isSheetDark ? 'bg-slate-900' : 'bg-[#00a8e5]'
            }`}>
              {renderTable()}
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* MODAL CONTROLADORIA FISCAL */}
      <ControlFiscalModal
        isOpen={isFiscalModalOpen}
        onClose={() => setIsFiscalModalOpen(false)}
        branches={branches}
        clients={clients}
        currentUser={currentUser}
      />
    </div>
  );
};
