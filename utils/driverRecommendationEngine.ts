import {
  FreightCalculationType,
  ShipmentStatus,
  normalizeVehicleSetType,
  type Cargo,
  type Driver,
  type Product,
  type Shipment,
  type Vehicle,
  type VehicleBodyType,
  type VehicleSetType,
} from '../types';
import { getDistanceKm, findCityCoords } from './distance';
import { getCoordsSync } from './geocoding';
import { getDDDsFromCity } from './ddd';
import { normalizeCpfDigits } from '../services/driverExtendedProfileService';
import { normalizeNameKey, normalizePlateKey } from './atuaDriversImportParser';
import { appendTranscunhaAppFooter } from '../services/whatsappService';

export const DEFAULT_HOME_RADIUS_KM = 120;
export const DEFAULT_ROUTE_RADIUS_KM = 100;

export type ProbabilityTier = 'muito_alta' | 'alta' | 'media' | 'moderada';
export type VehicleMatchStatus = 'full' | 'partial' | 'unknown' | 'mismatch';
export type BroadcastPresetId = 'direta_personalizada' | 'padrao_transcunha' | 'frete_retorno';

export interface ScoreFactor {
  key: string;
  label: string;
  points: number;
  maxPoints: number;
}

export interface RecommendedDriverItem {
  driver: Driver;
  acceptanceScore: number; // 0..100
  probabilityTier: ProbabilityTier;
  scoreBreakdown: ScoreFactor[];

  // Proximidade do Endereço Residencial (Raio 120 km)
  homeCityLabel: string;
  homeDistanceToOriginKm: number | null;
  homeDistanceToDestKm: number | null;
  matchesHomeOrigin: boolean;
  matchesHomeDest: boolean;

  // Rotas Semelhantes no Histórico (Raio 100 km)
  similarFullRouteCount: number; // Origem <= 100km E Destino <= 100km (ida ou volta)
  similarOriginTripCount: number; // Viagens passando <= 100km da Origem
  similarDestTripCount: number; // Viagens passando <= 100km do Destino
  closestRouteOriginKm: number | null;
  closestRouteDestKm: number | null;
  matchesSimilarRoute: boolean;
  sampleSimilarRoute?: string;

  // Histórico geral & Fidelidade
  totalValidTrips: number;
  finalizedTrips: number;
  lastTripDate?: string;
  daysSinceLastTrip: number | null;

  // Veículo / Conjunto
  vehiclePlate?: string;
  vehicleSetType?: string;
  vehicleBodyType?: string;
  vehicleMatch: VehicleMatchStatus;

  // Prontidão operacional
  isAvailableNow: boolean;
  activeShipmentStatus?: ShipmentStatus;
  grStatusLabel?: string;
  isGrEnabled: boolean;
  isCnhValid: boolean;
  isCnhExpired: boolean;
  hasValidPhone: boolean;
  dddMatches: boolean;
  driverDdd: string;

  // Motivos legíveis para badges
  highlightBadges: Array<{
    text: string;
    tone: 'emerald' | 'blue' | 'indigo' | 'amber' | 'purple' | 'rose' | 'slate';
  }>;
  matchedShipments: Shipment[];
}

export interface RecommendationComputeOptions {
  homeRadiusKm?: number;
  routeRadiusKm?: number;
  originCoordsOverride?: { lat: number; lng: number } | null;
  destCoordsOverride?: { lat: number; lng: number } | null;
  extraCityCoords?: Record<string, { lat: number; lng: number }>;
}

const BUSY_SHIPMENT_STATUSES = new Set<ShipmentStatus>([
  ShipmentStatus.PreCadastro,
  ShipmentStatus.AguardandoSeguradora,
  ShipmentStatus.AguardandoCarregamento,
  ShipmentStatus.AguardandoNota,
  ShipmentStatus.AguardandoFiscal,
  ShipmentStatus.AguardandoAdiantamento,
  ShipmentStatus.AguardandoAgendamento,
  ShipmentStatus.AguardandoDescarga,
]);

export function resolveCityCoordsInstant(
  query?: string | null,
  extraCityCoords?: Record<string, { lat: number; lng: number }>
): { lat: number; lng: number } | null {
  if (!query || !query.trim()) return null;
  const trimmed = query.trim();

  if (extraCityCoords && extraCityCoords[trimmed]) {
    return extraCityCoords[trimmed];
  }

  const fromGeo = getCoordsSync(trimmed);
  if (fromGeo) return fromGeo;

  const fromLogistics = findCityCoords(trimmed);
  if (fromLogistics) return fromLogistics;

  // Tenta extrair antes de "/" ou "(" (ex: "Rio Verde GO / Montividiu")
  const firstSegment = trimmed.split(/[/(]/)[0]?.trim();
  if (firstSegment && firstSegment !== trimmed) {
    const segGeo = getCoordsSync(firstSegment) || findCityCoords(firstSegment);
    if (segGeo) return segGeo;
  }

  return null;
}

export function buildDriverCityQuery(driver: Driver): string {
  const city = (driver.city || '').trim();
  const state = (driver.state || '').trim();
  if (city && state) return `${city}, ${state}`;
  if (city) return city;
  if (driver.birthplace && driver.birthplace.trim()) return driver.birthplace.trim();
  return '';
}

function isDateExpiredIso(isoDate?: string): boolean {
  if (!isoDate) return false;
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  return new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59`).getTime() < Date.now();
}

function evaluateVehicleCompatibility(
  cargoAllowed: { setType: VehicleSetType; bodyTypes: VehicleBodyType[] }[] | undefined,
  driverSet?: string,
  driverBody?: string
): VehicleMatchStatus {
  if (!cargoAllowed || cargoAllowed.length === 0) return 'unknown';
  if (!driverSet && !driverBody) return 'unknown';

  const norm = (s?: string) =>
    (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .trim();

  const canonicalDriverSet = normalizeVehicleSetType(driverSet);
  const dSet = norm(canonicalDriverSet || driverSet);
  const dBody = norm(driverBody);

  let setMatched = false;
  let bodyMatched = false;
  let fullMatched = false;

  for (const allowed of cargoAllowed) {
    const canonicalAllowedSet = normalizeVehicleSetType(allowed.setType);
    const aSet = norm(canonicalAllowedSet || allowed.setType);
    const sOk =
      Boolean(dSet) &&
      (dSet === aSet ||
        (canonicalDriverSet && canonicalAllowedSet && canonicalDriverSet === canonicalAllowedSet) ||
        (dSet.includes('RODOTREM') && aSet.includes('RODOTREM')) ||
        (dSet.includes('BITREM') && aSet.includes('BITREM')) ||
        (dSet.includes('VANDERLEIA') && aSet.includes('VANDERLEIA')) ||
        (dSet.includes('CAVALO 4E') && aSet.includes('CAVALO 4E')) ||
        (dSet.includes('CARRETA 4E') && aSet.includes('CARRETA 4E')) ||
        (dSet.includes('TRUCADA') && aSet.includes('TRUCADA')) ||
        (dSet.includes('LS') && aSet.includes('LS') && !aSet.includes('BITREM')) ||
        (dSet.includes('BITRUCK') && aSet.includes('BITRUCK')) ||
        (dSet.includes('TRUCK') && !dSet.includes('BITRUCK') && aSet.includes('TRUCK') && !aSet.includes('BITRUCK')));

    const bOk =
      Boolean(dBody) &&
      (allowed.bodyTypes || []).some(bt => {
        const ab = norm(bt);
        return (
          dBody === ab ||
          (dBody.includes('GRANELEIR') && ab.includes('GRANELEIR')) ||
          (dBody.includes('BASCUL') && ab.includes('BASCUL')) ||
          (dBody.includes('SIDER') && ab.includes('SIDER')) ||
          (dBody.includes('BAU') && ab.includes('BAU')) ||
          (dBody.includes('TANQUE') && ab.includes('TANQUE')) ||
          (dBody.includes('CACAMBA') && ab.includes('BASCUL'))
        );
      });

    if (sOk) setMatched = true;
    if (bOk) bodyMatched = true;
    if (sOk && bOk) fullMatched = true;
  }

  if (fullMatched) return 'full';
  if (setMatched && !dBody) return 'full';
  if (bodyMatched && !dSet) return 'partial';
  if (setMatched || bodyMatched) return 'partial';
  return 'mismatch';
}

function getProbabilityTier(score: number): ProbabilityTier {
  if (score >= 75) return 'muito_alta';
  if (score >= 55) return 'alta';
  if (score >= 35) return 'media';
  return 'moderada';
}

/**
 * Calcula e ranqueia motoristas indicados para a carga atual:
 * - Endereço residencial dentro de `homeRadiusKm` (padrão 120 km) da Origem OU do Destino
 * - Rotas semelhantes no histórico dentro de `routeRadiusKm` (padrão 100 km) da Origem E/OU do Destino
 * - Score inteligente (0-100%) de probabilidade de aceite da carga
 */
export function computeRecommendedDrivers(
  currentCargo: Cargo,
  drivers: Driver[],
  shipments: Shipment[],
  cargos: Cargo[],
  vehicles: Vehicle[] = [],
  options: RecommendationComputeOptions = {}
): {
  items: RecommendedDriverItem[];
  originCoords: { lat: number; lng: number } | null;
  destCoords: { lat: number; lng: number } | null;
  unresolvedCities: string[];
} {
  const homeRadiusKm = options.homeRadiusKm ?? DEFAULT_HOME_RADIUS_KM;
  const routeRadiusKm = options.routeRadiusKm ?? DEFAULT_ROUTE_RADIUS_KM;
  const extraCoords = options.extraCityCoords;

  const originCoords =
    options.originCoordsOverride ||
    currentCargo.originCoords ||
    resolveCityCoordsInstant(currentCargo.origin, extraCoords);

  const destCoords =
    options.destCoordsOverride ||
    currentCargo.destinationCoords ||
    resolveCityCoordsInstant(currentCargo.destination, extraCoords);

  const cargoOriginDDDs = getDDDsFromCity(currentCargo.origin);
  const cargoDestDDDs = getDDDsFromCity(currentCargo.destination);
  const targetDDDs = new Set<string>([...cargoOriginDDDs, ...cargoDestDDDs]);

  // Indexa cargos + coordenadas para lookup O(1)
  const cargoById = new Map<string, Cargo>();
  const cargoCoordsById = new Map<
    string,
    {
      origin: { lat: number; lng: number } | null;
      dest: { lat: number; lng: number } | null;
      label: string;
    }
  >();

  for (const c of cargos) {
    cargoById.set(c.id, c);
    cargoCoordsById.set(c.id, {
      origin: c.originCoords || resolveCityCoordsInstant(c.origin, extraCoords),
      dest: c.destinationCoords || resolveCityCoordsInstant(c.destination, extraCoords),
      label: `${c.origin} → ${c.destination}`,
    });
  }

  // Indexa embarques por CPF normalizado e Nome normalizado para evitar varredura O(N*M)
  const shipmentsByCpf = new Map<string, Shipment[]>();
  const shipmentsByName = new Map<string, Shipment[]>();
  for (const s of shipments) {
    const cpf = normalizeCpfDigits(s.driverCpf);
    if (cpf.length === 11) {
      const list = shipmentsByCpf.get(cpf) || [];
      list.push(s);
      shipmentsByCpf.set(cpf, list);
    }
    const nk = normalizeNameKey(s.driverName);
    if (nk) {
      const list = shipmentsByName.get(nk) || [];
      list.push(s);
      shipmentsByName.set(nk, list);
    }
  }

  // Indexa veículos por driverId e placa
  const vehicleByDriverId = new Map<string, Vehicle>();
  const vehicleByPlate = new Map<string, Vehicle>();
  for (const v of vehicles) {
    if (v.driverId && !vehicleByDriverId.has(v.driverId)) {
      vehicleByDriverId.set(v.driverId, v);
    }
    const pk = normalizePlateKey(v.plate);
    if (pk && !vehicleByPlate.has(pk)) {
      vehicleByPlate.set(pk, v);
    }
  }

  const unresolvedCitiesSet = new Set<string>();
  const targetStates = new Set<string>();
  const extractUf = (txt?: string) => {
    if (!txt) return '';
    const m = txt.trim().match(/\b(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b$/i);
    return m ? m[1].toUpperCase() : '';
  };
  const origUf = extractUf(currentCargo.origin);
  const destUf = extractUf(currentCargo.destination);
  if (origUf) targetStates.add(origUf);
  if (destUf) targetStates.add(destUf);

  const nowMs = Date.now();
  const items: RecommendedDriverItem[] = [];

  for (const driver of drivers) {
    if (!driver.active) continue;

    // 1. Coleta embarques do motorista (deduplicados por id)
    const dCpf = normalizeCpfDigits(driver.cpf);
    const dName = normalizeNameKey(driver.name);
    const matchedMap = new Map<string, Shipment>();
    if (dCpf.length === 11) {
      for (const s of shipmentsByCpf.get(dCpf) || []) matchedMap.set(s.id, s);
    }
    if (dName && dName.split(' ').length >= 2) {
      for (const s of shipmentsByName.get(dName) || []) {
        const sCpf = normalizeCpfDigits(s.driverCpf);
        if (dCpf.length !== 11 || sCpf.length !== 11 || sCpf === dCpf) {
          matchedMap.set(s.id, s);
        }
      }
    }
    const allDriverShipments = Array.from(matchedMap.values());
    const validShipments = allDriverShipments.filter(s => s.status !== ShipmentStatus.Cancelado);
    const finalizedShipments = validShipments.filter(s => s.status === ShipmentStatus.Finalizado);

    // 2. Avalia endereço residencial registrado (Raio 120 km da Origem e/ou Destino)
    const homeQuery = buildDriverCityQuery(driver);
    const homeCoords = resolveCityCoordsInstant(homeQuery, extraCoords);
    if (homeQuery && !homeCoords) {
      const driverState = (driver.state || '').trim().toUpperCase();
      if (!driverState || targetStates.size === 0 || targetStates.has(driverState)) {
        unresolvedCitiesSet.add(homeQuery);
      }
    }

    const homeDistanceToOriginKm =
      homeCoords && originCoords
        ? Math.round(getDistanceKm(homeCoords.lat, homeCoords.lng, originCoords.lat, originCoords.lng))
        : null;
    const homeDistanceToDestKm =
      homeCoords && destCoords
        ? Math.round(getDistanceKm(homeCoords.lat, homeCoords.lng, destCoords.lat, destCoords.lng))
        : null;

    const matchesHomeOrigin = homeDistanceToOriginKm !== null && homeDistanceToOriginKm <= homeRadiusKm;
    const matchesHomeDest = homeDistanceToDestKm !== null && homeDistanceToDestKm <= homeRadiusKm;

    // 3. Avalia rotas semelhantes no histórico (Raio 100 km da Origem e/ou Destino)
    let similarFullRouteCount = 0;
    let similarOriginTripCount = 0;
    let similarDestTripCount = 0;
    let closestRouteOriginKm: number | null = null;
    let closestRouteDestKm: number | null = null;
    let sampleSimilarRoute: string | undefined;

    let lastTripMs = 0;
    let lastTripDate: string | undefined;
    let lastShipmentPlate: string | undefined;
    let lastShipmentSet: string | undefined;
    let activeShipmentStatus: ShipmentStatus | undefined;

    for (const s of validShipments) {
      const sTime = new Date(s.scheduledDate || s.createdAt || 0).getTime() || 0;
      if (sTime > lastTripMs) {
        lastTripMs = sTime;
        lastTripDate = s.scheduledDate || s.createdAt;
        if (s.horsePlate) lastShipmentPlate = normalizePlateKey(s.horsePlate);
        if (s.vehicleSetType) lastShipmentSet = String(s.vehicleSetType);
      }

      // Verifica se está comprometido em viagem ativa recente (últimos 25 dias)
      if (BUSY_SHIPMENT_STATUSES.has(s.status)) {
        const ageDays = sTime > 0 ? (nowMs - sTime) / 86400000 : 0;
        if (ageDays <= 25) {
          activeShipmentStatus = s.status;
        }
      }

      const pastCoords = cargoCoordsById.get(s.cargoId);
      if (!pastCoords) continue;

      const pOrig = pastCoords.origin;
      const pDest = pastCoords.dest;

      const distOrigToPOrig =
        originCoords && pOrig ? getDistanceKm(originCoords.lat, originCoords.lng, pOrig.lat, pOrig.lng) : null;
      const distOrigToPDest =
        originCoords && pDest ? getDistanceKm(originCoords.lat, originCoords.lng, pDest.lat, pDest.lng) : null;
      const distDestToPDest =
        destCoords && pDest ? getDistanceKm(destCoords.lat, destCoords.lng, pDest.lat, pDest.lng) : null;
      const distDestToPOrig =
        destCoords && pOrig ? getDistanceKm(destCoords.lat, destCoords.lng, pOrig.lat, pOrig.lng) : null;

      // Rota completa semelhante (direta: Origem~Orig E Dest~Dest, ou inversa/retorno: Origem~Dest E Dest~Orig)
      const isDirectFullMatch =
        distOrigToPOrig !== null &&
        distOrigToPOrig <= routeRadiusKm &&
        distDestToPDest !== null &&
        distDestToPDest <= routeRadiusKm;
      const isReverseFullMatch =
        distOrigToPDest !== null &&
        distOrigToPDest <= routeRadiusKm &&
        distDestToPOrig !== null &&
        distDestToPOrig <= routeRadiusKm;

      if (isDirectFullMatch || isReverseFullMatch) {
        similarFullRouteCount++;
        if (!sampleSimilarRoute) sampleSimilarRoute = pastCoords.label;
      }

      const minNearOrigin = [distOrigToPOrig, distOrigToPDest].filter((v): v is number => v !== null);
      if (minNearOrigin.length > 0) {
        const bestOrig = Math.round(Math.min(...minNearOrigin));
        if (bestOrig <= routeRadiusKm) {
          similarOriginTripCount++;
          if (closestRouteOriginKm === null || bestOrig < closestRouteOriginKm) {
            closestRouteOriginKm = bestOrig;
          }
          if (!sampleSimilarRoute) sampleSimilarRoute = pastCoords.label;
        }
      }

      const minNearDest = [distDestToPDest, distDestToPOrig].filter((v): v is number => v !== null);
      if (minNearDest.length > 0) {
        const bestDest = Math.round(Math.min(...minNearDest));
        if (bestDest <= routeRadiusKm) {
          similarDestTripCount++;
          if (closestRouteDestKm === null || bestDest < closestRouteDestKm) {
            closestRouteDestKm = bestDest;
          }
          if (!sampleSimilarRoute) sampleSimilarRoute = pastCoords.label;
        }
      }
    }

    const matchesSimilarRoute =
      similarFullRouteCount > 0 || similarOriginTripCount > 0 || similarDestTripCount > 0;

    // Regra de elegibilidade refinada: precisa atender raio de endereço (120km) OU raio de rota semelhante (100km)
    if (!matchesHomeOrigin && !matchesHomeDest && !matchesSimilarRoute) {
      continue;
    }

    // 4. Veículo / Conjunto / Carroceria
    const linkedVeh =
      vehicleByDriverId.get(driver.id) ||
      (driver.vehiclePlate ? vehicleByPlate.get(normalizePlateKey(driver.vehiclePlate)) : undefined) ||
      (lastShipmentPlate ? vehicleByPlate.get(lastShipmentPlate) : undefined);

    const vehiclePlate = driver.vehiclePlate || lastShipmentPlate || linkedVeh?.plate;
    const vehicleSetType = driver.vehicleSetType || lastShipmentSet || linkedVeh?.setType;
    const vehicleBodyType = driver.vehicleBodyType || linkedVeh?.bodyType;
    const vehicleMatch = evaluateVehicleCompatibility(
      currentCargo.allowedVehicleTypes,
      vehicleSetType,
      vehicleBodyType
    );

    // 5. Prontidão, GR, CNH, Disponibilidade e Telefone
    const phoneDigits = (driver.phone || '').replace(/\D/g, '');
    const normalizedPhoneDigits =
      phoneDigits.startsWith('55') && phoneDigits.length >= 12 ? phoneDigits.slice(2) : phoneDigits;
    const hasValidPhone = normalizedPhoneDigits.length >= 10;
    const driverDdd = normalizedPhoneDigits.slice(0, 2);
    const dddMatches = Boolean(driverDdd && targetDDDs.has(driverDdd));

    const isGrEnabled = (driver.atuaRiskStatus || '').toUpperCase().includes('HABILIT');
    const isCnhExpired = isDateExpiredIso(driver.cnhExpirationDate);
    const isCnhValid = Boolean(driver.cnhExpirationDate && !isCnhExpired);
    const isAvailableNow = !activeShipmentStatus;
    const daysSinceLastTrip = lastTripMs > 0 ? Math.max(0, Math.floor((nowMs - lastTripMs) / 86400000)) : null;

    // 6. Cálculo Transparente do Score de Probabilidade de Aceite (0 a 100 pts)
    const scoreBreakdown: ScoreFactor[] = [];

    // Fator 1: Aderência de Rota Histórica (até 35 pts)
    let routePts = 0;
    if (similarFullRouteCount > 0) {
      routePts = Math.min(35, 28 + (similarFullRouteCount - 1) * 3);
    } else if (similarOriginTripCount > 0 && similarDestTripCount > 0) {
      routePts = 24;
    } else if (similarOriginTripCount > 0 || similarDestTripCount > 0) {
      const bestDist = Math.min(
        closestRouteOriginKm ?? 999,
        closestRouteDestKm ?? 999
      );
      const proximityBonus = bestDist <= 30 ? 6 : bestDist <= 65 ? 3 : 0;
      const freqBonus = Math.min(4, Math.max(similarOriginTripCount, similarDestTripCount) - 1);
      routePts = Math.min(20, 10 + proximityBonus + freqBonus);
    }
    scoreBreakdown.push({
      key: 'route',
      label: 'Rotas Semelhantes (≤100km)',
      points: routePts,
      maxPoints: 35,
    });

    // Fator 2: Endereço Residencial Registrado (até 25 pts)
    let homePts = 0;
    if (matchesHomeOrigin && homeDistanceToOriginKm !== null) {
      const originHomeScore =
        homeDistanceToOriginKm <= 30
          ? 23
          : homeDistanceToOriginKm <= 65
          ? 19
          : homeDistanceToOriginKm <= 95
          ? 15
          : 12;
      homePts = Math.max(homePts, originHomeScore);
    }
    if (matchesHomeDest && homeDistanceToDestKm !== null) {
      const destHomeScore =
        homeDistanceToDestKm <= 30
          ? 21
          : homeDistanceToDestKm <= 65
          ? 17
          : homeDistanceToDestKm <= 95
          ? 14
          : 11;
      homePts = Math.max(homePts, destHomeScore);
    }
    if (matchesHomeOrigin && matchesHomeDest) {
      homePts = 25;
    }
    scoreBreakdown.push({
      key: 'home',
      label: 'Endereço Registrado (≤120km)',
      points: homePts,
      maxPoints: 25,
    });

    // Fator 3: Compatibilidade de Veículo / Conjunto (até 15 pts)
    let vehiclePts = 0;
    if (vehicleMatch === 'full') vehiclePts = 15;
    else if (vehicleMatch === 'partial') vehiclePts = 9;
    else if (vehicleMatch === 'unknown') vehiclePts = 5;
    else vehiclePts = 0;
    scoreBreakdown.push({
      key: 'vehicle',
      label: 'Compatibilidade Veículo/Conjunto',
      points: vehiclePts,
      maxPoints: 15,
    });

    // Fator 4: Fidelidade & Recência Transcunha (até 12 pts)
    let loyaltyPts = 0;
    if (finalizedShipments.length >= 5) loyaltyPts += 7;
    else if (finalizedShipments.length >= 2) loyaltyPts += 5;
    else if (finalizedShipments.length >= 1) loyaltyPts += 3;
    else if (validShipments.length >= 1) loyaltyPts += 2;

    if (daysSinceLastTrip !== null) {
      if (daysSinceLastTrip <= 30) loyaltyPts += 5;
      else if (daysSinceLastTrip <= 90) loyaltyPts += 3;
      else if (daysSinceLastTrip <= 180) loyaltyPts += 1;
    }
    scoreBreakdown.push({
      key: 'loyalty',
      label: 'Fidelidade & Recência',
      points: Math.min(12, loyaltyPts),
      maxPoints: 12,
    });

    // Fator 5: Prontidão Documental & GR (até 8 pts)
    let compliancePts = 0;
    if (isGrEnabled) compliancePts += 4;
    if (isCnhValid) compliancePts += 4;
    else if (!isCnhExpired && driver.cnh) compliancePts += 2;
    scoreBreakdown.push({
      key: 'compliance',
      label: 'GR Atua & CNH Regular',
      points: compliancePts,
      maxPoints: 8,
    });

    // Fator 6: Disponibilidade & Contato Direto (até 5 pts)
    let readyPts = 0;
    if (isAvailableNow) readyPts += 3;
    if (hasValidPhone && (driver.isWhatsapp || dddMatches)) readyPts += 2;
    else if (hasValidPhone) readyPts += 1;
    scoreBreakdown.push({
      key: 'readiness',
      label: 'Disponibilidade & WhatsApp',
      points: readyPts,
      maxPoints: 5,
    });

    const acceptanceScore = Math.min(
      100,
      Math.max(1, scoreBreakdown.reduce((acc, f) => acc + f.points, 0))
    );

    // 7. Monta badges informativos claros
    const highlightBadges: RecommendedDriverItem['highlightBadges'] = [];
    if (similarFullRouteCount > 0) {
      highlightBadges.push({
        text: `Rota semelhante (${similarFullRouteCount}x · ≤${routeRadiusKm}km)`,
        tone: 'emerald',
      });
    } else {
      if (similarOriginTripCount > 0) {
        highlightBadges.push({
          text: `Operou perto da Origem (${closestRouteOriginKm ?? 0}km · ${similarOriginTripCount}x)`,
          tone: 'blue',
        });
      }
      if (similarDestTripCount > 0) {
        highlightBadges.push({
          text: `Operou perto do Destino (${closestRouteDestKm ?? 0}km · ${similarDestTripCount}x)`,
          tone: 'indigo',
        });
      }
    }

    if (matchesHomeOrigin && homeDistanceToOriginKm !== null) {
      highlightBadges.push({
        text: `Mora a ${homeDistanceToOriginKm}km da Origem`,
        tone: 'emerald',
      });
    }
    if (matchesHomeDest && homeDistanceToDestKm !== null) {
      highlightBadges.push({
        text: `Mora a ${homeDistanceToDestKm}km do Destino (Retorno)`,
        tone: 'purple',
      });
    }
    if (vehicleMatch === 'full') {
      highlightBadges.push({
        text: `Conjunto compatível${vehicleSetType ? ` (${vehicleSetType})` : ''}`,
        tone: 'blue',
      });
    } else if (vehicleMatch === 'mismatch') {
      highlightBadges.push({
        text: `Conferir conjunto${vehicleSetType ? ` (${vehicleSetType})` : ''}`,
        tone: 'amber',
      });
    }
    if (isGrEnabled) {
      highlightBadges.push({ text: 'GR Habilitada', tone: 'emerald' });
    }
    if (isCnhExpired) {
      highlightBadges.push({ text: 'CNH Vencida', tone: 'rose' });
    }
    if (!isAvailableNow && activeShipmentStatus) {
      highlightBadges.push({ text: `Em viagem (${activeShipmentStatus})`, tone: 'amber' });
    }

    items.push({
      driver,
      acceptanceScore,
      probabilityTier: getProbabilityTier(acceptanceScore),
      scoreBreakdown,
      homeCityLabel: homeQuery || [driver.city, driver.state].filter(Boolean).join(' / '),
      homeDistanceToOriginKm,
      homeDistanceToDestKm,
      matchesHomeOrigin,
      matchesHomeDest,
      similarFullRouteCount,
      similarOriginTripCount,
      similarDestTripCount,
      closestRouteOriginKm,
      closestRouteDestKm,
      matchesSimilarRoute,
      sampleSimilarRoute,
      totalValidTrips: validShipments.length,
      finalizedTrips: finalizedShipments.length,
      lastTripDate,
      daysSinceLastTrip,
      vehiclePlate,
      vehicleSetType,
      vehicleBodyType,
      vehicleMatch,
      isAvailableNow,
      activeShipmentStatus,
      grStatusLabel: driver.atuaRiskStatus,
      isGrEnabled,
      isCnhValid,
      isCnhExpired,
      hasValidPhone,
      dddMatches,
      driverDdd,
      highlightBadges,
      matchedShipments: validShipments.sort((a, b) => {
        const tA = new Date(a.scheduledDate || a.createdAt || 0).getTime() || 0;
        const tB = new Date(b.scheduledDate || b.createdAt || 0).getTime() || 0;
        return tB - tA;
      }),
    });
  }

  // Ordenação padrão: Maior probabilidade de aceite → Rota semelhante → Mais perto da origem
  items.sort((a, b) => {
    if (b.acceptanceScore !== a.acceptanceScore) return b.acceptanceScore - a.acceptanceScore;
    if (b.similarFullRouteCount !== a.similarFullRouteCount) return b.similarFullRouteCount - a.similarFullRouteCount;
    const distA = Math.min(a.homeDistanceToOriginKm ?? 9999, a.homeDistanceToDestKm ?? 9999);
    const distB = Math.min(b.homeDistanceToOriginKm ?? 9999, b.homeDistanceToDestKm ?? 9999);
    return distA - distB;
  });

  return {
    items,
    originCoords,
    destCoords,
    unresolvedCities: Array.from(unresolvedCitiesSet),
  };
}

/**
 * Formata os detalhes comerciais oficiais da carga para divulgação no WhatsApp
 */
export function buildCargoBroadcastMessage(
  cargo: Cargo,
  products: Product[],
  preset: BroadcastPresetId = 'direta_personalizada'
): string {
  const product = products.find(p => p.id === cargo.productId)?.name?.toUpperCase() || 'CARGA GERAL';
  const origin = (cargo.origin || '').toUpperCase();
  const destination = (cargo.destination || '').toUpperCase();

  const isFixed = cargo.freightCalculationType === FreightCalculationType.FixedTotal;
  const freightLegs = cargo.freightLegs && cargo.freightLegs.length > 0 ? cargo.freightLegs : null;

  const pjValue = isFixed
    ? cargo.driverFreightTotalFixedPj ||
      (freightLegs ? freightLegs.reduce((sum, l) => sum + (l.driverFreightTotalFixedPj || 0), 0) : 0) ||
      cargo.driverFreightValuePerTon ||
      0
    : freightLegs
    ? freightLegs.reduce((sum, l) => sum + (Number(l.driverFreightValuePerTon) || 0), 0)
    : Number(cargo.driverFreightValuePerTon) || 0;

  const hasPjToll = cargo.driverFreightHasToll || freightLegs?.some(l => l.driverFreightHasToll);
  const pjPrice =
    pjValue > 0
      ? `R$ ${pjValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${
          isFixed ? ' (fechado)' : '/t'
        }${hasPjToll ? ' + Pedágio' : ''}`
      : 'A combinar';

  const isPfDisabled = freightLegs
    ? freightLegs.every(l => l.disablePfFreight)
    : Boolean((cargo as any).disablePfFreight);
  const loadPfDirect = (cargo as any).driverFreightValuePerTonPf;
  const pfValue = isFixed
    ? cargo.driverFreightTotalFixedPf ||
      (freightLegs ? freightLegs.reduce((sum, l) => sum + (l.driverFreightTotalFixedPf || 0), 0) : 0) ||
      cargo.driverFreightValuePerTon ||
      0
    : freightLegs
    ? freightLegs.reduce((sum, l) => {
        if (l.disablePfFreight) return sum;
        return sum + (Number(l.driverFreightValuePerTonPf ?? l.driverFreightValuePerTon) || 0);
      }, 0)
    : Number(loadPfDirect ?? cargo.driverFreightValuePerTon) || 0;

  const hasPfToll = cargo.driverFreightPfHasToll || freightLegs?.some(l => l.driverFreightPfHasToll);
  const pfPrice = isPfDisabled
    ? 'A combinar'
    : pfValue > 0
    ? `R$ ${pfValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${
        isFixed ? ' (fechado)' : '/t'
      }${hasPfToll ? ' + Pedágio' : ''}`
    : 'A combinar';

  const bodyTypes = cargo.allowedVehicleTypes?.length
    ? Array.from(new Set(cargo.allowedVehicleTypes.flatMap(t => t.bodyTypes || []))).join(', ')
    : 'Consulte conjuntos';
  const setTypes = cargo.allowedVehicleTypes?.length
    ? Array.from(new Set(cargo.allowedVehicleTypes.map(t => t.setType))).join(', ')
    : '';

  const vehicleLine = [setTypes, bodyTypes].filter(Boolean).join(' • ');

  const lines: string[] = [];
  if (preset === 'direta_personalizada') {
    lines.push('Olá, *{nome}*! Tudo bem? 👋');
    lines.push('');
    lines.push('Temos uma *oportunidade de carga liberada na Transcunha* na sua região:');
    lines.push('');
  } else if (preset === 'frete_retorno') {
    lines.push('Olá, *{nome}*! 🚛');
    lines.push('');
    lines.push('Identificamos que você atua nessa rota/região e temos *carregamento disponível* (ótimo para retorno/sequência):');
    lines.push('');
  } else {
    lines.push('🌐 *LIBERADOS TRANSCUNHA* 🌐');
    lines.push('');
  }

  lines.push(`📍 *Rota:* ${origin} x ${destination}`);
  lines.push(`🌾 *Produto:* ${product}`);
  lines.push(`💲 *Frete:* ${pjPrice} (PJ) | ${pfPrice} (PF)`);
  lines.push(`🚛 *Veículos:* ${vehicleLine}`);
  if (cargo.originMapLink) {
    lines.push(`📌 *Coleta:* ${cargo.originMapLink}`);
  }
  if (cargo.destinationMapLink) {
    lines.push(`📌 *Entrega:* ${cargo.destinationMapLink}`);
  }

  if (preset !== 'padrao_transcunha') {
    lines.push('');
    lines.push('Está disponível para carregar? Responda esta mensagem para fecharmos o carregamento! ✅');
  }

  return lines.join('\n');
}

export interface BroadcastShipperContact {
  id: string;
  name: string;
  phone: string;
}

export function formatShipperPhoneForBroadcast(rawPhone?: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `${local.slice(0, 2)} ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `${local.slice(0, 2)} ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return String(rawPhone || '').trim();
}

export function formatShipperDisplayName(fullName: string, allSelectedNames: string[] = []): string {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Operador';
  const toTitle = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const first = toTitle(parts[0]);
  if (parts.length === 1) return first;

  // Se houver outro operador selecionado com o mesmo primeiro nome, inclui o segundo nome
  const sameFirstCount = allSelectedNames.filter(n => {
    const p = String(n || '').trim().split(/\s+/)[0] || '';
    return p.toLowerCase() === parts[0].toLowerCase();
  }).length;

  if (sameFirstCount > 1) {
    const second = parts.find((p, idx) => idx > 0 && p.length > 2) || parts[1];
    return `${first} ${toTitle(second)}`;
  }
  return first;
}

export function formatShippersContactBlock(shippers: BroadcastShipperContact[]): string {
  const valid = shippers.filter(s => s.name.trim() && s.phone.replace(/\D/g, '').length >= 8);
  if (valid.length === 0) return '';

  const allNames = valid.map(s => s.name);
  const lines = valid.map(s => {
    const shortName = formatShipperDisplayName(s.name, allNames);
    const formattedPhone = formatShipperPhoneForBroadcast(s.phone);
    return `📲 *${shortName}* - *${formattedPhone}*`;
  });

  const title = valid.length === 1 ? '👤 *Embarcador / Contato:*' : '👥 *Embarcadores / Contatos:*';
  return `${title}\n${lines.join('\n')}`;
}

export function personalizeBroadcastMessageForDriver(
  templateText: string,
  driverName?: string,
  includeAppFooter = true,
  shippers: BroadcastShipperContact[] = []
): string {
  const firstName = (driverName || 'Motorista').trim().split(/\s+/)[0] || 'Motorista';
  const formattedFirst = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase();
  let body = templateText.replace(/\{nome\}/gi, formattedFirst).trim();

  const shippersBlock = formatShippersContactBlock(shippers);
  if (shippersBlock) {
    body = `${body}\n\n${shippersBlock}`;
  }

  return includeAppFooter ? appendTranscunhaAppFooter(body) : body;
}
