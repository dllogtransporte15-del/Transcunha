import React, { useState } from 'react';
import { ShieldCheck, AlertTriangle, X, ChevronDown, ChevronRight, ArrowLeftRight } from 'lucide-react';
import type { FinancialParityReport } from '../../utils/financialParityChecker';

interface FinancialParityBannerProps {
  report: FinancialParityReport;
  contextLabel?: string;
  hasActiveExtraFilters?: boolean;
}

const fmtCurrency = (val: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);

const fmtDateBr = (ymd?: string) => {
  if (!ymd || !ymd.includes('-')) return ymd || '-';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
};

export const FinancialParityBanner: React.FC<FinancialParityBannerProps> = ({
  report,
  contextLabel = 'Planilha × Resultados Financeiros',
  hasActiveExtraFilters = false,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsModalOpen(true)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer shadow-xs active:scale-95 ${
          report.isSynced
            ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
            : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border-amber-500/50 ring-1 ring-amber-500/30 animate-pulse'
        }`}
        title={
          report.isSynced
            ? `Todos os ${report.totalFieldsChecked} campos espelhados estão sincronizados entre Planilha e Resultados Financeiros. Clique para conferir.`
            : `${report.divergencesCount} campo(s) apresentam divergência entre a Planilha Controladoria e os Resultados Financeiros. Clique para ver detalhes.`
        }
      >
        {report.isSynced ? (
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        )}
        <span className="whitespace-nowrap">
          {report.isSynced
            ? `Sincronia OK (${report.totalFieldsChecked}/${report.totalFieldsChecked})`
            : `${report.divergencesCount} divergência${report.divergencesCount > 1 ? 's' : ''} entre telas`}
        </span>
      </button>

      {isModalOpen && (
        <div
          className="fixed inset-0 z-[999999] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700/80 text-slate-100 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/60">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    report.isSynced
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-400 border border-amber-500/40'
                  }`}
                >
                  {report.isSynced ? (
                    <ShieldCheck className="w-5 h-5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                    <span>Auditoria de Sincronia</span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 inline-flex items-center gap-1">
                      <ArrowLeftRight className="w-3 h-3 text-indigo-400" />
                      {contextLabel}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Período: <strong className="text-slate-200">{fmtDateBr(report.startDate)}</strong> até{' '}
                    <strong className="text-slate-200">{fmtDateBr(report.endDate)}</strong> •{' '}
                    <strong className="text-slate-200">{report.shipmentCount}</strong> embarque(s) com CT-e conferidos
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {hasActiveExtraFilters && (
              <div className="px-5 py-2.5 bg-indigo-500/10 border-b border-indigo-500/20 text-xs text-indigo-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-indigo-400 shrink-0" />
                <span>
                  A auditoria compara o <strong>período completo</strong> (sem filtros individuais de coluna). Se algum filtro de coluna estiver ativo na planilha, o subtotal visível na tela pode ser menor que o total do período.
                </span>
              </div>
            )}

            {/* Body */}
            <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-3">
              <div className="rounded-xl border border-slate-800 overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-950/80 text-slate-400 uppercase text-[10px] tracking-wider border-b border-slate-800">
                      <th className="py-2.5 px-3 font-black">Campo Espelhado</th>
                      <th className="py-2.5 px-3 font-black text-right">Planilha Controladoria</th>
                      <th className="py-2.5 px-3 font-black text-right">Resultado Financeiro</th>
                      <th className="py-2.5 px-3 font-black text-right">Diferença</th>
                      <th className="py-2.5 px-3 font-black text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {report.fields.map((field) => {
                      const isExpanded = expandedKey === field.key;
                      const hasDetails = field.divergentShipments.length > 0;
                      return (
                        <React.Fragment key={field.key}>
                          <tr
                            onClick={() => hasDetails && setExpandedKey(isExpanded ? null : field.key)}
                            className={`transition-colors ${
                              field.isDivergent
                                ? 'bg-amber-500/10 hover:bg-amber-500/15'
                                : 'hover:bg-slate-800/40'
                            } ${hasDetails ? 'cursor-pointer' : ''}`}
                          >
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                {hasDetails ? (
                                  isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  )
                                ) : (
                                  <span className="w-3.5 h-3.5 inline-block shrink-0" />
                                )}
                                <div>
                                  <div className="font-bold text-slate-100">{field.label}</div>
                                  <div className="text-[10px] text-slate-400">
                                    {field.spreadsheetLabel} ↔ {field.resultLabel}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-200">
                              {fmtCurrency(field.spreadsheetValue)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-200">
                              {fmtCurrency(field.resultValue)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-black ${
                                Math.abs(field.diff) > 0.05
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                              }`}
                            >
                              {field.diff > 0 ? '+' : ''}
                              {fmtCurrency(field.diff)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {field.isDivergent ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/40">
                                  <AlertTriangle className="w-3 h-3" />
                                  Divergente ({field.divergentShipments.length})
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                  <ShieldCheck className="w-3 h-3" />
                                  Sincronizado
                                </span>
                              )}
                            </td>
                          </tr>

                          {isExpanded && hasDetails && (
                            <tr className="bg-slate-950/70">
                              <td colSpan={5} className="px-4 py-3">
                                <div className="text-[11px] font-bold text-amber-300 mb-2">
                                  Embarques com diferença neste campo ({field.divergentShipments.length}):
                                </div>
                                <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-800">
                                  <table className="w-full text-[11px] font-mono">
                                    <thead>
                                      <tr className="bg-slate-900 text-slate-400 border-b border-slate-800">
                                        <th className="py-1.5 px-2.5 text-left">Embarque</th>
                                        <th className="py-1.5 px-2.5 text-left">CT-e</th>
                                        <th className="py-1.5 px-2.5 text-right">Planilha</th>
                                        <th className="py-1.5 px-2.5 text-right">Resultado</th>
                                        <th className="py-1.5 px-2.5 text-right">Diferença</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/60">
                                      {field.divergentShipments.map((ds) => (
                                        <tr key={`${field.key}-${ds.shipmentId}`} className="hover:bg-slate-900/60">
                                          <td className="py-1.5 px-2.5 font-bold text-white">{ds.shipmentId}</td>
                                          <td className="py-1.5 px-2.5 text-sky-300">{ds.cteNumber}</td>
                                          <td className="py-1.5 px-2.5 text-right text-slate-200">
                                            {fmtCurrency(ds.spreadsheetValue)}
                                          </td>
                                          <td className="py-1.5 px-2.5 text-right text-slate-200">
                                            {fmtCurrency(ds.resultValue)}
                                          </td>
                                          <td className="py-1.5 px-2.5 text-right font-bold text-amber-400">
                                            {ds.diff > 0 ? '+' : ''}
                                            {fmtCurrency(ds.diff)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-[11px] text-slate-400">
              <span>Tolerância de arredondamento: R$ 0,05 por campo.</span>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer transition-colors"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default FinancialParityBanner;
