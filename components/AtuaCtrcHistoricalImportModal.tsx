import React, { useState, useRef } from 'react';
import {
  X,
  FileSpreadsheet,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Calendar,
  Truck,
  DollarSign,
  Scale,
  Building2,
} from 'lucide-react';
import type { Branch, Cargo, Client, Product, Shipment, User } from '../types';
import {
  parseAtuaCtrcDetailedExcelFile,
  type AtuaCtrcDetailedParseResult,
} from '../utils/atuaHistoricalExcelParsers';
import {
  syncAtuaCtrcDetailedToSupabase,
  type AtuaHistoricalSyncSummary,
} from '../services/atuaHistoricalSyncService';

interface AtuaCtrcHistoricalImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  products: Product[];
  cargos: Cargo[];
  shipments: Shipment[];
  branches: Branch[];
  currentUser: User;
  onSyncCompleted?: () => Promise<void> | void;
}

const fmtCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);

export const AtuaCtrcHistoricalImportModal: React.FC<AtuaCtrcHistoricalImportModalProps> = ({
  isOpen,
  onClose,
  clients,
  products,
  cargos,
  shipments,
  branches,
  currentUser,
  onSyncCompleted,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [startDate, setStartDate] = useState('2026-01-01');
  const [endDate, setEndDate] = useState('2026-07-31');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<AtuaCtrcDetailedParseResult | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<AtuaHistoricalSyncSummary | null>(null);

  if (!isOpen) return null;

  const parseFileWithDates = async (file: File, sDate: string, eDate: string) => {
    setIsParsing(true);
    setErrorMsg(null);
    setSyncResult(null);
    try {
      const res = await parseAtuaCtrcDetailedExcelFile(file, {
        startDate: sDate,
        endDate: eDate,
      });
      setParsed(res);
    } catch (err: any) {
      setParsed(null);
      setErrorMsg(err?.message || 'Erro ao ler o relatório CTRC Detalhado.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    await parseFileWithDates(file, startDate, endDate);
    e.target.value = '';
  };

  const handleDateChange = async (nextStart: string, nextEnd: string) => {
    setStartDate(nextStart);
    setEndDate(nextEnd);
    if (selectedFile) {
      await parseFileWithDates(selectedFile, nextStart, nextEnd);
    }
  };

  const handleConfirmSync = async () => {
    if (!parsed || parsed.filteredRows.length === 0 || isSyncing) return;
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      const res = await syncAtuaCtrcDetailedToSupabase({
        rows: parsed.filteredRows,
        existingClients: clients,
        existingProducts: products,
        existingCargos: cargos,
        existingShipments: shipments,
        branches,
        currentUserId: currentUser.id,
        onProgress: (stage, done, total) => {
          setProgressText(total > 0 ? `${stage} (${done}/${total})` : stage);
        },
      });
      setSyncResult(res);
      if (onSyncCompleted) {
        await onSyncCompleted();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao sincronizar os embarques no banco de dados.');
    } finally {
      setIsSyncing(false);
      setProgressText('');
    }
  };

  const handleClose = () => {
    if (isSyncing) return;
    setSelectedFile(null);
    setParsed(null);
    setErrorMsg(null);
    setSyncResult(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-emerald-50 via-white to-sky-50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-600/30">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                Importar Relatório CTRC Detalhado (Atua) — Histórico de Embarques
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Importa CT-es históricos para o Histórico de Embarques, Relatórios e Financeiro sem duplicar registros.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSyncing}
            onClick={handleClose}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* Período */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                Data Inicial do Período
              </label>
              <input
                type="date"
                value={startDate}
                disabled={isSyncing}
                onChange={(e) => handleDateChange(e.target.value, endDate)}
                className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
              />
            </div>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                Data Final do Período
              </label>
              <input
                type="date"
                value={endDate}
                disabled={isSyncing}
                onChange={(e) => handleDateChange(startDate, e.target.value)}
                className="w-full px-3 py-2 rounded-xl text-xs sm:text-sm border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold"
              />
            </div>
          </div>

          {/* Upload */}
          <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-emerald-300 dark:border-emerald-700 hover:border-emerald-500 rounded-2xl cursor-pointer bg-emerald-50/40 dark:bg-emerald-950/15 transition-all">
            {isParsing ? (
              <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />
            ) : (
              <UploadCloud className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
            )}
            <div className="text-center">
              <p className="text-sm font-black text-slate-900 dark:text-white">
                {selectedFile ? selectedFile.name : 'Clique para selecionar a planilha ctrc_detalhado (.xls / .xlsx)'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Padrão oficial Atua TMS • Período filtrado: {startDate.split('-').reverse().join('/')} até {endDate.split('-').reverse().join('/')}
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              disabled={isSyncing}
              className="hidden"
            />
          </label>

          {errorMsg && (
            <div className="flex items-start gap-2 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {syncResult && (
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 space-y-2">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200 font-black text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>Sincronização histórica concluída com sucesso!</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-emerald-900 dark:text-emerald-100">
                <div className="p-2 rounded-xl bg-white/70 dark:bg-slate-900/50">
                  <span className="block text-[10px] text-slate-500 uppercase font-bold">Embarques Novos</span>
                  <strong className="text-sm">{syncResult.shipmentsCreated}</strong>
                </div>
                <div className="p-2 rounded-xl bg-white/70 dark:bg-slate-900/50">
                  <span className="block text-[10px] text-slate-500 uppercase font-bold">Atualizados</span>
                  <strong className="text-sm">{syncResult.shipmentsUpdated}</strong>
                </div>
                <div className="p-2 rounded-xl bg-white/70 dark:bg-slate-900/50">
                  <span className="block text-[10px] text-slate-500 uppercase font-bold">Cargas Fechadas</span>
                  <strong className="text-sm">{syncResult.cargosUpserted}</strong>
                </div>
                <div className="p-2 rounded-xl bg-white/70 dark:bg-slate-900/50">
                  <span className="block text-[10px] text-slate-500 uppercase font-bold">Clientes / Prod. Novos</span>
                  <strong className="text-sm">{syncResult.clientsCreated} / {syncResult.productsCreated}</strong>
                </div>
              </div>
            </div>
          )}

          {parsed && !syncResult && (
            <div className="space-y-4">
              {/* KPIs Prévia */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                  <span className="text-[10px] font-bold uppercase text-sky-700 dark:text-sky-300 flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5" /> CT-es no Período
                  </span>
                  <div className="text-xl font-black text-sky-900 dark:text-white mt-1">
                    {parsed.filteredRows.length}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    de {parsed.totalRowsInFile} lidos ({parsed.skippedOutOfPeriodCount} fora do período)
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5" /> Frete Bruto Empresa
                  </span>
                  <div className="text-lg font-black text-emerald-800 dark:text-emerald-200 mt-1">
                    {fmtCurrency(parsed.totalCompanyFreight)}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Motorista: {fmtCurrency(parsed.totalDriverFreight)}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                  <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300 flex items-center gap-1">
                    <Scale className="w-3.5 h-3.5" /> Volume Total
                  </span>
                  <div className="text-xl font-black text-amber-900 dark:text-amber-200 mt-1">
                    {parsed.totalTonnage.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {parsed.minDate.split('-').reverse().join('/')} a {parsed.maxDate.split('-').reverse().join('/')}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                  <span className="text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5" /> Filiais
                  </span>
                  <div className="text-xs font-bold text-indigo-900 dark:text-indigo-200 mt-1 space-y-0.5">
                    {Object.entries(parsed.byFilial).map(([fil, qty]) => (
                      <div key={fil} className="flex justify-between">
                        <span className="truncate">{fil}</span>
                        <span className="font-mono font-black">{qty}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Distribuição por mês */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <span className="block text-[11px] font-black uppercase text-slate-600 dark:text-slate-300 mb-2">
                  Distribuição Mensal dos Embarques
                </span>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(parsed.byMonth)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([ym, qty]) => {
                      const [y, m] = ym.split('-');
                      return (
                        <span
                          key={ym}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200"
                        >
                          {m}/{y}: <strong className="text-emerald-600 dark:text-emerald-400">{qty}</strong>
                        </span>
                      );
                    })}
                </div>
              </div>

              {/* Prévia das primeiras linhas */}
              <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-black text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="px-3 py-2">CT-e</th>
                        <th className="px-3 py-2">Emissão</th>
                        <th className="px-3 py-2">Pagador / Cliente</th>
                        <th className="px-3 py-2">Rota</th>
                        <th className="px-3 py-2">Motorista / Placa</th>
                        <th className="px-3 py-2 text-right">Peso</th>
                        <th className="px-3 py-2 text-right">Frete Emp.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {parsed.filteredRows.slice(0, 25).map(r => (
                        <tr key={r.cdCtrc} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-900 dark:text-white">{r.nrCtrc}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-300">{r.emissionDateYmd.split('-').reverse().join('/')}</td>
                          <td className="px-3 py-1.5 truncate max-w-[180px] text-slate-800 dark:text-slate-200" title={r.payerName}>{r.payerName}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-600 dark:text-slate-300">{r.origin} → {r.destination}</td>
                          <td className="px-3 py-1.5 truncate max-w-[160px] text-slate-700 dark:text-slate-300">{r.driverName} ({r.horsePlate})</td>
                          <td className="px-3 py-1.5 text-right font-mono">{r.weightTon.toFixed(2)} t</td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">{fmtCurrency(r.companyFreight)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {parsed.filteredRows.length > 25 && (
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 text-center font-semibold">
                    Exibindo 25 de {parsed.filteredRows.length} CT-es que serão sincronizados.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex items-center justify-between gap-3">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {isSyncing && progressText ? (
              <span className="inline-flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold">
                <Loader2 className="w-4 h-4 animate-spin" />
                {progressText}
              </span>
            ) : (
              'Todos os CT-es importados entram como Finalizado e sincronizam Relatórios e Financeiro.'
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSyncing}
              onClick={handleClose}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {syncResult ? 'Fechar' : 'Cancelar'}
            </button>
            {!syncResult && (
              <button
                type="button"
                disabled={!parsed || parsed.filteredRows.length === 0 || isSyncing}
                onClick={handleConfirmSync}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-md shadow-emerald-600/20 cursor-pointer"
              >
                {isSyncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Importar e Sincronizar {parsed ? `(${parsed.filteredRows.length})` : ''}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
