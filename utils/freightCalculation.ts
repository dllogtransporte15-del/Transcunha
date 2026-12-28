import { Shipment, Cargo, ShipmentStatus } from '../types';

export interface TacTaxDeductions {
  fiscalBase: number;       // 20% do Frete Bruto
  inss: number;             // 11% sobre Fiscal Base (respeitando o teto previdenciário)
  sestSenat: number;        // 2,5% sobre Fiscal Base (1,5% SEST + 1,0% SENAT)
  irrfBase: number;         // Base Fiscal - INSS
  irrf: number;             // IRRF tabela progressiva mensal
  totalDeductions: number;  // INSS + SEST/SENAT + IRRF
}

export interface AdvanceAndBalanceResult {
  totalFreight: number;
  baseFreight: number;
  tollValue: number;
  advancePercentage: number;
  grossAdvanceInAccountValue: number; // Adiantamento Bruto Contratual na Conta
  advanceInAccountValue: number;      // Valor Líquido pago na conta (Adiantamento Bruto - INSS - SEST/SENAT se PF)
  totalAdvanceValue: number;          // Total do adiantamento entregue (Conta Líquida + Tag)
  inssRetido: number;                 // INSS retido sobre contribuição autônomo (PF)
  sestSenat: number;                  // SEST/SENAT retido (PF)
  advanceTaxDeductions: number;       // Total deduzido no adiantamento (INSS + SEST/SENAT)
  originalBalanceValue: number;       // Saldo Original da Base de Frete
  irrf: number;                       // IRRF retido no saldo
  balanceToReceiveValue: number;      // Saldo Líquido Restante a Receber (Saldo Original - IRRF)
  driverFreightType?: 'PF' | 'PJ';
  tacTaxes?: TacTaxDeductions;
}

export const ADVANCE_ELIGIBLE_STATUSES: ShipmentStatus[] = [
  ShipmentStatus.PreCadastro,            // "Ag. Cadastro"
  ShipmentStatus.AguardandoSeguradora,   // "Ag. Seguradora"
  ShipmentStatus.AguardandoCarregamento, // "Ag. Carregamento"
  ShipmentStatus.AguardandoNota,         // "Ag. Nota"
  ShipmentStatus.AguardandoFiscal,       // "Ag. Fiscal"
  ShipmentStatus.AguardandoAdiantamento, // "Ag. Adiantamento"
];

/**
 * Retorna true quando a carga está configurada como "Frete por tonelada + Pedágio" para o motorista
 * (pedágio pago separadamente pelo embarcador/cliente, fora da tarifa por tonelada).
 * Nesse cenário, o vale-pedágio é apenas informativo e NÃO deve ser abatido do frete do motorista
 * no cálculo de adiantamento, saldo, retenções TAC (PF), CIOT ou INSS Patronal.
 */
export function isDriverFreightPlusToll(
  cargo?: Cargo | null,
  driverFreightType?: 'PF' | 'PJ',
  shipment?: Partial<Shipment> | null
): boolean {
  if (!cargo) return false;
  const isExplicitPj =
    driverFreightType === 'PJ' ||
    shipment?.driverFreightType === 'PJ' ||
    shipment?.anttModality === 'ETC';
  const isPf =
    !isExplicitPj &&
    (driverFreightType === 'PF' ||
      shipment?.driverFreightType === 'PF' ||
      shipment?.anttModality === 'TAC');
  const leg1 = cargo.freightLegs?.[0];
  if (isPf) {
    return Boolean(leg1?.driverFreightPfHasToll ?? cargo.driverFreightPfHasToll ?? false);
  }
  return Boolean(leg1?.driverFreightHasToll ?? cargo.driverFreightHasToll ?? false);
}

/**
 * Retorna true quando o Frete Empresa da carga está configurado como "+ Pedágio"
 * (pedágio pago separadamente além da tarifa por tonelada da empresa).
 */
export function isCompanyFreightPlusToll(cargo?: Cargo | null): boolean {
  if (!cargo) return false;
  const leg1 = cargo.freightLegs?.[0];
  return Boolean(leg1?.companyFreightHasToll ?? cargo.companyFreightHasToll ?? false);
}

/**
 * Identifica se a forma de pagamento do embarque é via PIX (ex: "PIX - E-FRETE", "PIX").
 * Pagamentos por Depósito em Conta, SMS Carta Frete, Pagamento Livre, etc. retornam false.
 */
export function isShipmentPixPayment(s: Pick<Shipment, 'paymentMethod'>): boolean {
  const raw = String(s.paymentMethod || '').trim().toUpperCase();
  if (!raw) return true; // Padrão do sistema quando não preenchido é 'PIX - E-FRETE'
  return raw.includes('PIX');
}

/**
 * Detecta se o driverFreightValue salvo no embarque JÁ está líquido de pedágio
 * (padrão Atua TMS "Vl. Frete Mot"):
 * 1. Embarques importados do Atua (ID 'ATUA-*' ou metadados atua_cd_ctrc / atua_tipo / atua_import_source)
 * 2. Cargas configuradas como "+ Pedágio" (pedágio pago à parte pelo cliente)
 * 3. Embarques nativos já sincronizados com o Atua onde (savedAdv + savedBal) bate direto com driverVal
 *    (sem ultrapassá-lo) ou onde driverVal ≈ rate*ton - toll.
 */
export function isDriverFreightAlreadyNetOfToll(
  s: Shipment,
  cargo?: Cargo | null,
  driverVal?: number,
  safeToll?: number
): boolean {
  const docs: any = s.documents || {};
  const isAtuaImport =
    String(s.id || '').startsWith('ATUA-') ||
    Boolean(docs.atua_cd_ctrc || docs.atua_tipo || docs.atua_import_source);
  if (isAtuaImport) return true;

  const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
  const isPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
  if (isDriverFreightPlusToll(cargo, isPf ? 'PF' : 'PJ', s)) return true;

  const drv = driverVal !== undefined ? driverVal : Number(s.driverFreightValue || 0);
  const rawToll = safeToll !== undefined
    ? safeToll
    : Number(
        s.tollValue ??
        (s.realProfitData as any)?.tollValue ??
        docs.toll_value ??
        docs.pedagio ??
        0
      );
  const toll = (!isNaN(rawToll) && rawToll > 0 && rawToll <= 25000) ? rawToll : 0;
  if (toll <= 0 || drv <= 0) return true;

  const ton = Number(s.shipmentTonnage ?? s.loadedTonnage ?? 0);
  const rate = Number(s.driverFreightRateSnapshot ?? cargo?.driverFreightValuePerTon ?? 0);
  const rateXton = rate > 0 && ton > 0 ? Number((rate * ton).toFixed(2)) : 0;
  if (rateXton > 0 && Math.abs(drv - (rateXton - toll)) <= 5.0) {
    return true;
  }

  const savedAdv = s.advanceValue !== undefined && s.advanceValue !== null ? Number(s.advanceValue) : null;
  const savedNetBal = s.netBalanceValue !== undefined && s.netBalanceValue !== null ? Number(s.netBalanceValue) : null;
  const savedBalToRec = s.balanceToReceiveValue !== undefined && s.balanceToReceiveValue !== null ? Number(s.balanceToReceiveValue) : null;
  if (savedAdv !== null && !isNaN(savedAdv)) {
    const savedBal = savedNetBal !== null && !isNaN(savedNetBal)
      ? savedNetBal
      : (savedBalToRec !== null && !isNaN(savedBalToRec) ? savedBalToRec : 0);
    const savedSum = Number((savedAdv + savedBal).toFixed(2));
    if (
      savedSum > 0 &&
      savedSum <= drv + 5.0 &&
      Math.abs(savedSum - drv) < Math.abs(savedSum - Math.max(0, drv - toll))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Retorna o Frete Motorista efetivo do embarque no padrão sincronizado com o Atua TMS (líquido de pedágio incluso):
 * - Respeita zeramento explícito de CT-es complementares (sem puxar tarifa × peso indevidamente)
 * - Não abate pedágio duas vezes em embarques importados/sincronizados do Atua ou cargas "+ Pedágio"
 * - Abate o pedágio quando incluso no driverFreightValue bruto de embarques nativos
 */
export function getSyncedDriverFreightNet(s: Shipment, cargo?: Cargo | null): number {
  const docs: any = s.documents || {};
  const offSystemDriverPaid = Number(
    s.offSystemDriverPayment ??
    docs.off_system_driver_payment ??
    s.realProfitData?.offSystemDriverPayment ??
    0
  ) || 0;
  const isExplicitComp = Boolean(
    s.isComplementar ||
    (s as any)?.is_complementar ||
    docs.is_complementar ||
    docs.isComplementar ||
    String(s.id || '').endsWith('-COMP')
  );
  const isZeroDriverExplicit = Boolean(
    s.driverFreightValue === 0 &&
    (isExplicitComp || offSystemDriverPaid > 0 || s.driverFreightRateSnapshot === 0 || s.realProfitData?.driverFreight === 0)
  );
  if (isZeroDriverExplicit) return 0;

  const ton = Number(s.shipmentTonnage ?? s.loadedTonnage ?? 0);
  const rate = Number(s.driverFreightRateSnapshot ?? cargo?.driverFreightValuePerTon ?? 0);
  const rawDrv = Number(s.driverFreightValue || 0) > 0
    ? Number(s.driverFreightValue)
    : (s.realProfitData?.driverFreight !== undefined && Number(s.realProfitData.driverFreight) > 0
        ? Number(s.realProfitData.driverFreight)
        : (rate > 0 && ton > 0 ? Number((rate * ton).toFixed(2)) : 0));
  if (rawDrv <= 0) return 0;

  const rawToll = Number(
    s.tollValue ??
    (s.realProfitData as any)?.tollValue ??
    docs.toll_value ??
    docs.pedagio ??
    0
  );
  const safeToll = (!isNaN(rawToll) && rawToll > 0 && rawToll <= 25000) ? rawToll : 0;

  if (safeToll > 0 && rawDrv > safeToll && !isDriverFreightAlreadyNetOfToll(s, cargo, rawDrv, safeToll)) {
    return Number((rawDrv - safeToll).toFixed(2));
  }
  return Number(rawDrv.toFixed(2));
}

/**
 * Retorna os valores reais de Adiantamento e Saldo pagos ao motorista para um embarque
 * (cobre PIX, SMS Carta Frete e Depósito em Conta, mantendo sincronia entre Planilha, Resultado 1 e Resultado 2):
 * - Respeita embarques complementares com frete motorista zerado no Atua (retorna R$ 0,00)
 * - Evita dupla contagem em embarques importados/sincronizados do Atua (ex.: advanceValue nulo + netBalanceValue = 100%)
 * - Desconsidera Vale-Pedágio (Tag) apenas quando incluso no frete bruto (sem abater 2x em embarques já líquidos do Atua)
 * - Para Pessoa Física (PF / TAC), exclui retenções fiscais (INSS, SEST/SENAT e IRRF)
 */
export function getShipmentPixAdvanceAndBalance(
  s: Shipment,
  cargo?: Cargo
): { isPix: boolean; advancePix: number; balancePix: number } {
  const isPix = isShipmentPixPayment(s);
  const docs: any = s.documents || {};

  const offSystemDriverPaid = Number(
    s.offSystemDriverPayment ??
    docs.off_system_driver_payment ??
    s.realProfitData?.offSystemDriverPayment ??
    0
  ) || 0;
  const isExplicitComp = Boolean(
    s.isComplementar ||
    (s as any)?.is_complementar ||
    docs.is_complementar ||
    docs.isComplementar ||
    String(s.id || '').endsWith('-COMP')
  );
  const isZeroDriverExplicit = Boolean(
    s.driverFreightValue === 0 &&
    (isExplicitComp || offSystemDriverPaid > 0 || s.driverFreightRateSnapshot === 0 || s.realProfitData?.driverFreight === 0)
  );
  if (isZeroDriverExplicit) {
    return { isPix, advancePix: 0, balancePix: 0 };
  }

  const ton = Number(s.loadedTonnage || s.shipmentTonnage || 0);
  const rate = Number(s.driverFreightRateSnapshot ?? cargo?.driverFreightValuePerTon ?? 0);
  const driverVal = Number(s.driverFreightValue || 0) > 0
    ? Number(s.driverFreightValue)
    : (s.realProfitData?.driverFreight !== undefined && Number(s.realProfitData.driverFreight) > 0
        ? Number(s.realProfitData.driverFreight)
        : (rate * ton));
  if (driverVal <= 0) {
    return { isPix, advancePix: 0, balancePix: 0 };
  }

  const rawToll = Number(
    s.tollValue ??
    (s.realProfitData as any)?.tollValue ??
    docs.toll_value ??
    docs.pedagio ??
    0
  );
  const safeToll = (!isNaN(rawToll) && rawToll >= 0 && rawToll <= 25000) ? rawToll : 0;
  const advPct = s.advancePercentage !== undefined && s.advancePercentage !== null
    ? Number(s.advancePercentage)
    : 70;

  const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
  const isPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
  const isAtuaImport =
    String(s.id || '').startsWith('ATUA-') ||
    Boolean(docs.atua_cd_ctrc || docs.atua_tipo || docs.atua_import_source);
  const tollAlreadyExcluded = isDriverFreightAlreadyNetOfToll(s, cargo, driverVal, safeToll);
  const baseAfterToll = tollAlreadyExcluded ? driverVal : Math.max(0, Number((driverVal - safeToll).toFixed(2)));

  const calc = calculateAdvanceAndBalance({
    driverFreightValue: driverVal,
    driverFreightRate: rate,
    tonnage: ton,
    tollValue: safeToll,
    advancePercentage: advPct,
    driverFreightType: isPf ? 'PF' : 'PJ',
    tollPaidSeparately: tollAlreadyExcluded,
  });

  // 1. Adiantamento PIX (líquido de pedágio e, no PF 100%, líquido de INSS + SEST/SENAT + IRRF)
  const rawSavedAdv = s.advanceValue !== undefined && s.advanceValue !== null
    ? Number(s.advanceValue)
    : ((s.realProfitData as any)?.advanceValue !== undefined && (s.realProfitData as any)?.advanceValue !== null
        ? Number((s.realProfitData as any).advanceValue)
        : null);

  const discountVal = Math.max(0, Number(s.discountValue || 0));
  const hasExplicitNetBal = s.netBalanceValue !== undefined && s.netBalanceValue !== null && !isNaN(Number(s.netBalanceValue));
  const netBalNum = hasExplicitNetBal ? Number(s.netBalanceValue) : null;
  const balToRecNum =
    s.balanceToReceiveValue !== undefined && s.balanceToReceiveValue !== null && !isNaN(Number(s.balanceToReceiveValue))
      ? Number(s.balanceToReceiveValue)
      : null;

  // Caso histórico Atua CTRC: sem advanceValue informado e netBalanceValue = 100% do frete motorista
  // (evita inventar 70% de adiantamento somado aos 100% de saldo = 170% do frete!)
  if (
    isAtuaImport &&
    rawSavedAdv === null &&
    netBalNum !== null &&
    Math.abs(netBalNum - baseAfterToll) <= 1.50
  ) {
    const cleanBal = Math.max(0, Number((Math.min(baseAfterToll, netBalNum) - discountVal).toFixed(2)));
    return { isPix, advancePix: 0, balancePix: cleanBal };
  }

  let advancePix = rawSavedAdv !== null && !isNaN(rawSavedAdv)
    ? rawSavedAdv
    : calc.advanceInAccountValue;

  // Blindagem para cargas "+ Pedágio" (pago à parte pelo cliente): se o adiantamento gravado no banco
  // ainda refletir o cálculo antigo com pedágio abatido, usa o valor correto sem desconto do pedágio
  if (tollAlreadyExcluded && !isAtuaImport && safeToll > 0 && driverVal > 0 && rawSavedAdv !== null && !isNaN(rawSavedAdv)) {
    const legacyWithTollDeducted = Number((Math.max(0, driverVal - safeToll) * (advPct / 100)).toFixed(2));
    if (
      Math.abs(rawSavedAdv - legacyWithTollDeducted) <= 1.50 &&
      Math.abs(rawSavedAdv - calc.advanceInAccountValue) > 1.50
    ) {
      advancePix = calc.advanceInAccountValue;
    }
  }

  if (isPf && advPct >= 100 && advancePix > calc.advanceInAccountValue + 0.05) {
    advancePix = calc.advanceInAccountValue;
  }
  advancePix = Math.min(baseAfterToll, Math.max(0, Number(advancePix.toFixed(2))));

  // 2. Saldo PIX (líquido de pedágio, quebras e, no PF, líquido de INSS + SEST/SENAT + IRRF)
  const isAccidentalZeroNetBal =
    netBalNum === 0 &&
    advPct < 100 &&
    discountVal === 0 &&
    calc.balanceToReceiveValue > 0.50 &&
    (balToRecNum === null || balToRecNum > 0.50);

  const rawSavedBal =
    hasExplicitNetBal && !isAccidentalZeroNetBal
      ? netBalNum
      : balToRecNum;

  let balancePix: number;
  if (advPct >= 100) {
    balancePix = 0;
  } else if (rawSavedBal !== null && !isNaN(rawSavedBal)) {
    balancePix = rawSavedBal;
    const remainingGrossBeforePfTaxes = Math.max(0, Number((baseAfterToll - advancePix).toFixed(2)));
    const isUntaxedGrossSaved =
      !hasExplicitNetBal ||
      isAccidentalZeroNetBal ||
      balancePix >= remainingGrossBeforePfTaxes - 0.50;
    if (isPf && isUntaxedGrossSaved && balancePix > calc.balanceToReceiveValue + 0.05) {
      const tacDeductions = Math.max(0, Number((calc.originalBalanceValue - calc.balanceToReceiveValue).toFixed(2)));
      const expectedNetBal = Math.max(0, Number((remainingGrossBeforePfTaxes - tacDeductions - discountVal).toFixed(2)));
      balancePix = expectedNetBal;
    }
  } else {
    balancePix = Math.max(0, Number((calc.balanceToReceiveValue - discountVal).toFixed(2)));
  }

  // Blindagem final pós-sincronização Atua: Adiantamento + Saldo nunca pode superar o Frete Motorista líquido
  const maxRemainingBalance = Math.max(0, Number((baseAfterToll - advancePix).toFixed(2)));
  if (balancePix > maxRemainingBalance + 0.05) {
    balancePix = maxRemainingBalance;
  }
  balancePix = Math.max(0, Number(balancePix.toFixed(2)));

  return { isPix, advancePix, balancePix };
}

/**
 * 3. Retenções Previdenciárias e Fiscais (Regra TAC Autônomo - Pessoa Física):
 * - Base de Cálculo Fiscal = 20% sobre (Frete do Motorista - Vale-Pedágio)
 *   (Conforme Lei nº 10.209/2001 e legislação da Carta Frete, o vale-pedágio obrigatório não integra base de tributos)
 * - INSS = 11% sobre a Base Fiscal (limitado ao teto)
 * - SEST/SENAT = 2,5% sobre a Base Fiscal (1,5% SEST + 1,0% SENAT)
 * - IRRF = Tabela progressiva mensal sobre (Base Fiscal - INSS)
 */
export function calculateTacTaxDeductions(freteBruto: number, tollValue: number = 0): TacTaxDeductions {
  if (!freteBruto || freteBruto <= 0) {
    return {
      fiscalBase: 0,
      inss: 0,
      sestSenat: 0,
      irrfBase: 0,
      irrf: 0,
      totalDeductions: 0,
    };
  }

  // 1. Base de Cálculo Fiscal: 20% sobre o Frete Líquido de Pedágio
  const baseLiquidaPedagio = Math.max(0, freteBruto - (tollValue || 0));
  const fiscalBase = Number((baseLiquidaPedagio * 0.20).toFixed(2));

  // 2. INSS: 11% sobre a Base Fiscal (teto da base previdenciária ~R$ 8.157,41 => teto contribuição R$ 897,32)
  const inssTetoMax = 897.32;
  const inssCalculado = Number((fiscalBase * 0.11).toFixed(2));
  const inss = Math.min(inssCalculado, inssTetoMax);

  // 3. SEST/SENAT: 2,5% sobre a Base Fiscal (1,5% SEST + 1,0% SENAT)
  const sestSenat = Number((fiscalBase * 0.025).toFixed(2));

  // 4. IRRF: Tabela progressiva mensal sobre (Base Fiscal - INSS)
  const irrfBaseLegal = Math.max(0, fiscalBase - inss);
  
  let irrfTradicional = 0;
  if (irrfBaseLegal <= 2259.20) {
    irrfTradicional = 0;
  } else if (irrfBaseLegal <= 2826.65) {
    irrfTradicional = (irrfBaseLegal * 0.075) - 169.44;
  } else if (irrfBaseLegal <= 3751.05) {
    irrfTradicional = (irrfBaseLegal * 0.15) - 381.44;
  } else if (irrfBaseLegal <= 4664.68) {
    irrfTradicional = (irrfBaseLegal * 0.225) - 662.77;
  } else {
    irrfTradicional = (irrfBaseLegal * 0.275) - 896.00;
  }

  // Desconto simplificado opcional (R$ 564,80)
  const irrfBaseSimplificada = Math.max(0, fiscalBase - 564.80);
  let irrfSimplificado = 0;
  if (irrfBaseSimplificada <= 2259.20) {
    irrfSimplificado = 0;
  } else if (irrfBaseSimplificada <= 2826.65) {
    irrfSimplificado = (irrfBaseSimplificada * 0.075) - 169.44;
  } else if (irrfBaseSimplificada <= 3751.05) {
    irrfSimplificado = (irrfBaseSimplificada * 0.15) - 381.44;
  } else if (irrfBaseSimplificada <= 4664.68) {
    irrfSimplificado = (irrfBaseSimplificada * 0.225) - 662.77;
  } else {
    irrfSimplificado = (irrfBaseSimplificada * 0.275) - 896.00;
  }

  const irrfBruto = Math.min(Math.max(0, irrfTradicional), Math.max(0, irrfSimplificado));
  const irrf = Number(irrfBruto.toFixed(2));

  const totalDeductions = Number((inss + sestSenat + irrf).toFixed(2));

  return {
    fiscalBase,
    inss,
    sestSenat,
    irrfBase: Number(irrfBaseLegal.toFixed(2)),
    irrf,
    totalDeductions,
  };
}

/**
 * Realiza o cálculo padronizado de adiantamento e saldo do frete motorista:
 * 
 * Regra Padronizada (Padrão Carta Frete / Operadoras ANTT):
 * 1. Frete Bruto = (Frete Motorista / Ton) * Tonelagem (ou valor fixado do frete motorista)
 * 2. Base do Frete Líquida de Pedágio = Frete Bruto - Vale Pedágio
 * 3. Partição Contratual:
 *    - Adiantamento Bruto na Conta = Base do Frete * (% Adiantamento / 100)
 *    - Total Adiantamento Entregue = Adiantamento na Conta + Vale-Pedágio Tag
 *    - Saldo Original (Item 3.5.1) = Base do Frete * ((100 - % Adiantamento) / 100)
 * 4. Deduções Fiscais no Saldo Restante (se PF / TAC / Autônomo):
 *    - Base Fiscal: 20% sobre (Frete Bruto - Pedágio)
 *    - INSS Retido (Item 3.5.2): 11% sobre Base Fiscal
 *    - SEST/SENAT (Item 3.5.3): 2,5% sobre Base Fiscal (1,5% SEST + 1,0% SENAT)
 *    - IRRF Retido (Item 3.5.4): Tabela progressiva sobre (Base Fiscal - INSS)
 *    -> Saldo Líquido Restante (Item 3.5.10 Subtotal) = Saldo Original - INSS - SEST/SENAT - IRRF
 */
export function calculateAdvanceAndBalance({
  driverFreightValue,
  driverFreightRate,
  tonnage,
  tollValue = 0,
  advancePercentage = 70,
  driverFreightType,
  tollPaidSeparately = false,
}: {
  driverFreightValue?: number;
  driverFreightRate?: number;
  tonnage?: number;
  tollValue?: number;
  advancePercentage?: number;
  driverFreightType?: 'PF' | 'PJ';
  tollPaidSeparately?: boolean;
}): AdvanceAndBalanceResult {
  const safeDriverFreightVal = (driverFreightValue !== undefined && !isNaN(Number(driverFreightValue)) && Number(driverFreightValue) > 0)
    ? Number(driverFreightValue)
    : 0;

  const safeRate = (driverFreightRate !== undefined && !isNaN(Number(driverFreightRate))) ? Number(driverFreightRate) : 0;
  const safeTonnage = (tonnage !== undefined && !isNaN(Number(tonnage))) ? Number(tonnage) : 0;

  const totalFreight = safeDriverFreightVal > 0 ? safeDriverFreightVal : (safeRate * safeTonnage);

  const tagVal = Math.max(0, (!isNaN(Number(tollValue)) ? Number(tollValue) : 0));
  const tollDeduction = tollPaidSeparately ? 0 : tagVal;
  const advPct = (advancePercentage !== undefined && !isNaN(Number(advancePercentage))) ? Math.min(100, Math.max(0, Number(advancePercentage))) : 70;

  // Base do frete: se pedágio incluso (padrão), abate o vale-pedágio; se frete + pedágio (pago à parte), NÃO abate
  const baseFreight = Math.max(0, totalFreight - tollDeduction);

  // Valor do Adiantamento na Conta (antes de qualquer desconto de saldo)
  const grossAdvanceInAccountValue = Number((baseFreight * (advPct / 100)).toFixed(2));

  const is100Pct = advPct >= 100;

  // Deduções fiscais de PF (TAC / Autônomo) - abate pedágio apenas quando incluso no frete
  const isPf = driverFreightType === 'PF';
  const tacTaxes = isPf ? calculateTacTaxDeductions(totalFreight, tollDeduction) : undefined;
  
  // Retenções: INSS + SEST/SENAT + IRRF
  const inssRetido = tacTaxes ? tacTaxes.inss : 0;
  const sestSenat = tacTaxes ? tacTaxes.sestSenat : 0;
  const irrf = tacTaxes ? tacTaxes.irrf : 0;
  const totalTaxDeductions = Number((inssRetido + sestSenat + irrf).toFixed(2));

  // Quando o adiantamento é de 100%, as deduções de PF são feitas no próprio adiantamento (valor líquido pago na conta).
  // Quando < 100%, o adiantamento em conta é pago pelo valor contratual (ex: 70%), e as retenções são deduzidas no saldo.
  const advanceTaxDeductions = (isPf && is100Pct) ? totalTaxDeductions : 0;
  const advanceInAccountValue = (isPf && is100Pct)
    ? Math.max(0, Number((grossAdvanceInAccountValue - totalTaxDeductions).toFixed(2)))
    : grossAdvanceInAccountValue;

  // Total do adiantamento entregue (Conta + Tag Pedágio quando incluso; apenas Conta quando pedágio pago à parte)
  const totalAdvanceValue = Number((advanceInAccountValue + tollDeduction).toFixed(2));

  // Saldo Original Contratual (Item 3.5.1 da Carta Frete)
  const originalBalanceValue = is100Pct ? 0 : Number((baseFreight * ((100 - advPct) / 100)).toFixed(2));

  // Saldo Líquido Restante a Receber: Saldo Original - INSS - SEST/SENAT - IRRF (se < 100%), ou 0 se 100%
  const balanceToReceiveValue = is100Pct
    ? 0
    : (isPf ? Math.max(0, Number((originalBalanceValue - totalTaxDeductions).toFixed(2))) : originalBalanceValue);

  return {
    totalFreight: Number(totalFreight.toFixed(2)),
    baseFreight: Number(baseFreight.toFixed(2)),
    tollValue: tagVal,
    advancePercentage: advPct,
    grossAdvanceInAccountValue,
    advanceInAccountValue,
    totalAdvanceValue,
    inssRetido,
    sestSenat,
    advanceTaxDeductions,
    originalBalanceValue,
    irrf,
    balanceToReceiveValue,
    driverFreightType,
    tacTaxes,
  };
}

/**
 * Aplica o cálculo padronizado de adiantamento e saldo a um embarque
 */
export function applyAdvanceCalculationToShipment(shipment: Shipment, cargo?: Cargo): Shipment {
  const rate = shipment.driverFreightRateSnapshot || cargo?.driverFreightValuePerTon || 0;
  const tonnage = shipment.shipmentTonnage || cargo?.totalVolume || 0;
  const totalFreight = shipment.driverFreightValue || (rate * tonnage);
  const advPct = shipment.advancePercentage !== undefined ? shipment.advancePercentage : 70;
  const toll = shipment.tollValue || 0;
  const freightType = shipment.driverFreightType || (shipment.anttModality === 'TAC' ? 'PF' : 'PJ');
  const tollPaidSeparately = isDriverFreightPlusToll(cargo, freightType, shipment);

  const result = calculateAdvanceAndBalance({
    driverFreightValue: totalFreight,
    driverFreightRate: rate,
    tonnage,
    tollValue: toll,
    advancePercentage: advPct,
    driverFreightType: freightType,
    tollPaidSeparately,
  });

  return {
    ...shipment,
    advancePercentage: result.advancePercentage,
    advanceValue: result.advanceInAccountValue,
    tollValue: result.tollValue,
    balanceToReceiveValue: result.balanceToReceiveValue,
  };
}

/**
 * Verifica se um embarque tem 100% de adiantamento (frete pago integralmente no adiantamento e saldo R$ 0,00).
 * Cobre com segurança e precisão:
 * 1. shipment.advancePercentage >= 100
 * 2. shipment.documents?.porcentagem_adiantamento >= 100 ou '100%'
 * 3. Saldo a receber cadastrado explicitamente zerado: balanceToReceiveValue <= 0.01 (com advanceValue > 0)
 * 4. Documentos da Carta Frete com saldo zerado: documents?.saldo <= 0.01 ou documents?.saldo_motorista <= 0.01 (com advanceValue > 0)
 * 5. Frete integralmente coberto pelo adiantamento + pedágio (+ deduções de TAC no caso de PF):
 *    - Para PF (TAC): advanceValue + tollValue + tacDeductions >= driverFreightValue - 2.00
 *    - Para PJ (ETC): advanceValue + tollValue >= driverFreightValue - 2.00
 */
export function isShipment100PercentAdvance(shipment?: Partial<Shipment> | null, cargo?: Cargo | null): boolean {
  if (!shipment) return false;

  // 1. Porcentagem cadastrada >= 100%
  if (shipment.advancePercentage !== undefined && !isNaN(Number(shipment.advancePercentage)) && Number(shipment.advancePercentage) >= 100) {
    return true;
  }

  // 2. Porcentagem extraída dos documentos
  const docs = (shipment.documents || {}) as any;
  const docPct = docs.porcentagem_adiantamento ?? docs.porcentagemAdiantamento ?? docs.advance_percentage;
  if (docPct !== undefined && !isNaN(Number(docPct)) && Number(docPct) >= 100) {
    return true;
  }

  // 3. Saldo a receber zerado cadastrado no sistema (desde que tenha adiantamento registrado > 0)
  const advVal = Number(shipment.advanceValue) || 0;
  const balVal = shipment.balanceToReceiveValue !== undefined ? Number(shipment.balanceToReceiveValue) : undefined;
  if (balVal !== undefined && balVal <= 0.01 && advVal > 0) {
    return true;
  }

  // 4. Saldo zerado nos documentos da Carta Frete (com adiantamento > 0)
  const docSaldo = docs.saldo_motorista ?? docs.saldo ?? docs.valor_saldo;
  if (docSaldo !== undefined && !isNaN(Number(docSaldo)) && Number(docSaldo) <= 0.01 && advVal > 0) {
    return true;
  }

  // 5. Verificação matemática considerando deduções de PF (TAC) e tolerância de centavos
  const freightVal = Number(shipment.driverFreightValue) || 0;
  const tollVal = Number(shipment.tollValue) || 0;
  if (freightVal > 0 && advVal > 0) {
    const isPf = shipment.driverFreightType === 'PF' || shipment.anttModality === 'TAC';
    const tollPaidSeparately = isDriverFreightPlusToll(cargo, isPf ? 'PF' : 'PJ', shipment);
    const effectiveToll = tollPaidSeparately ? 0 : tollVal;
    const tacDeductions = isPf ? calculateTacTaxDeductions(freightVal, effectiveToll) : null;
    const totalDeductions = tacDeductions ? Number((tacDeductions.inss + tacDeductions.sestSenat + tacDeductions.irrf).toFixed(2)) : 0;
    
    // Total pago na conta + pedágio em TAG (quando incluso) + deduções fiscais de TAC retidas na fonte
    const totalCovered = advVal + effectiveToll + totalDeductions;
    if (totalCovered >= freightVal - 2.00) {
      return true;
    }
  }

  return false;
}

/**
 * Verifica se um embarque tem explicitamente 0% de adiantamento (ou seja, sem nenhum adiantamento antes da descarga).
 * Proteção: Se houver qualquer valor de adiantamento em dinheiro (> R$ 1,00) ou comprovante, NUNCA é 0%.
 */
export function isShipment0PercentAdvance(shipment?: Partial<Shipment> | null, explicitPct?: number): boolean {
  if (!shipment) return false;

  // Se existe valor de adiantamento informado ou no documento > R$ 1,00, NUNCA é 0% de adiantamento
  const advVal = Number(shipment.advanceValue) || 0;
  const docs = (shipment.documents || {}) as any;
  const docAdvVal = Number(docs.valor_adiantamento ?? docs.adiantamento ?? docs.advance_value) || 0;
  if (advVal > 1.00 || docAdvVal > 1.00) {
    return false;
  }

  // Se já possui comprovante de adiantamento anexado, NUNCA é 0%
  const advReceipt = docs['Comprovante de Adiantamento'] ?? docs.comprovante_adiantamento;
  if (Array.isArray(advReceipt) ? advReceipt.length > 0 : Boolean(advReceipt)) {
    return false;
  }

  // Se o parâmetro explícito foi passado e é estritamente 0
  if (explicitPct !== undefined && !isNaN(Number(explicitPct))) {
    return Number(explicitPct) === 0;
  }

  // Se o shipment tem porcentagem cadastrada estritamente 0
  if (shipment.advancePercentage !== undefined && !isNaN(Number(shipment.advancePercentage))) {
    return Number(shipment.advancePercentage) === 0;
  }

  return false;
}
