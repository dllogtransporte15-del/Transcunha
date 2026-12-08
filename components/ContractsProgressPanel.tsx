import React, { useMemo } from 'react';
import type { Contract, Cargo, Shipment } from '../types';
import { calculateContractMetrics, getContracts, getTodayDateKey } from '../utils/contractStorage';
import {
  FileText,
  ArrowUpRight,
  ArrowDownLeft,
  Truck,
  Weight,
  CalendarDays,
  CheckCircle2,
  AlertTriangle,
  MapPin,
} from 'lucide-react';

interface ContractsProgressPanelProps {
  contracts?: Contract[];
  cargos: Cargo[];
  shipments: Shipment[];
}

function formatShortDateBr(isoDate: string): string {
  const [, m, d] = isoDate.split('-');
  if (!m || !d) return isoDate;
  return `${d}/${m}`;
}

export const ContractsProgressPanel: React.FC<ContractsProgressPanelProps> = ({
  contracts,
  cargos,
  shipments,
}) => {
  const todayKey = getTodayDateKey();

  const activeContractsWithMetrics = useMemo(() => {
    const source = contracts && contracts.length > 0 ? contracts : getContracts();
    return source
      .filter(c => c.status === 'Ativo')
      .map(contract => ({
        contract,
        metrics: calculateContractMetrics(contract, cargos, shipments, todayKey),
      }));
  }, [contracts, cargos, shipments, todayKey]);

  if (activeContractsWithMetrics.length === 0) {
    return null;
  }

  return (
    <div className="mb-6 bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 p-5 shadow-xs space-y-4">
      {/* Cabeçalho + Legenda das 3 Cores */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-200/60 dark:border-indigo-800/50">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
              Contratos Ativos — Progresso & Cadência Diária
            </h3>
            <p className="text-xs text-slate-500 dark:text-gray-400">
              Acompanhamento em tempo real do volume entregue, carregado, agendado para carregar e meta do dia.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-slate-600 dark:text-gray-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            Entregue / Descarregado
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
            Carregado / Em Trânsito
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
            Para Carregar (Ordem)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-200 dark:bg-gray-600" />
            Saldo Livre
          </span>
        </div>
      </div>

      {/* Grid de Contratos Ativos */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {activeContractsWithMetrics.map(({ contract, metrics }) => {
          const isOrigem = contract.type === 'origem';
          const unitShort = contract.dailyCadenceType === 'tonnage' ? 't' : 'veíc';

          // Normalizar larguras das 3 barras se ultrapassar 100%
          const totalPct = metrics.deliveredPercent + metrics.loadedPercent + metrics.scheduledPercent;
          const scale = totalPct > 100 ? 100 / totalPct : 1;
          const wDelivered = metrics.deliveredPercent * scale;
          const wLoaded = metrics.loadedPercent * scale;
          const wScheduled = metrics.scheduledPercent * scale;

          return (
            <div
              key={contract.id}
              className="rounded-xl border border-slate-200/80 dark:border-gray-700 bg-slate-50/70 dark:bg-gray-900/40 p-4 space-y-3"
            >
              {/* Topo do Contrato */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        isOrigem
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                      }`}
                    >
                      {isOrigem ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownLeft className="w-3 h-3" />}
                      {isOrigem ? 'Origem' : 'Destino'}
                    </span>
                    <span className="text-sm font-black text-slate-900 dark:text-white truncate">
                      {contract.name}
                    </span>
                  </div>
                  {contract.locationName && (
                    <p className="text-[11px] text-slate-500 dark:text-gray-400 flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      {contract.locationName} · {metrics.linkedCargos.length} carga(s) vinculada(s)
                    </p>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <p className="text-xs font-black text-slate-900 dark:text-white">
                    {metrics.consumedVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} /{' '}
                    {contract.totalVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </p>
                  <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    Restante: {metrics.remainingVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </p>
                </div>
              </div>

              {/* Barra de Progresso em 3 Cores */}
              <div className="space-y-1.5">
                <div className="w-full h-3.5 bg-slate-200 dark:bg-gray-700 rounded-full overflow-hidden flex">
                  {wDelivered > 0 && (
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${wDelivered}%` }}
                      title={`Entregue / Descarregado: ${metrics.deliveredVolume.toLocaleString('pt-BR')} t (${metrics.deliveredPercent}%)`}
                    />
                  )}
                  {wLoaded > 0 && (
                    <div
                      className="h-full bg-blue-500 transition-all"
                      style={{ width: `${wLoaded}%` }}
                      title={`Carregado / Em Trânsito: ${metrics.loadedVolume.toLocaleString('pt-BR')} t (${metrics.loadedPercent}%)`}
                    />
                  )}
                  {wScheduled > 0 && (
                    <div
                      className="h-full bg-amber-400 transition-all"
                      style={{ width: `${wScheduled}%` }}
                      title={`Para Carregar (Ordem): ${metrics.scheduledVolume.toLocaleString('pt-BR')} t (${metrics.scheduledPercent}%)`}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    Entregue: {metrics.deliveredVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </span>
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    Carregado: {metrics.loadedVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">
                    Para Carregar: {metrics.scheduledVolume.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} t
                  </span>
                  <span className="font-black text-slate-700 dark:text-gray-300">
                    {metrics.percentUsed}%
                  </span>
                </div>
              </div>

              {/* Cadência Diária */}
              {contract.hasDailyCadence && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-gray-700/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 font-bold text-indigo-700 dark:text-indigo-300">
                    {contract.dailyCadenceType === 'tonnage' ? (
                      <Weight className="w-3.5 h-3.5" />
                    ) : (
                      <Truck className="w-3.5 h-3.5" />
                    )}
                    {metrics.cadenceTarget > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        {metrics.isCadenceMet ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                        )}
                        Hoje: {metrics.cadenceCurrent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} /{' '}
                        {metrics.cadenceTarget.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}{' '}
                        {contract.dailyCadenceType === 'tonnage' ? 't' : 'veículos'}
                      </span>
                    ) : (
                      <span className="opacity-75">Sem cadência programada para hoje</span>
                    )}
                  </div>

                  {metrics.upcomingCadence.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <CalendarDays className="w-3 h-3 text-indigo-400 mr-0.5" />
                      {metrics.upcomingCadence.slice(0, 4).map(item => (
                        <span
                          key={item.date}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            item.date === todayKey
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700'
                          }`}
                        >
                          {formatShortDateBr(item.date)}: {item.value}{unitShort}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
