import * as pdfjsLib from 'pdfjs-dist';
import type { ReceivableBillingModality, ReceivableControlStatus } from '../types';
import { getLocalTodayYmd, normalizeDateToYmd } from '../services/receivablesCloudService';
import { parseBrazilianNumber } from './atuaReportParser';

// Configuração resiliente do Worker do PDF.js (mesmo padrão de atuaReportParser.ts)
const setupPdfWorker = () => {
  if (typeof window === 'undefined' || !pdfjsLib.GlobalWorkerOptions) return;
  if (pdfjsLib.GlobalWorkerOptions.workerSrc) return;
  try {
    const localWorker = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    pdfjsLib.GlobalWorkerOptions.workerSrc = localWorker;
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version || '6.2.108'}/pdf.worker.min.mjs`;
  }
};

setupPdfWorker();

export type AtuaReceivablesReportType = 'a_vencer' | 'vencido' | 'misto' | 'titulo_credito_excel';

export interface AtuaReceivableTitle {
  /** Chave determinística para deduplicação e upsert (ex: "2155" ou "2155__2/3" ou "tit_3283") */
  canonicalKey: string;
  /** Número bruto da fatura (ex: "2155") */
  invoiceNumberRaw: string;
  /** Número formatado para exibição (ex: "FAT-2155" ou "FAT-2155 (2/3)") */
  invoiceDisplayNumber: string;
  /** Data de Vencimento em YYYY-MM-DD */
  dueDate: string;
  /** Data de Movimento / Emissão em YYYY-MM-DD (quando presente) */
  issueDate?: string;
  /** Data efetiva da quitação / pagamento em YYYY-MM-DD (quando pago) */
  paymentDate?: string;
  /** Indica se o título consta como quitado / pago no Atua */
  isPaid?: boolean;
  /** Valor efetivamente pago (quando quitado) */
  paidAmount?: number;
  /** Cliente / Pessoa */
  clientName: string;
  /** CNPJ/CPF do pagador (quando disponível no Excel) */
  clientCnpj?: string;
  /** Filial emissora do título no Atua (TRANSCUNHA | TRANSCUNHA FILIAL SP | TRANSCUNHA FILIAL GO) */
  filialName?: string;
  /** Código único cd_titulo do Atua (impede colisões de nr_titulo entre filiais/faturas) */
  atuaTitleCode?: string;
  /** Portador bruto do Atua (ex: "15/BOLETO", "12/DEPOSIT") */
  portador: string;
  /** Modalidade normalizada para Contas a Receber e Planilha */
  modality: ReceivableBillingModality;
  /** Nr. Banco / Nosso Número (ex: "26/200412-1") */
  bankNumber?: string;
  /** Parcela (ex: "1/1", "3/3") */
  installment?: string;
  /** Valor Total do título */
  totalAmount: number;
  /** Valor Saldo em aberto (quando ausente, igual ao totalAmount) */
  balanceAmount: number;
  /** Lista de números de CT-e limpos e validados */
  ctes: string[];
  /** Texto bruto extraído da coluna CTRCs/Observação */
  rawCtesText: string;
  /** Reparos automáticos feitos em números colados por quebra de linha (ex: "112116 -> 112, 116") */
  cteSplitRepairs: string[];
  /** Status calculado comparando dueDate com a data local atual */
  computedStatus: ReceivableControlStatus;
  /** Origem do relatório (a_vencer | vencido | misto) */
  reportType: AtuaReceivablesReportType;
  /** Nome do arquivo PDF de origem */
  sourceFileName?: string;
  /** Linha textual original (debug / auditoria) */
  rawLine?: string;
}

export interface AtuaReceivablesParseResult {
  fileName: string;
  reportType: AtuaReceivablesReportType;
  reportTitle?: string;
  generatedDate?: string;
  titles: AtuaReceivableTitle[];
  totalAmount: number;
  totalBalanceAmount: number;
  /** Totais informados no rodapé do próprio relatório Atua (quando encontrados) para auditoria */
  reportedFooterCount?: number;
  reportedFooterAmount?: number;
  warnings: string[];
  errors: string[];
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

interface PdfLine {
  pageNum: number;
  y: number;
  items: PositionedTextItem[];
  text: string;
}

interface ColumnBounds {
  pessoa?: [number, number];
  portador?: [number, number];
  fatura?: [number, number];
  banco?: [number, number];
  parcela?: [number, number];
  dtMov?: [number, number];
  dtVenc?: [number, number];
  vlTotal?: [number, number];
  vlSaldo?: [number, number];
  ctrcs?: [number, number];
}

/**
 * Normaliza o número de um CT-e removendo zeros à esquerda e caracteres não numéricos.
 */
export function cleanCteToken(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  const stripped = digits.replace(/^0+/, '');
  return stripped || '0';
}

/**
 * Mapeia o Portador do Atua (ex: "15/BOLETO", "12/DEPOSIT") para a modalidade oficial do sistema.
 */
export function mapAtuaPortadorToModality(portadorRaw: string): ReceivableBillingModality {
  const upper = String(portadorRaw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (
    /\b12\s*\//.test(upper) ||
    upper.includes('DEPOSIT') ||
    upper.includes('DEPOSITO') ||
    upper.includes('TRANSF') ||
    upper.includes('TED') ||
    upper.includes('DOC') ||
    upper.includes('PIX') ||
    upper.includes('CONTA CORRENTE')
  ) {
    return 'DEPÓSITO / TRANSFERÊNCIA';
  }

  if (
    /\b(?:13|15)\s*\//.test(upper) ||
    upper.includes('BOLETO') ||
    upper.includes('BLOQUETO') ||
    upper.includes('COBRANCA') ||
    upper.includes('SICOOB') ||
    upper.includes('SICREDI') ||
    upper.includes('BRADESCO') ||
    upper.includes('ITAU') ||
    upper.includes('SANTANDER') ||
    upper.includes('CAIXA')
  ) {
    return 'BOLETO';
  }

  if (upper.includes('FATURA') || upper.includes('CARTEIRA') || upper.includes('DUPLICATA')) {
    return 'FATURA';
  }

  return 'BOLETO';
}

/**
 * Gera a chave canônica e o número de exibição para uma Fatura/Parcela do Atua.
 * - Parcela "1/1" (ou ausente): chave = "2155", exibição = "FAT-2155"
 * - Parcela múltipla (ex: "2/3"): chave = "2155__2/3", exibição = "FAT-2155 (2/3)"
 */
export function buildAtuaInvoiceIdentity(
  invoiceNumberRaw: string,
  installment?: string
): { canonicalKey: string; invoiceNumberClean: string; invoiceDisplayNumber: string } {
  const trimmed = String(invoiceNumberRaw || '').trim();
  const withoutPrefix = trimmed.replace(/^FAT[-_\s]*/i, '').trim();
  const digitsOnly = withoutPrefix.replace(/\D/g, '');
  const cleanNum = digitsOnly ? digitsOnly.replace(/^0+/, '') || '0' : withoutPrefix.toUpperCase();

  const parcMatch = String(installment || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  const parcCur = parcMatch ? parseInt(parcMatch[1], 10) : 1;
  const parcTot = parcMatch ? parseInt(parcMatch[2], 10) : 1;
  const isMultiInstallment = Boolean(parcMatch && parcTot > 1);
  const parcNorm = parcMatch ? `${parcCur}/${parcTot}` : undefined;

  const canonicalKey = isMultiInstallment && parcNorm
    ? `${cleanNum}__${parcNorm}`
    : cleanNum;

  const baseDisplay = /^FAT-/i.test(trimmed) ? trimmed.toUpperCase() : `FAT-${cleanNum}`;
  const invoiceDisplayNumber = isMultiInstallment && parcNorm
    ? `${baseDisplay} (${parcNorm})`
    : baseDisplay;

  return { canonicalKey, invoiceNumberClean: cleanNum, invoiceDisplayNumber };
}

/**
 * Tenta decompor um token numérico colado por quebra de linha do PDF (ex: "112116" -> ["112", "116"]
 * ou "6064" -> ["60", "64"]) validando contra o conjunto de CT-es conhecidos do banco.
 */
function trySplitGluedCteToken(token: string, knownCteSet?: Set<string>): string[] | null {
  if (!knownCteSet || knownCteSet.size === 0) return null;
  if (token.length < 3 || token.length > 10) return null;
  if (knownCteSet.has(token)) return [token];

  // Tenta divisão em 2 partes que existam ambas no banco (prioriza partes de tamanho equilibrado)
  const twoPartCandidates: Array<{ parts: string[]; score: number }> = [];
  for (let i = 1; i < token.length; i++) {
    const left = token.slice(0, i).replace(/^0+/, '');
    const right = token.slice(i).replace(/^0+/, '');
    if (!left || !right) continue;
    if (knownCteSet.has(left) && knownCteSet.has(right)) {
      const lenDiff = Math.abs(left.length - right.length);
      const numDiff = Math.abs(parseInt(left, 10) - parseInt(right, 10));
      // Prefere CT-es de comprimento parecido e numeração próxima (ex: 60 & 64, 112 & 116)
      const score = lenDiff * 1000 + Math.min(numDiff, 500);
      twoPartCandidates.push({ parts: [left, right], score });
    }
  }
  if (twoPartCandidates.length > 0) {
    twoPartCandidates.sort((a, b) => a.score - b.score);
    return twoPartCandidates[0].parts;
  }

  // Tenta divisão em 3 partes (ex: "585960" -> ["58", "59", "60"])
  if (token.length >= 4 && token.length <= 9) {
    for (let i = 1; i < token.length - 1; i++) {
      const p1 = token.slice(0, i).replace(/^0+/, '');
      if (!p1 || !knownCteSet.has(p1)) continue;
      for (let j = i + 1; j < token.length; j++) {
        const p2 = token.slice(i, j).replace(/^0+/, '');
        const p3 = token.slice(j).replace(/^0+/, '');
        if (!p2 || !p3) continue;
        if (knownCteSet.has(p2) && knownCteSet.has(p3)) {
          return [p1, p2, p3];
        }
      }
    }
  }

  return null;
}

/**
 * Extrai, limpa e valida os números de CT-e a partir do campo `CTRCs/Observação` do Atua.
 * Trata vírgulas extras (", ,"), quebras de linha, textos de observação e números colados ("112116", "6064").
 */
export function parseAndValidateAtuaCtes(
  rawText: string,
  knownCteSet?: Set<string>,
  excludeInvoiceNumber?: string
): { ctes: string[]; splitRepairs: string[] } {
  if (!rawText || !rawText.trim()) return { ctes: [], splitRepairs: [] };

  let sanitized = String(rawText);

  // Remove datas (DD/MM/YYYY, DD/MM/YY) para não confundir dia/mês/ano com CT-es
  sanitized = sanitized.replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ');
  // Remove valores monetários (ex: R$ 1.234,56 ou 79.036,25)
  sanitized = sanitized.replace(/R?\$?\s*\d{1,3}(?:\.\d{3})*,\d{2}\b/g, ' ');
  // Remove CNPJs e CPFs
  sanitized = sanitized.replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, ' ');
  sanitized = sanitized.replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, ' ');
  // Remove nosso número padrão (ex: 26/200412-1)
  sanitized = sanitized.replace(/\b\d{2}\/\d{4,}-\d\b/g, ' ');
  // Remove placas (Mercosul ou antigas)
  sanitized = sanitized.replace(/\b[A-Z]{3}-?[0-9][A-Z0-9][0-9]{2}\b/gi, ' ');
  // Remove referências explícitas de fatura/parcela dentro de observações (ex: "FAT 2155", "PARC 1/1")
  sanitized = sanitized.replace(/\b(?:FAT(?:URA)?|NF-?E?|PARC(?:ELA)?|BOL(?:ETO)?|PED(?:IDO)?)\s*[:.#-]?\s*\d+(?:\/\d+)?\b/gi, ' ');

  // Separa por vírgulas, ponto e vírgula, barras, pipes, quebras de linha e espaços
  const rawTokens = sanitized
    .split(/[,;|\s/]+/)
    .map(t => t.replace(/^(?:CT-?E?|CTRC|N[º°.]?)\s*/i, '').trim())
    .filter(Boolean);

  const ctes: string[] = [];
  const seen = new Set<string>();
  const splitRepairs: string[] = [];
  const excludeClean = excludeInvoiceNumber ? cleanCteToken(excludeInvoiceNumber) : '';

  const addCte = (val: string) => {
    if (!val || val === '0') return;
    if (!seen.has(val)) {
      seen.add(val);
      ctes.push(val);
    }
  };

  for (const tok of rawTokens) {
    // Aceita apenas tokens numéricos (ou com sufixo de série curto tipo "60-1" -> ignora letras misturadas)
    const pureMatch = tok.match(/^(\d{1,8})$/);
    if (!pureMatch) continue;

    const clean = cleanCteToken(pureMatch[1]);
    if (!clean || clean === '0') continue;

    // Ignora números obviamente fora do padrão de CT-e (ex: anos soltos 2024..2030 se não existirem no banco)
    if (
      /^20[2-3]\d$/.test(clean) &&
      (!knownCteSet || !knownCteSet.has(clean))
    ) {
      continue;
    }

    // Se o token existir diretamente no banco, aceita sem hesitar
    if (knownCteSet && knownCteSet.has(clean)) {
      addCte(clean);
      continue;
    }

    // Tenta desfazer números colados por quebra de linha do PDF (ex: "112116" -> "112", "116"; "6064" -> "60", "64")
    const splitParts = trySplitGluedCteToken(clean, knownCteSet);
    if (splitParts && splitParts.length > 1) {
      splitParts.forEach(addCte);
      splitRepairs.push(`${clean} → ${splitParts.join(', ')}`);
      continue;
    }

    // Se tem mais de 6 dígitos e não existe no banco, provavelmente é ruído (chave/telefone/código)
    if (clean.length > 6) continue;

    // Evita incluir o próprio número da fatura se ele apareceu solto sem estar na base de CT-es
    if (excludeClean && clean === excludeClean && (!knownCteSet || !knownCteSet.has(clean))) {
      continue;
    }

    addCte(clean);
  }

  return { ctes, splitRepairs };
}

/**
 * Converte string de data brasileira DD/MM/AA ou DD/MM/AAAA para YYYY-MM-DD.
 */
function parseAtuaDateToken(token: string): string | undefined {
  if (!token) return undefined;
  return normalizeDateToYmd(token);
}

/**
 * Detecta se a linha é um agrupador de Data de Vencimento no relatório do Atua.
 * Exemplos:
 * - "23/12/2026"
 * - "Vencimento: 23/12/2026"
 * - "Dt. Vencimento: 29/01/2027"
 * - "Data Venc.: 15/11/2025"
 */
function extractDueDateSectionHeader(lineText: string): string | undefined {
  const trimmed = lineText.trim();
  if (!trimmed) return undefined;

  // Ignora linhas de filtro de cabeçalho de página (ex: "Vencimento: 01/12/2026 à 31/12/2026" ou "Período: ...")
  if (/(?:[àa]|at[ée]|\s-\s)\s*\d{2}\/\d{2}\/\d{2,4}/i.test(trimmed)) {
    return undefined;
  }
  if (/^(?:Emiss[ãa]o|Per[íi]odo|Relat[óo]rio|Ambiente|Usu[áa]rio|Data\s+de\s+Impress[ãa]o|Desenvolvido)/i.test(trimmed)) {
    return undefined;
  }
  // Ignora linhas de subtotal / total
  if (/\b(?:total|subtotal|qtde|quantidade)\b/i.test(trimmed)) {
    return undefined;
  }

  // Caso 1: linha com rótulo explícito de vencimento + uma única data
  const labeledMatch = trimmed.match(
    /^(?:Dt\.?\s*Venc(?:imento)?|Data\s*(?:de\s*)?Venc(?:imento)?|Venc(?:imento)?)\s*:?\s*(\d{2}\/\d{2}\/\d{2,4})\b/i
  );
  if (labeledMatch) {
    // Garante que não é uma linha de título completa (que teria valor monetário)
    if (!/\d{1,3}(?:\.\d{3})*,\d{2}/.test(trimmed)) {
      return parseAtuaDateToken(labeledMatch[1]);
    }
  }

  // Caso 2: linha contendo somente a data (ou data + dia da semana, ex: "23/12/2026" ou "23/12/2026 - Quarta-feira")
  const standaloneDateMatch = trimmed.match(/^(\d{2}\/\d{2}\/\d{2,4})(?:\s*[-–]?\s*(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)[^\d]*)?$/i);
  if (standaloneDateMatch) {
    return parseAtuaDateToken(standaloneDateMatch[1]);
  }

  return undefined;
}

/**
 * Verifica se a linha é cabeçalho institucional/tabela, totalizador ou rodapé.
 */
function isHeaderOrFooterLine(lineText: string): boolean {
  const t = lineText.trim();
  if (!t) return true;
  return (
    /^(?:Relat[óo]rio|Ambiente\s+de|TRANSCUNHA|Usu[áa]rio|Desenvolvido\s+por|P[áa]gina\s+\d|Filtros?:|Empresa:|Filial:|Situa[çc][ãa]o:|Ordena[çc][ãa]o:)/i.test(t) ||
    /(?:Desenvolvido\s+por\s+maisfrete|atua\s+sistemas)/i.test(t) ||
    /^(?:Cliente|Pessoa)\s+.*(?:Fatura|Portador|Valor|Saldo)/i.test(t) ||
    /^(?:Nr\.?\s*Fatura|Portador|Dt\.?\s*Mov|Parcela)\b.*(?:Valor|Saldo|CTRC)/i.test(t)
  );
}

function isTotalLine(lineText: string): boolean {
  const t = lineText.trim();
  // Captura linhas de totalização/rodapé explícitas ou linhas numéricas puras de resumo (ex: "60 1.153.047,14 0,00 0,00 ...")
  if (/^(?:Total|Sub\s*-?\s*Total|Totais|Resumo|Qtde\.?\s*(?:de\s*)?T[íi]tulos)/i.test(t)) return true;
  if (/\bTotal\s+(?:Geral|do\s+Dia|do\s+Vencimento|de\s+T[íi]tulos|Vencidos?|A\s+Vencer)\b/i.test(t)) return true;
  if (/^\d{1,5}\s+(?:-?\d{1,3}(?:\.\d{3})*,\d{2}\s*){2,}$/.test(t)) return true;
  return false;
}

/**
 * Detecta dinamicamente as faixas X de cada coluna a partir da linha de cabeçalho da tabela do PDF.
 */
function detectColumnBounds(lines: PdfLine[]): ColumnBounds | null {
  for (const line of lines.slice(0, 60)) {
    const lower = line.text.toLowerCase();
    const hasHeaderKeywords =
      (lower.includes('fatura') || lower.includes('doc')) &&
      (lower.includes('valor') || lower.includes('saldo')) &&
      (lower.includes('pessoa') || lower.includes('cliente') || lower.includes('portador') || lower.includes('ctrc'));

    if (!hasHeaderKeywords) continue;

    // Coleta os anchors (x inicial de cada coluna encontrada no cabeçalho)
    const anchors: Array<{ key: keyof ColumnBounds; x: number }> = [];
    for (const it of line.items) {
      const s = it.str.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (!s) continue;

      let key: keyof ColumnBounds | null = null;
      if (s.includes('pessoa') || s.includes('cliente') || s.includes('sacado') || s.includes('tomador')) key = 'pessoa';
      else if (s.includes('portador') || s.includes('cobra') || s.includes('modal')) key = 'portador';
      else if (s.includes('fatura') || s === 'nr.' || s === 'nr. fat' || s.includes('nr fat')) key = 'fatura';
      else if (s.includes('banco') || s.includes('nosso')) key = 'banco';
      else if (s.includes('parc')) key = 'parcela';
      else if (s.includes('mov') || s.includes('emiss')) key = 'dtMov';
      else if (s.includes('venc')) key = 'dtVenc';
      else if (s.includes('saldo')) key = 'vlSaldo';
      else if (s.includes('total') || s.includes('valor') || s.includes('vl.')) key = 'vlTotal';
      else if (s.includes('ctrc') || s.includes('ct-e') || s.includes('cte') || s.includes('obs')) key = 'ctrcs';

      if (key && !anchors.some(a => a.key === key)) {
        anchors.push({ key, x: it.x });
      }
    }

    if (anchors.length >= 4) {
      anchors.sort((a, b) => a.x - b.x);
      const bounds: ColumnBounds = {};
      for (let i = 0; i < anchors.length; i++) {
        const startX = i === 0 ? 0 : anchors[i].x - 8;
        const endX = i < anchors.length - 1 ? anchors[i + 1].x - 8 : 9999;
        bounds[anchors[i].key] = [startX, endX];
      }
      return bounds;
    }
  }
  return null;
}

/**
 * Tenta extrair os campos de uma linha principal de título (combinando coordenadas quando disponíveis + regex resiliente).
 */
function parseTitleRow(
  line: PdfLine,
  currentDueDate: string,
  bounds: ColumnBounds | null,
  reportType: AtuaReceivablesReportType,
  todayYmd: string,
  fileName: string
): {
  partial: Omit<AtuaReceivableTitle, 'ctes' | 'cteSplitRepairs'>;
} | null {
  const text = line.text.trim();
  if (!text || isHeaderOrFooterLine(text) || isTotalLine(text)) return null;

  // Todo título financeiro analítico do Atua tem pelo menos 1 valor monetário formatado (ex: 79.036,25 ou 1.250,00)
  const moneyMatches = Array.from(text.matchAll(/\b(\d{1,3}(?:\.\d{3})*,\d{2})\b/g));
  if (moneyMatches.length === 0) return null;

  // Extrai fatias por coluna (se bounds foram detectados)
  const sliceByBound = (range?: [number, number]): string => {
    if (!range) return '';
    return line.items
      .filter(it => it.x >= range[0] && it.x < range[1])
      .map(it => it.str.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
  };

  let clientName = bounds ? sliceByBound(bounds.pessoa) : '';
  let portador = bounds ? sliceByBound(bounds.portador) : '';
  let invoiceRaw = bounds ? sliceByBound(bounds.fatura) : '';
  let bankNumber = bounds ? sliceByBound(bounds.banco) : '';
  let installment = bounds ? sliceByBound(bounds.parcela) : '';
  let dtMovRaw = bounds ? sliceByBound(bounds.dtMov) : '';
  let dtVencRaw = bounds ? sliceByBound(bounds.dtVenc) : '';
  let vlTotalRaw = bounds ? sliceByBound(bounds.vlTotal) : '';
  let vlSaldoRaw = bounds ? sliceByBound(bounds.vlSaldo) : '';
  let ctrcsColText = bounds ? sliceByBound(bounds.ctrcs) : '';

  // Validação / Fallback por Regex para garantir robustez se o PDF deslocar alguma coluna
  // 1. Portador (ex: "15/BOLETO", "12/DEPOSIT", "15 / BOLETO", "BOLETO", "DEPOSITO")
  const portadorRegex = /\b(\d{1,3}\s*\/\s*[A-ZÀ-Ÿ][A-ZÀ-Ÿ0-9._-]{2,})\b/i;
  if (!portador || !/[A-Za-z]/.test(portador)) {
    const pm = text.match(portadorRegex);
    if (pm) portador = pm[1].replace(/\s+/g, '');
  }

  // 2. Nr. Banco / Nosso Número (ex: "26/200412-1" ou "25/100999-0")
  const bankRegex = /\b(\d{2}\/\d{4,12}-\d)\b/;
  if (!bankNumber || !/\d/.test(bankNumber)) {
    const bm = text.match(bankRegex);
    if (bm) bankNumber = bm[1];
  } else {
    const bmInside = bankNumber.match(bankRegex);
    if (bmInside) bankNumber = bmInside[1];
  }

  // 3. Parcela (ex: "1/1", "3/3", "1/2")
  const parcelaRegex = /\b(\d{1,2}\/\d{1,2})\b/;
  if (!installment || !parcelaRegex.test(installment)) {
    // Evita pegar a parte DD/MM de uma data (ex: 23/12/2026) usando lookahead negativo para /YYYY
    const pm = text.match(/(?<!\/)\b(\d{1,2}\/\d{1,2})\b(?!\/\d{2,4})/);
    if (pm) installment = pm[1];
  } else {
    const pmInside = installment.match(parcelaRegex);
    if (pmInside) installment = pmInside[1];
  }

  // 4. Datas na linha (Dt. Mov. e eventualmente Dt. Venc.)
  const dateMatches = Array.from(text.matchAll(/\b(\d{2}\/\d{2}\/\d{2,4})\b/g)).map(m => m[1]);
  let issueDate = dtMovRaw ? parseAtuaDateToken(dtMovRaw) : undefined;
  let rowDueDate = dtVencRaw ? parseAtuaDateToken(dtVencRaw) : undefined;

  if (!issueDate && dateMatches.length >= 1) {
    // Se já temos currentDueDate da seção, a data na linha é Dt. Mov. (emissão)
    if (currentDueDate) {
      const firstNorm = parseAtuaDateToken(dateMatches[0]);
      if (firstNorm && firstNorm !== currentDueDate) {
        issueDate = firstNorm;
      } else if (dateMatches.length >= 2) {
        issueDate = parseAtuaDateToken(dateMatches[0]);
        rowDueDate = parseAtuaDateToken(dateMatches[1]);
      } else {
        issueDate = firstNorm;
      }
    } else if (dateMatches.length >= 2) {
      issueDate = parseAtuaDateToken(dateMatches[0]);
      rowDueDate = parseAtuaDateToken(dateMatches[1]);
    } else {
      rowDueDate = parseAtuaDateToken(dateMatches[0]);
    }
  }

  const effectiveDueDate = rowDueDate || currentDueDate;
  if (!effectiveDueDate) {
    // Sem data de vencimento válida, não podemos classificar como título do relatório
    return null;
  }

  // 5. Valores monetários (Valor Total e Valor Saldo)
  let totalAmount = vlTotalRaw ? parseBrazilianNumber(vlTotalRaw) : 0;
  let balanceAmount = vlSaldoRaw ? parseBrazilianNumber(vlSaldoRaw) : 0;

  if (totalAmount <= 0 && balanceAmount <= 0) {
    const parsedMoneys = moneyMatches.map(m => parseBrazilianNumber(m[1])).filter(v => v > 0);
    if (parsedMoneys.length === 0) return null;
    if (parsedMoneys.length === 1) {
      totalAmount = parsedMoneys[0];
      balanceAmount = parsedMoneys[0];
    } else {
      // No Atua Analítico, geralmente aparece Vl. Total e depois Vl. Saldo (ou Vl. Título e Vl. Saldo)
      totalAmount = parsedMoneys[0];
      balanceAmount = parsedMoneys[parsedMoneys.length - 1];
    }
  } else {
    if (totalAmount <= 0) totalAmount = balanceAmount;
    if (balanceAmount <= 0) balanceAmount = totalAmount;
  }

  if (totalAmount <= 0 && balanceAmount <= 0) return null;

  // 6. Número da Fatura (ex: "2155", "2181", "1944")
  if (invoiceRaw) {
    const invNumMatch = invoiceRaw.match(/\b(\d{2,7})\b/);
    if (invNumMatch) invoiceRaw = invNumMatch[1];
  }
  if (!invoiceRaw || !/\d/.test(invoiceRaw)) {
    // Tenta localizar logo após o portador ou antes do nosso número / parcela
    let searchZone = text;
    if (portador) {
      const idx = text.indexOf(portador);
      if (idx >= 0) searchZone = text.slice(idx + portador.length);
    }
    // Remove banco, parcela, datas e dinheiro para isolar o número da fatura
    const cleanedZone = searchZone
      .replace(bankRegex, ' ')
      .replace(/\b\d{2}\/\d{2}\/\d{2,4}\b/g, ' ')
      .replace(/\b\d{1,3}(?:\.\d{3})*,\d{2}\b/g, ' ')
      .replace(/(?<!\/)\b\d{1,2}\/\d{1,2}\b(?!\/\d{2,4})/g, ' ');
    const invCandidate = cleanedZone.match(/\b(\d{2,7})\b/);
    if (invCandidate) {
      invoiceRaw = invCandidate[1];
    }
  }

  // 7. Cliente / Pessoa (se não veio limpo das coordenadas, extrai o trecho anterior ao portador ou à fatura)
  if (!clientName || clientName.length < 2) {
    let cutoffIdx = -1;
    if (portador) {
      cutoffIdx = text.indexOf(portador);
    }
    if (cutoffIdx <= 0 && invoiceRaw) {
      cutoffIdx = text.indexOf(invoiceRaw);
    }
    if (cutoffIdx <= 0 && moneyMatches[0]?.index !== undefined) {
      cutoffIdx = moneyMatches[0].index;
    }
    if (cutoffIdx > 0) {
      clientName = text
        .slice(0, cutoffIdx)
        .replace(/^\d{1,6}\s*[-–]?\s*/, '') // remove eventual código do cliente na frente
        .trim();
    }
  } else {
    clientName = clientName.replace(/^\d{1,6}\s*[-–]?\s*/, '').trim();
  }

  // Se não há cliente minimamente válido com letras (ex: linha de rodapé/totalizador com contagem + soma monetária), rejeita
  const cleanClientLetters = clientName.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (!cleanClientLetters || cleanClientLetters.length < 3) {
    // Só aceita sem nome de cliente se houver identificação inequívoca de título (portador + banco ou data de emissão)
    if (!portador && !bankNumber && !issueDate) {
      return null;
    }
  }
  if (!invoiceRaw && !clientName) return null;
  if (!invoiceRaw) {
    // Fallback determinístico para título sem número de fatura explícito
    invoiceRaw = `SN-${effectiveDueDate.replace(/-/g, '')}-${Math.round(balanceAmount * 100)}`;
  }
  if (!clientName) clientName = 'CLIENTE NÃO IDENTIFICADO';

  // 8. Texto de CTRCs/Observação na própria linha (quando presente após o último valor monetário ou na coluna ctrcs)
  let rawCtesText = ctrcsColText;
  if (!rawCtesText) {
    const lastMoney = moneyMatches[moneyMatches.length - 1];
    if (lastMoney && lastMoney.index !== undefined) {
      const afterMoney = text.slice(lastMoney.index + lastMoney[0].length).trim();
      if (afterMoney) rawCtesText = afterMoney;
    }
  }

  const modality = mapAtuaPortadorToModality(portador);
  const { canonicalKey, invoiceNumberClean, invoiceDisplayNumber } = buildAtuaInvoiceIdentity(
    invoiceRaw,
    installment
  );

  const computedStatus: ReceivableControlStatus =
    effectiveDueDate < todayYmd ? 'VENCIDO' : 'A RECEBER';

  return {
    partial: {
      canonicalKey,
      invoiceNumberRaw: invoiceNumberClean,
      invoiceDisplayNumber,
      dueDate: effectiveDueDate,
      issueDate,
      clientName: clientName.toUpperCase(),
      portador: portador || (modality === 'DEPÓSITO / TRANSFERÊNCIA' ? '12/DEPOSIT' : '15/BOLETO'),
      modality,
      bankNumber: bankNumber || undefined,
      installment: installment || '1/1',
      totalAmount: Number(totalAmount.toFixed(2)),
      balanceAmount: Number(balanceAmount.toFixed(2)),
      rawCtesText,
      computedStatus,
      reportType,
      sourceFileName: fileName,
      rawLine: text,
    },
  };
}

/**
 * Analisa texto/linhas estruturadas de um Relatório de Títulos de Crédito - Analítico do Atua.
 */
export function parseAtuaReceivablesLines(
  lines: PdfLine[],
  fileName: string,
  knownCteSet?: Set<string>,
  todayYmdOverride?: string,
  forcedSlotType?: 'a_vencer' | 'vencido'
): AtuaReceivablesParseResult {
  const todayYmd = todayYmdOverride || getLocalTodayYmd();
  const fullText = lines.map(l => l.text).join('\n');
  const fullUpper = fullText.toUpperCase();

  // Detecta tipo do relatório pelo cabeçalho e nome do arquivo
  const hint = `${fileName} ${fullText.slice(0, 1500)}`.toUpperCase();
  let detectedType: AtuaReceivablesReportType = 'misto';
  if (hint.includes('A VENCER') && !hint.includes('VENCIDOS E A VENCER')) {
    detectedType = 'a_vencer';
  } else if (hint.includes('VENCIDO')) {
    detectedType = 'vencido';
  }
  let reportType: AtuaReceivablesReportType = forcedSlotType || detectedType;

  const titleMatch = fullText.match(/(Relat[óo]rio\s+de\s+T[íi]tulos\s+de\s+Cr[ée]dito[^\n]*)/i);
  const reportTitle = titleMatch ? titleMatch[1].trim() : undefined;

  const bounds = detectColumnBounds(lines);
  const titles: AtuaReceivableTitle[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  let currentDueDate = '';
  let activeTitle: Omit<AtuaReceivableTitle, 'ctes' | 'cteSplitRepairs'> | null = null;
  let reportedFooterCount: number | undefined;
  let reportedFooterAmount: number | undefined;

  const flushActiveTitle = () => {
    if (!activeTitle) return;
    const { ctes, splitRepairs } = parseAndValidateAtuaCtes(
      activeTitle.rawCtesText,
      knownCteSet,
      activeTitle.invoiceNumberRaw
    );
    titles.push({
      ...activeTitle,
      ctes,
      cteSplitRepairs: splitRepairs,
    });
    activeTitle = null;
  };

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    // Captura totalizador geral do rodapé para conferência centavo a centavo
    if (isTotalLine(text)) {
      flushActiveTitle();
      const isGrandTotal = /total\s*(?:geral|de\s*t[íi]tulos|relat[óo]rio|final)/i.test(text) ||
        /^total\s*[:\s]/i.test(text);
      if (isGrandTotal) {
        const moneys = Array.from(text.matchAll(/\b(\d{1,3}(?:\.\d{3})*,\d{2})\b/g)).map(m => parseBrazilianNumber(m[1]));
        if (moneys.length > 0) {
          reportedFooterAmount = moneys[moneys.length - 1];
        }
        const countMatch = text.match(/(?:qtde|t[íi]tulos?|qtd)\.?\s*:?\s*(\d{1,5})\b/i) ||
          text.match(/\b(\d{1,4})\s+t[íi]tulos?\b/i);
        if (countMatch) {
          reportedFooterCount = parseInt(countMatch[1], 10);
        }
      }
      continue;
    }

    if (isHeaderOrFooterLine(text)) {
      continue;
    }

    // 1. Verifica se é um cabeçalho de seção de Data de Vencimento
    const sectionDueDate = extractDueDateSectionHeader(text);
    if (sectionDueDate) {
      flushActiveTitle();
      currentDueDate = sectionDueDate;
      continue;
    }

    // 2. Tenta interpretar como uma nova linha de título
    const parsedRow = parseTitleRow(line, currentDueDate, bounds, reportType, todayYmd, fileName);
    if (parsedRow) {
      flushActiveTitle();
      activeTitle = parsedRow.partial;
      continue;
    }

    // 3. Caso contrário, se existe um título ativo imediatamente acima, trata como linha de continuação
    // (ex: quebra de linha de `CTRCs/Observação` com dezenas de CT-es como "60, 64, 58, 63..." ou continuação do nome)
    if (activeTitle) {
      const ctrcContinuationText = bounds?.ctrcs
        ? line.items
            .filter(it => it.x >= bounds.ctrcs![0] - 15)
            .map(it => it.str.trim())
            .filter(Boolean)
            .join(' ')
            .trim()
        : '';

      const textToAppend = ctrcContinuationText || text;
      if (textToAppend) {
        activeTitle.rawCtesText = activeTitle.rawCtesText
          ? `${activeTitle.rawCtesText}, ${textToAppend}`
          : textToAppend;
      }
    }
  }

  flushActiveTitle();

  // Se o tipo do relatório não estava claro no cabeçalho e não houve slot forçado, infere pelas datas
  if (!forcedSlotType && reportType === 'misto' && titles.length > 0) {
    const overdueCount = titles.filter(t => t.computedStatus === 'VENCIDO').length;
    if (overdueCount === titles.length) reportType = 'vencido';
    else if (overdueCount === 0) reportType = 'a_vencer';
    titles.forEach(t => {
      t.reportType = reportType;
    });
  } else if (forcedSlotType && titles.length > 0) {
    titles.forEach(t => {
      t.reportType = forcedSlotType;
    });
    // Validação cruzada para alertar caso o usuário tenha trocado o PDF entre AVENC e VENCIM
    const overdueCount = titles.filter(t => t.computedStatus === 'VENCIDO').length;
    if (forcedSlotType === 'a_vencer' && (detectedType === 'vencido' || overdueCount > titles.length * 0.7)) {
      warnings.push(
        `Atenção: o arquivo "${fileName}" foi anexado em A VENCER (AVENC), mas contém ${overdueCount} de ${titles.length} título(s) com vencimento anterior a hoje. Confira se não é o relatório de VENCIDOS.`
      );
    } else if (forcedSlotType === 'vencido' && (detectedType === 'a_vencer' || (overdueCount === 0 && titles.length > 0))) {
      warnings.push(
        `Atenção: o arquivo "${fileName}" foi anexado em VENCIDOS (VENCIM), mas não há títulos vencidos antes de hoje. Confira se não é o relatório de A VENCER.`
      );
    }
  }

  const totalAmount = Number(titles.reduce((sum, t) => sum + t.totalAmount, 0).toFixed(2));
  const totalBalanceAmount = Number(titles.reduce((sum, t) => sum + t.balanceAmount, 0).toFixed(2));

  if (titles.length === 0) {
    errors.push(
      `Nenhum título de crédito encontrado em "${fileName}". Confirme se o arquivo é o "Relatório de Títulos de Crédito - Analítico" exportado em PDF pelo Atua.`
    );
  } else if (reportedFooterAmount && Math.abs(reportedFooterAmount - totalBalanceAmount) > 0.05 && Math.abs(reportedFooterAmount - totalAmount) > 0.05) {
    warnings.push(
      `Diferença detectada entre a soma lida (${totalBalanceAmount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) e o totalizador do rodapé (${reportedFooterAmount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Revise os títulos na prévia.`
    );
  }

  if (fullUpper.includes('RESUMIDO') && !fullUpper.includes('ANALITICO') && !fullUpper.includes('ANALÍTICO')) {
    warnings.push('Este PDF parece ser um relatório Resumido (sem a coluna de CTRCs/CT-es). Para vínculo 1:N automático, prefira o modelo "Analítico".');
  }

  return {
    fileName,
    reportType,
    reportTitle,
    titles,
    totalAmount,
    totalBalanceAmount,
    reportedFooterCount,
    reportedFooterAmount,
    warnings,
    errors,
  };
}

/**
 * Lê e analisa um arquivo PDF do "Relatório de Títulos de Crédito - Analítico" do Atua.
 */
export async function parseAtuaReceivablesPdfFile(
  file: File,
  knownCteSet?: Set<string>,
  forcedSlotType?: 'a_vencer' | 'vencido'
): Promise<AtuaReceivablesParseResult> {
  setupPdfWorker();
  const arrayBuffer = await file.arrayBuffer();

  let pdf: any;
  try {
    pdf = await pdfjsLib.getDocument({
      data: arrayBuffer,
      useSystemFonts: true,
      disableFontFace: true,
    }).promise;
  } catch (err: any) {
    console.warn('[AtuaReceivablesParser] Tentativa com worker falhou, tentando fallback blob...', err);
    try {
      const workerUrl = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version || '6.2.108'}/pdf.worker.min.mjs`;
      const resp = await fetch(workerUrl);
      const blob = await resp.blob();
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
      pdf = await pdfjsLib.getDocument({
        data: arrayBuffer,
        useSystemFonts: true,
        disableFontFace: true,
      }).promise;
    } catch (secondErr: any) {
      throw new Error(
        `Erro ao abrir PDF "${file.name}": ${err?.message || secondErr?.message || 'arquivo inválido ou protegido'}`
      );
    }
  }

  const allLines: PdfLine[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const rawItems = (content.items || []) as any[];

    const rowsMap = new Map<number, PositionedTextItem[]>();
    for (const item of rawItems) {
      if (!item?.str || !item.str.trim() || !item.transform) continue;
      const x = Number(item.transform[4]) || 0;
      const y = Math.round(Number(item.transform[5]) || 0);
      const width = Number(item.width) || 0;

      let foundKey: number | null = null;
      for (const existingY of rowsMap.keys()) {
        if (Math.abs(existingY - y) <= 3) {
          foundKey = existingY;
          break;
        }
      }

      const positioned: PositionedTextItem = { str: item.str, x, y, width };
      if (foundKey !== null) {
        rowsMap.get(foundKey)!.push(positioned);
      } else {
        rowsMap.set(y, [positioned]);
      }
    }

    const sortedY = Array.from(rowsMap.keys()).sort((a, b) => b - a);
    for (const y of sortedY) {
      const rowItems = rowsMap.get(y)!;
      rowItems.sort((a, b) => a.x - b.x);
      const text = rowItems.map(it => it.str.trim()).filter(Boolean).join(' ').trim();
      if (!text) continue;
      allLines.push({ pageNum, y, items: rowItems, text });
    }
  }

  return parseAtuaReceivablesLines(allLines, file.name, knownCteSet, undefined, forcedSlotType);
}
