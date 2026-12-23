import {
  DriverClassification,
  OwnerType,
  VehicleBodyType,
  VehicleSetType,
  type Driver,
  type Owner,
  type Shipment,
  type Vehicle,
} from '../types';
import {
  inferVehicleSetFromModelOrAxles,
  matchDriverShipments,
  normalizeNameKey,
  normalizePlateKey,
  type DriverTripSummary,
  type ParsedAtuaDriverRow,
} from '../utils/atuaDriversImportParser';
import { normalizeCpfDigits } from './driverExtendedProfileService';
import { upsertManyDrivers, upsertManyOwners, upsertManyVehicles } from '../lib/db';

export type DriverSyncAction = 'create' | 'update' | 'unchanged';

export interface DriverFieldDiff {
  field: keyof Driver;
  label: string;
  category: 'pessoal' | 'cnh' | 'endereco' | 'veiculo' | 'atua';
  before: string;
  after: string;
}

export interface AtuaDriverSyncItem {
  cpfDigits: string;
  action: DriverSyncAction;
  parsed: ParsedAtuaDriverRow;
  existingDriver?: Driver;
  mergedDriver: Omit<Driver, 'id'> & { id?: string };
  diffs: DriverFieldDiff[];
  tripSummary: DriverTripSummary;
  hasNewVehicleToCreate: boolean;
  hasNewOwnerToCreate: boolean;
}

export interface AtuaDriversSyncOptions {
  /** Se true, atualiza telefone mesmo se o cadastro atual já tiver um preenchido */
  overwritePhoneIfPresent: boolean;
  /** Se true, atualiza nº da CNH mesmo se o cadastro atual já tiver um preenchido */
  overwriteCnhIfPresent: boolean;
  /** Cadastrar placas novas da planilha também na aba de Veículos */
  syncNewVehicles: boolean;
  /** Cadastrar proprietários novos da planilha também na aba de Proprietários */
  syncNewOwners: boolean;
}

export interface AtuaDriversSyncPlan {
  items: AtuaDriverSyncItem[];
  counts: {
    total: number;
    toCreate: number;
    toUpdate: number;
    unchanged: number;
    withTrips: number;
    withPlate: number;
    newVehicles: number;
    newOwners: number;
  };
}

export interface AtuaDriversSyncExecutionResult {
  createdDrivers: Driver[];
  updatedDrivers: Driver[];
  createdVehicles: Vehicle[];
  createdOwners: Owner[];
  finalDriversList: Driver[];
  finalVehiclesList: Vehicle[];
  finalOwnersList: Owner[];
}

const isFilled = (val: unknown): boolean => {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  return true;
};

const toDisplayValue = (val: unknown): string => {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Sim' : 'Não';
  return String(val);
};

interface MergeFieldMeta {
  field: keyof Driver;
  label: string;
  category: DriverFieldDiff['category'];
  /** Se true, permite atualizar quando o valor do Atua for diferente e preenchido (metadados do Atua/enriquecimento) */
  allowUpdateWhenDifferent?: boolean;
}

const MERGE_FIELDS: MergeFieldMeta[] = [
  { field: 'codigoAtua', label: 'Código Atua', category: 'atua', allowUpdateWhenDifferent: true },
  { field: 'rg', label: 'RG', category: 'pessoal' },
  { field: 'rgIssuer', label: 'Órgão Exp. RG', category: 'pessoal' },
  { field: 'rgState', label: 'UF RG', category: 'pessoal' },
  { field: 'rgIssueDate', label: 'Emissão RG', category: 'pessoal' },
  { field: 'inss', label: 'INSS / PIS', category: 'pessoal' },
  { field: 'birthDate', label: 'Data de Nascimento', category: 'pessoal' },
  { field: 'birthplace', label: 'Naturalidade', category: 'pessoal' },
  { field: 'motherName', label: 'Nome da Mãe', category: 'pessoal' },
  { field: 'fatherName', label: 'Nome do Pai', category: 'pessoal' },
  { field: 'cnh', label: 'Nº CNH', category: 'cnh' },
  { field: 'cnhCategory', label: 'Categoria CNH', category: 'cnh', allowUpdateWhenDifferent: true },
  { field: 'cnhDocumentNumber', label: 'Nº Doc. CNH', category: 'cnh' },
  { field: 'cnhFirstDate', label: '1ª Habilitação', category: 'cnh' },
  { field: 'cnhIssueDate', label: 'Emissão CNH', category: 'cnh', allowUpdateWhenDifferent: true },
  { field: 'cnhExpirationDate', label: 'Validade CNH', category: 'cnh', allowUpdateWhenDifferent: true },
  { field: 'cnhRenach', label: 'RENACH', category: 'cnh' },
  { field: 'cnhSecurityCode', label: 'Cód. Segurança CNH', category: 'cnh' },
  { field: 'phone', label: 'Telefone / Celular', category: 'pessoal' },
  { field: 'isWhatsapp', label: 'WhatsApp Principal', category: 'pessoal' },
  { field: 'secondaryPhone', label: 'Telefone Secundário', category: 'pessoal' },
  { field: 'secondaryIsWhatsapp', label: 'WhatsApp Secundário', category: 'pessoal' },
  { field: 'address', label: 'Endereço', category: 'endereco' },
  { field: 'addressComplement', label: 'Complemento', category: 'endereco' },
  { field: 'neighborhood', label: 'Bairro', category: 'endereco' },
  { field: 'cep', label: 'CEP', category: 'endereco' },
  { field: 'city', label: 'Cidade', category: 'endereco' },
  { field: 'state', label: 'UF', category: 'endereco' },
  { field: 'atuaCityCode', label: 'Cód. Cidade Atua', category: 'endereco' },
  { field: 'atuaStateCode', label: 'Cód. UF Atua', category: 'endereco' },
  { field: 'vehiclePlate', label: 'Placa do Veículo', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleBrand', label: 'Marca do Veículo', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleModel', label: 'Modelo do Veículo', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleAxles', label: 'Qtd. Eixos', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleTypeLabel', label: 'Tipo de Veículo', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleSetType', label: 'Conjunto Carregado', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'vehicleBodyType', label: 'Tipo de Carroceria', category: 'veiculo' },
  { field: 'ownerName', label: 'Proprietário (Atua)', category: 'veiculo', allowUpdateWhenDifferent: true },
  { field: 'ownerAtuaCode', label: 'Cód. Proprietário Atua', category: 'veiculo' },
  { field: 'ownerVehicleRelation', label: 'Vínculo Veículo', category: 'veiculo' },
  { field: 'atuaSituation', label: 'Situação Atua', category: 'atua', allowUpdateWhenDifferent: true },
  { field: 'atuaRiskStatus', label: 'Status Risco GR', category: 'atua', allowUpdateWhenDifferent: true },
  { field: 'atuaDataExpiry', label: 'Vcto. Dados Atua', category: 'atua', allowUpdateWhenDifferent: true },
  { field: 'atuaUpdatedAt', label: 'Última Atualização Atua', category: 'atua', allowUpdateWhenDifferent: true },
  { field: 'atuaRegisteredBy', label: 'Cadastrado por (Atua)', category: 'atua' },
  { field: 'atuaUpdatedBy', label: 'Atualizado por (Atua)', category: 'atua', allowUpdateWhenDifferent: true },
];

const isMeaningfulCnh = (val: unknown): boolean => {
  if (!val) return false;
  const digits = String(val).replace(/\D/g, '');
  if (digits.length < 5) return false;
  if (/^0+$/.test(digits)) return false;
  return true;
};

const isMeaningfulPhone = (val: unknown): boolean => {
  if (!val) return false;
  const digits = String(val).replace(/\D/g, '');
  return digits.length >= 8;
};

/**
 * Monta o plano completo de conciliação por CPF (com fallback de nome para CPFs corrompidos)
 * entre a planilha do Atua e a base atual do Transcunha.
 */
export function buildAtuaDriversSyncPlan(
  parsedRows: ParsedAtuaDriverRow[],
  existingDrivers: Driver[],
  existingVehicles: Vehicle[],
  existingOwners: Owner[],
  shipments: Shipment[],
  options: AtuaDriversSyncOptions
): AtuaDriversSyncPlan {
  // Suporta múltiplos cadastros existentes com o mesmo CPF (evita deixar duplicados legados sem enriquecimento)
  const existingDriversByCpf = new Map<string, Driver[]>();
  const existingBadCpfByName = new Map<string, Driver[]>();
  for (const d of existingDrivers) {
    const cpf = normalizeCpfDigits(d.cpf);
    if (cpf.length === 11) {
      const list = existingDriversByCpf.get(cpf) || [];
      list.push(d);
      existingDriversByCpf.set(cpf, list);
    } else {
      const nk = normalizeNameKey(d.name);
      if (nk) {
        const list = existingBadCpfByName.get(nk) || [];
        list.push(d);
        existingBadCpfByName.set(nk, list);
      }
    }
  }

  const existingPlateSet = new Set<string>(
    existingVehicles.map(v => normalizePlateKey(v.plate)).filter(Boolean)
  );
  const existingOwnerByName = new Map<string, Owner>();
  for (const o of existingOwners) {
    const nk = normalizeNameKey(o.name);
    if (nk && !existingOwnerByName.has(nk)) existingOwnerByName.set(nk, o);
  }

  const seenNewPlates = new Set<string>();
  const seenNewOwners = new Set<string>();
  const nowIso = new Date().toISOString();

  const items: AtuaDriverSyncItem[] = [];

  for (const parsed of parsedRows) {
    const matchedByCpf = existingDriversByCpf.get(parsed.cpfDigits) || [];
    const matchedByBadCpfName = existingBadCpfByName.get(normalizeNameKey(parsed.name)) || [];
    const matchedExistingList: Driver[] = [...matchedByCpf, ...matchedByBadCpfName];

    const matchedOwner = parsed.ownerName
      ? existingOwnerByName.get(normalizeNameKey(parsed.ownerName))
      : undefined;

    const buildItemForTarget = (existingDriver?: Driver): AtuaDriverSyncItem => {
      // Enriquecimento cruzado com os embarques e veículos já existentes no Transcunha
      const tripSummary = matchDriverShipments(
        {
          id: existingDriver?.id,
          cpf: parsed.cpfDigits,
          name: parsed.name,
          vehiclePlate: parsed.vehiclePlate || existingDriver?.vehiclePlate,
        },
        shipments,
        existingVehicles
      );

      const resolvedPlate = parsed.vehiclePlate || tripSummary.lastVehiclePlate;
      const resolvedSetType =
        tripSummary.lastVehicleSetType ||
        inferVehicleSetFromModelOrAxles(parsed.vehicleModel, parsed.vehicleAxles);
      const resolvedBodyType = tripSummary.lastVehicleBodyType;

      const incomingCandidate: Omit<Driver, 'id'> = {
        name: parsed.name,
        cpf: parsed.cpfFormatted,
        cnh: parsed.cnh,
        phone: parsed.phone,
        classification: parsed.classification || DriverClassification.Terceiro,
        ownerId: matchedOwner?.id,
        active: true,
        has_app: false,
        codigoAtua: parsed.codigoAtua,
        rg: parsed.rg,
        rgIssuer: parsed.rgIssuer,
        rgState: parsed.rgState,
        rgIssueDate: parsed.rgIssueDate,
        inss: parsed.inss,
        birthDate: parsed.birthDate,
        birthplace: parsed.birthplace,
        motherName: parsed.motherName,
        fatherName: parsed.fatherName,
        cnhCategory: parsed.cnhCategory,
        cnhDocumentNumber: parsed.cnhDocumentNumber,
        cnhFirstDate: parsed.cnhFirstDate,
        cnhIssueDate: parsed.cnhIssueDate,
        cnhExpirationDate: parsed.cnhExpirationDate,
        cnhRenach: parsed.cnhRenach,
        cnhSecurityCode: parsed.cnhSecurityCode,
        isWhatsapp: parsed.isWhatsapp,
        secondaryPhone: parsed.secondaryPhone,
        secondaryIsWhatsapp: parsed.secondaryIsWhatsapp,
        address: parsed.address,
        addressComplement: parsed.addressComplement,
        neighborhood: parsed.neighborhood,
        cep: parsed.cep,
        city: parsed.city,
        state: parsed.state,
        atuaCityCode: parsed.atuaCityCode,
        atuaStateCode: parsed.atuaStateCode,
        vehiclePlate: resolvedPlate,
        vehicleBrand: parsed.vehicleBrand,
        vehicleModel: parsed.vehicleModel,
        vehicleAxles: parsed.vehicleAxles,
        vehicleTypeLabel: parsed.vehicleTypeLabel,
        vehicleSetType: resolvedSetType,
        vehicleBodyType: resolvedBodyType,
        ownerName: parsed.ownerName,
        ownerAtuaCode: parsed.ownerAtuaCode,
        ownerVehicleRelation: parsed.ownerVehicleRelation,
        atuaSituation: parsed.atuaSituation,
        atuaRiskStatus: parsed.atuaRiskStatus,
        atuaDataExpiry: parsed.atuaDataExpiry,
        atuaUpdatedAt: parsed.atuaUpdatedAt,
        atuaRegisteredBy: parsed.atuaRegisteredBy,
        atuaUpdatedBy: parsed.atuaUpdatedBy,
        atuaImportedAt: nowIso,
      };

      let hasNewVehicleToCreate = false;
      if (resolvedPlate && !existingPlateSet.has(resolvedPlate) && !seenNewPlates.has(resolvedPlate)) {
        hasNewVehicleToCreate = true;
        seenNewPlates.add(resolvedPlate);
      }

      let hasNewOwnerToCreate = false;
      const ownerNameKey = normalizeNameKey(parsed.ownerName);
      if (ownerNameKey && !existingOwnerByName.has(ownerNameKey) && !seenNewOwners.has(ownerNameKey)) {
        hasNewOwnerToCreate = true;
        seenNewOwners.add(ownerNameKey);
      }

      if (!existingDriver) {
        const createDiffs: DriverFieldDiff[] = MERGE_FIELDS.filter(m =>
          isFilled((incomingCandidate as any)[m.field])
        ).map(m => ({
          field: m.field,
          label: m.label,
          category: m.category,
          before: '—',
          after: toDisplayValue((incomingCandidate as any)[m.field]),
        }));

        return {
          cpfDigits: parsed.cpfDigits,
          action: 'create',
          parsed,
          mergedDriver: incomingCandidate,
          diffs: createDiffs,
          tripSummary,
          hasNewVehicleToCreate,
          hasNewOwnerToCreate,
        };
      }

      // Motorista já cadastrado: enriquecimento seguro — preserva dados válidos e completa todos os campos novos
      const merged: Driver = { ...existingDriver };
      const diffs: DriverFieldDiff[] = [];

      // Corrige CPF inválido/incompleto no cadastro legado quando casou por nome exato
      if (normalizeCpfDigits(merged.cpf).length !== 11 && parsed.cpfFormatted) {
        diffs.push({
          field: 'cpf',
          label: 'CPF',
          category: 'pessoal',
          before: toDisplayValue(merged.cpf),
          after: parsed.cpfFormatted,
        });
        merged.cpf = parsed.cpfFormatted;
      }

      if (!isFilled(merged.ownerId) && matchedOwner?.id) {
        merged.ownerId = matchedOwner.id;
      }

      for (const meta of MERGE_FIELDS) {
        const incomingVal = (incomingCandidate as any)[meta.field];
        if (!isFilled(incomingVal)) continue;

        const currentVal = (merged as any)[meta.field];
        let currentFilled = isFilled(currentVal);
        if (meta.field === 'cnh') currentFilled = isMeaningfulCnh(currentVal);
        if (meta.field === 'phone') currentFilled = isMeaningfulPhone(currentVal);

        let shouldApply = false;
        if (!currentFilled) {
          shouldApply = true;
        } else if (meta.field === 'phone' && options.overwritePhoneIfPresent) {
          const curDigits = String(currentVal).replace(/\D/g, '');
          const incDigits = String(incomingVal).replace(/\D/g, '');
          if (curDigits !== incDigits) shouldApply = true;
        } else if (meta.field === 'cnh' && options.overwriteCnhIfPresent) {
          const curDigits = String(currentVal).replace(/\D/g, '');
          const incDigits = String(incomingVal).replace(/\D/g, '');
          if (curDigits !== incDigits) shouldApply = true;
        } else if (meta.allowUpdateWhenDifferent) {
          if (String(currentVal).trim().toUpperCase() !== String(incomingVal).trim().toUpperCase()) {
            shouldApply = true;
          }
        }

        if (shouldApply) {
          diffs.push({
            field: meta.field,
            label: meta.label,
            category: meta.category,
            before: toDisplayValue(currentVal),
            after: toDisplayValue(incomingVal),
          });
          (merged as any)[meta.field] = incomingVal;
        }
      }

      if (diffs.length > 0) {
        merged.atuaImportedAt = nowIso;
      }

      return {
        cpfDigits: parsed.cpfDigits,
        action: diffs.length > 0 ? 'update' : 'unchanged',
        parsed,
        existingDriver,
        mergedDriver: merged,
        diffs,
        tripSummary,
        hasNewVehicleToCreate,
        hasNewOwnerToCreate,
      };
    };

    if (matchedExistingList.length === 0) {
      items.push(buildItemForTarget(undefined));
    } else {
      for (const existingDriver of matchedExistingList) {
        items.push(buildItemForTarget(existingDriver));
      }
    }
  }

  return {
    items,
    counts: {
      total: items.length,
      toCreate: items.filter(i => i.action === 'create').length,
      toUpdate: items.filter(i => i.action === 'update').length,
      unchanged: items.filter(i => i.action === 'unchanged').length,
      withTrips: items.filter(i => i.tripSummary.tripCount > 0).length,
      withPlate: items.filter(i => !!i.mergedDriver.vehiclePlate).length,
      newVehicles: items.filter(i => i.hasNewVehicleToCreate).length,
      newOwners: items.filter(i => i.hasNewOwnerToCreate).length,
    },
  };
}

const getNextSequentialNumber = (ids: string[], prefix: string): number => {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  for (const id of ids) {
    const m = String(id || '').match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
};

const formatSeqId = (prefix: string, num: number): string => {
  return `${prefix}-${String(num).padStart(4, '0')}`;
};

const inferOwnerType = (ownerName: string): OwnerType => {
  const upper = ownerName.toUpperCase();
  const pjHints = [
    'LTDA',
    'S/A',
    'S.A',
    'EIRELI',
    'ME',
    'EPP',
    'TRANSPORT',
    'LOGISTIC',
    'COMERCIO',
    'AGRO',
    'INDUSTRIA',
    'SERVICOS',
    'CONSTRUTORA',
    'LOCACAO',
    'FRETES',
    'CARGAS',
  ];
  return pjHints.some(h => upper.includes(h))
    ? OwnerType.PessoaJuridica
    : OwnerType.PessoaFisica;
};

/**
 * Executa a gravação em lotes no Supabase (Proprietários opcionais → Motoristas + Perfis Estendidos → Veículos opcionais).
 */
export async function executeAtuaDriversSyncPlan(
  selectedItems: AtuaDriverSyncItem[],
  context: {
    existingDrivers: Driver[];
    existingVehicles: Vehicle[];
    existingOwners: Owner[];
    options: AtuaDriversSyncOptions;
  },
  onProgress?: (stage: string, processed: number, total: number) => void
): Promise<AtuaDriversSyncExecutionResult> {
  const { existingDrivers, existingVehicles, existingOwners, options } = context;

  const ownerByName = new Map<string, Owner>();
  for (const o of existingOwners) {
    const nk = normalizeNameKey(o.name);
    if (nk) ownerByName.set(nk, o);
  }

  // 1. Proprietários novos (se habilitado)
  const createdOwners: Owner[] = [];
  let nextOwnerSeq = getNextSequentialNumber(existingOwners.map(o => o.id), 'OWN');

  if (options.syncNewOwners) {
    for (const item of selectedItems) {
      const ownerName = item.mergedDriver.ownerName;
      const key = normalizeNameKey(ownerName);
      if (!ownerName || !key || ownerByName.has(key)) continue;

      const newOwner: Owner = {
        id: formatSeqId('OWN', nextOwnerSeq++),
        name: ownerName,
        cpfCnpj: '',
        phone: '',
        type: inferOwnerType(ownerName),
        bankDetails: item.mergedDriver.ownerAtuaCode
          ? `Importado do Atua (Cód. ${item.mergedDriver.ownerAtuaCode})`
          : 'Importado do Atua',
      };
      ownerByName.set(key, newOwner);
      createdOwners.push(newOwner);
    }

    if (createdOwners.length > 0) {
      onProgress?.('Cadastrando novos proprietários...', 0, createdOwners.length);
      await upsertManyOwners(createdOwners);
      onProgress?.('Cadastrando novos proprietários...', createdOwners.length, createdOwners.length);
    }
  }

  // 2. Motoristas (novos + atualizados por CPF)
  let nextDriverSeq = getNextSequentialNumber(existingDrivers.map(d => d.id), 'DRV');
  const createdDrivers: Driver[] = [];
  const updatedDrivers: Driver[] = [];
  const driversToPersist: Driver[] = [];
  const driverIdByCpf = new Map<string, string>();

  for (const item of selectedItems) {
    if (item.action === 'unchanged') {
      if (item.existingDriver) {
        driverIdByCpf.set(item.cpfDigits, item.existingDriver.id);
      }
      continue;
    }

    const ownerMatch = item.mergedDriver.ownerName
      ? ownerByName.get(normalizeNameKey(item.mergedDriver.ownerName))
      : undefined;

    if (item.action === 'create') {
      const newDriver: Driver = {
        ...item.mergedDriver,
        id: formatSeqId('DRV', nextDriverSeq++),
        ownerId: item.mergedDriver.ownerId || ownerMatch?.id,
      };
      createdDrivers.push(newDriver);
      driversToPersist.push(newDriver);
      driverIdByCpf.set(item.cpfDigits, newDriver.id);
    } else if (item.action === 'update' && item.existingDriver) {
      const updatedDriver: Driver = {
        ...item.mergedDriver,
        id: item.existingDriver.id,
        ownerId: item.mergedDriver.ownerId || ownerMatch?.id,
      };
      updatedDrivers.push(updatedDriver);
      driversToPersist.push(updatedDriver);
      driverIdByCpf.set(item.cpfDigits, updatedDriver.id);
    }
  }

  if (driversToPersist.length > 0) {
    onProgress?.('Sincronizando motoristas na nuvem...', 0, driversToPersist.length);
    await upsertManyDrivers(driversToPersist, (done, total) => {
      onProgress?.('Sincronizando motoristas na nuvem...', done, total);
    });
  }

  // 3. Veículos novos (se habilitado)
  const createdVehicles: Vehicle[] = [];
  if (options.syncNewVehicles) {
    const existingPlateSet = new Set<string>(
      existingVehicles.map(v => normalizePlateKey(v.plate)).filter(Boolean)
    );
    let nextVehicleSeq = getNextSequentialNumber(existingVehicles.map(v => v.id), 'VEH');

    for (const item of selectedItems) {
      const plate = normalizePlateKey(item.mergedDriver.vehiclePlate);
      if (!plate || existingPlateSet.has(plate)) continue;

      const driverId = driverIdByCpf.get(item.cpfDigits) || item.existingDriver?.id;
      const ownerMatch = item.mergedDriver.ownerName
        ? ownerByName.get(normalizeNameKey(item.mergedDriver.ownerName))
        : undefined;

      const validSetTypes = Object.values(VehicleSetType) as string[];
      const setType: VehicleSetType =
        item.mergedDriver.vehicleSetType && validSetTypes.includes(item.mergedDriver.vehicleSetType)
          ? (item.mergedDriver.vehicleSetType as VehicleSetType)
          : inferVehicleSetFromModelOrAxles(
              item.mergedDriver.vehicleModel,
              item.mergedDriver.vehicleAxles
            ) || VehicleSetType.LSTrucada;

      const validBodyTypes = Object.values(VehicleBodyType) as string[];
      const bodyType: VehicleBodyType =
        item.mergedDriver.vehicleBodyType && validBodyTypes.includes(item.mergedDriver.vehicleBodyType)
          ? (item.mergedDriver.vehicleBodyType as VehicleBodyType)
          : VehicleBodyType.Graneleiro;

      const newVehicle: Vehicle = {
        id: formatSeqId('VEH', nextVehicleSeq++),
        plate,
        setType,
        bodyType,
        classification: item.mergedDriver.classification || DriverClassification.Terceiro,
        driverId,
        ownerId: ownerMatch?.id,
      };
      existingPlateSet.add(plate);
      createdVehicles.push(newVehicle);
    }

    if (createdVehicles.length > 0) {
      onProgress?.('Cadastrando veículos novos...', 0, createdVehicles.length);
      await upsertManyVehicles(createdVehicles, (done, total) => {
        onProgress?.('Cadastrando veículos novos...', done, total);
      });
    }
  }

  // Monta listas finais atualizadas para o estado do React
  const updatedById = new Map<string, Driver>(updatedDrivers.map(d => [d.id, d]));
  const finalDriversList: Driver[] = [
    ...createdDrivers,
    ...existingDrivers.map(d => updatedById.get(d.id) || d),
  ];

  return {
    createdDrivers,
    updatedDrivers,
    createdVehicles,
    createdOwners,
    finalDriversList,
    finalVehiclesList: [...createdVehicles, ...existingVehicles],
    finalOwnersList: [...createdOwners, ...existingOwners],
  };
}
