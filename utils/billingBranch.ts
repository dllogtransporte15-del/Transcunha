import type { Branch, Cargo } from '../types';
import { isGoiasOrigin, isMinasOrigin, isSpOrigin } from './pdfGenerator';

export type BillingBranchKey = 'matriz' | 'sp' | 'go' | 'pr';

export interface BillingBranchOption {
  key: BillingBranchKey;
  uf: 'MG' | 'SP' | 'GO' | 'PR';
  cnpj: string;
  name: string;
  unitName: string;
  displayValue: string;
  selectLabel: string;
  isMatriz: boolean;
}

export const BILLING_BRANCH_OPTIONS: Record<BillingBranchKey, BillingBranchOption> = {
  matriz: {
    key: 'matriz',
    uf: 'MG',
    cnpj: '36.203.306/0001-92',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA LTDA',
    unitName: 'MATRIZ',
    displayValue: '36.203.306/0001-92 - MATRIZ',
    selectLabel: '36.203.306/0001-92 — MATRIZ (MG)',
    isMatriz: true,
  },
  sp: {
    key: 'sp',
    uf: 'SP',
    cnpj: '36.203.306/0002-73',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA FILIAL SP',
    unitName: 'FILIAL SP',
    displayValue: '36.203.306/0002-73 - FILIAL SP',
    selectLabel: '36.203.306/0002-73 — FILIAL SP (SP)',
    isMatriz: false,
  },
  go: {
    key: 'go',
    uf: 'GO',
    cnpj: '36.203.306/0004-35',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA GOIAS',
    unitName: 'FILIAL GO',
    displayValue: '36.203.306/0004-35 - FILIAL GO',
    selectLabel: '36.203.306/0004-35 — FILIAL GO (GO)',
    isMatriz: false,
  },
  pr: {
    key: 'pr',
    uf: 'PR',
    cnpj: '36.203.306/0003-54',
    name: 'TRANSCUNHA TRANSPORTES E LOGISTICA PR',
    unitName: 'FILIAL PR',
    displayValue: '36.203.306/0003-54 - FILIAL PR',
    selectLabel: '36.203.306/0003-54 — FILIAL PR (PR)',
    isMatriz: false,
  },
};

export const BILLING_BRANCH_LIST: BillingBranchOption[] = [
  BILLING_BRANCH_OPTIONS.matriz,
  BILLING_BRANCH_OPTIONS.sp,
  BILLING_BRANCH_OPTIONS.go,
  BILLING_BRANCH_OPTIONS.pr,
];

const UF_TO_BILLING_BRANCH: Record<string, BillingBranchOption> = {
  MG: BILLING_BRANCH_OPTIONS.matriz,
  SP: BILLING_BRANCH_OPTIONS.sp,
  GO: BILLING_BRANCH_OPTIONS.go,
  PR: BILLING_BRANCH_OPTIONS.pr,
};

const ALL_BRAZIL_UFS_REGEX =
  /(?:[\/\-\(\,\.\s]|^)(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)(?:[\/\-\)\,\.\s]|$)/;

/**
 * Extrai a UF (sigla de 2 letras) da cidade/local de origem de uma carga.
 */
export function extractOriginUfFromTexts(origin?: string | null, originLocation?: string | null): string {
  const fakeCargo = { origin: origin || '', originLocation: originLocation || '' } as Cargo;
  if (isGoiasOrigin(fakeCargo, null)) return 'GO';
  if (isSpOrigin(fakeCargo, null)) return 'SP';
  if (isMinasOrigin(fakeCargo, null)) return 'MG';

  const combined = [origin, originLocation].filter(Boolean).join(' ').trim();
  if (!combined) return '';

  const normalized = combined
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const match = normalized.match(ALL_BRAZIL_UFS_REGEX);
  return match?.[1] || '';
}

export interface OriginBillingBranchCheck {
  originUf: string;
  requiresSelection: boolean;
  autoBranch: BillingBranchOption | null;
}

/**
 * Verifica se a UF da cidade de origem possui filial cadastrada para faturamento automático.
 * Quando a UF de origem não possui filial cadastrada (ex: MT, MS, BA, TO, DF, etc.),
 * exige seleção obrigatória da Filial responsável pelo faturamento (CNPJ emissor).
 */
export function evaluateOriginBillingBranch(
  origin?: string | null,
  originLocation?: string | null,
  branches?: Branch[]
): OriginBillingBranchCheck {
  const originUf = extractOriginUfFromTexts(origin, originLocation);
  if (!originUf) {
    return { originUf: '', requiresSelection: false, autoBranch: null };
  }

  const autoBranch = UF_TO_BILLING_BRANCH[originUf] || null;
  if (autoBranch) {
    return { originUf, requiresSelection: false, autoBranch };
  }

  // Se houver filial cadastrada no módulo de Filiais para esta UF, mas sem CNPJ mapeado automaticamente,
  // ainda assim exigimos a seleção do CNPJ emissor caso não exista CNPJ vinculado à UF.
  const hasMappedBranchForUf = Boolean(
    branches?.some(b => String(b.state || '').trim().toUpperCase() === originUf && UF_TO_BILLING_BRANCH[originUf])
  );

  return {
    originUf,
    requiresSelection: !hasMappedBranchForUf,
    autoBranch: null,
  };
}

export function getBillingBranchByKey(key?: string | null): BillingBranchOption | null {
  if (!key) return null;
  const k = String(key).trim().toLowerCase() as BillingBranchKey;
  return BILLING_BRANCH_OPTIONS[k] || null;
}

export interface IcmsGuiaAntecipadaInfo {
  isGuiaAntecipada: boolean;
  originUf: string;
  isManualOverride: boolean;
}

/**
 * Identifica se o ICMS do embarque é "Guia Antecipada" (GNRE / recolhimento antecipado obrigatório):
 * - Regra automática: sempre que o embarque iniciar em uma UF onde a Transcunha NÃO possui filial/CNPJ ativo
 *   (UF fora de MG, SP, GO e PR — ex: TO, BA, MT, MS, DF, etc.), o sistema classifica automaticamente como "Guia Antecipada".
 * - Permite sobrescrita manual via `shipment.documents.icms_guia_antecipada` (`true` ou `false`).
 */
export function resolveShipmentIcmsGuiaAntecipada(
  shipment: { route?: string; documents?: any },
  cargo?: { origin?: string; originLocation?: string } | null
): IcmsGuiaAntecipadaInfo {
  const docs: any = shipment?.documents || {};
  const routeOrigin = shipment?.route ? String(shipment.route).split(/->|→| x /i)[0] : '';
  const originUf = extractOriginUfFromTexts(cargo?.origin || routeOrigin, cargo?.originLocation);

  if (typeof docs.icms_guia_antecipada === 'boolean') {
    return {
      isGuiaAntecipada: docs.icms_guia_antecipada,
      originUf,
      isManualOverride: true,
    };
  }

  const hasActiveBranchInOrigin = Boolean(originUf && UF_TO_BILLING_BRANCH[originUf]);
  const isGuiaAntecipada = Boolean(originUf && !hasActiveBranchInOrigin);

  return {
    isGuiaAntecipada,
    originUf,
    isManualOverride: false,
  };
}
