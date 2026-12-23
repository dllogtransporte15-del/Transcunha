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
  Building2,
  Package,
  Calendar,
  Search,
  Navigation,
  ClipboardList,
} from 'lucide-react';
import type { Cargo, Client, Driver, Owner, Product, Shipment, ShipmentStatus, Vehicle } from '../types';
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
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        {label}
      </div>
      <div
        className={`mt-0.5 text-sm font-semibold break-words ${
          isEmpty
            ? 'text-slate-400 dark:text-slate-600 font-normal'
            : 'text-slate-900 dark:text-slate-100'
        } ${mono ? 'font-mono' : ''}`}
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
  const [tripStatusFilter, setTripStatusFilter] = useState<string>('ALL');
  const tripsSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusTrips && tripsSectionRef.current) {
      tripsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [driver.id, focusTrips]);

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
        vehicles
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

  const finishedTrips = useMemo(
    () => tripSummary.shipments.filter(s => s.status === 'Finalizado').length,
    [tripSummary.shipments]
  );
  const activeTrips = useMemo(
    () => tripSummary.shipments.filter(s => s.status !== 'Finalizado' && s.status !== 'Cancelado').length,
    [tripSummary.shipments]
  );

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

  const tripStatuses = useMemo(
    () => Array.from(new Set(tripSummary.shipments.map(s => s.status))).sort(),
    [tripSummary.shipments]
  );

  const filteredTrips = useMemo(() => {
    const q = tripSearch.trim().toLowerCase();
    return tripSummary.shipments.filter(s => {
      if (tripStatusFilter !== 'ALL' && s.status !== tripStatusFilter) return false;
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
        s.status || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tripSummary.shipments, tripSearch, tripStatusFilter, cargoMap, clientMap, productMap]);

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

  const getStatusBadgeClass = (status: ShipmentStatus) => {
    if (status === 'Finalizado') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800';
    }
    if (status === 'Cancelado') {
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800';
    }
    return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800';
  };

  return (
    <div className="max-w-6xl mx-auto pb-12 space-y-6">
      {/* Barra de Ações Superior (oculta na impressão) */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-800 px-5 py-3.5 rounded-xl border border-slate-200 dark:border-gray-700 shadow-sm">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-gray-700 dark:hover:bg-gray-600 rounded-lg transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Voltar para Motoristas
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {onShowActionHistory && (
            <button
              type="button"
              onClick={() => onShowActionHistory(driver)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-900/30 dark:hover:bg-amber-900/50 border border-amber-200 dark:border-amber-800 rounded-lg transition-colors cursor-pointer"
            >
              <ClipboardList className="w-4 h-4" />
              Log de Alterações
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white hover:bg-slate-50 dark:bg-gray-700 dark:hover:bg-gray-600 border border-slate-300 dark:border-gray-600 rounded-lg transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Imprimir / PDF
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(driver, 'pessoal')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-lg shadow-sm transition-colors cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
              Editar Cadastro
            </button>
          )}
        </div>
      </div>

      {/* Cabeçalho Institucional Corporativo */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden">
        {/* Faixa Superior Institucional */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-6 py-4 text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-indigo-300" />
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-indigo-300">
                Transcunha Logística · Prontuário Cadastral
              </div>
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-white">
                Ficha Cadastral do Motorista
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15 font-mono font-bold">
              {driver.id}
            </span>
            {driver.codigoAtua && (
              <span className="px-2.5 py-1 rounded-md bg-indigo-500/25 border border-indigo-400/30 font-mono font-bold text-indigo-100">
                ATUA #{driver.codigoAtua}
              </span>
            )}
            <span
              className={`px-2.5 py-1 rounded-full font-bold flex items-center gap-1 ${
                driver.active
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                  : 'bg-red-500/20 text-red-200 border border-red-400/30'
              }`}
            >
              {driver.active ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
              {driver.active ? 'Cadastro Ativo' : 'Cadastro Restrito'}
            </span>
          </div>
        </div>

        {/* Identificação Principal */}
        <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center text-xl font-black text-slate-700 dark:text-slate-100 shrink-0 tracking-tight">
              {getInitials(driver.name)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                  {driver.name}
                </h2>
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200 border border-slate-200 dark:border-gray-600">
                  {driver.classification}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono font-semibold">
                  <strong className="text-slate-400 font-sans mr-1">CPF:</strong>
                  {driver.cpf || '—'}
                </span>
                <span className="font-mono font-semibold">
                  <strong className="text-slate-400 font-sans mr-1">RG:</strong>
                  {driver.rg
                    ? `${driver.rg}${driver.rgIssuer ? ` (${driver.rgIssuer}${driver.rgState ? `/${driver.rgState}` : ''})` : ''}`
                    : '—'}
                </span>
                <span className="font-mono font-semibold">
                  <strong className="text-slate-400 font-sans mr-1">CNH:</strong>
                  {driver.cnh || '—'}
                  {driver.cnhCategory ? ` · Cat. ${driver.cnhCategory}` : ''}
                </span>
              </div>

              {(driver.city || driver.state || driver.address) && (
                <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {fullAddressParts.join(' · ')}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap md:flex-col items-start md:items-end gap-2 shrink-0">
            {driver.phone && (
              <a
                href={formatWhatsAppLink(driver.phone)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 text-xs font-bold transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                {driver.phone}
                {driver.isWhatsapp && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[10px]">
                    WhatsApp
                  </span>
                )}
              </a>
            )}
            {driver.atuaRiskStatus && (
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold border ${
                  driver.atuaRiskStatus.toUpperCase().includes('HABILIT')
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                GR Atua: {driver.atuaRiskStatus}
              </span>
            )}
          </div>
        </div>

        {!driver.active && driver.restrictionReason && (
          <div className="mx-6 mb-5 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <div>
              <strong className="uppercase tracking-wide">Motivo da Restrição:</strong>{' '}
              {driver.restrictionReason}
            </div>
          </div>
        )}
      </div>

      {/* KPIs Executivos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Viagens no Sistema
            </span>
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center">
              <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            </div>
          </div>
          <div className="mt-2 text-3xl font-black text-slate-900 dark:text-white tracking-tight">
            {tripSummary.tripCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {tripSummary.tripCount > 0
              ? `${finishedTrips} finalizada(s) · ${activeTrips} em andamento`
              : 'Nenhuma viagem registrada até o momento'}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Volume Transportado
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-900/30 flex items-center justify-center">
              <Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
          </div>
          <div className="mt-2 text-3xl font-black text-slate-900 dark:text-white tracking-tight">
            {tripSummary.totalTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
            <span className="text-sm font-bold text-slate-400 ml-1">t</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {tripSummary.lastTripDate
              ? `Última viagem em ${formatDateBr(tripSummary.lastTripDate)}`
              : 'Sem movimentação registrada'}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Veículo & Conjunto
            </span>
            <div className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-900/30 flex items-center justify-center">
              <Truck className="w-4 h-4 text-purple-600 dark:text-purple-400" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-black font-mono text-slate-900 dark:text-white tracking-tight">
            {primaryPlate || '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
            {[primarySet, primaryBody].filter(Boolean).join(' · ') ||
              [driver.vehicleBrand, driver.vehicleModel].filter(Boolean).join(' ') ||
              'Sem veículo vinculado'}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Validade da CNH
            </span>
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                cnhExpired
                  ? 'bg-red-50 dark:bg-red-900/30'
                  : cnhExpiringSoon
                  ? 'bg-amber-50 dark:bg-amber-900/30'
                  : 'bg-blue-50 dark:bg-blue-900/30'
              }`}
            >
              <Calendar
                className={`w-4 h-4 ${
                  cnhExpired
                    ? 'text-red-600 dark:text-red-400'
                    : cnhExpiringSoon
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-blue-600 dark:text-blue-400'
                }`}
              />
            </div>
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 dark:text-white tracking-tight">
            {formatDateBr(driver.cnhExpirationDate)}
          </div>
          <div className="mt-1 text-xs font-semibold">
            {cnhExpired ? (
              <span className="text-red-600 dark:text-red-400">Documento vencido</span>
            ) : cnhExpiringSoon ? (
              <span className="text-amber-600 dark:text-amber-400">Vence em menos de 30 dias</span>
            ) : driver.cnhExpirationDate ? (
              <span className="text-emerald-600 dark:text-emerald-400">Habilitação regular</span>
            ) : (
              <span className="text-slate-400 font-normal">Validade não informada</span>
            )}
          </div>
        </div>
      </div>

      {/* Blocos Corporativos de Dados (2 Colunas) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Seção 1: Dados Pessoais & Filiação */}
        <section className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <UserIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              1. Dados Pessoais & Documentos
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'pessoal')}
                className="print:hidden text-[11px] font-bold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <InfoField label="Nome Completo" value={driver.name} colSpan="sm:col-span-2" />
            <InfoField label="CPF" value={driver.cpf} mono />
            <InfoField label="PIS / INSS" value={driver.inss} mono />
            <InfoField label="RG" value={driver.rg} mono />
            <InfoField
              label="Órgão Expedidor / UF"
              value={
                driver.rgIssuer || driver.rgState
                  ? [driver.rgIssuer, driver.rgState].filter(Boolean).join(' / ')
                  : undefined
              }
            />
            <InfoField
              label="Emissão do RG"
              value={driver.rgIssueDate ? formatDateBr(driver.rgIssueDate) : undefined}
            />
            <InfoField
              label="Data de Nascimento"
              value={
                driver.birthDate
                  ? `${formatDateBr(driver.birthDate)}${age ? ` (${age} anos)` : ''}`
                  : undefined
              }
            />
            <InfoField label="Naturalidade" value={driver.birthplace} colSpan="sm:col-span-2" />
            <InfoField label="Nome da Mãe" value={driver.motherName} colSpan="sm:col-span-2" />
            <InfoField label="Nome do Pai" value={driver.fatherName} colSpan="sm:col-span-2" />
            <InfoField
              label="Telefone Principal"
              value={
                driver.phone ? (
                  <span className="inline-flex items-center gap-2">
                    <span>{driver.phone}</span>
                    {driver.isWhatsapp && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-bold">
                        WhatsApp
                      </span>
                    )}
                  </span>
                ) : undefined
              }
            />
            <InfoField
              label="Telefone Secundário"
              value={driver.secondaryPhone}
            />
          </div>
        </section>

        {/* Seção 2: Habilitação (CNH) */}
        <section className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              2. Carteira Nacional de Habilitação (CNH)
            </h3>
            {driver.cnhCategory && (
              <span className="px-2.5 py-0.5 rounded-md text-xs font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200">
                Categoria {driver.cnhCategory}
              </span>
            )}
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
            <InfoField label="Nº Registro CNH" value={driver.cnh} mono />
            <InfoField label="Categoria" value={driver.cnhCategory} />
            <InfoField label="Nº Documento CNH" value={driver.cnhDocumentNumber} mono />
            <InfoField label="RENACH" value={driver.cnhRenach} mono />
            <InfoField label="Código de Segurança" value={driver.cnhSecurityCode} mono />
            <InfoField
              label="1ª Habilitação"
              value={driver.cnhFirstDate ? formatDateBr(driver.cnhFirstDate) : undefined}
            />
            <InfoField
              label="Data de Emissão"
              value={driver.cnhIssueDate ? formatDateBr(driver.cnhIssueDate) : undefined}
            />
            <InfoField
              label="Data de Validade"
              value={
                driver.cnhExpirationDate ? (
                  <span
                    className={
                      cnhExpired
                        ? 'text-red-600 dark:text-red-400'
                        : cnhExpiringSoon
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }
                  >
                    {formatDateBr(driver.cnhExpirationDate)}
                  </span>
                ) : undefined
              }
            />
          </div>
          {driver.cnhAttachmentUrl && (
            <div className="px-5 py-3 border-t border-slate-100 dark:border-gray-700 bg-slate-50/50 dark:bg-gray-900/30">
              <a
                href={driver.cnhAttachmentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Visualizar CNH Anexada
              </a>
            </div>
          )}
        </section>

        {/* Seção 3: Endereço & Localização */}
        <section className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              3. Endereço & Localização
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'endereco')}
                className="print:hidden text-[11px] font-bold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
            <InfoField label="Logradouro / Endereço" value={driver.address} colSpan="sm:col-span-2" />
            <InfoField label="Complemento" value={driver.addressComplement} />
            <InfoField label="Bairro" value={driver.neighborhood} />
            <InfoField label="Cidade" value={driver.city} />
            <InfoField label="Estado (UF)" value={driver.state} />
            <InfoField label="CEP" value={driver.cep} mono />
            <InfoField
              label="Códigos Cidade / UF (Atua)"
              value={
                driver.atuaCityCode || driver.atuaStateCode
                  ? `${driver.atuaCityCode || '—'} / ${driver.atuaStateCode || '—'}`
                  : undefined
              }
              mono
            />
          </div>
          {googleMapsUrl && (
            <div className="print:hidden px-5 py-3 border-t border-slate-100 dark:border-gray-700 bg-slate-50/50 dark:bg-gray-900/30">
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-xs font-bold text-emerald-700 hover:text-emerald-900 dark:text-emerald-400"
              >
                <Navigation className="w-3.5 h-3.5" />
                Abrir Localização no Google Maps
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </section>

        {/* Seção 4: Veículo, Conjunto & Proprietário */}
        <section className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80 flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <Truck className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              4. Veículo, Conjunto & Proprietário
            </h3>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(driver, 'veiculo')}
                className="print:hidden text-[11px] font-bold text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 cursor-pointer"
              >
                Editar
              </button>
            )}
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
            <InfoField label="Placa Principal" value={primaryPlate} mono />
            <InfoField
              label="Marca / Modelo"
              value={[driver.vehicleBrand, driver.vehicleModel].filter(Boolean).join(' ') || undefined}
            />
            <InfoField label="Tipo de Veículo" value={driver.vehicleTypeLabel} />
            <InfoField
              label="Quantidade de Eixos"
              value={driver.vehicleAxles ? `${driver.vehicleAxles} eixo(s)` : undefined}
            />
            <InfoField label="Conjunto Carregado" value={primarySet} />
            <InfoField label="Tipo de Carroceria" value={primaryBody} />
            <InfoField label="Proprietário" value={resolvedOwnerName || undefined} colSpan="sm:col-span-2" />
            <InfoField label="Vínculo com o Veículo" value={driver.ownerVehicleRelation || driver.classification} />
            <InfoField label="Cód. Proprietário Atua" value={driver.ownerAtuaCode} mono />
          </div>

          {tripSummary.usedPlates.length > 0 && (
            <div className="px-5 py-3 border-t border-slate-100 dark:border-gray-700 bg-slate-50/50 dark:bg-gray-900/30">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Placas Operadas no Histórico ({tripSummary.usedPlates.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tripSummary.usedPlates.map(pl => (
                  <span
                    key={pl}
                    className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 border border-purple-200 dark:border-purple-800 font-mono text-xs font-bold"
                  >
                    {pl}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Seção 5: Resumo Operacional & Histórico de Viagens no Sistema */}
      <section
        ref={tripsSectionRef}
        className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-sm overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              5. Histórico de Viagens Realizadas no Sistema
              <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200">
                {tripSummary.tripCount} viagem(ns)
              </span>
            </h3>
            {topRoutes.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 font-medium">Principais rotas:</span>
                {topRoutes.map(([route, count]) => (
                  <span
                    key={route}
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white dark:bg-gray-700 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-gray-600"
                  >
                    {route} ({count}x)
                  </span>
                ))}
              </div>
            )}
          </div>

          {tripSummary.tripCount > 0 && (
            <div className="print:hidden flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={tripSearch}
                  onChange={e => setTripSearch(e.target.value)}
                  placeholder="Buscar CT-e, rota, cliente..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none w-52"
                />
              </div>
              <select
                value={tripStatusFilter}
                onChange={e => setTripStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-slate-800 dark:text-slate-100 outline-none"
              >
                <option value="ALL">Todos os status</option>
                {tripStatuses.map(st => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {tripSummary.tripCount === 0 ? (
          <div className="p-8 text-center">
            <History className="w-9 h-9 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              Nenhuma viagem registrada no sistema Transcunha para este motorista.
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Assim que novos embarques forem vinculados ao CPF {driver.cpf || 'do motorista'}, eles aparecerão automaticamente neste resumo.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-gray-700 text-xs">
              <thead className="bg-slate-50 dark:bg-gray-700/60">
                <tr>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Data
                  </th>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    CT-e / Carga
                  </th>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Rota (Origem → Destino)
                  </th>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Cliente / Produto
                  </th>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Veículo / Conjunto
                  </th>
                  <th className="px-4 py-2.5 text-right font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Peso
                  </th>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-300">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-gray-700/70">
                {filteredTrips.map(s => {
                  const cargo = cargoMap.get(s.cargoId);
                  const client = cargo ? clientMap.get(cargo.clientId) : undefined;
                  const product = cargo ? productMap.get(cargo.productId) : undefined;
                  const cte = getShipmentCte(s);
                  const tonnage = Number(s.loadedWeight || s.scheduledWeight || 0);

                  return (
                    <tr key={s.id} className="hover:bg-slate-50/80 dark:hover:bg-gray-700/40">
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-slate-700 dark:text-slate-200">
                        {formatDateBr(s.scheduledDate || s.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {cte ? `CT-e ${cte}` : s.id}
                        </div>
                        {cargo?.sequenceId && (
                          <div className="text-[10px] text-slate-400">Carga #{cargo.sequenceId}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                        {cargo ? (
                          <span className="font-medium">
                            {cargo.origin || '—'} <span className="text-slate-400">→</span> {cargo.destination || '—'}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[200px]">
                          {client?.nomeFantasia || client?.razaoSocial || '—'}
                        </div>
                        {product?.name && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[200px]">{product.name}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-bold text-purple-700 dark:text-purple-300">
                          {s.horsePlate || '—'}
                        </div>
                        {s.vehicleSetType && (
                          <div className="text-[10px] text-slate-400">{s.vehicleSetType}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right font-mono font-semibold text-slate-700 dark:text-slate-200">
                        {tonnage > 0 ? `${tonnage.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t` : '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${getStatusBadgeClass(
                            s.status
                          )}`}
                        >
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

      {/* Rodapé de Auditoria / Sincronização Atua */}
      {(driver.codigoAtua || driver.atuaSituation || driver.atuaUpdatedAt || driver.atuaImportedAt) && (
        <div className="bg-slate-50 dark:bg-gray-800/70 rounded-xl border border-slate-200 dark:border-gray-700 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {driver.atuaSituation && (
              <span>
                <strong>Situação Atua:</strong> {driver.atuaSituation}
              </span>
            )}
            {driver.atuaDataExpiry && (
              <span>
                <strong>Vcto. Dados Atua:</strong> {formatDateBr(driver.atuaDataExpiry)}
              </span>
            )}
            {driver.atuaRegisteredBy && (
              <span>
                <strong>Cadastrado no Atua por:</strong> {driver.atuaRegisteredBy}
              </span>
            )}
            {driver.atuaUpdatedBy && (
              <span>
                <strong>Atualizado por:</strong> {driver.atuaUpdatedBy}
              </span>
            )}
          </div>
          {driver.atuaImportedAt && (
            <span className="font-mono text-[10px]">
              Sincronizado em {formatDateBr(driver.atuaImportedAt)}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export default DriverCorporateSheet;
