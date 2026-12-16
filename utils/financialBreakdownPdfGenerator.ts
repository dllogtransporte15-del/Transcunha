import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { addPdfLogo, COMPANY_MATRIZ_INFO } from './pdfGenerator';
import type { FinancialBreakdownEntry } from '../components/financial/FinancialFieldBreakdownModal';

const formatCurrency = (val: number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val) || 0);

const sanitizeFileName = (raw: string): string =>
  String(raw || 'relatorio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

const BRANCH_LABEL_BY_UF: Record<string, string> = {
  MG: 'MG • 0001-92',
  SP: 'SP • 0002-73',
  GO: 'GO • 0004-35',
  PR: 'PR • 0003-54',
};

function drawPdfHeader(
  doc: jsPDF,
  opts: {
    moduleLabel: string;
    title: string;
    subtitle?: string;
    periodLabel?: string;
    filterNote?: string;
    logo?: string | null;
  }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Dark corporate header bar
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Accent bottom stripe
  doc.setFillColor(37, 99, 235); // blue-600
  doc.rect(0, 27.2, pageWidth, 1.2, 'F');

  // Logo on top-right
  const hasLogo = addPdfLogo(doc, opts.logo, {
    x: pageWidth - 46,
    y: 5.5,
    width: 34,
    height: 16,
    align: 'right',
  });

  if (!hasLogo) {
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('TRANSCUNHA LOGÍSTICA', pageWidth - 12, 13, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(COMPANY_MATRIZ_INFO.cnpjLine, pageWidth - 12, 18, { align: 'right' });
  }

  // Module tag
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(96, 165, 250); // blue-400
  doc.text(opts.moduleLabel.toUpperCase(), 12, 8.5);

  // Main title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text(opts.title, 12, 16);

  // Subtitle + Period + Emission timestamp
  const metaParts: string[] = [];
  if (opts.subtitle) metaParts.push(opts.subtitle);
  if (opts.periodLabel) metaParts.push(`Período: ${opts.periodLabel}`);
  if (opts.filterNote) metaParts.push(opts.filterNote);
  const nowStr = new Date().toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  metaParts.push(`Emitido em: ${nowStr}`);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text(metaParts.join('  •  '), 12, 22.8);

  return 33;
}

function drawPageFooters(doc: jsPDF, leftFooterText: string) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(12, pageHeight - 10, pageWidth - 12, pageHeight - 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(leftFooterText, 12, pageHeight - 6);
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - 12, pageHeight - 6, { align: 'right' });
  }
}

/**
 * 1. Gera PDF analítico do modal de detalhamento de campo (1º Resultado / 2º Resultado)
 * Ex: "Total pg Saldo", "Total pg Adiantamento", "PIS / COFINS", "ICMS GO", "Pedágio", etc.
 */
export function generateFinancialBreakdownPdf(params: {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  contextLabel?: string;
  searchTerm?: string;
  entries: FinancialBreakdownEntry[];
  showBillingBranch?: boolean;
  showGuiaIcms?: boolean;
  companyLogo?: string | null;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const totalValue = params.entries.reduce((acc, item) => acc + (Number(item.value) || 0), 0);
  const count = params.entries.length;
  const avgValue = count > 0 ? totalValue / count : 0;

  let curY = drawPdfHeader(doc, {
    moduleLabel: params.contextLabel || 'Transcunha • Detalhamento Financeiro por Embarque',
    title: params.title,
    subtitle: params.subtitle,
    periodLabel: params.periodLabel,
    filterNote: params.searchTerm?.trim() ? `Busca ativa: "${params.searchTerm.trim()}"` : undefined,
    logo: params.companyLogo,
  });

  // Summary KPI Cards Strip
  const cardGap = 4;
  const cardW = (pageWidth - 24 - cardGap * 2) / 3;
  const cardH = 14;

  const drawKpi = (x: number, label: string, value: string, highlight = false) => {
    if (highlight) {
      doc.setFillColor(239, 246, 255); // blue-50
      doc.setDrawColor(147, 197, 253); // blue-300
    } else {
      doc.setFillColor(248, 250, 252); // slate-50
      doc.setDrawColor(226, 232, 240); // slate-200
    }
    doc.setLineWidth(0.3);
    doc.roundedRect(x, curY, cardW, cardH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(label.toUpperCase(), x + 4, curY + 5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    if (highlight) {
      doc.setTextColor(29, 78, 216); // blue-700
    } else {
      doc.setTextColor(15, 23, 42); // slate-900
    }
    doc.text(value, x + 4, curY + 11.2);
  };

  drawKpi(12, 'Quantidade de Embarques', `${count} ${count === 1 ? 'embarque' : 'embarques'}`);
  drawKpi(12 + cardW + cardGap, 'Média por Embarque', formatCurrency(avgValue));
  drawKpi(12 + (cardW + cardGap) * 2, 'Total do Campo', formatCurrency(totalValue), true);

  curY += cardH + 4;

  const showBranch = Boolean(params.showBillingBranch) || params.entries.some((e) => Boolean(e.billingBranchUf));
  const showGuia = Boolean(params.showGuiaIcms) || params.entries.some((e) => e.isGuiaAntecipada !== undefined);

  const headRow: string[] = ['#', 'Embarque', 'CT-e', 'Data', 'Cliente / Rota', 'Motorista / Placa'];
  if (showBranch) headRow.push('Filial Faturadora');
  if (showGuia) headRow.push('Guia ICMS');
  headRow.push('Valor (R$)');

  const bodyRows = params.entries.map((item, idx) => {
    const embarqueCol = item.note ? `${item.shipmentId}\n(${item.note})` : item.shipmentId;
    const cteCol = item.cteNumber && item.cteNumber !== '-' ? item.cteNumber : '-';
    const dateCol = item.date || '-';
    const clienteCol = item.route ? `${item.clientName}\n${item.route}` : item.clientName || '-';
    const driverCol = item.plate
      ? `${item.driverName || '-'}\nPlaca: ${item.plate}`
      : item.driverName || '-';

    const row: string[] = [
      String(idx + 1),
      embarqueCol,
      cteCol,
      dateCol,
      clienteCol,
      driverCol,
    ];

    if (showBranch) {
      const uf = item.billingBranchUf || 'MG';
      row.push(BRANCH_LABEL_BY_UF[uf] || `${uf} • 0001-92`);
    }
    if (showGuia) {
      row.push(
        item.isGuiaAntecipada
          ? `Guia Antecipada${item.originUf ? ` (${item.originUf})` : ''}`
          : `Apuração Filial${item.originUf ? ` (${item.originUf})` : ''}`
      );
    }
    row.push(formatCurrency(item.value));
    return row;
  });

  // Footer total row
  const footRow: string[] = ['', `TOTAL (${count} ${count === 1 ? 'registro' : 'registros'})`, '', '', '', ''];
  if (showBranch) footRow.push('');
  if (showGuia) footRow.push('');
  footRow.push(formatCurrency(totalValue));

  const lastColIdx = headRow.length - 1;

  autoTable(doc, {
    startY: curY,
    margin: { left: 12, right: 12, bottom: 14 },
    head: [headRow],
    body: bodyRows,
    foot: [footRow],
    showFoot: 'lastPage',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    footStyles: {
      fillColor: [239, 246, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8.5,
      lineColor: [147, 197, 253],
      lineWidth: 0.3,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center', textColor: [100, 116, 139] },
      1: { cellWidth: 26, fontStyle: 'bold' },
      2: { cellWidth: 18, halign: 'center' },
      3: { cellWidth: 22, halign: 'center' },
      [lastColIdx]: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index === lastColIdx) {
        data.cell.styles.halign = 'right';
      }
      if (data.section === 'foot' && data.column.index === lastColIdx) {
        data.cell.styles.halign = 'right';
        data.cell.styles.textColor = [29, 78, 216];
      }
      if (showGuia && data.section === 'body') {
        const guiaColIdx = showBranch ? 7 : 6;
        if (data.column.index === guiaColIdx && String(data.cell.raw || '').startsWith('Guia Antecipada')) {
          data.cell.styles.textColor = [180, 83, 9]; // amber-700
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });

  drawPageFooters(
    doc,
    `${COMPANY_MATRIZ_INFO.name} • ${COMPANY_MATRIZ_INFO.cnpjLine} • ${params.title}`
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  doc.save(`detalhamento_${sanitizeFileName(params.title)}_${dateStamp}.pdf`);
}

/**
 * 2. Gera PDF analítico do Drawer de Auditoria da Gestão Financeira / Tesouraria
 */
export function generateTreasuryAuditDrawerPdf(params: {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  searchTerm?: string;
  items: Array<{
    id: string;
    source: string;
    party: string;
    description: string;
    date: string;
    status: string;
    bankAccount?: string;
    receiptUrl?: string;
    amount: number;
  }>;
  companyLogo?: string | null;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  const totalValue = params.items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
  const count = params.items.length;

  let curY = drawPdfHeader(doc, {
    moduleLabel: 'Transcunha • Gestão Financeira & Tesouraria (Auditoria Analítica)',
    title: params.title,
    subtitle: params.subtitle,
    periodLabel: params.periodLabel,
    filterNote: params.searchTerm?.trim() ? `Busca ativa: "${params.searchTerm.trim()}"` : undefined,
    logo: params.companyLogo,
  });

  // KPI summary bar
  const boxW = (pageWidth - 28) / 2;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(12, curY, boxW, 13, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('QUANTIDADE DE TÍTULOS / LANÇAMENTOS', 16, curY + 4.8);
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`${count} ${count === 1 ? 'registro' : 'registros'}`, 16, curY + 10.5);

  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.roundedRect(16 + boxW, curY, boxW, 13, 2, 2, 'FD');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('VALOR TOTAL APURADO', 20 + boxW, curY + 4.8);
  doc.setFontSize(10.5);
  doc.setTextColor(29, 78, 216);
  doc.text(formatCurrency(totalValue), 20 + boxW, curY + 10.5);

  curY += 17;

  const fmtDate = (raw: string) => {
    if (!raw) return '-';
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      const [y, m, d] = raw.slice(0, 10).split('-');
      return `${d}/${m}/${y}`;
    }
    return raw;
  };

  autoTable(doc, {
    startY: curY,
    margin: { left: 12, right: 12, bottom: 14 },
    head: [['#', 'Origem', 'Favorecido / Cliente', 'Descrição', 'Data', 'Status', 'Conta Bancária', 'Comprov.', 'Valor (R$)']],
    body: params.items.map((it, idx) => [
      String(idx + 1),
      it.source || '-',
      it.party || '-',
      it.description || '-',
      fmtDate(it.date),
      it.status || '-',
      it.bankAccount || '-',
      it.receiptUrl ? 'Anexado' : '-',
      formatCurrency(it.amount),
    ]),
    foot: [['', `TOTAL (${count} ${count === 1 ? 'item' : 'itens'})`, '', '', '', '', '', '', formatCurrency(totalValue)]],
    showFoot: 'lastPage',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    footStyles: {
      fillColor: [239, 246, 255],
      textColor: [29, 78, 216],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 26, fontStyle: 'bold' },
      4: { cellWidth: 21, halign: 'center' },
      5: { cellWidth: 22, halign: 'center' },
      6: { cellWidth: 30 },
      7: { cellWidth: 18, halign: 'center' },
      8: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if ((data.section === 'head' || data.section === 'foot') && data.column.index === 8) {
        data.cell.styles.halign = 'right';
      }
    },
  });

  drawPageFooters(
    doc,
    `${COMPANY_MATRIZ_INFO.name} • Gestão Financeira / Tesouraria • ${params.title}`
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  doc.save(`tesouraria_${sanitizeFileName(params.title)}_${dateStamp}.pdf`);
}

/**
 * 3. Gera PDF Executivo Consolidado de painéis de Resultado Financeiro (1º Resultado, 2º Resultado ou Gestão Financeira)
 */
export function generateExecutiveResultSectionsPdf(params: {
  moduleLabel: string;
  title: string;
  subtitle?: string;
  periodLabel?: string;
  kpis: Array<{ label: string; value: string; sub?: string; highlight?: boolean }>;
  sections: Array<{
    sectionTitle: string;
    rows: Array<{ label: string; detail?: string; value: string; isTotal?: boolean }>;
  }>;
  fileNamePrefix: string;
  companyLogo?: string | null;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  let curY = drawPdfHeader(doc, {
    moduleLabel: params.moduleLabel,
    title: params.title,
    subtitle: params.subtitle,
    periodLabel: params.periodLabel,
    logo: params.companyLogo,
  });

  // Top KPI Grid
  if (params.kpis.length > 0) {
    const cols = Math.min(params.kpis.length, 3);
    const gap = 3.5;
    const cardW = (pageWidth - 24 - gap * (cols - 1)) / cols;
    const cardH = 16;

    params.kpis.forEach((kpi, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = 12 + col * (cardW + gap);
      const y = curY + row * (cardH + gap);

      if (kpi.highlight) {
        doc.setFillColor(236, 253, 245); // emerald-50
        doc.setDrawColor(110, 231, 183); // emerald-300
      } else {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
      }
      doc.setLineWidth(0.3);
      doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(kpi.label.toUpperCase(), x + 3.5, y + 4.8);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(kpi.highlight ? 6 : 15, kpi.highlight ? 95 : 23, kpi.highlight ? 70 : 42);
      doc.text(kpi.value, x + 3.5, y + 10.6);

      if (kpi.sub) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(kpi.sub, x + 3.5, y + 14.3);
      }
    });

    const totalRows = Math.ceil(params.kpis.length / cols);
    curY += totalRows * (cardH + gap) + 2;
  }

  for (const section of params.sections) {
    autoTable(doc, {
      startY: curY,
      margin: { left: 12, right: 12, bottom: 14 },
      head: [[section.sectionTitle, 'Detalhe / Referência', 'Valor Apurado']],
      body: section.rows.map((r) => [r.label, r.detail || '-', r.value]),
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: 2.3,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.15,
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 78, fontStyle: 'bold' },
        1: { cellWidth: 66, textColor: [100, 116, 139] },
        2: { cellWidth: 42, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 2) {
          data.cell.styles.halign = 'right';
        }
        if (data.section === 'body') {
          const rowSpec = section.rows[data.row.index];
          if (rowSpec?.isTotal) {
            data.cell.styles.fillColor = [239, 246, 255];
            data.cell.styles.textColor = [29, 78, 216];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
    });
    curY = ((doc as any).lastAutoTable?.finalY || curY + 20) + 5;
  }

  drawPageFooters(
    doc,
    `${COMPANY_MATRIZ_INFO.name} • ${COMPANY_MATRIZ_INFO.cnpjLine} • ${params.title}`
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  doc.save(`${sanitizeFileName(params.fileNamePrefix)}_${dateStamp}.pdf`);
}
