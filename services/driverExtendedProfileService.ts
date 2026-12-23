import { supabase } from '../supabase';
import type { Driver } from '../types';

export const SUPABASE_DRIVER_PROFILES_RECORD_ID = 896;
const LOCAL_STORAGE_KEY = 'transcunha_driver_extended_profiles_v1';

export type DriverExtendedProfile = Pick<
  Driver,
  | 'codigoAtua'
  | 'motherName'
  | 'fatherName'
  | 'birthDate'
  | 'birthplace'
  | 'cnhAttachmentUrl'
  | 'rg'
  | 'rgIssuer'
  | 'rgState'
  | 'rgIssueDate'
  | 'inss'
  | 'cnhCategory'
  | 'cnhDocumentNumber'
  | 'cnhFirstDate'
  | 'cnhIssueDate'
  | 'cnhExpirationDate'
  | 'cnhRenach'
  | 'cnhSecurityCode'
  | 'isWhatsapp'
  | 'secondaryPhone'
  | 'secondaryIsWhatsapp'
  | 'address'
  | 'addressComplement'
  | 'neighborhood'
  | 'cep'
  | 'city'
  | 'state'
  | 'atuaCityCode'
  | 'atuaStateCode'
  | 'vehiclePlate'
  | 'vehicleBrand'
  | 'vehicleModel'
  | 'vehicleAxles'
  | 'vehicleTypeLabel'
  | 'vehicleSetType'
  | 'vehicleBodyType'
  | 'ownerName'
  | 'ownerAtuaCode'
  | 'ownerVehicleRelation'
  | 'atuaSituation'
  | 'atuaRiskStatus'
  | 'atuaDataExpiry'
  | 'atuaUpdatedAt'
  | 'atuaRegisteredBy'
  | 'atuaUpdatedBy'
  | 'atuaImportedAt'
> & {
  cpfDigits?: string;
};

const EXTENDED_KEYS: Array<keyof DriverExtendedProfile> = [
  'codigoAtua',
  'motherName',
  'fatherName',
  'birthDate',
  'birthplace',
  'cnhAttachmentUrl',
  'rg',
  'rgIssuer',
  'rgState',
  'rgIssueDate',
  'inss',
  'cnhCategory',
  'cnhDocumentNumber',
  'cnhFirstDate',
  'cnhIssueDate',
  'cnhExpirationDate',
  'cnhRenach',
  'cnhSecurityCode',
  'isWhatsapp',
  'secondaryPhone',
  'secondaryIsWhatsapp',
  'address',
  'addressComplement',
  'neighborhood',
  'cep',
  'city',
  'state',
  'atuaCityCode',
  'atuaStateCode',
  'vehiclePlate',
  'vehicleBrand',
  'vehicleModel',
  'vehicleAxles',
  'vehicleTypeLabel',
  'vehicleSetType',
  'vehicleBodyType',
  'ownerName',
  'ownerAtuaCode',
  'ownerVehicleRelation',
  'atuaSituation',
  'atuaRiskStatus',
  'atuaDataExpiry',
  'atuaUpdatedAt',
  'atuaRegisteredBy',
  'atuaUpdatedBy',
  'atuaImportedAt',
];

let memoryCache: Record<string, DriverExtendedProfile> | null = null;

const normalizeNameKeySafe = (name?: string | null): string => {
  if (!name) return '';
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
};

export const normalizeCpfDigits = (cpf?: string | null): string => {
  if (!cpf) return '';
  return String(cpf).replace(/\D/g, '');
};

export const extractDriverExtendedProfile = (driver: Partial<Driver>): DriverExtendedProfile => {
  const out: DriverExtendedProfile = {};
  for (const key of EXTENDED_KEYS) {
    const val = (driver as any)[key];
    if (val !== undefined && val !== null && val !== '') {
      (out as any)[key] = val;
    }
  }
  const cpfDigits = normalizeCpfDigits(driver.cpf);
  if (cpfDigits.length === 11) {
    out.cpfDigits = cpfDigits;
  }
  const nameKey = normalizeNameKeySafe(driver.name);
  if (nameKey) {
    (out as any).nameKey = nameKey;
  }
  return out;
};

const hasAnyExtendedData = (profile: DriverExtendedProfile): boolean => {
  return EXTENDED_KEYS.some(k => {
    const val = (profile as any)[k];
    return val !== undefined && val !== null && val !== '';
  });
};

const readLocalCache = (): Record<string, DriverExtendedProfile> => {
  if (memoryCache) return memoryCache;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          memoryCache = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return {};
};

const writeLocalCache = (profilesMap: Record<string, DriverExtendedProfile>): void => {
  memoryCache = profilesMap;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(profilesMap));
    }
  } catch {
    // ignore quota errors
  }
};

/**
 * Busca o mapa de perfis estendidos de motoristas na nuvem (Supabase profile_permissions row 896).
 */
export async function fetchDriverExtendedProfiles(forceRefresh = false): Promise<Record<string, DriverExtendedProfile>> {
  if (!forceRefresh && memoryCache && Object.keys(memoryCache).length > 0) {
    return memoryCache;
  }
  try {
    const { data, error } = await supabase
      .from('profile_permissions')
      .select('permissions')
      .eq('id', SUPABASE_DRIVER_PROFILES_RECORD_ID)
      .maybeSingle();

    if (!error && data?.permissions?.driver_extended_profiles_v1 && typeof data.permissions.driver_extended_profiles_v1 === 'object') {
      const remoteMap = data.permissions.driver_extended_profiles_v1 as Record<string, DriverExtendedProfile>;
      writeLocalCache(remoteMap);
      return remoteMap;
    }
  } catch (err) {
    console.warn('[DriverExtendedProfile] Falha ao carregar perfis estendidos na nuvem:', err);
  }
  return readLocalCache();
}

export function getCachedDriverExtendedProfiles(): Record<string, DriverExtendedProfile> {
  return readLocalCache();
}

/**
 * Mescla perfis estendidos em uma lista de motoristas vindos da tabela `drivers`.
 */
export function mergeExtendedProfilesIntoDrivers(
  drivers: Driver[],
  profilesMap: Record<string, DriverExtendedProfile>
): Driver[] {
  if (!profilesMap || Object.keys(profilesMap).length === 0) return drivers;

  // Índices auxiliares por CPF normalizado e Nome normalizado para fallback seguro
  const byCpf = new Map<string, DriverExtendedProfile>();
  const byName = new Map<string, DriverExtendedProfile>();
  for (const profile of Object.values(profilesMap)) {
    if (profile?.cpfDigits && profile.cpfDigits.length === 11 && !byCpf.has(profile.cpfDigits)) {
      byCpf.set(profile.cpfDigits, profile);
    }
    const nk = (profile as any)?.nameKey;
    if (nk && !byName.has(nk)) {
      byName.set(nk, profile);
    }
  }

  return drivers.map(driver => {
    const direct = profilesMap[driver.id];
    const cpfDigits = normalizeCpfDigits(driver.cpf);
    const byCpfMatch = !direct && cpfDigits.length === 11 ? byCpf.get(cpfDigits) : undefined;
    const byNameMatch = !direct && !byCpfMatch ? byName.get(normalizeNameKeySafe(driver.name)) : undefined;
    const ext = direct || byCpfMatch || byNameMatch;
    if (!ext) return driver;

    const merged: Driver = { ...driver };
    for (const key of EXTENDED_KEYS) {
      const extVal = (ext as any)[key];
      const curVal = (merged as any)[key];
      // Se a tabela nativa já tiver valor, preserva; senão usa o perfil estendido
      if ((curVal === undefined || curVal === null || curVal === '') && extVal !== undefined && extVal !== null && extVal !== '') {
        (merged as any)[key] = extVal;
      }
    }
    return merged;
  });
}

/**
 * Preserva e mescla campos estendidos ao receber um evento Realtime da tabela `drivers`.
 */
export function mergeSingleDriverWithExtendedProfile(incoming: Driver, previous?: Driver): Driver {
  const base: Driver = previous ? { ...previous, ...incoming } : { ...incoming };
  // Se o registro anterior tinha campos estendidos que vieram undefined no payload Realtime, preserva-os
  if (previous) {
    for (const key of EXTENDED_KEYS) {
      const incVal = (incoming as any)[key];
      const prevVal = (previous as any)[key];
      if ((incVal === undefined || incVal === null || incVal === '') && prevVal !== undefined && prevVal !== null && prevVal !== '') {
        (base as any)[key] = prevVal;
      }
    }
  }
  const cached = readLocalCache();
  if (Object.keys(cached).length > 0) {
    return mergeExtendedProfilesIntoDrivers([base], cached)[0];
  }
  return base;
}

/**
 * Persiste um único perfil estendido de motorista na nuvem e cache local.
 */
export async function saveDriverExtendedProfile(driver: Driver): Promise<void> {
  await saveManyDriverExtendedProfiles([driver]);
}

/**
 * Persiste vários perfis estendidos de motoristas em uma única escrita na nuvem (ideal para importação em massa).
 */
export async function saveManyDriverExtendedProfiles(drivers: Driver[]): Promise<void> {
  if (!drivers || drivers.length === 0) return;

  // Busca a versão mais recente da nuvem antes de mesclar para evitar sobrescrita entre dispositivos
  const currentMap = { ...(await fetchDriverExtendedProfiles(true)) };
  let changed = false;

  for (const driver of drivers) {
    if (!driver?.id) continue;
    const ext = extractDriverExtendedProfile(driver);
    if (hasAnyExtendedData(ext)) {
      currentMap[driver.id] = {
        ...(currentMap[driver.id] || {}),
        ...ext,
      };
      changed = true;
    }
  }

  if (!changed) return;

  writeLocalCache(currentMap);

  try {
    const { error } = await supabase.from('profile_permissions').upsert({
      id: SUPABASE_DRIVER_PROFILES_RECORD_ID,
      permissions: {
        driver_extended_profiles_v1: currentMap,
        updatedAt: new Date().toISOString(),
        totalProfiles: Object.keys(currentMap).length,
      },
    });
    if (error) {
      console.warn('[DriverExtendedProfile] Erro ao persistir perfis estendidos no Supabase:', error);
    }
  } catch (err) {
    console.warn('[DriverExtendedProfile] Exceção ao persistir perfis estendidos no Supabase:', err);
  }
}

export async function removeDriverExtendedProfile(driverId: string): Promise<void> {
  if (!driverId) return;
  const currentMap = { ...(await fetchDriverExtendedProfiles(true)) };
  if (!(driverId in currentMap)) return;
  delete currentMap[driverId];
  writeLocalCache(currentMap);

  try {
    await supabase.from('profile_permissions').upsert({
      id: SUPABASE_DRIVER_PROFILES_RECORD_ID,
      permissions: {
        driver_extended_profiles_v1: currentMap,
        updatedAt: new Date().toISOString(),
        totalProfiles: Object.keys(currentMap).length,
      },
    });
  } catch (err) {
    console.warn('[DriverExtendedProfile] Falha ao remover perfil estendido:', err);
  }
}
