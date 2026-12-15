import * as XLSX from 'xlsx';
import { GoogleGenAI } from '@google/genai';
import { parseOfxFileContent } from './ofxParser';
import type { TreasuryBankAccountItem } from '../services/treasuryManagementService';

export interface ParsedBankStatement {
  balance: number;
  availableBalance?: number;
  statementDate?: string; // YYYY-MM-DD
  detectedBankName?: string;
  matchedTreasuryAccountId?: string;
  agency?: string;
  accountNumber?: string;
  transactionsCount?: number;
  sourceMethod: 'ofx' | 'spreadsheet' | 'pdf_text' | 'gemini_ai';
  rawSummary?: string;
}

const FEBRABAN_BANK_MAP: Record<string, { name: string; defaultTreasuryId?: string }> = {
  '756': { name: 'Sicoob', defaultTreasuryId: 'bank_sicoob' },
  '0756': { name: 'Sicoob', defaultTreasuryId: 'bank_sicoob' },
  '341': { name: 'Itaú', defaultTreasuryId: 'bank_itau' },
  '0341': { name: 'Itaú', defaultTreasuryId: 'bank_itau' },
  '237': { name: 'Bradesco', defaultTreasuryId: 'bank_bradesco' },
  '0237': { name: 'Bradesco', defaultTreasuryId: 'bank_bradesco' },
  '104': { name: 'Caixa Econômica Federal', defaultTreasuryId: 'bank_caixa' },
  '0104': { name: 'Caixa Econômica Federal', defaultTreasuryId: 'bank_caixa' },
  '033': { name: 'Santander', defaultTreasuryId: 'bank_santander' },
  '0033': { name: 'Santander', defaultTreasuryId: 'bank_santander' },
  '33': { name: 'Santander', defaultTreasuryId: 'bank_santander' },
  '001': { name: 'Banco do Brasil' },
  '1': { name: 'Banco do Brasil' },
  '748': { name: 'Sicredi' },
  '077': { name: 'Banco Inter' },
  '260': { name: 'Nubank' },
  '336': { name: 'C6 Bank' },
  '422': { name: 'Banco Safra' },
};

function parsePtBrMoney(raw: unknown): number | null {
  if (typeof raw === 'number' && !isNaN(raw)) return Number(raw.toFixed(2));
  if (raw === null || raw === undefined) return null;
  let str = String(raw).trim();
  if (!str) return null;

  // Detecta indicador de saldo devedor no final: "1.234,56 D" ou "1.234,56-" ou "(1.234,56)"
  const isNegative =
    /^-\s*/.test(str) ||
    /\s*-\s*$/.test(str) ||
    /\(\s*[\d.,]+\s*\)/.test(str) ||
    /\d\s*[dD]\s*$/.test(str);

  str = str.replace(/[R$\s()cCdD+]/g, '').replace(/-/g, '');
  if (!str) return null;

  // Formato brasileiro 1.234,56 vs internacional 1,234.56
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }

  const num = parseFloat(str);
  if (isNaN(num)) return null;
  return Number((isNegative ? -Math.abs(num) : num).toFixed(2));
}

export function matchBankToTreasuryAccount(
  hintText: string,
  accounts: TreasuryBankAccountItem[],
  bankCode?: string
): { matchedId?: string; detectedBankName?: string } {
  if (bankCode) {
    const cleanCode = bankCode.replace(/\D/g, '');
    const mapped = FEBRABAN_BANK_MAP[cleanCode] || FEBRABAN_BANK_MAP[cleanCode.replace(/^0+/, '')];
    if (mapped) {
      if (mapped.defaultTreasuryId && accounts.some(a => a.id === mapped.defaultTreasuryId)) {
        return { matchedId: mapped.defaultTreasuryId, detectedBankName: mapped.name };
      }
      const byName = accounts.find(a =>
        a.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(
          mapped.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(' ')[0]
        )
      );
      return { matchedId: byName?.id, detectedBankName: mapped.name };
    }
  }

  const norm = (hintText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const rules: Array<{ keywords: string[]; bankName: string; defaultId: string }> = [
    { keywords: ['sicoob', 'bancoob', '756'], bankName: 'Sicoob', defaultId: 'bank_sicoob' },
    { keywords: ['itau', '341'], bankName: 'Itaú', defaultId: 'bank_itau' },
    { keywords: ['bradesco', '237'], bankName: 'Bradesco', defaultId: 'bank_bradesco' },
    { keywords: ['caixa economica', 'cef', 'caixa', '104'], bankName: 'Caixa (CEF)', defaultId: 'bank_caixa' },
    { keywords: ['santander', '033'], bankName: 'Santander', defaultId: 'bank_santander' },
    { keywords: ['banco do brasil', 'bb'], bankName: 'Banco do Brasil', defaultId: '' },
    { keywords: ['sicredi', '748'], bankName: 'Sicredi', defaultId: '' },
    { keywords: ['inter'], bankName: 'Banco Inter', defaultId: '' },
  ];

  for (const r of rules) {
    if (r.keywords.some(k => norm.includes(k))) {
      if (r.defaultId && accounts.some(a => a.id === r.defaultId)) {
        return { matchedId: r.defaultId, detectedBankName: r.bankName };
      }
      const matchAcc = accounts.find(a => {
        const accNorm = a.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return r.keywords.some(k => accNorm.includes(k));
      });
      if (matchAcc) {
        return { matchedId: matchAcc.id, detectedBankName: r.bankName };
      }
      return { detectedBankName: r.bankName };
    }
  }

  // Correspondência direta com o nome customizado de alguma conta
  for (const acc of accounts) {
    const accNorm = acc.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/^conta\s+/, '')
      .trim();
    if (accNorm.length >= 3 && norm.includes(accNorm)) {
      return { matchedId: acc.id, detectedBankName: acc.name };
    }
  }

  return {};
}

async function extractPdfText(file: File): Promise<string> {
  try {
    const pdfjsLib = await import('pdfjs-dist');
    if (pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({ data: buf, verbosity: 0 }).promise;
    let fullText = '';
    for (let p = 1; p <= Math.min(pdf.numPages, 10); p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      fullText += content.items.map((it: any) => ('str' in it ? it.str : '')).join(' ') + '\n';
    }
    return fullText;
  } catch (err) {
    console.warn('[bankStatementParser] Falha na leitura local de PDF:', err);
    return '';
  }
}

function extractBalanceFromRawText(text: string): { balance: number | null; date?: string } {
  if (!text) return { balance: null };
  const normalized = text.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ');

  const patterns = [
    /SALDO\s+(?:ATUAL|FINAL|EM\s+CONTA(?:\s+CORRENTE)?|DISPON[IÍ]VEL(?:\s+EM\s+CONTA)?|DO\s+DIA|CONSOLIDADO|CONT[AÁ]BIL)\s*[:\-]?\s*(?:R\$\s*)?([\-+]?\s*\d{1,3}(?:\.\d{3})*,\d{2}\s*[CDcd\-]?)/gi,
    /S\s*A\s*L\s*D\s*O\s*[:\-]?\s*(?:R\$\s*)?([\-+]?\s*\d{1,3}(?:\.\d{3})*,\d{2}\s*[CDcd\-]?)/gi,
  ];

  let lastMatchedVal: number | null = null;
  for (const regex of patterns) {
    const matches = [...normalized.matchAll(regex)];
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      const parsed = parsePtBrMoney(last[1]);
      if (parsed !== null) {
        lastMatchedVal = parsed;
        break;
      }
    }
  }

  let date: string | undefined;
  const dateMatches = [...normalized.matchAll(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/g)];
  if (dateMatches.length > 0) {
    const lastD = dateMatches[dateMatches.length - 1];
    date = `${lastD[3]}-${lastD[2]}-${lastD[1]}`;
  }

  return { balance: lastMatchedVal, date };
}

async function extractWithGeminiAi(
  file: File,
  extractedText: string,
  accounts: TreasuryBankAccountItem[]
): Promise<ParsedBankStatement | null> {
  const apiKey =
    (import.meta as any).env?.VITE_GEMINI_API_KEY || localStorage.getItem('gemini_api_key') || '';
  if (!apiKey) return null;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const accountListDesc = accounts.map(a => `- id: "${a.id}", nome: "${a.name}"`).join('\n');

    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        resolve(res.includes(',') ? res.split(',')[1] : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const mimeType =
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : file.name.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg');

    const prompt = `Você é um auditor bancário especialista em extratos bancários brasileiros (Sicoob, Itaú, Bradesco, Caixa Econômica Federal, Santander, Banco do Brasil, Sicredi, Inter).
Analise o extrato bancário anexado e retorne ESTRITAMENTE um objeto JSON válido (sem markdown) com:
{
  "balance": number, // Saldo final / saldo atual da conta corrente no encerramento do extrato (negativo se estiver devedor / "D" / sinal "-")
  "availableBalance": number | null, // Saldo disponível com limite, apenas se estiver separado
  "statementDate": "YYYY-MM-DD" | null, // Data final / data do saldo no extrato
  "detectedBankName": "string" | null, // Nome do banco identificado no extrato
  "matchedTreasuryAccountId": "string" | null, // ID correspondente na lista abaixo, ou null
  "agency": "string" | null,
  "accountNumber": "string" | null,
  "summary": "string" // Breve resumo de 1 linha ex: "Saldo em conta corrente Sicoob em 14/12/2026"
}

Contas cadastradas no sistema:
${accountListDesc}
${extractedText ? `\nCamada de texto extraída do documento para conferência:\n${extractedText.slice(0, 10000)}` : ''}`;

    const parts: any[] = [{ text: prompt }];
    if (file.size <= 12 * 1024 * 1024 && (mimeType.startsWith('image/') || mimeType === 'application/pdf')) {
      parts.push({
        inlineData: {
          mimeType,
          data: base64,
        },
      });
    }

    const models = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];
    for (const model of models) {
      try {
        const resp = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
        });
        const rawText = (resp.text || '').trim();
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) continue;
        const parsed = JSON.parse(jsonMatch[0]);
        if (typeof parsed.balance === 'number' && !isNaN(parsed.balance)) {
          const fallbackMatch = matchBankToTreasuryAccount(
            `${parsed.detectedBankName || ''} ${file.name}`,
            accounts
          );
          return {
            balance: Number(parsed.balance.toFixed(2)),
            availableBalance:
              typeof parsed.availableBalance === 'number' ? Number(parsed.availableBalance.toFixed(2)) : undefined,
            statementDate: parsed.statementDate || undefined,
            detectedBankName: parsed.detectedBankName || fallbackMatch.detectedBankName,
            matchedTreasuryAccountId: parsed.matchedTreasuryAccountId || fallbackMatch.matchedId,
            agency: parsed.agency || undefined,
            accountNumber: parsed.accountNumber || undefined,
            sourceMethod: 'gemini_ai',
            rawSummary: parsed.summary || undefined,
          };
        }
      } catch (e) {
        console.warn(`[bankStatementParser] Tentativa Gemini (${model}) falhou:`, e);
      }
    }
  } catch (err) {
    console.warn('[bankStatementParser] Erro na extração Gemini:', err);
  }
  return null;
}

/**
 * Lê um arquivo de extrato bancário (.OFX, .QFX, .CSV, .XLSX, .XLS, .PDF ou Imagem)
 * e extrai automaticamente o saldo final, a data de referência e a conta bancária correspondente.
 */
export async function parseBankStatementFile(
  file: File,
  accounts: TreasuryBankAccountItem[]
): Promise<ParsedBankStatement> {
  const lowerName = file.name.toLowerCase();

  // 1. OFX / QFX (padrão bancário oficial — 100% exato)
  if (lowerName.endsWith('.ofx') || lowerName.endsWith('.qfx')) {
    const text = await file.text();
    const ofx = parseOfxFileContent(text);
    const bankMatch = matchBankToTreasuryAccount(
      `${ofx.orgName || ''} ${file.name}`,
      accounts,
      ofx.bankId
    );

    let balance = ofx.ledgerBalance;
    if (balance === undefined && ofx.availableBalance !== undefined) {
      balance = ofx.availableBalance;
    }
    if (balance === undefined) {
      throw new Error('O arquivo OFX não contém a tag de saldo final (<BALAMT>).');
    }

    return {
      balance,
      availableBalance: ofx.availableBalance,
      statementDate: ofx.ledgerBalanceDate || ofx.endDate || new Date().toISOString().slice(0, 10),
      detectedBankName: bankMatch.detectedBankName || ofx.orgName || (ofx.bankId ? `Banco ${ofx.bankId}` : undefined),
      matchedTreasuryAccountId: bankMatch.matchedId,
      agency: ofx.branchId,
      accountNumber: ofx.accountNumber,
      transactionsCount: ofx.transactions.length,
      sourceMethod: 'ofx',
      rawSummary: `Extrato OFX (${ofx.transactions.length} lançamentos)`,
    };
  }

  // 2. Planilha CSV / Excel (.csv, .xlsx, .xls)
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });

    const flatText = rows
      .slice(0, 25)
      .map(r => r.join(' '))
      .join('\n');
    const bankMatch = matchBankToTreasuryAccount(`${flatText} ${file.name}`, accounts);

    let saldoColIdx = -1;
    let dataColIdx = -1;
    let lastBalance: number | null = null;
    let lastDateStr: string | undefined;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || [];
      if (saldoColIdx === -1) {
        const idx = row.findIndex((c: any) =>
          /\bsaldo\b/i.test(String(c || '').trim())
        );
        if (idx !== -1) {
          saldoColIdx = idx;
          dataColIdx = row.findIndex((c: any) => /\bdata\b/i.test(String(c || '').trim()));
          continue;
        }
      } else if (row[saldoColIdx] !== undefined && String(row[saldoColIdx]).trim() !== '') {
        const parsed = parsePtBrMoney(row[saldoColIdx]);
        if (parsed !== null) {
          lastBalance = parsed;
          if (dataColIdx !== -1 && row[dataColIdx]) {
            const dMatch = String(row[dataColIdx]).match(/(\d{2})\/(\d{2})\/(20\d{2})/);
            if (dMatch) lastDateStr = `${dMatch[3]}-${dMatch[2]}-${dMatch[1]}`;
          }
        }
      }

      // Também verifica linhas estilo "Saldo Final | R$ 15.230,10"
      const joined = row.map((c: any) => String(c || '')).join(' ');
      if (/saldo\s+(final|atual|dispon[ií]vel|em\s+conta|cont[aá]bil)/i.test(joined)) {
        for (let c = row.length - 1; c >= 0; c--) {
          const p = parsePtBrMoney(row[c]);
          if (p !== null) {
            lastBalance = p;
            break;
          }
        }
      }
    }

    if (lastBalance !== null) {
      return {
        balance: lastBalance,
        statementDate: lastDateStr || new Date().toISOString().slice(0, 10),
        detectedBankName: bankMatch.detectedBankName,
        matchedTreasuryAccountId: bankMatch.matchedId,
        sourceMethod: 'spreadsheet',
        rawSummary: `Planilha de extrato (${rows.length} linhas)`,
      };
    }
  }

  // 3. PDF ou Imagem (Extração híbrida: IA Gemini Multimodal + Texto Local PDF.js)
  const pdfText = lowerName.endsWith('.pdf') ? await extractPdfText(file) : '';

  const aiResult = await extractWithGeminiAi(file, pdfText, accounts);
  if (aiResult) {
    return aiResult;
  }

  if (pdfText) {
    const localParsed = extractBalanceFromRawText(pdfText);
    const bankMatch = matchBankToTreasuryAccount(`${pdfText.slice(0, 3000)} ${file.name}`, accounts);
    if (localParsed.balance !== null) {
      return {
        balance: localParsed.balance,
        statementDate: localParsed.date || new Date().toISOString().slice(0, 10),
        detectedBankName: bankMatch.detectedBankName,
        matchedTreasuryAccountId: bankMatch.matchedId,
        sourceMethod: 'pdf_text',
        rawSummary: 'Saldo extraído da camada de texto do PDF',
      };
    }
  }

  throw new Error(
    'Não foi possível identificar automaticamente o saldo final neste arquivo. Verifique se o extrato contém o Saldo Atual/Final visível (OFX, PDF, CSV/Excel ou imagem nítida).'
  );
}
