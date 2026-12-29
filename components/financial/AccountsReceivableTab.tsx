import React, { useState, useMemo, useEffect } from 'react';
import type { 
  FinancialTransaction, 
  Shipment, 
  Cargo, 
  Client, 
  User,
  Branch,
  ReceivableBillingModality
} from '../../types';
import { FinancialTransactionStatus, ShipmentStatus } from '../../types';
import { isDemoUser } from '../../auth';
import { StandardPeriodFilter, getStandardPeriodRange } from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { 
  Plus, 
  Search, 
  CheckCircle2, 
  Clock, 
  Calendar,
  AlertCircle, 
  Building2, 
  Tag, 
  Truck, 
  FileText, 
  ExternalLink, 
  Download, 
  Eye, 
  X, 
  ArrowUpRight,
  TrendingUp,
  RotateCcw,
  Receipt,
  Edit3,
  Trash2,
  Copy,
  Printer,
  Paperclip,
  UploadCloud,
  Check,
  FileSpreadsheet,
  Sparkles,
  Loader2,
  Barcode,
  ArrowLeftRight,
  Layers,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { getShipmentCteFileUrl, openDocumentInNewTab } from '../../utils/documentViewer';
import { getShipmentCte, getShipmentEffectiveDate, getShipmentCteEmissionDate, isCteApplicableForStatus, isShipmentFaturado, parseDateToYmd } from '../../utils';
import { parseBrazilianCurrency, formatBrl } from '../../utils/financialCalculations';
import {
  extractDataFromBoletoFile,
  extractDataFromInvoiceFile,
} from '../../utils/invoiceExtractionService';
import {
  areReceivablePartiesCompatible,
  areReceivableFilialsCompatible,
  getAuthoritativeAtuaExcelCutoffDate,
  fetchRemoteReceivablesState,
  saveRemoteReceivablesState,
  uploadReceivableInvoiceAttachment,
  safeSaveLocalStorageJson,
  resolveReceivableDocs,
  resolveReceivableDisplayStatus,
  findReceivableEntry,
  findReceivableRecord,
  getReceivableRecordCtes,
  isGroupedAtuaReceivable,
  resolveReceivableStatusOverride,
  resolveReceivablePaymentDate,
  upsertAtuaReceivablesBatch,
  extractNormalizedCtes,
  getLocalTodayYmd,
  normalizeDateToYmd,
  notifyReceivablesUpdated,
  subscribeToReceivablesUpdates,
  STORAGE_CTE_RECEIVABLES_STATUS_KEY,
  STORAGE_CTE_INVOICES_KEY,
  STORAGE_CTE_PAYMENT_DATES_KEY,
  type ReceivableInvoiceRecord,
} from '../../services/receivablesCloudService';
import { AtuaReceivablesImportModal } from './AtuaReceivablesImportModal';
import { resolveTranscunhaBranch } from './ControlShipmentsTab';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';
import type { AtuaReceivableTitle } from '../../utils/atuaReceivablesReportParser';

export type CteInvoice = ReceivableInvoiceRecord;

interface AccountsReceivableTabProps {
  transactions: FinancialTransaction[];
  onAddTransaction: (t: Omit<FinancialTransaction, 'id' | 'createdAt'>) => void;
  onUpdateStatus: (id: string, status: FinancialTransactionStatus) => void;
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  users?: User[];
  branches?: Branch[];
  currentUser?: User | null;
  requestedSection?: {
    section: 'all' | 'a_vencer' | 'atua_group' | 'cte' | 'manual';
    statusFilter?: string;
    nonce: number;
  } | null;
  sharedPeriodFilter?: StandardPeriodFilter;
  sharedCustomStartDate?: string;
  sharedCustomEndDate?: string;
  onSharedPeriodFilterChange?: (val: StandardPeriodFilter) => void;
  onSharedCustomStartDateChange?: (val: string) => void;
  onSharedCustomEndDateChange?: (val: string) => void;
}

export const AccountsReceivableTab: React.FC<AccountsReceivableTabProps> = ({
  transactions,
  onAddTransaction,
  onUpdateStatus,
  shipments = [],
  cargos = [],
  clients = [],
  users = [],
  branches = [],
  currentUser,
  requestedSection = null,
  sharedPeriodFilter,
  sharedCustomStartDate,
  sharedCustomEndDate,
  onSharedPeriodFilterChange,
  onSharedCustomStartDateChange,
  onSharedCustomEndDateChange,
}) => {
  // Sub-abas de Contas a Receber
  const [activeSection, setActiveSection] = useState<'all' | 'a_vencer' | 'atua_group' | 'cte' | 'manual'>('all');
  const [selectedUpcomingDueDate, setSelectedUpcomingDueDate] = useState<string>('all');
  // Modal de Importação do Relatório Analítico do Atua (A Vencer / Vencidos)
  const [isAtuaImportModalOpen, setIsAtuaImportModalOpen] = useState(false);
  const [isImportingAtua, setIsImportingAtua] = useState(false);
  const [importSuccessBanner, setImportSuccessBanner] = useState<string | null>(null);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(new Set());
  const [openCteDocsRowId, setOpenCteDocsRowId] = useState<string | null>(null);

  // Paginação progressiva de 30 em 30 linhas na renderização (filtros, KPIs e exportação sempre operam sobre 100% da lista)
  const RECEIVABLES_PAGE_SIZE = 30;
  const [visibleRowsCount, setVisibleRowsCount] = useState<number>(RECEIVABLES_PAGE_SIZE);

  // Filtros Gerais
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedClientId, setSelectedClientId] = useState<string>('all');
  const [cteSearchNumber, setCteSearchNumber] = useState('');

  // Filtro de Período (sincronizado com o filtro global do Financeiro)
  const [localPeriodPreset, setLocalPeriodPreset] = useState<StandardPeriodFilter>(sharedPeriodFilter ?? 'todos');
  const [localCustomStartDate, setLocalCustomStartDate] = useState(sharedCustomStartDate ?? '');
  const [localCustomEndDate, setLocalCustomEndDate] = useState(sharedCustomEndDate ?? '');
  const periodPreset = sharedPeriodFilter ?? localPeriodPreset;
  const customStartDate = sharedCustomStartDate ?? localCustomStartDate;
  const customEndDate = sharedCustomEndDate ?? localCustomEndDate;

  useEffect(() => {
    if (!requestedSection) return;
    setActiveSection(requestedSection.section);
    if (requestedSection.statusFilter !== undefined) {
      setStatusFilter(requestedSection.statusFilter);
    }
    setSelectedUpcomingDueDate('all');
  }, [requestedSection?.nonce]);

  useEffect(() => {
    if (activeSection !== 'a_vencer') {
      setSelectedUpcomingDueDate('all');
    }
  }, [activeSection]);

  useEffect(() => {
    setVisibleRowsCount(RECEIVABLES_PAGE_SIZE);
  }, [
    activeSection,
    selectedUpcomingDueDate,
    searchTerm,
    cteSearchNumber,
    statusFilter,
    selectedClientId,
    periodPreset,
    customStartDate,
    customEndDate,
  ]);
  const setPeriodPreset = (val: StandardPeriodFilter) => {
    setLocalPeriodPreset(val);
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

  // Status de Baixa de CT-e em cache local
  const [cteStatusOverrides, setCteStatusOverrides] = useState<Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>>(() => {
    if (isDemoUser(currentUser)) return {};
    try {
      const saved = localStorage.getItem(STORAGE_CTE_RECEIVABLES_STATUS_KEY);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Erro ao ler status de CT-es a receber do localStorage', e);
    }
    return {};
  });

  // Faturas / Boletos vinculados aos recebíveis
  const [invoicesMap, setInvoicesMap] = useState<Record<string, CteInvoice>>(() => {
    if (isDemoUser(currentUser)) return {};
    try {
      const saved = localStorage.getItem(STORAGE_CTE_INVOICES_KEY);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Erro ao ler faturas de CT-e do localStorage', e);
    }
    return {};
  });

  // Datas efetivas de baixa/pagamento (separadas da data de vencimento)
  const [paymentDates, setPaymentDates] = useState<Record<string, string>>(() => {
    if (isDemoUser(currentUser)) return {};
    try {
      const saved = localStorage.getItem(STORAGE_CTE_PAYMENT_DATES_KEY);
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    return {};
  });

  // Modal de Emissão / Vínculo de Fatura e Boleto
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [invoiceTargetItem, setInvoiceTargetItem] = useState<any>(null);
  const [formInvoiceNumber, setFormInvoiceNumber] = useState('');
  const [formIssueDate, setFormIssueDate] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formInvoiceAmount, setFormInvoiceAmount] = useState('');
  const [formPaymentMethod, setFormPaymentMethod] = useState('BOLETO');
  const [formBillingModality, setFormBillingModality] = useState<ReceivableBillingModality>('BOLETO');
  const [formBarcode, setFormBarcode] = useState('');
  const [formPixKey, setFormPixKey] = useState('');
  // Anexo separado: PDF da Fatura
  const [formFaturaFileUrl, setFormFaturaFileUrl] = useState('');
  const [formFaturaFileName, setFormFaturaFileName] = useState('');
  const [formFaturaFileType, setFormFaturaFileType] = useState('');
  const [pendingFaturaFile, setPendingFaturaFile] = useState<File | null>(null);
  // Anexo separado: PDF do Boleto Bancário
  const [formBoletoFileUrl, setFormBoletoFileUrl] = useState('');
  const [formBoletoFileName, setFormBoletoFileName] = useState('');
  const [formBoletoFileType, setFormBoletoFileType] = useState('');
  const [pendingBoletoFile, setPendingBoletoFile] = useState<File | null>(null);
  // Estado da leitura automática de PDF (Boleto / Fatura)
  const [isExtractingDoc, setIsExtractingDoc] = useState<'boleto' | 'fatura' | null>(null);
  const [extractionFeedback, setExtractionFeedback] = useState<{
    kind: 'boleto' | 'fatura';
    dueDate?: string;
    amount?: number;
    cteAmount?: number;
    modality?: ReceivableBillingModality;
    amountMatches?: boolean;
    clientMismatchWarning?: string;
    message: string;
  } | null>(null);
  const [formInvoiceNotes, setFormInvoiceNotes] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isSavingInvoice, setIsSavingInvoice] = useState(false);
  const [invoiceModalError, setInvoiceModalError] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  // Sincronização em nuvem (Supabase) + migração automática de anexos legados do localStorage
  useEffect(() => {
    if (isDemoUser(currentUser)) return;
    let cancelled = false;

    const syncFromCloud = async () => {
      const remote = await fetchRemoteReceivablesState();
      if (cancelled) return;
      if (!remote.ok) {
        setCloudSyncError(`Não foi possível carregar as faturas da nuvem: ${remote.error || 'erro de conexão'}`);
        return;
      }

      const remoteHasAuthoritativeData =
        Object.keys(remote.state.invoicesMap).length > 0 ||
        Object.keys(remote.state.statusOverrides).length > 0 ||
        Boolean(remote.state.updatedAt);

      let mergedInvoices: Record<string, CteInvoice>;
      let mergedStatuses: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'>;
      let mergedPaymentDates: Record<string, string>;

      if (remoteHasAuthoritativeData) {
        // Nuvem (Supabase id=895) é a fonte única de verdade: NUNCA ressuscitar chaves
        // excluídas/deduplicadas ou overrides obsoletos de localStorage antigo.
        mergedInvoices = { ...remote.state.invoicesMap };
        mergedStatuses = { ...remote.state.statusOverrides };
        mergedPaymentDates = { ...(remote.state.paymentDates || {}) };

        // Migra apenas eventuais anexos base64 (data:) que ainda existam na nuvem
        let migratedBase64 = false;
        for (const [key, inv] of Object.entries(mergedInvoices)) {
          if (inv && typeof inv.fileUrl === 'string' && inv.fileUrl.startsWith('data:')) {
            const up = await uploadReceivableInvoiceAttachment(inv.fileUrl, key, inv.fileName, inv.fileType);
            if (up.ok) {
              mergedInvoices[key] = { ...inv, fileUrl: up.url, fileName: up.fileName, fileType: up.fileType };
              migratedBase64 = true;
            }
          }
        }
        if (migratedBase64) {
          const saveRes = await saveRemoteReceivablesState(mergedInvoices, mergedStatuses, [], mergedPaymentDates);
          if (!saveRes.ok && !cancelled) {
            setCloudSyncError(`Falha ao migrar anexos para a nuvem: ${saveRes.error || 'erro desconhecido'}`);
          }
        }
      } else {
        // Primeira carga (nuvem ainda vazia): migra eventual cache local legado
        let localInv: Record<string, CteInvoice> = {};
        let localSt: Record<string, 'Pendente' | 'Recebido' | 'Atrasado'> = {};
        let localPay: Record<string, string> = {};
        try {
          const rawInv = localStorage.getItem(STORAGE_CTE_INVOICES_KEY);
          if (rawInv) localInv = JSON.parse(rawInv);
          const rawSt = localStorage.getItem(STORAGE_CTE_RECEIVABLES_STATUS_KEY);
          if (rawSt) localSt = JSON.parse(rawSt);
          const rawPay = localStorage.getItem(STORAGE_CTE_PAYMENT_DATES_KEY);
          if (rawPay) localPay = JSON.parse(rawPay);
        } catch {
          // ignore localStorage parse error
        }

        const migratedLocal: Record<string, CteInvoice> = { ...localInv };
        for (const [key, inv] of Object.entries(migratedLocal)) {
          if (inv && typeof inv.fileUrl === 'string' && inv.fileUrl.startsWith('data:')) {
            const up = await uploadReceivableInvoiceAttachment(inv.fileUrl, key, inv.fileName, inv.fileType);
            if (up.ok) {
              migratedLocal[key] = { ...inv, fileUrl: up.url, fileName: up.fileName, fileType: up.fileType };
            }
          }
        }

        mergedInvoices = migratedLocal;
        mergedStatuses = localSt;
        mergedPaymentDates = localPay;

        if (Object.keys(mergedInvoices).length > 0 || Object.keys(mergedStatuses).length > 0) {
          const saveRes = await saveRemoteReceivablesState(mergedInvoices, mergedStatuses, [], mergedPaymentDates);
          if (!saveRes.ok && !cancelled) {
            setCloudSyncError(`Falha ao sincronizar faturas locais para a nuvem: ${saveRes.error || 'erro desconhecido'}`);
          }
        }
      }

      if (!cancelled) {
        setInvoicesMap(mergedInvoices);
        setCteStatusOverrides(mergedStatuses);
        setPaymentDates(mergedPaymentDates);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, mergedInvoices);
        safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, mergedStatuses);
        safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, mergedPaymentDates);
        notifyReceivablesUpdated({
          invoicesMap: mergedInvoices,
          statusOverrides: mergedStatuses,
          paymentDates: mergedPaymentDates,
          updatedAt: remote.state.updatedAt,
        });
      }
    };

    syncFromCloud();
    const unsub = subscribeToReceivablesUpdates((incoming) => {
      if (cancelled) return;
      if (incoming) {
        setInvoicesMap(incoming.invoicesMap || {});
        setCteStatusOverrides(incoming.statusOverrides || {});
        setPaymentDates(incoming.paymentDates || {});
      } else {
        syncFromCloud();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [currentUser]);

  // Modal de Espelho / Visualização da Fatura
  const [selectedInvoiceToView, setSelectedInvoiceToView] = useState<CteInvoice | null>(null);

  // Modal de Lançamento Manual Avulso
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(new Date().toISOString().split('T')[0]);
  const [category, setCategory] = useState('Receita de Fretes');
  const [clientName, setClientName] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [notes, setNotes] = useState('');

  // Data atual (fuso local do navegador/Brasília)
  const todayStr = useMemo(() => getLocalTodayYmd(), []);

  // Prefixos de mês
  const { currentMonthPrefix, lastMonthPrefix } = useMemo(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = String(now.getMonth() + 1).padStart(2, '0');
    const curPrefix = `${curYear}-${curMonth}`;

    const prevMonthDate = new Date(curYear, now.getMonth() - 1, 1);
    const lastYear = prevMonthDate.getFullYear();
    const lastMonth = String(prevMonthDate.getMonth() + 1).padStart(2, '0');
    const lastPrefix = `${lastYear}-${lastMonth}`;

    return { currentMonthPrefix: curPrefix, lastMonthPrefix: lastPrefix };
  }, []);

  // Índices rápidos de Embarques ativos por ID e por CT-e (com cliente, CNPJ, filial e URL do PDF do CT-e)
  const { shipmentsByNormCte, shipmentMetaById } = useMemo(() => {
    type LinkedShipMeta = {
      shipmentId: string;
      cteNumber: string;
      normCtes: string[];
      cteUrl?: string | null;
      clientName: string;
      clientNames: string[];
      clientCnpj?: string;
      filialName: string;
      companyFreight: number;
    };
    const byCte = new Map<string, LinkedShipMeta[]>();
    const byId = new Map<string, LinkedShipMeta>();
    const cargosMap = new Map((cargos || []).map(c => [c.id, c]));
    const clientsMap = new Map((clients || []).map(cl => [cl.id, cl]));
    const fullUserMap = new Map((users || []).map(u => [u.id, u]));

    for (const s of shipments || []) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cteRaw = getShipmentCte(s) || s.cteNumber || '';
      const subCtesRaw = Array.isArray((s.documents as any)?.sub_ctes)
        ? (s.documents as any).sub_ctes.map((x: any) => (typeof x === 'string' ? x : (x?.number || x?.cteNumber || ''))).join(' ')
        : '';
      const norms = extractNormalizedCtes(`${cteRaw} ${subCtesRaw}`);
      const cargo = s.cargoId ? cargosMap.get(s.cargoId) : undefined;
      const client = cargo?.clientId ? clientsMap.get(cargo.clientId) : undefined;
      const branchMatch = cargo?.clientBranchId
        ? client?.secondaryCnpjs?.find(b => b.id === cargo.clientBranchId)
        : undefined;
      const tomadorDoc = (s.documents as any)?.cte_tomador;
      const clientNames = Array.from(
        new Set(
          [
            tomadorDoc,
            branchMatch?.razaoSocial,
            branchMatch?.nomeFantasia,
            client?.nomeFantasia,
            client?.razaoSocial,
          ]
            .map(v => (typeof v === 'string' ? v.trim() : ''))
            .filter(Boolean)
        )
      );
      const cName = clientNames[0] || 'Cliente';
      const cCnpj =
        (s.documents as any)?.cte_tomador_cnpj ||
        branchMatch?.cnpj ||
        cargo?.clientCnpj ||
        client?.cnpj;
      const url = getShipmentCteFileUrl(s);
      const tcBranch = resolveTranscunhaBranch(s, cargo, fullUserMap, branches);
      const ton = Number(s.loadedTonnage || s.shipmentTonnage || 0);
      const companyRate = s.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0;
      const companyFreight =
        s.realProfitData?.companyFreight && s.realProfitData.companyFreight > 0
          ? Number(s.realProfitData.companyFreight)
          : companyRate > 0
          ? Number((ton * companyRate).toFixed(2))
          : 0;

      const meta: LinkedShipMeta = {
        shipmentId: s.id,
        cteNumber: cteRaw || (norms[0] || 'S/N'),
        normCtes: norms,
        cteUrl: url,
        clientName: cName,
        clientNames,
        clientCnpj: cCnpj,
        filialName: tcBranch.unitName,
        companyFreight,
      };
      byId.set(s.id, meta);

      for (const n of norms) {
        const list = byCte.get(n) || [];
        if (!list.some(item => item.shipmentId === s.id)) {
          list.push(meta);
        }
        byCte.set(n, list);
      }
    }
    return { shipmentsByNormCte: byCte, shipmentMetaById: byId };
  }, [shipments, cargos, clients, users, branches]);

  // 0. Processar Títulos Agrupados / Importados do Atua (1 Fatura/Boleto ↔ N CT-es)
  const atuaGroupReceivables = useMemo(() => {
    const seenIds = new Set<string>();
    const results: Array<{
      id: string;
      mapKey: string;
      invoice: CteInvoice;
      invoiceNumber: string;
      clientName: string;
      dueDate: string;
      issueDate: string;
      paymentDate?: string;
      receivableAmount: number;
      status: 'Pendente' | 'Recebido' | 'Atrasado';
      ctes: string[];
      linkedShipments: Array<{ shipmentId: string; cteNumber: string; cteUrl?: string | null; clientName: string; clientCnpj?: string }>;
      bankNumber?: string;
      installment?: string;
      portador?: string;
    }> = [];

    const isMetaPartyCompatible = (
      inv: CteInvoice,
      m: { clientName: string; clientNames: string[]; clientCnpj?: string }
    ): boolean => {
      if (m.clientNames.length === 0) {
        return areReceivablePartiesCompatible(inv.clientName, inv.clientCnpj, m.clientName, m.clientCnpj);
      }
      return m.clientNames.some(cn =>
        areReceivablePartiesCompatible(inv.clientName, inv.clientCnpj, cn, m.clientCnpj)
      );
    };

    for (const [mapKey, inv] of Object.entries(invoicesMap || {})) {
      if (!inv || !isGroupedAtuaReceivable(inv)) continue;
      const dedupId = inv.id || mapKey;
      if (seenIds.has(dedupId)) continue;
      seenIds.add(dedupId);

      const ctes = getReceivableRecordCtes(inv);
      const linkedShipmentsMap = new Map<string, { shipmentId: string; cteNumber: string; cteUrl?: string | null; clientName: string; clientCnpj?: string }>();

      // 1. Vínculos explicitamente verificados (prevalecem mesmo quando o Sacado no Atua difere do Tomador cadastrado)
      if (Array.isArray(inv.verifiedShipmentIds)) {
        for (const sid of inv.verifiedShipmentIds) {
          const meta = shipmentMetaById.get(sid);
          if (meta) linkedShipmentsMap.set(meta.shipmentId, meta);
        }
      }

      // 2. Vínculos por shipmentIds / shipmentId com validação de filial, cliente e CT-e
      const explicitSids = [
        ...(Array.isArray(inv.shipmentIds) ? inv.shipmentIds : []),
        ...(inv.shipmentId ? [inv.shipmentId] : []),
      ];
      for (const sid of explicitSids) {
        if (linkedShipmentsMap.has(sid)) continue;
        const meta = shipmentMetaById.get(sid);
        if (!meta) continue;
        if (inv.filialName && !areReceivableFilialsCompatible(inv.filialName, meta.filialName)) continue;
        if (!isMetaPartyCompatible(inv, meta)) continue;
        if (ctes.length > 0 && meta.normCtes.length > 0 && !meta.normCtes.some(c => ctes.includes(c))) continue;
        linkedShipmentsMap.set(meta.shipmentId, meta);
      }

      // 3. Vínculo 1:N por número exato de CT-e + filial compatível + cliente compatível
      for (const cte of ctes) {
        const matches = shipmentsByNormCte.get(cte) || [];
        const strictMatches = matches.filter(
          m =>
            (!inv.filialName || areReceivableFilialsCompatible(inv.filialName, m.filialName)) &&
            isMetaPartyCompatible(inv, m)
        );
        if (strictMatches.length > 0) {
          strictMatches.forEach(m => linkedShipmentsMap.set(m.shipmentId, m));
        } else if (ctes.length === 1) {
          // Fallback controlado para títulos 1:1 com divergência de razão social: mesmo CT-e + mesma filial + mesmo valor
          const invAmt = Number(inv.balanceAmount && inv.balanceAmount > 0 ? inv.balanceAmount : inv.amount) || 0;
          const amountMatches = matches.filter(
            m =>
              (!inv.filialName || areReceivableFilialsCompatible(inv.filialName, m.filialName)) &&
              invAmt > 0 &&
              m.companyFreight > 0 &&
              Math.abs(m.companyFreight - invAmt) <= 1.0
          );
          if (amountMatches.length === 1) {
            linkedShipmentsMap.set(amountMatches[0].shipmentId, amountMatches[0]);
          }
        }
      }

      const effectiveDue = normalizeDateToYmd(inv.dueDate) || normalizeDateToYmd(inv.issueDate) || '';
      const effectiveIssue = normalizeDateToYmd(inv.issueDate) || '';
      const override = resolveReceivableStatusOverride(cteStatusOverrides, inv);
      const status = resolveReceivableDisplayStatus({
        invoice: inv,
        statusOverride: override,
        todayYmd: todayStr,
      });
      const payDate = normalizeDateToYmd(resolveReceivablePaymentDate(paymentDates, inv));

      const effectiveAmount = status === 'Recebido'
        ? Number(inv.paidAmount && inv.paidAmount > 0 ? inv.paidAmount : inv.amount) || 0
        : Number(inv.balanceAmount && inv.balanceAmount > 0 ? inv.balanceAmount : inv.amount) || 0;

      if (effectiveAmount <= 0) continue;

      results.push({
        id: `atua_${dedupId}`,
        mapKey,
        invoice: inv,
        invoiceNumber: inv.invoiceNumber,
        clientName: inv.clientName || 'Cliente não identificado',
        dueDate: effectiveDue || todayStr,
        issueDate: effectiveIssue,
        paymentDate: payDate,
        receivableAmount: effectiveAmount,
        status,
        ctes,
        linkedShipments: Array.from(linkedShipmentsMap.values()),
        bankNumber: inv.bankNumber,
        installment: inv.installment,
        portador: inv.portador,
      });
    }

    return results.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  }, [invoicesMap, cteStatusOverrides, paymentDates, shipmentsByNormCte, shipmentMetaById, todayStr]);

  // Conjunto de embarques/CT-es já cobertos por títulos 1:N (mesma regra exata do cabeçalho global FinancialPage)
  const coveredByAtuaGroup = useMemo(() => {
    const shipmentIds = new Set<string>();
    const cteClientPairs: Array<{ cte: string; clientName?: string; clientCnpj?: string }> = [];
    for (const grp of atuaGroupReceivables) {
      grp.ctes.forEach(c =>
        cteClientPairs.push({
          cte: c,
          clientName: grp.invoice.clientName || grp.clientName,
          clientCnpj: grp.invoice.clientCnpj,
        })
      );
      if (Array.isArray(grp.invoice.shipmentIds)) {
        grp.invoice.shipmentIds.forEach(sid => shipmentIds.add(sid));
      }
      if (Array.isArray(grp.invoice.verifiedShipmentIds)) {
        grp.invoice.verifiedShipmentIds.forEach(sid => shipmentIds.add(sid));
      }
      if (grp.invoice.shipmentId) shipmentIds.add(grp.invoice.shipmentId);
      grp.linkedShipments.forEach(ls => shipmentIds.add(ls.shipmentId));
    }
    return { shipmentIds, cteClientPairs };
  }, [atuaGroupReceivables]);

  // 1. Processar CT-es como Contas a Receber por Cliente (mesma regra exata do FinancialPage)
  const cteReceivables = useMemo(() => {
    if (!shipments || shipments.length === 0) return [];

    const cargosMap = new Map((cargos || []).map(c => [c.id, c]));
    const clientsMap = new Map((clients || []).map(cl => [cl.id, cl]));
    const fullUserMap = new Map((users || []).map(u => [u.id, u]));

    return shipments
      .filter(s => {
        if (s.status === ShipmentStatus.Cancelado) return false;
        const cteVal = getShipmentCte(s);
        const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
        return hasCte || isShipmentFaturado(s);
      })
      .map(s => {
        const cargo = s.cargoId ? cargosMap.get(s.cargoId) : undefined;
        const client = cargo?.clientId ? clientsMap.get(cargo.clientId) : undefined;
        const cteFile = getShipmentCteFileUrl(s);
        const resolvedCte = getShipmentCte(s);
        const cteNum = (resolvedCte && resolvedCte !== '-') ? resolvedCte : (s.cteNumber || 'S/N');
        const tcBranch = resolveTranscunhaBranch(s, cargo, fullUserMap, branches);
        const clientDisplayName =
          (s.documents as any)?.cte_tomador ||
          client?.nomeFantasia ||
          client?.razaoSocial ||
          'Cliente Tomador';
        const clientId = client?.id || cargo?.clientId || '';

        const ton = Number(s.shipmentTonnage) || 0;
        const companyRate = s.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0;
        const companyFreightTotal = (s.realProfitData?.companyFreight && s.realProfitData.companyFreight > 0)
          ? Number(s.realProfitData.companyFreight)
          : (companyRate > 0 ? companyRate * ton : ((Number(s.driverFreightValue) || 0) * 1.15));

        const sDate =
          getShipmentEffectiveDate(s) ||
          (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
          s.createdAt?.split('T')[0] ||
          '';
        const dateVal = normalizeDateToYmd(sDate) || todayStr;
        const rawEmission = getShipmentCteEmissionDate(s);
        const emissionDate = normalizeDateToYmd(rawEmission) || dateVal;
        const linkedEntry = findReceivableEntry(invoicesMap, s.id, cteNum, {
          clientName: clientDisplayName,
          clientCnpj: client?.cnpj,
          expectedAmount: companyFreightTotal,
          filialName: tcBranch.unitName,
        });
        const linkedInv = linkedEntry?.record;
        const normalizedInvDue = normalizeDateToYmd(linkedInv?.dueDate);
        const effectiveDueDate = normalizedInvDue || dateVal;
        const receivableAmt = linkedInv?.amount && linkedInv.amount > 0 ? Number(linkedInv.amount) : companyFreightTotal;

        // Status 100% unificado com o cabeçalho do Financeiro e Planilha de Embarques:
        // CT-e sem fatura/vencimento registrado permanece 'Pendente' (A Receber), nunca 'Atrasado'.
        const override = resolveReceivableStatusOverride(cteStatusOverrides, linkedInv, s.id);
        const status = resolveReceivableDisplayStatus({
          invoice: linkedInv,
          statusOverride: override,
          todayYmd: todayStr,
        });

        return {
          id: `cte_${s.id}`,
          shipmentId: s.id,
          shipmentStatus: s.status,
          orderId: s.orderId,
          cteNumber: cteNum,
          cteUrl: cteFile,
          sDate: dateVal,
          emissionDate,
          dueDate: effectiveDueDate,
          paymentDate: normalizeDateToYmd(resolveReceivablePaymentDate(paymentDates, linkedInv, s.id)),
          clientId,
          clientName: clientDisplayName,
          clientCnpj: client?.cnpj,
          driverName: s.driverName || 'Motorista',
          horsePlate: s.horsePlate || '-',
          tonnage: ton,
          companyFreightTotal,
          receivableAmount: receivableAmt,
          status,
          origin: cargo?.origin || 'Origem',
          destination: cargo?.destination || 'Destino',
          linkedInvoice: linkedInv,
          linkedInvoiceKey: linkedEntry?.key,
        };
      })
      .filter(item => item.companyFreightTotal > 0 && item.receivableAmount > 0)
      .sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime());
  }, [shipments, cargos, clients, users, branches, cteStatusOverrides, invoicesMap, paymentDates, todayStr]);

  // 2. Processar Lançamentos Manuais a Receber (exclui duplicatas automáticas tx_rec_ship_* e cancelados — igual ao FinancialPage)
  const manualReceivables = useMemo(() => {
    return (transactions || [])
      .filter(t =>
        t.type === 'receivable' &&
        !t.id.startsWith('tx_rec_ship_') &&
        t.status !== FinancialTransactionStatus.Cancelado &&
        (Number(t.amount) || 0) > 0
      )
      .map(t => {
        const linkedInv = invoicesMap[t.id];
        const isReceived = t.status === FinancialTransactionStatus.Recebido || t.status === FinancialTransactionStatus.Pago;
        const rawDt = isReceived ? (t.paymentDate || t.dueDate || t.createdAt) : (t.dueDate || t.paymentDate || t.createdAt);
        const dtYmd = normalizeDateToYmd(rawDt) || (rawDt ? String(rawDt).slice(0, 10) : todayStr);
        const normalizedDue = normalizeDateToYmd(linkedInv?.dueDate) || dtYmd;
        const isOverdue = !isReceived && Boolean(normalizedDue && normalizedDue < todayStr);
        const displayStatus: 'Pendente' | 'Recebido' | 'Atrasado' = isReceived ? 'Recebido' : isOverdue ? 'Atrasado' : 'Pendente';

        return {
          id: t.id,
          description: t.description,
          clientName: t.supplierOrClientName || 'Cliente Geral',
          category: t.category,
          receivableAmount: Number(t.amount) || 0,
          dueDate: normalizedDue,
          paymentDate: isReceived ? dtYmd : undefined,
          status: displayStatus,
          documentNumber: t.documentNumber,
        };
      })
      .sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime());
  }, [transactions, invoicesMap, todayStr]);

  // Alternar status de CT-e ou Título 1:N (Dar Baixa / Receber) propagando para todos os embarques vinculados
  const handleToggleCteReceivedStatus = async (
    targetKey: string,
    currentStatus: string,
    linkedRecord?: CteInvoice | null
  ) => {
    const markingReceived = currentStatus !== 'Recebido';
    const newStatus: 'Pendente' | 'Recebido' = markingReceived ? 'Recebido' : 'Pendente';
    const updatedStatuses = { ...cteStatusOverrides };
    const updatedPaymentDates = { ...paymentDates };
    const deletedPayKeys: string[] = [];

    // Reúne todas as chaves afetadas (título pai 1:N + embarques vinculados do MESMO cliente)
    const affectedKeys = new Set<string>([targetKey]);
    if (linkedRecord) {
      if (linkedRecord.id) affectedKeys.add(linkedRecord.id);
      if (linkedRecord.shipmentId) affectedKeys.add(linkedRecord.shipmentId);
      for (const cte of getReceivableRecordCtes(linkedRecord)) {
        (shipmentsByNormCte.get(cte) || [])
          .filter(m => areReceivablePartiesCompatible(linkedRecord.clientName, linkedRecord.clientCnpj, m.clientName, m.clientCnpj))
          .forEach(m => affectedKeys.add(m.shipmentId));
      }
    }

    for (const k of affectedKeys) {
      updatedStatuses[k] = newStatus;
      if (markingReceived) {
        updatedPaymentDates[k] = todayStr;
      } else {
        delete updatedPaymentDates[k];
        deletedPayKeys.push(k);
      }
    }

    setCteStatusOverrides(updatedStatuses);
    setPaymentDates(updatedPaymentDates);
    safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, updatedStatuses);
    safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, updatedPaymentDates);
    notifyReceivablesUpdated({
      invoicesMap,
      statusOverrides: updatedStatuses,
      paymentDates: updatedPaymentDates,
      updatedAt: new Date().toISOString(),
    });

    if (!isDemoUser(currentUser)) {
      setCloudSyncError(null);
      const res = await saveRemoteReceivablesState(
        invoicesMap,
        updatedStatuses,
        [],
        updatedPaymentDates,
        deletedPayKeys
      );
      if (!res.ok) {
        setCloudSyncError(`Erro ao salvar baixa na nuvem: ${res.error || 'verifique sua conexão'}`);
      }
    }

    recordFinancialAuditLog({
      module: 'receivables',
      action: markingReceived ? 'payment' : 'reopen',
      user: currentUser,
      entityLabel: linkedRecord?.invoiceNumber || targetKey,
      fieldName: 'Status de Recebimento',
      previousValue: currentStatus,
      newValue: newStatus,
      description: `${markingReceived ? 'Registrou recebimento (baixa)' : 'Reabriu título'} ${linkedRecord?.invoiceNumber ? `${linkedRecord.invoiceNumber} (${linkedRecord.clientName || 'Cliente'})` : targetKey}${linkedRecord?.amount ? ` — ${formatBrlAudit(linkedRecord.amount)}` : ''}.`,
    });
  };

  // Confirmar Importação do Relatório Analítico / Título de Crédito Detalhado do Atua (Upsert inteligente 1:N com validação estrita de cliente e filial)
  const handleConfirmAtuaImport = async (
    selectedTitles: AtuaReceivableTitle[],
    cteToShipmentIds: Map<string, string[]>,
    shipmentMetaMap?: Map<string, { clientName?: string; clientCnpj?: string; filialName?: string }>
  ) => {
    setIsImportingAtua(true);
    setCloudSyncError(null);
    try {
      const batchRes = upsertAtuaReceivablesBatch({
        currentInvoicesMap: invoicesMap,
        currentStatusOverrides: cteStatusOverrides,
        currentPaymentDates: paymentDates,
        titles: selectedTitles,
        cteToShipmentIds,
        shipmentMetaMap,
      });

      if (!isDemoUser(currentUser)) {
        const saveRes = await saveRemoteReceivablesState(
          batchRes.nextInvoicesMap,
          batchRes.nextStatusOverrides,
          batchRes.deletedKeys,
          batchRes.nextPaymentDates,
          batchRes.deletedPaymentDateKeys,
          batchRes.deletedStatusKeys
        );
        if (!saveRes.ok) {
          setCloudSyncError(`Erro ao sincronizar títulos do Atua na nuvem: ${saveRes.error || 'tente novamente'}`);
          return;
        }
        if (saveRes.state) {
          setInvoicesMap(saveRes.state.invoicesMap);
          setCteStatusOverrides(saveRes.state.statusOverrides);
          setPaymentDates(saveRes.state.paymentDates || {});
          safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, saveRes.state.invoicesMap);
          safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, saveRes.state.statusOverrides);
          safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, saveRes.state.paymentDates || {});
        } else {
          setInvoicesMap(batchRes.nextInvoicesMap);
          setCteStatusOverrides(batchRes.nextStatusOverrides);
          setPaymentDates(batchRes.nextPaymentDates);
          safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, batchRes.nextInvoicesMap);
          safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, batchRes.nextStatusOverrides);
          safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, batchRes.nextPaymentDates);
        }
      } else {
        setInvoicesMap(batchRes.nextInvoicesMap);
        setCteStatusOverrides(batchRes.nextStatusOverrides);
        setPaymentDates(batchRes.nextPaymentDates);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, batchRes.nextInvoicesMap);
        safeSaveLocalStorageJson(STORAGE_CTE_RECEIVABLES_STATUS_KEY, batchRes.nextStatusOverrides);
        safeSaveLocalStorageJson(STORAGE_CTE_PAYMENT_DATES_KEY, batchRes.nextPaymentDates);
        notifyReceivablesUpdated({
          invoicesMap: batchRes.nextInvoicesMap,
          statusOverrides: batchRes.nextStatusOverrides,
          paymentDates: batchRes.nextPaymentDates,
          updatedAt: new Date().toISOString(),
        });
      }

      const paidInfo = batchRes.paidSyncedCount > 0 ? `, ${batchRes.paidSyncedCount} quitado(s) com data de pagamento` : '';
      setImportSuccessBanner(
        `Sincronização Atua concluída: ${batchRes.createdCount} novo(s), ${batchRes.updatedCount} atualizado(s)${paidInfo} (PDFs existentes preservados) e ${batchRes.linkedShipmentsCount} embarque(s)/CT-e(s) vinculados automaticamente na Planilha.`
      );
      recordFinancialAuditLog({
        module: 'receivables',
        action: 'import',
        user: currentUser,
        entityLabel: `Relatório Atua (${selectedTitles.length} títulos)`,
        fieldName: 'Importação Atua',
        newValue: `${batchRes.createdCount} novo(s) • ${batchRes.updatedCount} atualizado(s)`,
        description: `Importou Relatório Atua em Contas a Receber: ${batchRes.createdCount} título(s) criado(s), ${batchRes.updatedCount} atualizado(s)${paidInfo}, ${batchRes.linkedShipmentsCount} embarque(s) vinculado(s).`,
      });
    } finally {
      setIsImportingAtua(false);
    }
  };

  // Filtro de Período Padronizado (100% alinhado à regra do cabeçalho global FinancialPage)
  const periodRange = useMemo(
    () => getStandardPeriodRange(periodPreset, customStartDate, customEndDate),
    [periodPreset, customStartDate, customEndDate]
  );

  const matchesPeriod = (dateStr?: string | null) => {
    if (!periodRange.startDate && !periodRange.endDate) return true;
    const ymd = dateStr ? (normalizeDateToYmd(dateStr) || String(dateStr).slice(0, 10)) : '';
    if (!ymd) return false;
    if (periodRange.startDate && ymd < periodRange.startDate) return false;
    if (periodRange.endDate && ymd > periodRange.endDate) return false;
    return true;
  };

  // Classificação temporal idêntica ao cabeçalho do Financeiro:
  // - Recebido: entra se (paymentDate || dueDate) estiver no período
  // - A Receber: soma exata de Vencidos (<= fim do período) + A Vencer (todos em aberto a partir de hoje)
  // - Vencidos: todos os títulos em aberto atrasados com vencimento <= fim do período (inclui anos anteriores)
  const classifyReceivablePeriod = (params: {
    status: 'Pendente' | 'Recebido' | 'Atrasado';
    dueDate?: string;
    issueOrBaseDate?: string;
    paymentDate?: string;
  }) => {
    const { status, dueDate, issueOrBaseDate, paymentDate } = params;
    if (status === 'Recebido') {
      const refDate = paymentDate || dueDate || issueOrBaseDate || '';
      const inReceived = matchesPeriod(refDate);
      return {
        visible: inReceived,
        countsInPeriodReceivable: false,
        countsInPeriodReceived: inReceived,
        countsInAccumulatedOverdue: false,
      };
    }

    const refDate = dueDate || issueOrBaseDate || '';
    const isUpcoming = status === 'Pendente';
    const accumOverdue =
      status === 'Atrasado' &&
      (!periodRange.endDate || !refDate || refDate <= periodRange.endDate);
    const countsInOpenReceivable = isUpcoming || accumOverdue;

    return {
      visible: countsInOpenReceivable,
      countsInPeriodReceivable: countsInOpenReceivable,
      countsInPeriodReceived: false,
      countsInAccumulatedOverdue: accumOverdue,
    };
  };

  // Contagem global real de títulos A Vencer (status === 'Pendente', vencimento >= hoje — igual ao Relatório CreditoAVencer e card A VENCER do cabeçalho)
  const upcomingGlobalSummary = useMemo(() => {
    const atuaExcelCutoffYmd = getAuthoritativeAtuaExcelCutoffDate(invoicesMap);
    let count = 0;
    let total = 0;

    for (const grp of atuaGroupReceivables) {
      if (grp.status === 'Pendente') {
        count += 1;
        total += grp.receivableAmount;
      }
    }

    for (const cte of cteReceivables) {
      if (cte.status !== 'Pendente') continue;
      const normCtes = extractNormalizedCtes(cte.cteNumber);
      const coveredByCutoff = Boolean(
        atuaExcelCutoffYmd &&
        cte.shipmentStatus === ShipmentStatus.Finalizado &&
        cte.sDate &&
        cte.sDate <= atuaExcelCutoffYmd
      );
      const isCovered =
        coveredByCutoff ||
        coveredByAtuaGroup.shipmentIds.has(cte.shipmentId) ||
        normCtes.some(n =>
          coveredByAtuaGroup.cteClientPairs.some(
            pair =>
              pair.cte === n &&
              areReceivablePartiesCompatible(pair.clientName, pair.clientCnpj, cte.clientName, cte.clientCnpj)
          )
        );
      if (isCovered) continue;
      count += 1;
      total += cte.receivableAmount;
    }

    for (const man of manualReceivables) {
      if (man.status === 'Pendente') {
        count += 1;
        total += man.receivableAmount;
      }
    }

    return { count, total: Number(total.toFixed(2)) };
  }, [atuaGroupReceivables, cteReceivables, manualReceivables, coveredByAtuaGroup, invoicesMap]);

  // Filtragem (antes do statusFilter): Títulos Agrupados / Importados do Atua (1:N)
  const filteredAtuaGroupsBase = useMemo(() => {
    const selectedClientObj = selectedClientId !== 'all' ? (clients || []).find(c => c.id === selectedClientId) : undefined;
    const selectedClientHints = selectedClientObj
      ? [selectedClientObj.nomeFantasia, selectedClientObj.razaoSocial]
          .filter(Boolean)
          .map(n => n!.toLowerCase().trim())
      : [];

    const isUpcomingView = activeSection === 'a_vencer';

    return atuaGroupReceivables
      .map(grp => ({
        grp,
        cls: isUpcomingView
          ? {
              visible: grp.status === 'Pendente',
              countsInPeriodReceivable: grp.status === 'Pendente',
              countsInPeriodReceived: false,
              countsInAccumulatedOverdue: false,
            }
          : classifyReceivablePeriod({
              status: grp.status,
              dueDate: grp.dueDate,
              issueOrBaseDate: grp.issueDate,
              paymentDate: grp.paymentDate,
            }),
      }))
      .filter(({ grp, cls }) => {
        if (!cls.visible) return false;

        if (searchTerm) {
          const s = searchTerm.toLowerCase();
          const match =
            grp.invoiceNumber.toLowerCase().includes(s) ||
            grp.clientName.toLowerCase().includes(s) ||
            (grp.bankNumber && grp.bankNumber.toLowerCase().includes(s)) ||
            (grp.portador && grp.portador.toLowerCase().includes(s)) ||
            grp.ctes.some(c => c.toLowerCase().includes(s));
          if (!match) return false;
        }

        if (selectedClientId !== 'all') {
          const grpClientLower = grp.clientName.toLowerCase();
          const nameMatch = selectedClientHints.some(h => grpClientLower.includes(h) || h.includes(grpClientLower));
          if (!nameMatch) return false;
        }

        if (cteSearchNumber && !grp.ctes.some(c => c.includes(cteSearchNumber.trim()))) {
          return false;
        }

        return true;
      });
  }, [activeSection, atuaGroupReceivables, searchTerm, selectedClientId, clients, cteSearchNumber, periodRange]);

  // Filtragem (antes do statusFilter): CT-e
  const filteredCtesBase = useMemo(() => {
    const isUpcomingView = activeSection === 'a_vencer';
    return cteReceivables
      .map(item => ({
        item,
        cls: isUpcomingView
          ? {
              visible: item.status === 'Pendente',
              countsInPeriodReceivable: item.status === 'Pendente',
              countsInPeriodReceived: false,
              countsInAccumulatedOverdue: false,
            }
          : classifyReceivablePeriod({
              status: item.status,
              dueDate: item.dueDate,
              issueOrBaseDate: item.sDate,
              paymentDate: item.paymentDate,
            }),
      }))
      .filter(({ item, cls }) => {
        if (!cls.visible) return false;

        const inv = item.linkedInvoice || findReceivableRecord(invoicesMap, item.shipmentId, item.cteNumber);
        if (searchTerm) {
          const s = searchTerm.toLowerCase();
          const match =
            item.cteNumber.toLowerCase().includes(s) ||
            item.clientName.toLowerCase().includes(s) ||
            item.driverName.toLowerCase().includes(s) ||
            item.horsePlate.toLowerCase().includes(s) ||
            item.shipmentId.toLowerCase().includes(s) ||
            (inv?.invoiceNumber && inv.invoiceNumber.toLowerCase().includes(s)) ||
            (inv?.bankNumber && inv.bankNumber.toLowerCase().includes(s));
          if (!match) return false;
        }

        if (selectedClientId !== 'all' && item.clientId !== selectedClientId) {
          return false;
        }

        if (cteSearchNumber && !item.cteNumber.toLowerCase().includes(cteSearchNumber.toLowerCase())) {
          return false;
        }

        return true;
      });
  }, [activeSection, cteReceivables, searchTerm, selectedClientId, cteSearchNumber, periodRange, invoicesMap]);

  // Filtragem (antes do statusFilter): Manuais
  const filteredManualsBase = useMemo(() => {
    const isUpcomingView = activeSection === 'a_vencer';
    return manualReceivables
      .map(item => ({
        item,
        cls: isUpcomingView
          ? {
              visible: item.status === 'Pendente',
              countsInPeriodReceivable: item.status === 'Pendente',
              countsInPeriodReceived: false,
              countsInAccumulatedOverdue: false,
            }
          : classifyReceivablePeriod({
              status: item.status,
              dueDate: item.dueDate,
              paymentDate: item.paymentDate,
            }),
      }))
      .filter(({ item, cls }) => {
        if (!cls.visible) return false;

        const inv = invoicesMap[item.id];
        if (searchTerm) {
          const s = searchTerm.toLowerCase();
          const match =
            item.description.toLowerCase().includes(s) ||
            item.clientName.toLowerCase().includes(s) ||
            item.category.toLowerCase().includes(s) ||
            (item.documentNumber && item.documentNumber.toLowerCase().includes(s)) ||
            (inv?.invoiceNumber && inv.invoiceNumber.toLowerCase().includes(s));
          if (!match) return false;
        }

        return true;
      });
  }, [activeSection, manualReceivables, searchTerm, periodRange, invoicesMap]);

  // Lista Consolidada Base (antes do statusFilter — usada para os KPIs baterem 100% com o cabeçalho do Financeiro)
  const consolidatedListBase = useMemo(() => {
    const list: Array<{
      id: string;
      kind: 'atua_group' | 'cte' | 'manual';
      docNumber: string;
      title: string;
      clientName: string;
      categoryOrRoute: string;
      dueDate: string;
      receivableAmount: number;
      status: 'Pendente' | 'Recebido' | 'Atrasado';
      countsInPeriodReceivable: boolean;
      countsInPeriodReceived: boolean;
      countsInAccumulatedOverdue: boolean;
      documentUrl?: string | null;
      cteDocs: Array<{ shipmentId: string; cteNumber: string; cteUrl: string }>;
      details?: string;
      invoice?: CteInvoice;
      originalItem: any;
    }> = [];

    if (activeSection === 'all' || activeSection === 'a_vencer' || activeSection === 'atua_group') {
      filteredAtuaGroupsBase.forEach(({ grp, cls }) => {
        const ctesLabel =
          grp.ctes.length === 0
            ? 'Título importado do Atua (sem CT-e listado)'
            : grp.ctes.length === 1
            ? `CT-e ${grp.ctes[0]}`
            : `${grp.ctes.length} CT-es vinculados (${grp.ctes.slice(0, 5).join(', ')}${grp.ctes.length > 5 ? '...' : ''})`;

        const seenUrls = new Set<string>();
        const cteDocs: Array<{ shipmentId: string; cteNumber: string; cteUrl: string }> = [];
        for (const ls of grp.linkedShipments) {
          if (ls.cteUrl && !seenUrls.has(ls.cteUrl)) {
            seenUrls.add(ls.cteUrl);
            cteDocs.push({
              shipmentId: ls.shipmentId,
              cteNumber: ls.cteNumber,
              cteUrl: ls.cteUrl,
            });
          }
        }

        list.push({
          id: grp.id,
          kind: 'atua_group',
          docNumber: grp.invoiceNumber,
          title: `${grp.bankNumber ? `Banco: ${grp.bankNumber} • ` : ''}Parc. ${grp.installment || '1/1'}${grp.portador ? ` • ${grp.portador}` : ''}`,
          clientName: grp.clientName,
          categoryOrRoute: ctesLabel,
          dueDate: grp.dueDate,
          receivableAmount: grp.receivableAmount,
          status: grp.status,
          countsInPeriodReceivable: cls.countsInPeriodReceivable,
          countsInPeriodReceived: cls.countsInPeriodReceived,
          countsInAccumulatedOverdue: cls.countsInAccumulatedOverdue,
          documentUrl: cteDocs[0]?.cteUrl || null,
          cteDocs,
          details: grp.linkedShipments.length > 0
            ? `${grp.linkedShipments.length} de ${grp.ctes.length} CT-es na Planilha`
            : (grp.ctes.length > 0 ? `${grp.ctes.length} CT-e(s) no relatório Atua` : undefined),
          invoice: grp.invoice,
          originalItem: grp,
        });
      });
    }

    if (activeSection === 'all' || activeSection === 'a_vencer' || activeSection === 'cte') {
      const atuaExcelCutoffYmd = getAuthoritativeAtuaExcelCutoffDate(invoicesMap);
      filteredCtesBase.forEach(({ item: cte, cls }) => {
        // Na visão consolidada "Todos" e "A Vencer", evita somar/duplicar CT-es que já estão agrupados em um título pai 1:N
        // ou embarques finalizados dentro do corte já coberto pelo Relatório Analítico de Títulos do Atua
        if (activeSection === 'all' || activeSection === 'a_vencer') {
          const normCtes = extractNormalizedCtes(cte.cteNumber);
          const coveredByCutoff = Boolean(
            atuaExcelCutoffYmd &&
            cte.shipmentStatus === ShipmentStatus.Finalizado &&
            cte.sDate &&
            cte.sDate <= atuaExcelCutoffYmd
          );
          const isCovered =
            coveredByCutoff ||
            coveredByAtuaGroup.shipmentIds.has(cte.shipmentId) ||
            normCtes.some(n =>
              coveredByAtuaGroup.cteClientPairs.some(
                pair =>
                  pair.cte === n &&
                  areReceivablePartiesCompatible(pair.clientName, pair.clientCnpj, cte.clientName, cte.clientCnpj)
              )
            );
          if (isCovered) return;
        }

        const inv = cte.linkedInvoice || findReceivableRecord(invoicesMap, cte.shipmentId, cte.cteNumber, {
          clientName: cte.clientName,
          clientCnpj: cte.clientCnpj,
          expectedAmount: cte.receivableAmount,
        });
        list.push({
          id: cte.id,
          kind: 'cte',
          docNumber: `CT-e nº ${cte.cteNumber}`,
          title: `Embarque ${cte.shipmentId} • ${cte.driverName} (${cte.horsePlate})`,
          clientName: cte.clientName,
          categoryOrRoute: `Frete Empresa • ${cte.origin} → ${cte.destination}`,
          dueDate: normalizeDateToYmd(inv?.dueDate) || cte.dueDate,
          receivableAmount: cte.receivableAmount,
          status: cte.status,
          countsInPeriodReceivable: cls.countsInPeriodReceivable,
          countsInPeriodReceived: cls.countsInPeriodReceived,
          countsInAccumulatedOverdue: cls.countsInAccumulatedOverdue,
          documentUrl: cte.cteUrl,
          cteDocs: cte.cteUrl
            ? [{ shipmentId: cte.shipmentId, cteNumber: cte.cteNumber, cteUrl: cte.cteUrl }]
            : [],
          details: `${cte.tonnage.toLocaleString('pt-BR')} ton`,
          invoice: inv,
          originalItem: cte,
        });
      });
    }

    if (activeSection === 'all' || activeSection === 'a_vencer' || activeSection === 'manual') {
      filteredManualsBase.forEach(({ item: man, cls }) => {
        const inv = invoicesMap[man.id] || (man.documentNumber?.startsWith('FAT-') ? {
          id: `inv_man_${man.id}`,
          transactionId: man.id,
          invoiceNumber: man.documentNumber,
          issueDate: man.dueDate,
          dueDate: man.dueDate,
          amount: man.receivableAmount,
          paymentMethod: 'Boleto Bancário',
          clientName: man.clientName,
          createdAt: new Date().toISOString()
        } : undefined);

        list.push({
          id: `man_${man.id}`,
          kind: 'manual',
          docNumber: man.documentNumber ? `Doc ${man.documentNumber}` : 'Avulso',
          title: man.description,
          clientName: man.clientName,
          categoryOrRoute: man.category,
          dueDate: normalizeDateToYmd(inv?.dueDate) || man.dueDate,
          receivableAmount: man.receivableAmount,
          status: man.status,
          countsInPeriodReceivable: cls.countsInPeriodReceivable,
          countsInPeriodReceived: cls.countsInPeriodReceived,
          countsInAccumulatedOverdue: cls.countsInAccumulatedOverdue,
          cteDocs: [],
          invoice: invoicesMap[man.id] || inv,
          originalItem: man,
        });
      });
    }

    if (activeSection === 'a_vencer') {
      // Na janela "A Vencer", ordena cronologicamente por vencimento crescente (mesma ordem do Relatório CreditoAVencer)
      return list.sort((a, b) => {
        const cmp = (a.dueDate || '').localeCompare(b.dueDate || '');
        if (cmp !== 0) return cmp;
        return a.docNumber.localeCompare(b.docNumber, 'pt-BR', { numeric: true });
      });
    }

    return list.sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime());
  }, [activeSection, filteredAtuaGroupsBase, filteredCtesBase, filteredManualsBase, coveredByAtuaGroup, invoicesMap]);

  // Subtotais agrupados por data de vencimento (Cronograma CreditoAVencer na aba "A Vencer")
  const upcomingByDueDate = useMemo(() => {
    if (activeSection !== 'a_vencer') return [];
    const map = new Map<string, { dueDate: string; count: number; total: number }>();
    for (const item of consolidatedListBase) {
      const d = item.dueDate || '-';
      const prev = map.get(d) || { dueDate: d, count: 0, total: 0 };
      prev.count += 1;
      prev.total = Number((prev.total + item.receivableAmount).toFixed(2));
      map.set(d, prev);
    }
    return Array.from(map.values()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [activeSection, consolidatedListBase]);

  // Lista exibida na tabela (aplica o filtro de status selecionado nos cards ou dropdown e data na aba A Vencer)
  const consolidatedList = useMemo(() => {
    let base = consolidatedListBase;
    if (activeSection === 'a_vencer' && selectedUpcomingDueDate !== 'all') {
      base = base.filter(i => i.dueDate === selectedUpcomingDueDate);
    }
    if (statusFilter === 'all') return base;
    if (statusFilter === 'Aberto') return base.filter(i => i.countsInPeriodReceivable);
    if (statusFilter === 'Pendente') return base.filter(i => i.status === 'Pendente' && i.countsInPeriodReceivable);
    if (statusFilter === 'Recebido') return base.filter(i => i.countsInPeriodReceived);
    if (statusFilter === 'Atrasado') return base.filter(i => i.countsInAccumulatedOverdue);
    return base.filter(i => i.status === statusFilter);
  }, [consolidatedListBase, activeSection, selectedUpcomingDueDate, statusFilter]);

  // KPIs — 100% sincronizados com os cards do cabeçalho global (A RECEBER, RECEBIDO e VENCIDOS)
  const kpiPending = useMemo(() => {
    return Number(
      consolidatedListBase
        .filter(i => i.countsInPeriodReceivable)
        .reduce((acc, i) => acc + i.receivableAmount, 0)
        .toFixed(2)
    );
  }, [consolidatedListBase]);

  const kpiReceived = useMemo(() => {
    return Number(
      consolidatedListBase
        .filter(i => i.countsInPeriodReceived)
        .reduce((acc, i) => acc + i.receivableAmount, 0)
        .toFixed(2)
    );
  }, [consolidatedListBase]);

  const kpiOverdueItems = useMemo(() => {
    return consolidatedListBase.filter(i => i.countsInAccumulatedOverdue);
  }, [consolidatedListBase]);

  const kpiOverdue = useMemo(() => {
    return Number(
      kpiOverdueItems.reduce((acc, i) => acc + i.receivableAmount, 0).toFixed(2)
    );
  }, [kpiOverdueItems]);

  const kpiOverdueCount = kpiOverdueItems.length;

  const kpiTotal = useMemo(() => {
    return Number((kpiPending + kpiReceived).toFixed(2));
  }, [kpiPending, kpiReceived]);

  const subtotalAtuaGroups = useMemo(
    () =>
      Number(
        consolidatedListBase
          .filter(i => i.kind === 'atua_group' && (i.countsInPeriodReceivable || i.countsInPeriodReceived))
          .reduce((acc, i) => acc + i.receivableAmount, 0)
          .toFixed(2)
      ),
    [consolidatedListBase]
  );
  const subtotalCtes = useMemo(
    () =>
      Number(
        consolidatedListBase
          .filter(i => i.kind === 'cte' && (i.countsInPeriodReceivable || i.countsInPeriodReceived))
          .reduce((acc, i) => acc + i.receivableAmount, 0)
          .toFixed(2)
      ),
    [consolidatedListBase]
  );
  const subtotalManuals = useMemo(
    () =>
      Number(
        consolidatedListBase
          .filter(i => i.kind === 'manual' && (i.countsInPeriodReceivable || i.countsInPeriodReceived))
          .reduce((acc, i) => acc + i.receivableAmount, 0)
          .toFixed(2)
      ),
    [consolidatedListBase]
  );

  // Submit Lançamento Manual
  const handleSubmitManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description || !amount || !dueDate) return;

    const parsedAmount = parseBrazilianCurrency(amount);
    if (parsedAmount <= 0) {
      alert('Informe um valor válido.');
      return;
    }

    onAddTransaction({
      type: 'receivable',
      description,
      amount: parsedAmount,
      dueDate,
      status: FinancialTransactionStatus.Pendente,
      category,
      supplierOrClientName: clientName || undefined,
      documentNumber: documentNumber || undefined,
      notes: notes || undefined,
    });

    setDescription('');
    setAmount('');
    setClientName('');
    setDocumentNumber('');
    setNotes('');
    setIsModalOpen(false);
  };

  // Deriva automaticamente a modalidade com base nos documentos (Boleto x Fatura x Depósito)
  const deriveBillingModality = (hasBoletoDoc: boolean, hasFaturaDoc: boolean, fallbackMethod?: string): ReceivableBillingModality => {
    if (hasBoletoDoc && hasFaturaDoc) return 'BOLETO / FATURA';
    const upper = String(fallbackMethod || '')
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (upper.includes('DEPOSIT') || upper.includes('TRANSF')) {
      return hasBoletoDoc ? 'BOLETO' : 'DEPÓSITO / TRANSFERÊNCIA';
    }
    if (hasFaturaDoc && !hasBoletoDoc) return 'FATURA';
    if (hasBoletoDoc && !hasFaturaDoc) return 'BOLETO';
    if (upper.includes('BOLETO') && upper.includes('FATURA')) return 'BOLETO / FATURA';
    if (upper.includes('FATURA') && !upper.includes('BOLETO')) return 'FATURA';
    return 'BOLETO';
  };

  // Salvar Fatura / Boleto Vinculado
  const handleOpenInvoiceModal = (item: any) => {
    setInvoiceTargetItem(item);
    setPendingFaturaFile(null);
    setPendingBoletoFile(null);
    setExtractionFeedback(null);
    setIsExtractingDoc(null);
    setInvoiceModalError(null);
    const existing: CteInvoice | undefined = item.invoice;

    if (existing) {
      const resolved = resolveReceivableDocs(existing);
      setFormInvoiceNumber(existing.invoiceNumber || '');
      setFormIssueDate(normalizeDateToYmd(existing.issueDate) || todayStr);
      setFormDueDate(normalizeDateToYmd(existing.dueDate) || normalizeDateToYmd(item.dueDate) || todayStr);
      setFormInvoiceAmount(existing.amount ? existing.amount.toFixed(2).replace('.', ',') : (item.receivableAmount ? item.receivableAmount.toFixed(2).replace('.', ',') : ''));
      setFormBillingModality(resolved.modality);
      setFormPaymentMethod(existing.paymentMethod || resolved.modality);
      setFormBarcode(existing.barcode || '');
      setFormPixKey(existing.pixKey || '');
      setFormFaturaFileUrl(resolved.faturaPdfUrl || '');
      setFormFaturaFileName(resolved.faturaFileName || '');
      setFormFaturaFileType(existing.faturaFileType || (resolved.faturaPdfUrl ? 'application/pdf' : ''));
      setFormBoletoFileUrl(resolved.boletoPdfUrl || '');
      setFormBoletoFileName(resolved.boletoFileName || '');
      setFormBoletoFileType(existing.boletoFileType || existing.fileType || (resolved.boletoPdfUrl ? 'application/pdf' : ''));
      setFormInvoiceNotes(existing.notes || '');
    } else {
      // Sugestão de número da fatura
      const defaultNumber = item.kind === 'cte' && item.originalItem.cteNumber && item.originalItem.cteNumber !== 'S/N'
        ? `FAT-${item.originalItem.cteNumber}`
        : (item.docNumber?.startsWith('FAT-') ? item.docNumber : `FAT-${Math.floor(1000 + Math.random() * 9000)}`);

      setFormInvoiceNumber(defaultNumber);
      setFormIssueDate(item.originalItem?.emissionDate ? item.originalItem.emissionDate.split(' ')[0] : todayStr);
      setFormDueDate(item.dueDate || todayStr);
      setFormInvoiceAmount(item.receivableAmount ? item.receivableAmount.toFixed(2).replace('.', ',') : '');
      setFormBillingModality('BOLETO');
      setFormPaymentMethod('BOLETO');
      setFormBarcode('');
      setFormPixKey('');
      setFormFaturaFileUrl('');
      setFormFaturaFileName('');
      setFormFaturaFileType('');
      setFormBoletoFileUrl('');
      setFormBoletoFileName('');
      setFormBoletoFileType('');
      setFormInvoiceNotes('');
    }

    setIsInvoiceModalOpen(true);
  };

  const applyDueDatePreset = (days: number) => {
    const base = formIssueDate ? new Date(formIssueDate + 'T00:00:00') : new Date();
    const newDate = new Date(base.getTime() + days * 86400000);
    setFormDueDate(newDate.toISOString().split('T')[0]);
  };

  const copyToClipboard = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2500);
  };

  const runDocumentExtraction = async (
    kind: 'fatura' | 'boleto',
    source: File | string,
    fileNameHint: string,
    nextModality: ReceivableBillingModality
  ) => {
    setIsExtractingDoc(kind);
    try {
      let extractedDue: string | undefined;
      let extractedAmount: number | undefined;
      let extractedIssue: string | undefined;
      let extractedBarcode: string | undefined;
      let extractedFaturaNum: string | undefined;
      let extractedDocNum: string | undefined;
      let extractedPayerName: string | undefined;
      let extractedPayerCnpj: string | undefined;

      if (kind === 'boleto') {
        const boletoData = await extractDataFromBoletoFile(source, fileNameHint);
        extractedDue = boletoData.dueDate;
        extractedAmount = boletoData.payableAmount;
        extractedIssue = boletoData.issueDate;
        extractedBarcode = boletoData.digitableLine;
        extractedFaturaNum = boletoData.faturaNumber;
        extractedDocNum = boletoData.faturaNumber || boletoData.documentNumber;
        extractedPayerName = boletoData.payerName;
        extractedPayerCnpj = boletoData.payerCnpjCpf;

        if (!extractedDue || extractedAmount === undefined || !extractedFaturaNum) {
          const invFallback = await extractDataFromInvoiceFile(source, fileNameHint).catch(() => null);
          if (invFallback) {
            if (!extractedDue && invFallback.dueDate) extractedDue = invFallback.dueDate;
            if (extractedAmount === undefined) extractedAmount = invFallback.payableAmount ?? invFallback.totalAmount;
            if (!extractedIssue && invFallback.issueDate) extractedIssue = invFallback.issueDate;
            if (!extractedFaturaNum && invFallback.faturaNumber) extractedFaturaNum = invFallback.faturaNumber;
            if (!extractedDocNum && (invFallback.faturaNumber || invFallback.invoiceNumber)) {
              extractedDocNum = invFallback.faturaNumber || invFallback.invoiceNumber;
            }
            if (!extractedPayerName && invFallback.payerName) extractedPayerName = invFallback.payerName;
            if (!extractedPayerCnpj && invFallback.payerCnpjCpf) extractedPayerCnpj = invFallback.payerCnpjCpf;
          }
        }
      } else {
        const invData = await extractDataFromInvoiceFile(source, fileNameHint).catch(() => null);
        extractedDue = invData?.dueDate;
        extractedAmount = invData?.payableAmount ?? invData?.totalAmount;
        extractedIssue = invData?.issueDate;
        extractedFaturaNum = invData?.faturaNumber;
        extractedDocNum = invData?.faturaNumber || invData?.invoiceNumber;
        extractedPayerName = invData?.payerName;
        extractedPayerCnpj = invData?.payerCnpjCpf;

        // Muitas faturas de transporte trazem também vencimento/linha digitável no padrão boleto
        if (!extractedDue || extractedAmount === undefined) {
          const boletoComplement = await extractDataFromBoletoFile(source, fileNameHint).catch(() => null);
          if (boletoComplement) {
            if (!extractedDue && boletoComplement.dueDate) extractedDue = boletoComplement.dueDate;
            if (extractedAmount === undefined && boletoComplement.payableAmount !== undefined) {
              extractedAmount = boletoComplement.payableAmount;
            }
            if (!extractedIssue && boletoComplement.issueDate) extractedIssue = boletoComplement.issueDate;
            if (!extractedBarcode && boletoComplement.digitableLine) extractedBarcode = boletoComplement.digitableLine;
            if (!extractedFaturaNum && boletoComplement.faturaNumber) extractedFaturaNum = boletoComplement.faturaNumber;
            if (!extractedDocNum && (boletoComplement.faturaNumber || boletoComplement.documentNumber)) {
              extractedDocNum = boletoComplement.faturaNumber || boletoComplement.documentNumber;
            }
            if (!extractedPayerName && boletoComplement.payerName) extractedPayerName = boletoComplement.payerName;
            if (!extractedPayerCnpj && boletoComplement.payerCnpjCpf) extractedPayerCnpj = boletoComplement.payerCnpjCpf;
          }
        }
      }

      if (extractedDue) {
        setFormDueDate(extractedDue);
      }
      if (extractedIssue && !formIssueDate) {
        setFormIssueDate(extractedIssue);
      }
      if (extractedBarcode && !formBarcode) {
        setFormBarcode(extractedBarcode);
      }

      // Quando o PDF traz explicitamente "Nº FATURA" (ex: 99), atualiza o Nº da Fatura corretamente
      const formattedExtractedFat = extractedFaturaNum
        ? (/^fat/i.test(extractedFaturaNum) ? extractedFaturaNum : `FAT-${extractedFaturaNum}`)
        : extractedDocNum
        ? (kind === 'fatura' && !/^fat/i.test(extractedDocNum) ? `FAT-${extractedDocNum}` : extractedDocNum)
        : undefined;

      if (formattedExtractedFat) {
        if (extractedFaturaNum || kind === 'fatura' || !formInvoiceNumber.trim()) {
          setFormInvoiceNumber(formattedExtractedFat);
        }
      }

      // Validação de compatibilidade de Cliente/Pagador lido no PDF vs lançamento atual
      let clientMismatchWarning: string | undefined;
      if ((extractedPayerName || extractedPayerCnpj) && invoiceTargetItem) {
        const targetClientName = invoiceTargetItem.clientName;
        const targetClientCnpj = invoiceTargetItem.originalItem?.clientCnpj;
        if (!areReceivablePartiesCompatible(extractedPayerName, extractedPayerCnpj, targetClientName, targetClientCnpj)) {
          clientMismatchWarning = `Divergência de Cliente/Pagador: o PDF indica "${extractedPayerName || extractedPayerCnpj}", mas este lançamento pertence a "${targetClientName}". Confira antes de salvar!`;
        }
      }

      const cteAmt = Number(invoiceTargetItem?.receivableAmount || 0);
      let amountMatches: boolean | undefined;
      if (extractedAmount !== undefined && extractedAmount > 0) {
        setFormInvoiceAmount(extractedAmount.toFixed(2).replace('.', ','));
        if (cteAmt > 0) {
          amountMatches = Math.abs(extractedAmount - cteAmt) <= 0.05;
        }
      }

      const parts: string[] = [];
      if (formattedExtractedFat) parts.push(`Fatura: ${formattedExtractedFat}`);
      if (extractedDue) parts.push(`Vencimento: ${new Date(extractedDue + 'T00:00:00').toLocaleDateString('pt-BR')}`);
      if (extractedAmount !== undefined && extractedAmount > 0) parts.push(`Valor: ${formatBrl(extractedAmount)}`);
      parts.push(`Modalidade: ${nextModality}`);

      setExtractionFeedback({
        kind,
        dueDate: extractedDue,
        amount: extractedAmount,
        cteAmount: cteAmt > 0 ? cteAmt : undefined,
        modality: nextModality,
        amountMatches,
        clientMismatchWarning,
        message: extractedDue || (extractedAmount && extractedAmount > 0) || formattedExtractedFat
          ? `Leitura automática (${kind === 'boleto' ? 'Boleto' : 'Fatura'}): ${parts.join(' • ')}`
          : `${kind === 'boleto' ? 'Boleto' : 'Fatura'} lido (${nextModality}). Confira o Nº da Fatura, vencimento e valor manualmente.`,
      });
    } catch (err) {
      console.warn('[AccountsReceivableTab] Erro na extração automática:', err);
      setExtractionFeedback({
        kind,
        modality: nextModality,
        message: `Não foi possível ler automaticamente o PDF da ${kind === 'fatura' ? 'Fatura' : 'Boleto'}. Edite os campos manualmente se necessário.`,
      });
    } finally {
      setIsExtractingDoc(null);
    }
  };

  /**
   * Faz upload/pré-visualização de anexo distinto (Fatura PDF ou Boleto PDF)
   * e executa leitura automática de Nº da Fatura, Data de Vencimento, Valor e Modalidade.
   */
  const handleAttachmentSelect = async (kind: 'fatura' | 'boleto', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      setInvoiceModalError('O arquivo selecionado é maior que 15MB. Por favor, escolha um arquivo menor.');
      return;
    }

    setInvoiceModalError(null);
    const previewUrl = URL.createObjectURL(file);

    const nextHasFatura = kind === 'fatura' ? true : Boolean(formFaturaFileUrl || pendingFaturaFile);
    const nextHasBoleto = kind === 'boleto' ? true : Boolean(formBoletoFileUrl || pendingBoletoFile);

    if (kind === 'fatura') {
      if (formFaturaFileUrl.startsWith('blob:')) URL.revokeObjectURL(formFaturaFileUrl);
      setPendingFaturaFile(file);
      setFormFaturaFileUrl(previewUrl);
      setFormFaturaFileName(file.name);
      setFormFaturaFileType(file.type);
    } else {
      if (formBoletoFileUrl.startsWith('blob:')) URL.revokeObjectURL(formBoletoFileUrl);
      setPendingBoletoFile(file);
      setFormBoletoFileUrl(previewUrl);
      setFormBoletoFileName(file.name);
      setFormBoletoFileType(file.type);
    }

    const nextModality = deriveBillingModality(nextHasBoleto, nextHasFatura);
    setFormBillingModality(nextModality);
    setFormPaymentMethod(nextModality);

    await runDocumentExtraction(kind, file, file.name, nextModality);
    e.target.value = '';
  };

  /**
   * Re-lê um PDF já anexado (na nuvem ou recém-selecionado) para extrair o Nº FATURA / Vencimento / Valor corretos.
   */
  const handleReExtractAttachedPdf = async (kind: 'fatura' | 'boleto') => {
    const source = kind === 'fatura' ? (pendingFaturaFile || formFaturaFileUrl) : (pendingBoletoFile || formBoletoFileUrl);
    const fileNameHint = kind === 'fatura' ? (formFaturaFileName || 'fatura.pdf') : (formBoletoFileName || 'boleto.pdf');
    if (!source) return;
    const currentMod = deriveBillingModality(Boolean(formBoletoFileUrl || pendingBoletoFile), Boolean(formFaturaFileUrl || pendingFaturaFile), formBillingModality);
    await runDocumentExtraction(kind, source, fileNameHint, currentMod);
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceTargetItem || isSavingInvoice) return;

    setIsSavingInvoice(true);
    setInvoiceModalError(null);
    setCloudSyncError(null);

    try {
      const parsedAmt = parseBrazilianCurrency(formInvoiceAmount) || invoiceTargetItem.receivableAmount;
      const existingInv: CteInvoice | undefined = invoiceTargetItem.invoice;
      const enteredInvNumNorm = formInvoiceNumber.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const existingInvNumNorm = String(existingInv?.invoiceNumber || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      // Se estamos editando um CT-e individual e o operador informou/extraiu um Nº de Fatura diferente
      // de uma fatura agrupada Atua antiga (ex.: FAT-99 em vez de FAT-2156), grava como registro individual 1:1 do CT-e
      const isDetachingToIndividualCte = Boolean(
        invoiceTargetItem.kind === 'cte' &&
        existingInv &&
        isGroupedAtuaReceivable(existingInv) &&
        enteredInvNumNorm &&
        existingInvNumNorm &&
        enteredInvNumNorm !== existingInvNumNorm
      );
      const isEditingGroupedParent = Boolean(
        !isDetachingToIndividualCte &&
        (invoiceTargetItem.kind === 'atua_group' ||
          (existingInv && isGroupedAtuaReceivable(existingInv)))
      );
      const itemKey =
        invoiceTargetItem.kind === 'atua_group'
          ? (invoiceTargetItem.originalItem.mapKey || existingInv?.id || invoiceTargetItem.id)
          : isEditingGroupedParent
          ? (invoiceTargetItem.originalItem?.linkedInvoiceKey || existingInv?.id || invoiceTargetItem.id)
          : invoiceTargetItem.kind === 'cte'
          ? (invoiceTargetItem.originalItem.shipmentId || invoiceTargetItem.id)
          : (invoiceTargetItem.originalItem.id || invoiceTargetItem.id);

      let finalFaturaUrl = formFaturaFileUrl && !formFaturaFileUrl.startsWith('blob:') ? formFaturaFileUrl : '';
      let finalFaturaName = formFaturaFileName;
      let finalFaturaType = formFaturaFileType;

      let finalBoletoUrl = formBoletoFileUrl && !formBoletoFileUrl.startsWith('blob:') ? formBoletoFileUrl : '';
      let finalBoletoName = formBoletoFileName;
      let finalBoletoType = formBoletoFileType;

      if (!isDemoUser(currentUser)) {
        if (pendingFaturaFile) {
          const uploadRes = await uploadReceivableInvoiceAttachment(
            pendingFaturaFile,
            `${String(itemKey)}_fatura`,
            formFaturaFileName || pendingFaturaFile.name,
            formFaturaFileType || pendingFaturaFile.type
          );
          if (!uploadRes.ok) {
            setInvoiceModalError(`Falha ao salvar PDF da Fatura na nuvem: ${uploadRes.error}`);
            setIsSavingInvoice(false);
            return;
          }
          finalFaturaUrl = uploadRes.url;
          finalFaturaName = uploadRes.fileName;
          finalFaturaType = uploadRes.fileType;
        } else if (finalFaturaUrl.startsWith('data:')) {
          const uploadRes = await uploadReceivableInvoiceAttachment(
            finalFaturaUrl,
            `${String(itemKey)}_fatura`,
            formFaturaFileName,
            formFaturaFileType
          );
          if (uploadRes.ok) {
            finalFaturaUrl = uploadRes.url;
            finalFaturaName = uploadRes.fileName;
            finalFaturaType = uploadRes.fileType;
          }
        }

        if (pendingBoletoFile) {
          const uploadRes = await uploadReceivableInvoiceAttachment(
            pendingBoletoFile,
            `${String(itemKey)}_boleto`,
            formBoletoFileName || pendingBoletoFile.name,
            formBoletoFileType || pendingBoletoFile.type
          );
          if (!uploadRes.ok) {
            setInvoiceModalError(`Falha ao salvar PDF do Boleto na nuvem: ${uploadRes.error}`);
            setIsSavingInvoice(false);
            return;
          }
          finalBoletoUrl = uploadRes.url;
          finalBoletoName = uploadRes.fileName;
          finalBoletoType = uploadRes.fileType;
        } else if (finalBoletoUrl.startsWith('data:')) {
          const uploadRes = await uploadReceivableInvoiceAttachment(
            finalBoletoUrl,
            `${String(itemKey)}_boleto`,
            formBoletoFileName,
            formBoletoFileType
          );
          if (uploadRes.ok) {
            finalBoletoUrl = uploadRes.url;
            finalBoletoName = uploadRes.fileName;
            finalBoletoType = uploadRes.fileType;
          }
        }
      } else {
        if (pendingFaturaFile) finalFaturaUrl = formFaturaFileUrl;
        if (pendingBoletoFile) finalBoletoUrl = formBoletoFileUrl;
      }

      const computedModality = deriveBillingModality(
        Boolean(finalBoletoUrl || formBarcode.trim()),
        Boolean(finalFaturaUrl),
        formBillingModality || formPaymentMethod
      );

      const newInvoice: CteInvoice = {
        ...(isDetachingToIndividualCte ? {} : (existingInv || {})),
        id: isDetachingToIndividualCte
          ? `inv_${Date.now()}`
          : (existingInv?.id || (isEditingGroupedParent ? String(itemKey) : `inv_${Date.now()}`)),
        shipmentId: isEditingGroupedParent
          ? existingInv?.shipmentId
          : (invoiceTargetItem.kind === 'cte' ? invoiceTargetItem.originalItem.shipmentId : undefined),
        cteNumber: isEditingGroupedParent
          ? existingInv?.cteNumber
          : (invoiceTargetItem.kind === 'cte' ? invoiceTargetItem.originalItem.cteNumber : undefined),
        ctes: isDetachingToIndividualCte
          ? (invoiceTargetItem.originalItem?.cteNumber ? extractNormalizedCtes(invoiceTargetItem.originalItem.cteNumber) : undefined)
          : existingInv?.ctes,
        shipmentIds: isDetachingToIndividualCte
          ? (invoiceTargetItem.originalItem?.shipmentId ? [invoiceTargetItem.originalItem.shipmentId] : undefined)
          : existingInv?.shipmentIds,
        bankNumber: isDetachingToIndividualCte ? undefined : existingInv?.bankNumber,
        installment: isDetachingToIndividualCte ? '1/1' : existingInv?.installment,
        portador: isDetachingToIndividualCte ? undefined : existingInv?.portador,
        atuaReportType: isDetachingToIndividualCte ? 'manual' : existingInv?.atuaReportType,
        atuaImportedAt: isDetachingToIndividualCte ? undefined : existingInv?.atuaImportedAt,
        rawCtesObservation: isDetachingToIndividualCte ? undefined : existingInv?.rawCtesObservation,
        transactionId: invoiceTargetItem.kind === 'manual' ? invoiceTargetItem.originalItem.id : existingInv?.transactionId,
        invoiceNumber: formInvoiceNumber.trim() || `FAT-${Date.now().toString().slice(-4)}`,
        issueDate: formIssueDate || todayStr,
        dueDate: formDueDate || invoiceTargetItem.dueDate,
        amount: parsedAmt,
        balanceAmount: parsedAmt,
        paymentMethod: formPaymentMethod || computedModality,
        billingModality: computedModality,
        barcode: formBarcode.trim() || undefined,
        pixKey: formPixKey.trim() || undefined,
        // Limpa campo legado `fileUrl` para impedir qualquer fallback cruzado entre Fatura e Boleto
        fileUrl: undefined,
        fileName: undefined,
        fileType: undefined,
        // Campos estritamente distintos de PDF (sem mistura entre Fatura e Boleto)
        faturaFileUrl: finalFaturaUrl || undefined,
        faturaFileName: finalFaturaName || undefined,
        faturaFileType: finalFaturaType || undefined,
        boletoFileUrl: finalBoletoUrl || undefined,
        boletoFileName: finalBoletoName || undefined,
        boletoFileType: finalBoletoType || undefined,
        paymentDate: existingInv?.paymentDate || paymentDates[String(itemKey)],
        notes: formInvoiceNotes.trim() || undefined,
        clientName: existingInv?.clientName || invoiceTargetItem.clientName,
        clientCnpj: existingInv?.clientCnpj || invoiceTargetItem.originalItem?.clientCnpj,
        origin: existingInv?.origin || invoiceTargetItem.originalItem?.origin,
        destination: existingInv?.destination || invoiceTargetItem.originalItem?.destination,
        tonnage: existingInv?.tonnage ?? invoiceTargetItem.originalItem?.tonnage,
        driverName: existingInv?.driverName || invoiceTargetItem.originalItem?.driverName,
        horsePlate: existingInv?.horsePlate || invoiceTargetItem.originalItem?.horsePlate,
        createdAt: existingInv?.createdAt || new Date().toISOString()
      };

      const updated: Record<string, CteInvoice> = { ...invoicesMap, [String(itemKey)]: newInvoice };
      // Se desvinculou este CT-e de uma fatura agrupada Atua antiga, remove este shipmentId do grupo antigo
      if (isDetachingToIndividualCte && invoiceTargetItem.originalItem?.linkedInvoiceKey) {
        const oldGroupKey = String(invoiceTargetItem.originalItem.linkedInvoiceKey);
        const oldGroup = updated[oldGroupKey];
        const shipIdToDetach = invoiceTargetItem.originalItem?.shipmentId;
        if (oldGroup && shipIdToDetach && Array.isArray(oldGroup.shipmentIds)) {
          updated[oldGroupKey] = {
            ...oldGroup,
            shipmentIds: oldGroup.shipmentIds.filter(id => id !== shipIdToDetach),
          };
        }
      }
      if (!isEditingGroupedParent) {
        if (invoiceTargetItem.kind === 'cte' && invoiceTargetItem.id) {
          updated[String(invoiceTargetItem.id)] = newInvoice;
        }
        if (invoiceTargetItem.originalItem?.shipmentId) {
          updated[String(invoiceTargetItem.originalItem.shipmentId)] = newInvoice;
        }
      }

      if (!isDemoUser(currentUser)) {
        const saveRes = await saveRemoteReceivablesState(updated, cteStatusOverrides, [], paymentDates);
        if (!saveRes.ok) {
          setInvoiceModalError(`Erro ao gravar fatura no banco de dados: ${saveRes.error || 'verifique sua conexão'}`);
          setIsSavingInvoice(false);
          return;
        }
        if (saveRes.state) {
          setInvoicesMap(saveRes.state.invoicesMap);
          safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, saveRes.state.invoicesMap);
        } else {
          setInvoicesMap(updated);
          safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, updated);
        }
      } else {
        setInvoicesMap(updated);
        safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, updated);
        notifyReceivablesUpdated({
          invoicesMap: updated,
          statusOverrides: cteStatusOverrides,
          paymentDates,
          updatedAt: new Date().toISOString(),
        });
      }

      recordFinancialAuditLog({
        module: 'receivables',
        action: existingInv ? (pendingFaturaFile || pendingBoletoFile ? 'attachment' : 'update') : 'create',
        user: currentUser,
        entityLabel: newInvoice.invoiceNumber,
        fieldName: pendingFaturaFile || pendingBoletoFile ? 'Anexo / Cobrança' : 'Fatura / Boleto',
        previousValue: existingInv ? `${existingInv.invoiceNumber} • ${formatBrlAudit(existingInv.amount)} • Venc. ${existingInv.dueDate}` : undefined,
        newValue: `${newInvoice.invoiceNumber} • ${formatBrlAudit(newInvoice.amount)} • Venc. ${newInvoice.dueDate}`,
        description: `${existingInv ? 'Atualizou' : 'Vinculou'} cobrança ${newInvoice.invoiceNumber} (${newInvoice.clientName || invoiceTargetItem.clientName}) — ${formatBrlAudit(newInvoice.amount)} • Modalidade: ${newInvoice.billingModality || newInvoice.paymentMethod}${pendingFaturaFile ? ` • PDF Fatura: ${finalFaturaName}` : ''}${pendingBoletoFile ? ` • PDF Boleto: ${finalBoletoName}` : ''}.`,
      });

      if (formFaturaFileUrl.startsWith('blob:')) URL.revokeObjectURL(formFaturaFileUrl);
      if (formBoletoFileUrl.startsWith('blob:')) URL.revokeObjectURL(formBoletoFileUrl);
      setPendingFaturaFile(null);
      setPendingBoletoFile(null);
      setExtractionFeedback(null);
      setIsInvoiceModalOpen(false);
      setInvoiceTargetItem(null);
    } finally {
      setIsSavingInvoice(false);
    }
  };

  const handleDeleteInvoice = async (item: any) => {
    if (!window.confirm(`Deseja remover o vínculo da fatura "${item.invoice?.invoiceNumber}" deste lançamento?`)) return;

    const itemKey =
      item.kind === 'atua_group'
        ? (item.originalItem.mapKey || item.invoice?.id || item.id)
        : item.originalItem?.linkedInvoiceKey
        ? item.originalItem.linkedInvoiceKey
        : item.kind === 'cte'
        ? (item.originalItem.shipmentId || item.id)
        : (item.originalItem.id || item.id);

    const deletedKeys = Array.from(new Set([
      String(itemKey),
      ...(item.kind !== 'atua_group' && !item.originalItem?.linkedInvoiceKey && item.id ? [String(item.id)] : []),
      ...(item.kind !== 'atua_group' && !item.originalItem?.linkedInvoiceKey && item.originalItem?.shipmentId ? [String(item.originalItem.shipmentId)] : []),
    ]));

    const updated: Record<string, CteInvoice> = { ...invoicesMap };
    deletedKeys.forEach(k => delete updated[k]);

    setInvoicesMap(updated);
    safeSaveLocalStorageJson(STORAGE_CTE_INVOICES_KEY, updated);
    notifyReceivablesUpdated({
      invoicesMap: updated,
      statusOverrides: cteStatusOverrides,
      paymentDates,
      updatedAt: new Date().toISOString(),
    });

    if (!isDemoUser(currentUser)) {
      setCloudSyncError(null);
      const res = await saveRemoteReceivablesState(updated, cteStatusOverrides, deletedKeys, paymentDates);
      if (!res.ok) {
        setCloudSyncError(`Erro ao remover fatura na nuvem: ${res.error || 'tente novamente'}`);
      }
    }

    recordFinancialAuditLog({
      module: 'receivables',
      action: 'delete',
      user: currentUser,
      entityLabel: item.invoice?.invoiceNumber || item.docNumber,
      fieldName: 'Fatura / Boleto',
      previousValue: formatBrlAudit(item.invoice?.amount || item.receivableAmount),
      description: `Removeu vínculo da fatura/boleto "${item.invoice?.invoiceNumber || item.docNumber}" (${item.clientName} • ${formatBrlAudit(item.invoice?.amount || item.receivableAmount)}).`,
    });
  };

  // Exportar CSV
  const handleExportCsv = () => {
    if (consolidatedList.length === 0) return;

    const headers = ['Tipo', 'Documento', 'Cliente / Tomador', 'Rota / Classificação', 'Vencimento', 'Valor a Receber', 'Status', 'Fatura / Boleto', 'Data Lançamento Fatura'];
    const rows = consolidatedList.map(item => [
      item.kind === 'cte' ? 'CT-e / Frete' : 'Avulso',
      item.docNumber,
      `"${item.clientName.replace(/"/g, '""')}"`,
      `"${item.categoryOrRoute.replace(/"/g, '""')}"`,
      new Date(item.dueDate + 'T00:00:00').toLocaleDateString('pt-BR'),
      item.receivableAmount.toFixed(2).replace('.', ','),
      item.status,
      item.invoice ? `"${item.invoice.invoiceNumber}"` : '""',
      item.invoice ? `"${new Date(item.invoice.issueDate + 'T00:00:00').toLocaleDateString('pt-BR')}"` : '""'
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `contas_a_receber_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {cloudSyncError && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{cloudSyncError}</span>
          </div>
          <button
            type="button"
            onClick={() => setCloudSyncError(null)}
            className="text-rose-600 hover:text-rose-800 dark:text-rose-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {importSuccessBanner && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{importSuccessBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportSuccessBanner(null)}
            className="text-emerald-600 hover:text-emerald-800 dark:text-emerald-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* 1. SELETOR DE VISÃO (SUB-ABAS) */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3 bg-white dark:bg-slate-800 p-2 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-1.5 overflow-x-auto p-1">
          <button
            onClick={() => {
              setActiveSection('all');
              setSelectedUpcomingDueDate('all');
            }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSection === 'all'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>Todos os Recebíveis</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/20 text-white font-mono">
              {consolidatedList.length}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveSection('a_vencer');
              setStatusFilter('all');
              setSelectedUpcomingDueDate('all');
            }}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSection === 'a_vencer'
                ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
            title={`Títulos a vencer em aberto — ${formatBrl(upcomingGlobalSummary.total)} (${upcomingGlobalSummary.count} títulos)`}
          >
            <Calendar className={`w-4 h-4 ${activeSection === 'a_vencer' ? 'text-white' : 'text-violet-400'}`} />
            <span>A Vencer</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
              activeSection === 'a_vencer'
                ? 'bg-white/20 text-white'
                : 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300'
            }`}>
              {upcomingGlobalSummary.count}
            </span>
          </button>

          <button
            onClick={() => setActiveSection('atua_group')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSection === 'atua_group'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
          >
            <Layers className="w-4 h-4 text-indigo-400" />
            <span>Faturas Atua (1:N)</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono">
              {atuaGroupReceivables.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSection('cte')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSection === 'cte'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
          >
            <Truck className="w-4 h-4 text-sky-400" />
            <span>CT-e por Cliente</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono">
              {cteReceivables.length}
            </span>
          </button>

          <button
            onClick={() => setActiveSection('manual')}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeSection === 'manual'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
            }`}
          >
            <Tag className="w-4 h-4" />
            <span>Recebíveis Avulsos</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono">
              {manualReceivables.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-end xl:self-auto">
          <FinancialAuditLogButton module="receivables" users={users} />

          <button
            type="button"
            onClick={() => setIsAtuaImportModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all cursor-pointer active:scale-95 whitespace-nowrap"
            title="Importar Relatório de Títulos de Crédito - Analítico do Atua (A Vencer e/ou Vencidos)"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Importar Relatório Atua (A Vencer / Vencidos)</span>
          </button>

          <button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-600/20 transition-all cursor-pointer active:scale-95 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Recebível Avulso</span>
          </button>
        </div>
      </div>

      {/* 2. CARDS DE KPIS INTERATIVOS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total a Receber (Em Aberto: A Vencer + Vencidos do período — igual ao card A RECEBER do cabeçalho) */}
        <div
          onClick={() => setStatusFilter(prev => prev === 'Aberto' ? 'all' : 'Aberto')}
          className={`relative bg-white dark:bg-slate-800 p-5 rounded-2xl border transition-all duration-200 cursor-pointer hover:-translate-y-0.5 hover:shadow-md flex items-center justify-between ${
            statusFilter === 'Aberto'
              ? 'border-sky-500 ring-2 ring-sky-500/30 shadow-md'
              : 'border-slate-200 dark:border-slate-700 shadow-sm'
          }`}
          title="Clique para filtrar todos os títulos a receber em aberto do período"
        >
          <CalcInfoTooltip
            title="A Receber (Pendente)"
            formula="Títulos A Vencer (Pendentes) + Vencidos em Atraso"
            placement="top-left"
            items={[
              { label: 'A Vencer (Pendentes)', value: formatBrl(Math.max(0, kpiPending - kpiOverdue)), sign: '+', highlight: 'indigo' },
              { label: `Vencidos (${kpiOverdueCount} tít.)`, value: formatBrl(kpiOverdue), sign: '+', highlight: 'rose' },
              { label: 'Total Em Aberto', value: formatBrl(kpiPending), sign: '=', highlight: 'cyan' },
            ]}
            description="Soma de todos os títulos ainda não recebidos (Faturas Atua 1:N, CT-es individuais sem agrupamento e recebíveis avulsos), respeitando o filtro de período."
          />
          <div>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 pl-6">
              <Clock className="w-3.5 h-3.5 text-sky-500" />
              A Receber (Pendente)
            </span>
            <div className="text-2xl font-black text-sky-600 dark:text-sky-400 mt-1.5 tracking-tight">
              {formatBrl(kpiPending)}
            </div>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {statusFilter === 'Aberto' ? 'Filtro ativo (clique p/ limpar)' : 'Clique para filtrar em aberto'}
            </span>
          </div>
          <div className="p-3.5 bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 rounded-2xl">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        {/* Total Recebido */}
        <div
          onClick={() => setStatusFilter(prev => prev === 'Recebido' ? 'all' : 'Recebido')}
          className={`relative bg-white dark:bg-slate-800 p-5 rounded-2xl border transition-all duration-200 cursor-pointer hover:-translate-y-0.5 hover:shadow-md flex items-center justify-between ${
            statusFilter === 'Recebido'
              ? 'border-emerald-500 ring-2 ring-emerald-500/30 shadow-md'
              : 'border-slate-200 dark:border-slate-700 shadow-sm'
          }`}
          title="Clique para filtrar apenas títulos recebidos"
        >
          <CalcInfoTooltip
            title="Total Recebido"
            formula="Σ Títulos com Status = Recebido no Período"
            placement="top-left"
            items={[
              { label: 'Total Recebido', value: formatBrl(kpiReceived), sign: '=', highlight: 'emerald' },
              {
                label: 'Taxa de Liquidação',
                value: `${kpiTotal > 0 ? ((kpiReceived / kpiTotal) * 100).toFixed(1) : '0,0'}%`,
                sign: 'info',
                highlight: 'cyan',
              },
            ]}
            description="Soma de todos os títulos já baixados (pagos pelos clientes) cuja data de pagamento ou vencimento esteja no período selecionado."
          />
          <div>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 pl-6">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Total Recebido
            </span>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5 tracking-tight">
              {formatBrl(kpiReceived)}
            </div>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {statusFilter === 'Recebido' ? 'Filtro ativo (clique p/ limpar)' : 'Clique para filtrar recebidos'}
            </span>
          </div>
          <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-2xl">
            <CheckCircle2 className="w-6 h-6" />
          </div>
        </div>

        {/* Vencidos */}
        <div
          onClick={() => setStatusFilter(prev => prev === 'Atrasado' ? 'all' : 'Atrasado')}
          className={`relative bg-white dark:bg-slate-800 p-5 rounded-2xl border transition-all duration-200 cursor-pointer hover:-translate-y-0.5 hover:shadow-md flex items-center justify-between ${
            statusFilter === 'Atrasado'
              ? 'border-rose-500 ring-2 ring-rose-500/30 shadow-md'
              : 'border-slate-200 dark:border-slate-700 shadow-sm'
          }`}
          title="Clique para filtrar apenas títulos vencidos"
        >
          <CalcInfoTooltip
            title="Vencidos / Atrasados"
            formula="Σ Títulos em Aberto com Vencimento < Hoje"
            placement="top-left"
            items={[
              { label: 'Qtd. de Títulos', value: `${kpiOverdueCount} título(s)`, sign: 'info', highlight: 'amber' },
              { label: 'Total Vencido', value: formatBrl(kpiOverdue), sign: '=', highlight: 'rose' },
            ]}
            description="Acumulado de títulos não recebidos com data de vencimento anterior a hoje (inclui pendências de anos anteriores ainda em aberto)."
          />
          <div>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 pl-6">
              <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
              Vencidos / Atrasados
            </span>
            <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1.5 tracking-tight">
              {formatBrl(kpiOverdue)}
            </div>
            <span className="text-[11px] font-bold text-rose-500/90 dark:text-rose-300/90 mt-0.5 block">
              {kpiOverdueCount} {kpiOverdueCount === 1 ? 'título' : 'títulos'} • {statusFilter === 'Atrasado' ? 'Filtro ativo (clique p/ limpar)' : 'Clique para filtrar vencidos'}
            </span>
          </div>
          <div className="p-3.5 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-2xl">
            <AlertCircle className="w-6 h-6" />
          </div>
        </div>

        {/* Composição */}
        <div className="relative bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col justify-between">
          <CalcInfoTooltip
            title="Composição da Carteira"
            formula="Faturas Atua (1:N) + CT-es Individuais + Recebíveis Avulsos"
            placement="top-right"
            items={[
              { label: 'Faturas Atua (1:N)', value: formatBrl(subtotalAtuaGroups), sign: '+', highlight: 'indigo' },
              { label: 'CT-e por Cliente', value: formatBrl(subtotalCtes), sign: '+', highlight: 'cyan' },
              { label: 'Recebíveis Avulsos', value: formatBrl(subtotalManuals), sign: '+', highlight: 'slate' },
              { label: 'Carteira Total (Aberto + Recebido)', value: formatBrl(kpiTotal), sign: '=', highlight: 'emerald' },
            ]}
            description="Distribuição total dos recebíveis filtrados por origem do título, com barra de progresso indicando o percentual liquidado (Recebido ÷ Carteira Total)."
          />
          <div className="flex items-center justify-between pr-6">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Composição da Carteira
            </span>
            <span className="text-xs font-black text-slate-800 dark:text-slate-100">
              {formatBrl(kpiTotal)}
            </span>
          </div>
          <div className="mt-2 space-y-1.5 text-[11px]">
            {atuaGroupReceivables.length > 0 && (
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-indigo-500" />
                  Faturas Atua (1:N):
                </span>
                <span className="font-bold">{formatBrl(subtotalAtuaGroups)}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1">
                <Truck className="w-3 h-3 text-sky-500" />
                CT-e por Cliente:
              </span>
              <span className="font-bold">{formatBrl(subtotalCtes)}</span>
            </div>
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-1">
                <Tag className="w-3 h-3 text-blue-500" />
                Recebíveis Avulsos:
              </span>
              <span className="font-bold">{formatBrl(subtotalManuals)}</span>
            </div>
          </div>
          {kpiTotal > 0 && (
            <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-700">
              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden flex">
                <div
                  className="bg-emerald-500 h-full transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.round((kpiReceived / kpiTotal) * 100))}%` }}
                />
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block text-right">
                {Math.min(100, Math.round((kpiReceived / kpiTotal) * 100))}% liquidado
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 3. BARRA DE FILTROS AVANÇADOS */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-3">
        <PeriodFilterBar
          variant="compact"
          includeAll
          value={periodPreset}
          onChange={setPeriodPreset}
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          onCustomStartChange={setCustomStartDate}
          onCustomEndChange={setCustomEndDate}
        />
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Busca por texto */}
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por cliente, nº do CT-e, motorista, placa, embarque..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Filtro por Cliente */}
            <div className="relative min-w-[180px]">
              <select
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none cursor-pointer"
              >
                <option value="all">🏢 Todos os Clientes</option>
                {(clients || []).map(cl => (
                  <option key={cl.id} value={cl.id}>
                    {cl.nomeFantasia || cl.razaoSocial}
                  </option>
                ))}
              </select>
            </div>

            {/* Filtro específico por número de CT-e */}
            {(activeSection === 'all' || activeSection === 'a_vencer' || activeSection === 'atua_group' || activeSection === 'cte') && (
              <div className="relative w-36">
                <input
                  type="text"
                  placeholder="Nº CT-e..."
                  value={cteSearchNumber}
                  onChange={(e) => setCteSearchNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>
            )}

            {/* Filtro por Status */}
            <div className="relative">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none cursor-pointer"
              >
                <option value="all">Todos os Status</option>
                <option value="Aberto">🔵 A Receber (Em Aberto)</option>
                <option value="Pendente">🟡 A Vencer (Pendente)</option>
                <option value="Recebido">🟢 Recebido</option>
                <option value="Atrasado">🔴 Vencido / Atrasado</option>
              </select>
            </div>

            {/* Botão de Exportar */}
            <button
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
              title="Exportar planilha CSV de contas a receber"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3B. CRONOGRAMA DE VENCIMENTOS A VENCER (ESPELHO DO RELATÓRIO CREDITOAVENCER) */}
      {activeSection === 'a_vencer' && (
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-violet-200 dark:border-violet-800/60 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white tracking-tight">
                  Cronograma de Títulos A Vencer (Relatório CreditoAVencer)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Títulos em aberto com vencimento a partir de hoje, ordenados por data de vencimento. Clique em uma data para filtrar.
                </p>
              </div>
            </div>
            <div className="text-right">
              <span className="text-[10px] font-bold uppercase tracking-wider text-violet-600 dark:text-violet-300 block">
                {selectedUpcomingDueDate === 'all' ? 'Total A Vencer' : `Vencimento ${new Date(selectedUpcomingDueDate + 'T00:00:00').toLocaleDateString('pt-BR')}`}
              </span>
              <span className="text-base sm:text-lg font-black text-violet-700 dark:text-violet-300">
                {formatBrl(consolidatedList.reduce((acc, i) => acc + i.receivableAmount, 0))}
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 ml-1.5">
                  ({consolidatedList.length} {consolidatedList.length === 1 ? 'título' : 'títulos'})
                </span>
              </span>
            </div>
          </div>

          {upcomingByDueDate.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-700/60">
              <button
                type="button"
                onClick={() => setSelectedUpcomingDueDate('all')}
                className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                  selectedUpcomingDueDate === 'all'
                    ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-violet-400'
                }`}
              >
                Todas as datas ({consolidatedListBase.length})
              </button>
              {upcomingByDueDate.map(d => {
                const isActive = selectedUpcomingDueDate === d.dueDate;
                const dateBr = d.dueDate && d.dueDate.includes('-')
                  ? `${d.dueDate.slice(8, 10)}/${d.dueDate.slice(5, 7)}/${d.dueDate.slice(2, 4)}`
                  : d.dueDate;
                return (
                  <button
                    key={d.dueDate}
                    type="button"
                    onClick={() => setSelectedUpcomingDueDate(prev => (prev === d.dueDate ? 'all' : d.dueDate))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                      isActive
                        ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                        : 'bg-violet-50/60 dark:bg-violet-950/30 text-violet-800 dark:text-violet-200 border-violet-200/80 dark:border-violet-800/60 hover:border-violet-400'
                    }`}
                    title={`${d.count} ${d.count === 1 ? 'título' : 'títulos'} vencendo em ${dateBr} — Total: ${formatBrl(d.total)}`}
                  >
                    <span className="font-mono">{dateBr}</span>
                    <span className={`px-1 rounded text-[10px] font-mono ${isActive ? 'bg-white/20 text-white' : 'bg-violet-200/70 dark:bg-violet-900/70 text-violet-800 dark:text-violet-200'}`}>
                      {d.count}
                    </span>
                    <span className="font-mono text-[10px] opacity-90">{formatBrl(d.total)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 4. TABELA PRINCIPAL DE CONTAS A RECEBER */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-3.5 px-4">Tipo / Documento</th>
                <th className="py-3.5 px-4">Cliente / Tomador do Frete</th>
                <th className="py-3.5 px-4">Rota / Embarque</th>
                <th className="py-3.5 px-4">Vencimento</th>
                <th className="py-3.5 px-4 text-right">Valor a Receber</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4 text-center">Fatura / Boleto</th>
                <th className="py-3.5 px-4 text-center">Documento</th>
                <th className="py-3.5 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {consolidatedList.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <ArrowUpRight className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    <p className="font-semibold text-sm text-slate-600 dark:text-slate-300">Nenhum recebível encontrado</p>
                    <p className="text-xs text-slate-400 mt-1">Ajuste os filtros de busca ou cliente.</p>
                  </td>
                </tr>
              ) : (
                consolidatedList.slice(0, visibleRowsCount).map((item) => {
                  const isReceived = item.status === 'Recebido';
                  const isOverdue = item.status === 'Atrasado';

                  return (
                    <tr 
                      key={item.id} 
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-700/30 transition-colors"
                    >
                      {/* 1. Tipo / Documento */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          {item.kind === 'atua_group' ? (
                            <div className="p-1.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-lg shrink-0" title="Título Analítico Atua (Vínculo 1:N)">
                              <Layers className="w-4 h-4" />
                            </div>
                          ) : item.kind === 'cte' ? (
                            <div className="p-1.5 bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 rounded-lg shrink-0" title="CT-e por Cliente">
                              <Truck className="w-4 h-4" />
                            </div>
                          ) : (
                            <div className="p-1.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-lg shrink-0" title="Recebível Avulso">
                              <Tag className="w-4 h-4" />
                            </div>
                          )}
                          <div>
                            <span className="font-bold text-slate-900 dark:text-white block">
                              {item.docNumber}
                            </span>
                            <span className="text-[10px] text-slate-400 block line-clamp-1 max-w-[180px]" title={item.title}>
                              {item.title}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* 2. Cliente / Tomador */}
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-800 dark:text-slate-100 line-clamp-1 max-w-[200px]" title={item.clientName}>
                          {item.clientName}
                        </div>
                        {item.kind === 'cte' && item.originalItem.clientCnpj && (
                          <span className="text-[10px] text-slate-400 font-mono block">
                            CNPJ: {item.originalItem.clientCnpj}
                          </span>
                        )}
                      </td>

                      {/* 3. Rota / Detalhes (com expansão de CT-es 1:N para títulos Atua) */}
                      <td className="py-3 px-4">
                        {item.kind === 'atua_group' ? (() => {
                          const grpCtes: string[] = item.originalItem.ctes || [];
                          const linkedShips: Array<{ shipmentId: string; cteNumber: string; cteUrl?: string | null }> = item.originalItem.linkedShipments || [];
                          const isExpanded = expandedGroupIds.has(item.id);
                          return (
                            <div className="space-y-1 max-w-[240px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedGroupIds(prev => {
                                    const next = new Set(prev);
                                    if (next.has(item.id)) next.delete(item.id);
                                    else next.add(item.id);
                                    return next;
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold cursor-pointer transition-colors"
                              >
                                <Layers className="w-3 h-3 shrink-0" />
                                <span>
                                  {grpCtes.length === 0
                                    ? 'Sem CT-e vinculado'
                                    : `${grpCtes.length} CT-e${grpCtes.length > 1 ? 's' : ''} vinculado${grpCtes.length > 1 ? 's' : ''}`}
                                </span>
                                {grpCtes.length > 0 && (isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                              </button>
                              {item.details && (
                                <span className="text-[10px] text-slate-400 block">{item.details}</span>
                              )}
                              {isExpanded && grpCtes.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-1">
                                  {grpCtes.map(c => {
                                    const shipMatch = linkedShips.find(ls => extractNormalizedCtes(ls.cteNumber).includes(c));
                                    return shipMatch?.cteUrl ? (
                                      <button
                                        key={c}
                                        type="button"
                                        onClick={() => openDocumentInNewTab(shipMatch.cteUrl!, `CT-e ${c}`)}
                                        className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-mono text-[10px] font-bold cursor-pointer"
                                        title={`Abrir PDF do CT-e ${c} (Embarque ${shipMatch.shipmentId})`}
                                      >
                                        {c}
                                      </button>
                                    ) : (
                                      <span
                                        key={c}
                                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${
                                          shipMatch
                                            ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
                                            : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                                        }`}
                                        title={shipMatch ? `CT-e ${c} vinculado ao embarque ${shipMatch.shipmentId}` : `CT-e ${c} (aguardando na Planilha)`}
                                      >
                                        {c}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })() : (
                          <>
                            <span className="text-slate-700 dark:text-slate-300 font-medium line-clamp-1 max-w-[200px]" title={item.categoryOrRoute}>
                              {item.categoryOrRoute}
                            </span>
                            {item.details && (
                              <span className="text-[10px] text-slate-400 block" title={item.details}>
                                {item.details}
                              </span>
                            )}
                          </>
                        )}
                      </td>

                      {/* 4. Vencimento */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`font-semibold ${isOverdue ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-slate-700 dark:text-slate-300'}`}>
                          {new Date(item.dueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                        </span>
                        {item.kind === 'cte' && item.originalItem.emissionDate && (
                          <span className="text-[10px] text-slate-400 block">
                            Emissão: {new Date(item.originalItem.emissionDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                          </span>
                        )}
                      </td>

                      {/* 5. Valor a Receber */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <span className="font-black text-sm text-sky-600 dark:text-sky-400 tracking-tight">
                          {formatBrl(item.receivableAmount)}
                        </span>
                      </td>

                      {/* 6. Status */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                          isReceived 
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                            : isOverdue
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                        }`}>
                          {isReceived && <CheckCircle2 className="w-3 h-3" />}
                          {isOverdue && <AlertCircle className="w-3 h-3" />}
                          {!isReceived && !isOverdue && <Clock className="w-3 h-3" />}
                          <span>{item.status}</span>
                        </span>
                      </td>

                      {/* 7. Fatura / Boleto (Clique na tag abre diretamente o PDF da Fatura; botões distintos sem fallback cruzado) */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {item.invoice ? (() => {
                          const resolvedDocs = resolveReceivableDocs(item.invoice);
                          const dueLabel = (() => {
                            const ymd = normalizeDateToYmd(item.invoice!.dueDate);
                            return ymd ? new Date(ymd + 'T00:00:00').toLocaleDateString('pt-BR') : item.invoice!.dueDate;
                          })();
                          return (
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex items-center justify-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (resolvedDocs.faturaPdfUrl) {
                                      openDocumentInNewTab(resolvedDocs.faturaPdfUrl, `Fatura ${item.invoice!.invoiceNumber}`);
                                    } else {
                                      setSelectedInvoiceToView(item.invoice!);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/50 dark:hover:bg-purple-900/60 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 font-bold text-[11px] shadow-2xs transition-all cursor-pointer"
                                  title={
                                    resolvedDocs.faturaPdfUrl
                                      ? `Fatura: ${item.invoice.invoiceNumber} (${resolvedDocs.modality})\nVencimento: ${dueLabel}\nValor: ${formatBrl(item.invoice.amount)}\nClique para abrir o PDF da Fatura diretamente`
                                      : `Fatura: ${item.invoice.invoiceNumber} (${resolvedDocs.modality})\nVencimento: ${dueLabel}\nValor: ${formatBrl(item.invoice.amount)}\nSem PDF da Fatura anexado — clique para ver detalhes`
                                  }
                                >
                                  <Receipt className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                                  <span className="font-mono">{item.invoice.invoiceNumber}</span>
                                </button>

                                {resolvedDocs.faturaPdfUrl && (
                                  <button
                                    type="button"
                                    onClick={() => openDocumentInNewTab(resolvedDocs.faturaPdfUrl!, `Fatura ${item.invoice!.invoiceNumber}`)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700 text-[10px] font-bold transition-colors cursor-pointer"
                                    title={`Abrir PDF da Fatura (${resolvedDocs.faturaFileName || item.invoice.invoiceNumber})`}
                                  >
                                    <FileText className="w-3 h-3 shrink-0" />
                                    <span>Fatura PDF</span>
                                  </button>
                                )}

                                {resolvedDocs.boletoPdfUrl && (
                                  <button
                                    type="button"
                                    onClick={() => openDocumentInNewTab(resolvedDocs.boletoPdfUrl!, `Boleto ${item.invoice!.invoiceNumber}`)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700 text-[10px] font-bold transition-colors cursor-pointer"
                                    title={`Abrir PDF do Boleto Bancário (${resolvedDocs.boletoFileName || item.invoice.invoiceNumber})`}
                                  >
                                    <Barcode className="w-3 h-3 shrink-0" />
                                    <span>Boleto PDF</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => setSelectedInvoiceToView(item.invoice!)}
                                  className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                  title="Ver espelho / detalhes da cobrança"
                                >
                                  <Eye className="w-3 h-3" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleOpenInvoiceModal(item)}
                                  className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                  title="Editar / Anexar PDF da Fatura ou Boleto"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteInvoice(item)}
                                  className="p-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 dark:text-rose-400 transition-colors cursor-pointer"
                                  title="Remover Fatura/Boleto vinculado"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                              <div className="flex items-center justify-center gap-1 flex-wrap">
                                <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700/70 text-slate-500 dark:text-slate-300">
                                  {resolvedDocs.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : resolvedDocs.modality}
                                </span>
                                {resolvedDocs.missingPdfHint && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenInvoiceModal(item)}
                                    className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70 cursor-pointer transition-colors"
                                    title="Clique para anexar o PDF da Fatura e/ou PDF do Boleto"
                                  >
                                    <Paperclip className="w-2.5 h-2.5" />
                                    <span>{resolvedDocs.missingPdfHint}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })() : (
                          <button
                            type="button"
                            onClick={() => handleOpenInvoiceModal(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold transition-all shadow-2xs hover:shadow-xs cursor-pointer group"
                            title="Emitir / vincular fatura ou boleto correspondente a este CT-e"
                          >
                            <Receipt className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 group-hover:scale-110 transition-transform" />
                            <span>+ Adicionar Fatura / Boleto</span>
                          </button>
                        )}
                      </td>

                      {/* 8. Documento Anexado (CT-e do embarque — suporta 1:1 e múltiplos CT-es em faturas 1:N) */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {item.cteDocs.length === 1 ? (
                          <button
                            type="button"
                            onClick={() => openDocumentInNewTab(item.cteDocs[0].cteUrl, `CT-e ${item.cteDocs[0].cteNumber}`)}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:hover:bg-sky-900/60 dark:text-sky-300 rounded-lg text-[11px] font-bold border border-sky-200 dark:border-sky-800/60 transition-colors cursor-pointer"
                            title={`Abrir o PDF do CT-e ${item.cteDocs[0].cteNumber} (Embarque ${item.cteDocs[0].shipmentId})`}
                          >
                            <Eye className="w-3 h-3" />
                            <span>Ver CT-e</span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                          </button>
                        ) : item.cteDocs.length > 1 ? (
                          <div className="inline-flex flex-col items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenCteDocsRowId(prev => (prev === item.id ? null : item.id))
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:hover:bg-sky-900/60 dark:text-sky-300 rounded-lg text-[11px] font-bold border border-sky-200 dark:border-sky-800/60 transition-colors cursor-pointer"
                              title={`Clique para listar e abrir os ${item.cteDocs.length} CT-es anexados nos embarques desta fatura`}
                            >
                              <Eye className="w-3 h-3" />
                              <span>Ver CT-es ({item.cteDocs.length})</span>
                              {openCteDocsRowId === item.id ? (
                                <ChevronUp className="w-3 h-3 opacity-80" />
                              ) : (
                                <ChevronDown className="w-3 h-3 opacity-80" />
                              )}
                            </button>
                            {openCteDocsRowId === item.id && (
                              <div className="flex flex-wrap justify-center gap-1 max-w-[210px] pt-0.5 whitespace-normal">
                                {item.cteDocs.map(doc => (
                                  <button
                                    key={`${doc.shipmentId}_${doc.cteNumber}`}
                                    type="button"
                                    onClick={() => openDocumentInNewTab(doc.cteUrl, `CT-e ${doc.cteNumber}`)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-mono text-[10px] font-bold cursor-pointer transition-colors"
                                    title={`Abrir PDF do CT-e ${doc.cteNumber} (Embarque ${doc.shipmentId})`}
                                  >
                                    <span>{doc.cteNumber}</span>
                                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : item.documentUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (item.documentUrl) {
                                openDocumentInNewTab(item.documentUrl, item.docNumber);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:hover:bg-sky-900/60 dark:text-sky-300 rounded-lg text-[11px] font-bold border border-sky-200 dark:border-sky-800/60 transition-colors cursor-pointer"
                            title="Abrir o PDF do Conhecimento de Transporte em nova aba"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Ver CT-e</span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                          </button>
                        ) : (
                          <span className="text-slate-400 text-[10px] italic">Sem anexo</span>
                        )}
                      </td>

                      {/* 9. Ação: Dar Baixa / Reabrir */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {item.kind === 'atua_group' && (
                          <button
                            type="button"
                            onClick={() => handleToggleCteReceivedStatus(item.originalItem.mapKey || item.invoice?.id || item.id, item.status, item.invoice)}
                            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                              isReceived
                                ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                            }`}
                            title={isReceived ? 'Reabrir título e todos os CT-es vinculados' : 'Registrar recebimento (propaga para todos os CT-es vinculados)'}
                          >
                            {isReceived ? 'Reabrir' : 'Receber'}
                          </button>
                        )}

                        {item.kind === 'cte' && (
                          <button
                            type="button"
                            onClick={() => handleToggleCteReceivedStatus(item.originalItem.shipmentId, item.status, item.invoice)}
                            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                              isReceived
                                ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                            }`}
                          >
                            {isReceived ? 'Reabrir' : 'Receber'}
                          </button>
                        )}

                        {item.kind === 'manual' && (
                          <button
                            type="button"
                            onClick={() => onUpdateStatus(
                              item.originalItem.id, 
                              isReceived ? FinancialTransactionStatus.Pendente : FinancialTransactionStatus.Pago
                            )}
                            className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                              isReceived
                                ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-200'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                            }`}
                          >
                            {isReceived ? 'Reabrir' : 'Receber'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {consolidatedList.length > 0 && (() => {
          const displayedCount = Math.min(visibleRowsCount, consolidatedList.length);
          const remaining = Math.max(0, consolidatedList.length - displayedCount);
          const hasMore = remaining > 0;
          const nextStep = Math.min(RECEIVABLES_PAGE_SIZE, remaining);
          return (
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-700/60 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>
                  {hasMore ? (
                    <>
                      Exibindo <strong className="text-slate-800 dark:text-white">{displayedCount}</strong> de{' '}
                      <strong className="text-slate-800 dark:text-white">{consolidatedList.length}</strong> registros
                    </>
                  ) : (
                    <>
                      Exibindo todos os <strong className="text-slate-800 dark:text-white">{consolidatedList.length}</strong> registros
                    </>
                  )}
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Filtros e totais consultam 100% do período
                </span>
              </div>
              <div className="flex items-center gap-2">
                {hasMore ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setVisibleRowsCount(prev => Math.min(consolidatedList.length, prev + RECEIVABLES_PAGE_SIZE))}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-xs transition-all cursor-pointer active:scale-95"
                      title={`Carregar mais ${nextStep} linhas`}
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Exibir mais (+{nextStep})</span>
                    </button>
                    {remaining > RECEIVABLES_PAGE_SIZE && (
                      <button
                        type="button"
                        onClick={() => setVisibleRowsCount(consolidatedList.length)}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-indigo-400 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer"
                        title={`Exibir todos os ${consolidatedList.length} registros de uma vez`}
                      >
                        Exibir todos ({consolidatedList.length})
                      </button>
                    )}
                  </>
                ) : (
                  consolidatedList.length > RECEIVABLES_PAGE_SIZE && (
                    <button
                      type="button"
                      onClick={() => setVisibleRowsCount(RECEIVABLES_PAGE_SIZE)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-indigo-400 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer"
                      title={`Recolher tabela para as primeiras ${RECEIVABLES_PAGE_SIZE} linhas`}
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Recolher ({RECEIVABLES_PAGE_SIZE})</span>
                    </button>
                  )
                )}
              </div>
            </div>
          );
        })()}
      </div>

      {/* 5. MODAL DE EMISSÃO / VÍNCULO DE FATURA DO CT-E */}
      {isInvoiceModalOpen && invoiceTargetItem && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95 duration-150 my-auto">
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 rounded-2xl border border-purple-200 dark:border-purple-800">
                  <Receipt className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                    {invoiceTargetItem.invoice ? 'Editar Fatura / Boleto' : 'Emitir Fatura / Boleto do CT-e'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Vincule a fatura de cobrança e o boleto correspondente a este frete
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setIsInvoiceModalOpen(false); setInvoiceTargetItem(null); }}
                className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Banner com Dados Originais do CT-e / Embarque */}
            <div className="mb-4 p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700/80 text-xs space-y-1.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-blue-500" />
                  {invoiceTargetItem.docNumber}
                </span>
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                  {invoiceTargetItem.title}
                </span>
              </div>
              <div className="text-slate-600 dark:text-slate-400 flex items-center justify-between flex-wrap gap-2">
                <span><strong>Tomador:</strong> {invoiceTargetItem.clientName}</span>
                <span><strong>Valor do Frete:</strong> {formatBrl(invoiceTargetItem.receivableAmount)}</span>
              </div>
            </div>

            <form onSubmit={handleSaveInvoice} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Número da Fatura */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Número da Fatura / Boleto <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formInvoiceNumber}
                    onChange={(e) => setFormInvoiceNumber(e.target.value)}
                    placeholder="Ex: FAT-1014 / 2026-001"
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-bold font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                {/* Modalidade / Forma de Cobrança */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Modalidade / Forma de Pagamento
                  </label>
                  <select
                    value={formBillingModality}
                    onChange={(e) => {
                      const val = e.target.value as ReceivableBillingModality;
                      setFormBillingModality(val);
                      setFormPaymentMethod(val);
                    }}
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                  >
                    <option value="BOLETO">BOLETO</option>
                    <option value="FATURA">FATURA</option>
                    <option value="BOLETO / FATURA">BOLETO / FATURA</option>
                    <option value="DEPÓSITO / TRANSFERÊNCIA">DEPÓSITO / TRANSFERÊNCIA</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Data de Lançamento / Emissão */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Data de Lançamento / Emissão <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formIssueDate}
                    onChange={(e) => setFormIssueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                {/* Data de Vencimento (Puxada do CT-e / Editável) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Data de Vencimento do Boleto <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                  />
                  {/* Presets Rápidos de Vencimento */}
                  <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                    <span className="text-[10px] text-slate-400 font-semibold mr-0.5">Prazo:</span>
                    {[7, 14, 21, 28, 30, 45].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => applyDueDatePreset(d)}
                        className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold transition-colors cursor-pointer"
                        title={`Calcular vencimento para +${d} dias`}
                      >
                        +{d}d
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Valor do Boleto (Puxado do Valor a Receber) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Valor da Fatura / Boleto (R$) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2 text-xs font-bold font-mono text-slate-400">R$</span>
                  <input
                    type="text"
                    required
                    value={formInvoiceAmount}
                    onChange={(e) => setFormInvoiceAmount(e.target.value)}
                    placeholder="0,00"
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-sm font-black font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-emerald-600 dark:text-emerald-400 outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>
                <span className="text-[10px] text-slate-400 block mt-0.5">
                  Valor preenchido automaticamente a partir do frete a receber do CT-e correspondente.
                </span>
              </div>

              {/* Linha Digitável / Código de Barras */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Código de Barras / Linha Digitável do Boleto (opcional)
                </label>
                <input
                  type="text"
                  value={formBarcode}
                  onChange={(e) => setFormBarcode(e.target.value)}
                  placeholder="00000.00000 00000.000000 00000.000000 0 00000000000000"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              {/* Chave Pix para Cobrança */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Chave PIX para Recebimento (opcional)
                </label>
                <input
                  type="text"
                  value={formPixKey}
                  onChange={(e) => setFormPixKey(e.target.value)}
                  placeholder="Chave Pix (CNPJ, e-mail, telefone ou aleatória)"
                  className="w-full px-3 py-2 rounded-xl text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              {/* Anexos Separados: PDF da Fatura x PDF do Boleto Bancário (com leitura automática) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Anexos em PDF (Fatura x Boleto Bancário)
                  </label>
                  <div className="flex items-center gap-2">
                    {(formFaturaFileUrl || formBoletoFileUrl) && (
                      <button
                        type="button"
                        onClick={() => {
                          const tmpUrl = formFaturaFileUrl;
                          const tmpName = formFaturaFileName;
                          const tmpType = formFaturaFileType;
                          const tmpFile = pendingFaturaFile;
                          setFormFaturaFileUrl(formBoletoFileUrl);
                          setFormFaturaFileName(formBoletoFileName);
                          setFormFaturaFileType(formBoletoFileType);
                          setPendingFaturaFile(pendingBoletoFile);
                          setFormBoletoFileUrl(tmpUrl);
                          setFormBoletoFileName(tmpName);
                          setFormBoletoFileType(tmpType);
                          setPendingBoletoFile(tmpFile);
                          const nextMod = deriveBillingModality(Boolean(tmpUrl || tmpFile), Boolean(formBoletoFileUrl || pendingBoletoFile));
                          setFormBillingModality(nextMod);
                          setFormPaymentMethod(nextMod);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-[10px] font-bold cursor-pointer transition-colors"
                        title="Trocar os arquivos entre PDF da Fatura e PDF do Boleto"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                        <span>Inverter Fatura ↔ Boleto</span>
                      </button>
                    )}
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-purple-600 dark:text-purple-400">
                      <Sparkles className="w-3 h-3" />
                      Leitura automática de vencimento e valor
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* CAMPO 1: PDF DA FATURA */}
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5" />
                      1. PDF da Fatura
                    </span>
                    {formFaturaFileUrl ? (
                      <div className="flex items-center justify-between p-2.5 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs gap-1.5">
                        <div className="flex items-center gap-1.5 truncate">
                          <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span className="font-semibold text-indigo-900 dark:text-indigo-200 truncate">
                            {formFaturaFileName || 'Fatura.pdf'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isExtractingDoc !== null}
                            onClick={() => handleReExtractAttachedPdf('fatura')}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 dark:hover:bg-purple-800/60 text-purple-700 dark:text-purple-200 font-bold text-[10px] transition-colors cursor-pointer disabled:opacity-50"
                            title="Re-ler PDF da Fatura para extrair o Nº da Fatura, vencimento e valor corretos"
                          >
                            {isExtractingDoc === 'fatura' ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>Re-ler</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDocumentInNewTab(formFaturaFileUrl, formFaturaFileName || 'Fatura')}
                            className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[10px] transition-colors cursor-pointer"
                          >
                            Abrir
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (formFaturaFileUrl.startsWith('blob:')) URL.revokeObjectURL(formFaturaFileUrl);
                              setPendingFaturaFile(null);
                              setFormFaturaFileUrl('');
                              setFormFaturaFileName('');
                              setFormFaturaFileType('');
                              const nextMod = deriveBillingModality(Boolean(formBoletoFileUrl || pendingBoletoFile), false);
                              setFormBillingModality(nextMod);
                              setFormPaymentMethod(nextMod);
                            }}
                            className="p-1 rounded-lg hover:bg-indigo-200 dark:hover:bg-indigo-900 text-rose-600 transition-colors cursor-pointer"
                            title="Remover PDF da Fatura"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center justify-center p-3 border-2 border-dashed border-indigo-300 dark:border-indigo-700/80 hover:border-indigo-500 rounded-2xl cursor-pointer bg-indigo-50/40 dark:bg-indigo-950/20 transition-colors text-center">
                        {isExtractingDoc === 'fatura' ? (
                          <Loader2 className="w-5 h-5 text-indigo-500 animate-spin mb-1" />
                        ) : (
                          <UploadCloud className="w-5 h-5 text-indigo-500 mb-1" />
                        )}
                        <span className="text-[11px] font-bold text-indigo-800 dark:text-indigo-200">
                          {isExtractingDoc === 'fatura' ? 'Lendo Fatura...' : 'Anexar PDF da Fatura'}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5">PDF, JPG, PNG</span>
                        <input
                          type="file"
                          accept=".pdf,image/*"
                          onChange={(e) => handleAttachmentSelect('fatura', e)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>

                  {/* CAMPO 2: PDF DO BOLETO BANCÁRIO */}
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                      <Barcode className="w-3.5 h-3.5" />
                      2. PDF do Boleto Bancário
                    </span>
                    {formBoletoFileUrl ? (
                      <div className="flex items-center justify-between p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs gap-1.5">
                        <div className="flex items-center gap-1.5 truncate">
                          <Barcode className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                            {formBoletoFileName || 'Boleto.pdf'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isExtractingDoc !== null}
                            onClick={() => handleReExtractAttachedPdf('boleto')}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 dark:hover:bg-purple-800/60 text-purple-700 dark:text-purple-200 font-bold text-[10px] transition-colors cursor-pointer disabled:opacity-50"
                            title="Re-ler PDF do Boleto para extrair Nº do Documento, vencimento e valor"
                          >
                            {isExtractingDoc === 'boleto' ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>Re-ler</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDocumentInNewTab(formBoletoFileUrl, formBoletoFileName || 'Boleto')}
                            className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] transition-colors cursor-pointer"
                          >
                            Abrir
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (formBoletoFileUrl.startsWith('blob:')) URL.revokeObjectURL(formBoletoFileUrl);
                              setPendingBoletoFile(null);
                              setFormBoletoFileUrl('');
                              setFormBoletoFileName('');
                              setFormBoletoFileType('');
                              const nextMod = deriveBillingModality(false, Boolean(formFaturaFileUrl || pendingFaturaFile));
                              setFormBillingModality(nextMod);
                              setFormPaymentMethod(nextMod);
                            }}
                            className="p-1 rounded-lg hover:bg-emerald-200 dark:hover:bg-emerald-900 text-rose-600 transition-colors cursor-pointer"
                            title="Remover PDF do Boleto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center justify-center p-3 border-2 border-dashed border-emerald-300 dark:border-emerald-700/80 hover:border-emerald-500 rounded-2xl cursor-pointer bg-emerald-50/40 dark:bg-emerald-950/20 transition-colors text-center">
                        {isExtractingDoc === 'boleto' ? (
                          <Loader2 className="w-5 h-5 text-emerald-500 animate-spin mb-1" />
                        ) : (
                          <UploadCloud className="w-5 h-5 text-emerald-500 mb-1" />
                        )}
                        <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
                          {isExtractingDoc === 'boleto' ? 'Lendo Boleto...' : 'Anexar PDF do Boleto'}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5">PDF, JPG, PNG</span>
                        <input
                          type="file"
                          accept=".pdf,image/*"
                          onChange={(e) => handleAttachmentSelect('boleto', e)}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Banner de resultado da leitura automática + validação com valor do CT-e e Cliente */}
                {extractionFeedback && (
                  <div className={`p-2.5 rounded-xl border text-[11px] flex flex-col gap-1 ${
                    extractionFeedback.clientMismatchWarning
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200'
                      : extractionFeedback.amountMatches === false
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  }`}>
                    <div className="flex items-center gap-1.5 font-bold">
                      {extractionFeedback.clientMismatchWarning ? (
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      ) : extractionFeedback.amountMatches === false ? (
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      <span>{extractionFeedback.message}</span>
                    </div>
                    {extractionFeedback.clientMismatchWarning && (
                      <span className="text-[10px] text-rose-800 dark:text-rose-300 font-bold">
                        ⛔ {extractionFeedback.clientMismatchWarning}
                      </span>
                    )}
                    {extractionFeedback.amountMatches === true && extractionFeedback.cteAmount && (
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                        ✓ Valor conferido e compatível com o CT-e vinculado ({formatBrl(extractionFeedback.cteAmount)}).
                      </span>
                    )}
                    {extractionFeedback.amountMatches === false && extractionFeedback.amount !== undefined && extractionFeedback.cteAmount !== undefined && (
                      <span className="text-[10px] text-amber-800 dark:text-amber-300 font-semibold">
                        ⚠ Atenção: valor extraído ({formatBrl(extractionFeedback.amount)}) difere do CT-e ({formatBrl(extractionFeedback.cteAmount)}) em {formatBrl(Math.abs(extractionFeedback.amount - extractionFeedback.cteAmount))}.
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Observações */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Observações / Instruções
                </label>
                <textarea
                  rows={2}
                  value={formInvoiceNotes}
                  onChange={(e) => setFormInvoiceNotes(e.target.value)}
                  placeholder="Instruções de protesto, juros, informações ao cliente ou notas internas..."
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              {invoiceModalError && (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-bold">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{invoiceModalError}</span>
                </div>
              )}

              {/* Botões do Modal */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={isSavingInvoice}
                  onClick={() => { setIsInvoiceModalOpen(false); setInvoiceTargetItem(null); setPendingFaturaFile(null); setPendingBoletoFile(null); setExtractionFeedback(null); setInvoiceModalError(null); }}
                  className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingInvoice}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-md shadow-purple-600/30 transition-all cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingInvoice ? 'Salvando na nuvem...' : (invoiceTargetItem.invoice ? 'Salvar Alterações' : 'Emitir e Vincular Fatura')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. MODAL DE ESPELHO / VISUALIZAÇÃO DA FATURA DE TRANSPORTE */}
      {selectedInvoiceToView && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95 duration-150 my-auto">
            {/* Header com Ações */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-purple-600 text-white rounded-2xl shadow-md shadow-purple-600/30">
                  <Receipt className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                    Fatura de Transporte • {selectedInvoiceToView.invoiceNumber}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Transcunha Transportes e Logística LTDA • CNPJ: 10.638.283/0001-38
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  title="Imprimir Fatura"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Imprimir</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedInvoiceToView(null)}
                  className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Corpo da Fatura */}
            <div className="py-5 space-y-4 text-xs">
              {/* Box de Resumo da Fatura */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Nº da Fatura</span>
                  <span className="text-sm font-black font-mono text-purple-600 dark:text-purple-400">
                    {selectedInvoiceToView.invoiceNumber}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Data de Emissão</span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {new Date(selectedInvoiceToView.issueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Data de Vencimento</span>
                  <span className="text-xs font-black text-rose-600 dark:text-rose-400">
                    {new Date(selectedInvoiceToView.dueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Valor a Pagar</span>
                  <span className="text-sm font-black text-emerald-600 dark:text-emerald-400 font-mono">
                    {formatBrl(selectedInvoiceToView.amount)}
                  </span>
                </div>
              </div>

              {/* Dados do Sacado / Tomador */}
              <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 block mb-1">
                  Tomador do Serviço / Pagador
                </span>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedInvoiceToView.clientName || 'Cliente não especificado'}
                </p>
                {selectedInvoiceToView.clientCnpj && (
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    CNPJ / CPF: {selectedInvoiceToView.clientCnpj}
                  </p>
                )}
              </div>

              {/* Demonstrativo do Frete / CT-e */}
              <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 block">
                  Demonstrativo do Conhecimento de Transporte (CT-e)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                  <div>
                    <span className="text-slate-400 block">CT-e:</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {selectedInvoiceToView.cteNumber ? `Nº ${selectedInvoiceToView.cteNumber}` : 'Avulso'}
                    </span>
                  </div>
                  {selectedInvoiceToView.shipmentId && (
                    <div>
                      <span className="text-slate-400 block">Embarque:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {selectedInvoiceToView.shipmentId}
                      </span>
                    </div>
                  )}
                  {selectedInvoiceToView.tonnage && (
                    <div>
                      <span className="text-slate-400 block">Peso Faturado:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {selectedInvoiceToView.tonnage.toLocaleString('pt-BR')} ton
                      </span>
                    </div>
                  )}
                  {selectedInvoiceToView.origin && selectedInvoiceToView.destination && (
                    <div className="col-span-2">
                      <span className="text-slate-400 block">Rota:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        {selectedInvoiceToView.origin} → {selectedInvoiceToView.destination}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Informações de Pagamento (Boleto / Fatura / Pix) */}
              {(() => {
                const viewDocs = resolveReceivableDocs(selectedInvoiceToView);
                return (
              <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Modalidade de Cobrança: <strong>{viewDocs.modality}</strong>
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    {viewDocs.faturaPdfUrl && (
                      <button
                        type="button"
                        onClick={() => openDocumentInNewTab(viewDocs.faturaPdfUrl!, `Fatura ${selectedInvoiceToView.invoiceNumber}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Abrir PDF da Fatura</span>
                      </button>
                    )}
                    {viewDocs.boletoPdfUrl && (
                      <button
                        type="button"
                        onClick={() => openDocumentInNewTab(viewDocs.boletoPdfUrl!, `Boleto ${selectedInvoiceToView.invoiceNumber}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                      >
                        <Barcode className="w-3.5 h-3.5" />
                        <span>Abrir PDF do Boleto</span>
                      </button>
                    )}
                  </div>
                </div>

                {selectedInvoiceToView.barcode && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block">Linha Digitável do Boleto:</span>
                    <div className="flex items-center gap-2 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl">
                      <span className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all select-all flex-1">
                        {selectedInvoiceToView.barcode}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(selectedInvoiceToView.barcode!, 'barcode')}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-purple-600 transition-colors cursor-pointer shrink-0"
                        title="Copiar linha digitável"
                      >
                        {copiedField === 'barcode' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {selectedInvoiceToView.pixKey && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 block">Chave PIX para Pagamento:</span>
                    <div className="flex items-center gap-2 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl">
                      <span className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all select-all flex-1">
                        {selectedInvoiceToView.pixKey}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(selectedInvoiceToView.pixKey!, 'pix')}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-purple-600 transition-colors cursor-pointer shrink-0"
                        title="Copiar Chave PIX"
                      >
                        {copiedField === 'pix' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {selectedInvoiceToView.notes && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span className="text-[10px] font-bold text-slate-400 block">Instruções / Observações:</span>
                    <p className="text-slate-600 dark:text-slate-300 italic mt-0.5 whitespace-pre-wrap">
                      {selectedInvoiceToView.notes}
                    </p>
                  </div>
                )}
              </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedInvoiceToView(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. MODAL DE NOVO RECEBÍVEL AVULSO */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between mb-4 border-b border-slate-100 dark:border-slate-700 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-600" />
                Novo Recebível Avulso - Contas a Receber
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitManual} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Descrição *</label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex: Faturamento de Frete Avulso / Estadia"
                  className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Valor a Receber (R$) *</label>
                  <input
                    type="text"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0,00"
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white font-bold text-sky-600 dark:text-sky-400 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Data de Vencimento *</label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Cliente / Pagador</label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Nome do cliente ou embarcador pagador"
                  className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Nº do Documento / Fatura</label>
                  <input
                    type="text"
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    placeholder="Ex: FAT-1029 / CT-e 4920"
                    className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Categoria</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none cursor-pointer"
                  >
                    <option value="Receita de Fretes">Receita de Fretes</option>
                    <option value="Estadias e Diárias">Estadias e Diárias</option>
                    <option value="Reembolsos">Reembolsos</option>
                    <option value="Serviços Adicionais">Serviços Adicionais</option>
                    <option value="Outras Receitas">Outras Receitas</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Observações</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder="Informações adicionais do faturamento..."
                  className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-600/20 cursor-pointer"
                >
                  Salvar Recebível
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL DE IMPORTAÇÃO E CONCILIAÇÃO DO RELATÓRIO ATUA (A VENCER / VENCIDOS) */}
      <AtuaReceivablesImportModal
        isOpen={isAtuaImportModalOpen}
        onClose={() => setIsAtuaImportModalOpen(false)}
        shipments={shipments}
        cargos={cargos}
        clients={clients}
        existingInvoicesMap={invoicesMap}
        isSyncing={isImportingAtua}
        onConfirmImport={handleConfirmAtuaImport}
      />
    </div>
  );
};
