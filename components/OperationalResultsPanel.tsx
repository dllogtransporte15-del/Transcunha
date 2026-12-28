import React, { useState, useMemo, useEffect } from 'react';
import type { Shipment, Cargo, Client, User } from '../types';
import { ShipmentStatus } from '../types';
import type { StayRecord } from '../utils/toolStorage';
import {
  getShipmentEffectiveDate,
  parseDateToYmd,
  getShipmentCte,
  getShipmentCteCount,
  isCteApplicableForStatus,
  normalizeWeightTonnage,
} from '../utils';
import { calculateShipmentExpenses } from '../utils/operationalExpensesCalculator';
import { getShipmentRequesterUser } from '../utils/shipperUtils';
import {
  Truck,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Calendar,
  Monitor,
  Minimize2,
  Zap,
  Target,
  Award,
  BarChart3,
  Scale,
  Users,
  Building2,
  ArrowUpRight,
  ArrowDownRight,
  Sparkles,
  Percent,
  Briefcase,
  UserCheck,
} from 'lucide-react';

interface OperationalResultsPanelProps {
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  users: User[];
  stays?: StayRecord[];
}

type PeriodSelection =
  | { type: 'today' }
  | { type: 'yesterday' }
  | { type: 'this_week' }
  | { type: 'last_week' }
  | { type: 'this_month' }
  | { type: 'last_month' }
  | { type: 'year' }
  | { type: 'month'; monthIndex: number };

type ViewMode = 'realizado' | 'projecao';
type ChartMode = 'combinado' | 'faturamento' | 'veiculos' | 'ticket';

const MONTHS_SHORT = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const MONTHS_FULL = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function toDateKey(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dateToKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateBr(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}/${m}/${y}`;
}

function formatCompactCurrency(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}R$ ${(abs / 1_000_000).toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}M`;
  }
  if (abs >= 1_000) {
    return `${sign}R$ ${(abs / 1_000).toLocaleString('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}k`;
  }
  return `${sign}R$ ${abs.toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatFullCurrency(value: number): string {
  return (value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getShipmentResultDateKey(s: Shipment): string | null {
  return (
    getShipmentEffectiveDate(s) ||
    (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
    toDateKey(s.createdAt)
  );
}

interface PeriodStats {
  vehicles: number;
  ctes: number;
  revenue: number;
  driverCost: number;
  icms: number;
  netProfit: number;
  netProfitPct: number;
  margin: number;
  marginPct: number;
  tonnage: number;
  ticketMedio: number;
  activeDays: number;
}

function computeStats(
  items: { s: Shipment; revenue: number; cost: number; icms: number; netProfit: number; tonnage: number; dateKey: string }[]
): PeriodStats {
  let vehicles = 0;
  let ctes = 0;
  let revenue = 0;
  let driverCost = 0;
  let icms = 0;
  let netProfit = 0;
  let tonnage = 0;
  const days = new Set<string>();

  for (const it of items) {
    vehicles += 1;
    ctes += Math.max(1, getShipmentCteCount(it.s));
    revenue += it.revenue;
    driverCost += it.cost;
    icms += it.icms;
    netProfit += it.netProfit;
    tonnage += it.tonnage;
    days.add(it.dateKey);
  }

  revenue = Number(revenue.toFixed(2));
  driverCost = Number(driverCost.toFixed(2));
  icms = Number(icms.toFixed(2));
  netProfit = Number(netProfit.toFixed(2));
  const margin = Number((revenue - driverCost).toFixed(2));
  const marginPct = revenue > 0 ? (margin / revenue) * 100 : 0;
  const netProfitPct = revenue > 0 ? (netProfit / revenue) * 100 : 0;
  const ticketMedio = vehicles > 0 ? revenue / vehicles : 0;

  return {
    vehicles,
    ctes,
    revenue,
    driverCost,
    icms,
    netProfit,
    netProfitPct,
    margin,
    marginPct,
    tonnage,
    ticketMedio,
    activeDays: days.size,
  };
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return ((current - previous) / previous) * 100;
}

function resolveShipmentModality(s: Shipment): 'PJ' | 'PF' | 'UNKNOWN' {
  // Mesma regra oficial da Planilha Controladoria & Resultado Financeiro
  if (s.driverFreightType === 'PJ' || s.anttModality === 'ETC') {
    return 'PJ';
  }
  if (s.driverFreightType === 'PF' || s.anttModality === 'TAC') {
    return 'PF';
  }
  if (s.anttOwnerIdentifier) {
    const digits = s.anttOwnerIdentifier.replace(/\D/g, '');
    if (digits.length === 14) return 'PJ';
    if (digits.length === 11) return 'PF';
  }
  return 'UNKNOWN';
}

const OperationalResultsPanel: React.FC<OperationalResultsPanelProps> = ({
  shipments,
  cargos,
  clients,
  users,
  stays = [],
}) => {
  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const todayKey = useMemo(() => dateToKey(now), [now]);
  const yesterdayKey = useMemo(() => {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    return dateToKey(d);
  }, [now]);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selection, setSelection] = useState<PeriodSelection>({ type: 'year' });
  const [viewMode, setViewMode] = useState<ViewMode>('realizado');
  const [chartMode, setChartMode] = useState<ChartMode>('combinado');
  const [isTvMode, setIsTvMode] = useState(false);
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);

  // Allow ESC to exit TV Mode
  useEffect(() => {
    if (!isTvMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTvMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isTvMode]);

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const clientMap = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);

  // Pré-calcula embarques faturados (com CT-e emitido) seguindo exatamente a regra única
  // da Planilha Controladoria e dos Resultados Financeiros (1º e 2º Resultado)
  const effectiveEntries = useMemo(() => {
    const list: {
      s: Shipment;
      revenue: number;
      cost: number;
      icms: number;
      netProfit: number;
      tonnage: number;
      dateKey: string;
      year: number;
      month: number;
    }[] = [];

    for (const s of shipments) {
      if (s.status === ShipmentStatus.Cancelado) continue;
      const cteVal = getShipmentCte(s);
      const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
      if (!hasCte) continue;

      const dateKey = getShipmentResultDateKey(s);
      if (!dateKey) continue;
      const cargo = cargoMap.get(s.cargoId);
      const exp = calculateShipmentExpenses(s, cargo, undefined, stays);

      // Peso normalizado (mesma regra da Planilha Controladoria)
      const tonnage = normalizeWeightTonnage(s.loadedTonnage || s.shipmentTonnage || 0);
      const tarifaEmpresa = s.companyFreightRateSnapshot || cargo?.companyFreightValuePerTon || 0;
      const freteBrutoLocal = Number((tonnage * tarifaEmpresa).toFixed(2));

      // Frete Bruto Empresa (mesma regra única da Planilha Controladoria & Resultados Financeiros, sem duplicar estadias)
      const revenue =
        s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0
          ? Number(s.realProfitData.companyFreight)
          : exp.companyFreight > 0
          ? exp.companyFreight
          : freteBrutoLocal;

      // Custo Motorista (inclui valor pago por fora do Atua, respeitando trava isZeroDriverExplicit)
      const offSystemPaid = Number(
        s.offSystemDriverPayment ??
          (s.documents as any)?.off_system_driver_payment ??
          s.realProfitData?.offSystemDriverPayment ??
          0
      ) || 0;
      const cost = Number((Number(exp.driverFreight || 0) + offSystemPaid).toFixed(2));
      const icms = Number(exp.icms || 0);
      const netProfit = Number(exp.netProfit || 0);

      const [yStr, mStr] = dateKey.split('-');
      list.push({
        s,
        revenue,
        cost,
        icms,
        netProfit,
        tonnage,
        dateKey,
        year: Number(yStr),
        month: Number(mStr) - 1,
      });
    }
    return list;
  }, [shipments, cargoMap, stays]);

  // Available years
  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear]);
    effectiveEntries.forEach(e => {
      if (e.year >= 2020 && e.year <= 2035) set.add(e.year);
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [effectiveEntries, currentYear]);

  // Calendar metadata for selected year
  const yearMeta = useMemo(() => {
    const isLeap = (selectedYear % 4 === 0 && selectedYear % 100 !== 0) || selectedYear % 400 === 0;
    const totalDaysInYear = isLeap ? 366 : 365;
    const startOfYear = new Date(selectedYear, 0, 1);
    const isCurrentYear = selectedYear === currentYear;
    const elapsedDays = isCurrentYear
      ? Math.max(1, Math.floor((now.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24)) + 1)
      : selectedYear < currentYear
      ? totalDaysInYear
      : 1;
    const remainingDays = Math.max(0, totalDaysInYear - elapsedDays);
    return { totalDaysInYear, elapsedDays, remainingDays, isCurrentYear };
  }, [selectedYear, currentYear, now]);

  // Monthly breakdown (Jan..Dec) for selectedYear + Today + Yesterday
  const yearData = useMemo(() => {
    const yearEntries = effectiveEntries.filter(e => e.year === selectedYear);
    const byMonth = Array.from({ length: 12 }, (_, mIdx) => {
      const items = yearEntries.filter(e => e.month === mIdx);
      const stats = computeStats(items);
      const lastDay = new Date(selectedYear, mIdx + 1, 0).getDate();
      const rangeStart = `${selectedYear}-${String(mIdx + 1).padStart(2, '0')}-01`;
      const rangeEnd = `${selectedYear}-${String(mIdx + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

      // Projection for current month if selectedYear === currentYear and mIdx === currentMonth
      let projectedRevenue = stats.revenue;
      let projectedVehicles = stats.vehicles;
      const isCurrentActiveMonth = selectedYear === currentYear && mIdx === currentMonth;
      if (isCurrentActiveMonth) {
        const dayOfMonth = Math.max(1, now.getDate());
        projectedRevenue = (stats.revenue / dayOfMonth) * lastDay;
        projectedVehicles = Math.round((stats.vehicles / dayOfMonth) * lastDay);
      }

      return {
        monthIndex: mIdx,
        shortLabel: MONTHS_SHORT[mIdx],
        fullLabel: MONTHS_FULL[mIdx],
        rangeLabel: `${formatDateBr(rangeStart)} a ${formatDateBr(rangeEnd)}`,
        rangeStart,
        rangeEnd,
        items,
        stats,
        projectedRevenue,
        projectedVehicles,
        isCurrentActiveMonth,
      };
    });

    const yearStats = computeStats(yearEntries);
    const todayEntries = effectiveEntries.filter(e => e.dateKey === todayKey);
    const yesterdayEntries = effectiveEntries.filter(e => e.dateKey === yesterdayKey);
    const todayStats = computeStats(todayEntries);
    const yesterdayStats = computeStats(yesterdayEntries);

    // Best month by revenue
    let bestMonth = byMonth[0];
    for (const m of byMonth) {
      if (m.stats.revenue > bestMonth.stats.revenue) bestMonth = m;
    }

    // Pace (daily average over elapsed days in year)
    const dailyRevenuePace = yearStats.revenue / yearMeta.elapsedDays;
    const dailyVehiclesPace = yearStats.vehicles / yearMeta.elapsedDays;
    const projectedYearRevenue = yearMeta.isCurrentYear
      ? dailyRevenuePace * yearMeta.totalDaysInYear
      : yearStats.revenue;
    const projectedYearVehicles = yearMeta.isCurrentYear
      ? Math.round(dailyVehiclesPace * yearMeta.totalDaysInYear)
      : yearStats.vehicles;

    return {
      byMonth,
      yearEntries,
      yearStats,
      todayStats,
      yesterdayStats,
      bestMonth,
      dailyRevenuePace,
      dailyVehiclesPace,
      projectedYearRevenue,
      projectedYearVehicles,
    };
  }, [effectiveEntries, selectedYear, currentYear, currentMonth, now, todayKey, yesterdayKey, yearMeta]);

  // Resolve current selection range & comparison (previous period) range
  const selectedPeriodInfo = useMemo(() => {
    const getWeekBounds = (refDate: Date) => {
      const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
      const day = d.getDay(); // 0=Sun..6=Sat -> Monday-start week
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const mon = new Date(d);
      mon.setDate(d.getDate() + diffToMonday);
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      return { start: dateToKey(mon), end: dateToKey(sun) };
    };

    let label = '';
    let prevLabel = '';
    let start = '';
    let end = '';
    let prevStart = '';
    let prevEnd = '';

    if (selection.type === 'today') {
      label = `Hoje (${formatDateBr(todayKey)})`;
      prevLabel = 'vs Ontem';
      start = todayKey;
      end = todayKey;
      prevStart = yesterdayKey;
      prevEnd = yesterdayKey;
    } else if (selection.type === 'yesterday') {
      const d2 = new Date(now);
      d2.setDate(d2.getDate() - 2);
      const twoDaysAgo = dateToKey(d2);
      label = `Ontem (${formatDateBr(yesterdayKey)})`;
      prevLabel = 'vs Anteontem';
      start = yesterdayKey;
      end = yesterdayKey;
      prevStart = twoDaysAgo;
      prevEnd = twoDaysAgo;
    } else if (selection.type === 'this_week') {
      const cur = getWeekBounds(now);
      const prevRef = new Date(now);
      prevRef.setDate(prevRef.getDate() - 7);
      const prev = getWeekBounds(prevRef);
      label = `Semana Atual (${formatDateBr(cur.start)} a ${formatDateBr(cur.end)})`;
      prevLabel = 'vs Semana Anterior';
      start = cur.start;
      end = cur.end;
      prevStart = prev.start;
      prevEnd = prev.end;
    } else if (selection.type === 'last_week') {
      const ref = new Date(now);
      ref.setDate(ref.getDate() - 7);
      const cur = getWeekBounds(ref);
      const prevRef = new Date(now);
      prevRef.setDate(prevRef.getDate() - 14);
      const prev = getWeekBounds(prevRef);
      label = `Semana Anterior (${formatDateBr(cur.start)} a ${formatDateBr(cur.end)})`;
      prevLabel = 'vs 2 Semanas Atrás';
      start = cur.start;
      end = cur.end;
      prevStart = prev.start;
      prevEnd = prev.end;
    } else if (selection.type === 'this_month') {
      const s = new Date(currentYear, currentMonth, 1);
      const e = new Date(currentYear, currentMonth + 1, 0);
      const ps = new Date(currentYear, currentMonth - 1, 1);
      const pe = new Date(currentYear, currentMonth, 0);
      label = `Mês Atual — ${MONTHS_FULL[currentMonth]}/${currentYear}`;
      prevLabel = 'vs Mês Anterior';
      start = dateToKey(s);
      end = dateToKey(e);
      prevStart = dateToKey(ps);
      prevEnd = dateToKey(pe);
    } else if (selection.type === 'last_month') {
      const s = new Date(currentYear, currentMonth - 1, 1);
      const e = new Date(currentYear, currentMonth, 0);
      const ps = new Date(currentYear, currentMonth - 2, 1);
      const pe = new Date(currentYear, currentMonth - 1, 0);
      label = `Mês Anterior — ${MONTHS_FULL[s.getMonth()]}/${s.getFullYear()}`;
      prevLabel = 'vs Mês Retrasado';
      start = dateToKey(s);
      end = dateToKey(e);
      prevStart = dateToKey(ps);
      prevEnd = dateToKey(pe);
    } else if (selection.type === 'month') {
      const m = selection.monthIndex;
      const s = new Date(selectedYear, m, 1);
      const e = new Date(selectedYear, m + 1, 0);
      const ps = new Date(selectedYear, m - 1, 1);
      const pe = new Date(selectedYear, m, 0);
      label = `${MONTHS_FULL[m]} de ${selectedYear}`;
      prevLabel = `vs ${MONTHS_SHORT[ps.getMonth()]}/${ps.getFullYear()}`;
      start = dateToKey(s);
      end = dateToKey(e);
      prevStart = dateToKey(ps);
      prevEnd = dateToKey(pe);
    } else {
      label = `Ano de ${selectedYear}`;
      prevLabel = `vs ${selectedYear - 1}`;
      start = `${selectedYear}-01-01`;
      end = `${selectedYear}-12-31`;
      prevStart = `${selectedYear - 1}-01-01`;
      prevEnd = `${selectedYear - 1}-12-31`;
    }

    const currentItems = effectiveEntries.filter(e => e.dateKey >= start && e.dateKey <= end);
    const prevItems = effectiveEntries.filter(e => e.dateKey >= prevStart && e.dateKey <= prevEnd);
    const stats = computeStats(currentItems);
    const prevStats = computeStats(prevItems);

    // Top Clients & Top Shippers for this selected period
    const clientAcc = new Map<string, { name: string; revenue: number; vehicles: number }>();
    const shipperAcc = new Map<string, { name: string; revenue: number; vehicles: number }>();

    for (const it of currentItems) {
      const cargo = cargoMap.get(it.s.cargoId);
      const client = cargo ? clientMap.get(cargo.clientId) : undefined;
      const clientName = client?.nomeFantasia || client?.razaoSocial || 'Cliente não identificado';
      const cKey = client?.id || 'unknown';
      const cItem = clientAcc.get(cKey) || { name: clientName, revenue: 0, vehicles: 0 };
      cItem.revenue += it.revenue;
      cItem.vehicles += 1;
      clientAcc.set(cKey, cItem);

      const req = getShipmentRequesterUser(it.s, users);
      const sItem = shipperAcc.get(req.id) || { name: req.name, revenue: 0, vehicles: 0 };
      sItem.revenue += it.revenue;
      sItem.vehicles += 1;
      shipperAcc.set(req.id, sItem);
    }

    const topClients = Array.from(clientAcc.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
    const topShippers = Array.from(shipperAcc.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    // PJ vs PF modality breakdown & average profit margin per category
    const pjItems: typeof currentItems = [];
    const pfItems: typeof currentItems = [];
    const unknownModalityItems: typeof currentItems = [];

    for (const it of currentItems) {
      const mod = resolveShipmentModality(it.s);
      if (mod === 'PJ') pjItems.push(it);
      else if (mod === 'PF') pfItems.push(it);
      else unknownModalityItems.push(it);
    }

    const buildModalityMetrics = (list: typeof currentItems) => {
      const s = computeStats(list);
      const avgMarginPerVehicle = s.vehicles > 0 ? s.margin / s.vehicles : 0;
      const avgMarginPerTon = s.tonnage > 0 ? s.margin / s.tonnage : 0;
      // Average of individual trip margin percentages
      let sumTripMarginPct = 0;
      let validTripCount = 0;
      for (const it of list) {
        if (it.revenue > 0) {
          sumTripMarginPct += ((it.revenue - it.cost) / it.revenue) * 100;
          validTripCount += 1;
        }
      }
      const avgTripMarginPct = validTripCount > 0 ? sumTripMarginPct / validTripCount : 0;
      return {
        ...s,
        avgMarginPerVehicle,
        avgMarginPerTon,
        avgTripMarginPct,
      };
    };

    const pjStats = buildModalityMetrics(pjItems);
    const pfStats = buildModalityMetrics(pfItems);
    const classifiedTotal = pjStats.vehicles + pfStats.vehicles;
    const pjSharePct = classifiedTotal > 0 ? (pjStats.vehicles / classifiedTotal) * 100 : 0;
    const pfSharePct = classifiedTotal > 0 ? (pfStats.vehicles / classifiedTotal) * 100 : 0;

    return {
      label,
      prevLabel,
      start,
      end,
      stats,
      prevStats,
      topClients,
      topShippers,
      modality: {
        pj: pjStats,
        pf: pfStats,
        pjSharePct,
        pfSharePct,
        classifiedTotal,
        unclassifiedCount: unknownModalityItems.length,
      },
    };
  }, [selection, todayKey, yesterdayKey, now, currentYear, currentMonth, selectedYear, effectiveEntries, cargoMap, clientMap, users]);

  // Chart calculations (12 months of selectedYear)
  const chartStats = useMemo(() => {
    const revValues = yearData.byMonth.map(m =>
      viewMode === 'projecao' && m.isCurrentActiveMonth ? m.projectedRevenue : m.stats.revenue
    );
    const vehValues = yearData.byMonth.map(m =>
      viewMode === 'projecao' && m.isCurrentActiveMonth ? m.projectedVehicles : m.stats.vehicles
    );
    const tmValues = yearData.byMonth.map(m => m.stats.ticketMedio);

    const maxRev = Math.max(...revValues, 1);
    const maxVeh = Math.max(...vehValues, 1);
    const maxTm = Math.max(...tmValues, 1);

    return { revValues, vehValues, tmValues, maxRev, maxVeh, maxTm };
  }, [yearData, viewMode]);

  const revDelta = calcDeltaPct(selectedPeriodInfo.stats.revenue, selectedPeriodInfo.prevStats.revenue);
  const vehDelta = calcDeltaPct(selectedPeriodInfo.stats.vehicles, selectedPeriodInfo.prevStats.vehicles);
  const tmDelta = calcDeltaPct(selectedPeriodInfo.stats.ticketMedio, selectedPeriodInfo.prevStats.ticketMedio);
  const tonDelta = calcDeltaPct(selectedPeriodInfo.stats.tonnage, selectedPeriodInfo.prevStats.tonnage);

  const renderDeltaBadge = (delta: number | null) => {
    if (delta === null) return <span className="text-[10px] text-slate-400">sem base anterior</span>;
    const positive = delta >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
          positive
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
        }`}
      >
        {positive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
        {positive ? `+${delta.toFixed(1)}%` : `${delta.toFixed(1)}%`}
      </span>
    );
  };

  const containerClass = isTvMode
    ? 'fixed inset-0 z-50 overflow-y-auto bg-slate-950 text-white p-6 space-y-5'
    : 'space-y-5';

  return (
    <div className={containerClass}>
      {/* Top Executive Status Strip — Subtle Corporate Command Bar */}
      <div className="rounded-2xl bg-white/95 dark:bg-slate-900/80 backdrop-blur-md border border-slate-200/80 dark:border-white/[0.08] p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">
            <span className="w-2 h-2 rounded-full bg-[#0284C7] animate-pulse" />
            <span className="text-slate-800 dark:text-slate-200 font-bold">
              Acumulado 01/01 até {yearMeta.isCurrentYear ? formatDateBr(todayKey).slice(0, 5) : '31/12'}
            </span>
            <span className="opacity-30">•</span>
            <span>
              {yearMeta.elapsedDays} de {yearMeta.totalDaysInYear} dias
            </span>
            <span className="opacity-30">•</span>
            <span>Base {formatDateBr(todayKey)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Year selector */}
            <select
              value={selectedYear}
              onChange={e => {
                setSelectedYear(Number(e.target.value));
                setSelection({ type: 'year' });
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-200/70 dark:hover:bg-white/[0.09] border border-slate-200/80 dark:border-white/[0.08] text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer outline-none transition-colors"
            >
              {availableYears.map(y => (
                <option key={y} value={y} className="text-slate-900">
                  Ano {y}
                </option>
              ))}
            </select>

            {/* Realizado vs Projeção */}
            <div className="flex items-center bg-slate-100/80 dark:bg-slate-950/70 p-0.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setViewMode('realizado')}
                className={`px-3 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider transition-all ${
                  viewMode === 'realizado'
                    ? 'bg-[#0F5132] text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Realizado
              </button>
              <button
                type="button"
                onClick={() => setViewMode('projecao')}
                className={`px-3 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider transition-all ${
                  viewMode === 'projecao'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Projeção
              </button>
            </div>

            {/* Modo TV */}
            <button
              type="button"
              onClick={() => setIsTvMode(prev => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-200/70 dark:hover:bg-white/[0.1] border border-slate-200/80 dark:border-white/[0.08] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-all"
              title="Alternar tela cheia para exibição em TV da sala de operações"
            >
              {isTvMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
              {isTvMode ? 'Sair Modo TV' : 'Modo TV'}
            </button>
          </div>
        </div>

        {/* Quick Period Selector Pills */}
        <div className="mt-3.5 pt-3.5 border-t border-slate-200/70 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'today', label: 'Hoje' },
                { id: 'yesterday', label: 'Ontem' },
                { id: 'this_week', label: 'Semana Atual' },
                { id: 'last_week', label: 'Semana Anterior' },
                { id: 'this_month', label: 'Mês Atual' },
                { id: 'last_month', label: 'Mês Anterior' },
                { id: 'year', label: `Ano ${selectedYear}` },
              ] as const
            ).map(item => {
              const active = selection.type === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelection({ type: item.id })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    active
                      ? 'bg-[#0F5132] text-white shadow-sm'
                      : 'bg-slate-100/70 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Understated Corporate Telemetry Badges */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07] text-slate-600 dark:text-slate-300">
              <Calendar className="w-3.5 h-3.5 text-[#0284C7]" />
              {yearMeta.isCurrentYear
                ? `Faltam ${yearMeta.remainingDays} dias`
                : `Ano fechado (${yearMeta.totalDaysInYear}d)`}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/80 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07] text-slate-600 dark:text-slate-300 tabular-nums">
              <Zap className="w-3.5 h-3.5 text-amber-500" />
              Ritmo: {formatCompactCurrency(yearData.dailyRevenuePace)}/dia • {yearData.dailyVehiclesPace.toFixed(1)} cam./dia
            </span>
            {yearData.bestMonth && yearData.bestMonth.stats.revenue > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 tabular-nums">
                <Award className="w-3.5 h-3.5 text-emerald-500" />
                Melhor mês: {yearData.bestMonth.shortLabel} ({formatCompactCurrency(yearData.bestMonth.stats.revenue)})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Signature Monthly Cards Strip — Refined Bento Layout (Pulso Rápido + Grade 6x2 de 12 Meses) */}
      <div className="rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200/80 dark:border-slate-700/70 p-4 sm:p-5 shadow-sm space-y-4">
        {/* Top Row: Title + Quick Pulse Cards (Ontem, Hoje) + Hero Annual Summary */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-[#0284C7] to-orange-600 text-white shadow-md shadow-orange-500/25">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Caminhões &amp; Faturamento — {selectedYear}
                </h2>
                {viewMode === 'projecao' && yearMeta.isCurrentYear && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                    <Sparkles className="w-3 h-3" />
                    Projeção
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Visão executiva mensal com margem, ticket médio e força relativa. Clique em qualquer card para filtrar.
              </p>
            </div>
          </div>

          {/* Compact Executive Pulse Strip: Ontem | Hoje | Ano Total */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 xl:w-auto">
            {/* ONTEM */}
            <button
              type="button"
              onClick={() => setSelection({ type: 'yesterday' })}
              title={`Ontem: ${formatDateBr(yesterdayKey)}`}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition-all ${
                selection.type === 'yesterday'
                  ? 'bg-[#0F5132]/10 dark:bg-[#0F5132]/35 border-[#0284C7] ring-1 ring-[#0284C7]/50 shadow-sm'
                  : 'bg-slate-50/90 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700/70 hover:border-blue-400/50'
              }`}
            >
              <div className="text-left">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">Ontem</div>
                <div className="text-xs font-extrabold text-slate-800 dark:text-white mt-0.5">
                  {formatCompactCurrency(yearData.yesterdayStats.revenue)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-lg font-black text-[#0284C7] tabular-nums leading-none">
                  {yearData.yesterdayStats.vehicles.toLocaleString('pt-BR')}
                </div>
                <div className="text-[9px] font-bold text-slate-400 uppercase mt-0.5">cam.</div>
              </div>
            </button>

            {/* HOJE */}
            <button
              type="button"
              onClick={() => setSelection({ type: 'today' })}
              title={`Hoje: ${formatDateBr(todayKey)}`}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition-all ${
                selection.type === 'today'
                  ? 'bg-emerald-500/10 dark:bg-emerald-500/20 border-emerald-400 ring-1 ring-emerald-400/50 shadow-sm'
                  : 'bg-slate-50/90 dark:bg-slate-800/70 border-slate-200/80 dark:border-slate-700/70 hover:border-emerald-400/50'
              }`}
            >
              <div className="text-left">
                <div className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Hoje
                </div>
                <div className="text-xs font-extrabold text-slate-800 dark:text-white mt-0.5">
                  {formatCompactCurrency(yearData.todayStats.revenue)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-lg font-black text-emerald-500 tabular-nums leading-none">
                  {yearData.todayStats.vehicles.toLocaleString('pt-BR')}
                </div>
                <div className="text-[9px] font-bold text-slate-400 uppercase mt-0.5">cam.</div>
              </div>
            </button>

            {/* ANO TOTAL HERO PILL */}
            <button
              type="button"
              onClick={() => setSelection({ type: 'year' })}
              title={`Acumulado ${selectedYear}: ${formatFullCurrency(
                viewMode === 'projecao' ? yearData.projectedYearRevenue : yearData.yearStats.revenue
              )}`}
              className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border transition-all ${
                selection.type === 'year'
                  ? 'bg-gradient-to-r from-[#0F5132] via-[#2246A6] to-[#162C6B] text-white border-[#0284C7] ring-2 ring-[#0284C7]/40 shadow-lg shadow-blue-900/30'
                  : 'bg-gradient-to-r from-[#0F5132]/90 to-[#142966]/90 text-white border-blue-500/40 hover:border-[#0284C7]'
              }`}
            >
              <div className="text-left">
                <div className="text-[10px] font-black uppercase tracking-wider text-blue-200">
                  {viewMode === 'projecao' && yearMeta.isCurrentYear ? `Proj. ${selectedYear}` : `Ano ${selectedYear}`}
                </div>
                <div className="text-sm font-black text-white mt-0.5 tabular-nums">
                  {formatCompactCurrency(
                    viewMode === 'projecao' ? yearData.projectedYearRevenue : yearData.yearStats.revenue
                  )}
                </div>
              </div>
              <div className="text-right pl-2 border-l border-white/15">
                <div className="text-lg font-black text-[#0284C7] tabular-nums leading-none">
                  {(viewMode === 'projecao' ? yearData.projectedYearVehicles : yearData.yearStats.vehicles).toLocaleString('pt-BR')}
                </div>
                <div className="text-[9px] font-bold text-blue-200/80 uppercase mt-0.5">
                  TM {formatCompactCurrency(yearData.yearStats.ticketMedio).replace('R$ ', '')}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Perfectly Balanced 12-Month Bento Matrix (6 cols x 2 rows on desktop, zero orphan slots) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {yearData.byMonth.map((m, idx) => {
            const isSelected =
              (selection.type === 'month' && selection.monthIndex === idx) ||
              (selection.type === 'this_month' && m.isCurrentActiveMonth);
            const prevMonth = idx > 0 ? yearData.byMonth[idx - 1] : null;
            const momDelta = prevMonth ? calcDeltaPct(m.stats.revenue, prevMonth.stats.revenue) : null;
            const isBest = yearData.bestMonth?.monthIndex === idx && m.stats.revenue > 0;
            const displayRev =
              viewMode === 'projecao' && m.isCurrentActiveMonth ? m.projectedRevenue : m.stats.revenue;
            const displayVeh =
              viewMode === 'projecao' && m.isCurrentActiveMonth ? m.projectedVehicles : m.stats.vehicles;
            const isInactive = displayVeh === 0 && displayRev === 0;
            const relStrength = chartStats.maxRev > 0 ? Math.round((displayRev / chartStats.maxRev) * 100) : 0;

            return (
              <button
                key={m.shortLabel}
                type="button"
                onClick={() => setSelection({ type: 'month', monthIndex: idx })}
                onMouseEnter={() => setHoveredMonthIdx(idx)}
                onMouseLeave={() => setHoveredMonthIdx(null)}
                title={`${m.rangeLabel} — ${formatFullCurrency(displayRev)} (${displayVeh} veículos)`}
                className={`group relative overflow-hidden text-left rounded-xl p-3 border transition-all duration-200 flex flex-col justify-between hover:-translate-y-0.5 ${
                  isSelected
                    ? 'bg-gradient-to-br from-[#0F5132]/15 via-blue-500/5 to-[#0284C7]/10 dark:from-[#0F5132]/45 dark:via-slate-800/90 dark:to-[#0284C7]/15 border-[#0284C7] ring-2 ring-[#0284C7]/35 shadow-lg shadow-orange-500/10 z-10'
                    : isBest
                    ? 'bg-gradient-to-br from-amber-50/70 to-white dark:from-amber-500/10 dark:to-slate-800/80 border-amber-400/60 dark:border-amber-500/40 hover:border-amber-400 shadow-sm'
                    : m.isCurrentActiveMonth
                    ? 'bg-gradient-to-br from-orange-50/60 to-white dark:from-[#0284C7]/10 dark:to-slate-800/80 border-[#0284C7]/50 hover:border-[#0284C7]'
                    : isInactive
                    ? 'bg-slate-50/50 dark:bg-slate-900/40 border-slate-200/50 dark:border-slate-800/80 opacity-55 hover:opacity-90'
                    : 'bg-slate-50/90 dark:bg-slate-800/75 border-slate-200/80 dark:border-slate-700/70 hover:border-blue-400/60 hover:bg-white dark:hover:bg-slate-800 hover:shadow-md'
                }`}
              >
                {/* Header: Month + Badge */}
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[11px] font-black uppercase tracking-wider ${
                        isSelected
                          ? 'text-[#0284C7]'
                          : m.isCurrentActiveMonth
                          ? 'text-[#0284C7]'
                          : 'text-slate-500 dark:text-slate-300'
                      }`}
                    >
                      {m.shortLabel}
                    </span>
                    {m.isCurrentActiveMonth && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0284C7] animate-pulse" title="Mês atual" />
                    )}
                  </div>

                  {isBest ? (
                    <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                      ★ TOP
                    </span>
                  ) : momDelta !== null && m.stats.vehicles > 0 ? (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[9px] font-extrabold tabular-nums ${
                        momDelta >= 0
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {momDelta >= 0 ? `+${momDelta.toFixed(0)}%` : `${momDelta.toFixed(0)}%`}
                    </span>
                  ) : null}
                </div>

                {/* Body: Vehicles + Revenue */}
                <div className="my-2.5 flex items-baseline justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <span
                      className={`text-xl font-black tabular-nums leading-none ${
                        isInactive ? 'text-slate-400 dark:text-slate-600' : 'text-[#0284C7]'
                      }`}
                    >
                      {displayVeh.toLocaleString('pt-BR')}
                    </span>
                    <Truck
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isInactive ? 'text-slate-300 dark:text-slate-600' : 'text-[#0F5132] dark:text-blue-400'
                      }`}
                    />
                  </div>
                  <div
                    className={`text-sm font-black tabular-nums leading-none ${
                      isInactive ? 'text-slate-400 dark:text-slate-600' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatCompactCurrency(displayRev)}
                  </div>
                </div>

                {/* Footer: Ticket Médio + Margin % */}
                <div className="flex items-center justify-between text-[10px] text-slate-400 pb-1.5">
                  <span className="truncate tabular-nums">TM {formatFullCurrency(m.stats.ticketMedio)}</span>
                  {m.stats.revenue > 0 && (
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0 ml-1">
                      {m.stats.marginPct.toFixed(0)}% mg
                    </span>
                  )}
                </div>

                {/* Bottom Relative Strength Progress Bar */}
                <div className="h-1 w-full rounded-full bg-slate-200/70 dark:bg-slate-700/60 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isBest
                        ? 'bg-gradient-to-r from-amber-400 to-[#0284C7]'
                        : isSelected || m.isCurrentActiveMonth
                        ? 'bg-gradient-to-r from-[#0284C7] to-amber-400'
                        : 'bg-gradient-to-r from-[#0F5132] to-blue-400'
                    }`}
                    style={{ width: `${Math.max(relStrength, displayRev > 0 ? 6 : 0)}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Period Detailed KPI Cards */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-2">
            <Target className="w-4 h-4 text-[#0284C7]" />
            Resultado Selecionado: <span className="text-[#0F5132] dark:text-blue-300">{selectedPeriodInfo.label}</span>
          </div>
          <span className="text-[11px] text-slate-400">Comparativo: {selectedPeriodInfo.prevLabel}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Faturamento</span>
              <div className="p-1.5 rounded-lg bg-[#0F5132]/15 text-[#0F5132] dark:text-blue-400">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 dark:text-white">
              {formatCompactCurrency(selectedPeriodInfo.stats.revenue)}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400 truncate">
                {formatFullCurrency(selectedPeriodInfo.stats.revenue)}
              </span>
              {renderDeltaBadge(revDelta)}
            </div>
          </div>

          <div
            className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-4 shadow-sm"
            title={`${selectedPeriodInfo.stats.ctes.toLocaleString('pt-BR')} CT-es ativos emitidos em ${selectedPeriodInfo.stats.vehicles.toLocaleString('pt-BR')} viagens`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                CT-es / Veículos
              </span>
              <div className="p-1.5 rounded-lg bg-[#0284C7]/15 text-[#0284C7]">
                <Truck className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-[#0284C7]">
              {selectedPeriodInfo.stats.ctes.toLocaleString('pt-BR')}
              <span className="text-xs font-bold text-slate-400 ml-1.5">CT-es</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400">
                {selectedPeriodInfo.stats.ctes !== selectedPeriodInfo.stats.vehicles
                  ? `${selectedPeriodInfo.stats.vehicles.toLocaleString('pt-BR')} viagens • `
                  : ''}
                {selectedPeriodInfo.stats.activeDays > 0
                  ? `${(selectedPeriodInfo.stats.vehicles / selectedPeriodInfo.stats.activeDays).toFixed(1)} / dia ativo`
                  : '0 / dia'}
              </span>
              {renderDeltaBadge(vehDelta)}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Ticket Médio</span>
              <div className="p-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <TrendingUp className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 dark:text-white">
              {formatFullCurrency(selectedPeriodInfo.stats.ticketMedio)}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400">por veículo</span>
              {renderDeltaBadge(tmDelta)}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Volume (Ton.)</span>
              <div className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                <Scale className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 dark:text-white">
              {selectedPeriodInfo.stats.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}
              <span className="text-xs font-bold text-slate-400 ml-1">t</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span className="text-[10px] text-slate-400">
                {selectedPeriodInfo.stats.vehicles > 0
                  ? `${(selectedPeriodInfo.stats.tonnage / selectedPeriodInfo.stats.vehicles).toFixed(1)} t/veíc.`
                  : '—'}
              </span>
              {renderDeltaBadge(tonDelta)}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Margem Bruta</span>
              <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <Percent className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
              {formatCompactCurrency(selectedPeriodInfo.stats.margin)}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1">
              <span
                className="text-[10px] text-slate-400 truncate"
                title={`ICMS: ${formatFullCurrency(selectedPeriodInfo.stats.icms)} • Lucro Líquido Real: ${formatFullCurrency(selectedPeriodInfo.stats.netProfit)} (${selectedPeriodInfo.stats.netProfitPct.toFixed(1)}%)`}
              >
                Líq. {formatCompactCurrency(selectedPeriodInfo.stats.netProfit)} ({selectedPeriodInfo.stats.netProfitPct.toFixed(1)}%)
              </span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                {selectedPeriodInfo.stats.marginPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Monthly Evolution Chart */}
      <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0284C7]" />
              Evolução Mensal — {selectedYear}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acompanhe o crescimento mês a mês. Passe o mouse ou clique em um mês para detalhar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
            {(
              [
                { id: 'combinado', label: 'Combinado' },
                { id: 'faturamento', label: 'Faturamento (R$)' },
                { id: 'veiculos', label: 'Veículos' },
                { id: 'ticket', label: 'Ticket Médio' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChartMode(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  chartMode === tab.id
                    ? 'bg-[#0F5132] text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Live hover telemetry strip for chart */}
        <div className="mb-4 min-h-[28px] flex flex-wrap items-center justify-between gap-2 text-xs">
          {hoveredMonthIdx !== null ? (
            <div className="inline-flex flex-wrap items-center gap-3 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold">
              <span className="font-black text-[#0F5132] dark:text-blue-400">
                {yearData.byMonth[hoveredMonthIdx].fullLabel}/{selectedYear}
              </span>
              <span>
                Faturamento:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {formatFullCurrency(chartStats.revValues[hoveredMonthIdx])}
                </strong>
              </span>
              <span>
                Veículos:{' '}
                <strong className="text-[#0284C7]">
                  {chartStats.vehValues[hoveredMonthIdx].toLocaleString('pt-BR')}
                </strong>
              </span>
              <span>
                TM:{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  {formatFullCurrency(chartStats.tmValues[hoveredMonthIdx])}
                </strong>
              </span>
            </div>
          ) : (
            <span className="text-slate-400">Passe o cursor sobre as barras para ver os valores exatos.</span>
          )}

          <div className="flex items-center gap-3 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            {(chartMode === 'combinado' || chartMode === 'faturamento') && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-gradient-to-t from-[#0F5132] to-blue-400" />
                Faturamento
              </span>
            )}
            {(chartMode === 'combinado' || chartMode === 'veiculos') && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-gradient-to-t from-[#0284C7] to-amber-400" />
                Veículos
              </span>
            )}
            {chartMode === 'ticket' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-gradient-to-t from-emerald-600 to-teal-400" />
                Ticket Médio
              </span>
            )}
          </div>
        </div>

        {/* Chart Area */}
        <div className="relative h-64 pt-6 pb-2 px-1">
          {/* Subtle horizontal grid lines */}
          <div className="absolute inset-x-0 top-6 bottom-8 flex flex-col justify-between pointer-events-none">
            {[0, 1, 2, 3].map(line => (
              <div key={line} className="w-full border-t border-dashed border-slate-200/80 dark:border-slate-700/60" />
            ))}
          </div>

          <div className="relative h-full grid grid-cols-12 gap-1.5 sm:gap-2.5 items-end">
            {yearData.byMonth.map((m, idx) => {
              const rev = chartStats.revValues[idx];
              const veh = chartStats.vehValues[idx];
              const tm = chartStats.tmValues[idx];
              const revPct = Math.round((rev / chartStats.maxRev) * 100);
              const vehPct = Math.round((veh / chartStats.maxVeh) * 100);
              const tmPct = Math.round((tm / chartStats.maxTm) * 100);
              const isSelected = selection.type === 'month' && selection.monthIndex === idx;
              const isHovered = hoveredMonthIdx === idx;

              return (
                <button
                  key={m.shortLabel}
                  type="button"
                  onClick={() => setSelection({ type: 'month', monthIndex: idx })}
                  onMouseEnter={() => setHoveredMonthIdx(idx)}
                  onMouseLeave={() => setHoveredMonthIdx(null)}
                  className="h-full flex flex-col items-center justify-end group focus:outline-none"
                >
                  <div className="w-full flex-1 flex items-end justify-center gap-1 px-0.5">
                    {chartMode === 'combinado' && (
                      <>
                        <div className="flex-1 h-full flex flex-col items-center justify-end">
                          <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 mb-1 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                            {rev > 0 ? formatCompactCurrency(rev).replace('R$ ', '') : ''}
                          </span>
                          <div
                            className={`w-full rounded-t-md bg-gradient-to-t from-[#0F5132] to-blue-400 transition-all duration-500 ${
                              isSelected || isHovered ? 'brightness-110 ring-1 ring-blue-300' : 'opacity-90'
                            } ${viewMode === 'projecao' && m.isCurrentActiveMonth ? 'border border-dashed border-white/70' : ''}`}
                            style={{ height: `${Math.max(revPct, rev > 0 ? 5 : 1)}%` }}
                          />
                        </div>
                        <div className="flex-1 h-full flex flex-col items-center justify-end">
                          <span className="text-[9px] font-bold text-[#0284C7] mb-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            {veh > 0 ? veh : ''}
                          </span>
                          <div
                            className={`w-full rounded-t-md bg-gradient-to-t from-[#0284C7] to-amber-400 transition-all duration-500 ${
                              isSelected || isHovered ? 'brightness-110 ring-1 ring-orange-300' : 'opacity-90'
                            }`}
                            style={{ height: `${Math.max(vehPct, veh > 0 ? 5 : 1)}%` }}
                          />
                        </div>
                      </>
                    )}

                    {chartMode === 'faturamento' && (
                      <div className="w-full max-w-[38px] h-full flex flex-col items-center justify-end">
                        <span className="text-[9px] font-extrabold text-slate-600 dark:text-slate-300 mb-1 whitespace-nowrap">
                          {rev > 0 ? formatCompactCurrency(rev).replace('R$ ', '') : ''}
                        </span>
                        <div
                          className={`w-full rounded-t-lg bg-gradient-to-t from-[#0F5132] via-blue-600 to-sky-400 transition-all duration-500 ${
                            isSelected || isHovered ? 'brightness-110 shadow-md shadow-blue-500/30' : ''
                          }`}
                          style={{ height: `${Math.max(revPct, rev > 0 ? 5 : 1)}%` }}
                        />
                      </div>
                    )}

                    {chartMode === 'veiculos' && (
                      <div className="w-full max-w-[38px] h-full flex flex-col items-center justify-end">
                        <span className="text-[10px] font-extrabold text-[#0284C7] mb-1">
                          {veh > 0 ? veh : ''}
                        </span>
                        <div
                          className={`w-full rounded-t-lg bg-gradient-to-t from-[#0284C7] via-orange-500 to-amber-400 transition-all duration-500 ${
                            isSelected || isHovered ? 'brightness-110 shadow-md shadow-orange-500/30' : ''
                          }`}
                          style={{ height: `${Math.max(vehPct, veh > 0 ? 5 : 1)}%` }}
                        />
                      </div>
                    )}

                    {chartMode === 'ticket' && (
                      <div className="w-full max-w-[38px] h-full flex flex-col items-center justify-end">
                        <span className="text-[9px] font-extrabold text-emerald-600 dark:text-emerald-400 mb-1 whitespace-nowrap">
                          {tm > 0 ? `${(tm / 1000).toFixed(1)}k` : ''}
                        </span>
                        <div
                          className={`w-full rounded-t-lg bg-gradient-to-t from-emerald-600 via-emerald-500 to-teal-300 transition-all duration-500 ${
                            isSelected || isHovered ? 'brightness-110 shadow-md shadow-emerald-500/30' : ''
                          }`}
                          style={{ height: `${Math.max(tmPct, tm > 0 ? 5 : 1)}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <span
                    className={`mt-2 text-[10px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded transition-colors ${
                      isSelected
                        ? 'bg-[#0284C7] text-white'
                        : isHovered
                        ? 'text-[#0F5132] dark:text-blue-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {m.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* PJ vs PF Indicator & Average Profit Margin per Category */}
      <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#0F5132] dark:text-blue-400" />
              Perfil da Frota: Caminhões PJ vs PF &amp; Margem de Lucro Média
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Participação de carregamentos por modalidade e margem média praticada em{' '}
              <strong className="text-slate-700 dark:text-slate-200">{selectedPeriodInfo.label}</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedPeriodInfo.modality.pj.vehicles > 0 && selectedPeriodInfo.modality.pf.vehicles > 0 && (() => {
              const diffPp = selectedPeriodInfo.modality.pj.marginPct - selectedPeriodInfo.modality.pf.marginPct;
              const winner = diffPp >= 0 ? 'PJ' : 'PF';
              return (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  <TrendingUp className="w-3.5 h-3.5" />
                  {winner} rende +{Math.abs(diffPp).toFixed(1)} p.p. de margem média
                </span>
              );
            })()}
            {selectedPeriodInfo.modality.unclassifiedCount > 0 && (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                {selectedPeriodInfo.modality.unclassifiedCount} sem modalidade PJ/PF informada
              </span>
            )}
          </div>
        </div>

        {/* Visual Split Bar PJ vs PF */}
        {selectedPeriodInfo.modality.classifiedTotal > 0 ? (
          <div className="mb-5">
            <div className="flex items-center justify-between text-xs font-extrabold mb-1.5">
              <span className="text-[#0F5132] dark:text-blue-400 flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0F5132] dark:bg-blue-500" />
                PJ (Pessoa Jurídica): {selectedPeriodInfo.modality.pjSharePct.toFixed(1)}% (
                {selectedPeriodInfo.modality.pj.vehicles.toLocaleString('pt-BR')} cam.)
              </span>
              <span className="text-[#0284C7] flex items-center gap-1.5">
                PF (Pessoa Física): {selectedPeriodInfo.modality.pfSharePct.toFixed(1)}% (
                {selectedPeriodInfo.modality.pf.vehicles.toLocaleString('pt-BR')} cam.)
                <span className="w-2.5 h-2.5 rounded-full bg-[#0284C7]" />
              </span>
            </div>
            <div className="h-4 w-full rounded-full bg-slate-100 dark:bg-slate-900 overflow-hidden flex shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-[#0F5132] to-blue-500 transition-all duration-500 flex items-center justify-center text-[10px] font-black text-white"
                style={{ width: `${selectedPeriodInfo.modality.pjSharePct}%` }}
              >
                {selectedPeriodInfo.modality.pjSharePct >= 14 ? `${selectedPeriodInfo.modality.pjSharePct.toFixed(0)}%` : ''}
              </div>
              <div
                className="h-full bg-gradient-to-r from-[#0284C7] to-amber-500 transition-all duration-500 flex items-center justify-center text-[10px] font-black text-white"
                style={{ width: `${selectedPeriodInfo.modality.pfSharePct}%` }}
              >
                {selectedPeriodInfo.modality.pfSharePct >= 14 ? `${selectedPeriodInfo.modality.pfSharePct.toFixed(0)}%` : ''}
              </div>
            </div>
          </div>
        ) : (
          <div className="mb-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-400">
            Nenhum embarque classificado como PJ ou PF no período selecionado.
          </div>
        )}

        {/* Two Detailed Category Cards: PJ vs PF */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card PJ */}
          <div className="rounded-2xl p-4 bg-gradient-to-br from-[#0F5132]/8 via-blue-500/5 to-transparent dark:from-[#0F5132]/25 dark:via-slate-900/60 dark:to-slate-900/40 border border-[#0F5132]/25 dark:border-blue-500/30">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#0F5132] text-white shadow-sm">
                  <Briefcase className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-[#0F5132] dark:text-blue-300">
                    Caminhões PJ
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pessoa Jurídica • {selectedPeriodInfo.modality.pj.vehicles.toLocaleString('pt-BR')} veículos
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-black text-[#0F5132] dark:text-blue-400">
                  {selectedPeriodInfo.modality.pjSharePct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">dos carregamentos</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-slate-200/70 dark:border-slate-700/60">
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Margem Média</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {selectedPeriodInfo.modality.pj.marginPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-400">
                  {formatFullCurrency(selectedPeriodInfo.modality.pj.avgMarginPerVehicle)}/viag.
                </div>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Lucro / Ton.</div>
                <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                  R$ {selectedPeriodInfo.modality.pj.avgMarginPerTon.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10px] text-slate-400">
                  {selectedPeriodInfo.modality.pj.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t
                </div>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Faturamento</div>
                <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                  {formatCompactCurrency(selectedPeriodInfo.modality.pj.revenue)}
                </div>
                <div className="text-[10px] text-slate-400">
                  TM {formatFullCurrency(selectedPeriodInfo.modality.pj.ticketMedio)}
                </div>
              </div>
            </div>
          </div>

          {/* Card PF */}
          <div className="rounded-2xl p-4 bg-gradient-to-br from-[#0284C7]/10 via-orange-500/5 to-transparent dark:from-[#0284C7]/20 dark:via-slate-900/60 dark:to-slate-900/40 border border-[#0284C7]/30">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#0284C7] text-white shadow-sm">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-[#0284C7]">
                    Caminhões PF
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pessoa Física • {selectedPeriodInfo.modality.pf.vehicles.toLocaleString('pt-BR')} veículos
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-black text-[#0284C7]">
                  {selectedPeriodInfo.modality.pfSharePct.toFixed(1)}%
                </div>
                <div className="text-[10px] font-bold text-slate-400 uppercase">dos carregamentos</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-slate-200/70 dark:border-slate-700/60">
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Margem Média</div>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {selectedPeriodInfo.modality.pf.marginPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-400">
                  {formatFullCurrency(selectedPeriodInfo.modality.pf.avgMarginPerVehicle)}/viag.
                </div>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Lucro / Ton.</div>
                <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                  R$ {selectedPeriodInfo.modality.pf.avgMarginPerTon.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10px] text-slate-400">
                  {selectedPeriodInfo.modality.pf.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t
                </div>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/60 dark:border-slate-700/60">
                <div className="text-[10px] font-bold uppercase text-slate-400">Faturamento</div>
                <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                  {formatCompactCurrency(selectedPeriodInfo.modality.pf.revenue)}
                </div>
                <div className="text-[10px] text-slate-400">
                  TM {formatFullCurrency(selectedPeriodInfo.modality.pf.ticketMedio)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Period Drivers: Top Clients & Top Shippers by Revenue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0F5132] dark:text-blue-400" />
              Top 5 Clientes por Faturamento ({selectedPeriodInfo.label})
            </h3>
          </div>
          <div className="space-y-3">
            {selectedPeriodInfo.topClients.map((c, idx) => {
              const share =
                selectedPeriodInfo.stats.revenue > 0
                  ? (c.revenue / selectedPeriodInfo.stats.revenue) * 100
                  : 0;
              return (
                <div key={`${c.name}-${idx}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-black text-slate-400 w-5">#{idx + 1}</span>
                      <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{c.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-slate-400">{c.vehicles} cam.</span>
                      <span className="font-black text-slate-900 dark:text-white">
                        {formatCompactCurrency(c.revenue)}
                      </span>
                      <span className="text-[10px] font-bold text-[#0F5132] dark:text-blue-400 w-10 text-right">
                        {share.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0F5132] to-blue-400"
                      style={{ width: `${Math.max(share, 3)}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {selectedPeriodInfo.topClients.length === 0 && (
              <div className="text-center py-6 text-xs text-slate-400">
                Nenhum faturamento registrado no período selecionado.
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0284C7]" />
              Top 5 Embarcadores por Faturamento ({selectedPeriodInfo.label})
            </h3>
          </div>
          <div className="space-y-3">
            {selectedPeriodInfo.topShippers.map((s, idx) => {
              const share =
                selectedPeriodInfo.stats.revenue > 0
                  ? (s.revenue / selectedPeriodInfo.stats.revenue) * 100
                  : 0;
              return (
                <div key={`${s.name}-${idx}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-black text-slate-400 w-5">#{idx + 1}</span>
                      <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{s.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-slate-400">{s.vehicles} cam.</span>
                      <span className="font-black text-[#0284C7]">{formatCompactCurrency(s.revenue)}</span>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 w-10 text-right">
                        {share.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-amber-400"
                      style={{ width: `${Math.max(share, 3)}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {selectedPeriodInfo.topShippers.length === 0 && (
              <div className="text-center py-6 text-xs text-slate-400">
                Nenhum embarcador com faturamento no período selecionado.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default OperationalResultsPanel;
