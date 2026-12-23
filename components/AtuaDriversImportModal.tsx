import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  UserPlus,
  RefreshCw,
  CheckCircle2,
  Truck,
  MapPin,
  Search,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  History,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import type { Driver, Owner, Shipment, Vehicle } from '../types';
import {
  parseAtuaDriversSpreadsheetFile,
  type AtuaDriversParseResult,
} from '../utils/atuaDriversImportParser';
import {
  buildAtuaDriversSyncPlan,
  executeAtuaDriversSyncPlan,
  type AtuaDriverSyncItem,
  type AtuaDriversSyncExecutionResult,
  type AtuaDriversSyncOptions,
} from '../services/atuaDriversSyncService';

interface AtuaDriversImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingDrivers: Driver[];
  existingVehicles: Vehicle[];
  existingOwners: Owner[];
  shipments: Shipment[];
  onSyncComplete: (result: AtuaDriversSyncExecutionResult) => void;
}

type FilterTab = 'all' | 'create' | 'update' | 'withTrips' | 'withPlate' | 'unchanged';

const PAGE_SIZE = 40;

const CATEGORY_LABELS: Record<string, { label: string; color: string }> = {
  pessoal: { label: 'Pessoal', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' },
  cnh: { label: 'CNH', color: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300' },
  endereco: { label: 'Endereço', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' },
  veiculo: { label: 'Veículo', color: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300' },
  atua: { label: 'Atua / GR', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' },
};

const AtuaDriversImportModal: React.FC<AtuaDriversImportModalProps> = ({
  isOpen,
  onClose,
  existingDrivers,
  existingVehicles,
  existingOwners,
  shipments,
  onSyncComplete,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [parseResult, setParseResult] = useState<AtuaDriversParseResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);

  const [options, setOptions] = useState<AtuaDriversSyncOptions>({
    overwritePhoneIfPresent: false,
    overwriteCnhIfPresent: false,
    syncNewVehicles: true,
    syncNewOwners: false,
  });

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const [expandedCpfs, setExpandedCpfs] = useState<Record<string, boolean>>({});
  const [deselectedCpfs, setDeselectedCpfs] = useState<Record<string, boolean>>({});

  const [isExecuting, setIsExecuting] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; done: number; total: number } | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const syncPlan = useMemo(() => {
    if (!parseResult) return null;
    return buildAtuaDriversSyncPlan(
      parseResult.rows,
      existingDrivers,
      existingVehicles,
      existingOwners,
      shipments,
      options
    );
  }, [parseResult, existingDrivers, existingVehicles, existingOwners, shipments, options]);

  const filteredItems = useMemo(() => {
    if (!syncPlan) return [];
    const term = searchTerm.trim().toLowerCase();
    const termDigits = term.replace(/\D/g, '');

    return syncPlan.items.filter(item => {
      if (filterTab === 'create' && item.action !== 'create') return false;
      if (filterTab === 'update' && item.action !== 'update') return false;
      if (filterTab === 'unchanged' && item.action !== 'unchanged') return false;
      if (filterTab === 'withTrips' && item.tripSummary.tripCount === 0) return false;
      if (filterTab === 'withPlate' && !item.mergedDriver.vehiclePlate) return false;

      if (!term) return true;
      const d = item.mergedDriver;
      if (d.name.toLowerCase().includes(term)) return true;
      if (termDigits && item.cpfDigits.includes(termDigits)) return true;
      if ((d.vehiclePlate || '').toLowerCase().includes(term)) return true;
      if ((d.city || '').toLowerCase().includes(term)) return true;
      if ((d.state || '').toLowerCase().includes(term)) return true;
      if ((d.codigoAtua || '').toLowerCase().includes(term)) return true;
      if ((d.ownerName || '').toLowerCase().includes(term)) return true;
      return false;
    });
  }, [syncPlan, filterTab, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedItems = useMemo(
    () => filteredItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredItems, safePage]
  );

  const isItemSelected = (item: AtuaDriverSyncItem) => {
    if (item.action === 'unchanged' && !item.hasNewVehicleToCreate && !item.hasNewOwnerToCreate) {
      return false;
    }
    return !deselectedCpfs[item.cpfDigits];
  };

  const selectedItems = useMemo(() => {
    if (!syncPlan) return [];
    return syncPlan.items.filter(item => isItemSelected(item));
  }, [syncPlan, deselectedCpfs]);

  const selectedCounts = useMemo(() => {
    let creates = 0;
    let updates = 0;
    let newVehicles = 0;
    let newOwners = 0;
    for (const item of selectedItems) {
      if (item.action === 'create') creates++;
      else if (item.action === 'update') updates++;
      if (item.hasNewVehicleToCreate) newVehicles++;
      if (item.hasNewOwnerToCreate) newOwners++;
    }
    return { creates, updates, newVehicles, newOwners, total: creates + updates };
  }, [selectedItems]);

  const handleFileChange = async (file?: File | null) => {
    if (!file) return;
    setParseError(null);
    setExecError(null);
    setIsParsing(true);
    try {
      const parsed = await parseAtuaDriversSpreadsheetFile(file);
      setParseResult(parsed);
      setDeselectedCpfs({});
      setExpandedCpfs({});
      setFilterTab('all');
      setSearchTerm('');
      setPage(1);
    } catch (err: any) {
      console.error('[AtuaDriversImport] Erro ao ler planilha:', err);
      setParseError(err?.message || 'Não foi possível ler a planilha do Atua.');
      setParseResult(null);
    } finally {
      setIsParsing(false);
    }
  };

  const toggleSelectAllFiltered = () => {
    const actionable = filteredItems.filter(
      i => i.action !== 'unchanged' || i.hasNewVehicleToCreate || i.hasNewOwnerToCreate
    );
    const allSelected = actionable.every(i => !deselectedCpfs[i.cpfDigits]);
    setDeselectedCpfs(prev => {
      const next = { ...prev };
      for (const item of actionable) {
        if (allSelected) next[item.cpfDigits] = true;
        else delete next[item.cpfDigits];
      }
      return next;
    });
  };

  const handleConfirmSync = async () => {
    if (!syncPlan || selectedItems.length === 0) return;
    setIsExecuting(true);
    setExecError(null);
    setProgress({ stage: 'Preparando lotes de sincronização...', done: 0, total: selectedItems.length });
    try {
      const result = await executeAtuaDriversSyncPlan(
        selectedItems,
        {
          existingDrivers,
          existingVehicles,
          existingOwners,
          options,
        },
        (stage, done, total) => setProgress({ stage, done, total })
      );
      onSyncComplete(result);
      handleResetAndClose();
    } catch (err: any) {
      console.error('[AtuaDriversImport] Erro ao executar sincronização:', err);
      setExecError(err?.message || 'Erro ao gravar os motoristas no banco de dados.');
    } finally {
      setIsExecuting(false);
      setProgress(null);
    }
  };

  const handleResetAndClose = () => {
    if (isExecuting) return;
    setParseResult(null);
    setParseError(null);
    setExecError(null);
    setSearchTerm('');
    setPage(1);
    setExpandedCpfs({});
    setDeselectedCpfs({});
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60] flex justify-center items-center p-3 sm:p-4">
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-7xl max-h-[94vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gradient-to-r from-indigo-600/10 via-blue-600/5 to-transparent dark:from-indigo-500/15 dark:via-blue-500/5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                Importar & Sincronizar Motoristas do Atua
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                  Conciliação por CPF
                </span>
              </h2>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                CPFs já cadastrados recebem apenas os novos dados (sem duplicar e sem apagar nada). CPFs novos são cadastrados completos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            disabled={isExecuting}
            className="p-2 rounded-xl text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 dark:text-gray-400 transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Upload Zone */}
          {!parseResult ? (
            <div className="max-w-2xl mx-auto py-8">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleFileChange(f);
                }}
                className="border-2 border-dashed border-indigo-300 dark:border-indigo-700 hover:border-indigo-500 dark:hover:border-indigo-400 rounded-2xl p-10 text-center cursor-pointer transition-all bg-indigo-50/40 dark:bg-indigo-950/20 hover:bg-indigo-50/80 dark:hover:bg-indigo-950/35"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xls,.xlsx,.csv"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileChange(f);
                    e.target.value = '';
                  }}
                />
                {isParsing ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="w-12 h-12 text-indigo-600 animate-spin" />
                    <p className="text-base font-bold text-gray-800 dark:text-white">
                      Lendo planilha do Atua e cruzando com os embarques do Transcunha...
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <UploadCloud className="w-9 h-9" />
                    </div>
                    <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                      Clique para selecionar ou arraste o relatório do Atua
                    </h3>
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                      Aceita <strong>.xls</strong>, <strong>.xlsx</strong> ou <strong>.csv</strong> (ex: <code className="text-xs bg-gray-200/70 dark:bg-gray-800 px-1.5 py-0.5 rounded">rel_motorista_terceirizado_detalhado_*.xls</code>)
                    </p>
                    <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 text-left text-xs">
                      <div className="p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                        <p className="font-bold text-indigo-600 dark:text-indigo-400 mb-1">1. Cadastro Completo</p>
                        <p className="text-gray-600 dark:text-gray-300">CPF, RG, CNH completa, endereço, cidade/UF, WhatsApp, filiação e status GR.</p>
                      </div>
                      <div className="p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                        <p className="font-bold text-purple-600 dark:text-purple-400 mb-1">2. Veículo & Conjunto</p>
                        <p className="text-gray-600 dark:text-gray-300">Placa, marca, modelo, eixos e proprietário + conjunto/carroceria cruzados dos embarques.</p>
                      </div>
                      <div className="p-3 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                        <p className="font-bold text-emerald-600 dark:text-emerald-400 mb-1">3. Merge Seguro por CPF</p>
                        <p className="text-gray-600 dark:text-gray-300">Enriquece motoristas já cadastrados sem sobrescrever edições manuais e cria apenas os novos.</p>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {parseError && (
                <div className="mt-4 p-4 rounded-xl bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}
            </div>
          ) : syncPlan ? (
            <>
              {/* File banner + change file */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  <div className="text-sm">
                    <span className="font-bold text-gray-900 dark:text-white">{parseResult.fileName}</span>
                    <span className="text-gray-500 dark:text-gray-400 ml-2">
                      ({parseResult.rows.length} CPFs válidos
                      {parseResult.skippedInvalidCpf > 0 ? ` · ${parseResult.skippedInvalidCpf} ignorados sem CPF` : ''}
                      {parseResult.duplicateCpfsMerged > 0 ? ` · ${parseResult.duplicateCpfsMerged} duplicados mesclados` : ''})
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setParseResult(null);
                    setParseError(null);
                    setExecError(null);
                  }}
                  disabled={isExecuting}
                  className="text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                >
                  Trocar Arquivo
                </button>
              </div>

              {/* KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <button
                  type="button"
                  onClick={() => { setFilterTab('all'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'all'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-900/30 ring-1 ring-indigo-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-gray-500 dark:text-gray-400">Total Planilha</span>
                  <p className="text-2xl font-black text-gray-900 dark:text-white mt-0.5">{syncPlan.counts.total}</p>
                </button>

                <button
                  type="button"
                  onClick={() => { setFilterTab('create'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'create'
                      ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/30 ring-1 ring-emerald-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <UserPlus className="w-3.5 h-3.5" /> Novos CPFs
                  </span>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{syncPlan.counts.toCreate}</p>
                </button>

                <button
                  type="button"
                  onClick={() => { setFilterTab('update'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'update'
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-900/30 ring-1 ring-blue-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    <RefreshCw className="w-3.5 h-3.5" /> Enriquecer CPF
                  </span>
                  <p className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-0.5">{syncPlan.counts.toUpdate}</p>
                </button>

                <button
                  type="button"
                  onClick={() => { setFilterTab('withPlate'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'withPlate'
                      ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-900/30 ring-1 ring-purple-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-purple-600 dark:text-purple-400 flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5" /> Com Veículo
                  </span>
                  <p className="text-2xl font-black text-purple-600 dark:text-purple-400 mt-0.5">{syncPlan.counts.withPlate}</p>
                </button>

                <button
                  type="button"
                  onClick={() => { setFilterTab('withTrips'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'withTrips'
                      ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-900/30 ring-1 ring-amber-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-amber-600 dark:text-amber-400 flex items-center gap-1">
                    <History className="w-3.5 h-3.5" /> Com Viagens
                  </span>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-0.5">{syncPlan.counts.withTrips}</p>
                </button>

                <button
                  type="button"
                  onClick={() => { setFilterTab('unchanged'); setPage(1); }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    filterTab === 'unchanged'
                      ? 'border-gray-500 bg-gray-100 dark:bg-gray-700 ring-1 ring-gray-500'
                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase text-gray-500 dark:text-gray-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Sincronizados
                  </span>
                  <p className="text-2xl font-black text-gray-600 dark:text-gray-300 mt-0.5">{syncPlan.counts.unchanged}</p>
                </button>
              </div>

              {/* Options Bar */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-gray-800/80 border border-slate-200 dark:border-gray-700 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
                <span className="font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-indigo-500" /> Opções de Sincronização:
                </span>

                <label className="inline-flex items-center gap-2 cursor-pointer text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={options.syncNewVehicles}
                    onChange={e => setOptions(prev => ({ ...prev, syncNewVehicles: e.target.checked }))}
                    className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    Cadastrar também placas novas na aba <strong>Veículos</strong>{' '}
                    <span className="text-purple-600 dark:text-purple-400 font-bold">(+{syncPlan.counts.newVehicles})</span>
                  </span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={options.syncNewOwners}
                    onChange={e => setOptions(prev => ({ ...prev, syncNewOwners: e.target.checked }))}
                    className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    Cadastrar proprietários novos na aba <strong>Proprietários</strong>{' '}
                    <span className="text-blue-600 dark:text-blue-400 font-bold">(+{syncPlan.counts.newOwners})</span>
                  </span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={options.overwritePhoneIfPresent}
                    onChange={e => setOptions(prev => ({ ...prev, overwritePhoneIfPresent: e.target.checked }))}
                    className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Atualizar telefone existente se diferir do Atua</span>
                </label>
              </div>

              {/* Search & Selection Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[260px]">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={e => { setSearchTerm(e.target.value); setPage(1); }}
                    placeholder="Buscar por nome, CPF, placa, cidade/UF, proprietário ou código Atua..."
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="px-3 py-2 text-xs font-bold rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    Marcar / Desmarcar Filtrados ({filteredItems.length})
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                    <thead className="bg-gray-50 dark:bg-gray-800/90 text-gray-500 dark:text-gray-400 uppercase font-bold">
                      <tr>
                        <th className="px-3 py-2.5 text-left w-10">Sel.</th>
                        <th className="px-3 py-2.5 text-left">Ação</th>
                        <th className="px-3 py-2.5 text-left">Motorista / CPF / CNH</th>
                        <th className="px-3 py-2.5 text-left">Endereço / Localização</th>
                        <th className="px-3 py-2.5 text-left">Veículo / Conjunto / Tipo</th>
                        <th className="px-3 py-2.5 text-left">Viagens</th>
                        <th className="px-3 py-2.5 text-right">Campos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
                      {paginatedItems.map(item => {
                        const checked = isItemSelected(item);
                        const isExpanded = !!expandedCpfs[item.cpfDigits];
                        const d = item.mergedDriver;
                        const canSelect =
                          item.action !== 'unchanged' ||
                          item.hasNewVehicleToCreate ||
                          item.hasNewOwnerToCreate;

                        return (
                          <React.Fragment key={item.cpfDigits}>
                            <tr className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                              <td className="px-3 py-2.5 align-top">
                                <input
                                  type="checkbox"
                                  disabled={!canSelect}
                                  checked={checked}
                                  onChange={() => {
                                    setDeselectedCpfs(prev => {
                                      const next = { ...prev };
                                      if (checked) next[item.cpfDigits] = true;
                                      else delete next[item.cpfDigits];
                                      return next;
                                    });
                                  }}
                                  className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                                />
                              </td>
                              <td className="px-3 py-2.5 align-top whitespace-nowrap">
                                {item.action === 'create' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                                    <UserPlus className="w-3 h-3" /> NOVO
                                  </span>
                                )}
                                {item.action === 'update' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                                    <RefreshCw className="w-3 h-3" /> ATUALIZAR
                                  </span>
                                )}
                                {item.action === 'unchanged' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400">
                                    <CheckCircle2 className="w-3 h-3" /> EM DIA
                                  </span>
                                )}
                                {item.existingDriver && (
                                  <div className="text-[10px] font-mono text-gray-400 mt-1">
                                    {item.existingDriver.id}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top">
                                <div className="font-bold text-gray-900 dark:text-white">{d.name}</div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
                                  CPF: {d.cpf}
                                  {d.codigoAtua && <span className="ml-2 text-indigo-500">Atua #{d.codigoAtua}</span>}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400">
                                  CNH: {d.cnh || '—'} {d.cnhCategory ? `(${d.cnhCategory})` : ''}
                                  {d.phone && <span className="ml-2 text-emerald-600 dark:text-emerald-400">{d.phone}</span>}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 align-top">
                                <div className="font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1">
                                  <MapPin className="w-3 h-3 text-emerald-500 shrink-0" />
                                  {d.city ? `${d.city}${d.state ? ` / ${d.state}` : ''}` : '—'}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-[230px]" title={[d.address, d.neighborhood, d.cep].filter(Boolean).join(' - ')}>
                                  {[d.address, d.neighborhood].filter(Boolean).join(', ') || 'Sem logradouro'}
                                </div>
                                {d.cep && <div className="text-[10px] text-gray-400 font-mono">CEP {d.cep}</div>}
                              </td>
                              <td className="px-3 py-2.5 align-top">
                                {d.vehiclePlate ? (
                                  <div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300">
                                        {d.vehiclePlate}
                                      </span>
                                      {d.vehicleSetType && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                          {d.vehicleSetType}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-0.5">
                                      {[d.vehicleBrand, d.vehicleModel].filter(Boolean).join(' ') || d.vehicleTypeLabel || '—'}
                                    </div>
                                    <div className="text-[10px] text-gray-400 truncate max-w-[220px]" title={d.ownerName}>
                                      {d.vehicleTypeLabel || ''} {d.ownerName ? `· Prop: ${d.ownerName}` : ''}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-gray-400">Sem placa no Atua</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top whitespace-nowrap">
                                {item.tripSummary.tripCount > 0 ? (
                                  <div>
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                      <History className="w-3 h-3" /> {item.tripSummary.tripCount} viagem(ns)
                                    </span>
                                    <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">
                                      {item.tripSummary.totalTonnage.toFixed(1)} ton
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-gray-400 text-[11px]">0 no Transcunha</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCpfs(prev => ({
                                      ...prev,
                                      [item.cpfDigits]: !prev[item.cpfDigits],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold"
                                >
                                  <span>{item.diffs.length} campo(s)</span>
                                  {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                </button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/80 dark:bg-gray-800/50">
                                <td colSpan={7} className="px-5 py-3.5">
                                  <div className="space-y-3">
                                    {item.parsed.warnings.length > 0 && (
                                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px]">
                                        <strong>Saneamento automático:</strong> {item.parsed.warnings.join(' · ')}
                                      </div>
                                    )}

                                    {item.diffs.length > 0 ? (
                                      <div>
                                        <p className="text-[11px] font-bold uppercase text-gray-500 dark:text-gray-400 mb-2">
                                          {item.action === 'create'
                                            ? 'Dados que serão gravados no novo cadastro:'
                                            : 'Novas informações que serão trazidas para o cadastro existente:'}
                                        </p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                          {item.diffs.map(diff => {
                                            const cat = CATEGORY_LABELS[diff.category] || CATEGORY_LABELS.pessoal;
                                            return (
                                              <div
                                                key={String(diff.field)}
                                                className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-[11px]"
                                              >
                                                <div className="flex items-center justify-between gap-1 mb-0.5">
                                                  <span className="font-bold text-gray-700 dark:text-gray-200">{diff.label}</span>
                                                  <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${cat.color}`}>
                                                    {cat.label}
                                                  </span>
                                                </div>
                                                <div className="text-gray-500 dark:text-gray-400 break-words">
                                                  {item.action === 'update' ? (
                                                    <>
                                                      <span className="line-through opacity-70">{diff.before}</span>
                                                      <span className="mx-1.5 text-indigo-500 font-bold">→</span>
                                                      <span className="font-bold text-emerald-700 dark:text-emerald-400">{diff.after}</span>
                                                    </>
                                                  ) : (
                                                    <span className="font-semibold text-gray-800 dark:text-gray-100">{diff.after}</span>
                                                  )}
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    ) : (
                                      <p className="text-xs text-gray-500 dark:text-gray-400">
                                        Todos os campos deste motorista já estão atualizados no Transcunha.
                                      </p>
                                    )}

                                    {item.tripSummary.tripCount > 0 && (
                                      <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-900/15 border border-amber-200 dark:border-amber-800/60 text-[11px]">
                                        <span className="font-bold text-amber-800 dark:text-amber-300">
                                          Histórico já vinculado automaticamente ({item.tripSummary.tripCount} viagens · {item.tripSummary.totalTonnage.toFixed(2)} ton):
                                        </span>{' '}
                                        <span className="text-gray-700 dark:text-gray-300">
                                          Placas usadas: {item.tripSummary.usedPlates.join(', ') || '—'} · Conjuntos: {item.tripSummary.usedSetTypes.join(', ') || '—'}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                      {paginatedItems.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-6 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                            Nenhum motorista encontrado para o filtro atual.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/70 flex items-center justify-between text-xs">
                    <span className="text-gray-500 dark:text-gray-400">
                      Exibindo {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredItems.length)} de {filteredItems.length} registros
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={safePage === 1}
                        className="p-1.5 rounded-lg border border-gray-300 dark:border-gray-600 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-bold text-gray-700 dark:text-gray-200">
                        Página {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                        disabled={safePage === totalPages}
                        className="p-1.5 rounded-lg border border-gray-300 dark:border-gray-600 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {execError && (
                <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm flex items-start gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{execError}</span>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 flex flex-col sm:flex-row items-center justify-between gap-3">
          {isExecuting && progress ? (
            <div className="w-full flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-indigo-700 dark:text-indigo-300">
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {progress.stage}
                </span>
                <span>
                  {progress.done} / {progress.total}
                </span>
              </div>
              <div className="w-full h-2.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-200"
                  style={{
                    width: `${progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 20}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <>
              <div className="text-xs text-gray-600 dark:text-gray-300">
                {syncPlan ? (
                  <span>
                    Selecionados para gravar:{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">{selectedCounts.creates} novo(s)</strong>,{' '}
                    <strong className="text-blue-600 dark:text-blue-400">{selectedCounts.updates} atualização(ões) por CPF</strong>
                    {options.syncNewVehicles && selectedCounts.newVehicles > 0 && (
                      <> · <strong className="text-purple-600 dark:text-purple-400">+{selectedCounts.newVehicles} veículo(s)</strong></>
                    )}
                    {options.syncNewOwners && selectedCounts.newOwners > 0 && (
                      <> · <strong className="text-indigo-600 dark:text-indigo-400">+{selectedCounts.newOwners} proprietário(s)</strong></>
                    )}
                  </span>
                ) : (
                  <span>Selecione a planilha Excel do Atua para visualizar a prévia antes de gravar.</span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="px-4 py-2 rounded-xl bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-bold text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!syncPlan || selectedItems.length === 0 || isExecuting}
                  onClick={handleConfirmSync}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-lg shadow-indigo-600/25 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 transition-all"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Confirmar Sincronização ({selectedItems.length})
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default AtuaDriversImportModal;
