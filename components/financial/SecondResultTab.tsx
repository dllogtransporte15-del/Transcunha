import React, { useState, useMemo, useEffect } from 'react';
import type { SecondLevelFinancialResult } from '../../utils/financialCalculations';
import type { Shipment, Cargo, FinancialTransaction, User, Branch } from '../../types';
import { ShipmentStatus, UserProfile, RISK_QUERY_COST_MAP } from '../../types';
import type { StayRecord } from '../../utils/toolStorage';
import {
  getFinancialPeriodRange,
  getShipmentEffectiveDate,
  parseDateToYmd,
  toLocalYmd,
  getShipmentCte,
  getShipmentCteCount,
  isCteApplicableForStatus,
  isStayForShipment,
  StandardPeriodFilter,
  getStandardPeriodRange,
} from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { computeFinancialParityReport } from '../../utils/financialParityChecker';
import { FinancialParityBanner } from './FinancialParityBanner';
import { calculateShipmentExpenses } from '../../utils/operationalExpensesCalculator';
import {
  calculateTacTaxDeductions,
  getShipmentPixAdvanceAndBalance,
  isDriverFreightPlusToll,
} from '../../utils/freightCalculation';
import { resolveTranscunhaBranch } from './ControlShipmentsTab';
import { resolveShipmentIcmsGuiaAntecipada } from '../../utils/billingBranch';
import {
  fetchSecondResultConfig,
  saveSecondResultConfig,
  getLocalSecondResultConfig,
  type SecondResultPersistedConfig,
} from '../../services/secondResultService';
import {
  Calendar,
  TrendingUp,
  ArrowDown,
  Shield,
  ShieldAlert,
  DollarSign,
  Receipt,
  CheckCircle2,
  Save,
  AlertTriangle,
  Users,
  Award,
  FileText,
  Sparkles,
  List,
  Pencil,
  Check,
  X,
  Download,
} from 'lucide-react';
import FinancialFieldBreakdownModal, { type FinancialBreakdownEntry } from './FinancialFieldBreakdownModal';
import { generateExecutiveResultSectionsPdf } from '../../utils/financialBreakdownPdfGenerator';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { recordFinancialAuditLog, formatBrlAudit } from '../../services/financialAuditLogService';

type ExtendedPeriodFilter = StandardPeriodFilter;

interface SecondResultTabProps {
  data: SecondLevelFinancialResult;
  shipments?: Shipment[];
  cargos?: Cargo[];
  transactions?: FinancialTransaction[];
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

export const SecondResultTab: React.FC<SecondResultTabProps> = ({
  shipments = [],
  cargos = [],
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
  const [localPeriodFilter, setLocalPeriodFilter] = useState<ExtendedPeriodFilter>(sharedPeriodFilter ?? 'mes');
  const [localCustomStartDate, setLocalCustomStartDate] = useState<string>(() => {
    if (sharedCustomStartDate) return sharedCustomStartDate;
    const now = new Date();
    return toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [localCustomEndDate, setLocalCustomEndDate] = useState<string>(() => sharedCustomEndDate || toLocalYmd(new Date()));
  const periodFilter = sharedPeriodFilter ?? localPeriodFilter;
  const customStartDate = sharedCustomStartDate ?? localCustomStartDate;
  const customEndDate = sharedCustomEndDate ?? localCustomEndDate;
  const setPeriodFilter = (val: ExtendedPeriodFilter) => {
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

  const [persistedConfig, setPersistedConfig] = useState<SecondResultPersistedConfig>(() =>
    getLocalSecondResultConfig()
  );
  const [editingSeguroAmbiental, setEditingSeguroAmbiental] = useState<string>('630.00');
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [activeBreakdown, setActiveBreakdown] = useState<{ key: string; title: string; subtitle?: string } | null>(null);

  // Rótulos editáveis persistidos no banco de dados (Supabase via secondResultService)
  const [customLabels, setCustomLabels] = useState<Record<string, string>>(() => {
    return getLocalSecondResultConfig().secondResultCardLabels || {};
  });
  const [editingLabelKey, setEditingLabelKey] = useState<string | null>(null);
  const [editingLabelValue, setEditingLabelValue] = useState<string>('');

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
    const updatedCfg: SecondResultPersistedConfig = {
      ...persistedConfig,
      secondResultCardLabels: next,
    };
    setPersistedConfig(updatedCfg);
    saveSecondResultConfig(updatedCfg);
    recordFinancialAuditLog({
      module: 'result-2',
      action: 'update',
      user: currentUser,
      entityLabel: key,
      fieldName: 'Rótulo de Card',
      previousValue: prevVal,
      newValue: trimmed || '(padrão)',
      description: `Renomeou rótulo do card "${key}" no 2º Resultado: "${prevVal}" → "${trimmed || 'padrão'}".`,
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
            className="w-24 sm:w-28 px-1.5 py-0.5 text-[10px] font-bold rounded border border-blue-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none"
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
        <button
          type="button"
          onClick={(e) => startEditingLabel(key, defaultLabel, e)}
          className="opacity-40 hover:opacity-100 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity cursor-pointer shrink-0"
          title={`Renomear "${current}"`}
        >
          <Pencil className="w-2.5 h-2.5" />
        </button>
      </span>
    );
  };

  useEffect(() => {
    let mounted = true;
    fetchSecondResultConfig().then(cfg => {
      if (mounted) {
        setPersistedConfig(cfg);
        if (cfg.secondResultCardLabels && Object.keys(cfg.secondResultCardLabels).length > 0) {
          setCustomLabels(prev => ({ ...prev, ...cfg.secondResultCardLabels }));
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const formatCurrency = (val: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

  // Intervalo de datas e competência (YYYY-MM)
  const { startDate, endDate, monthKey, prevMonthKey } = useMemo(() => {
    const now = new Date();
    const range = getStandardPeriodRange(periodFilter, customStartDate, customEndDate, now);
    const start = range.startDate || toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
    const end = range.endDate || toLocalYmd(now);

    const refYmd = start || toLocalYmd(now);
    const [yStr, mStr] = refYmd.split('-');
    const yNum = Number(yStr) || now.getFullYear();
    const mNum = Number(mStr) || now.getMonth() + 1;
    const mKey = `${yNum}-${String(mNum).padStart(2, '0')}`;
    const prevDate = new Date(yNum, mNum - 2, 1);
    const prevKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

    return { startDate: start, endDate: end, monthKey: mKey, prevMonthKey: prevKey };
  }, [periodFilter, customStartDate, customEndDate]);

  // Sincroniza input de Seguro Ambiental ao trocar de mês
  useEffect(() => {
    const val =
      persistedConfig.seguroAmbientalByMonth[monthKey] ??
      persistedConfig.defaultSeguroAmbiental ??
      630;
    setEditingSeguroAmbiental(val.toFixed(2));
  }, [monthKey, persistedConfig]);

  // Auditoria de sincronia entre 2º Resultado e Planilha Controladoria
  const parityReport = useMemo(() => {
    return computeFinancialParityReport({
      shipments,
      cargos,
      branches,
      stays,
      startDate,
      endDate,
    });
  }, [shipments, cargos, branches, stays, startDate, endDate]);

  // Cálculos completos das Etapas 1 e 2 em cascata
  const calc = useMemo(() => {
    const cargoMap = new Map(cargos.map(c => [c.id, c]));

    const resolveCteUf = (s: Shipment, cargo?: Cargo): 'GO' | 'PR' | 'SP' | 'MG' => {
      const docs: any = s.documents || {};
      const rawKey = String(
        docs.cte_access_key || docs.accessKey || docs.chave_acesso || docs.chaveCte || docs.cteKey || ''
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

      return resolveTranscunhaBranch(s, cargo, undefined, branches).uf;
    };

    const allShipmentsInRange = shipments.filter(s => {
      const sDate =
        getShipmentEffectiveDate(s) ||
        (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
        s.createdAt?.split('T')[0];
      if (!sDate) return false;
      return sDate >= startDate && sDate <= endDate;
    });

    const validShipments = allShipmentsInRange.filter(s => s.status !== ShipmentStatus.Cancelado);

    let faturamentoBruto = 0;
    let debitoPisCofins = 0;
    let creditoPisCofinsPeriodo = 0;

    let inssPatronalTotal = 0;
    let inssSestSenatPfTotal = 0;
    let adiantamentoLiquidoTotal = 0;
    let saldoLiquidoTotal = 0;

    let icmsMgBruto = 0;
    let icmsSpBruto = 0;
    let icmsGoBruto = 0;
    let icmsPrBruto = 0;
    let icmsMgGuiaBruto = 0;
    let icmsSpGuiaBruto = 0;
    let icmsGoGuiaBruto = 0;
    let icmsPrGuiaBruto = 0;
    let icmsGuiaAntecipadaBruto = 0;
    const guiaAntecipadaByRouteMap = new Map<string, { originUf: string; branchUf: string; bruto: number; desconto20: number; liquido: number; count: number }>();

    // Etapa 2 — Despesas Operacionais Reais
    let pedagioTotal = 0;
    let seguroRcvTotal = 0;
    let seguroAcidenteTotal = 0;
    let seguroRouboTotal = 0;
    let ciotTotal = 0;
    let grTotal = 0;
    let bonusPorVeiculoTotal = 0;
    let prejuizoTotal = 0;

    let comissaoAgencias = 0;
    let comissaoComercial = 0;
    let comissaoUnidade = 0;
    let comissaoEmbarcador = 0;
    let comissaoCliente = 0;
    let comissaoVendedorExplicit = 0;
    let loadedVehiclesCount = 0;
    let ctesCount = 0;

    const breakdowns: Record<string, FinancialBreakdownEntry[]> = {};
    const pushBreakdown = (key: string, s: Shipment, cargo: Cargo | undefined, value: number, note?: string) => {
      const num = Number(value || 0);
      if (Math.abs(num) <= 0.0001) return;
      if (!breakdowns[key]) breakdowns[key] = [];
      const cteVal = getShipmentCte(s);
      const route = cargo ? `${cargo.origin} → ${cargo.destination}` : (s.route || undefined);
      const effDate = getShipmentEffectiveDate(s) || s.scheduledDate || '';
      const dateStr = effDate ? effDate.split('-').reverse().join('/') : '-';
      const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
      breakdowns[key].push({
        shipmentId: s.id,
        cteNumber: cteVal && cteVal !== '-' ? cteVal : (s.cteNumber || '-'),
        date: dateStr,
        clientName: (s.documents as any)?.cte_tomador || cargo?.clientId || '-',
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

    for (const s of validShipments) {
      const cargo = cargoMap.get(s.cargoId);
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);

      const sStays = (stays || []).filter(stay => isStayForShipment(stay, s));
      const demurrageRev = sStays.reduce((sum, st) => sum + (st.approvedValue || 0), 0);
      const demurragePaid = sStays.reduce((sum, st) => sum + (st.driverPaidValue || 0), 0);

      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(
        cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status)
      );

      // Pedágio sanitizado
      const rawToll = Number(
        s.tollValue ??
          (s.realProfitData as any)?.tollValue ??
          (s.documents as any)?.toll_value ??
          (s.documents as any)?.pedagio ??
          0
      );
      const safeToll = !isNaN(rawToll) && rawToll > 0 && rawToll <= 25000 ? rawToll : 0;

      if (!hasCte) continue;

      const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
      const isPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
      const tollPaidSeparately = isDriverFreightPlusToll(cargo, isPf ? 'PF' : 'PJ', s);
      const effectiveToll = tollPaidSeparately ? 0 : safeToll;

      loadedVehiclesCount += 1;
      ctesCount += getShipmentCteCount(s);
      pedagioTotal += effectiveToll;
      pushBreakdown('pedagio', s, cargo, effectiveToll);

      // Faturamento Bruto (mesma regra única da Planilha Controladoria — sem somar estadia duplicada)
      const baseFreightBruto =
        (s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0)
          ? Number(s.realProfitData.companyFreight)
          : (exp.companyFreight > 0
              ? exp.companyFreight
              : (s.companyFreightRateSnapshot
                  ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0)
                  : s.driverFreightValue * 1.15));
      const freightBruto = baseFreightBruto;
      faturamentoBruto += freightBruto;
      pushBreakdown('faturamento_bruto', s, cargo, freightBruto);

      // PIS / COFINS Débito: usa exp.impostoFederal (mesma fonte única do card "Imposto Federal" e Planilha de Controladoria) + tributo federal de estadias
      const debPisVal = Number(exp.impostoFederal ?? 0) + Number(exp.stayFederalTaxTotal || 0);
      debitoPisCofins += debPisVal;
      pushBreakdown('debito_piscofins', s, cargo, debPisVal);
      const autoOrRealCredit =
        s.realProfitData?.generatedCredit ?? (s.documents as any)?.generated_credit;
      const creditVal =
        autoOrRealCredit !== undefined && Number(autoOrRealCredit) > 0
          ? Number(autoOrRealCredit)
          : Number(exp.generatedCredit || 0);
      creditoPisCofinsPeriodo += creditVal;
      pushBreakdown('credito_piscofins', s, cargo, creditVal);

      // INSS Patronal
      const inssPatVal = Number(exp.inssPatronal || 0);
      inssPatronalTotal += inssPatVal;
      pushBreakdown('inss_patronal', s, cargo, inssPatVal);

      // INSS + SEST/SENAT PF
      if (isPf) {
        const driverVal = exp.driverFreight || Number(s.driverFreightValue || 0);
        const tac = calculateTacTaxDeductions(driverVal, effectiveToll);
        const inssSestVal = Number(tac.inss || 0) + Number(tac.sestSenat || 0);
        inssSestSenatPfTotal += inssSestVal;
        pushBreakdown('inss_sest_pf', s, cargo, inssSestVal);
      }

      // Adiantamento e Saldo Líquidos depositados na conta do motorista (SEM pedágio, INSS e SEST/SENAT)
      const { advancePix, balancePix } = getShipmentPixAdvanceAndBalance(s, cargo);
      adiantamentoLiquidoTotal += advancePix;
      saldoLiquidoTotal += balancePix;
      pushBreakdown('adiantamento_liquido', s, cargo, advancePix);
      pushBreakdown('saldo_liquido', s, cargo, balancePix);

      // ICMS por Filial Faturadora (Bruto — mesma regra única da Planilha Controladoria); embarques de UF sem filial também entram no resumo informativo de Guia Antecipada
      const icmsVal = Number(exp.icms || 0);
      const uf = resolveCteUf(s, cargo);
      const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
      const guiaNote = guiaInfo.isGuiaAntecipada
        ? (guiaInfo.originUf ? `Guia Antecipada (Já Paga) • Origem ${guiaInfo.originUf}` : 'Guia Antecipada (Já Paga)')
        : undefined;
      if (uf === 'GO') {
        icmsGoBruto += icmsVal;
        if (guiaInfo.isGuiaAntecipada) icmsGoGuiaBruto += icmsVal;
        pushBreakdown('icms_go', s, cargo, icmsVal, guiaNote);
      } else if (uf === 'PR') {
        icmsPrBruto += icmsVal;
        if (guiaInfo.isGuiaAntecipada) icmsPrGuiaBruto += icmsVal;
        pushBreakdown('icms_pr', s, cargo, icmsVal, guiaNote);
      } else if (uf === 'SP') {
        icmsSpBruto += icmsVal;
        if (guiaInfo.isGuiaAntecipada) icmsSpGuiaBruto += icmsVal;
        pushBreakdown('icms_sp', s, cargo, icmsVal, guiaNote);
      } else {
        icmsMgBruto += icmsVal;
        if (guiaInfo.isGuiaAntecipada) icmsMgGuiaBruto += icmsVal;
        pushBreakdown('icms_mg', s, cargo, icmsVal, guiaNote);
      }

      if (guiaInfo.isGuiaAntecipada && icmsVal > 0) {
        icmsGuiaAntecipadaBruto += icmsVal;
        const oUf = guiaInfo.originUf || 'EXT';
        const routeKey = `${oUf}_${uf}`;
        const prevEntry = guiaAntecipadaByRouteMap.get(routeKey) || {
          originUf: oUf,
          branchUf: uf,
          bruto: 0,
          desconto20: 0,
          liquido: 0,
          count: 0,
        };
        prevEntry.bruto = Number((prevEntry.bruto + icmsVal).toFixed(2));
        prevEntry.desconto20 = Number((prevEntry.bruto * 0.2).toFixed(2));
        prevEntry.liquido = Number((prevEntry.bruto * 0.8).toFixed(2));
        prevEntry.count += 1;
        guiaAntecipadaByRouteMap.set(routeKey, prevEntry);
        pushBreakdown('icms_guia_antecipada', s, cargo, icmsVal, `Origem ${oUf} → Filial ${uf} (Guia Antecipada)`);
      }
      pushBreakdown('icms_total', s, cargo, icmsVal, guiaInfo.isGuiaAntecipada ? `Filial ${uf} • Guia Antec. (${guiaInfo.originUf || 'Outra UF'})` : `UF: ${uf}`);

      // Seguros Desvinculados: RCV = R$ 5,00 por veículo/viagem (sincronizado com Deduções e Resultado 1); Acidente 0,0125%; Roubo 0,0125%
      const rcvVal = 5.00;
      const acidVal = Number(exp.insuranceAcidente || 0);
      const rouboVal = Number(exp.insuranceRoubo || 0);
      seguroRcvTotal += rcvVal;
      seguroAcidenteTotal += acidVal;
      seguroRouboTotal += rouboVal;
      pushBreakdown('seguro_rcv', s, cargo, rcvVal, 'R$ 5,00 / veículo');
      pushBreakdown('seguro_acidente', s, cargo, acidVal);
      pushBreakdown('seguro_roubo', s, cargo, rouboVal);

      // CIOT
      const ciotVal = Number(exp.ciot || 0);
      ciotTotal += ciotVal;
      pushBreakdown('ciot', s, cargo, ciotVal);

      // Bônus por Veículo (usina)
      const rawExtras = Array.isArray(s.driverExtraPayments) ? s.driverExtraPayments : [];
      let bonusShipmentVal = 0;
      for (const extra of rawExtras) {
        if (/b[oô]nus|usina/i.test(String(extra.reason || ''))) {
          bonusShipmentVal += Number(extra.amount || 0);
        }
      }
      bonusPorVeiculoTotal += bonusShipmentVal;
      pushBreakdown('bonus_veiculo', s, cargo, bonusShipmentVal);

      // Prejuízo
      const netProfitWithStay = Number((exp.netProfit + (demurrageRev - demurragePaid)).toFixed(2));
      const isNegativeNetProfit = netProfitWithStay < -0.01;
      const lossFromNet = isNegativeNetProfit ? Math.abs(netProfitWithStay) : 0;
      const explicitAddCost = Number(
        s.additionalCostValue ?? s.additionalCost?.value ?? (s.documents as any)?.additional_cost?.value ?? 0
      );
      if (explicitAddCost > 0 || isNegativeNetProfit) {
        const lossVal =
          explicitAddCost > 0 && isNegativeNetProfit
            ? Math.max(explicitAddCost, lossFromNet)
            : isNegativeNetProfit
            ? lossFromNet
            : explicitAddCost;
        prejuizoTotal += lossVal;
        pushBreakdown('prejuizo', s, cargo, lossVal);
      }

      // Comissões (Agência + Embarcador + Cliente + Vendedor + Unidade)
      const requesterUser = users.find(u => u.id === s.embarcadorId || u.id === s.createdById);
      const isAgenciadorRequester =
        requesterUser?.profile === UserProfile.Agenciador ||
        (requesterUser?.profile as string) === 'Agenciador';

      const isShipperCommEnabled = Boolean(
        s.shipperCommissionEnabled === true ||
          (s.documents as any)?.shipper_commission_enabled === true ||
          s.realProfitData?.shipperCommissionEnabled === true
      );
      const shipperCommRate =
        s.shipperCommissionRatePerTon !== undefined && s.shipperCommissionRatePerTon !== null
          ? Number(s.shipperCommissionRatePerTon)
          : (s.documents as any)?.shipper_commission_rate_per_ton !== undefined &&
            (s.documents as any)?.shipper_commission_rate_per_ton !== null
          ? Number((s.documents as any).shipper_commission_rate_per_ton)
          : s.realProfitData?.shipperCommissionRatePerTon !== undefined &&
            s.realProfitData?.shipperCommissionRatePerTon !== null
          ? Number(s.realProfitData.shipperCommissionRatePerTon)
          : requesterUser?.shipperCommissionRatePerTon || 0;
      const tonnageVal = s.shipmentTonnage || cargo?.totalVolume || 0;
      const shipperCommissionVal =
        isShipperCommEnabled && shipperCommRate > 0 && tonnageVal > 0
          ? Number((shipperCommRate * tonnageVal).toFixed(2))
          : isShipperCommEnabled && s.shipperCommissionValue !== undefined && s.shipperCommissionValue !== null
          ? Number(s.shipperCommissionValue)
          : isShipperCommEnabled &&
            s.realProfitData?.shipperCommission !== undefined &&
            s.realProfitData?.shipperCommission !== null
          ? Number(s.realProfitData.shipperCommission)
          : exp.shipperCommission || 0;

      const isAgencyCommEnabled = Boolean(
        s.agencyCommissionEnabled !== undefined
          ? s.agencyCommissionEnabled
          : (s.documents as any)?.agency_commission_enabled !== undefined
          ? Boolean((s.documents as any).agency_commission_enabled)
          : isAgenciadorRequester
      );
      const effectiveAgencyPercentage =
        s.agencyCommissionPercentage ?? requesterUser?.agencyCommissionPercentage ?? 30;
      const opProfitBeforeAgency = Math.max(0, netProfitWithStay - shipperCommissionVal);
      const agencyCommissionVal =
        isAgencyCommEnabled && opProfitBeforeAgency > 0
          ? Number((opProfitBeforeAgency * (effectiveAgencyPercentage / 100)).toFixed(2))
          : isAgencyCommEnabled && s.agencyCommissionValue !== undefined && s.agencyCommissionValue !== null
          ? Number(s.agencyCommissionValue)
          : exp.agencyCommission || 0;

      const comComVal = exp.comissaoComercial || s.commercialCommission || 0;
      const comUnidVal = freightBruto * 0.0035;
      const comCliVal = s.realProfitData?.commission || 0;
      const comVendVal = exp.salespersonCommission || 0;
      comissaoAgencias += agencyCommissionVal;
      comissaoComercial += comComVal;
      comissaoUnidade += comUnidVal;
      comissaoEmbarcador += shipperCommissionVal;
      comissaoCliente += comCliVal;
      comissaoVendedorExplicit += comVendVal;
      pushBreakdown('total_comissoes', s, cargo, agencyCommissionVal + comComVal + comUnidVal + shipperCommissionVal + comCliVal + comVendVal);
    }

    // GR (Consultas GR no período, alinhado ao 1º Resultado e Gerenciadora de Risco)
    for (const s of allShipmentsInRange) {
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
        queryCost = RISK_QUERY_COST_MAP[qType] ?? RISK_QUERY_COST_MAP[qType.toLowerCase()] ?? 0;
      } else if (s.riskReleaseCode) {
        queryCost = 6.5;
      }
      grTotal += queryCost;
      pushBreakdown('gr', s, cargoMap.get(s.cargoId), queryCost, s.riskQueryType || undefined);
    }

    // Comissão Embarcador por Veículo (FELIPE MIGUEL DE PAULA EDUARDO - R$ 3,00/caminhão) + Demais por Veículo
    const normalizePersonName = (val?: string) =>
      String(val || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    const isEmbarcadorVehicleUser = (u: User) =>
      u.profile === UserProfile.Embarcador || normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO');

    const embarcadorVehicleRate = users
      .filter(u => u.active !== false && isEmbarcadorVehicleUser(u))
      .reduce((sum, u) => {
        const val = Number(u.vehicleCommissionValue || 0);
        if (val > 0) return sum + val;
        if (normalizePersonName(u.name).includes('FELIPE MIGUEL DE PAULA EDUARDO')) return sum + 3.0;
        return sum;
      }, 0) || 3.0;
    const comissaoEmbarcadorPorVeiculo = Number((loadedVehiclesCount * embarcadorVehicleRate).toFixed(2));

    const unitVehicleCommissionRate = users
      .filter(u => u.active !== false && !isEmbarcadorVehicleUser(u) && u.vehicleCommissionValue !== undefined && Number(u.vehicleCommissionValue) > 0)
      .reduce((sum, u) => sum + Number(u.vehicleCommissionValue || 0), 0);
    const comissaoPorVeiculoTotal =
      unitVehicleCommissionRate > 0
        ? Number((loadedVehiclesCount * unitVehicleCommissionRate).toFixed(2))
        : comissaoVendedorExplicit;

    const totalComissoes =
      comissaoAgencias +
      comissaoComercial +
      comissaoUnidade +
      comissaoEmbarcador +
      comissaoEmbarcadorPorVeiculo +
      comissaoCliente +
      comissaoPorVeiculoTotal;

    // Apuração PIS/COFINS com sobra de crédito do mês anterior
    const sobraMesAnterior =
      periodFilter === 'mes' || periodFilter === 'mes_anterior'
        ? Number(persistedConfig.pisCofinsCreditCarryoverByMonth[prevMonthKey] || 0)
        : 0;
    const creditoPisCofinsTotal = creditoPisCofinsPeriodo + sobraMesAnterior;
    const pisCofinsAPagar = Math.max(0, Number((debitoPisCofins - creditoPisCofinsTotal).toFixed(2)));
    const sobraCreditoProximoMes = Math.max(0, Number((creditoPisCofinsTotal - debitoPisCofins).toFixed(2)));

    // ICMS Líquido A PAGAR com 20% de desconto (Bruto excluindo Guias Antecipadas * 0.80), pois Guia Antecipada já foi paga
    const icmsMgLiquido = Number((Math.max(0, icmsMgBruto - icmsMgGuiaBruto) * 0.8).toFixed(2));
    const icmsSpLiquido = Number((Math.max(0, icmsSpBruto - icmsSpGuiaBruto) * 0.8).toFixed(2));
    const icmsGoLiquido = Number((Math.max(0, icmsGoBruto - icmsGoGuiaBruto) * 0.8).toFixed(2));
    const icmsPrLiquido = Number((Math.max(0, icmsPrBruto - icmsPrGuiaBruto) * 0.8).toFixed(2));
    const icmsMgGuiaLiquido = Number((icmsMgGuiaBruto * 0.8).toFixed(2));
    const icmsSpGuiaLiquido = Number((icmsSpGuiaBruto * 0.8).toFixed(2));
    const icmsGoGuiaLiquido = Number((icmsGoGuiaBruto * 0.8).toFixed(2));
    const icmsPrGuiaLiquido = Number((icmsPrGuiaBruto * 0.8).toFixed(2));
    const icmsGuiaAntecipadaDesconto20 = Number((icmsGuiaAntecipadaBruto * 0.2).toFixed(2));
    const icmsGuiaAntecipadaLiquido = Number((icmsGuiaAntecipadaBruto * 0.8).toFixed(2));
    const guiaAntecipadaByRoute = Array.from(guiaAntecipadaByRouteMap.values()).sort((a, b) => b.bruto - a.bruto);
    const totalIcmsBruto = icmsMgBruto + icmsSpBruto + icmsGoBruto + icmsPrBruto;
    const totalIcmsLiquidoAPagar = Number((icmsMgLiquido + icmsSpLiquido + icmsGoLiquido + icmsPrLiquido).toFixed(2));
    // Custo fiscal efetivo total na DRE (A Pagar + Guia Antecipada já paga)
    const totalIcmsLiquido = Number((totalIcmsLiquidoAPagar + icmsGuiaAntecipadaLiquido).toFixed(2));

    // ETAPA 1: Lucro Bruto Depois dos Impostos
    const lucroBrutoDepoisImpostos =
      faturamentoBruto -
      pisCofinsAPagar -
      inssPatronalTotal -
      inssSestSenatPfTotal -
      adiantamentoLiquidoTotal -
      saldoLiquidoTotal -
      totalIcmsLiquido;

    // Seguro Ambiental (fixo mensal R$ 630,00 editável)
    const seguroAmbiental =
      persistedConfig.seguroAmbientalByMonth[monthKey] ??
      persistedConfig.defaultSeguroAmbiental ??
      630;

    // ETAPA 2: Despesas Operacionais Reais -> Lucro Operacional Bruto Real
    const totalDespesasOperacionais =
      pedagioTotal +
      seguroRcvTotal +
      seguroAcidenteTotal +
      seguroRouboTotal +
      seguroAmbiental +
      ciotTotal +
      grTotal +
      bonusPorVeiculoTotal +
      prejuizoTotal +
      totalComissoes;

    const lucroOperacionalBrutoReal = lucroBrutoDepoisImpostos - totalDespesasOperacionais;
    const margemOperacionalRealPercent =
      faturamentoBruto > 0 ? (lucroOperacionalBrutoReal / faturamentoBruto) * 100 : 0;

    return {
      loadedVehiclesCount,
      ctesCount,
      faturamentoBruto,
      debitoPisCofins,
      creditoPisCofinsPeriodo,
      sobraMesAnterior,
      creditoPisCofinsTotal,
      pisCofinsAPagar,
      sobraCreditoProximoMes,
      inssPatronalTotal,
      inssSestSenatPfTotal,
      adiantamentoLiquidoTotal,
      saldoLiquidoTotal,
      icmsMgBruto,
      icmsMgLiquido,
      icmsMgGuiaLiquido,
      icmsSpBruto,
      icmsSpLiquido,
      icmsSpGuiaLiquido,
      icmsGoBruto,
      icmsGoLiquido,
      icmsGoGuiaLiquido,
      icmsPrBruto,
      icmsPrLiquido,
      icmsPrGuiaLiquido,
      icmsGuiaAntecipadaBruto,
      icmsGuiaAntecipadaDesconto20,
      icmsGuiaAntecipadaLiquido,
      guiaAntecipadaByRoute,
      totalIcmsBruto,
      totalIcmsLiquidoAPagar,
      totalIcmsLiquido,
      lucroBrutoDepoisImpostos,
      pedagioTotal,
      seguroRcvTotal,
      seguroAcidenteTotal,
      seguroRouboTotal,
      seguroAmbiental,
      ciotTotal,
      grTotal,
      bonusPorVeiculoTotal,
      prejuizoTotal,
      totalComissoes,
      totalDespesasOperacionais,
      lucroOperacionalBrutoReal,
      margemOperacionalRealPercent,
      breakdowns,
    };
  }, [shipments, cargos, users, branches, stays, startDate, endDate, periodFilter, monthKey, prevMonthKey, persistedConfig]);

  const renderDrilldownBtn = (key: string, title: string, subtitle?: string) => {
    const count = calc.breakdowns[key]?.length || 0;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setActiveBreakdown({ key, title, subtitle });
        }}
        className={`inline-flex items-center justify-center p-1 rounded-md transition-colors cursor-pointer shrink-0 ${
          count > 0
            ? 'text-blue-500 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-900/40'
            : 'text-slate-300 dark:text-slate-600 hover:text-slate-500'
        }`}
        title={`Ver embarques de ${title} (${count})`}
      >
        <List className="w-3.5 h-3.5" />
      </button>
    );
  };

  const handleSaveSeguroAmbiental = async () => {
    setIsSavingConfig(true);
    try {
      const prevVal = persistedConfig.seguroAmbientalByMonth?.[monthKey] ?? persistedConfig.defaultSeguroAmbiental ?? 630;
      const parsed = Math.max(0, Number(String(editingSeguroAmbiental).replace(',', '.')) || 0);
      const next: SecondResultPersistedConfig = {
        ...persistedConfig,
        seguroAmbientalByMonth: {
          ...persistedConfig.seguroAmbientalByMonth,
          [monthKey]: parsed,
        },
      };
      setPersistedConfig(next);
      await saveSecondResultConfig(next);
      recordFinancialAuditLog({
        module: 'result-2',
        action: 'update',
        user: currentUser,
        entityLabel: `Competência ${monthKey}`,
        fieldName: 'Seguro Ambiental',
        previousValue: formatBrlAudit(prevVal),
        newValue: formatBrlAudit(parsed),
        description: `Alterou Seguro Ambiental da competência ${monthKey} de ${formatBrlAudit(prevVal)} para ${formatBrlAudit(parsed)}.`,
      });
      setSaveFeedback(`Seguro Ambiental (${monthKey}) salvo!`);
      setTimeout(() => setSaveFeedback(null), 3000);
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSavePisCarryover = async () => {
    setIsSavingConfig(true);
    try {
      const prevVal = persistedConfig.pisCofinsCreditCarryoverByMonth?.[monthKey] ?? 0;
      const next: SecondResultPersistedConfig = {
        ...persistedConfig,
        pisCofinsCreditCarryoverByMonth: {
          ...persistedConfig.pisCofinsCreditCarryoverByMonth,
          [monthKey]: calc.sobraCreditoProximoMes,
        },
      };
      setPersistedConfig(next);
      await saveSecondResultConfig(next);
      recordFinancialAuditLog({
        module: 'result-2',
        action: 'update',
        user: currentUser,
        entityLabel: `Competência ${monthKey}`,
        fieldName: 'Sobra Crédito PIS/COFINS',
        previousValue: formatBrlAudit(prevVal),
        newValue: formatBrlAudit(calc.sobraCreditoProximoMes),
        description: `Gravou sobra de crédito PIS/COFINS de ${monthKey} (${formatBrlAudit(calc.sobraCreditoProximoMes)}) para o próximo mês.`,
      });
      setSaveFeedback(`Sobra de crédito PIS/COFINS de ${monthKey} gravada para o próximo mês!`);
      setTimeout(() => setSaveFeedback(null), 3500);
    } finally {
      setIsSavingConfig(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner Principal */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-indigo-800/40 p-6 rounded-3xl text-white shadow-xl">
        <div className="absolute -top-20 -right-20 w-72 h-72 bg-indigo-500/15 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs uppercase font-bold tracking-widest text-indigo-300">
                Cascata em 2 Etapas • Impostos + Despesas Operacionais Reais
              </span>
              <FinancialAuditLogButton module="result-2" users={users} variant="header" />
            </div>
            <h2 className="text-2xl font-black mt-1">2º Resultado Financeiro</h2>
            <p className="text-sm text-slate-300 mt-1 max-w-2xl">
              Etapa 1 apura o <strong>Lucro Bruto Depois dos Impostos</strong> (PIS/COFINS com crédito acumulado, encargos, adiantamento/saldo líquidos e ICMS com 20% de desconto). Etapa 2 deduz seguros desvinculados e despesas operacionais reais.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2.5 shrink-0">
            <div className="relative text-right bg-white/10 backdrop-blur-md px-5 py-3.5 rounded-2xl border border-white/10">
              <CalcInfoTooltip
                title="Lucro Operacional Bruto Real (2ª Etapa)"
                formula="Lucro Pós-Impostos (Etapa 1) − Despesas Operacionais Reais (Etapa 2)"
                placement="top-left"
                tone="dark"
                items={[
                  { label: 'Lucro Pós-Impostos (Etapa 1)', value: formatCurrency(calc.lucroBrutoDepoisImpostos), sign: '+', highlight: 'cyan' },
                  { label: 'Despesas Operacionais (Etapa 2)', value: formatCurrency(calc.totalDespesasOperacionais), sign: '-', highlight: 'rose' },
                  { label: `Resultado Final (${calc.margemOperacionalRealPercent.toFixed(2)}%)`, value: formatCurrency(calc.lucroOperacionalBrutoReal), sign: '=', highlight: calc.lucroOperacionalBrutoReal >= 0 ? 'emerald' : 'rose' },
                ]}
                description="Margem operacional líquida após impostos (PIS/COFINS, INSS, ICMS 80%), acertos líquidos aos motoristas, seguros desvinculados, pedágio, GR, CIOT e comissões."
              />
              <span className="text-xs text-indigo-200 font-semibold block pl-6">
                Lucro Operacional Bruto Real (2ª Etapa)
              </span>
              <span
                className={`text-3xl font-black ${
                  calc.lucroOperacionalBrutoReal >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatCurrency(calc.lucroOperacionalBrutoReal)}
              </span>
              <span className="text-xs text-white/75 block mt-0.5">
                Margem: {calc.margemOperacionalRealPercent.toFixed(2)}% • {calc.ctesCount} CT-es{calc.ctesCount !== calc.loadedVehiclesCount ? ` (${calc.loadedVehiclesCount} viagens)` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const fmtD = (ymd?: string) => (ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? ymd.slice(0, 10).split('-').reverse().join('/') : '');
                const pLabel = startDate && endDate ? `${fmtD(startDate)} a ${fmtD(endDate)}` : 'Todos os Períodos';
                generateExecutiveResultSectionsPdf({
                  moduleLabel: 'Transcunha • 2º Resultado Financeiro',
                  title: '2º Resultado Financeiro — Apuração em 2 Etapas',
                  subtitle: `${calc.ctesCount} CT-es (${calc.loadedVehiclesCount} viagens)`,
                  periodLabel: pLabel,
                  fileNamePrefix: '2_resultado_financeiro',
                  kpis: [
                    {
                      label: 'Faturamento Bruto',
                      value: formatCurrency(calc.faturamentoBruto),
                      sub: `${calc.ctesCount} CT-es (${calc.loadedVehiclesCount} viagens)`,
                    },
                    {
                      label: 'Lucro Pós-Impostos (1ª Etapa)',
                      value: formatCurrency(calc.lucroBrutoDepoisImpostos),
                      sub: `ICMS Líquido (80%): ${formatCurrency(calc.totalIcmsLiquido)}`,
                    },
                    {
                      label: 'Lucro Operacional Real (2ª Etapa)',
                      value: formatCurrency(calc.lucroOperacionalBrutoReal),
                      sub: `Margem Real: ${calc.margemOperacionalRealPercent.toFixed(2)}%`,
                      highlight: true,
                    },
                  ],
                  sections: [
                    {
                      sectionTitle: '1ª Etapa — Impostos, Encargos e Pagamentos Líquidos',
                      rows: [
                        { label: 'Faturamento Bruto', value: formatCurrency(calc.faturamentoBruto) },
                        { label: 'Débito PIS / COFINS', detail: `Crédito total: ${formatCurrency(calc.creditoPisCofinsTotal)}`, value: formatCurrency(calc.debitoPisCofins) },
                        { label: 'PIS / COFINS Líquido a Pagar', detail: `Sobra próx. mês: ${formatCurrency(calc.sobraCreditoProximoMes)}`, value: formatCurrency(calc.pisCofinsAPagar) },
                        { label: 'INSS Patronal', value: formatCurrency(calc.inssPatronalTotal) },
                        { label: 'INSS + SEST/SENAT (PF / TAC)', value: formatCurrency(calc.inssSestSenatPfTotal) },
                        { label: 'Adiantamentos Líquidos Pagos', value: formatCurrency(calc.adiantamentoLiquidoTotal) },
                        { label: 'Saldos Líquidos Pagos', value: formatCurrency(calc.saldoLiquidoTotal) },
                        { label: 'ICMS Bruto Total (MG / SP / GO / PR)', detail: `Guia Antecipada Bruta: ${formatCurrency(calc.icmsGuiaAntecipadaBruto)}`, value: formatCurrency(calc.totalIcmsBruto) },
                        { label: 'ICMS Líquido a Pagar (-20% Crédito • sem Guia Antec.)', detail: `Já pago via Guia Antec. (80%): ${formatCurrency(calc.icmsGuiaAntecipadaLiquido)}`, value: formatCurrency(calc.totalIcmsLiquidoAPagar) },
                        { label: 'Total ICMS Líquido Efetivo (A Pagar + Guia Antec. Paga)', detail: `Abatimento Guia (20%): ${formatCurrency(calc.icmsGuiaAntecipadaDesconto20)}`, value: formatCurrency(calc.totalIcmsLiquido) },
                        { label: 'Lucro Bruto Depois dos Impostos (1ª Etapa)', value: formatCurrency(calc.lucroBrutoDepoisImpostos), isTotal: true },
                      ],
                    },
                    {
                      sectionTitle: '2ª Etapa — Despesas Operacionais Reais e Fechamento',
                      rows: [
                        { label: 'Vale-Pedágio (Responsabilidade Empresa)', value: formatCurrency(calc.pedagioTotal) },
                        { label: 'Seguro RCV', detail: `${calc.loadedVehiclesCount} veículos × R$ 5,00`, value: formatCurrency(calc.seguroRcvTotal) },
                        { label: 'Seguro Acidente (0,0125%)', value: formatCurrency(calc.seguroAcidenteTotal) },
                        { label: 'Seguro Roubo (0,0125%)', value: formatCurrency(calc.seguroRouboTotal) },
                        { label: 'Seguro Ambiental Mensal', value: formatCurrency(calc.seguroAmbiental) },
                        { label: 'Taxa CIOT / e-Frete', value: formatCurrency(calc.ciotTotal) },
                        { label: 'Gerenciamento de Risco (GR)', value: formatCurrency(calc.grTotal) },
                        { label: 'Bônus / Prejuízos / Avarias', value: formatCurrency(calc.bonusPorVeiculoTotal + calc.prejuizoTotal) },
                        { label: 'Total de Comissões', value: formatCurrency(calc.totalComissoes) },
                        { label: 'Total Despesas Operacionais (2ª Etapa)', value: formatCurrency(calc.totalDespesasOperacionais) },
                        { label: 'Lucro Operacional Bruto Real (Pós-2ª Etapa)', detail: `Margem: ${calc.margemOperacionalRealPercent.toFixed(2)}%`, value: formatCurrency(calc.lucroOperacionalBrutoReal), isTotal: true },
                      ],
                    },
                  ],
                });
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-500 hover:bg-indigo-400 text-white shadow-md transition-all cursor-pointer active:scale-95"
              title="Gerar PDF executivo do 2º Resultado Financeiro"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Gerar PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Barra de Filtros de Período */}
      <PeriodFilterBar
        value={periodFilter}
        onChange={setPeriodFilter}
        customStartDate={customStartDate}
        customEndDate={customEndDate}
        onCustomStartChange={setCustomStartDate}
        onCustomEndChange={setCustomEndDate}
        startDate={startDate}
        endDate={endDate}
        extraRight={
          <FinancialParityBanner
            report={parityReport}
            contextLabel="2º Resultado × Planilha"
          />
        }
      />

      {saveFeedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {saveFeedback}
        </div>
      )}

      {/* ===================================================================== */}
      {/* ETAPA 1 — LUCRO BRUTO DEPOIS DOS IMPOSTOS                             */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-3">
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
              Etapa 1
            </span>
            <h3 className="text-lg font-black text-slate-900 dark:text-white mt-1.5">
              Apuração Fiscal, Encargos e Pagamentos Líquidos
            </h3>
          </div>
          <div className="relative bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 px-4 py-2.5 rounded-2xl text-right">
            <CalcInfoTooltip
              title="Faturamento Bruto (Etapa 1)"
              formula="Σ Frete Bruto Empresa de Todos os CT-es Emitidos no Período"
              placement="top-left"
              items={[
                { label: 'CT-es Emitidos', value: `${calc.ctesCount} CT-e(s)`, sign: 'info', highlight: 'cyan' },
                { label: 'Faturamento Bruto', value: formatCurrency(calc.faturamentoBruto), sign: '=', highlight: 'indigo' },
              ]}
              description="Base inicial da cascata do 2º Resultado, sincronizada 100% com a Planilha Controladoria e o 1º Resultado."
            />
            <div className="flex items-center justify-end gap-1.5 pl-6">
              <span className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400">
                (+) Faturamento Bruto (Todas Filiais)
              </span>
              {renderDrilldownBtn('faturamento_bruto', 'Faturamento Bruto', 'Todas Filiais')}
            </div>
            <span className="text-xl font-black text-blue-900 dark:text-blue-100">
              {formatCurrency(calc.faturamentoBruto)}
            </span>
          </div>
        </div>

        {/* Bloco 1.1 — PIS / COFINS */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-indigo-500" />
              PIS / COFINS (Débito vs Crédito + Sobra Acumulada)
            </h4>
            {calc.sobraMesAnterior > 0 && (
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                + Sobra mês anterior ({prevMonthKey}): {formatCurrency(calc.sobraMesAnterior)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="relative p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <CalcInfoTooltip
                title="Débito PIS / COFINS"
                formula="Σ Imposto Federal dos CT-es + Tributos Federais sobre Estadias"
                placement="top-left"
                items={[{ label: 'Total Débito PIS/COFINS', value: formatCurrency(calc.debitoPisCofins), sign: '=', highlight: 'rose' }]}
                description="Débito fiscal federal apurado sobre o faturamento bruto dos embarques com CT-e e estadias no período."
              />
              <div className="flex items-center justify-between gap-1 pl-6">
                <span className="text-[10px] font-bold uppercase text-slate-400">Débito PIS/COFINS</span>
                {renderDrilldownBtn('debito_piscofins', 'Débito PIS/COFINS', 'Imposto Federal')}
              </div>
              <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-0.5 block">
                {formatCurrency(calc.debitoPisCofins)}
              </span>
            </div>
            <div className="relative p-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <CalcInfoTooltip
                title="Crédito PIS / COFINS Total"
                formula="Crédito Gerado no Período + Sobra de Crédito do Mês Anterior"
                placement="top-left"
                items={[
                  { label: 'Crédito do Período', value: formatCurrency(calc.creditoPisCofinsPeriodo), sign: '+', highlight: 'emerald' },
                  { label: `Sobra Mês Anterior (${prevMonthKey})`, value: formatCurrency(calc.sobraMesAnterior), sign: '+', highlight: 'cyan' },
                  { label: 'Crédito Total Disponível', value: formatCurrency(calc.creditoPisCofinsTotal), sign: '=', highlight: 'emerald' },
                ]}
                description="Créditos fiscais disponíveis para abatimento do débito de PIS/COFINS na competência atual."
              />
              <div className="flex items-center justify-between gap-1 pl-6">
                <span className="text-[10px] font-bold uppercase text-slate-400">
                  Crédito PIS/COFINS {calc.sobraMesAnterior > 0 ? '(Período + Anterior)' : ''}
                </span>
                {renderDrilldownBtn('credito_piscofins', 'Crédito PIS/COFINS (Período)', 'Crédito de Exportação')}
              </div>
              <span className="text-base font-black text-emerald-600 dark:text-emerald-400 mt-0.5 block">
                {formatCurrency(calc.creditoPisCofinsTotal)}
              </span>
              {calc.sobraMesAnterior > 0 && (
                <span className="text-[10px] text-slate-400 block">
                  Período: {formatCurrency(calc.creditoPisCofinsPeriodo)}
                </span>
              )}
            </div>
            <div className="relative p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900">
              <CalcInfoTooltip
                title="PIS / COFINS Líquido a Pagar"
                formula="max(0, Débito PIS/COFINS − Crédito PIS/COFINS Total)"
                placement="top-right"
                items={[
                  { label: 'Débito PIS/COFINS', value: formatCurrency(calc.debitoPisCofins), sign: '+', highlight: 'rose' },
                  { label: 'Crédito Total', value: formatCurrency(calc.creditoPisCofinsTotal), sign: '-', highlight: 'emerald' },
                  { label: 'Líquido a Recolher', value: formatCurrency(calc.pisCofinsAPagar), sign: '=', highlight: 'rose' },
                ]}
                description="Valor efetivo a pagar quando o débito supera o crédito acumulado."
              />
              <span className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400 block pr-6">
                (-) PIS/COFINS a Pagar
              </span>
              <span className="text-base font-black text-rose-700 dark:text-rose-300 mt-0.5 block">
                {formatCurrency(calc.pisCofinsAPagar)}
              </span>
            </div>
            <div
              className={`relative p-3 rounded-xl border ${
                calc.sobraCreditoProximoMes > 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
              }`}
            >
              <CalcInfoTooltip
                title="Sobra de Crédito p/ Próximo Mês"
                formula="max(0, Crédito PIS/COFINS Total − Débito PIS/COFINS)"
                placement="top-right"
                items={[
                  { label: 'Crédito Total', value: formatCurrency(calc.creditoPisCofinsTotal), sign: '+', highlight: 'emerald' },
                  { label: 'Débito PIS/COFINS', value: formatCurrency(calc.debitoPisCofins), sign: '-', highlight: 'rose' },
                  { label: 'Crédito Excedente', value: formatCurrency(calc.sobraCreditoProximoMes), sign: '=', highlight: 'emerald' },
                ]}
                description="Saldo credor remanescente que pode ser transportado para abater o PIS/COFINS da competência seguinte."
              />
              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300 block pr-6">
                Sobra de Crédito p/ Próximo Mês
              </span>
              <span className="text-base font-black text-emerald-700 dark:text-emerald-300 mt-0.5 block">
                {formatCurrency(calc.sobraCreditoProximoMes)}
              </span>
              {calc.sobraCreditoProximoMes > 0 && (
                <button
                  type="button"
                  onClick={handleSavePisCarryover}
                  disabled={isSavingConfig}
                  className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3 h-3" />
                  Salvar p/ próximo mês
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bloco 1.2 — Encargos e Pagamentos Líquidos aos Motoristas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                {renderEditableLabel('inss_patronal', '(-) INSS Patronal')}
              </span>
              {renderDrilldownBtn('inss_patronal', 'INSS Patronal', '4% s/ Frete Mot. PF')}
            </div>
            <span className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.inssPatronalTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Total acumulado no período</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                {renderEditableLabel('inss_sest_pf', '(-) INSS + SEST/SENAT PF')}
              </span>
              {renderDrilldownBtn('inss_sest_pf', 'INSS + SEST/SENAT PF', 'Retenções TAC / PF')}
            </div>
            <span className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.inssSestSenatPfTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Retenções TAC / Pessoa Física</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                {renderEditableLabel('adiantamento_liquido', '(-) Adiantamento Líquido')}
              </span>
              {renderDrilldownBtn('adiantamento_liquido', 'Adiantamento Líquido', 'Depositado em conta')}
            </div>
            <span className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.adiantamentoLiquidoTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">
              Depositado em conta (sem pedágio, INSS e SEST/SENAT)
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                {renderEditableLabel('saldo_liquido', '(-) Saldo Líquido')}
              </span>
              {renderDrilldownBtn('saldo_liquido', 'Saldo Líquido', 'Depositado em conta')}
            </div>
            <span className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.saldoLiquidoTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">
              Depositado em conta (sem pedágio, INSS e SEST/SENAT)
            </span>
          </div>
        </div>

        {/* Bloco 1.3 — ICMS por UF (Bruto vs Líquido c/ 20% Desconto) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-amber-500" />
            ICMS por UF (Bruto Informativo vs Líquido a Pagar c/ 20% Desconto)
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { key: 'icms_mg', label: 'ICMS - MG', bruto: calc.icmsMgBruto, liquido: calc.icmsMgLiquido, guiaPaga: calc.icmsMgGuiaLiquido },
              { key: 'icms_sp', label: 'ICMS - SP', bruto: calc.icmsSpBruto, liquido: calc.icmsSpLiquido, guiaPaga: calc.icmsSpGuiaLiquido },
              { key: 'icms_go', label: 'ICMS - GO', bruto: calc.icmsGoBruto, liquido: calc.icmsGoLiquido, guiaPaga: calc.icmsGoGuiaLiquido },
              { key: 'icms_pr', label: 'ICMS - PR', bruto: calc.icmsPrBruto, liquido: calc.icmsPrLiquido, guiaPaga: calc.icmsPrGuiaLiquido },
            ].map(ufItem => (
              <div
                key={ufItem.key}
                className="p-3 rounded-xl border space-y-1.5 bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-black text-slate-700 dark:text-slate-200">
                    {renderEditableLabel(ufItem.key, ufItem.label)}
                  </span>
                  {renderDrilldownBtn(ufItem.key, ufItem.label, 'ICMS Bruto por embarque')}
                </div>
                <div>
                  <span className="text-[9.5px] uppercase text-slate-400 block">Bruto Total (Info)</span>
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    {formatCurrency(ufItem.bruto)}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-100 dark:border-slate-700">
                  <span className="text-[9.5px] uppercase font-bold text-rose-500 block">
                    c/ 20% Desc. (A Pagar)
                  </span>
                  <span className="text-sm font-black text-rose-600 dark:text-rose-400 block">
                    {formatCurrency(ufItem.liquido)}
                  </span>
                  {ufItem.guiaPaga > 0 && (
                    <span className="text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400 block mt-0.5">
                      Guia Antec. paga: {formatCurrency(ufItem.guiaPaga)}
                    </span>
                  )}
                </div>
              </div>
            ))}

            <div className="relative p-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-1.5">
              <CalcInfoTooltip
                title="Total ICMS Líquido (Todas UFs)"
                formula="Líquido A Pagar = (ICMS Bruto − Guias Antecipadas) × 80% (20% Crédito Presumido)"
                placement="top-left"
                items={[
                  { label: 'Total ICMS Bruto (100%)', value: formatCurrency(calc.totalIcmsBruto), sign: 'info', highlight: 'slate' },
                  { label: 'Líquido A Pagar (80%)', value: formatCurrency(calc.totalIcmsLiquidoAPagar), sign: '+', highlight: 'rose' },
                  { label: 'Guia Antecipada Já Paga (80%)', value: formatCurrency(calc.icmsGuiaAntecipadaLiquido), sign: '+', highlight: 'emerald' },
                  { label: 'Custo ICMS Efetivo na DRE', value: formatCurrency(calc.totalIcmsLiquido), sign: '=', highlight: 'amber' },
                ]}
                description="Aplica o crédito presumido de 20% sobre o ICMS bruto. Guias já pagas antecipadamente são excluídas do saldo A Pagar mas seguem compondo o custo fiscal da DRE."
              />
              <div className="flex items-center justify-between gap-1 pl-6">
                <span className="text-[11px] font-black text-rose-800 dark:text-rose-200">
                  {renderEditableLabel('icms_total', 'Total ICMS (Todas UFs)')}
                </span>
                {renderDrilldownBtn('icms_total', 'Total ICMS (Todas UFs)', 'ICMS Bruto por embarque (igual ao 1º Resultado)')}
              </div>
              <div>
                <span className="text-[9.5px] uppercase text-slate-500 dark:text-slate-400 block">
                  Total ICMS Bruto (Info)
                </span>
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {formatCurrency(calc.totalIcmsBruto)}
                </span>
              </div>
              <div className="pt-1 border-t border-rose-200/70 dark:border-rose-800">
                <span className="text-[9.5px] uppercase font-bold text-rose-600 dark:text-rose-400 block">
                  (-) Total Líquido (A Pagar)
                </span>
                <span className="text-base font-black text-rose-700 dark:text-rose-300 block">
                  {formatCurrency(calc.totalIcmsLiquidoAPagar)}
                </span>
                {calc.icmsGuiaAntecipadaLiquido > 0 && (
                  <span className="text-[9.5px] font-bold text-emerald-600 dark:text-emerald-400 block mt-0.5">
                    Já pago (Guia Antec.): {formatCurrency(calc.icmsGuiaAntecipadaLiquido)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Linha Horizontal Dedicada (vão de fora a fora): ICMS Antecipado / Valor da Guia (20%) */}
          <div className="w-full rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 p-3.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black uppercase tracking-wide text-amber-900 dark:text-amber-200">
                      {renderEditableLabel('icms_guia_antecipada', 'ICMS Antecipado / Valor da Guia (20%)')}
                    </span>
                    {renderDrilldownBtn('icms_guia_antecipada', 'ICMS Guia Antecipada (20%)', 'Guias já pagas antecipadamente (retiradas de A Pagar)')}
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                      Já Pago • Retirado de &quot;A Pagar&quot;
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                    Guias recolhidas antecipadamente (UFs sem filial ativa ou editadas para Guia Antecipada). Como já foram pagas, são retiradas automaticamente do saldo &quot;A Pagar&quot; acima.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:gap-5 shrink-0 bg-white/80 dark:bg-slate-900/60 px-3.5 py-2 rounded-xl border border-amber-200/80 dark:border-amber-800/60">
                <div>
                  <span className="text-[9.5px] font-bold uppercase text-slate-500 dark:text-slate-400 block">
                    ICMS Bruto (100%)
                  </span>
                  <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                    {formatCurrency(calc.icmsGuiaAntecipadaBruto)}
                  </span>
                </div>
                <div className="border-l border-amber-200/80 dark:border-amber-800/60 pl-3">
                  <span className="text-[9.5px] font-bold uppercase text-emerald-600 dark:text-emerald-400 block">
                    Abatimento (20%)
                  </span>
                  <span className="text-xs sm:text-sm font-black text-emerald-700 dark:text-emerald-300">
                    - {formatCurrency(calc.icmsGuiaAntecipadaDesconto20)}
                  </span>
                </div>
                <div className="border-l border-amber-200/80 dark:border-amber-800/60 pl-3">
                  <span className="text-[9.5px] font-bold uppercase text-emerald-600 dark:text-emerald-400 block">
                    Guia Líquida (80%) • Paga
                  </span>
                  <span className="text-xs sm:text-sm font-black text-emerald-700 dark:text-emerald-300">
                    {formatCurrency(calc.icmsGuiaAntecipadaLiquido)}
                  </span>
                </div>
              </div>
            </div>

            {calc.guiaAntecipadaByRoute.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-amber-200/70 dark:border-amber-800/60 flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                  Detalhamento por Origem → Filial:
                </span>
                {calc.guiaAntecipadaByRoute.map(r => (
                  <span
                    key={`${r.originUf}_${r.branchUf}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-white dark:bg-slate-900/80 border border-amber-300/70 dark:border-amber-700/60 text-slate-700 dark:text-slate-200"
                  >
                    <span className="text-amber-700 dark:text-amber-300 font-black">
                      {r.originUf} → {r.branchUf === 'MG' ? 'Matriz MG' : `Filial ${r.branchUf}`}
                    </span>
                    <span className="text-slate-400">({r.count})</span>
                    <span>Bruto: {formatCurrency(r.bruto)}</span>
                    <span className="text-emerald-600 dark:text-emerald-400">−20%: {formatCurrency(r.desconto20)}</span>
                    <span className="text-emerald-700 dark:text-emerald-300 font-black">Líq. Pago: {formatCurrency(r.liquido)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card Destaque Subtotal 1 */}
        <div className="relative p-5 rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-700 text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CalcInfoTooltip
            title="Subtotal Etapa 1 — Lucro Pós-Impostos"
            formula="Fat. Bruto − PIS/COFINS − INSS Pat. − INSS/SEST PF − Adiant. Líq. − Saldo Líq. − ICMS Líq."
            placement="top-right"
            tone="dark"
            items={[
              { label: 'Faturamento Bruto', value: formatCurrency(calc.faturamentoBruto), sign: '+', highlight: 'cyan' },
              { label: 'PIS/COFINS a Pagar', value: formatCurrency(calc.pisCofinsAPagar), sign: '-', highlight: 'rose' },
              { label: 'INSS Patronal + INSS/SEST PF', value: formatCurrency(calc.inssPatronalTotal + calc.inssSestSenatPfTotal), sign: '-', highlight: 'rose' },
              { label: 'Adiantamento + Saldo Líquidos', value: formatCurrency(calc.adiantamentoLiquidoTotal + calc.saldoLiquidoTotal), sign: '-', highlight: 'amber' },
              { label: 'ICMS Líquido Total (80%)', value: formatCurrency(calc.totalIcmsLiquido), sign: '-', highlight: 'rose' },
              { label: 'Lucro Bruto Pós-Impostos', value: formatCurrency(calc.lucroBrutoDepoisImpostos), sign: '=', highlight: 'emerald' },
            ]}
            description="Resultado intermediário após todos os impostos líquidos e repasses diretos ao motorista, antes das despesas operacionais da Etapa 2."
          />
          <div>
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-100 block">
              Subtotal Etapa 1
            </span>
            <h4 className="text-lg font-black">Lucro Bruto Depois dos Impostos</h4>
            <p className="text-xs text-indigo-100/85 mt-0.5">
              Faturamento Bruto − PIS/COFINS a Pagar − INSS Patronal − INSS/SEST-SENAT PF − Adiantamento Líquido − Saldo Líquido − ICMS Líquido (A Pagar + Guia Antec. Paga)
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="text-2xl sm:text-3xl font-black">
              {formatCurrency(calc.lucroBrutoDepoisImpostos)}
            </span>
          </div>
        </div>
      </div>

      {/* Seta Visual Cascata */}
      <div className="flex justify-center">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-700 dark:text-indigo-300">
          <ArrowDown className="w-4 h-4" />
          Deduzindo Despesas Operacionais Reais (Etapa 2)
        </div>
      </div>

      {/* ===================================================================== */}
      {/* ETAPA 2 — LUCRO OPERACIONAL BRUTO REAL                                */}
      {/* ===================================================================== */}
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 pb-3">
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              Etapa 2
            </span>
            <h3 className="text-lg font-black text-slate-900 dark:text-white mt-1.5">
              Despesas Operacionais Reais & Seguros Desvinculados
            </h3>
          </div>
          <div className="relative text-right pr-7">
            <CalcInfoTooltip
              title="Total Despesas Operacionais (Etapa 2)"
              formula="Pedágio + Seguros (RCV+Acid.+Roubo+Amb.) + CIOT + GR + Bônus + Prejuízo + Comissões"
              placement="top-right"
              items={[
                { label: 'Pedágio Empresa', value: formatCurrency(calc.pedagioTotal), sign: '+', highlight: 'amber' },
                { label: 'Seguros (RCV + Acid. + Roubo + Amb.)', value: formatCurrency(calc.seguroRcvTotal + calc.seguroAcidenteTotal + calc.seguroRouboTotal + calc.seguroAmbiental), sign: '+', highlight: 'cyan' },
                { label: 'CIOT + GR', value: formatCurrency(calc.ciotTotal + calc.grTotal), sign: '+', highlight: 'indigo' },
                { label: 'Bônus + Prejuízo', value: formatCurrency(calc.bonusPorVeiculoTotal + calc.prejuizoTotal), sign: '+', highlight: 'rose' },
                { label: 'Total Comissões', value: formatCurrency(calc.totalComissoes), sign: '+', highlight: 'amber' },
                { label: 'Total Despesas Etapa 2', value: formatCurrency(calc.totalDespesasOperacionais), sign: '=', highlight: 'rose' },
              ]}
              description="Soma das despesas operacionais reais deduzidas do Lucro Bruto Depois dos Impostos para apurar o Lucro Operacional Bruto Real."
            />
            <span className="text-[10px] uppercase font-bold text-slate-400 block">
              Total Despesas Operacionais (Etapa 2)
            </span>
            <span className="text-lg font-black text-rose-600 dark:text-rose-400">
              - {formatCurrency(calc.totalDespesasOperacionais)}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* 1. Pedágio */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                {renderEditableLabel('pedagio', '(-) Pedágio')}
              </span>
              {renderDrilldownBtn('pedagio', 'Pedágio', 'Exclui pedágio pago p/ cliente')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.pedagioTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Total acumulado</span>
          </div>

          {/* 2. Seguro RCV (Qtd. Veículos × R$ 5,00) */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <Shield className="w-3 h-3 text-blue-500 shrink-0" />
                {renderEditableLabel('seguro_rcv', '(-) Seguro RCV')}
              </span>
              {renderDrilldownBtn('seguro_rcv', 'Seguro RCV', `${calc.loadedVehiclesCount} veíc. × R$ 5,00`)}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.seguroRcvTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">
              {calc.loadedVehiclesCount} veíc. × R$ 5,00
            </span>
          </div>

          {/* 3. Seguro Acidente */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <Shield className="w-3 h-3 text-amber-500 shrink-0" />
                {renderEditableLabel('seguro_acidente', '(-) Seguro Acidente')}
              </span>
              {renderDrilldownBtn('seguro_acidente', 'Seguro Acidente', 'Alíquota 0,0125%')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.seguroAcidenteTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Desvinculado (0,0125%)</span>
          </div>

          {/* 4. Seguro Roubo */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <Shield className="w-3 h-3 text-rose-500 shrink-0" />
                {renderEditableLabel('seguro_roubo', '(-) Seguro Roubo')}
              </span>
              {renderDrilldownBtn('seguro_roubo', 'Seguro Roubo', 'Alíquota 0,0125%')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.seguroRouboTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Desvinculado (0,0125%)</span>
          </div>

          {/* 5. Seguro Ambiental (Editável, padrão R$ 630,00) */}
          <div className="p-3.5 rounded-2xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60">
            <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
              <Sparkles className="w-3 h-3 shrink-0" />
              {renderEditableLabel('seguro_ambiental', '(-) Seguro Ambiental (Fixo)')}
            </span>
            <div className="flex items-center gap-1.5 mt-1">
              <input
                type="number"
                step="0.01"
                value={editingSeguroAmbiental}
                onChange={e => setEditingSeguroAmbiental(e.target.value)}
                className="w-24 px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs font-black text-rose-600 dark:text-rose-400"
              />
              <button
                type="button"
                onClick={handleSaveSeguroAmbiental}
                disabled={isSavingConfig}
                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                title="Salvar valor mensal do Seguro Ambiental"
              >
                <Save className="w-3 h-3" />
              </button>
            </div>
            <span className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80 block mt-0.5">
              Comp.: {monthKey} (padrão R$ 630,00)
            </span>
          </div>

          {/* 6. CIOT */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <DollarSign className="w-3 h-3 text-indigo-500 shrink-0" />
                {renderEditableLabel('ciot', '(-) CIOT')}
              </span>
              {renderDrilldownBtn('ciot', 'CIOT', '0,20% s/ Frete Mot.')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.ciotTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Total acumulado</span>
          </div>

          {/* 7. GR */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <ShieldAlert className="w-3 h-3 text-orange-500 shrink-0" />
                {renderEditableLabel('gr', '(-) GR (Gerenc. Risco)')}
              </span>
              {renderDrilldownBtn('gr', 'GR (Gerenc. Risco)', 'Consultas no período')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.grTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Consultas no período</span>
          </div>

          {/* 8. Bônus por Veículo */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <Award className="w-3 h-3 text-purple-500 shrink-0" />
                {renderEditableLabel('bonus_veiculo', '(-) Bônus por Veículo')}
              </span>
              {renderDrilldownBtn('bonus_veiculo', 'Bônus por Veículo', 'Bônus operacional / usina')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.bonusPorVeiculoTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Bônus operacional / usina</span>
          </div>

          {/* 9. Prejuízo */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 text-rose-500 shrink-0" />
                {renderEditableLabel('prejuizo', '(-) Prejuízo')}
              </span>
              {renderDrilldownBtn('prejuizo', 'Prejuízo', 'Prejuízos no período')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.prejuizoTotal)}
            </span>
            <span className="text-[10px] text-slate-400 block">Prejuízos acumulados</span>
          </div>

          {/* 10. Total Comissões */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                <Users className="w-3 h-3 text-cyan-500" />
                (-) Total Comissões
              </span>
              {renderDrilldownBtn('total_comissoes', 'Total Comissões', 'Comissões por embarque')}
            </div>
            <span className="text-base font-black text-rose-600 dark:text-rose-400 mt-1 block">
              {formatCurrency(calc.totalComissoes)}
            </span>
            <span className="text-[10px] text-slate-400 block">
              Agência + Embarc. + Cliente + Vend. + Veículo
            </span>
          </div>
        </div>

        {/* Card Destaque Final */}
        <div
          className={`relative p-5 rounded-2xl text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            calc.lucroOperacionalBrutoReal >= 0
              ? 'bg-gradient-to-r from-emerald-600 to-teal-700'
              : 'bg-gradient-to-r from-rose-600 to-red-700'
          }`}
        >
          <CalcInfoTooltip
            title="Lucro Operacional Bruto Real (2ª Etapa)"
            formula="Subtotal Etapa 1 − Total Despesas Operacionais (Etapa 2)"
            placement="top-right"
            tone="dark"
            items={[
              { label: 'Lucro Pós-Impostos (Etapa 1)', value: formatCurrency(calc.lucroBrutoDepoisImpostos), sign: '+', highlight: 'cyan' },
              { label: 'Despesas Operacionais (Etapa 2)', value: formatCurrency(calc.totalDespesasOperacionais), sign: '-', highlight: 'rose' },
              { label: `Lucro Real (${calc.margemOperacionalRealPercent.toFixed(2)}%)`, value: formatCurrency(calc.lucroOperacionalBrutoReal), sign: '=', highlight: calc.lucroOperacionalBrutoReal >= 0 ? 'emerald' : 'rose' },
            ]}
            description="Fechamento final do 2º Resultado Financeiro após impostos líquidos, pagamentos aos motoristas e despesas operacionais reais."
          />
          <div>
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-white/80 block">
              Resultado Final — 2ª Etapa
            </span>
            <h4 className="text-lg font-black flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />
              Lucro Operacional Bruto Real (2ª Etapa)
            </h4>
            <p className="text-xs text-white/85 mt-0.5">
              Lucro Bruto Depois dos Impostos − (Pedágio + Seguro RCV + Acidente + Roubo + Ambiental + CIOT + GR + Bônus + Prejuízo + Total Comissões)
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="text-3xl font-black block">
              {formatCurrency(calc.lucroOperacionalBrutoReal)}
            </span>
            <span className="text-xs font-bold text-white/85">
              Margem Operacional Real: {calc.margemOperacionalRealPercent.toFixed(2)}%
            </span>
          </div>
        </div>
      </div>

      <FinancialFieldBreakdownModal
        isOpen={Boolean(activeBreakdown)}
        onClose={() => setActiveBreakdown(null)}
        title={activeBreakdown?.title || ''}
        subtitle={activeBreakdown?.subtitle}
        contextLabel="Transcunha • 2º Resultado Financeiro"
        periodLabel={
          startDate && endDate
            ? `${startDate.slice(0, 10).split('-').reverse().join('/')} a ${endDate.slice(0, 10).split('-').reverse().join('/')}`
            : 'Todos os Períodos'
        }
        entries={activeBreakdown ? (calc.breakdowns[activeBreakdown.key] || []) : []}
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
          recordFinancialAuditLog({
            module: 'result-2',
            action: 'update',
            user: currentUser,
            entityLabel: `${shipmentId}${getShipmentCte(target) !== '-' ? ` (CT-e ${getShipmentCte(target)})` : ''}`,
            fieldName: 'Guia ICMS Antecipada',
            previousValue: nextValue ? 'Normal (A Pagar)' : 'Guia Antecipada (Paga)',
            newValue: nextValue ? 'Guia Antecipada (Paga)' : 'Normal (A Pagar)',
            description: `Alterou status de ICMS do embarque ${shipmentId} no 2º Resultado para "${nextValue ? 'Guia Antecipada (retirado de A Pagar)' : 'Normal (A Pagar)'}".`,
          });
        } : undefined}
      />
    </div>
  );
};
