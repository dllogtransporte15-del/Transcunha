import * as XLSX from 'xlsx';
import type { TaxInstallment, TaxInstallmentCategory, TaxType } from '../types';

export interface ParsedTaxInstallmentParcel {
  dedupKey: string;
  installmentId: string;
  protocolNumber: string;
  shortCode: string;
  category: TaxInstallmentCategory;
  taxType: TaxType;
  taxCode: string;
  installmentNumber: number;
  totalInstallments: number;
  dueDate: string;                // YYYY-MM-DD
  taxPeriod: string;              // MM/YYYY (mês de vencimento / competência)
  originalAmount: number;         // Valor da parcela original
  updatedAmount: number;          // Valor atualizado da parcela (SELIC / mês)
  amount: number;                 // Valor efetivo a lançar (updatedAmount > 0 ? updatedAmount : originalAmount)
  interestDelta: number;          // Diferença (amount - originalAmount) quando positiva
  isPaid: boolean;
  statusRaw: string;
  description: string;
  beneficiaryName: string;
  cnpj?: string;
}

export interface ParsedTaxInstallmentAgreement {
  agreement: Omit<TaxInstallment, 'createdAt' | 'updatedAt'>;
  sheetName: string;
  parcels: ParsedTaxInstallmentParcel[];
  warnings: string[];
}

export interface TaxInstallmentsParseTotals {
  agreementsCount: number;
  parcelsCount: number;
  paidParcelsCount: number;
  openParcelsCount: number;
  originalAmount: number;
  interestAmount: number;
  paidAmount: number;
  remainingBalance: number;
  monthlyForecastAmount: number;
}

export interface TaxInstallmentsParseResult {
  fileName: string;
  agreements: ParsedTaxInstallmentAgreement[];
  allParcels: ParsedTaxInstallmentParcel[];
  totals: TaxInstallmentsParseTotals;
  federalTotals: TaxInstallmentsParseTotals;
  icmsTotals: TaxInstallmentsParseTotals;
  warnings: string[];
  errors: string[];
}

/**
 * Normaliza um número de protocolo para compor chaves determinísticas (ID e dedup_key).
 */
export function normalizeInstallmentProtocolKey(protocol: string): string {
  return String(protocol || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Gera o ID determinístico de um acordo de parcelamento a partir da categoria e protocolo.
 */
export function buildTaxInstallmentId(category: TaxInstallmentCategory, protocolNumber: string): string {
  return `inst_${category.toLowerCase()}_${normalizeInstallmentProtocolKey(protocolNumber)}`;
}

/**
 * Gera a chave única idempotente (`dedup_key`) para uma parcela específica de um protocolo.
 */
export function buildTaxInstallmentDedupKey(protocolNumber: string, installmentNumber: number): string {
  const normProto = normalizeInstallmentProtocolKey(protocolNumber);
  const padNum = String(Math.max(1, Math.floor(installmentNumber))).padStart(3, '0');
  return `tax_inst:${normProto}:p${padNum}`;
}

function normalizeLabel(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseExcelMoney(v: unknown): number {
  if (typeof v === 'number') {
    return Number.isFinite(v) ? Number(v.toFixed(2)) : 0;
  }
  const raw = String(v ?? '')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/R\$/gi, '')
    .replace(/\*/g, '')
    .trim();
  if (!raw || raw === '-' || raw === '--') return 0;

  // Remove quaisquer letras remanescentes mantendo sinais, dígitos, pontos e vírgulas
  const cleaned = raw.replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-') return 0;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  let normalized = cleaned;
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) {
      // Formato pt-BR: 1.234,56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato en-US: 1,234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma >= 0) {
    const decimals = cleaned.length - lastComma - 1;
    if (decimals === 2 || decimals === 1) {
      normalized = cleaned.replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
}

function parseExcelInt(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0;
  const digits = String(v ?? '').trim();
  if (!/^\d+$/.test(digits)) return 0;
  return parseInt(digits, 10);
}

function parseExcelDateToYmd(v: unknown, preferUsSlash = false): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !isNaN(v.getTime())) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y && d.m && d.d) {
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
  }
  const s = String(v).trim();
  if (!s) return '';

  // ISO YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  // Slash date: DD/MM/YYYY ou M/D/YYYY
  const slashMatch = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slashMatch) {
    const a = parseInt(slashMatch[1], 10);
    const b = parseInt(slashMatch[2], 10);
    const yRaw = slashMatch[3];
    const yyyy = yRaw.length === 2 ? `20${yRaw}` : yRaw;

    let month: number;
    let day: number;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
    } else if (preferUsSlash) {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${yyyy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return '';
}

/**
 * Soma N meses a uma data YYYY-MM-DD preservando o último dia válido do mês (evita salto 30/01 -> 02/03).
 */
export function addMonthsClampedYmd(baseYmd: string, monthsToAdd: number): string {
  const m = baseYmd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return baseYmd;
  const baseYear = parseInt(m[1], 10);
  const baseMonthIdx = parseInt(m[2], 10) - 1;
  const baseDay = parseInt(m[3], 10);

  const totalMonths = baseYear * 12 + baseMonthIdx + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIdx = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIdx + 1, 0).getDate();
  const safeDay = Math.min(baseDay, lastDayOfTargetMonth);

  return `${targetYear}-${String(targetMonthIdx + 1).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

function ymdToCompetencePeriod(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[2]}/${m[1]}` : '';
}

function mapTaxLabelToTaxType(taxLabel: string): TaxType {
  const u = normalizeLabel(taxLabel).toUpperCase();
  if (u.includes('ICMS')) return 'ICMS';
  if (u.includes('PIS') || u.includes('COFINS')) return 'PIS_COFINS';
  if (u.includes('INSS') || u.includes('PREVID')) return 'INSS';
  if (u.includes('IRPJ')) return 'IRPJ';
  if (u.includes('CSLL') || u.includes('CRSF')) return 'CSLL';
  if (u.includes('FGTS')) return 'FGTS';
  return 'OUTROS';
}

function resolveDominantFederalTaxType(taxAmounts: Map<string, number>, taxesIncluded: string[]): TaxType {
  let bestTax = '';
  let bestVal = -1;
  for (const [label, val] of taxAmounts.entries()) {
    if (val > bestVal) {
      bestVal = val;
      bestTax = label;
    }
  }
  if (bestTax) {
    const mapped = mapTaxLabelToTaxType(bestTax);
    if (mapped !== 'OUTROS') return mapped;
  }
  for (const t of taxesIncluded) {
    const mapped = mapTaxLabelToTaxType(t);
    if (mapped !== 'OUTROS') return mapped;
  }
  return 'PIS_COFINS';
}

function buildShortCode(protocolNumber: string, sheetName: string): string {
  const sheetDigits = sheetName.replace(/\D/g, '');
  if (sheetDigits.length >= 6) return sheetDigits;
  const protoDigits = protocolNumber.replace(/\D/g, '');
  if (protoDigits.length > 8) return protoDigits.slice(-8);
  return protocolNumber;
}

/**
 * Parser de aba de Parcelamento Federal (ex: "Parcelamento 8662688", "72572501", "46652620").
 * Lê:
 * 1) Cabeçalho com nº do protocolo;
 * 2) Tabela de tributos incluídos + linha Total;
 * 3) Bloco de resumo inferior (Datas, Valor já pago, Saldo da Dívida, Juros, Saldo devedor);
 * 4) Tabela lateral "Demonstrativo das Parcelas" (aceita variações de grafia como "Demosntrativo").
 */
function parseFederalInstallmentSheet(
  rows: any[][],
  sheetName: string,
  fileName: string
): ParsedTaxInstallmentAgreement | null {
  const warnings: string[] = [];

  // 1. Localiza título e número do protocolo (geralmente linha 0, col 0)
  let titleText = '';
  for (let r = 0; r < Math.min(5, rows.length); r++) {
    const cell0 = String(rows[r]?.[0] ?? '').trim();
    if (/parcelamento/i.test(cell0)) {
      titleText = cell0;
      break;
    }
  }

  const protoMatch = titleText.match(/(?:n[º°o.]?\s*)([0-9][0-9.\-]{6,})/i) ||
    titleText.match(/([0-9]{4}\.[0-9]{5}\.[0-9]{6,}\.[0-9]{2}-[0-9]{2})/);
  const sheetDigits = sheetName.replace(/\D/g, '');
  const protocolNumber = (protoMatch?.[1] || sheetDigits || sheetName).trim();
  if (!protocolNumber) return null;

  const shortCode = buildShortCode(protocolNumber, sheetName);
  const installmentId = buildTaxInstallmentId('FEDERAL', protocolNumber);
  const title = titleText || `Parcelamento Federal nº ${protocolNumber}`;

  // 2. Localiza a coluna inicial da tabela "Demonstrativo das Parcelas"
  let demoHeaderRow = -1;
  let demoStartCol = -1;
  for (let r = 0; r < Math.min(10, rows.length); r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const txt = normalizeLabel(row[c]);
      if (/demo[ns]{1,2}trativo.*parcela/i.test(txt) || txt === 'parcelas') {
        demoHeaderRow = r;
        demoStartCol = c;
        break;
      }
    }
    if (demoStartCol >= 0) break;
  }

  if (demoStartCol < 0) {
    warnings.push(`Aba "${sheetName}": cabeçalho "Demonstrativo das Parcelas" não encontrado.`);
    return null;
  }

  // 3. Mapeia cabeçalho da tabela de tributos à esquerda (Cód, Imposto, Valor originário, Multa, Juros, Valor a pagar, CNPJ)
  let debtHeaderRow = -1;
  let colImposto = 1;
  let colOrig = 4;
  let colMulta = -1;
  let colJuros = 5;
  let colTotalPagar = 6;
  let colCnpj = 7;

  for (let r = 0; r < Math.min(8, rows.length); r++) {
    const row = rows[r] || [];
    const maxC = Math.min(demoStartCol, row.length);
    for (let c = 0; c < maxC; c++) {
      const lbl = normalizeLabel(row[c]);
      if (lbl === 'imposto' || lbl.includes('cod da receita')) {
        debtHeaderRow = r;
        break;
      }
    }
    if (debtHeaderRow >= 0) {
      for (let c = 0; c < maxC; c++) {
        const lbl = normalizeLabel(row[c]);
        if (lbl === 'imposto') colImposto = c;
        else if (lbl.includes('originario')) colOrig = c;
        else if (lbl === 'multa') colMulta = c;
        else if (lbl === 'juros') colJuros = c;
        else if (lbl.includes('valor a pagar')) colTotalPagar = c;
        else if (lbl === 'cnpj') colCnpj = c;
      }
      break;
    }
  }

  // Coleta tributos incluídos, CNPJ mais frequente e linha Total
  const taxSet = new Set<string>();
  const taxAmounts = new Map<string, number>();
  const cnpjCounts = new Map<string, number>();
  let totalRowIdx = -1;
  let tableOriginalSum = 0;
  let tableFineAndInterestSum = 0;
  let tableConsolidatedSum = 0;

  if (debtHeaderRow >= 0) {
    for (let r = debtHeaderRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const firstLbl = normalizeLabel(row[0]);
      if (firstLbl === 'total') {
        totalRowIdx = r;
        tableOriginalSum = parseExcelMoney(row[colOrig]);
        const fineVal = colMulta >= 0 ? parseExcelMoney(row[colMulta]) : 0;
        const jurosVal = parseExcelMoney(row[colJuros]);
        tableFineAndInterestSum = Number((fineVal + jurosVal).toFixed(2));
        tableConsolidatedSum = parseExcelMoney(row[colTotalPagar]);
        break;
      }

      const taxName = String(row[colImposto] ?? '').trim().toUpperCase();
      if (taxName && taxName.length <= 24) {
        taxSet.add(taxName);
        const rowVal = parseExcelMoney(row[colTotalPagar]) || parseExcelMoney(row[colOrig]);
        if (rowVal > 0) {
          taxAmounts.set(taxName, (taxAmounts.get(taxName) || 0) + rowVal);
        }
      }

      const rawCnpj = String(row[colCnpj] ?? '').trim();
      if (/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(rawCnpj)) {
        cnpjCounts.set(rawCnpj, (cnpjCounts.get(rawCnpj) || 0) + 1);
      }
    }
  }

  let primaryCnpj: string | undefined;
  let maxCnpjCount = 0;
  for (const [cnpj, cnt] of cnpjCounts.entries()) {
    if (cnt > maxCnpjCount) {
      maxCnpjCount = cnt;
      primaryCnpj = cnpj;
    }
  }

  const taxesIncluded = Array.from(taxSet);
  const dominantTaxType = resolveDominantFederalTaxType(taxAmounts, taxesIncluded);

  // 4. Lê o bloco de resumo abaixo da linha Total (Col A = rótulo, Col B = valor)
  let requestDate = '';
  let summaryEndDate = '';
  let paidAmount = 0;
  let debtBalanceConsolidation = 0;
  let interestOnBalance = 0;
  let remainingBalance = 0;
  let referenceDate = '';

  const summaryScanStart = totalRowIdx >= 0 ? totalRowIdx + 1 : 0;
  for (let r = summaryScanStart; r < rows.length; r++) {
    const row = rows[r] || [];
    const lblRaw = String(row[0] ?? '').trim();
    const lbl = normalizeLabel(lblRaw);
    if (!lbl) continue;
    const val = row[1];

    if (lbl.includes('data do requerimento')) {
      requestDate = parseExcelDateToYmd(val, true);
    } else if (lbl.includes('data prevista para termino')) {
      summaryEndDate = parseExcelDateToYmd(val, true);
    } else if (lbl.includes('valor ja pago')) {
      paidAmount = parseExcelMoney(val);
    } else if (lbl.includes('juros incidentes')) {
      interestOnBalance = parseExcelMoney(val);
    } else if (lbl.includes('saldo da divida') && !lbl.includes('juros')) {
      debtBalanceConsolidation = parseExcelMoney(val);
    } else if (lbl.includes('saldo devedor')) {
      remainingBalance = parseExcelMoney(val);
      const refDateMatch = lblRaw.match(/(\d{2}\/\d{2}\/\d{4})/);
      if (refDateMatch) {
        referenceDate = parseExcelDateToYmd(refDateMatch[1], false);
      }
    }
  }

  // 5. Lê a tabela "Demonstrativo das Parcelas" (colunas demoStartCol .. demoStartCol + 4)
  const rawParcels: Array<{
    installmentNumber: number;
    dueDate: string;
    originalAmount: number;
    updatedAmount: number;
    isPaid: boolean;
    statusRaw: string;
  }> = [];

  for (let r = demoHeaderRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const num = parseExcelInt(row[demoStartCol]);
    if (num <= 0) continue;

    const dueDate = parseExcelDateToYmd(row[demoStartCol + 1], true);
    if (!dueDate) {
      warnings.push(`Aba "${sheetName}": parcela ${num} sem data de vencimento válida.`);
      continue;
    }

    const origVal = parseExcelMoney(row[demoStartCol + 2]);
    const updVal = parseExcelMoney(row[demoStartCol + 3]);
    const statusRaw = String(row[demoStartCol + 4] ?? '').trim();
    const isPaid = /\b(?:pag[ao]|quitad[ao]|baixad[ao])\b/i.test(normalizeLabel(statusRaw));

    rawParcels.push({
      installmentNumber: num,
      dueDate,
      originalAmount: origVal,
      updatedAmount: updVal,
      isPaid,
      statusRaw: statusRaw || (isPaid ? 'Paga' : 'A vencer'),
    });
  }

  if (rawParcels.length === 0) {
    warnings.push(`Aba "${sheetName}": nenhuma parcela encontrada no Demonstrativo.`);
    return null;
  }

  rawParcels.sort((a, b) => a.installmentNumber - b.installmentNumber);
  const totalInstallments = Math.max(
    rawParcels.length,
    rawParcels[rawParcels.length - 1]?.installmentNumber || 0
  );
  const paidInstallments = rawParcels.filter(p => p.isPaid).length;

  const lastParcelDate = rawParcels[rawParcels.length - 1]?.dueDate || '';
  const expectedEndDate =
    lastParcelDate && summaryEndDate
      ? (lastParcelDate > summaryEndDate ? lastParcelDate : summaryEndDate)
      : (lastParcelDate || summaryEndDate);

  const originalInstallmentAmount = rawParcels[0]?.originalAmount || 0;
  const firstOpenWithUpdated = rawParcels.find(p => !p.isPaid && p.updatedAmount > 0);
  const firstOpenAny = rawParcels.find(p => !p.isPaid);
  const monthlyForecastAmount = firstOpenWithUpdated
    ? firstOpenWithUpdated.updatedAmount
    : firstOpenAny
    ? (firstOpenAny.updatedAmount > 0 ? firstOpenAny.updatedAmount : firstOpenAny.originalAmount)
    : 0;

  // Alinhado às fórmulas consolidadas da aba ICMS (J35/J36/J37):
  // originalAmount = Saldo da Dívida na consolidação (ou valor originário da tabela se ausente)
  const effectiveOriginalAmount =
    debtBalanceConsolidation > 0 ? debtBalanceConsolidation : tableOriginalSum;
  const effectiveInterestAmount =
    interestOnBalance > 0 ? interestOnBalance : tableFineAndInterestSum;
  const effectiveRemainingBalance =
    remainingBalance > 0
      ? remainingBalance
      : Number((effectiveOriginalAmount + effectiveInterestAmount).toFixed(2));
  const effectivePaidAmount =
    paidAmount > 0
      ? paidAmount
      : Number(
          rawParcels
            .filter(p => p.isPaid)
            .reduce((s, p) => s + (p.updatedAmount > 0 ? p.updatedAmount : p.originalAmount), 0)
            .toFixed(2)
        );

  const taxesLabel = taxesIncluded.length > 0 ? taxesIncluded.join(', ') : 'Federal';

  const parcels: ParsedTaxInstallmentParcel[] = rawParcels.map(p => {
    const effectiveVal = p.updatedAmount > 0 ? p.updatedAmount : p.originalAmount;
    const interestDelta =
      p.originalAmount > 0 && effectiveVal > p.originalAmount
        ? Number((effectiveVal - p.originalAmount).toFixed(2))
        : 0;

    return {
      dedupKey: buildTaxInstallmentDedupKey(protocolNumber, p.installmentNumber),
      installmentId,
      protocolNumber,
      shortCode,
      category: 'FEDERAL',
      taxType: dominantTaxType,
      taxCode: '1124',
      installmentNumber: p.installmentNumber,
      totalInstallments,
      dueDate: p.dueDate,
      taxPeriod: ymdToCompetencePeriod(p.dueDate),
      originalAmount: p.originalAmount,
      updatedAmount: p.updatedAmount,
      amount: effectiveVal,
      interestDelta,
      isPaid: p.isPaid,
      statusRaw: p.statusRaw,
      description: `Parcelamento Federal ${shortCode} (${taxesLabel}) • Parc. ${p.installmentNumber}/${totalInstallments}`,
      beneficiaryName: 'Receita Federal do Brasil (RFB)',
      cnpj: primaryCnpj,
    };
  });

  const agreement: Omit<TaxInstallment, 'createdAt' | 'updatedAt'> = {
    id: installmentId,
    protocolNumber,
    shortCode,
    title,
    category: 'FEDERAL',
    cnpj: primaryCnpj,
    taxesIncluded,
    requestDate: requestDate || rawParcels[0]?.dueDate,
    expectedEndDate: expectedEndDate || undefined,
    totalInstallments,
    paidInstallments,
    originalAmount: effectiveOriginalAmount,
    interestAmount: effectiveInterestAmount,
    totalAmount: Number((effectiveOriginalAmount + effectiveInterestAmount).toFixed(2)),
    paidAmount: effectivePaidAmount,
    remainingBalance: effectiveRemainingBalance,
    originalInstallmentAmount,
    monthlyForecastAmount,
    referenceDate: referenceDate || undefined,
    status: paidInstallments >= totalInstallments ? 'Quitado' : 'Ativo',
    sourceFileName: fileName,
    notes: `Tributos: ${taxesLabel}${tableConsolidatedSum > 0 ? ` • Consolidação Total: R$ ${tableConsolidatedSum.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}`,
  };

  return { agreement, sheetName, parcels, warnings };
}

/**
 * Parser da aba "Parcelamento ICMS" (blocos individuais dispostos em grade 2D).
 * Detecta automaticamente cada âncora "Data do Parcelamento" em qualquer linha/coluna
 * e gera o cronograma mensal de parcelas com chaves idempotentes (`dedup_key`).
 */
function parseIcmsInstallmentsSheet(
  rows: any[][],
  sheetName: string,
  fileName: string
): ParsedTaxInstallmentAgreement[] {
  const results: ParsedTaxInstallmentAgreement[] = [];
  const seenProtocols = new Set<string>();

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const cellLabel = normalizeLabel(row[c]);
      if (!/^data\s+do\s+parcelamento$/.test(cellLabel)) continue;

      const blockWarnings: string[] = [];
      let requestDate = parseExcelDateToYmd(row[c + 1], true);
      let protocolNumber = '';
      let totalInstallments = 0;
      let paidInstallments = 0;
      let originalAmount = 0;
      let interestAmount = 0;
      let remainingBalance = 0;
      let originalInstallmentAmount = 0;
      let monthlyForecastAmount = 0;
      let paidAmount = 0;

      // Lê os pares (label, valor) das linhas imediatamente abaixo do anchor (r, c)
      for (let offset = 1; offset <= 12 && r + offset < rows.length; offset++) {
        const subRow = rows[r + offset] || [];
        const subLbl = normalizeLabel(subRow[c]);
        if (!subLbl) break;
        if (/^data\s+do\s+parcelamento$/.test(subLbl)) break;

        const val = subRow[c + 1];
        if (subLbl.includes('parcelamento') && (subLbl.startsWith('n') || subLbl.includes('numero'))) {
          protocolNumber = String(val ?? '').trim();
        } else if (subLbl.includes('total de parcelas')) {
          totalInstallments = parseExcelInt(val);
        } else if (subLbl.includes('parcelas quitadas')) {
          paidInstallments = parseExcelInt(val);
        } else if (subLbl.includes('valor originario')) {
          originalAmount = parseExcelMoney(val);
        } else if (subLbl.includes('valor do juros') || subLbl.includes('juros')) {
          interestAmount = parseExcelMoney(val);
        } else if (subLbl.includes('valor a pagar') || subLbl.includes('saldo devedor')) {
          remainingBalance = parseExcelMoney(val);
        } else if (subLbl.includes('valor da parcela original')) {
          originalInstallmentAmount = parseExcelMoney(val);
        } else if (subLbl.includes('valor de parcela atualizado') || subLbl.includes('parcela atualizado')) {
          monthlyForecastAmount = parseExcelMoney(val);
        } else if (subLbl.includes('valor de parcelas ja pagas')) {
          paidAmount = parseExcelMoney(val);
        }
      }

      if (!protocolNumber) {
        blockWarnings.push(`Bloco ICMS na linha ${r + 1}, coluna ${c + 1} sem Nº do parcelamento.`);
        continue;
      }

      const normKey = normalizeInstallmentProtocolKey(protocolNumber);
      if (seenProtocols.has(normKey)) continue;
      seenProtocols.add(normKey);

      if (!requestDate) {
        blockWarnings.push(`Protocolo ICMS ${protocolNumber} sem data inicial válida.`);
        continue;
      }
      if (totalInstallments <= 0) {
        blockWarnings.push(`Protocolo ICMS ${protocolNumber} sem total de parcelas válido.`);
        continue;
      }

      const installmentId = buildTaxInstallmentId('ICMS', protocolNumber);
      const effectiveInstallmentAmount =
        monthlyForecastAmount > 0 ? monthlyForecastAmount : originalInstallmentAmount;
      const effectiveInterestDelta =
        originalInstallmentAmount > 0 && effectiveInstallmentAmount > originalInstallmentAmount
          ? Number((effectiveInstallmentAmount - originalInstallmentAmount).toFixed(2))
          : 0;

      const parcels: ParsedTaxInstallmentParcel[] = [];
      for (let i = 1; i <= totalInstallments; i++) {
        const dueDate = addMonthsClampedYmd(requestDate, i - 1);
        const isPaid = i <= paidInstallments;
        parcels.push({
          dedupKey: buildTaxInstallmentDedupKey(protocolNumber, i),
          installmentId,
          protocolNumber,
          shortCode: protocolNumber,
          category: 'ICMS',
          taxType: 'ICMS',
          taxCode: 'PARC-ICMS',
          installmentNumber: i,
          totalInstallments,
          dueDate,
          taxPeriod: ymdToCompetencePeriod(dueDate),
          originalAmount: originalInstallmentAmount,
          updatedAmount: monthlyForecastAmount,
          amount: effectiveInstallmentAmount,
          interestDelta: effectiveInterestDelta,
          isPaid,
          statusRaw: isPaid ? 'Quitada' : 'A vencer',
          description: `Parcelamento ICMS ${protocolNumber} • Parc. ${i}/${totalInstallments}`,
          beneficiaryName: 'SEFAZ / Secretaria da Fazenda (ICMS)',
        });
      }

      const expectedEndDate = parcels[parcels.length - 1]?.dueDate;
      const effectiveRemaining =
        remainingBalance > 0
          ? remainingBalance
          : Number((originalAmount + interestAmount).toFixed(2));
      const effectivePaidAmount =
        paidAmount > 0
          ? paidAmount
          : Number((paidInstallments * (originalInstallmentAmount || effectiveInstallmentAmount)).toFixed(2));

      const agreement: Omit<TaxInstallment, 'createdAt' | 'updatedAt'> = {
        id: installmentId,
        protocolNumber,
        shortCode: protocolNumber,
        title: `Parcelamento ICMS nº ${protocolNumber}`,
        category: 'ICMS',
        taxesIncluded: ['ICMS'],
        requestDate,
        expectedEndDate,
        totalInstallments,
        paidInstallments,
        originalAmount,
        interestAmount,
        totalAmount: Number((originalAmount + interestAmount).toFixed(2)),
        paidAmount: effectivePaidAmount,
        remainingBalance: effectiveRemaining,
        originalInstallmentAmount,
        monthlyForecastAmount: effectiveInstallmentAmount,
        status: paidInstallments >= totalInstallments ? 'Quitado' : 'Ativo',
        sourceFileName: fileName,
        notes: `Parcela original: R$ ${originalInstallmentAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} • Atualizada mês: R$ ${effectiveInstallmentAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      };

      results.push({
        agreement,
        sheetName,
        parcels,
        warnings: blockWarnings,
      });
    }
  }

  return results;
}

function summarizeAgreements(list: ParsedTaxInstallmentAgreement[]): TaxInstallmentsParseTotals {
  let parcelsCount = 0;
  let paidParcelsCount = 0;
  let openParcelsCount = 0;
  let originalAmount = 0;
  let interestAmount = 0;
  let paidAmount = 0;
  let remainingBalance = 0;
  let monthlyForecastAmount = 0;

  for (const item of list) {
    parcelsCount += item.parcels.length;
    paidParcelsCount += item.parcels.filter(p => p.isPaid).length;
    openParcelsCount += item.parcels.filter(p => !p.isPaid).length;
    originalAmount += item.agreement.originalAmount || 0;
    interestAmount += item.agreement.interestAmount || 0;
    paidAmount += item.agreement.paidAmount || 0;
    remainingBalance += item.agreement.remainingBalance || 0;
    if (item.agreement.status !== 'Quitado') {
      monthlyForecastAmount += item.agreement.monthlyForecastAmount || 0;
    }
  }

  return {
    agreementsCount: list.length,
    parcelsCount,
    paidParcelsCount,
    openParcelsCount,
    originalAmount: Number(originalAmount.toFixed(2)),
    interestAmount: Number(interestAmount.toFixed(2)),
    paidAmount: Number(paidAmount.toFixed(2)),
    remainingBalance: Number(remainingBalance.toFixed(2)),
    monthlyForecastAmount: Number(monthlyForecastAmount.toFixed(2)),
  };
}

/**
 * Parser principal da planilha de Parcelamentos Tributários (`Parcelamentos transcunha.xlsx`).
 * Suporta múltiplas abas de Parcelamentos Federais + aba de Parcelamento ICMS.
 */
export function parseTaxInstallmentsWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): TaxInstallmentsParseResult {
  const wb = XLSX.read(buffer, { type: 'array', raw: true });
  const agreements: ParsedTaxInstallmentAgreement[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
    if (!rows || rows.length === 0) continue;

    // Detecta se é aba de Parcelamento ICMS (blocos "Data do Parcelamento") ou Federal (Demonstrativo das Parcelas)
    const hasIcmsAnchors = rows.some(r =>
      Array.isArray(r) && r.some(cell => /^data\s+do\s+parcelamento$/.test(normalizeLabel(cell)))
    );
    const hasFederalDemo = rows.slice(0, 10).some(r =>
      Array.isArray(r) && r.some(cell => /demo[ns]{1,2}trativo.*parcela/i.test(normalizeLabel(cell)))
    );

    if (hasIcmsAnchors || (normalizeLabel(sheetName).includes('icms') && !hasFederalDemo)) {
      const parsedBlocks = parseIcmsInstallmentsSheet(rows, sheetName, fileName);
      if (parsedBlocks.length === 0) {
        warnings.push(`Aba "${sheetName}": nenhum bloco de parcelamento ICMS encontrado.`);
      } else {
        parsedBlocks.forEach(b => {
          agreements.push(b);
          warnings.push(...b.warnings);
        });
      }
    } else if (hasFederalDemo || normalizeLabel(sheetName).includes('parcelamento')) {
      const parsedFed = parseFederalInstallmentSheet(rows, sheetName, fileName);
      if (parsedFed) {
        agreements.push(parsedFed);
        warnings.push(...parsedFed.warnings);
      } else {
        warnings.push(`Aba "${sheetName}" ignorada: estrutura de Demonstrativo das Parcelas não reconhecida.`);
      }
    }
  }

  if (agreements.length === 0) {
    errors.push(
      `Nenhum acordo de parcelamento reconhecido em "${fileName}". Confirme se a planilha contém as abas de Parcelamento Federal e/ou Parcelamento ICMS.`
    );
  }

  const allParcels = agreements.flatMap(a => a.parcels);
  const federalList = agreements.filter(a => a.agreement.category === 'FEDERAL');
  const icmsList = agreements.filter(a => a.agreement.category === 'ICMS');

  return {
    fileName,
    agreements,
    allParcels,
    totals: summarizeAgreements(agreements),
    federalTotals: summarizeAgreements(federalList),
    icmsTotals: summarizeAgreements(icmsList),
    warnings,
    errors,
  };
}

export async function parseTaxInstallmentsExcelFile(file: File): Promise<TaxInstallmentsParseResult> {
  const buf = await file.arrayBuffer();
  return parseTaxInstallmentsWorkbookBuffer(buf, file.name);
}
