import { VehicleSetType, normalizeVehicleSetType, type Cargo } from '../types';
import { getDistanceKm, findCityCoords } from './distance';
import { getCoordsSync, geocodeCity } from './geocoding';
import {
  extractCoordsFromMapsUrl,
  isValidBrazilCoords,
  resolveCoordsFromMapsLink,
} from './mapsCoordsExtractor';
import { getExpedidoresRecebedores } from './locationStorage';

export interface VehicleSetSpec {
  setType: VehicleSetType;
  axles: number;
  nominalTonnage: number;
}

export interface AnttTableCoefficient {
  /** Eixos efetivos na tabela oficial da ANTT */
  tableAxles: number;
  /** Coeficiente de Custo de Deslocamento (R$/km) */
  ccd: number;
  /** Coeficiente de Custo de Carga e Descarga (R$/viagem) */
  cc: number;
  /** Variação percentual divulgada na Portaria SUROC nº 22/2026 */
  adjustmentPercent: number;
}

export type RouteDistanceSource =
  | 'google_maps'
  | 'maps_coords_osrm'
  | 'osrm_shortest'
  | 'osrm'
  | 'estimated';

export interface ResolvedRouteDistance {
  distanceKm: number;
  source: RouteDistanceSource;
  usedMapsLinkCoords?: boolean;
  fastestDistanceKm?: number;
  alternativeDistancesKm?: number[];
  routeSummary?: string;
  originCoords?: { lat: number; lng: number } | null;
  destinationCoords?: { lat: number; lng: number } | null;
}

export interface AnttFloorCalculationResult {
  setType: VehicleSetType;
  axles: number;
  tableAxles: number;
  nominalTonnage: number;
  referenceTitle: string;
  referenceDate: string;
  distanceKm: number;
  distanceSource: RouteDistanceSource;
  usedMapsLinkCoords?: boolean;
  alternativeDistancesKm?: number[];
  routeSummary?: string;
  ccd: number;
  cc: number;
  /** Parcela variável: distância × CCD */
  displacementCost: number;
  /** Piso mínimo oficial ANTT: (distância × CCD) + CC */
  minimumFloorValue: number;
  /** Piso mínimo por tonelada para o peso informado */
  minimumPerTonForWeight: number;
  /** Tonelagem mínima necessária na tarifa atual para atingir o piso */
  minimumTonnageAtCurrentRate: number | null;
}

export const PORTARIA_SUROC_22_2026_METADATA = {
  title: 'Portaria SUROC nº 22, de 28/09/2026',
  effectiveDate: '30/09/2026',
  tableLabel: 'Tabela A — Portaria SUROC nº 22 (30/09/2026)',
} as const;

/**
 * Especificação oficial de eixos e capacidade nominal para cada Tipo de Conjunto.
 */
export const VEHICLE_SET_SPEC_MAP: Record<VehicleSetType, VehicleSetSpec> = {
  [VehicleSetType.Truck]: { setType: VehicleSetType.Truck, axles: 3, nominalTonnage: 14 },
  [VehicleSetType.Bitruck]: { setType: VehicleSetType.Bitruck, axles: 4, nominalTonnage: 20 },
  [VehicleSetType.LSSimples]: { setType: VehicleSetType.LSSimples, axles: 5, nominalTonnage: 26.5 },
  [VehicleSetType.LSTrucada]: { setType: VehicleSetType.LSTrucada, axles: 6, nominalTonnage: 32 },
  [VehicleSetType.Vanderleia]: { setType: VehicleSetType.Vanderleia, axles: 6, nominalTonnage: 34 },
  [VehicleSetType.Bitrem7e]: { setType: VehicleSetType.Bitrem7e, axles: 7, nominalTonnage: 38 },
  [VehicleSetType.Bitrem8e]: { setType: VehicleSetType.Bitrem8e, axles: 8, nominalTonnage: 44 },
  [VehicleSetType.Cavalo4e]: { setType: VehicleSetType.Cavalo4e, axles: 7, nominalTonnage: 38 },
  [VehicleSetType.Carreta4e]: { setType: VehicleSetType.Carreta4e, axles: 7, nominalTonnage: 40 },
  [VehicleSetType.Rodotrem3x3]: { setType: VehicleSetType.Rodotrem3x3, axles: 9, nominalTonnage: 50 },
  [VehicleSetType.Rodotrem]: { setType: VehicleSetType.Rodotrem, axles: 9, nominalTonnage: 50 },
};

/**
 * Tabela oficial configurada — PORTARIA SUROC Nº 22, DE 28 DE SETEMBRO DE 2026 (vigência 30/09/2026)
 * Fórmula oficial ANTT: Piso Mínimo = (Distância em km × CCD) + CC
 *
 * Regra ANTT para 8 eixos: enquadra-se na faixa oficial de 7 eixos (R$ 8,2727/km | CC R$ 831,66).
 */
export const PORTARIA_SUROC_22_2026_TABLE: Record<number, AnttTableCoefficient> = {
  2: { tableAxles: 2, ccd: 4.0738, cc: 451.84, adjustmentPercent: 2.29 },
  3: { tableAxles: 3, ccd: 5.2177, cc: 541.86, adjustmentPercent: 2.35 },
  4: { tableAxles: 4, ccd: 5.9180, cc: 588.86, adjustmentPercent: 2.35 },
  5: { tableAxles: 5, ccd: 6.8284, cc: 657.56, adjustmentPercent: 2.35 },
  6: { tableAxles: 6, ccd: 7.5347, cc: 671.93, adjustmentPercent: 2.45 },
  7: { tableAxles: 7, ccd: 8.2727, cc: 831.66, adjustmentPercent: 2.22 },
  8: { tableAxles: 7, ccd: 8.2727, cc: 831.66, adjustmentPercent: 2.22 },
  9: { tableAxles: 9, ccd: 9.4114, cc: 903.32, adjustmentPercent: 2.27 },
};

export function getPortariaSuroc22Coefficient(axles: number): AnttTableCoefficient {
  if (axles <= 2) return PORTARIA_SUROC_22_2026_TABLE[2];
  if (axles >= 9) return PORTARIA_SUROC_22_2026_TABLE[9];
  return PORTARIA_SUROC_22_2026_TABLE[axles] || PORTARIA_SUROC_22_2026_TABLE[7];
}

export function calculateAnttFloorByAxles(
  axles: number,
  distanceKm: number
): { ccd: number; cc: number; tableAxles: number; displacementCost: number; minimumFloorValue: number } {
  const coeff = getPortariaSuroc22Coefficient(axles);
  const safeKm = Math.max(0, Number(distanceKm) || 0);
  const displacementCost = Number((safeKm * coeff.ccd).toFixed(2));
  const minimumFloorValue = Number((displacementCost + coeff.cc).toFixed(2));
  return {
    ccd: coeff.ccd,
    cc: coeff.cc,
    tableAxles: coeff.tableAxles,
    displacementCost,
    minimumFloorValue,
  };
}

export function getVehicleSetSpec(setType?: string | null): VehicleSetSpec | null {
  if (!setType) return null;
  const normalized = normalizeVehicleSetType(setType);
  if (normalized && VEHICLE_SET_SPEC_MAP[normalized]) {
    return VEHICLE_SET_SPEC_MAP[normalized];
  }
  return null;
}

export function calculateAnttMinimumFloor(params: {
  vehicleSetType?: string | null;
  distanceKm: number;
  distanceSource?: RouteDistanceSource;
  usedMapsLinkCoords?: boolean;
  alternativeDistancesKm?: number[];
  routeSummary?: string;
  packaging?: string | null;
  tonnage?: number;
  ratePerTon?: number;
}): AnttFloorCalculationResult | null {
  const spec = getVehicleSetSpec(params.vehicleSetType);
  if (!spec || !params.distanceKm || params.distanceKm <= 0) {
    return null;
  }

  const roundedKm = Math.round(params.distanceKm);
  const calc = calculateAnttFloorByAxles(spec.axles, roundedKm);
  const tonnage = Number(params.tonnage) || 0;
  const ratePerTon = Number(params.ratePerTon) || 0;

  return {
    setType: spec.setType,
    axles: spec.axles,
    tableAxles: calc.tableAxles,
    nominalTonnage: spec.nominalTonnage,
    referenceTitle: PORTARIA_SUROC_22_2026_METADATA.title,
    referenceDate: PORTARIA_SUROC_22_2026_METADATA.effectiveDate,
    distanceKm: roundedKm,
    distanceSource: params.distanceSource || 'estimated',
    usedMapsLinkCoords: params.usedMapsLinkCoords,
    alternativeDistancesKm: params.alternativeDistancesKm,
    routeSummary: params.routeSummary,
    ccd: calc.ccd,
    cc: calc.cc,
    displacementCost: calc.displacementCost,
    minimumFloorValue: calc.minimumFloorValue,
    minimumPerTonForWeight: tonnage > 0 ? Number((calc.minimumFloorValue / tonnage).toFixed(2)) : 0,
    minimumTonnageAtCurrentRate:
      ratePerTon > 0 ? Number((calc.minimumFloorValue / ratePerTon).toFixed(2)) : null,
  };
}

export type CargoRouteInput = Pick<
  Cargo,
  | 'origin'
  | 'destination'
  | 'originLocation'
  | 'destinationLocation'
  | 'originMapLink'
  | 'destinationMapLink'
  | 'originCoords'
  | 'destinationCoords'
>;

// Cache em memória de distâncias por rota + links do Maps para resposta instantânea
const routeDistanceCache = new Map<string, ResolvedRouteDistance>();

function findSavedLocationMapLink(locationName?: string): string | undefined {
  if (!locationName || !locationName.trim()) return undefined;
  try {
    const target = locationName.trim().toLowerCase();
    const saved = getExpedidoresRecebedores();
    const match = saved.find(
      l => l.name && l.name.trim().toLowerCase() === target && l.mapLink && l.mapLink.trim()
    );
    return match?.mapLink?.trim();
  } catch {
    return undefined;
  }
}

function getEffectiveMapLinks(cargo?: CargoRouteInput | null): {
  originMapLink?: string;
  destinationMapLink?: string;
} {
  if (!cargo) return {};
  const originMapLink =
    cargo.originMapLink?.trim() ||
    (cargo.originLocation && extractCoordsFromMapsUrl(cargo.originLocation) ? cargo.originLocation.trim() : undefined) ||
    findSavedLocationMapLink(cargo.originLocation);

  const destinationMapLink =
    cargo.destinationMapLink?.trim() ||
    (cargo.destinationLocation && extractCoordsFromMapsUrl(cargo.destinationLocation) ? cargo.destinationLocation.trim() : undefined) ||
    findSavedLocationMapLink(cargo.destinationLocation);

  return { originMapLink, destinationMapLink };
}

function getRouteCacheKey(cargo?: CargoRouteInput | null): string {
  const links = getEffectiveMapLinks(cargo);
  return [
    (cargo?.origin || '').trim().toLowerCase(),
    (cargo?.destination || '').trim().toLowerCase(),
    (links.originMapLink || '').trim().toLowerCase(),
    (links.destinationMapLink || '').trim().toLowerCase(),
  ].join('|');
}

/**
 * Resolve coordenadas locais (0ms) com prioridade correta:
 * 1) Coordenadas exatas extraídas do link do Google Maps (originMapLink / destinationMapLink)
 * 2) Coordenadas salvas na carga SE forem coerentes com a cidade (<= 80km do centro verificado)
 * 3) Coordenadas oficiais verificadas da cidade (evita coordenadas obsoletas/incorretas salvas em cargas antigas)
 */
function resolveCoordsInstant(
  city?: string,
  mapLink?: string,
  presetCoords?: { lat: number; lng: number }
): { coords: { lat: number; lng: number } | null; fromMapsLink: boolean } {
  // 1. Link explícito do Google Maps (prioridade máxima)
  const fromMap = extractCoordsFromMapsUrl(mapLink);
  if (fromMap) {
    return { coords: fromMap, fromMapsLink: true };
  }

  // 2. Coordenada oficial verificada da cidade
  const cleaned = city ? (city.split('/')[0]?.split('(')[0]?.trim() || city.trim()) : '';
  const verifiedCity = city
    ? (getCoordsSync(city) || getCoordsSync(cleaned) || findCityCoords(cleaned))
    : null;

  const hasValidPreset =
    presetCoords && isValidBrazilCoords(Number(presetCoords.lat), Number(presetCoords.lng));

  // 3. Se existe presetCoords E verifiedCity, confia no presetCoords apenas se estiver no mesmo raio regional (<= 80km)
  if (hasValidPreset && verifiedCity) {
    const driftKm = getDistanceKm(
      Number(presetCoords!.lat),
      Number(presetCoords!.lng),
      verifiedCity.lat,
      verifiedCity.lng
    );
    if (driftKm <= 80) {
      return {
        coords: { lat: Number(presetCoords!.lat), lng: Number(presetCoords!.lng) },
        fromMapsLink: false,
      };
    }
    // presetCoords antigo apontava para outra cidade/estado -> corrige para cidade verificada
    return { coords: { lat: verifiedCity.lat, lng: verifiedCity.lng }, fromMapsLink: false };
  }

  if (verifiedCity) {
    return { coords: { lat: verifiedCity.lat, lng: verifiedCity.lng }, fromMapsLink: false };
  }

  if (hasValidPreset) {
    return {
      coords: { lat: Number(presetCoords!.lat), lng: Number(presetCoords!.lng) },
      fromMapsLink: false,
    };
  }

  return { coords: null, fromMapsLink: false };
}

/**
 * Retorna imediatamente a distância em cache ou estimada localmente (0ms), sem bloquear a UI.
 */
export function getCargoDistanceSync(
  cargo?: CargoRouteInput | null
): ResolvedRouteDistance | null {
  if (!cargo?.origin || !cargo?.destination) return null;

  const key = getRouteCacheKey(cargo);
  const cached = routeDistanceCache.get(key);
  if (cached) return cached;

  const { originMapLink, destinationMapLink } = getEffectiveMapLinks(cargo);
  const origRes = resolveCoordsInstant(cargo.origin, originMapLink, cargo.originCoords);
  const destRes = resolveCoordsInstant(cargo.destination, destinationMapLink, cargo.destinationCoords);
  if (!origRes.coords || !destRes.coords) return null;

  const directKm = getDistanceKm(
    origRes.coords.lat,
    origRes.coords.lng,
    destRes.coords.lat,
    destRes.coords.lng
  );
  if (!Number.isFinite(directKm) || directKm <= 0) return null;

  const estimatedRoadKm = Math.max(1, Math.round(directKm * 1.22));
  return {
    distanceKm: estimatedRoadKm,
    source: 'estimated',
    usedMapsLinkCoords: origRes.fromMapsLink || destRes.fromMapsLink,
    originCoords: origRes.coords,
    destinationCoords: destRes.coords,
  };
}

/**
 * Resolve a distância rodoviária precisa a partir das coordenadas do Google Maps:
 * 1) Cache em memória (se já roteirizado via Google Maps / OSRM menor rota)
 * 2) Expande links curtos do Google Maps (maps.app.goo.gl) e extrai coordenadas exatas do pino
 * 3) Consulta /api/maps-distance (Google Maps Directions API quando configurada, ou OSRM alternatives=3 menor percurso)
 * 4) Fallback direto no cliente: OSRM alternatives=3 (menor percurso rodoviário) ou Haversine × 1,22
 */
export async function resolveCargoRoadDistanceKm(
  cargo?: CargoRouteInput | null
): Promise<ResolvedRouteDistance | null> {
  if (!cargo?.origin || !cargo?.destination) return null;

  const key = getRouteCacheKey(cargo);
  const cached = routeDistanceCache.get(key);
  if (
    cached &&
    (cached.source === 'google_maps' ||
      cached.source === 'maps_coords_osrm' ||
      cached.source === 'osrm_shortest')
  ) {
    return cached;
  }

  const { originMapLink, destinationMapLink } = getEffectiveMapLinks(cargo);
  const origSync = resolveCoordsInstant(cargo.origin, originMapLink, cargo.originCoords);
  const destSync = resolveCoordsInstant(cargo.destination, destinationMapLink, cargo.destinationCoords);

  // 1. Tenta expandir links curtos do Google Maps e geocodificar cidades que ainda não tenham coords locais
  const [origFromLink, destFromLink] = await Promise.all([
    origSync.fromMapsLink ? Promise.resolve(origSync.coords) : resolveCoordsFromMapsLink(originMapLink),
    destSync.fromMapsLink ? Promise.resolve(destSync.coords) : resolveCoordsFromMapsLink(destinationMapLink),
  ]);

  let orig = origFromLink || origSync.coords;
  let dest = destFromLink || destSync.coords;
  let usedMapsLinkCoords = Boolean(origFromLink || destFromLink || origSync.fromMapsLink || destSync.fromMapsLink);

  if (!orig || !dest) {
    const [gOrig, gDest] = await Promise.all([
      orig ? Promise.resolve(orig) : geocodeCity(cargo.origin).catch(() => null),
      dest ? Promise.resolve(dest) : geocodeCity(cargo.destination).catch(() => null),
    ]);
    if (!orig && gOrig) orig = { lat: gOrig.lat, lng: gOrig.lng };
    if (!dest && gDest) dest = { lat: gDest.lat, lng: gDest.lng };
  }

  // 2. Consulta o endpoint serverless /api/maps-distance (Google Maps Directions API + expansão server-side + OSRM menor rota)
  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 6500);
    const apiResp = await fetch('/api/maps-distance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: cargo.origin,
        destination: cargo.destination,
        originLocation: cargo.originLocation,
        destinationLocation: cargo.destinationLocation,
        originMapLink,
        destinationMapLink,
        originCoords: orig,
        destinationCoords: dest,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timeoutId);

    if (apiResp.ok) {
      const apiData = await apiResp.json();
      if (apiData?.distanceKm && Number(apiData.distanceKm) > 0) {
        const result: ResolvedRouteDistance = {
          distanceKm: Math.max(1, Math.round(Number(apiData.distanceKm))),
          fastestDistanceKm: apiData.fastestDistanceKm ? Math.round(Number(apiData.fastestDistanceKm)) : undefined,
          alternativeDistancesKm: Array.isArray(apiData.alternativeDistancesKm)
            ? apiData.alternativeDistancesKm
            : undefined,
          routeSummary: apiData.routeSummary || undefined,
          source: apiData.source || 'osrm_shortest',
          usedMapsLinkCoords: Boolean(apiData.usedMapsLinkCoords || usedMapsLinkCoords),
          originCoords: apiData.originCoords || orig,
          destinationCoords: apiData.destinationCoords || dest,
        };
        routeDistanceCache.set(key, result);
        return result;
      }
      if (apiData?.originCoords) {
        orig = apiData.originCoords;
        if (apiData.usedMapsLinkCoords) usedMapsLinkCoords = true;
      }
      if (apiData?.destinationCoords) {
        dest = apiData.destinationCoords;
        if (apiData.usedMapsLinkCoords) usedMapsLinkCoords = true;
      }
    }
  } catch {
    // Continua para fallback direto no cliente
  }

  if (!orig || !dest) {
    return null;
  }

  // 3. Fallback direto no cliente: OSRM com alternatives=3 (escolhe o menor percurso rodoviário praticável)
  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${orig.lng},${orig.lat};${dest.lng},${dest.lat}?overview=false&alternatives=3&steps=false`,
      { signal: controller.signal }
    );
    window.clearTimeout(timeoutId);

    if (resp.ok) {
      const data = await resp.json();
      if (data?.code === 'Ok' && Array.isArray(data.routes) && data.routes.length > 0) {
        const kms = data.routes
          .map((r: any) => Math.max(1, Math.round(Number(r.distance || 0) / 1000)))
          .filter((km: number) => km > 0);
        if (kms.length > 0) {
          const shortestKm = Math.min(...kms);
          const result: ResolvedRouteDistance = {
            distanceKm: shortestKm,
            fastestDistanceKm: kms[0],
            alternativeDistancesKm: Array.from(new Set(kms)).sort((a, b) => a - b),
            source: usedMapsLinkCoords ? 'maps_coords_osrm' : 'osrm_shortest',
            usedMapsLinkCoords,
            originCoords: orig,
            destinationCoords: dest,
          };
          routeDistanceCache.set(key, result);
          return result;
        }
      }
    }
  } catch {
    // Fallback para distância estimada
  }

  const directKm = getDistanceKm(orig.lat, orig.lng, dest.lat, dest.lng);
  const fallbackResult: ResolvedRouteDistance = {
    distanceKm: Math.max(1, Math.round(directKm * 1.22)),
    source: 'estimated',
    usedMapsLinkCoords,
    originCoords: orig,
    destinationCoords: dest,
  };

  routeDistanceCache.set(key, fallbackResult);
  return fallbackResult;
}
