/**
 * Extrai coordenadas geográficas (lat, lng) de links e textos do Google Maps:
 * - Links completos: @lat,lng, !3dLAT!4dLNG, ?q=lat,lng, ?query=lat,lng, ?ll=lat,lng, /dir/lat,lng
 * - Coordenadas DMS: 17°47'29.4"S 50°55'12.7"W
 * - Coordenadas decimais diretas: -17.7915, -50.9202
 * - Links curtos (maps.app.goo.gl / goo.gl/maps) resolvidos via /api/unshorten
 */

export interface ExtractedCoords {
  lat: number;
  lng: number;
}

/**
 * Valida se a coordenada está dentro da faixa geográfica do Brasil / América do Sul
 */
export function isValidBrazilCoords(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= -35 && lat <= 6 && lng >= -75 && lng <= -30;
}

/**
 * Detecta se a string é um link curto do Google Maps que precisa de expansão HTTP.
 */
export function isShortMapsLink(url?: string | null): boolean {
  if (!url) return false;
  const s = url.trim().toLowerCase();
  return (
    s.includes('maps.app.goo.gl/') ||
    s.includes('goo.gl/maps/') ||
    s.includes('g.co/kgs/') ||
    s.includes('bit.ly/')
  );
}

/**
 * Converte coordenada em DMS (graus, minutos, segundos) para decimal.
 */
function parseDmsCoords(raw: string): ExtractedCoords | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // mantém original
  }
  const dmsRegex =
    /(\d{1,2})\s*[°º]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:[.,]\d+)?)\s*["″]?\s*([NSns])\s*[,+\s]+\s*(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:[.,]\d+)?)\s*["″]?\s*([EWWOewwo])/;
  const m = decoded.match(dmsRegex);
  if (!m) return null;

  const latDeg = Number(m[1]);
  const latMin = Number(m[2]);
  const latSec = Number(m[3].replace(',', '.'));
  const latDir = m[4].toUpperCase();

  const lngDeg = Number(m[5]);
  const lngMin = Number(m[6]);
  const lngSec = Number(m[7].replace(',', '.'));
  const lngDir = m[8].toUpperCase();

  let lat = latDeg + latMin / 60 + latSec / 3600;
  let lng = lngDeg + lngMin / 60 + lngSec / 3600;
  if (latDir === 'S') lat = -lat;
  if (lngDir === 'W' || lngDir === 'O') lng = -lng;

  return isValidBrazilCoords(lat, lng) ? { lat, lng } : null;
}

/**
 * Extrai coordenadas exatas de qualquer formato de URL/texto do Google Maps.
 */
export function extractCoordsFromMapsUrl(input?: string | null): ExtractedCoords | null {
  if (!input || typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // mantém raw
  }

  // 1. Prioridade máxima: pino exato do Google Maps (!3dLAT!4dLNG)
  const pinMatches = Array.from(decoded.matchAll(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/g));
  if (pinMatches.length > 0) {
    // Quando há múltiplos pinos, o último costuma ser o local selecionado
    for (let i = pinMatches.length - 1; i >= 0; i--) {
      const lat = parseFloat(pinMatches[i][1]);
      const lng = parseFloat(pinMatches[i][2]);
      if (isValidBrazilCoords(lat, lng)) return { lat, lng };
    }
  }

  // 2. Parâmetros de query explícitos (?q=lat,lng | ?query=lat,lng | ?ll=lat,lng | ?destination=lat,lng)
  const queryMatch = decoded.match(
    /[?&](?:q|query|ll|saddr|daddr|origin|destination)=(-?\d{1,2}\.\d+)\s*[,+\s]\s*(-?\d{1,3}\.\d+)/i
  );
  if (queryMatch) {
    const lat = parseFloat(queryMatch[1]);
    const lng = parseFloat(queryMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  // 3. Padrão @lat,lng (ex: /maps/place/.../@-17.7915,-50.9202,15z)
  const atMatch = decoded.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  // 4. Padrão /search/lat,lng ou /place/lat,lng ou /dir/lat,lng
  const pathMatch = decoded.match(/\/(?:search|place|dir)\/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/i);
  if (pathMatch) {
    const lat = parseFloat(pathMatch[1]);
    const lng = parseFloat(pathMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  // 5. Coordenadas DMS (graus, minutos, segundos)
  const dms = parseDmsCoords(decoded);
  if (dms) return dms;

  // 6. Coordenadas decimais diretas (ex: "-17.7915, -50.9202")
  const rawPair = decoded.match(/^\s*(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*$/);
  if (rawPair) {
    const lat = parseFloat(rawPair[1]);
    const lng = parseFloat(rawPair[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  return null;
}

const unshortenCoordsCache = new Map<string, ExtractedCoords | null>();

/**
 * Resolve coordenadas de um link do Google Maps (incluindo links curtos maps.app.goo.gl via /api/unshorten).
 */
export async function resolveCoordsFromMapsLink(link?: string | null): Promise<ExtractedCoords | null> {
  if (!link || !link.trim()) return null;
  const trimmed = link.trim();

  // Tenta extração direta imediata (0ms)
  const direct = extractCoordsFromMapsUrl(trimmed);
  if (direct) return direct;

  if (!isShortMapsLink(trimmed)) {
    return null;
  }

  if (unshortenCoordsCache.has(trimmed)) {
    return unshortenCoordsCache.get(trimmed) || null;
  }

  try {
    const controller = new AbortController();
    const timeoutId = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 4500) : null;
    const resp = await fetch(`/api/unshorten?url=${encodeURIComponent(trimmed)}`, {
      signal: controller.signal,
    });
    if (timeoutId !== null) window.clearTimeout(timeoutId);

    if (resp.ok) {
      const data = await resp.json();
      const resolvedUrl = data?.resolvedUrl || '';
      const coords = extractCoordsFromMapsUrl(resolvedUrl);
      unshortenCoordsCache.set(trimmed, coords);
      return coords;
    }
  } catch {
    // Fallback silencioso
  }

  unshortenCoordsCache.set(trimmed, null);
  return null;
}
