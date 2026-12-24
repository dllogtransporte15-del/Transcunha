import type {
  Branch,
  Cargo,
  Client,
  Driver,
  Owner,
  Product,
  Shipment,
  User,
  Vehicle,
} from '../types';
import {
  AnttModality,
  DriverClassification,
  FreightCalculationType,
  OwnerType,
  ShipmentStatus,
  VehicleSetType,
} from '../types';
import type { FarolAtrBasePayload } from '../services/farolAtrService';
import type { StayRecord } from './toolStorage';
import { getShipmentCte, getShipmentCteEmissionDate, isStayForShipment } from '../utils';
import { getBillingBranchByKey } from './billingBranch';

const DAY_MS = 86_400_000;

function dnum(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function parseDateToFarol(value?: string | null): { d: number; t: number } | null {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;

  // DD/MM/YYYY[ HH:MM[:SS]]
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?/.exec(s);
  if (br) {
    let y = Number(br[3]);
    if (y < 100) y += 2000;
    const m = Number(br[2]);
    const day = Number(br[1]);
    const t = br[4] ? Number(br[4]) * 60 + Number(br[5]) : 0;
    if (y >= 2000 && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return { d: dnum(y, m, day), t };
    }
  }

  // YYYY-MM-DD[THH:MM...]
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const day = Number(iso[3]);
    const t = iso[4] ? Number(iso[4]) * 60 + Number(iso[5]) : 0;
    if (y >= 2000 && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      return { d: dnum(y, m, day), t };
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      d: dnum(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()),
      t: parsed.getHours() * 60 + parsed.getMinutes(),
    };
  }

  return null;
}

function parseTimeToMinutes(time?: string | null): number {
  if (!time) return 0;
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time).trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function splitCityUf(raw?: string | null): { city: string; uf: string } {
  const s = String(raw || '').trim();
  if (!s) return { city: '', uf: '' };

  // Formatos comuns: "GOIÂNIA - GO", "GOIÂNIA/GO", "GOIÂNIA, GO", "GOIÂNIA.GO"
  const match = /^(.*?)[\s,\-/.]+([A-Za-z]{2})$/.exec(s);
  if (match) {
    return {
      city: match[1].trim().toUpperCase(),
      uf: match[2].trim().toUpperCase(),
    };
  }
  return { city: s.toUpperCase(), uf: '' };
}

function inferAxles(setType?: VehicleSetType | string): string {
  const s = String(setType || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!s) return '';
  const explicitMatch = s.match(/(\d+)\s*eixos?/);
  if (explicitMatch && explicitMatch[1]) return explicitMatch[1];
  if (s.includes('rodotrem') || s.includes('3x3')) return '9';
  if (s.includes('bitrem 8') || s.includes('bitrem (8') || s.includes('8e')) return '8';
  if (s.includes('bitrem') || s.includes('7e') || s.includes('cavalo 4') || s.includes('carreta 4')) return '7';
  if (s.includes('vanderleia') || s.includes('ls trucada')) return '6';
  if (s.includes('ls simples')) return '5';
  if (s.includes('bitruck')) return '4';
  if (s.includes('truck')) return '3';
  return '';
}

function mapEnquadramento(shipment: Shipment, owner?: Owner): string {
  const mod = String(shipment.anttModality || '').toUpperCase();
  if (mod.includes('TAC') || mod === AnttModality.TAC) return 'TAC';
  if (mod.includes('ETC') || mod === AnttModality.ETC) return 'ETC';
  if (mod.includes('CTC') || mod === AnttModality.CTC) return 'CTC';

  if (shipment.driverFreightType === 'PF') return 'TAC';
  if (shipment.driverFreightType === 'PJ') return 'ETC';

  if (owner?.type === OwnerType.PessoaFisica) return 'TAC';
  if (owner?.type === OwnerType.PessoaJuridica) return 'ETC';

  const doc = String(owner?.cpfCnpj || shipment.anttOwnerIdentifier || '').replace(/\D/g, '');
  if (doc.length === 11) return 'TAC';
  if (doc.length === 14) return 'ETC';
  return 'ETC';
}

function mapCategory(classification?: DriverClassification | string): string {
  const c = String(classification || '').toLowerCase();
  if (c.includes('agregado')) return 'AGREGADO';
  if (c.includes('frota') || c.includes('próprio') || c.includes('proprio')) return 'FROTA';
  return 'TERCEIRO';
}

function mapSituation(status: ShipmentStatus): string {
  switch (status) {
    case ShipmentStatus.Cancelado:
      return 'CANCELADO';
    case ShipmentStatus.Concluido:
    case ShipmentStatus.Entregue:
    case ShipmentStatus.Finalizado:
      return 'AUTORIZADO';
    default:
      return String(status || 'AUTORIZADO').toUpperCase();
  }
}

function computeCompanyFreightTotal(shipment: Shipment, cargo?: Cargo, ton = 0): number {
  if (shipment.isComplementar && Number(shipment.complementarCompanyFreight || 0) > 0) {
    return Number(shipment.complementarCompanyFreight) || 0;
  }

  const calcType = shipment.freightCalculationType || cargo?.freightCalculationType;
  if (calcType === FreightCalculationType.Fixed) {
    const fixed = Number(cargo?.companyFreightTotalFixed || shipment.companyFreightRateSnapshot || 0);
    if (fixed > 0) return fixed;
  }

  const companyRate = Number(shipment.companyFreightRateSnapshot ?? cargo?.companyFreightValuePerTon ?? 0);
  if (companyRate > 0 && ton > 0) {
    return companyRate * ton;
  }

  // Fallback consistente com financialCalculations.ts quando não há tarifa empresa cadastrada
  const driverVal = Number(shipment.driverFreightValue || 0);
  return driverVal > 0 ? driverVal * 1.15 : 0;
}

export interface TranscunhaFarolAtrInput {
  shipments: Shipment[];
  cargos: Cargo[];
  clients: Client[];
  products: Product[];
  drivers: Driver[];
  vehicles: Vehicle[];
  owners: Owner[];
  users: User[];
  branches: Branch[];
  stays?: StayRecord[];
}

/**
 * Converte os dados reais do sistema Transcunha (embarques, cargas, faturamento,
 * clientes, motoristas, veículos e estadias) para o formato de linhas do Farol ATR.
 */
export function buildTranscunhaFarolAtrPayload(input: TranscunhaFarolAtrInput): FarolAtrBasePayload {
  const {
    shipments,
    cargos,
    clients,
    products,
    drivers,
    vehicles,
    owners,
    users,
    branches,
    stays = [],
  } = input;

  const cargoMap = new Map(cargos.map(c => [c.id, c]));
  const clientMap = new Map(clients.map(c => [c.id, c]));
  const productMap = new Map(products.map(p => [p.id, p]));
  const driverMap = new Map(drivers.map(d => [d.id, d]));
  const ownerMap = new Map(owners.map(o => [o.id, o]));
  const userMap = new Map(users.map(u => [u.id, u]));
  const branchMap = new Map(branches.map(b => [b.id, b]));
  const vehicleByPlate = new Map(
    vehicles.map(v => [String(v.plate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase(), v])
  );

  const rows: any[] = [];

  for (const s of shipments) {
    if (s.status === ShipmentStatus.Cancelado) continue;

    const cargo = cargoMap.get(s.cargoId);
    const client = cargo ? clientMap.get(cargo.clientId) : undefined;
    const product = cargo ? productMap.get(cargo.productId) : undefined;
    const driver = s.driverId ? driverMap.get(s.driverId) : undefined;
    const cleanPlate = String(s.horsePlate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const vehicle = vehicleByPlate.get(cleanPlate);
    const owner = (vehicle?.ownerId ? ownerMap.get(vehicle.ownerId) : undefined)
      || (driver?.ownerId ? ownerMap.get(driver.ownerId) : undefined);
    const operatorUser =
      (s.embarcadorId ? userMap.get(s.embarcadorId) : undefined) ||
      (s.createdById ? userMap.get(s.createdById) : undefined) ||
      (Array.isArray(s.history) && s.history[0]?.userId ? userMap.get(s.history[0].userId) : undefined);
    const branch = branchMap.get(s.branchId || cargo?.branchId || '');

    // Peso (prioriza peso carregado/descarregado real quando disponível, senão shipmentTonnage)
    const ton = Number(s.loadedTonnage || s.shipmentTonnage || 0);
    const kg = Math.round(ton * 1000);

    // Datas: emissão CT-e / criação OC e embarque agendado
    const cteDateRaw = getShipmentCteEmissionDate(s);
    const deObj = parseDateToFarol(cteDateRaw)
      || parseDateToFarol(s.createdAt)
      || parseDateToFarol(s.scheduledDate);
    const dbObj = parseDateToFarol(s.scheduledDate) || deObj;

    const de = deObj?.d || 0;
    const dem = deObj?.t || parseTimeToMinutes(s.scheduledTime);
    const db = dbObj?.d || de;

    if (!de && !db) continue;

    // Valores financeiros (mesma base de cálculo de utils/financialCalculations.ts)
    const sStays = stays.filter(st => isStayForShipment(st, s));
    const demurrageRevenue = sStays.reduce((acc, st: any) => acc + (Number(st.approvedValue ?? st.approved_value) || 0), 0);
    const demurrageDriverPaid = sStays.reduce((acc, st: any) => acc + (Number(st.driverPaidValue ?? st.driver_paid_value) || 0), 0);

    const companyBase = computeCompanyFreightTotal(s, cargo, ton);
    const fe = Number((companyBase + demurrageRevenue).toFixed(2));
    const fp = fe; // vl_base_empresa (base de faturamento usada em PGAV, Período, Ano, Resultado e DRE)

    const driverExtra = Array.isArray(s.driverExtraPayments)
      ? s.driverExtraPayments.reduce((acc, p) => acc + (Number(p.amount) || 0), 0)
      : Number(s.driverExtraPaymentsTotal || 0);
    const baseDriverFreight = s.isComplementar && Number(s.complementarDriverFreight || 0) > 0
      ? Number(s.complementarDriverFreight) || 0
      : Number(s.driverFreightValue || 0);
    const fm = Number((baseDriverFreight + Math.max(driverExtra, demurrageDriverPaid)).toFixed(2));
    const toll = Number(s.tollValue || 0);
    const fpm = Number((fm + toll).toFixed(2));

    const icms = Number(
      s.icmsValue ?? (cargo?.icmsPercentage ? (companyBase * cargo.icmsPercentage) / 100 : 0)
    ) || 0;
    const rs = Number((fe - fpm - icms).toFixed(2));
    const pr = fe > 0 ? Number((rs / fe).toFixed(6)) : 0;

    // Origem e destino
    const originParsed = splitCityUf(cargo?.origin);
    const destParsed = splitCityUf(cargo?.destination);

    // Enquadramento, categoria e identificação
    const enq = mapEnquadramento(s, owner);
    const cat = mapCategory(vehicle?.classification || driver?.classification);
    const clientName = (client?.name || 'SEM CLIENTE').trim().toUpperCase();
    const prodName = (product?.name || 'GRÃOS / GERAL').trim().toUpperCase();
    const embarcadorName = (
      operatorUser?.name ||
      (s.embarcadorId && !s.embarcadorId.startsWith('USR-') ? s.embarcadorId : '') ||
      'OPERADOR NÃO IDENTIFICADO'
    ).trim().toUpperCase();
    const cteNum = getShipmentCte(s) || s.complementarCteNumber || '';

    rows.push({
      o: String(s.orderId || s.id || ''),
      u: embarcadorName,
      de,
      dem,
      db,
      fe,
      fm,
      fpm,
      pr,
      rs,
      kg,
      enq,
      tom: clientName,
      pag: clientName,
      cat,
      eix: inferAxles(s.vehicleSetType || vehicle?.setType),
      uf: originParsed.uf,
      prod: prodName.replace(/^SORGO\s*\/\s*DERIVADOS$/i, 'SORGO'),
      own: String(s.ownerName || owner?.name || '').trim().toUpperCase(),
      pl: cleanPlate,
      sit: mapSituation(s.status),
      tipo: s.isComplementar ? 'COMPLEMENTAR' : 'NORMAL',
      ctrc: String(cteNum || ''),
      cori: originParsed.city,
      cdes: destParsed.city,
      ufd: destParsed.uf,
      dest: (s.isExport || cargo?.isExport) ? 'EXPORTACAO' : 'MERCADO INTERNO',
      fp,
      km: 0,
      plc: String(s.trailer1Plate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase(),
      plc2: String(s.trailer2Plate || '').replace(/[^A-Z0-9]/gi, '').toUpperCase(),
      prop: cat,
      srv: 'TRANSPORTE RODOVIARIO',
      tcg: String(cargo?.type || 'SPOT').toUpperCase(),
      fil: String(getBillingBranchByKey(cargo?.billingBranchKey)?.unitName || branch?.name || 'MATRIZ').trim().toUpperCase(),
      mot: String(s.driverName || driver?.name || '').trim().toUpperCase(),
      sin: s.isIcmsExempt ? 'ISENTO' : 'TRIBUTADO',
    });
  }

  // Ordena por dt_emissao_oc desc (mais recente primeiro, igual ao Power Query do Farol ATR)
  rows.sort((a, b) => (b.de * 1440 + b.dem) - (a.de * 1440 + a.dem));

  const now = new Date();
  return {
    rows,
    stamp: {
      d: dnum(now.getFullYear(), now.getMonth() + 1, now.getDate()),
      t: now.getHours() * 60 + now.getMinutes(),
    },
    src: `SISTEMA TRANSCUNHA (${rows.length} EMBARQUES)`,
    updatedAt: now.toISOString(),
  };
}
