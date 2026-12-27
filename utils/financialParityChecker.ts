import type { Shipment, Cargo, Branch } from '../types';
import { ShipmentStatus } from '../types';
import type { StayRecord } from './toolStorage';
import {
  getShipmentEffectiveDate,
  parseDateToYmd,
  getShipmentCte,
  isCteApplicableForStatus,
  normalizeWeightTonnage,
} from '../utils';
import { calculateShipmentExpenses } from './operationalExpensesCalculator';
import { calculateTacTaxDeductions, isDriverFreightPlusToll } from './freightCalculation';
import { resolveShipmentIcmsGuiaAntecipada } from './billingBranch';
import { resolveTranscunhaBranch } from '../components/financial/ControlShipmentsTab';

export interface ParityShipmentDiff {
  shipmentId: string;
  cteNumber: string;
  spreadsheetValue: number;
  resultValue: number;
  diff: number;
}

export interface FinancialParityFieldReport {
  key: string;
  spreadsheetColKey?: string;
  label: string;
  spreadsheetLabel: string;
  resultLabel: string;
  spreadsheetValue: number;
  resultValue: number;
  diff: number;
  isDivergent: boolean;
  divergentShipments: ParityShipmentDiff[];
}

export interface FinancialParityReport {
  startDate: string;
  endDate: string;
  shipmentCount: number;
  isSynced: boolean;
  divergencesCount: number;
  totalFieldsChecked: number;
  fields: FinancialParityFieldReport[];
  divergentColKeys: Set<string>;
}

const TOLERANCE = 0.05;

function round2(n: number): number {
  return Number((n || 0).toFixed(2));
}

function resolveBranchUf(s: Shipment, cargo?: Cargo, branches?: Branch[]): 'GO' | 'PR' | 'SP' | 'MG' {
  const docs: any = s.documents || {};
  const rawKey = String(
    docs.cte_access_key || docs.accessKey || docs.chave_acesso || docs.chaveCte || docs.cteKey || ''
  ).replace(/\D/g, '');
  const keyCnpj = rawKey.length === 44 ? rawKey.substring(6, 20) : '';
  const rawIssuerCnpj = String(
    docs.cte_issuer_cnpj ||
      docs.issuer_cnpj ||
      docs.emitente_cnpj ||
      docs.cte_data?.emitente?.cnpj ||
      docs.emitente?.cnpj ||
      keyCnpj ||
      ''
  ).replace(/\D/g, '');

  if (rawIssuerCnpj === '36203306000435') return 'GO';
  if (rawIssuerCnpj === '36203306000273') return 'SP';
  if (rawIssuerCnpj === '36203306000354') return 'PR';
  if (rawIssuerCnpj === '36203306000192') return 'MG';

  return resolveTranscunhaBranch(s, cargo, undefined, branches).uf;
}

/**
 * Compara campo a campo os valores da Planilha Embarque Controladoria contra
 * os Resultados Financeiros (1º e 2º Resultado) para o mesmo período.
 * Qualquer diferença > R$ 0,05 é sinalizada com os embarques divergentes.
 */
export function computeFinancialParityReport(params: {
  shipments: Shipment[];
  cargos: Cargo[];
  branches?: Branch[];
  stays?: StayRecord[];
  startDate: string;
  endDate: string;
}): FinancialParityReport {
  const { shipments, cargos, branches = [], stays = [], startDate, endDate } = params;
  const cargoMap = new Map(cargos.map(c => [c.id, c]));

  const periodShipments = shipments.filter(s => {
    if (s.status === ShipmentStatus.Cancelado) return false;
    const cteVal = getShipmentCte(s);
    const hasCte = Boolean(cteVal && cteVal !== '-' && cteVal.trim() !== '' && isCteApplicableForStatus(s.status));
    if (!hasCte) return false;

    const sDate =
      getShipmentEffectiveDate(s) ||
      (s.scheduledDate ? parseDateToYmd(s.scheduledDate) : null) ||
      s.createdAt?.split('T')[0];
    if (!sDate) return false;
    if (startDate && sDate < startDate) return false;
    if (endDate && sDate > endDate) return false;
    return true;
  });

  type FieldAcc = {
    key: string;
    spreadsheetColKey?: string;
    label: string;
    spreadsheetLabel: string;
    resultLabel: string;
    spreadsheetValue: number;
    resultValue: number;
    divergentShipments: ParityShipmentDiff[];
  };

  const makeAcc = (
    key: string,
    label: string,
    spreadsheetLabel: string,
    resultLabel: string,
    spreadsheetColKey?: string
  ): FieldAcc => ({
    key,
    spreadsheetColKey,
    label,
    spreadsheetLabel,
    resultLabel,
    spreadsheetValue: 0,
    resultValue: 0,
    divergentShipments: [],
  });

  const acc = {
    freteBruto: makeAcc('freteBruto', 'Frete Bruto Empresa', 'FRETE BRUTO EMPRESA', 'Faturamento Bruto', 'freteBrutoEmpresa'),
    icms: makeAcc('icms', 'ICMS Total', 'ICMS', 'ICMS Total', 'icms'),
    icmsGo: makeAcc('icmsGo', 'ICMS Filial GO', 'ICMS (Filial GO)', 'ICMS GO', 'guiaIcms'),
    icmsMg: makeAcc('icmsMg', 'ICMS Matriz MG', 'ICMS (Matriz MG)', 'ICMS MG', 'guiaIcms'),
    icmsSp: makeAcc('icmsSp', 'ICMS Filial SP', 'ICMS (Filial SP)', 'ICMS SP', 'guiaIcms'),
    icmsPr: makeAcc('icmsPr', 'ICMS Filial PR', 'ICMS (Filial PR)', 'ICMS PR', 'guiaIcms'),
    icmsGuiaAntecipada: makeAcc('icmsGuiaAntecipada', 'ICMS Guia Antecipada', 'GUIA ANTECIPADA', 'ICMS Guia Antec.', 'guiaIcms'),
    debitoPisCofins: makeAcc('debitoPisCofins', 'Débito PIS/COFINS', 'DÉBITO PIS/COFINS', 'PIS/COFINS (Imposto Federal)', 'debitoPisCofins'),
    creditoPisCofins: makeAcc('creditoPisCofins', 'Crédito PIS/COFINS', 'CRÉDITO PIS/COFINS', 'Crédito PIS/COFINS', 'creditoPisCofins'),
    patronal4: makeAcc('patronal4', 'Patronal 4% (INSS Patronal)', 'PATRONAL 4%', 'INSS Patronal', 'patronal4'),
    inssSestSenat: makeAcc('inssSestSenat', 'INSS / SEST SENAT (IN 22 PF)', 'INSS / SEST SENAT', 'IN 22 (PF)', 'inssSestSenat'),
    valorTaxaCiot: makeAcc('valorTaxaCiot', 'Taxa CIOT', 'VL. CIOT', 'CIOT', 'valorTaxaCiot'),
    custoFinanceiro: makeAcc('custoFinanceiro', 'Custo Financeiro', 'CUSTO FINANCEIRO', 'Custo Financeiro', 'custoFinanceiro'),
    pedagio: makeAcc('pedagio', 'Pedágio Motorista', 'PEDÁGIO', 'Pedágio', 'pedagio'),
  };

  const addPair = (field: FieldAcc, s: Shipment, cteNum: string, sheetVal: number, resVal: number) => {
    const sv = round2(sheetVal);
    const rv = round2(resVal);
    field.spreadsheetValue += sv;
    field.resultValue += rv;
    const d = round2(sv - rv);
    if (Math.abs(d) > TOLERANCE) {
      field.divergentShipments.push({
        shipmentId: s.id,
        cteNumber: cteNum,
        spreadsheetValue: sv,
        resultValue: rv,
        diff: d,
      });
    }
  };

  for (const s of periodShipments) {
    const cargo = s.cargoId ? cargoMap.get(s.cargoId) : undefined;
    const exp = calculateShipmentExpenses(s, cargo, undefined, stays);
    const cteVal = getShipmentCte(s);
    const cteNum = cteVal && cteVal !== '-' ? cteVal : (s.cteNumber || '-');

    const peso = normalizeWeightTonnage(s.loadedTonnage || s.shipmentTonnage || 0);
    const tarifaEmpresa = s.companyFreightRateSnapshot || cargo?.companyFreightValuePerTon || 0;
    const freteBrutoLocal = round2(peso * tarifaEmpresa);
    const valorPagoPorFora = Number(s.offSystemDriverPayment ?? (s.documents as any)?.off_system_driver_payment ?? 0) || 0;
    const isZeroAtuaDriver = Boolean(
      s.driverFreightValue === 0 &&
      (s.isComplementar || (s.documents as any)?.is_complementar || valorPagoPorFora > 0 || s.driverFreightRateSnapshot === 0)
    );
    const tarifaMotorista = isZeroAtuaDriver
      ? 0
      : (s.driverFreightRateSnapshot ||
         cargo?.driverFreightValuePerTon ||
         (peso > 0 ? round2((s.driverFreightValue || 0) / peso) : 0));
    const freteMotorista = isZeroAtuaDriver ? 0 : (s.driverFreightValue || round2(peso * tarifaMotorista));

    const isExplicitPj = s.driverFreightType === 'PJ' || s.anttModality === 'ETC';
    const isPf = !isExplicitPj && (s.driverFreightType === 'PF' || s.anttModality === 'TAC');
    const tollPaidSeparately = isDriverFreightPlusToll(cargo, isPf ? 'PF' : 'PJ', s);

    // Pedágio
    const rawToll = Number(
      s.tollValue ??
        (s.realProfitData as any)?.tollValue ??
        (s.documents as any)?.toll_value ??
        (s.documents as any)?.pedagio ??
        0
    );
    const safeToll = !isNaN(rawToll) && rawToll > 0 && rawToll <= 25000 ? rawToll : 0;
    const sheetPedagio = tollPaidSeparately ? 0 : (s.tollValue || 0);
    const resPedagio = tollPaidSeparately ? 0 : safeToll;
    addPair(acc.pedagio, s, cteNum, sheetPedagio, resPedagio);

    // Frete Bruto Empresa (Planilha vs Resultado — ambos usam a regra única da Planilha Controladoria, sem duplicar estadias)
    const sheetFreteBruto =
      s.realProfitData?.companyFreight !== undefined && s.realProfitData.companyFreight > 0
        ? s.realProfitData.companyFreight
        : exp.companyFreight > 0
        ? exp.companyFreight
        : freteBrutoLocal;
    const resFreteBruto =
      s.realProfitData?.companyFreight !== undefined && Number(s.realProfitData.companyFreight) > 0
        ? Number(s.realProfitData.companyFreight)
        : exp.companyFreight > 0
        ? exp.companyFreight
        : (s.companyFreightRateSnapshot
            ? s.companyFreightRateSnapshot * (s.shipmentTonnage || 0)
            : (s.driverFreightValue || 0) * 1.15);
    addPair(acc.freteBruto, s, cteNum, sheetFreteBruto, resFreteBruto);

    // ICMS (Planilha vs Resultado)
    const isCargoWithoutIcms = Boolean(
      cargo &&
        !cargo.hasIcms &&
        !(cargo.icmsPercentage && Number(cargo.icmsPercentage) > 0) &&
        !(cargo.freightLegs && cargo.freightLegs[0]?.hasIcms === true) &&
        !(cargo.freightLegs && Number(cargo.freightLegs[0]?.icmsPercentage) > 0) &&
        (cargo as any).freightCalculationType !== 'per_ton_plus_icms' &&
        !(cargo.freightLegs && (cargo.freightLegs[0] as any)?.freightCalculationType === 'per_ton_plus_icms') &&
        !(s as any)?.hasIcms
    );
    const sheetIcms = (() => {
      if (
        isCargoWithoutIcms ||
        (s as any)?.isIcmsExempt ||
        (s.documents as any)?.is_icms_exempt ||
        (s.documents as any)?.isIcmsExempt ||
        s.realProfitData?.isIcmsExempt ||
        s.icmsValue === 0 ||
        (s.documents as any)?.icms_value === 0 ||
        (s.documents as any)?.icms_value === '0' ||
        (s.documents as any)?.valor_icms === 0 ||
        s.realProfitData?.icmsDifference === 0
      ) {
        return 0;
      }
      if (s.realProfitData?.icmsDifference !== undefined && s.realProfitData.icmsDifference > 0) {
        return s.realProfitData.icmsDifference;
      }
      const icmsDoc =
        Number((s.documents as any)?.icms_value) ||
        Number((s.documents as any)?.vICMS) ||
        Number((s.documents as any)?.valor_icms) ||
        Number((s.documents as any)?.icms_destacado) ||
        Number((s as any).icmsValue) ||
        0;
      if (icmsDoc > 0) return icmsDoc;
      return exp.icms || 0;
    })();
    const resIcms = Number(exp.icms || 0);
    addPair(acc.icms, s, cteNum, sheetIcms, resIcms);

    const uf = resolveBranchUf(s, cargo, branches);
    if (uf === 'GO') addPair(acc.icmsGo, s, cteNum, sheetIcms, resIcms);
    else if (uf === 'SP') addPair(acc.icmsSp, s, cteNum, sheetIcms, resIcms);
    else if (uf === 'PR') addPair(acc.icmsPr, s, cteNum, sheetIcms, resIcms);
    else addPair(acc.icmsMg, s, cteNum, sheetIcms, resIcms);

    const guiaInfo = resolveShipmentIcmsGuiaAntecipada(s, cargo);
    if (guiaInfo.isGuiaAntecipada) {
      addPair(acc.icmsGuiaAntecipada, s, cteNum, sheetIcms, resIcms);
    }

    // Débito PIS/COFINS
    const sheetDebPis = Number(exp.impostoFederal ?? 0);
    const resDebPis = Number(exp.impostoFederal ?? 0);
    addPair(acc.debitoPisCofins, s, cteNum, sheetDebPis, resDebPis);

    // Crédito PIS/COFINS
    const sheetCredPis = (() => {
      if (
        s.isGeneratedCreditManual === true ||
        s.realProfitData?.isGeneratedCreditManual === true ||
        (s.documents as any)?.is_generated_credit_manual === true
      ) {
        return s.realProfitData?.generatedCredit !== undefined
          ? s.realProfitData.generatedCredit
          : (s as any).generatedCredit !== undefined
          ? Number((s as any).generatedCredit)
          : Number((s.documents as any)?.generated_credit) || Number((s.documents as any)?.credito_gerado) || 0;
      }
      if (s.realProfitData?.generatedCredit !== undefined && s.realProfitData.generatedCredit > 0) {
        return s.realProfitData.generatedCredit;
      }
      if ((s as any).generatedCredit !== undefined && Number((s as any).generatedCredit) > 0) {
        return Number((s as any).generatedCredit);
      }
      if ((s.documents as any)?.credito_gerado !== undefined && Number((s.documents as any).credito_gerado) > 0) {
        return Number((s.documents as any).credito_gerado);
      }
      if ((s.documents as any)?.generated_credit !== undefined && Number((s.documents as any).generated_credit) > 0) {
        return Number((s.documents as any).generated_credit);
      }
      return exp.generatedCredit || 0;
    })();
    const autoOrRealCredit = s.realProfitData?.generatedCredit ?? (s.documents as any)?.generated_credit;
    const resCredPis =
      autoOrRealCredit !== undefined && Number(autoOrRealCredit) > 0
        ? Number(autoOrRealCredit)
        : Number(exp.generatedCredit || 0);
    addPair(acc.creditoPisCofins, s, cteNum, sheetCredPis, resCredPis);

    // Patronal 4%
    const sheetPatronal = (() => {
      if (s.realProfitData?.inssPatronal !== undefined && s.realProfitData.inssPatronal > 0) {
        return s.realProfitData.inssPatronal;
      }
      if ((s as any).inssPatronal !== undefined && Number((s as any).inssPatronal) > 0) {
        return Number((s as any).inssPatronal);
      }
      if (exp.inssPatronal !== undefined && exp.inssPatronal > 0) {
        return exp.inssPatronal;
      }
      if (!isPf) return 0;
      const tollVal = tollPaidSeparately ? 0 : (s.tollValue || 0);
      const baseInss = Math.max(0, freteMotorista - tollVal);
      return baseInss > 0 ? round2(baseInss * 0.04) : 0;
    })();
    const resPatronal = Number(exp.inssPatronal || 0);
    addPair(acc.patronal4, s, cteNum, sheetPatronal, resPatronal);

    // INSS / SEST SENAT (IN 22 PF)
    const sheetInssSest = (() => {
      if (!isPf || freteMotorista <= 0) return 0;
      const tac = calculateTacTaxDeductions(freteMotorista, resPedagio);
      return round2((tac.inss || 0) + (tac.sestSenat || 0));
    })();
    const resInssSest = (() => {
      if (!isPf) return 0;
      const driverVal = exp.driverFreight || Number(s.driverFreightValue || 0);
      const tac = calculateTacTaxDeductions(driverVal, resPedagio);
      return round2((tac.inss || 0) + (tac.sestSenat || 0));
    })();
    addPair(acc.inssSestSenat, s, cteNum, sheetInssSest, resInssSest);

    // VL. CIOT
    const sheetCiot = (() => {
      const isCiotManual = Boolean((s.realProfitData as any)?.isCiotManual);
      const savedCiotFee =
        (s as any).ciotFeeValue ||
        (s.documents as any)?.taxa_ciot ||
        (s.documents as any)?.ciotFeeValue ||
        (s.realProfitData as any)?.ciotFeeValue ||
        (isCiotManual ? (s.realProfitData as any)?.ciot : undefined);
      if (savedCiotFee !== undefined && savedCiotFee !== null && Number(savedCiotFee) > 0) {
        return Number(savedCiotFee);
      }
      const tollVal = tollPaidSeparately ? 0 : (s.tollValue || 0);
      const tacDeds = isPf ? calculateTacTaxDeductions(freteMotorista, tollVal) : null;
      const inssPf = tacDeds?.inss || 0;
      const sestSenatPf = tacDeds?.sestSenat || 0;
      const baseCiotFreight = isPf
        ? Math.max(0, freteMotorista - tollVal - inssPf - sestSenatPf)
        : Math.max(0, freteMotorista - tollVal);
      return baseCiotFreight > 0 ? round2(baseCiotFreight * 0.002) : 0;
    })();
    const resCiot = Number(exp.ciot || 0);
    addPair(acc.valorTaxaCiot, s, cteNum, sheetCiot, resCiot);

    // Custo Financeiro
    const sheetFinCost = (() => {
      const monthlyRate =
        s.financialCostMonthlyRate !== undefined
          ? s.financialCostMonthlyRate
          : cargo?.financialCostMonthlyRate || 0;
      const daysTerm =
        s.financialCostDaysTerm !== undefined ? s.financialCostDaysTerm : cargo?.financialCostDaysTerm || 0;
      const effectiveRate =
        s.financialCostRate !== undefined
          ? s.financialCostRate
          : cargo?.financialCostEffectiveRate !== undefined
          ? cargo.financialCostEffectiveRate
          : (monthlyRate * daysTerm) / 30;
      if (effectiveRate > 0) {
        const fb = s.realProfitData?.companyFreight || exp.companyFreight || freteBrutoLocal || 0;
        if (fb > 0) return round2((fb * effectiveRate) / 100);
      }
      if (s.financialCostValue !== undefined && s.financialCostValue > 0) return s.financialCostValue;
      if (exp.financialCostValue !== undefined && exp.financialCostValue > 0) return exp.financialCostValue;
      return 0;
    })();
    const resFinCost = Number(exp.financialCostValue || s.realProfitData?.financialCost || 0);
    addPair(acc.custoFinanceiro, s, cteNum, sheetFinCost, resFinCost);
  }

  const fields: FinancialParityFieldReport[] = Object.values(acc).map(f => {
    const sv = round2(f.spreadsheetValue);
    const rv = round2(f.resultValue);
    const diff = round2(sv - rv);
    const isDivergent = Math.abs(diff) > TOLERANCE || f.divergentShipments.length > 0;
    return {
      key: f.key,
      spreadsheetColKey: f.spreadsheetColKey,
      label: f.label,
      spreadsheetLabel: f.spreadsheetLabel,
      resultLabel: f.resultLabel,
      spreadsheetValue: sv,
      resultValue: rv,
      diff,
      isDivergent,
      divergentShipments: f.divergentShipments,
    };
  });

  const divergentFields = fields.filter(f => f.isDivergent);
  const divergentColKeys = new Set<string>();
  for (const df of divergentFields) {
    if (df.spreadsheetColKey) divergentColKeys.add(df.spreadsheetColKey);
  }

  return {
    startDate,
    endDate,
    shipmentCount: periodShipments.length,
    isSynced: divergentFields.length === 0,
    divergencesCount: divergentFields.length,
    totalFieldsChecked: fields.length,
    fields,
    divergentColKeys,
  };
}
