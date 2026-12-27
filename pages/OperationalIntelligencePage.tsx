import React, { useState, useMemo } from 'react';
import Header from '../components/Header';
import OperationalResultsPanel from '../components/OperationalResultsPanel';
import type { Shipment, User, Cargo, Client, Branch, Vehicle, Driver, Product } from '../types';
import { StayRecord } from '../utils/toolStorage';
import { ShipmentStatus, UserProfile, VehicleSetType, VehicleBodyType, FreightCalculationType } from '../types';
import { EFFECTIVE_SHIPMENT_STATUSES, isShipmentEffective } from '../utils/shipmentEffective';
import { resolveShipmentRequesterId, getShipmentRequesterUser } from '../utils/shipperUtils';
import {
  Flame,
  Truck,
  Users,
  Calendar,
  TrendingUp,
  Award,
  Filter,
  Search,
  CheckCircle2,
  PackagePlus,
  UserPlus,
  BarChart3,
  Layers,
  X,
  ChevronRight,
  Sparkles,
  Activity,
  Clock,
  Scale,
  Thermometer,
  Star,
  Eye,
} from 'lucide-react';

interface OperationalIntelligencePageProps {
  shipments: Shipment[];
  cargos: Cargo[];
  users: User[];
  currentUser: User | null;
  clients: Client[];
  branches: Branch[];
  vehicles: Vehicle[];
  drivers: Driver[];
  products?: Product[];
  stays?: StayRecord[];
  companyLogo?: string | null;
  onUpdatePrice?: (
    shipmentId: string,
    data: { newTotal: number; newRate?: number; newCompanyRate?: number; newCompanyTotal?: number; freightCalculationType?: FreightCalculationType; preserveTotal?: boolean }
  ) => Promise<void> | void;
}

type HeatmapMetric = 'carregamentos' | 'efetivacoes' | 'novos_embarques' | 'novos_cadastros';
type ActiveSection = 'resultados' | 'visao-geral' | 'veiculos' | 'embarcadores';
type ColorMode = 'thermal' | 'indicator';

const TEMP_LABELS = ['Sem mov.', 'Frio', 'Morno', 'Ativo', 'Quente', 'Extremo'] as const;

const TEMP_BADGE_CLASSES = [
  'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
  'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
  'bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40',
  'bg-orange-500/20 text-orange-700 dark:text-orange-300 border border-orange-500/40',
  'bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/40',
] as const;

const THERMAL_BAR_GRADIENTS = [
  'from-slate-300 to-slate-400 dark:from-slate-700 dark:to-slate-600',
  'from-sky-500 to-blue-500',
  'from-emerald-500 to-teal-500',
  'from-amber-400 to-yellow-500',
  'from-orange-500 to-amber-500',
  'from-rose-500 via-red-500 to-red-600',
] as const;

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAYS_FULL = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

const METRIC_META: Record<
  HeatmapMetric,
  {
    label: string;
    shortLabel: string;
    description: string;
    accentText: string;
    accentBg: string;
    accentBorder: string;
    thermalScale: string[]; // 0..5 thermal multi-color classes
    indicatorScale: string[]; // 0..5 single-hue indicator classes
    barColor: string;
    paletteHint: string;
  }
> = {
  carregamentos: {
    label: 'Carregamentos',
    shortLabel: 'Carregados',
    description: 'Dias com maior volume de veículos carregados (data de carregamento / passagem para Ag. Nota)',
    accentText: 'text-orange-600 dark:text-orange-400',
    accentBg: 'bg-orange-500/10',
    accentBorder: 'border-orange-500/40',
    paletteHint: 'Azul (frio) → Verde → Amarelo → Laranja → Vermelho (pico)',
    thermalScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-sky-500/20 dark:bg-sky-500/25 text-sky-800 dark:text-sky-200 border border-sky-400/40',
      'bg-emerald-500/25 dark:bg-emerald-500/35 text-emerald-900 dark:text-emerald-100 border border-emerald-400/50',
      'bg-amber-400/85 dark:bg-amber-500/80 text-amber-950 dark:text-slate-950 border border-amber-300/80',
      'bg-gradient-to-br from-orange-500 to-orange-600 text-white border border-orange-400/80 shadow-sm shadow-orange-500/30',
      'bg-gradient-to-br from-rose-500 to-red-600 text-white border border-red-300/80 shadow-md shadow-red-600/40 ring-1 ring-red-400/60',
    ],
    indicatorScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 border border-orange-300/40',
      'bg-orange-200 dark:bg-orange-900/70 text-orange-900 dark:text-orange-200 border border-orange-400/40',
      'bg-orange-400 dark:bg-orange-700/85 text-white border border-orange-400/60',
      'bg-orange-500 dark:bg-orange-600 text-white border border-orange-400/80 shadow-sm shadow-orange-500/25',
      'bg-gradient-to-br from-orange-600 to-red-600 text-white border border-orange-300/80 shadow-md shadow-orange-600/35',
    ],
    barColor: 'from-orange-500 to-red-500',
  },
  efetivacoes: {
    label: 'Efetivações',
    shortLabel: 'Efetivados',
    description: 'Dias em que mais veículos foram efetivados (status efetivo de Ag. Nota em diante)',
    accentText: 'text-emerald-600 dark:text-emerald-400',
    accentBg: 'bg-emerald-500/10',
    accentBorder: 'border-emerald-500/40',
    paletteHint: 'Azul (frio) → Ciano → Verde Esmeralda → Lima → Vermelho-Coral (pico)',
    thermalScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-blue-500/20 dark:bg-blue-500/25 text-blue-800 dark:text-blue-200 border border-blue-400/40',
      'bg-cyan-500/25 dark:bg-cyan-500/35 text-cyan-900 dark:text-cyan-100 border border-cyan-400/50',
      'bg-emerald-500/80 dark:bg-emerald-500/75 text-white border border-emerald-400/70',
      'bg-gradient-to-br from-lime-500 to-emerald-600 text-white border border-lime-300/70 shadow-sm shadow-emerald-500/30',
      'bg-gradient-to-br from-rose-500 to-red-600 text-white border border-rose-300/80 shadow-md shadow-rose-600/40 ring-1 ring-rose-400/60',
    ],
    indicatorScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-400/30',
      'bg-emerald-200 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200 border border-emerald-400/40',
      'bg-emerald-400 dark:bg-emerald-700/85 text-white border border-emerald-400/60',
      'bg-emerald-500 dark:bg-emerald-600 text-white border border-emerald-300/70 shadow-sm shadow-emerald-500/25',
      'bg-gradient-to-br from-emerald-500 to-teal-500 text-white border border-emerald-300/80 shadow-md shadow-emerald-500/35',
    ],
    barColor: 'from-emerald-500 to-teal-500',
  },
  novos_embarques: {
    label: 'Novos Embarques',
    shortLabel: 'Embarques',
    description: 'Dias com mais solicitações e criações de novos embarques no sistema',
    accentText: 'text-sky-600 dark:text-sky-400',
    accentBg: 'bg-sky-500/10',
    accentBorder: 'border-sky-500/40',
    paletteHint: 'Índigo (frio) → Azul Ciano → Verde-Água → Laranja → Vermelho (pico)',
    thermalScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-indigo-500/20 dark:bg-indigo-500/25 text-indigo-800 dark:text-indigo-200 border border-indigo-400/40',
      'bg-sky-500/30 dark:bg-sky-500/40 text-sky-900 dark:text-sky-100 border border-sky-400/50',
      'bg-teal-500/80 dark:bg-teal-500/75 text-white border border-teal-300/70',
      'bg-gradient-to-br from-amber-500 to-orange-600 text-white border border-amber-300/70 shadow-sm shadow-orange-500/30',
      'bg-gradient-to-br from-red-500 to-rose-600 text-white border border-red-300/80 shadow-md shadow-red-600/40 ring-1 ring-red-400/60',
    ],
    indicatorScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-400/30',
      'bg-blue-200 dark:bg-blue-900/70 text-blue-900 dark:text-blue-200 border border-blue-400/40',
      'bg-blue-400 dark:bg-blue-700/85 text-white border border-blue-400/60',
      'bg-blue-500 dark:bg-blue-600 text-white border border-blue-300/70 shadow-sm shadow-blue-500/25',
      'bg-gradient-to-br from-blue-600 to-indigo-600 text-white border border-blue-300/80 shadow-md shadow-blue-600/35',
    ],
    barColor: 'from-blue-600 to-sky-500',
  },
  novos_cadastros: {
    label: 'Novos Cadastros',
    shortLabel: 'Cadastros',
    description: 'Dias com mais pré-cadastros realizados e primeiras entradas de placas novas na operação',
    accentText: 'text-purple-600 dark:text-purple-400',
    accentBg: 'bg-purple-500/10',
    accentBorder: 'border-purple-500/40',
    paletteHint: 'Azul (frio) → Violeta → Magenta → Laranja → Vermelho Rubi (pico)',
    thermalScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-blue-500/20 dark:bg-blue-500/25 text-blue-800 dark:text-blue-200 border border-blue-400/40',
      'bg-violet-500/30 dark:bg-violet-500/40 text-violet-900 dark:text-violet-100 border border-violet-400/50',
      'bg-fuchsia-500/75 dark:bg-fuchsia-500/70 text-white border border-fuchsia-300/70',
      'bg-gradient-to-br from-orange-500 to-pink-600 text-white border border-orange-300/70 shadow-sm shadow-pink-500/30',
      'bg-gradient-to-br from-rose-600 to-red-600 text-white border border-rose-300/80 shadow-md shadow-rose-600/40 ring-1 ring-rose-400/60',
    ],
    indicatorScale: [
      'bg-slate-100/80 dark:bg-slate-800/50 text-slate-400 dark:text-slate-500 border border-transparent',
      'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 border border-purple-400/30',
      'bg-purple-200 dark:bg-purple-900/70 text-purple-900 dark:text-purple-200 border border-purple-400/40',
      'bg-purple-400 dark:bg-purple-700/85 text-white border border-purple-400/60',
      'bg-purple-500 dark:bg-purple-600 text-white border border-purple-300/70 shadow-sm shadow-purple-500/25',
      'bg-gradient-to-br from-purple-600 to-fuchsia-600 text-white border border-purple-300/80 shadow-md shadow-purple-600/35',
    ],
    barColor: 'from-purple-600 to-fuchsia-500',
  },
};

function toDateKey(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateKeyLocal(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatDateBr(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}/${m}/${y}`;
}

function normalizePlate(plate?: string | null): string {
  if (!plate) return '';
  return plate.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

function formatPlateDisplay(normalized: string): string {
  if (normalized.length === 7) {
    return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
  }
  return normalized || 'SEM PLACA';
}

function getEffectiveDateKey(s: Shipment): string | null {
  if (!isShipmentEffective(s)) return null;
  if (s.statusHistory && s.statusHistory.length > 0) {
    const firstEff = s.statusHistory.find(h => EFFECTIVE_SHIPMENT_STATUSES.includes(h.status));
    if (firstEff?.timestamp) {
      const k = toDateKey(firstEff.timestamp);
      if (k) return k;
    }
  }
  return toDateKey(s.scheduledDate) || toDateKey(s.createdAt);
}

function getLoadingDateKey(s: Shipment): string | null {
  if (!isShipmentEffective(s)) return null;
  // Prioritize scheduledDate (data de carregamento) or AguardandoNota transition
  const sched = toDateKey(s.scheduledDate);
  if (sched) return sched;
  if (s.statusHistory && s.statusHistory.length > 0) {
    const notaEntry = s.statusHistory.find(h => h.status === ShipmentStatus.AguardandoNota);
    if (notaEntry?.timestamp) {
      const k = toDateKey(notaEntry.timestamp);
      if (k) return k;
    }
  }
  return toDateKey(s.createdAt);
}

function getRegistrationDateKey(s: Shipment, firstSeenPlateMap: Map<string, string>): string | null {
  // Check if shipment passed through PreCadastro
  if (s.statusHistory && s.statusHistory.length > 0) {
    const preEntry = s.statusHistory.find(h => h.status === ShipmentStatus.PreCadastro);
    if (preEntry?.timestamp) {
      const k = toDateKey(preEntry.timestamp);
      if (k) return k;
    }
  }
  if (s.status === ShipmentStatus.PreCadastro) {
    return toDateKey(s.createdAt);
  }
  // Or if this shipment represents the first appearance of a new horsePlate in the system
  const plate = normalizePlate(s.horsePlate);
  if (plate && firstSeenPlateMap.get(plate) === s.id) {
    return toDateKey(s.createdAt);
  }
  return null;
}

function getIntensityLevel(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.2) return 1;
  if (ratio <= 0.4) return 2;
  if (ratio <= 0.6) return 3;
  if (ratio <= 0.8) return 4;
  return 5;
}

interface DayBucket {
  dateKey: string;
  count: number;
  tonnage: number;
  shipments: Shipment[];
}

interface HeatmapData {
  byDate: Map<string, DayBucket>;
  byWeekday: { dayIndex: number; label: string; fullLabel: string; count: number; tonnage: number }[];
  maxDaily: number;
  avgDailyActive: number;
  activeDaysCount: number;
  maxWeekday: number;
  totalCount: number;
  totalTonnage: number;
  peakDate: DayBucket | null;
  peakWeekday: { dayIndex: number; fullLabel: string; count: number } | null;
}

function buildHeatmapData(
  shipments: Shipment[],
  metric: HeatmapMetric,
  firstSeenPlateMap: Map<string, string>,
  startDate: string,
  endDate: string
): HeatmapData {
  const byDate = new Map<string, DayBucket>();
  const weekdayCounts = Array.from({ length: 7 }, (_, i) => ({
    dayIndex: i,
    label: WEEKDAYS_SHORT[i],
    fullLabel: WEEKDAYS_FULL[i],
    count: 0,
    tonnage: 0,
  }));

  let totalCount = 0;
  let totalTonnage = 0;

  for (const s of shipments) {
    let key: string | null = null;
    if (metric === 'carregamentos') {
      key = getLoadingDateKey(s);
    } else if (metric === 'efetivacoes') {
      key = getEffectiveDateKey(s);
    } else if (metric === 'novos_embarques') {
      key = toDateKey(s.createdAt);
    } else if (metric === 'novos_cadastros') {
      key = getRegistrationDateKey(s, firstSeenPlateMap);
    }

    if (!key) continue;
    if (startDate && key < startDate) continue;
    if (endDate && key > endDate) continue;

    const ton = Number(s.shipmentTonnage) || 0;
    const existing = byDate.get(key) || { dateKey: key, count: 0, tonnage: 0, shipments: [] };
    existing.count += 1;
    existing.tonnage += ton;
    existing.shipments.push(s);
    byDate.set(key, existing);

    const dow = parseDateKeyLocal(key).getDay();
    weekdayCounts[dow].count += 1;
    weekdayCounts[dow].tonnage += ton;

    totalCount += 1;
    totalTonnage += ton;
  }

  let maxDaily = 0;
  let peakDate: DayBucket | null = null;
  byDate.forEach(bucket => {
    if (bucket.count > maxDaily) {
      maxDaily = bucket.count;
      peakDate = bucket;
    }
  });

  let maxWeekday = 0;
  let peakWeekday: { dayIndex: number; fullLabel: string; count: number } | null = null;
  for (const w of weekdayCounts) {
    if (w.count > maxWeekday) {
      maxWeekday = w.count;
      peakWeekday = { dayIndex: w.dayIndex, fullLabel: w.fullLabel, count: w.count };
    }
  }

  const activeDaysCount = byDate.size;
  const avgDailyActive = activeDaysCount > 0 ? totalCount / activeDaysCount : 0;

  return {
    byDate,
    byWeekday: weekdayCounts,
    maxDaily,
    avgDailyActive,
    activeDaysCount,
    maxWeekday,
    totalCount,
    totalTonnage,
    peakDate,
    peakWeekday,
  };
}

/**
 * Generates an ordered list of months between startDate and endDate (capped to last 6 months if range is huge for readability).
 */
function buildCalendarMonths(startDate: string, endDate: string): { year: number; month: number; label: string; days: (string | null)[] }[] {
  const start = parseDateKeyLocal(startDate);
  const end = parseDateKeyLocal(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return [];

  const months: { year: number; month: number; label: string; days: (string | null)[] }[] = [];
  let curYear = start.getFullYear();
  let curMonth = start.getMonth();
  const endYear = end.getFullYear();
  const endMonth = end.getMonth();

  while (curYear < endYear || (curYear === endYear && curMonth <= endMonth)) {
    const firstDay = new Date(curYear, curMonth, 1);
    const daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();
    const startPad = firstDay.getDay();

    const days: (string | null)[] = [];
    for (let i = 0; i < startPad; i++) days.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${curYear}-${String(curMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push(key);
    }

    months.push({
      year: curYear,
      month: curMonth,
      label: `${MONTHS_SHORT[curMonth]} ${curYear}`,
      days,
    });

    curMonth += 1;
    if (curMonth > 11) {
      curMonth = 0;
      curYear += 1;
    }
    if (months.length >= 12) break;
  }

  // Show most recent 6 months if more than 6
  return months.length > 6 ? months.slice(months.length - 6) : months;
}

const CalendarHeatmapGrid: React.FC<{
  data: HeatmapData;
  metric: HeatmapMetric;
  startDate: string;
  endDate: string;
  users: User[];
  colorMode?: ColorMode;
  highlightedWeekday?: number | null;
  onHighlightWeekday?: (dayIndex: number | null) => void;
  compact?: boolean;
}> = ({
  data,
  metric,
  startDate,
  endDate,
  users,
  colorMode = 'thermal',
  highlightedWeekday = null,
  onHighlightWeekday,
  compact = false,
}) => {
  const meta = METRIC_META[metric];
  const scale = colorMode === 'thermal' ? meta.thermalScale : meta.indicatorScale;
  const months = useMemo(() => buildCalendarMonths(startDate, endDate), [startDate, endDate]);
  const [hoveredDay, setHoveredDay] = useState<DayBucket | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [filterLevel, setFilterLevel] = useState<number | null>(null);

  // Count how many days fall into each temperature band (1..5)
  const levelCounts = useMemo(() => {
    const counts = [0, 0, 0, 0, 0, 0];
    data.byDate.forEach(bucket => {
      const lvl = getIntensityLevel(bucket.count, data.maxDaily);
      counts[lvl] += 1;
    });
    return counts;
  }, [data]);

  const selectedBucket = useMemo(() => {
    if (!selectedDateKey) return null;
    return data.byDate.get(selectedDateKey) || { dateKey: selectedDateKey, count: 0, tonnage: 0, shipments: [] };
  }, [selectedDateKey, data]);

  // Top shippers inside selected day drill-down
  const selectedDayTopShippers = useMemo(() => {
    if (!selectedBucket || selectedBucket.shipments.length === 0) return [];
    const map = new Map<string, { name: string; count: number; tonnage: number }>();
    for (const s of selectedBucket.shipments) {
      const req = getShipmentRequesterUser(s, users);
      const item = map.get(req.id) || { name: req.name, count: 0, tonnage: 0 };
      item.count += 1;
      item.tonnage += Number(s.shipmentTonnage) || 0;
      map.set(req.id, item);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 5);
  }, [selectedBucket, users]);

  if (months.length === 0) {
    return (
      <div className="text-center py-8 text-sm text-slate-400">
        Selecione um período válido para exibir o mapa de calor.
      </div>
    );
  }

  const activePreview = hoveredDay || selectedBucket;
  const activePreviewLevel = activePreview ? getIntensityLevel(activePreview.count, data.maxDaily) : 0;
  const activePreviewDelta =
    activePreview && data.avgDailyActive > 0
      ? Math.round(((activePreview.count - data.avgDailyActive) / data.avgDailyActive) * 100)
      : 0;

  return (
    <div className="space-y-4">
      {/* Interactive Temperature Legend & Live Telemetry Bar */}
      <div className="flex flex-col gap-3 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-h-[24px]">
            {activePreview ? (
              <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold shadow-sm">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  {formatDateBr(activePreview.dateKey)} ({WEEKDAYS_SHORT[parseDateKeyLocal(activePreview.dateKey).getDay()]})
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${TEMP_BADGE_CLASSES[activePreviewLevel]}`}>
                  {TEMP_LABELS[activePreviewLevel]}
                </span>
                <span className="font-black text-slate-900 dark:text-white">
                  {activePreview.count} {meta.shortLabel.toLowerCase()}
                </span>
                {activePreview.tonnage > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">
                    • {activePreview.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </span>
                )}
                {activePreview.count > 0 && data.avgDailyActive > 0 && (
                  <span
                    className={`text-[11px] font-bold ${
                      activePreviewDelta >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-sky-600 dark:text-sky-400'
                    }`}
                  >
                    ({activePreviewDelta >= 0 ? `+${activePreviewDelta}%` : `${activePreviewDelta}%`} vs média)
                  </span>
                )}
              </div>
            ) : (
              <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                Passe o mouse ou <strong>clique em um dia</strong> para abrir o raio-x detalhado.
              </span>
            )}
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Média/dia ativo:{' '}
            <strong className="text-slate-800 dark:text-slate-200">{data.avgDailyActive.toFixed(1)}</strong>
          </div>
        </div>

        {/* Clickable Thermal Scale Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/50">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
            <Thermometer className="w-3.5 h-3.5 text-rose-500" />
            Filtrar temperatura:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {[1, 2, 3, 4, 5].map(lvl => {
              const isSelected = filterLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setFilterLevel(prev => (prev === lvl ? null : lvl))}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-bold transition-all border ${
                    isSelected
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white scale-105 shadow-sm'
                      : 'bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                  }`}
                  title={`Destacar apenas dias em temperatura "${TEMP_LABELS[lvl]}"`}
                >
                  <span className={`w-3 h-3 rounded-sm ${scale[lvl]} inline-block`} />
                  <span>{TEMP_LABELS[lvl]}</span>
                  <span className="opacity-65 text-[10px]">({levelCounts[lvl]})</span>
                </button>
              );
            })}
            {filterLevel !== null && (
              <button
                type="button"
                onClick={() => setFilterLevel(null)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
              >
                <X className="w-3 h-3" /> Limpar
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Monthly Calendar Grid */}
      <div
        className={`grid gap-4 ${
          months.length === 1
            ? 'grid-cols-1 max-w-md'
            : months.length === 2
            ? 'grid-cols-1 md:grid-cols-2'
            : compact
            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
            : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
        }`}
      >
        {months.map(m => {
          // Compute monthly totals
          let monthCount = 0;
          let monthTonnage = 0;
          for (const dk of m.days) {
            if (!dk || dk < startDate || dk > endDate) continue;
            const b = data.byDate.get(dk);
            if (b) {
              monthCount += b.count;
              monthTonnage += b.tonnage;
            }
          }

          return (
            <div
              key={`${m.year}-${m.month}`}
              className="rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-gradient-to-b from-slate-50/80 to-white dark:from-slate-900/70 dark:to-slate-900/40 p-3.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
                  {m.label}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {monthCount} {monthTonnage > 0 ? `• ${monthTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t` : ''}
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                {WEEKDAYS_SHORT.map((wd, wdIdx) => {
                  const isWdHighlighted = highlightedWeekday === wdIdx;
                  return (
                    <button
                      key={wd}
                      type="button"
                      onMouseEnter={() => onHighlightWeekday?.(wdIdx)}
                      onMouseLeave={() => onHighlightWeekday?.(null)}
                      className={`text-[10px] font-bold text-center uppercase py-0.5 rounded transition-colors ${
                        isWdHighlighted
                          ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                          : 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                      }`}
                    >
                      {wd[0]}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {m.days.map((dateKey, idx) => {
                  if (!dateKey) {
                    return <div key={`empty-${idx}`} className="aspect-square" />;
                  }
                  const inRange = dateKey >= startDate && dateKey <= endDate;
                  const bucket = data.byDate.get(dateKey);
                  const count = bucket?.count || 0;
                  const level = inRange ? getIntensityLevel(count, data.maxDaily) : 0;
                  const dayNum = Number(dateKey.split('-')[2]);
                  const dow = parseDateKeyLocal(dateKey).getDay();
                  const isRecord = inRange && data.peakDate?.dateKey === dateKey && count > 0;
                  const isSelected = selectedDateKey === dateKey;

                  const dimmedByLevel = filterLevel !== null && level !== filterLevel;
                  const dimmedByWeekday = highlightedWeekday !== null && dow !== highlightedWeekday;
                  const isDimmed = inRange && (dimmedByLevel || dimmedByWeekday);

                  return (
                    <button
                      key={dateKey}
                      type="button"
                      disabled={!inRange}
                      onClick={() => {
                        if (!inRange) return;
                        setSelectedDateKey(prev => (prev === dateKey ? null : dateKey));
                      }}
                      onMouseEnter={() =>
                        inRange && setHoveredDay(bucket || { dateKey, count: 0, tonnage: 0, shipments: [] })
                      }
                      onMouseLeave={() => setHoveredDay(null)}
                      className={`relative aspect-square rounded-lg flex flex-col items-center justify-center transition-all duration-150 ${
                        !inRange
                          ? 'opacity-20 bg-slate-100 dark:bg-slate-800/40 text-slate-400 cursor-default'
                          : `${scale[level]} cursor-pointer hover:scale-110 hover:z-20 hover:shadow-lg`
                      } ${isDimmed ? 'opacity-20 scale-95' : ''} ${
                        isSelected
                          ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-slate-900 ring-cyan-400 scale-110 z-20'
                          : ''
                      }`}
                      title={`${formatDateBr(dateKey)} (${WEEKDAYS_SHORT[dow]}): ${count} ${meta.shortLabel.toLowerCase()} — ${TEMP_LABELS[level]}`}
                    >
                      {isRecord && (
                        <Star className="w-2.5 h-2.5 fill-amber-200 text-amber-100 absolute top-0.5 right-0.5 drop-shadow" />
                      )}
                      <span className="text-[10px] font-bold leading-none opacity-85">{dayNum}</span>
                      {count > 0 && inRange && (
                        <span className="text-[10px] font-black leading-none mt-0.5">{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Day Drill-Down Drawer ("Raio-X do Dia") */}
      {selectedBucket && (
        <div className="rounded-2xl border border-cyan-500/40 bg-gradient-to-br from-slate-50 via-white to-cyan-50/30 dark:from-slate-900 dark:via-slate-900/95 dark:to-cyan-950/20 p-4 shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-700/70">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-black text-slate-900 dark:text-white">
                    Raio-X do Dia — {formatDateBr(selectedBucket.dateKey)} ({WEEKDAYS_FULL[parseDateKeyLocal(selectedBucket.dateKey).getDay()]})
                  </h4>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                      TEMP_BADGE_CLASSES[getIntensityLevel(selectedBucket.count, data.maxDaily)]
                    }`}
                  >
                    {TEMP_LABELS[getIntensityLevel(selectedBucket.count, data.maxDaily)]}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedBucket.count} {meta.shortLabel.toLowerCase()} •{' '}
                  {selectedBucket.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} toneladas
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDateKey(null)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
              title="Fechar raio-x"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {selectedBucket.shipments.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              Nenhum registro de {meta.label.toLowerCase()} neste dia.
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              {/* Top shippers on this day */}
              {selectedDayTopShippers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1">
                    Embarcadores do dia:
                  </span>
                  {selectedDayTopShippers.map(sh => (
                    <span
                      key={sh.name}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700"
                    >
                      {sh.name}: <strong className="text-cyan-600 dark:text-cyan-400">{sh.count}</strong>
                    </span>
                  ))}
                </div>
              )}

              {/* Compact shipment table */}
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/70 dark:border-slate-700/70">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-100/90 dark:bg-slate-800/90 sticky top-0">
                    <tr className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      <th className="py-2 px-3">Placa</th>
                      <th className="py-2 px-3">Motorista</th>
                      <th className="py-2 px-3">Embarcador</th>
                      <th className="py-2 px-3 text-right">Ton.</th>
                      <th className="py-2 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedBucket.shipments.slice(0, 30).map(s => {
                      const req = getShipmentRequesterUser(s, users);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="py-2 px-3 font-black text-slate-900 dark:text-white">
                            {formatPlateDisplay(normalizePlate(s.horsePlate))}
                          </td>
                          <td className="py-2 px-3 text-slate-700 dark:text-slate-300 truncate max-w-[160px]">
                            {s.driverName || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
                            {req.name}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-slate-800 dark:text-slate-100">
                            {(Number(s.shipmentTonnage) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                              {s.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {selectedBucket.shipments.length > 30 && (
                <div className="text-[11px] text-slate-400 text-right">
                  Mostrando 30 de {selectedBucket.shipments.length} registros.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const WeekdayDistributionBars: React.FC<{
  data: HeatmapData;
  metric: HeatmapMetric;
  colorMode?: ColorMode;
  highlightedWeekday?: number | null;
  onHighlightWeekday?: (dayIndex: number | null) => void;
}> = ({ data, metric, colorMode = 'thermal', highlightedWeekday = null, onHighlightWeekday }) => {
  const meta = METRIC_META[metric];

  return (
    <div className="space-y-2.5">
      {data.byWeekday.map(w => {
        const pct = data.maxWeekday > 0 ? Math.round((w.count / data.maxWeekday) * 100) : 0;
        const share = data.totalCount > 0 ? ((w.count / data.totalCount) * 100).toFixed(1) : '0.0';
        const isPeak = data.peakWeekday && data.peakWeekday.dayIndex === w.dayIndex && w.count > 0;
        const level = getIntensityLevel(w.count, data.maxWeekday);
        const barGradient = colorMode === 'thermal' ? THERMAL_BAR_GRADIENTS[level] : meta.barColor;
        const isHighlighted = highlightedWeekday === w.dayIndex;

        return (
          <div
            key={w.dayIndex}
            onMouseEnter={() => onHighlightWeekday?.(w.dayIndex)}
            onMouseLeave={() => onHighlightWeekday?.(null)}
            className={`space-y-1 p-1.5 -mx-1.5 rounded-xl transition-all cursor-pointer ${
              isHighlighted
                ? 'bg-slate-100 dark:bg-slate-700/60 ring-1 ring-amber-400/50'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-700 dark:text-slate-200 w-9">{w.label}</span>
                {isPeak ? (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30">
                    Pico
                  </span>
                ) : (
                  w.count > 0 && (
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${TEMP_BADGE_CLASSES[level]}`}>
                      {TEMP_LABELS[level]}
                    </span>
                  )
                )}
              </div>
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span className="font-black text-slate-900 dark:text-white">{w.count}</span>
                <span className="text-[11px] text-slate-400 w-11 text-right">({share}%)</span>
              </div>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full bg-gradient-to-r ${barGradient} transition-all duration-500`}
                style={{ width: `${Math.max(pct, w.count > 0 ? 4 : 0)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

const OperationalIntelligencePage: React.FC<OperationalIntelligencePageProps> = ({
  shipments,
  cargos,
  users,
  currentUser,
  clients,
  branches,
  vehicles,
  drivers,
  products = [],
  stays = [],
  companyLogo = null,
  onUpdatePrice,
}) => {
  const [activeSection, setActiveSection] = useState<ActiveSection>('resultados');
  const [activeMetric, setActiveMetric] = useState<HeatmapMetric>('carregamentos');
  const [shipperMetric, setShipperMetric] = useState<HeatmapMetric>('carregamentos');
  const [colorMode, setColorMode] = useState<ColorMode>('thermal');
  const [highlightedWeekday, setHighlightedWeekday] = useState<number | null>(null);
  const [shipperHighlightedWeekday, setShipperHighlightedWeekday] = useState<number | null>(null);
  const [selectedShipperId, setSelectedShipperId] = useState<string>('');
  const [selectedRegistrationUserId, setSelectedRegistrationUserId] = useState<string>('ALL');
  const [regHighlightedWeekday, setRegHighlightedWeekday] = useState<number | null>(null);
  const [plateSearch, setPlateSearch] = useState('');
  const [shipperSearch, setShipperSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  // Period defaults to last 90 days for a rich heatmap immediately
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 89);
    return toDateKey(d.toISOString()) || '';
  });
  const [endDate, setEndDate] = useState(() => toDateKey(new Date().toISOString()) || '');
  const [periodPreset, setPeriodPreset] = useState<'30d' | 'month' | '90d' | 'year' | 'all' | 'custom'>('90d');

  // Extra filters
  const [filterBranchId, setFilterBranchId] = useState<string>('');
  const [filterClientId, setFilterClientId] = useState<string>('');
  const [filterVehicleSetType, setFilterVehicleSetType] = useState<string>('');
  const [filterEmbarcadorId, setFilterEmbarcadorId] = useState<string>('');

  const applyPreset = (preset: '30d' | 'month' | '90d' | 'year' | 'all') => {
    setPeriodPreset(preset);
    const now = new Date();
    const todayKey = toDateKey(now.toISOString()) || '';
    if (preset === '30d') {
      const s = new Date(now);
      s.setDate(s.getDate() - 29);
      setStartDate(toDateKey(s.toISOString()) || todayKey);
      setEndDate(todayKey);
    } else if (preset === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      const e = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setStartDate(toDateKey(s.toISOString()) || todayKey);
      setEndDate(toDateKey(e.toISOString()) || todayKey);
    } else if (preset === '90d') {
      const s = new Date(now);
      s.setDate(s.getDate() - 89);
      setStartDate(toDateKey(s.toISOString()) || todayKey);
      setEndDate(todayKey);
    } else if (preset === 'year') {
      const s = new Date(now.getFullYear(), 0, 1);
      setStartDate(toDateKey(s.toISOString()) || todayKey);
      setEndDate(todayKey);
    } else if (preset === 'all') {
      let minKey = todayKey;
      for (const sh of shipments) {
        const k = toDateKey(sh.createdAt);
        if (k && k < minKey) minKey = k;
      }
      setStartDate(minKey);
      setEndDate(todayKey);
    }
  };

  // Visibility scope (adapted to Transcunha UserProfile)
  const isAdminOrDirector = useMemo(() => {
    if (!currentUser) return false;
    return [
      UserProfile.Desenvolvedor,
      UserProfile.Admin,
      UserProfile.Diretor,
      UserProfile.Supervisor,
      UserProfile.Financeiro,
      UserProfile.Comercial,
      UserProfile.GerenteComercial,
      UserProfile.Demonstracao,
    ].includes(currentUser.profile);
  }, [currentUser]);

  const allowedTeamIds = useMemo(() => {
    const set = new Set<string>();
    if (!currentUser) return set;
    set.add(currentUser.id);
    return set;
  }, [currentUser]);

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const vehicleByPlate = useMemo(() => {
    const map = new Map<string, Vehicle>();
    for (const v of vehicles) {
      const p = normalizePlate(v.plate);
      if (p) map.set(p, v);
    }
    return map;
  }, [vehicles]);

  // First-seen shipment per plate across all history (for "Novos Cadastros")
  const firstSeenPlateMap = useMemo(() => {
    const map = new Map<string, { id: string; createdAt: string }>();
    for (const s of shipments) {
      const plate = normalizePlate(s.horsePlate);
      if (!plate) continue;
      const prev = map.get(plate);
      if (!prev || (s.createdAt && s.createdAt < prev.createdAt)) {
        map.set(plate, { id: s.id, createdAt: s.createdAt || '' });
      }
    }
    const res = new Map<string, string>();
    map.forEach((val, key) => res.set(key, val.id));
    return res;
  }, [shipments]);

  // Scoped + attribute-filtered shipments (date filtering is handled per-metric for heatmaps and also for rankings)
  const attributeFilteredShipments = useMemo(() => {
    return shipments.filter(s => {
      if (!isAdminOrDirector && currentUser) {
        const reqId = resolveShipmentRequesterId(s, users);
        if (!allowedTeamIds.has(reqId)) return false;
      }
      if (filterBranchId) {
        const cargo = cargoMap.get(s.cargoId);
        const branchId = s.branchId || cargo?.branchId || '';
        if (branchId !== filterBranchId) return false;
      }
      if (filterClientId) {
        const cargo = cargoMap.get(s.cargoId);
        if (cargo?.clientId !== filterClientId) return false;
      }
      if (filterVehicleSetType) {
        const plate = normalizePlate(s.horsePlate);
        const setType = s.vehicleSetType || vehicleByPlate.get(plate)?.setType || 'Não informado';
        if (setType !== filterVehicleSetType) return false;
      }
      if (filterEmbarcadorId) {
        const reqId = resolveShipmentRequesterId(s, users);
        if (reqId !== filterEmbarcadorId) return false;
      }
      return true;
    });
  }, [
    shipments,
    isAdminOrDirector,
    currentUser,
    users,
    allowedTeamIds,
    filterBranchId,
    filterClientId,
    filterVehicleSetType,
    filterEmbarcadorId,
    cargoMap,
    vehicleByPlate,
  ]);

  // Period-filtered shipments (used for rankings and KPIs)
  const periodShipments = useMemo(() => {
    return attributeFilteredShipments.filter(s => {
      const k = toDateKey(s.scheduledDate) || toDateKey(s.createdAt);
      if (!k) return false;
      if (startDate && k < startDate) return false;
      if (endDate && k > endDate) return false;
      return true;
    });
  }, [attributeFilteredShipments, startDate, endDate]);

  // Heatmaps for all 4 metrics
  const heatmaps = useMemo(() => {
    return {
      carregamentos: buildHeatmapData(attributeFilteredShipments, 'carregamentos', firstSeenPlateMap, startDate, endDate),
      efetivacoes: buildHeatmapData(attributeFilteredShipments, 'efetivacoes', firstSeenPlateMap, startDate, endDate),
      novos_embarques: buildHeatmapData(attributeFilteredShipments, 'novos_embarques', firstSeenPlateMap, startDate, endDate),
      novos_cadastros: buildHeatmapData(attributeFilteredShipments, 'novos_cadastros', firstSeenPlateMap, startDate, endDate),
    };
  }, [attributeFilteredShipments, firstSeenPlateMap, startDate, endDate]);

  // Global KPIs
  const kpis = useMemo(() => {
    const totalEmbarques = heatmaps.novos_embarques.totalCount;
    const totalCarregados = heatmaps.carregamentos.totalCount;
    const totalEfetivados = heatmaps.efetivacoes.totalCount;
    const totalCadastros = heatmaps.novos_cadastros.totalCount;
    const volumeCarregado = heatmaps.carregamentos.totalTonnage;
    const taxaEfetivacao = totalEmbarques > 0 ? (totalEfetivados / totalEmbarques) * 100 : 0;

    const uniquePlates = new Set<string>();
    periodShipments.forEach(s => {
      const p = normalizePlate(s.horsePlate);
      if (p && isShipmentEffective(s)) uniquePlates.add(p);
    });

    return {
      totalEmbarques,
      totalCarregados,
      totalEfetivados,
      totalCadastros,
      volumeCarregado,
      taxaEfetivacao,
      uniquePlatesCount: uniquePlates.size,
    };
  }, [heatmaps, periodShipments]);

  // Ranking: Placas / Veículos que mais carregam
  const plateRanking = useMemo(() => {
    const map = new Map<
      string,
      {
        plate: string;
        displayPlate: string;
        setType: string;
        bodyType: string;
        driverCounts: Map<string, number>;
        totalShipments: number;
        loadedCount: number;
        cancelledCount: number;
        totalTonnage: number;
        lastDate: string;
        weekdayCounts: number[];
      }
    >();

    for (const s of periodShipments) {
      const plate = normalizePlate(s.horsePlate);
      if (!plate) continue;
      const veh = vehicleByPlate.get(plate);
      const setType = s.vehicleSetType || veh?.setType || 'Não informado';
      const bodyType = s.vehicleBodyType || veh?.bodyType || 'Não informado';

      let item = map.get(plate);
      if (!item) {
        item = {
          plate,
          displayPlate: formatPlateDisplay(plate),
          setType,
          bodyType,
          driverCounts: new Map(),
          totalShipments: 0,
          loadedCount: 0,
          cancelledCount: 0,
          totalTonnage: 0,
          lastDate: '',
          weekdayCounts: [0, 0, 0, 0, 0, 0, 0],
        };
        map.set(plate, item);
      }

      if (item.setType === 'Não informado' && setType !== 'Não informado') item.setType = setType;
      if (item.bodyType === 'Não informado' && bodyType !== 'Não informado') item.bodyType = bodyType;

      item.totalShipments += 1;
      if (s.driverName) {
        item.driverCounts.set(s.driverName, (item.driverCounts.get(s.driverName) || 0) + 1);
      }
      if (s.status === ShipmentStatus.Cancelado) {
        item.cancelledCount += 1;
      }
      if (isShipmentEffective(s)) {
        item.loadedCount += 1;
        item.totalTonnage += Number(s.shipmentTonnage) || 0;
        const dKey = getLoadingDateKey(s) || '';
        if (dKey > item.lastDate) item.lastDate = dKey;
        if (dKey) {
          const dow = parseDateKeyLocal(dKey).getDay();
          item.weekdayCounts[dow] += 1;
        }
      }
    }

    return Array.from(map.values())
      .map(item => {
        let topDriver = '—';
        let topDriverCount = 0;
        item.driverCounts.forEach((cnt, name) => {
          if (cnt > topDriverCount) {
            topDriverCount = cnt;
            topDriver = name;
          }
        });
        let peakDayIdx = -1;
        let peakDayCnt = 0;
        item.weekdayCounts.forEach((cnt, idx) => {
          if (cnt > peakDayCnt) {
            peakDayCnt = cnt;
            peakDayIdx = idx;
          }
        });
        return {
          ...item,
          topDriver,
          peakWeekday: peakDayIdx >= 0 ? WEEKDAYS_SHORT[peakDayIdx] : '—',
          conversionRate: item.totalShipments > 0 ? (item.loadedCount / item.totalShipments) * 100 : 0,
        };
      })
      .sort((a, b) => b.loadedCount - a.loadedCount || b.totalTonnage - a.totalTonnage);
  }, [periodShipments, vehicleByPlate]);

  const filteredPlateRanking = useMemo(() => {
    if (!plateSearch.trim()) return plateRanking;
    const q = plateSearch.trim().toLowerCase();
    return plateRanking.filter(
      p =>
        p.plate.toLowerCase().includes(q) ||
        p.displayPlate.toLowerCase().includes(q) ||
        p.topDriver.toLowerCase().includes(q) ||
        p.setType.toLowerCase().includes(q)
    );
  }, [plateRanking, plateSearch]);

  // Ranking: Tipo de Veículo (SetType e BodyType) que mais carrega
  const vehicleTypeStats = useMemo(() => {
    const setMap = new Map<string, { type: string; count: number; tonnage: number; uniquePlates: Set<string> }>();
    const bodyMap = new Map<string, { type: string; count: number; tonnage: number }>();

    let totalLoaded = 0;
    for (const s of periodShipments) {
      if (!isShipmentEffective(s)) continue;
      totalLoaded += 1;
      const plate = normalizePlate(s.horsePlate);
      const veh = vehicleByPlate.get(plate);
      const setType = s.vehicleSetType || veh?.setType || 'Não informado';
      const bodyType = s.vehicleBodyType || veh?.bodyType || 'Não informado';
      const ton = Number(s.shipmentTonnage) || 0;

      const sItem = setMap.get(setType) || { type: setType, count: 0, tonnage: 0, uniquePlates: new Set() };
      sItem.count += 1;
      sItem.tonnage += ton;
      if (plate) sItem.uniquePlates.add(plate);
      setMap.set(setType, sItem);

      const bItem = bodyMap.get(bodyType) || { type: bodyType, count: 0, tonnage: 0 };
      bItem.count += 1;
      bItem.tonnage += ton;
      bodyMap.set(bodyType, bItem);
    }

    const bySetType = Array.from(setMap.values())
      .map(i => ({
        type: i.type,
        count: i.count,
        tonnage: i.tonnage,
        uniquePlates: i.uniquePlates.size,
        share: totalLoaded > 0 ? (i.count / totalLoaded) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const byBodyType = Array.from(bodyMap.values())
      .map(i => ({
        type: i.type,
        count: i.count,
        tonnage: i.tonnage,
        share: totalLoaded > 0 ? (i.count / totalLoaded) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return { bySetType, byBodyType, totalLoaded };
  }, [periodShipments, vehicleByPlate]);

  // Ranking: Embarcadores que mais carregam + Performance Individual
  const shipperRanking = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        profile: string;
        totalShipments: number;
        loadedCount: number;
        finalizedCount: number;
        cancelledCount: number;
        newRegistrations: number;
        totalTonnage: number;
        activeDays: Set<string>;
        weekdayCounts: number[];
        shipmentsList: Shipment[];
      }
    >();

    for (const s of attributeFilteredShipments) {
      const req = getShipmentRequesterUser(s, users);
      const createdKey = toDateKey(s.createdAt);
      const loadKey = getLoadingDateKey(s);
      const regKey = getRegistrationDateKey(s, firstSeenPlateMap);

      const inCreatedRange = !!createdKey && (!startDate || createdKey >= startDate) && (!endDate || createdKey <= endDate);
      const inLoadRange = !!loadKey && (!startDate || loadKey >= startDate) && (!endDate || loadKey <= endDate);
      const inRegRange = !!regKey && (!startDate || regKey >= startDate) && (!endDate || regKey <= endDate);

      if (!inCreatedRange && !inLoadRange && !inRegRange) continue;

      let item = map.get(req.id);
      if (!item) {
        item = {
          id: req.id,
          name: req.name,
          profile: req.profile || 'Embarcador',
          totalShipments: 0,
          loadedCount: 0,
          finalizedCount: 0,
          cancelledCount: 0,
          newRegistrations: 0,
          totalTonnage: 0,
          activeDays: new Set(),
          weekdayCounts: [0, 0, 0, 0, 0, 0, 0],
          shipmentsList: [],
        };
        map.set(req.id, item);
      }

      item.shipmentsList.push(s);

      if (inCreatedRange) {
        item.totalShipments += 1;
        if (s.status === ShipmentStatus.Cancelado) item.cancelledCount += 1;
      }
      if (inLoadRange && isShipmentEffective(s)) {
        item.loadedCount += 1;
        item.totalTonnage += Number(s.shipmentTonnage) || 0;
        if (s.status === ShipmentStatus.Finalizado) item.finalizedCount += 1;
        if (loadKey) {
          item.activeDays.add(loadKey);
          const dow = parseDateKeyLocal(loadKey).getDay();
          item.weekdayCounts[dow] += 1;
        }
      }
      if (inRegRange) {
        item.newRegistrations += 1;
      }
    }

    return Array.from(map.values())
      .map(item => {
        let peakIdx = -1;
        let peakCnt = 0;
        item.weekdayCounts.forEach((cnt, idx) => {
          if (cnt > peakCnt) {
            peakCnt = cnt;
            peakIdx = idx;
          }
        });
        const conversionRate = item.totalShipments > 0 ? (item.loadedCount / item.totalShipments) * 100 : 0;
        const avgPerActiveDay = item.activeDays.size > 0 ? item.loadedCount / item.activeDays.size : 0;

        return {
          ...item,
          activeDaysCount: item.activeDays.size,
          peakWeekday: peakIdx >= 0 ? WEEKDAYS_FULL[peakIdx] : '—',
          peakWeekdayShort: peakIdx >= 0 ? WEEKDAYS_SHORT[peakIdx] : '—',
          conversionRate,
          avgPerActiveDay,
        };
      })
      .sort((a, b) => b.loadedCount - a.loadedCount || b.totalTonnage - a.totalTonnage);
  }, [attributeFilteredShipments, users, firstSeenPlateMap, startDate, endDate]);

  const registrationUserStats = useMemo(() => {
    const uMap = new Map(users.map(u => [u.id, u]));
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        profile: string;
        count: number;
        activeDays: Set<string>;
        weekdayCounts: number[];
        shipments: Shipment[];
      }
    >();

    for (const s of attributeFilteredShipments) {
      const regKey = getRegistrationDateKey(s, firstSeenPlateMap);
      if (!regKey) continue;

      // Usuário responsável pelo cadastro: quem fez a transição Ag. Seguradora -> Pré-cadastro ou Pré-cadastro -> Ag. Carregamento
      const regTransition =
        s.statusHistory?.find(h => h.status === ShipmentStatus.PreCadastro && h.userId) ||
        s.statusHistory?.find(h => h.status === ShipmentStatus.AguardandoCarregamento && h.userId);
      const effectiveRegDateKey = (regTransition?.timestamp ? toDateKey(regTransition.timestamp) : null) || regKey;

      if (startDate && effectiveRegDateKey < startDate) continue;
      if (endDate && effectiveRegDateKey > endDate) continue;

      const regUser =
        (regTransition?.userId ? uMap.get(regTransition.userId) : undefined) ||
        (s.createdById ? uMap.get(s.createdById) : undefined);
      if (!regUser) continue;

      let entry = map.get(regUser.id);
      if (!entry) {
        entry = {
          id: regUser.id,
          name: regUser.name || 'Usuário',
          profile: regUser.profile || 'Operador',
          count: 0,
          activeDays: new Set(),
          weekdayCounts: [0, 0, 0, 0, 0, 0, 0],
          shipments: [],
        };
        map.set(regUser.id, entry);
      }

      entry.count += 1;
      entry.activeDays.add(effectiveRegDateKey);
      entry.shipments.push(s);
      const dow = parseDateKeyLocal(effectiveRegDateKey).getDay();
      entry.weekdayCounts[dow] += 1;
    }

    return Array.from(map.values())
      .map(item => {
        let peakIdx = -1;
        let peakCnt = 0;
        item.weekdayCounts.forEach((cnt, idx) => {
          if (cnt > peakCnt) {
            peakCnt = cnt;
            peakIdx = idx;
          }
        });
        return {
          ...item,
          activeDaysCount: item.activeDays.size,
          peakWeekday: peakIdx >= 0 ? WEEKDAYS_FULL[peakIdx] : '—',
          peakWeekdayShort: peakIdx >= 0 ? WEEKDAYS_SHORT[peakIdx] : '—',
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [attributeFilteredShipments, users, firstSeenPlateMap, startDate, endDate]);

  const registrationUserHeatmap = useMemo(() => {
    const sourceShipments =
      selectedRegistrationUserId === 'ALL'
        ? attributeFilteredShipments
        : registrationUserStats.find(u => u.id === selectedRegistrationUserId)?.shipments || [];
    return buildHeatmapData(sourceShipments, 'novos_cadastros', firstSeenPlateMap, startDate, endDate);
  }, [selectedRegistrationUserId, attributeFilteredShipments, registrationUserStats, firstSeenPlateMap, startDate, endDate]);

  const filteredShipperRanking = useMemo(() => {
    if (!shipperSearch.trim()) return shipperRanking;
    const q = shipperSearch.trim().toLowerCase();
    return shipperRanking.filter(s => s.name.toLowerCase().includes(q) || s.profile.toLowerCase().includes(q));
  }, [shipperRanking, shipperSearch]);

  // Active individual shipper (auto-select top shipper if none chosen)
  const effectiveSelectedShipper = useMemo(() => {
    if (selectedShipperId) {
      const found = shipperRanking.find(s => s.id === selectedShipperId);
      if (found) return found;
    }
    return shipperRanking[0] || null;
  }, [selectedShipperId, shipperRanking]);

  const selectedShipperHeatmap = useMemo(() => {
    if (!effectiveSelectedShipper) return null;
    return buildHeatmapData(
      effectiveSelectedShipper.shipmentsList,
      shipperMetric,
      firstSeenPlateMap,
      startDate,
      endDate
    );
  }, [effectiveSelectedShipper, shipperMetric, firstSeenPlateMap, startDate, endDate]);

  const selectedShipperTopVehicles = useMemo(() => {
    if (!effectiveSelectedShipper) return { plates: [], types: [] };
    const plateMap = new Map<string, { displayPlate: string; setType: string; count: number; tonnage: number }>();
    const typeMap = new Map<string, { type: string; count: number; tonnage: number }>();

    for (const s of effectiveSelectedShipper.shipmentsList) {
      if (!isShipmentEffective(s)) continue;
      const loadKey = getLoadingDateKey(s);
      if (!loadKey || (startDate && loadKey < startDate) || (endDate && loadKey > endDate)) continue;
      const plate = normalizePlate(s.horsePlate);
      const veh = vehicleByPlate.get(plate);
      const setType = s.vehicleSetType || veh?.setType || 'Não informado';
      const ton = Number(s.shipmentTonnage) || 0;

      if (plate) {
        const p = plateMap.get(plate) || { displayPlate: formatPlateDisplay(plate), setType, count: 0, tonnage: 0 };
        p.count += 1;
        p.tonnage += ton;
        plateMap.set(plate, p);
      }
      const t = typeMap.get(setType) || { type: setType, count: 0, tonnage: 0 };
      t.count += 1;
      t.tonnage += ton;
      typeMap.set(setType, t);
    }

    return {
      plates: Array.from(plateMap.values()).sort((a, b) => b.count - a.count).slice(0, 6),
      types: Array.from(typeMap.values()).sort((a, b) => b.count - a.count).slice(0, 6),
    };
  }, [effectiveSelectedShipper, startDate, endDate, vehicleByPlate]);

  const activeFilterCount = [filterBranchId, filterClientId, filterVehicleSetType, filterEmbarcadorId].filter(Boolean).length;

  const clearFilters = () => {
    setFilterBranchId('');
    setFilterClientId('');
    setFilterVehicleSetType('');
    setFilterEmbarcadorId('');
  };

  return (
    <div className="space-y-6 pb-10">
      <Header title="Inteligência Operacional">
        {/* Refined Corporate Period Segmented Control */}
        <div className="flex items-center gap-0.5 bg-white/90 dark:bg-slate-900/75 backdrop-blur-md p-1 rounded-xl border border-slate-200/80 dark:border-white/[0.08] shadow-sm">
          {(
            [
              { id: '30d', label: '30 dias' },
              { id: 'month', label: 'Mês atual' },
              { id: '90d', label: '90 dias' },
              { id: 'year', label: 'Ano' },
              { id: 'all', label: 'Tudo' },
            ] as const
          ).map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold tracking-tight transition-all ${
                periodPreset === p.id
                  ? 'bg-[#0F5132] text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-white/[0.05]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowFilters(prev => !prev)}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all backdrop-blur-md ${
            showFilters || activeFilterCount > 0
              ? 'bg-[#0284C7]/15 text-[#0284C7] border-[#0284C7]/50 shadow-sm'
              : 'bg-white/90 dark:bg-slate-900/75 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Filter className="w-3.5 h-3.5" />
          Filtros
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[#0284C7] text-white">
              {activeFilterCount}
            </span>
          )}
        </button>
      </Header>

      {/* Expandable Corporate Filter Panel */}
      {showFilters && (
        <div className="rounded-2xl bg-white/95 dark:bg-slate-900/80 backdrop-blur-md border border-slate-200/80 dark:border-white/[0.08] p-4 shadow-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Data Início
              </label>
              <input
                type="date"
                value={startDate}
                onChange={e => {
                  setStartDate(e.target.value);
                  setPeriodPreset('custom');
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Data Fim
              </label>
              <input
                type="date"
                value={endDate}
                onChange={e => {
                  setEndDate(e.target.value);
                  setPeriodPreset('custom');
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Filial
              </label>
              <select
                value={filterBranchId}
                onChange={e => setFilterBranchId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              >
                <option value="">Todas as filiais</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Cliente
              </label>
              <select
                value={filterClientId}
                onChange={e => setFilterClientId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              >
                <option value="">Todos os clientes</option>
                {clients.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.nomeFantasia || c.razaoSocial}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Tipo de Veículo
              </label>
              <select
                value={filterVehicleSetType}
                onChange={e => setFilterVehicleSetType(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              >
                <option value="">Todos os tipos</option>
                {Object.values(VehicleSetType).map(v => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
                Embarcador
              </label>
              <select
                value={filterEmbarcadorId}
                onChange={e => setFilterEmbarcadorId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0F5132] dark:focus:border-blue-500 transition-colors"
              >
                <option value="">Todos os embarcadores</option>
                {shipperRanking.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {activeFilterCount > 0 && (
            <div className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.06] flex justify-end">
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 text-xs font-semibold text-rose-500 hover:text-rose-400 transition-colors"
              >
                <X className="w-3.5 h-3.5" /> Limpar filtros
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Corporate KPI Ribbon */}
      <div className="rounded-2xl bg-white/95 dark:bg-slate-900/75 backdrop-blur-md border border-slate-200/80 dark:border-white/[0.08] shadow-sm overflow-hidden">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 divide-x divide-slate-200/70 dark:divide-white/[0.06]">
          {[
            {
              label: 'Carregamentos',
              value: kpis.totalCarregados.toLocaleString('pt-BR'),
              subLabel: 'Pico',
              subValue: heatmaps.carregamentos.peakWeekday?.fullLabel || '—',
              icon: Truck,
              accentBar: 'bg-[#0284C7]',
              valueClass: 'text-slate-900 dark:text-white',
            },
            {
              label: 'Efetivações',
              value: kpis.totalEfetivados.toLocaleString('pt-BR'),
              subLabel: 'Conversão',
              subValue: `${kpis.taxaEfetivacao.toFixed(1).replace('.', ',')}%`,
              icon: CheckCircle2,
              accentBar: 'bg-emerald-500',
              valueClass: 'text-emerald-600 dark:text-emerald-400',
            },
            {
              label: 'Novos Embarques',
              value: kpis.totalEmbarques.toLocaleString('pt-BR'),
              subLabel: 'Pico',
              subValue: heatmaps.novos_embarques.peakWeekday?.fullLabel || '—',
              icon: PackagePlus,
              accentBar: 'bg-[#0F5132] dark:bg-blue-500',
              valueClass: 'text-slate-900 dark:text-white',
            },
            {
              label: 'Novos Cadastros',
              value: kpis.totalCadastros.toLocaleString('pt-BR'),
              subLabel: 'Pico',
              subValue: heatmaps.novos_cadastros.peakWeekday?.fullLabel || '—',
              icon: UserPlus,
              accentBar: 'bg-indigo-500',
              valueClass: 'text-slate-900 dark:text-white',
            },
            {
              label: 'Volume Carregado',
              value: `${kpis.volumeCarregado.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`,
              unit: 't',
              subLabel: 'Base',
              subValue: 'Toneladas efetivas',
              icon: Scale,
              accentBar: 'bg-cyan-500',
              valueClass: 'text-slate-900 dark:text-white',
            },
            {
              label: 'Placas Ativas',
              value: kpis.uniquePlatesCount.toLocaleString('pt-BR'),
              subLabel: 'Frota',
              subValue: 'Veículos distintos',
              icon: Award,
              accentBar: 'bg-amber-500',
              valueClass: 'text-slate-900 dark:text-white',
            },
          ].map(item => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="group relative px-4 py-4 hover:bg-slate-50/70 dark:hover:bg-white/[0.025] transition-colors"
              >
                <div
                  className={`absolute inset-x-4 top-0 h-[2px] rounded-full opacity-0 group-hover:opacity-100 transition-opacity ${item.accentBar}`}
                />
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                    {item.label}
                  </span>
                  <Icon className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors shrink-0" />
                </div>
                <div className={`text-2xl font-bold tracking-tight tabular-nums leading-none ${item.valueClass}`}>
                  {item.value}
                  {item.unit && (
                    <span className="text-xs font-semibold text-slate-400 ml-1">{item.unit}</span>
                  )}
                </div>
                <div className="mt-2 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {item.subLabel}:{' '}
                  <span className="font-medium text-slate-600 dark:text-slate-300">{item.subValue}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Architectural Corporate Underline Navigation Tabs */}
      <div className="border-b border-slate-200/80 dark:border-white/[0.08]">
        <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto -mb-px" aria-label="Seções de Inteligência Operacional">
          {(
            [
              { id: 'resultados', label: 'Resultados & Faturamento', icon: TrendingUp },
              { id: 'visao-geral', label: 'Mapas de Calor Gerais', icon: Flame },
              { id: 'veiculos', label: 'Placas & Tipos de Veículos', icon: Truck },
              { id: 'embarcadores', label: 'Performance & Calor por Embarcador', icon: Users },
            ] as readonly { id: ActiveSection; label: string; icon: React.ElementType }[]
          ).map(tab => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={`relative inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                  isActive
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`w-4 h-4 transition-colors ${
                    isActive ? 'text-[#0284C7]' : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>{tab.label}</span>
                {isActive && (
                  <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-gradient-to-r from-[#0F5132] via-blue-500 to-[#0284C7]" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* SECTION 0: RESULTADOS & FATURAMENTO */}
      {activeSection === 'resultados' && (
        <OperationalResultsPanel
          shipments={attributeFilteredShipments}
          cargos={cargos}
          clients={clients}
          users={users}
          stays={stays}
        />
      )}

      {/* SECTION 1: MAPAS DE CALOR GERAIS */}
      {activeSection === 'visao-geral' && (
        <div className="space-y-6">
          {/* Metric Selector Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(['carregamentos', 'efetivacoes', 'novos_embarques', 'novos_cadastros'] as HeatmapMetric[]).map(m => {
              const meta = METRIC_META[m];
              const h = heatmaps[m];
              const selected = activeMetric === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setActiveMetric(m)}
                  className={`text-left rounded-2xl p-4 border transition-all ${
                    selected
                      ? `bg-white dark:bg-slate-800 ${meta.accentBorder} ring-2 ring-offset-1 ring-offset-slate-50 dark:ring-offset-slate-900 shadow-md`
                      : 'bg-white/70 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-700/60 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-extrabold uppercase tracking-wider ${meta.accentText}`}>
                      {meta.label}
                    </span>
                    <Flame className={`w-4 h-4 ${meta.accentText}`} />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl font-black text-slate-900 dark:text-white">{h.totalCount}</span>
                      <span className="text-xs text-slate-400">no período</span>
                    </div>
                    <div className="flex items-center gap-0.5" title={meta.paletteHint}>
                      {[1, 2, 3, 4, 5].map(lvl => (
                        <span
                          key={lvl}
                          className={`w-2.5 h-2.5 rounded-sm ${
                            (colorMode === 'thermal' ? meta.thermalScale : meta.indicatorScale)[lvl]
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-700/60 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>Melhor dia:</span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {h.peakDate ? `${formatDateBr(h.peakDate.dateKey)} (${h.peakDate.count})` : '—'}
                    </strong>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Main Interactive Heatmap + Weekday Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <Flame className={`w-5 h-5 ${METRIC_META[activeMetric].accentText}`} />
                    Mapa de Calor — {METRIC_META[activeMetric].label}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {METRIC_META[activeMetric].description}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Thermal vs Indicator Color Mode Switch */}
                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
                    <button
                      type="button"
                      onClick={() => setColorMode('thermal')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all ${
                        colorMode === 'thermal'
                          ? 'bg-gradient-to-r from-sky-500 via-emerald-500 to-rose-500 text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                      title="Paleta térmica multi-cor: Azul (frio) → Verde → Amarelo → Vermelho (pico)"
                    >
                      <Thermometer className="w-3 h-3" />
                      Térmico
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorMode('indicator')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        colorMode === 'indicator'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                      title="Paleta na cor exclusiva do indicador"
                    >
                      Cor do Indicador
                    </button>
                  </div>
                  {heatmaps[activeMetric].peakDate && (
                    <div className="px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-rose-500/15 to-amber-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30 inline-flex items-center gap-1.5">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      Recorde: {formatDateBr(heatmaps[activeMetric].peakDate!.dateKey)} ({heatmaps[activeMetric].peakDate!.count})
                    </div>
                  )}
                </div>
              </div>

              <CalendarHeatmapGrid
                data={heatmaps[activeMetric]}
                metric={activeMetric}
                startDate={startDate}
                endDate={endDate}
                users={users}
                colorMode={colorMode}
                highlightedWeekday={highlightedWeekday}
                onHighlightWeekday={setHighlightedWeekday}
              />
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm flex flex-col justify-between">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
                  <BarChart3 className={`w-4 h-4 ${METRIC_META[activeMetric].accentText}`} />
                  Intensidade por Dia da Semana
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                  Passe o mouse em um dia da semana para destacar a coluna no calendário.
                </p>

                <WeekdayDistributionBars
                  data={heatmaps[activeMetric]}
                  metric={activeMetric}
                  colorMode={colorMode}
                  highlightedWeekday={highlightedWeekday}
                  onHighlightWeekday={setHighlightedWeekday}
                />
              </div>

              <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-700/60">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Resumo dos Picos da Semana
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {(['carregamentos', 'efetivacoes', 'novos_embarques', 'novos_cadastros'] as HeatmapMetric[]).map(m => (
                    <div
                      key={m}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/50"
                    >
                      <div className={`text-[10px] font-bold uppercase ${METRIC_META[m].accentText}`}>
                        {METRIC_META[m].shortLabel}
                      </div>
                      <div className="font-extrabold text-slate-800 dark:text-slate-100 mt-0.5">
                        {heatmaps[m].peakWeekday ? heatmaps[m].peakWeekday!.fullLabel : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Quick Snapshots: Top 5 Placas & Top 5 Embarcadores */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#0284C7]" />
                  Top 5 Placas que Mais Carregam
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveSection('veiculos')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                >
                  Ver todas <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-2.5">
                {plateRanking.slice(0, 5).map((p, idx) => (
                  <div
                    key={p.plate}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                          idx === 0
                            ? 'bg-amber-500 text-white'
                            : idx === 1
                            ? 'bg-slate-400 text-white'
                            : idx === 2
                            ? 'bg-orange-700 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-black text-sm text-slate-900 dark:text-white tracking-wide">
                          {p.displayPlate}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {p.setType} • {p.topDriver}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-black text-orange-600 dark:text-orange-400">
                        {p.loadedCount} carreg.
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {p.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </div>
                    </div>
                  </div>
                ))}
                {plateRanking.length === 0 && (
                  <div className="text-center py-6 text-xs text-slate-400">
                    Nenhum carregamento encontrado no período.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#0F5132] dark:text-blue-400" />
                  Top 5 Embarcadores que Mais Carregam
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveSection('embarcadores')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                >
                  Análise individual <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-2.5">
                {shipperRanking.slice(0, 5).map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedShipperId(s.id);
                      setActiveSection('embarcadores');
                    }}
                    className="w-full text-left flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/50 hover:border-blue-400/60 transition-all"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                          idx === 0
                            ? 'bg-amber-500 text-white'
                            : idx === 1
                            ? 'bg-slate-400 text-white'
                            : idx === 2
                            ? 'bg-orange-700 text-white'
                            : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {s.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Pico: {s.peakWeekdayShort} • Efetivação: {s.conversionRate.toFixed(0)}%
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                        {s.loadedCount} carreg.
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {s.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </div>
                    </div>
                  </button>
                ))}
                {shipperRanking.length === 0 && (
                  <div className="text-center py-6 text-xs text-slate-400">
                    Nenhum embarcador encontrado no período.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Novos Cadastros por Usuário (Quem Cadastra) + Mapa de Calor e Dias da Semana */}
          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-violet-500" />
                  Novos Cadastros por Usuário — Mapa de Calor &amp; Dias da Semana
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Usuários responsáveis pelos novos cadastros de placas, em quais dias foram feitos e quais dias da semana mais cadastram.
                </p>
              </div>
              {selectedRegistrationUserId !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedRegistrationUserId('ALL')}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 hover:bg-violet-500/25 transition-colors"
                >
                  Mostrar Todos os Usuários
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 space-y-2 max-h-[360px] overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => setSelectedRegistrationUserId('ALL')}
                  className={`w-full text-left flex items-center justify-between p-3 rounded-xl border transition-all ${
                    selectedRegistrationUserId === 'ALL'
                      ? 'bg-violet-50 dark:bg-violet-950/30 border-violet-400 dark:border-violet-600'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-slate-100 dark:border-slate-700/50 hover:border-violet-400/50'
                  }`}
                >
                  <div>
                    <div className="font-bold text-sm text-slate-900 dark:text-white">Todos os Usuários</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {registrationUserStats.length} usuário(s) com cadastros no período
                    </div>
                  </div>
                  <span className="text-sm font-black text-violet-600 dark:text-violet-400">
                    {registrationUserStats.reduce((sum, u) => sum + u.count, 0)} cad.
                  </span>
                </button>

                {registrationUserStats.map((u, idx) => {
                  const isSelected = selectedRegistrationUserId === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setSelectedRegistrationUserId(isSelected ? 'ALL' : u.id)}
                      className={`w-full text-left flex items-center justify-between p-3 rounded-xl border transition-all ${
                        isSelected
                          ? 'bg-violet-50 dark:bg-violet-950/30 border-violet-400 dark:border-violet-600 shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-900/50 border-slate-100 dark:border-slate-700/50 hover:border-violet-400/50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0 ${
                            idx === 0
                              ? 'bg-amber-500 text-white'
                              : idx === 1
                              ? 'bg-slate-400 text-white'
                              : idx === 2
                              ? 'bg-orange-700 text-white'
                              : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-slate-900 dark:text-white truncate">{u.name}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {u.profile} • Pico: {u.peakWeekdayShort} • {u.activeDaysCount} dia(s)
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-black text-violet-600 dark:text-violet-400 shrink-0 ml-2">
                        {u.count} cad.
                      </span>
                    </button>
                  );
                })}

                {registrationUserStats.length === 0 && (
                  <div className="text-center py-6 text-xs text-slate-400">
                    Nenhum novo cadastro encontrado no período.
                  </div>
                )}
              </div>

              <div className="lg:col-span-8 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                <div className="xl:col-span-7">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Calendário de Cadastros{' '}
                      {selectedRegistrationUserId !== 'ALL'
                        ? `— ${registrationUserStats.find(u => u.id === selectedRegistrationUserId)?.name || ''}`
                        : '(Geral)'}
                    </span>
                    {registrationUserHeatmap.peakDate && (
                      <span className="text-[11px] font-bold text-violet-600 dark:text-violet-400">
                        Pico: {formatDateBr(registrationUserHeatmap.peakDate.dateKey)} ({registrationUserHeatmap.peakDate.count})
                      </span>
                    )}
                  </div>
                  <CalendarHeatmapGrid
                    data={registrationUserHeatmap}
                    metric="novos_cadastros"
                    users={users}
                    colorMode={colorMode}
                    startDate={startDate}
                    endDate={endDate}
                    highlightedWeekday={regHighlightedWeekday}
                    onHighlightWeekday={setRegHighlightedWeekday}
                  />
                </div>

                <div className="xl:col-span-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Dias da Semana que Mais Cadastram
                  </div>
                  <WeekdayDistributionBars
                    data={registrationUserHeatmap}
                    metric="novos_cadastros"
                    colorMode={colorMode}
                    highlightedWeekday={regHighlightedWeekday}
                    onHighlightWeekday={setRegHighlightedWeekday}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: PLACAS & TIPOS DE VEÍCULOS */}
      {activeSection === 'veiculos' && (
        <div className="space-y-6">
          {/* Vehicle Types Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#0284C7]" />
                    Tipos de Veículos que Mais Carregam (Conjunto)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Distribuição por tipo de conjunto com participação e volume carregado.
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  {vehicleTypeStats.totalLoaded} carregamentos
                </span>
              </div>

              <div className="space-y-3">
                {vehicleTypeStats.bySetType.map((vt, idx) => (
                  <div key={vt.type} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-400 w-5">#{idx + 1}</span>
                        <span className="font-bold text-slate-800 dark:text-slate-100">{vt.type}</span>
                        <span className="text-[11px] text-slate-400">({vt.uniquePlates} placas)</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-extrabold text-slate-900 dark:text-white">
                          {vt.count} carreg.
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 w-12 text-right">
                          {vt.share.toFixed(1)}%
                        </span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold w-20 text-right">
                          {vt.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t
                        </span>
                      </div>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0F5132] to-[#0284C7]"
                        style={{ width: `${Math.max(vt.share, 3)}%` }}
                      />
                    </div>
                  </div>
                ))}
                {vehicleTypeStats.bySetType.length === 0 && (
                  <div className="text-center py-8 text-xs text-slate-400">
                    Nenhum dado de tipo de veículo no período.
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
                <Truck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Por Tipo de Carroceria
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                Graneleiro, Basculante e demais carrocerias.
              </p>

              <div className="space-y-3.5">
                {vehicleTypeStats.byBodyType.map(bt => (
                  <div
                    key={bt.type}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700/50"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-bold text-sm text-slate-800 dark:text-slate-100">{bt.type}</span>
                      <span className="text-xs font-black text-blue-600 dark:text-blue-400">
                        {bt.share.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mb-2">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-500"
                        style={{ width: `${Math.max(bt.share, 4)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{bt.count} carregamentos</span>
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {bt.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </span>
                    </div>
                  </div>
                ))}
                {vehicleTypeStats.byBodyType.length === 0 && (
                  <div className="text-center py-8 text-xs text-slate-400">Sem dados no período.</div>
                )}
              </div>
            </div>
          </div>

          {/* Full Ranking of Plates */}
          <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-500" />
                  Ranking Completo de Placas que Mais Carregam
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredPlateRanking.length} placas encontradas no período selecionado.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={plateSearch}
                  onChange={e => setPlateSearch(e.target.value)}
                  placeholder="Buscar placa, motorista ou tipo..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-3">#</th>
                    <th className="py-3 px-3">Placa</th>
                    <th className="py-3 px-3">Tipo / Carroceria</th>
                    <th className="py-3 px-3">Motorista Principal</th>
                    <th className="py-3 px-3 text-right">Carregamentos</th>
                    <th className="py-3 px-3 text-right">Embarques</th>
                    <th className="py-3 px-3 text-right">Efetivação</th>
                    <th className="py-3 px-3 text-right">Volume (t)</th>
                    <th className="py-3 px-3 text-center">Dia Pico</th>
                    <th className="py-3 px-3 text-right">Último Carreg.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 text-xs">
                  {filteredPlateRanking.slice(0, 50).map((p, idx) => (
                    <tr key={p.plate} className="hover:bg-slate-50/80 dark:hover:bg-slate-700/30 transition-colors">
                      <td className="py-3 px-3 font-black text-slate-400">{idx + 1}</td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-black text-slate-900 dark:text-white tracking-wider">
                          {p.displayPlate}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{p.setType}</div>
                        <div className="text-[11px] text-slate-400">{p.bodyType}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-300 font-medium">{p.topDriver}</td>
                      <td className="py-3 px-3 text-right font-black text-orange-600 dark:text-orange-400 text-sm">
                        {p.loadedCount}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-300">{p.totalShipments}</td>
                      <td className="py-3 px-3 text-right">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            p.conversionRate >= 80
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : p.conversionRate >= 50
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {p.conversionRate.toFixed(0)}%
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-800 dark:text-slate-100">
                        {p.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-blue-300 font-bold">
                          {p.peakWeekday}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500 dark:text-slate-400">
                        {p.lastDate ? formatDateBr(p.lastDate) : '—'}
                      </td>
                    </tr>
                  ))}
                  {filteredPlateRanking.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        Nenhuma placa encontrada com os filtros atuais.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: EMBARCADORES — PERFORMANCE & MAPA DE CALOR INDIVIDUAL */}
      {activeSection === 'embarcadores' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left Column: Ranking of Embarcadores */}
            <div className="xl:col-span-5 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#0F5132] dark:text-blue-400" />
                  Embarcadores que Mais Carregam
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Clique em um embarcador para ver sua performance e mapa de calor individual.
                </p>
              </div>

              <div className="relative mb-3">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={shipperSearch}
                  onChange={e => setShipperSearch(e.target.value)}
                  placeholder="Filtrar embarcador..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1">
                {filteredShipperRanking.map((s, idx) => {
                  const isSelected = effectiveSelectedShipper?.id === s.id;
                  const maxLoaded = shipperRanking[0]?.loadedCount || 1;
                  const barPct = Math.round((s.loadedCount / maxLoaded) * 100);

                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedShipperId(s.id)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-all ${
                        isSelected
                          ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-500 ring-1 ring-blue-500/40 shadow-sm'
                          : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-700/60 hover:bg-white dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0 ${
                              idx === 0
                                ? 'bg-amber-500 text-white'
                                : idx === 1
                                ? 'bg-slate-400 text-white'
                                : idx === 2
                                ? 'bg-orange-700 text-white'
                                : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                              {s.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {s.profile} • Pico: <strong>{s.peakWeekdayShort}</strong>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                            {s.loadedCount} carreg.
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {s.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#0F5132] to-[#0284C7]"
                          style={{ width: `${Math.max(barPct, s.loadedCount > 0 ? 4 : 0)}%` }}
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span>Embarques: {s.totalShipments}</span>
                        <span>Efetivação: {s.conversionRate.toFixed(0)}%</span>
                        <span>Cadastros: {s.newRegistrations}</span>
                      </div>
                    </button>
                  );
                })}
                {filteredShipperRanking.length === 0 && (
                  <div className="text-center py-10 text-xs text-slate-400">
                    Nenhum embarcador encontrado no período.
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Individual Performance & Individual Heatmap */}
            <div className="xl:col-span-7 space-y-6">
              {effectiveSelectedShipper && selectedShipperHeatmap ? (
                <>
                  {/* Individual Header & KPIs */}
                  <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
                          <Sparkles className="w-3.5 h-3.5" />
                          Performance Individual
                        </div>
                        <h2 className="text-xl font-black text-slate-900 dark:text-white">
                          {effectiveSelectedShipper.name}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {effectiveSelectedShipper.profile} • Dia de maior volume:{' '}
                          <strong className="text-slate-800 dark:text-slate-200">
                            {effectiveSelectedShipper.peakWeekday}
                          </strong>
                        </p>
                      </div>

                      {/* Metric toggle for individual heatmap */}
                      <div className="flex flex-wrap gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl">
                        {(['carregamentos', 'efetivacoes', 'novos_embarques', 'novos_cadastros'] as HeatmapMetric[]).map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setShipperMetric(m)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                              shipperMetric === m
                                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                            }`}
                          >
                            {METRIC_META[m].shortLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Carregados</div>
                        <div className="text-xl font-black text-orange-600 dark:text-orange-400 mt-0.5">
                          {effectiveSelectedShipper.loadedCount}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          de {effectiveSelectedShipper.totalShipments} embarques
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Taxa Efetivação</div>
                        <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                          {effectiveSelectedShipper.conversionRate.toFixed(1)}%
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {effectiveSelectedShipper.cancelledCount} cancelados
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Volume Total</div>
                        <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
                          {effectiveSelectedShipper.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}
                          <span className="text-xs font-bold text-slate-400 ml-1">t</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {effectiveSelectedShipper.activeDaysCount} dias ativos
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-700/60">
                        <div className="text-[10px] font-bold uppercase text-slate-400">Média / Dia Ativo</div>
                        <div className="text-xl font-black text-blue-600 dark:text-blue-400 mt-0.5">
                          {effectiveSelectedShipper.avgPerActiveDay.toFixed(1)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {effectiveSelectedShipper.newRegistrations} cadastros
                        </div>
                      </div>
                    </div>

                    {/* Individual Calendar Heatmap */}
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-700/60">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                          <Flame className={`w-4 h-4 ${METRIC_META[shipperMetric].accentText}`} />
                          Mapa de Calor Individual — {METRIC_META[shipperMetric].label}
                        </h3>
                        {selectedShipperHeatmap.peakDate && (
                          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                            Dia recorde: {formatDateBr(selectedShipperHeatmap.peakDate.dateKey)} (
                            {selectedShipperHeatmap.peakDate.count})
                          </span>
                        )}
                      </div>

                      <CalendarHeatmapGrid
                        data={selectedShipperHeatmap}
                        metric={shipperMetric}
                        startDate={startDate}
                        endDate={endDate}
                        users={users}
                        colorMode={colorMode}
                        highlightedWeekday={shipperHighlightedWeekday}
                        onHighlightWeekday={setShipperHighlightedWeekday}
                        compact
                      />
                    </div>
                  </div>

                  {/* Individual Weekday Distribution + Top Vehicles/Types */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm">
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
                        <Activity className={`w-4 h-4 ${METRIC_META[shipperMetric].accentText}`} />
                        Quando {effectiveSelectedShipper.name.split(' ')[0]} Mais Produz
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                        Passe o mouse para destacar no calendário individual ({METRIC_META[shipperMetric].label.toLowerCase()}).
                      </p>
                      <WeekdayDistributionBars
                        data={selectedShipperHeatmap}
                        metric={shipperMetric}
                        colorMode={colorMode}
                        highlightedWeekday={shipperHighlightedWeekday}
                        onHighlightWeekday={setShipperHighlightedWeekday}
                      />
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 p-5 shadow-sm space-y-4">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mb-2.5">
                          <Truck className="w-4 h-4 text-[#0284C7]" />
                          Placas Mais Carregadas pelo Embarcador
                        </h3>
                        <div className="space-y-1.5">
                          {selectedShipperTopVehicles.plates.map(p => (
                            <div
                              key={p.displayPlate}
                              className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50 dark:bg-slate-900/50"
                            >
                              <div>
                                <span className="font-black text-slate-900 dark:text-white">{p.displayPlate}</span>
                                <span className="text-slate-400 ml-2">{p.setType}</span>
                              </div>
                              <span className="font-bold text-orange-600 dark:text-orange-400">
                                {p.count}x ({p.tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} t)
                              </span>
                            </div>
                          ))}
                          {selectedShipperTopVehicles.plates.length === 0 && (
                            <div className="text-xs text-slate-400">Sem placas carregadas no período.</div>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-slate-700/60">
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2 mb-2.5">
                          <Layers className="w-4 h-4 text-blue-500" />
                          Tipos de Veículo Preferenciais
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedShipperTopVehicles.types.map(t => (
                            <span
                              key={t.type}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-500/10 text-blue-700 dark:text-blue-300"
                            >
                              {t.type}: {t.count}
                            </span>
                          ))}
                          {selectedShipperTopVehicles.types.length === 0 && (
                            <span className="text-xs text-slate-400">Sem dados no período.</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 p-12 text-center text-sm text-slate-400">
                  Selecione um embarcador ao lado para visualizar sua performance e mapa de calor individual.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OperationalIntelligencePage;
