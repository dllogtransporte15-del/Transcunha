import * as XLSX from 'xlsx';
import { VehicleSetType, type ReceivableBillingModality, type ReceivableControlStatus } from '../types';
import { getLocalTodayYmd, normalizeDateToYmd } from '../services/receivablesCloudService';
import { buildAtuaInvoiceIdentity, parseAndValidateAtuaCtes } from './atuaReceivablesReportParser';

export interface AtuaCtrcDetailedRow {
  cdCtrc: string;
  nrCtrc: string;
  serie: string;
  situacao: string;
  tipo: string;
  isComplementar: boolean;
  complementedCtrc?: string;
  emissionDateYmd: string;         // YYYY-MM-DD
  emissionDateTimePtBr: string;    // DD/MM/YYYY HH:mm
  emissionIso: string;             // ISO timestamp
  launchDateYmd?: string;
  arrivalDateYmd?: string;
  filialName: string;              // TRANSCUNHA | TRANSCUNHA FILIAL SP | TRANSCUNHA FILIAL GO | ...
  billingBranchKey: 'matriz' | 'sp' | 'go' | 'pr';
  issuerCnpj: string;
  originCity: string;
  originUf: string;
  origin: string;                  // CIDADE/UF
  destinationCity: string;
  destinationUf: string;
  destination: string;             // CIDADE/UF
  senderName: string;
  senderCnpjCpf: string;
  recipientName: string;
  recipientCnpjCpf: string;
  payerName: string;
  payerCnpjCpf: string;
  payerCity: string;
  payerUf: string;
  driverName: string;
  driverCpf: string;
  horsePlate: string;
  trailer1Plate?: string;
  trailer2Plate?: string;
  trailer3Plate?: string;
  axles: number;
  vehicleSetType: VehicleSetType;
  ownerName: string;
  ownerCpfCnpj: string;
  anttEnquadramento: string;       // ETC | TAC | ETC - Equiparado
  driverFreightType: 'PJ' | 'PF';
  anttModality: 'ETC' | 'TAC';
  productName: string;
  weightTon: number;
  nfeNumber: string;
  nfeValue: number;
  companyFreight: number;
  driverFreight: number;
  companyRatePerTon: number;
  driverRatePerTon: number;
  advanceValue: number;
  advancePercentage?: number;
  icmsValue: number;
  federalTaxValue: number;
  tollCtrc: number;
  tollMode: string;
  tollCompany: number;
  tollDriver: number;
  ciotNumber: string;
  accessKey: string;
  kmRodado: number;
}

export interface AtuaCtrcDetailedParseResult {
  fileName: string;
  totalRowsInFile: number;
  filteredRows: AtuaCtrcDetailedRow[];
  skippedCancelledCount: number;
  skippedOutOfPeriodCount: number;
  totalCompanyFreight: number;
  totalDriverFreight: number;
  totalTonnage: number;
  minDate: string;
  maxDate: string;
  byMonth: Record<string, number>;
  byFilial: Record<string, number>;
  warnings: string[];
}

export interface AtuaTituloCreditoRow {
  cdTitulo: string;
  canonicalKey: string;            // atua_tit_${cdTitulo} ou chave de fatura
  invoiceNumberRaw: string;        // Coluna AD (nr_titulo)
  invoiceDisplayNumber: string;    // Ex: FAT-1200 ou FAT-1229 (1/2)
  filialName: string;              // Coluna K (nm_filial)
  filialUnit: 'MATRIZ' | 'FILIAL SP' | 'FILIAL GO' | 'FILIAL PR';
  clientName: string;              // Coluna F (nm_pessoa)
  clientCnpj?: string;             // Coluna BM (cnpj_cpf_pagador)
  portador: string;                // Coluna C (nm_portador)
  tipoPagamentoRaw: string;        // Coluna D (ds_tipo_pagamento)
  modality: ReceivableBillingModality;
  bankNumber?: string;             // Coluna O (nr_banco)
  installment: string;             // Coluna AB (nr_parcela) ex: 1/1, 1/2
  issueDate?: string;              // Coluna N (dt_movimento) YYYY-MM-DD
  dueDate: string;                 // Coluna P/V (dt_vencimento) YYYY-MM-DD
  paymentDate?: string;            // Coluna T/W (dt_quitacao / dt_quitacao_fmt) YYYY-MM-DD
  totalAmount: number;             // Coluna S (vl_titulo)
  paidAmount: number;              // Coluna AJ (vl_pago)
  balanceAmount: number;           // Coluna AT (vl_saldo)
  isPaid: boolean;
  computedStatus: ReceivableControlStatus; // RECEBIDO | VENCIDO | A RECEBER
  ctes: string[];                  // Coluna AF (ds_observacao) + fallback AD
  rawCtesText: string;
  qtDocumentos: number;
}

export interface AtuaTituloCreditoParseResult {
  fileName: string;
  totalRowsInFile: number;
  titles: AtuaTituloCreditoRow[];
  paidCount: number;
  openCount: number;
  overdueCount: number;
  multiCteCount: number;
  totalTitleAmount: number;
  totalPaidAmount: number;
  totalBalanceAmount: number;
  byFilial: Record<string, number>;
  warnings: string[];
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  if (s.includes(',')) {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function parseExcelDateToYmd(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y && d.m && d.d) {
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
  }
  const s = String(v).trim();
  if (!s) return '';
  return normalizeDateToYmd(s) || '';
}

function parseExcelDateTime(v: unknown): { ymd: string; ptBr: string; iso: string } {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y && d.m && d.d) {
      const ymd = `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
      const hh = String(d.H || 8).padStart(2, '0');
      const mm = String(d.M || 0).padStart(2, '0');
      return {
        ymd,
        ptBr: `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}/${d.y} ${hh}:${mm}`,
        iso: `${ymd}T${hh}:${mm}:00.000Z`,
      };
    }
  }
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    const yyyy = m[3].length === 2 ? `20${m[3]}` : m[3];
    const hh = (m[4] || '08').padStart(2, '0');
    const mi = (m[5] || '00').padStart(2, '0');
    const ymd = `${yyyy}-${mm}-${dd}`;
    return {
      ymd,
      ptBr: `${dd}/${mm}/${yyyy} ${hh}:${mi}`,
      iso: `${ymd}T${hh}:${mi}:00.000Z`,
    };
  }
  const fallbackYmd = parseExcelDateToYmd(v);
  if (fallbackYmd) {
    const [y, mo, d] = fallbackYmd.split('-');
    return { ymd: fallbackYmd, ptBr: `${d}/${mo}/${y} 08:00`, iso: `${fallbackYmd}T08:00:00.000Z` };
  }
  return { ymd: '', ptBr: '', iso: '' };
}

export function mapFilialNameToKey(filialRaw?: string): {
  billingBranchKey: 'matriz' | 'sp' | 'go' | 'pr';
  filialUnit: 'MATRIZ' | 'FILIAL SP' | 'FILIAL GO' | 'FILIAL PR';
  issuerCnpj: string;
} {
  const upper = String(filialRaw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (upper.includes('FILIAL SP') || upper.endsWith(' SP') || upper.includes('SAO PAULO')) {
    return { billingBranchKey: 'sp', filialUnit: 'FILIAL SP', issuerCnpj: '36203306000273' };
  }
  if (upper.includes('FILIAL GO') || upper.endsWith(' GO') || upper.includes('GOIAS') || upper.includes('GOAIS')) {
    return { billingBranchKey: 'go', filialUnit: 'FILIAL GO', issuerCnpj: '36203306000435' };
  }
  if (upper.includes('FILIAL PR') || upper.endsWith(' PR') || upper.includes('PARANA')) {
    return { billingBranchKey: 'pr', filialUnit: 'FILIAL PR', issuerCnpj: '36203306000354' };
  }
  return { billingBranchKey: 'matriz', filialUnit: 'MATRIZ', issuerCnpj: '36203306000192' };
}

export function mapAxlesToVehicleSetType(axles: number): VehicleSetType {
  if (axles <= 3) return VehicleSetType.Truck;
  if (axles === 4) return VehicleSetType.Bitruck;
  if (axles === 5) return VehicleSetType.LSSimples;
  if (axles === 6) return VehicleSetType.LSTrucada;
  if (axles === 7) return VehicleSetType.Bitrem7e;
  if (axles === 8) return VehicleSetType.Bitrem8e;
  return VehicleSetType.Rodotrem;
}

/**
 * Mapeia o Portador oficial do Atua (`cd_portador` + `nm_portador`, Colunas B/C) e,
 * apenas como fallback, `ds_tipo_pagamento` (Coluna D) do relatório `titulo_credito_detalhado`
 * para a modalidade oficial do Transcunha:
 * - Portador `12 / DEPOSIT` (`DEPOSITO CC SICREDI`) -> `'DEPÓSITO / TRANSFERÊNCIA'` (FATURA)
 * - Portador `15 / BOLETO` / `13 / BOLETO` (`BOLETO SICREDI`) -> `'BOLETO'`
 */
export function mapAtuaTituloTipoPagamentoToModality(
  tipoPagamentoRaw?: string,
  portadorRaw?: string,
  cdPortadorRaw?: string
): ReceivableBillingModality {
  const cdClean = String(cdPortadorRaw || '').replace(/\D/g, '').trim();
  const portadorUpper = String(portadorRaw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const tipoUpper = String(tipoPagamentoRaw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // 1. Prioridade absoluta ao Portador oficial do Atua (ex.: 12 / DEPOSITO CC SICREDI vs 15 / BOLETO SICREDI)
  if (
    cdClean === '12' ||
    /\b12\s*\//.test(portadorUpper) ||
    portadorUpper.includes('DEPOSITO') ||
    portadorUpper.includes('DEPOSIT') ||
    portadorUpper.includes('TRANSF') ||
    portadorUpper.includes('TED') ||
    portadorUpper.includes('DOC') ||
    portadorUpper.includes('PIX')
  ) {
    return 'DEPÓSITO / TRANSFERÊNCIA';
  }

  if (
    cdClean === '15' ||
    cdClean === '13' ||
    /\b(?:15|13)\s*\//.test(portadorUpper) ||
    portadorUpper.includes('BOLETO') ||
    portadorUpper.includes('BLOQUETO')
  ) {
    return 'BOLETO';
  }

  if (portadorUpper.includes('FATURA') || portadorUpper.includes('CARTEIRA') || portadorUpper.includes('DUPLICATA')) {
    return 'FATURA';
  }

  // 2. Fallback para ds_tipo_pagamento (Coluna D) apenas quando Portador estiver vazio/indefinido
  if (!tipoUpper) return 'BOLETO';

  if (tipoUpper.includes('BOLETO') && tipoUpper.includes('FATURA')) {
    return 'BOLETO / FATURA';
  }
  if (
    tipoUpper.includes('DEPOSITO') ||
    tipoUpper.includes('DEPOSIT') ||
    tipoUpper.includes('TRANSF') ||
    tipoUpper.includes('TED') ||
    tipoUpper.includes('DOC') ||
    tipoUpper.includes('PIX') ||
    tipoUpper.includes('CC SICREDI')
  ) {
    return 'DEPÓSITO / TRANSFERÊNCIA';
  }
  if (tipoUpper.includes('BOLETO') || tipoUpper.includes('BLOQUETO')) {
    return 'BOLETO';
  }
  if (tipoUpper.includes('FATURA') || tipoUpper.includes('CARTEIRA') || tipoUpper.includes('DUPLICATA')) {
    return 'FATURA';
  }
  return 'BOLETO';
}

function normalizeInstallmentString(raw: unknown): string {
  const s = String(raw ?? '').trim();
  const m = s.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (!m) return '1/1';
  return `${parseInt(m[1], 10)}/${parseInt(m[2], 10)}`;
}

function normalizeCpfCnpjDigits(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '');
}

function formatCpfCnpj(raw: unknown): string {
  const digits = normalizeCpfCnpjDigits(raw);
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return String(raw ?? '').trim();
}

function normalizePlateClean(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

/**
 * Parser do relatório Excel `ctrc_detalhado` do Atua (.xls / .xlsx)
 * Filtra por período (padrão 01/01/2026 a 31/07/2026) e extrai todos os campos fiscais e operacionais.
 */
export async function parseAtuaCtrcDetailedExcelFile(
  file: File,
  options?: { startDate?: string; endDate?: string; includeCancelled?: boolean }
): Promise<AtuaCtrcDetailedParseResult> {
  const buf = await file.arrayBuffer();
  return parseAtuaCtrcDetailedWorkbookBuffer(buf, file.name, options);
}

export function parseAtuaCtrcDetailedWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  options?: { startDate?: string; endDate?: string; includeCancelled?: boolean }
): AtuaCtrcDetailedParseResult {
  const startDate = options?.startDate ?? '2026-01-01';
  const endDate = options?.endDate ?? '2026-07-31';
  const includeCancelled = Boolean(options?.includeCancelled);

  const wb = XLSX.read(buffer, { type: 'array', raw: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });

  const headerIdx = rows.findIndex(r =>
    Array.isArray(r) && r.some(v => String(v ?? '').trim() === 'cd_ctrc')
  );
  if (headerIdx < 0) {
    throw new Error(
      `Cabeçalho "cd_ctrc" não encontrado na planilha "${fileName}". Verifique se o arquivo é o relatório "ctrc_detalhado" do Atua.`
    );
  }

  const headers = rows[headerIdx];
  const col: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = String(h ?? '').trim();
    if (key) col[key] = i;
  });

  const g = (r: any[], name: string) => (col[name] !== undefined ? r[col[name]] : '');

  const dataRows = rows.slice(headerIdx + 1).filter(r => /^\d+$/.test(String(r?.[0] ?? '').trim()));
  const filteredRows: AtuaCtrcDetailedRow[] = [];
  const warnings: string[] = [];
  const byMonth: Record<string, number> = {};
  const byFilial: Record<string, number> = {};

  let skippedCancelledCount = 0;
  let skippedOutOfPeriodCount = 0;
  let totalCompanyFreight = 0;
  let totalDriverFreight = 0;
  let totalTonnage = 0;
  let minDate = '';
  let maxDate = '';

  for (const r of dataRows) {
    const situacao = String(g(r, 'id_situacao_cte') ?? '').trim();
    if (!includeCancelled && situacao.toLowerCase().includes('cancel')) {
      skippedCancelledCount++;
      continue;
    }

    const dtEm = parseExcelDateTime(g(r, 'dt_emissao'));
    const emissionDateYmd = dtEm.ymd || parseExcelDateToYmd(g(r, 'dt_lancamento'));
    if (!emissionDateYmd) {
      warnings.push(`CT-e ${g(r, 'nr_ctrc')} (cd ${g(r, 'cd_ctrc')}) sem data de emissão válida — ignorado.`);
      continue;
    }

    if ((startDate && emissionDateYmd < startDate) || (endDate && emissionDateYmd > endDate)) {
      skippedOutOfPeriodCount++;
      continue;
    }

    const cdCtrc = String(g(r, 'cd_ctrc')).trim();
    const nrCtrc = String(g(r, 'nr_ctrc') ?? '').replace(/\D/g, '').replace(/^0+/, '') || cdCtrc;
    const filialName = String(g(r, 'nm_pessoa_filial') ?? 'TRANSCUNHA').trim();
    const { billingBranchKey, issuerCnpj } = mapFilialNameToKey(filialName);
    const tipo = String(g(r, 'id_tipo') ?? 'Normal').trim();
    const isComplementar = tipo.toLowerCase().includes('complement');

    const originCity = String(g(r, 'nm_cidade_origem') ?? '').trim();
    const originUf = String(g(r, 'ds_uf_origem') ?? '').trim().toUpperCase();
    const destinationCity = String(g(r, 'nm_cidade_destino') ?? '').trim();
    const destinationUf = String(g(r, 'ds_uf_destino') ?? '').trim().toUpperCase();

    const origin = originCity && originUf ? `${originCity}/${originUf}` : originCity || '-';
    const destination = destinationCity && destinationUf ? `${destinationCity}/${destinationUf}` : destinationCity || '-';

    const trailers = String(g(r, 'ds_placa_carreta') ?? '')
      .split(/[/,;]+/)
      .map(p => normalizePlateClean(p))
      .filter(Boolean);

    const axles = Math.round(toNum(g(r, 'nr_eixo'))) || 7;
    const anttEnq = String(g(r, 'id_enquadramento_proprietario_antt') ?? '').trim();
    const isPf = anttEnq.toUpperCase() === 'TAC';

    const weightTon = Number(toNum(g(r, 'vl_peso')).toFixed(3));
    const companyFreight = Number(toNum(g(r, 'vl_frete_empresa')).toFixed(2));
    const driverFreight = Number(toNum(g(r, 'vl_frete_motorista')).toFixed(2));
    const rawCompanyRate = toNum(g(r, 'vl_tarifa_empresa'));
    const rawDriverRate = toNum(g(r, 'vl_tarifa_motorista'));
    const companyRatePerTon =
      rawCompanyRate > 0 ? Number(rawCompanyRate.toFixed(2)) : (weightTon > 0 ? Number((companyFreight / weightTon).toFixed(2)) : 0);
    const driverRatePerTon =
      rawDriverRate > 0 ? Number(rawDriverRate.toFixed(2)) : (weightTon > 0 && driverFreight > 0 ? Number((driverFreight / weightTon).toFixed(2)) : 0);

    const advanceValue = Number(toNum(g(r, 'vl_adiantamento')).toFixed(2));
    const rawAdvPct = toNum(g(r, 'pr_adiantamento_motorista'));
    const advancePercentage =
      rawAdvPct > 0
        ? Number(rawAdvPct.toFixed(2))
        : (driverFreight > 0 && advanceValue > 0 ? Number(((advanceValue / driverFreight) * 100).toFixed(2)) : undefined);

    const icmsValue = Number(toNum(g(r, 'vl_icms_issqn')).toFixed(2));
    const federalTaxValue = Number(toNum(g(r, 'vl_imposto_federal')).toFixed(2));
    const tollCtrc = Number(toNum(g(r, 'vl_pedagio_ctrc')).toFixed(2));
    const tollCompany = Number(toNum(g(r, 'vl_pedagio_empresa')).toFixed(2));
    const tollDriver = Number(toNum(g(r, 'vl_pedagio_motorista')).toFixed(2));
    const tollMode = String(g(r, 'id_pedagio_ctrc') ?? '').trim();

    const rowObj: AtuaCtrcDetailedRow = {
      cdCtrc,
      nrCtrc,
      serie: String(g(r, 'ds_serie') ?? '1').trim(),
      situacao: situacao || 'Autorizado',
      tipo,
      isComplementar,
      complementedCtrc: String(g(r, 'nr_ctrc_complementado') ?? '').trim() || undefined,
      emissionDateYmd,
      emissionDateTimePtBr: dtEm.ptBr,
      emissionIso: dtEm.iso || `${emissionDateYmd}T08:00:00.000Z`,
      launchDateYmd: parseExcelDateToYmd(g(r, 'dt_lancamento')) || undefined,
      arrivalDateYmd: parseExcelDateToYmd(g(r, 'dt_chegada')) || undefined,
      filialName,
      billingBranchKey,
      issuerCnpj,
      originCity,
      originUf,
      origin,
      destinationCity,
      destinationUf,
      destination,
      senderName: String(g(r, 'nm_pessoa_remetente') ?? '').trim(),
      senderCnpjCpf: formatCpfCnpj(g(r, 'nr_cnpj_cpf_remetente')),
      recipientName: String(g(r, 'nm_pessoa_destinatario') ?? '').trim(),
      recipientCnpjCpf: formatCpfCnpj(g(r, 'nr_cnpj_cpf_destinatario')),
      payerName: String(g(r, 'nm_pessoa_pagador') ?? g(r, 'nm_pessoa_tomador') ?? '').trim(),
      payerCnpjCpf: formatCpfCnpj(g(r, 'nr_cnpj_cpf_pagador')),
      payerCity: String(g(r, 'nm_cidade_pagador') ?? '').trim(),
      payerUf: String(g(r, 'ds_uf_pagador') ?? '').trim().toUpperCase(),
      driverName: String(g(r, 'nm_pessoa_motorista') ?? '').trim() || 'MOTORISTA NÃO INFORMADO',
      driverCpf: formatCpfCnpj(g(r, 'nr_cpf_motorista')),
      horsePlate: normalizePlateClean(g(r, 'ds_placa')),
      trailer1Plate: trailers[0],
      trailer2Plate: trailers[1],
      trailer3Plate: trailers[2],
      axles,
      vehicleSetType: mapAxlesToVehicleSetType(axles),
      ownerName: String(g(r, 'nm_pessoa_proprietario_veiculo_doc') ?? '').trim(),
      ownerCpfCnpj: formatCpfCnpj(g(r, 'nr_cnpj_cpf_proprietario_veiculo_doc')),
      anttEnquadramento: anttEnq || 'ETC',
      driverFreightType: isPf ? 'PF' : 'PJ',
      anttModality: isPf ? 'TAC' : 'ETC',
      productName: String(g(r, 'nm_produto') ?? '').trim() || 'CARGA GERAL',
      weightTon,
      nfeNumber: String(g(r, 'nr_nota_fiscal') ?? '').trim(),
      nfeValue: Number(toNum(g(r, 'vl_nota_fiscal')).toFixed(2)),
      companyFreight,
      driverFreight,
      companyRatePerTon,
      driverRatePerTon,
      advanceValue,
      advancePercentage,
      icmsValue,
      federalTaxValue,
      tollCtrc,
      tollMode,
      tollCompany,
      tollDriver,
      ciotNumber: String(g(r, 'nr_ciot') ?? '').trim(),
      accessKey: String(g(r, 'nr_chave') ?? '').replace(/\D/g, ''),
      kmRodado: Math.round(toNum(g(r, 'vl_km_rodado'))),
    };

    filteredRows.push(rowObj);
    totalCompanyFreight += companyFreight;
    totalDriverFreight += driverFreight;
    totalTonnage += weightTon;

    const ym = emissionDateYmd.slice(0, 7);
    byMonth[ym] = (byMonth[ym] || 0) + 1;
    byFilial[filialName] = (byFilial[filialName] || 0) + 1;
    if (!minDate || emissionDateYmd < minDate) minDate = emissionDateYmd;
    if (!maxDate || emissionDateYmd > maxDate) maxDate = emissionDateYmd;
  }

  return {
    fileName,
    totalRowsInFile: dataRows.length,
    filteredRows,
    skippedCancelledCount,
    skippedOutOfPeriodCount,
    totalCompanyFreight: Number(totalCompanyFreight.toFixed(2)),
    totalDriverFreight: Number(totalDriverFreight.toFixed(2)),
    totalTonnage: Number(totalTonnage.toFixed(3)),
    minDate,
    maxDate,
    byMonth,
    byFilial,
    warnings,
  };
}

/**
 * Parser do relatório Excel `titulo_credito_detalhado` do Atua (.xls / .xlsx)
 * Mapeamento oficial:
 * - Coluna AF (`ds_observacao`): número(s) de CT-e das faturas (1:1 e 1:N multi-CT-es)
 * - Coluna AD (`nr_titulo`): número da fatura/título (quando presente -> JÁ FATURADO = SIM)
 * - Coluna W (`dt_quitacao_fmt`) / Coluna T (`dt_quitacao`): data efetiva do pagamento
 * - Coluna D (`ds_tipo_pagamento`) / Coluna C (`nm_portador`): forma de pagamento
 */
export async function parseAtuaTituloCreditoExcelFile(
  file: File,
  knownCteSet?: Set<string>
): Promise<AtuaTituloCreditoParseResult> {
  const buf = await file.arrayBuffer();
  return parseAtuaTituloCreditoWorkbookBuffer(buf, file.name, knownCteSet);
}

export function parseAtuaTituloCreditoWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  knownCteSet?: Set<string>
): AtuaTituloCreditoParseResult {
  const wb = XLSX.read(buffer, { type: 'array', raw: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });

  const headerIdx = rows.findIndex(r =>
    Array.isArray(r) && r.some(v => String(v ?? '').trim() === 'cd_titulo')
  );
  if (headerIdx < 0) {
    throw new Error(
      `Cabeçalho "cd_titulo" não encontrado na planilha "${fileName}". Verifique se o arquivo é o relatório "titulo_credito_detalhado" do Atua.`
    );
  }

  const headers = rows[headerIdx];
  const col: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = String(h ?? '').trim();
    if (key) col[key] = i;
  });

  const g = (r: any[], name: string, fallbackColIdx?: number) => {
    if (col[name] !== undefined) return r[col[name]];
    if (fallbackColIdx !== undefined) return r[fallbackColIdx];
    return '';
  };

  const dataRows = rows.slice(headerIdx + 1).filter(r => /^\d+$/.test(String(r?.[0] ?? '').trim()));
  const todayYmd = getLocalTodayYmd();

  const titles: AtuaTituloCreditoRow[] = [];
  const warnings: string[] = [];
  const byFilial: Record<string, number> = {};

  let paidCount = 0;
  let openCount = 0;
  let overdueCount = 0;
  let multiCteCount = 0;
  let totalTitleAmount = 0;
  let totalPaidAmount = 0;
  let totalBalanceAmount = 0;

  for (const r of dataRows) {
    const cdTitulo = String(g(r, 'cd_titulo', 0)).trim();
    // Coluna AD (idx 29): nr_titulo
    const nrTituloRaw = String(g(r, 'nr_titulo', 29) ?? '').trim();
    // Coluna AF (idx 31): ds_observacao (CT-es da fatura)
    const obsRaw = String(g(r, 'ds_observacao', 31) ?? '').trim();
    // Coluna B (`cd_portador`) + Coluna C (`nm_portador`) = Portador oficial (12 / DEPOSIT vs 15 / BOLETO)
    // Coluna D (`ds_tipo_pagamento`) = Tipo de pagamento auxiliar
    const cdPortador = String(g(r, 'cd_portador', 1) ?? '').replace(/\D/g, '').trim();
    const nmPortador = String(g(r, 'nm_portador', 2) ?? '').trim();
    const tipoPagamentoRaw = String(g(r, 'ds_tipo_pagamento', 3) ?? '').trim();
    const portadorFormatted =
      cdPortador && nmPortador
        ? (nmPortador.startsWith(`${cdPortador}/`) || nmPortador.startsWith(`${cdPortador} /`)
            ? nmPortador
            : `${cdPortador} / ${nmPortador}`)
        : (nmPortador || tipoPagamentoRaw);
    // Coluna K (idx 10): nm_filial
    const filialName = String(g(r, 'nm_filial', 10) ?? 'TRANSCUNHA').trim();
    const { filialUnit } = mapFilialNameToKey(filialName);
    // Coluna F (idx 5): nm_pessoa | Coluna BM (idx 64): cnpj_cpf_pagador
    const clientName = String(g(r, 'nm_pessoa', 5) ?? '').trim() || 'Cliente não identificado';
    const clientCnpj = formatCpfCnpj(g(r, 'cnpj_cpf_pagador', 64)) || undefined;
    // Coluna O (idx 14): nr_banco | Coluna AB (idx 27): nr_parcela
    const bankNumber = String(g(r, 'nr_banco', 14) ?? '').trim() || undefined;
    const installment = normalizeInstallmentString(g(r, 'nr_parcela', 27));
    // Datas: Coluna N (dt_movimento), Coluna P/V (dt_vencimento), Coluna T/W (dt_quitacao / dt_quitacao_fmt)
    const issueDate = parseExcelDateToYmd(g(r, 'dt_movimento', 13)) || undefined;
    const dueDate =
      parseExcelDateToYmd(g(r, 'dt_vencimento', 15)) ||
      parseExcelDateToYmd(g(r, 'dt_vencimento_fmt', 21)) ||
      issueDate ||
      todayYmd;
    const paymentDate =
      parseExcelDateToYmd(g(r, 'dt_quitacao', 19)) ||
      parseExcelDateToYmd(g(r, 'dt_quitacao_fmt', 22)) ||
      undefined;

    // Valores: Coluna S (vl_titulo), Coluna AJ (vl_pago), Coluna AT (vl_saldo)
    const totalAmount = Number(toNum(g(r, 'vl_titulo', 18)).toFixed(2));
    const paidAmount = Number(toNum(g(r, 'vl_pago', 35)).toFixed(2));
    const balanceAmount = Number(toNum(g(r, 'vl_saldo', 45)).toFixed(2));
    const qtDocumentos = Math.round(toNum(g(r, 'qt_documentos', 67))) || 1;

    const isPaid = Boolean((balanceAmount <= 0.01 && paidAmount > 0) || (paymentDate && balanceAmount <= 0.01));
    const computedStatus: ReceivableControlStatus = isPaid
      ? 'RECEBIDO'
      : dueDate && todayYmd > dueDate
      ? 'VENCIDO'
      : 'A RECEBER';

    // Extrai CT-es a partir da Coluna AF (ds_observacao); se AF estiver vazia ou AD listar múltiplos CT-es, usa AD como complemento
    const primaryCteSource = obsRaw || nrTituloRaw;
    const parsedFromPrimary = parseAndValidateAtuaCtes(primaryCteSource, knownCteSet);
    let ctes = parsedFromPrimary.ctes;

    // Caso AD contenha lista de múltiplos CT-es (ex: "1201, 1202") além de AF
    if (nrTituloRaw && /[,;/]/.test(nrTituloRaw)) {
      const extraFromAd = parseAndValidateAtuaCtes(nrTituloRaw, knownCteSet).ctes;
      ctes = Array.from(new Set([...ctes, ...extraFromAd]));
    }

    const identity = buildAtuaInvoiceIdentity(nrTituloRaw || cdTitulo, installment);
    const modality = mapAtuaTituloTipoPagamentoToModality(tipoPagamentoRaw, nmPortador, cdPortador);

    titles.push({
      cdTitulo,
      canonicalKey: `tit_${cdTitulo}`,
      invoiceNumberRaw: nrTituloRaw || cdTitulo,
      invoiceDisplayNumber: identity.invoiceDisplayNumber,
      filialName,
      filialUnit,
      clientName,
      clientCnpj,
      portador: portadorFormatted,
      tipoPagamentoRaw,
      modality,
      bankNumber,
      installment,
      issueDate,
      dueDate,
      paymentDate,
      totalAmount,
      paidAmount,
      balanceAmount,
      isPaid,
      computedStatus,
      ctes,
      rawCtesText: obsRaw || nrTituloRaw,
      qtDocumentos,
    });

    totalTitleAmount += totalAmount;
    totalPaidAmount += paidAmount;
    totalBalanceAmount += balanceAmount;
    if (isPaid) paidCount++;
    else {
      openCount++;
      if (computedStatus === 'VENCIDO') overdueCount++;
    }
    if (ctes.length > 1) multiCteCount++;
    byFilial[filialName] = (byFilial[filialName] || 0) + 1;
  }

  return {
    fileName,
    totalRowsInFile: dataRows.length,
    titles,
    paidCount,
    openCount,
    overdueCount,
    multiCteCount,
    totalTitleAmount: Number(totalTitleAmount.toFixed(2)),
    totalPaidAmount: Number(totalPaidAmount.toFixed(2)),
    totalBalanceAmount: Number(totalBalanceAmount.toFixed(2)),
    byFilial,
    warnings,
  };
}
