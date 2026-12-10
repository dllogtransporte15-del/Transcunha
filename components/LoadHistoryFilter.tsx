
import React from 'react';
import type { Client, Product } from '../types';
import { CargoStatus } from '../types';
import { Calendar, Tag, X } from 'lucide-react';

export interface LoadFilters {
  startDate: string;
  endDate: string;
  origin: string;
  destination: string;
  clientId: string;
  productId: string;
  status: string;
}

interface LoadHistoryFilterProps {
  clients: Client[];
  products: Product[];
  filters: LoadFilters;
  onFilterChange: (filters: LoadFilters) => void;
}

export const LoadHistoryInlineFilters: React.FC<{
  filters: LoadFilters;
  onFilterChange: (filters: LoadFilters) => void;
}> = ({ filters, onFilterChange }) => {
  const hasActive = Boolean(
    filters.startDate ||
    filters.endDate ||
    filters.status ||
    filters.origin ||
    filters.destination ||
    filters.clientId ||
    filters.productId
  );

  const clearFilters = () => {
    onFilterChange({
      startDate: '',
      endDate: '',
      origin: '',
      destination: '',
      clientId: '',
      productId: '',
      status: '',
    });
  };

  return (
    <>
      {/* Período (De / Até) em pill único */}
      <div
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gray-50 dark:bg-gray-900/60 border border-gray-200/80 dark:border-gray-700/80 shrink-0"
        title="Filtrar por data de criação da carga"
      >
        <Calendar className="w-3.5 h-3.5 text-blue-500 shrink-0" />
        <span className="text-[10px] font-bold uppercase text-gray-400">De</span>
        <input
          type="date"
          value={filters.startDate}
          onChange={(e) => onFilterChange({ ...filters, startDate: e.target.value })}
          className="bg-transparent text-xs font-semibold text-gray-800 dark:text-gray-100 focus:outline-none cursor-pointer"
        />
        <span className="text-gray-400 text-xs">→</span>
        <span className="text-[10px] font-bold uppercase text-gray-400">Até</span>
        <input
          type="date"
          value={filters.endDate}
          onChange={(e) => onFilterChange({ ...filters, endDate: e.target.value })}
          className="bg-transparent text-xs font-semibold text-gray-800 dark:text-gray-100 focus:outline-none cursor-pointer"
        />
      </div>

      {/* Status */}
      <div className="relative flex items-center shrink-0">
        <Tag className="w-3.5 h-3.5 text-blue-500 absolute left-2.5 pointer-events-none" />
        <select
          value={filters.status}
          onChange={(e) => onFilterChange({ ...filters, status: e.target.value })}
          title="Status da Carga"
          className="pl-8 pr-6 py-1.5 text-xs font-semibold border border-blue-200 dark:border-blue-800/60 rounded-lg bg-blue-50/40 dark:bg-blue-900/20 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 transition-all shadow-sm"
        >
          <option value="">Todos Status</option>
          {Object.values(CargoStatus).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {hasActive && (
        <button
          onClick={clearFilters}
          className="px-2 py-1.5 text-[11px] font-bold text-red-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors uppercase flex items-center gap-1 shrink-0"
          title="Limpar filtros de período e status"
        >
          <X className="w-3 h-3" />
          <span>Limpar</span>
        </button>
      )}
    </>
  );
};

const LoadHistoryFilter: React.FC<LoadHistoryFilterProps> = ({ filters, onFilterChange }) => {
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3">
      <LoadHistoryInlineFilters filters={filters} onFilterChange={onFilterChange} />
    </div>
  );
};

export default LoadHistoryFilter;
