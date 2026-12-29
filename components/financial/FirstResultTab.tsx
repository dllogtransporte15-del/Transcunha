import React, { useState, useMemo, useEffect } from 'react';
import type { Shipment, Cargo, Client, User, Branch } from '../../types';
import { ShipmentStatus, RISK_QUERY_COST_MAP, UserProfile } from '../../types';
import type { FirstLevelFinancialResult } from '../../utils/financialCalculations';
import type { StayRecord } from '../../utils/toolStorage';
import { isAdminUser } from '../../auth';
import { 
  TrendingUp, 
  FileText, 
  Filter, 
  Truck, 
  Users, 
  User as UserIcon, 
  UserCheck, 
  Building2, 
  BadgePercent, 
  ShieldCheck, 
  Receipt, 
  Shield, 
  AlertTriangle, 
  Database, 
  Sprout, 
  MoreHorizontal, 
  Target, 
  CheckCircle2, 
  Info, 
  Coins, 
  ChevronDown, 
  ChevronUp,
  FlaskConical,
  Pencil,
  Check,
  X,
  TrendingDown,
  Sparkles,
  PlusCircle,
  List,
  Download,
  Scale
} from 'lucide-react';
import FinancialFieldBreakdownModal, { type FinancialBreakdownEntry } from './FinancialFieldBreakdownModal';
import { generateExecutiveResultSectionsPdf } from '../../utils/financialBreakdownPdfGenerator';
import { calculateShipmentExpenses } from '../../utils/operationalExpensesCalculator';
import { calculateTacTaxDeductions, getShipmentPixAdvanceAndBalance, getSyncedDriverFreightNet, isDriverFreightPlusToll } from '../../utils/freightCalculation';
import { resolveTranscunhaBranch } from './ControlShipmentsTab';
import { resolveShipmentIcmsGuiaAntecipada } from '../../utils/billingBranch';
import { 
  getShipmentEffectiveDate, 
  parseDateToYmd, 
  getStandardPeriodRange, 
  toLocalYmd, 
  StandardPeriodFilter, 
  getShipmentCte, 
  getShipmentCteCount,
  isCteApplicableForStatus,
  isStayForShipment,
  normalizeWeightTonnage
} from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { computeFinancialParityReport } from '../../utils/financialParityChecker';
import { FinancialParityBanner } from './FinancialParityBanner';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog } from '../../services/financialAuditLogService';
import {
  fetchSecondResultConfig,
  saveSecondResultConfig,
  getLocalSecondResultConfig,
} from '../../services/secondResultService';

const STORAGE_CARD_LABELS_KEY = 'transcunha_first_result_card_labels_v1';

export interface FirstResultTabProps {
  data: FirstLevelFinancialResult;
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  users?: User[];
  branches?: Branch[];
  stays?: StayRecord[];
  currentUser?: User | null;
  onUpdateShipmentData?: (shipmentId: string, data: Partial<Shipment>, options?: { silent?: boolean }) => Promise<void> | void;
  sharedPeriodFilter?: StandardPeriodFilter;
  sharedCustomStartDate?: string;
  sharedCustomEndDate?: string;
  onSharedPeriodFilterChange?: (val: StandardPeriodFilter) => void;
  onSharedCustomStartDateChange?: (val: string) => void;
  onSharedCustomEndDateChange?: (val: string) => void;
}

export const FirstResultTab: React.FC<FirstResultTabProps> = ({
  data: initialData,
  shipments = [],
  cargos = [],
  clients = [],
  users = [],
  branches = [],
  stays = [],
  currentUser = null,
  onUpdateShipmentData,
  sharedPeriodFilter,
  sharedCustomStartDate,
  sharedCustomEndDate,
  onSharedPeriodFilterChange,
  onSharedCustomStartDateChange,
  onSharedCustomEndDateChange,
}) => {
  const canEditLabels =
    isAdminUser(currentUser) ||
    currentUser?.profile === UserProfile.Financeiro ||
    currentUser?.profile === UserProfile.Gerencia;

  const [customLabels, setCustomLabels] = useState<Record<string, string>>(() => {
    try {
      const remoteLocal = getLocalSecondResultConfig().firstResultCardLabels;
      const saved = localStorage.getItem(STORAGE_CARD_LABELS_KEY);
      const parsedLocal = saved ? JSON.parse(saved) : {};
      return { ...(remoteLocal || {}), ...(parsedLocal || {}) };
    } catch {}
    return {};
  });
  const [editingLabelKey, setEditingLabelKey] = useState<string | null>(null);
  const [editingLabelValue, setEditingLabelValue] = useState<string>('');

  useEffect(() => {
    let mounted = true;
    fetchSecondResultConfig().then(cfg => {
      if (mounted && cfg.firstResultCardLabels && Object.keys(cfg.firstResultCardLabels).length > 0) {
        setCustomLabels(prev => ({ ...prev, ...cfg.firstResultCardLabels }));
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CARD_LABELS_KEY, JSON.stringify(customLabels));
    } catch {}
  }, [customLabels]);

  const getLabel = (key: string, defaultLabel: string) => customLabels[key] || defaultLabel;

  const startEditingLabel = (key: string, defaultLabel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingLabelKey(key);
    setEditingLabelValue(getLabel(key, defaultLabel));
  };

  const saveEditingLabel = (key: string) => {
    const trimmed = editingLabelValue.trim();
    const prevVal = customLabels[key] || key;
    const next = { ...customLabels };
    if (trimmed) {
      next[key] = trimmed;
    } else {
      delete next[key];
    }
    setCustomLabels(next);
    setEditingLabelKey(null);
    recordFinancialAuditLog({
      module: 'result-1',
      action: 'update',
      user: currentUser,
      entityLabel: key,
      fieldName: 'Rótulo de Card',
      previousValue: prevVal,
      newValue: trimmed || '(padrão)',
      description: `Renomeou rótulo do card "${key}" no 1º Resultado: "${prevVal}" → "${trimmed || 'padrão'}".`,
    });
    // Persiste no banco de dados (Supabase)
    fetchSecondResultConfig().then(cfg => {
      saveSecondResultConfig({
        ...cfg,
        firstResultCardLabels: next,
      });
    });
  };

  const renderEditableLabel = (key: string, defaultLabel: string, className = '') => {
    const current = getLabel(key, defaultLabel);
    if (editingLabelKey === key) {
      return (
        <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="text"
            value={editingLabelValue}
            onChange={(e) => setEditingLabelValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveEditingLabel(key);
              if (e.key === 'Escape') setEditingLabelKey(null);
            }}
            autoFocus
            className="w-24 sm:w-28 px-1.5 py-0.5 text-[11px] font-bold rounded border border-blue-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => saveEditingLabel(key)}
            className="p-0.5 text-emerald-600 hover:text-emerald-700 cursor-pointer"
            title="Salvar título"
          >
            <Check className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setEditingLabelKey(null)}
            className="p-0.5 text-rose-500 hover:text-rose-600 cursor-pointer"
            title="Cancelar"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      );
    }

    return (
      <span className={`inline-flex items-center gap-1 group/lbl ${className}`}>
        <span className="truncate">{current}</span>
        {canEditLabels && (
          <button
            type="button"
            onClick={(e) => startEditingLabel(key, defaultLabel, e)}
            className="opacity-40 hover:opacity-100 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity cursor-pointer shrink-0"
            title={`Renomear "${current}"`}
          >
            <Pencil className="w-2.5 h-2.5" />
          </button>
        )}
      </span>
    );
  };
  // Controle Unificado de Período (sincronizado com o filtro global do Financeiro)
  const [localPeriodFilter, setLocalPeriodFilter] = useState<StandardPeriodFilter>(sharedPeriodFilter ?? 'mes');
  const [localCustomStartDate, setLocalCustomStartDate] = useState<string>(() => sharedCustomStartDate || getStandardPeriodRange('mes').startDate || toLocalYmd(new Date()));
  const [localCustomEndDate, setLocalCustomEndDate] = useState<string>(() => sharedCustomEndDate || getStandardPeriodRange('mes').endDate || toLocalYmd(new Date()));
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
  const [showDetailedDre, setShowDetailedDre] = useState(false);
  const [activeBreakdown, setActiveBreakdown] = useState<{ key: string; title: string; subtitle?: string } | null>(null);

  // Formatação de valores monetários e percentuais
  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('pt-BR', { 
      style: 'currency', 
      currency: 'BRL',
      maximumFractionDigits: 2
    }).format(val || 0);
  };

  const formatPercent = (val: number) => {
    return `${(val || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  };

  // Mapeamentos para performance
  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const userMap = useMemo(() => new Map(users.map(u => [u.id, u])), [users]);
  const userBranchMap = useMemo(() => new Map(users.map(u => [u.id, u.branchId])), [users]);

  // Helper para resolução de liderança de agência (ex: operador Murilo USR-1007 -> líder Maurício USR-294)
  const getLeaderIdForUser = (userId?: string) => {
    if (!userId) return undefined;
    const user = userMap.get(userId);
    if (!user) return undefined;
    if (user.agencyRole === 'embarque' && user.agencyLeaderId) {
      return user.agencyLeaderId;
    }
    if (user.agencyLeaderId) {
      return user.agencyLeaderId;
    }
    return user.id;
  };

  // Função para identificar a filial do embarque e agrupar nas 4 frentes do dashboard:
  // "Ag GO" = Agência Goiás (Filial TRANSCUNHA-GOAIS / Catalão - GO / Operações do Maurício e Murilo)
  // "Ag SP" = Agência do "RAFAEL PINHEIRO" + "RAFAEL TARANTELLI" / Filial SP
  // "Ag PR" = Agência Paraná / Cambará
  // "Matriz" = Demais operações / Sede
  const classifyBranch = (s: Shipment, cargo?: Cargo): 'matriz' | 'ag_sp' | 'ag_go' | 'ag_pr' => {
    // 1. Identificação direta por prefixo do embarque
    // Prefixo RAF-xxx -> Agência SP (Rafael Pinheiro / Rafael Tarantelli)
    // Prefixo MAU-xxx / MUR-xxx -> Agência GO (Maurício / Murilo Rodrigues)
    const sid = (s.id || '').toUpperCase();
    if (sid.startsWith('RAF-')) return 'ag_sp';
    if (sid.startsWith('MAU-') || sid.startsWith('MUR-')) return 'ag_go';

    // 2. Identificação direta por Agência Líder ou Operador da Agência
    const checkUser = (userId?: string) => {
      if (!userId) return null;
      const leaderId = getLeaderIdForUser(userId);
      const u = userMap.get(userId);
      const leader = leaderId ? userMap.get(leaderId) : null;

      const name = ((u?.name || '') + ' ' + (leader?.name || '')).toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const email = ((u?.email || '') + ' ' + (leader?.email || '')).toUpperCase();
      const id = userId.toUpperCase();
      const lid = (leaderId || '').toUpperCase();

      // "Ag GO" = Agência do "Maurício" (USR-294) / Murilo Rodrigues (USR-1007)
      if (
        id === 'USR-294' ||
        lid === 'USR-294' ||
        id === 'USR-1007' ||
        name.includes('MAURICIO') ||
        name.includes('MURILO') ||
        email.includes('MAURICIO') ||
        email.includes('MURILO')
      ) {
        return 'ag_go';
      }

      // "Ag SP" = Agência do "RAFAEL PINHEIRO" (USR-107) + "RAFAEL TARANTELLI" (USR-106)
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
        return 'ag_sp';
      }

      return null;
    };

    // Prioridade por Agenciador / Embarcador / Criador
    const byEmbarcador = checkUser(s.embarcadorId);
    if (byEmbarcador) return byEmbarcador;

    const byCreator = checkUser(s.createdById);
    if (byCreator) return byCreator;

    // 3. Filial cadastrada (a filial do operador tem precedência sobre a filial de carga Matriz)
    const operatorBranchId = userBranchMap.get(s.embarcadorId) || userBranchMap.get(s.createdById);
    const effectiveBranchId = s.branchId || 
                              operatorBranchId || 
                              cargo?.branchId || 
                              (cargo ? userBranchMap.get(cargo.createdById) : undefined);

    if (effectiveBranchId) {
      const bObj = branches.find(b => b.id === effectiveBranchId);
      if (bObj) {
        const bName = (bObj.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const bCity = (bObj.city || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const bState = (bObj.state || '').toLowerCase();

        // Filial Goiás (TRANSCUNHA-GOAIS / Catalão - GO)
        if (
          bName.includes('go') ||
          bName.includes('goias') ||
          bCity.includes('catalao') ||
          bState === 'go'
        ) {
          return 'ag_go';
        }

        // Filial São Paulo
        if (
          bName.includes('sp') ||
          bName.includes('sao paulo') ||
          bState === 'sp'
        ) {
          return 'ag_sp';
        }

        // Filial Paraná
        if (
          bName.includes('pr') ||
          bName.includes('parana') ||
          bName.includes('cambara') ||
          bCity.includes('maringa') ||
          bCity.includes('londrina') ||
          bState === 'pr'
        ) {
          return 'ag_pr';
        }
      }
    }

    // Criador da carga original vinculada
    if (cargo?.createdById) {
      const byCargoCreator = checkUser(cargo.createdById);
      if (byCargoCreator) return byCargoCreator;
    }

    // Rota e Localidade
    const route = ((s.route || '') + ' ' + (cargo?.origin || '') + ' ' + (cargo?.destination || '')).toUpperCase();
    if (route.includes('/GO') || route.includes('- GO') || route.includes('GOIAS') || route.includes('GOIÁS') || route.includes('CATALAO') || route.includes('CATALÃO')) {
      return 'ag_go';
    }
    if (route.includes('/PR') || route.includes('- PR') || route.includes('PARANA') || route.includes('PARANÁ') || route.includes('CAMBARA') || route.includes('CAMBARÁ')) {
      return 'ag_pr';
    }
    if (route.includes('/SP') || route.includes('- SP') || route.includes('SAO PAULO') || route.includes('SÃO PAULO')) {
      return 'ag_sp';
    }

    // Padrão: Matriz
    return 'matriz';
  };

  // Filtragem dos embarques conforme o período selecionado (atalho ou intervalo Início/Fim)
  const filteredShipments = useMemo(() => {
    const valid = shipments.filter(s => s.status !== ShipmentStatus.Cancelado);
    if (!valid.length) return [];

    const r = getStandardPeriodRange(periodFilter, customStartDate, customEndDate);
    const today = toLocalYmd(new Date());
    const startDate = r.startDate || today;
    const endDate = r.endDate || today;

    return valid.filter(s => {
      const sDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) || s.createdAt?.split('T')[0];
      if (!sDate) return false;
      return sDate >= startDate && sDate <= endDate;
    });
  }, [shipments, periodFilter, customStartDate, customEndDate]);

  // Intervalo de datas ativo para a seção de Impostos / Custos / Descontos (unificado com o filtro principal)
  const taxDateRange = useMemo(() => {
    const r = getStandardPeriodRange(periodFilter, customStartDate, customEndDate);
    const today = toLocalYmd(new Date());
    return {
      startDate: r.startDate || today,
      endDate: r.endDate || today,
    };
  }, [periodFilter, customStartDate, customEndDate]);

  // Auditoria de sincronia entre 1º Resultado e Planilha Controladoria
  const parityReport = useMemo(() => {
    return computeFinancialParityReport({
      shipments,
      cargos,
      branches,
      stays,
      startDate: taxDateRange.startDate,
      endDate: taxDateRange.endDate,
    });
  }, [shipments, cargos, branches, stays, taxDateRange.startDate, taxDateRange.endDate]);

  // Filtragem específica para a seção de Impostos / Custos / Descontos
  const taxFilteredShipments = useMemo(() => {
    const valid = shipments.filter(s => s.status !== ShipmentStatus.Cancelado);
    if (!valid.length) return [];

    const { startDate, endDate } = taxDateRange;

    return valid.filter(s => {
      const sDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) || s.createdAt?.split('T')[0];
      if (!sDate) return false;
      return sDate >= startDate && sDate <= endDate;
    });
  }, [shipments, taxDateRange]);

  // Todos os embarques no período da seção de custos (incluindo cancelados e em andamento) para apurar Consultas GR
  const taxAllShipmentsInRange = useMemo(() => {
    if (!shipments.length) return [];
    const { startDate, endDate } = taxDateRange;
    return shipments.filter(s => {
      const sDate =
        (s.createdAt ? parseDateToYmd(s.createdAt) : null) ||
        getShipmentEffectiveDate(s) ||
        (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null);
      if (!sDate) return false;
      return sDate >= startDate && sDate <= endDate;
    });
  }, [shipments, taxDateRange]);

  // Agregações financeiras completas
  const calculated = useMemo(() => {
    const clientObjMap = new Map((clients || []).map(c => [c.id, c]));
    let faturamentoMatriz = 0;
    let faturamentoAgSP = 0;
    let faturamentoAgGO = 0;
    let faturamentoAgPR = 0;

    let loadedVehiclesMatriz = 0;
    let loadedVehiclesAgSP = 0;
    let loadedVehiclesAgGO = 0;
    let loadedVehiclesAgPR = 0;

    let ctesMatriz = 0;
    let ctesAgSP = 0;
    let ctesAgGO = 0;
    let ctesAgPR = 0;

    let totalVehiclesMatriz = 0;
    let totalVehiclesAgSP = 0;
    let totalVehiclesAgGO = 0;
    let totalVehiclesAgPR = 0;

    let faturamentoCnpjMg = 0;
    let faturamentoCnpjSp = 0;
    let faturamentoCnpjGo = 0;
    let faturamentoCnpjPr = 0;
    let vehiclesCnpjMg = 0;
    let vehiclesCnpjSp = 0;
    let vehiclesCnpjGo = 0;
    let vehiclesCnpjPr = 0;
    let ctesCnpjMg = 0;
    let ctesCnpjSp = 0;
    let ctesCnpjGo = 0;
    let ctesCnpjPr = 0;

    let totalNfValor = 0;
    let creditoPisCofinsTotal = 0;
    let prejuizosTotal = 0;
    let prejuizosCount = 0;

    let icmsTotal = 0;
    let icmsGo = 0;
    let icmsPr = 0;
    let icmsSp = 0;
    let icmsMg = 0;
    let icmsGuiaAntecipada = 0;
    let pisCofinsTotal = 0;
    let pedagioTotal = 0;
    let inssTotal = 0;
    let irTotal = 0;
    let seguroRcfTotal = 0;
    let seguroAcidenteTotal = 0;
    let seguroRouboTotal = 0;
    let custiTotal = 0;
    let funruralTotal = 0;
    let in2277Total = 0;
    let outrosCustosTotal = 0;
    let extraDriverAddTotal = 0;
    let extraStayTaxTotal = 0;
    let extraOtherDeductionsTotal = 0;

    let comissaoAgSP = 0;
    let comissaoAgGO = 0;
    let comissaoAgPR = 0;
    let comissaoComercial = 0;
    let comissaoUnidade = 0;
    let comissaoEmbarcador = 0;
    let comissaoCliente = 0;
    let comissaoVendedorExplicit = 0;

    let totalDriverFreights = 0;
    let totalOffSystemDriverPaid = 0;
    let totalWeightLoaded = 0;
    let totalPgAdiantamento = 0;
    let totalPgSaldo = 0;
    let vehicleCount = 0;

    const resolveCteUf = (s: Shipment, cargo?: Cargo): 'GO' | 'PR' | 'SP' | 'MG' => {
      // 1. Prioridade máxima: CNPJ emitente explícito nos dados do CT-e anexado (ou chave de acesso de 44 dígitos)
      const docs: any = s.documents || {};
      const rawKey = String(
        docs.cte_access_key ||
        docs.accessKey ||
        docs.chave_acesso ||
        docs.chaveCte ||
        docs.cteKey ||
        ''
      ).replace(/\D/g, '');
      const keyCnpj = rawKey.length === 44 ? rawKey.substring(6, 20) : '';
      const rawIssuerCnpj = String(
        docs.cte_issuer_cnpj ||
        docs.issuer_cnpj ||
        docs.emitente_cnpj ||
        docs.cte_data?.emitente?.cnpj ||
        docs.emitente?.cnpj ||
        keyCnpj ||
        ''
      ).replace(/\D/g, '');

      if (rawIssuerCnpj === '36203306000435') return 'GO';
      if (rawIssuerCnpj === '36203306000273') return 'SP';
      if (rawIssuerCnpj === '36203306000354') return 'PR';
      if (rawIssuerCnpj === '36203306000192') return 'MG';

      // 2. Regra oficial do CNPJ da Filial faturadora (TRANSPORTADORA / billingBranchKey)
      //    - UF de origem GO -> Filial GO (36.203.306/0004-35)
      //    - UF de origem SP -> Filial SP (36.203.306/0002-73)
      //    - UF de origem PR -> Filial PR (36.203.306/0003-54)
      //    - UF de origem MG -> Matriz MG (36.203.306/0001-92)
      //    - Demais UFs -> Filial faturadora (billingBranchKey) escolhida no cadastro da carga
      return resolveTranscunhaBranch(s, cargo, undefined, branches).uf;
    };

    const breakdowns: Record<string, FinancialBreakdownEntry[]> = {};
    const pushBreakdown = (key: string, s: Shipment, cargo: Cargo | undefined, value: number, note?: string) => {
      const num = Number(value || 0);
      if (Math.abs(num) <= 0.0001) return;
      if (!breakdowns[key]) breakdowns[key] = [];
      const cteVal = getShipmentCte(s);
      const clientName = cargo?.clientId
        ? (clientObjMap.get(cargo.clientId)?.nomeFantasia || clientObjMap.get(cargo.clientId)?.razaoSocial || cargo.clientId)
        : '-';
      const route = cargo ? `${cargo.origin} → ${cargo.destination}` : (s.route || undefined);
      const effDate = getShipmentEffectiveDate(s) || s.scheduledDate || '';
      const dateStr = effDate ? effDate.split('-').reverse().join('/') : '-';
      const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
      breakdowns[key].push({
        shipmentId: s.id,
        cteNumber: cteVal && cteVal !== '-' ? cteVal : (s.cteNumber || '-'),
        date: dateStr,
        clientName,
        driverName: s.driverName || '-',
        plate: s.horsePlate || undefined,
        route,
        value: Number(num.toFixed(2)),
        note,
        billingBranchUf: resolveCteUf(s, cargo),
        isGuiaAntecipada: guiaInfo.isGuiaAntecipada,
        originUf: guiaInfo.originUf,
      });
    };

    const list = filteredShipments;

    for (const s of list) {
      const cargo = cargoMap.get(s.cargoId);
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
      vehicleCount += 1;

      // Estadias / CT-es complementares vinculados ao embarque
      const sStays = (stays || []).filter(stay => isStayForShipment(stay, s));
      const demurrageRev = sStays.reduce((sum, st) => sum + (st.approvedValue || 0), 0);
      const demurragePaid = sStays.reduce((sum, st) => sum + (st.driverPaidValue || 0), 0);

      // Faturamento e filiais (mesma regra única da Planilha Controladoria — CT-es complementares já entram como linhas próprias, sem somar estadia duplicada)
      const branchKey = classifyBranch(s, cargo);
      const baseFreightBruto =
        (s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0)
          ? Number(s.realProfitData.companyFreight)
          : (exp.companyFreight > 0
              ? exp.companyFreight
              : (s.companyFreightRateSnapshot ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0) : s.driverFreightValue * 1.15));
      const freightBruto = baseFreightBruto;

      // Critério de Faturamento Efetivo: apurado mediante emissão do CT-e (conforme Relatório Comercial e de Filiais)
      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      const shipCteCount = hasCte ? getShipmentCteCount(s) : 0;

      if (branchKey === 'ag_sp') {
        if (hasCte) {
          faturamentoAgSP += freightBruto;
          loadedVehiclesAgSP += 1;
          ctesAgSP += shipCteCount;
          pushBreakdown('fat_ag_sp', s, cargo, freightBruto);
          pushBreakdown('fat_total', s, cargo, freightBruto);
        }
        totalVehiclesAgSP += 1;
      } else if (branchKey === 'ag_go') {
        if (hasCte) {
          faturamentoAgGO += freightBruto;
          loadedVehiclesAgGO += 1;
          ctesAgGO += shipCteCount;
          pushBreakdown('fat_ag_go', s, cargo, freightBruto);
          pushBreakdown('fat_total', s, cargo, freightBruto);
        }
        totalVehiclesAgGO += 1;
      } else if (branchKey === 'ag_pr') {
        if (hasCte) {
          faturamentoAgPR += freightBruto;
          loadedVehiclesAgPR += 1;
          ctesAgPR += shipCteCount;
          pushBreakdown('fat_ag_pr', s, cargo, freightBruto);
          pushBreakdown('fat_total', s, cargo, freightBruto);
        }
        totalVehiclesAgPR += 1;
      } else {
        if (hasCte) {
          faturamentoMatriz += freightBruto;
          loadedVehiclesMatriz += 1;
          ctesMatriz += shipCteCount;
          pushBreakdown('fat_matriz', s, cargo, freightBruto);
          pushBreakdown('fat_total', s, cargo, freightBruto);
        }
        totalVehiclesMatriz += 1;
      }

      // Faturamento por CNPJ (Filial) independente do operador/agência
      if (hasCte) {
        const cnpjUf = resolveCteUf(s, cargo);
        if (cnpjUf === 'SP') {
          faturamentoCnpjSp += freightBruto;
          vehiclesCnpjSp += 1;
          ctesCnpjSp += shipCteCount;
          pushBreakdown('fat_cnpj_sp', s, cargo, freightBruto);
        } else if (cnpjUf === 'GO') {
          faturamentoCnpjGo += freightBruto;
          vehiclesCnpjGo += 1;
          ctesCnpjGo += shipCteCount;
          pushBreakdown('fat_cnpj_go', s, cargo, freightBruto);
        } else if (cnpjUf === 'PR') {
          faturamentoCnpjPr += freightBruto;
          vehiclesCnpjPr += 1;
          ctesCnpjPr += shipCteCount;
          pushBreakdown('fat_cnpj_pr', s, cargo, freightBruto);
        } else {
          faturamentoCnpjMg += freightBruto;
          vehiclesCnpjMg += 1;
          ctesCnpjMg += shipCteCount;
          pushBreakdown('fat_cnpj_mg', s, cargo, freightBruto);
        }
        pushBreakdown('fat_cnpj_total', s, cargo, freightBruto);
      }

      // Demonstrativo de Notas Fiscais (apenas documentos reais)
      const nfVal = s.nfeValue || s.realProfitData?.invoiceValue || exp.invoiceValue || 0;
      if (hasCte) {
        totalNfValor += nfVal;
        pushBreakdown('demo_nf_valor', s, cargo, nfVal);
        pushBreakdown('demo_nf_18', s, cargo, nfVal * 1.18);

        // Crédito PIS/COFINS acumulado no período
        const autoOrRealCredit = s.realProfitData?.generatedCredit ?? (s.documents as any)?.generated_credit;
        const creditVal = (autoOrRealCredit !== undefined && Number(autoOrRealCredit) > 0)
          ? Number(autoOrRealCredit)
          : Number(exp.generatedCredit || 0);
        creditoPisCofinsTotal += creditVal;
        pushBreakdown('credito_piscofins', s, cargo, creditVal);
      }

      // Prejuízos / Custos Extras no período (mesma regra de OthersReport)
      const netProfitWithStay = Number((exp.netProfit + (demurrageRev - demurragePaid)).toFixed(2));
      const isNegativeNetProfit = hasCte && netProfitWithStay < -0.01;
      const lossFromNet = isNegativeNetProfit ? Math.abs(netProfitWithStay) : 0;
      const explicitAddCost = Number(
        s.additionalCostValue ?? s.additionalCost?.value ?? (s.documents as any)?.additional_cost?.value ?? 0
      );
      if (explicitAddCost > 0 || isNegativeNetProfit) {
        const lossVal = (explicitAddCost > 0 && isNegativeNetProfit)
          ? Math.max(explicitAddCost, lossFromNet)
          : (isNegativeNetProfit ? lossFromNet : explicitAddCost);
        prejuizosTotal += lossVal;
        prejuizosCount += 1;
        pushBreakdown('prejuizos', s, cargo, lossVal);
      }

      // Pedágio sanitizado (ignora pedágio pago diretamente pelo cliente em cargas "+ Pedágio")
      const rawToll = Number(
        s.tollValue ??
        (s.realProfitData as any)?.tollValue ??
        (s.documents as any)?.toll_value ??
        (s.documents as any)?.pedagio ??
        0
      );
      const safeToll = (!isNaN(rawToll) && rawToll > 0 && rawToll <= 25000) ? rawToll : 0;
      const isExplicitPjToll1 = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
      const isPfToll1 = !isExplicitPjToll1 && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
      const isTollClientPaid1 = isDriverFreightPlusToll(cargo, isPfToll1 ? 'PF' : 'PJ', s);
      pedagioTotal += isTollClientPaid1 ? 0 : safeToll;

      // Comissões por canal e despesas diretas apuradas para fretes efetivamente faturados
      if (hasCte) {
        const requesterUser = users.find(u => u.id === s.embarcadorId || u.id === s.createdById);
        const isAgenciadorRequester = requesterUser?.profile === UserProfile.Agenciador || (requesterUser?.profile as string) === 'Agenciador';

        const isShipperCommEnabled = Boolean(
          s.shipperCommissionEnabled === true ||
          (s.documents as any)?.shipper_commission_enabled === true ||
          s.realProfitData?.shipperCommissionEnabled === true
        );
        const shipperCommRate = s.shipperCommissionRatePerTon !== undefined && s.shipperCommissionRatePerTon !== null
          ? Number(s.shipperCommissionRatePerTon)
          : ((s.documents as any)?.shipper_commission_rate_per_ton !== undefined && (s.documents as any)?.shipper_commission_rate_per_ton !== null
              ? Number((s.documents as any).shipper_commission_rate_per_ton)
              : (s.realProfitData?.shipperCommissionRatePerTon !== undefined && s.realProfitData?.shipperCommissionRatePerTon !== null
                  ? Number(s.realProfitData.shipperCommissionRatePerTon)
                  : (requesterUser?.shipperCommissionRatePerTon || 0)));
        const tonnageVal = s.shipmentTonnage || cargo?.totalVolume || 0;
        const shipperCommissionVal = (isShipperCommEnabled && shipperCommRate > 0 && tonnageVal > 0)
          ? Number((shipperCommRate * tonnageVal).toFixed(2))
          : (isShipperCommEnabled && s.shipperCommissionValue !== undefined && s.shipperCommissionValue !== null
              ? Number(s.shipperCommissionValue)
              : (isShipperCommEnabled && s.realProfitData?.shipperCommission !== undefined && s.realProfitData?.shipperCommission !== null
                  ? Number(s.realProfitData.shipperCommission)
                  : (exp.shipperCommission || 0)));

        // Comissão de Agência apurada conforme Relatório Comercial (RealProfitReport)
        const isAgencyCommEnabled = Boolean(
          s.agencyCommissionEnabled !== undefined
            ? s.agencyCommissionEnabled
            : ((s.documents as any)?.agency_commission_enabled !== undefined
                ? Boolean((s.documents as any).agency_commission_enabled)
                : (isAgenciadorRequester ? true : false))
        );
        const effectiveAgencyPercentage = s.agencyCommissionPercentage ?? requesterUser?.agencyCommissionPercentage ?? 30;
        const opProfitBeforeAgency = Math.max(0, netProfitWithStay - shipperCommissionVal);
        const agencyCommissionVal = (isAgencyCommEnabled && opProfitBeforeAgency > 0)
          ? Number((opProfitBeforeAgency * (effectiveAgencyPercentage / 100)).toFixed(2))
          : (isAgencyCommEnabled && s.agencyCommissionValue !== undefined && s.agencyCommissionValue !== null
              ? Number(s.agencyCommissionValue)
              : (exp.agencyCommission || 0));

        if (branchKey === 'ag_sp') { comissaoAgSP += agencyCommissionVal; pushBreakdown('com_ag_sp', s, cargo, agencyCommissionVal); }
        if (branchKey === 'ag_go') { comissaoAgGO += agencyCommissionVal; pushBreakdown('com_ag_go', s, cargo, agencyCommissionVal); }
        if (branchKey === 'ag_pr') { comissaoAgPR += agencyCommissionVal; pushBreakdown('com_ag_pr', s, cargo, agencyCommissionVal); }

        const comComercialVal = exp.comissaoComercial || (s.commercialCommission || 0);
        const comUnidadeVal = freightBruto * 0.0035;
        const comClienteVal = s.realProfitData?.commission || 0;
        comissaoComercial += comComercialVal;
        comissaoUnidade += comUnidadeVal;
        comissaoEmbarcador += shipperCommissionVal;
        comissaoCliente += comClienteVal;
        pushBreakdown('com_comercial', s, cargo, comComercialVal);
        pushBreakdown('com_unidade', s, cargo, comUnidadeVal);
        pushBreakdown('com_embarcador', s, cargo, shipperCommissionVal);
        pushBreakdown('com_cliente', s, cargo, comClienteVal);

        // Comissão Vendedor (mesma regra de "Relatórios - Vendedores" / ExternalSalespersonReport)
        const parentClient = cargo?.clientId ? clientObjMap.get(cargo.clientId) : undefined;
        const spName = cargo?.salespersonName || parentClient?.salespersonName;
        const spRate = (cargo?.salespersonCommissionPerTon !== undefined && cargo.salespersonCommissionPerTon > 0)
          ? cargo.salespersonCommissionPerTon
          : (parentClient?.salespersonCommissionPerTon || 0);
        const spCommission = (spName && spRate > 0)
          ? Number(((s.shipmentTonnage || 0) * spRate).toFixed(2))
          : (exp.salespersonCommission || 0);
        comissaoVendedorExplicit += spCommission;
        pushBreakdown('com_vendedor', s, cargo, spCommission, spName);

        // Frete Motorista sincronizado com o padrão Atua (líquido de pedágio incluso e respeitando complementares zerados)
        const driverVal = getSyncedDriverFreightNet(s, cargo);
        totalDriverFreights += driverVal;
        pushBreakdown('resumo_frete_empresa', s, cargo, freightBruto);
        pushBreakdown('resumo_frete_motorista', s, cargo, driverVal);

        const offSysDrv = Number(
          s.offSystemDriverPayment ??
          (s.documents as any)?.off_system_driver_payment ??
          s.realProfitData?.offSystemDriverPayment ??
          0
        ) || 0;
        totalOffSystemDriverPaid += offSysDrv;

        // Peso Carregado (mesma regra da Conciliação Atua: complementar = 0 t, nunca herdar cargo.totalVolume em complementar)
        const isExplicitCompW = Boolean(
          s.isComplementar ||
          (s as any)?.is_complementar ||
          (s.documents as any)?.is_complementar ||
          (s.documents as any)?.isComplementar ||
          (s as any)?.complementarOriginType ||
          (s as any)?.complementar_origin_type ||
          String(s.id || '').endsWith('-COMP')
        );
        const rawShipTon =
          s.shipmentTonnage !== undefined && s.shipmentTonnage !== null
            ? Number(s.shipmentTonnage)
            : ((s as any).loadedTonnage !== undefined && (s as any).loadedTonnage !== null
                ? Number((s as any).loadedTonnage)
                : ((s as any).shipment_tonnage !== undefined && (s as any).shipment_tonnage !== null
                    ? Number((s as any).shipment_tonnage)
                    : null));
        const baseLoadedW = isExplicitCompW
          ? 0
          : normalizeWeightTonnage(rawShipTon !== null ? rawShipTon : (cargo?.totalVolume || 0));
        const unloadedW = isExplicitCompW ? 0 : normalizeWeightTonnage(s.unloadedTonnage || (s as any).unloaded_tonnage || 0);
        const effectiveWeight = baseLoadedW > 0 ? baseLoadedW : unloadedW;
        totalWeightLoaded += effectiveWeight;
        if (effectiveWeight > 0) {
          pushBreakdown('resumo_peso_carregado', s, cargo, effectiveWeight, `${effectiveWeight.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`);
        }

        // Adiantamento e Saldo pagos aos motoristas (sincronizado com o Atua, sem dupla contagem e sem retenções PF)
        const { advancePix, balancePix } = getShipmentPixAdvanceAndBalance(s, cargo);

        totalPgAdiantamento += advancePix;
        totalPgSaldo += balancePix;
        pushBreakdown('res_pg_adiantamento', s, cargo, advancePix);
        pushBreakdown('res_pg_saldo', s, cargo, balancePix);
        pushBreakdown('res_total_adiant_saldo', s, cargo, advancePix + balancePix);
      }
    }

    // Seção de Impostos e Deduções apurada dinamicamente a partir do taxFilteredShipments
    let taxPedagioTotal = 0;
    let taxLoadedVehiclesCount = 0;
    for (const s of taxFilteredShipments) {
      const cargo = cargoMap.get(s.cargoId);
      // Pedágio (Vale-Pedágio): NÃO soma quando pago diretamente pelo cliente (cargas "+ Pedágio")
      const rawToll = Number(
        s.tollValue ??
        (s.realProfitData as any)?.tollValue ??
        (s.documents as any)?.toll_value ??
        (s.documents as any)?.pedagio ??
        0
      );
      const safeToll = (!isNaN(rawToll) && rawToll > 0 && rawToll <= 25000) ? rawToll : 0;
      const isExplicitPjTax = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
      const isPfTax = !isExplicitPjTax && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
      const isTollClientPaidTax = isDriverFreightPlusToll(cargo, isPfTax ? 'PF' : 'PJ', s);
      const effectiveTaxToll = isTollClientPaidTax ? 0 : safeToll;
      taxPedagioTotal += effectiveTaxToll;
      pushBreakdown('tax_pedagio', s, cargo, effectiveTaxToll);

      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte) continue;

      taxLoadedVehiclesCount += 1;
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
      const freightBruto = exp.companyFreight || (s.companyFreightRateSnapshot ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0) : s.driverFreightValue * 1.15);

      // ICMS dividido estritamente entre os 4 estados/filiais oficiais (GO, PR, SP, MG) — mesma regra única da Planilha Controladoria
      const icmsVal = Number(exp.icms || 0);
      icmsTotal += icmsVal;
      const uf = resolveCteUf(s, cargo);
      const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
      const guiaNote = guiaInfo.isGuiaAntecipada
        ? (guiaInfo.originUf ? `Guia Antecipada • Origem ${guiaInfo.originUf}` : 'Guia Antecipada')
        : undefined;
      if (uf === 'GO') { icmsGo += icmsVal; pushBreakdown('tax_icms_go', s, cargo, icmsVal, guiaNote); }
      else if (uf === 'PR') { icmsPr += icmsVal; pushBreakdown('tax_icms_pr', s, cargo, icmsVal, guiaNote); }
      else if (uf === 'SP') { icmsSp += icmsVal; pushBreakdown('tax_icms_sp', s, cargo, icmsVal, guiaNote); }
      else { icmsMg += icmsVal; pushBreakdown('tax_icms_mg', s, cargo, icmsVal, guiaNote); }

      if (guiaInfo.isGuiaAntecipada) {
        icmsGuiaAntecipada += icmsVal;
      }

      // PIS/COFINS (Imposto Federal): usa exp.impostoFederal (mesma fonte única do card "Imposto Federal" e Planilha de Controladoria)
      const pisCofinsVal = Number(exp.impostoFederal ?? 0);
      pisCofinsTotal += pisCofinsVal;
      pushBreakdown('tax_piscofins', s, cargo, pisCofinsVal);

      // INSS Patronal exclusivamente das deduções
      const inssPatVal = Number(exp.inssPatronal || 0);
      inssTotal += inssPatVal;
      pushBreakdown('tax_inss', s, cargo, inssPatVal);

      // Seguro RCV: exatamente R$ 5,00 por veículo/viagem (Qtd. Veículos × R$ 5,00 — sincronizado com Deduções e Resultado 2)
      const segRcfVal = 5.00;
      seguroRcfTotal += segRcfVal;
      pushBreakdown('tax_seguro_rcf', s, cargo, segRcfVal, 'R$ 5,00 / veículo');

      // Seguro Acidente (0,0125%) e Seguro Roubo (0,0125%) separados (igual ao Resultado 2)
      const segAcidenteVal = Number(exp.insuranceAcidente || 0);
      const segRouboVal = Number(exp.insuranceRoubo || 0);
      seguroAcidenteTotal += segAcidenteVal;
      seguroRouboTotal += segRouboVal;
      pushBreakdown('tax_acidente', s, cargo, segAcidenteVal);
      pushBreakdown('tax_roubo', s, cargo, segRouboVal);

      // CUSTI: soma total do campo CIOT das deduções
      const ciotVal = Number(exp.ciot || 0);
      custiTotal += ciotVal;
      pushBreakdown('tax_custi', s, cargo, ciotVal);

      // FUN...: soma total do campo Custo Fixo das deduções
      const custoFixoVal = Number(exp.custoFixo || 0);
      funruralTotal += custoFixoVal;
      pushBreakdown('tax_fun', s, cargo, custoFixoVal);

      // IN 22...: INSS + SEST/SENAT retidos em motoristas Pessoa Física (TAC)
      if (isPfTax) {
        const driverVal = exp.driverFreight || Number(s.driverFreightValue || 0);
        const tac = calculateTacTaxDeductions(driverVal, effectiveTaxToll);
        const in22Val = Number(tac.inss || 0) + Number(tac.sestSenat || 0);
        in2277Total += in22Val;
        pushBreakdown('tax_in22', s, cargo, in22Val);
      }

      // Outros: Custo Financeiro das deduções
      const finCostVal = Number(exp.financialCostValue || s.realProfitData?.financialCost || 0);
      outrosCustosTotal += finCostVal;
      pushBreakdown('tax_outros', s, cargo, finCostVal);

      // Demais custos de "Composição das Deduções":
      // 1. Acréscimo Avulso ao Motorista (diárias, bônus, ajuda de custo)
      const driverExtraVal = Number(exp.driverExtraPayments || 0);
      extraDriverAddTotal += driverExtraVal;
      pushBreakdown('tax_extra_1', s, cargo, driverExtraVal);

      // 2. Tributos de CT-e Complementar de Estadia (ICMS + Imposto Federal)
      const stayTaxVal = Number(exp.stayIcmsTotal || 0) + Number(exp.stayFederalTaxTotal || 0);
      extraStayTaxTotal += stayTaxVal;
      pushBreakdown('tax_extra_2', s, cargo, stayTaxVal);

      // 3. Outras despesas / custos adicionais presentes na Composição das Deduções
      const explicitExtraCost = Number(
        s.additionalCostValue ?? s.additionalCost?.value ?? (s.documents as any)?.additional_cost?.value ?? 0
      );
      let otherItemsCost = 0;
      for (const item of exp.expenseItems || []) {
        const lower = String(item.name || '').toLowerCase();
        const isAlreadyMapped =
          lower.includes('icms') ||
          lower.includes('imposto federal') ||
          lower.includes('pis/cofins') ||
          lower.includes('inss') ||
          lower.includes('cprb') ||
          lower.includes('sest') ||
          lower.includes('acidente') ||
          lower.includes('roubo') ||
          lower.includes('rcv') ||
          lower.includes('rcf') ||
          lower.includes('ciot') ||
          lower.includes('custo fixo') ||
          lower.includes('comissão') ||
          lower.includes('comissao') ||
          lower.includes('agenciamento') ||
          lower.includes('agenciador') ||
          lower.includes('custo financeiro') ||
          lower.includes('gr') ||
          lower.includes('gerenciadora') ||
          lower.includes('acréscimo avulso') ||
          lower.includes('acrescimo avulso') ||
          lower.includes('pedágio') ||
          lower.includes('pedagio');
        if (!isAlreadyMapped && Number(item.value) > 0) {
          otherItemsCost += Number(item.value);
        }
      }
      const otherDedVal = explicitExtraCost + otherItemsCost;
      extraOtherDeductionsTotal += otherDedVal;
      pushBreakdown('tax_extra_3', s, cargo, otherDedVal);
    }

    // GR (Consultas GR): soma todas as consultas realizadas no período (inclusive embarques em andamento sem CT-e e cancelados/reprovados),
    // alinhado com o card "Gasto Total em Consultas" da tela Gerenciadora de Risco.
    for (const s of taxAllShipmentsInRange) {
      const hasRiskInfo =
        Boolean(s.riskQueryType) ||
        Boolean(s.riskReleaseCode) ||
        (s.riskQueryCost !== undefined && s.riskQueryCost !== null && Number(s.riskQueryCost) > 0);
      if (!hasRiskInfo) continue;

      let queryCost = 0;
      if (s.riskQueryCost !== undefined && s.riskQueryCost !== null && Number(s.riskQueryCost) > 0) {
        queryCost = Number(s.riskQueryCost);
      } else if (s.riskQueryType && s.riskQueryType !== 'Pendente de Definição') {
        const qType = String(s.riskQueryType).trim();
        queryCost =
          RISK_QUERY_COST_MAP[qType] ??
          RISK_QUERY_COST_MAP[qType.toLowerCase()] ??
          0;
      } else if (s.riskReleaseCode) {
        queryCost = 6.50;
      }

      irTotal += queryCost;
      pushBreakdown('tax_gr', s, cargoMap.get(s.cargoId), queryCost, s.riskQueryType || undefined);
    }

    const somaFaturamento = faturamentoMatriz + faturamentoAgSP + faturamentoAgGO + faturamentoAgPR;
    const loadedVehiclesTotal = loadedVehiclesMatriz + loadedVehiclesAgSP + loadedVehiclesAgGO + loadedVehiclesAgPR;
    const ctesTotal = ctesMatriz + ctesAgSP + ctesAgGO + ctesAgPR;

    // Demonstrativo
    const nfValorFinal = totalNfValor;
    const nfValorPlus18 = nfValorFinal * 1.18;

    // Custos e Deduções
    const somaImpostosCustos = icmsTotal + pisCofinsTotal + taxPedagioTotal + inssTotal + irTotal + 
                               seguroRcfTotal + seguroAcidenteTotal + seguroRouboTotal + custiTotal + funruralTotal + 
                               in2277Total + outrosCustosTotal +
                               extraDriverAddTotal + extraStayTaxTotal + extraOtherDeductionsTotal;

    // Comissão Embarcador por veículo (ex: FELIPE MIGUEL DE PAULA EDUARDO - R$ 3,00 por caminhão carregado)
    const normalizePersonName = (val?: string) =>
      String(val || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    const isEmbarcadorVehicleUser = (u: User) =>
      u.profile === UserProfile.Embarcador || normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO');

    const felipeUser = users.find(u => u.active !== false && normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO'));
    const embarcadorVehicleRate = users
      .filter(u => u.active !== false && isEmbarcadorVehicleUser(u))
      .reduce((sum, u) => {
        const val = Number(u.vehicleCommissionValue || 0);
        if (val > 0) return sum + val;
        if (normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO')) return sum + 3.0;
        return sum;
      }, 0) || (felipeUser ? 3.0 : 3.0);

    const comissaoEmbarcadorPorVeiculo = Number((loadedVehiclesTotal * embarcadorVehicleRate).toFixed(2));
    const totalComissaoEmbarcador = Number((comissaoEmbarcador + comissaoEmbarcadorPorVeiculo).toFixed(2));

    // Comissão Vendedor (Base por Veículo Carregado): demais usuários (exclui Embarcadores já somados em Comissão Embarcadores)
    const unitVehicleCommissionRate = users
      .filter(u => u.active !== false && !isEmbarcadorVehicleUser(u) && u.vehicleCommissionValue !== undefined && Number(u.vehicleCommissionValue) > 0)
      .reduce((sum, u) => sum + Number(u.vehicleCommissionValue || 0), 0);
    const comissaoPorVeiculoTotal = unitVehicleCommissionRate > 0
      ? Number((loadedVehiclesTotal * unitVehicleCommissionRate).toFixed(2))
      : 0;

    // Comissões
    const totalComissoes = comissaoAgSP + comissaoAgGO + comissaoAgPR + comissaoComercial +
                           comissaoUnidade + totalComissaoEmbarcador + comissaoCliente + comissaoVendedorExplicit + comissaoPorVeiculoTotal;

    const percentComissoesSobreFat = somaFaturamento > 0 ? (totalComissoes / somaFaturamento) * 100 : 0;
    const countVehicles = loadedVehiclesTotal > 0 ? loadedVehiclesTotal : vehicleCount;
    const valorComissaoPorVeiculo = unitVehicleCommissionRate > 0
      ? unitVehicleCommissionRate
      : (countVehicles > 0 ? totalComissoes / countVehicles : 0);

    // Margem Bruta
    const margemBrutaValor = somaFaturamento - totalDriverFreights - pedagioTotal;
    const rawMargemBrutaPercent = somaFaturamento > 0 ? (margemBrutaValor / somaFaturamento) * 100 : 0;
    const margemBrutaPercent = Math.max(-100, Math.min(100, rawMargemBrutaPercent));

    // Acumulado Geral (todos os meses, independente do filtro de período) para Crédito PIS/COFINS e Prejuízos
    let creditoPisCofinsAcumulado = 0;
    let prejuizosAcumulado = 0;
    let prejuizosAcumuladoCount = 0;

    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cargo = cargoMap.get(s.cargoId);
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));

      if (hasCte) {
        const autoOrRealCredit = s.realProfitData?.generatedCredit ?? (s.documents as any)?.generated_credit;
        const creditVal = (autoOrRealCredit !== undefined && Number(autoOrRealCredit) > 0)
          ? Number(autoOrRealCredit)
          : Number(exp.generatedCredit || 0);
        creditoPisCofinsAcumulado += creditVal;
      }

      const sStays = (stays || []).filter(stay => isStayForShipment(stay, s));
      const demurrageRev = sStays.reduce((sum, st) => sum + (st.approvedValue || 0), 0);
      const demurragePaid = sStays.reduce((sum, st) => sum + (st.driverPaidValue || 0), 0);
      const netProfitWithStay = Number((exp.netProfit + (demurrageRev - demurragePaid)).toFixed(2));
      const isNegativeNetProfit = hasCte && netProfitWithStay < -0.01;
      const lossFromNet = isNegativeNetProfit ? Math.abs(netProfitWithStay) : 0;
      const explicitAddCost = Number(
        s.additionalCostValue ?? s.additionalCost?.value ?? (s.documents as any)?.additional_cost?.value ?? 0
      );
      if (explicitAddCost > 0 || isNegativeNetProfit) {
        prejuizosAcumulado += (explicitAddCost > 0 && isNegativeNetProfit)
          ? Math.max(explicitAddCost, lossFromNet)
          : (isNegativeNetProfit ? lossFromNet : explicitAddCost);
        prejuizosAcumuladoCount += 1;
      }
    }

    // Resultados de Adiantamento e Saldo
    const totalAdiantamentoESaldo = totalPgAdiantamento + totalPgSaldo;
    const percPgAdiantamento = somaFaturamento > 0 ? (totalPgAdiantamento / somaFaturamento) * 100 : 0;
    const percPgSaldo = somaFaturamento > 0 ? (totalPgSaldo / somaFaturamento) * 100 : 0;
    const percAdiantamentoESaldo = somaFaturamento > 0 ? (totalAdiantamentoESaldo / somaFaturamento) * 100 : 0;

    return {
      faturamento: {
        matriz: faturamentoMatriz,
        agSp: faturamentoAgSP,
        agGo: faturamentoAgGO,
        agPr: faturamentoAgPR,
        total: somaFaturamento,
        vehiclesMatriz: loadedVehiclesMatriz,
        vehiclesAgSP: loadedVehiclesAgSP,
        vehiclesAgGO: loadedVehiclesAgGO,
        vehiclesAgPR: loadedVehiclesAgPR,
        vehiclesTotal: loadedVehiclesMatriz + loadedVehiclesAgSP + loadedVehiclesAgGO + loadedVehiclesAgPR,
        ctesMatriz,
        ctesAgSP,
        ctesAgGO,
        ctesAgPR,
        ctesTotal,
        totalVehiclesMatriz,
        totalVehiclesAgSP,
        totalVehiclesAgGO,
        totalVehiclesAgPR,
        totalVehiclesAll: totalVehiclesMatriz + totalVehiclesAgSP + totalVehiclesAgGO + totalVehiclesAgPR
      },
      faturamentoPorCnpj: {
        mg: faturamentoCnpjMg,
        sp: faturamentoCnpjSp,
        go: faturamentoCnpjGo,
        pr: faturamentoCnpjPr,
        total: faturamentoCnpjMg + faturamentoCnpjSp + faturamentoCnpjGo + faturamentoCnpjPr,
        vehiclesMg: vehiclesCnpjMg,
        vehiclesSp: vehiclesCnpjSp,
        vehiclesGo: vehiclesCnpjGo,
        vehiclesPr: vehiclesCnpjPr,
        vehiclesTotal: vehiclesCnpjMg + vehiclesCnpjSp + vehiclesCnpjGo + vehiclesCnpjPr,
        ctesMg: ctesCnpjMg,
        ctesSp: ctesCnpjSp,
        ctesGo: ctesCnpjGo,
        ctesPr: ctesCnpjPr,
        ctesTotal: ctesCnpjMg + ctesCnpjSp + ctesCnpjGo + ctesCnpjPr
      },
      margemBruta: {
        percent: margemBrutaPercent,
        value: margemBrutaValor
      },
      demonstrativo: {
        nfValor: nfValorFinal,
        nfValorPlus18: nfValorPlus18
      },
      creditoPisCofins: creditoPisCofinsTotal,
      creditoPisCofinsAcumulado,
      prejuizos: {
        total: prejuizosTotal,
        count: prejuizosCount,
        acumulado: prejuizosAcumulado,
        acumuladoCount: prejuizosAcumuladoCount
      },
      impostosCustos: {
        icms: icmsTotal,
        icmsGo,
        icmsPr,
        icmsSp,
        icmsMg,
        icmsGuiaAntecipada,
        taxLoadedVehiclesCount,
        pisCofins: pisCofinsTotal,
        pedagio: taxPedagioTotal,
        inss: inssTotal,
        ir: irTotal,
        seguroRcf: seguroRcfTotal,
        acidente: seguroAcidenteTotal,
        roubo: seguroRouboTotal,
        custi: custiTotal,
        funrural: funruralTotal,
        in2277: in2277Total,
        outros: outrosCustosTotal,
        extra1: extraDriverAddTotal,
        extra2: extraStayTaxTotal,
        extra3: extraOtherDeductionsTotal,
        total: somaImpostosCustos
      },
      comissoes: {
        agSp: comissaoAgSP,
        agGo: comissaoAgGO,
        agPr: comissaoAgPR,
        comercial: comissaoComercial,
        unidade: comissaoUnidade,
        embarcador: totalComissaoEmbarcador,
        cliente: comissaoCliente,
        vendedor: comissaoVendedorExplicit,
        total: totalComissoes,
        percentSobreFat: percentComissoesSobreFat,
        vehicleCount: countVehicles,
        valorPorVeiculo: valorComissaoPorVeiculo,
        comissaoPorVeiculoTotal
      },
      resumoTranscunha: {
        freteEmpresa: Number(somaFaturamento.toFixed(2)),
        freteMotorista: Number(totalDriverFreights.toFixed(2)),
        offSystemDriverPaid: Number(totalOffSystemDriverPaid.toFixed(2)),
        pesoCarregado: Number(totalWeightLoaded.toFixed(2)),
        percFreteMotorista: somaFaturamento > 0 ? (totalDriverFreights / somaFaturamento) * 100 : 0,
        vehiclesCount: loadedVehiclesTotal,
        ctesCount: ctesTotal,
      },
      breakdowns,
      resultado: {
        pgAdiantamento: totalPgAdiantamento,
        percAdiantamento: percPgAdiantamento,
        pgSaldo: totalPgSaldo,
        percSaldo: percPgSaldo,
        adiantamentoESaldo: totalAdiantamentoESaldo,
        percTotal: percAdiantamentoESaldo,
        adicionalRodoviario: totalPgAdiantamento,
        percAdicional: percPgAdiantamento,
        saldoRodoviario: totalPgSaldo,
        adicionalMaisSaldo: totalAdiantamentoESaldo,
      }
    };
  }, [filteredShipments, taxFilteredShipments, taxAllShipmentsInRange, shipments, cargoMap, branches, users, stays]);

  const renderDrilldownBtn = (key: string, title: string, subtitle?: string) => {
    const count = calculated.breakdowns[key]?.length || 0;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setActiveBreakdown({ key, title, subtitle });
        }}
        className={`inline-flex items-center justify-center p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
          count > 0
            ? 'text-blue-500 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-900/40'
            : 'text-slate-300 dark:text-slate-600 hover:text-slate-500'
        }`}
        title={`Ver embarques de ${title} (${count})`}
      >
        <List className="w-3 h-3" />
      </button>
    );
  };

  return (
    <div className="space-y-4 text-slate-800 dark:text-slate-100 font-sans">
      {/* ========================================================= */}
      {/* 1. HEADER SUPERIOR                                       */}
      {/* ========================================================= */}
      <div className="bg-gradient-to-r from-white via-slate-50/80 to-blue-50/40 dark:from-slate-900/95 dark:via-slate-900/90 dark:to-blue-950/30 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm hover:shadow-md transition-shadow duration-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-blue-600 to-sky-500 flex items-center justify-center text-white shadow-lg shadow-blue-600/30 shrink-0">
              <TrendingUp className="w-6 h-6 stroke-[2.5]" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                Resultado Financeiro
              </h1>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Resumo Financeiro — Mensal / Diário
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
          <FinancialAuditLogButton module="result-1" users={users} />
          <button
            type="button"
            onClick={() => {
              const fmtD = (ymd?: string) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? ymd.slice(0, 10).split('-').reverse().join('/') : '');
              const pLabel = taxDateRange.startDate && taxDateRange.endDate
                ? `${fmtD(taxDateRange.startDate)} a ${fmtD(taxDateRange.endDate)}`
                : 'Todos os Períodos';
              generateExecutiveResultSectionsPdf({
                moduleLabel: 'Transcunha • 1º Resultado Financeiro',
                title: '1º Resultado Financeiro — Resumo Executivo',
                subtitle: `${calculated.faturamento.ctesTotal} CT-es emitidos (${calculated.faturamento.vehiclesTotal} viagens)`,
                periodLabel: pLabel,
                fileNamePrefix: '1_resultado_financeiro',
                kpis: [
                  {
                    label: 'Frete Empresa (Transcunha)',
                    value: formatCurrency(calculated.resumoTranscunha.freteEmpresa),
                    sub: `${calculated.faturamento.ctesTotal} CT-es (${calculated.faturamento.vehiclesTotal} viagens)`,
                  },
                  {
                    label: 'Frete Motorista (Transcunha)',
                    value: formatCurrency(calculated.resumoTranscunha.freteMotorista),
                    sub: `${formatPercent(calculated.resumoTranscunha.percFreteMotorista)} s/ Frete Empresa`,
                  },
                  {
                    label: 'Peso Carregado (Transcunha)',
                    value: `${calculated.resumoTranscunha.pesoCarregado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`,
                    sub: `${calculated.faturamento.ctesTotal} CT-es (${calculated.faturamento.vehiclesTotal} viagens)`,
                  },
                  {
                    label: 'Adiantamento + Saldo PIX',
                    value: formatCurrency(calculated.resultado.adiantamentoESaldo),
                    sub: `${calculated.resultado.percTotal.toFixed(1)}% s/ faturamento`,
                  },
                  {
                    label: 'Margem Bruta Operacional',
                    value: formatCurrency(calculated.margemBruta.value),
                    sub: `Margem: ${calculated.margemBruta.percent.toFixed(2)}%`,
                    highlight: true,
                  },
                ],
                sections: [
                  {
                    sectionTitle: '1. Faturamento por Filial / CNPJ Emissor',
                    rows: [
                      { label: 'Matriz (MG • 0001-92)', detail: `${calculated.faturamentoPorCnpj.ctesMg} CT-es (${calculated.faturamentoPorCnpj.vehiclesMg} viagens)`, value: formatCurrency(calculated.faturamentoPorCnpj.mg) },
                      { label: 'Filial SP (0002-73)', detail: `${calculated.faturamentoPorCnpj.ctesSp} CT-es (${calculated.faturamentoPorCnpj.vehiclesSp} viagens)`, value: formatCurrency(calculated.faturamentoPorCnpj.sp) },
                      { label: 'Filial GO (0004-35)', detail: `${calculated.faturamentoPorCnpj.ctesGo} CT-es (${calculated.faturamentoPorCnpj.vehiclesGo} viagens)`, value: formatCurrency(calculated.faturamentoPorCnpj.go) },
                      { label: 'Filial PR (0003-54)', detail: `${calculated.faturamentoPorCnpj.ctesPr} CT-es (${calculated.faturamentoPorCnpj.vehiclesPr} viagens)`, value: formatCurrency(calculated.faturamentoPorCnpj.pr) },
                      { label: 'Faturamento Total Consolidado', detail: `${calculated.faturamentoPorCnpj.ctesTotal} CT-es (${calculated.faturamentoPorCnpj.vehiclesTotal} viagens)`, value: formatCurrency(calculated.faturamentoPorCnpj.total), isTotal: true },
                    ],
                  },
                  {
                    sectionTitle: '2. Pagamentos Líquidos aos Motoristas (PIX / Conta)',
                    rows: [
                      { label: 'Total pg Adiantamento', detail: `${calculated.resultado.percAdiantamento.toFixed(1)}% s/ faturamento`, value: formatCurrency(calculated.resultado.pgAdiantamento) },
                      { label: 'Total pg Saldo', detail: `${calculated.resultado.percSaldo.toFixed(1)}% s/ faturamento`, value: formatCurrency(calculated.resultado.pgSaldo) },
                      { label: 'Total Adiantamento + Saldo', detail: `${calculated.resultado.percTotal.toFixed(1)}% s/ faturamento`, value: formatCurrency(calculated.resultado.adiantamentoESaldo), isTotal: true },
                    ],
                  },
                  {
                    sectionTitle: '3. Impostos, Seguros e Deduções Operacionais',
                    rows: [
                      { label: 'ICMS Matriz MG', value: formatCurrency(calculated.impostosCustos.icmsMg) },
                      { label: 'ICMS Filial SP', value: formatCurrency(calculated.impostosCustos.icmsSp) },
                      { label: 'ICMS Filial GO', value: formatCurrency(calculated.impostosCustos.icmsGo) },
                      { label: 'ICMS Filial PR', value: formatCurrency(calculated.impostosCustos.icmsPr) },
                      { label: 'ICMS Guia Antecipada (Informativo)', detail: 'Já incluso na filial faturadora', value: formatCurrency(calculated.impostosCustos.icmsGuiaAntecipada) },
                      { label: 'PIS / COFINS (Imposto Federal)', detail: `Crédito gerado: ${formatCurrency(calculated.creditoPisCofins)}`, value: formatCurrency(calculated.impostosCustos.pisCofins) },
                      { label: 'Vale-Pedágio (Tag Empresa)', value: formatCurrency(calculated.impostosCustos.pedagio) },
                      { label: 'INSS Patronal', value: formatCurrency(calculated.impostosCustos.inss) },
                      { label: 'Custo Financeiro / Juros', value: formatCurrency(calculated.impostosCustos.ir) },
                      { label: 'Seguro RCV', detail: `${calculated.impostosCustos.taxLoadedVehiclesCount} veículos × R$ 5,00`, value: formatCurrency(calculated.impostosCustos.seguroRcf) },
                      { label: 'Seguro Acidente (0,0125%)', value: formatCurrency(calculated.impostosCustos.acidente) },
                      { label: 'Seguro Roubo (0,0125%)', value: formatCurrency(calculated.impostosCustos.roubo) },
                      { label: 'Consultas GR / Outros Custos', value: formatCurrency(calculated.impostosCustos.outros + calculated.impostosCustos.custi) },
                      { label: 'Total de Impostos e Deduções', value: formatCurrency(calculated.impostosCustos.total), isTotal: true },
                    ],
                  },
                  {
                    sectionTitle: '4. Comissões e Resultado Final',
                    rows: [
                      { label: 'Comissões Agências (SP / GO / PR)', value: formatCurrency(calculated.comissoes.agSp + calculated.comissoes.agGo + calculated.comissoes.agPr) },
                      { label: 'Comissão Comercial / Unidade / Embarcador', value: formatCurrency(calculated.comissoes.comercial + calculated.comissoes.unidade + calculated.comissoes.embarcador + calculated.comissoes.comissaoPorVeiculoTotal) },
                      { label: 'Total de Comissões', detail: `${calculated.comissoes.percentSobreFat.toFixed(2)}% s/ faturamento`, value: formatCurrency(calculated.comissoes.total) },
                      { label: 'Margem Bruta Apurada', detail: `${calculated.margemBruta.percent.toFixed(2)}%`, value: formatCurrency(calculated.margemBruta.value), isTotal: true },
                    ],
                  },
                ],
              });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm transition-all cursor-pointer active:scale-95"
            title="Gerar PDF executivo do 1º Resultado Financeiro"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Gerar PDF</span>
          </button>
          </div>
        </div>
      </div>

      {/* Barra Unificada de Filtro de Período */}
      <PeriodFilterBar
        value={periodFilter}
        onChange={setPeriodFilter}
        customStartDate={customStartDate}
        customEndDate={customEndDate}
        onCustomStartChange={setCustomStartDate}
        onCustomEndChange={setCustomEndDate}
        startDate={taxDateRange.startDate}
        endDate={taxDateRange.endDate}
        extraRight={
          <FinancialParityBanner
            report={parityReport}
            contextLabel="1º Resultado × Planilha"
          />
        }
      />

      {/* ========================================================= */}
      {/* RESUMO OPERACIONAL TRANSCUNHA (FRETE EMPRESA / MOTORISTA / PESO) */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Card 1: Frete Empresa */}
        <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-blue-200/80 dark:border-blue-800/60 p-4 shadow-sm hover:shadow-md transition-all">
          <CalcInfoTooltip
            title="Frete Empresa (1º Resultado)"
            formula="Σ Frete Bruto (CT-e) dos Embarques Ativos com CT-e Emitido no Período"
            placement="top-right"
            items={[
              { label: 'CT-es Ativos', value: `${calculated.resumoTranscunha.ctesCount} CT-e(s)`, sign: 'info', highlight: 'cyan' },
              { label: 'Viagens Faturadas', value: `${calculated.resumoTranscunha.vehiclesCount} viagem(ns)`, sign: 'info', highlight: 'slate' },
              { label: 'Total Frete Empresa', value: formatCurrency(calculated.resumoTranscunha.freteEmpresa), sign: '=', highlight: 'emerald' },
            ]}
            description="Mesma regra única da Planilha Controladoria: soma o valor bruto de frete dos embarques não cancelados com CT-e emitido no período."
          />
          <div className="flex items-center justify-between gap-2 mb-2.5 pr-6">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <span className="text-xs font-black uppercase tracking-wider text-blue-700 dark:text-blue-400 truncate">
                {renderEditableLabel('resumo_frete_empresa', 'Frete Empresa')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {renderDrilldownBtn('resumo_frete_empresa', 'Frete Empresa (Transcunha)', 'CT-es emitidos no período')}
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/70">
                Transcunha
              </span>
            </div>
          </div>
          <div className="bg-slate-50/90 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 border border-slate-200/70 dark:border-slate-700/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Transcunha
            </span>
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight block mt-0.5">
              {formatCurrency(calculated.resumoTranscunha.freteEmpresa)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-2 px-0.5">
            <span>CT-es faturados no período</span>
            <span
              className="font-bold text-blue-600 dark:text-blue-400"
              title={
                calculated.resumoTranscunha.ctesCount !== calculated.resumoTranscunha.vehiclesCount
                  ? `${calculated.resumoTranscunha.ctesCount} CT-es ativos emitidos em ${calculated.resumoTranscunha.vehiclesCount} viagens (inclui embarques multi-CT-e)`
                  : `${calculated.resumoTranscunha.ctesCount} CT-es emitidos`
              }
            >
              {calculated.resumoTranscunha.ctesCount} {calculated.resumoTranscunha.ctesCount === 1 ? 'CT-e' : 'CT-es'}
              {calculated.resumoTranscunha.ctesCount !== calculated.resumoTranscunha.vehiclesCount && (
                <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 ml-1">
                  ({calculated.resumoTranscunha.vehiclesCount} viag.)
                </span>
              )}
            </span>
          </div>
        </div>

        {/* Card 2: Frete Motorista */}
        <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-amber-200/80 dark:border-amber-700/60 p-4 shadow-sm hover:shadow-md transition-all">
          <CalcInfoTooltip
            title="Frete Motorista (1º Resultado)"
            formula="Σ Frete Motorista Líquido Sincronizado | % = (Frete Mot. ÷ Frete Empresa) × 100"
            placement="top-right"
            items={[
              { label: 'Frete Motorista Total', value: formatCurrency(calculated.resumoTranscunha.freteMotorista), sign: '=', highlight: 'amber' },
              ...(calculated.resumoTranscunha.offSystemDriverPaid > 0
                ? [{ label: 'Pago por Fora (Atua)', value: formatCurrency(calculated.resumoTranscunha.offSystemDriverPaid), sign: 'info' as const, highlight: 'cyan' as const }]
                : []),
              { label: '% sobre Frete Empresa', value: formatPercent(calculated.resumoTranscunha.percFreteMotorista), sign: 'info', highlight: 'rose' },
            ]}
            description="Total de fretes pagos/devidos aos motoristas nos embarques com CT-e do período, sincronizado com o padrão Atua e separado de valores pagos por fora."
          />
          <div className="flex items-center justify-between gap-2 mb-2.5 pr-6">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Truck className="w-4 h-4" />
              </div>
              <span className="text-xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 truncate">
                {renderEditableLabel('resumo_frete_motorista', 'Frete Motorista')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {renderDrilldownBtn('resumo_frete_motorista', 'Frete Motorista (Transcunha)', 'Sincronizado com padrão Atua')}
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/70">
                Transcunha
              </span>
            </div>
          </div>
          <div className="bg-slate-50/90 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 border border-slate-200/70 dark:border-slate-700/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Transcunha
            </span>
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight block mt-0.5">
              {formatCurrency(calculated.resumoTranscunha.freteMotorista)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-2 px-0.5">
            <span>
              {calculated.resumoTranscunha.offSystemDriverPaid > 0
                ? `Por fora do Atua: ${formatCurrency(calculated.resumoTranscunha.offSystemDriverPaid)}`
                : 'Participação sobre Frete Empresa'}
            </span>
            <span className="font-bold text-amber-600 dark:text-amber-400">
              {formatPercent(calculated.resumoTranscunha.percFreteMotorista)}
            </span>
          </div>
        </div>

        {/* Card 3: Peso Carregado */}
        <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-purple-200/80 dark:border-purple-800/60 p-4 shadow-sm hover:shadow-md transition-all">
          <CalcInfoTooltip
            title="Peso Carregado (Tonelagem)"
            formula="Σ Tonelagem Carregada dos Embarques Faturados | Média = Total ÷ Viagens"
            placement="top-right"
            items={[
              { label: 'Peso Total Carregado', value: `${calculated.resumoTranscunha.pesoCarregado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`, sign: '=', highlight: 'indigo' },
              {
                label: 'Média por Viagem',
                value: calculated.resumoTranscunha.vehiclesCount > 0
                  ? `${(calculated.resumoTranscunha.pesoCarregado / calculated.resumoTranscunha.vehiclesCount).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`
                  : '0,00 t',
                sign: 'info',
                highlight: 'cyan',
              },
            ]}
            description="Soma normalizada (em toneladas) do peso carregado nos embarques efetivamente faturados no período."
          />
          <div className="flex items-center justify-between gap-2 mb-2.5 pr-6">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                <Scale className="w-4 h-4" />
              </div>
              <span className="text-xs font-black uppercase tracking-wider text-purple-700 dark:text-purple-400 truncate">
                {renderEditableLabel('resumo_peso_carregado', 'Peso Carregado')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {renderDrilldownBtn('resumo_peso_carregado', 'Peso Carregado (Transcunha)', 'Tonelagem faturada (t)')}
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200/70 dark:border-purple-800/70">
                Transcunha
              </span>
            </div>
          </div>
          <div className="bg-slate-50/90 dark:bg-slate-800/60 rounded-xl px-3.5 py-2.5 border border-slate-200/70 dark:border-slate-700/70">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Transcunha
            </span>
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight block mt-0.5">
              {calculated.resumoTranscunha.pesoCarregado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mt-2 px-0.5">
            <span>Média por viagem faturada</span>
            <span className="font-bold text-purple-600 dark:text-purple-400">
              {calculated.resumoTranscunha.vehiclesCount > 0
                ? `${(calculated.resumoTranscunha.pesoCarregado / calculated.resumoTranscunha.vehiclesCount).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t/viag.`
                : '0,00 t/viag.'}
            </span>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 2. SEÇÃO 1: FATURAMENTO + MARGEM + DEMONSTRATIVO + NOVOS  */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        
        {/* Card 1: Faturamento (Filiais) */}
        <div className="relative lg:col-span-5 bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-3.5 shadow-sm flex flex-col justify-between">
          <CalcInfoTooltip
            title="Faturamento por Filial e CNPJ"
            formula="Total = Matriz (MG) + Filial SP + Filial GO + Filial PR (CT-es Emitidos)"
            placement="top-right"
            items={[
              { label: `Matriz MG (${calculated.faturamentoPorCnpj.ctesMg} CT-es)`, value: formatCurrency(calculated.faturamentoPorCnpj.mg), sign: '+', highlight: 'slate' },
              { label: `Filial SP (${calculated.faturamentoPorCnpj.ctesSp} CT-es)`, value: formatCurrency(calculated.faturamentoPorCnpj.sp), sign: '+', highlight: 'cyan' },
              { label: `Filial GO (${calculated.faturamentoPorCnpj.ctesGo} CT-es)`, value: formatCurrency(calculated.faturamentoPorCnpj.go), sign: '+', highlight: 'emerald' },
              { label: `Filial PR (${calculated.faturamentoPorCnpj.ctesPr} CT-es)`, value: formatCurrency(calculated.faturamentoPorCnpj.pr), sign: '+', highlight: 'amber' },
              { label: 'Faturamento Total', value: formatCurrency(calculated.faturamento.total), sign: '=', highlight: 'indigo' },
            ]}
            description="Na linha superior, Ag. SP / GO / PR exibem a comissão de agência do Relatório Comercial e Total soma o faturamento global. Abaixo, o rateio fiscal exato pelo CNPJ faturador do CT-e."
          />
          <div>
            <div className="flex items-center gap-2 mb-2.5">
              <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                <FileText className="w-3.5 h-3.5" />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
                  {renderEditableLabel('sec_faturamento', 'Faturamento')}
                </h2>
                <p className="text-[10px] text-slate-400 dark:text-slate-500">
                  Referente aos CT-es emitidos
                </p>
              </div>
            </div>

            {/* Grid com 5 Filiais: Matriz, Ag. SP, Ag GO, Ag PR, Total */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 mt-1">
              {/* Matriz */}
              <div className="flex flex-col text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  <Truck className="w-3 h-3 text-slate-400 shrink-0" />
                  {renderEditableLabel('fat_matriz', 'Matriz')}
                </div>
                <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white">
                  <span>{formatCurrency(calculated.faturamento.matriz)}</span>
                  {renderDrilldownBtn('fat_matriz', 'Faturamento Matriz', 'Por Agência')}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamento.ctesMatriz} CT-es em ${calculated.faturamento.vehiclesMatriz} viagens`}>
                  {calculated.faturamento.ctesMatriz} {calculated.faturamento.ctesMatriz === 1 ? 'CT-e' : 'CT-es'}
                  {calculated.faturamento.ctesMatriz !== calculated.faturamento.vehiclesMatriz && (
                    <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                      {calculated.faturamento.vehiclesMatriz} viagens
                    </span>
                  )}
                </span>
              </div>

              {/* Ag. SP */}
              <div className="flex flex-col text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="Agência SP (Comissão conforme Relatório Comercial): RAFAEL PINHEIRO + RAFAEL TARANTELLI">
                  <Truck className="w-3 h-3 text-blue-500 shrink-0" />
                  {renderEditableLabel('fat_ag_sp', 'Ag. SP')}
                </div>
                <span className="text-[9px] text-blue-600 dark:text-blue-400 font-bold mb-0.5 truncate block">
                  Rafael P. & Tarantelli
                </span>
                <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white" title="Comissão da Agência (Relatório Comercial)">
                  <span>{formatCurrency(calculated.comissoes.agSp)}</span>
                  {renderDrilldownBtn('com_ag_sp', 'Comissão Ag. SP', 'Rafael P. & Tarantelli')}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamento.ctesAgSP} CT-es em ${calculated.faturamento.vehiclesAgSP} viagens`}>
                  {calculated.faturamento.ctesAgSP} {calculated.faturamento.ctesAgSP === 1 ? 'CT-e' : 'CT-es'}
                  {calculated.faturamento.ctesAgSP !== calculated.faturamento.vehiclesAgSP && (
                    <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                      {calculated.faturamento.vehiclesAgSP} viagens
                    </span>
                  )}
                </span>
              </div>

              {/* Ag GO */}
              <div className="flex flex-col text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="Agência GO (Comissão conforme Relatório Comercial): Maurício">
                  <Truck className="w-3 h-3 text-emerald-500 shrink-0" />
                  {renderEditableLabel('fat_ag_go', 'Ag GO')}
                </div>
                <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-bold mb-0.5 truncate block">
                  Maurício
                </span>
                <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white" title="Comissão da Agência (Relatório Comercial)">
                  <span>{formatCurrency(calculated.comissoes.agGo)}</span>
                  {renderDrilldownBtn('com_ag_go', 'Comissão Ag. GO', 'Maurício')}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamento.ctesAgGO} CT-es em ${calculated.faturamento.vehiclesAgGO} viagens`}>
                  {calculated.faturamento.ctesAgGO} {calculated.faturamento.ctesAgGO === 1 ? 'CT-e' : 'CT-es'}
                  {calculated.faturamento.ctesAgGO !== calculated.faturamento.vehiclesAgGO && (
                    <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                      {calculated.faturamento.vehiclesAgGO} viagens
                    </span>
                  )}
                </span>
              </div>

              {/* Ag PR */}
              <div className="flex flex-col text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1" title="Agência PR (Comissão conforme Relatório Comercial)">
                  <Truck className="w-3 h-3 text-slate-400 shrink-0" />
                  {renderEditableLabel('fat_ag_pr', 'Ag PR')}
                </div>
                <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white" title="Comissão da Agência (Relatório Comercial)">
                  <span>{formatCurrency(calculated.comissoes.agPr)}</span>
                  {renderDrilldownBtn('com_ag_pr', 'Comissão Ag. PR')}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamento.ctesAgPR} CT-es em ${calculated.faturamento.vehiclesAgPR} viagens`}>
                  {calculated.faturamento.ctesAgPR} {calculated.faturamento.ctesAgPR === 1 ? 'CT-e' : 'CT-es'}
                  {calculated.faturamento.ctesAgPR !== calculated.faturamento.vehiclesAgPR && (
                    <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                      {calculated.faturamento.vehiclesAgPR} viagens
                    </span>
                  )}
                </span>
              </div>

              {/* Total Geral com Destaque Azul */}
              <div className="col-span-2 sm:col-span-1 flex flex-col text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300 mb-1">
                  <Users className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                  {renderEditableLabel('fat_total', 'Total')}
                </div>
                <div className="bg-blue-50/90 border border-blue-200/80 dark:bg-blue-950/40 dark:border-blue-800 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-blue-950 dark:text-blue-100">
                  <span>{formatCurrency(calculated.faturamento.total)}</span>
                  {renderDrilldownBtn('fat_total', 'Faturamento Total', 'Todas as Filiais')}
                </div>
                <span className="text-[10px] text-blue-600 dark:text-blue-400 mt-1 font-bold block" title={`${calculated.faturamento.ctesTotal} CT-es ativos em ${calculated.faturamento.vehiclesTotal} viagens`}>
                  {calculated.faturamento.ctesTotal} {calculated.faturamento.ctesTotal === 1 ? 'CT-e' : 'CT-es'}
                  {calculated.faturamento.ctesTotal !== calculated.faturamento.vehiclesTotal && (
                    <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                      {calculated.faturamento.vehiclesTotal} viagens
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Paralelo: Faturamento por CNPJ (Filial) independente do operador */}
            <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="text-[11px] font-black text-slate-800 dark:text-slate-100">
                    {renderEditableLabel('sec_faturamento_cnpj', 'Faturamento por CNPJ (Filial)')}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 dark:text-slate-500">
                  Independente do operador
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {/* Matriz (MG) */}
                <div className="flex flex-col text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="CNPJ: 36.203.306/0001-92">
                    <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>Matriz (MG)</span>
                  </div>
                  <span className="text-[8.5px] text-slate-400 dark:text-slate-500 font-mono mb-0.5 truncate block">
                    0001-92
                  </span>
                  <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white">
                    <span>{formatCurrency(calculated.faturamentoPorCnpj.mg)}</span>
                    {renderDrilldownBtn('fat_cnpj_mg', 'Faturamento CNPJ Matriz (MG)', '0001-92')}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamentoPorCnpj.ctesMg} CT-es em ${calculated.faturamentoPorCnpj.vehiclesMg} viagens`}>
                    {calculated.faturamentoPorCnpj.ctesMg} {calculated.faturamentoPorCnpj.ctesMg === 1 ? 'CT-e' : 'CT-es'}
                    {calculated.faturamentoPorCnpj.ctesMg !== calculated.faturamentoPorCnpj.vehiclesMg && (
                      <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                        {calculated.faturamentoPorCnpj.vehiclesMg} viagens
                      </span>
                    )}
                  </span>
                </div>

                {/* Filial SP */}
                <div className="flex flex-col text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="CNPJ: 36.203.306/0002-73">
                    <Building2 className="w-3 h-3 text-blue-500 shrink-0" />
                    <span>Filial SP</span>
                  </div>
                  <span className="text-[8.5px] text-blue-500/80 dark:text-blue-400/80 font-mono mb-0.5 truncate block">
                    0002-73
                  </span>
                  <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white">
                    <span>{formatCurrency(calculated.faturamentoPorCnpj.sp)}</span>
                    {renderDrilldownBtn('fat_cnpj_sp', 'Faturamento CNPJ Filial SP', '0002-73')}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamentoPorCnpj.ctesSp} CT-es em ${calculated.faturamentoPorCnpj.vehiclesSp} viagens`}>
                    {calculated.faturamentoPorCnpj.ctesSp} {calculated.faturamentoPorCnpj.ctesSp === 1 ? 'CT-e' : 'CT-es'}
                    {calculated.faturamentoPorCnpj.ctesSp !== calculated.faturamentoPorCnpj.vehiclesSp && (
                      <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                        {calculated.faturamentoPorCnpj.vehiclesSp} viagens
                      </span>
                    )}
                  </span>
                </div>

                {/* Filial GO */}
                <div className="flex flex-col text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="CNPJ: 36.203.306/0004-35">
                    <Building2 className="w-3 h-3 text-emerald-500 shrink-0" />
                    <span>Filial GO</span>
                  </div>
                  <span className="text-[8.5px] text-emerald-600/80 dark:text-emerald-400/80 font-mono mb-0.5 truncate block">
                    0004-35
                  </span>
                  <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white">
                    <span>{formatCurrency(calculated.faturamentoPorCnpj.go)}</span>
                    {renderDrilldownBtn('fat_cnpj_go', 'Faturamento CNPJ Filial GO', '0004-35')}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamentoPorCnpj.ctesGo} CT-es em ${calculated.faturamentoPorCnpj.vehiclesGo} viagens`}>
                    {calculated.faturamentoPorCnpj.ctesGo} {calculated.faturamentoPorCnpj.ctesGo === 1 ? 'CT-e' : 'CT-es'}
                    {calculated.faturamentoPorCnpj.ctesGo !== calculated.faturamentoPorCnpj.vehiclesGo && (
                      <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                        {calculated.faturamentoPorCnpj.vehiclesGo} viagens
                      </span>
                    )}
                  </span>
                </div>

                {/* Filial PR */}
                <div className="flex flex-col text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-0.5" title="CNPJ: 36.203.306/0003-54">
                    <Building2 className="w-3 h-3 text-amber-500 shrink-0" />
                    <span>Filial PR</span>
                  </div>
                  <span className="text-[8.5px] text-amber-600/80 dark:text-amber-400/80 font-mono mb-0.5 truncate block">
                    0003-54
                  </span>
                  <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-slate-800 dark:text-white">
                    <span>{formatCurrency(calculated.faturamentoPorCnpj.pr)}</span>
                    {renderDrilldownBtn('fat_cnpj_pr', 'Faturamento CNPJ Filial PR', '0003-54')}
                  </div>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-semibold block" title={`${calculated.faturamentoPorCnpj.ctesPr} CT-es em ${calculated.faturamentoPorCnpj.vehiclesPr} viagens`}>
                    {calculated.faturamentoPorCnpj.ctesPr} {calculated.faturamentoPorCnpj.ctesPr === 1 ? 'CT-e' : 'CT-es'}
                    {calculated.faturamentoPorCnpj.ctesPr !== calculated.faturamentoPorCnpj.vehiclesPr && (
                      <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                        {calculated.faturamentoPorCnpj.vehiclesPr} viagens
                      </span>
                    )}
                  </span>
                </div>

                {/* Total CNPJs */}
                <div className="col-span-2 sm:col-span-1 flex flex-col text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mb-0.5">
                    <Building2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span>Total CNPJs</span>
                  </div>
                  <span className="text-[8.5px] text-indigo-500/80 dark:text-indigo-400/80 font-medium mb-0.5 truncate block">
                    Todas Filiais
                  </span>
                  <div className="bg-indigo-50/90 border border-indigo-200/80 dark:bg-indigo-950/40 dark:border-indigo-800 rounded-xl p-2 min-h-[40px] flex items-center justify-center gap-1 text-[11px] font-black text-indigo-950 dark:text-indigo-100">
                    <span>{formatCurrency(calculated.faturamentoPorCnpj.total)}</span>
                    {renderDrilldownBtn('fat_cnpj_total', 'Faturamento Total (CNPJs)', 'Todas Filiais')}
                  </div>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 mt-1 font-bold block" title={`${calculated.faturamentoPorCnpj.ctesTotal} CT-es ativos em ${calculated.faturamentoPorCnpj.vehiclesTotal} viagens`}>
                    {calculated.faturamentoPorCnpj.ctesTotal} {calculated.faturamentoPorCnpj.ctesTotal === 1 ? 'CT-e' : 'CT-es'}
                    {calculated.faturamentoPorCnpj.ctesTotal !== calculated.faturamentoPorCnpj.vehiclesTotal && (
                      <span className="block text-[9px] font-medium text-slate-400 dark:text-slate-500 leading-tight">
                        {calculated.faturamentoPorCnpj.vehiclesTotal} viagens
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Margem Bruta (Compacto) */}
        <div className="relative lg:col-span-2 bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-3.5 shadow-sm flex flex-col justify-between">
          <CalcInfoTooltip
            title="Margem Bruta (1º Resultado)"
            formula="Faturamento Total − Impostos/Custos − Acertos Motoristas − Comissões"
            placement="top-right"
            items={[
              { label: 'Faturamento Total', value: formatCurrency(calculated.faturamento.total), sign: '+', highlight: 'cyan' },
              { label: 'Impostos / Custos / Ded.', value: formatCurrency(calculated.impostosCustos.total), sign: '-', highlight: 'rose' },
              { label: 'Acertos Motorista (PIX)', value: formatCurrency(calculated.resultado.adiantamentoESaldo), sign: '-', highlight: 'amber' },
              { label: 'Comissões', value: formatCurrency(calculated.comissoes.total), sign: '-', highlight: 'rose' },
              { label: `Margem (${formatPercent(calculated.margemBruta.percent)})`, value: formatCurrency(calculated.margemBruta.value), sign: '=', highlight: calculated.margemBruta.value >= 0 ? 'emerald' : 'rose' },
            ]}
            description="Margem de contribuição operacional do 1º Resultado após deduzir tributos diretos, pagamentos líquidos ao motorista e comissões."
          />
          <div className="flex items-center gap-1.5 mb-2 pr-6">
            <div className={`w-6 h-6 rounded-full text-white flex items-center justify-center font-black text-[11px] shrink-0 ${calculated.margemBruta.value >= 0 ? 'bg-emerald-600' : 'bg-rose-600'}`}>
              %
            </div>
            <h2 className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
              {renderEditableLabel('sec_margem_bruta', 'Margem Bruta')}
            </h2>
          </div>

          <div className={`rounded-xl p-2.5 my-auto flex flex-col items-center justify-center text-center border ${
            calculated.margemBruta.value >= 0
              ? 'bg-emerald-50/70 border-emerald-200/70 dark:bg-emerald-950/30 dark:border-emerald-800/50'
              : 'bg-rose-50/70 border-rose-200/70 dark:bg-rose-950/30 dark:border-rose-800/50'
          }`}>
            <span className={`text-xl font-black ${calculated.margemBruta.value >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
              {formatPercent(calculated.margemBruta.percent)}
            </span>
            <span className={`text-[11px] font-bold mt-0.5 ${calculated.margemBruta.value >= 0 ? 'text-emerald-600/90 dark:text-emerald-400' : 'text-rose-600/90 dark:text-rose-400'}`}>
              {formatCurrency(calculated.margemBruta.value)}
            </span>
          </div>

          <span className="text-[10px] text-slate-400 text-center block mt-1">Margem Operacional</span>
        </div>

        {/* Card 3: Demonstrativo (Compacto) */}
        <div className="relative lg:col-span-2 bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-3.5 shadow-sm flex flex-col justify-between">
          <CalcInfoTooltip
            title="Demonstrativo de Mercadorias (NF)"
            formula="NF Valor = Σ Valor da NF-e | NF + 18% = NF Valor × 1,18"
            placement="top-right"
            items={[
              { label: 'NF Valor (Mercadoria)', value: formatCurrency(calculated.demonstrativo.nfValor), sign: 'info', highlight: 'cyan' },
              { label: 'NF Valor + 18% (Base Export.)', value: formatCurrency(calculated.demonstrativo.nfValorPlus18), sign: '=', highlight: 'indigo' },
            ]}
            description="Base de valor das notas fiscais transportadas nos embarques faturados; o acréscimo de 18% serve de referência para base de seguro/exportação."
          />
          <div>
            <div className="flex items-center gap-2 mb-2.5 pr-6">
              <div className="w-6 h-6 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                <FileText className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
                {renderEditableLabel('sec_demonstrativo', 'Demonstrativo')}
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {/* NF Valor */}
              <div className="flex items-center justify-between bg-slate-100 dark:bg-slate-800/80 rounded-xl px-2.5 py-2 gap-1">
                <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">
                  {renderEditableLabel('demo_nf_valor', 'NF Valor')}
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-black text-slate-800 dark:text-white">
                    {formatCurrency(calculated.demonstrativo.nfValor)}
                  </span>
                  {renderDrilldownBtn('demo_nf_valor', 'NF Valor', 'Demonstrativo')}
                </div>
              </div>

              {/* NF Valor + 18% */}
              <div className="flex items-center justify-between bg-slate-100 dark:bg-slate-800/80 rounded-xl px-2.5 py-2 gap-1">
                <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">
                  {renderEditableLabel('demo_nf_18', 'NF + 18%')}
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-black text-slate-800 dark:text-white">
                    {formatCurrency(calculated.demonstrativo.nfValorPlus18)}
                  </span>
                  {renderDrilldownBtn('demo_nf_18', 'NF + 18%', 'Base Seguro Exportação')}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 4 & 5: Crédito PIS/COFINS + Prejuízos (Divididos: Período vs Acumulado Meses) */}
        <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
          {/* Crédito PIS/COFINS */}
          <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/50 p-3 shadow-sm flex flex-col justify-between gap-2">
            <CalcInfoTooltip
              title="Crédito PIS/COFINS"
              formula="Σ Crédito Gerado por Embarque Faturado (Período vs Acumulado)"
              placement="top-right"
              items={[
                { label: 'Crédito no Período', value: formatCurrency(calculated.creditoPisCofins), sign: 'info', highlight: 'emerald' },
                { label: 'Acumulado Todos os Meses', value: formatCurrency(calculated.creditoPisCofinsAcumulado), sign: '=', highlight: 'cyan' },
              ]}
              description="Crédito fiscal de PIS/COFINS gerado nas operações elegíveis (subcontratação/exportação) para compensação no 2º Resultado."
            />
            <div className="flex items-center justify-between gap-2 min-w-0 pr-6">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <h2 className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
                  {renderEditableLabel('card_credito_piscofins', 'Crédito PIS/COFINS')}
                </h2>
              </div>
              {renderDrilldownBtn('credito_piscofins', 'Crédito PIS/COFINS', 'Período Filtrado')}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
                <span className="text-[9px] font-bold text-emerald-700/80 dark:text-emerald-400 block uppercase">Período</span>
                <span className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                  {formatCurrency(calculated.creditoPisCofins)}
                </span>
              </div>
              <div className="bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-xl px-2 py-1.5 text-center" title="Total acumulado de todos os meses (apenas visualização)">
                <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 block uppercase">Acum. Meses</span>
                <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                  {formatCurrency(calculated.creditoPisCofinsAcumulado)}
                </span>
              </div>
            </div>
          </div>

          {/* Prejuízos (Custos Extras / Prejuízos) */}
          <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-rose-200/80 dark:border-rose-800/50 p-3 shadow-sm flex flex-col justify-between gap-2">
            <CalcInfoTooltip
              title="Prejuízos / Custos Extras"
              formula="Σ max(Custo Adicional, |Lucro Líquido Negativo|) por Embarque"
              placement="top-right"
              items={[
                { label: `Período (${calculated.prejuizos.count} emb.)`, value: formatCurrency(calculated.prejuizos.total), sign: 'info', highlight: 'rose' },
                { label: `Acumulado (${calculated.prejuizos.acumuladoCount} emb.)`, value: formatCurrency(calculated.prejuizos.acumulado), sign: '=', highlight: 'amber' },
              ]}
              description="Embarques com margem líquida negativa (incluindo estadias) ou com custos adicionais/avarias lançados."
            />
            <div className="flex items-center justify-between gap-2 min-w-0 pr-6">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
                  <TrendingDown className="w-3.5 h-3.5" />
                </div>
                <h2 className="text-xs font-black text-slate-900 dark:text-white leading-tight truncate">
                  {renderEditableLabel('card_prejuizos', 'Prejuízos')}
                </h2>
              </div>
              {renderDrilldownBtn('prejuizos', 'Prejuízos / Custos Extras', 'Período Filtrado')}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/60 rounded-xl px-2 py-1.5 text-center">
                <span className="text-[9px] font-bold text-rose-700/80 dark:text-rose-400 block uppercase">
                  Período ({calculated.prejuizos.count})
                </span>
                <span className="text-xs font-black text-rose-700 dark:text-rose-300">
                  {formatCurrency(calculated.prejuizos.total)}
                </span>
              </div>
              <div className="bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-xl px-2 py-1.5 text-center" title="Total acumulado de prejuízos de todos os meses (apenas visualização)">
                <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 block uppercase">
                  Acum. Meses ({calculated.prejuizos.acumuladoCount})
                </span>
                <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                  {formatCurrency(calculated.prejuizos.acumulado)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. SEÇÃO 2: IMPOSTOS / CUSTOS / DESCONTOS (14 CARDS)       */}
      {/* ========================================================= */}
      <div className="relative bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm">
        <CalcInfoTooltip
          title="Impostos / Custos / Descontos"
          formula="ICMS (MG+GO+PR+SP) + PIS/COFINS + Pedágio + INSS + GR + Seguros + CIOT + Custo Fixo + IN22 + Extras"
          placement="top-right"
          items={[
            { label: 'ICMS Total (4 Filiais)', value: formatCurrency(calculated.impostosCustos.icmsMg + calculated.impostosCustos.icmsGo + calculated.impostosCustos.icmsPr + calculated.impostosCustos.icmsSp), sign: '+', highlight: 'indigo' },
            { label: 'PIS / COFINS', value: formatCurrency(calculated.impostosCustos.pisCofins), sign: '+', highlight: 'cyan' },
            { label: 'Pedágio Empresa', value: formatCurrency(calculated.impostosCustos.pedagio), sign: '+', highlight: 'amber' },
            { label: 'INSS + IN 22 (PF)', value: formatCurrency(calculated.impostosCustos.inss + calculated.impostosCustos.in2277), sign: '+', highlight: 'rose' },
            { label: 'Seguros (RCV+Acid.+Roubo) + GR', value: formatCurrency(calculated.impostosCustos.seguroRcf + calculated.impostosCustos.acidente + calculated.impostosCustos.roubo + calculated.impostosCustos.ir), sign: '+', highlight: 'amber' },
            { label: 'Total Impostos / Custos', value: formatCurrency(calculated.impostosCustos.total), sign: '=', highlight: 'rose' },
          ]}
          description="Consolida todas as deduções fiscais e operacionais diretas por embarque (Seguro RCV = R$ 5,00/veíc.; Acidente e Roubo = 0,0125%; CIOT = 0,20%; Custo Fixo = 0,35%)."
        />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-purple-600 text-white flex items-center justify-center shrink-0">
              <FlaskConical className="w-4 h-4" />
            </div>
            <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
              {renderEditableLabel('sec_impostos', 'Impostos / Custos / Descontos')}
            </h2>
          </div>
        </div>

        {/* Caixas de Custos/Impostos (ICMS separado por filial + Tributos/Deduções + 3 Cards Extras) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-2 mt-2">
          {/* 1a. ICMS MG (Matriz) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              {renderEditableLabel('tax_icms_mg', 'ICMS MG')}
              {renderDrilldownBtn('tax_icms_mg', 'ICMS MG', 'Matriz (MG)')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.icmsMg)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Matriz (MG)</span>
          </div>

          {/* 1b. ICMS GO */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              {renderEditableLabel('tax_icms_go', 'ICMS GO')}
              {renderDrilldownBtn('tax_icms_go', 'ICMS GO', 'Filial GO')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.icmsGo)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Filial GO</span>
          </div>

          {/* 1c. ICMS PR */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              {renderEditableLabel('tax_icms_pr', 'ICMS PR')}
              {renderDrilldownBtn('tax_icms_pr', 'ICMS PR', 'Filial PR')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.icmsPr)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Filial PR</span>
          </div>

          {/* 1d. ICMS SP */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              {renderEditableLabel('tax_icms_sp', 'ICMS SP')}
              {renderDrilldownBtn('tax_icms_sp', 'ICMS SP', 'Filial SP')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.icmsSp)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Filial SP</span>
          </div>

          {/* 2. PIS/COFINS */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Receipt className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              {renderEditableLabel('tax_piscofins', 'PIS/COFINS')}
              {renderDrilldownBtn('tax_piscofins', 'PIS/COFINS', 'Imposto Federal')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.pisCofins)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Imposto Federal</span>
          </div>

          {/* 3. Pedágio */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <span className="w-3.5 h-3.5 flex items-center justify-center font-black text-[10px] bg-slate-200 dark:bg-slate-700 rounded-sm shrink-0">P</span>
              {renderEditableLabel('tax_pedagio', 'Pedágio')}
              {renderDrilldownBtn('tax_pedagio', 'Pedágio', 'Vale-Pedágio (exclui pago p/ cliente)')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.pedagio)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Vale-Pedágio</span>
          </div>

          {/* 4. INSS (INSS Patronal) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Users className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              {renderEditableLabel('tax_inss', 'INSS')}
              {renderDrilldownBtn('tax_inss', 'INSS Patronal', '4% s/ Frete Mot. PF')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.inss)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">INSS Patronal</span>
          </div>

          {/* 5. IR -> GR (Consultas GR) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <span className="w-3.5 h-3.5 flex items-center justify-center font-black text-[10px] text-purple-600 shrink-0">■</span>
              {renderEditableLabel('tax_gr', 'GR')}
              {renderDrilldownBtn('tax_gr', 'GR (Consultas)', 'Gerenciadora de Risco')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.ir)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Consultas GR</span>
          </div>

          {/* 6. Seguro RCV (Qtd. Veículos × R$ 5,00) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Shield className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              {renderEditableLabel('tax_seguro_rcf', 'Seguro RCV')}
              {renderDrilldownBtn('tax_seguro_rcf', 'Seguro RCV', `${calculated.impostosCustos.taxLoadedVehiclesCount} veíc. × R$ 5,00`)}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.seguroRcf)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">
              {calculated.impostosCustos.taxLoadedVehiclesCount} veíc. × R$ 5,00
            </span>
          </div>

          {/* 7a. Seguro Acidente (0,0125%) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              {renderEditableLabel('tax_acidente', 'Seguro Acidente')}
              {renderDrilldownBtn('tax_acidente', 'Seguro Acidente', 'Alíquota 0,0125%')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.acidente)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">0,0125%</span>
          </div>

          {/* 7b. Seguro Roubo (0,0125%) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Shield className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              {renderEditableLabel('tax_roubo', 'Seguro Roubo')}
              {renderDrilldownBtn('tax_roubo', 'Seguro Roubo', 'Alíquota 0,0125%')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.roubo)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">0,0125%</span>
          </div>

          {/* 8. CUSTI (CIOT) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Database className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              {renderEditableLabel('tax_custi', 'CUSTI')}
              {renderDrilldownBtn('tax_custi', 'CUSTI (CIOT)', '0,20% s/ Frete Mot.')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.custi)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">CIOT</span>
          </div>

          {/* 9. FUN... (Custo Fixo) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Sprout className="w-3.5 h-3.5 text-teal-500 shrink-0" />
              {renderEditableLabel('tax_fun', 'Custo Fixo')}
              {renderDrilldownBtn('tax_fun', 'Custo Fixo', '0,35% s/ Frete Bruto')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.funrural)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Deduções</span>
          </div>

          {/* 10. IN 22... (INSS + SEST/SENAT PF) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <FileText className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
              {renderEditableLabel('tax_in22', 'IN 22 (PF)')}
              {renderDrilldownBtn('tax_in22', 'IN 22 (PF)', 'INSS + SEST/SENAT Retido')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.in2277)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">INSS + SEST/SENAT</span>
          </div>

          {/* 11. Outros (Custo Financeiro) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <MoreHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {renderEditableLabel('tax_outros', 'Outros')}
              {renderDrilldownBtn('tax_outros', 'Outros (Custo Financeiro)')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.impostosCustos.outros)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Custo Financeiro</span>
          </div>

          {/* 12, 13, 14: Demais Custos da Composição das Deduções (títulos editáveis) */}
          {[
            { idx: 1, defaultTitle: 'Acréscimo Motorista', subtitle: 'Diárias / Bônus', value: calculated.impostosCustos.extra1 },
            { idx: 2, defaultTitle: 'Tributos Estadia', subtitle: 'ICMS + Fed. Estadia', value: calculated.impostosCustos.extra2 },
            { idx: 3, defaultTitle: 'Custos Extras', subtitle: 'Outras Deduções', value: calculated.impostosCustos.extra3 },
          ].map(extra => (
            <div key={`extra_${extra.idx}`} className="flex flex-col text-center">
              <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                <PlusCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {renderEditableLabel(`tax_extra_${extra.idx}`, extra.defaultTitle)}
                {renderDrilldownBtn(`tax_extra_${extra.idx}`, extra.defaultTitle, extra.subtitle)}
              </div>
              <div className={`rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold ${
                extra.value > 0
                  ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-white'
                  : 'bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
              }`}>
                {formatCurrency(extra.value)}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 font-medium">{extra.subtitle}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. SEÇÃO 3: COMISSÕES (8 CANAIS + MEMÓRIA DE CÁLCULO)      */}
      {/* ========================================================= */}
      <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm">
        <div className="flex items-center gap-2.5 mb-2">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
              {renderEditableLabel('sec_comissoes', 'Comissões')}
            </h2>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
              Agenciadores • Embarcadores • Cliente • Vendedores
            </p>
          </div>
        </div>

        {/* 8 Caixas de Comissões */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 mt-3">
          {/* Comissão Ag. SP */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate" title="Agência SP: RAFAEL PINHEIRO + RAFAEL TARANTELLI">
              <Users className="w-3 h-3 text-blue-500 shrink-0" />
              {renderEditableLabel('com_ag_sp', 'Comissão Ag. SP')}
              {renderDrilldownBtn('com_ag_sp', 'Comissão Ag. SP', 'Rafael & Tarantelli')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.agSp)}
            </div>
            <span className="text-[10px] text-blue-600 dark:text-blue-400 mt-1 font-medium truncate">Rafael & Tarantelli</span>
          </div>

          {/* Comissão Ag GO */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate" title="Agência GO: Maurício">
              <Users className="w-3 h-3 text-emerald-500 shrink-0" />
              {renderEditableLabel('com_ag_go', 'Comissão Ag GO')}
              {renderDrilldownBtn('com_ag_go', 'Comissão Ag. GO', 'Maurício')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.agGo)}
            </div>
            <span className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1 font-medium truncate">Maurício</span>
          </div>

          {/* Comissão Ag PR */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Users className="w-3 h-3 text-slate-400 shrink-0" />
              {renderEditableLabel('com_ag_pr', 'Comissão Ag PR')}
              {renderDrilldownBtn('com_ag_pr', 'Comissão Ag. PR')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.agPr)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Total</span>
          </div>

          {/* Comissão Comercial */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <UserCheck className="w-3 h-3 text-slate-400 shrink-0" />
              {renderEditableLabel('com_comercial', 'Comissão Comercial')}
              {renderDrilldownBtn('com_comercial', 'Comissão Comercial')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.comercial)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Deduções</span>
          </div>

          {/* Comissão Unidade */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
              {renderEditableLabel('com_unidade', 'Comissão Unidade')}
              {renderDrilldownBtn('com_unidade', 'Comissão Unidade', '0,35% s/ Frete')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.unidade)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Total</span>
          </div>

          {/* Comissão Embarcador */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <UserCheck className="w-3 h-3 text-slate-400 shrink-0" />
              {renderEditableLabel('com_embarcador', 'Comissão Embarcador')}
              {renderDrilldownBtn('com_embarcador', 'Comissão Embarcador')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.embarcador)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Total</span>
          </div>

          {/* Comissão Cliente */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <UserIcon className="w-3 h-3 text-slate-400 shrink-0" />
              {renderEditableLabel('com_cliente', 'Comissão Cliente')}
              {renderDrilldownBtn('com_cliente', 'Comissão Cliente')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.cliente)}
            </div>
            <span className="text-[10px] text-slate-400 mt-1 font-medium">Total</span>
          </div>

          {/* Comissão Vendedor (Relatórios - Vendedores) */}
          <div className="flex flex-col text-center">
            <div className="flex items-center justify-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
              <BadgePercent className="w-3 h-3 text-indigo-500 shrink-0" />
              {renderEditableLabel('com_vendedor', 'Comissão Vendedor')}
              {renderDrilldownBtn('com_vendedor', 'Comissão Vendedor', 'Rel. Vendedores')}
            </div>
            <div className="bg-slate-100 dark:bg-slate-800/80 rounded-xl p-2 min-h-[42px] flex items-center justify-center text-xs font-bold text-slate-800 dark:text-white">
              {formatCurrency(calculated.comissoes.vendedor)}
            </div>
            <span className="text-[10px] text-indigo-500 dark:text-indigo-400 mt-1 font-medium">Rel. Vendedores</span>
          </div>
        </div>

        {/* Linha Inferior da Seção Comissões: Total de Comissões (Compacto) + Memória de Cálculo + Fórmula */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 mt-3.5 items-stretch">
          
          {/* Card Esquerdo: Total de Comissões (Compacto) */}
          <div className="relative lg:col-span-4 bg-blue-50/70 border border-blue-200/80 dark:bg-blue-950/30 dark:border-blue-800/70 rounded-2xl p-3 flex items-center justify-between gap-3">
            <CalcInfoTooltip
              title="Total de Comissões"
              formula="Agências (SP+GO+PR) + Comercial + Unidade + Embarcador + Cliente + Vendedor"
              placement="top-right"
              items={[
                { label: 'Agências (SP + GO + PR)', value: formatCurrency(calculated.comissoes.agSp + calculated.comissoes.agGo + calculated.comissoes.agPr), sign: '+', highlight: 'cyan' },
                { label: 'Comercial + Unidade (0,35%)', value: formatCurrency(calculated.comissoes.comercial + calculated.comissoes.unidade), sign: '+', highlight: 'indigo' },
                { label: 'Embarcador + Cliente + Vend.', value: formatCurrency(calculated.comissoes.embarcador + calculated.comissoes.cliente + calculated.comissoes.vendedor), sign: '+', highlight: 'amber' },
                { label: `Total (${formatPercent(calculated.comissoes.percentSobreFat)} s/ Fat.)`, value: formatCurrency(calculated.comissoes.total), sign: '=', highlight: 'emerald' },
              ]}
              description="Soma de todos os canais de comissionamento comercial e operacional no período filtrado."
            />
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Coins className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 block">
                  {renderEditableLabel('com_total_geral', 'Total de Comissões')}
                </span>
                <div className="bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl font-black text-base text-blue-950 dark:text-blue-100 shadow-sm mt-1 inline-block">
                  {formatCurrency(calculated.comissoes.total)}
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <span className="text-sm font-black text-blue-700 dark:text-blue-300 block">
                {formatPercent(calculated.comissoes.percentSobreFat)}
              </span>
              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                sobre faturamento
              </span>
            </div>
          </div>

          {/* Card Central: Memória de Cálculo (Comissão por Veículo) */}
          <div className="lg:col-span-5 bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3 flex flex-col justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
              <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              {renderEditableLabel('com_memoria', 'Memória de Cálculo (Por Veículo)')}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col text-center">
                <span className="text-[10px] font-semibold text-slate-500 mb-1 truncate">Veículos carregados</span>
                <div className="bg-white dark:bg-slate-800 rounded-lg p-1.5 text-center text-[11px] font-bold text-slate-800 dark:text-white shadow-xs">
                  {calculated.comissoes.vehicleCount}
                </div>
              </div>

              <div className="flex flex-col text-center">
                <span className="text-[10px] font-semibold text-slate-500 mb-1 truncate">Valor por veículo</span>
                <div className="bg-white dark:bg-slate-800 rounded-lg p-1.5 text-center text-[11px] font-bold text-slate-800 dark:text-white shadow-xs">
                  {formatCurrency(calculated.comissoes.valorPorVeiculo)}
                </div>
              </div>

              <div className="flex flex-col text-center">
                <span className="text-[10px] font-semibold text-slate-500 mb-1 truncate">Total comissão</span>
                <div className="bg-white dark:bg-slate-800 rounded-lg p-1.5 text-center text-[11px] font-bold text-blue-700 dark:text-blue-300 shadow-xs">
                  {formatCurrency(calculated.comissoes.comissaoPorVeiculoTotal)}
                </div>
              </div>
            </div>
          </div>

          {/* Card Direito: Caixa com Borda Tracejada da Fórmula */}
          <div className="lg:col-span-3 border border-dashed border-blue-300 dark:border-blue-700/60 rounded-2xl p-3 bg-blue-50/30 dark:bg-blue-950/20 flex flex-col justify-center text-xs text-slate-600 dark:text-slate-300">
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
              Comissão por Veículo:
            </span>
            <div className="font-bold text-slate-800 dark:text-slate-200">
              {calculated.comissoes.vehicleCount} veículos × {formatCurrency(calculated.comissoes.valorPorVeiculo)}
            </div>
            <div className="font-black text-blue-700 dark:text-blue-300 mt-0.5">
              = {formatCurrency(calculated.comissoes.comissaoPorVeiculoTotal)}
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 5. SEÇÃO 4: RESULTADO (3 CARDS COMPACTOS)                  */}
      {/* ========================================================= */}
      <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm hover:shadow-md transition-shadow duration-200">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Target className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
                {renderEditableLabel('sec_resultado', 'Resultado')}
              </h2>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">
                Sincronizado com o Atua • Adiantamento e saldo líquidos de pedágio incluso e retenções PF
              </p>
            </div>
          </div>
        </div>

        {/* 3 Cards Compactos */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-1.5">
          
          {/* Card 1: Total pg Adiantamento */}
          <div className="relative bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3 pr-8 flex items-center justify-between gap-2.5 shadow-xs hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
            <CalcInfoTooltip
              title="Total pg Adiantamento"
              formula="Σ PIX de Adiantamento Líquido | % = (Adiantamento ÷ Total Acertos) × 100"
              placement="top-right"
              items={[
                { label: 'Total Adiantamento', value: formatCurrency(calculated.resultado.pgAdiantamento), sign: '=', highlight: 'cyan' },
                { label: '% do Total Pago ao Motorista', value: formatPercent(calculated.resultado.percAdiantamento), sign: 'info', highlight: 'indigo' },
              ]}
              description="Soma dos adiantamentos líquidos depositados aos motoristas (sem pedágio incluso e retenções PF)."
            />
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black text-sm shrink-0 shadow-sm">
                A
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  {renderEditableLabel('res_pg_adiantamento', 'Total pg Adiantamento')}
                  {renderDrilldownBtn('res_pg_adiantamento', 'Total pg Adiantamento', 'Pagamentos PIX')}
                </span>
                <div className="bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl font-black text-sm text-slate-900 dark:text-white shadow-xs mt-1 inline-block">
                  {formatCurrency(calculated.resultado.pgAdiantamento)}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-xs font-black text-slate-700 dark:text-slate-300">
                {formatPercent(calculated.resultado.percAdiantamento)}
              </span>
            </div>
          </div>

          {/* Card 2: Total pg Saldo */}
          <div className="relative bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-3 pr-8 flex items-center justify-between gap-2.5 shadow-xs">
            <CalcInfoTooltip
              title="Total pg Saldo"
              formula="Σ PIX de Saldo Líquido | % = (Saldo ÷ Total Acertos) × 100"
              placement="top-right"
              items={[
                { label: 'Total Saldo', value: formatCurrency(calculated.resultado.pgSaldo), sign: '=', highlight: 'indigo' },
                { label: '% do Total Pago ao Motorista', value: formatPercent(calculated.resultado.percSaldo), sign: 'info', highlight: 'cyan' },
              ]}
              description="Soma dos saldos líquidos de frete devidos/pagos na entrega após adiantamento e descontos TAC/PF."
            />
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Database className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  {renderEditableLabel('res_pg_saldo', 'Total pg Saldo')}
                  {renderDrilldownBtn('res_pg_saldo', 'Total pg Saldo', 'Pagamentos PIX')}
                </span>
                <div className="bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl font-black text-sm text-slate-900 dark:text-white shadow-xs mt-1 inline-block">
                  {formatCurrency(calculated.resultado.pgSaldo)}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-xs font-black text-slate-700 dark:text-slate-300">
                {formatPercent(calculated.resultado.percSaldo)}
              </span>
            </div>
          </div>

          {/* Card 3: Total Adiantamento e Saldo */}
          <div className="relative bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 rounded-2xl p-3 pr-8 flex items-center justify-between gap-2.5 shadow-xs">
            <CalcInfoTooltip
              title="Total Adiantamento e Saldo"
              formula="Total pg Adiantamento + Total pg Saldo"
              placement="top-right"
              items={[
                { label: 'Total pg Adiantamento', value: formatCurrency(calculated.resultado.pgAdiantamento), sign: '+', highlight: 'cyan' },
                { label: 'Total pg Saldo', value: formatCurrency(calculated.resultado.pgSaldo), sign: '+', highlight: 'indigo' },
                { label: `Total Líquido (${formatPercent(calculated.resultado.percTotal)} s/ Fat.)`, value: formatCurrency(calculated.resultado.adiantamentoESaldo), sign: '=', highlight: 'emerald' },
              ]}
              description="Desembolso total líquido em conta para os motoristas nas viagens faturadas do período."
            />
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <CheckCircle2 className="w-5 h-5 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-emerald-950 dark:text-emerald-200 flex items-center gap-1">
                  {renderEditableLabel('res_total_adiant_saldo', 'Total Adiantamento e Saldo')}
                  {renderDrilldownBtn('res_total_adiant_saldo', 'Total Adiantamento e Saldo', 'Pagamentos PIX')}
                </span>
                <div className="bg-white dark:bg-slate-800 px-2.5 py-1 rounded-xl font-black text-sm text-emerald-800 dark:text-emerald-300 shadow-xs mt-1 inline-block">
                  {formatCurrency(calculated.resultado.adiantamentoESaldo)}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                {formatPercent(calculated.resultado.percTotal)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 6. EXPANSÍVEL: DEMONSTRAÇÃO ANALÍTICA DRE VERTICAL         */}
      {/* ========================================================= */}
      <div className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 shadow-sm">
        <button
          onClick={() => setShowDetailedDre(!showDetailedDre)}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-600" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Demonstração Analítica da Margem de Contribuição (DRE Vertical Detalhada)
            </span>
            <span className="text-[10px] text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">
              {filteredShipments.length} embarques no período
            </span>
          </div>
          <div className="flex items-center gap-1 text-xs text-blue-600 font-semibold">
            <span>{showDetailedDre ? 'Ocultar' : 'Expandir'}</span>
            {showDetailedDre ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {showDetailedDre && (
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
            {/* 1. Faturamento Bruto */}
            <div className="py-2.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-blue-600" />
                <span className="font-bold text-slate-900 dark:text-white">(+) Faturamento Bruto de Fretes (Empresa)</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-slate-400">100.0%</span>
                <span className="font-black text-slate-900 dark:text-white w-32 text-right">
                  {formatCurrency(calculated.faturamento.total)}
                </span>
              </div>
            </div>

            {/* 2. Impostos Diretos */}
            <div className="py-2.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 pl-3">
                <span className="text-rose-500 font-bold">(-)</span>
                <span className="text-slate-600 dark:text-slate-300">Impostos Diretos (ICMS, PIS/COFINS, Retenções)</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-rose-500 font-semibold">
                  {formatPercent(calculated.faturamento.total > 0 ? (calculated.impostosCustos.total / calculated.faturamento.total) * 100 : 0)}
                </span>
                <span className="font-bold text-rose-600 w-32 text-right">
                  - {formatCurrency(calculated.impostosCustos.total)}
                </span>
              </div>
            </div>

            {/* 3. Fretes Pagos aos Motoristas */}
            <div className="py-2.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 pl-3">
                <span className="text-rose-500 font-bold">(-)</span>
                <span className="text-slate-600 dark:text-slate-300">Frete Pago aos Motoristas (Adiantamento + Saldo)</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-rose-500 font-semibold">
                  {formatPercent(calculated.faturamento.total > 0 ? (calculated.resultado.adiantamentoESaldo / calculated.faturamento.total) * 100 : 0)}
                </span>
                <span className="font-bold text-rose-600 w-32 text-right">
                  - {formatCurrency(calculated.resultado.adiantamentoESaldo)}
                </span>
              </div>
            </div>

            {/* 4. Pedágios */}
            <div className="py-2.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 pl-3">
                <span className="text-rose-500 font-bold">(-)</span>
                <span className="text-slate-600 dark:text-slate-300">Pedágios Pagos na Operação</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-rose-500 font-semibold">
                  {formatPercent(calculated.faturamento.total > 0 ? (calculated.impostosCustos.pedagio / calculated.faturamento.total) * 100 : 0)}
                </span>
                <span className="font-bold text-rose-600 w-32 text-right">
                  - {formatCurrency(calculated.impostosCustos.pedagio)}
                </span>
              </div>
            </div>

            {/* 5. Comissões Operacionais */}
            <div className="py-2.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 pl-3">
                <span className="text-rose-500 font-bold">(-)</span>
                <span className="text-slate-600 dark:text-slate-300">Total de Comissões e Representações</span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-rose-500 font-semibold">
                  {formatPercent(calculated.comissoes.percentSobreFat)}
                </span>
                <span className="font-bold text-rose-600 w-32 text-right">
                  - {formatCurrency(calculated.comissoes.total)}
                </span>
              </div>
            </div>

            {/* 6. Margem de Contribuição Final */}
            <div className="py-3 flex items-center justify-between text-xs bg-emerald-50/60 dark:bg-emerald-950/20 px-2 rounded-xl mt-1">
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded-full bg-emerald-500 text-white flex items-center justify-center text-[9px] font-bold">✓</div>
                <span className="font-black text-emerald-950 dark:text-emerald-100">
                  (=) 1º RESULTADO: Margem de Contribuição Operacional
                </span>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-xs font-black text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 bg-emerald-100 dark:bg-emerald-900/60 rounded-full">
                  {formatPercent(calculated.margemBruta.percent)}
                </span>
                <span className="font-black text-emerald-800 dark:text-emerald-200 text-sm w-32 text-right">
                  {formatCurrency(calculated.margemBruta.value)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      <FinancialFieldBreakdownModal
        isOpen={Boolean(activeBreakdown)}
        onClose={() => setActiveBreakdown(null)}
        title={activeBreakdown?.title || ''}
        subtitle={activeBreakdown?.subtitle}
        contextLabel="Transcunha • 1º Resultado Financeiro"
        periodLabel={
          taxDateRange.startDate && taxDateRange.endDate
            ? `${taxDateRange.startDate.slice(0, 10).split('-').reverse().join('/')} a ${taxDateRange.endDate.slice(0, 10).split('-').reverse().join('/')}`
            : 'Todos os Períodos'
        }
        entries={activeBreakdown ? (calculated.breakdowns[activeBreakdown.key] || []) : []}
        valueUnit={activeBreakdown?.key === 'resumo_peso_carregado' ? 'tons' : 'currency'}
        onChangeBillingBranch={onUpdateShipmentData ? async (shipmentId, cnpjDigits) => {
          const target = shipments.find(s => s.id === shipmentId);
          if (!target) return;
          const nextDocs = {
            ...(target.documents || {}),
            cte_issuer_cnpj: cnpjDigits,
            issuer_cnpj: cnpjDigits,
          };
          await onUpdateShipmentData(shipmentId, { documents: nextDocs });
        } : undefined}
        onToggleGuiaAntecipada={onUpdateShipmentData ? async (shipmentId, nextValue) => {
          const target = shipments.find(s => s.id === shipmentId);
          if (!target) return;
          const nextDocs = {
            ...(target.documents || {}),
            icms_guia_antecipada: nextValue,
          };
          await onUpdateShipmentData(shipmentId, { documents: nextDocs });
        } : undefined}
      />
    </div>
  );
};
