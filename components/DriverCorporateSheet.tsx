import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Edit3,
  Printer,
  MapPin,
  Truck,
  User as UserIcon,
  FileText,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Phone,
  ExternalLink,
  History,
  Package,
  Calendar,
  Search,
  Navigation,
  ClipboardList,
  CreditCard,
  Award,
} from 'lucide-react';
import type { Cargo, Client, Driver, Owner, Product, Shipment, Vehicle } from '../types';
import { matchDriverShipments } from '../utils/atuaDriversImportParser';
import { getShipmentCte } from '../utils';
import type { DriverFormTab } from './DriverFormModal';

interface DriverCorporateSheetProps {
  driver: Driver;
  owners: Owner[];
  vehicles: Vehicle[];
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  products: Product[];
  focusTrips?: boolean;
  onBack: () => void;
  onEdit?: (driver: Driver, initialTab?: DriverFormTab) => void;
  onShowActionHistory?: (driver: Driver) => void;
}

const formatDateBr = (val?: string): string => {
  if (!val) return '—';
  const iso = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(val);
  if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');
  return val;
};

const computeAge = (isoDate?: string): number | null => {
  if (!isoDate) return null;
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const birth = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) age--;
  return age >= 16 && age <= 110 ? age : null;
};

const isDateExpired = (isoDate?: string): boolean => {
  if (!isoDate) return false;
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59`);
  return dt.getTime() < Date.now();
};

const isDateExpiringSoon = (isoDate?: string, days = 30): boolean => {
  if (!isoDate || isDateExpired(isoDate)) return false;
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59`);
  const diffDays = (dt.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= days;
};

const getInitials = (name?: string): string => {
  if (!name) return 'MT';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const formatWhatsAppLink = (phone?: string): string => {
  if (!phone) return '#';
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '#';
  return digits.startsWith('55') && digits.length > 11
    ? `https://wa.me/${digits}`
    : `https://wa.me/55${digits}`;
};

const InfoField: React.FC<{
  label: string;
  value?: React.ReactNode;
  mono?: boolean;
  colSpan?: string;
}> = ({ label, value, mono = false, colSpan = '' }) => {
  const isEmpty = value === undefined || value === null || value === '';
  return (
    <div className={`min-w-0 ${colSpan}`}>
      <div className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-400 dark:text-slate-400 leading-tight">
        {label}
      </div>
      <div
        className={`mt-0.5 text-[12px] sm:text-[12.5px] print:text-[11px] break-words leading-snug ${
          isEmpty
            ? 'ds-ink-empty text-slate-400 dark:text-slate-500 font-normal italic'
            : 'ds-ink-primary text-slate-900 dark:text-slate-50 font-semibold'
        } ${mono ? 'font-mono tabular-nums tracking-tight' : ''}`}
      >
        {isEmpty ? 'Não informado' : value}
      </div>
    </div>
  );
};

export const DriverCorporateSheet: React.FC<DriverCorporateSheetProps> = ({
  driver,
  owners,
  vehicles,
  shipments,
  cargos,
  clients,
  products,
  focusTrips = false,
  onBack,
  onEdit,
  onShowActionHistory,
}) => {
  const [tripSearch, setTripSearch] = useState('');
  const tripsSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusTrips && tripsSectionRef.current) {
      tripsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [driver.id, focusTrips]);

  const handlePrintSheet = () => {
    const previousTitle = document.title;
    const safeName = (driver.name || driver.id)
      .replace(/[\\/:*?"<>|]+/g, '')
      .trim()
      .replace(/\s+/g, '_');
    document.title = `Ficha_Cadastral_${safeName}`;
    window.print();
    window.setTimeout(() => {
      document.title = previousTitle;
    }, 600);
  };

  // Considera exclusivamente viagens com status Finalizado no histórico e contagem
  const tripSummary = useMemo(
    () =>
      matchDriverShipments(
        {
          id: driver.id,
          cpf: driver.cpf,
          name: driver.name,
          vehiclePlate: driver.vehiclePlate,
        },
        shipments,
        vehicles,
        { onlyFinalized: true }
      ),
    [driver.id, driver.cpf, driver.name, driver.vehiclePlate, shipments, vehicles]
  );

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const clientMap = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const linkedFleetVehicles = useMemo(() => {
    const plates = new Set<string>(tripSummary.usedPlates);
    if (driver.vehiclePlate) {
      plates.add(driver.vehiclePlate.toUpperCase().replace(/[^A-Z0-9]/g, ''));
    }
    return vehicles.filter(v => {
      if (v.driverId === driver.id) return true;
      const pk = (v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      return pk && plates.has(pk);
    });
  }, [vehicles, driver.id, driver.vehiclePlate, tripSummary.usedPlates]);

  const resolvedOwnerName = useMemo(() => {
    if (driver.ownerId) {
      const found = owners.find(o => o.id === driver.ownerId);
      if (found) return `${found.name}${found.cpfCnpj ? ` (${found.cpfCnpj})` : ''}`;
    }
    return driver.ownerName || '';
  }, [driver.ownerId, driver.ownerName, owners]);

  const topRoutes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of tripSummary.shipments) {
      const cargo = cargoMap.get(s.cargoId);
      if (!cargo?.origin && !cargo?.destination) continue;
      const label = `${cargo.origin || '?'} → ${cargo.destination || '?'}`;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
  }, [tripSummary.shipments, cargoMap]);

  const filteredTrips = useMemo(() => {
    const q = tripSearch.trim().toLowerCase();
    return tripSummary.shipments.filter(s => {
      if (!q) return true;
      const cargo = cargoMap.get(s.cargoId);
      const client = cargo ? clientMap.get(cargo.clientId) : undefined;
      const product = cargo ? productMap.get(cargo.productId) : undefined;
      const cte = getShipmentCte(s) || '';
      const haystack = [
        cte,
        cargo?.sequenceId ? `#${cargo.sequenceId}` : '',
        cargo?.origin || '',
        cargo?.destination || '',
        client?.nomeFantasia || client?.razaoSocial || '',
        product?.name || '',
        s.horsePlate || '',
        s.vehicleSetType || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tripSummary.shipments, tripSearch, cargoMap, clientMap, productMap]);

  const fullAddressParts = [
    driver.address,
    driver.addressComplement,
    driver.neighborhood,
    [driver.city, driver.state].filter(Boolean).join(' - '),
    driver.cep ? `CEP ${driver.cep}` : '',
  ].filter(Boolean);

  const googleMapsQuery = [
    driver.address,
    driver.neighborhood,
    driver.city,
    driver.state,
    driver.cep,
    'Brasil',
  ]
    .filter(Boolean)
    .join(', ');

  const googleMapsUrl = googleMapsQuery
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(googleMapsQuery)}`
    : undefined;

  const age = computeAge(driver.birthDate);
  const cnhExpired = isDateExpired(driver.cnhExpirationDate);
  const cnhExpiringSoon = isDateExpiringSoon(driver.cnhExpirationDate, 30);

  const primaryPlate =
    driver.vehiclePlate || tripSummary.lastVehiclePlate || linkedFleetVehicles[0]?.plate;
  const primarySet =
    driver.vehicleSetType || tripSummary.lastVehicleSetType || linkedFleetVehicles[0]?.setType;
  const primaryBody =
    driver.vehicleBodyType || tripSummary.lastVehicleBodyType || linkedFleetVehicles[0]?.bodyType;

  const emittedAtLabel = useMemo(() => {
    const now = new Date();
    return `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }, []);

  const isGrEnabled = (driver.atuaRiskStatus || '').toUpperCase().includes('HABILIT');

  return (
    <div className="driver-sheet-print-root max-w-[1040px] mx-auto pb-8 space-y-3 print:space-y-2.5">
      {/* Barra de Ações Superior (exclusiva para tela, 100% oculta na impressão/PDF) */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-2 bg-white/95 dark:bg-slate-800/95 backdrop-blur px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-lg transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Voltar para Motoristas
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {onShowActionHistory && (
            <button
              type="button"
              onClick={() => onShowActionHistory(driver)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/30 dark:hover:bg-amber-900/50 border border-amber-200 dark:border-amber-800/70 rounded-lg transition-colors cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Log de Alterações
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintSheet}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 bg-white hover:bg-slate-50 dark:bg-slate-700 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[#0B66E4] dark:text-sky-400" />
            Imprimir / PDF
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(driver, 'pessoal')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-gradient-to-r from-[#0B66E4] to-[#0047AB] hover:brightness-110 rounded-lg shadow-sm transition-all cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Editar Cadastro
            </button>
          )}
        </div>
      </div>

      {/* Cabeçalho Institucional Executivo + Identificação do Motorista */}
      <div className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-sm overflow-hidden">
        {/* Faixa superior de assinatura da marca */}
        <div className="h-1 bg-gradient-to-r from-[#0B66E4] via-[#0284C7] to-[#0F172A]" />

        {/* Timbre Corporativo */}
        <div className="bg-gradient-to-r from-[#0B1730] via-[#112448] to-[#173363] px-4 py-2.5 print:px-3.5 print:py-2 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="bg-white rounded-lg px-2 py-1 shadow-xs flex items-center justify-center shrink-0">
              <img
                src="/logo.png"
                alt="Transcunha Logística"
                className="h-6 print:h-5 w-auto object-contain"
              />
            </div>
            <div className="h-6 w-px bg-white/15 hidden sm:block" />
            <div>
              <div className="text-[9.5px] font-bold uppercase tracking-[0.22em] text-sky-300 leading-none">
                Transcunha Logística · Documento Cadastral
              </div>
              <h1 className="mt-0.5 text-xs sm:text-sm print:text-[13px] font-extrabold tracking-tight text-white leading-tight">
                Ficha Cadastral do Motorista
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/20 font-mono font-bold tracking-tight text-white">
              {driver.id}
            </span>
            {driver.codigoAtua && (
              <span className="px-2 py-0.5 rounded-md bg-sky-400/20 border border-sky-300/35 font-mono font-bold tracking-tight text-sky-100">
                ATUA #{driver.codigoAtua}
              </span>
            )}
            <span
              className={`px-2.5 py-0.5 rounded-full font-bold inline-flex items-center gap-1 ${
                driver.active
                  ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/40'
                  : 'bg-rose-500/25 text-rose-100 border border-rose-400/40'
              }`}
            >
              {driver.active ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-300" />
              ) : (
                <AlertTriangle className="w-3 h-3 text-rose-300" />
              )}
              {driver.active ? 'Ativo' : 'Restrito'}
            </span>
          </div>
        </div>

        {/* Identificação Principal */}
        <div className="px-4 py-3.5 print:px-3.5 print:py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-12 h-12 print:w-10 print:h-10 rounded-xl bg-gradient-to-br from-[#0B66E4] to-[#0F274D] text-white flex items-center justify-center text-base print:text-sm font-black shrink-0 tracking-tight shadow-sm">
              {getInitials(driver.name)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="ds-ink-primary text-base sm:text-lg print:text-[15px] font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                  {driver.name}
                </h2>
                <span className="ds-surface-subtle ds-ink-secondary px-2 py-0.5 rounded-md text-[9.5px] font-extrabold uppercase tracking-wider bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600">
                  {driver.classification}
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] print:text-[10.5px] ds-ink-secondary text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums">
                  <span className="ds-ink-muted font-sans text-[10px] font-bold uppercase text-slate-400">
                    CPF
                  </span>
                  {driver.cpf || '—'}
                </span>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums">
                  <span className="ds-ink-muted font-sans text-[10px] font-bold uppercase text-slate-400">
                    RG
                  </span>
                  {driver.rg
                    ? `${driver.rg}${driver.rgIssuer ? ` (${driver.rgIssuer}${driver.rgState ? `/${driver.rgState}` : ''})` : ''}`
                    : '—'}
                </span>
                <span className="text-slate-300 dark:text-slate-600">•</span>
                <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums">
                  <span className="ds-ink-muted font-sans text-[10px] font-bold uppercase text-slate-400">
                    CNH
                  </span>
                  {driver.cnh || '—'}
                  {driver.cnhCategory ? ` · Cat. ${driver.cnhCategory}` : ''}
                </span>
              </div>

              {fullAddressParts.length > 0 && (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] print:text-[10px] ds-ink-muted text-slate-500 dark:text-slate-400">
                  <MapPin className="w-3 h-3 text-[#0B66E4] dark:text-sky-400 shrink-0" />
                  <span className="truncate">{fullAddressParts.join(' · ')}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 shrink-0">
            {driver.phone && (
              <a
                href={formatWhatsAppLink(driver.phone)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80 text-[11.5px] print:text-[10.5px] font-bold font-mono tabular-nums transition-colors"
              >
                <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                {driver.phone}
                {driver.isWhatsapp && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-sans text-[8.5px] font-extrabold uppercase tracking-wider leading-none">
                    WhatsApp
                  </span>
                )}
              </a>
            )}
            {driver.atuaRiskStatus && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[10.5px] print:text-[9.5px] font-bold border ${
                  isGrEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                GR Atua: {driver.atuaRiskStatus}
              </span>
            )}
          </div>
        </div>

        {!driver.active && driver.restrictionReason && (
          <div className="mx-4 mb-3 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border-l-4 border-l-rose-600 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <strong className="uppercase tracking-wide">Motivo da Restrição:</strong>{' '}
              {driver.restrictionReason}
            </div>
          </div>
        )}
      </div>

      {/* Faixa Executiva de KPIs (sempre 4 colunas em desktop e na impressão A4) */}
      <div className="driver-sheet-kpis grid grid-cols-2 md:grid-cols-4 print:grid-cols-4 gap-2.5 print:gap-2">
        <div className="driver-sheet-card relative bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 pl-3.5 pr-3 py-2.5 print:py-2 shadow-xs overflow-hidden">
          <div className="absolute left-0 top-0 bottom-0 w-1 bg-[#0B66E4]" />
          <div className="flex items-center justify-between gap-1">
            <span className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
              Viagens Finalizadas
            </span>
            <History className="w-3.5 h-3.5 text-[#0B66E4] dark:text-sky-400 shrink-0" />
          </div>
          <div className="ds-ink-primary mt-1 text-xl print:text-lg font-black tabular-nums text-slate-900 dark:text-white tracking-tight leading-none">
            {tripSummary.tripCount}
          </div>
          <div className="ds-ink-muted mt-1 text-[10.5px] print:text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
            {tripSummary.tripCount > 0 ? 'Embarques concluídos' : 'Nenhuma finalizada'}
          </div>
        </div>

        <div className="driver-sheet-card relative bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 pl-3.5 pr-3 py-2.5 print:py-2 shadow-xs overflow-hidden">
          <div className="absolute left-0 top-0 bottom-0 w-1 bg-emerald-600" />
          <div className="flex items-center justify-between gap-1">
            <span className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
              Volume Transportado
            </span>
            <Package className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div className="ds-ink-primary mt-1 text-xl print:text-lg font-black tabular-nums text-slate-900 dark:text-white tracking-tight leading-none">
            {tripSummary.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
            <span className="ds-ink-muted text-xs font-bold text-slate-400 ml-1">t</span>
          </div>
          <div className="ds-ink-muted mt-1 text-[10.5px] print:text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
            {tripSummary.lastTripDate
              ? `Última em ${formatDateBr(tripSummary.lastTripDate)}`
              : 'Sem volume finalizado'}
          </div>
        </div>

        <div className="driver-sheet-card relative bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 pl-3.5 pr-3 py-2.5 print:py-2 shadow-xs overflow-hidden">
          <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-600" />
          <div className="flex items-center justify-between gap-1">
            <span className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
              Veículo & Conjunto
            </span>
            <Truck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          </div>
          <div className="ds-ink-primary mt-1 text-lg print:text-[16px] font-black font-mono tabular-nums text-slate-900 dark:text-white tracking-tight leading-none">
            {primaryPlate || '—'}
          </div>
          <div className="ds-ink-muted mt-1 text-[10.5px] print:text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
            {[primarySet, primaryBody].filter(Boolean).join(' · ') ||
              [driver.vehicleBrand, driver.vehicleModel].filter(Boolean).join(' ') ||
              'Sem veículo vinculado'}
          </div>
        </div>

        <div className="driver-sheet-card relative bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 pl-3.5 pr-3 py-2.5 print:py-2 shadow-xs overflow-hidden">
          <div
            className={`absolute left-0 top-0 bottom-0 w-1 ${
              cnhExpired ? 'bg-rose-600' : cnhExpiringSoon ? 'bg-amber-500' : 'bg-emerald-600'
            }`}
          />
          <div className="flex items-center justify-between gap-1">
            <span className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
              Validade da CNH
            </span>
            <Calendar
              className={`w-3.5 h-3.5 shrink-0 ${
                cnhExpired
                  ? 'text-rose-600 dark:text-rose-400'
                  : cnhExpiringSoon
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            />
          </div>
          <div className="ds-ink-primary mt-1 text-lg print:text-[16px] font-black tabular-nums text-slate-900 dark:text-white tracking-tight leading-none">
            {formatDateBr(driver.cnhExpirationDate)}
          </div>
          <div className="mt-1 text-[10.5px] print:text-[9.5px] font-bold truncate">
            {cnhExpired ? (
              <span className="text-rose-600 dark:text-rose-400">Documento vencido</span>
            ) : cnhExpiringSoon ? (
              <span className="text-amber-600 dark:text-amber-400">Vence em até 30 dias</span>
            ) : driver.cnhExpirationDate ? (
              <span className="text-emerald-700 dark:text-emerald-400">Habilitação regular</span>
            ) : (
              <span className="ds-ink-empty text-slate-400 font-normal">Não informada</span>
            )}
          </div>
        </div>
      </div>

      {/* Grade Corporativa 2x2 (sempre 2 colunas em desktop e na impressão A4) */}
      <div className="driver-sheet-grid-2 grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-3 print:gap-2.5">
        {/* Seção 01: Dados Pessoais & Documentos */}
        <section className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs overflow-hidden flex flex-col">
          <div className="driver-sheet-section-header px-3.5 py-2 border-b border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/40 flex items-center justify-between">
            <h3 className="ds-ink-primary text-[10.5px] font-black uppercase tracking-[0.08em] text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-[#0B66E4]/10 dark:bg-[#0B66E4]/25 text-[#0B66E4] dark:text-sky-300 font-mono text-[10px] font-black inline-flex items-center justify-center">
                01
              </span>
              <UserIcon className="w-3.5 h-3.5 text-[#0B66E4] dark:text-sky-400" />
              Dados Pessoais & Documentos
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'pessoal')}
                className="print:hidden text-[11px] font-bold text-[#0B66E4] hover:text-[#0047AB] dark:text-sky-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-3.5 print:p-3 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-3 gap-y-2.5 print:gap-y-2 flex-1 content-start">
            <InfoField label="Nome Completo" value={driver.name} colSpan="col-span-2 sm:col-span-3 print:col-span-3" />
            <InfoField label="CPF" value={driver.cpf} mono />
            <InfoField label="RG" value={driver.rg} mono />
            <InfoField
              label="Órgão Exp. / UF"
              value={
                driver.rgIssuer || driver.rgState
                  ? [driver.rgIssuer, driver.rgState].filter(Boolean).join(' / ')
                  : undefined
              }
            />
            <InfoField
              label="Emissão RG"
              value={driver.rgIssueDate ? formatDateBr(driver.rgIssueDate) : undefined}
              mono
            />
            <InfoField label="PIS / INSS" value={driver.inss} mono />
            <InfoField
              label="Nascimento"
              value={
                driver.birthDate
                  ? `${formatDateBr(driver.birthDate)}${age ? ` (${age}a)` : ''}`
                  : undefined
              }
              mono
            />
            <InfoField label="Naturalidade" value={driver.birthplace} colSpan="col-span-2 sm:col-span-3 print:col-span-3" />
            <InfoField label="Nome da Mãe" value={driver.motherName} colSpan="col-span-2 sm:col-span-3 print:col-span-3" />
            <InfoField label="Nome do Pai" value={driver.fatherName} colSpan="col-span-2 sm:col-span-3 print:col-span-3" />
            <InfoField
              label="Telefone Principal"
              colSpan="col-span-2 sm:col-span-2 print:col-span-2"
              mono
              value={
                driver.phone ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span>{driver.phone}</span>
                    {driver.isWhatsapp && (
                      <span className="font-sans text-[8.5px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 font-extrabold uppercase leading-none">
                        WhatsApp
                      </span>
                    )}
                  </span>
                ) : undefined
              }
            />
            <InfoField label="Tel. Secundário" value={driver.secondaryPhone} mono />
          </div>
        </section>

        {/* Seção 02: Carteira Nacional de Habilitação (CNH) */}
        <section className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs overflow-hidden flex flex-col">
          <div className="driver-sheet-section-header px-3.5 py-2 border-b border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/40 flex items-center justify-between">
            <h3 className="ds-ink-primary text-[10.5px] font-black uppercase tracking-[0.08em] text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-blue-600/10 dark:bg-blue-500/25 text-blue-700 dark:text-blue-300 font-mono text-[10px] font-black inline-flex items-center justify-center">
                02
              </span>
              <CreditCard className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Habilitação (CNH)
            </h3>
            {driver.cnhCategory && (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-[#0B66E4]/10 text-[#0B66E4] dark:bg-sky-500/20 dark:text-sky-200 border border-[#0B66E4]/25">
                Cat. {driver.cnhCategory}
              </span>
            )}
          </div>
          <div className="p-3.5 print:p-3 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-3 gap-y-2.5 print:gap-y-2 flex-1 content-start">
            <InfoField
              label="Nº Registro CNH"
              value={driver.cnh}
              mono
              colSpan="col-span-2 sm:col-span-2 print:col-span-2"
            />
            <InfoField label="Categoria" value={driver.cnhCategory} />
            <InfoField label="Nº Doc. CNH" value={driver.cnhDocumentNumber} mono />
            <InfoField label="RENACH" value={driver.cnhRenach} mono />
            <InfoField label="Cód. Segurança" value={driver.cnhSecurityCode} mono />
            <InfoField
              label="1ª Habilitação"
              value={driver.cnhFirstDate ? formatDateBr(driver.cnhFirstDate) : undefined}
              mono
            />
            <InfoField
              label="Data de Emissão"
              value={driver.cnhIssueDate ? formatDateBr(driver.cnhIssueDate) : undefined}
              mono
            />
            <InfoField
              label="Validade"
              mono
              value={
                driver.cnhExpirationDate ? (
                  <span
                    className={
                      cnhExpired
                        ? 'text-rose-600 dark:text-rose-400 font-extrabold'
                        : cnhExpiringSoon
                        ? 'text-amber-600 dark:text-amber-400 font-extrabold'
                        : 'text-emerald-700 dark:text-emerald-400 font-extrabold'
                    }
                  >
                    {formatDateBr(driver.cnhExpirationDate)}
                  </span>
                ) : undefined
              }
            />

            {/* Resumo de Regularidade da Habilitação */}
            <div className="col-span-2 sm:col-span-3 print:col-span-3 mt-1 pt-2.5 border-t border-slate-100 dark:border-slate-700/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10.5px] ds-ink-secondary text-slate-600 dark:text-slate-300">
                <Award className="w-3.5 h-3.5 text-[#0B66E4] dark:text-sky-400 shrink-0" />
                <span>
                  Situação documental:{' '}
                  <strong
                    className={
                      cnhExpired
                        ? 'text-rose-600 dark:text-rose-400'
                        : cnhExpiringSoon
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }
                  >
                    {cnhExpired
                      ? 'CNH Vencida'
                      : cnhExpiringSoon
                      ? 'Renovação Próxima'
                      : driver.cnhExpirationDate
                      ? 'Apta para Operação'
                      : 'Pendente de Conferência'}
                  </strong>
                </span>
              </div>
              {driver.cnhAttachmentUrl && (
                <a
                  href={driver.cnhAttachmentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="print:hidden inline-flex items-center gap-1 text-[11px] font-bold text-[#0B66E4] hover:text-[#0047AB] dark:text-sky-400 shrink-0"
                >
                  <FileText className="w-3 h-3" />
                  Ver CNH
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        </section>

        {/* Seção 03: Endereço & Localização */}
        <section className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs overflow-hidden flex flex-col">
          <div className="driver-sheet-section-header px-3.5 py-2 border-b border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/40 flex items-center justify-between">
            <h3 className="ds-ink-primary text-[10.5px] font-black uppercase tracking-[0.08em] text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-emerald-600/10 dark:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-black inline-flex items-center justify-center">
                03
              </span>
              <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Endereço & Localização
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'endereco')}
                className="print:hidden text-[11px] font-bold text-[#0B66E4] hover:text-[#0047AB] dark:text-sky-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-3.5 print:p-3 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-3 gap-y-2.5 print:gap-y-2 flex-1 content-start">
            <InfoField
              label="Logradouro / Endereço"
              value={driver.address}
              colSpan="col-span-2 sm:col-span-3 print:col-span-3"
            />
            <InfoField label="Complemento" value={driver.addressComplement} />
            <InfoField
              label="Bairro"
              value={driver.neighborhood}
              colSpan="col-span-1 sm:col-span-2 print:col-span-2"
            />
            <InfoField label="Cidade" value={driver.city} />
            <InfoField label="UF" value={driver.state} />
            <InfoField label="CEP" value={driver.cep} mono />
          </div>
          {googleMapsUrl && (
            <div className="print:hidden px-3.5 py-2 border-t border-slate-100 dark:border-slate-700/70 bg-slate-50/50 dark:bg-slate-900/30 flex items-center justify-between">
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 dark:text-emerald-400"
              >
                <Navigation className="w-3.5 h-3.5" />
                Abrir no Google Maps
                <ExternalLink className="w-3 h-3" />
              </a>
              {(driver.atuaCityCode || driver.atuaStateCode) && (
                <span className="text-[10px] font-mono text-slate-400">
                  Cód. Atua: {driver.atuaCityCode || '—'}/{driver.atuaStateCode || '—'}
                </span>
              )}
            </div>
          )}
        </section>

        {/* Seção 04: Veículo, Conjunto & Proprietário */}
        <section className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs overflow-hidden flex flex-col">
          <div className="driver-sheet-section-header px-3.5 py-2 border-b border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/40 flex items-center justify-between">
            <h3 className="ds-ink-primary text-[10.5px] font-black uppercase tracking-[0.08em] text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-indigo-600/10 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-black inline-flex items-center justify-center">
                04
              </span>
              <Truck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              Veículo, Conjunto & Proprietário
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'veiculo')}
                className="print:hidden text-[11px] font-bold text-[#0B66E4] hover:text-[#0047AB] dark:text-sky-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-3.5 print:p-3 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-3 gap-y-2.5 print:gap-y-2 flex-1 content-start">
            <InfoField label="Placa Principal" value={primaryPlate} mono />
            <InfoField
              label="Marca / Modelo"
              value={[driver.vehicleBrand, driver.vehicleModel].filter(Boolean).join(' ') || undefined}
              colSpan="col-span-1 sm:col-span-2 print:col-span-2"
            />
            <InfoField label="Tipo de Veículo" value={driver.vehicleTypeLabel} />
            <InfoField label="Conjunto Carregado" value={primarySet} />
            <InfoField label="Carroceria" value={primaryBody} />
            <InfoField
              label="Proprietário"
              value={resolvedOwnerName || undefined}
              colSpan="col-span-2 sm:col-span-2 print:col-span-2"
            />
            <InfoField
              label="Vínculo / Eixos"
              value={
                [
                  driver.ownerVehicleRelation || driver.classification,
                  driver.vehicleAxles ? `${driver.vehicleAxles} eixos` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
            />
          </div>

          {tripSummary.usedPlates.length > 0 && (
            <div className="ds-surface-subtle px-3.5 py-2 border-t border-slate-100 dark:border-slate-700/70 bg-slate-50/50 dark:bg-slate-900/30 flex flex-wrap items-center gap-1.5">
              <span className="ds-ink-muted text-[9.5px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                Placas operadas:
              </span>
              {tripSummary.usedPlates.map(pl => (
                <span
                  key={pl}
                  className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono text-[10.5px] font-bold"
                >
                  {pl}
                </span>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Seção 05: Histórico de Viagens Finalizadas no Sistema */}
      <section
        ref={tripsSectionRef}
        className="driver-sheet-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200/90 dark:border-slate-700/80 shadow-xs overflow-hidden"
      >
        <div className="driver-sheet-section-header px-3.5 py-2 border-b border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="ds-ink-primary text-[10.5px] font-black uppercase tracking-[0.08em] text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-black inline-flex items-center justify-center">
                05
              </span>
              <History className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Histórico de Viagens Finalizadas no Sistema
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                {tripSummary.tripCount} finalizada(s)
              </span>
            </h3>
            {topRoutes.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="ds-ink-muted text-[9.5px] text-slate-400 font-semibold">
                  Principais rotas:
                </span>
                {topRoutes.map(([route, count]) => (
                  <span
                    key={route}
                    className="ds-surface-subtle ds-ink-secondary text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600"
                  >
                    {route} ({count}x)
                  </span>
                ))}
              </div>
            )}
          </div>

          {tripSummary.tripCount > 0 && (
            <div className="print:hidden relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tripSearch}
                onChange={e => setTripSearch(e.target.value)}
                placeholder="Buscar CT-e, rota, cliente..."
                className="pl-8 pr-3 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-[#0B66E4] outline-none w-52"
              />
            </div>
          )}
        </div>

        {tripSummary.tripCount === 0 ? (
          <div className="px-4 py-3.5 print:py-2.5 flex items-center justify-center gap-2.5 text-center">
            <History className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
            <p className="ds-ink-muted text-[11.5px] print:text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
              Nenhuma viagem finalizada registrada no sistema Transcunha para este motorista.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs print:text-[10.5px]">
              <thead className="bg-slate-50 dark:bg-slate-700/60">
                <tr>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Data
                  </th>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    CT-e / Carga
                  </th>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Rota (Origem → Destino)
                  </th>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Cliente / Produto
                  </th>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Veículo / Conjunto
                  </th>
                  <th className="px-3 py-2 text-right font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Peso
                  </th>
                  <th className="px-3 py-2 text-left font-bold uppercase tracking-wider text-[9.5px] text-slate-500 dark:text-slate-300">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/70">
                {filteredTrips.map(s => {
                  const cargo = cargoMap.get(s.cargoId);
                  const client = cargo ? clientMap.get(cargo.clientId) : undefined;
                  const product = cargo ? productMap.get(cargo.productId) : undefined;
                  const cte = getShipmentCte(s);
                  const tonnage = Number(
                    s.shipmentTonnage || (s as any).loadedWeight || (s as any).scheduledWeight || 0
                  );

                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-700/40">
                      <td className="ds-ink-primary px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {formatDateBr(s.scheduledDate || s.createdAt)}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <div className="ds-ink-primary font-mono font-bold text-slate-900 dark:text-white">
                          {cte ? `CT-e ${cte}` : s.id}
                        </div>
                        {cargo?.sequenceId && (
                          <div className="ds-ink-muted text-[9.5px] text-slate-400">
                            Carga #{cargo.sequenceId}
                          </div>
                        )}
                      </td>
                      <td className="ds-ink-primary px-3 py-1.5 text-slate-700 dark:text-slate-200">
                        {cargo ? (
                          <span className="font-medium">
                            {cargo.origin || '—'} <span className="text-slate-400">→</span>{' '}
                            {cargo.destination || '—'}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="ds-ink-primary font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[180px]">
                          {client?.nomeFantasia || client?.razaoSocial || '—'}
                        </div>
                        {product?.name && (
                          <div className="ds-ink-muted text-[9.5px] text-slate-400 truncate max-w-[180px]">
                            {product.name}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <div className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                          {s.horsePlate || '—'}
                        </div>
                        {s.vehicleSetType && (
                          <div className="ds-ink-muted text-[9.5px] text-slate-400">
                            {s.vehicleSetType}
                          </div>
                        )}
                      </td>
                      <td className="ds-ink-primary px-3 py-1.5 whitespace-nowrap text-right font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                        {tonnage > 0
                          ? `${tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t`
                          : '—'}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <span className="inline-flex px-2 py-0.5 rounded-full text-[9.5px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800">
                          {s.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Rodapé Institucional & Auditoria Atua */}
      <footer className="driver-sheet-card ds-surface-subtle bg-slate-50/90 dark:bg-slate-800/70 rounded-xl border border-slate-200/90 dark:border-slate-700/80 px-4 py-2.5 print:px-3.5 print:py-2 space-y-1">
        {(driver.codigoAtua || driver.atuaSituation || driver.atuaUpdatedAt || driver.atuaImportedAt) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] print:text-[9.5px] ds-ink-secondary text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5">
              {driver.atuaSituation && (
                <span>
                  <strong className="ds-ink-primary">Situação Atua:</strong> {driver.atuaSituation}
                </span>
              )}
              {driver.atuaDataExpiry && (
                <span>
                  <strong className="ds-ink-primary">Vcto. Dados Atua:</strong>{' '}
                  {formatDateBr(driver.atuaDataExpiry)}
                </span>
              )}
              {driver.atuaRegisteredBy && (
                <span>
                  <strong className="ds-ink-primary">Cadastrado no Atua por:</strong>{' '}
                  {driver.atuaRegisteredBy}
                </span>
              )}
              {driver.atuaUpdatedBy && (
                <span>
                  <strong className="ds-ink-primary">Atualizado por:</strong> {driver.atuaUpdatedBy}
                </span>
              )}
            </div>
            {driver.atuaImportedAt && (
              <span className="ds-ink-muted font-mono text-[9.5px] text-slate-500">
                Sincronizado em {formatDateBr(driver.atuaImportedAt)}
              </span>
            )}
          </div>
        )}

        <div className="pt-1 border-t border-slate-200/70 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2 text-[9.5px] ds-ink-muted text-slate-400">
          <span className="font-semibold uppercase tracking-wider">
            Transcunha Logística · Documento Cadastral de Uso Corporativo
          </span>
          <span className="font-mono tabular-nums">
            Emitido em {emittedAtLabel} · Ref. {driver.id}
          </span>
        </div>
      </footer>
    </div>
  );
};

export default DriverCorporateSheet;
