import React, { useState, useEffect, useMemo } from 'react';
import { History, ChevronLeft, ChevronRight, ArrowUpDown, MapPin, Truck } from 'lucide-react';
import type { Driver, Owner, Shipment, Vehicle } from '../types';
import { ShipmentStatus } from '../types';
import { normalizeCpfDigits } from '../services/driverExtendedProfileService';
import { normalizeNameKey, normalizePlateKey } from '../utils/atuaDriversImportParser';

interface DriverTableProps {
  drivers: Driver[];
  owners: Owner[];
  shipments?: Shipment[];
  vehicles?: Vehicle[];
  onViewSheet?: (driver: Driver, focusTrips?: boolean) => void;
  onEdit?: (driver: Driver, initialTab?: 'pessoal' | 'endereco' | 'veiculo' | 'viagens') => void;
  onDelete?: (driverId: string) => void;
  onShowHistory?: (driver: Driver) => void;
  onShowActionHistory?: (driver: Driver) => void;
}

const DriverTable: React.FC<DriverTableProps> = ({
  drivers,
  owners,
  shipments = [],
  vehicles = [],
  onViewSheet,
  onEdit,
  onDelete,
  onShowHistory,
  onShowActionHistory,
}) => {
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  const [sortKey, setSortKey] = useState<string>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Pré-indexação rápida de embarques por CPF e Nome para contar viagens em O(1) mesmo com 990+ motoristas
  const shipmentCountIndex = useMemo(() => {
    const byCpf = new Map<string, number>();
    const byName = new Map<string, number>();
    const lastSetByCpf = new Map<string, string>();
    const lastPlateByCpf = new Map<string, string>();

    const sortedShips = [...shipments].sort(
      (a, b) => (new Date(b.scheduledDate || 0).getTime() || 0) - (new Date(a.scheduledDate || 0).getTime() || 0)
    );

    for (const s of sortedShips) {
      const isFinalized = s.status === ShipmentStatus.Finalizado;
      const cpf = normalizeCpfDigits(s.driverCpf);
      if (cpf.length === 11) {
        if (isFinalized) {
          byCpf.set(cpf, (byCpf.get(cpf) || 0) + 1);
        }
        if (s.status !== ShipmentStatus.Cancelado) {
          if (!lastSetByCpf.has(cpf) && s.vehicleSetType) lastSetByCpf.set(cpf, String(s.vehicleSetType));
          if (!lastPlateByCpf.has(cpf) && s.horsePlate) lastPlateByCpf.set(cpf, normalizePlateKey(s.horsePlate));
        }
      } else if (isFinalized) {
        const nk = normalizeNameKey(s.driverName);
        if (nk) byName.set(nk, (byName.get(nk) || 0) + 1);
      }
    }
    return { byCpf, byName, lastSetByCpf, lastPlateByCpf };
  }, [shipments]);

  const vehicleByDriverId = useMemo(() => {
    const map = new Map<string, Vehicle>();
    for (const v of vehicles) {
      if (v.driverId && !map.has(v.driverId)) map.set(v.driverId, v);
    }
    return map;
  }, [vehicles]);

  const getTripCount = (driver: Driver): number => {
    const cpf = normalizeCpfDigits(driver.cpf);
    if (cpf.length === 11) {
      const c = shipmentCountIndex.byCpf.get(cpf);
      if (c) return c;
    }
    const nk = normalizeNameKey(driver.name);
    return nk ? shipmentCountIndex.byName.get(nk) || 0 : 0;
  };

  const sortedDrivers = useMemo(() => {
    return [...drivers].sort((a, b) => {
      if (sortKey === 'trips') {
        const diff = getTripCount(a) - getTripCount(b);
        return sortDir === 'asc' ? diff : -diff;
      }
      let valA = '';
      let valB = '';
      if (sortKey === 'id') { valA = a.id || ''; valB = b.id || ''; }
      else if (sortKey === 'name') { valA = a.name; valB = b.name; }
      else if (sortKey === 'city') { valA = `${a.city || ''} ${a.state || ''}`; valB = `${b.city || ''} ${b.state || ''}`; }
      else if (sortKey === 'classification') { valA = a.classification || ''; valB = b.classification || ''; }
      else if (sortKey === 'status') { valA = a.active ? 'Ativo' : 'Restrito'; valB = b.active ? 'Ativo' : 'Restrito'; }
      const cmp = valA.localeCompare(valB, 'pt-BR', { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [drivers, sortKey, sortDir, shipmentCountIndex]);

  useEffect(() => {
    setCurrentPage(1);
  }, [sortedDrivers]);

  const totalPages = Math.ceil(sortedDrivers.length / itemsPerPage) || 1;
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedDrivers = sortedDrivers.slice((safeCurrentPage - 1) * itemsPerPage, safeCurrentPage * itemsPerPage);

  const getOwnerLabel = (driver: Driver) => {
    if (driver.ownerId) {
      const found = owners.find(o => o.id === driver.ownerId)?.name;
      if (found) return found;
    }
    if (driver.ownerName) return driver.ownerName;
    return 'N/A';
  };

  const formatWhatsAppLink = (phone: string) => {
    const cleanPhone = phone.replace(/\D/g, '');
    if (!cleanPhone) return '#';
    if (cleanPhone.startsWith('55') && cleanPhone.length > 11) {
      return `https://wa.me/${cleanPhone}`;
    }
    return `https://wa.me/55${cleanPhone}`;
  };

  return (
    <div className="bg-white dark:bg-gray-800 shadow-md rounded-lg overflow-hidden">
      {/* Sort controls */}
      <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <ArrowUpDown className="w-4 h-4 text-gray-400" />
          <span className="font-medium">Ordenar por:</span>
        </div>
        <select
          value={sortKey}
          onChange={e => { setSortKey(e.target.value); setCurrentPage(1); }}
          className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 focus:ring-2 focus:ring-primary outline-none"
        >
          <option value="id">ID de Registro</option>
          <option value="name">Nome</option>
          <option value="city">Cidade / UF</option>
          <option value="trips">Qtd. Viagens</option>
          <option value="classification">Classificação</option>
          <option value="status">Status</option>
        </select>
        <select
          value={sortDir}
          onChange={e => { setSortDir(e.target.value as 'asc' | 'desc'); setCurrentPage(1); }}
          className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 focus:ring-2 focus:ring-primary outline-none"
        >
          <option value="asc">Crescente (A → Z)</option>
          <option value="desc">Decrescente (Z → A)</option>
        </select>
        <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">{sortedDrivers.length} motoristas</span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-700">
            <tr>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">ID / Atua</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Motorista / CPF / CNH</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Localização</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Veículo / Conjunto</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Telefone</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Proprietário</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Status / GR</th>
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 tracking-wider">Viagens</th>
              {(onViewSheet || onEdit || onDelete || onShowActionHistory) && <th scope="col" className="relative px-4 py-3"><span className="sr-only">Ações</span></th>}
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
            {paginatedDrivers.map((driver) => {
              const cpfDigits = normalizeCpfDigits(driver.cpf);
              const tripCount = getTripCount(driver);
              const fleetVeh = vehicleByDriverId.get(driver.id);
              const plate =
                driver.vehiclePlate ||
                (cpfDigits.length === 11 ? shipmentCountIndex.lastPlateByCpf.get(cpfDigits) : undefined) ||
                fleetVeh?.plate;
              const setType =
                driver.vehicleSetType ||
                (cpfDigits.length === 11 ? shipmentCountIndex.lastSetByCpf.get(cpfDigits) : undefined) ||
                fleetVeh?.setType;

              return (
                <tr key={driver.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/70">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono font-bold bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                      {driver.id}
                    </div>
                    {driver.codigoAtua && (
                      <div className="text-[10px] font-mono text-indigo-500 dark:text-indigo-400 mt-0.5">
                        Atua #{driver.codigoAtua}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    <div
                      onClick={() => (onViewSheet ? onViewSheet(driver, false) : onEdit?.(driver, 'pessoal'))}
                      className={`text-sm font-semibold text-gray-900 dark:text-white ${(onViewSheet || onEdit) ? 'cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400' : ''}`}
                    >
                      {driver.name}
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 font-mono">
                      CPF: {driver.cpf} · CNH: {driver.cnh || '—'}
                      {driver.cnhCategory && (
                        <span className="ml-1 px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 font-bold">
                          {driver.cnhCategory}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    {driver.city || driver.state ? (
                      <div>
                        <div className="text-xs font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1 whitespace-nowrap">
                          <MapPin className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          {[driver.city, driver.state].filter(Boolean).join(' / ')}
                        </div>
                        {driver.address && (
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-[180px]" title={driver.address}>
                            {driver.address}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    {plate ? (
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-bold bg-purple-50 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                            <Truck className="w-3 h-3" /> {plate}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-0.5 truncate max-w-[180px]" title={[driver.vehicleBrand, driver.vehicleModel, setType].filter(Boolean).join(' · ')}>
                          {[driver.vehicleBrand, driver.vehicleModel].filter(Boolean).join(' ') || driver.vehicleTypeLabel || '—'}
                        </div>
                        {setType && (
                          <div className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                            {setType}{driver.vehicleBodyType ? ` · ${driver.vehicleBodyType}` : ''}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3 whitespace-nowrap text-xs">
                    {driver.phone ? (
                      <a
                        href={formatWhatsAppLink(driver.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-400 dark:hover:bg-green-900/50 rounded-lg transition-colors font-medium"
                        title="Conversar no WhatsApp"
                      >
                        {driver.phone}
                      </a>
                    ) : (
                      <span className="text-gray-500 dark:text-gray-400">-</span>
                    )}
                  </td>

                  <td className="px-4 py-3 text-xs text-gray-600 dark:text-gray-300">
                    <div className="truncate max-w-[160px]" title={getOwnerLabel(driver)}>
                      {getOwnerLabel(driver)}
                    </div>
                    <div className="text-[10px] text-gray-400">{driver.classification}</div>
                  </td>

                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-col gap-1 items-start">
                      {driver.active ? (
                        <span className="px-2 inline-flex text-[11px] leading-5 font-semibold rounded-full bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
                          Ativo
                        </span>
                      ) : (
                        <span
                          className="px-2 inline-flex text-[11px] leading-5 font-semibold rounded-full bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300"
                          title={driver.restrictionReason}
                        >
                          Restrito
                        </span>
                      )}
                      {driver.atuaRiskStatus && (
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                            driver.atuaRiskStatus.toUpperCase().includes('HABILIT')
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                          }`}
                        >
                          GR: {driver.atuaRiskStatus}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-4 py-3 whitespace-nowrap text-xs">
                    <button
                      onClick={() =>
                        onViewSheet
                          ? onViewSheet(driver, true)
                          : onEdit
                          ? onEdit(driver, 'viagens')
                          : onShowHistory?.(driver)
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-bold transition-colors ${
                        tripCount > 0
                          ? 'bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-300'
                          : 'bg-blue-50 text-blue-600 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400'
                      }`}
                      title="Ver Ficha e Histórico de Viagens"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>{tripCount}</span>
                    </button>
                  </td>

                  {(onViewSheet || onEdit || onDelete || onShowActionHistory) && (
                    <td className="px-4 py-3 whitespace-nowrap text-right text-sm font-medium space-x-2">
                      {onShowActionHistory && (
                        <button
                          type="button"
                          onClick={() => onShowActionHistory(driver)}
                          className="inline-flex items-center p-1.5 text-amber-600 hover:text-amber-800 hover:bg-amber-50 dark:text-amber-400 dark:hover:text-amber-300 dark:hover:bg-amber-950/40 rounded-lg transition-colors align-middle"
                          title="Histórico de Ações"
                        >
                          <History className="w-4 h-4" />
                        </button>
                      )}
                      {onViewSheet && (
                        <button
                          onClick={() => onViewSheet(driver, false)}
                          className="text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300 text-xs font-bold cursor-pointer"
                        >
                          Ficha
                        </button>
                      )}
                      {onEdit && (
                        <button
                          onClick={() => onEdit(driver, 'pessoal')}
                          className="text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white text-xs font-semibold cursor-pointer"
                        >
                          Editar
                        </button>
                      )}
                      {onDelete && (
                        <button
                          onClick={() => onDelete(driver.id)}
                          className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 text-xs font-bold cursor-pointer"
                        >
                          Excluir
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="px-6 py-4 flex flex-col sm:flex-row items-center justify-between border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 gap-4">
          <div className="text-sm text-gray-500 dark:text-gray-400">
            Mostrando <span className="font-medium">{(safeCurrentPage - 1) * itemsPerPage + 1}</span> a{' '}
            <span className="font-medium">{Math.min(safeCurrentPage * itemsPerPage, sortedDrivers.length)}</span> de{' '}
            <span className="font-medium">{sortedDrivers.length}</span> motoristas
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={safeCurrentPage === 1}
              className="p-2 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
              Página {safeCurrentPage} de {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
              disabled={safeCurrentPage === totalPages}
              className="p-2 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default DriverTable;
