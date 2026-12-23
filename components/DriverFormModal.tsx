import React, { useState, useEffect, useMemo } from 'react';
import {
  History,
  User as UserIcon,
  MapPin,
  Truck,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Calendar,
  Package,
  Search,
  Phone,
  FileText,
  X,
  CheckCircle2,
} from 'lucide-react';
import type { Cargo, Client, Driver, Owner, Product, Shipment, ShipmentStatus, Vehicle } from '../types';
import { DriverClassification, VehicleBodyType, VehicleSetType } from '../types';
import { useToast } from '../hooks/useToast';
import { autoFormatInput } from '../utils/formatters';
import { deriveVehicleTypeLabel, matchDriverShipments } from '../utils/atuaDriversImportParser';
import { getShipmentCte } from '../utils';

export type DriverFormTab = 'pessoal' | 'endereco' | 'veiculo' | 'viagens';

interface DriverFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (driver: Driver | Omit<Driver, 'id'>) => void;
  driverToEdit: Driver | null;
  owners: Owner[];
  vehicles?: Vehicle[];
  shipments?: Shipment[];
  cargos?: Cargo[];
  clients?: Client[];
  products?: Product[];
  initialTab?: DriverFormTab;
  onShowHistory?: (driver: Driver) => void;
}

const formatDateBr = (val?: string): string => {
  if (!val) return '—';
  const iso = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(val);
  if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');
  return val;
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

const DriverFormModal: React.FC<DriverFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  driverToEdit,
  owners,
  vehicles = [],
  shipments = [],
  cargos = [],
  clients = [],
  products = [],
  initialTab = 'pessoal',
}) => {
  const { showToast } = useToast();

  const getInitialState = (): Omit<Driver, 'id'> => ({
    name: '',
    cpf: '',
    cnh: '',
    phone: '',
    classification: DriverClassification.Terceiro,
    ownerId: undefined,
    active: true,
    restrictionReason: '',
  });

  const [driver, setDriver] = useState<Omit<Driver, 'id'>>(getInitialState());
  const [activeTab, setActiveTab] = useState<DriverFormTab>(initialTab);
  const [tripSearch, setTripSearch] = useState('');
  const [tripStatusFilter, setTripStatusFilter] = useState<string>('ALL');

  const isOwnerRelevant = useMemo(() => {
    return driver.classification !== DriverClassification.Terceiro;
  }, [driver.classification]);

  useEffect(() => {
    if (isOpen) {
      setDriver(driverToEdit ? { ...driverToEdit } : getInitialState());
      setActiveTab(initialTab || 'pessoal');
      setTripSearch('');
      setTripStatusFilter('ALL');
    }
  }, [driverToEdit, isOpen, initialTab]);

  // Cruzamento completo das viagens do motorista (por CPF normalizado, placa ou nome)
  const tripSummary = useMemo(() => {
    if (!driver.cpf && !driver.name && !driverToEdit?.id) {
      return {
        shipments: [],
        tripCount: 0,
        totalTonnage: 0,
        totalDriverFreight: 0,
        usedPlates: [],
        usedSetTypes: [],
        usedBodyTypes: [],
      };
    }
    return matchDriverShipments(
      {
        id: driverToEdit?.id,
        cpf: driver.cpf,
        name: driver.name,
        vehiclePlate: driver.vehiclePlate,
      },
      shipments,
      vehicles
    );
  }, [driver.cpf, driver.name, driver.vehiclePlate, driverToEdit?.id, shipments, vehicles]);

  const linkedFleetVehicles = useMemo(() => {
    const plates = new Set<string>(tripSummary.usedPlates);
    if (driver.vehiclePlate) plates.add(driver.vehiclePlate.toUpperCase().replace(/[^A-Z0-9]/g, ''));
    return vehicles.filter(v => {
      if (driverToEdit?.id && v.driverId === driverToEdit.id) return true;
      const pk = (v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      return pk && plates.has(pk);
    });
  }, [vehicles, driverToEdit?.id, driver.vehiclePlate, tripSummary.usedPlates]);

  const cargoMap = useMemo(() => new Map(cargos.map(c => [c.id, c])), [cargos]);
  const clientMap = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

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

  const tripStatuses = useMemo(
    () => Array.from(new Set(tripSummary.shipments.map(s => s.status))).sort(),
    [tripSummary.shipments]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    const checked = (e.target as HTMLInputElement).checked;

    setDriver(prev => {
      let nextVal: any = type === 'checkbox' ? checked : value;
      if (type !== 'checkbox' && ['name', 'cpf', 'cnh', 'phone', 'secondaryPhone'].includes(name)) {
        nextVal = autoFormatInput(name === 'secondaryPhone' ? 'phone' : name, value);
      }
      if (name === 'vehicleAxles') {
        const parsed = parseInt(value, 10);
        nextVal = isNaN(parsed) ? undefined : parsed;
      }
      if (name === 'vehiclePlate') {
        nextVal = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      }

      const newState: any = { ...prev, [name]: nextVal };

      if (name === 'classification' && value === DriverClassification.Terceiro) {
        newState.ownerId = undefined;
      }
      if (name === 'vehicleBrand' || name === 'vehicleModel' || name === 'vehicleAxles') {
        const autoLabel = deriveVehicleTypeLabel(
          newState.vehicleBrand,
          newState.vehicleModel,
          newState.vehicleAxles
        );
        if (autoLabel) newState.vehicleTypeLabel = autoLabel;
      }
      return newState;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!driver.name.trim() || !driver.cpf.trim()) {
      showToast('Nome Completo e CPF são obrigatórios.', 'warning');
      setActiveTab('pessoal');
      return;
    }
    if (isOwnerRelevant && !driver.ownerId) {
      showToast('Para esta classificação, o campo Proprietário é obrigatório.', 'warning');
      setActiveTab('veiculo');
      return;
    }
    if (driverToEdit) {
      onSave({
        ...driver,
        id: driverToEdit.id,
      });
    } else {
      onSave(driver);
    }
  };

  const fullAddressQuery = useMemo(() => {
    const parts = [
      driver.address,
      driver.neighborhood,
      driver.city,
      driver.state,
      driver.cep,
      'Brasil',
    ].filter(Boolean);
    return parts.join(', ');
  }, [driver.address, driver.neighborhood, driver.city, driver.state, driver.cep]);

  const googleMapsUrl = fullAddressQuery
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddressQuery)}`
    : undefined;

  const formatWhatsAppLink = (phone?: string) => {
    if (!phone) return '#';
    const digits = phone.replace(/\D/g, '');
    if (!digits) return '#';
    return digits.startsWith('55') && digits.length > 11
      ? `https://wa.me/${digits}`
      : `https://wa.me/55${digits}`;
  };

  const cnhExpired = isDateExpired(driver.cnhExpirationDate);
  const cnhExpiringSoon = isDateExpiringSoon(driver.cnhExpirationDate, 30);

  const getStatusColor = (status: ShipmentStatus) => {
    if (status === 'Finalizado') return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300';
    if (status === 'Cancelado') return 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300';
    return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300';
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex justify-center items-center p-3 sm:p-4">
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/70 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {driverToEdit ? driver.name || 'Editar Motorista' : 'Novo Motorista'}
              </h2>
              {driverToEdit && (
                <span className="text-xs font-mono font-bold px-2.5 py-0.5 bg-blue-50 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300 rounded-md border border-blue-200 dark:border-blue-800">
                  {driverToEdit.id}
                </span>
              )}
              {driver.codigoAtua && (
                <span className="text-xs font-mono font-bold px-2.5 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300 rounded-md border border-indigo-200 dark:border-indigo-800">
                  Atua #{driver.codigoAtua}
                </span>
              )}
              {driver.atuaRiskStatus && (
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                    driver.atuaRiskStatus.toUpperCase().includes('HABILIT')
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                  }`}
                >
                  GR Atua: {driver.atuaRiskStatus}
                </span>
              )}
              {cnhExpired && (
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> CNH Vencida
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-gray-500 dark:text-gray-400">
              {driver.cpf && <span className="font-mono">CPF: {driver.cpf}</span>}
              {(driver.city || driver.state) && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                  {[driver.city, driver.state].filter(Boolean).join(' / ')}
                </span>
              )}
              {driver.vehiclePlate && (
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-purple-600 dark:text-purple-400">
                  <Truck className="w-3.5 h-3.5" />
                  {driver.vehiclePlate}
                  {driver.vehicleSetType ? ` · ${driver.vehicleSetType}` : ''}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-gray-500 hover:bg-gray-200 dark:hover:bg-gray-700 dark:text-gray-400 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 pt-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('pessoal')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === 'pessoal'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/30'
                : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            <UserIcon className="w-4 h-4" />
            Dados Pessoais & CNH
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('endereco')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === 'endereco'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30'
                : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            <MapPin className="w-4 h-4" />
            Endereço & Localização
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('veiculo')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === 'veiculo'
                ? 'border-purple-600 text-purple-600 dark:text-purple-400 bg-purple-50/50 dark:bg-purple-950/30'
                : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            <Truck className="w-4 h-4" />
            Veículo, Conjunto & Proprietário
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('viagens')}
            className={`px-4 py-2.5 text-xs sm:text-sm font-bold rounded-t-xl border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === 'viagens'
                ? 'border-amber-600 text-amber-600 dark:text-amber-400 bg-amber-50/50 dark:bg-amber-950/30'
                : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
            }`}
          >
            <History className="w-4 h-4" />
            Histórico de Viagens
            <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
              {tripSummary.tripCount}
            </span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* TAB 1: DADOS PESSOAIS & CNH */}
            {activeTab === 'pessoal' && (
              <div className="space-y-6">
                {/* Identificação */}
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-1.5">
                    <UserIcon className="w-4 h-4 text-indigo-500" /> Identificação & Documentos
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nome Completo *
                      </label>
                      <input
                        name="name"
                        value={driver.name}
                        onChange={handleChange}
                        placeholder="Nome completo do motorista"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        CPF *
                      </label>
                      <input
                        name="cpf"
                        value={driver.cpf}
                        onChange={handleChange}
                        placeholder="000.000.000-00"
                        className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Código Atua
                      </label>
                      <input
                        name="codigoAtua"
                        value={driver.codigoAtua || ''}
                        onChange={handleChange}
                        placeholder="Ex: 5624"
                        className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">RG</label>
                      <input
                        name="rg"
                        value={driver.rg || ''}
                        onChange={handleChange}
                        placeholder="Nº do RG"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Órgão Exp. / UF RG
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          name="rgIssuer"
                          value={driver.rgIssuer || ''}
                          onChange={handleChange}
                          placeholder="SSP"
                          className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        />
                        <input
                          name="rgState"
                          value={driver.rgState || ''}
                          onChange={handleChange}
                          placeholder="UF"
                          maxLength={2}
                          className="p-2.5 w-full text-sm uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Data de Nascimento
                      </label>
                      <input
                        type="date"
                        name="birthDate"
                        value={driver.birthDate || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        PIS / INSS
                      </label>
                      <input
                        name="inss"
                        value={driver.inss || ''}
                        onChange={handleChange}
                        placeholder="Nº INSS / PIS"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Naturalidade
                      </label>
                      <input
                        name="birthplace"
                        value={driver.birthplace || ''}
                        onChange={handleChange}
                        placeholder="Cidade / UF de nascimento"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nome da Mãe
                      </label>
                      <input
                        name="motherName"
                        value={driver.motherName || ''}
                        onChange={handleChange}
                        placeholder="Nome completo da mãe"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nome do Pai
                      </label>
                      <input
                        name="fatherName"
                        value={driver.fatherName || ''}
                        onChange={handleChange}
                        placeholder="Nome completo do pai"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Contato */}
                <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-1.5">
                    <Phone className="w-4 h-4 text-emerald-500" /> Contato & WhatsApp
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                          Celular / Telefone Principal
                        </label>
                        {driver.phone && (
                          <a
                            href={formatWhatsAppLink(driver.phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-bold text-emerald-600 hover:underline flex items-center gap-1"
                          >
                            Abrir WhatsApp <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <input
                        name="phone"
                        value={driver.phone}
                        onChange={handleChange}
                        placeholder="(00) 00000-0000"
                        className="p-2.5 w-full text-sm border rounded-lg bg-white dark:bg-gray-900 dark:border-gray-600 dark:text-white"
                      />
                      <label className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                        <input
                          type="checkbox"
                          name="isWhatsapp"
                          checked={!!driver.isWhatsapp}
                          onChange={handleChange}
                          className="rounded border-gray-300 text-emerald-600"
                        />
                        Este número possui WhatsApp
                      </label>
                    </div>

                    <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 space-y-2">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300">
                        Telefone Secundário / Residencial
                      </label>
                      <input
                        name="secondaryPhone"
                        value={driver.secondaryPhone || ''}
                        onChange={handleChange}
                        placeholder="(00) 0000-0000"
                        className="p-2.5 w-full text-sm border rounded-lg bg-white dark:bg-gray-900 dark:border-gray-600 dark:text-white"
                      />
                      <label className="inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                        <input
                          type="checkbox"
                          name="secondaryIsWhatsapp"
                          checked={!!driver.secondaryIsWhatsapp}
                          onChange={handleChange}
                          className="rounded border-gray-300 text-emerald-600"
                        />
                        WhatsApp no número secundário
                      </label>
                    </div>
                  </div>
                </div>

                {/* CNH Completa */}
                <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-blue-500" /> Carteira Nacional de Habilitação (CNH)
                    </h3>
                    {cnhExpired && (
                      <span className="text-xs font-bold text-red-600 dark:text-red-400">
                        Atenção: CNH vencida em {formatDateBr(driver.cnhExpirationDate)}
                      </span>
                    )}
                    {cnhExpiringSoon && (
                      <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                        Atenção: CNH vence em {formatDateBr(driver.cnhExpirationDate)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nº Registro CNH
                      </label>
                      <input
                        name="cnh"
                        value={driver.cnh}
                        onChange={handleChange}
                        placeholder="00000000000"
                        className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Categoria
                      </label>
                      <input
                        name="cnhCategory"
                        value={driver.cnhCategory || ''}
                        onChange={handleChange}
                        placeholder="AE / E / D"
                        className="p-2.5 w-full text-sm uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Validade CNH
                      </label>
                      <input
                        type="date"
                        name="cnhExpirationDate"
                        value={driver.cnhExpirationDate || ''}
                        onChange={handleChange}
                        className={`p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:text-white ${
                          cnhExpired
                            ? 'border-red-500 bg-red-50/40 dark:border-red-500'
                            : 'dark:border-gray-600'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        1ª Habilitação
                      </label>
                      <input
                        type="date"
                        name="cnhFirstDate"
                        value={driver.cnhFirstDate || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Emissão CNH
                      </label>
                      <input
                        type="date"
                        name="cnhIssueDate"
                        value={driver.cnhIssueDate || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        RENACH
                      </label>
                      <input
                        name="cnhRenach"
                        value={driver.cnhRenach || ''}
                        onChange={handleChange}
                        placeholder="Ex: SP011018619"
                        className="p-2.5 w-full text-sm font-mono uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nº Documento CNH
                      </label>
                      <input
                        name="cnhDocumentNumber"
                        value={driver.cnhDocumentNumber || ''}
                        onChange={handleChange}
                        placeholder="Nº Espelho"
                        className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Cód. Segurança
                      </label>
                      <input
                        name="cnhSecurityCode"
                        value={driver.cnhSecurityCode || ''}
                        onChange={handleChange}
                        placeholder="Código segurança"
                        className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Situação, Classificação & Status GR Atua */}
                <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-amber-500" /> Classificação, Risco & Situação
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Classificação
                      </label>
                      <select
                        name="classification"
                        value={driver.classification}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      >
                        {Object.values(DriverClassification).map(c => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Situação Atua
                      </label>
                      <input
                        name="atuaSituation"
                        value={driver.atuaSituation || ''}
                        onChange={handleChange}
                        placeholder="Ex: Normal"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Status Risco GR (Atua)
                      </label>
                      <input
                        name="atuaRiskStatus"
                        value={driver.atuaRiskStatus || ''}
                        onChange={handleChange}
                        placeholder="Habilitado / Vencido"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Vcto. Dados Atua
                      </label>
                      <input
                        type="date"
                        name="atuaDataExpiry"
                        value={driver.atuaDataExpiry || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="mt-4 flex items-center space-x-2 p-3 bg-gray-50 dark:bg-gray-800/70 rounded-xl border border-gray-200 dark:border-gray-700">
                    <input
                      type="checkbox"
                      name="active"
                      id="active"
                      checked={driver.active}
                      onChange={handleChange}
                      className="h-4 w-4 text-primary focus:ring-primary border-gray-300 rounded"
                    />
                    <label htmlFor="active" className="text-sm font-semibold text-gray-700 dark:text-gray-200">
                      Motorista Ativo para Carregamento no Transcunha
                    </label>
                  </div>

                  {!driver.active && (
                    <div className="mt-3">
                      <label className="block text-xs font-semibold text-red-600 dark:text-red-400 mb-1">
                        Motivo da Restrição *
                      </label>
                      <textarea
                        name="restrictionReason"
                        value={driver.restrictionReason || ''}
                        onChange={handleChange}
                        placeholder="Informe o motivo da desativação/restrição..."
                        className="p-2.5 w-full text-sm border border-red-300 rounded-lg dark:bg-gray-800 dark:border-red-700 dark:text-white h-20"
                        required
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: ENDEREÇO & LOCALIZAÇÃO */}
            {activeTab === 'endereco' && (
              <div className="space-y-5">
                <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <MapPin className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-300">
                        Localização Residencial / Base do Motorista
                      </p>
                      <p className="text-base font-bold text-gray-900 dark:text-white mt-0.5">
                        {driver.city || driver.state
                          ? `${driver.city || 'Cidade não informada'}${driver.state ? ` / ${driver.state}` : ''}`
                          : 'Endereço ainda não informado'}
                      </p>
                      <p className="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
                        {[driver.address, driver.addressComplement, driver.neighborhood, driver.cep ? `CEP ${driver.cep}` : '']
                          .filter(Boolean)
                          .join(' · ') || 'Preencha os campos abaixo ou importe pelo relatório do Atua.'}
                      </p>
                    </div>
                  </div>
                  {googleMapsUrl && (driver.address || driver.city) && (
                    <a
                      href={googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-colors"
                    >
                      <MapPin className="w-4 h-4" />
                      Abrir no Google Maps
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="sm:col-span-2 lg:col-span-3">
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      Logradouro / Endereço Completo
                    </label>
                    <input
                      name="address"
                      value={driver.address || ''}
                      onChange={handleChange}
                      placeholder="Ex: RUA JOSE AGA 53"
                      className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">CEP</label>
                    <input
                      name="cep"
                      value={driver.cep || ''}
                      onChange={handleChange}
                      placeholder="00000-000"
                      className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      Complemento
                    </label>
                    <input
                      name="addressComplement"
                      value={driver.addressComplement || ''}
                      onChange={handleChange}
                      placeholder="Casa, Apto, Quadra..."
                      className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Bairro</label>
                    <input
                      name="neighborhood"
                      value={driver.neighborhood || ''}
                      onChange={handleChange}
                      placeholder="Bairro / Setor"
                      className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Cidade</label>
                    <input
                      name="city"
                      value={driver.city || ''}
                      onChange={handleChange}
                      placeholder="Cidade"
                      className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">UF</label>
                    <input
                      name="state"
                      value={driver.state || ''}
                      onChange={handleChange}
                      placeholder="SP / MG / GO..."
                      maxLength={2}
                      className="p-2.5 w-full text-sm uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: VEÍCULO, CONJUNTO & PROPRIETÁRIO */}
            {activeTab === 'veiculo' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-purple-500" /> Veículo Principal, Conjunto & Tipo de Carroceria
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Placa do Cavalo / Veículo
                      </label>
                      <input
                        name="vehiclePlate"
                        value={driver.vehiclePlate || ''}
                        onChange={handleChange}
                        placeholder="Ex: FGL9J03"
                        maxLength={8}
                        className="p-2.5 w-full text-sm font-mono font-bold uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Marca</label>
                      <input
                        name="vehicleBrand"
                        value={driver.vehicleBrand || ''}
                        onChange={handleChange}
                        placeholder="VOLVO, SCANIA, MB..."
                        className="p-2.5 w-full text-sm uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Modelo</label>
                      <input
                        name="vehicleModel"
                        value={driver.vehicleModel || ''}
                        onChange={handleChange}
                        placeholder="Ex: FH 460 6X2T"
                        className="p-2.5 w-full text-sm uppercase border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Qtd. Eixos (Cavalo)
                      </label>
                      <input
                        type="number"
                        min={2}
                        max={9}
                        name="vehicleAxles"
                        value={driver.vehicleAxles ?? ''}
                        onChange={handleChange}
                        placeholder="2, 3, 4"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Tipo de Veículo (Tração / Configuração)
                      </label>
                      <input
                        name="vehicleTypeLabel"
                        value={driver.vehicleTypeLabel || ''}
                        onChange={handleChange}
                        placeholder="Ex: Cavalo 6x2 (3 eixos)"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Conjunto Carregado
                      </label>
                      <select
                        name="vehicleSetType"
                        value={driver.vehicleSetType || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      >
                        <option value="">Selecione o conjunto...</option>
                        {Object.values(VehicleSetType).map(st => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Tipo de Carroceria
                      </label>
                      <select
                        name="vehicleBodyType"
                        value={driver.vehicleBodyType || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      >
                        <option value="">Selecione a carroceria...</option>
                        {Object.values(VehicleBodyType).map(bt => (
                          <option key={bt} value={bt}>
                            {bt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Proprietário */}
                <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
                    Proprietário do Veículo
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Proprietário Cadastrado no Transcunha {isOwnerRelevant ? '*' : '(Opcional)'}
                      </label>
                      <select
                        name="ownerId"
                        value={driver.ownerId || ''}
                        onChange={handleChange}
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        required={isOwnerRelevant}
                      >
                        <option value="">Nenhum proprietário vinculado</option>
                        {owners.map(o => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Nome do Proprietário (Atua)
                      </label>
                      <input
                        name="ownerName"
                        value={driver.ownerName || ''}
                        onChange={handleChange}
                        placeholder="Razão Social ou Nome do Proprietário"
                        className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Cód. Proprietário Atua / Vínculo
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          name="ownerAtuaCode"
                          value={driver.ownerAtuaCode || ''}
                          onChange={handleChange}
                          placeholder="Cód. Atua"
                          className="p-2.5 w-full text-sm font-mono border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        />
                        <input
                          name="ownerVehicleRelation"
                          value={driver.ownerVehicleRelation || ''}
                          onChange={handleChange}
                          placeholder="Terceiro"
                          className="p-2.5 w-full text-sm border rounded-lg dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Histórico de Veículos / Conjuntos detectados nos embarques e na frota */}
                <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                  <h3 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
                    Veículos & Conjuntos já utilizados por este Motorista
                  </h3>
                  {tripSummary.usedPlates.length === 0 && linkedFleetVehicles.length === 0 ? (
                    <p className="text-xs text-gray-500 dark:text-gray-400 p-4 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-dashed border-gray-300 dark:border-gray-700">
                      Nenhum veículo adicional encontrado na frota ou nos embarques registrados para este motorista.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {Array.from(
                        new Set([
                          ...tripSummary.usedPlates,
                          ...linkedFleetVehicles.map(v => (v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '')),
                        ])
                      )
                        .filter(Boolean)
                        .map(plate => {
                          const fleetVeh = linkedFleetVehicles.find(
                            v => (v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === plate
                          );
                          const tripsWithPlate = tripSummary.shipments.filter(
                            s => (s.horsePlate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === plate
                          );
                          const setUsed =
                            tripsWithPlate[0]?.vehicleSetType || fleetVeh?.setType || driver.vehicleSetType;
                          const bodyUsed = fleetVeh?.bodyType || driver.vehicleBodyType;

                          return (
                            <div
                              key={plate}
                              className="p-3 rounded-xl bg-purple-50/50 dark:bg-purple-950/25 border border-purple-200 dark:border-purple-800/60 flex items-center justify-between gap-2"
                            >
                              <div>
                                <div className="font-mono font-black text-sm text-purple-800 dark:text-purple-300">
                                  {plate}
                                </div>
                                <div className="text-[11px] text-gray-600 dark:text-gray-300">
                                  {setUsed || 'Conjunto não informado'}
                                  {bodyUsed ? ` · ${bodyUsed}` : ''}
                                </div>
                                <div className="text-[10px] text-gray-500 dark:text-gray-400">
                                  {tripsWithPlate.length > 0
                                    ? `${tripsWithPlate.length} viagem(ns) registrada(s)`
                                    : 'Cadastrado na Frota / Atua'}
                                </div>
                              </div>
                              {driver.vehiclePlate !== plate && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDriver(prev => ({
                                      ...prev,
                                      vehiclePlate: plate,
                                      vehicleSetType: setUsed || prev.vehicleSetType,
                                      vehicleBodyType: bodyUsed || prev.vehicleBodyType,
                                    }))
                                  }
                                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-purple-600 text-white hover:bg-purple-700"
                                >
                                  Usar Principal
                                </button>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: HISTÓRICO DE VIAGENS INTEGRADO NO CADASTRO */}
            {activeTab === 'viagens' && (
              <div className="space-y-4">
                {/* Summary KPIs */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                    <span className="text-[11px] font-bold uppercase text-amber-700 dark:text-amber-300">
                      Total de Viagens
                    </span>
                    <p className="text-2xl font-black text-gray-900 dark:text-white mt-0.5">
                      {tripSummary.tripCount}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60">
                    <span className="text-[11px] font-bold uppercase text-blue-700 dark:text-blue-300">
                      Tonelagem Total
                    </span>
                    <p className="text-2xl font-black text-blue-700 dark:text-blue-300 mt-0.5">
                      {tripSummary.totalTonnage.toFixed(2)} <span className="text-xs font-normal">ton</span>
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                    <span className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                      Frete Total (Motorista)
                    </span>
                    <p className="text-xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                      R$ {tripSummary.totalDriverFreight.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60">
                    <span className="text-[11px] font-bold uppercase text-purple-700 dark:text-purple-300">
                      Último Veículo / Conjunto
                    </span>
                    <p className="text-sm font-black font-mono text-purple-700 dark:text-purple-300 mt-1">
                      {tripSummary.lastVehiclePlate || driver.vehiclePlate || '—'}
                    </p>
                    <p className="text-[11px] text-gray-600 dark:text-gray-300 truncate">
                      {tripSummary.lastVehicleSetType || driver.vehicleSetType || 'Conjunto não informado'}
                    </p>
                  </div>
                </div>

                {/* Filter bar */}
                {tripSummary.tripCount > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={tripSearch}
                        onChange={e => setTripSearch(e.target.value)}
                        placeholder="Filtrar viagens por CT-e, carga, cliente, cidade, placa ou conjunto..."
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                      />
                    </div>
                    <select
                      value={tripStatusFilter}
                      onChange={e => setTripStatusFilter(e.target.value)}
                      className="px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200"
                    >
                      <option value="ALL">Todos os status ({tripSummary.tripCount})</option>
                      {tripStatuses.map(st => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Trips Table */}
                {filteredTrips.length === 0 ? (
                  <div className="py-12 text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-800/30">
                    <History className="w-10 h-10 text-gray-400 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-gray-600 dark:text-gray-300">
                      {tripSummary.tripCount === 0
                        ? 'Nenhuma viagem registrada no Transcunha para este motorista até o momento.'
                        : 'Nenhuma viagem corresponde ao filtro digitado.'}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      Assim que novos embarques forem cadastrados com este CPF ou placa, aparecerão automaticamente aqui.
                    </p>
                  </div>
                ) : (
                  <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                        <thead className="bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 uppercase font-bold">
                          <tr>
                            <th className="px-3 py-2.5 text-left">Data</th>
                            <th className="px-3 py-2.5 text-left">Carga / CT-e</th>
                            <th className="px-3 py-2.5 text-left">Cliente / Produto</th>
                            <th className="px-3 py-2.5 text-left">Rota (Origem → Destino)</th>
                            <th className="px-3 py-2.5 text-left">Placa / Conjunto</th>
                            <th className="px-3 py-2.5 text-left">Peso</th>
                            <th className="px-3 py-2.5 text-left">Status</th>
                            <th className="px-3 py-2.5 text-right">Frete Mot.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
                          {filteredTrips.map(shipment => {
                            const cargo = cargoMap.get(shipment.cargoId);
                            const client = cargo ? clientMap.get(cargo.clientId) : undefined;
                            const product = cargo ? productMap.get(cargo.productId) : undefined;
                            const cte = getShipmentCte(shipment);

                            return (
                              <tr key={shipment.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5 font-semibold text-gray-700 dark:text-gray-200">
                                    <Calendar className="w-3.5 h-3.5 text-gray-400" />
                                    {formatDateBr(shipment.scheduledDate)}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-black text-blue-600 dark:text-blue-400">
                                    #{cargo?.sequenceId || '---'}
                                  </div>
                                  {cte && (
                                    <div className="text-[10px] font-mono text-gray-500 dark:text-gray-400">
                                      CT-e {cte}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-semibold text-gray-800 dark:text-gray-200 max-w-[160px] truncate" title={client?.nomeFantasia || client?.razaoSocial}>
                                    {client?.nomeFantasia || client?.razaoSocial || '—'}
                                  </div>
                                  <div className="text-[10px] text-gray-500 dark:text-gray-400">
                                    {product?.name || '—'}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                                    {cargo?.origin || '—'}
                                  </div>
                                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                                    → {cargo?.destination || '—'}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <div className="font-mono font-bold text-purple-700 dark:text-purple-300">
                                    {shipment.horsePlate || '—'}
                                  </div>
                                  <div className="text-[10px] text-gray-500 dark:text-gray-400">
                                    {shipment.vehicleSetType || '—'}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1 font-bold text-gray-700 dark:text-gray-200">
                                    <Package className="w-3 h-3 text-gray-400" />
                                    {Number(shipment.shipmentTonnage || 0).toFixed(2)} t
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${getStatusColor(shipment.status)}`}>
                                    {shipment.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-right font-bold text-gray-900 dark:text-white">
                                  R$ {Number(shipment.driverFreightValue || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/80 flex items-center justify-between gap-3">
            <div className="text-[11px] text-gray-500 dark:text-gray-400 hidden sm:block">
              {driver.atuaImportedAt && (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  Sincronizado com Atua em {formatDateBr(driver.atuaImportedAt)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="py-2 px-4 bg-gray-200 text-gray-800 rounded-xl hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 font-bold text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="py-2 px-5 bg-primary text-white rounded-xl hover:bg-primary-dark font-bold text-sm shadow-md"
              >
                Salvar Cadastro Completo
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DriverFormModal;
