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
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Truck,
  List,
  LayoutList,
  Scale,
} from 'lucide-react';
import type { Shipment, Cargo, Client } from '../../types';
import { getShipmentCte, getShipmentCteEmissionDate, getShipmentEffectiveDate } from '../../utils';
import { getShipmentCteFileUrl, openDocumentInNewTab } from '../../utils/documentViewer';
import { formatBrl } from '../../utils/financialCalculations';
import {
  parseAtuaReceivablesPdfFile,
  type AtuaReceivablesParseResult,
  type AtuaReceivableTitle,
} from '../../utils/atuaReceivablesReportParser';
import {
  parseAtuaTituloCreditoExcelFile,
  type AtuaTituloCreditoParseResult,
} from '../../utils/atuaHistoricalExcelParsers';
import {
  areReceivablePartiesCompatible,
  extractNormalizedCtes,
  normalizeDateToYmd,
  normalizeInvoiceLookupKey,
  resolveReceivableDocs,
  type ReceivableInvoiceRecord,
} from '../../services/receivablesCloudService';

interface AtuaReceivablesImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  shipments: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  existingInvoicesMap: Record<string, ReceivableInvoiceRecord>;
  isSyncing: boolean;
  onConfirmImport: (
    selectedTitles: AtuaReceivableTitle[],
    cteToShipmentIds: Map<string, string[]>,
    shipmentMetaMap?: Map<string, { clientName?: string; clientCnpj?: string; filialName?: string }>
  ) => Promise<void>;
}

interface ShipmentCteDetail {
  shipmentId: string;
  cteNumber: string;
  normCte: string;
  emissionDate: string;
  clientName: string;
  clientCnpj?: string;
  driverName: string;
  horsePlate: string;
  origin: string;
  destination: string;
  tonnage: number;
  freightAmount: number;
  cteUrl?: string | null;
}

interface CteReconciliationRow {
  cte: string;
  status: 'matched' | 'multiple' | 'missing';
  matchedShipments: ShipmentCteDetail[];
  primaryShipment?: ShipmentCteDetail;
  clientMatchesAtua: boolean;
  wasAutoRepaired: boolean;
  existingOtherInvoice?: string;
}

interface EnrichedPreviewTitle extends AtuaReceivableTitle {
  originSlot: 'a_vencer' | 'vencido' | 'both';
  existingRecord?: ReceivableInvoiceRecord;
  isUpdate: boolean;
  hasExistingPdf: boolean;
  matchedCtes: string[];
  unmatchedCtes: string[];
  matchedShipmentCount: number;
  cteDetails: CteReconciliationRow[];
  matchedShipmentsFreightSum: number;
  amountDiffVsPlanilha: number;
  hasValueDivergence: boolean;
  hasMissingCtes: boolean;
}

function areClientNamesCompatible(atuaName: string, systemName: string, systemCnpj?: string): boolean {
  return areReceivablePartiesCompatible(atuaName, undefined, systemName, systemCnpj);
}

export const AtuaReceivablesImportModal: React.FC<AtuaReceivablesImportModalProps> = ({
  isOpen,
  onClose,
  shipments,
  cargos = [],
  clients = [],
  existingInvoicesMap,
  isSyncing,
  onConfirmImport,
}) => {
  const avencInputRef = useRef<HTMLInputElement>(null);
  const vencimInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);

  // Slots de importação: PDF A VENCER (AVENC), PDF VENCIDOS (VENCIM) e Excel Detalhado (titulo_credito_detalhado)
  const [avencParsed, setAvencParsed] = useState<AtuaReceivablesParseResult | null>(null);
  const [vencimParsed, setVencimParsed] = useState<AtuaReceivablesParseResult | null>(null);
  const [excelParsed, setExcelParsed] = useState<AtuaTituloCreditoParseResult | null>(null);
  const [parsingSlot, setParsingSlot] = useState<'a_vencer' | 'vencido' | 'excel' | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedInvoiceKeys, setExpandedInvoiceKeys] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<'by_invoice' | 'by_cte'>('by_invoice');
  const [previewFilter, setPreviewFilter] = useState<
    'all' | 'avenc' | 'vencim' | 'new' | 'update' | 'issues' | 'missing_cte'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Índice detalhado de todos os CT-es da Planilha de Embarques (com cliente, CNPJ, rota, peso, valor, placa, PDF)
  const { knownCteSet, cteToShipmentIds, cteToDetails, shipmentMetaMap } = useMemo(() => {
    const known = new Set<string>();
    const idMap = new Map<string, string[]>();
    const detailsMap = new Map<string, ShipmentCteDetail[]>();
    const metaMap = new Map<string, { clientName?: string; clientCnpj?: string; filialName?: string }>();
    const cargoMap = new Map((cargos || []).map(c => [c.id, c]));
    const clientMap = new Map((clients || []).map(cl => [cl.id, cl]));

    for (const s of shipments || []) {
      const cteRaw = getShipmentCte(s) || s.cteNumber || (s.documents as any)?.cte_number || '';
      const candidates = [cteRaw, s.cteNumber, (s.documents as any)?.cte_number];
      const addedForShipment = new Set<string>();

      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      const client = cargo?.clientId ? clientMap.get(cargo.clientId) : undefined;
      const clientName =
        (s.documents as any)?.cte_tomador ||
        client?.nomeFantasia ||
        client?.razaoSocial ||
        'Cliente não identificado';
      const clientCnpj = client?.cnpj;
      const docsAny: any = s.documents || {};
      const filialHint =
        docsAny.atua_filial ||
        (docsAny.cte_issuer_cnpj === '36203306000273'
          ? 'FILIAL SP'
          : docsAny.cte_issuer_cnpj === '36203306000435'
          ? 'FILIAL GO'
          : docsAny.cte_issuer_cnpj === '36203306000354'
          ? 'FILIAL PR'
          : s.branchId === 'FIL-011'
          ? 'FILIAL SP'
          : s.branchId === 'FIL-012'
          ? 'FILIAL GO'
          : s.branchId === 'FIL-013'
          ? 'FILIAL PR'
          : 'MATRIZ');
      metaMap.set(s.id, { clientName, clientCnpj, filialName: filialHint });
      const ton = Number(s.loadedTonnage || s.shipmentTonnage || 0);
      const companyRate = s.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0;
      const freightAmount =
        s.realProfitData?.companyFreight && s.realProfitData.companyFreight > 0
          ? Number(s.realProfitData.companyFreight)
          : companyRate > 0
          ? Number((companyRate * ton).toFixed(2))
          : Number(((Number(s.driverFreightValue) || 0) * 1.15).toFixed(2));
      const rawEm = getShipmentCteEmissionDate(s) || getShipmentEffectiveDate(s) || s.scheduledDate || s.createdAt || '';
      const emissionDate = normalizeDateToYmd(rawEm) || '';
      const cteUrl = getShipmentCteFileUrl(s);

      for (const cand of candidates) {
        for (const norm of extractNormalizedCtes(cand)) {
          known.add(norm);
          if (!addedForShipment.has(norm)) {
            addedForShipment.add(norm);
            const idList = idMap.get(norm) || [];
            idList.push(s.id);
            idMap.set(norm, idList);

            const dList = detailsMap.get(norm) || [];
            dList.push({
              shipmentId: s.id,
              cteNumber: String(cteRaw || norm),
              normCte: norm,
              emissionDate,
              clientName,
              clientCnpj,
              driverName: s.driverName || 'Motorista',
              horsePlate: s.horsePlate || '-',
              origin: cargo?.origin || '-',
              destination: cargo?.destination || '-',
              tonnage: ton,
              freightAmount,
              cteUrl,
            });
            detailsMap.set(norm, dList);
          }
        }
      }
    }

    return { knownCteSet: known, cteToShipmentIds: idMap, cteToDetails: detailsMap, shipmentMetaMap: metaMap };
  }, [shipments, cargos, clients]);

  // Índice de faturas já cadastradas (para NOVO vs ATUALIZAR e conflito de CT-e em outra fatura)
  const { existingByLookupKey, cteToExistingInvoiceMap } = useMemo(() => {
    const byLookup = new Map<string, ReceivableInvoiceRecord>();
    const byCte = new Map<string, string>();
    for (const rec of Object.values(existingInvoicesMap || {})) {
      if (!rec) continue;
      const key = normalizeInvoiceLookupKey(rec.invoiceNumber, rec.installment);
      if (key && !byLookup.has(key)) {
        byLookup.set(key, rec);
      }
      const recCtes = [
        ...(Array.isArray(rec.ctes) ? rec.ctes : []),
        ...(rec.cteNumber ? extractNormalizedCtes(rec.cteNumber) : []),
      ];
      for (const c of recCtes) {
        const clean = extractNormalizedCtes(c)[0];
        if (clean && !byCte.has(clean)) {
          byCte.set(clean, rec.invoiceNumber);
        }
      }
    }
    return { existingByLookupKey: byLookup, cteToExistingInvoiceMap: byCte };
  }, [existingInvoicesMap]);

  // Consolida títulos dos dois slots separados (AVENC + VENCIM) com auditoria CT-e por CT-e
  const enrichedTitles = useMemo<EnrichedPreviewTitle[]>(() => {
    const combinedMap = new Map<
      string,
      { title: AtuaReceivableTitle; originSlot: 'a_vencer' | 'vencido' | 'both' }
    >();

    const ingestResult = (res: AtuaReceivablesParseResult | null, slot: 'a_vencer' | 'vencido') => {
      if (!res) return;
      for (const t of res.titles) {
        const prev = combinedMap.get(t.canonicalKey);
        if (!prev) {
          combinedMap.set(t.canonicalKey, { title: t, originSlot: slot });
        } else {
          const mergedCtes = Array.from(new Set([...prev.title.ctes, ...t.ctes]));
          combinedMap.set(t.canonicalKey, {
            title: {
              ...prev.title,
              ...t,
              ctes: mergedCtes,
              cteSplitRepairs: Array.from(new Set([...prev.title.cteSplitRepairs, ...t.cteSplitRepairs])),
            },
            originSlot: prev.originSlot === slot ? slot : 'both',
          });
        }
      }
    };

    ingestResult(avencParsed, 'a_vencer');
    ingestResult(vencimParsed, 'vencido');

    if (excelParsed) {
      for (const row of excelParsed.titles) {
        const mappedTitle: AtuaReceivableTitle = {
          canonicalKey: row.canonicalKey,
          invoiceNumberRaw: row.invoiceNumberRaw,
          invoiceDisplayNumber: row.invoiceDisplayNumber,
          dueDate: row.dueDate,
          issueDate: row.issueDate,
          paymentDate: row.paymentDate,
          isPaid: row.isPaid,
          paidAmount: row.paidAmount,
          clientName: row.clientName,
          clientCnpj: row.clientCnpj,
          filialName: row.filialName,
          atuaTitleCode: row.cdTitulo,
          portador: row.portador,
          modality: row.modality,
          bankNumber: row.bankNumber,
          installment: row.installment,
          totalAmount: row.totalAmount,
          balanceAmount: row.balanceAmount,
          ctes: row.ctes,
          rawCtesText: row.rawCtesText,
          cteSplitRepairs: [],
          computedStatus: row.computedStatus,
          reportType: 'titulo_credito_excel',
          sourceFileName: excelParsed.fileName,
        };
        const slot: 'a_vencer' | 'vencido' = row.computedStatus === 'VENCIDO' ? 'vencido' : 'a_vencer';
        combinedMap.set(mappedTitle.canonicalKey, { title: mappedTitle, originSlot: slot });
      }
    }

    return Array.from(combinedMap.values())
      .map(({ title: t, originSlot }) => {
        const existingRecord = existingByLookupKey.get(t.canonicalKey);
        const resolvedExisting = existingRecord ? resolveReceivableDocs(existingRecord) : null;
        const hasExistingPdf = Boolean(resolvedExisting?.faturaPdfUrl || resolvedExisting?.boletoPdfUrl);

        // Coleta números originados de reparo automático (ex: "6064 → 60, 64")
        const repairedCteSet = new Set<string>();
        for (const rep of t.cteSplitRepairs || []) {
          const rhs = rep.split('→')[1] || '';
          rhs.split(',').forEach(p => {
            const c = p.trim();
            if (c) repairedCteSet.add(c);
          });
        }

        const matchedCtes: string[] = [];
        const unmatchedCtes: string[] = [];
        const shipmentSet = new Set<string>();
        let matchedShipmentsFreightSum = 0;

        const cteDetails: CteReconciliationRow[] = t.ctes.map(cte => {
          const allShips = cteToDetails.get(cte) || [];
          // Filtra estritamente embarques cujo cliente seja compatível com o Sacado/Pagador do título (evita vincular CT-e homônimo de outro cliente)
          const compatibleShips = allShips.filter(sh =>
            areClientNamesCompatible(t.clientName, sh.clientName, sh.clientCnpj)
          );
          const existingInvNum = cteToExistingInvoiceMap.get(cte);
          const existingOtherInvoice =
            existingInvNum &&
            normalizeInvoiceLookupKey(existingInvNum) !== normalizeInvoiceLookupKey(t.invoiceDisplayNumber, t.installment)
              ? existingInvNum
              : undefined;

          if (compatibleShips.length === 0) {
            unmatchedCtes.push(cte);
            return {
              cte,
              status: 'missing',
              matchedShipments: [],
              clientMatchesAtua: allShips.length === 0,
              wasAutoRepaired: repairedCteSet.has(cte),
              existingOtherInvoice,
            };
          }

          matchedCtes.push(cte);
          compatibleShips.forEach(sh => shipmentSet.add(sh.shipmentId));

          const preferred = compatibleShips[0];
          matchedShipmentsFreightSum += preferred.freightAmount;

          return {
            cte,
            status: compatibleShips.length > 1 ? 'multiple' : 'matched',
            matchedShipments: compatibleShips,
            primaryShipment: preferred,
            clientMatchesAtua: true,
            wasAutoRepaired: repairedCteSet.has(cte),
            existingOtherInvoice,
          };
        });

        matchedShipmentsFreightSum = Number(matchedShipmentsFreightSum.toFixed(2));
        const titleAmount = t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount;
        const amountDiffVsPlanilha = Number((titleAmount - matchedShipmentsFreightSum).toFixed(2));
        const hasMissingCtes = unmatchedCtes.length > 0;
        const hasValueDivergence =
          matchedCtes.length > 0 && Math.abs(amountDiffVsPlanilha) > 1.0;

        return {
          ...t,
          originSlot,
          existingRecord,
          isUpdate: Boolean(existingRecord),
          hasExistingPdf,
          matchedCtes,
          unmatchedCtes,
          matchedShipmentCount: shipmentSet.size,
          cteDetails,
          matchedShipmentsFreightSum,
          amountDiffVsPlanilha,
          hasValueDivergence,
          hasMissingCtes,
        };
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [avencParsed, vencimParsed, excelParsed, existingByLookupKey, cteToDetails, cteToExistingInvoiceMap]);

  // Lista plana CT-e por CT-e (1 linha por CT-e dentro de cada fatura/boleto)
  const flatCteRows = useMemo(() => {
    const rows: Array<{
      rowId: string;
      title: EnrichedPreviewTitle;
      cteRow: CteReconciliationRow | null;
    }> = [];

    for (const t of enrichedTitles) {
      if (t.cteDetails.length === 0) {
        rows.push({ rowId: `${t.canonicalKey}__nocte`, title: t, cteRow: null });
      } else {
        for (const cr of t.cteDetails) {
          rows.push({ rowId: `${t.canonicalKey}__${cr.cte}`, title: t, cteRow: cr });
        }
      }
    }
    return rows;
  }, [enrichedTitles]);

  const summary = useMemo(() => {
    const avencList = enrichedTitles.filter(
      t => t.originSlot === 'a_vencer' || (t.originSlot === 'both' && t.computedStatus === 'A RECEBER')
    );
    const vencimList = enrichedTitles.filter(
      t => t.originSlot === 'vencido' || (t.originSlot === 'both' && t.computedStatus === 'VENCIDO')
    );
    const newList = enrichedTitles.filter(t => !t.isUpdate);
    const updateList = enrichedTitles.filter(t => t.isUpdate);
    const pendingPdfList = enrichedTitles.filter(t => !t.hasExistingPdf);
    const issuesList = enrichedTitles.filter(t => t.hasMissingCtes || t.hasValueDivergence || t.ctes.length === 0);
    const exactMatchList = enrichedTitles.filter(
      t => t.ctes.length > 0 && !t.hasMissingCtes && !t.hasValueDivergence
    );

    let totalCteLinks = 0;
    let matchedCteLinks = 0;
    let missingCteLinks = 0;
    let totalRepairs = 0;

    for (const t of enrichedTitles) {
      totalCteLinks += t.cteDetails.length;
      matchedCteLinks += t.matchedCtes.length;
      missingCteLinks += t.unmatchedCtes.length;
      totalRepairs += t.cteSplitRepairs.length;
    }

    const sumVal = (list: EnrichedPreviewTitle[]) =>
      Number(list.reduce((s, t) => s + (t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount), 0).toFixed(2));

    return {
      totalCount: enrichedTitles.length,
      totalSum: sumVal(enrichedTitles),
      avencCount: avencList.length,
      avencSum: sumVal(avencList),
      vencimCount: vencimList.length,
      vencimSum: sumVal(vencimList),
      newCount: newList.length,
      updateCount: updateList.length,
      pendingPdfCount: pendingPdfList.length,
      issuesCount: issuesList.length,
      exactMatchCount: exactMatchList.length,
      totalCteLinks,
      matchedCteLinks,
      missingCteLinks,
      totalRepairs,
    };
  }, [enrichedTitles]);

  const filteredPreviewTitles = useMemo(() => {
    return enrichedTitles.filter(t => {
      if (previewFilter === 'avenc' && t.originSlot !== 'a_vencer' && t.originSlot !== 'both') return false;
      if (previewFilter === 'vencim' && t.originSlot !== 'vencido' && t.originSlot !== 'both') return false;
      if (previewFilter === 'new' && t.isUpdate) return false;
      if (previewFilter === 'update' && !t.isUpdate) return false;
      if (previewFilter === 'issues' && !t.hasMissingCtes && !t.hasValueDivergence && t.ctes.length > 0) return false;
      if (previewFilter === 'missing_cte' && !t.hasMissingCtes) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const hit =
          t.invoiceDisplayNumber.toLowerCase().includes(q) ||
          t.clientName.toLowerCase().includes(q) ||
          (t.bankNumber && t.bankNumber.toLowerCase().includes(q)) ||
          t.portador.toLowerCase().includes(q) ||
          t.ctes.some(c => c.includes(q)) ||
          t.cteDetails.some(
            d =>
              d.primaryShipment?.shipmentId.toLowerCase().includes(q) ||
              d.primaryShipment?.horsePlate.toLowerCase().includes(q) ||
              d.primaryShipment?.driverName.toLowerCase().includes(q) ||
              d.primaryShipment?.clientName.toLowerCase().includes(q)
          );
        if (!hit) return false;
      }
      return true;
    });
  }, [enrichedTitles, previewFilter, searchQuery]);

  const filteredFlatCteRows = useMemo(() => {
    const allowedTitleKeys = new Set(filteredPreviewTitles.map(t => t.canonicalKey));
    const q = searchQuery.toLowerCase().trim();
    return flatCteRows.filter(({ title, cteRow }) => {
      if (!allowedTitleKeys.has(title.canonicalKey)) return false;
      if (previewFilter === 'missing_cte' && cteRow && cteRow.status !== 'missing') return false;
      if (q && cteRow) {
        const titleHit =
          title.invoiceDisplayNumber.toLowerCase().includes(q) ||
          title.clientName.toLowerCase().includes(q) ||
          (title.bankNumber && title.bankNumber.toLowerCase().includes(q));
        const cteHit =
          cteRow.cte.includes(q) ||
          cteRow.primaryShipment?.shipmentId.toLowerCase().includes(q) ||
          cteRow.primaryShipment?.horsePlate.toLowerCase().includes(q) ||
          cteRow.primaryShipment?.driverName.toLowerCase().includes(q) ||
          cteRow.primaryShipment?.clientName.toLowerCase().includes(q);
        return Boolean(titleHit || cteHit);
      }
      return true;
    });
  }, [flatCteRows, filteredPreviewTitles, previewFilter, searchQuery]);

  if (!isOpen) return null;

  const handleSlotFileUpload = async (slot: 'a_vencer' | 'vencido', file?: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setParseError(`"${file.name}" não é um arquivo PDF.`);
      return;
    }

    setParsingSlot(slot);
    setParseError(null);

    try {
      const parsed = await parseAtuaReceivablesPdfFile(file, knownCteSet, slot);
      if (parsed.errors.length > 0) {
        setParseError(parsed.errors.join(' | '));
      }

      if (slot === 'a_vencer') {
        setAvencParsed(parsed);
      } else {
        setVencimParsed(parsed);
      }

      // Seleciona automaticamente todos os títulos lidos deste slot
      setSelectedKeys(prev => {
        const next = new Set(prev);
        parsed.titles.forEach(t => next.add(t.canonicalKey));
        return next;
      });
    } catch (err: any) {
      setParseError(err?.message || `Falha ao ler "${file.name}".`);
    } finally {
      setParsingSlot(null);
      if (slot === 'a_vencer' && avencInputRef.current) avencInputRef.current.value = '';
      if (slot === 'vencido' && vencimInputRef.current) vencimInputRef.current.value = '';
    }
  };

  const handleExcelFileUpload = async (file?: File | null) => {
    if (!file) return;
    if (!/\.(xls|xlsx)$/i.test(file.name)) {
      setParseError(`"${file.name}" não é uma planilha Excel (.xls / .xlsx).`);
      return;
    }

    setParsingSlot('excel');
    setParseError(null);
    try {
      const parsed = await parseAtuaTituloCreditoExcelFile(file, knownCteSet);
      setExcelParsed(parsed);
      setSelectedKeys(prev => {
        const next = new Set(prev);
        parsed.titles.forEach(t => next.add(t.canonicalKey));
        return next;
      });
    } catch (err: any) {
      setParseError(err?.message || `Falha ao ler "${file.name}".`);
    } finally {
      setParsingSlot(null);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleClearSlot = (slot: 'a_vencer' | 'vencido' | 'excel') => {
    const nextAvenc = slot === 'a_vencer' ? null : avencParsed;
    const nextVencim = slot === 'vencido' ? null : vencimParsed;
    const nextExcel = slot === 'excel' ? null : excelParsed;
    if (slot === 'a_vencer') setAvencParsed(null);
    else if (slot === 'vencido') setVencimParsed(null);
    else setExcelParsed(null);

    const validKeys = new Set<string>();
    nextAvenc?.titles.forEach(t => validKeys.add(t.canonicalKey));
    nextVencim?.titles.forEach(t => validKeys.add(t.canonicalKey));
    nextExcel?.titles.forEach(t => validKeys.add(t.canonicalKey));
    setSelectedKeys(validKeys);
  };

  const toggleSelectOne = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExpandOne = (key: string) => {
    setExpandedInvoiceKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExpandAll = () => {
    const allExpanded =
      filteredPreviewTitles.length > 0 &&
      filteredPreviewTitles.every(t => expandedInvoiceKeys.has(t.canonicalKey));
    if (allExpanded) {
      setExpandedInvoiceKeys(new Set());
    } else {
      setExpandedInvoiceKeys(new Set(filteredPreviewTitles.map(t => t.canonicalKey)));
    }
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
  const allWarnings = [...(avencParsed?.warnings || []), ...(vencimParsed?.warnings || []), ...(excelParsed?.warnings || [])];

  const handleConfirm = async () => {
    if (selectedTitlesList.length === 0 || isSyncing) return;
    await onConfirmImport(selectedTitlesList, cteToShipmentIds, shipmentMetaMap);
    setAvencParsed(null);
    setVencimParsed(null);
    setExcelParsed(null);
    setSelectedKeys(new Set());
    setExpandedInvoiceKeys(new Set());
    setParseError(null);
    setSearchQuery('');
    setPreviewFilter('all');
    onClose();
  };

  const allFilteredExpanded =
    filteredPreviewTitles.length > 0 &&
    filteredPreviewTitles.every(t => expandedInvoiceKeys.has(t.canonicalKey));

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-7xl w-full max-h-[94vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* HEADER */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-50 via-white to-sky-50 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-600/30">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Sincronização Analítica Atua — AVENC &amp; VENCIM (Conciliação CT-e por CT-e)
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  Vínculo 1:N Detalhado
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Anexe separadamente o PDF <strong>A Vencer (AVENC)</strong> e/ou o PDF <strong>Vencidos (VENCIM)</strong> e audite cada CT-e vinculado por fatura ou boleto antes de sincronizar.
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
          {/* 3 SLOTS DE UPLOAD: PDF AVENC, PDF VENCIM E EXCEL TÍTULO DE CRÉDITO DETALHADO */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* SLOT 1: A VENCER (AVENC) */}
            <div className="rounded-2xl border-2 border-sky-200 dark:border-sky-800/80 bg-sky-50/40 dark:bg-sky-950/20 p-3.5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-lg bg-sky-600 text-white text-[10px] font-black uppercase tracking-wider">
                    AVENC
                  </span>
                  <span className="text-xs sm:text-sm font-black text-sky-950 dark:text-sky-200">
                    1. Relatório A Vencer (PDF)
                  </span>
                </div>
                {avencParsed && (
                  <button
                    type="button"
                    onClick={() => handleClearSlot('a_vencer')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-700 text-[10px] font-bold cursor-pointer transition-colors"
                    title="Remover relatório A Vencer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remover</span>
                  </button>
                )}
              </div>

              {avencParsed ? (
                <div className="bg-white dark:bg-slate-900/90 rounded-xl p-3 border border-sky-200 dark:border-sky-800/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate" title={avencParsed.fileName}>
                        {avencParsed.fileName}
                      </span>
                    </div>
                    <label className="text-[10px] font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer shrink-0">
                      Trocar PDF
                      <input
                        ref={avencInputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => handleSlotFileUpload('a_vencer', e.target.files?.[0])}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      <strong>{avencParsed.titles.length}</strong> título(s) lido(s)
                    </span>
                    <div className="flex items-center gap-2">
                      {avencParsed.reportedFooterAmount &&
                        Math.abs(avencParsed.reportedFooterAmount - avencParsed.totalBalanceAmount) <= 0.05 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                            <CheckCircle2 className="w-3 h-3" />
                            Rodapé OK
                          </span>
                        )}
                      <span className="font-mono font-black text-sky-700 dark:text-sky-300 text-sm">
                        {formatBrl(avencParsed.totalBalanceAmount)}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2.5 p-3.5 border-2 border-dashed border-sky-300 dark:border-sky-700 hover:border-sky-500 rounded-xl cursor-pointer bg-white/70 dark:bg-slate-900/50 transition-all">
                  {parsingSlot === 'a_vencer' ? (
                    <Loader2 className="w-5 h-5 text-sky-600 animate-spin shrink-0" />
                  ) : (
                    <UploadCloud className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
                  )}
                  <div className="text-left">
                    <span className="block text-xs font-black text-sky-900 dark:text-sky-200">
                      {parsingSlot === 'a_vencer' ? 'Lendo relatório AVENC...' : 'Anexar PDF de Títulos A VENCER'}
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Relatório Analítico do Atua — Títulos a Vencer
                    </span>
                  </div>
                  <input
                    ref={avencInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => handleSlotFileUpload('a_vencer', e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            {/* SLOT 2: VENCIDOS (VENCIM) */}
            <div className="rounded-2xl border-2 border-rose-200 dark:border-rose-800/80 bg-rose-50/40 dark:bg-rose-950/20 p-3.5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider">
                    VENCIM
                  </span>
                  <span className="text-xs sm:text-sm font-black text-rose-950 dark:text-rose-200">
                    2. Relatório Vencidos (PDF)
                  </span>
                </div>
                {vencimParsed && (
                  <button
                    type="button"
                    onClick={() => handleClearSlot('vencido')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-700 text-[10px] font-bold cursor-pointer transition-colors"
                    title="Remover relatório Vencidos"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remover</span>
                  </button>
                )}
              </div>

              {vencimParsed ? (
                <div className="bg-white dark:bg-slate-900/90 rounded-xl p-3 border border-rose-200 dark:border-rose-800/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate" title={vencimParsed.fileName}>
                        {vencimParsed.fileName}
                      </span>
                    </div>
                    <label className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0">
                      Trocar PDF
                      <input
                        ref={vencimInputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => handleSlotFileUpload('vencido', e.target.files?.[0])}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      <strong>{vencimParsed.titles.length}</strong> título(s) lido(s)
                    </span>
                    <div className="flex items-center gap-2">
                      {vencimParsed.reportedFooterAmount &&
                        Math.abs(vencimParsed.reportedFooterAmount - vencimParsed.totalBalanceAmount) <= 0.05 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                            <CheckCircle2 className="w-3 h-3" />
                            Rodapé OK
                          </span>
                        )}
                      <span className="font-mono font-black text-rose-700 dark:text-rose-300 text-sm">
                        {formatBrl(vencimParsed.totalBalanceAmount)}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2.5 p-3.5 border-2 border-dashed border-rose-300 dark:border-rose-700 hover:border-rose-500 rounded-xl cursor-pointer bg-white/70 dark:bg-slate-900/50 transition-all">
                  {parsingSlot === 'vencido' ? (
                    <Loader2 className="w-5 h-5 text-rose-600 animate-spin shrink-0" />
                  ) : (
                    <UploadCloud className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                  )}
                  <div className="text-left">
                    <span className="block text-xs font-black text-rose-900 dark:text-rose-200">
                      {parsingSlot === 'vencido' ? 'Lendo relatório VENCIM...' : 'Anexar PDF de Títulos VENCIDOS'}
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Relatório Analítico do Atua — Títulos Vencidos
                    </span>
                  </div>
                  <input
                    ref={vencimInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => handleSlotFileUpload('vencido', e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            {/* SLOT 3: PLANILHA EXCEL TÍTULO DE CRÉDITO DETALHADO (PAGOS + EM ABERTO) */}
            <div className="rounded-2xl border-2 border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider">
                    EXCEL
                  </span>
                  <span className="text-xs sm:text-sm font-black text-emerald-950 dark:text-emerald-200">
                    3. Título Crédito Detalhado (.xls)
                  </span>
                </div>
                {excelParsed && (
                  <button
                    type="button"
                    onClick={() => handleClearSlot('excel')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-slate-500 hover:text-rose-600 border border-slate-200 dark:border-slate-700 text-[10px] font-bold cursor-pointer transition-colors"
                    title="Remover planilha Título de Crédito Detalhado"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remover</span>
                  </button>
                )}
              </div>

              {excelParsed ? (
                <div className="bg-white dark:bg-slate-900/90 rounded-xl p-3 border border-emerald-200 dark:border-emerald-800/70 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate" title={excelParsed.fileName}>
                        {excelParsed.fileName}
                      </span>
                    </div>
                    <label className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer shrink-0">
                      Trocar Excel
                      <input
                        ref={excelInputRef}
                        type="file"
                        accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        onChange={(e) => handleExcelFileUpload(e.target.files?.[0])}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between flex-wrap gap-1.5 text-[11px]">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      <strong>{excelParsed.titles.length}</strong> títulos ({excelParsed.paidCount} pagos • {excelParsed.openCount} abertos)
                    </span>
                    <span className="font-mono font-black text-emerald-700 dark:text-emerald-300 text-xs">
                      {formatBrl(excelParsed.totalTitleAmount)}
                    </span>
                  </div>
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2.5 p-3.5 border-2 border-dashed border-emerald-300 dark:border-emerald-700 hover:border-emerald-500 rounded-xl cursor-pointer bg-white/70 dark:bg-slate-900/50 transition-all">
                  {parsingSlot === 'excel' ? (
                    <Loader2 className="w-5 h-5 text-emerald-600 animate-spin shrink-0" />
                  ) : (
                    <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <div className="text-left">
                    <span className="block text-xs font-black text-emerald-900 dark:text-emerald-200">
                      {parsingSlot === 'excel' ? 'Lendo planilha Excel...' : 'Anexar titulo_credito_detalhado (.xls)'}
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                      Colunas AD (Fatura), AF (CT-es), W (Quitação), D (Forma Pag.)
                    </span>
                  </div>
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => handleExcelFileUpload(e.target.files?.[0])}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>

          {/* ERROS / AVISOS DE LEITURA */}
          {parseError && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {allWarnings.length > 0 && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {allWarnings.map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            </div>
          )}

          {/* PAINEL DE CONFERÊNCIA E CONCILIAÇÃO CT-e POR CT-e */}
          {enrichedTitles.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-300 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    AVENC — A Vencer ({summary.avencCount})
                  </span>
                  <div className="text-lg font-black text-sky-700 dark:text-sky-300 mt-1 font-mono">
                    {formatBrl(summary.avencSum)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    VENCIM — Vencidos ({summary.vencimCount})
                  </span>
                  <div className="text-lg font-black text-rose-700 dark:text-rose-300 mt-1 font-mono">
                    {formatBrl(summary.vencimSum)}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                  <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5" />
                    Total Consolidado ({summary.totalCount})
                  </span>
                  <div className="text-lg font-black text-indigo-700 dark:text-indigo-300 mt-1 font-mono">
                    {formatBrl(summary.totalSum)}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {summary.newCount} novo(s) • {summary.updateCount} atualizar • {summary.pendingPdfCount} sem PDF
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1 text-[11px]">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Scale className="w-3.5 h-3.5 text-emerald-500" />
                    Auditoria CT-e por CT-e
                  </span>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">CT-es conciliados:</span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400">
                      {summary.matchedCteLinks} / {summary.totalCteLinks}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">CT-es não localizados:</span>
                    <span className={`font-black ${summary.missingCteLinks > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                      {summary.missingCteLinks}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Faturas 100% batidas:</span>
                    <span className="font-black text-indigo-600 dark:text-indigo-300">
                      {summary.exactMatchCount} de {summary.totalCount}
                    </span>
                  </div>
                </div>
              </div>

              {summary.totalRepairs > 0 && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>
                    {summary.totalRepairs} número(s) de CT-e colados por quebra de linha do PDF foram separados automaticamente validando contra os CT-es da Planilha.
                  </span>
                </div>
              )}

              {/* BARRA DE MODO DE VISÃO (POR FATURA EXPANSÍVEL vs TABELA PLANA CT-e POR CT-e) + FILTROS */}
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-2xl border border-slate-200 dark:border-slate-700/80">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Alternador de Visão */}
                  <div className="inline-flex rounded-xl bg-white dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-700 mr-1">
                    <button
                      type="button"
                      onClick={() => setViewMode('by_invoice')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                        viewMode === 'by_invoice'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <LayoutList className="w-3.5 h-3.5" />
                      <span>Por Fatura / Boleto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('by_cte')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer ${
                        viewMode === 'by_cte'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span>CT-e por CT-e ({summary.totalCteLinks})</span>
                    </button>
                  </div>

                  {viewMode === 'by_invoice' && (
                    <button
                      type="button"
                      onClick={toggleExpandAll}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold cursor-pointer transition-colors"
                    >
                      {allFilteredExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      <span>{allFilteredExpanded ? 'Recolher CT-es' : 'Expandir Todos os CT-es'}</span>
                    </button>
                  )}
                </div>

                {/* Filtros de Conciliação */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: 'all', label: `Todos (${summary.totalCount})` },
                    { id: 'avenc', label: `AVENC (${summary.avencCount})` },
                    { id: 'vencim', label: `VENCIM (${summary.vencimCount})` },
                    { id: 'issues', label: `Divergências / Faltantes (${summary.issuesCount})` },
                    { id: 'missing_cte', label: `CT-es Não Localizados` },
                    { id: 'new', label: `Novos (${summary.newCount})` },
                    { id: 'update', label: `Atualizar (${summary.updateCount})` },
                  ].map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewFilter(tab.id as any)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                        previewFilter === tab.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}

                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar fatura, CT-e, placa, cliente..."
                      className="w-full pl-8 pr-2.5 py-1 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* ===================================================================== */}
              {/* MODO 1: POR FATURA / BOLETO COM SUB-TABELA DETALHADA CT-e POR CT-e    */}
              {/* ===================================================================== */}
              {viewMode === 'by_invoice' ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="overflow-x-auto max-h-[430px]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="py-2.5 px-2.5 text-center w-9">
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
                          <th className="py-2.5 px-2 w-7" />
                          <th className="py-2.5 px-3">Origem / Fatura / Banco</th>
                          <th className="py-2.5 px-3">Vencimento</th>
                          <th className="py-2.5 px-3">Cliente / Modalidade</th>
                          <th className="py-2.5 px-3 text-right">Valor Atua × Planilha</th>
                          <th className="py-2.5 px-3">Conciliação CT-es (1:N)</th>
                          <th className="py-2.5 px-3 text-center">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredPreviewTitles.map(t => {
                          const isChecked = selectedKeys.has(t.canonicalKey);
                          const isExpanded = expandedInvoiceKeys.has(t.canonicalKey);
                          const isOverdue = t.computedStatus === 'VENCIDO';
                          const val = t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount;
                          const absDiff = Math.abs(t.amountDiffVsPlanilha);

                          return (
                            <React.Fragment key={t.canonicalKey}>
                              <tr
                                onClick={() => toggleExpandOne(t.canonicalKey)}
                                className={`cursor-pointer transition-colors ${
                                  isExpanded
                                    ? 'bg-indigo-50/60 dark:bg-indigo-950/30'
                                    : isChecked
                                    ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                    : 'bg-slate-50/70 dark:bg-slate-950/50 opacity-55'
                                }`}
                              >
                                <td className="py-2.5 px-2.5 text-center" onClick={e => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectOne(t.canonicalKey)}
                                    className="rounded cursor-pointer"
                                  />
                                </td>

                                <td className="py-2.5 px-2 text-center text-slate-400">
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                        t.originSlot === 'vencido'
                                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                          : t.originSlot === 'both'
                                          ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300'
                                          : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                      }`}
                                    >
                                      {t.originSlot === 'vencido' ? 'VENCIM' : t.originSlot === 'both' ? 'AMBOS' : 'AVENC'}
                                    </span>
                                    <span className="font-mono font-black text-purple-700 dark:text-purple-300">
                                      {t.invoiceDisplayNumber}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                                    <span>Parc. {t.installment || '1/1'}</span>
                                    {t.bankNumber && <span className="font-mono">• {t.bankNumber}</span>}
                                  </div>
                                </td>

                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`font-bold block ${
                                      isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'
                                    }`}
                                  >
                                    {new Date(t.dueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                  </span>
                                  <span
                                    className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                      isOverdue
                                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                        : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                    }`}
                                  >
                                    {t.computedStatus}
                                  </span>
                                </td>

                                <td className="py-2.5 px-3">
                                  <span
                                    className="font-bold text-slate-900 dark:text-white block max-w-[220px] truncate"
                                    title={t.clientName}
                                  >
                                    {t.clientName}
                                  </span>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                        t.modality === 'DEPÓSITO / TRANSFERÊNCIA'
                                          ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300'
                                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                      }`}
                                    >
                                      {t.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : t.modality}
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-mono">{t.portador}</span>
                                  </div>
                                </td>

                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <span className="font-mono font-black text-slate-900 dark:text-white block">
                                    {formatBrl(val)}
                                  </span>
                                  {t.matchedCtes.length > 0 && (
                                    <span
                                      className={`text-[10px] font-mono font-bold block ${
                                        absDiff <= 1.0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                      title={`Soma dos ${t.matchedCtes.length} CT-e(s) localizados na Planilha: ${formatBrl(t.matchedShipmentsFreightSum)}`}
                                    >
                                      {absDiff <= 1.0
                                        ? '✓ Planilha 100%'
                                        : `Planilha: ${formatBrl(t.matchedShipmentsFreightSum)}`}
                                    </span>
                                  )}
                                </td>

                                <td className="py-2.5 px-3">
                                  {t.ctes.length === 0 ? (
                                    <span className="text-[10px] italic text-slate-400">Sem CT-es informados no PDF</span>
                                  ) : (
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                                          t.unmatchedCtes.length === 0
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                            : t.matchedCtes.length > 0
                                            ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                                            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                        }`}
                                      >
                                        <Truck className="w-3 h-3" />
                                        <span>
                                          {t.matchedCtes.length}/{t.ctes.length} CT-e{t.ctes.length > 1 ? 's' : ''} na Planilha
                                        </span>
                                      </span>
                                      <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold underline">
                                        {isExpanded ? 'Ocultar CT-es' : 'Ver CT-e por CT-e'}
                                      </span>
                                    </div>
                                  )}
                                </td>

                                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                  <div className="flex flex-col items-center gap-0.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                        t.isUpdate
                                          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                      }`}
                                    >
                                      {t.isUpdate ? 'Atualizar' : 'Novo'}
                                    </span>
                                    {t.hasExistingPdf ? (
                                      <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                                        <Paperclip className="w-2.5 h-2.5" />
                                        PDF salvo
                                      </span>
                                    ) : (
                                      <span className="text-[9px] font-semibold text-amber-600 dark:text-amber-400">
                                        Pendente PDF
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {/* SUB-TABELA EXPANSÍVEL: CONCILIAÇÃO DETALHADA CT-e POR CT-e DESTA FATURA / BOLETO */}
                              {isExpanded && (
                                <tr className="bg-slate-50/90 dark:bg-slate-950/70">
                                  <td colSpan={8} className="p-3 sm:px-6 border-b border-indigo-200/70 dark:border-indigo-900/60">
                                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
                                      <div className="px-3 py-2 bg-slate-100/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                        <span className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                          <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                                          Detalhamento CT-e por CT-e — {t.invoiceDisplayNumber} ({t.clientName})
                                        </span>
                                        <div className="flex items-center gap-3 font-mono text-[11px]">
                                          <span className="text-slate-600 dark:text-slate-300">
                                            Fatura Atua: <strong className="text-slate-900 dark:text-white">{formatBrl(val)}</strong>
                                          </span>
                                          <span className="text-slate-600 dark:text-slate-300">
                                            Soma Planilha ({t.matchedCtes.length} CT-es):{' '}
                                            <strong className="text-sky-700 dark:text-sky-300">
                                              {formatBrl(t.matchedShipmentsFreightSum)}
                                            </strong>
                                          </span>
                                          <span
                                            className={`px-2 py-0.5 rounded font-black ${
                                              absDiff <= 1.0 && t.unmatchedCtes.length === 0
                                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                            }`}
                                          >
                                            {absDiff <= 1.0
                                              ? 'Diferença: R$ 0,00 (OK)'
                                              : `Dif: ${t.amountDiffVsPlanilha > 0 ? '+' : ''}${formatBrl(t.amountDiffVsPlanilha)}`}
                                          </span>
                                        </div>
                                      </div>

                                      {t.cteDetails.length === 0 ? (
                                        <div className="p-4 text-center text-xs text-slate-400 italic">
                                          Nenhum número de CT-e listado na coluna CTRCs/Observação deste título no PDF do Atua.
                                          {t.rawCtesText && (
                                            <span className="block mt-1 font-mono text-[10px] text-slate-500">
                                              Texto lido: {t.rawCtesText}
                                            </span>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-left text-[11px] border-collapse">
                                            <thead className="bg-slate-50 dark:bg-slate-800/50 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                                              <tr>
                                                <th className="py-2 px-3">Nº CT-e</th>
                                                <th className="py-2 px-3">Status Conciliação</th>
                                                <th className="py-2 px-3">Embarque / Emissão</th>
                                                <th className="py-2 px-3">Placa / Motorista</th>
                                                <th className="py-2 px-3">Tomador na Planilha</th>
                                                <th className="py-2 px-3">Rota / Peso</th>
                                                <th className="py-2 px-3 text-right">Frete Planilha</th>
                                                <th className="py-2 px-3 text-center">PDF CT-e</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                              {t.cteDetails.map(cr => {
                                                const sh = cr.primaryShipment;
                                                return (
                                                  <tr
                                                    key={cr.cte}
                                                    className={
                                                      cr.status === 'missing'
                                                        ? 'bg-rose-50/40 dark:bg-rose-950/15'
                                                        : !cr.clientMatchesAtua
                                                        ? 'bg-amber-50/40 dark:bg-amber-950/15'
                                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                                    }
                                                  >
                                                    <td className="py-2 px-3 font-mono font-black text-slate-900 dark:text-white whitespace-nowrap">
                                                      <span>CT-e {cr.cte}</span>
                                                      {cr.wasAutoRepaired && (
                                                        <span
                                                          className="ml-1 px-1 py-0.2 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 text-[9px] font-bold"
                                                          title="Separado automaticamente de número colado na quebra de linha do PDF"
                                                        >
                                                          auto
                                                        </span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3 whitespace-nowrap">
                                                      {cr.status === 'matched' && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                                                          <CheckCircle2 className="w-3 h-3" />
                                                          Localizado
                                                        </span>
                                                      )}
                                                      {cr.status === 'multiple' && (
                                                        <span
                                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-bold"
                                                          title={`CT-e encontrado em ${cr.matchedShipments.length} embarques (filiais diferentes): ${cr.matchedShipments.map(m => m.shipmentId).join(', ')}`}
                                                        >
                                                          <AlertTriangle className="w-3 h-3" />
                                                          {cr.matchedShipments.length} embarques
                                                        </span>
                                                      )}
                                                      {cr.status === 'missing' && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 text-[10px] font-bold">
                                                          <AlertCircle className="w-3 h-3" />
                                                          Não encontrado
                                                        </span>
                                                      )}
                                                      {cr.existingOtherInvoice && (
                                                        <span className="block text-[9px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5">
                                                          Antes em: {cr.existingOtherInvoice}
                                                        </span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3 whitespace-nowrap">
                                                      {sh ? (
                                                        <>
                                                          <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 block">
                                                            #{sh.shipmentId}
                                                          </span>
                                                          <span className="text-[10px] text-slate-400">
                                                            {sh.emissionDate
                                                              ? new Date(sh.emissionDate + 'T00:00:00').toLocaleDateString('pt-BR')
                                                              : '-'}
                                                          </span>
                                                        </>
                                                      ) : (
                                                        <span className="text-slate-400 italic">—</span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3 whitespace-nowrap">
                                                      {sh ? (
                                                        <>
                                                          <span className="font-mono font-bold text-slate-800 dark:text-slate-200 block">
                                                            {sh.horsePlate}
                                                          </span>
                                                          <span className="text-[10px] text-slate-400 block max-w-[140px] truncate" title={sh.driverName}>
                                                            {sh.driverName}
                                                          </span>
                                                        </>
                                                      ) : (
                                                        <span className="text-slate-400">—</span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3">
                                                      {sh ? (
                                                        <div>
                                                          <span className="font-semibold text-slate-800 dark:text-slate-200 block max-w-[170px] truncate" title={sh.clientName}>
                                                            {sh.clientName}
                                                          </span>
                                                          {!cr.clientMatchesAtua && (
                                                            <span className="text-[9px] font-bold text-amber-600 dark:text-amber-400">
                                                              ⚠ Tomador difere do Atua
                                                            </span>
                                                          )}
                                                        </div>
                                                      ) : (
                                                        <span className="text-slate-400 italic">Aguardando embarque</span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3">
                                                      {sh ? (
                                                        <>
                                                          <span className="text-slate-700 dark:text-slate-300 block max-w-[175px] truncate" title={`${sh.origin} → ${sh.destination}`}>
                                                            {sh.origin} → {sh.destination}
                                                          </span>
                                                          <span className="text-[10px] text-slate-400 font-mono">
                                                            {sh.tonnage > 0 ? `${sh.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t` : '-'}
                                                          </span>
                                                        </>
                                                      ) : (
                                                        <span className="text-slate-400">—</span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                                                      {sh ? (
                                                        <span className="text-sky-700 dark:text-sky-300">
                                                          {formatBrl(sh.freightAmount)}
                                                        </span>
                                                      ) : (
                                                        <span className="text-slate-400">—</span>
                                                      )}
                                                    </td>

                                                    <td className="py-2 px-3 text-center whitespace-nowrap">
                                                      {sh?.cteUrl ? (
                                                        <button
                                                          type="button"
                                                          onClick={(e) => {
                                                            e.stopPropagation();
                                                            openDocumentInNewTab(sh.cteUrl!, `CT-e ${cr.cte}`);
                                                          }}
                                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[10px] font-bold cursor-pointer"
                                                        >
                                                          <span>Ver CT-e</span>
                                                          <ExternalLink className="w-2.5 h-2.5" />
                                                        </button>
                                                      ) : (
                                                        <span className="text-[10px] text-slate-400">—</span>
                                                      )}
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* ===================================================================== */
                /* MODO 2: TABELA PLANA CT-e POR CT-e (AUDITORIA INDIVIDUAL COMPLETA)    */
                /* ===================================================================== */
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="overflow-x-auto max-h-[430px]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">Origem / Fatura</th>
                          <th className="py-2.5 px-3">Vencimento / Modalidade</th>
                          <th className="py-2.5 px-3">Nº CT-e</th>
                          <th className="py-2.5 px-3">Conciliação</th>
                          <th className="py-2.5 px-3">Embarque / Placa</th>
                          <th className="py-2.5 px-3">Cliente Atua × Planilha</th>
                          <th className="py-2.5 px-3 text-right">Frete CT-e</th>
                          <th className="py-2.5 px-3 text-right">Total Fatura</th>
                          <th className="py-2.5 px-3 text-center">PDF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredFlatCteRows.map(({ rowId, title: t, cteRow }) => {
                          const sh = cteRow?.primaryShipment;
                          const val = t.balanceAmount > 0 ? t.balanceAmount : t.totalAmount;
                          const isOverdue = t.computedStatus === 'VENCIDO';
                          return (
                            <tr
                              key={rowId}
                              className={
                                cteRow?.status === 'missing'
                                  ? 'bg-rose-50/40 dark:bg-rose-950/15'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }
                            >
                              <td className="py-2 px-3 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                                      t.originSlot === 'vencido'
                                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                        : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                    }`}
                                  >
                                    {t.originSlot === 'vencido' ? 'VENCIM' : 'AVENC'}
                                  </span>
                                  <span className="font-mono font-black text-purple-700 dark:text-purple-300">
                                    {t.invoiceDisplayNumber}
                                  </span>
                                </div>
                                {t.bankNumber && (
                                  <span className="text-[9px] font-mono text-slate-400 block">{t.bankNumber}</span>
                                )}
                              </td>

                              <td className="py-2 px-3 whitespace-nowrap">
                                <span className={`font-bold block ${isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                  {new Date(t.dueDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                </span>
                                <span className="text-[9px] font-bold uppercase text-slate-500 dark:text-slate-400">
                                  {t.modality === 'DEPÓSITO / TRANSFERÊNCIA' ? 'DEPÓSITO' : t.modality}
                                </span>
                              </td>

                              <td className="py-2 px-3 font-mono font-black text-slate-900 dark:text-white whitespace-nowrap">
                                {cteRow ? `CT-e ${cteRow.cte}` : <span className="text-slate-400 italic font-sans font-normal">Sem CT-e</span>}
                              </td>

                              <td className="py-2 px-3 whitespace-nowrap">
                                {!cteRow ? (
                                  <span className="text-[10px] text-slate-400">—</span>
                                ) : cteRow.status === 'matched' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Localizado
                                  </span>
                                ) : cteRow.status === 'multiple' ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-bold">
                                    <AlertTriangle className="w-3 h-3" />
                                    {cteRow.matchedShipments.length} emb.
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 text-[10px] font-bold">
                                    <AlertCircle className="w-3 h-3" />
                                    Não localizado
                                  </span>
                                )}
                              </td>

                              <td className="py-2 px-3 whitespace-nowrap">
                                {sh ? (
                                  <>
                                    <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 block">
                                      #{sh.shipmentId}
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-mono">{sh.horsePlate}</span>
                                  </>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>

                              <td className="py-2 px-3">
                                <span className="font-bold text-slate-800 dark:text-slate-100 block max-w-[190px] truncate" title={t.clientName}>
                                  {t.clientName}
                                </span>
                                {sh && (
                                  <span
                                    className={`text-[10px] block max-w-[190px] truncate ${
                                      cteRow?.clientMatchesAtua
                                        ? 'text-slate-400'
                                        : 'text-amber-600 dark:text-amber-400 font-bold'
                                    }`}
                                    title={sh.clientName}
                                  >
                                    Planilha: {sh.clientName}
                                  </span>
                                )}
                              </td>

                              <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap text-sky-700 dark:text-sky-300">
                                {sh ? formatBrl(sh.freightAmount) : '—'}
                              </td>

                              <td className="py-2 px-3 text-right font-mono font-black whitespace-nowrap text-slate-900 dark:text-white">
                                {formatBrl(val)}
                              </td>

                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                {sh?.cteUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => openDocumentInNewTab(sh.cteUrl!, `CT-e ${cteRow!.cte}`)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[10px] font-bold cursor-pointer"
                                  >
                                    <span>CT-e</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* RODAPÉ */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {selectedTitlesList.length > 0 ? (
              <span>
                <strong>{selectedTitlesList.length}</strong> título(s) selecionado(s) ({summary.matchedCteLinks} CT-es conciliados) • Total:{' '}
                <strong className="font-mono text-indigo-700 dark:text-indigo-300">{formatBrl(selectedTotalAmount)}</strong>
              </span>
            ) : (
              <span>Anexe o PDF de <strong>A Vencer (AVENC)</strong> e/ou o PDF de <strong>Vencidos (VENCIM)</strong> acima para iniciar a conciliação.</span>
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
