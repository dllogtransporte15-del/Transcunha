import { supabase } from '../supabase';
import type { Contract, Cargo, Shipment } from '../types';
import { ShipmentStatus } from '../types';

const STORAGE_KEY = 'transcunha_contracts';

export function getContracts(): Contract[] {
  let localList: Contract[] = [];
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        localList = JSON.parse(raw);
      }
    } catch (err) {
      console.warn('Erro ao ler contratos do localStorage:', err);
    }
  }
  return localList.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

export async function fetchRemoteContracts(): Promise<Contract[]> {
  const localList = getContracts();
  try {
    const { data, error } = await supabase
      .from('contracts')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      const remoteList: Contract[] = data.map(row => ({
        id: row.id,
        name: row.name,
        type: row.type === 'destino' ? 'destino' : 'origem',
        locationId: row.location_id || undefined,
        locationName: row.location_name || undefined,
        clientId: row.client_id || undefined,
        productId: row.product_id || undefined,
        totalVolume: Number(row.total_volume) || 0,
        hasDailyCadence: Boolean(row.has_daily_cadence),
        dailyCadenceType: row.daily_cadence_type || undefined,
        dailyCadenceValue: row.daily_cadence_value != null ? Number(row.daily_cadence_value) : undefined,
        dailyCadenceSchedule: row.daily_cadence_schedule && typeof row.daily_cadence_schedule === 'object' ? row.daily_cadence_schedule : undefined,
        startDate: row.start_date || undefined,
        endDate: row.end_date || undefined,
        status: row.status || 'Ativo',
        notes: row.notes || undefined,
        createdAt: row.created_at || new Date().toISOString(),
        updatedAt: row.updated_at || undefined,
      }));

      const map = new Map<string, Contract>();
      localList.forEach(item => map.set(item.id, item));
      remoteList.forEach(item => map.set(item.id, item));

      const merged = Array.from(map.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      }
      return merged;
    }
  } catch {
    // Fallback silencioso se a tabela contracts ainda não estiver criada no Supabase
  }
  return localList;
}

export async function saveContract(
  data: Partial<Contract> & { name: string; type: 'origem' | 'destino'; totalVolume: number }
): Promise<Contract[]> {
  const current = getContracts();
  const isEditing = Boolean(data.id);
  const nowIso = new Date().toISOString();
  const id = isEditing
    ? (data.id as string)
    : `CTR-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

  const record: Contract = {
    id,
    name: data.name.trim(),
    type: data.type,
    locationId: data.locationId || undefined,
    locationName: data.locationName?.trim() || undefined,
    clientId: data.clientId || undefined,
    productId: data.productId || undefined,
    totalVolume: Number(data.totalVolume) || 0,
    hasDailyCadence: Boolean(data.hasDailyCadence),
    dailyCadenceType: data.hasDailyCadence ? (data.dailyCadenceType || 'vehicles') : undefined,
    dailyCadenceValue: data.hasDailyCadence && data.dailyCadenceValue != null ? Number(data.dailyCadenceValue) : undefined,
    dailyCadenceSchedule: data.hasDailyCadence && data.dailyCadenceSchedule && Object.keys(data.dailyCadenceSchedule).length > 0
      ? data.dailyCadenceSchedule
      : undefined,
    startDate: data.startDate || undefined,
    endDate: data.endDate || undefined,
    status: data.status || 'Ativo',
    notes: data.notes?.trim() || undefined,
    createdAt: data.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const existingIdx = current.findIndex(c => c.id === record.id);
  let updated: Contract[];
  if (existingIdx >= 0) {
    updated = [...current];
    updated[existingIdx] = { ...updated[existingIdx], ...record };
  } else {
    updated = [record, ...current];
  }

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch (err) {
      console.warn('Erro ao salvar contrato no localStorage:', err);
    }
  }

  try {
    await supabase.from('contracts').upsert({
      id: record.id,
      name: record.name,
      type: record.type,
      location_id: record.locationId || null,
      location_name: record.locationName || null,
      client_id: record.clientId || null,
      product_id: record.productId || null,
      total_volume: record.totalVolume,
      has_daily_cadence: record.hasDailyCadence,
      daily_cadence_type: record.dailyCadenceType || null,
      daily_cadence_value: record.dailyCadenceValue ?? null,
      daily_cadence_schedule: record.dailyCadenceSchedule || null,
      start_date: record.startDate || null,
      end_date: record.endDate || null,
      status: record.status,
      notes: record.notes || null,
      created_at: record.createdAt,
      updated_at: record.updatedAt,
    });
  } catch {
    // Falha silenciosa se a tabela ainda não existir no Supabase
  }

  return updated;
}

export async function deleteContract(id: string): Promise<Contract[]> {
  const current = getContracts();
  const updated = current.filter(item => item.id !== id);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch (err) {
      console.warn('Erro ao excluir contrato do localStorage:', err);
    }
  }

  try {
    await supabase.from('contracts').delete().eq('id', id);
  } catch {
    // Falha silenciosa
  }

  return updated;
}

export interface ContractMetrics {
  linkedCargos: Cargo[];
  linkedShipmentsCount: number;
  deliveredVolume: number; // Descarregado / Entregue (Verde)
  loadedVolume: number; // Carregado / Em trânsito (Azul)
  scheduledVolume: number; // Agendado / Ordem para carregar (Âmbar)
  consumedVolume: number; // Total comprometido (delivered + loaded + scheduled)
  remainingVolume: number; // Saldo restante do contrato
  deliveredPercent: number;
  loadedPercent: number;
  scheduledPercent: number;
  percentUsed: number; // 0..100+
  todayVehicles: number; // Veículos embarcados/programados hoje
  todayTonnage: number; // Toneladas embarcadas/programadas hoje
  cadenceCurrent: number; // Valor atual hoje (veículos ou toneladas conforme dailyCadenceType)
  cadenceTarget: number; // Meta diária de hoje
  cadencePercent: number;
  isCadenceMet: boolean;
  scheduledDaysCount: number;
  upcomingCadence: Array<{ date: string; value: number }>;
}

const DELIVERED_STATUSES = new Set<ShipmentStatus>([
  ShipmentStatus.ValidacaoTicket,
  ShipmentStatus.AguardandoPagamentoSaldo,
  ShipmentStatus.Finalizado,
]);

const LOADED_STATUSES = new Set<ShipmentStatus>([
  ShipmentStatus.AguardandoFiscal,
  ShipmentStatus.AguardandoAdiantamento,
  ShipmentStatus.AguardandoAgendamento,
  ShipmentStatus.AguardandoDescarga,
]);

function getLocalDateKey(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const trimmed = String(dateStr).trim();
  // Formato DD/MM/YYYY ...
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }
  // Formato YYYY-MM-DD...
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  const d = new Date(trimmed);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calcula saldo consumido, saldo restante e cumprimento da cadência diária de um contrato,
 * somando TODOS os embarques ativos de TODAS as cargas vinculadas a esse contrato.
 */
export function calculateContractMetrics(
  contract: Contract,
  cargos: Cargo[],
  shipments: Shipment[],
  referenceDateKey?: string
): ContractMetrics {
  const todayKey = referenceDateKey || getTodayDateKey();

  const linkedCargos = cargos.filter(c =>
    contract.type === 'origem'
      ? c.originContractId === contract.id
      : c.destinationContractId === contract.id
  );
  const linkedCargoIds = new Set(linkedCargos.map(c => c.id));

  let deliveredVolume = 0;
  let loadedVolume = 0;
  let scheduledVolume = 0;
  let linkedShipmentsCount = 0;
  let todayVehicles = 0;
  let todayTonnage = 0;

  for (const s of shipments) {
    if (!linkedCargoIds.has(s.cargoId)) continue;
    if (
      s.status === ShipmentStatus.Cancelado ||
      (s as any).isComplementar
    ) {
      continue;
    }

    linkedShipmentsCount += 1;
    const tonnage = Number(s.unloadedTonnage) > 0
      ? Number(s.unloadedTonnage)
      : (Number(s.shipmentTonnage) || 0);

    if (DELIVERED_STATUSES.has(s.status)) {
      deliveredVolume += tonnage;
    } else if (LOADED_STATUSES.has(s.status)) {
      loadedVolume += tonnage;
    } else {
      scheduledVolume += tonnage;
    }

    const shipDateKey =
      getLocalDateKey(s.scheduledDate) ||
      getLocalDateKey((s as any).cteEmissionDate) ||
      getLocalDateKey(s.createdAt);

    if (shipDateKey === todayKey) {
      todayVehicles += 1;
      todayTonnage += tonnage;
    }
  }

  const consumedVolume = deliveredVolume + loadedVolume + scheduledVolume;
  const totalVol = Number(contract.totalVolume) || 0;
  const remainingVolume = Math.max(0, Number((totalVol - consumedVolume).toFixed(3)));
  const percentUsed = totalVol > 0 ? Number(((consumedVolume / totalVol) * 100).toFixed(1)) : 0;
  const deliveredPercent = totalVol > 0 ? Number(((deliveredVolume / totalVol) * 100).toFixed(1)) : 0;
  const loadedPercent = totalVol > 0 ? Number(((loadedVolume / totalVol) * 100).toFixed(1)) : 0;
  const scheduledPercent = totalVol > 0 ? Number(((scheduledVolume / totalVol) * 100).toFixed(1)) : 0;

  const scheduleEntries = contract.dailyCadenceSchedule
    ? Object.entries(contract.dailyCadenceSchedule)
        .filter(([, v]) => Number(v) > 0)
        .map(([date, value]) => ({ date, value: Number(value) }))
        .sort((a, b) => a.date.localeCompare(b.date))
    : [];

  const hasCustomSchedule = scheduleEntries.length > 0;
  const todayScheduledTarget = contract.dailyCadenceSchedule?.[todayKey];
  const cadenceTarget = contract.hasDailyCadence
    ? (hasCustomSchedule
        ? (todayScheduledTarget != null ? Number(todayScheduledTarget) : 0)
        : (Number(contract.dailyCadenceValue) || 0))
    : 0;
  const cadenceCurrent = contract.hasDailyCadence
    ? (contract.dailyCadenceType === 'tonnage' ? Number(todayTonnage.toFixed(2)) : todayVehicles)
    : 0;
  const cadencePercent = cadenceTarget > 0 ? Math.min(100, Number(((cadenceCurrent / cadenceTarget) * 100).toFixed(1))) : 0;
  const isCadenceMet = cadenceTarget > 0 && cadenceCurrent >= cadenceTarget;
  const upcomingCadence = scheduleEntries.filter(e => e.date >= todayKey).slice(0, 5);

  return {
    linkedCargos,
    linkedShipmentsCount,
    deliveredVolume: Number(deliveredVolume.toFixed(3)),
    loadedVolume: Number(loadedVolume.toFixed(3)),
    scheduledVolume: Number(scheduledVolume.toFixed(3)),
    consumedVolume: Number(consumedVolume.toFixed(3)),
    remainingVolume,
    deliveredPercent,
    loadedPercent,
    scheduledPercent,
    percentUsed,
    todayVehicles,
    todayTonnage: Number(todayTonnage.toFixed(3)),
    cadenceCurrent,
    cadenceTarget,
    cadencePercent,
    isCadenceMet,
    scheduledDaysCount: scheduleEntries.length,
    upcomingCadence,
  };
}

export interface ContractValidationResult {
  allowed: boolean;
  reason?: string;
  contract?: Contract;
}

/**
 * Valida se um novo embarque (com determinada tonelagem e data) respeita:
 * 1) O saldo total do contrato de Origem e/ou Destino vinculado à carga (somando todas as cargas do contrato).
 * 2) A cadência diária estipulada para a data do embarque (por número de veículos ou toneladas).
 */
export function validateContractLimitsForShipment(
  cargo: Cargo | undefined,
  newShipmentTonnage: number,
  scheduledDate: string | undefined,
  contracts: Contract[],
  cargos: Cargo[],
  shipments: Shipment[]
): ContractValidationResult {
  if (!cargo) return { allowed: true };

  const targetContractIds = [
    cargo.originContractId,
    cargo.destinationContractId,
  ].filter((id): id is string => Boolean(id));

  if (targetContractIds.length === 0) return { allowed: true };

  const dateKey = getLocalDateKey(scheduledDate) || getTodayDateKey();
  const [y, m, d] = dateKey.split('-');
  const dateBr = y && m && d ? `${d}/${m}/${y}` : dateKey;
  const ton = Number(newShipmentTonnage) || 0;

  for (const contractId of targetContractIds) {
    const contract = contracts.find(c => c.id === contractId);
    if (!contract || contract.status !== 'Ativo') continue;

    const metrics = calculateContractMetrics(contract, cargos, shipments, dateKey);
    const tipoLabel = contract.type === 'origem' ? 'Origem' : 'Destino';

    // 1. Trava de Saldo Total do Contrato (global entre todas as cargas vinculadas)
    const projectedTotal = Number((metrics.consumedVolume + ton).toFixed(3));
    if (contract.totalVolume > 0 && projectedTotal > contract.totalVolume + 0.001) {
      return {
        allowed: false,
        contract,
        reason: `Saldo do Contrato de ${tipoLabel} "${contract.name}" excedido! Saldo disponível: ${metrics.remainingVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t de ${contract.totalVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t (${metrics.consumedVolume.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t já comprometidos entre as cargas vinculadas). Este embarque de ${ton.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t ultrapassa o limite.`,
      };
    }

    // 2. Trava de Cadência Diária para a data selecionada
    if (contract.hasDailyCadence) {
      const hasCustomSchedule = Boolean(
        contract.dailyCadenceSchedule && Object.keys(contract.dailyCadenceSchedule).length > 0
      );
      const dayTarget = hasCustomSchedule
        ? Number(contract.dailyCadenceSchedule?.[dateKey] || 0)
        : Number(contract.dailyCadenceValue || 0);

      if (hasCustomSchedule && dayTarget <= 0) {
        return {
          allowed: false,
          contract,
          reason: `Cadência bloqueada no Contrato de ${tipoLabel} "${contract.name}": não há cadência liberada no calendário para a data ${dateBr}.`,
        };
      }

      if (dayTarget > 0) {
        if (contract.dailyCadenceType === 'tonnage') {
          const projectedDayTon = Number((metrics.todayTonnage + ton).toFixed(3));
          if (projectedDayTon > dayTarget + 0.001) {
            const remainingDayTon = Math.max(0, Number((dayTarget - metrics.todayTonnage).toFixed(2)));
            return {
              allowed: false,
              contract,
              reason: `Cadência diária excedida no Contrato de ${tipoLabel} "${contract.name}" em ${dateBr}: meta de ${dayTarget.toLocaleString('pt-BR')} t/dia (${metrics.todayTonnage.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} t já marcados; restam ${remainingDayTon.toLocaleString('pt-BR')} t para esta data).`,
            };
          }
        } else {
          // Veículos por dia
          if (metrics.todayVehicles + 1 > dayTarget) {
            return {
              allowed: false,
              contract,
              reason: `Cadência diária atingida no Contrato de ${tipoLabel} "${contract.name}" em ${dateBr}: já existem ${metrics.todayVehicles}/${dayTarget} veículo(s) marcados para esta data.`,
            };
          }
        }
      }
    }
  }

  return { allowed: true };
}
