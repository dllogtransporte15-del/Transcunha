import React, { useMemo, useState } from 'react';
import { X, Search, List, FileText, Truck, Building2, Download } from 'lucide-react';
import { generateFinancialBreakdownPdf } from '../../utils/financialBreakdownPdfGenerator';

export const TRANSCUNHA_BILLING_BRANCH_OPTIONS: Array<{
  uf: 'MG' | 'SP' | 'GO' | 'PR';
  cnpj: string;
  label: string;
  shortLabel: string;
}> = [
  { uf: 'MG', cnpj: '36203306000192', label: 'Matriz (MG) • 0001-92', shortLabel: 'MG • 0001-92' },
  { uf: 'SP', cnpj: '36203306000273', label: 'Filial SP • 0002-73', shortLabel: 'SP • 0002-73' },
  { uf: 'GO', cnpj: '36203306000435', label: 'Filial GO • 0004-35', shortLabel: 'GO • 0004-35' },
  { uf: 'PR', cnpj: '36203306000354', label: 'Filial PR • 0003-54', shortLabel: 'PR • 0003-54' },
];

export interface FinancialBreakdownEntry {
  shipmentId: string;
  cteNumber?: string;
  date?: string;
  clientName: string;
  driverName?: string;
  plate?: string;
  route?: string;
  value: number;
  note?: string;
  billingBranchUf?: 'MG' | 'SP' | 'GO' | 'PR';
  isGuiaAntecipada?: boolean;
  originUf?: string;
}

interface FinancialFieldBreakdownModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  periodLabel?: string;
  contextLabel?: string;
  entries: FinancialBreakdownEntry[];
  valueUnit?: 'currency' | 'tons';
  onChangeBillingBranch?: (shipmentId: string, cnpjDigits: string) => Promise<void> | void;
  onToggleGuiaAntecipada?: (shipmentId: string, nextValue: boolean) => Promise<void> | void;
}

const formatCurrency = (val: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

const formatTons = (val: number) =>
  `${(val || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`;

const FinancialFieldBreakdownModal: React.FC<FinancialFieldBreakdownModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  periodLabel,
  contextLabel,
  entries,
  valueUnit = 'currency',
  onChangeBillingBranch,
  onToggleGuiaAntecipada,
}) => {
  const formatVal = valueUnit === 'tons' ? formatTons : formatCurrency;
  const [searchTerm, setSearchTerm] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const handleBranchChange = async (shipmentId: string, cnpjDigits: string) => {
    if (!onChangeBillingBranch || !cnpjDigits) return;
    setSavingId(shipmentId);
    try {
      await onChangeBillingBranch(shipmentId, cnpjDigits);
    } finally {
      setSavingId(null);
    }
  };

  const handleGuiaToggle = async (shipmentId: string, nextValue: boolean) => {
    if (!onToggleGuiaAntecipada) return;
    setSavingId(shipmentId);
    try {
      await onToggleGuiaAntecipada(shipmentId, nextValue);
    } finally {
      setSavingId(null);
    }
  };

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = entries
      .filter((e) => Math.abs(e.value) > 0.0001)
      .filter((e) => {
        if (!q) return true;
        return (
          e.shipmentId.toLowerCase().includes(q) ||
          (e.cteNumber || '').toLowerCase().includes(q) ||
          (e.clientName || '').toLowerCase().includes(q) ||
          (e.driverName || '').toLowerCase().includes(q) ||
          (e.plate || '').toLowerCase().includes(q) ||
          (e.route || '').toLowerCase().includes(q) ||
          (e.note || '').toLowerCase().includes(q)
        );
      });
    return list.sort((a, b) => b.value - a.value);
  }, [entries, searchTerm]);

  const totalValue = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + (Number(e.value) || 0), 0),
    [filteredEntries]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[85vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <List className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                {title}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {subtitle && <span>{subtitle}</span>}
                {periodLabel && (
                  <span className="px-2 py-0.5 rounded-full bg-blue-100/80 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold">
                    {periodLabel}
                  </span>
                )}
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {filteredEntries.length} {filteredEntries.length === 1 ? 'embarque' : 'embarques'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Total do Campo</span>
              <span className="text-base font-black text-blue-700 dark:text-blue-300">
                {formatVal(totalValue)}
              </span>
            </div>
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={() =>
                generateFinancialBreakdownPdf({
                  title,
                  subtitle,
                  periodLabel,
                  contextLabel,
                  searchTerm,
                  entries: filteredEntries,
                  showBillingBranch: Boolean(onChangeBillingBranch),
                  showGuiaIcms: Boolean(onToggleGuiaAntecipada),
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm transition-all cursor-pointer active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Gerar PDF detalhado desta listagem"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Gerar PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search Bar */}
        <div className="px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-white dark:bg-slate-900">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por embarque, CT-e, cliente, motorista ou placa..."
              className="w-full pl-9 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="sm:hidden text-right">
            <span className="text-xs font-black text-blue-700 dark:text-blue-300">
              {formatVal(totalValue)}
            </span>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto">
          {filteredEntries.length === 0 ? (
            <div className="py-12 text-center text-slate-400 dark:text-slate-500 text-xs">
              Nenhum embarque encontrado com valor para este campo no período filtrado.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-2.5">Embarque</th>
                  <th className="px-3 py-2.5">CT-e</th>
                  <th className="px-3 py-2.5">Data</th>
                  <th className="px-3 py-2.5">Cliente</th>
                  <th className="px-3 py-2.5">Motorista / Placa</th>
                  {onChangeBillingBranch && (
                    <th className="px-3 py-2.5">Filial Faturadora</th>
                  )}
                  {onToggleGuiaAntecipada && (
                    <th className="px-3 py-2.5">Guia ICMS</th>
                  )}
                  <th className="px-4 py-2.5 text-right">{valueUnit === 'tons' ? 'Peso (t)' : 'Valor'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredEntries.map((item, idx) => (
                  <tr
                    key={`${item.shipmentId}_${idx}`}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="px-4 py-2 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {item.shipmentId}
                      {item.note && (
                        <span className="block text-[10px] font-normal text-slate-400 truncate max-w-[160px]" title={item.note}>
                          {item.note}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {item.cteNumber && item.cteNumber !== '-' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-mono text-[11px] font-semibold">
                          <FileText className="w-3 h-3" />
                          {item.cteNumber}
                        </span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap font-mono text-[11px]">
                      {item.date || '-'}
                    </td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-200 max-w-[200px] truncate" title={item.clientName}>
                      {item.clientName}
                      {item.route && (
                        <span className="block text-[10px] text-slate-400 truncate" title={item.route}>
                          {item.route}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300 max-w-[180px] truncate">
                      <span className="block truncate" title={item.driverName || ''}>
                        {item.driverName || '-'}
                      </span>
                      {item.plate && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400">
                          <Truck className="w-2.5 h-2.5" />
                          {item.plate}
                        </span>
                      )}
                    </td>
                    {onChangeBillingBranch && (
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-indigo-400 shrink-0" />
                          <select
                            value={
                              TRANSCUNHA_BILLING_BRANCH_OPTIONS.find((o) => o.uf === item.billingBranchUf)?.cnpj ||
                              '36203306000192'
                            }
                            disabled={savingId === item.shipmentId}
                            onChange={(e) => handleBranchChange(item.shipmentId, e.target.value)}
                            className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer disabled:opacity-50"
                            title="Alterar Filial / CNPJ responsável pelo faturamento deste CT-e"
                          >
                            {TRANSCUNHA_BILLING_BRANCH_OPTIONS.map((opt) => (
                              <option key={opt.cnpj} value={opt.cnpj}>
                                {opt.shortLabel}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                    )}
                    {onToggleGuiaAntecipada && (
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={savingId === item.shipmentId}
                          onClick={() => handleGuiaToggle(item.shipmentId, !item.isGuiaAntecipada)}
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                            item.isGuiaAntecipada
                              ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700 hover:bg-amber-200/70'
                              : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 hover:bg-slate-200/70'
                          }`}
                          title={
                            item.isGuiaAntecipada
                              ? `Guia de ICMS paga antecipadamente${item.originUf ? ` (Origem ${item.originUf} sem filial ativa)` : ''}. Clique para alternar.`
                              : `ICMS por apuração mensal da filial${item.originUf ? ` (Origem ${item.originUf})` : ''}. Clique para marcar como Guia Antecipada.`
                          }
                        >
                          {item.isGuiaAntecipada
                            ? `Guia Antecipada${item.originUf ? ` (${item.originUf})` : ''}`
                            : `Apuração Filial${item.originUf ? ` (${item.originUf})` : ''}`}
                        </button>
                      </td>
                    )}
                    <td className="px-4 py-2 text-right font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {formatVal(item.value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-3 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-medium">
            Exibindo <strong className="text-slate-800 dark:text-white">{filteredEntries.length}</strong>{' '}
            {filteredEntries.length === 1 ? 'registro' : 'registros'}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={filteredEntries.length === 0}
              onClick={() =>
                generateFinancialBreakdownPdf({
                  title,
                  subtitle,
                  periodLabel,
                  contextLabel,
                  searchTerm,
                  entries: filteredEntries,
                  showBillingBranch: Boolean(onChangeBillingBranch),
                  showGuiaIcms: Boolean(onToggleGuiaAntecipada),
                })
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3 h-3" />
              Gerar PDF
            </button>
            <div className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400 font-semibold">Total:</span>
              <span className="text-sm font-black text-blue-700 dark:text-blue-300 font-mono">
                {formatVal(totalValue)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FinancialFieldBreakdownModal;
