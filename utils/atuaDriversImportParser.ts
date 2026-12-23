import * as XLSX from 'xlsx';
import {
  DriverClassification,
  ShipmentStatus,
  VehicleBodyType,
  VehicleSetType,
  type Driver,
  type Shipment,
  type Vehicle,
} from '../types';
import { normalizeCpfDigits } from '../services/driverExtendedProfileService';

export interface ParsedAtuaDriverRow {
  rowNumber: number;
  codigoAtua?: string;
  name: string;
  cpfDigits: string;
  cpfFormatted: string;
  cnh: string;
  cnhCategory?: string;
  cnhDocumentNumber?: string;
  cnhFirstDate?: string;
  cnhIssueDate?: string;
  cnhExpirationDate?: string;
  cnhRenach?: string;
  cnhSecurityCode?: string;
  rg?: string;
  rgIssuer?: string;
  rgState?: string;
  rgIssueDate?: string;
  inss?: string;
  birthDate?: string;
  birthplace?: string;
  motherName?: string;
  fatherName?: string;
  phone: string;
  isWhatsapp?: boolean;
  secondaryPhone?: string;
  secondaryIsWhatsapp?: boolean;
  address?: string;
  addressComplement?: string;
  neighborhood?: string;
  cep?: string;
  city?: string;
  state?: string;
  atuaCityCode?: string;
  atuaStateCode?: string;
  vehiclePlate?: string;
  vehicleBrand?: string;
  vehicleModel?: string;
  vehicleAxles?: number;
  vehicleTypeLabel?: string;
  ownerVehicleRelation?: string;
  ownerAtuaCode?: string;
  ownerName?: string;
  classification: DriverClassification;
  atuaSituation?: string;
  atuaRiskStatus?: string;
  atuaDataExpiry?: string;
  atuaUpdatedAt?: string;
  atuaRegisteredBy?: string;
  atuaUpdatedBy?: string;
  warnings: string[];
}

export interface AtuaDriversParseResult {
  fileName: string;
  sheetName: string;
  totalDataRows: number;
  rows: ParsedAtuaDriverRow[];
  skippedInvalidCpf: number;
  duplicateCpfsMerged: number;
  stats: {
    withPlate: number;
    withAddress: number;
    withPhone: number;
    withOwner: number;
    riskEnabled: number;
    riskExpired: number;
  };
}

export interface DriverTripSummary {
  shipments: Shipment[];
  tripCount: number;
  totalTonnage: number;
  totalDriverFreight: number;
  lastTripDate?: string;
  lastVehiclePlate?: string;
  lastVehicleSetType?: string;
  lastVehicleBodyType?: string;
  usedPlates: string[];
  usedSetTypes: string[];
  usedBodyTypes: string[];
}

const cleanStr = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
};

export const normalizeNameKey = (name?: string | null): string => {
  if (!name) return '';
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export const normalizePlateKey = (plate?: string | null): string => {
  if (!plate) return '';
  return String(plate)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
};

export const formatCpfDisplay = (digits: string): string => {
  const clean = normalizeCpfDigits(digits);
  if (clean.length !== 11) return clean;
  return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6, 9)}-${clean.slice(9, 11)}`;
};

export const formatCepDisplay = (val: unknown): string | undefined => {
  const digits = cleanStr(val).replace(/\D/g, '');
  if (!digits || digits.length < 7 || digits.length > 8) return undefined;
  const padded = digits.padStart(8, '0');
  if (/^0+$/.test(padded)) return undefined;
  return `${padded.slice(0, 5)}-${padded.slice(5, 8)}`;
};

export const formatPhoneDisplay = (val: unknown): string => {
  const raw = cleanStr(val);
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return raw;
};

export const parseAtuaBoolean = (val: unknown): boolean | undefined => {
  const s = cleanStr(val).toUpperCase();
  if (!s) return undefined;
  if (s === 'SIM' || s === 'S' || s === 'TRUE' || s === '1') return true;
  if (s === 'NAO' || s === 'NÃO' || s === 'N' || s === 'FALSE' || s === '0') return false;
  return undefined;
};

export const parseExcelOrBrDate = (val: unknown): string | undefined => {
  if (val === null || val === undefined || val === '') return undefined;

  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof val === 'number' && Number.isFinite(val) && val > 1000 && val < 90000) {
    try {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed && parsed.y >= 1900 && parsed.y <= 2100) {
        return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    } catch {
      // fallback manual epoch
    }
    const utcDays = Math.floor(val - 25569);
    const date = new Date(utcDays * 86400 * 1000);
    if (!isNaN(date.getTime())) {
      const y = date.getUTCFullYear();
      const m = String(date.getUTCMonth() + 1).padStart(2, '0');
      const d = String(date.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  const s = cleanStr(val);
  if (!s) return undefined;

  // YYYY-MM-DD (com ou sem hora)
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // DD/MM/YYYY (com ou sem hora)
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }

  // Número serial vindo como string (ex: "33716")
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 1000 && num < 90000) {
      return parseExcelOrBrDate(num);
    }
  }

  return undefined;
};

const sanitizePersonRelationName = (val: unknown): string | undefined => {
  const s = cleanStr(val);
  if (!s) return undefined;
  const upper = s.toUpperCase();
  const junkTokens = [
    'ASSINATURA DO PORTADOR',
    'ASSINATURA',
    'PERMISSAO',
    'PERMISSÃO',
    'VALIDA EM TODO',
    'TERRITORIO NACIONAL',
    'REPÚBLICA FEDERATIVA',
    'REPUBLICA FEDERATIVA',
    'OBSERVACOES',
    'OBSERVAÇÕES',
  ];
  if (junkTokens.some(t => upper.includes(t))) return undefined;
  const lettersCount = (s.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  if (lettersCount < 4) return undefined;
  return s;
};

const sanitizeBirthDate = (isoDate?: string): string | undefined => {
  if (!isoDate) return undefined;
  const year = parseInt(isoDate.slice(0, 4), 10);
  const currentYear = new Date().getFullYear();
  // Motorista habilitado tem pelo menos 18 anos (margem segura 16) e nascido após 1920
  if (isNaN(year) || year < 1920 || year > currentYear - 16) {
    return undefined;
  }
  return isoDate;
};

export const deriveVehicleTypeLabel = (
  brand?: string,
  model?: string,
  axles?: number
): string | undefined => {
  const m = (model || '').toUpperCase();
  const b = (brand || '').toUpperCase();
  if (!m && !b && !axles) return undefined;

  let traction = '';
  if (/8\s*X\s*4/.test(m)) traction = '8x4';
  else if (/8\s*X\s*2/.test(m)) traction = '8x2';
  else if (/6\s*X\s*4/.test(m)) traction = '6x4';
  else if (/6\s*X\s*2/.test(m)) traction = '6x2';
  else if (/4\s*X\s*2/.test(m)) traction = '4x2';

  let base = 'Cavalo Mecânico';
  if (/BITRUCK|BI-TRUCK|8X2|8X4/.test(m) || axles === 4) {
    base = traction ? `Cavalo/Caminhão ${traction}` : 'Bitruck / 4 Eixos';
  } else if (/TRUCK|TOCO/.test(m)) {
    base = 'Caminhão Truck';
  } else if (traction) {
    base = `Cavalo ${traction}`;
  } else if (axles === 2) {
    base = 'Cavalo 4x2 / Toco';
  } else if (axles === 3) {
    base = 'Cavalo Trucado';
  }

  const axleSuffix = axles ? ` (${axles} eixos)` : '';
  return `${base}${axleSuffix}`;
};

export const inferVehicleSetFromModelOrAxles = (
  model?: string,
  axles?: number
): VehicleSetType | undefined => {
  const m = (model || '').toUpperCase();
  if (/BITRUCK|BI-TRUCK|8\s*X\s*2|8\s*X\s*4/.test(m)) return VehicleSetType.Bitruck;
  if (axles === 4) return VehicleSetType.Cavalo4e;
  if (/6\s*X\s*4/.test(m)) return VehicleSetType.Bitrem7e;
  if (/6\s*X\s*2/.test(m) || axles === 3) return VehicleSetType.LSTrucada;
  if (/4\s*X\s*2/.test(m) || axles === 2) return VehicleSetType.LSSimples;
  return undefined;
};

const mapClassification = (rawRelation?: string): DriverClassification => {
  const s = (rawRelation || '').toUpperCase();
  if (s.includes('FROTA')) return DriverClassification.Frota;
  if (s.includes('AGREG')) return DriverClassification.Agregado;
  if (s.includes('PROPR') || s.includes('PRÓPR')) return DriverClassification.Proprio;
  return DriverClassification.Terceiro;
};

const normalizeCnhNumber = (val: unknown): string => {
  const digits = cleanStr(val).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 9 && digits.length <= 11) {
    return digits.padStart(11, '0');
  }
  return digits;
};

/**
 * Faz o parse de um buffer (.xls, .xlsx ou .csv) do Relatório Detalhado de Motoristas do Atua.
 */
export function parseAtuaDriversSpreadsheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = 'rel_motorista_atua.xls'
): AtuaDriversParseResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('A planilha não contém nenhuma aba válida.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rawRows: unknown[][] = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  // Detecta dinamicamente a linha de cabeçalho (Atua normalmente coloca na linha 1 ou linha 2)
  let headerRowIndex = -1;
  const maxScan = Math.min(rawRows.length, 20);
  for (let i = 0; i < maxScan; i++) {
    const normalizedCells = (rawRows[i] || []).map(c => cleanStr(c).toLowerCase());
    const hasAtuaCols =
      normalizedCells.includes('nr_cpf') ||
      (normalizedCells.includes('cd_pessoa') && normalizedCells.includes('nm_pessoa')) ||
      (normalizedCells.includes('cpf') && normalizedCells.some(c => c.includes('nome') || c.includes('motorista')));
    if (hasAtuaCols) {
      headerRowIndex = i;
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Cabeçalho do relatório Atua não encontrado. Verifique se o arquivo possui as colunas cd_pessoa, nm_pessoa e nr_cpf.'
    );
  }

  const headers = (rawRows[headerRowIndex] || []).map(c => cleanStr(c).toLowerCase());
  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (h && !colIndex.has(h)) colIndex.set(h, idx);
  });

  const getVal = (row: unknown[], ...names: string[]): unknown => {
    for (const n of names) {
      const idx = colIndex.get(n.toLowerCase());
      if (idx !== undefined && row[idx] !== undefined && cleanStr(row[idx]) !== '') {
        return row[idx];
      }
    }
    return '';
  };

  const dataRows = rawRows.slice(headerRowIndex + 1);
  const byCpf = new Map<string, ParsedAtuaDriverRow>();
  let totalDataRows = 0;
  let skippedInvalidCpf = 0;
  let duplicateCpfsMerged = 0;

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    if (!Array.isArray(row) || !row.some(c => cleanStr(c) !== '')) continue;
    totalDataRows++;

    const rawName = cleanStr(getVal(row, 'nm_pessoa', 'nome', 'motorista'));
    const rawCpf = cleanStr(getVal(row, 'nr_cpf', 'cpf'));
    const cpfDigits = normalizeCpfDigits(rawCpf);

    if (cpfDigits.length !== 11 || !rawName) {
      skippedInvalidCpf++;
      continue;
    }

    const warnings: string[] = [];

    const celRaw = cleanStr(getVal(row, 'nr_telefone_celular', 'celular', 'telefone'));
    const resRaw = cleanStr(getVal(row, 'nr_telefone_residencial', 'telefone_residencial'));
    const celFmt = formatPhoneDisplay(celRaw);
    const resFmt = formatPhoneDisplay(resRaw);
    const celWa = parseAtuaBoolean(getVal(row, 'id_whatsapp_celular'));
    const resWa = parseAtuaBoolean(getVal(row, 'id_whatsapp_residencial'));

    const phone = celFmt || resFmt || '';
    const isWhatsapp = celFmt ? celWa : resWa;
    const secondaryPhone = celFmt && resFmt && resFmt !== celFmt ? resFmt : undefined;
    const secondaryIsWhatsapp = secondaryPhone ? resWa : undefined;

    const rawBirth = parseExcelOrBrDate(getVal(row, 'dt_nascimento', 'data_nascimento'));
    const birthDate = sanitizeBirthDate(rawBirth);
    if (rawBirth && !birthDate) {
      warnings.push(`Data de nascimento descartada por incoerência (${rawBirth})`);
    }

    const rawMother = cleanStr(getVal(row, 'nm_mae', 'nome_mae'));
    const motherName = sanitizePersonRelationName(rawMother);
    if (rawMother && !motherName) {
      warnings.push('Nome da mãe descartado por ruído de OCR no Atua');
    }

    const rawFather = cleanStr(getVal(row, 'nm_pai', 'nome_pai'));
    const fatherName = sanitizePersonRelationName(rawFather);

    const vehiclePlate = normalizePlateKey(cleanStr(getVal(row, 'ds_placa', 'placa'))) || undefined;
    const vehicleBrand = cleanStr(getVal(row, 'nm_marca', 'marca')) || undefined;
    const vehicleModel = cleanStr(getVal(row, 'ds_modelo', 'modelo')) || undefined;
    const rawAxles = Number(cleanStr(getVal(row, 'nr_eixo', 'eixos')).replace(/\D/g, ''));
    const vehicleAxles = Number.isFinite(rawAxles) && rawAxles > 0 && rawAxles <= 12 ? rawAxles : undefined;
    const vehicleTypeLabel = deriveVehicleTypeLabel(vehicleBrand, vehicleModel, vehicleAxles);

    const ownerVehicleRelation = cleanStr(getVal(row, 'id_proprietario_veiculo')) || undefined;
    const ownerAtuaCode = cleanStr(getVal(row, 'cd_pessoa_proprietario')) || undefined;
    const ownerName = cleanStr(getVal(row, 'nm_pessoa_proprietario', 'proprietario')) || undefined;

    const parsedRow: ParsedAtuaDriverRow = {
      rowNumber: headerRowIndex + 2 + i,
      codigoAtua: cleanStr(getVal(row, 'cd_pessoa', 'codigo_atua')) || undefined,
      name: rawName.toUpperCase(),
      cpfDigits,
      cpfFormatted: formatCpfDisplay(cpfDigits),
      cnh: normalizeCnhNumber(getVal(row, 'nr_cnh', 'cnh')),
      cnhCategory: cleanStr(getVal(row, 'id_categoria_cnh', 'categoria_cnh')).toUpperCase() || undefined,
      cnhDocumentNumber: cleanStr(getVal(row, 'nr_cnh_documento')) || undefined,
      cnhFirstDate: parseExcelOrBrDate(getVal(row, 'dt_primeira_habilitacao')),
      cnhIssueDate: parseExcelOrBrDate(getVal(row, 'dt_emissao_cnh')),
      cnhExpirationDate: parseExcelOrBrDate(getVal(row, 'dt_validade')),
      cnhRenach: cleanStr(getVal(row, 'nr_cnh_renach')).toUpperCase() || undefined,
      cnhSecurityCode: cleanStr(getVal(row, 'nr_cnh_seguranca')) || undefined,
      rg: cleanStr(getVal(row, 'nr_rg', 'rg')) || undefined,
      rgIssuer: cleanStr(getVal(row, 'ds_orgao_expedidor_rg')).toUpperCase() || undefined,
      rgState: cleanStr(getVal(row, 'ds_uf_rg')).toUpperCase() || undefined,
      rgIssueDate: parseExcelOrBrDate(getVal(row, 'dt_emissao_rg')),
      inss: cleanStr(getVal(row, 'nr_inss', 'inss', 'pis')) || undefined,
      birthDate,
      birthplace: cleanStr(getVal(row, 'ds_naturalidade')).toUpperCase() || undefined,
      motherName: motherName?.toUpperCase(),
      fatherName: fatherName?.toUpperCase(),
      phone,
      isWhatsapp,
      secondaryPhone,
      secondaryIsWhatsapp,
      address: cleanStr(getVal(row, 'ds_endereco', 'endereco')).toUpperCase() || undefined,
      addressComplement: cleanStr(getVal(row, 'ds_complemento')).toUpperCase() || undefined,
      neighborhood: cleanStr(getVal(row, 'nm_bairro', 'bairro')).toUpperCase() || undefined,
      cep: formatCepDisplay(getVal(row, 'nr_cep', 'cep')),
      city: cleanStr(getVal(row, 'nm_cidade', 'cidade')).toUpperCase() || undefined,
      state: cleanStr(getVal(row, 'ds_sigla', 'uf')).toUpperCase() || undefined,
      atuaCityCode: cleanStr(getVal(row, 'cd_cidade')) || undefined,
      atuaStateCode: cleanStr(getVal(row, 'cd_uf')) || undefined,
      vehiclePlate,
      vehicleBrand: vehicleBrand?.toUpperCase(),
      vehicleModel: vehicleModel?.toUpperCase(),
      vehicleAxles,
      vehicleTypeLabel,
      ownerVehicleRelation,
      ownerAtuaCode,
      ownerName: ownerName?.toUpperCase(),
      classification: mapClassification(ownerVehicleRelation),
      atuaSituation: cleanStr(getVal(row, 'id_situacao')) || undefined,
      atuaRiskStatus: cleanStr(getVal(row, 'id_risco')) || undefined,
      atuaDataExpiry: parseExcelOrBrDate(getVal(row, 'dt_vcto_dados')),
      atuaUpdatedAt: parseExcelOrBrDate(getVal(row, 'dt_atualizacao')) || cleanStr(getVal(row, 'dt_atualizacao')) || undefined,
      atuaRegisteredBy: cleanStr(getVal(row, 'nm_usuario_cadastro')) || undefined,
      atuaUpdatedBy: cleanStr(getVal(row, 'nm_usuario_atualizacao')) || undefined,
      warnings,
    };

    const existing = byCpf.get(cpfDigits);
    if (existing) {
      duplicateCpfsMerged++;
      // Mantém a linha mais completa / mais recente
      const existingUpdated = existing.atuaUpdatedAt || '';
      const currentUpdated = parsedRow.atuaUpdatedAt || '';
      if (currentUpdated >= existingUpdated) {
        byCpf.set(cpfDigits, {
          ...existing,
          ...parsedRow,
          vehiclePlate: parsedRow.vehiclePlate || existing.vehiclePlate,
          phone: parsedRow.phone || existing.phone,
          warnings: Array.from(new Set([...existing.warnings, ...parsedRow.warnings])),
        });
      }
    } else {
      byCpf.set(cpfDigits, parsedRow);
    }
  }

  const rows = Array.from(byCpf.values());

  return {
    fileName,
    sheetName,
    totalDataRows,
    rows,
    skippedInvalidCpf,
    duplicateCpfsMerged,
    stats: {
      withPlate: rows.filter(r => !!r.vehiclePlate).length,
      withAddress: rows.filter(r => !!(r.address || r.city)).length,
      withPhone: rows.filter(r => !!r.phone).length,
      withOwner: rows.filter(r => !!r.ownerName).length,
      riskEnabled: rows.filter(r => (r.atuaRiskStatus || '').toUpperCase().includes('HABILIT')).length,
      riskExpired: rows.filter(r => (r.atuaRiskStatus || '').toUpperCase().includes('VENCID')).length,
    },
  };
}

export async function parseAtuaDriversSpreadsheetFile(file: File): Promise<AtuaDriversParseResult> {
  const arrayBuffer = await file.arrayBuffer();
  return parseAtuaDriversSpreadsheetBuffer(arrayBuffer, file.name);
}

/**
 * Cruza um motorista (por CPF normalizado, nome ou placa) com os embarques do Transcunha
 * e retorna o histórico ordenado + resumo de viagens, placas, conjuntos e carrocerias utilizadas.
 */
export function matchDriverShipments(
  driverLike: {
    id?: string;
    cpf?: string;
    name?: string;
    vehiclePlate?: string;
  },
  shipments: Shipment[],
  vehicles: Vehicle[] = [],
  options?: { onlyFinalized?: boolean }
): DriverTripSummary {
  const onlyFinalized = options?.onlyFinalized !== false;
  const targetCpf = normalizeCpfDigits(driverLike.cpf);
  const targetName = normalizeNameKey(driverLike.name);
  const targetNameWords = targetName ? targetName.split(' ').filter(Boolean).length : 0;

  // Placas conhecidas do motorista (do perfil ou tabela de veículos)
  const driverPlateSet = new Set<string>();
  const profilePlate = normalizePlateKey(driverLike.vehiclePlate);
  if (profilePlate) driverPlateSet.add(profilePlate);
  if (driverLike.id && vehicles.length > 0) {
    for (const v of vehicles) {
      if (v.driverId === driverLike.id) {
        const pk = normalizePlateKey(v.plate);
        if (pk) driverPlateSet.add(pk);
      }
    }
  }

  const matched = shipments.filter(s => {
    if (onlyFinalized && s.status !== ShipmentStatus.Finalizado) {
      return false;
    }
    const sCpf = normalizeCpfDigits(s.driverCpf);
    if (targetCpf.length === 11 && sCpf.length === 11) {
      return sCpf === targetCpf;
    }
    const sName = normalizeNameKey(s.driverName);
    if (targetName && targetNameWords >= 2 && sName && sName === targetName) {
      return true;
    }
    // Se o embarque não tem CPF e tem placa igual + primeiro nome compatível
    if (sCpf.length !== 11 && driverPlateSet.size > 0) {
      const sPlate = normalizePlateKey(s.horsePlate);
      if (sPlate && driverPlateSet.has(sPlate)) {
        if (!targetName || !sName) return true;
        const firstTarget = targetName.split(' ')[0];
        const firstShip = sName.split(' ')[0];
        return firstTarget === firstShip;
      }
    }
    return false;
  });

  // Ordena da viagem mais recente para a mais antiga
  const sorted = [...matched].sort((a, b) => {
    const timeA = new Date(a.scheduledDate || a.createdAt || 0).getTime() || 0;
    const timeB = new Date(b.scheduledDate || b.createdAt || 0).getTime() || 0;
    return timeB - timeA;
  });

  const usedPlatesSet = new Set<string>();
  const usedSetTypesSet = new Set<string>();
  const usedBodyTypesSet = new Set<string>();

  // Mapeia veículos por placa para puxar bodyType / setType se faltar no embarque
  const vehicleByPlate = new Map<string, Vehicle>();
  for (const v of vehicles) {
    const pk = normalizePlateKey(v.plate);
    if (pk) vehicleByPlate.set(pk, v);
  }

  let totalTonnage = 0;
  let totalDriverFreight = 0;
  let lastVehiclePlate: string | undefined;
  let lastVehicleSetType: string | undefined;
  let lastVehicleBodyType: string | undefined;

  for (const s of sorted) {
    totalTonnage += Number(s.shipmentTonnage || 0);
    totalDriverFreight += Number(s.driverFreightValue || 0);

    const plate = normalizePlateKey(s.horsePlate);
    if (plate) {
      usedPlatesSet.add(plate);
      if (!lastVehiclePlate) lastVehiclePlate = plate;
    }

    const linkedVeh = plate ? vehicleByPlate.get(plate) : undefined;
    const setType = s.vehicleSetType || linkedVeh?.setType;
    if (setType) {
      usedSetTypesSet.add(String(setType));
      if (!lastVehicleSetType) lastVehicleSetType = String(setType);
    }

    const bodyType = linkedVeh?.bodyType;
    if (bodyType) {
      usedBodyTypesSet.add(String(bodyType));
      if (!lastVehicleBodyType) lastVehicleBodyType = String(bodyType);
    }
  }

  // Se o motorista tem placa no perfil e essa placa já existe em `vehicles`, completa setType/bodyType
  if (profilePlate) {
    const vMatch = vehicleByPlate.get(profilePlate);
    if (vMatch) {
      if (!lastVehicleSetType && vMatch.setType) lastVehicleSetType = String(vMatch.setType);
      if (!lastVehicleBodyType && vMatch.bodyType) lastVehicleBodyType = String(vMatch.bodyType);
      usedPlatesSet.add(profilePlate);
      if (vMatch.setType) usedSetTypesSet.add(String(vMatch.setType));
      if (vMatch.bodyType) usedBodyTypesSet.add(String(vMatch.bodyType));
    }
  }

  return {
    shipments: sorted,
    tripCount: sorted.length,
    totalTonnage,
    totalDriverFreight,
    lastTripDate: sorted[0]?.scheduledDate || sorted[0]?.createdAt,
    lastVehiclePlate,
    lastVehicleSetType,
    lastVehicleBodyType,
    usedPlates: Array.from(usedPlatesSet),
    usedSetTypes: Array.from(usedSetTypesSet),
    usedBodyTypes: Array.from(usedBodyTypesSet),
  };
}

export const inferDefaultBodyType = (): VehicleBodyType => VehicleBodyType.Graneleiro;
