import React, { useState, useMemo } from 'react';
import type { ThirdLevelFinancialResult } from '../../utils/financialCalculations';
import { calculateFirstResult, calculateSecondResult, calculateThirdResult } from '../../utils/financialCalculations';
import type { Shipment, Cargo, FinancialTransaction, User } from '../../types';
import { ShipmentStatus } from '../../types';
import { getStandardPeriodRange, getShipmentEffectiveDate, parseDateToYmd, StandardPeriodFilter, toLocalYmd } from '../../utils';
import { PeriodFilterBar } from '../common/PeriodFilterBar';
import { CalcInfoTooltip } from '../common/CalcInfoTooltip';
import { FinancialAuditLogButton } from './FinancialAuditLogModal';
import { Target, TrendingUp, BarChart3, ArrowUpRight, ArrowDownLeft, ShieldCheck, CalendarClock } from 'lucide-react';

interface ThirdResultTabProps {
  data: ThirdLevelFinancialResult;
  shipments?: Shipment[];
  cargos?: Cargo[];
  transactions?: FinancialTransaction[];
  users?: User[];
  currentUser?: User | null;
  sharedPeriodFilter?: StandardPeriodFilter;
  sharedCustomStartDate?: string;
  sharedCustomEndDate?: string;
  onSharedPeriodFilterChange?: (val: StandardPeriodFilter) => void;
  onSharedCustomStartDateChange?: (val: string) => void;
  onSharedCustomEndDateChange?: (val: string) => void;
}

export const ThirdResultTab: React.FC<ThirdResultTabProps> = ({ 
  data,
  shipments = [],
  cargos = [],
  transactions = [],
  users = [],
  sharedPeriodFilter,
  sharedCustomStartDate,
  sharedCustomEndDate,
  onSharedPeriodFilterChange,
  onSharedCustomStartDateChange,
  onSharedCustomEndDateChange,
}) => {
  const [localPeriodFilter, setLocalPeriodFilter] = useState<StandardPeriodFilter>(sharedPeriodFilter ?? 'mes');
  const [localCustomStartDate, setLocalCustomStartDate] = useState<string>(() => {
    if (sharedCustomStartDate) return sharedCustomStartDate;
    const now = new Date();
    return toLocalYmd(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [localCustomEndDate, setLocalCustomEndDate] = useState<string>(() => sharedCustomEndDate || toLocalYmd(new Date()));
  const periodFilter = sharedPeriodFilter ?? localPeriodFilter;
  const customStartDate = sharedCustomStartDate ?? localCustomStartDate;
  const customEndDate = sharedCustomEndDate ?? localCustomEndDate;
  const setPeriodFilter = (val: StandardPeriodFilter) => {
    setLocalPeriodFilter(val);
    onSharedPeriodFilterChange?.(val);
  };
  const setCustomStartDate = (val: string) => {
    setLocalCustomStartDate(val);
    onSharedCustomStartDateChange?.(val);
  };
  const setCustomEndDate = (val: string) => {
    setLocalCustomEndDate(val);
    onSharedCustomEndDateChange?.(val);
  };

  const { startDate, endDate } = useMemo(
    () => getStandardPeriodRange(periodFilter, customStartDate, customEndDate),
    [periodFilter, customStartDate, customEndDate]
  );

  // Recalcula dinamicamente com base no período selecionado caso embarques estejam disponíveis
  const currentResult = useMemo(() => {
    if (!shipments || shipments.length === 0) return data;

    const validShipments = shipments.filter(s => {
      if (s.status === ShipmentStatus.Cancelado) return false;
      const sDate = getShipmentEffectiveDate(s) || (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) || s.createdAt?.split('T')[0];
      if (!sDate) return false;
      if (startDate && sDate < startDate) return false;
      if (endDate && sDate > endDate) return false;
      return true;
    });

    const validTransactions = (transactions || []).filter(t => {
      if (t.status === 'Cancelado') return false;
      const tDate = t.paymentDate || t.dueDate || t.createdAt?.split('T')[0];
      if (!tDate) return false;
      if (startDate && tDate < startDate) return false;
      if (endDate && tDate > endDate) return false;
      return true;
    });

    const first = calculateFirstResult(validShipments, cargos || []);
    const second = calculateSecondResult(first, validTransactions);
    return calculateThirdResult(second, validTransactions);
  }, [data, shipments, cargos, transactions, startDate, endDate]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-emerald-950 via-teal-950 to-slate-950 p-6 rounded-3xl text-white shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs uppercase font-bold tracking-widest text-emerald-400">
                Visão Estratégica, EBITDA & Projeções
              </span>
              <FinancialAuditLogButton module="result-3" users={users} variant="header" />
            </div>
            <h2 className="text-2xl font-black mt-1">3º Resultado Financeiro</h2>
            <p className="text-sm text-emerald-200/90 mt-1 max-w-2xl">
              Resultado Líquido Final da empresa após receitas e despesas financeiras, margens estratégicas de lucro e projeções de fluxo de caixa futuro.
            </p>
          </div>
          <div className="relative text-right bg-white/10 backdrop-blur-md px-5 py-3.5 rounded-2xl border border-white/10 shrink-0">
            <CalcInfoTooltip
              title="Margem Líquida (3º Resultado)"
              formula="(Resultado Líquido ÷ Receita Bruta Total) × 100"
              placement="top-left"
              tone="dark"
              items={[
                { label: 'Resultado Líquido', value: formatCurrency(currentResult.netResult), sign: 'info', highlight: 'emerald' },
                { label: 'Receita Bruta Total', value: formatCurrency(currentResult.totalGrossRevenue), sign: 'info', highlight: 'cyan' },
                { label: 'Margem Líquida', value: `${currentResult.netMarginPercent.toFixed(1)}%`, sign: '=', highlight: 'emerald' },
              ]}
              description="Percentual do faturamento bruto que se converte em lucro líquido final após deduções operacionais, administrativas e financeiras."
            />
            <span className="text-xs text-emerald-200 font-semibold block pl-6">Margem Líquida</span>
            <span className="text-3xl font-black text-emerald-300">{currentResult.netMarginPercent.toFixed(1)}%</span>
            <span className="text-xs text-white/70 block mt-0.5">{formatCurrency(currentResult.netResult)}</span>
          </div>
        </div>
      </div>

      {/* Barra de Filtros de Período */}
      <PeriodFilterBar
        value={periodFilter}
        onChange={setPeriodFilter}
        customStartDate={customStartDate}
        customEndDate={customEndDate}
        onCustomStartChange={setCustomStartDate}
        onCustomEndChange={setCustomEndDate}
        startDate={startDate}
        endDate={endDate}
      />

      {/* Top Strategic KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="relative bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 border-l-4 border-l-teal-500">
          <CalcInfoTooltip
            title="EBITDA Gerencial"
            formula="Resultado Operacional (2º Resultado) antes de Juros e Desp. Financeiras"
            placement="top-right"
            items={[
              { label: 'Receita Bruta', value: formatCurrency(currentResult.totalGrossRevenue), sign: '+', highlight: 'cyan' },
              { label: 'EBITDA Gerencial', value: formatCurrency(currentResult.ebitda), sign: '=', highlight: 'emerald' },
            ]}
            description="Mede a geração pura de caixa operacional da transportadora antes dos impactos bancários, tarifas e juros."
          />
          <span className="text-xs font-semibold text-slate-400 uppercase pr-6 block">EBITDA Gerencial</span>
          <div className="text-2xl font-extrabold text-teal-600 dark:text-teal-400 mt-1">
            {formatCurrency(currentResult.ebitda)}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">
            Geração de caixa operacional
          </span>
        </div>

        <div className="relative bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 border-l-4 border-l-rose-500">
          <CalcInfoTooltip
            title="Despesas Financeiras / Juros"
            formula="Σ Tarifas Bancárias + Juros + IOF + Taxas de Antecipação"
            placement="top-right"
            items={[
              { label: 'Despesas Financeiras', value: formatCurrency(currentResult.financialExpenses), sign: '=', highlight: 'rose' },
              {
                label: '% sobre Receita Bruta',
                value: `${currentResult.totalGrossRevenue > 0 ? ((currentResult.financialExpenses / currentResult.totalGrossRevenue) * 100).toFixed(2) : '0.00'}%`,
                sign: 'info',
                highlight: 'amber',
              },
            ]}
            description="Lançamentos financeiros classificados como despesas bancárias, juros, IOF e custos de antecipação dentro do período filtrado (exclui cancelados)."
          />
          <span className="text-xs font-semibold text-slate-400 uppercase pr-6 block">Despesas Financeiras / Juros</span>
          <div className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 mt-1">
            {formatCurrency(currentResult.financialExpenses)}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">
            Tarifas bancárias e taxas de antecipação
          </span>
        </div>

        <div className="relative bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 border-l-4 border-l-emerald-500">
          <CalcInfoTooltip
            title="3º Resultado (Líquido Final)"
            formula="2º Resultado (Operacional) + Receitas Financeiras − Despesas Financeiras"
            placement="top-right"
            items={[
              { label: '2º Resultado (Operacional)', value: formatCurrency(currentResult.operatingResult), sign: '+', highlight: 'indigo' },
              { label: 'Receitas Financeiras', value: formatCurrency(currentResult.financialIncomes), sign: '+', highlight: 'emerald' },
              { label: 'Despesas Financeiras', value: formatCurrency(currentResult.financialExpenses), sign: '-', highlight: 'rose' },
              { label: 'Resultado Líquido Final', value: formatCurrency(currentResult.netResult), sign: '=', highlight: 'emerald' },
            ]}
            description="Lucro líquido efetivo consolidado após todas as deduções operacionais, fiscais, administrativas e financeiras do período."
          />
          <span className="text-xs font-semibold text-slate-400 uppercase pr-6 block">3º Resultado (Líquido)</span>
          <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(currentResult.netResult)}
          </div>
          <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold mt-1 block">
            Margem Líquida de {currentResult.netMarginPercent.toFixed(1)}%
          </span>
        </div>

        <div className="relative bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <CalcInfoTooltip
            title="Projeção de Caixa (30 Dias)"
            formula="Recebimentos Previstos (30d) − Pagamentos Previstos (30d)"
            placement="top-right"
            items={[
              { label: 'Recebimentos Previstos (30d)', value: formatCurrency(currentResult.projectedReceivables30d), sign: '+', highlight: 'emerald' },
              { label: 'Pagamentos Previstos (30d)', value: formatCurrency(currentResult.projectedPayables30d), sign: '-', highlight: 'rose' },
              {
                label: 'Saldo Líquido Previsto',
                value: formatCurrency(currentResult.projectedCashFlow30d),
                sign: '=',
                highlight: currentResult.projectedCashFlow30d >= 0 ? 'cyan' : 'rose',
              },
            ]}
            description="Diferença entre recebíveis e pagáveis em aberto programados para vencer nos próximos 30 dias."
          />
          <span className="text-xs font-semibold text-slate-400 uppercase pr-6 block">Projeção Caixa (30 dias)</span>
          <div className={`text-2xl font-extrabold mt-1 ${currentResult.projectedCashFlow30d >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {formatCurrency(currentResult.projectedCashFlow30d)}
          </div>
          <span className="text-xs text-slate-500 mt-1 block">
            Recebíveis (-) Pagáveis programados
          </span>
        </div>
      </div>

      {/* DRE Estruturada 3º Nível */}
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-200 dark:border-slate-700">
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">
            Demonstração do 3º Resultado (Estratégico / Final)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Consolidação do resultado líquido final após despesas financeiras bancárias e fiscais.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-700">
          {/* Base: 2º Resultado */}
          <div className="p-4 flex items-center justify-between bg-indigo-50/40 dark:bg-indigo-950/20">
            <div className="flex items-center gap-3">
              <div className="w-2.5 h-2.5 rounded-full bg-indigo-600" />
              <span className="font-bold text-indigo-950 dark:text-indigo-200 text-sm">
                (+) Resultado Operacional Gerencial (2º Resultado)
              </span>
            </div>
            <div className="flex items-center gap-6">
              <span className="text-xs text-indigo-700 font-semibold">{currentResult.operatingMarginPercent.toFixed(1)}%</span>
              <span className="font-black text-indigo-700 dark:text-indigo-300 text-base w-36 text-right">
                {formatCurrency(currentResult.operatingResult)}
              </span>
            </div>
          </div>

          {/* Despesas Financeiras */}
          <div className="p-4 flex items-center justify-between">
            <div className="flex items-center gap-3 pl-4">
              <span className="text-rose-500 font-bold text-sm">(-)</span>
              <div>
                <span className="text-slate-700 dark:text-slate-300 text-sm font-medium">Despesas Financeiras & Bancárias</span>
                <span className="block text-xs text-slate-400">Tarifas de cobrança, juros bancários, taxas de antecipação e IOF</span>
              </div>
            </div>
            <div className="flex items-center gap-6">
              <span className="text-xs text-rose-500 font-medium">
                {currentResult.totalGrossRevenue > 0 ? ((currentResult.financialExpenses / currentResult.totalGrossRevenue) * 100).toFixed(1) : 0}%
              </span>
              <span className="font-bold text-rose-600 text-sm w-36 text-right">
                - {formatCurrency(currentResult.financialExpenses)}
              </span>
            </div>
          </div>

          {/* Receitas Financeiras */}
          {currentResult.financialIncomes > 0 && (
            <div className="p-4 flex items-center justify-between">
              <div className="flex items-center gap-3 pl-4">
                <span className="text-emerald-500 font-bold text-sm">(+)</span>
                <div>
                  <span className="text-slate-700 dark:text-slate-300 text-sm font-medium">Receitas Financeiras & Outras Receitas</span>
                  <span className="block text-xs text-slate-400">Rendimentos de aplicações e descontos obtidos</span>
                </div>
              </div>
              <div className="flex items-center gap-6">
                <span className="font-bold text-emerald-600 text-sm w-36 text-right">
                  + {formatCurrency(currentResult.financialIncomes)}
                </span>
              </div>
            </div>
          )}

          {/* 3º Resultado Final */}
          <div className="p-5 flex items-center justify-between bg-emerald-50/90 dark:bg-emerald-950/50">
            <div className="flex items-center gap-3">
              <div className="w-3.5 h-3.5 rounded-full bg-emerald-600 flex items-center justify-center text-white text-[9px] font-bold">★</div>
              <div>
                <span className="font-black text-emerald-950 dark:text-emerald-100 text-base">(=) 3º RESULTADO: Resultado Líquido Final da Empresa</span>
                <span className="block text-xs text-emerald-700 dark:text-indigo-300 mt-0.5">Resultado líquido consolidado à disposição dos sócios e reinvestimento</span>
              </div>
            </div>
            <div className="flex items-center gap-6">
              <span className="text-sm font-black text-emerald-700 dark:text-emerald-300 px-3.5 py-1 bg-emerald-100 dark:bg-emerald-900/60 rounded-full">
                {currentResult.netMarginPercent.toFixed(1)}% Líquido
              </span>
              <span className="font-black text-emerald-700 dark:text-emerald-300 text-2xl w-36 text-right">
                {formatCurrency(currentResult.netResult)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Projeção de Fluxo de Caixa Futuro */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-50 dark:bg-blue-950/50 text-blue-600 rounded-xl">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-base">Projeção de Fluxo de Caixa (Próximos 30 Dias)</h4>
            <p className="text-xs text-slate-500">Estimativa baseada nos vencimentos de recebíveis e despesas em aberto.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="relative p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700">
            <CalcInfoTooltip
              title="Recebimentos Previstos (30d)"
              formula="Σ Transações a Receber Pendentes (próximos 30 dias)"
              placement="top-right"
              items={[{ label: 'Previsto (30d)', value: formatCurrency(currentResult.projectedReceivables30d), sign: '=', highlight: 'emerald' }]}
              description="Total de entradas financeiras pendentes com vencimento previsto na janela de 30 dias."
            />
            <span className="text-xs font-semibold text-slate-500 uppercase pr-6 block">Recebimentos Previstos (30d)</span>
            <div className="text-xl font-bold text-emerald-600 mt-1">
              {formatCurrency(currentResult.projectedReceivables30d)}
            </div>
          </div>

          <div className="relative p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700">
            <CalcInfoTooltip
              title="Pagamentos Previstos (30d)"
              formula="Σ Transações a Pagar Pendentes (próximos 30 dias)"
              placement="top-right"
              items={[{ label: 'Previsto (30d)', value: formatCurrency(currentResult.projectedPayables30d), sign: '=', highlight: 'rose' }]}
              description="Total de obrigações e despesas pendentes com vencimento previsto na janela de 30 dias."
            />
            <span className="text-xs font-semibold text-slate-500 uppercase pr-6 block">Pagamentos Previstos (30d)</span>
            <div className="text-xl font-bold text-rose-600 mt-1">
              {formatCurrency(currentResult.projectedPayables30d)}
            </div>
          </div>

          <div className="relative p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-700">
            <CalcInfoTooltip
              title="Saldo Líquido Previsto (30d)"
              formula="Recebimentos Previstos (30d) − Pagamentos Previstos (30d)"
              placement="top-right"
              items={[
                { label: 'Recebimentos (30d)', value: formatCurrency(currentResult.projectedReceivables30d), sign: '+', highlight: 'emerald' },
                { label: 'Pagamentos (30d)', value: formatCurrency(currentResult.projectedPayables30d), sign: '-', highlight: 'rose' },
                {
                  label: 'Saldo Previsto',
                  value: formatCurrency(currentResult.projectedCashFlow30d),
                  sign: '=',
                  highlight: currentResult.projectedCashFlow30d >= 0 ? 'cyan' : 'rose',
                },
              ]}
              description="Saldo projetado de geração ou consumo de caixa operacional para os próximos 30 dias."
            />
            <span className="text-xs font-semibold text-slate-500 uppercase pr-6 block">Saldo Líquido Previsto (30d)</span>
            <div className={`text-xl font-bold mt-1 ${currentResult.projectedCashFlow30d >= 0 ? 'text-blue-600' : 'text-rose-600'}`}>
              {formatCurrency(currentResult.projectedCashFlow30d)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
