import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  GitCompare, 
  Upload, 
  FileText, 
  CheckCircle2, 
  AlertTriangle, 
  AlertCircle, 
  HelpCircle, 
  Search, 
  Filter, 
  Download, 
  RefreshCw, 
  ArrowRight, 
  Scale, 
  DollarSign, 
  Layers, 
  Calendar, 
  Sliders, 
  X, 
  Eye, 
  ArrowUpDown,
  FileSpreadsheet,
  Check,
  ChevronDown,
  ChevronUp,
  FileWarning,
  Ban,
  Trash2,
  Building2,
  Truck,
  History,
  Lock,
  Copy,
  RotateCcw
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { supabase } from '../supabase';
import type { Shipment, Cargo, Client, Driver, Vehicle, User, Branch } from '../types';
import { UserProfile, FreightCalculationType } from '../types';
import { 
  getShipmentCte, 
  getShipmentEffectiveDate, 
  getShipmentCteEmissionDate as getUtilsCteEmissionDate,
  isStayForShipment, 
  normalizeWeightTonnage,
  hasCteAttached,
  StandardPeriodFilter,
  getStandardPeriodRange
} from '../utils';
import { PeriodFilterBar } from '../components/common/PeriodFilterBar';
import { extractCteNumberFromStay, type StayRecord } from '../utils/toolStorage';
import { calculateShipmentExpenses, DEFAULT_EXPENSES_CONFIG } from '../utils/operationalExpensesCalculator';
import { addPdfLogo } from '../utils/pdfGenerator';
import { 
  parseAtuaPdfFile, 
  parseAtuaExcelFile, 
  parseAtuaTextReport, 
  type AtuaCteRecord, 
  type TranscunhaReportRecord,
  type AtuaReportParseResult,
  normalizePlate,
  arePlatesMatching,
  normalizeDate 
} from '../utils/atuaReportParser';

// Tabela oficial do IBGE para os 2 primeiros dígitos da Chave de Acesso do CT-e
const IBGE_UF_MAP: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL', '28': 'SE', '29': 'BA',
  '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP',
  '41': 'PR', '42': 'SC', '43': 'RS',
  '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF'
};

const VALID_BRAZILIAN_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 
  'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 
  'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
]);

const detectUfFromLocation = (text: string): string => {
  if (!text) return '';
  const clean = text.trim();
  const match = clean.match(/(?:-|\/|\s|,)\s*([A-Za-z]{2})\s*$/i);
  if (match) {
    const uf = match[1].toUpperCase();
    if (VALID_BRAZILIAN_UFS.has(uf)) {
      return uf;
    }
  }
  const upper = clean.toUpperCase();
  if (upper.includes('LUZIANIA') || upper.includes('CRISTALINA') || upper.includes('FORMOSA') || upper.includes('RIO VERDE') || upper.includes('GOIANIA') || upper.includes('ANAPOLIS') || upper.includes('JATAI') || upper.includes('ITUMBIARA') || upper.includes('CATALAO') || upper.includes('MINEIROS')) {
    return 'GO';
  }
  if (upper.includes('CASTILHO') || upper.includes('PONTES GESTAL') || upper.includes('SAO PAULO') || upper.includes('SANTOS') || upper.includes('BARRETOS') || upper.includes('CAMPINAS') || upper.includes('ORLANDIA')) {
    return 'SP';
  }
  if (upper.includes('UBERLANDIA') || upper.includes('UBERABA') || upper.includes('PRATAPOLIS') || upper.includes('CONTAGEM') || upper.includes('ARAGUARI') || upper.includes('PATOS DE MINAS') || upper.includes('NOVA PONTE') || upper.includes('SANTA LUZIA') || upper.includes('MONTE BELO') || upper.includes('ITUIUTABA')) {
    return 'MG';
  }
  if (upper.includes('GURUPI') || upper.includes('PEDRO AFONSO') || upper.includes('PALMAS') || upper.includes('ARAGUAINA')) {
    return 'TO';
  }
  if (upper.includes('RONDONOPOLIS') || upper.includes('CUIABA') || upper.includes('SINOP') || upper.includes('SORRISO') || upper.includes('NOVA MUTUM') || upper.includes('ARUANA')) {
    return 'MT';
  }
  if (upper.includes('PARANAGUA') || upper.includes('CURITIBA') || upper.includes('MARINGA') || upper.includes('LONDRINA')) {
    return 'PR';
  }
  return '';
};

// Helper para detectar a UF e Filial da emissão fiscal do embarque no Transcunha
const detectShipmentUf = (
  shipment: Shipment,
  cargo?: Cargo,
  branchMap?: Map<string, Branch>
): { uf: string; branchName: string } => {
  // 1. Chave de acesso do CT-e (44 dígitos - os 2 primeiros são o código IBGE do estado emissor)
  const docs = shipment.documents || {};
  const accessKey = String(
    docs.cte_access_key || 
    docs.accessKey || 
    docs.chave_acesso || 
    docs.chaveCte || 
    docs.cteKey || 
    docs.chaveAcesso || 
    (shipment as any).cteAccessKey || 
    ''
  ).replace(/[^0-9]/g, '');

  if (accessKey.length >= 2) {
    const ibgePrefix = accessKey.slice(0, 2);
    if (IBGE_UF_MAP[ibgePrefix]) {
      return { uf: IBGE_UF_MAP[ibgePrefix], branchName: '' };
    }
  }

  // 2. Origem do Embarque ou da Carga (Regra Tributária Oficial: local de início da prestação define a UF de emissão do CT-e)
  const originText = (cargo?.origin || (shipment as any).origin || '').trim();
  if (originText) {
    const ufFromOrigin = detectUfFromLocation(originText);
    if (ufFromOrigin) {
      return { uf: ufFromOrigin, branchName: originText };
    }
  }

  // 3. Destino do Embarque ou Carga
  const destText = (cargo?.destination || (shipment as any).destination || '').trim();
  if (destText) {
    const ufFromDest = detectUfFromLocation(destText);
    if (ufFromDest) {
      return { uf: ufFromDest, branchName: destText };
    }
  }

  // 4. Filial vinculada ao embarque ou à carga (branchId)
  const branchId = shipment.branchId || (shipment as any).filialId || cargo?.branchId;
  if (branchId && branchMap?.has(branchId)) {
    const branch = branchMap.get(branchId);
    if (branch) {
      const st = (branch.state || '').trim().toUpperCase();
      if (VALID_BRAZILIAN_UFS.has(st)) {
        return { uf: st, branchName: branch.name || '' };
      }
    }
  }

  // 5. Mapeamento por correspondência de nome ou cidade da filial
  if (branchMap && branchMap.size > 0 && originText) {
    const lowerOrigin = originText.toLowerCase();
    for (const b of branchMap.values()) {
      const bName = (b.name || '').toLowerCase();
      const bCity = (b.city || '').toLowerCase();
      if ((bName && lowerOrigin.includes(bName)) || (bCity && lowerOrigin.includes(bCity))) {
        const st = (b.state || '').trim().toUpperCase();
        if (VALID_BRAZILIAN_UFS.has(st)) {
          return { uf: st, branchName: b.name };
        }
      }
    }
  }

  return { uf: '', branchName: '' };
};

// Helper para detectar a UF e Filial do registro no relatório Atua TMS
const detectAtuaRecordUf = (
  rec: AtuaCteRecord
): { uf: string; branchName: string; originUf: string } => {
  let originUf = detectUfFromLocation(rec.originCity || '');
  let destUf = detectUfFromLocation(rec.destinationCity || '');
  const routeUf = originUf || destUf || '';

  // 1. Extração prioritária pelo campo de filial emissora do Atua (rec.branch)
  const branchText = (rec.branch || '').trim();
  if (branchText && branchText.toUpperCase() !== 'TRANSCUNHA') {
    // Procura sigla de UF isolada no texto da filial (ex: "FILIAL MG", "UBERLANDIA-MG")
    const matchUf = branchText.match(/\b([A-Za-z]{2})\b/);
    if (matchUf && VALID_BRAZILIAN_UFS.has(matchUf[1].toUpperCase())) {
      return { uf: matchUf[1].toUpperCase(), branchName: branchText, originUf: routeUf };
    }
    
    // Mapeamento por cidades conhecidas
    const upper = branchText.toUpperCase();
    if (upper.includes('UBERLANDIA') || upper.includes('UBERABA') || upper.includes('CONTAGEM') || upper.includes('MINAS') || upper.includes('ARAGUARI') || upper.includes('PATOS')) {
      return { uf: 'MG', branchName: branchText, originUf: routeUf };
    }
    if (upper.includes('GOIANIA') || upper.includes('RIO VERDE') || upper.includes('ANAPOLIS') || upper.includes('JATAI') || upper.includes('ITUMBIARA') || upper.includes('FORMOSA') || upper.includes('CRISTALINA')) {
      return { uf: 'GO', branchName: branchText, originUf: routeUf };
    }
    if (upper.includes('SAO PAULO') || upper.includes('SANTOS') || upper.includes('CAMPINAS') || upper.includes('BARRETOS') || upper.includes('CASTILHO')) {
      return { uf: 'SP', branchName: branchText, originUf: routeUf };
    }
    if (upper.includes('RONDONOPOLIS') || upper.includes('CUIABA') || upper.includes('SINOP') || upper.includes('SORRISO') || upper.includes('MUTUM')) {
      return { uf: 'MT', branchName: branchText, originUf: routeUf };
    }
    if (upper.includes('CURITIBA') || upper.includes('PARANAGUA') || upper.includes('MARINGA') || upper.includes('LONDRINA')) {
      return { uf: 'PR', branchName: branchText, originUf: routeUf };
    }
  }

  // 2. Extração pela rota do CTRC (Origem/Destino)
  if (routeUf) {
    return { uf: routeUf, branchName: branchText || '', originUf: routeUf };
  }

  // 3. Fallback: pesquisa no texto bruto da linha (rawLine)
  if (rec.rawLine) {
    const ufFromRaw = detectUfFromLocation(rec.rawLine);
    if (ufFromRaw) {
      return { uf: ufFromRaw, branchName: branchText || '', originUf: ufFromRaw };
    }
  }

  return { uf: '', branchName: branchText || '', originUf: '' };
};

interface AtuaReconciliationPageProps {
  currentUser: User;
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  drivers: Driver[];
  vehicles: Vehicle[];
  users: User[];
  branches: Branch[];
  stays: StayRecord[];
  companyLogo?: string | null;
  onOpenShipmentDetail?: (shipment: Shipment) => void;
  onUpdateShipmentData?: (shipmentId: string, data: Partial<Shipment>, options?: { silent?: boolean }) => Promise<void> | void;
  onRefreshData?: (isBackground?: boolean) => Promise<void> | void;
}

export type ReconciliationStatus = 'CONCILIATED' | 'DIVERGENT' | 'ORPHAN_ATUA' | 'PENDING_ATUA';

export interface InformedDisagreement {
  cteNumber: string;
  plate?: string;
  date?: string;
  reason: string;
  substituteCte?: string;
  notes?: string;
  informedAt: string;
  informedBy?: string;
}

export interface SimilarityMatchInfo {
  targetId: string;
  targetPlate: string;
  targetDate: string;
  targetCte: string;
  targetWeight: number;
  targetCompanyFreight: number;
  targetDriverFreight: number;
  similarityScore: number;
  similarityReasons: string[];
  isLikelyReissueOrDisagreement: boolean;
}

export type ReconciliationOverrideField = 'companyFreight' | 'driverFreight' | 'icms' | 'weight';

export interface ReconciliationFieldOverride {
  target: 'atua' | 'transcunha';
  value: number;
  originalValue: number;
  sourceLabel: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ReconciliationManualOverride {
  itemId: string;
  cteNumber: string;
  plate: string;
  date?: string;
  clientName?: string;
  driverName?: string;
  fields: Partial<Record<ReconciliationOverrideField, ReconciliationFieldOverride>>;
}

export interface ReconciliationClosureRecord {
  id: string;
  closedAt: string;
  closedByUserId: string;
  closedByUserName: string;
  closedByProfile: string;
  periodStart: string;
  periodEnd: string;
  atuaFileName: string;
  totalItems: number;
  conciliatedCount: number;
  divergentCount: number;
  orphanAtuaCount: number;
  pendingAtuaCount: number;
  disagreementCount: number;
  manualAdjustmentsCount: number;
  totalCompanyFreightTrans: number;
  totalCompanyFreightAtua: number;
  totalDriverFreightTrans: number;
  totalDriverFreightAtua: number;
  notes: string;
  manualAdjustments: Array<{
    cteNumber: string;
    plate: string;
    clientName?: string;
    field: ReconciliationOverrideField;
    fieldLabel: string;
    target: 'atua' | 'transcunha';
    originalValue: number;
    appliedValue: number;
    sourceLabel: string;
    updatedBy: string;
    updatedAt: string;
  }>;
}

export interface ReconciliationItem {
  id: string;
  cteNumber: string; // Exibição principal (Atua ou Transcunha)
  cteNumberTrans: string;
  cteNumberAtua: string;
  allCteNumbers?: string[];
  isCteDivergent: boolean;
  shipmentId?: string;
  shipment?: Shipment;
  cargo?: Cargo;
  stay?: StayRecord;
  isComplementary: boolean;
  plate: string;
  driverName?: string;
  clientName?: string;
  date?: string;
  origin?: string;
  destination?: string;
  status: ReconciliationStatus;
  divergenceReasons: string[];

  // Informação de desacordo comercial formalizado
  informedDisagreement?: InformedDisagreement;
  isInformedDisagreement?: boolean;

  // Ajuste/Replicação manual durante a conciliação
  hasManualAdjustment?: boolean;
  manualOverride?: ReconciliationManualOverride;

  // Informação de similaridade / possível reemissão ou desacordo comercial
  similarMatch?: SimilarityMatchInfo;

  // Flags de divergência específicas
  isWeightDivergent: boolean;
  isCompanyFreightDivergent: boolean;
  isCompanyRateDivergent: boolean;
  isDriverFreightDivergent: boolean;
  isDriverRateDivergent: boolean;
  isTollDivergent: boolean;
  isIcmsDivergent: boolean;

  // Conciliação de frete com pedágio incluso/destacado
  isDriverFreightReconciledByToll?: boolean;
  isCompanyFreightReconciledByToll?: boolean;

  // Filial e UF de Faturamento (diferenciação de sequências estaduais de CT-e)
  transUf?: string;
  atuaUf?: string;
  transBranch?: string;
  atuaBranch?: string;

  transcunha: {
    weight: number;
    companyFreight: number;
    companyRatePerTon: number;
    driverFreight: number;
    driverRatePerTon: number;
    offSystemDriverPayment: number;
    offSystemDriverPaymentNote?: string;
    toll: number;
    freightDifference: number;
    icms: number;
    federalTax: number;
    totalExpenses: number;
    netProfit: number;
  } | null;

  atua: {
    weight: number;
    companyFreight: number;
    companyRatePerTon: number;
    driverFreight: number;
    driverRatePerTon: number;
    toll: number;
    freightDifference: number;
    icms: number;
    federalTax: number;
    otherCosts: number;
    netProfit: number;
    isCanceled: boolean;
    payer?: string;
  } | null;

  delta: {
    weight: number;
    companyFreight: number;
    companyRatePerTon: number;
    driverFreight: number;
    driverRatePerTon: number;
    toll: number;
    icms: number;
    federalTax: number;
    netProfit: number;
  };
}

const findDisagreement = (
  item: ReconciliationItem,
  disagreements: Record<string, InformedDisagreement>
): InformedDisagreement | undefined => {
  if (!disagreements || Object.keys(disagreements).length === 0) return undefined;

  const candidates: string[] = [
    item.cteNumberAtua,
    item.cteNumberTrans,
    item.cteNumber,
    ...(item.allCteNumbers || [])
  ]
    .filter(Boolean)
    .map(c => String(c).trim().replace(/^0+/, ''))
    .filter(c => c && c !== '---' && !c.toLowerCase().includes('s/ ct-e'));

  const normPlate = normalizePlate(item.plate || '');

  for (const c of candidates) {
    if (normPlate && disagreements[`${c}_${normPlate}`]) {
      return disagreements[`${c}_${normPlate}`];
    }
    if (disagreements[c]) {
      return disagreements[c];
    }
  }

  // Não fazer fallback por placa+data sem conferir o número do CT-e, pois o CT-e substituto
  // (ex: CT-e 2091) compartilha a mesma placa e data do CT-e em desacordo (ex: CT-e 2089).
  return undefined;
};

const AtuaReconciliationPage: React.FC<AtuaReconciliationPageProps> = ({
  currentUser,
  shipments,
  cargos,
  clients,
  drivers,
  vehicles,
  users,
  branches,
  stays,
  companyLogo,
  onOpenShipmentDetail,
  onUpdateShipmentData,
  onRefreshData
}) => {
  const [atuaResult, setAtuaResult] = useState<AtuaReportParseResult | null>(null);
  const [uploadedTranscunhaRecords, setUploadedTranscunhaRecords] = useState<TranscunhaReportRecord[] | null>(null);
  const [transcunhaFileName, setTranscunhaFileName] = useState<string>('');
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');

  // Filtros
  const [periodFilter, setPeriodFilter] = useState<StandardPeriodFilter>('todos');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const handlePeriodChange = (next: StandardPeriodFilter) => {
    setPeriodFilter(next);
    if (next === 'todos') {
      setStartDate('');
      setEndDate('');
    } else if (next !== 'personalizado') {
      const r = getStandardPeriodRange(next);
      setStartDate(r.startDate || '');
      setEndDate(r.endDate || '');
    }
  };
  const [tolerance, setTolerance] = useState<number>(0.50); // Tolerância padrão de centavos R$ 0,50
  const [rateTolerance, setRateTolerance] = useState<number>(0.10); // Tolerância padrão de tarifa R$ 0,10 / ton
  const [weightTolerance, setWeightTolerance] = useState<number>(0.05); // Tolerância de peso padrão 0.05 t
  const [filterStatus, setFilterStatus] = useState<ReconciliationStatus | 'ALL' | 'SIMILAR' | 'DISAGREEMENT'>('ALL');
  const [filterDivergenceType, setFilterDivergenceType] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [viewMode, setViewMode] = useState<'compact' | 'side-by-side'>('side-by-side');
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);

  // Gestão de Desacordo Comercial desativada (todos os CT-es entram diretamente na conciliação Atua x Transcunha)
  const [selectedDisagreementItem, setSelectedDisagreementItem] = useState<ReconciliationItem | null>(null);
  const [informedDisagreements, setInformedDisagreements] = useState<Record<string, InformedDisagreement>>(() => {
    try {
      localStorage.removeItem('atua_reconciliation_disagreements');
    } catch {}
    return {};
  });

  // Ajustes / Replicações manuais de valores durante a conciliação (ex: pagamento avulso não lançado no Atua)
  const [manualOverrides, setManualOverrides] = useState<Record<string, ReconciliationManualOverride>>(() => {
    try {
      const saved = localStorage.getItem('atua_reconciliation_manual_overrides_v1');
      return saved ? JSON.parse(saved) : {};
    } catch (err) {
      console.warn('Erro ao ler ajustes manuais da conciliação:', err);
      return {};
    }
  });

  // Histórico persistente de Fechamentos de Conciliação (ID isolado 899 — sem colidir com RegistrationHistory 893)
  const SUPABASE_ATUA_CLOSURES_ID = 899;
  const [closureHistory, setClosureHistory] = useState<ReconciliationClosureRecord[]>(() => {
    try {
      const saved = localStorage.getItem('atua_reconciliation_closures_v1');
      return saved ? JSON.parse(saved) : [];
    } catch (err) {
      console.warn('Erro ao ler histórico de fechamentos:', err);
      return [];
    }
  });
  const [isClosureModalOpen, setIsClosureModalOpen] = useState(false);
  const [closureNotes, setClosureNotes] = useState('');
  const [isSavingClosure, setIsSavingClosure] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [expandedClosureId, setExpandedClosureId] = useState<string | null>(null);
  const [isSyncingDivergents, setIsSyncingDivergents] = useState(false);
  const [isImportingOrphans, setIsImportingOrphans] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [offSystemEditItem, setOffSystemEditItem] = useState<ReconciliationItem | null>(null);
  const [offSystemInputVal, setOffSystemInputVal] = useState<string>('');
  const [offSystemInputNote, setOffSystemInputNote] = useState<string>('');
  const [isSavingOffSystem, setIsSavingOffSystem] = useState(false);

  const canManageSync = useMemo(() => {
    const p = currentUser?.profile;
    return (
      p === UserProfile.Desenvolvedor ||
      p === UserProfile.Admin ||
      p === UserProfile.Diretor ||
      p === UserProfile.Financeiro
    );
  }, [currentUser]);

  useEffect(() => {
    let isMounted = true;
    const loadClosuresFromSupabase = async () => {
      try {
        const { data, error } = await supabase
          .from('profile_permissions')
          .select('permissions')
          .eq('id', SUPABASE_ATUA_CLOSURES_ID)
          .maybeSingle();

        if (!error && data?.permissions && isMounted) {
          const remotePerms = data.permissions as any;
          if (Array.isArray(remotePerms.closureHistory)) {
            const remoteList = remotePerms.closureHistory as ReconciliationClosureRecord[];
            setClosureHistory(prev => {
              const merged = new Map<string, ReconciliationClosureRecord>();
              [...remoteList, ...prev].forEach(rec => {
                if (rec?.id) merged.set(rec.id, rec);
              });
              const sorted = Array.from(merged.values()).sort(
                (a, b) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime()
              );
              try {
                localStorage.setItem('atua_reconciliation_closures_v1', JSON.stringify(sorted));
              } catch {}
              return sorted;
            });
          }
          if (remotePerms.manualOverrides && typeof remotePerms.manualOverrides === 'object') {
            setManualOverrides(prev => {
              const merged = { ...(remotePerms.manualOverrides as Record<string, ReconciliationManualOverride>), ...prev };
              try {
                localStorage.setItem('atua_reconciliation_manual_overrides_v1', JSON.stringify(merged));
              } catch {}
              return merged;
            });
          }
        }
      } catch (err) {
        console.warn('Erro ao carregar histórico de fechamentos do Supabase:', err);
      }
    };
    loadClosuresFromSupabase();
    return () => {
      isMounted = false;
    };
  }, []);

  const persistManualOverrides = (next: Record<string, ReconciliationManualOverride>) => {
    setManualOverrides(next);
    try {
      localStorage.setItem('atua_reconciliation_manual_overrides_v1', JSON.stringify(next));
    } catch (err) {
      console.warn('Erro ao salvar ajustes manuais no localStorage:', err);
    }
    supabase
      .from('profile_permissions')
      .upsert({
        id: SUPABASE_ATUA_CLOSURES_ID,
        permissions: {
          closureHistory,
          manualOverrides: next,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.name || 'Operador'
        }
      })
      .then(({ error }) => {
        if (error) console.warn('Erro ao persistir ajustes manuais no Supabase:', error);
      });
  };

  const handleReplicateField = (
    item: ReconciliationItem,
    field: ReconciliationOverrideField,
    target: 'atua' | 'transcunha'
  ) => {
    if (!item.transcunha || !item.atua) return;
    const sourceValue = target === 'atua' ? item.transcunha[field] : item.atua[field];
    const originalTargetValue = target === 'atua' ? item.atua[field] : item.transcunha[field];
    const sourceLabel = target === 'atua' ? 'Replicado do Transcunha → Atua' : 'Replicado do Atua → Transcunha';

    const existing = manualOverrides[item.id];
    const nextOverride: ReconciliationManualOverride = {
      itemId: item.id,
      cteNumber: item.cteNumber,
      plate: item.plate,
      date: item.date,
      clientName: item.clientName,
      driverName: item.driverName,
      fields: {
        ...(existing?.fields || {}),
        [field]: {
          target,
          value: sourceValue,
          originalValue: existing?.fields?.[field]?.originalValue ?? originalTargetValue,
          sourceLabel,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.name || 'Operador'
        }
      }
    };

    persistManualOverrides({
      ...manualOverrides,
      [item.id]: nextOverride
    });
  };

  const handleResetOverrideField = (itemId: string, field: ReconciliationOverrideField) => {
    const existing = manualOverrides[itemId];
    if (!existing) return;
    const nextFields = { ...existing.fields };
    delete nextFields[field];
    const next = { ...manualOverrides };
    if (Object.keys(nextFields).length === 0) {
      delete next[itemId];
    } else {
      next[itemId] = { ...existing, fields: nextFields };
    }
    persistManualOverrides(next);
  };

  // Move frete motorista para o campo independente "Valor Pago por Fora (Fora do Atua)"
  const handleMoveToOffSystemPayment = async (item: ReconciliationItem) => {
    if (!item.shipment || !item.transcunha) return;
    const amount = Number(item.transcunha.driverFreight || 0);
    if (amount <= 0) return;

    setIsSavingOffSystem(true);
    try {
      const s = item.shipment;
      const existingOffSystem = Number(s.offSystemDriverPayment ?? (s.documents as any)?.off_system_driver_payment ?? 0) || 0;
      const nextOffSystem = Number((existingOffSystem + amount).toFixed(2));
      const nextNote = s.offSystemDriverPaymentNote || `Pagamento ao motorista por fora do Atua (CT-e ${item.cteNumberAtua || item.cteNumber})`;
      const nextRealProfit = {
        ...(s.realProfitData || {}),
        companyFreight: item.atua?.companyFreight ?? s.realProfitData?.companyFreight ?? item.transcunha.companyFreight,
        driverFreight: 0,
        offSystemDriverPayment: nextOffSystem,
      };
      const nextDocs = {
        ...(s.documents || {}),
        is_complementar: true,
        off_system_driver_payment: nextOffSystem,
        off_system_driver_payment_note: nextNote,
        real_profit_data: nextRealProfit,
      };

      if (onUpdateShipmentData) {
        await onUpdateShipmentData(
          s.id,
          {
            driverFreightValue: 0,
            driverFreightRateSnapshot: 0,
            isComplementar: true,
            offSystemDriverPayment: nextOffSystem,
            offSystemDriverPaymentNote: nextNote,
            realProfitData: nextRealProfit as any,
            documents: nextDocs,
          },
          { silent: true }
        );
      } else {
        await supabase
          .from('shipments')
          .update({
            driver_freight_value: 0,
            driver_freight_rate_snapshot: 0,
            documents: nextDocs,
          })
          .eq('id', s.id);
      }

      setSyncFeedback({
        type: 'success',
        message: `CT-e ${item.cteNumberAtua || item.cteNumber} (${s.id}): R$ ${amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} movido para "Valor Pago por Fora" e conciliado com o Atua (R$ 0,00).`,
      });
      await onRefreshData?.(true);
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erro ao mover para Pago por Fora: ${err?.message || 'falha inesperada'}` });
    } finally {
      setIsSavingOffSystem(false);
    }
  };

  const handleSaveOffSystemEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offSystemEditItem?.shipment) return;
    const parsedVal = Math.max(0, Number(String(offSystemInputVal || '0').replace(/\./g, '').replace(',', '.')) || 0);
    const s = offSystemEditItem.shipment;
    setIsSavingOffSystem(true);
    try {
      const nextRealProfit = {
        ...(s.realProfitData || {}),
        offSystemDriverPayment: parsedVal,
      };
      const nextDocs = {
        ...(s.documents || {}),
        off_system_driver_payment: parsedVal,
        off_system_driver_payment_note: offSystemInputNote.trim() || null,
        real_profit_data: nextRealProfit,
      };
      if (onUpdateShipmentData) {
        await onUpdateShipmentData(
          s.id,
          {
            offSystemDriverPayment: parsedVal,
            offSystemDriverPaymentNote: offSystemInputNote.trim() || undefined,
            realProfitData: nextRealProfit as any,
            documents: nextDocs,
          },
          { silent: true }
        );
      } else {
        await supabase.from('shipments').update({ documents: nextDocs }).eq('id', s.id);
      }
      setSyncFeedback({
        type: 'success',
        message: `Valor Pago por Fora atualizado para R$ ${parsedVal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} no embarque ${s.id}.`,
      });
      setOffSystemEditItem(null);
      await onRefreshData?.(true);
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erro ao salvar Valor Pago por Fora: ${err?.message || 'falha'}` });
    } finally {
      setIsSavingOffSystem(false);
    }
  };

  // Sincronização em lote dos itens DIVERGENTES (Atua → Transcunha) preservando pagamentos por fora
  const handleSyncDivergentsToSupabase = async () => {
    const divergentItems = reconciliationItems.filter(
      it => it.status === 'DIVERGENT' && !it.isInformedDisagreement && it.shipment && it.atua && it.transcunha
    );
    if (divergentItems.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Nenhum embarque divergente encontrado para sincronizar.' });
      return;
    }

    const paidOutsideCount = divergentItems.filter(
      it => (it.atua?.driverFreight || 0) === 0 && (it.transcunha?.driverFreight || 0) > 0
    ).length;

    const confirmed = window.confirm(
      `Confirmar sincronização de ${divergentItems.length} embarque(s) divergente(s) com o Atua TMS?\n\n` +
      `• ${paidOutsideCount} complementar(es) com Frete Mot. = R$ 0,00 no Atua terão o valor preservado em "Valor Pago por Fora" (sem alterar Pago/A Pagar).\n` +
      `• Os demais terão Frete Motorista / Empresa / ICMS / CT-e alinhados ao Atua.\n` +
      `• Nenhuma duplicidade será criada em Contas a Receber ou a Pagar.`
    );
    if (!confirmed) return;

    setIsSyncingDivergents(true);
    setSyncFeedback(null);
    let updatedCount = 0;
    let movedOffSystemCount = 0;
    const errors: string[] = [];

    try {
      for (const item of divergentItems) {
        const s = item.shipment!;
        const at = item.atua!;
        const tr = item.transcunha!;

        const isMultiCte = (item.allCteNumbers && item.allCteNumbers.length > 1) && item.cteNumberAtua;
        const nextDocs: any = { ...(s.documents || {}) };
        const nextRealProfit: any = { ...(s.realProfitData || nextDocs.real_profit_data || {}) };
        const patch: Record<string, any> = {};

        if (isMultiCte) {
          // Atualiza sub_ctes específico sem alterar o total do embarque pai
          const prevSubs = Array.isArray(s.subCtes) ? [...s.subCtes] : (Array.isArray(nextDocs.sub_ctes) ? [...nextDocs.sub_ctes] : []);
          const cleanAtCte = String(item.cteNumberAtua).replace(/^0+/, '');
          const idx = prevSubs.findIndex((sc: any) => String(sc?.cteNumber || '').replace(/^0+/, '') === cleanAtCte);
          const subPayload = {
            cteNumber: cleanAtCte,
            weight: at.weight,
            companyFreight: at.companyFreight,
            driverFreight: at.driverFreight,
            toll: at.toll,
            icms: at.icms,
          };
          if (idx >= 0) prevSubs[idx] = { ...prevSubs[idx], ...subPayload };
          else prevSubs.push(subPayload);
          nextDocs.sub_ctes = prevSubs;
          patch.documents = nextDocs;
        } else {
          if (item.isCteDivergent && item.cteNumberAtua) {
            nextDocs.cte_number = item.cteNumberAtua;
          }

          if (item.isCompanyFreightDivergent || item.isCompanyRateDivergent) {
            nextRealProfit.companyFreight = at.companyFreight;
            if (at.weight > 0) {
              patch.company_freight_rate_snapshot = Number((at.companyFreight / at.weight).toFixed(4));
            }
          }

          if (item.isDriverFreightDivergent || item.isDriverRateDivergent) {
            if (at.driverFreight === 0 && tr.driverFreight > 0) {
              const prevOff = Number(s.offSystemDriverPayment ?? nextDocs.off_system_driver_payment ?? 0) || 0;
              const nextOff = Number((prevOff + tr.driverFreight).toFixed(2));
              nextDocs.off_system_driver_payment = nextOff;
              nextDocs.off_system_driver_payment_note = nextDocs.off_system_driver_payment_note || `Pago por fora do Atua (CT-e ${item.cteNumberAtua || item.cteNumber})`;
              nextDocs.is_complementar = true;
              nextRealProfit.driverFreight = 0;
              nextRealProfit.offSystemDriverPayment = nextOff;
              patch.driver_freight_value = 0;
              patch.driver_freight_rate_snapshot = 0;
              movedOffSystemCount++;
            } else {
              patch.driver_freight_value = at.driverFreight;
              patch.driver_freight_rate_snapshot = at.weight > 0 ? Number((at.driverFreight / at.weight).toFixed(4)) : 0;
              nextRealProfit.driverFreight = at.driverFreight;
            }
          }

          if (item.isIcmsDivergent) {
            nextDocs.icms_value = at.icms;
            nextDocs.is_icms_exempt = at.icms <= 0;
            nextRealProfit.icmsDifference = at.icms;
            nextRealProfit.isIcmsExempt = at.icms <= 0;
          }

          nextDocs.real_profit_data = nextRealProfit;
          patch.documents = nextDocs;
        }

        const { error } = await supabase.from('shipments').update(patch).eq('id', s.id);
        if (error) {
          errors.push(`${s.id}: ${error.message}`);
        } else {
          updatedCount++;
        }
      }

      setSyncFeedback({
        type: errors.length > 0 ? 'error' : 'success',
        message: `Sincronização concluída: ${updatedCount} embarque(s) atualizado(s) (${movedOffSystemCount} preservado(s) em "Pago por Fora")${errors.length > 0 ? ` • ${errors.length} erro(s)` : ''}.`,
      });
      await onRefreshData?.(true);
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Falha na sincronização: ${err?.message || 'erro desconhecido'}` });
    } finally {
      setIsSyncingDivergents(false);
    }
  };

  // Importação segura e idempotente de Órfãos do Atua (exclui Desacordos Comerciais e evita duplicidade)
  const handleImportOrphansToSupabase = async () => {
    const importableOrphans = reconciliationItems.filter(
      it => it.status === 'ORPHAN_ATUA' && !it.isInformedDisagreement && it.atua
    );
    if (importableOrphans.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Nenhum CT-e órfão elegível para importação (desacordos comerciais são ignorados).' });
      return;
    }

    const confirmed = window.confirm(
      `Importar ${importableOrphans.length} CT-e(s) Órfão(s) do Atua TMS para o Transcunha?\n\n` +
      `• Cada CT-e será criado como embarque "Finalizado" com ID idempotente (sem duplicidade).\n` +
      `• Desacordos Comerciais formalizados são preservados e NÃO importados.\n` +
      `• Contas a Receber não será duplicado.`
    );
    if (!confirmed) return;

    setIsImportingOrphans(true);
    setSyncFeedback(null);
    let importedCount = 0;
    const errors: string[] = [];

    try {
      const defaultCargo = cargos[0];
      const defaultBranchId = branches[0]?.id || null;

      for (const item of importableOrphans) {
        const at = item.atua!;
        const cleanCte = String(item.cteNumberAtua || item.cteNumber || '').replace(/[^0-9]/g, '');
        const cleanPlate = normalizePlate(item.plate || '');
        const dateYmd = item.date || new Date().toISOString().split('T')[0];
        const shipId = `ATUA-CTRC-IMP-${cleanCte}-${cleanPlate || 'SPL'}-${dateYmd.replace(/-/g, '')}`;

        // Checa idempotência por ID e por CT-e + Placa + Data
        const alreadyExists = shipments.some(s =>
          s.id === shipId ||
          (normalizePlate(s.horsePlate) === cleanPlate &&
            String(s.cteNumber || (s.documents as any)?.cte_number || '').replace(/[^0-9]/g, '') === cleanCte &&
            (!s.scheduledDate || Math.abs(new Date(s.scheduledDate).getTime() - new Date(dateYmd).getTime()) <= 15 * 86400000))
        );
        if (alreadyExists) continue;

        const isComp = Boolean(item.isComplementary || (at.weight === 0 && at.companyFreight > 0));
        const matchedClient = clients.find(c => {
          const payerUpper = (at.payer || item.clientName || '').toUpperCase();
          if (!payerUpper) return false;
          const razao = (c.razaoSocial || '').toUpperCase();
          const fant = (c.nomeFantasia || '').toUpperCase();
          return (fant && payerUpper.includes(fant.slice(0, 8))) || (razao && payerUpper.includes(razao.slice(0, 8)));
        });

        const matchedCargo =
          cargos.find(c => matchedClient && c.clientId === matchedClient.id && c.origin && item.origin && c.origin.toUpperCase().includes(item.origin.split('/')[0].trim().toUpperCase().slice(0, 6))) ||
          cargos.find(c => matchedClient && c.clientId === matchedClient.id) ||
          defaultCargo;

        const payload = {
          id: shipId,
          order_id: `ATUA-${cleanCte}`,
          cargo_id: matchedCargo?.id || null,
          driver_name: 'MOTORISTA ATUA TMS',
          driver_contact: '',
          driver_cpf: '',
          embarcador_id: currentUser?.id || 'USR-101',
          horse_plate: cleanPlate || 'SEMPLAC',
          shipment_tonnage: at.weight,
          driver_freight_value: at.driverFreight,
          status: 'Finalizado',
          scheduled_date: dateYmd,
          created_at: `${dateYmd}T12:00:00.000Z`,
          created_by_id: currentUser?.id || 'USR-101',
          company_freight_rate_snapshot: at.weight > 0 ? Number((at.companyFreight / at.weight).toFixed(4)) : 0,
          driver_freight_rate_snapshot: at.weight > 0 && at.driverFreight > 0 ? Number((at.driverFreight / at.weight).toFixed(4)) : 0,
          toll_value: at.toll || 0,
          branch_id: defaultBranchId,
          route: `${item.origin || ''} -> ${item.destination || ''}`,
          documents: {
            cte_number: cleanCte,
            cte_emission_date: dateYmd,
            cte_tomador: at.payer || item.clientName || undefined,
            is_complementar: isComp,
            is_icms_exempt: at.icms <= 0,
            icms_value: at.icms,
            atua_orphan_import: true,
            atua_imported_at: new Date().toISOString(),
            real_profit_data: {
              companyFreight: at.companyFreight,
              driverFreight: at.driverFreight,
              icmsDifference: at.icms,
              isIcmsExempt: at.icms <= 0,
              toll: at.toll || 0,
              federalTax: at.federalTax || 0,
            },
          },
          history: [
            {
              id: `log_atua_imp_${Date.now()}_${cleanCte}`,
              userId: currentUser?.id || 'system',
              timestamp: new Date().toISOString(),
              description: `Importado automaticamente da Conciliação Atua TMS (CT-e ${cleanCte}, ${isComp ? 'Complementar' : `${at.weight} t`}).`,
            },
          ],
          status_history: [
            { status: 'Finalizado', timestamp: `${dateYmd}T12:00:00.000Z`, userId: currentUser?.id || 'system' },
          ],
        };

        const { error } = await supabase.from('shipments').upsert(payload, { onConflict: 'id' });
        if (error) {
          errors.push(`CT-e ${cleanCte}: ${error.message}`);
        } else {
          importedCount++;
        }
      }

      setSyncFeedback({
        type: errors.length > 0 ? 'error' : 'success',
        message: `Importação concluída: ${importedCount} CT-e(s) órfão(s) sincronizado(s) com o Transcunha${errors.length > 0 ? ` • ${errors.length} erro(s)` : ''}.`,
      });
      await onRefreshData?.(true);
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Falha ao importar órfãos: ${err?.message || 'erro desconhecido'}` });
    } finally {
      setIsImportingOrphans(false);
    }
  };

  const handleConfirmClosure = async () => {
    if (reconciliationItems.length === 0 || isSavingClosure) return;
    setIsSavingClosure(true);
    try {
      const fieldLabels: Record<ReconciliationOverrideField, string> = {
        companyFreight: 'Frete Empresa',
        driverFreight: 'Frete Motorista',
        icms: 'ICMS',
        weight: 'Peso (t)'
      };

      const manualAdjustments: ReconciliationClosureRecord['manualAdjustments'] = [];
      reconciliationItems.forEach(item => {
        const ov = item.manualOverride;
        if (!ov || !ov.fields) return;
        (Object.keys(ov.fields) as ReconciliationOverrideField[]).forEach(field => {
          const f = ov.fields[field];
          if (!f) return;
          manualAdjustments.push({
            cteNumber: item.cteNumber,
            plate: item.plate,
            clientName: item.clientName,
            field,
            fieldLabel: fieldLabels[field],
            target: f.target,
            originalValue: f.originalValue,
            appliedValue: f.value,
            sourceLabel: f.sourceLabel,
            updatedBy: f.updatedBy,
            updatedAt: f.updatedAt
          });
        });
      });

      const newRecord: ReconciliationClosureRecord = {
        id: `closure_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        closedAt: new Date().toISOString(),
        closedByUserId: currentUser?.id || 'unknown',
        closedByUserName: currentUser?.name || 'Operador',
        closedByProfile: String(currentUser?.profile || 'Operador'),
        periodStart: activeStartDate || '',
        periodEnd: activeEndDate || '',
        atuaFileName: uploadedFileName || 'Relatório Atua TMS',
        totalItems: kpis.total,
        conciliatedCount: kpis.conciliated,
        divergentCount: kpis.divergent,
        orphanAtuaCount: kpis.orphanAtua,
        pendingAtuaCount: kpis.pendingAtua,
        disagreementCount: kpis.disagreementCount,
        manualAdjustmentsCount: manualAdjustments.length,
        totalCompanyFreightTrans: kpis.totalCompanyFreightTrans,
        totalCompanyFreightAtua: kpis.totalCompanyFreightAtua,
        totalDriverFreightTrans: kpis.totalDriverFreightTrans,
        totalDriverFreightAtua: kpis.totalDriverFreightAtua,
        notes: closureNotes.trim(),
        manualAdjustments
      };

      const nextHistory = [newRecord, ...closureHistory];
      setClosureHistory(nextHistory);
      try {
        localStorage.setItem('atua_reconciliation_closures_v1', JSON.stringify(nextHistory));
      } catch (err) {
        console.warn('Erro ao salvar fechamento no localStorage:', err);
      }

      const { error } = await supabase
        .from('profile_permissions')
        .upsert({
          id: SUPABASE_ATUA_CLOSURES_ID,
          permissions: {
            closureHistory: nextHistory,
            updatedAt: new Date().toISOString(),
            updatedBy: currentUser?.name || 'Operador'
          }
        });

      if (error) {
        console.warn('Erro ao persistir fechamento no Supabase (mantido localmente):', error);
      }

      setClosureNotes('');
      setIsClosureModalOpen(false);
      setExpandedClosureId(newRecord.id);
      setIsHistoryModalOpen(true);
    } finally {
      setIsSavingClosure(false);
    }
  };

  const handleSaveDisagreement = (data: InformedDisagreement) => {
    const normCte = String(data.cteNumber || '').trim().replace(/^0+/, '');
    if (!normCte) return;

    const key = normCte;
    const updated = {
      ...informedDisagreements,
      [key]: {
        ...data,
        cteNumber: normCte,
        informedAt: data.informedAt || new Date().toISOString(),
        informedBy: currentUser?.name || currentUser?.email || 'Usuário'
      }
    };

    setInformedDisagreements(updated);
    try {
      localStorage.setItem('atua_reconciliation_disagreements', JSON.stringify(updated));
    } catch (err) {
      console.warn('Erro ao salvar desacordo no localStorage:', err);
    }
    setSelectedDisagreementItem(null);
  };

  const handleRemoveDisagreement = (cteNumber: string) => {
    const normCte = String(cteNumber || '').trim().replace(/^0+/, '');
    const updated = { ...informedDisagreements };
    delete updated[normCte];

    Object.keys(updated).forEach(k => {
      if (k === normCte || k.startsWith(`${normCte}_`)) {
        delete updated[k];
      }
    });

    setInformedDisagreements(updated);
    try {
      localStorage.setItem('atua_reconciliation_disagreements', JSON.stringify(updated));
    } catch (err) {
      console.warn('Erro ao remover desacordo do localStorage:', err);
    }
    setSelectedDisagreementItem(null);
  };

  // Modal de colar texto
  const [isPasteModalOpen, setIsPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcunhaFileInputRef = useRef<HTMLInputElement>(null);

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const clientMap = useMemo(() => new Map(clients.map(c => [c.id, c.nomeFantasia || c.razaoSocial || ''])), [clients]);
  const branchMap = useMemo(() => new Map(branches.map(b => [b.id, b])), [branches]);

  // Handler de upload do arquivo Atua TMS (com detecção inteligente caso o usuário envie o arquivo Transcunha)
  const handleFileUpload = async (file: File) => {
    setIsParsing(true);
    setParseError(null);

    try {
      let result: AtuaReportParseResult;
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) {
        result = await parseAtuaPdfFile(file);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        result = await parseAtuaExcelFile(file);
      } else {
        throw new Error('Formato não suportado. Por favor, envie um arquivo PDF, Excel (.xlsx, .xls) ou CSV.');
      }

      // Se o usuário acidentalmente enviou o relatório de Lucro Real da Transcunha no slot do Atua
      if (result.detectedFileType === 'TRANSCUNHA_PROFIT') {
        const tRecords = result.transcunhaRecords || [];
        setUploadedTranscunhaRecords(tRecords);
        setTranscunhaFileName(file.name);
        setUploadedFileName('');
        if (result.startDate) setStartDate(result.startDate);
        if (result.endDate) setEndDate(result.endDate);

        setParseError(
          `Arquivo identificado: "Relatório: Lucro Real da Operação de Embarque" da Transcunha (${tRecords.length} embarques importados com sucesso). Para realizar o confronto, selecione agora o "Relatório Detalhado do CTRC" gerado no Atua TMS.`
        );
        return;
      }

      if (result.records.length === 0) {
        throw new Error('Nenhum registro de CT-e pôde ser extraído deste arquivo. Verifique se o relatório é o "Relatório Detalhado do CTRC" do Atua TMS.');
      }

      setAtuaResult(result);
      setUploadedFileName(file.name);

      // Auto-preenche o período detectado no arquivo
      if (result.startDate) {
        setStartDate(result.startDate);
      }
      if (result.endDate) {
        setEndDate(result.endDate);
      }
    } catch (err: any) {
      setParseError(err?.message || 'Falha ao processar arquivo.');
      setAtuaResult(null);
    } finally {
      setIsParsing(false);
    }
  };

  // Handler de upload opcional do arquivo de Lucro Real da Transcunha
  const handleTranscunhaFileUpload = async (file: File) => {
    setIsParsing(true);
    setParseError(null);
    setTranscunhaFileName(file.name);

    try {
      let result: AtuaReportParseResult;
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) {
        result = await parseAtuaPdfFile(file);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        result = await parseAtuaExcelFile(file);
      } else {
        throw new Error('Formato não suportado. Por favor, envie um arquivo PDF, Excel (.xlsx, .xls) ou CSV.');
      }

      if (result.transcunhaRecords && result.transcunhaRecords.length > 0) {
        setUploadedTranscunhaRecords(result.transcunhaRecords);
      } else if (result.records.length > 0) {
        const converted: TranscunhaReportRecord[] = result.records.map(r => ({
          shipmentId: r.cteNumber,
          cteNumber: r.cteNumber,
          date: r.emissionDate,
          clientName: r.payer || r.recipient || '---',
          plate: r.plate,
          weight: r.weight,
          companyFreight: r.companyFreight,
          driverFreight: r.driverFreight,
          toll: r.toll,
          icms: r.icmsIssqn,
          federalTax: r.federalTax,
          netProfit: r.result,
          rawLine: r.rawLine
        }));
        setUploadedTranscunhaRecords(converted);
      } else {
        throw new Error('Nenhum registro de embarque identificado neste arquivo.');
      }

      if (result.startDate) setStartDate(result.startDate);
      if (result.endDate) setEndDate(result.endDate);
    } catch (err: any) {
      setParseError(err?.message || 'Falha ao processar arquivo da Transcunha.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleProcessPaste = () => {
    if (!pasteText.trim()) return;
    setIsParsing(true);
    setParseError(null);
    try {
      const result = parseAtuaTextReport(pasteText);
      if (result.detectedFileType === 'TRANSCUNHA_PROFIT') {
        const tRecords = result.transcunhaRecords || [];
        setUploadedTranscunhaRecords(tRecords);
        setTranscunhaFileName('Texto Lucro Real');
        setIsPasteModalOpen(false);
        setPasteText('');
        if (result.startDate) setStartDate(result.startDate);
        if (result.endDate) setEndDate(result.endDate);
        setParseError(`Identificado como Relatório de Lucro Real Transcunha (${tRecords.length} embarques). Agora envie o CTRC do Atua TMS.`);
        return;
      }

      if (result.records.length === 0) {
        throw new Error('Nenhum CT-e encontrado no texto colado.');
      }
      setAtuaResult(result);
      setUploadedFileName('Texto Colado Manualmente');
      setIsPasteModalOpen(false);
      setPasteText('');

      if (result.startDate) setStartDate(result.startDate);
      if (result.endDate) setEndDate(result.endDate);
    } catch (err: any) {
      setParseError(err?.message || 'Falha ao processar texto.');
    } finally {
      setIsParsing(false);
    }
  };

  // Função auxiliar para extração estrita de todos os números de CT-e do embarque
  // NOTA CRÍTICA: Suporta múltiplos CT-es (ex: "2112/2111", bi-trem/múltiplas NFs)
  // e trata com precisão substituições de cancelamento (ex: 36 cancelado substituído pelo ativo 40).
  const extractShipmentCteNumbers = (s: Shipment): { raw: string; list: string[]; activeList: string[]; cancelledList: string[] } => {
    if (!s) return { raw: '', list: [], activeList: [], cancelledList: [] };
    const numbersFound = new Set<string>();
    const cancelledList: string[] = [];

    // Extrai lista de CT-es cancelados e substitutos, se houver
    if (Array.isArray(s.documents?.cancelled_ctes)) {
      for (const c of s.documents.cancelled_ctes) {
        const cNum = String(c?.cteNumber || '').trim().replace(/[^0-9]/g, '');
        if (cNum && !cancelledList.includes(cNum)) {
          cancelledList.push(cNum);
        }
        const subNum = String(c?.substituteCteNumber || '').trim().replace(/[^0-9]/g, '');
        if (subNum) {
          numbersFound.add(subNum);
        }
      }
    }

    const addCandidatesFromText = (txt: string) => {
      if (!txt) return;
      const parts = String(txt).split(/[/,;|\s\n\r-]+/);
      for (const p of parts) {
        const clean = p.replace(/[^0-9]/g, '');
        // Timestamps Unix em ms têm 13 dígitos (clean.length >= 10); CT-es reais têm até 9 dígitos (incluindo 1780..1799!)
        if (clean && clean !== '0' && clean.length < 10) {
          numbersFound.add(clean);
        }
      }
    };

    // 1. Número explícito ativo de CT-e (caso de reemissão fiscal após cancelamento)
    const activeDirect = s.documents?.active_cte_number || (s as any)?.activeCteNumber;
    if (activeDirect && String(activeDirect).trim() !== '' && String(activeDirect).trim() !== '-') {
      addCandidatesFromText(activeDirect);
    }

    // 2. Número explícito de CT-e cadastrado no embarque
    const direct = s.cteNumber || s.documents?.cte_number || s.documents?.cteNumber;
    let rawStr = '';
    if (direct !== undefined && direct !== null) {
      const trimmed = String(direct).trim();
      if (trimmed !== '' && trimmed !== '-' && trimmed !== '0') {
        rawStr = trimmed;
        addCandidatesFromText(trimmed);
      }
    }

    // 3. Extração via função oficial getShipmentCte (com tratamento de anexos)
    const helperVal = getShipmentCte(s);
    if (helperVal && helperVal !== '-' && helperVal !== '0') {
      if (!rawStr) rawStr = helperVal.trim();
      addCandidatesFromText(helperVal);
    }

    // 4. Extração de nomes de arquivos anexos
    const cteDocs = s.documents?.['CT-e'] || s.documents?.['CT-E'] || s.documents?.['cte'] || s.documents?.['Cte'] || s.documents?.['DACTE'];
    if (Array.isArray(cteDocs)) {
      for (const item of cteDocs) {
        if (typeof item === 'string') {
          const cleanItem = item.replace(/CT[-_]?e_\d{10,14}_/i, '').replace(/DACTE_\d{10,14}_/i, '');
          const match = cleanItem.match(/DACTE_(\d{1,8})/i) || 
                        cleanItem.match(/(?:^|_)CTE_(\d{1,8})/i) || 
                        cleanItem.match(/_(\d{1,8})\.(?:pdf|xml)/i);
          if (match && match[1]) {
            addCandidatesFromText(match[1]);
          }
        }
      }
    } else if (typeof cteDocs === 'string' && cteDocs.trim() !== '') {
      const cleanItem = cteDocs.replace(/CT[-_]?e_\d{10,14}_/i, '').replace(/DACTE_\d{10,14}_/i, '');
      const match = cleanItem.match(/DACTE_(\d{1,8})/i) || 
                    cleanItem.match(/(?:^|_)CTE_(\d{1,8})/i) || 
                    cleanItem.match(/_(\d{1,8})\.(?:pdf|xml)/i);
      if (match && match[1]) {
        addCandidatesFromText(match[1]);
      }
    }

    // Preserva tanto números ativos quanto históricos/cancelados em 'list' para busca e conciliação perfeita
    cancelledList.forEach(c => numbersFound.add(c));

    const allCandidates = Array.from(numbersFound);
    const preferredActive = allCandidates.filter(n => !cancelledList.includes(n));
    if (!rawStr) {
      rawStr = preferredActive.length > 0 ? preferredActive.join('/') : allCandidates.join('/');
    }

    return {
      raw: rawStr,
      list: allCandidates,
      activeList: preferredActive.length > 0 ? preferredActive : allCandidates,
      cancelledList
    };
  };

  const extractShipmentCteClean = (s: Shipment): string => {
    return extractShipmentCteNumbers(s).raw;
  };

  const getShipmentCteEmissionDate = (s: Shipment): string => {
    return String(
      s.cteEmissionDate ||
      (s as any)?.cte_emission_date ||
      s.documents?.cteEmissionDate ||
      s.documents?.cte_emission_date ||
      s.documents?.emissionDate ||
      getUtilsCteEmissionDate(s) ||
      ''
    );
  };

  // Período ativo da auditoria: prioriza filtro selecionado pelo usuário na tela, ou período detectado do Atua TMS
  const activeStartDate = startDate || atuaResult?.startDate || '';
  const activeEndDate = endDate || atuaResult?.endDate || '';

  // 1. Enriquecimento dos Embarques do Transcunha no Período Selecionado
  const enrichedTranscunhaData = useMemo(() => {
    if (!atuaResult && !uploadedTranscunhaRecords) return [];

    // Conjunto de CT-es presentes no relatório Atua carregado
    const atuaCteSet = new Set(
      (atuaResult?.records || []).map(r => r.cteNumber.replace(/[^0-9]/g, '')).filter(Boolean)
    );

    // Filtra estritamente embarques EFETIVADOS COM CT-E e que respeitam o período selecionado
    const validShipments = shipments.filter(s => {
      // 1. Ignora embarques cancelados
      if (s.status === 'Cancelado' || (s as any)?.isCancelled || (s as any)?.is_cancelled) return false;

      // 2. REGRA MANDATÓRIA: Deve ser embarque efetivado COM CT-E emitido
      const cteInfo = extractShipmentCteNumbers(s);
      if (cteInfo.list.length === 0) return false;

      const plate = normalizePlate(s.horsePlate || (s as any)?.horse_plate);
      if (!plate) return false;

      // 3. REGRA REFINADA DE PERÍODO: O embarque deve estar dentro do intervalo determinado
      // Prioridade mandatória de confrontamento fiscal:
      // a) Se houver cruzamento direto com CT-e emitido no relatório Atua dentro do período, inclui
      // b) Se o CT-e possui data de emissão explícita (cteEmissionDateStr), ela é a data fiscal mandatória e deve estar no período
      // c) Se não houver data de emissão de CT-e preenchida, utiliza a data contábil/efetiva ou agendamento
      const effectiveDate = getShipmentEffectiveDate(s);
      const dateStr = normalizeDate(effectiveDate || s.scheduledDate || (s as any)?.scheduled_date || '');
      const cteEmissionDateStr = normalizeDate(getShipmentCteEmissionDate(s) || '');

      if (!activeStartDate && !activeEndDate) return true;

      const isDateIn = (d: string) => {
        const norm = normalizeDate(d);
        if (!norm) return false;
        if (activeStartDate && norm < activeStartDate) return false;
        if (activeEndDate && norm > activeEndDate) return false;
        return true;
      };

      // Se o relatório do Atua contiver este CT-e e placa emitido dentro do período selecionado
      const hasAtuaInPeriod = (atuaResult?.records || []).some(r => {
        const atuaCte = r.cteNumber.replace(/[^0-9]/g, '');
        return arePlatesMatching(r.plate, plate) && cteInfo.list.includes(atuaCte) && isDateIn(r.emissionDate || '');
      });
      if (hasAtuaInPeriod) return true;

      // Se o CT-e possui data de emissão explícita no Transcunha, ela é a referência fiscal definitiva
      if (cteEmissionDateStr) {
        return isDateIn(cteEmissionDateStr);
      }

      // Caso não tenha data de emissão de CT-e preenchida, utiliza a data efetiva / agendamento
      return isDateIn(dateStr);
    });

    const items: Array<{
      key: string;
      cteNumber: string;
      displayCte?: string;
      allCteNumbers?: string[];
      shipment: Shipment;
      cargo?: Cargo;
      isComplementary: boolean;
      weight: number;
      companyFreight: number;
      companyRatePerTon: number;
      driverFreight: number;
      driverRatePerTon: number;
      offSystemDriverPayment: number;
      offSystemDriverPaymentNote?: string;
      toll: number;
      freightDifference: number;
      icms: number;
      federalTax: number;
      totalExpenses: number;
      netProfit: number;
      plate: string;
      date: string;
      clientName: string;
      origin: string;
      destination: string;
      driverName: string;
      branchUf: string;
      branchName: string;
    }> = [];

    validShipments.forEach(s => {
      const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
      const clientName = (cargo?.clientId ? clientMap.get(cargo.clientId) : '') || '---';
      const cteInfo = extractShipmentCteNumbers(s);
      const cte = cteInfo.raw;
      const calculatedExpenses = calculateShipmentExpenses(s, cargo, DEFAULT_EXPENSES_CONFIG, stays);
      const toll = (s.tollValue !== undefined && s.tollValue !== null) ? Number(s.tollValue) || 0 : (s.realProfitData?.toll || 0);

      // Identificação da UF e Filial de Faturamento do Embarque
      const { uf: branchUf, branchName } = detectShipmentUf(s, cargo, branchMap);

      // Estadias vinculadas
      const shipmentStays = stays.filter(stay => isStayForShipment(stay, s));
      const demurrageRevenue = shipmentStays.reduce((sum, stay) => sum + (stay.approvedValue || 0), 0);
      const demurrageDriverPaid = shipmentStays.reduce((sum, stay) => sum + (stay.driverPaidValue || 0), 0);
      const demurrageProfit = demurrageRevenue - demurrageDriverPaid;
      const hasComplement = Boolean((demurrageRevenue > 0 || demurrageDriverPaid > 0) || shipmentStays.length > 0);

      // Valores base do Frete Original + Pagamento Por Fora do Atua (campo independente)
      const offSystemDriverPayment = Number(
        s.offSystemDriverPayment ??
        (s.documents as any)?.off_system_driver_payment ??
        s.realProfitData?.offSystemDriverPayment ??
        0
      ) || 0;
      const offSystemDriverPaymentNote =
        s.offSystemDriverPaymentNote ||
        (s.documents as any)?.off_system_driver_payment_note ||
        undefined;

      const baseCompanyFreight = (s.realProfitData?.companyFreight !== undefined && s.realProfitData?.companyFreight !== null && Number(s.realProfitData.companyFreight) > 0)
        ? Number(s.realProfitData.companyFreight)
        : calculatedExpenses.companyFreight;
      const isZeroAtuaDriver = Boolean(
        s.driverFreightValue === 0 &&
        (Boolean(s.isComplementar || (s.documents as any)?.is_complementar) || offSystemDriverPayment > 0 || s.driverFreightRateSnapshot === 0 || s.realProfitData?.driverFreight === 0)
      );
      const baseDriverFreight = isZeroAtuaDriver
        ? 0
        : ((s.realProfitData?.driverFreight !== undefined && s.realProfitData?.driverFreight !== null)
            ? Number(s.realProfitData.driverFreight)
            : calculatedExpenses.driverFreight);
      const baseFreightDifference = baseCompanyFreight - baseDriverFreight;
      const baseNetProfit = Number(calculatedExpenses.netProfit.toFixed(2));

      const icms = (() => {
        const hasExplicitPositiveIcms = Boolean(
          (s as any)?.isIcmsExempt === false ||
          (s.documents as any)?.is_icms_exempt === false ||
          s.realProfitData?.isIcmsExempt === false
        ) && (
          Number(s.realProfitData?.icmsDifference || 0) > 0 ||
          Number((s.documents as any)?.icms_value || 0) > 0 ||
          Number(s.icmsValue || 0) > 0
        );
        if (hasExplicitPositiveIcms) {
          return Number((Number(s.realProfitData?.icmsDifference || (s.documents as any)?.icms_value || s.icmsValue || 0)).toFixed(2));
        }
        const isCargoWithoutIcms = Boolean(
          cargo &&
          !cargo.hasIcms &&
          !(cargo.icmsPercentage && Number(cargo.icmsPercentage) > 0) &&
          !(cargo.freightLegs && cargo.freightLegs[0]?.hasIcms === true) &&
          !(cargo.freightLegs && Number(cargo.freightLegs[0]?.icmsPercentage) > 0) &&
          !(s as any)?.hasIcms
        );
        if (
          isCargoWithoutIcms ||
          (s as any)?.isIcmsExempt ||
          (s.documents as any)?.is_icms_exempt ||
          s.realProfitData?.isIcmsExempt ||
          s.icmsValue === 0 ||
          (s.documents as any)?.icms_value === 0
        ) {
          return 0;
        }
        return Number((calculatedExpenses.icms || (s.documents as any)?.icms_value || s.icmsValue || s.realProfitData?.icmsDifference || 0).toFixed(2));
      })();

      const federalTax = (s.realProfitData?.federalTax !== undefined && s.realProfitData.federalTax !== null)
        ? Number(s.realProfitData.federalTax)
        : Number(calculatedExpenses.impostoFederal || 0);

      // Peso de referência da emissão do CT-e (Coluna Peso Carregado):
      // No confronto fiscal do CT-e com o Atua TMS, o CT-e é emitido com o Peso Carregado (shipmentTonnage).
      // IMPORTANTE: Nunca herdar cargo.totalVolume (volume total da carga) quando o embarque tiver peso 0 (CT-e complementar)!
      const isExplicitComp = Boolean(
        s.isComplementar ||
        (s as any)?.is_complementar ||
        (s.documents as any)?.is_complementar ||
        (s.documents as any)?.isComplementar ||
        (s as any)?.complementarOriginType ||
        (s as any)?.complementar_origin_type ||
        (s as any)?.id?.endsWith('-COMP')
      );
      const rawShipTon =
        s.shipmentTonnage !== undefined && s.shipmentTonnage !== null
          ? Number(s.shipmentTonnage)
          : ((s as any).loadedTonnage !== undefined && (s as any).loadedTonnage !== null
              ? Number((s as any).loadedTonnage)
              : ((s as any).shipment_tonnage !== undefined && (s as any).shipment_tonnage !== null
                  ? Number((s as any).shipment_tonnage)
                  : null));
      const baseLoadedWeight = isExplicitComp
        ? 0
        : normalizeWeightTonnage(rawShipTon !== null ? rawShipTon : (cargo?.totalVolume || 0));
      const rawUnloadedWeight = isExplicitComp ? 0 : normalizeWeightTonnage(s.unloadedTonnage || (s as any).unloaded_tonnage || 0);
      const weight = baseLoadedWeight > 0 ? baseLoadedWeight : rawUnloadedWeight;

      // Tarifa por tonelada no Transcunha
      let companyRatePerTon = 0;
      if (s.companyFreightRateSnapshot && s.companyFreightRateSnapshot > 0) {
        companyRatePerTon = Number(s.companyFreightRateSnapshot);
      } else if (cargo?.companyFreightValuePerTon && cargo.companyFreightValuePerTon > 0) {
        companyRatePerTon = Number(cargo.companyFreightValuePerTon);
      } else if (weight > 0 && baseCompanyFreight > 0) {
        companyRatePerTon = Number((baseCompanyFreight / weight).toFixed(2));
      }

      let driverRatePerTon = 0;
      if (baseDriverFreight <= 0) {
        driverRatePerTon = 0;
      } else if (weight > 0) {
        driverRatePerTon = Number((baseDriverFreight / weight).toFixed(2));
      } else if (s.driverFreightRateSnapshot && s.driverFreightRateSnapshot > 0) {
        driverRatePerTon = Number(s.driverFreightRateSnapshot);
      } else if (cargo?.driverFreightValuePerTon && cargo.driverFreightValuePerTon > 0) {
        driverRatePerTon = Number(cargo.driverFreightValuePerTon);
      }

      const cteEmissionDateStr = normalizeDate(getShipmentCteEmissionDate(s) || '');
      const shipmentEffectiveDate = normalizeDate(cteEmissionDateStr || getShipmentEffectiveDate(s) || s.scheduledDate || '');

      const isShipmentComp = Boolean(
        isExplicitComp ||
        (weight === 0 && baseCompanyFreight > 0)
      );

      // Linha Principal do Embarque (suporta múltiplos CT-es como 2112/2111)
      if (cteInfo.list.length <= 1) {
        const singleCte = cteInfo.list[0] || (cte ? cte.replace(/[^0-9]/g, '') : '');
        items.push({
          key: `${s.id}-base`,
          cteNumber: singleCte,
          displayCte: cteInfo.raw || singleCte,
          allCteNumbers: cteInfo.list.length > 0 ? cteInfo.list : (singleCte ? [singleCte] : []),
          shipment: s,
          cargo,
          isComplementary: isShipmentComp,
          weight,
          companyFreight: baseCompanyFreight,
          companyRatePerTon,
          driverFreight: baseDriverFreight,
          driverRatePerTon,
          offSystemDriverPayment,
          offSystemDriverPaymentNote,
          toll,
          freightDifference: baseFreightDifference,
          icms,
          federalTax,
          totalExpenses: calculatedExpenses.totalExpenses,
          netProfit: baseNetProfit,
          plate: normalizePlate(s.horsePlate || (s as any)?.horse_plate),
          date: shipmentEffectiveDate,
          clientName,
          origin: cargo?.origin || '',
          destination: cargo?.destination || '',
          driverName: s.driverName || '---',
          branchUf: branchUf || '',
          branchName: branchName || ''
        });
      } else {
        // Embarque com múltiplos CT-es (ex: 2112/2111 - carreta/bi-trem/múltiplas NFs)
        // Inteligência: verifica no Atua quais CT-es realmente pertencem a este caminhão (placa).
        // Se apenas 1 CT-e da lista pertencer a este caminhão no Atua (ex: 40 para BWY6A52, onde 36 pertencia a outro caminhão),
        // NÃO desmembra a carga nem gera órfão fantasma!
        const matchingCtesInAtua = atuaResult?.records
          ? cteInfo.list.filter(cteNum => 
              atuaResult.records.some(r => 
                r.cteNumber.replace(/[^0-9]/g, '') === cteNum && 
                arePlatesMatching(r.plate, s.horsePlate || (s as any)?.horse_plate)
              )
            )
          : [];

        const hasExplicitSubCtes = Array.isArray(s.subCtes) && s.subCtes.length > 1;
        const isCancelledReissue = cteInfo.cancelledList.length > 0;

        if (isCancelledReissue || (!hasExplicitSubCtes && matchingCtesInAtua.length <= 1)) {
          const singleCte = matchingCtesInAtua[0] || (cteInfo.activeList && cteInfo.activeList[0]) || cteInfo.list[0];
          items.push({
            key: `${s.id}-base-${singleCte}`,
            cteNumber: singleCte,
            displayCte: cteInfo.raw || singleCte,
            allCteNumbers: cteInfo.list.length > 0 ? cteInfo.list : [singleCte],
            shipment: s,
            cargo,
            isComplementary: isShipmentComp,
            weight,
            companyFreight: baseCompanyFreight,
            companyRatePerTon,
            driverFreight: baseDriverFreight,
            driverRatePerTon,
            toll,
            freightDifference: baseFreightDifference,
            icms,
            federalTax,
            totalExpenses: calculatedExpenses.totalExpenses,
            netProfit: baseNetProfit,
            plate: normalizePlate(s.horsePlate || (s as any)?.horse_plate),
            date: shipmentEffectiveDate,
            clientName,
            origin: cargo?.origin || '',
            destination: cargo?.destination || '',
            driverName: s.driverName || '---',
            branchUf: branchUf || '',
            branchName: branchName || ''
          });
        } else {
          // Bipartição real (ex: FEL-818 com 2111 e 2112 para BAX6I08, FEL-810 com 2114 e 2115 para CUD3583)
          const subCtesList = Array.isArray(s.subCtes)
            ? s.subCtes
            : (Array.isArray((s.documents as any)?.sub_ctes) ? (s.documents as any).sub_ctes : []);

          cteInfo.list.forEach((cteNum, idx) => {
            const explicitSub = subCtesList.find((sc: any) =>
              String(sc?.cteNumber || '').replace(/[^0-9]/g, '').replace(/^0+/, '') === String(cteNum).replace(/^0+/, '')
            );
            const atuaRecForCte = (atuaResult?.records || []).find(r => 
              r.cteNumber.replace(/[^0-9]/g, '') === cteNum &&
              arePlatesMatching(r.plate, s.horsePlate || (s as any)?.horse_plate)
            ) || (atuaResult?.records || []).find(r => r.cteNumber.replace(/[^0-9]/g, '') === cteNum);
          
            let cteWeight = 0;
            if (explicitSub && explicitSub.weight !== undefined && explicitSub.weight !== null) {
              cteWeight = Number(explicitSub.weight) || 0;
            } else if (atuaRecForCte && atuaRecForCte.weight > 0) {
              cteWeight = atuaRecForCte.weight;
            } else if (weight > 0) {
              cteWeight = Number((weight / cteInfo.list.length).toFixed(3));
            }

            let cteCompanyFreight = 0;
            if (explicitSub && explicitSub.companyFreight !== undefined && explicitSub.companyFreight !== null) {
              cteCompanyFreight = Number(explicitSub.companyFreight) || 0;
            } else if (companyRatePerTon > 0 && cteWeight > 0) {
              cteCompanyFreight = Number((cteWeight * companyRatePerTon).toFixed(2));
            } else if (weight > 0 && cteWeight > 0) {
              cteCompanyFreight = Number((baseCompanyFreight * (cteWeight / weight)).toFixed(2));
            } else {
              cteCompanyFreight = Number((baseCompanyFreight / cteInfo.list.length).toFixed(2));
            }

            let cteDriverFreight = 0;
            if (explicitSub && explicitSub.driverFreight !== undefined && explicitSub.driverFreight !== null) {
              cteDriverFreight = Number(explicitSub.driverFreight) || 0;
            } else if (driverRatePerTon > 0 && cteWeight > 0) {
              cteDriverFreight = Number((cteWeight * driverRatePerTon).toFixed(2));
            } else if (weight > 0 && cteWeight > 0) {
              cteDriverFreight = Number((baseDriverFreight * (cteWeight / weight)).toFixed(2));
            } else {
              cteDriverFreight = Number((baseDriverFreight / cteInfo.list.length).toFixed(2));
            }

            const cteToll = (explicitSub && explicitSub.toll !== undefined && explicitSub.toll !== null)
              ? Number(explicitSub.toll) || 0
              : ((weight > 0 && cteWeight > 0)
                  ? Number((toll * (cteWeight / weight)).toFixed(2))
                  : Number((toll / cteInfo.list.length).toFixed(2)));

            const cteIcms = (explicitSub && explicitSub.icms !== undefined && explicitSub.icms !== null)
              ? Number(explicitSub.icms) || 0
              : ((weight > 0 && cteWeight > 0)
                  ? Number((icms * (cteWeight / weight)).toFixed(2))
                  : Number((icms / cteInfo.list.length).toFixed(2)));

            const cteFederalTax = (weight > 0 && cteWeight > 0)
              ? Number((federalTax * (cteWeight / weight)).toFixed(2))
              : Number((federalTax / cteInfo.list.length).toFixed(2));

            const cteDriverRate = cteDriverFreight > 0 && cteWeight > 0 ? Number((cteDriverFreight / cteWeight).toFixed(2)) : 0;
            const cteCompanyRate = cteCompanyFreight > 0 && cteWeight > 0 ? Number((cteCompanyFreight / cteWeight).toFixed(2)) : companyRatePerTon;
            const cteFreightDifference = cteCompanyFreight - cteDriverFreight;
            const cteNetProfit = cteFreightDifference - cteToll - cteIcms - cteFederalTax;

            items.push({
              key: `${s.id}-cte-${cteNum}-${idx}`,
              cteNumber: cteNum,
              displayCte: cteInfo.raw,
              allCteNumbers: cteInfo.list,
              shipment: s,
              cargo,
              isComplementary: isShipmentComp,
              weight: cteWeight,
              companyFreight: cteCompanyFreight,
              companyRatePerTon: cteCompanyRate,
              driverFreight: cteDriverFreight,
              driverRatePerTon: cteDriverRate,
              offSystemDriverPayment: idx === 0 ? offSystemDriverPayment : 0,
              offSystemDriverPaymentNote: idx === 0 ? offSystemDriverPaymentNote : undefined,
              toll: cteToll,
              freightDifference: cteFreightDifference,
              icms: cteIcms,
              federalTax: cteFederalTax,
              totalExpenses: Number((calculatedExpenses.totalExpenses / cteInfo.list.length).toFixed(2)),
              netProfit: cteNetProfit,
              plate: normalizePlate(s.horsePlate || (s as any)?.horse_plate),
              date: shipmentEffectiveDate,
              clientName,
              origin: cargo?.origin || '',
              destination: cargo?.destination || '',
              driverName: s.driverName || '---',
              branchUf: branchUf || '',
              branchName: branchName || ''
            });
          });
        }
      }

      // Sub-linha de CT-e Complementar de Estadia (apenas se possuir CT-e complementar emitido e ainda não existir como embarque próprio)
      if (hasComplement) {
        shipmentStays.forEach((stay, idx) => {
          const rawCompCte = stay.cteNumber || extractCteNumberFromStay(stay) || '';
          const compCte = rawCompCte.replace(/[^0-9]/g, '').replace(/^0+/, '');
          if (!compCte) return; // Só inclui se possuir CT-e complementar emitido

          // Evita duplicidade quando o CT-e complementar já existe como embarque próprio no Transcunha
          // (incluindo o próprio embarque `s` quando a estadia sem shipment_id casa pela placa com o próprio CT-e complementar, ex: CT-e 2105)
          const alreadyExistsAsShipment = validShipments.some(vs => {
            const vsCtes = extractShipmentCteNumbers(vs).list.map(c => c.replace(/^0+/, ''));
            return vsCtes.includes(compCte);
          });
          if (alreadyExistsAsShipment) return;

          const stayRev = stay.approvedValue || 0;
          const stayDriver = stay.driverPaidValue || 0;
          const stayDiff = stayRev - stayDriver;

          items.push({
            key: `${s.id}-comp-${idx}`,
            cteNumber: compCte,
            shipment: s,
            cargo,
            isComplementary: true,
            weight: 0,
            companyFreight: stayRev,
            companyRatePerTon: 0,
            driverFreight: stayDriver,
            driverRatePerTon: 0,
            offSystemDriverPayment: 0,
            toll: 0,
            freightDifference: stayDiff,
            icms: 0,
            federalTax: 0,
            totalExpenses: 0,
            netProfit: stayDiff,
            plate: normalizePlate(s.horsePlate || (s as any)?.horse_plate),
            date: shipmentEffectiveDate,
            clientName,
            origin: cargo?.origin || '',
            destination: cargo?.destination || '',
            driverName: s.driverName || '---',
            branchUf: branchUf || '',
            branchName: branchName || ''
          });
        });
      }
    });

    // Mescla embarques do relatório Lucro Real em arquivo (se fornecido - apenas efetivados com CT-e)
    if (uploadedTranscunhaRecords && uploadedTranscunhaRecords.length > 0) {
      uploadedTranscunhaRecords.forEach((tr, idx) => {
        const rawCte = tr.cteNumber || '';
        const cteParts = String(rawCte).split(/[/,;|\s\n\r-]+/).map(p => p.replace(/[^0-9]/g, '')).filter(p => p && p !== '0' && p.length < 10);
        const cteClean = cteParts[0] || (rawCte ? rawCte.replace(/[^0-9]/g, '') : '');
        if (!cteClean && cteParts.length === 0) return; // Ignora registros sem CT-e emitido

        const plateNorm = normalizePlate(tr.plate);
        const dateNorm = normalizeDate(tr.date);

        // Aplica rigorosamente o filtro de período nas linhas do arquivo
        if (activeStartDate && dateNorm && dateNorm < activeStartDate) return;
        if (activeEndDate && dateNorm && dateNorm > activeEndDate) return;

        // Se já está nos itens pelo banco de dados (mesma placa e data), não duplica
        const exists = items.some(it => it.plate === plateNorm && it.date === dateNorm);
        if (!exists) {
          const fakeShipment: Shipment = {
            id: tr.shipmentId || `transcunha-file-${idx}`,
            horsePlate: tr.plate,
            scheduledDate: tr.date,
            client: tr.clientName,
            status: 'concluded'
          } as any;

          const w = tr.weight || 0;
          const compRate = w > 0 ? Number((tr.companyFreight / w).toFixed(2)) : 0;
          const drivRate = w > 0 ? Number((tr.driverFreight / w).toFixed(2)) : 0;

          items.push({
            key: `trans-file-${tr.shipmentId || cteClean || plateNorm}-${idx}`,
            cteNumber: cteClean,
            displayCte: rawCte || cteClean,
            allCteNumbers: cteParts.length > 0 ? cteParts : [cteClean],
            shipment: fakeShipment,
            cargo: undefined,
            isComplementary: (tr.weight === 0 && tr.companyFreight > 0),
            weight: tr.weight,
            companyFreight: tr.companyFreight,
            companyRatePerTon: compRate,
            driverFreight: tr.driverFreight,
            driverRatePerTon: drivRate,
            offSystemDriverPayment: 0,
            toll: tr.toll,
            freightDifference: tr.companyFreight - tr.driverFreight,
            icms: tr.icms,
            federalTax: tr.federalTax,
            totalExpenses: 0,
            netProfit: tr.netProfit,
            plate: plateNorm,
            date: dateNorm,
            clientName: tr.clientName,
            origin: '',
            destination: '',
            driverName: '---',
            branchUf: '',
            branchName: ''
          });
        }
      });
    }

    return items;
  }, [shipments, cargos, cargoMap, clientMap, branchMap, stays, activeStartDate, activeEndDate, uploadedTranscunhaRecords, atuaResult]);

  // 2. Motor de Reconciliação / Auditoria Cruzada baseado em CT-E e PLACA + DATA DO EMBARQUE
  const reconciliationItems: ReconciliationItem[] = useMemo(() => {
    // Apenas executa a auditoria e gera linhas após o relatório do Atua ser importado
    if (!atuaResult || atuaResult.records.length === 0) return [];

    // Filtra registros do Atua pelo período selecionado caso informado
    const atuaRecords = (atuaResult?.records || []).filter(r => {
      const atuaDateClean = normalizeDate(r.emissionDate || '');
      if (!activeStartDate && !activeEndDate) return true;

      const isDateIn = (d: string) => {
        const norm = normalizeDate(d);
        if (!norm) return false;
        if (activeStartDate && norm < activeStartDate) return false;
        if (activeEndDate && norm > activeEndDate) return false;
        return true;
      };
      if (isDateIn(atuaDateClean)) return true;

      // Tolerância de fronteira: se a emissão do Atua corresponder a um embarque que está no confronto no período
      const atuaCteClean = r.cteNumber.replace(/[^0-9]/g, '');
      const matchingShipmentInPeriod = enrichedTranscunhaData.some(t => {
        const cteMatches = (t.cteNumber && (t.cteNumber === atuaCteClean || parseInt(t.cteNumber, 10) === parseInt(atuaCteClean, 10))) ||
                           (t.allCteNumbers && t.allCteNumbers.some(c => c === atuaCteClean || parseInt(c, 10) === parseInt(atuaCteClean, 10)));
        if (!cteMatches) return false;
        return arePlatesMatching(t.plate, r.plate);
      });

      return matchingShipmentInPeriod;
    });

    const matchedTranscunhaKeys = new Set<string>();
    const matchedAtuaIndexes = new Set<number>();
    const results: ReconciliationItem[] = [];

    // Passo 1: Para cada linha do Atua, buscar o embarque correspondente
    atuaRecords.forEach((atuaRec, atuaIdx) => {
      const atuaCteClean = atuaRec.cteNumber.replace(/[^0-9]/g, '');
      const atuaPlateClean = normalizePlate(atuaRec.plate);
      const atuaDateClean = normalizeDate(atuaRec.emissionDate || '');

      // Detecção da UF e Filial do registro do Atua
      const atuaUfInfo = detectAtuaRecordUf(atuaRec);
      const atuaUf = atuaUfInfo.uf;

      // Taxas por tonelada no Atua
      const atuaWeight = atuaRec.weight || 0;
      const atuaCompanyRate = (atuaRec.companyTariff && atuaRec.companyTariff > 0)
        ? atuaRec.companyTariff
        : (atuaWeight > 0 ? Number((atuaRec.companyFreight / atuaWeight).toFixed(2)) : 0);

      const atuaDriverRate = atuaRec.driverFreight === 0
        ? 0
        : ((atuaRec.driverTariff && atuaRec.driverTariff > 0)
            ? atuaRec.driverTariff
            : (atuaWeight > 0 ? Number((atuaRec.driverFreight / atuaWeight).toFixed(2)) : 0));

      let match: typeof enrichedTranscunhaData[0] | undefined;

      // Fase 1: Pareamento por Número do CT-e
      // NOTA CRÍTICA: Cada estado/filial pode ter sua própria sequência numérica de CT-e.
      // Se houver mais de um CT-e com mesmo número (homônimos de estados distintos),
      // desempatamos obrigatoriamente por Mesma Placa e Mesma UF.
      // Suporta correspondência individual e múltipla (ex: 2112 vs 2112/2111).
      if (atuaCteClean) {
        const cteCandidates = enrichedTranscunhaData.filter(t => 
          !matchedTranscunhaKeys.has(t.key) && 
          (
            (t.cteNumber && (t.cteNumber === atuaCteClean || parseInt(t.cteNumber, 10) === parseInt(atuaCteClean, 10))) ||
            (t.allCteNumbers && t.allCteNumbers.some(c => c === atuaCteClean || parseInt(c, 10) === parseInt(atuaCteClean, 10)))
          )
        );

        if (cteCandidates.length > 0) {
          // 1. Prioridade máxima: Mesma Placa E Mesma UF
          const exactMatches = cteCandidates.filter(t => 
            arePlatesMatching(t.plate, atuaPlateClean) && 
            atuaUf && t.branchUf && atuaUf === t.branchUf
          );

          if (exactMatches.length === 1) {
            match = exactMatches[0];
          } else if (exactMatches.length > 1) {
            match = exactMatches.reduce((best, cur) => {
              const diffBest = Math.abs(best.weight - atuaWeight) + Math.abs(best.companyFreight - atuaRec.companyFreight) / 1000;
              const diffCur = Math.abs(cur.weight - atuaWeight) + Math.abs(cur.companyFreight - atuaRec.companyFreight) / 1000;
              return diffCur < diffBest ? cur : best;
            });
          } else {
            // 2. Mesma Placa (veículo confere com o CT-e com suporte a Mercosul/OCR)
            const samePlateCandidates = cteCandidates.filter(t => 
              arePlatesMatching(t.plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer1Plate || (t.shipment as any)?.trailer1_plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer2Plate || (t.shipment as any)?.trailer2_plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer3Plate || (t.shipment as any)?.trailer3_plate, atuaPlateClean)
            );

            if (samePlateCandidates.length === 1) {
              match = samePlateCandidates[0];
            } else if (samePlateCandidates.length > 1) {
              match = samePlateCandidates.reduce((best, cur) => {
                const diffBest = Math.abs(best.weight - atuaWeight) + Math.abs(best.companyFreight - atuaRec.companyFreight) / 1000;
                const diffCur = Math.abs(cur.weight - atuaWeight) + Math.abs(cur.companyFreight - atuaRec.companyFreight) / 1000;
                return diffCur < diffBest ? cur : best;
              });
            } else if (cteCandidates.length === 1) {
              // Proteção contra CT-es homônimos de séries/filiais distintas (ex: CT-e 3 de Julho vs CT-e 3 de Outubro):
              // Sem placa compatível, só aceita pareamento direto se a diferença de data for <= 15 dias.
              const cand = cteCandidates[0];
              const diffDays = (cand.date && atuaDateClean)
                ? Math.abs((new Date(cand.date).getTime() - new Date(atuaDateClean).getTime()) / (1000 * 60 * 60 * 24))
                : 999;
              if (!atuaPlateClean || diffDays <= 15) {
                match = cand;
              }
            } else {
              // Múltiplos candidatos sem placa igual: só aceita candidatos dentro de 15 dias para evitar roubo entre filiais
              const nearCands = cteCandidates.filter(t => {
                if (!t.date || !atuaDateClean) return false;
                return Math.abs((new Date(t.date).getTime() - new Date(atuaDateClean).getTime()) / (1000 * 60 * 60 * 24)) <= 15;
              });
              if (nearCands.length > 0) {
                const sameUfCandidates = atuaUf ? nearCands.filter(t => t.branchUf === atuaUf) : [];
                const sameOriginCandidates = atuaUfInfo.originUf ? nearCands.filter(t => t.branchUf === atuaUfInfo.originUf) : [];
                const pool = sameUfCandidates.length > 0
                  ? sameUfCandidates
                  : (sameOriginCandidates.length > 0 ? sameOriginCandidates : nearCands);

                match = pool.reduce((best, cur) => {
                  const diffBest = Math.abs(best.weight - atuaWeight) + Math.abs(best.companyFreight - atuaRec.companyFreight) / 1000;
                  const diffCur = Math.abs(cur.weight - atuaWeight) + Math.abs(cur.companyFreight - atuaRec.companyFreight) / 1000;
                  return diffCur < diffBest ? cur : best;
                });
              }
            }
          }
        }
      }

      // Fase 2: Pareamento por Placa Normalizada + Data de Emissão/Embarque (para auditar numeração de CT-e ou ausência de CT-e)
      if (!match && atuaPlateClean) {
        // Busca exata por placa e data (com suporte a placa Mercosul)
        // NOTA DE PROTEÇÃO: Se o CT-e deste embarque no Transcunha existe no relatório do Atua,
        // ele NÃO pode ser roubado na Fase 2 por outro CT-e!
        const exactMatches = enrichedTranscunhaData.filter(t => {
          if (matchedTranscunhaKeys.has(t.key)) return false;
          const cteClean = t.cteNumber ? t.cteNumber.replace(/[^0-9]/g, '') : '';
          if (cteClean && atuaCteClean && cteClean !== atuaCteClean && atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === cteClean)) {
            return false;
          }
          if (t.allCteNumbers && atuaCteClean && !t.allCteNumbers.includes(atuaCteClean) && t.allCteNumbers.some(c => atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === c))) {
            return false;
          }
          const samePlate = arePlatesMatching(t.plate, atuaPlateClean) ||
            arePlatesMatching(t.shipment?.trailer1Plate || (t.shipment as any)?.trailer1_plate, atuaPlateClean) ||
            arePlatesMatching(t.shipment?.trailer2Plate || (t.shipment as any)?.trailer2_plate, atuaPlateClean) ||
            arePlatesMatching(t.shipment?.trailer3Plate || (t.shipment as any)?.trailer3_plate, atuaPlateClean);
          return samePlate && t.date === atuaDateClean;
        });

        if (exactMatches.length === 1) {
          match = exactMatches[0];
        } else if (exactMatches.length > 1) {
          const cteMatch = exactMatches.find(t => 
            (t.cteNumber && (t.cteNumber === atuaCteClean || parseInt(t.cteNumber, 10) === parseInt(atuaCteClean, 10))) ||
            (t.allCteNumbers && t.allCteNumbers.some(c => c === atuaCteClean || parseInt(c, 10) === parseInt(atuaCteClean, 10)))
          );
          if (cteMatch) {
            match = cteMatch;
          } else {
            const sameUfMatches = atuaUf ? exactMatches.filter(t => t.branchUf === atuaUf) : exactMatches;
            const pool = sameUfMatches.length > 0 ? sameUfMatches : exactMatches;
            match = pool.reduce((best, cur) => {
              const diffBest = Math.abs(best.weight - atuaWeight) + Math.abs(best.companyFreight - atuaRec.companyFreight) / 1000;
              const diffCur = Math.abs(cur.weight - atuaWeight) + Math.abs(cur.companyFreight - atuaRec.companyFreight) / 1000;
              return diffCur < diffBest ? cur : best;
            });
          }
        } else {
          // Tolerância de data (até 3 dias de diferença entre data do agendamento/embarque e emissão do CT-e)
          const nearDateMatches = enrichedTranscunhaData.filter(t => {
            if (matchedTranscunhaKeys.has(t.key)) return false;
            const cteClean = t.cteNumber ? t.cteNumber.replace(/[^0-9]/g, '') : '';
            if (cteClean && atuaCteClean && cteClean !== atuaCteClean && atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === cteClean)) {
              return false;
            }
            if (t.allCteNumbers && atuaCteClean && !t.allCteNumbers.includes(atuaCteClean) && t.allCteNumbers.some(c => atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === c))) {
              return false;
            }
            const samePlate = arePlatesMatching(t.plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer1Plate || (t.shipment as any)?.trailer1_plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer2Plate || (t.shipment as any)?.trailer2_plate, atuaPlateClean) ||
              arePlatesMatching(t.shipment?.trailer3Plate || (t.shipment as any)?.trailer3_plate, atuaPlateClean);
            if (!samePlate) return false;
            if (!t.date || !atuaDateClean) return false;
            const diffDays = Math.abs((new Date(t.date).getTime() - new Date(atuaDateClean).getTime()) / (1000 * 60 * 60 * 24));
            return diffDays <= 3;
          });

          if (nearDateMatches.length === 1) {
            match = nearDateMatches[0];
          } else if (nearDateMatches.length > 1) {
            const cteMatch = nearDateMatches.find(t => 
              (t.cteNumber && (t.cteNumber === atuaCteClean || parseInt(t.cteNumber, 10) === parseInt(atuaCteClean, 10))) ||
              (t.allCteNumbers && t.allCteNumbers.some(c => c === atuaCteClean || parseInt(c, 10) === parseInt(atuaCteClean, 10)))
            );
            if (cteMatch) {
              match = cteMatch;
            } else {
              const sameUfMatches = atuaUf ? nearDateMatches.filter(t => t.branchUf === atuaUf) : nearDateMatches;
              const pool = sameUfMatches.length > 0 ? sameUfMatches : nearDateMatches;
              match = pool.reduce((best, cur) => {
                const diffBest = Math.abs(best.weight - atuaWeight) + Math.abs(best.companyFreight - atuaRec.companyFreight) / 1000;
                const diffCur = Math.abs(cur.weight - atuaWeight) + Math.abs(cur.companyFreight - atuaRec.companyFreight) / 1000;
                return diffCur < diffBest ? cur : best;
              });
            }
          }
        }
      }

      // Fase 2.5: Pareamento Heurístico Resiliente para Frotas Gêmeas e Reemissões Fiscais (ex: TCI2C17 vs TCI2C30 com CT-e 2090 vs 2091)
      if (!match) {
        const potentialTwinMatches = enrichedTranscunhaData.filter(t => {
          if (matchedTranscunhaKeys.has(t.key)) return false;
          if (!t.date || !atuaDateClean) return false;

          // Se o CT-e deste embarque no Transcunha já existe no relatório do Atua, ele não deve ser consumido prematuramente na Fase 2.5 por outro CT-e!
          const cteClean = t.cteNumber ? t.cteNumber.replace(/[^0-9]/g, '') : '';
          if (cteClean && atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === cteClean)) {
            return false;
          }
          if (t.allCteNumbers && t.allCteNumbers.some(c => atuaRecords.some(r => r.cteNumber.replace(/[^0-9]/g, '') === c))) {
            return false;
          }

          const diffDays = Math.abs((new Date(t.date).getTime() - new Date(atuaDateClean).getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > 2) return false;

          const sameCompRate = t.companyRatePerTon > 0 && atuaCompanyRate > 0 && Math.abs(t.companyRatePerTon - atuaCompanyRate) <= 0.50;
          const sameDrivRate = t.driverRatePerTon > 0 && atuaDriverRate > 0 && Math.abs(t.driverRatePerTon - atuaDriverRate) <= 0.50;
          if (!sameCompRate && !sameDrivRate) return false;

          const sameToll = (t.toll > 0 && atuaRec.toll > 0 && Math.abs(t.toll - atuaRec.toll) <= 2.0);
          const sameWeight = (t.weight > 0 && atuaWeight > 0 && Math.abs(t.weight - atuaWeight) <= 1.0);
          
          const platePrefix1 = (t.plate || '').slice(0, 4);
          const platePrefix2 = (atuaPlateClean || '').slice(0, 4);
          const samePlatePrefix = platePrefix1.length >= 3 && platePrefix1 === platePrefix2;

          return (sameCompRate && sameDrivRate && (sameToll || sameWeight || samePlatePrefix));
        });

        if (potentialTwinMatches.length === 1) {
          match = potentialTwinMatches[0];
        } else if (potentialTwinMatches.length > 1) {
          // Desempate por proximidade de peso
          match = potentialTwinMatches.reduce((best, cur) => {
            const diffBest = Math.abs(best.weight - atuaWeight);
            const diffCur = Math.abs(cur.weight - atuaWeight);
            return diffCur < diffBest ? cur : best;
          });
        }
      }

      if (match) {
        matchedTranscunhaKeys.add(match.key);
        matchedAtuaIndexes.add(atuaIdx);

        // Identificação refinada de CT-e ou Embarque Complementar
        const isComplementary = Boolean(
          match.isComplementary || 
          atuaRec.isComplementary || 
          (match.shipment as any)?.isComplementar || 
          (match.shipment as any)?.is_complementar ||
          (match.weight === 0 && match.companyFreight > 0) ||
          (atuaRec.weight === 0 && atuaRec.companyFreight > 0) ||
          (atuaRec.docType && String(atuaRec.docType).toUpperCase().includes('COMP')) ||
          (atuaRec.rawLine && (atuaRec.rawLine.toLowerCase().includes('complement') || atuaRec.rawLine.toLowerCase().includes('estadia') || atuaRec.rawLine.toLowerCase().includes('diária')))
        );

        // 1. Auditoria do CT-e
        const transCte = match.displayCte || match.cteNumber;
        const isCteMatch = Boolean(
          (match.cteNumber && (match.cteNumber === atuaCteClean || parseInt(match.cteNumber, 10) === parseInt(atuaCteClean, 10))) ||
          (match.allCteNumbers && match.allCteNumbers.some(c => c === atuaCteClean || parseInt(c, 10) === parseInt(atuaCteClean, 10)))
        );
        const isCteDivergent = !isCteMatch;

        // Pedágio de referência da operação para conferência cruzada
        const effectiveToll = (match.toll > 0 ? match.toll : atuaRec.toll) || 0;
        const tollPerTon = match.weight > 0 ? (effectiveToll / match.weight) : (atuaWeight > 0 ? (effectiveToll / atuaWeight) : 0);

        // 2. Auditoria do Frete Empresa
        const rawDeltaCompanyFreight = Number((match.companyFreight - atuaRec.companyFreight).toFixed(2));
        const directDiffCompany = Math.abs(rawDeltaCompanyFreight);
        const diffCompanyMinusToll = Math.abs((match.companyFreight - effectiveToll) - atuaRec.companyFreight);
        const diffCompanyPlusToll = Math.abs((match.companyFreight + effectiveToll) - atuaRec.companyFreight);
        const isCompanyFreightReconciledByToll = effectiveToll > 0 && (
          diffCompanyMinusToll <= tolerance || diffCompanyPlusToll <= tolerance
        );
        const isCompanyFreightDivergent = directDiffCompany > tolerance && !isCompanyFreightReconciledByToll;
        const deltaCompanyFreight = isCompanyFreightReconciledByToll ? 0 : rawDeltaCompanyFreight;

        // REGRA DE EMBARQUE COMPLEMENTAR: Em complementares, compara APENAS o frete total, NÃO o R$/ton
        // Além disso, se o Frete Total Empresa e o Peso já batem dentro da tolerância, uma diferença apenas de tarifa impressa (ex: carga bipartida) não é divergência real
        const isCompanyTotalExact = !isCompanyFreightDivergent && Math.abs(match.weight - atuaRec.weight) <= weightTolerance;
        const rawDeltaCompanyRate = Number((match.companyRatePerTon - atuaCompanyRate).toFixed(2));
        const directDiffCompanyRate = Math.abs(rawDeltaCompanyRate);
        const diffCompanyRateWithToll = Math.abs(directDiffCompanyRate - tollPerTon);
        const isCompanyRateReconciledByToll = isCompanyFreightReconciledByToll || (tollPerTon > 0 && diffCompanyRateWithToll <= rateTolerance);
        const isCompanyRateDivergent = !isComplementary && !isCompanyTotalExact && (directDiffCompanyRate > rateTolerance && !isCompanyRateReconciledByToll);
        const deltaCompanyRate = (isComplementary || isCompanyTotalExact || isCompanyRateReconciledByToll) ? 0 : rawDeltaCompanyRate;

        // 3. Auditoria do Frete Motorista (com conciliação inteligente de pedágio incluso vs destacado)
        const rawDeltaDriverFreight = Number((match.driverFreight - atuaRec.driverFreight).toFixed(2));
        const directDiffDriver = Math.abs(rawDeltaDriverFreight);
        const diffDriverMinusToll = Math.abs((match.driverFreight - effectiveToll) - atuaRec.driverFreight);
        const diffDriverPlusToll = Math.abs((match.driverFreight + effectiveToll) - atuaRec.driverFreight);
        const isDriverFreightReconciledByToll = effectiveToll > 0 && (
          diffDriverMinusToll <= tolerance || diffDriverPlusToll <= tolerance
        );
        const isDriverFreightDivergent = directDiffDriver > tolerance && !isDriverFreightReconciledByToll;
        const deltaDriverFreight = isDriverFreightReconciledByToll ? 0 : rawDeltaDriverFreight;

        // REGRA DE EMBARQUE COMPLEMENTAR E FRETE MOTORISTA ZERADO / TOTAL EXATO:
        // Quando o Total de Frete Motorista já está 100% conciliado com o Atua (ex: R$ 0,00 ou viagem bipartida com 2 CT-es onde o Atua concentra o frete em 1 CT-e),
        // não gera divergência artificial de tarifa/ton.
        const bothZeroDriver = match.driverFreight <= 0 && atuaRec.driverFreight <= 0;
        const isDriverTotalExact = !isDriverFreightDivergent && Math.abs(match.weight - atuaRec.weight) <= weightTolerance;
        const rawDeltaDriverRate = (bothZeroDriver || isDriverTotalExact) ? 0 : Number((match.driverRatePerTon - atuaDriverRate).toFixed(2));
        const directDiffDriverRate = Math.abs(rawDeltaDriverRate);
        const diffDriverRateWithToll = Math.abs(directDiffDriverRate - tollPerTon);
        const isDriverRateReconciledByToll = isDriverFreightReconciledByToll || (tollPerTon > 0 && diffDriverRateWithToll <= rateTolerance);
        const isDriverRateDivergent = !isComplementary && !bothZeroDriver && !isDriverTotalExact && (directDiffDriverRate > rateTolerance && !isDriverRateReconciledByToll);
        const deltaDriverRate = (isComplementary || bothZeroDriver || isDriverTotalExact || isDriverRateReconciledByToll) ? 0 : rawDeltaDriverRate;

        // 4. Auditoria do Peso Carregado
        // Em embarques complementares o peso fiscal é financeiro ou zero, portanto não gera divergência de peso
        const rawDeltaWeight = Number((match.weight - atuaRec.weight).toFixed(2));
        const isWeightDivergent = !isComplementary && (Math.abs(rawDeltaWeight) > weightTolerance);
        const deltaWeight = isComplementary ? 0 : rawDeltaWeight;

        // 5. Auditoria do Pedágio (Comparação desativada conforme regra operacional)
        const deltaToll = 0;
        const isTollDivergent = false;

        // 6. Auditoria do ICMS
        const deltaIcms = Number((match.icms - atuaRec.icmsIssqn).toFixed(2));
        const isIcmsDivergent = Math.abs(deltaIcms) > tolerance;

        // Outras grandezas
        const deltaFederalTax = Number((match.federalTax - atuaRec.federalTax).toFixed(2));
        const deltaNetProfit = Number((match.netProfit - atuaRec.result).toFixed(2));

        const reasons: string[] = [];

        if (isCteDivergent) {
          if (!transCte) {
            reasons.push(`CT-e não cadastrado no Transcunha (Atua: CT-e ${atuaCteClean || atuaRec.cteNumber})`);
          } else if (!atuaCteClean) {
            reasons.push(`CT-e ausente no Atua (Transcunha: CT-e ${transCte})`);
          } else {
            reasons.push(`Número de CT-e diverge: Atua ${atuaCteClean} vs Transcunha ${transCte}`);
          }
        }

        if (isCompanyFreightDivergent) {
          reasons.push(`Frete Empresa Total diverge em R$ ${Math.abs(rawDeltaCompanyFreight).toFixed(2)} (Trans: R$ ${match.companyFreight.toFixed(2)} vs Atua: R$ ${atuaRec.companyFreight.toFixed(2)})`);
        }
        if (isCompanyRateDivergent) {
          reasons.push(`Tarifa Empresa/ton diverge em R$ ${Math.abs(rawDeltaCompanyRate).toFixed(2)}/t (Trans: R$ ${match.companyRatePerTon.toFixed(2)} vs Atua: R$ ${atuaCompanyRate.toFixed(2)})`);
        }

        if (isDriverFreightDivergent) {
          reasons.push(`Frete Motorista Total diverge em R$ ${Math.abs(rawDeltaDriverFreight).toFixed(2)} (Trans: R$ ${match.driverFreight.toFixed(2)} vs Atua: R$ ${atuaRec.driverFreight.toFixed(2)})`);
        }
        if (isDriverRateDivergent) {
          reasons.push(`Tarifa Motorista/ton diverge em R$ ${Math.abs(rawDeltaDriverRate).toFixed(2)}/t (Trans: R$ ${match.driverRatePerTon.toFixed(2)} vs Atua: R$ ${atuaDriverRate.toFixed(2)})`);
        }

        if (isWeightDivergent) {
          reasons.push(`Peso carregado diverge em ${Math.abs(deltaWeight).toFixed(2)} t (Trans: ${match.weight.toFixed(2)} t vs Atua: ${atuaRec.weight.toFixed(2)} t)`);
        }

        if (isIcmsDivergent) {
          reasons.push(`ICMS diverge em R$ ${Math.abs(deltaIcms).toFixed(2)} (Trans: R$ ${match.icms.toFixed(2)} vs Atua: R$ ${atuaRec.icmsIssqn.toFixed(2)})`);
        }

        // Divergência baseada estritamente nos 6 pilares de auditoria solicitados:
        // CT-e, Frete Empresa (Total e Tarifa), Frete Motorista (Total e Tarifa), Peso (t), Pedágio e ICMS
        const isDivergent = reasons.length > 0;

        results.push({
          id: `match-${atuaRec.cteNumber}-${match.key}`,
          cteNumber: atuaRec.cteNumber || match.cteNumber,
          cteNumberTrans: transCte,
          cteNumberAtua: atuaCteClean,
          allCteNumbers: match.allCteNumbers || [match.cteNumber],
          isCteDivergent,
          shipmentId: match.shipment.id,
          shipment: match.shipment,
          cargo: match.cargo,
          isComplementary,
          plate: match.plate || atuaRec.plate,
          driverName: match.driverName,
          clientName: (match.clientName && match.clientName !== '---') ? match.clientName : (atuaRec.payer || atuaRec.shipper || '---'),
          date: atuaRec.emissionDate || match.date,
          origin: match.origin || atuaRec.originCity,
          destination: match.destination || atuaRec.destinationCity,
          status: isDivergent ? 'DIVERGENT' : 'CONCILIATED',
          divergenceReasons: reasons,

          isWeightDivergent,
          isCompanyFreightDivergent,
          isCompanyRateDivergent,
          isDriverFreightDivergent,
          isDriverRateDivergent,
          isTollDivergent,
          isIcmsDivergent,
          isDriverFreightReconciledByToll,
          isCompanyFreightReconciledByToll,

          transUf: match.branchUf || '',
          atuaUf: atuaUf || '',
          transBranch: match.branchName || '',
          atuaBranch: atuaUfInfo.branchName || '',

          transcunha: {
            weight: match.weight,
            companyFreight: match.companyFreight,
            companyRatePerTon: match.companyRatePerTon,
            driverFreight: match.driverFreight,
            driverRatePerTon: match.driverRatePerTon,
            offSystemDriverPayment: match.offSystemDriverPayment,
            offSystemDriverPaymentNote: match.offSystemDriverPaymentNote,
            toll: match.toll,
            freightDifference: match.freightDifference,
            icms: match.icms,
            federalTax: match.federalTax,
            totalExpenses: match.totalExpenses,
            netProfit: match.netProfit,
          },
          atua: {
            weight: atuaRec.weight,
            companyFreight: atuaRec.companyFreight,
            companyRatePerTon: atuaCompanyRate,
            driverFreight: atuaRec.driverFreight,
            driverRatePerTon: atuaDriverRate,
            toll: atuaRec.toll,
            freightDifference: atuaRec.companyFreight - atuaRec.driverFreight,
            icms: atuaRec.icmsIssqn,
            federalTax: atuaRec.federalTax,
            otherCosts: atuaRec.otherCosts,
            netProfit: atuaRec.result,
            isCanceled: atuaRec.isCanceled,
            payer: atuaRec.payer,
          },
          delta: {
            weight: deltaWeight,
            companyFreight: deltaCompanyFreight,
            companyRatePerTon: deltaCompanyRate,
            driverFreight: deltaDriverFreight,
            driverRatePerTon: deltaDriverRate,
            toll: deltaToll,
            icms: deltaIcms,
            federalTax: deltaFederalTax,
            netProfit: deltaNetProfit,
          }
        });
      } else {
        // Órfão no Atua (Consta no Atua mas placa/data não foi encontrada no Transcunha no período)
        results.push({
          id: `atua-orphan-${atuaRec.cteNumber}-${atuaIdx}`,
          cteNumber: atuaRec.cteNumber,
          cteNumberTrans: '',
          cteNumberAtua: atuaCteClean,
          allCteNumbers: [atuaCteClean],
          isCteDivergent: true,
          isComplementary: atuaRec.isComplementary,
          plate: atuaRec.plate,
          clientName: atuaRec.payer || atuaRec.shipper || '---',
          driverName: '---',
          date: atuaRec.emissionDate,
          origin: atuaRec.originCity,
          destination: atuaRec.destinationCity,
          status: 'ORPHAN_ATUA',
          divergenceReasons: [`Consta no relatório do Atua TMS (Placa ${atuaRec.plate} em ${atuaRec.emissionDate || 's/ data'}), mas nenhum embarque com mesma placa e data foi localizado no Transcunha no período`],
          isWeightDivergent: true,
          isCompanyFreightDivergent: true,
          isCompanyRateDivergent: false,
          isDriverFreightDivergent: true,
          isDriverRateDivergent: false,
          isTollDivergent: false,
          isIcmsDivergent: atuaRec.icmsIssqn > 0,
          transUf: '',
          atuaUf: atuaUf || '',
          transBranch: '',
          atuaBranch: atuaUfInfo.branchName || '',
          transcunha: null,
          atua: {
            weight: atuaRec.weight,
            companyFreight: atuaRec.companyFreight,
            companyRatePerTon: atuaCompanyRate,
            driverFreight: atuaRec.driverFreight,
            driverRatePerTon: atuaDriverRate,
            toll: atuaRec.toll,
            freightDifference: atuaRec.companyFreight - atuaRec.driverFreight,
            icms: atuaRec.icmsIssqn,
            federalTax: atuaRec.federalTax,
            otherCosts: atuaRec.otherCosts,
            netProfit: atuaRec.result,
            isCanceled: atuaRec.isCanceled,
            payer: atuaRec.payer,
          },
          delta: {
            weight: -atuaRec.weight,
            companyFreight: -atuaRec.companyFreight,
            companyRatePerTon: -atuaCompanyRate,
            driverFreight: -atuaRec.driverFreight,
            driverRatePerTon: -atuaDriverRate,
            toll: -atuaRec.toll,
            icms: -atuaRec.icmsIssqn,
            federalTax: -atuaRec.federalTax,
            netProfit: -atuaRec.result,
          }
        });
      }
    });

    // Passo 2: Pendentes no Atua (Constam no Transcunha mas placa/data não foi achada no Atua)
    enrichedTranscunhaData.forEach(t => {
      if (!matchedTranscunhaKeys.has(t.key)) {
        // Garantia de período estrita: se não foi conciliado com o Atua, a data do embarque Transcunha DEVE respeitar o período filtrado
        if (activeStartDate || activeEndDate) {
          const tDate = normalizeDate(t.date || '');
          if (activeStartDate && tDate && tDate < activeStartDate) return;
          if (activeEndDate && tDate && tDate > activeEndDate) return;
        }

        results.push({
          id: `transcunha-pending-${t.key}`,
          cteNumber: t.cteNumber,
          cteNumberTrans: t.displayCte || t.cteNumber,
          cteNumberAtua: '',
          allCteNumbers: t.allCteNumbers || [t.cteNumber],
          isCteDivergent: true,
          shipmentId: t.shipment.id,
          shipment: t.shipment,
          cargo: t.cargo,
          isComplementary: t.isComplementary,
          plate: t.plate,
          driverName: t.driverName,
          clientName: t.clientName,
          date: t.date,
          origin: t.origin,
          destination: t.destination,
          status: 'PENDING_ATUA',
          divergenceReasons: [`Embarque cadastrado no Transcunha (Placa ${t.plate} em ${t.date || 's/ data'}), mas não localizado no relatório do Atua TMS com mesma placa e data`],
          isWeightDivergent: true,
          isCompanyFreightDivergent: true,
          isCompanyRateDivergent: false,
          isDriverFreightDivergent: true,
          isDriverRateDivergent: false,
          isTollDivergent: false,
          isIcmsDivergent: t.icms > 0,
          transUf: t.branchUf || '',
          atuaUf: '',
          transBranch: t.branchName || '',
          atuaBranch: '',
          transcunha: {
            weight: t.weight,
            companyFreight: t.companyFreight,
            companyRatePerTon: t.companyRatePerTon,
            driverFreight: t.driverFreight,
            driverRatePerTon: t.driverRatePerTon,
            offSystemDriverPayment: t.offSystemDriverPayment,
            offSystemDriverPaymentNote: t.offSystemDriverPaymentNote,
            toll: t.toll,
            freightDifference: t.freightDifference,
            icms: t.icms,
            federalTax: t.federalTax,
            totalExpenses: t.totalExpenses,
            netProfit: t.netProfit,
          },
          atua: null,
          delta: {
            weight: t.weight,
            companyFreight: t.companyFreight,
            companyRatePerTon: t.companyRatePerTon,
            driverFreight: t.driverFreight,
            driverRatePerTon: t.driverRatePerTon,
            toll: t.toll,
            icms: t.icms,
            federalTax: t.federalTax,
            netProfit: t.netProfit,
          }
        });
      }
    });

    // Passo 3: Cruzamento Heurístico Avançado de Semelhança (Órfãos no Atua vs Pendentes no Transcunha)
    // Identifica embarques com forte indício de desacordo comercial de CT-e ou reemissões com novas numerações no Atua TMS
    const orphanItems = results.filter(r => r.status === 'ORPHAN_ATUA');
    const pendingItems = results.filter(r => r.status === 'PENDING_ATUA');

    if (orphanItems.length > 0 && pendingItems.length > 0) {
      const usedPendingIds = new Set<string>();

      orphanItems.forEach(orphan => {
        let bestMatch: {
          pendingItem: ReconciliationItem;
          score: number;
          reasons: string[];
        } | null = null;

        const orphanPlate = normalizePlate(orphan.plate);
        const orphanDateStr = orphan.date || '';
        const orphanWeight = orphan.atua?.weight || 0;
        const orphanDriverFreight = orphan.atua?.driverFreight || 0;
        const orphanCompanyFreight = orphan.atua?.companyFreight || 0;

        pendingItems.forEach(pending => {
          if (usedPendingIds.has(pending.id)) return;

          let score = 0;
          const reasons: string[] = [];

          // 1. Mesma Placa do Cavalo ou Carretas (trailer1Plate, trailer2Plate, trailer3Plate): +40 pontos
          const pendingCavalo = normalizePlate(pending.plate);
          const trailer1 = normalizePlate(pending.shipment?.trailer1Plate || (pending.shipment as any)?.trailer1_plate || '');
          const trailer2 = normalizePlate(pending.shipment?.trailer2Plate || (pending.shipment as any)?.trailer2_plate || '');
          const trailer3 = normalizePlate(pending.shipment?.trailer3Plate || (pending.shipment as any)?.trailer3_plate || '');

          const exactPlateMatch = orphanPlate && arePlatesMatching(orphanPlate, pendingCavalo);
          const trailerPlateMatch = orphanPlate && (
            arePlatesMatching(orphanPlate, trailer1) || 
            arePlatesMatching(orphanPlate, trailer2) || 
            arePlatesMatching(orphanPlate, trailer3)
          );

          if (exactPlateMatch) {
            score += 40;
            reasons.push(`Mesma placa do cavalo mecânico (${orphan.plate})`);
          } else if (trailerPlateMatch) {
            score += 40;
            reasons.push(`Placa coincide com carreta do embarque (${orphan.plate})`);
          }

          // 2. Mesmo Frete Motorista (diferença <= R$ 2,00): +25 pontos
          const pendingDriverFreight = pending.transcunha?.driverFreight || 0;
          const diffDriverFreight = Math.abs(orphanDriverFreight - pendingDriverFreight);
          if (orphanDriverFreight > 0 && pendingDriverFreight > 0) {
            if (diffDriverFreight <= 2.0) {
              score += 25;
              reasons.push(`Frete Motorista idêntico: R$ ${orphanDriverFreight.toFixed(2)}`);
            } else if (diffDriverFreight <= 50.0) {
              score += 10;
              reasons.push(`Frete Motorista aproximado (diferença de R$ ${diffDriverFreight.toFixed(2)})`);
            }
          }

          // 3. Mesmo Peso em Toneladas (diferença <= 0,05 t): +20 pontos
          const pendingWeight = pending.transcunha?.weight || 0;
          const diffWeight = Math.abs(orphanWeight - pendingWeight);
          if (orphanWeight > 0 && pendingWeight > 0) {
            if (diffWeight <= 0.05) {
              score += 20;
              reasons.push(`Peso idêntico: ${orphanWeight.toFixed(2)} t`);
            } else if (diffWeight <= 0.5) {
              score += 10;
              reasons.push(`Peso próximo: ${orphanWeight.toFixed(2)} t vs ${pendingWeight.toFixed(2)} t`);
            }
          }

          // 4. Mesmo Frete Empresa (diferença <= R$ 5,00): +15 pontos
          const pendingCompanyFreight = pending.transcunha?.companyFreight || 0;
          const diffCompanyFreight = Math.abs(orphanCompanyFreight - pendingCompanyFreight);
          if (orphanCompanyFreight > 0 && pendingCompanyFreight > 0) {
            if (diffCompanyFreight <= 5.0) {
              score += 15;
              reasons.push(`Frete Empresa idêntico: R$ ${orphanCompanyFreight.toFixed(2)}`);
            } else if (diffCompanyFreight <= 100.0) {
              score += 8;
              reasons.push(`Frete Empresa compatível (diferença de R$ ${diffCompanyFreight.toFixed(2)})`);
            }
          }

          // 5. Janela de Emissão (até 30 dias de diferença): +10 pontos
          if (orphanDateStr && pending.date) {
            try {
              const d1 = new Date(orphanDateStr + 'T00:00:00').getTime();
              const d2 = new Date(pending.date + 'T00:00:00').getTime();
              const diffDays = Math.round(Math.abs(d1 - d2) / (1000 * 60 * 60 * 24));
              if (diffDays <= 30) {
                score += 10;
                if (diffDays === 0) {
                  reasons.push(`Mesma data (${pending.date})`);
                } else {
                  reasons.push(`Janela de emissão em até 30 dias (${diffDays} dias: ${pending.date} vs ${orphanDateStr})`);
                }
              }
            } catch {}
          }

          // 6. Mesma Tarifa Motorista/Empresa: +10 pontos
          const orphanDriverRate = orphan.atua?.driverRatePerTon || 0;
          const pendingDriverRate = pending.transcunha?.driverRatePerTon || 0;
          const orphanCompanyRate = orphan.atua?.companyRatePerTon || 0;
          const pendingCompanyRate = pending.transcunha?.companyRatePerTon || 0;
          const sameDriverRate = orphanDriverRate > 0 && pendingDriverRate > 0 && Math.abs(orphanDriverRate - pendingDriverRate) <= 0.10;
          const sameCompanyRate = orphanCompanyRate > 0 && pendingCompanyRate > 0 && Math.abs(orphanCompanyRate - pendingCompanyRate) <= 0.10;

          if (sameDriverRate || sameCompanyRate) {
            score += 10;
            if (sameDriverRate && sameCompanyRate) {
              reasons.push(`Mesmas tarifas por tonelada: Motorista (R$ ${orphanDriverRate.toFixed(2)}/t) e Empresa (R$ ${orphanCompanyRate.toFixed(2)}/t)`);
            } else if (sameDriverRate) {
              reasons.push(`Mesma tarifa de Motorista por tonelada (R$ ${orphanDriverRate.toFixed(2)}/t)`);
            } else {
              reasons.push(`Mesma tarifa de Empresa por tonelada (R$ ${orphanCompanyRate.toFixed(2)}/t)`);
            }
          }

          const finalScore = Math.min(100, score);

          // Threshold oficial do Passo 2: Score final >= 60%
          const currentBestScore = bestMatch ? (bestMatch as any).score : 0;
          if (finalScore >= 60 && finalScore > currentBestScore) {
            bestMatch = {
              pendingItem: pending,
              score: finalScore,
              reasons
            };
          }
        });

        const chosenMatch: any = bestMatch;
        if (chosenMatch && chosenMatch.score >= 60) {
          const pending: ReconciliationItem = chosenMatch.pendingItem;
          usedPendingIds.add(pending.id);

          orphan.similarMatch = {
            targetId: pending.id,
            targetPlate: pending.plate,
            targetDate: pending.date || '',
            targetCte: pending.cteNumberTrans || pending.cteNumber || '',
            targetWeight: pending.transcunha?.weight || 0,
            targetCompanyFreight: pending.transcunha?.companyFreight || 0,
            targetDriverFreight: pending.transcunha?.driverFreight || 0,
            similarityScore: chosenMatch.score,
            similarityReasons: chosenMatch.reasons,
            isLikelyReissueOrDisagreement: true
          };

          pending.similarMatch = {
            targetId: orphan.id,
            targetPlate: orphan.plate,
            targetDate: orphan.date || '',
            targetCte: orphan.cteNumberAtua || orphan.cteNumber || '',
            targetWeight: orphan.atua?.weight || 0,
            targetCompanyFreight: orphan.atua?.companyFreight || 0,
            targetDriverFreight: orphan.atua?.driverFreight || 0,
            similarityScore: chosenMatch.score,
            similarityReasons: chosenMatch.reasons,
            isLikelyReissueOrDisagreement: true
          };
        }
      });
    }

    // Passo 4: Cruzamento com Desacordos Comerciais Informados
    results.forEach(item => {
      const match = findDisagreement(item, informedDisagreements);
      if (match) {
        item.informedDisagreement = match;
        item.isInformedDisagreement = true;
      }
    });

    // Passo 4.5: Aplicação de Ajustes / Replicações Manuais na Conciliação
    results.forEach(item => {
      const override = manualOverrides[item.id];
      if (!override || !item.transcunha || !item.atua) return;
      const fields = override.fields;
      if (!fields || Object.keys(fields).length === 0) return;

      const trans = { ...item.transcunha };
      const atua = { ...item.atua };

      if (fields.companyFreight) {
        if (fields.companyFreight.target === 'atua') {
          atua.companyFreight = fields.companyFreight.value;
          atua.companyRatePerTon = trans.companyRatePerTon;
        } else {
          trans.companyFreight = fields.companyFreight.value;
          trans.companyRatePerTon = atua.companyRatePerTon;
        }
      }

      if (fields.driverFreight) {
        if (fields.driverFreight.target === 'atua') {
          atua.driverFreight = fields.driverFreight.value;
          atua.driverRatePerTon = trans.driverRatePerTon;
        } else {
          trans.driverFreight = fields.driverFreight.value;
          trans.driverRatePerTon = atua.driverRatePerTon;
        }
      }

      if (fields.icms) {
        if (fields.icms.target === 'atua') {
          atua.icms = fields.icms.value;
        } else {
          trans.icms = fields.icms.value;
        }
      }

      if (fields.weight && !item.isComplementary) {
        if (fields.weight.target === 'atua') {
          atua.weight = fields.weight.value;
          atua.companyRatePerTon = atua.weight > 0 ? Number((atua.companyFreight / atua.weight).toFixed(2)) : 0;
          atua.driverRatePerTon = atua.weight > 0 ? Number((atua.driverFreight / atua.weight).toFixed(2)) : 0;
        } else {
          trans.weight = fields.weight.value;
          trans.companyRatePerTon = trans.weight > 0 ? Number((trans.companyFreight / trans.weight).toFixed(2)) : 0;
          trans.driverRatePerTon = trans.weight > 0 ? Number((trans.driverFreight / trans.weight).toFixed(2)) : 0;
        }
      }

      trans.freightDifference = Number((trans.companyFreight - trans.driverFreight).toFixed(2));
      atua.freightDifference = Number((atua.companyFreight - atua.driverFreight).toFixed(2));

      const effectiveToll = (trans.toll > 0 ? trans.toll : atua.toll) || 0;
      const tollPerTon = trans.weight > 0 ? (effectiveToll / trans.weight) : (atua.weight > 0 ? (effectiveToll / atua.weight) : 0);

      const rawDeltaComp = Number((trans.companyFreight - atua.companyFreight).toFixed(2));
      const isCompTollRec = effectiveToll > 0 && (
        Math.abs((trans.companyFreight - effectiveToll) - atua.companyFreight) <= tolerance ||
        Math.abs((trans.companyFreight + effectiveToll) - atua.companyFreight) <= tolerance
      );
      const isCompanyFreightDivergent = !fields.companyFreight && Math.abs(rawDeltaComp) > tolerance && !isCompTollRec;
      const deltaCompanyFreight = (fields.companyFreight || isCompTollRec) ? 0 : rawDeltaComp;

      const rawDeltaCompRate = Number((trans.companyRatePerTon - atua.companyRatePerTon).toFixed(2));
      const isCompRateTollRec = isCompTollRec || (tollPerTon > 0 && Math.abs(Math.abs(rawDeltaCompRate) - tollPerTon) <= rateTolerance);
      const isCompanyRateDivergent = !fields.companyFreight && !item.isComplementary && Math.abs(rawDeltaCompRate) > rateTolerance && !isCompRateTollRec;
      const deltaCompanyRate = (fields.companyFreight || item.isComplementary || isCompRateTollRec) ? 0 : rawDeltaCompRate;

      const rawDeltaDriv = Number((trans.driverFreight - atua.driverFreight).toFixed(2));
      const isDrivTollRec = effectiveToll > 0 && (
        Math.abs((trans.driverFreight - effectiveToll) - atua.driverFreight) <= tolerance ||
        Math.abs((trans.driverFreight + effectiveToll) - atua.driverFreight) <= tolerance
      );
      const isDriverFreightDivergent = !fields.driverFreight && Math.abs(rawDeltaDriv) > tolerance && !isDrivTollRec;
      const deltaDriverFreight = (fields.driverFreight || isDrivTollRec) ? 0 : rawDeltaDriv;

      const rawDeltaDrivRate = Number((trans.driverRatePerTon - atua.driverRatePerTon).toFixed(2));
      const isDrivRateTollRec = isDrivTollRec || (tollPerTon > 0 && Math.abs(Math.abs(rawDeltaDrivRate) - tollPerTon) <= rateTolerance);
      const isDriverRateDivergent = !fields.driverFreight && !item.isComplementary && Math.abs(rawDeltaDrivRate) > rateTolerance && !isDrivRateTollRec;
      const deltaDriverRate = (fields.driverFreight || item.isComplementary || isDrivRateTollRec) ? 0 : rawDeltaDrivRate;

      const rawDeltaWeight = Number((trans.weight - atua.weight).toFixed(2));
      const isWeightDivergent = !item.isComplementary && Math.abs(rawDeltaWeight) > weightTolerance;
      const deltaWeight = item.isComplementary ? 0 : rawDeltaWeight;

      const deltaIcms = Number((trans.icms - atua.icms).toFixed(2));
      const isIcmsDivergent = Math.abs(deltaIcms) > tolerance;

      const nextReasons: string[] = [];
      if (item.isCteDivergent) {
        if (!item.cteNumberTrans) {
          nextReasons.push(`CT-e não cadastrado no Transcunha (Atua: CT-e ${item.cteNumberAtua || item.cteNumber})`);
        } else if (!item.cteNumberAtua) {
          nextReasons.push(`CT-e ausente no Atua (Transcunha: CT-e ${item.cteNumberTrans})`);
        } else {
          nextReasons.push(`Número de CT-e diverge: Atua ${item.cteNumberAtua} vs Transcunha ${item.cteNumberTrans}`);
        }
      }
      if (isCompanyFreightDivergent) {
        nextReasons.push(`Frete Empresa Total diverge em R$ ${Math.abs(rawDeltaComp).toFixed(2)} (Trans: R$ ${trans.companyFreight.toFixed(2)} vs Atua: R$ ${atua.companyFreight.toFixed(2)})`);
      }
      if (isCompanyRateDivergent) {
        nextReasons.push(`Tarifa Empresa/ton diverge em R$ ${Math.abs(rawDeltaCompRate).toFixed(2)}/t (Trans: R$ ${trans.companyRatePerTon.toFixed(2)} vs Atua: R$ ${atua.companyRatePerTon.toFixed(2)})`);
      }
      if (isDriverFreightDivergent) {
        nextReasons.push(`Frete Motorista Total diverge em R$ ${Math.abs(rawDeltaDriv).toFixed(2)} (Trans: R$ ${trans.driverFreight.toFixed(2)} vs Atua: R$ ${atua.driverFreight.toFixed(2)})`);
      }
      if (isDriverRateDivergent) {
        nextReasons.push(`Tarifa Motorista/ton diverge em R$ ${Math.abs(rawDeltaDrivRate).toFixed(2)}/t (Trans: R$ ${trans.driverRatePerTon.toFixed(2)} vs Atua: R$ ${atua.driverRatePerTon.toFixed(2)})`);
      }
      if (isWeightDivergent) {
        nextReasons.push(`Peso carregado diverge em ${Math.abs(deltaWeight).toFixed(2)} t (Trans: ${trans.weight.toFixed(2)} t vs Atua: ${atua.weight.toFixed(2)} t)`);
      }
      if (isIcmsDivergent) {
        nextReasons.push(`ICMS diverge em R$ ${Math.abs(deltaIcms).toFixed(2)} (Trans: R$ ${trans.icms.toFixed(2)} vs Atua: R$ ${atua.icms.toFixed(2)})`);
      }

      item.transcunha = trans;
      item.atua = atua;
      item.delta = {
        ...item.delta,
        weight: deltaWeight,
        companyFreight: deltaCompanyFreight,
        companyRatePerTon: deltaCompanyRate,
        driverFreight: deltaDriverFreight,
        driverRatePerTon: deltaDriverRate,
        icms: deltaIcms
      };
      item.isCompanyFreightDivergent = isCompanyFreightDivergent;
      item.isCompanyRateDivergent = isCompanyRateDivergent;
      item.isCompanyFreightReconciledByToll = isCompTollRec;
      item.isDriverFreightDivergent = isDriverFreightDivergent;
      item.isDriverRateDivergent = isDriverRateDivergent;
      item.isDriverFreightReconciledByToll = isDrivTollRec;
      item.isWeightDivergent = isWeightDivergent;
      item.isIcmsDivergent = isIcmsDivergent;
      item.divergenceReasons = nextReasons;
      item.status = nextReasons.length > 0 ? 'DIVERGENT' : 'CONCILIATED';
      item.hasManualAdjustment = true;
      item.manualOverride = override;
    });

    return results;
  }, [atuaResult, enrichedTranscunhaData, tolerance, rateTolerance, weightTolerance, informedDisagreements, manualOverrides, activeStartDate, activeEndDate]);

  // Totais e KPIs da Conciliação
  const kpis = useMemo(() => {
    const total = reconciliationItems.length;
    const disagreementCount = reconciliationItems.filter(i => i.isInformedDisagreement).length;
    const conciliated = reconciliationItems.filter(i => i.status === 'CONCILIATED' && !i.isInformedDisagreement).length;
    const divergent = reconciliationItems.filter(i => i.status === 'DIVERGENT' && !i.isInformedDisagreement).length;
    const orphanAtua = reconciliationItems.filter(i => i.status === 'ORPHAN_ATUA' && !i.isInformedDisagreement).length;
    const pendingAtua = reconciliationItems.filter(i => i.status === 'PENDING_ATUA' && !i.isInformedDisagreement).length;
    const similarCount = reconciliationItems.filter(i => Boolean(i.similarMatch?.isLikelyReissueOrDisagreement) && !i.isInformedDisagreement).length;

    // Subtotais de tipos de divergência (apenas itens ativos sem desacordo informado)
    const divergentCte = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && i.isCteDivergent).length;
    const divergentCompanyFreight = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && (i.isCompanyFreightDivergent || i.isCompanyRateDivergent)).length;
    const divergentDriverFreight = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && (i.isDriverFreightDivergent || i.isDriverRateDivergent)).length;
    const divergentWeight = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && i.isWeightDivergent).length;
    const divergentToll = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && i.isTollDivergent).length;
    const divergentIcms = reconciliationItems.filter(i => !i.isInformedDisagreement && i.status === 'DIVERGENT' && i.isIcmsDivergent).length;

    // Totais Atua x Transcunha:
    // Os totais do Atua SOMAM TODOS os registros do relatório oficial (incluindo CT-es em Desacordo Comercial)
    // para bater 100% centavo por centavo com o rodapé do Relatório Detalhado do CTRC do Atua TMS.
    const totalCompanyFreightAtua = reconciliationItems.reduce((acc, i) => acc + (i.atua?.companyFreight || 0), 0);
    const totalCompanyFreightTrans = reconciliationItems.reduce((acc, i) => {
      const cf = i.transcunha?.companyFreight || 0;
      if (i.isCompanyFreightReconciledByToll && i.atua && cf > 0) {
        const effectiveToll = (i.transcunha?.toll || 0) > 0 ? (i.transcunha?.toll || 0) : (i.atua?.toll || 0);
        if (effectiveToll > 0 && Math.abs((cf + effectiveToll) - i.atua.companyFreight) <= tolerance) {
          return acc + (cf + effectiveToll);
        }
        if (effectiveToll > 0 && Math.abs((cf - effectiveToll) - i.atua.companyFreight) <= tolerance) {
          return acc + Math.max(0, cf - effectiveToll);
        }
      }
      return acc + cf;
    }, 0);
    const sumDeltaCompany = totalCompanyFreightTrans - totalCompanyFreightAtua;

    const totalDriverFreightAtua = reconciliationItems.reduce((acc, i) => acc + (i.atua?.driverFreight || 0), 0);
    const totalDriverFreightTrans = reconciliationItems.reduce((acc, i) => {
      const df = i.transcunha?.driverFreight || 0;
      const transToll = i.transcunha?.toll || 0;
      const effectiveToll = transToll > 0 ? transToll : (i.atua?.toll || 0);
      if (effectiveToll <= 0 || df <= effectiveToll) return acc + df;

      const atuaDf = i.atua?.driverFreight;
      const isCloserWithoutToll = atuaDf !== undefined && Math.abs((df - effectiveToll) - atuaDf) < Math.abs(df - atuaDf);
      const rateTotal = (i.transcunha?.driverRatePerTon || 0) * (i.transcunha?.weight || 0);
      const includesTollByRate = rateTotal > 0 && Math.abs((df - effectiveToll) - rateTotal) <= 5.0;

      if (i.isDriverFreightReconciledByToll || isCloserWithoutToll || includesTollByRate) {
        return acc + Math.max(0, df - effectiveToll);
      }
      return acc + df;
    }, 0);
    const sumDeltaDriver = totalDriverFreightTrans - totalDriverFreightAtua;

    const totalWeightAtua = reconciliationItems.reduce((acc, i) => acc + (i.isComplementary ? 0 : (i.atua?.weight || 0)), 0);
    const totalWeightTrans = reconciliationItems.reduce((acc, i) => acc + (i.isComplementary ? 0 : (i.transcunha?.weight || 0)), 0);
    const sumDeltaWeight = totalWeightTrans - totalWeightAtua;

    const totalNetProfitAtua = reconciliationItems.reduce((acc, i) => acc + (i.atua?.netProfit || 0), 0);
    const totalNetProfitTrans = reconciliationItems.reduce((acc, i) => acc + (i.transcunha?.netProfit || 0), 0);
    const sumDeltaResult = totalNetProfitTrans - totalNetProfitAtua;
    const sumDeltaToll = reconciliationItems.reduce((acc, i) => acc + (i.delta.toll || 0), 0);
    const sumDisagreementFreight = reconciliationItems.filter(i => i.isInformedDisagreement).reduce((acc, i) => acc + (i.atua?.companyFreight || i.transcunha?.companyFreight || 0), 0);

    return {
      total,
      disagreementCount,
      conciliated,
      divergent,
      orphanAtua,
      pendingAtua,
      similarCount,
      conciliatedPercent: total > 0 ? (conciliated / total) * 100 : 0,
      divergentCte,
      divergentCompanyFreight,
      divergentDriverFreight,
      divergentWeight,
      divergentToll,
      divergentIcms,
      totalCompanyFreightAtua,
      totalCompanyFreightTrans,
      sumDeltaCompany,
      totalDriverFreightAtua,
      totalDriverFreightTrans,
      sumDeltaDriver,
      totalWeightAtua,
      totalWeightTrans,
      sumDeltaWeight,
      totalNetProfitAtua,
      totalNetProfitTrans,
      sumDeltaResult,
      sumDeltaToll,
      sumDisagreementFreight
    };
  }, [reconciliationItems]);

  // Itens Filtrados
  const filteredItems = useMemo(() => {
    return reconciliationItems.filter(item => {
      // Filtro de Status
      if (filterStatus === 'DISAGREEMENT') {
        if (!item.isInformedDisagreement) return false;
      } else if (filterStatus === 'SIMILAR') {
        if (!item.similarMatch?.isLikelyReissueOrDisagreement) return false;
      } else if (filterStatus !== 'ALL') {
        if (item.isInformedDisagreement) return false;
        if (item.status !== filterStatus) return false;
      }

      // Filtro por tipo de divergência
      if (filterDivergenceType !== 'ALL') {
        if (filterDivergenceType === 'CTE' && !item.isCteDivergent) return false;
        if (filterDivergenceType === 'FREIGHT_COMPANY' && !item.isCompanyFreightDivergent && !item.isCompanyRateDivergent) return false;
        if (filterDivergenceType === 'FREIGHT_DRIVER' && !item.isDriverFreightDivergent && !item.isDriverRateDivergent) return false;
        if (filterDivergenceType === 'WEIGHT' && !item.isWeightDivergent) return false;
        if (filterDivergenceType === 'TOLL' && !item.isTollDivergent) return false;
        if (filterDivergenceType === 'ICMS' && !item.isIcmsDivergent) return false;
        if (filterDivergenceType === 'FEDERAL_TAX' && Math.abs(item.delta.federalTax) <= tolerance) return false;
        if (filterDivergenceType === 'RESULT' && Math.abs(item.delta.netProfit) <= tolerance) return false;
      }

      // Filtro de busca
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const matchesCte = item.cteNumber.toLowerCase().includes(term) || 
                           item.cteNumberTrans.toLowerCase().includes(term) || 
                           item.cteNumberAtua.toLowerCase().includes(term) ||
                           (item.allCteNumbers && item.allCteNumbers.some(c => c.toLowerCase().includes(term)));
        const matchesPlate = item.plate.toLowerCase().includes(term);
        const matchesShipment = item.shipmentId?.toLowerCase().includes(term);
        const matchesDriver = item.driverName?.toLowerCase().includes(term);
        const matchesClient = item.clientName?.toLowerCase().includes(term);
        const matchesDisagreement = item.isInformedDisagreement && (
          item.informedDisagreement?.reason.toLowerCase().includes(term) ||
          item.informedDisagreement?.substituteCte?.toLowerCase().includes(term) ||
          item.informedDisagreement?.notes?.toLowerCase().includes(term)
        );
        if (!matchesCte && !matchesPlate && !matchesShipment && !matchesDriver && !matchesClient && !matchesDisagreement) {
          return false;
        }
      }

      return true;
    });
  }, [reconciliationItems, filterStatus, filterDivergenceType, searchTerm, tolerance]);
  // Exportação em PDF com todas as auditorias comparativas
  const handleExportPDF = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    addPdfLogo(doc, companyLogo, { align: 'right', y: 5, width: 35, height: 14 });

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('Relatório de Conciliação e Auditoria: Atua TMS vs. Transcunha', 14, 15);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    const periodStr = activeStartDate && activeEndDate ? `${activeStartDate} a ${activeEndDate}` : 'Todos os períodos';
    doc.text(`Período: ${periodStr} | Gerado em: ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}`, 14, 21);

    const headRow = [
      'Placa',
      'Data',
      'CT-e Atua',
      'CT-e Trans',
      'Status Auditoria',
      'Frete Empr. (Trans)',
      'Frete Empr. (Atua)',
      'Tarifa Empr. (Trans/Atua)',
      'Frete Mot. (Trans)',
      'Frete Mot. (Atua)',
      'Tarifa Mot. (Trans/Atua)',
      'Peso Trans (t)',
      'Peso Atua (t)',
      'Pedágio (Trans/Atua)',
      'ICMS (Trans/Atua)'
    ];

    const tableData = filteredItems.map(item => {
      let statusText = item.isInformedDisagreement
        ? `Desacordo Comercial${item.informedDisagreement?.substituteCte ? ` (Subst: ${item.informedDisagreement.substituteCte})` : ''}`
        : item.status === 'CONCILIATED' ? '100% OK (Conciliado)' :
          item.status === 'DIVERGENT' ? 'Divergente' :
          item.status === 'ORPHAN_ATUA' ? 'Órfão no Atua' : 'Pendente Atua';

      if (!item.isInformedDisagreement && item.similarMatch && item.similarMatch.similarityScore >= 60) {
        statusText += ` (Desacordo ${item.similarMatch.similarityScore}%)`;
      }

      const cteAtuaStr = item.cteNumberAtua ? `CT-e ${item.cteNumberAtua}${item.atuaUf ? ` [${item.atuaUf}]` : ''}` : '---';
      const cteTransStr = item.cteNumberTrans ? `CT-e ${item.cteNumberTrans}${item.transUf ? ` [${item.transUf}]` : ''}` : 'S/ CT-e';

      const compRateStr = (item.transcunha && item.atua)
        ? `R$ ${item.transcunha.companyRatePerTon.toFixed(2)} / ${item.atua.companyRatePerTon.toFixed(2)}`
        : (item.transcunha ? `R$ ${item.transcunha.companyRatePerTon.toFixed(2)}` : (item.atua ? `R$ ${item.atua.companyRatePerTon.toFixed(2)}` : '---'));

      const drivRateStr = (item.transcunha && item.atua)
        ? `R$ ${item.transcunha.driverRatePerTon.toFixed(2)} / ${item.atua.driverRatePerTon.toFixed(2)}`
        : (item.transcunha ? `R$ ${item.transcunha.driverRatePerTon.toFixed(2)}` : (item.atua ? `R$ ${item.atua.driverRatePerTon.toFixed(2)}` : '---'));

      const tollStr = (item.transcunha && item.atua)
        ? `R$ ${item.transcunha.toll.toFixed(2)} / ${item.atua.toll.toFixed(2)}`
        : (item.transcunha ? `R$ ${item.transcunha.toll.toFixed(2)}` : (item.atua ? `R$ ${item.atua.toll.toFixed(2)}` : '---'));

      const icmsStr = (item.transcunha && item.atua)
        ? `R$ ${item.transcunha.icms.toFixed(2)} / ${item.atua.icms.toFixed(2)}`
        : (item.transcunha ? `R$ ${item.transcunha.icms.toFixed(2)}` : (item.atua ? `R$ ${item.atua.icms.toFixed(2)}` : '---'));

      const row = [
        item.plate || '---',
        item.date ? new Date(item.date + 'T00:00:00').toLocaleDateString('pt-BR') : '---',
        cteAtuaStr,
        cteTransStr,
        statusText,
        item.transcunha ? `R$ ${item.transcunha.companyFreight.toFixed(2)}` : '---',
        item.atua ? `R$ ${item.atua.companyFreight.toFixed(2)}` : '---',
        compRateStr,
        item.transcunha ? `R$ ${item.transcunha.driverFreight.toFixed(2)}` : '---',
        item.atua ? `R$ ${item.atua.driverFreight.toFixed(2)}` : '---',
        drivRateStr,
        item.transcunha ? `${item.transcunha.weight.toFixed(2)} t` : '---',
        item.atua ? `${item.atua.weight.toFixed(2)} t` : '---',
        tollStr,
        icmsStr
      ];
      (row as any)._item = item;
      return row;
    });

    autoTable(doc, {
      head: [headRow],
      body: tableData,
      startY: 26,
      margin: { left: 6, right: 6 },
      styles: { fontSize: 5.2, cellPadding: 1.1, halign: 'center', valign: 'middle', textColor: [51, 65, 85] },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: (data) => {
        if (data.section === 'body') {
          const rawRow = Array.isArray(data.row.raw) ? (data.row.raw as any) : [];
          const item: ReconciliationItem | undefined = rawRow?._item || filteredItems[data.row.index];
          const colIdx = data.column.index;
          if (!item) return;

          // Por padrão, texto neutro ardósia/grafite
          data.cell.styles.textColor = [51, 65, 85];
          data.cell.styles.fontStyle = 'normal';

          // 4. Status Auditoria
          if (colIdx === 4) {
            if (item.isInformedDisagreement) {
              data.cell.styles.textColor = [126, 34, 206]; // purple
              data.cell.styles.fontStyle = 'bold';
            } else if (item.status === 'DIVERGENT') {
              data.cell.styles.textColor = [185, 28, 28]; // red
              data.cell.styles.fontStyle = 'bold';
            } else if (item.status === 'CONCILIATED') {
              data.cell.styles.textColor = [21, 128, 61]; // green
              data.cell.styles.fontStyle = 'bold';
            } else if (item.status === 'ORPHAN_ATUA') {
              data.cell.styles.textColor = [126, 34, 206]; // purple
              data.cell.styles.fontStyle = 'bold';
            } else if (item.status === 'PENDING_ATUA') {
              data.cell.styles.textColor = [217, 119, 6]; // amber
              data.cell.styles.fontStyle = 'bold';
            }
            return;
          }

          // Apenas destacar em vermelho as células cujo campo possui divergência real apurada (se não for desacordo formalizado)
          let isCellDivergent = false;
          if (!item.isInformedDisagreement) {
            // 2 e 3: CT-e Atua e CT-e Trans
            if ((colIdx === 2 || colIdx === 3) && item.isCteDivergent) {
              isCellDivergent = true;
            }
            // 5 e 6: Frete Empresa (Trans) e Frete Empresa (Atua)
            else if ((colIdx === 5 || colIdx === 6) && item.isCompanyFreightDivergent) {
              isCellDivergent = true;
            }
            // 7: Tarifa Empresa (Trans/Atua)
            else if (colIdx === 7 && item.isCompanyRateDivergent) {
              isCellDivergent = true;
            }
            // 8 e 9: Frete Motorista (Trans) e Frete Motorista (Atua)
            else if ((colIdx === 8 || colIdx === 9) && item.isDriverFreightDivergent) {
              isCellDivergent = true;
            }
            // 10: Tarifa Motorista (Trans/Atua)
            else if (colIdx === 10 && item.isDriverRateDivergent) {
              isCellDivergent = true;
            }
            // 11 e 12: Peso Trans (t) e Peso Atua (t)
            else if ((colIdx === 11 || colIdx === 12) && item.isWeightDivergent) {
              isCellDivergent = true;
            }
            // 13: Pedágio (Trans/Atua)
            else if (colIdx === 13 && item.isTollDivergent) {
              isCellDivergent = true;
            }
            // 14: ICMS (Trans/Atua)
            else if (colIdx === 14 && item.isIcmsDivergent) {
              isCellDivergent = true;
            }
          }

          if (isCellDivergent) {
            data.cell.styles.textColor = [185, 28, 28]; // red
            data.cell.styles.fontStyle = 'bold';
          }
        }
      }
    });

    doc.save(`auditoria_atua_transcunha_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  // Exportação em CSV / Excel
  const handleExportCSV = () => {
    const headers = [
      'Placa',
      'Data Embarque',
      'CT-e Atua TMS',
      'UF Atua',
      'CT-e Transcunha',
      'UF Transcunha',
      'Divergencia CT-e',
      'ID Embarque Transcunha',
      'Tipo Conhecimento',
      'Status Auditoria',
      'Cliente',
      'Motorista',
      'Origem',
      'Destino',
      'Peso Transcunha (t)',
      'Peso Atua (t)',
      'Delta Peso (t)',
      'Frete Empresa Transcunha (R$)',
      'Frete Empresa Atua (R$)',
      'Delta Frete Empresa (R$)',
      'Tarifa Empresa/t Transcunha (R$/t)',
      'Tarifa Empresa/t Atua (R$/t)',
      'Delta Tarifa Empresa/t (R$/t)',
      'Frete Motorista Transcunha (R$)',
      'Frete Motorista Atua (R$)',
      'Delta Frete Motorista (R$)',
      'Tarifa Motorista/t Transcunha (R$/t)',
      'Tarifa Motorista/t Atua (R$/t)',
      'Delta Tarifa Motorista/t (R$/t)',
      'Pedagio Transcunha (R$)',
      'Pedagio Atua (R$)',
      'Delta Pedagio (R$)',
      'ICMS Transcunha (R$)',
      'ICMS Atua (R$)',
      'Delta ICMS (R$)',
      'Imposto Federal Transcunha (R$)',
      'Imposto Federal Atua (R$)',
      'Delta Imposto Federal (R$)',
      'Lucro Real Transcunha (R$)',
      'Resultado Atua (R$)',
      'Delta Lucro Real vs Resultado (R$)',
      'Possivel Desacordo / Semelhante',
      'Motivos Divergencia'
    ];

    const rows = filteredItems.map(item => {
      const similarText = (item.similarMatch && item.similarMatch.similarityScore >= 60)
        ? `Sim (Desacordo ${item.similarMatch.similarityScore}% com ${item.similarMatch.targetCte || item.similarMatch.targetPlate} - ${item.similarMatch.similarityReasons.join('; ')})`
        : 'Nao';

      const statusText = item.isInformedDisagreement
        ? `Desacordo Comercial${item.informedDisagreement?.substituteCte ? ` (Subst: ${item.informedDisagreement.substituteCte})` : ''} - ${item.informedDisagreement?.reason || ''}`
        : item.status === 'CONCILIATED' ? '100% OK (Conciliado)' :
          item.status === 'DIVERGENT' ? 'Divergente' :
          item.status === 'ORPHAN_ATUA' ? 'Orfao no Atua' : 'Pendente Atua';

      const row = [
        item.plate,
        item.date || '',
        item.cteNumberAtua ? `CT-e ${item.cteNumberAtua}` : '',
        item.atuaUf || '',
        item.cteNumberTrans ? `CT-e ${item.cteNumberTrans}` : '',
        item.transUf || '',
        item.isCteDivergent ? 'SIM' : 'NAO',
        item.shipmentId || '',
        item.isComplementary ? 'Complementar (Estadia)' : 'Original (Normal)',
        statusText,
        `"${(item.clientName || '').replace(/"/g, '""')}"`,
        `"${(item.driverName || '').replace(/"/g, '""')}"`,
        `"${(item.origin || '').replace(/"/g, '""')}"`,
        `"${(item.destination || '').replace(/"/g, '""')}"`,
        (item.transcunha?.weight || 0).toFixed(2),
        (item.atua?.weight || 0).toFixed(2),
        item.delta.weight.toFixed(2),
        (item.transcunha?.companyFreight || 0).toFixed(2),
        (item.atua?.companyFreight || 0).toFixed(2),
        item.delta.companyFreight.toFixed(2),
        (item.transcunha?.companyRatePerTon || 0).toFixed(2),
        (item.atua?.companyRatePerTon || 0).toFixed(2),
        item.delta.companyRatePerTon.toFixed(2),
        (item.transcunha?.driverFreight || 0).toFixed(2),
        (item.atua?.driverFreight || 0).toFixed(2),
        item.delta.driverFreight.toFixed(2),
        (item.transcunha?.driverRatePerTon || 0).toFixed(2),
        (item.atua?.driverRatePerTon || 0).toFixed(2),
        item.delta.driverRatePerTon.toFixed(2),
        (item.transcunha?.toll || 0).toFixed(2),
        (item.atua?.toll || 0).toFixed(2),
        item.delta.toll.toFixed(2),
        (item.transcunha?.icms || 0).toFixed(2),
        (item.atua?.icms || 0).toFixed(2),
        item.delta.icms.toFixed(2),
        (item.transcunha?.federalTax || 0).toFixed(2),
        (item.atua?.federalTax || 0).toFixed(2),
        item.delta.federalTax.toFixed(2),
        (item.transcunha?.netProfit || 0).toFixed(2),
        (item.atua?.netProfit || 0).toFixed(2),
        item.delta.netProfit.toFixed(2),
        `"${similarText.replace(/"/g, '""')}"`,
        `"${item.divergenceReasons.join(' | ').replace(/"/g, '""')}"`
      ];
      return row.join(';');
    });

    const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `auditoria_atua_transcunha_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto min-h-screen text-slate-900 dark:text-slate-100">
      {/* CABEÇALHO */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-md shadow-indigo-500/20">
              <Scale className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                Auditoria e Conciliação Atua TMS
                <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  MaisFrete / CTRC
                </span>
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Confronto automatizado entre o Relatório Detalhado do CTRC (Atua) e o Lucro Real (Transcunha).
              </p>
            </div>
          </div>
        </div>

        {/* Ações Primárias */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Importar Arquivo Atua (PDF / Excel)</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.xlsx,.xls,.csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFileUpload(file);
              e.target.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => setIsHistoryModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 text-xs font-bold transition-colors cursor-pointer"
            title="Consultar histórico de fechamentos de conciliação"
          >
            <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Histórico de Fechamentos ({closureHistory.length})</span>
          </button>

          {reconciliationItems.length > 0 && (
            <>
              {canManageSync && kpis.divergent > 0 && (
                <button
                  type="button"
                  disabled={isSyncingDivergents}
                  onClick={handleSyncDivergentsToSupabase}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white shadow-md shadow-blue-600/20 text-xs font-bold transition-colors cursor-pointer"
                  title="Sincronizar embarques divergentes com o Atua TMS (preservando valores pagos por fora)"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncingDivergents ? 'animate-spin' : ''}`} />
                  <span>{isSyncingDivergents ? 'Sincronizando...' : `Sincronizar Divergentes (${kpis.divergent})`}</span>
                </button>
              )}

              {canManageSync && kpis.orphanAtua > 0 && (
                <button
                  type="button"
                  disabled={isImportingOrphans}
                  onClick={handleImportOrphansToSupabase}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white shadow-md shadow-purple-600/20 text-xs font-bold transition-colors cursor-pointer"
                  title="Importar CT-es órfãos do Atua para o Transcunha sem duplicar financeiro"
                >
                  <Upload className="w-4 h-4" />
                  <span>{isImportingOrphans ? 'Importando...' : `Importar Órfãos Atua (${kpis.orphanAtua})`}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsClosureModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/20 text-xs font-bold transition-colors cursor-pointer"
                title="Validar e registrar o fechamento da conciliação"
              >
                <Lock className="w-4 h-4" />
                <span>Fechar Conciliação</span>
              </button>

              <button
                type="button"
                onClick={handleExportPDF}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold transition-colors"
                title="Exportar auditoria em PDF"
              >
                <Download className="w-4 h-4" />
                <span>PDF</span>
              </button>

              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold transition-colors"
                title="Exportar planilha Excel (CSV)"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Excel (CSV)</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* FEEDBACK DE CARREGAMENTO OU ERRO */}
      {syncFeedback && (
        <div className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs font-bold ${
          syncFeedback.type === 'success'
            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
            : syncFeedback.type === 'error'
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
            : 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200'
        }`}>
          <span>{syncFeedback.message}</span>
          <button type="button" onClick={() => setSyncFeedback(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {isParsing && (
        <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 flex items-center gap-3 animate-pulse">
          <RefreshCw className="w-5 h-5 animate-spin" />
          <span className="text-sm font-semibold">Processando arquivo e decodificando linhas do CTRC do Atua...</span>
        </div>
      )}

      {parseError && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span className="text-sm font-medium">{parseError}</span>
          </div>
          <button
            type="button"
            onClick={() => setParseError(null)}
            className="text-rose-500 hover:text-rose-700 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STATUS DAS FONTES DE DADOS */}
      {(atuaResult || uploadedTranscunhaRecords) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {atuaResult && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Atua TMS: <strong>{uploadedFileName || 'Relatório Detalhado do CTRC'}</strong> ({atuaResult.records.length} CT-es extraídos)</span>
            </span>
          )}
          {uploadedTranscunhaRecords ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Base Transcunha: <strong>{transcunhaFileName}</strong> ({uploadedTranscunhaRecords.length} embarques importados)</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              <span>Base Transcunha: Embarques Online ({enrichedTranscunhaData.length} registros no período)</span>
            </span>
          )}
        </div>
      )}

      {/* CARD DE INSTRUÇÃO INICIAL SE NÃO HOUVER DADOS DO ATUA */}
      {!atuaResult && !isParsing && (
        <div className="p-8 rounded-2xl border-2 border-dashed border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/30 dark:bg-indigo-950/10 flex flex-col items-center justify-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3">
            <GitCompare className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200 mb-1">
            Nenhum relatório do Atua importado ainda
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mb-4">
            Envie o arquivo PDF ou Excel do <strong>"Relatório Detalhado do CTRC"</strong> emitido no Atua TMS (MaisFrete) para cruzar automaticamente com os embarques da Transcunha.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md cursor-pointer inline-flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              Selecionar Arquivo Atua (.pdf / .xlsx / .csv)
            </button>
          </div>
        </div>
      )}

      {/* PAINEL DE KPIS DA AUDITORIA - ATUA X TRANSCUNHA */}
      {reconciliationItems.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Card 1: Faturamento Total Frete Empresa */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-900/50 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-blue-500" />
                  Frete Empresa
                </p>
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900/50">
                  Atua x Trans
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Atua</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalCompanyFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Transcunha</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalCompanyFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
            <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-medium">Diferença (Δ):</span>
              <span className={`font-bold ${
                Math.abs(kpis.sumDeltaCompany) < 0.01 ? 'text-emerald-500' :
                kpis.sumDeltaCompany > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}>
                {kpis.sumDeltaCompany >= 0 ? '+' : ''}R$ {kpis.sumDeltaCompany.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Card 2: Faturamento Total Frete Motorista */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-900/50 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-amber-500" />
                  Frete Motorista
                </p>
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50">
                  Atua x Trans
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Atua</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalDriverFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Transcunha</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalDriverFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
            <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-medium">Diferença (Δ):</span>
              <span className={`font-bold ${
                Math.abs(kpis.sumDeltaDriver) < 0.01 ? 'text-emerald-500' :
                kpis.sumDeltaDriver > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}>
                {kpis.sumDeltaDriver >= 0 ? '+' : ''}R$ {kpis.sumDeltaDriver.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Card 3: Peso Total Carregado */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-purple-200 dark:border-purple-900/50 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
                  <Scale className="w-3.5 h-3.5 text-purple-500" />
                  Peso Carregado
                </p>
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-900/50">
                  Atua x Trans
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Atua</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    {kpis.totalWeightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Transcunha</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    {kpis.totalWeightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t
                  </span>
                </div>
              </div>
            </div>
            <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-medium">Diferença (Δ):</span>
              <span className={`font-bold ${
                Math.abs(kpis.sumDeltaWeight) < 0.01 ? 'text-emerald-500' :
                kpis.sumDeltaWeight > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}>
                {kpis.sumDeltaWeight >= 0 ? '+' : ''}{kpis.sumDeltaWeight.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t
              </span>
            </div>
          </div>

          {/* Card 4: Conciliação Geral */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-900/50 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  Conciliação
                </p>
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/50">
                  {kpis.conciliatedPercent.toFixed(1)}% OK
                </span>
              </div>
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                    {kpis.conciliated}
                    <span className="text-xs font-normal text-slate-400 ml-1">/ {kpis.total} CT-es</span>
                  </span>
                </div>
                <div className="w-full bg-emerald-100 dark:bg-emerald-950/60 h-1.5 rounded-full mt-2 overflow-hidden">
                  <div className="bg-emerald-500 h-full rounded-full transition-all duration-500" style={{ width: `${kpis.conciliatedPercent}%` }} />
                </div>
              </div>
            </div>
            <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span className="text-rose-600 dark:text-rose-400 font-semibold">{kpis.divergent} div.</span>
              <span className="text-purple-600 dark:text-purple-400 font-semibold">{kpis.orphanAtua} órfãos</span>
              <span className="text-amber-600 dark:text-amber-400 font-semibold">{kpis.pendingAtua} pend.</span>
            </div>
          </div>

          {/* Card 5: Resultado Líquido (Diferença entre Sistemas: Transcunha x Atua) */}
          <div
            className="p-3.5 rounded-2xl bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-900/50 shadow-2xs flex flex-col justify-between"
            title="Comparativo entre o Lucro Real apurado no Transcunha e o Vl. Resultado do Atua TMS. A diferença reflete critérios distintos de cálculo entre os dois sistemas (ex: crédito de imposto federal no Atua, pagamentos por fora, GR e custos internos no Transcunha) — não representa prejuízo."
          >
            <div>
              <div className="flex items-center justify-between gap-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
                  <DollarSign className="w-3.5 h-3.5 text-indigo-500" />
                  Resultado Líquido
                </p>
                <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-900/50 whitespace-nowrap">
                  Dif. Sistemas
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl" title="Vl. Resultado total informado no relatório do Atua TMS">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Atua</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalNetProfitAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="bg-slate-50 dark:bg-slate-900/50 p-2 rounded-xl" title="Lucro Real total apurado no sistema Transcunha">
                  <span className="text-[9px] uppercase font-bold text-slate-400 block">Transcunha</span>
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate block">
                    R$ {kpis.totalNetProfitTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
            <div
              className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-1 text-[11px]"
              title="Diferença de cálculo entre Transcunha e Atua (Transcunha − Atua). Não indica prejuízo."
            >
              <span className="text-slate-400 font-medium truncate">Dif. Trans × Atua (Δ):</span>
              <span className={`font-bold whitespace-nowrap ${
                Math.abs(kpis.sumDeltaResult) < 0.01 ? 'text-emerald-500' :
                kpis.sumDeltaResult > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
              }`}>
                {kpis.sumDeltaResult >= 0 ? '+' : ''}R$ {kpis.sumDeltaResult.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* SEÇÃO DA AUDITORIA (EXIBIDA APENAS APÓS IMPORTAR O RELATÓRIO DO ATUA) */}
      {Boolean(atuaResult) && (
        <>
          {/* BARRA DE FILTROS E CONTROLES */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Busca Rápida */}
          <div className="relative min-w-[240px] flex-1 max-w-sm">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por Placa, CT-e, Motorista, Cliente ou ID..."
              className="w-full pl-9 pr-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Filtro por Período Padronizado */}
          <PeriodFilterBar
            variant="compact"
            includeAll
            value={periodFilter}
            onChange={handlePeriodChange}
            customStartDate={startDate}
            customEndDate={endDate}
            onCustomStartChange={(d) => { setPeriodFilter('personalizado'); setStartDate(d); }}
            onCustomEndChange={(d) => { setPeriodFilter('personalizado'); setEndDate(d); }}
            startDate={startDate || null}
            endDate={endDate || null}
          />

          {/* Tolerâncias Configuráveis */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Tolerância de Valores (R$) */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 font-medium">Tol. Valor:</span>
              <div className="relative">
                <span className="absolute left-2.5 top-1.5 text-[10px] text-slate-400 font-bold">R$</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={tolerance}
                  onChange={(e) => setTolerance(parseFloat(e.target.value) || 0)}
                  title="Tolerância para valores totais de frete, pedágio e impostos"
                  className="w-18 pl-7 pr-1.5 py-1.5 rounded-xl text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>

            {/* Tolerância de Tarifa (R$/ton) */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 font-medium">Tol. Tarifa:</span>
              <div className="relative">
                <span className="absolute left-2 top-1.5 text-[9px] text-slate-400 font-bold">R$/t</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={rateTolerance}
                  onChange={(e) => setRateTolerance(parseFloat(e.target.value) || 0)}
                  title="Tolerância para valor do frete por tonelada"
                  className="w-18 pl-7 pr-1.5 py-1.5 rounded-xl text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>

            {/* Tolerância de Peso (t) */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 font-medium">Tol. Peso:</span>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={weightTolerance}
                  onChange={(e) => setWeightTolerance(parseFloat(e.target.value) || 0)}
                  title="Tolerância para peso carregado em toneladas"
                  className="w-16 px-2 py-1.5 rounded-xl text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-center"
                />
                <span className="text-[10px] text-slate-400 font-bold ml-1">t</span>
              </div>
            </div>
          </div>

          {/* Alternador de Modo de Visualização */}
          <div className="flex items-center rounded-xl bg-slate-100 dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-700 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('side-by-side')}
              className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                viewMode === 'side-by-side'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Lado a Lado
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                viewMode === 'compact'
                  ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Diferenças (Δ)
            </button>
          </div>
        </div>

        {/* Linha 2 de Filtros Rápidos de Status */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-700/60">
          <span className="text-xs text-slate-400 font-bold mr-1">Filtrar por:</span>
          
          <button
            type="button"
            onClick={() => setFilterStatus('ALL')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
              filterStatus === 'ALL'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
            }`}
          >
            Todos ({reconciliationItems.length})
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('DIVERGENT')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
              filterStatus === 'DIVERGENT'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 border border-rose-200/50'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            Divergentes ({kpis.divergent})
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('CONCILIATED')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
              filterStatus === 'CONCILIATED'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 border border-emerald-200/50'
            }`}
          >
            <CheckCircle2 className="w-3 h-3" />
            Conciliados ({kpis.conciliated})
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('ORPHAN_ATUA')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
              filterStatus === 'ORPHAN_ATUA'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 border border-purple-200/50'
            }`}
          >
            <AlertCircle className="w-3 h-3" />
            Órfãos Atua ({kpis.orphanAtua})
          </button>

          <button
            type="button"
            onClick={() => setFilterStatus('PENDING_ATUA')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
              filterStatus === 'PENDING_ATUA'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 border border-amber-200/50'
            }`}
          >
            <HelpCircle className="w-3 h-3" />
            Pendentes Atua ({kpis.pendingAtua})
          </button>

          {kpis.similarCount > 0 && (
            <button
              type="button"
              onClick={() => setFilterStatus(filterStatus === 'SIMILAR' ? 'ALL' : 'SIMILAR')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                filterStatus === 'SIMILAR'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 border border-cyan-200/50'
              }`}
              title="Embarques órfãos no Atua e pendentes na Transcunha com forte probabilidade de desacordo de CT-e ou reemissão"
            >
              <RefreshCw className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
              Possível Desacordo ({kpis.similarCount})
            </button>
          )}

          {/* Filtro por Tipo de Divergência específica */}
          {kpis.divergent > 0 && (
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400 font-medium">Motivo de Divergência:</span>
              <select
                value={filterDivergenceType}
                onChange={(e) => setFilterDivergenceType(e.target.value)}
                className="px-2 py-1 rounded-lg text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-medium"
              >
                <option value="ALL">Todas as Divergências</option>
                <option value="CTE">Divergência Número de CT-e ({kpis.divergentCte})</option>
                <option value="FREIGHT_COMPANY">Divergência Frete Empresa ({kpis.divergentCompanyFreight})</option>
                <option value="FREIGHT_DRIVER">Divergência Frete Motorista ({kpis.divergentDriverFreight})</option>
                <option value="WEIGHT">Divergência Peso Toneladas ({kpis.divergentWeight})</option>
                <option value="ICMS">Divergência ICMS ({kpis.divergentIcms})</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* TABELA DE AUDITORIA COMPARATIVA */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden w-full">
        <div className="px-4 py-2 bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-bold text-slate-600 dark:text-slate-300">Identificação dos Valores na Comparação:</span>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-300">
              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-blue-100 dark:bg-blue-950/80 border border-blue-200 dark:border-blue-800">TR</span>
              Sistema Transcunha
            </span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 dark:bg-amber-950/80 border border-amber-200 dark:border-amber-800">AT</span>
              Sistema Atua TMS
            </span>
          </div>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-600 dark:text-slate-400 font-bold border-b dark:border-slate-700 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-2.5 px-3">Placa / Data</th>
                <th className="py-2.5 px-2">CT-e (Atua vs Trans)</th>
                <th className="py-2.5 px-2">Cliente / Trajeto</th>
                <th className="py-2.5 px-2 text-center">Status</th>
                <th className="py-2.5 px-2 text-right font-bold">Peso Carregado (t)</th>
                <th className="py-2.5 px-2 text-right">Frete Empr. (Tot & R$/t)</th>
                <th className="py-2.5 px-2 text-right">Frete Mot. (Tot & R$/t)</th>
                <th className="py-2.5 px-2 text-right">ICMS</th>
                <th className="py-2.5 px-3 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {filteredItems.length > 0 ? (
                filteredItems.map(item => {
                  const isExpanded = expandedItemId === item.id;

                  return (
                    <React.Fragment key={item.id}>
                      <tr className={`transition-colors ${
                        item.status === 'DIVERGENT' ? 'bg-rose-50/20 dark:bg-rose-950/10 hover:bg-rose-50/40 dark:hover:bg-rose-950/20' :
                        item.status === 'CONCILIATED' ? 'hover:bg-slate-50/60 dark:hover:bg-slate-700/30' :
                        item.status === 'ORPHAN_ATUA' ? 'bg-purple-50/30 dark:bg-purple-950/15 hover:bg-purple-50/50' :
                        'bg-amber-50/30 dark:bg-amber-950/15 hover:bg-amber-50/50'
                      }`}>
                        {/* 1. Placa / Data */}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="font-mono font-bold text-slate-900 dark:text-white text-xs">
                            {item.plate || '---'}
                          </span>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                            {item.date ? new Date(item.date + 'T00:00:00').toLocaleDateString('pt-BR') : '---'}
                          </p>
                          {item.shipmentId && (
                            <p className="text-[9px] font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                              ID: {item.shipmentId}
                            </p>
                          )}
                        </td>

                        {/* 2. CT-e (Atua vs Transcunha) */}
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] font-bold text-slate-400">Atua:</span>
                              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                {item.cteNumberAtua ? `CT-e ${item.cteNumberAtua}` : '---'}
                              </span>
                              {item.atuaUf && (
                                <span className="text-[8px] font-extrabold px-1 py-0.2 rounded bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600" title={`Filial Atua: ${item.atuaBranch || item.atuaUf}`}>
                                  [{item.atuaUf}]
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] font-bold text-slate-400">Trans:</span>
                              <span className={`font-mono font-bold ${
                                item.isCteDivergent ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'
                              }`}>
                                {item.cteNumberTrans ? `CT-e ${item.cteNumberTrans}` : 'S/ CT-e'}
                              </span>
                              {item.transUf && (
                                <span className="text-[8px] font-extrabold px-1 py-0.2 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800" title={`Filial Transcunha: ${item.transBranch || item.transUf}`}>
                                  [{item.transUf}]
                                </span>
                              )}
                              {item.isComplementary && (
                                <span className="text-[8px] font-black px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 border border-purple-200 dark:border-purple-700" title="CT-e de Complemento de Frete">
                                  Compl.
                                </span>
                              )}
                            </div>
                            {item.isCteDivergent && item.status !== 'ORPHAN_ATUA' && item.status !== 'PENDING_ATUA' && (
                              <span className="inline-block text-[8px] font-extrabold px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300">
                                CT-e Divergente
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 3. Cliente / Trajeto */}
                        <td className="py-2.5 px-2 max-w-[130px] sm:max-w-[220px] lg:max-w-[320px]">
                          <p className="font-semibold text-slate-900 dark:text-white truncate sm:overflow-visible sm:whitespace-normal" title={item.clientName}>
                            {item.clientName || '---'}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate sm:overflow-visible sm:whitespace-normal" title={`${item.origin} → ${item.destination}`}>
                            {item.origin || '---'} → {item.destination || '---'}
                          </p>
                        </td>

                        {/* 4. Status */}
                        <td className="py-2.5 px-2 text-center whitespace-nowrap">
                          {item.isInformedDisagreement ? (
                            <div className="flex flex-col items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedDisagreementItem(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black bg-purple-100 text-purple-900 dark:bg-purple-900/60 dark:text-purple-200 border border-purple-300 dark:border-purple-700 hover:bg-purple-200 transition-colors cursor-pointer shadow-xs"
                                title={`Desacordo Comercial Registrado: ${item.informedDisagreement?.reason}. Clique para gerenciar.`}
                              >
                                <FileWarning className="w-2.5 h-2.5 text-amber-500" />
                                Desacordo Comercial
                              </button>
                              {item.informedDisagreement?.substituteCte && (
                                <span className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400">
                                  Subst: CT-e {item.informedDisagreement.substituteCte}
                                </span>
                              )}
                            </div>
                          ) : item.status === 'CONCILIATED' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-2.5 h-2.5" /> 100% OK (Conciliado)
                            </span>
                          ) : item.status === 'DIVERGENT' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                              <AlertTriangle className="w-2.5 h-2.5" /> Divergente
                            </span>
                          ) : item.status === 'ORPHAN_ATUA' ? (
                            <div className="flex flex-col items-center gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800" title="Consta no Atua mas placa/data não foi encontrada no Transcunha">
                                <AlertCircle className="w-2.5 h-2.5" /> Órfão Atua
                              </span>
                              {item.similarMatch && item.similarMatch.similarityScore >= 60 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedItemId(item.id)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-black bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-300 hover:bg-cyan-200 transition-colors cursor-pointer shadow-xs"
                                  title={item.similarMatch.similarityReasons.join(' • ')}
                                >
                                  <span>🔄 Desacordo? ({item.similarMatch.similarityScore}%)</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800" title="Cadastrado no Transcunha mas ausente no Atua">
                                <HelpCircle className="w-2.5 h-2.5" /> Pendente Atua
                              </span>
                              {item.similarMatch && item.similarMatch.similarityScore >= 60 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedItemId(item.id)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[8.5px] font-black bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-300 hover:bg-cyan-200 transition-colors cursor-pointer shadow-xs"
                                  title={item.similarMatch.similarityReasons.join(' • ')}
                                >
                                  <span>🔄 Desacordo? ({item.similarMatch.similarityScore}%)</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 5. Peso Carregado em Toneladas */}
                        <td className="py-2.5 px-2 text-right font-mono whitespace-nowrap">
                          {item.isComplementary ? (
                            <div className="space-y-0.5 text-right">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-[9px] font-bold">
                                Não aplicável
                              </span>
                              <p className="text-[8.5px] font-semibold text-purple-600 dark:text-purple-400 font-sans">
                                CT-e Complementar
                              </p>
                            </div>
                          ) : (
                            <>
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-end gap-1" title="Sistema Transcunha">
                                  <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">TR</span>
                                  <span className="font-bold text-blue-700 dark:text-blue-300">
                                    {item.transcunha ? `${item.transcunha.weight.toFixed(2)} t` : '---'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-end gap-1" title="Sistema Atua TMS">
                                  <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">AT</span>
                                  <span className="font-bold text-amber-700 dark:text-amber-300">
                                    {item.atua ? `${item.atua.weight.toFixed(2)} t` : '---'}
                                  </span>
                                </div>
                              </div>
                              {item.isWeightDivergent ? (
                                <p className="text-[9px] font-bold text-rose-600">
                                  Δ {item.delta.weight > 0 ? '+' : ''}{item.delta.weight.toFixed(2)} t
                                </p>
                              ) : item.manualOverride?.fields?.weight ? (
                                <p className="text-[8.5px] font-bold text-indigo-600 dark:text-indigo-400">
                                  ✓ Replicado
                                </p>
                              ) : null}
                            </>
                          )}
                        </td>

                        {/* 6. Frete Empresa (Total e R$/ton) */}
                        <td className="py-2.5 px-2 text-right font-mono whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1" title="Sistema Transcunha">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">TR</span>
                              <span className="font-bold text-blue-700 dark:text-blue-300">
                                R$ {(item.transcunha?.companyFreight ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                              {!item.isComplementary && item.transcunha?.companyRatePerTon ? (
                                <span className="text-[9px] text-blue-500/80 dark:text-blue-400/80">
                                  ({item.transcunha.companyRatePerTon.toFixed(2)}/t)
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center justify-end gap-1" title="Sistema Atua TMS">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">AT</span>
                              <span className="font-bold text-amber-700 dark:text-amber-300">
                                R$ {(item.atua?.companyFreight ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                              {!item.isComplementary && item.atua?.companyRatePerTon ? (
                                <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80">
                                  ({item.atua.companyRatePerTon.toFixed(2)}/t)
                                </span>
                              ) : null}
                            </div>
                            {item.isComplementary && (
                              <span className="text-[8.5px] font-semibold text-purple-600 dark:text-purple-400 block">
                                Complementar (Valor Fixo)
                              </span>
                            )}
                          </div>
                          {(item.isCompanyFreightDivergent || item.isCompanyRateDivergent) ? (
                            <p className="text-[9px] font-bold text-rose-600">
                              {item.isCompanyFreightDivergent && `Δ Tot: R$ ${item.delta.companyFreight.toFixed(2)} `}
                              {item.isCompanyRateDivergent && `| Δ Tar: R$ ${item.delta.companyRatePerTon.toFixed(2)}/t`}
                            </p>
                          ) : item.isCompanyFreightReconciledByToll ? (
                            <p className="text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                              ✓ Conciliado c/ Pedágio
                            </p>
                          ) : item.isComplementary ? (
                            <p className="text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                              ✓ Frete Total Conciliado
                            </p>
                          ) : null}
                        </td>

                        {/* 7. Frete Motorista (Total e R$/ton) */}
                        <td className="py-2.5 px-2 text-right font-mono whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1" title="Sistema Transcunha">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">TR</span>
                              <span className="font-bold text-blue-700 dark:text-blue-300">
                                R$ {(item.transcunha?.driverFreight ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                              {!item.isComplementary && item.transcunha?.driverRatePerTon ? (
                                <span className="text-[9px] text-blue-500/80 dark:text-blue-400/80">
                                  ({item.transcunha.driverRatePerTon.toFixed(2)}/t)
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center justify-end gap-1" title="Sistema Atua TMS">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">AT</span>
                              <span className="font-bold text-amber-700 dark:text-amber-300">
                                R$ {(item.atua?.driverFreight ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                              {!item.isComplementary && item.atua?.driverRatePerTon ? (
                                <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80">
                                  ({item.atua.driverRatePerTon.toFixed(2)}/t)
                                </span>
                              ) : null}
                            </div>
                            {item.isComplementary && (
                              <span className="text-[8.5px] font-semibold text-purple-600 dark:text-purple-400 block">
                                Complementar (Valor Fixo)
                              </span>
                            )}
                            {(item.transcunha?.offSystemDriverPayment || 0) > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOffSystemEditItem(item);
                                  setOffSystemInputVal(String(item.transcunha?.offSystemDriverPayment || 0).replace('.', ','));
                                  setOffSystemInputNote(item.transcunha?.offSystemDriverPaymentNote || '');
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-100 hover:bg-teal-200 text-teal-900 dark:bg-teal-950/70 dark:hover:bg-teal-900/70 dark:text-teal-200 border border-teal-300 dark:border-teal-700 text-[8.5px] font-black transition-colors cursor-pointer"
                                title={item.transcunha?.offSystemDriverPaymentNote || 'Valor pago ao motorista por fora do Atua (clique para editar)'}
                              >
                                <DollarSign className="w-2.5 h-2.5" />
                                Pago por Fora: R$ {(item.transcunha?.offSystemDriverPayment || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </button>
                            )}
                          </div>
                          {(item.isDriverFreightDivergent || item.isDriverRateDivergent) ? (
                            <div className="space-y-1 mt-0.5">
                              <p className="text-[9px] font-bold text-rose-600">
                                {item.isDriverFreightDivergent && `Δ Tot: R$ ${item.delta.driverFreight.toFixed(2)} `}
                                {item.isDriverRateDivergent && `| Δ Tar: R$ ${item.delta.driverRatePerTon.toFixed(2)}/t`}
                              </p>
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {item.transcunha && item.atua && item.atua.driverFreight === 0 && item.transcunha.driverFreight > 0 && item.shipment && (
                                  <button
                                    type="button"
                                    disabled={isSavingOffSystem}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleMoveToOffSystemPayment(item);
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-600 hover:bg-teal-700 text-white text-[8.5px] font-bold transition-colors cursor-pointer"
                                    title="Mover este frete para o campo independente 'Valor Pago por Fora (Fora do Atua)' e zerar o Frete Mot. Atua"
                                  >
                                    <DollarSign className="w-2.5 h-2.5" />
                                    Mover p/ Pago por Fora
                                  </button>
                                )}
                                {item.transcunha && item.atua && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReplicateField(item, 'driverFreight', 'atua');
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[8.5px] font-bold transition-colors cursor-pointer"
                                    title="Copiar valor pago no Transcunha para o Atua TMS e conciliar"
                                  >
                                    <Copy className="w-2.5 h-2.5" />
                                    Replicar TR → AT
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : item.manualOverride?.fields?.driverFreight ? (
                            <p className="text-[9px] font-bold text-indigo-600 dark:text-indigo-400">
                              ✓ Replicado Manualmente
                            </p>
                          ) : item.isDriverFreightReconciledByToll ? (
                            <p className="text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                              ✓ Conciliado c/ Pedágio
                            </p>
                          ) : item.isComplementary ? (
                            <p className="text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                              ✓ Frete Total Conciliado
                            </p>
                          ) : null}
                        </td>

                        {/* 8. ICMS */}
                        <td className="py-2.5 px-2 text-right font-mono whitespace-nowrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-end gap-1" title="Sistema Transcunha">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">TR</span>
                              <span className="font-bold text-blue-700 dark:text-blue-300">
                                R$ {(item.transcunha?.icms ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                            </div>
                            <div className="flex items-center justify-end gap-1" title="Sistema Atua TMS">
                              <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">AT</span>
                              <span className="font-bold text-amber-700 dark:text-amber-300">
                                R$ {(item.atua?.icms ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>
                          {item.isIcmsDivergent && (
                            <p className="text-[9px] font-bold text-rose-600">
                              Δ R$ {item.delta.icms.toFixed(2)}
                            </p>
                          )}
                        </td>

                        {/* 10. Ações */}
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                              className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
                              title="Expandir auditoria dos 6 pilares"
                            >
                              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>

                            {item.shipment && onOpenShipmentDetail && (
                              <button
                                type="button"
                                onClick={() => onOpenShipmentDetail(item.shipment!)}
                                className="p-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 transition-colors cursor-pointer"
                                title="Abrir dados do embarque no Transcunha"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* LINHA EXPANDIDA COM AUDITORIA DETALHADA DOS 6 PILARES */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90 dark:bg-slate-900/80 text-xs">
                          <td colSpan={10} className="p-4 border-l-4 border-l-indigo-500">
                            <div className="space-y-4">
                              {/* Título e Identificação */}
                              <div className="flex flex-wrap items-center justify-between border-b dark:border-slate-700 pb-2 gap-2">
                                <div className="flex items-center gap-2">
                                  <FileText className="w-4 h-4 text-indigo-600" />
                                  <span className="font-bold text-slate-800 dark:text-slate-100">
                                    Auditoria Detalhada de Valores: Placa {item.plate} ({item.date || 's/ data'})
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDisagreementItem(item)}
                                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer ${
                                      item.isInformedDisagreement
                                        ? 'bg-purple-700 hover:bg-purple-800 text-white'
                                        : 'bg-slate-200 hover:bg-purple-100 text-slate-800 dark:bg-slate-700 dark:hover:bg-purple-900/50 dark:text-slate-100'
                                    }`}
                                  >
                                    <FileWarning className="w-3.5 h-3.5 text-amber-400" />
                                    {item.isInformedDisagreement ? 'Gerenciar Desacordo Comercial' : 'Informar Desacordo Comercial'}
                                  </button>
                                  <div className="text-[11px] text-slate-500 flex items-center gap-3">
                                    <span>ID Embarque: <strong>{item.shipmentId || '---'}</strong></span>
                                    <span>Motorista: <strong>{item.driverName || '---'}</strong></span>
                                    <span>Cliente: <strong>{item.clientName || '---'}</strong></span>
                                  </div>
                                </div>
                              </div>

                              {/* BANNER DE DESACORDO COMERCIAL FORMALIZADO */}
                              {item.isInformedDisagreement && item.informedDisagreement && (
                                <div className="p-3.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800">
                                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                                    <div className="flex items-center gap-2">
                                      <FileWarning className="w-4 h-4 text-purple-700 dark:text-purple-300" />
                                      <span className="font-bold text-xs text-purple-950 dark:text-purple-100">
                                        Desacordo Comercial Formalizado no Sistema
                                      </span>
                                    </div>
                                    <span className="text-[10px] text-purple-700 dark:text-purple-300 font-medium">
                                      Informado em {new Date(item.informedDisagreement.informedAt).toLocaleDateString('pt-BR')} por {item.informedDisagreement.informedBy || 'Usuário'}
                                    </span>
                                  </div>
                                  <div className="text-xs text-purple-900 dark:text-purple-200 space-y-1">
                                    <p><strong>Motivo:</strong> {item.informedDisagreement.reason}</p>
                                    {item.informedDisagreement.substituteCte && (
                                      <p><strong>CT-e Substituto / Reemitido:</strong> CT-e {item.informedDisagreement.substituteCte}</p>
                                    )}
                                    {item.informedDisagreement.notes && (
                                      <p><strong>Observações:</strong> {item.informedDisagreement.notes}</p>
                                    )}
                                    <p className="text-[10.5px] text-purple-700 dark:text-purple-400 italic pt-1">
                                      ✓ Este CT-e não gera pendência financeira de frete ou pedágio pois foi contestado comercialmente.
                                    </p>
                                  </div>
                                </div>
                              )}

                              {/* ALERTA DE SEMELHANÇA HEURÍSTICA / POSSÍVEL DESACORDO DE CT-E */}
                              {item.similarMatch && (
                                <div className="p-3.5 rounded-xl bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 dark:border-cyan-800">
                                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                    <div className="flex items-center gap-2">
                                      <RefreshCw className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                                      <span className="font-bold text-xs text-cyan-950 dark:text-cyan-100">
                                        Detecção de Desacordo Comercial / CT-e Reemitido no Atua
                                      </span>
                                    </div>
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-cyan-600 text-white shadow-xs">
                                      {item.similarMatch.similarityScore}% de Correspondência
                                    </span>
                                  </div>

                                  <p className="text-[11px] text-cyan-900 dark:text-cyan-200 mb-2 leading-relaxed">
                                    {item.status === 'ORPHAN_ATUA' ? (
                                      <>
                                        Este CT-e <strong>{item.cteNumberAtua}</strong> do Atua possui dados idênticos/semelhantes ao embarque registrado no Transcunha (Placa <strong>{item.similarMatch.targetPlate}</strong>, CT-e anterior: <strong>{item.similarMatch.targetCte || 'S/ CT-e'}</strong>, Data: <strong>{item.similarMatch.targetDate ? new Date(item.similarMatch.targetDate + 'T00:00:00').toLocaleDateString('pt-BR') : 's/ data'}</strong>).
                                        Isso indica que o CT-e original sofreu desacordo comercial ou cancelamento e foi gerado um novo CT-e na plataforma Atua que não foi atualizado no Transcunha.
                                      </>
                                    ) : (
                                      <>
                                        Este embarque na Transcunha (Placa <strong>{item.plate}</strong>, CT-e: <strong>{item.cteNumberTrans || 'S/ CT-e'}</strong>) foi cruzado com o CT-e <strong>{item.similarMatch.targetCte}</strong> constante no relatório do Atua (Placa <strong>{item.similarMatch.targetPlate}</strong>, Data Atua: <strong>{item.similarMatch.targetDate ? new Date(item.similarMatch.targetDate + 'T00:00:00').toLocaleDateString('pt-BR') : 's/ data'}</strong>).
                                        Forte probabilidade de nova numeração gerada no Atua por motivo de desacordo.
                                      </>
                                    )}
                                  </p>

                                  <div className="bg-white/80 dark:bg-slate-900/60 rounded-lg p-2.5 border border-cyan-200/60 dark:border-cyan-800/60">
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-800 dark:text-cyan-300 mb-1">
                                      Evidências do Cruzamento de Dados:
                                    </p>
                                    <ul className="list-disc list-inside text-[11px] text-slate-700 dark:text-slate-300 space-y-0.5">
                                      {item.similarMatch.similarityReasons.map((reason, idx) => (
                                        <li key={idx} className="font-medium">{reason}</li>
                                      ))}
                                    </ul>
                                  </div>
                                </div>
                              )}

                              {/* Grid dos 6 Pilares de Auditoria */}
                              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                                {/* 1. CT-e */}
                                <div className={`p-2.5 rounded-xl border ${item.isCteDivergent ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                                  <p className="text-[9px] uppercase font-bold text-slate-400">1. CT-e</p>
                                  <p className="text-[11px] font-mono mt-1">
                                    <span className="text-slate-500">Atua:</span> <strong>{item.cteNumberAtua ? `CT-e ${item.cteNumberAtua}` : '---'}</strong>
                                  </p>
                                  <p className="text-[11px] font-mono">
                                    <span className="text-slate-500">Trans:</span> <strong>{item.cteNumberTrans ? `CT-e ${item.cteNumberTrans}` : 'S/ CT-e'}</strong>
                                  </p>
                                  <p className={`text-[10px] font-bold mt-1 ${item.isCteDivergent ? 'text-rose-600' : 'text-emerald-600'}`}>
                                    {item.isCteDivergent ? '⚠️ Divergente' : '✓ Confere'}
                                  </p>
                                </div>

                                {/* 2. Frete Empresa */}
                                <div className={`p-2.5 rounded-xl border ${(item.isCompanyFreightDivergent || item.isCompanyRateDivergent) ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                                  <p className="text-[9px] uppercase font-bold text-slate-400 mb-1">2. Frete Empresa</p>
                                  <div className="px-1.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/50 text-[10px] font-mono">
                                    <span className="font-sans font-black text-[9px] text-blue-700 dark:text-blue-300 uppercase block">Transcunha</span>
                                    <span className="font-bold text-blue-900 dark:text-blue-100">R$ {item.transcunha?.companyFreight.toFixed(2) || '0.00'}</span>
                                    {!item.isComplementary && (
                                      <span className="text-[9px] text-blue-600/80 dark:text-blue-400/80 font-sans block">({item.transcunha?.companyRatePerTon.toFixed(2) || '0.00'}/t)</span>
                                    )}
                                  </div>
                                  <div className="px-1.5 py-1 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/50 text-[10px] font-mono mt-1">
                                    <span className="font-sans font-black text-[9px] text-amber-700 dark:text-amber-300 uppercase block">Atua TMS</span>
                                    <span className="font-bold text-amber-900 dark:text-amber-100">R$ {item.atua?.companyFreight.toFixed(2) || '0.00'}</span>
                                    {!item.isComplementary && (
                                      <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80 font-sans block">({item.atua?.companyRatePerTon.toFixed(2) || '0.00'}/t)</span>
                                    )}
                                  </div>
                                  <p className={`text-[10px] font-bold mt-1.5 ${(item.isCompanyFreightDivergent || item.isCompanyRateDivergent) ? 'text-rose-600' : 'text-emerald-600'}`}>
                                    {(item.isCompanyFreightDivergent || item.isCompanyRateDivergent) 
                                      ? `Δ R$ ${item.delta.companyFreight.toFixed(2)}` 
                                      : item.manualOverride?.fields?.companyFreight
                                        ? '✓ Replicado Manualmente'
                                        : item.isCompanyFreightReconciledByToll 
                                          ? '✓ Conciliado c/ Pedágio' 
                                          : item.isComplementary
                                            ? '✓ Frete Total Conciliado'
                                            : '✓ Confere'}
                                  </p>
                                  {item.transcunha && item.atua && (item.isCompanyFreightDivergent || item.isCompanyRateDivergent || item.manualOverride?.fields?.companyFreight) && (
                                    <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'companyFreight', 'atua')}
                                        className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar valor do Transcunha para o Atua"
                                      >
                                        TR → AT
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'companyFreight', 'transcunha')}
                                        className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar valor do Atua para o Transcunha"
                                      >
                                        AT → TR
                                      </button>
                                      {item.manualOverride?.fields?.companyFreight && (
                                        <button
                                          type="button"
                                          onClick={() => handleResetOverrideField(item.id, 'companyFreight')}
                                          className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-[9px] font-bold cursor-pointer inline-flex items-center gap-0.5"
                                          title="Desfazer ajuste manual"
                                        >
                                          <RotateCcw className="w-2.5 h-2.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* 3. Frete Motorista */}
                                <div className={`p-2.5 rounded-xl border ${(item.isDriverFreightDivergent || item.isDriverRateDivergent) ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                                  <p className="text-[9px] uppercase font-bold text-slate-400 mb-1">3. Frete Motorista</p>
                                  <div className="px-1.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/50 text-[10px] font-mono">
                                    <span className="font-sans font-black text-[9px] text-blue-700 dark:text-blue-300 uppercase block">Transcunha</span>
                                    <span className="font-bold text-blue-900 dark:text-blue-100">R$ {item.transcunha?.driverFreight.toFixed(2) || '0.00'}</span>
                                    {!item.isComplementary && (
                                      <span className="text-[9px] text-blue-600/80 dark:text-blue-400/80 font-sans block">({item.transcunha?.driverRatePerTon.toFixed(2) || '0.00'}/t)</span>
                                    )}
                                  </div>
                                  <div className="px-1.5 py-1 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/50 text-[10px] font-mono mt-1">
                                    <span className="font-sans font-black text-[9px] text-amber-700 dark:text-amber-300 uppercase block">Atua TMS</span>
                                    <span className="font-bold text-amber-900 dark:text-amber-100">R$ {item.atua?.driverFreight.toFixed(2) || '0.00'}</span>
                                    {!item.isComplementary && (
                                      <span className="text-[9px] text-amber-600/80 dark:text-amber-400/80 font-sans block">({item.atua?.driverRatePerTon.toFixed(2) || '0.00'}/t)</span>
                                    )}
                                  </div>
                                  <p className={`text-[10px] font-bold mt-1.5 ${(item.isDriverFreightDivergent || item.isDriverRateDivergent) ? 'text-rose-600' : 'text-emerald-600'}`}>
                                    {(item.isDriverFreightDivergent || item.isDriverRateDivergent) 
                                      ? `Δ R$ ${item.delta.driverFreight.toFixed(2)}` 
                                      : item.manualOverride?.fields?.driverFreight
                                        ? '✓ Replicado Manualmente'
                                        : item.isDriverFreightReconciledByToll 
                                          ? '✓ Conciliado c/ Pedágio' 
                                          : item.isComplementary
                                            ? '✓ Frete Total Conciliado'
                                            : '✓ Confere'}
                                  </p>
                                  {item.transcunha && item.atua && (item.isDriverFreightDivergent || item.isDriverRateDivergent || item.manualOverride?.fields?.driverFreight) && (
                                    <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'driverFreight', 'atua')}
                                        className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar valor pago no Transcunha para o Atua"
                                      >
                                        TR → AT
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'driverFreight', 'transcunha')}
                                        className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar valor do Atua para o Transcunha"
                                      >
                                        AT → TR
                                      </button>
                                      {item.manualOverride?.fields?.driverFreight && (
                                        <button
                                          type="button"
                                          onClick={() => handleResetOverrideField(item.id, 'driverFreight')}
                                          className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-[9px] font-bold cursor-pointer inline-flex items-center gap-0.5"
                                          title="Desfazer ajuste manual"
                                        >
                                          <RotateCcw className="w-2.5 h-2.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* 4. Peso Toneladas */}
                                <div className={`p-2.5 rounded-xl border ${item.isWeightDivergent ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                                  <p className="text-[9px] uppercase font-bold text-slate-400 mb-1">4. Peso (t)</p>
                                  {item.isComplementary ? (
                                    <div className="px-2 py-2.5 rounded-lg bg-purple-50/80 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-800/60 text-center">
                                      <p className="text-[10px] font-bold text-purple-700 dark:text-purple-300">Não aplicável</p>
                                      <p className="text-[9px] text-purple-600 dark:text-purple-400 mt-0.5">CT-e Complementar (sem comparação de tonelagem)</p>
                                    </div>
                                  ) : (
                                    <>
                                      <div className="px-1.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/50 text-[10px] font-mono">
                                        <span className="font-sans font-black text-[9px] text-blue-700 dark:text-blue-300 uppercase block">Transcunha</span>
                                        <span className="font-bold text-blue-900 dark:text-blue-100">{item.transcunha?.weight.toFixed(2) || '0.00'} t</span>
                                      </div>
                                      <div className="px-1.5 py-1 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/50 text-[10px] font-mono mt-1">
                                        <span className="font-sans font-black text-[9px] text-amber-700 dark:text-amber-300 uppercase block">Atua TMS</span>
                                        <span className="font-bold text-amber-900 dark:text-amber-100">{item.atua?.weight.toFixed(2) || '0.00'} t</span>
                                      </div>
                                      <p className={`text-[10px] font-bold mt-1.5 ${item.isWeightDivergent ? 'text-rose-600' : 'text-emerald-600'}`}>
                                        {item.isWeightDivergent 
                                          ? `Δ ${item.delta.weight.toFixed(2)} t` 
                                          : item.manualOverride?.fields?.weight
                                            ? '✓ Replicado Manualmente'
                                            : '✓ Confere'}
                                      </p>
                                      {item.transcunha && item.atua && (item.isWeightDivergent || item.manualOverride?.fields?.weight) && (
                                        <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                                          <button
                                            type="button"
                                            onClick={() => handleReplicateField(item, 'weight', 'atua')}
                                            className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold cursor-pointer"
                                            title="Replicar peso do Transcunha para o Atua"
                                          >
                                            TR → AT
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleReplicateField(item, 'weight', 'transcunha')}
                                            className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-bold cursor-pointer"
                                            title="Replicar peso do Atua para o Transcunha"
                                          >
                                            AT → TR
                                          </button>
                                          {item.manualOverride?.fields?.weight && (
                                            <button
                                              type="button"
                                              onClick={() => handleResetOverrideField(item.id, 'weight')}
                                              className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-[9px] font-bold cursor-pointer inline-flex items-center gap-0.5"
                                              title="Desfazer ajuste manual"
                                            >
                                              <RotateCcw className="w-2.5 h-2.5" />
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>

                                {/* 5. ICMS */}
                                <div className={`p-2.5 rounded-xl border ${item.isIcmsDivergent ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                                  <p className="text-[9px] uppercase font-bold text-slate-400 mb-1">5. ICMS</p>
                                  <div className="px-1.5 py-1 rounded-lg bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-800/50 text-[10px] font-mono">
                                    <span className="font-sans font-black text-[9px] text-blue-700 dark:text-blue-300 uppercase block">Transcunha</span>
                                    <span className="font-bold text-blue-900 dark:text-blue-100">R$ {item.transcunha?.icms.toFixed(2) || '0.00'}</span>
                                  </div>
                                  <div className="px-1.5 py-1 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/50 text-[10px] font-mono mt-1">
                                    <span className="font-sans font-black text-[9px] text-amber-700 dark:text-amber-300 uppercase block">Atua TMS</span>
                                    <span className="font-bold text-amber-900 dark:text-amber-100">R$ {item.atua?.icms.toFixed(2) || '0.00'}</span>
                                  </div>
                                  <p className={`text-[10px] font-bold mt-1.5 ${item.isIcmsDivergent ? 'text-rose-600' : 'text-emerald-600'}`}>
                                    {item.isIcmsDivergent 
                                      ? `Δ R$ ${item.delta.icms.toFixed(2)}` 
                                      : item.manualOverride?.fields?.icms 
                                        ? '✓ Replicado Manualmente' 
                                        : '✓ Confere'}
                                  </p>
                                  {item.transcunha && item.atua && (item.isIcmsDivergent || item.manualOverride?.fields?.icms) && (
                                    <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'icms', 'atua')}
                                        className="px-1.5 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar ICMS do Transcunha para o Atua"
                                      >
                                        TR → AT
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleReplicateField(item, 'icms', 'transcunha')}
                                        className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[9px] font-bold cursor-pointer"
                                        title="Replicar ICMS do Atua para o Transcunha"
                                      >
                                        AT → TR
                                      </button>
                                      {item.manualOverride?.fields?.icms && (
                                        <button
                                          type="button"
                                          onClick={() => handleResetOverrideField(item.id, 'icms')}
                                          className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-[9px] font-bold cursor-pointer inline-flex items-center gap-0.5"
                                          title="Desfazer ajuste manual"
                                        >
                                          <RotateCcw className="w-2.5 h-2.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Diagnóstico Geral e Apontamentos */}
                              <div className="p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                                <p className="font-bold text-slate-800 dark:text-slate-200 text-xs mb-1.5 flex items-center gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 text-indigo-500" />
                                  Apontamentos e Diagnóstico da Auditoria
                                </p>
                                {item.divergenceReasons.length > 0 ? (
                                  <ul className="list-disc list-inside text-[11px] text-rose-600 dark:text-rose-400 space-y-1 font-medium">
                                    {item.divergenceReasons.map((reason, rIdx) => (
                                      <li key={rIdx}>{reason}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" />
                                    Conformidade absoluta: Placa, CT-e, Frete Empresa, Frete Motorista, Peso e ICMS coincidem dentro das tolerâncias.
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    <Scale className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    Nenhum registro encontrado para os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {/* MODAL PARA COLAR TEXTO MANUALMENTE */}
      {isPasteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 max-w-2xl w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b dark:border-slate-700 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-5 h-5 text-indigo-600" />
                Colar Texto do Relatório do Atua TMS
              </h3>
              <button
                type="button"
                onClick={() => setIsPasteModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Copie as linhas do <strong>"Relatório Detalhado do CTRC"</strong> diretamente do leitor de PDF ou página web e cole no campo abaixo. O leitor decodificará automaticamente o número do CT-e, placa, frete empresa, frete motorista, pedágio e impostos.
            </p>

            <textarea
              rows={8}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Cole aqui o texto copiado do relatório..."
              className="w-full p-3 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsPasteModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleProcessPaste}
                disabled={!pasteText.trim()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-md disabled:opacity-50 cursor-pointer"
              >
                Processar Texto
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE FECHAMENTO DE CONCILIAÇÃO */}
      {isClosureModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b dark:border-slate-700 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Lock className="w-5 h-5 text-emerald-600" />
                Fechar e Registrar Conciliação Atua TMS
              </h3>
              <button
                type="button"
                onClick={() => setIsClosureModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                <p className="text-[10px] font-bold uppercase text-slate-400">Total Auditado</p>
                <p className="text-lg font-black text-slate-900 dark:text-white">{kpis.total}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <p className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Conciliados</p>
                <p className="text-lg font-black text-emerald-700 dark:text-emerald-300">{kpis.conciliated}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                <p className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400">Replicados Man.</p>
                <p className="text-lg font-black text-indigo-700 dark:text-indigo-300">
                  {reconciliationItems.filter(i => i.hasManualAdjustment).length}
                </p>
              </div>
              <div className={`p-2.5 rounded-xl border ${kpis.divergent > 0 ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800' : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700'}`}>
                <p className={`text-[10px] font-bold uppercase ${kpis.divergent > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'}`}>Divergentes</p>
                <p className={`text-lg font-black ${kpis.divergent > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-700 dark:text-slate-300'}`}>{kpis.divergent}</p>
              </div>
            </div>

            {kpis.divergent > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Ainda existem {kpis.divergent} registro(s) com divergência aberta.</p>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    Você pode replicar os valores manualmente antes de fechar ou registrar o fechamento mesmo assim informando uma observação abaixo.
                  </p>
                </div>
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Responsável pelo Fechamento:</span>
                <span className="font-bold text-slate-900 dark:text-white">{currentUser?.name || 'Operador'} ({String(currentUser?.profile || 'Operador')})</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Período Auditado:</span>
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                  {activeStartDate || 'Início'} até {activeEndDate || 'Fim'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Frete Empresa (TR vs AT):</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  R$ {kpis.totalCompanyFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} vs R$ {kpis.totalCompanyFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Frete Motorista (TR vs AT):</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  R$ {kpis.totalDriverFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} vs R$ {kpis.totalDriverFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {reconciliationItems.some(i => i.hasManualAdjustment) && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Replicações Manuais Aplicadas ({reconciliationItems.filter(i => i.hasManualAdjustment).length} CT-es):
                </p>
                <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y dark:divide-slate-700 text-[11px]">
                  {reconciliationItems.filter(i => i.hasManualAdjustment).map(item => (
                    <div key={item.id} className="p-2 flex items-center justify-between bg-white dark:bg-slate-900/50">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">CT-e {item.cteNumber}</span>
                        <span className="text-slate-400 ml-2">({item.plate})</span>
                      </div>
                      <div className="text-right text-indigo-600 dark:text-indigo-400 font-semibold">
                        {Object.entries(item.manualOverride?.fields || {}).map(([fKey, fVal]) => (
                          <span key={fKey} className="ml-2">
                            {fVal?.sourceLabel}: {fKey === 'weight' ? `${fVal?.value.toFixed(2)} t` : `R$ ${fVal?.value.toFixed(2)}`}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Observações / Justificativa do Fechamento (opcional)
              </label>
              <textarea
                rows={3}
                value={closureNotes}
                onChange={(e) => setClosureNotes(e.target.value)}
                placeholder="Ex: Pagamento avulso do CT-e complementar replicado manualmente; conciliação validada."
                className="w-full p-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t dark:border-slate-700">
              <button
                type="button"
                onClick={() => setIsClosureModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmClosure}
                disabled={isSavingClosure}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-md flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSavingClosure ? 'Salvando...' : 'Confirmar Fechamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE HISTÓRICO DE FECHAMENTOS DE CONCILIAÇÃO */}
      {isHistoryModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 max-w-4xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b dark:border-slate-700 pb-3 shrink-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <History className="w-5 h-5 text-indigo-600" />
                Histórico de Fechamentos de Conciliação ({closureHistory.length})
              </h3>
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 pr-1 flex-1">
              {closureHistory.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm">
                  <History className="w-10 h-10 mx-auto mb-2 opacity-30" />
                  Nenhum fechamento de conciliação registrado até o momento.
                </div>
              ) : (
                closureHistory.map(rec => {
                  const isExp = expandedClosureId === rec.id;
                  return (
                    <div key={rec.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/50 overflow-hidden">
                      <div
                        onClick={() => setExpandedClosureId(isExp ? null : rec.id)}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                              <Lock className="w-3 h-3" />
                              Fechamento Validado
                            </span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {new Date(rec.closedAt).toLocaleString('pt-BR')}
                            </span>
                            <span className="text-xs text-slate-500">
                              por <strong className="text-slate-800 dark:text-slate-200">{rec.closedByUserName}</strong> ({rec.closedByProfile})
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Arquivo: <strong className="text-slate-700 dark:text-slate-300">{rec.atuaFileName}</strong>
                            {(rec.periodStart || rec.periodEnd) && ` • Período: ${rec.periodStart || '---'} a ${rec.periodEnd || '---'}`}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                            {rec.conciliatedCount}/{rec.totalItems} Conciliados
                          </span>
                          {rec.manualAdjustmentsCount > 0 && (
                            <span className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">
                              {rec.manualAdjustmentsCount} Replicação(ões)
                            </span>
                          )}
                          {isExp ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                        </div>
                      </div>

                      {isExp && (
                        <div className="p-3.5 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-3 text-xs">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
                              <span className="text-slate-400 block">Divergentes restantes</span>
                              <strong className="text-slate-800 dark:text-slate-200">{rec.divergentCount}</strong>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
                              <span className="text-slate-400 block">Desacordos</span>
                              <strong className="text-slate-800 dark:text-slate-200">{rec.disagreementCount}</strong>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
                              <span className="text-slate-400 block">Frete Empresa (TR / AT)</span>
                              <strong className="text-slate-800 dark:text-slate-200">
                                R$ {rec.totalCompanyFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} / R$ {rec.totalCompanyFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </strong>
                            </div>
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
                              <span className="text-slate-400 block">Frete Motorista (TR / AT)</span>
                              <strong className="text-slate-800 dark:text-slate-200">
                                R$ {rec.totalDriverFreightTrans.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} / R$ {rec.totalDriverFreightAtua.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                              </strong>
                            </div>
                          </div>

                          {rec.notes && (
                            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-0.5">Observações</span>
                              <p className="text-slate-700 dark:text-slate-300">{rec.notes}</p>
                            </div>
                          )}

                          {rec.manualAdjustments.length > 0 && (
                            <div>
                              <p className="text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Detalhamento das Replicações Manuais:
                              </p>
                              <div className="rounded-lg border border-slate-200 dark:border-slate-700 divide-y dark:divide-slate-700 text-[11px]">
                                {rec.manualAdjustments.map((adj, idx) => (
                                  <div key={idx} className="p-2 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <strong className="text-slate-900 dark:text-white">CT-e {adj.cteNumber}</strong>
                                      <span className="text-slate-400 ml-1.5">({adj.plate})</span>
                                      <span className="ml-2 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold">
                                        {adj.fieldLabel}
                                      </span>
                                    </div>
                                    <div className="text-right font-mono">
                                      <span className="text-slate-400 mr-2">{adj.sourceLabel}:</span>
                                      <span className="line-through text-rose-500 mr-1.5">
                                        {adj.field === 'weight' ? `${adj.originalValue.toFixed(2)} t` : `R$ ${adj.originalValue.toFixed(2)}`}
                                      </span>
                                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                        {adj.field === 'weight' ? `${adj.appliedValue.toFixed(2)} t` : `R$ ${adj.appliedValue.toFixed(2)}`}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex justify-end pt-2 border-t dark:border-slate-700 shrink-0">
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-slate-700 text-white cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE EDITAR VALOR PAGO POR FORA (FORA DO ATUA) */}
      {offSystemEditItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-teal-600" />
                  Valor Pago por Fora (Fora do Atua)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  CT-e {offSystemEditItem.cteNumberAtua || offSystemEditItem.cteNumber} • Placa {offSystemEditItem.plate} • ID {offSystemEditItem.shipmentId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOffSystemEditItem(null)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveOffSystemEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Valor Pago ao Motorista por Fora do Atua (R$)
                </label>
                <input
                  type="text"
                  value={offSystemInputVal}
                  onChange={(e) => setOffSystemInputVal(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-sm font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  placeholder="Ex: 1541,10"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Este valor é contabilizado no financeiro e Lucro Real sem gerar divergência contra o Frete Motorista (R$ 0,00) do Atua TMS.
                </p>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Observação / Motivo (Opcional)
                </label>
                <input
                  type="text"
                  value={offSystemInputNote}
                  onChange={(e) => setOffSystemInputNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  placeholder="Ex: Pagamento complementar pago por fora do Atua"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setOffSystemEditItem(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingOffSystem}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white cursor-pointer"
                >
                  {isSavingOffSystem ? 'Salvando...' : 'Salvar Valor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE INFORMAR / EDITAR DESACORDO COMERCIAL */}
      {selectedDisagreementItem && (
        <DisagreementModal
          item={selectedDisagreementItem}
          onClose={() => setSelectedDisagreementItem(null)}
          onSave={handleSaveDisagreement}
          onRemove={handleRemoveDisagreement}
          currentUserName={currentUser?.name || currentUser?.email || 'Usuário'}
        />
      )}
    </div>
  );
};

interface DisagreementModalProps {
  item: ReconciliationItem;
  onClose: () => void;
  onSave: (data: InformedDisagreement) => void;
  onRemove: (cteNumber: string) => void;
  currentUserName: string;
}

const DisagreementModal: React.FC<DisagreementModalProps> = ({
  item,
  onClose,
  onSave,
  onRemove,
  currentUserName
}) => {
  const existing = item.informedDisagreement;
  const initialCte = item.cteNumberAtua || item.cteNumberTrans || item.cteNumber;

  const [cteNumber, setCteNumber] = useState(existing?.cteNumber || initialCte || '');
  const [reason, setReason] = useState(existing?.reason || 'Prestação de serviço em desacordo (SEFAZ)');
  const [substituteCte, setSubstituteCte] = useState(existing?.substituteCte || item.similarMatch?.targetCte || '');
  const [notes, setNotes] = useState(existing?.notes || '');
  const [date, setDate] = useState(existing?.date || item.date || new Date().toISOString().split('T')[0]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cteNumber.trim()) return;

    onSave({
      cteNumber: cteNumber.trim(),
      plate: item.plate,
      date: date || item.date,
      reason,
      substituteCte: substituteCte.trim(),
      notes: notes.trim(),
      informedAt: existing?.informedAt || new Date().toISOString(),
      informedBy: existing?.informedBy || currentUserName
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 max-w-lg w-full p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b dark:border-slate-700 pb-3">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
              <FileWarning className="w-5 h-5 text-amber-500" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {existing ? 'Editar Desacordo Comercial' : 'Informar Desacordo Comercial'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Formalize a manifestação de desacordo / recusa fiscal deste CT-e
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Card Resumo do CT-e */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium">CT-e / Placa:</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              CT-e {initialCte} • Placa {item.plate}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium">Data / Filial:</span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {item.date ? new Date(item.date + 'T00:00:00').toLocaleDateString('pt-BR') : 's/ data'} • {item.atuaBranch || item.transBranch || 'Filial'}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-500 font-medium">Trajeto:</span>
            <span className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[260px]" title={`${item.origin} → ${item.destination}`}>
              {item.origin} → {item.destination}
            </span>
          </div>
          <div className="flex justify-between items-center pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
            <span className="text-slate-500 font-medium">Frete Empresa / Pedágio:</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              R$ {(item.atua?.companyFreight ?? item.transcunha?.companyFreight ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              {Boolean(item.atua?.toll || item.transcunha?.toll) && (
                <span className="text-slate-400 font-normal"> + Pedágio R$ {(item.atua?.toll ?? item.transcunha?.toll ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
              )}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* CT-e Número */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Número do CT-e com Desacordo:
            </label>
            <input
              type="text"
              required
              value={cteNumber}
              onChange={(e) => setCteNumber(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
              placeholder="Ex: 2089"
            />
          </div>

          {/* Motivo do Desacordo */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Motivo do Desacordo Comercial:
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-medium focus:outline-hidden focus:ring-2 focus:ring-purple-500"
            >
              <option value="Prestação de serviço em desacordo (SEFAZ)">Prestação de serviço em desacordo (SEFAZ)</option>
              <option value="CT-e cancelado fora do prazo fiscal">CT-e cancelado fora do prazo fiscal</option>
              <option value="CT-e substituído por nova numeração">CT-e substituído por nova numeração</option>
              <option value="Erro de emissão / Reemitido no Atua">Erro de emissão / Reemitido no Atua</option>
              <option value="Carga recusada pelo tomador / cliente">Carga recusada pelo tomador / cliente</option>
              <option value="Outro motivo">Outro motivo</option>
            </select>
          </div>

          {/* CT-e Substituto (se houver) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
              <span>CT-e Substituto / Novo CT-e: <span className="text-[10px] font-normal text-slate-400">(Opcional)</span></span>
            </label>
            <input
              type="text"
              value={substituteCte}
              onChange={(e) => setSubstituteCte(e.target.value)}
              placeholder="Ex: 2091 ou 2092"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
            />
            <p className="text-[10px] text-slate-400 mt-0.5">
              Informe o número do novo CT-e emitido para substituir esta operação, se aplicável.
            </p>
          </div>

          {/* Observações */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Observações / Justificativa: <span className="text-[10px] font-normal text-slate-400">(Opcional)</span>
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Manifestação realizada na SEFAZ pelo tomador..."
              className="w-full p-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Ações */}
          <div className="flex items-center justify-between pt-3 border-t dark:border-slate-700">
            {existing ? (
              <button
                type="button"
                onClick={() => onRemove(cteNumber)}
                className="px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover Desacordo
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-700 hover:bg-purple-800 text-white shadow-md flex items-center gap-1.5 cursor-pointer transition-all"
              >
                <Check className="w-3.5 h-3.5" />
                Salvar Desacordo
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AtuaReconciliationPage;
