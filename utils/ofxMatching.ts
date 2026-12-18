import type { OfxTransaction } from '../types';

export interface NormalizedSystemItem {
  id: string;
  kind: 'transaction' | 'invoice';
  docNumber: string;
  entityName: string;
  description: string;
  amount: number;
  effectiveDate: string;
  dueDate: string;
  status: string;
  category: string;
  isReconciled: boolean;
  ofxTransactionId?: string;
  rawItem: any;
}

export type NameMatchLevel = 'strong' | 'partial' | 'none';
export type MatchConfidence = 'manual' | 'high' | 'medium' | 'warning';
export type CandidateHighlightTier = 'best' | 'value' | 'name' | 'other';

export interface NameCompatibilityResult {
  score: number; // 0..100
  level: NameMatchLevel;
  matchedTokens: string[];
  hasPayeeDivergence: boolean;
  docMatch: boolean;
}

export interface ReconciliationSuggestion {
  ofxTrn: OfxTransaction;
  systemItem: NormalizedSystemItem;
  diffDays: number;
  diffAmount: number;
  isExact: boolean;
  isManual: boolean;
  nameScore: number;
  nameMatchLevel: NameMatchLevel;
  hasPayeeDivergence: boolean;
  matchedTokens: string[];
  confidence: MatchConfidence;
  autoReconcileEligible: boolean;
  autoReconcileBlockReason?: string;
  hasAmbiguousCompetitor: boolean;
}

export interface RankedCandidate<T> {
  item: T;
  samePolarity: boolean;
  sameAmount: boolean;
  diffAmount: number;
  diffDays: number;
  nameCompatibility: NameCompatibilityResult;
  rankScore: number;
  highlightTier: CandidateHighlightTier;
}

export interface ReconciliationResults {
  matches: ReconciliationSuggestion[];
  bankOnly: OfxTransaction[];
  systemOnly: NormalizedSystemItem[];
  reconciled: Array<{ ofxTrn: OfxTransaction; systemItem?: NormalizedSystemItem }>;
  autoEligibleMatches: ReconciliationSuggestion[];
  autoBlockedMatches: ReconciliationSuggestion[];
}

// Palavras genéricas bancárias e societárias que NÃO identificam um favorecido específico
const GENERIC_BANK_TOKENS = new Set([
  'pix', 'ted', 'doc', 'pagto', 'pagamento', 'pag', 'pgto', 'transf', 'transferencia',
  'enviado', 'enviada', 'recebido', 'recebida', 'emitido', 'emitida', 'boleto',
  'deb', 'debito', 'cred', 'credito', 'liq', 'liquidacao', 'sicredi', 'itau',
  'bradesco', 'sicoob', 'santander', 'caixa', 'banco', 'conta', 'agencia', 'ag',
  'cpf', 'cnpj', 'ref', 'nf', 'nfe', 'cte', 'fatura', 'fat', 'parcela', 'mensal',
  'automatico', 'via', 'para', 'de', 'da', 'do', 'das', 'dos', 'em', 'com', 'por',
  'lancamento', 'sistema', 'bancario', 'extrato', 'tarifa', 'tar', 'juros', 'iof',
  'ltda', 'me', 'epp', 'eireli', 'sa', 'ss', 'cia', 'comercio', 'servicos', 'servico',
  'transportes', 'transporte', 'logistica', 'pagamentos', 'pagamento', 'brasil',
  'distribuidora', 'industria', 'solucoes', 'tecnologia', 'fretes', 'frete',
  'embarque', 'adiantamento', 'saldo', 'despesa', 'despesas', 'receita', 'fornecedor',
  'cliente', 'titulo', 'titulos', 'manual', 'avista', 'vista', 'online', 'app',
  'cobranca', 'compensacao', 'comp', 'cheque', 'chq', 'dinheiro', 'especie', 'qr', 'code'
]);

/**
 * Calcula a diferença de dias úteis entre duas datas (YYYY-MM-DD)
 * Desconsidera sábados e domingos
 */
export function getBusinessDaysDiff(d1Str: string, d2Str: string): number {
  if (!d1Str || !d2Str) return 999;
  const cleanD1 = d1Str.split('T')[0];
  const cleanD2 = d2Str.split('T')[0];
  const d1 = new Date(cleanD1 + 'T00:00:00');
  const d2 = new Date(cleanD2 + 'T00:00:00');
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 999;

  const start = d1 < d2 ? d1 : d2;
  const end = d1 < d2 ? d2 : d1;
  let count = 0;
  const cur = new Date(start);
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    const day = cur.getDay();
    if (day !== 0 && day !== 6) {
      count++;
    }
  }
  return count;
}

/**
 * Normaliza texto para comparação insensível a acentos, caixa e pontuação
 */
export function normalizeText(text?: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrai tokens distintivos (nomes de favorecidos/fornecedores), preservando
 * formas hifenizadas unidas (ex: "e-Frete" -> "efrete") para casar com extratos bancários.
 */
export function extractPayeeTokens(text?: string): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];

  const tokens = new Set<string>();
  const rawParts = normalized.split(/\s+/).filter(Boolean);

  for (const part of rawParts) {
    // Se tiver hífen (ex: e-frete, auto-posto), gera versão colada ("efrete") e partes
    if (part.includes('-')) {
      const collapsed = part.replace(/-/g, '');
      if (collapsed.length >= 3 && !GENERIC_BANK_TOKENS.has(collapsed) && !/^\d+$/.test(collapsed)) {
        tokens.add(collapsed);
      }
      const subParts = part.split('-').filter(Boolean);
      for (const sp of subParts) {
        if (sp.length >= 3 && !GENERIC_BANK_TOKENS.has(sp) && !/^\d+$/.test(sp)) {
          tokens.add(sp);
        }
      }
    } else if (part.length >= 3 && !GENERIC_BANK_TOKENS.has(part) && !/^\d+$/.test(part)) {
      tokens.add(part);
    }
  }

  // Também gera junção de letra única + palavra seguinte (ex: "e frete" -> "efrete")
  for (let i = 0; i < rawParts.length - 1; i++) {
    const cur = rawParts[i].replace(/-/g, '');
    const next = rawParts[i + 1].replace(/-/g, '');
    if (cur.length === 1 && next.length >= 3 && /^[a-z]$/.test(cur) && /^[a-z]+$/.test(next)) {
      const joined = cur + next;
      if (!GENERIC_BANK_TOKENS.has(joined)) {
        tokens.add(joined);
      }
    }
  }

  return Array.from(tokens);
}

/**
 * Distância de Levenshtein simples para tolerar pequenos erros/abreviações em nomes
 */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);

  // Prefixo (comum em bancos que truncam o nome do favorecido, ex: "GUIMAR" vs "GUIMARAES")
  if (minLen >= 4 && (a.startsWith(b) || b.startsWith(a))) {
    return true;
  }

  // Similaridade para palavras maiores
  if (minLen >= 5 && maxLen - minLen <= 2) {
    const dist = levenshtein(a, b);
    const sim = 1 - dist / maxLen;
    if (sim >= 0.8) return true;
  }

  return false;
}

/**
 * Calcula a compatibilidade entre o favorecido/descrição do extrato OFX
 * e o fornecedor/descrição/documento do lançamento no ERP.
 */
export function computeNameCompatibility(
  ofxTrn: Pick<OfxTransaction, 'description' | 'memo' | 'checkNum'>,
  systemItem: Pick<NormalizedSystemItem, 'entityName' | 'description' | 'docNumber'>
): NameCompatibilityResult {
  const ofxFullText = `${ofxTrn.description || ''} ${ofxTrn.memo || ''}`;
  const ofxNorm = normalizeText(ofxFullText);
  const ofxCollapsed = ofxNorm.replace(/[\s-]+/g, '');

  const entityNorm = normalizeText(systemItem.entityName);
  const entityCollapsed = entityNorm.replace(/[\s-]+/g, '');

  const ofxTokens = extractPayeeTokens(ofxFullText);
  const entityTokens = extractPayeeTokens(systemItem.entityName);
  const sysDescTokens = extractPayeeTokens(`${systemItem.entityName} ${systemItem.description || ''}`);

  // 1. Verifica número de documento / NF com >= 4 dígitos
  const docDigits = (systemItem.docNumber || '').replace(/\D/g, '');
  const ofxDigitsSource = `${ofxTrn.description || ''} ${ofxTrn.memo || ''} ${ofxTrn.checkNum || ''}`;
  const docMatch = docDigits.length >= 4 && ofxDigitsSource.includes(docDigits);

  // 2. Verifica contenção direta do nome do fornecedor no extrato (ex: "e-Frete" -> "efrete" em "pix e-frete")
  const directEntityContainment =
    entityCollapsed.length >= 4 &&
    !GENERIC_BANK_TOKENS.has(entityCollapsed) &&
    ofxCollapsed.includes(entityCollapsed);

  // 3. Cruzamento de tokens do fornecedor principal (entityName)
  const matchedEntityTokens: string[] = [];
  for (const et of entityTokens) {
    if (ofxTokens.some(ot => tokensMatch(et, ot))) {
      matchedEntityTokens.push(et);
    }
  }

  // 4. Cruzamento de tokens da descrição estendida do ERP
  const matchedDescTokens: string[] = [];
  for (const st of sysDescTokens) {
    if (ofxTokens.some(ot => tokensMatch(st, ot))) {
      matchedDescTokens.push(st);
    }
  }

  const matchedTokens = Array.from(new Set([...matchedEntityTokens, ...matchedDescTokens]));

  let score = 0;
  if (directEntityContainment) {
    score = 100;
  } else if (entityTokens.length > 0 && matchedEntityTokens.length > 0) {
    const ratio = matchedEntityTokens.length / entityTokens.length;
    const hasLongToken = matchedEntityTokens.some(t => t.length >= 5);
    score = Math.min(95, Math.round(ratio * 75 + (matchedEntityTokens.length >= 2 ? 25 : hasLongToken ? 15 : 5)));
  } else if (matchedDescTokens.length > 0) {
    const hasLongToken = matchedDescTokens.some(t => t.length >= 5);
    score = Math.min(75, matchedDescTokens.length * 25 + (hasLongToken ? 15 : 0));
  }

  if (docMatch) {
    score = Math.max(score, 85);
  }

  let level: NameMatchLevel = 'none';
  if (
    directEntityContainment ||
    docMatch ||
    score >= 65 ||
    matchedEntityTokens.length >= 2 ||
    (matchedEntityTokens.length === 1 && matchedEntityTokens[0].length >= 5 && entityTokens.length <= 2)
  ) {
    level = 'strong';
  } else if (score >= 25 || matchedTokens.length > 0) {
    level = 'partial';
  }

  // Divergência de favorecido: ambos têm nomes próprios identificáveis, mas NENHUM token bateu
  const hasPayeeDivergence =
    level === 'none' &&
    ofxTokens.length > 0 &&
    entityTokens.length > 0;

  return {
    score,
    level,
    matchedTokens,
    hasPayeeDivergence,
    docMatch
  };
}

/**
 * Classifica candidatos do ERP para um item do extrato bancário (para destaque visual na seleção manual)
 */
export function rankSystemCandidatesForOfx(
  ofxTrn: OfxTransaction,
  candidates: NormalizedSystemItem[]
): RankedCandidate<NormalizedSystemItem>[] {
  const trnIsDebit = ofxTrn.amount < 0 || ofxTrn.type === 'DEBIT';

  return candidates
    .map(sys => {
      const sysIsDebit = sys.amount < 0;
      const samePolarity = trnIsDebit === sysIsDebit;
      const diffAmount = Math.abs(Math.abs(ofxTrn.amount) - Math.abs(sys.amount));
      const sameAmount = samePolarity && diffAmount <= 0.05;
      const diffDays = getBusinessDaysDiff(ofxTrn.date, sys.effectiveDate);
      const nameCompatibility = computeNameCompatibility(ofxTrn, sys);

      let rankScore = 0;
      if (samePolarity) rankScore += 50;
      if (sameAmount) rankScore += 400;
      else if (samePolarity && diffAmount <= 5) rankScore += 120;

      rankScore += nameCompatibility.score * 6;
      if (nameCompatibility.level === 'strong') rankScore += 350;
      else if (nameCompatibility.level === 'partial') rankScore += 120;

      if (diffDays <= 3) rankScore += (4 - diffDays) * 25;
      else if (diffDays <= 10) rankScore += 10;

      if (sys.status === 'Pago') rankScore += 15;

      let highlightTier: CandidateHighlightTier = 'other';
      if (sameAmount && nameCompatibility.level !== 'none') {
        highlightTier = 'best';
      } else if (sameAmount) {
        highlightTier = 'value';
      } else if (nameCompatibility.level !== 'none' && samePolarity) {
        highlightTier = 'name';
      }

      return {
        item: sys,
        samePolarity,
        sameAmount,
        diffAmount,
        diffDays,
        nameCompatibility,
        rankScore,
        highlightTier
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore || a.diffAmount - b.diffAmount || a.diffDays - b.diffDays);
}

/**
 * Classifica itens do extrato bancário para um lançamento do ERP (seleção reversa direita -> esquerda)
 */
export function rankOfxCandidatesForSystem(
  systemItem: NormalizedSystemItem,
  candidates: OfxTransaction[]
): RankedCandidate<OfxTransaction>[] {
  const sysIsDebit = systemItem.amount < 0;

  return candidates
    .map(ofxTrn => {
      const trnIsDebit = ofxTrn.amount < 0 || ofxTrn.type === 'DEBIT';
      const samePolarity = trnIsDebit === sysIsDebit;
      const diffAmount = Math.abs(Math.abs(ofxTrn.amount) - Math.abs(systemItem.amount));
      const sameAmount = samePolarity && diffAmount <= 0.05;
      const diffDays = getBusinessDaysDiff(ofxTrn.date, systemItem.effectiveDate);
      const nameCompatibility = computeNameCompatibility(ofxTrn, systemItem);

      let rankScore = 0;
      if (samePolarity) rankScore += 50;
      if (sameAmount) rankScore += 400;
      else if (samePolarity && diffAmount <= 5) rankScore += 120;

      rankScore += nameCompatibility.score * 6;
      if (nameCompatibility.level === 'strong') rankScore += 350;
      else if (nameCompatibility.level === 'partial') rankScore += 120;

      if (diffDays <= 3) rankScore += (4 - diffDays) * 25;
      else if (diffDays <= 10) rankScore += 10;

      let highlightTier: CandidateHighlightTier = 'other';
      if (sameAmount && nameCompatibility.level !== 'none') {
        highlightTier = 'best';
      } else if (sameAmount) {
        highlightTier = 'value';
      } else if (nameCompatibility.level !== 'none' && samePolarity) {
        highlightTier = 'name';
      }

      return {
        item: ofxTrn,
        samePolarity,
        sameAmount,
        diffAmount,
        diffDays,
        nameCompatibility,
        rankScore,
        highlightTier
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore || a.diffAmount - b.diffAmount || a.diffDays - b.diffDays);
}

/**
 * Motor principal de pareamento:
 * 1. Preserva itens já conciliados
 * 2. Aplica vínculos manuais escolhidos pelo usuário (liberando o par anterior automaticamente)
 * 3. Executa pareamento global por pontuação (priorizando compatibilidade de favorecido + valor + data)
 * 4. Classifica segurança para "Conciliar Automaticamente" (bloqueia matches apenas por valor com favorecido divergente ou ambíguo)
 */
export function buildReconciliationResults(
  ofxTransactions: OfxTransaction[],
  normalizedSystemItems: NormalizedSystemItem[],
  manualOverrides: Record<string, string> = {}
): ReconciliationResults {
  const reconciled: Array<{ ofxTrn: OfxTransaction; systemItem?: NormalizedSystemItem }> = [];
  const usedSystemIds = new Set<string>();
  const usedOfxIds = new Set<string>();
  const suggestionsByOfxId = new Map<string, ReconciliationSuggestion>();

  // 1. Transações já conciliadas
  for (const trn of ofxTransactions) {
    if (trn.reconciled) {
      const sys = normalizedSystemItems.find(
        s =>
          s.ofxTransactionId === trn.id ||
          s.id === trn.matchedTransactionId ||
          (s.isReconciled &&
            !usedSystemIds.has(s.id) &&
            Math.abs(s.amount - trn.amount) < 0.01 &&
            getBusinessDaysDiff(trn.date, s.effectiveDate) <= 3)
      );
      if (sys) usedSystemIds.add(sys.id);
      usedOfxIds.add(trn.id);
      reconciled.push({ ofxTrn: trn, systemItem: sys });
    }
  }

  const pendingOfx = ofxTransactions.filter(t => !usedOfxIds.has(t.id));
  const pendingSystemById = new Map<string, NormalizedSystemItem>();
  for (const sys of normalizedSystemItems) {
    if (!sys.isReconciled && !usedSystemIds.has(sys.id)) {
      pendingSystemById.set(sys.id, sys);
    }
  }

  // 2. Vínculos manuais definidos pelo usuário (têm prioridade máxima e liberam pares antigos)
  for (const trn of pendingOfx) {
    const manualSysId = manualOverrides[trn.id];
    if (!manualSysId) continue;
    const sys = pendingSystemById.get(manualSysId);
    if (!sys || usedSystemIds.has(sys.id)) continue;

    usedSystemIds.add(sys.id);
    usedOfxIds.add(trn.id);

    const diffDays = getBusinessDaysDiff(trn.date, sys.effectiveDate);
    const diffAmount = Math.abs(Math.abs(trn.amount) - Math.abs(sys.amount));
    const nameComp = computeNameCompatibility(trn, sys);

    suggestionsByOfxId.set(trn.id, {
      ofxTrn: trn,
      systemItem: sys,
      diffDays,
      diffAmount,
      isExact: diffDays === 0 && diffAmount < 0.01,
      isManual: true,
      nameScore: nameComp.score,
      nameMatchLevel: nameComp.level,
      hasPayeeDivergence: nameComp.hasPayeeDivergence,
      matchedTokens: nameComp.matchedTokens,
      confidence: 'manual',
      autoReconcileEligible: true,
      hasAmbiguousCompetitor: false
    });
  }

  // 3. Pareamento automático global por maior pontuação (evita inversão de favorecidos com mesmo valor)
  const remainingOfx = pendingOfx.filter(t => !usedOfxIds.has(t.id));
  const remainingSystem = Array.from(pendingSystemById.values()).filter(s => !usedSystemIds.has(s.id));

  interface CandidateEdge {
    ofxTrn: OfxTransaction;
    systemItem: NormalizedSystemItem;
    diffDays: number;
    diffAmount: number;
    nameComp: NameCompatibilityResult;
    edgeScore: number;
  }

  const allEdges: CandidateEdge[] = [];
  const edgesByOfx = new Map<string, CandidateEdge[]>();

  for (const trn of remainingOfx) {
    const trnIsDebit = trn.amount < 0 || trn.type === 'DEBIT';

    for (const sys of remainingSystem) {
      const sysIsDebit = sys.amount < 0;
      if (trnIsDebit !== sysIsDebit) continue;

      const diffAmount = Math.abs(Math.abs(trn.amount) - Math.abs(sys.amount));
      if (diffAmount > 0.05) continue;

      const diffDays = getBusinessDaysDiff(trn.date, sys.effectiveDate);
      if (diffDays > 3) continue;

      const nameComp = computeNameCompatibility(trn, sys);

      // Pontuação prioriza fortemente a compatibilidade do favorecido antes da proximidade de data
      let edgeScore = nameComp.score * 10;
      if (nameComp.level === 'strong') edgeScore += 500;
      else if (nameComp.level === 'partial') edgeScore += 180;
      else if (nameComp.hasPayeeDivergence) edgeScore -= 120;

      edgeScore += (3 - diffDays) * 40;
      if (diffAmount < 0.01) edgeScore += 30;
      if (sys.status === 'Pago') edgeScore += 15;

      const edge: CandidateEdge = {
        ofxTrn: trn,
        systemItem: sys,
        diffDays,
        diffAmount,
        nameComp,
        edgeScore
      };

      allEdges.push(edge);
      const list = edgesByOfx.get(trn.id) || [];
      list.push(edge);
      edgesByOfx.set(trn.id, list);
    }
  }

  // Ordena globalmente do melhor par (maior compatibilidade de nome + data + valor) para o menor
  allEdges.sort((a, b) => {
    if (b.edgeScore !== a.edgeScore) return b.edgeScore - a.edgeScore;
    if (a.diffDays !== b.diffDays) return a.diffDays - b.diffDays;
    return a.diffAmount - b.diffAmount;
  });

  for (const edge of allEdges) {
    if (usedOfxIds.has(edge.ofxTrn.id) || usedSystemIds.has(edge.systemItem.id)) continue;

    usedOfxIds.add(edge.ofxTrn.id);
    usedSystemIds.add(edge.systemItem.id);

    const competingEdges = (edgesByOfx.get(edge.ofxTrn.id) || []).filter(
      e => e.systemItem.id !== edge.systemItem.id
    );

    // Verifica ambiguidade: há outro candidato do mesmo valor com pontuação próxima ou sem confirmação forte de nome
    const hasAmbiguousCompetitor =
      competingEdges.length > 0 &&
      (edge.nameComp.level !== 'strong' ||
        competingEdges.some(c => c.nameComp.level === 'strong' && Math.abs(c.edgeScore - edge.edgeScore) < 150));

    let confidence: MatchConfidence = 'medium';
    let autoReconcileEligible = false;
    let autoReconcileBlockReason: string | undefined;

    if (edge.nameComp.level === 'strong' && !edge.nameComp.hasPayeeDivergence && !hasAmbiguousCompetitor) {
      confidence = 'high';
      autoReconcileEligible = true;
    } else if (edge.nameComp.hasPayeeDivergence) {
      confidence = 'warning';
      autoReconcileEligible = false;
      autoReconcileBlockReason = 'Apenas valor compatível, mas o favorecido diverge do lançamento no sistema.';
    } else if (hasAmbiguousCompetitor) {
      confidence = 'warning';
      autoReconcileEligible = false;
      autoReconcileBlockReason = 'Existem múltiplos lançamentos com o mesmo valor. Confirme o favorecido manualmente.';
    } else if (edge.nameComp.level === 'partial') {
      confidence = 'medium';
      autoReconcileEligible = false;
      autoReconcileBlockReason = 'Compatibilidade parcial de nome. Revise antes de conciliar.';
    } else {
      confidence = 'medium';
      autoReconcileEligible = false;
      autoReconcileBlockReason = 'Match apenas por valor e data (sem confirmação de favorecido).';
    }

    suggestionsByOfxId.set(edge.ofxTrn.id, {
      ofxTrn: edge.ofxTrn,
      systemItem: edge.systemItem,
      diffDays: edge.diffDays,
      diffAmount: edge.diffAmount,
      isExact: edge.diffDays === 0 && edge.diffAmount < 0.01,
      isManual: false,
      nameScore: edge.nameComp.score,
      nameMatchLevel: edge.nameComp.level,
      hasPayeeDivergence: edge.nameComp.hasPayeeDivergence,
      matchedTokens: edge.nameComp.matchedTokens,
      confidence,
      autoReconcileEligible,
      autoReconcileBlockReason,
      hasAmbiguousCompetitor
    });
  }

  // Mantém a ordem do extrato bancário para fácil leitura
  const matches: ReconciliationSuggestion[] = [];
  const bankOnly: OfxTransaction[] = [];

  for (const trn of ofxTransactions) {
    if (trn.reconciled) continue;
    const suggestion = suggestionsByOfxId.get(trn.id);
    if (suggestion) {
      matches.push(suggestion);
    } else {
      bankOnly.push(trn);
    }
  }

  const systemOnly = normalizedSystemItems.filter(sys => {
    if (sys.isReconciled || usedSystemIds.has(sys.id)) return false;
    if (sys.status !== 'Pago') return false;
    return true;
  });

  const autoEligibleMatches = matches.filter(m => m.autoReconcileEligible);
  const autoBlockedMatches = matches.filter(m => !m.autoReconcileEligible);

  return {
    matches,
    bankOnly,
    systemOnly,
    reconciled,
    autoEligibleMatches,
    autoBlockedMatches
  };
}
