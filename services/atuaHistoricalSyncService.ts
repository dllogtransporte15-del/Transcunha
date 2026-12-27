import { supabase } from '../supabase';
import {
  CargoStatus,
  CargoType,
  FreightCalculationType,
  PaymentMethod,
  ProductUnit,
  ShipmentStatus,
  VehicleBodyType,
  type Branch,
  type Cargo,
  type Client,
  type Product,
  type Shipment,
} from '../types';
import type { AtuaCtrcDetailedRow } from '../utils/atuaHistoricalExcelParsers';

export interface AtuaHistoricalSyncSummary {
  clientsCreated: number;
  productsCreated: number;
  cargosUpserted: number;
  shipmentsCreated: number;
  shipmentsUpdated: number;
  skippedExistingNonAtua: number;
  totalCompanyFreight: number;
  totalDriverFreight: number;
  totalTonnage: number;
  errors: string[];
}

function normalizeNameKey(raw?: string): string {
  return String(raw || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function onlyDigits(raw?: string): string {
  return String(raw || '').replace(/\D/g, '');
}

function simpleStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(6, '0');
}

function resolveBranchId(
  billingBranchKey: 'matriz' | 'sp' | 'go' | 'pr',
  branches: Branch[]
): string | null {
  const byHint = (pred: (txt: string, st: string) => boolean) =>
    branches.find(b => {
      const txt = normalizeNameKey(`${b.name} ${b.city}`);
      const st = String(b.state || '').toUpperCase();
      return pred(txt, st);
    })?.id;

  if (billingBranchKey === 'sp') {
    return byHint((t, st) => st === 'SP' || t.includes('SP') || t.includes('SAO PAULO')) || 'FIL-011';
  }
  if (billingBranchKey === 'go') {
    return byHint((t, st) => st === 'GO' || t.includes('GOIAS') || t.includes('GOAIS') || t.includes('CATALAO')) || 'FIL-012';
  }
  if (billingBranchKey === 'pr') {
    return byHint((t, st) => st === 'PR' || t.includes('PR') || t.includes('PARANA') || t.includes('CAMBARA')) || 'FIL-013';
  }
  return byHint((t, st) => t.includes('MATRIZ') || st === 'MG') || 'FIL-010';
}

function extractShortFantasyName(razao: string): string {
  const clean = String(razao || '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return clean;
  return words.slice(0, 3).join(' ');
}

/**
 * Sincroniza um lote de registros `ctrc_detalhado` do Atua no Supabase:
 * 1. Reaproveita clientes existentes (CNPJ exato, raiz 8 dígitos, ou nome normalizado) e cria apenas os ausentes.
 * 2. Reaproveita produtos existentes e cria apenas os ausentes.
 * 3. Agrupa CT-es em Cargas históricas fechadas (`ATUA-CRG-...`, status `Fechada`).
 * 4. Faz upsert idempotente de cada CT-e como Embarque `Finalizado` (`ATUA-CTRC-${cdCtrc}`) com metadados fiscais completos.
 */
export async function syncAtuaCtrcDetailedToSupabase(params: {
  rows: AtuaCtrcDetailedRow[];
  existingClients: Client[];
  existingProducts: Product[];
  existingCargos: Cargo[];
  existingShipments: Shipment[];
  branches: Branch[];
  currentUserId: string;
  onProgress?: (stage: string, done: number, total: number) => void;
}): Promise<AtuaHistoricalSyncSummary> {
  const {
    rows,
    existingClients,
    existingProducts,
    existingCargos,
    existingShipments,
    branches,
    currentUserId,
    onProgress,
  } = params;

  const summary: AtuaHistoricalSyncSummary = {
    clientsCreated: 0,
    productsCreated: 0,
    cargosUpserted: 0,
    shipmentsCreated: 0,
    shipmentsUpdated: 0,
    skippedExistingNonAtua: 0,
    totalCompanyFreight: 0,
    totalDriverFreight: 0,
    totalTonnage: 0,
    errors: [],
  };

  if (!rows || rows.length === 0) return summary;

  // 1. Índices de Clientes existentes
  const clientByExactCnpj = new Map<string, Client>();
  const clientByRootCnpj = new Map<string, Client>();
  const clientByNormName = new Map<string, Client>();
  let maxClientNum = 100;

  for (const cl of existingClients) {
    const m = String(cl.id || '').match(/CLI-(\d+)/i);
    if (m) maxClientNum = Math.max(maxClientNum, parseInt(m[1], 10));
    const digits = onlyDigits(cl.cnpj);
    if (digits) {
      clientByExactCnpj.set(digits, cl);
      if (digits.length === 14 && !clientByRootCnpj.has(digits.slice(0, 8))) {
        clientByRootCnpj.set(digits.slice(0, 8), cl);
      }
    }
    if (Array.isArray(cl.secondaryCnpjs)) {
      for (const b of cl.secondaryCnpjs) {
        const bd = onlyDigits(b.cnpj);
        if (bd && !clientByExactCnpj.has(bd)) clientByExactCnpj.set(bd, cl);
      }
    }
    const nRazao = normalizeNameKey(cl.razaoSocial);
    const nFant = normalizeNameKey(cl.nomeFantasia);
    if (nRazao) clientByNormName.set(nRazao, cl);
    if (nFant) clientByNormName.set(nFant, cl);
  }

  const newClientsPayloads: any[] = [];
  const resolveOrQueueClient = (row: AtuaCtrcDetailedRow): string => {
    const digits = onlyDigits(row.payerCnpjCpf);
    const normName = normalizeNameKey(row.payerName);

    if (digits && clientByExactCnpj.has(digits)) return clientByExactCnpj.get(digits)!.id;
    if (digits.length === 14 && clientByRootCnpj.has(digits.slice(0, 8))) {
      return clientByRootCnpj.get(digits.slice(0, 8))!.id;
    }
    if (normName && clientByNormName.has(normName)) return clientByNormName.get(normName)!.id;

    // Cria novo cliente
    maxClientNum++;
    const newId = `CLI-${maxClientNum}`;
    const newClient: Client = {
      id: newId,
      razaoSocial: row.payerName || 'CLIENTE ATUA',
      nomeFantasia: extractShortFantasyName(row.payerName || 'CLIENTE ATUA'),
      cnpj: row.payerCnpjCpf || '',
      phone: '',
      email: '',
      address: '',
      city: row.payerCity || '',
      state: row.payerUf || '',
      paymentMethod: PaymentMethod.Boleto,
      paymentTerm: 30,
      requiresExternalOrder: false,
      requiresScheduling: false,
    };

    if (digits) {
      clientByExactCnpj.set(digits, newClient);
      if (digits.length === 14) clientByRootCnpj.set(digits.slice(0, 8), newClient);
    }
    if (normName) clientByNormName.set(normName, newClient);

    newClientsPayloads.push({
      id: newClient.id,
      razao_social: newClient.razaoSocial,
      nome_fantasia: newClient.nomeFantasia,
      cnpj: newClient.cnpj,
      phone: newClient.phone,
      email: newClient.email,
      address: newClient.address,
      city: newClient.city,
      state: newClient.state,
      payment_method: newClient.paymentMethod,
      payment_term: newClient.paymentTerm,
      requires_external_order: false,
      requires_scheduling: false,
    });
    return newId;
  };

  // 2. Índices de Produtos existentes
  const productByNormName = new Map<string, Product>();
  let maxProdNum = 100;
  for (const p of existingProducts) {
    const m = String(p.id || '').match(/PRD-(\d+)/i);
    if (m) maxProdNum = Math.max(maxProdNum, parseInt(m[1], 10));
    const n = normalizeNameKey(p.name);
    if (n) productByNormName.set(n, p);
  }

  const newProductsPayloads: any[] = [];
  const resolveOrQueueProduct = (productName: string): string => {
    const norm = normalizeNameKey(productName) || 'CARGA GERAL';
    if (productByNormName.has(norm)) return productByNormName.get(norm)!.id;

    maxProdNum++;
    const newId = `PRD-${String(maxProdNum).padStart(3, '0')}`;
    const newProd: Product = {
      id: newId,
      name: productName.trim() || 'CARGA GERAL',
      unit: ProductUnit.Tonelada,
      requiresRiskManagement: false,
    };
    productByNormName.set(norm, newProd);
    newProductsPayloads.push({
      id: newProd.id,
      name: newProd.name,
      unit: newProd.unit,
      requires_risk_management: false,
    });
    return newId;
  };

  // 3. Agrupar CT-es em Cargas Históricas Fechadas (`ATUA-CRG-...`)
  let maxCargoSeq = existingCargos.reduce((max, c) => {
    const seq = Number(c.sequenceId || 0);
    return seq > 0 && seq < 900000 ? Math.max(max, seq) : max;
  }, 356);

  const existingAtuaCargoById = new Map<string, Cargo>();
  for (const c of existingCargos) {
    if (String(c.id || '').startsWith('ATUA-CRG-')) {
      existingAtuaCargoById.set(c.id, c);
    }
  }

  // Índice de embarques existentes para evitar duplicidade com embarques já criados manualmente
  const existingShipmentIds = new Set(existingShipments.map(s => s.id));
  const existingNonAtuaByKey = new Set<string>();
  for (const s of existingShipments) {
    if (String(s.id || '').startsWith('ATUA-CTRC-')) continue;
    const cte = String(s.cteNumber || (s.documents as any)?.cte_number || '').replace(/\D/g, '').replace(/^0+/, '');
    const key = String((s.documents as any)?.cte_access_key || '').replace(/\D/g, '');
    if (key.length === 44) existingNonAtuaByKey.add(`key:${key}`);
    if (cte && s.branchId) existingNonAtuaByKey.add(`br:${s.branchId}:${cte}`);
  }

  interface CargoGroupAcc {
    id: string;
    sequenceId: number;
    clientId: string;
    clientCnpj: string;
    productId: string;
    origin: string;
    destination: string;
    billingBranchKey: 'matriz' | 'sp' | 'go' | 'pr';
    branchId: string | null;
    totalVolume: number;
    companyFreightSum: number;
    driverFreightSum: number;
    hasIcms: boolean;
    icmsPctSum: number;
    icmsCount: number;
    minCreatedAt: string;
    rows: AtuaCtrcDetailedRow[];
  }

  const cargoGroups = new Map<string, CargoGroupAcc>();

  for (const row of rows) {
    const branchId = resolveBranchId(row.billingBranchKey, branches);
    if (
      (row.accessKey.length === 44 && existingNonAtuaByKey.has(`key:${row.accessKey}`)) ||
      (branchId && existingNonAtuaByKey.has(`br:${branchId}:${row.nrCtrc}`))
    ) {
      summary.skippedExistingNonAtua++;
      continue;
    }

    const clientId = resolveOrQueueClient(row);
    const productId = resolveOrQueueProduct(row.productName);
    const groupKey = `${clientId}|${productId}|${normalizeNameKey(row.origin)}|${normalizeNameKey(row.destination)}|${row.billingBranchKey}`;
    const cargoId = `ATUA-CRG-${simpleStableHash(groupKey)}`;

    let grp = cargoGroups.get(cargoId);
    if (!grp) {
      const existingCargo = existingAtuaCargoById.get(cargoId);
      const seqId = existingCargo?.sequenceId || ++maxCargoSeq;
      grp = {
        id: cargoId,
        sequenceId: seqId,
        clientId,
        clientCnpj: row.payerCnpjCpf,
        productId,
        origin: row.origin,
        destination: row.destination,
        billingBranchKey: row.billingBranchKey,
        branchId,
        totalVolume: 0,
        companyFreightSum: 0,
        driverFreightSum: 0,
        hasIcms: false,
        icmsPctSum: 0,
        icmsCount: 0,
        minCreatedAt: row.emissionIso,
        rows: [],
      };
      cargoGroups.set(cargoId, grp);
    }

    grp.rows.push(row);
    grp.totalVolume += row.weightTon;
    grp.companyFreightSum += row.companyFreight;
    grp.driverFreightSum += row.driverFreight;
    if (row.icmsValue > 0 && row.companyFreight > 0) {
      grp.hasIcms = true;
      grp.icmsPctSum += (row.icmsValue / row.companyFreight) * 100;
      grp.icmsCount++;
    }
    if (row.emissionIso && (!grp.minCreatedAt || row.emissionIso < grp.minCreatedAt)) {
      grp.minCreatedAt = row.emissionIso;
    }
  }

  // Persistir novos clientes
  onProgress?.('Sincronizando clientes...', 0, newClientsPayloads.length);
  if (newClientsPayloads.length > 0) {
    const { error } = await supabase.from('clients').upsert(newClientsPayloads, { onConflict: 'id' });
    if (error) {
      summary.errors.push(`Erro ao salvar clientes: ${error.message}`);
      throw error;
    }
    summary.clientsCreated = newClientsPayloads.length;
  }

  // Persistir novos produtos
  onProgress?.('Sincronizando produtos...', 0, newProductsPayloads.length);
  if (newProductsPayloads.length > 0) {
    const { error } = await supabase.from('products').upsert(newProductsPayloads, { onConflict: 'id' });
    if (error) {
      summary.errors.push(`Erro ao salvar produtos: ${error.message}`);
      throw error;
    }
    summary.productsCreated = newProductsPayloads.length;
  }

  // Persistir Cargas históricas fechadas em lotes
  const cargoPayloads: any[] = [];
  for (const grp of cargoGroups.values()) {
    const avgCompRate = grp.totalVolume > 0 ? Number((grp.companyFreightSum / grp.totalVolume).toFixed(2)) : 0;
    const avgDrvRate = grp.totalVolume > 0 ? Number((grp.driverFreightSum / grp.totalVolume).toFixed(2)) : 0;
    const avgIcmsPct = grp.icmsCount > 0 ? Math.round(grp.icmsPctSum / grp.icmsCount) : 0;
    const vol = Number(grp.totalVolume.toFixed(3));
    const historyMeta = [
      {
        id: 'log_atua_hist_init',
        userId: currentUserId,
        timestamp: grp.minCreatedAt,
        description: `Carga histórica fechada sincronizada do relatório Atua CTRC Detalhado (${grp.rows.length} CT-e(s)).`,
      },
      {
        id: 'meta_billing_branch_key',
        userId: 'system',
        timestamp: new Date().toISOString(),
        description: grp.billingBranchKey,
      },
      ...(grp.clientCnpj
        ? [{
            id: 'meta_client_cnpj',
            userId: 'system',
            timestamp: new Date().toISOString(),
            description: grp.clientCnpj,
          }]
        : []),
    ];

    cargoPayloads.push({
      id: grp.id,
      sequence_id: grp.sequenceId,
      client_id: grp.clientId,
      product_id: grp.productId,
      origin: grp.origin,
      origin_location: grp.origin,
      destination: grp.destination,
      destination_location: grp.destination,
      total_volume: vol > 0 ? vol : 1,
      scheduled_volume: vol > 0 ? vol : 1,
      loaded_volume: vol,
      company_freight_value_per_ton: avgCompRate,
      driver_freight_value_per_ton: avgDrvRate,
      has_icms: grp.hasIcms,
      icms_percentage: avgIcmsPct,
      requires_scheduling: false,
      type: CargoType.Spot,
      status: CargoStatus.Fechada,
      created_at: grp.minCreatedAt,
      created_by_id: currentUserId,
      history: historyMeta,
      observations: `Importação Histórica Atua (CTRC Detalhado) — ${grp.rows.length} CT-e(s).`,
      attachments: [],
      branch_id: grp.branchId,
    });
  }

  onProgress?.('Sincronizando cargas históricas...', 0, cargoPayloads.length);
  const BATCH_SIZE = 50;
  for (let i = 0; i < cargoPayloads.length; i += BATCH_SIZE) {
    const chunk = cargoPayloads.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from('cargos').upsert(chunk, { onConflict: 'id' });
    if (error) {
      summary.errors.push(`Erro ao salvar lote de cargas (${i}): ${error.message}`);
      throw error;
    }
    summary.cargosUpserted += chunk.length;
    onProgress?.('Sincronizando cargas históricas...', summary.cargosUpserted, cargoPayloads.length);
  }

  // 4. Montar e persistir Embarques históricos (`ATUA-CTRC-${cdCtrc}`)
  const shipmentPayloads: any[] = [];
  for (const grp of cargoGroups.values()) {
    for (const row of grp.rows) {
      const shipmentId = `ATUA-CTRC-${row.cdCtrc}`;
      const isUpdate = existingShipmentIds.has(shipmentId);
      const isIcmsExempt = row.icmsValue <= 0;
      const useFixedFreight = row.isComplementar || row.weightTon <= 0;
      const effectiveToll = row.tollDriver > 0 ? row.tollDriver : (row.tollCtrc > 0 ? row.tollCtrc : 0);
      const freteLiquido = Math.max(0, row.companyFreight - row.icmsValue);
      const freightDiff = Number((freteLiquido - row.driverFreight).toFixed(2));
      const freightDiffPct = freteLiquido > 0 ? Number(((freightDiff / freteLiquido) * 100).toFixed(2)) : 0;
      const balanceVal = Math.max(0, Number((row.driverFreight - row.advanceValue).toFixed(2)));

      const realProfitData = {
        companyFreight: row.companyFreight,
        driverFreight: row.driverFreight,
        freightDifference: freightDiff,
        freightDifferenceMarginPercent: freightDiffPct,
        totalExpenses: Number((row.icmsValue + Math.max(0, row.federalTaxValue)).toFixed(2)),
        netProfit: Number((freightDiff - Math.max(0, row.federalTaxValue)).toFixed(2)),
        profitMarginPercent: row.companyFreight > 0
          ? Number((((freightDiff - Math.max(0, row.federalTaxValue)) / row.companyFreight) * 100).toFixed(2))
          : 0,
        expenseItems: [],
        toll: effectiveToll,
        icmsDifference: row.icmsValue,
        isIcmsExempt,
        invoiceValue: row.nfeValue,
        processedAt: row.emissionIso,
      };

      const docs = {
        atua_historical_import: true,
        atua_cd_ctrc: row.cdCtrc,
        atua_filial: row.filialName,
        atua_tipo: row.tipo,
        cte_number: row.nrCtrc,
        cte_emission_date: row.emissionDateTimePtBr,
        cte_access_key: row.accessKey || null,
        cte_issuer_cnpj: row.issuerCnpj,
        cte_tomador: row.payerName,
        cte_tomador_cnpj: row.payerCnpjCpf || null,
        cte_remetente: row.senderName || null,
        cte_destinatario: row.recipientName || null,
        uf_origem: row.originUf || null,
        nfe_number: row.nfeNumber || null,
        nfe_value: row.nfeValue || null,
        valor_mercadoria: row.nfeValue || null,
        ciot_number: row.ciotNumber || null,
        ciot: row.ciotNumber || null,
        owner_name: row.ownerName || null,
        antt_modality: row.anttModality,
        driver_freight_type: row.driverFreightType,
        freight_calculation_type: useFixedFreight ? FreightCalculationType.Fixed : FreightCalculationType.PerTon,
        is_icms_exempt: isIcmsExempt,
        icms_value: row.icmsValue,
        is_complementar: row.isComplementar,
        complementar_cte_number: row.isComplementar ? row.nrCtrc : null,
        real_profit_data: realProfitData,
      };

      const statusHistory = [
        {
          status: ShipmentStatus.Finalizado,
          timestamp: row.emissionIso,
          userId: currentUserId,
        },
      ];

      const history = [
        {
          id: `log_atua_ctrc_${row.cdCtrc}`,
          userId: currentUserId,
          timestamp: row.emissionIso,
          description: `Embarque histórico importado do relatório Atua CTRC Detalhado (CT-e ${row.nrCtrc} • ${row.filialName} • Emissão ${row.emissionDateTimePtBr}).`,
        },
      ];

      shipmentPayloads.push({
        id: shipmentId,
        order_id: `ord_ATUA-${row.cdCtrc}`,
        cargo_id: grp.id,
        driver_name: row.driverName,
        driver_contact: null,
        driver_cpf: row.driverCpf || null,
        embarcador_id: currentUserId,
        horse_plate: row.horsePlate || '-',
        trailer1_plate: row.trailer1Plate || null,
        trailer2_plate: row.trailer2Plate || null,
        trailer3_plate: row.trailer3Plate || null,
        shipment_tonnage: row.weightTon,
        unloaded_tonnage: row.weightTon,
        driver_freight_value: row.driverFreight,
        status: ShipmentStatus.Finalizado,
        scheduled_date: row.emissionDateYmd,
        scheduled_time: row.emissionDateTimePtBr.split(' ')[1] || '08:00',
        arrival_time: row.arrivalDateYmd ? `${row.arrivalDateYmd}T12:00:00.000Z` : null,
        documents: docs,
        history,
        created_at: row.emissionIso,
        created_by_id: currentUserId,
        status_history: statusHistory,
        antt_owner_identifier: row.ownerCpfCnpj || null,
        advance_percentage: row.advancePercentage ?? null,
        advance_value: row.advanceValue || null,
        toll_value: effectiveToll > 0 && effectiveToll <= 25000 ? effectiveToll : 0,
        company_freight_rate_snapshot: row.companyRatePerTon || null,
        driver_freight_rate_snapshot: row.driverFreight > 0 ? (row.driverRatePerTon || null) : 0,
        driver_freight_type: row.driverFreightType,
        route: `${row.origin} -> ${row.destination}`,
        balance_to_receive_value: balanceVal,
        net_balance_value: balanceVal,
        branch_id: grp.branchId,
        vehicle_set_type: row.vehicleSetType,
        vehicle_body_type: VehicleBodyType.Graneleiro,
      });

      if (isUpdate) summary.shipmentsUpdated++;
      else summary.shipmentsCreated++;
      summary.totalCompanyFreight += row.companyFreight;
      summary.totalDriverFreight += row.driverFreight;
      summary.totalTonnage += row.weightTon;
    }
  }

  onProgress?.('Sincronizando embarques históricos...', 0, shipmentPayloads.length);
  let doneShips = 0;
  for (let i = 0; i < shipmentPayloads.length; i += BATCH_SIZE) {
    const chunk = shipmentPayloads.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from('shipments').upsert(chunk, { onConflict: 'id' });
    if (error) {
      summary.errors.push(`Erro ao salvar lote de embarques (${i}): ${error.message}`);
      throw error;
    }
    doneShips += chunk.length;
    onProgress?.('Sincronizando embarques históricos...', doneShips, shipmentPayloads.length);
  }

  summary.totalCompanyFreight = Number(summary.totalCompanyFreight.toFixed(2));
  summary.totalDriverFreight = Number(summary.totalDriverFreight.toFixed(2));
  summary.totalTonnage = Number(summary.totalTonnage.toFixed(3));

  return summary;
}
