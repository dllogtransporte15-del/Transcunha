import type { FinancialTransaction } from '../types';
import { FinancialTransactionStatus } from '../types';

export type EffectiveTaxStatus = 'Pago' | 'Parcelado' | 'Atrasado' | 'Pendente';

export interface DuplicateTaxCandidate {
  transaction: FinancialTransaction;
  effectiveStatus: EffectiveTaxStatus;
  normalizedDueDate: string;
  score: number;
  reasons: string[];
  isProtectedOfx: boolean;
}

export interface DuplicateTaxGroup {
  groupKey: string;
  label: string;
  taxCode?: string;
  dueDate: string;
  amount: number;
  principalAmount: number;
  effectiveStatus: EffectiveTaxStatus;
  keep: DuplicateTaxCandidate;
  duplicates: DuplicateTaxCandidate[];
  redundantAmount: number;
}

export interface TaxDeduplicationSummary {
  groups: DuplicateTaxGroup[];
  totalGroups: number;
  totalDuplicates: number;
  totalRemovableDuplicates: number;
  totalRedundantAmount: number;
}

function getLocalTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeTaxDueDateYmd(value?: string | null): string {
  if (!value) return '';
  const str = String(value).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const brMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  return str.slice(0, 10);
}

function normalizeDescriptionKey(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCodeKey(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

export function isTaxGuideTransaction(tx: FinancialTransaction): boolean {
  if (!tx || tx.type !== 'payable') return false;
  if (tx.status === FinancialTransactionStatus.Cancelado) return false;
  if (tx.taxType) return true;
  const cat = String(tx.category || '').toLowerCase();
  const desc = String(tx.description || '').toLowerCase();
  const notes = String(tx.notes || '').toLowerCase();
  return (
    cat.includes('imposto') ||
    cat.includes('tributo') ||
    /\b(?:darf|dare|dae|gnre|icms|pis|cofins|inss|fgts|irpj|csll|dctfweb|guia)\b/i.test(
      `${desc} ${notes}`
    )
  );
}

export function resolveEffectiveTaxStatus(
  tx: FinancialTransaction,
  todayYmd: string
): EffectiveTaxStatus {
  if (tx.status === FinancialTransactionStatus.Parcelado) {
    return 'Parcelado';
  }
  if (tx.status === FinancialTransactionStatus.Pago || Boolean(tx.receiptFileUrl)) {
    return 'Pago';
  }
  const dueYmd = normalizeTaxDueDateYmd(tx.dueDate);
  if (
    tx.status === FinancialTransactionStatus.Atrasado ||
    (Boolean(dueYmd) && dueYmd < todayYmd)
  ) {
    return 'Atrasado';
  }
  return 'Pendente';
}

function scoreTaxTransactionCompleteness(
  tx: FinancialTransaction,
  effectiveStatus: EffectiveTaxStatus,
  normalizedDueDate: string
): DuplicateTaxCandidate {
  let score = 0;
  const reasons: string[] = [];

  const isProtectedOfx = Boolean(tx.isReconciled);
  if (isProtectedOfx) {
    score += 10000;
    reasons.push('Auditado OFX');
  }

  if (tx.receiptFileUrl) {
    score += 3000;
    reasons.push('Comprovante anexo');
  }

  if (tx.installmentId || tx.settledByInstallmentId) {
    score += 1500;
    reasons.push(tx.installmentId ? 'Vínculo Parcelamento' : 'Agregada a Acordo');
  }

  const attachmentsCount = Array.isArray(tx.attachments)
    ? tx.attachments.filter(a => Boolean(a?.url)).length
    : 0;
  if (attachmentsCount > 0 || tx.attachmentUrl) {
    const count = Math.max(attachmentsCount, tx.attachmentUrl ? 1 : 0);
    score += 500 + Math.min(count, 5) * 40;
    reasons.push(count > 1 ? `${count} boletos anexos` : 'Boleto anexo');
  }

  if (tx.barcode && tx.barcode.trim().length > 5) {
    score += 200;
    reasons.push('Cód. barras');
  }

  if (tx.paymentAuthCode && tx.paymentAuthCode.trim()) score += 120;
  if (tx.dedupKey && tx.dedupKey.trim()) score += 100;
  if (tx.taxCode && tx.taxCode.trim()) score += 25;
  if (tx.taxPeriod && tx.taxPeriod.trim()) score += 25;
  if (tx.taxUf && tx.taxUf.trim()) score += 20;
  if (tx.documentNumber && tx.documentNumber.trim()) score += 20;
  if (tx.taxPrincipalAmount && tx.taxPrincipalAmount > 0) score += 20;
  if (tx.notes && tx.notes.trim()) score += 10;

  return {
    transaction: tx,
    effectiveStatus,
    normalizedDueDate,
    score,
    reasons,
    isProtectedOfx,
  };
}

/**
 * Identifica grupos de guias tributárias duplicadas usando a chave estrita:
 * - Mesma descrição / código de receita
 * - Mesma data de vencimento (YYYY-MM-DD)
 * - Mesmo valor principal e valor total (2 casas decimais)
 * - Mesmo status efetivo (Pago / Parcelado / Atrasado / Pendente)
 *
 * Proteção adicional: nunca agrupa duas parcelas numeradas distintas
 * (ex.: Parc. 1 e Parc. 2) nem duas competências explicitamente diferentes.
 *
 * Em cada grupo, escolhe automaticamente o registro mais completo para MANTER
 * (Auditado OFX > Comprovante > Vínculo Parcelamento > Boleto/Anexos > Metadados > Mais antigo)
 * e retorna as cópias redundantes para pré-visualização antes de excluir.
 */
export function findDuplicateTaxGroups(
  transactions: FinancialTransaction[],
  todayYmd: string = getLocalTodayYmd()
): TaxDeduplicationSummary {
  const buckets = new Map<string, FinancialTransaction[]>();

  for (const tx of transactions || []) {
    if (!tx || !tx.id || !isTaxGuideTransaction(tx)) continue;

    const amt = Number(tx.amount || 0);
    if (amt <= 0) continue;

    const dueYmd = normalizeTaxDueDateYmd(tx.dueDate);
    if (!dueYmd) continue;

    const effectiveStatus = resolveEffectiveTaxStatus(tx, todayYmd);
    const normDesc = normalizeDescriptionKey(tx.description);
    const normCode = normalizeCodeKey(tx.taxCode);

    // Se o código de receita já aparece na descrição (ex.: "GUIA DARF 1124"), não diverge
    // quando uma cópia omitiu o campo taxCode; se for distinto, entra na chave.
    const descCompact = normDesc.replace(/\s+/g, '');
    const codeAlreadyInDesc = Boolean(normCode && descCompact.includes(normCode));
    const identityKey =
      normDesc && normCode && !codeAlreadyInDesc
        ? `${normDesc}|${normCode}`
        : normDesc || normCode || String(tx.taxType || 'OUTROS');

    const effectivePrincipal =
      tx.taxPrincipalAmount && Number(tx.taxPrincipalAmount) > 0
        ? Number(tx.taxPrincipalAmount)
        : amt;

    const bucketKey = [
      identityKey,
      dueYmd,
      amt.toFixed(2),
      effectivePrincipal.toFixed(2),
      effectiveStatus,
    ].join('||');

    const arr = buckets.get(bucketKey) || [];
    arr.push(tx);
    buckets.set(bucketKey, arr);
  }

  const groups: DuplicateTaxGroup[] = [];

  for (const [baseKey, rawItems] of buckets.entries()) {
    if (rawItems.length < 2) continue;

    // Sub-particiona caso haja itens com installmentNumber distintos OU competências explícitas distintas
    const subClusters: FinancialTransaction[][] = [];

    for (const item of rawItems) {
      const itemPeriod = String(item.taxPeriod || '').trim();
      const itemParcNum = item.installmentNumber ? Number(item.installmentNumber) : 0;

      let placed = false;
      for (const cluster of subClusters) {
        const compatible = cluster.every(other => {
          const otherPeriod = String(other.taxPeriod || '').trim();
          if (itemPeriod && otherPeriod && itemPeriod !== otherPeriod) {
            return false;
          }
          const otherParcNum = other.installmentNumber ? Number(other.installmentNumber) : 0;
          if (itemParcNum > 0 && otherParcNum > 0 && itemParcNum !== otherParcNum) {
            return false;
          }
          return true;
        });
        if (compatible) {
          cluster.push(item);
          placed = true;
          break;
        }
      }
      if (!placed) {
        subClusters.push([item]);
      }
    }

    subClusters.forEach((cluster, idx) => {
      if (cluster.length < 2) return;

      const scored = cluster.map(tx => {
        const dueYmd = normalizeTaxDueDateYmd(tx.dueDate);
        const effStatus = resolveEffectiveTaxStatus(tx, todayYmd);
        return scoreTaxTransactionCompleteness(tx, effStatus, dueYmd);
      });

      // Ordena: maior score primeiro; em caso de empate, mantém o mais antigo (createdAt crescente)
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const timeA = a.transaction.createdAt ? new Date(a.transaction.createdAt).getTime() : 0;
        const timeB = b.transaction.createdAt ? new Date(b.transaction.createdAt).getTime() : 0;
        if (timeA !== timeB) return timeA - timeB;
        return String(a.transaction.id).localeCompare(String(b.transaction.id));
      });

      const [keep, ...duplicates] = scored;
      if (keep.reasons.length === 0) {
        keep.reasons.push('Registro original (mais antigo)');
      }

      const amt = Number(keep.transaction.amount || 0);
      const principal =
        keep.transaction.taxPrincipalAmount && Number(keep.transaction.taxPrincipalAmount) > 0
          ? Number(keep.transaction.taxPrincipalAmount)
          : amt;

      const removableDups = duplicates.filter(d => !d.isProtectedOfx);
      const redundantAmount = Number(
        removableDups.reduce((acc, d) => acc + Number(d.transaction.amount || 0), 0).toFixed(2)
      );

      groups.push({
        groupKey: subClusters.length > 1 ? `${baseKey}#${idx}` : baseKey,
        label: keep.transaction.description || keep.transaction.taxType || 'Guia Tributária',
        taxCode: keep.transaction.taxCode || duplicates.find(d => d.transaction.taxCode)?.transaction.taxCode,
        dueDate: keep.normalizedDueDate,
        amount: amt,
        principalAmount: principal,
        effectiveStatus: keep.effectiveStatus,
        keep,
        duplicates,
        redundantAmount,
      });
    });
  }

  // Ordena grupos: maior valor redundante primeiro, depois vencimento mais recente
  groups.sort((a, b) => {
    if (b.redundantAmount !== a.redundantAmount) return b.redundantAmount - a.redundantAmount;
    return b.dueDate.localeCompare(a.dueDate);
  });

  const totalDuplicates = groups.reduce((acc, g) => acc + g.duplicates.length, 0);
  const totalRemovableDuplicates = groups.reduce(
    (acc, g) => acc + g.duplicates.filter(d => !d.isProtectedOfx).length,
    0
  );
  const totalRedundantAmount = Number(
    groups.reduce((acc, g) => acc + g.redundantAmount, 0).toFixed(2)
  );

  return {
    groups,
    totalGroups: groups.length,
    totalDuplicates,
    totalRemovableDuplicates,
    totalRedundantAmount,
  };
}
