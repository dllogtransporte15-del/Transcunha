import React, { useState, useMemo } from 'react';
import Header from '../components/Header';
import type {
  Contract,
  ContractType,
  ContractCadenceType,
  ContractStatus,
  Cargo,
  Shipment,
  Client,
  Product,
  ExpedidorRecebedor,
  User,
  ProfilePermissions,
} from '../types';
import { can, isDemoUser } from '../auth';
import { calculateContractMetrics, getTodayDateKey } from '../utils/contractStorage';
import {
  FileText,
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  Check,
  ArrowUpRight,
  ArrowDownLeft,
  Gauge,
  Truck,
  Weight,
  Package,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  RotateCcw,
} from 'lucide-react';

interface ContractsPageProps {
  contracts: Contract[];
  onSaveContract: (
    contract: Contract | Omit<Contract, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void> | void;
  onDeleteContract: (id: string) => Promise<void> | void;
  cargos: Cargo[];
  shipments: Shipment[];
  clients: Client[];
  products: Product[];
  locations: ExpedidorRecebedor[];
  currentUser: User | null;
  profilePermissions: ProfilePermissions;
}

const MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDateBr(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function formatShortDateBr(isoDate: string): string {
  const [, m, d] = isoDate.split('-');
  if (!m || !d) return isoDate;
  return `${d}/${m}`;
}

function getWeekdayShort(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(y, m - 1, d);
  return WEEKDAY_LABELS[dt.getDay()] || '';
}

function buildDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function ContractsPage({
  contracts = [],
  onSaveContract,
  onDeleteContract,
  cargos = [],
  shipments = [],
  clients = [],
  products = [],
  locations = [],
  currentUser,
  profilePermissions,
}: ContractsPageProps) {
  const isDemo = isDemoUser(currentUser);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ContractType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ContractStatus>('Ativo');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<Contract | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [type, setType] = useState<ContractType>('origem');
  const [locationId, setLocationId] = useState('');
  const [locationName, setLocationName] = useState('');
  const [clientId, setClientId] = useState('');
  const [productId, setProductId] = useState('');
  const [totalVolume, setTotalVolume] = useState('');
  const [hasDailyCadence, setHasDailyCadence] = useState(false);
  const [dailyCadenceType, setDailyCadenceType] = useState<ContractCadenceType>('vehicles');
  const [dailyCadenceValue, setDailyCadenceValue] = useState('');
  const [dailyCadenceSchedule, setDailyCadenceSchedule] = useState<Record<string, number>>({});
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState<ContractStatus>('Ativo');
  const [notes, setNotes] = useState('');

  // Calendar navigation state
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth());
  const todayKey = getTodayDateKey();

  const canCreate = isDemo || can('create', currentUser, 'contracts', profilePermissions) || can('create', currentUser, 'loads', profilePermissions);
  const canUpdate = isDemo || can('update', currentUser, 'contracts', profilePermissions) || can('update', currentUser, 'loads', profilePermissions);
  const canDelete = isDemo || can('delete', currentUser, 'contracts', profilePermissions) || can('delete', currentUser, 'loads', profilePermissions);

  const openNewModal = () => {
    const today = new Date();
    setEditingContract(null);
    setName('');
    setType('origem');
    setLocationId('');
    setLocationName('');
    setClientId('');
    setProductId('');
    setTotalVolume('');
    setHasDailyCadence(false);
    setDailyCadenceType('vehicles');
    setDailyCadenceValue('');
    setDailyCadenceSchedule({});
    setStartDate('');
    setEndDate('');
    setStatus('Ativo');
    setNotes('');
    setCalYear(today.getFullYear());
    setCalMonth(today.getMonth());
    setIsModalOpen(true);
  };

  const openEditModal = (contract: Contract) => {
    const today = new Date();
    setEditingContract(contract);
    setName(contract.name);
    setType(contract.type);
    setLocationId(contract.locationId || '');
    setLocationName(contract.locationName || '');
    setClientId(contract.clientId || '');
    setProductId(contract.productId || '');
    setTotalVolume(String(contract.totalVolume || ''));
    setHasDailyCadence(Boolean(contract.hasDailyCadence));
    setDailyCadenceType(contract.dailyCadenceType || 'vehicles');
    setDailyCadenceValue(contract.dailyCadenceValue != null ? String(contract.dailyCadenceValue) : '');
    setDailyCadenceSchedule(contract.dailyCadenceSchedule ? { ...contract.dailyCadenceSchedule } : {});
    setStartDate(contract.startDate || '');
    setEndDate(contract.endDate || '');
    setStatus(contract.status || 'Ativo');
    setNotes(contract.notes || '');

    const firstDate = contract.dailyCadenceSchedule
      ? Object.keys(contract.dailyCadenceSchedule).sort()[0]
      : contract.startDate;
    if (firstDate && /^\d{4}-\d{2}-\d{2}$/.test(firstDate)) {
      const [y, m] = firstDate.split('-').map(Number);
      setCalYear(y);
      setCalMonth(m - 1);
    } else {
      setCalYear(today.getFullYear());
      setCalMonth(today.getMonth());
    }
    setIsModalOpen(true);
  };

  const handleLocationChange = (val: string) => {
    setLocationName(val);
    const match = locations.find(l => l.name.toLowerCase().trim() === val.toLowerCase().trim());
    setLocationId(match ? match.id : '');
  };

  // Calendar helpers
  const defaultNewDayValue = useMemo(() => {
    const parsed = parseFloat(String(dailyCadenceValue).replace(',', '.'));
    if (!isNaN(parsed) && parsed > 0) return parsed;
    return dailyCadenceType === 'tonnage' ? 80 : 2;
  }, [dailyCadenceValue, dailyCadenceType]);

  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(calYear, calMonth, 1).getDay();
    const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateKey?: string }> = [];
    for (let i = 0; i < firstDayOfMonth; i++) {
      cells.push({ day: null });
    }
    for (let d = 1; d <= totalDays; d++) {
      cells.push({ day: d, dateKey: buildDateKey(calYear, calMonth, d) });
    }
    return cells;
  }, [calYear, calMonth]);

  const sortedScheduleEntries = useMemo(() => {
    return Object.entries(dailyCadenceSchedule)
      .map(([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [dailyCadenceSchedule]);

  const scheduledSum = useMemo(() => {
    return sortedScheduleEntries.reduce((acc, item) => acc + (Number(item.value) || 0), 0);
  }, [sortedScheduleEntries]);

  const toggleCalendarDay = (dateKey: string) => {
    setDailyCadenceSchedule(prev => {
      const next = { ...prev };
      if (next[dateKey] !== undefined) {
        delete next[dateKey];
      } else {
        next[dateKey] = defaultNewDayValue;
      }
      return next;
    });
  };

  const updateDayCadenceValue = (dateKey: string, rawVal: string) => {
    const num = parseFloat(rawVal.replace(',', '.'));
    setDailyCadenceSchedule(prev => ({
      ...prev,
      [dateKey]: isNaN(num) || num < 0 ? 0 : num,
    }));
  };

  const removeDayCadence = (dateKey: string) => {
    setDailyCadenceSchedule(prev => {
      const next = { ...prev };
      delete next[dateKey];
      return next;
    });
  };

  const selectWeekdaysOfCurrentMonth = () => {
    const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
    setDailyCadenceSchedule(prev => {
      const next = { ...prev };
      for (let d = 1; d <= totalDays; d++) {
        const dt = new Date(calYear, calMonth, d);
        const dow = dt.getDay();
        const key = buildDateKey(calYear, calMonth, d);
        if (dow >= 1 && dow <= 5 && key >= todayKey) {
          if (next[key] === undefined) {
            next[key] = defaultNewDayValue;
          }
        }
      }
      return next;
    });
  };

  const applyDefaultToAllSelected = () => {
    setDailyCadenceSchedule(prev => {
      const next: Record<string, number> = {};
      for (const key of Object.keys(prev)) {
        next[key] = defaultNewDayValue;
      }
      return next;
    });
  };

  const handlePrevMonth = () => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear(y => y - 1);
    } else {
      setCalMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear(y => y + 1);
    } else {
      setCalMonth(m => m + 1);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedVol = parseFloat(String(totalVolume).replace(',', '.'));
    if (!name.trim()) {
      alert('Informe o nome ou número do contrato.');
      return;
    }
    if (isNaN(parsedVol) || parsedVol <= 0) {
      alert('Informe o saldo total em toneladas (maior que zero).');
      return;
    }

    const cleanedSchedule: Record<string, number> = {};
    if (hasDailyCadence) {
      for (const [k, v] of Object.entries(dailyCadenceSchedule)) {
        if (Number(v) > 0) {
          cleanedSchedule[k] = Number(v);
        }
      }
    }

    const parsedDefaultCadence = parseFloat(String(dailyCadenceValue).replace(',', '.'));
    const hasValidDefault = !isNaN(parsedDefaultCadence) && parsedDefaultCadence > 0;
    const hasScheduleDays = Object.keys(cleanedSchedule).length > 0;

    if (hasDailyCadence && !hasValidDefault && !hasScheduleDays) {
      alert('Selecione ao menos um dia no calendário ou informe uma meta diária padrão.');
      return;
    }

    const payload = {
      name: name.trim(),
      type,
      locationId: locationId || undefined,
      locationName: locationName.trim() || undefined,
      clientId: clientId || undefined,
      productId: productId || undefined,
      totalVolume: parsedVol,
      hasDailyCadence,
      dailyCadenceType: hasDailyCadence ? dailyCadenceType : undefined,
      dailyCadenceValue: hasDailyCadence && hasValidDefault ? parsedDefaultCadence : undefined,
      dailyCadenceSchedule: hasDailyCadence && hasScheduleDays ? cleanedSchedule : undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      status,
      notes: notes.trim() || undefined,
    };

    if (editingContract) {
      await onSaveContract({ ...editingContract, ...payload });
    } else {
      await onSaveContract(payload);
    }

    setIsModalOpen(false);
  };

  const handleDelete = async (contract: Contract) => {
    if (confirm(`Deseja realmente excluir o contrato "${contract.name}"?`)) {
      await onDeleteContract(contract.id);
    }
  };

  const contractsWithMetrics = useMemo(() => {
    return contracts.map(c => ({
      contract: c,
      metrics: calculateContractMetrics(c, cargos, shipments),
    }));
  }, [contracts, cargos, shipments]);

  const filteredContracts = useMemo(() => {
    return contractsWithMetrics.filter(({ contract }) => {
      if (typeFilter !== 'all' && contract.type !== typeFilter) return false;
      if (statusFilter !== 'all' && contract.status !== statusFilter) return false;
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase().trim();
        const clientName = clients.find(c => c.id === contract.clientId)?.nomeFantasia?.toLowerCase() || '';
        const prodName = products.find(p => p.id === contract.productId)?.name?.toLowerCase() || '';
        return (
          contract.name.toLowerCase().includes(term) ||
          (contract.locationName || '').toLowerCase().includes(term) ||
          clientName.includes(term) ||
          prodName.includes(term)
        );
      }
      return true;
    });
  }, [contractsWithMetrics, typeFilter, statusFilter, searchTerm, clients, products]);

  const kpis = useMemo(() => {
    const active = contractsWithMetrics.filter(x => x.contract.status === 'Ativo');
    const origemCount = active.filter(x => x.contract.type === 'origem').length;
    const destinoCount = active.filter(x => x.contract.type === 'destino').length;
    const totalRemaining = active.reduce((acc, x) => acc + x.metrics.remainingVolume, 0);
    const cadenceActive = active.filter(x => x.contract.hasDailyCadence && x.metrics.cadenceTarget > 0);
    const cadenceMet = cadenceActive.filter(x => x.metrics.isCadenceMet).length;
    return {
      activeCount: active.length,
      origemCount,
      destinoCount,
      totalRemaining,
      cadenceTotal: cadenceActive.length,
      cadenceMet,
    };
  }, [contractsWithMetrics]);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 dark:bg-gray-900 text-slate-900 dark:text-gray-100">
      <Header title="Contratos (Saldo & Cadência)" />

      <main className="flex-1 p-4 sm:p-6 max-w-7xl mx-auto w-full space-y-5">
        {/* Banner Superior */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-3 bg-blue-50 dark:bg-blue-950/60 rounded-xl text-blue-600 dark:text-blue-400 border border-blue-200/50 dark:border-blue-800/50">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                Gestão de Contratos de Origem e Destino
              </h2>
              <p className="text-xs text-slate-500 dark:text-gray-400">
                Controle saldo total em toneladas e cadência diária personalizada no calendário (veículos/dia ou toneladas/dia).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {canCreate && (
              <button
                type="button"
                onClick={openNewModal}
                className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Novo Contrato</span>
              </button>
            )}
          </div>
        </div>

        {/* KPIs Resumo */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-400">Contratos Ativos</p>
            <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{kpis.activeCount}</p>
            <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-0.5">
              {kpis.origemCount} Origem · {kpis.destinoCount} Destino
            </p>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-400">Saldo Disponível (Ativos)</p>
            <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              {kpis.totalRemaining.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
            </p>
            <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-0.5">Somatório restante</p>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-400">Cadência Diária (Hoje)</p>
            <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
              {kpis.cadenceMet} / {kpis.cadenceTotal}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-0.5">Metas de hoje cumpridas</p>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 p-4">
            <p className="text-[11px] font-bold uppercase text-slate-400">Total Cadastrado</p>
            <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{contracts.length}</p>
            <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-0.5">Todos os status</p>
          </div>
        </div>

        {/* Barra de Filtros */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white dark:bg-gray-800 p-4 rounded-xl border border-slate-200 dark:border-gray-700">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por contrato, expedidor/recebedor, cliente ou produto..."
              className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-gray-700/60 border border-slate-200 dark:border-gray-600 rounded-lg text-xs outline-none focus:border-blue-500 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-gray-700 p-0.5 text-xs font-bold">
              {(['all', 'origem', 'destino'] as const).map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTypeFilter(opt)}
                  className={`px-3 py-1.5 rounded-md transition-all cursor-pointer ${
                    typeFilter === opt
                      ? 'bg-white dark:bg-gray-800 text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-gray-300'
                  }`}
                >
                  {opt === 'all' ? 'Todos' : opt === 'origem' ? 'Origem (Expedidor)' : 'Destino (Recebedor)'}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-1.5 bg-slate-50 dark:bg-gray-700 border border-slate-200 dark:border-gray-600 rounded-lg text-xs font-bold dark:text-white outline-none"
            >
              <option value="all">Todos os Status</option>
              <option value="Ativo">Ativo</option>
              <option value="Pausado">Pausado</option>
              <option value="Concluído">Concluído</option>
              <option value="Cancelado">Cancelado</option>
            </select>
          </div>
        </div>

        {/* Lista de Contratos */}
        {filteredContracts.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-dashed border-slate-300 dark:border-gray-700 p-12 text-center space-y-2">
            <FileText className="w-10 h-10 text-slate-300 dark:text-gray-600 mx-auto" />
            <p className="text-sm font-bold text-slate-700 dark:text-gray-300">Nenhum contrato encontrado</p>
            <p className="text-xs text-slate-500 dark:text-gray-400">
              Cadastre um contrato de Origem ou Destino para acompanhar o saldo global e a cadência diária das cargas vinculadas.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredContracts.map(({ contract, metrics }) => {
              const clientObj = clients.find(c => c.id === contract.clientId);
              const productObj = products.find(p => p.id === contract.productId);
              const isOrigem = contract.type === 'origem';
              const isOverLimit = metrics.consumedVolume > contract.totalVolume;
              const unitShort = contract.dailyCadenceType === 'tonnage' ? 't' : 'veíc';

              return (
                <div
                  key={contract.id}
                  className="bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-blue-300 dark:hover:border-blue-700 transition-colors"
                >
                  {/* Cabeçalho do Card */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                            isOrigem
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                          }`}
                        >
                          {isOrigem ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownLeft className="w-3 h-3" />}
                          {isOrigem ? 'Origem · Expedidor' : 'Destino · Recebedor'}
                        </span>

                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            contract.status === 'Ativo'
                              ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                              : contract.status === 'Concluído'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-300'
                          }`}
                        >
                          {contract.status}
                        </span>
                      </div>

                      <h3 className="text-base font-black text-slate-900 dark:text-white truncate">
                        {contract.name}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-gray-400">
                        {contract.locationName && (
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-gray-300">
                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                            {contract.locationName}
                          </span>
                        )}
                        {clientObj && <span>Cliente: <strong>{clientObj.nomeFantasia}</strong></span>}
                        {productObj && (
                          <span className="inline-flex items-center gap-1">
                            <Package className="w-3.5 h-3.5 text-slate-400" />
                            {productObj.name}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {canUpdate && (
                        <button
                          type="button"
                          onClick={() => openEditModal(contract)}
                          className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer"
                          title="Editar contrato"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDelete(contract)}
                          className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                          title="Excluir contrato"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Barra de Saldo Global (3 Cores: Entregue / Carregado / Para Carregar) */}
                  <div className="bg-slate-50 dark:bg-gray-900/50 rounded-xl p-3.5 space-y-2 border border-slate-100 dark:border-gray-700/60">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-600 dark:text-gray-300">Saldo do Contrato</span>
                      <span className={`font-black ${isOverLimit ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
                        {metrics.consumedVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t /{' '}
                        {contract.totalVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t ({metrics.percentUsed}%)
                      </span>
                    </div>

                    {(() => {
                      const totalPct = metrics.deliveredPercent + metrics.loadedPercent + metrics.scheduledPercent;
                      const scale = totalPct > 100 ? 100 / totalPct : 1;
                      return (
                        <div className="w-full h-3 bg-slate-200 dark:bg-gray-700 rounded-full overflow-hidden flex">
                          {metrics.deliveredPercent > 0 && (
                            <div
                              className="h-full bg-emerald-500 transition-all"
                              style={{ width: `${metrics.deliveredPercent * scale}%` }}
                              title={`Entregue / Descarregado: ${metrics.deliveredVolume.toLocaleString('pt-BR')} t`}
                            />
                          )}
                          {metrics.loadedPercent > 0 && (
                            <div
                              className="h-full bg-blue-500 transition-all"
                              style={{ width: `${metrics.loadedPercent * scale}%` }}
                              title={`Carregado / Em Trânsito: ${metrics.loadedVolume.toLocaleString('pt-BR')} t`}
                            />
                          )}
                          {metrics.scheduledPercent > 0 && (
                            <div
                              className="h-full bg-amber-400 transition-all"
                              style={{ width: `${metrics.scheduledPercent * scale}%` }}
                              title={`Para Carregar (Ordem): ${metrics.scheduledVolume.toLocaleString('pt-BR')} t`}
                            />
                          )}
                        </div>
                      );
                    })()}

                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] font-bold">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        ● Entregue: {metrics.deliveredVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </span>
                      <span className="text-blue-600 dark:text-blue-400">
                        ● Carregado: {metrics.loadedVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </span>
                      <span className="text-amber-600 dark:text-amber-400">
                        ● Para Carregar: {metrics.scheduledVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-gray-400 pt-1 border-t border-slate-200/50 dark:border-gray-700/50">
                      <span>
                        Saldo Restante:{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {metrics.remainingVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t
                        </strong>
                      </span>
                      <span>
                        <strong>{metrics.linkedCargos.length}</strong> carga(s) ·{' '}
                        <strong>{metrics.linkedShipmentsCount}</strong> embarque(s)
                      </span>
                    </div>
                  </div>

                  {/* Cadência Diária */}
                  {contract.hasDailyCadence ? (
                    <div className="bg-indigo-50/70 dark:bg-indigo-950/30 rounded-xl p-3.5 border border-indigo-200/70 dark:border-indigo-800/50 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-indigo-800 dark:text-indigo-300">
                          {contract.dailyCadenceType === 'tonnage' ? (
                            <Weight className="w-3.5 h-3.5" />
                          ) : (
                            <Truck className="w-3.5 h-3.5" />
                          )}
                          Cadência Diária (Hoje)
                        </span>
                        {metrics.cadenceTarget > 0 ? (
                          <span className="inline-flex items-center gap-1 font-black text-indigo-900 dark:text-indigo-200">
                            {metrics.isCadenceMet ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                            )}
                            {metrics.cadenceCurrent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} /{' '}
                            {metrics.cadenceTarget.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}{' '}
                            {contract.dailyCadenceType === 'tonnage' ? 't' : 'veículos'}
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-indigo-500 dark:text-indigo-400">
                            Sem meta programada para hoje
                          </span>
                        )}
                      </div>

                      {metrics.cadenceTarget > 0 && (
                        <div className="w-full h-2 bg-indigo-100 dark:bg-indigo-900/50 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              metrics.isCadenceMet ? 'bg-emerald-500' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${Math.min(100, metrics.cadencePercent)}%` }}
                          />
                        </div>
                      )}

                      {metrics.upcomingCadence.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-indigo-200/50 dark:border-indigo-800/40">
                          <span className="text-[10px] font-bold uppercase text-indigo-500 dark:text-indigo-400 inline-flex items-center gap-1 mr-0.5">
                            <CalendarDays className="w-3 h-3" />
                            Agenda:
                          </span>
                          {metrics.upcomingCadence.map(item => (
                            <span
                              key={item.date}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                item.date === todayKey
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-white dark:bg-gray-800 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700'
                              }`}
                            >
                              {formatShortDateBr(item.date)}: {item.value.toLocaleString('pt-BR')} {unitShort}
                            </span>
                          ))}
                          {metrics.scheduledDaysCount > metrics.upcomingCadence.length && (
                            <span className="text-[10px] font-semibold text-indigo-500 dark:text-indigo-400">
                              +{metrics.scheduledDaysCount - metrics.upcomingCadence.length} dias
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-400 dark:text-gray-500 flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5" />
                      <span>Sem cadência diária obrigatória configurada</span>
                    </div>
                  )}

                  {/* Cargas Vinculadas */}
                  {metrics.linkedCargos.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-gray-700/60">
                      <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Cargas:</span>
                      {metrics.linkedCargos.slice(0, 8).map(c => (
                        <span
                          key={c.id}
                          className="px-2 py-0.5 bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200 rounded-md text-[10px] font-bold"
                          title={`${c.origin} → ${c.destination}`}
                        >
                          #{c.sequenceId}
                        </span>
                      ))}
                      {metrics.linkedCargos.length > 8 && (
                        <span className="text-[10px] font-bold text-slate-400">
                          +{metrics.linkedCargos.length - 8}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Modal Moderno de Cadastro / Edição de Contrato */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3 sm:p-5">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Cabeçalho do Modal */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-slate-50 via-white to-blue-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-blue-950/30 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-sm">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                    {editingContract ? 'Editar Contrato' : 'Novo Contrato'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Defina saldo em toneladas, vínculos e a agenda de cadência diária por data.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Corpo do Modal (2 Colunas em Desktop) */}
            <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 overflow-y-auto p-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* COLUNA ESQUERDA: Dados do Contrato */}
                  <div className="lg:col-span-6 space-y-4">
                    {/* Tipo de Contrato */}
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                        Tipo do Contrato *
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setType('origem')}
                          className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                            type === 'origem'
                              ? 'border-amber-500 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 shadow-xs'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <div className={`p-2 rounded-lg shrink-0 ${type === 'origem' ? 'bg-amber-500 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}`}>
                            <ArrowUpRight className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black truncate">Origem (Expedidor)</p>
                            <p className="text-[11px] opacity-75 truncate">Ponto de carregamento</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setType('destino')}
                          className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer flex items-center gap-3 ${
                            type === 'destino'
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200 shadow-xs'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <div className={`p-2 rounded-lg shrink-0 ${type === 'destino' ? 'bg-emerald-500 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}`}>
                            <ArrowDownLeft className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-black truncate">Destino (Recebedor)</p>
                            <p className="text-[11px] opacity-75 truncate">Recebedor / Destinatário</p>
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Nome e Saldo Total (alinhados) */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Nome / Nº do Contrato *
                        </label>
                        <input
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Ex: CTR-2026-001 Fazenda Esperança"
                          className="w-full h-10 px-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Saldo Total (t) *
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={totalVolume}
                            onChange={(e) => setTotalVolume(e.target.value)}
                            placeholder="Ex: 5000"
                            className="w-full h-10 pl-3.5 pr-10 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold dark:text-white outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400">
                            ton
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Expedidor / Recebedor vinculado */}
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                        {type === 'origem' ? 'Expedidor / Local de Origem' : 'Recebedor / Destinatário'}
                      </label>
                      <div className="relative">
                        <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          list="contracts-locations-datalist"
                          value={locationName}
                          onChange={(e) => handleLocationChange(e.target.value)}
                          placeholder="Selecione ou digite o local..."
                          className="w-full h-10 pl-9 pr-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                        />
                      </div>
                      <datalist id="contracts-locations-datalist">
                        {locations.map(loc => (
                          <option key={loc.id} value={loc.name} />
                        ))}
                      </datalist>
                    </div>

                    {/* Cliente e Produto */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Cliente (Opcional)
                        </label>
                        <select
                          value={clientId}
                          onChange={(e) => setClientId(e.target.value)}
                          className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500"
                        >
                          <option value="">Todos / Não vinculado</option>
                          {clients.map(c => (
                            <option key={c.id} value={c.id}>
                              {c.nomeFantasia || c.razaoSocial}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Produto (Opcional)
                        </label>
                        <select
                          value={productId}
                          onChange={(e) => setProductId(e.target.value)}
                          className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500"
                        >
                          <option value="">Todos / Não vinculado</option>
                          {products.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Vigência & Status */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Início
                        </label>
                        <input
                          type="date"
                          value={startDate}
                          onChange={(e) => setStartDate(e.target.value)}
                          className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Término
                        </label>
                        <input
                          type="date"
                          value={endDate}
                          onChange={(e) => setEndDate(e.target.value)}
                          className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium dark:text-white outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                          Status
                        </label>
                        <select
                          value={status}
                          onChange={(e) => setStatus(e.target.value as ContractStatus)}
                          className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold dark:text-white outline-none focus:border-blue-500"
                        >
                          <option value="Ativo">Ativo</option>
                          <option value="Pausado">Pausado</option>
                          <option value="Concluído">Concluído</option>
                          <option value="Cancelado">Cancelado</option>
                        </select>
                      </div>
                    </div>

                    {/* Observações */}
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                        Observações
                      </label>
                      <textarea
                        rows={3}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Regras adicionais, janelas de carregamento/descarga..."
                        className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-xs dark:text-white outline-none focus:border-blue-500 resize-none"
                      />
                    </div>
                  </div>

                  {/* COLUNA DIREITA: Cadência Diária & Calendário Interativo */}
                  <div className="lg:col-span-6 flex flex-col">
                    <div className="flex-1 rounded-2xl border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 sm:p-5 flex flex-col gap-4">
                      {/* Header + Switch */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="p-2 bg-indigo-600/15 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 rounded-xl">
                            <CalendarDays className="w-5 h-5" />
                          </div>
                          <div>
                            <p className="text-xs font-black text-slate-900 dark:text-white">
                              Programação de Cadência Diária
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Selecione os dias no calendário e defina a meta de cada dia.
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={hasDailyCadence}
                          onClick={() => setHasDailyCadence(v => !v)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                            hasDailyCadence ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                              hasDailyCadence ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {!hasDailyCadence ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 border border-dashed border-indigo-300/60 dark:border-indigo-700/50 rounded-xl bg-white/50 dark:bg-slate-900/30 space-y-2">
                          <Gauge className="w-8 h-8 text-indigo-400/70" />
                          <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                            Cadência diária desativada
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
                            Ative o botão acima para escolher no calendário exatamente quais dias terão meta e quantos veículos ou toneladas em cada dia.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3.5 flex-1 flex flex-col">
                          {/* Unidade da Cadência + Meta Padrão */}
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            <div className="sm:col-span-7">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mb-1">
                                Medir Cadência Por
                              </label>
                              <div className="grid grid-cols-2 bg-white dark:bg-slate-800 p-1 rounded-xl border border-indigo-200 dark:border-indigo-800/60">
                                <button
                                  type="button"
                                  onClick={() => setDailyCadenceType('vehicles')}
                                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                    dailyCadenceType === 'vehicles'
                                      ? 'bg-indigo-600 text-white shadow-xs'
                                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  <Truck className="w-3.5 h-3.5" />
                                  Veículos/dia
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDailyCadenceType('tonnage')}
                                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                    dailyCadenceType === 'tonnage'
                                      ? 'bg-indigo-600 text-white shadow-xs'
                                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  <Weight className="w-3.5 h-3.5" />
                                  Toneladas/dia
                                </button>
                              </div>
                            </div>

                            <div className="sm:col-span-5">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mb-1">
                                Valor Padrão ao Clicar
                              </label>
                              <div className="relative">
                                <input
                                  type="number"
                                  step={dailyCadenceType === 'vehicles' ? '1' : '0.5'}
                                  min="0"
                                  value={dailyCadenceValue}
                                  onChange={(e) => setDailyCadenceValue(e.target.value)}
                                  placeholder={dailyCadenceType === 'vehicles' ? 'Ex: 2' : 'Ex: 80'}
                                  className="w-full h-9 pl-3 pr-10 bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-800/60 rounded-xl text-xs font-bold dark:text-white outline-none focus:border-indigo-500"
                                />
                                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">
                                  {dailyCadenceType === 'vehicles' ? 'veíc' : 'ton'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Calendário Interativo */}
                          <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-indigo-200/80 dark:border-slate-700 p-3 space-y-2.5">
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                onClick={handlePrevMonth}
                                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                <ChevronLeft className="w-4 h-4" />
                              </button>
                              <span className="text-xs font-black text-slate-900 dark:text-white">
                                {MONTH_NAMES[calMonth]} {calYear}
                              </span>
                              <button
                                type="button"
                                onClick={handleNextMonth}
                                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                <ChevronRight className="w-4 h-4" />
                              </button>
                            </div>

                            {/* Ações rápidas do calendário */}
                            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                              <button
                                type="button"
                                onClick={selectWeekdaysOfCurrentMonth}
                                className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/60 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Sparkles className="w-3 h-3" />
                                Dias úteis do mês
                              </button>
                              {sortedScheduleEntries.length > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={applyDefaultToAllSelected}
                                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                                  >
                                    Aplicar padrão ({defaultNewDayValue})
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDailyCadenceSchedule({})}
                                    className="px-2 py-1 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Limpar
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Cabeçalho dos dias da semana */}
                            <div className="grid grid-cols-7 gap-1 text-center">
                              {WEEKDAY_LABELS.map(wd => (
                                <div key={wd} className="text-[10px] font-bold uppercase text-slate-400 py-0.5">
                                  {wd}
                                </div>
                              ))}
                            </div>

                            {/* Células do mês */}
                            <div className="grid grid-cols-7 gap-1">
                              {calendarDays.map((cell, idx) => {
                                if (!cell.day || !cell.dateKey) {
                                  return <div key={`empty-${idx}`} className="h-10" />;
                                }
                                const val = dailyCadenceSchedule[cell.dateKey];
                                const isSelected = val !== undefined;
                                const isToday = cell.dateKey === todayKey;

                                return (
                                  <button
                                    key={cell.dateKey}
                                    type="button"
                                    onClick={() => toggleCalendarDay(cell.dateKey!)}
                                    className={`h-10 rounded-lg border flex flex-col items-center justify-center transition-all cursor-pointer ${
                                      isSelected
                                        ? 'bg-indigo-600 border-indigo-500 text-white shadow-xs'
                                        : isToday
                                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                                          : 'bg-slate-50/70 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-700/70 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                                    }`}
                                  >
                                    <span className="text-[11px] font-bold leading-none">{cell.day}</span>
                                    {isSelected && (
                                      <span className="text-[9px] font-black opacity-95 mt-0.5 leading-none">
                                        {val}{dailyCadenceType === 'tonnage' ? 't' : 'v'}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Lista editável dia a dia */}
                          <div className="bg-white dark:bg-slate-900/90 rounded-xl border border-indigo-200/80 dark:border-slate-700 p-3 flex-1 flex flex-col min-h-[120px]">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Cadência Específica por Dia ({sortedScheduleEntries.length} selecionado{sortedScheduleEntries.length === 1 ? '' : 's'})
                              </span>
                              {sortedScheduleEntries.length > 0 && (
                                <span className="text-[10px] font-black text-indigo-600 dark:text-indigo-400">
                                  Total: {scheduledSum.toLocaleString('pt-BR')} {dailyCadenceType === 'tonnage' ? 't' : 'veículos'}
                                </span>
                              )}
                            </div>

                            {sortedScheduleEntries.length === 0 ? (
                              <p className="text-[11px] text-slate-400 dark:text-slate-500 my-auto text-center py-3">
                                Clique nos dias do calendário acima para estipular valores individuais (ex: amanhã {dailyCadenceType === 'tonnage' ? '80t' : '2 veíc'}, depois {dailyCadenceType === 'tonnage' ? '120t' : '3 veíc'}).
                              </p>
                            ) : (
                              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                                {sortedScheduleEntries.map(({ date, value }) => (
                                  <div
                                    key={date}
                                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-[10px] font-black uppercase">
                                        {getWeekdayShort(date)}
                                      </span>
                                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                        {formatDateBr(date)}
                                      </span>
                                      {date === todayKey && (
                                        <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                                          Hoje
                                        </span>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <input
                                        type="number"
                                        step={dailyCadenceType === 'vehicles' ? '1' : '0.5'}
                                        min="0"
                                        value={value}
                                        onChange={(e) => updateDayCadenceValue(date, e.target.value)}
                                        className="w-20 h-7 px-2 text-right bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 rounded-lg text-xs font-black text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                                      />
                                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 w-9">
                                        {dailyCadenceType === 'tonnage' ? 'ton' : 'veíc'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => removeDayCadence(date)}
                                        className="p-1 text-slate-400 hover:text-red-500 rounded cursor-pointer"
                                        title="Remover dia"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Rodapé do Modal */}
              <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 shrink-0">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:block">
                  Os embarques de qualquer carga vinculada a este contrato abatem automaticamente do saldo e da cadência do dia.
                </p>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{editingContract ? 'Salvar Alterações' : 'Criar Contrato'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
