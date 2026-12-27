import React, { useMemo, useState } from 'react';
import {
  X,
  FileText,
  FileSpreadsheet,
  Search,
  Landmark,
  ArrowUpCircle,
  ArrowDownCircle,
  Wallet,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
  TrendingDown,
  Info,
  Calendar,
  Filter,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ProjectedBalanceLineItem {
  id: string;
  group: 'bank' | 'receivable' | 'payable' | 'received' | 'paid' | 'future_receivable';
  category: string;
  document: string;
  party: string;
  description: string;
  date: string;
  status: string;
  amount: number;
}

export interface ProjectedBalanceBreakdown {
  periodLabel: string;
  startDate: string | null;
  endDate: string | null;
  totalBankBalance: number;
  pendingReceivables: number;
  totalReceived: number;
  pendingPayables: number;
  totalPaid: number;
  projectedCashBalance: number;
  realizedCashFlow: number;
  futureReceivablesOutsidePeriod: number;
  receivablesByCategory: Array<{ category: string; count: number; total: number }>;
  payablesByCategory: Array<{ category: string; count: number; total: number }>;
  bankItems: ProjectedBalanceLineItem[];
  receivableItems: ProjectedBalanceLineItem[];
  payableItems: ProjectedBalanceLineItem[];
  receivedItems: ProjectedBalanceLineItem[];
  paidItems: ProjectedBalanceLineItem[];
  futureReceivableItems: ProjectedBalanceLineItem[];
}

interface ProjectedBalanceReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  breakdown: ProjectedBalanceBreakdown;
  onNavigateTab?: (tab: 'control-banking' | 'receivables' | 'payables' | 'treasury') => void;
}

const fmtBrl = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);

const fmtDateBr = (ymd?: string) => {
  if (!ymd) return '-';
  const clean = String(ymd).slice(0, 10);
  if (!clean.includes('-')) return clean;
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
};

type ActiveSection = 'resumo' | 'payable' | 'receivable' | 'bank' | 'future_receivable';

export const ProjectedBalanceReportModal: React.FC<ProjectedBalanceReportModalProps> = ({
  isOpen,
  onClose,
  breakdown,
  onNavigateTab,
}) => {
  const [activeSection, setActiveSection] = useState<ActiveSection>('resumo');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const activeList = useMemo<ProjectedBalanceLineItem[]>(() => {
    if (activeSection === 'payable') return breakdown.payableItems;
    if (activeSection === 'receivable') return breakdown.receivableItems;
    if (activeSection === 'bank') return breakdown.bankItems;
    if (activeSection === 'future_receivable') return breakdown.futureReceivableItems;
    return [];
  }, [activeSection, breakdown]);

  const availableCategories = useMemo(() => {
    return Array.from(new Set(activeList.map(i => i.category))).sort();
  }, [activeList]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeList
      .filter(item => {
        if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          item.party.toLowerCase().includes(q) ||
          item.document.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.status.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.amount - a.amount);
  }, [activeList, searchTerm, categoryFilter]);

  const filteredSum = useMemo(
    () => filteredItems.reduce((acc, i) => acc + (i.amount || 0), 0),
    [filteredItems]
  );

  if (!isOpen) return null;

  const isNegative = breakdown.projectedCashBalance < 0;
  const projectedIncludingFuture =
    breakdown.projectedCashBalance + breakdown.futureReceivablesOutsidePeriod;

  // Diagnósticos automáticos claros em linguagem direta
  const diagnosticNotes: Array<{ tone: 'amber' | 'sky' | 'rose' | 'emerald'; text: string }> = [];
  if (breakdown.totalBankBalance === 0) {
    diagnosticNotes.push({
      tone: 'amber',
      text: 'O Saldo Bancário está em R$ 0,00. Atualize ou concilie o saldo das contas bancárias (Controladoria Bancária / Tesouraria) para que o caixa real entre na projeção.',
    });
  }
  if (breakdown.futureReceivablesOutsidePeriod > 0) {
    diagnosticNotes.push({
      tone: 'sky',
      text: `Existem ${fmtBrl(breakdown.futureReceivablesOutsidePeriod)} (${breakdown.futureReceivableItems.length} título(s)) a receber com vencimento fora do período filtrado (ex.: próximo mês/ano). Somando esses títulos, o saldo projetado global vai para ${fmtBrl(projectedIncludingFuture)}.`,
    });
  }
  if (breakdown.realizedCashFlow > 0 && isNegative) {
    diagnosticNotes.push({
      tone: 'emerald',
      text: `Importante: o Saldo Projetado mede apenas o caixa atual + pendências futuras (A Receber − A Pagar), não representa prejuízo. No período filtrado, o realizado já está positivo em ${fmtBrl(breakdown.realizedCashFlow)} (Recebido ${fmtBrl(breakdown.totalReceived)} − Pago ${fmtBrl(breakdown.totalPaid)}).`,
    });
  }
  if (breakdown.payablesByCategory.length > 0 && breakdown.pendingPayables > 0) {
    const topPay = [...breakdown.payablesByCategory].sort((a, b) => b.total - a.total)[0];
    diagnosticNotes.push({
      tone: 'rose',
      text: `Maior peso no Contas a Pagar em aberto: "${topPay.category}" com ${fmtBrl(topPay.total)} (${topPay.count} lançamento(s)).`,
    });
  }

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const resumoRows = [
      ['RELATÓRIO ANALÍTICO DO SALDO PROJETADO — TRANSCUNHA'],
      ['Período Filtrado', breakdown.periodLabel],
      ['Gerado em', new Date().toLocaleString('pt-BR')],
      [],
      ['COMPONENTE', 'VALOR (R$)', 'OBSERVAÇÃO'],
      ['(+) Saldo Bancário Atual', breakdown.totalBankBalance, `${breakdown.bankItems.length} conta(s) considerada(s)`],
      ['(+) A Receber no Período (em aberto)', breakdown.pendingReceivables, `${breakdown.receivableItems.length} título(s)/CT-e(s)`],
      ['(-) A Pagar no Período (em aberto)', -breakdown.pendingPayables, `${breakdown.payableItems.length} lançamento(s)`],
      ['(=) SALDO PROJETADO DO PERÍODO', breakdown.projectedCashBalance, 'Saldo Bancário + A Receber - A Pagar'],
      [],
      ['(+) A Receber c/ Vencimento Futuro (fora do período)', breakdown.futureReceivablesOutsidePeriod, `${breakdown.futureReceivableItems.length} título(s)`],
      ['(=) SALDO PROJETADO GLOBAL (incl. vencimentos futuros)', projectedIncludingFuture, ''],
      [],
      ['REFERÊNCIA — FLUXO REALIZADO NO PERÍODO', '', ''],
      ['Total Recebido', breakdown.totalReceived, `${breakdown.receivedItems.length} item(ns)`],
      ['Total Pago', breakdown.totalPaid, `${breakdown.paidItems.length} item(ns)`],
      ['Saldo Realizado (Recebido - Pago)', breakdown.realizedCashFlow, ''],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumoRows), 'Resumo');

    const mapItemsSheet = (items: ProjectedBalanceLineItem[]) =>
      XLSX.utils.aoa_to_sheet([
        ['Categoria', 'Documento', 'Cliente / Favorecido', 'Descrição', 'Data', 'Status', 'Valor (R$)'],
        ...items.map(i => [
          i.category,
          i.document,
          i.party,
          i.description,
          fmtDateBr(i.date),
          i.status,
          Number((i.amount || 0).toFixed(2)),
        ]),
      ]);

    XLSX.utils.book_append_sheet(wb, mapItemsSheet(breakdown.payableItems), 'A Pagar (Aberto)');
    XLSX.utils.book_append_sheet(wb, mapItemsSheet(breakdown.receivableItems), 'A Receber (Aberto)');
    if (breakdown.futureReceivableItems.length > 0) {
      XLSX.utils.book_append_sheet(wb, mapItemsSheet(breakdown.futureReceivableItems), 'A Receber Futuro');
    }
    XLSX.utils.book_append_sheet(wb, mapItemsSheet(breakdown.bankItems), 'Contas Bancarias');

    XLSX.writeFile(wb, `relatorio_saldo_projetado_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('Relatório Analítico do Saldo Projetado — Transcunha', 14, 16);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`Período: ${breakdown.periodLabel}   |   Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, 22);

    autoTable(doc, {
      startY: 27,
      head: [['Componente da Projeção', 'Qtd.', 'Valor']],
      body: [
        ['(+) Saldo Bancário Atual', String(breakdown.bankItems.length), fmtBrl(breakdown.totalBankBalance)],
        ['(+) A Receber no Período (em aberto)', String(breakdown.receivableItems.length), fmtBrl(breakdown.pendingReceivables)],
        ['(-) A Pagar no Período (em aberto)', String(breakdown.payableItems.length), fmtBrl(-breakdown.pendingPayables)],
        ['(=) SALDO PROJETADO DO PERÍODO', '-', fmtBrl(breakdown.projectedCashBalance)],
        ['(+) A Receber com Vencimento Futuro (fora do período)', String(breakdown.futureReceivableItems.length), fmtBrl(breakdown.futureReceivablesOutsidePeriod)],
        ['(=) SALDO PROJETADO GLOBAL', '-', fmtBrl(projectedIncludingFuture)],
        ['Referência: Fluxo Realizado (Recebido − Pago)', '-', fmtBrl(breakdown.realizedCashFlow)],
      ],
      styles: { fontSize: 8.5, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 23, 42] },
    });

    const y1 = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 8 : 95;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Composição do A Pagar (em aberto) por Categoria', 14, y1);

    autoTable(doc, {
      startY: y1 + 3,
      head: [['Categoria', 'Lançamentos', 'Total']],
      body:
        breakdown.payablesByCategory.length > 0
          ? breakdown.payablesByCategory.map(c => [c.category, String(c.count), fmtBrl(c.total)])
          : [['Nenhum lançamento em aberto no período', '0', 'R$ 0,00']],
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [190, 18, 60] },
    });

    const y2 = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 8 : 140;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Composição do A Receber (em aberto) por Categoria', 14, y2);

    autoTable(doc, {
      startY: y2 + 3,
      head: [['Categoria', 'Títulos / CT-es', 'Total']],
      body:
        breakdown.receivablesByCategory.length > 0
          ? breakdown.receivablesByCategory.map(c => [c.category, String(c.count), fmtBrl(c.total)])
          : [['Nenhum recebível em aberto no período', '0', 'R$ 0,00']],
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [2, 132, 199] },
    });

    if (breakdown.payableItems.length > 0) {
      doc.addPage('a4', 'landscape');
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text(`Detalhamento — Contas a Pagar em Aberto (${breakdown.payableItems.length} itens)`, 14, 15);
      autoTable(doc, {
        startY: 19,
        head: [['Categoria', 'Documento', 'Favorecido', 'Descrição', 'Vencimento', 'Status', 'Valor']],
        body: breakdown.payableItems
          .slice()
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 150)
          .map(i => [
            i.category,
            i.document,
            i.party.slice(0, 32),
            i.description.slice(0, 42),
            fmtDateBr(i.date),
            i.status,
            fmtBrl(i.amount),
          ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [190, 18, 60] },
      });
    }

    if (breakdown.receivableItems.length > 0) {
      doc.addPage('a4', 'landscape');
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text(`Detalhamento — Contas a Receber em Aberto (${breakdown.receivableItems.length} itens)`, 14, 15);
      autoTable(doc, {
        startY: 19,
        head: [['Categoria', 'Documento', 'Cliente', 'Descrição', 'Vencimento', 'Status', 'Valor']],
        body: breakdown.receivableItems
          .slice()
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 150)
          .map(i => [
            i.category,
            i.document,
            i.party.slice(0, 32),
            i.description.slice(0, 42),
            fmtDateBr(i.date),
            i.status,
            fmtBrl(i.amount),
          ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [2, 132, 199] },
      });
    }

    doc.save(`relatorio_saldo_projetado_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-6xl w-full max-h-[93vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* HEADER */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-2xl shadow-md ${isNegative ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'}`}>
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black tracking-tight">
                  Relatório Analítico do Saldo Projetado
                </h3>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-sky-200 border border-white/15">
                  <Calendar className="w-3 h-3" />
                  {breakdown.periodLabel}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Auditoria completa da fórmula: <strong>Saldo Bancário + A Receber (aberto) − A Pagar (aberto)</strong>, item por item.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-sm cursor-pointer transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Exportar PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* EQUAÇÃO VISUAL DO SALDO PROJETADO */}
        <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => { setActiveSection('bank'); setCategoryFilter('all'); }}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                activeSection === 'bank'
                  ? 'border-emerald-500 ring-2 ring-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <Landmark className="w-3.5 h-3.5" /> (+) Saldo Bancário
              </span>
              <div className="text-lg sm:text-xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                {fmtBrl(breakdown.totalBankBalance)}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {breakdown.bankItems.length} conta(s) • Clique p/ detalhar
              </span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveSection('receivable'); setCategoryFilter('all'); }}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                activeSection === 'receivable'
                  ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/70 dark:bg-sky-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-400'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-sky-600 dark:text-sky-400 flex items-center gap-1">
                <ArrowUpCircle className="w-3.5 h-3.5" /> (+) A Receber (Aberto)
              </span>
              <div className="text-lg sm:text-xl font-black text-sky-700 dark:text-sky-300 mt-1">
                {fmtBrl(breakdown.pendingReceivables)}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {breakdown.receivableItems.length} título(s) no período • Clique p/ ver
              </span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveSection('payable'); setCategoryFilter('all'); }}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                activeSection === 'payable'
                  ? 'border-rose-500 ring-2 ring-rose-500/30 bg-rose-50/70 dark:bg-rose-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-rose-400'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-rose-600 dark:text-rose-400 flex items-center gap-1">
                <ArrowDownCircle className="w-3.5 h-3.5" /> (−) A Pagar (Aberto)
              </span>
              <div className="text-lg sm:text-xl font-black text-rose-700 dark:text-rose-300 mt-1">
                {fmtBrl(breakdown.pendingPayables)}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {breakdown.payableItems.length} lançamento(s) • Clique p/ auditar
              </span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveSection('resumo'); setCategoryFilter('all'); }}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                activeSection === 'resumo'
                  ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-50/80 dark:bg-amber-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-400'
              }`}
            >
              <span className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-400 flex items-center gap-1">
                {isNegative ? <TrendingDown className="w-3.5 h-3.5" /> : <TrendingUp className="w-3.5 h-3.5" />}
                (=) Saldo Projetado
              </span>
              <div className={`text-lg sm:text-xl font-black mt-1 ${isNegative ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {fmtBrl(breakdown.projectedCashBalance)}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Realizado (Rec − Pago): <strong>{fmtBrl(breakdown.realizedCashFlow)}</strong>
              </span>
            </button>
          </div>
        </div>

        {/* SUB-ABAS */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto shrink-0 bg-white dark:bg-slate-900">
          {[
            { id: 'resumo' as ActiveSection, label: 'Resumo & Diagnóstico' },
            { id: 'payable' as ActiveSection, label: `A Pagar em Aberto (${breakdown.payableItems.length})` },
            { id: 'receivable' as ActiveSection, label: `A Receber no Período (${breakdown.receivableItems.length})` },
            ...(breakdown.futureReceivableItems.length > 0
              ? [{ id: 'future_receivable' as ActiveSection, label: `A Receber Futuro / Fora do Período (${breakdown.futureReceivableItems.length})` }]
              : []),
            { id: 'bank' as ActiveSection, label: `Contas Bancárias (${breakdown.bankItems.length})` },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => { setActiveSection(tab.id); setCategoryFilter('all'); setSearchTerm(''); }}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                activeSection === tab.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* CORPO ROLÁVEL */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {activeSection === 'resumo' ? (
            <>
              {/* Diagnóstico Explicativo */}
              {diagnosticNotes.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Info className="w-4 h-4 text-blue-500" />
                    Por que o Saldo Projetado está neste valor?
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {diagnosticNotes.map((n, idx) => {
                      const toneStyles =
                        n.tone === 'amber'
                          ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                          : n.tone === 'sky'
                          ? 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
                          : n.tone === 'emerald'
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200';
                      return (
                        <div key={idx} className={`p-3 rounded-2xl border text-xs font-semibold flex items-start gap-2 ${toneStyles}`}>
                          {n.tone === 'emerald' ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <span>{n.text}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Comparativo de Composição: A Pagar x A Receber */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Composição A Pagar */}
                <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3 bg-rose-50/70 dark:bg-rose-950/30 border-b border-rose-200 dark:border-rose-900/60 flex items-center justify-between">
                    <span className="text-xs font-black uppercase text-rose-800 dark:text-rose-200">
                      Composição — A Pagar em Aberto
                    </span>
                    <span className="text-sm font-black text-rose-700 dark:text-rose-300">
                      {fmtBrl(breakdown.pendingPayables)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {breakdown.payablesByCategory.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">
                        Nenhum valor a pagar em aberto neste período.
                      </div>
                    ) : (
                      breakdown.payablesByCategory
                        .slice()
                        .sort((a, b) => b.total - a.total)
                        .map(cat => {
                          const pct = breakdown.pendingPayables > 0 ? (cat.total / breakdown.pendingPayables) * 100 : 0;
                          return (
                            <button
                              key={cat.category}
                              type="button"
                              onClick={() => { setActiveSection('payable'); setCategoryFilter(cat.category); }}
                              className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-slate-800 dark:text-slate-100">
                                  {cat.category} <span className="text-slate-400 font-normal">({cat.count})</span>
                                </span>
                                <span className="font-mono font-black text-rose-600 dark:text-rose-400">
                                  {fmtBrl(cat.total)} <span className="text-[10px] text-slate-400">({pct.toFixed(1)}%)</span>
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div className="h-full bg-rose-500 rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                              </div>
                            </button>
                          );
                        })
                    )}
                  </div>
                </div>

                {/* Composição A Receber */}
                <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-3 bg-sky-50/70 dark:bg-sky-950/30 border-b border-sky-200 dark:border-sky-900/60 flex items-center justify-between">
                    <span className="text-xs font-black uppercase text-sky-800 dark:text-sky-200">
                      Composição — A Receber em Aberto
                    </span>
                    <span className="text-sm font-black text-sky-700 dark:text-sky-300">
                      {fmtBrl(breakdown.pendingReceivables)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {breakdown.receivablesByCategory.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">
                        Nenhum valor a receber em aberto dentro deste período.
                      </div>
                    ) : (
                      breakdown.receivablesByCategory
                        .slice()
                        .sort((a, b) => b.total - a.total)
                        .map(cat => {
                          const pct = breakdown.pendingReceivables > 0 ? (cat.total / breakdown.pendingReceivables) * 100 : 0;
                          return (
                            <button
                              key={cat.category}
                              type="button"
                              onClick={() => { setActiveSection('receivable'); setCategoryFilter(cat.category); }}
                              className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-slate-800 dark:text-slate-100">
                                  {cat.category} <span className="text-slate-400 font-normal">({cat.count})</span>
                                </span>
                                <span className="font-mono font-black text-sky-600 dark:text-sky-400">
                                  {fmtBrl(cat.total)} <span className="text-[10px] text-slate-400">({pct.toFixed(1)}%)</span>
                                </span>
                              </div>
                              <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div className="h-full bg-sky-500 rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                              </div>
                            </button>
                          );
                        })
                    )}
                    {breakdown.futureReceivablesOutsidePeriod > 0 && (
                      <button
                        type="button"
                        onClick={() => { setActiveSection('future_receivable'); setCategoryFilter('all'); }}
                        className="w-full text-left px-4 py-3 bg-indigo-50/50 dark:bg-indigo-950/20 hover:bg-indigo-100/60 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-indigo-800 dark:text-indigo-200">
                            A Receber com Vencimento Futuro (fora do período) ({breakdown.futureReceivableItems.length})
                          </span>
                          <span className="font-mono font-black text-indigo-700 dark:text-indigo-300">
                            {fmtBrl(breakdown.futureReceivablesOutsidePeriod)}
                          </span>
                        </div>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Quadro Comparativo: Fluxo Realizado vs Fluxo Projetado */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400">
                    Total Recebido no Período
                  </span>
                  <div className="text-lg font-black text-teal-600 dark:text-teal-400">
                    {fmtBrl(breakdown.totalReceived)}
                  </div>
                  <span className="text-[11px] text-slate-500">{breakdown.receivedItems.length} entrada(s) baixada(s)</span>
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400">
                    Total Pago no Período
                  </span>
                  <div className="text-lg font-black text-orange-600 dark:text-orange-400">
                    {fmtBrl(breakdown.totalPaid)}
                  </div>
                  <span className="text-[11px] text-slate-500">{breakdown.paidItems.length} saída(s) liquidada(s)</span>
                </div>
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400">
                    Resultado Realizado (Recebido − Pago)
                  </span>
                  <div className={`text-lg font-black ${breakdown.realizedCashFlow >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {fmtBrl(breakdown.realizedCashFlow)}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Saldo projetado global (c/ futuros): <strong>{fmtBrl(projectedIncludingFuture)}</strong>
                  </span>
                </div>
              </div>
            </>
          ) : (
            /* TABELA ANALÍTICA ITEM POR ITEM */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                      placeholder="Buscar por cliente, favorecido, CT-e, fatura ou descrição..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  {availableCategories.length > 1 && (
                    <div className="inline-flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-slate-400" />
                      <select
                        value={categoryFilter}
                        onChange={e => setCategoryFilter(e.target.value)}
                        className="px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none cursor-pointer"
                      >
                        <option value="all">Todas as Categorias</option>
                        {availableCategories.map(cat => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-3 py-2 rounded-xl">
                  {filteredItems.length} item(ns) • Total:{' '}
                  <span className="font-mono font-black text-blue-600 dark:text-blue-400">{fmtBrl(filteredSum)}</span>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                <div className="max-h-[46vh] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-black text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5">Categoria</th>
                        <th className="px-3 py-2.5">Documento</th>
                        <th className="px-3 py-2.5">Cliente / Favorecido</th>
                        <th className="px-3 py-2.5">Descrição</th>
                        <th className="px-3 py-2.5">Data</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            Nenhum lançamento encontrado para os filtros aplicados.
                          </td>
                        </tr>
                      ) : (
                        filteredItems.slice(0, 300).map(item => (
                          <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-3 py-2 font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                              {item.category}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {item.document || '-'}
                            </td>
                            <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white max-w-[200px] truncate" title={item.party}>
                              {item.party}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300 max-w-[240px] truncate" title={item.description}>
                              {item.description}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {fmtDateBr(item.date)}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                  item.status.toLowerCase().includes('vencid') || item.status.toLowerCase().includes('atras')
                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                    : item.status.toLowerCase().includes('recebid') || item.status.toLowerCase().includes('pago') || item.status.toLowerCase().includes('ativ')
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                                }`}
                              >
                                {item.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-black text-slate-900 dark:text-white whitespace-nowrap">
                              {fmtBrl(item.amount)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {filteredItems.length > 300 && (
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 text-center font-semibold">
                    Exibindo os 300 maiores lançamentos de {filteredItems.length}. Use Exportar Excel para ver todos.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {onNavigateTab && (
              <>
                <button
                  type="button"
                  onClick={() => { onClose(); onNavigateTab('control-banking'); }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 cursor-pointer"
                >
                  Ajustar Saldo Bancário
                </button>
                <button
                  type="button"
                  onClick={() => { onClose(); onNavigateTab('receivables'); }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-600/10 hover:bg-sky-600/20 text-sky-700 dark:text-sky-300 border border-sky-500/30 cursor-pointer"
                >
                  Ir p/ Contas a Receber
                </button>
                <button
                  type="button"
                  onClick={() => { onClose(); onNavigateTab('payables'); }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600/10 hover:bg-rose-600/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 cursor-pointer"
                >
                  Ir p/ Contas a Pagar
                </button>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Fechar Relatório
          </button>
        </div>
      </div>
    </div>
  );
};
