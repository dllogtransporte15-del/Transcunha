/**
 * Endpoint serverless para roteirização rodoviária precisa a partir das coordenadas do Google Maps:
 * 1) Expande links curtos do Google Maps (maps.app.goo.gl / goo.gl/maps) e extrai as coordenadas exatas do pino.
 * 2) Se GOOGLE_MAPS_API_KEY / VITE_GOOGLE_MAPS_API_KEY estiver configurada, consulta a Google Maps Directions API
 *    (com alternatives=true, selecionando o menor percurso rodoviário praticável conforme norma ANTT).
 * 3) Caso contrário, roteiriza via OSRM com alternatives=3 usando as coordenadas exatas do Maps e seleciona
 *    o menor percurso rodoviário entre as rotas válidas retornadas.
 */

interface Coords {
  lat: number;
  lng: number;
}

function isValidBrazilCoords(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -35 && lat <= 6 && lng >= -75 && lng <= -30;
}

function extractCoordsFromMapsString(input?: string | null): Coords | null {
  if (!input || typeof input !== 'string') return null;
  let decoded = input.trim();
  if (!decoded) return null;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // mantém original
  }

  const pinMatches = Array.from(decoded.matchAll(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/g));
  for (let i = pinMatches.length - 1; i >= 0; i--) {
    const lat = parseFloat(pinMatches[i][1]);
    const lng = parseFloat(pinMatches[i][2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  const queryMatch = decoded.match(
    /[?&](?:q|query|ll|saddr|daddr|origin|destination)=(-?\d{1,2}\.\d+)\s*[,+\s]\s*(-?\d{1,3}\.\d+)/i
  );
  if (queryMatch) {
    const lat = parseFloat(queryMatch[1]);
    const lng = parseFloat(queryMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  const atMatch = decoded.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  const pathMatch = decoded.match(/\/(?:search|place|dir)\/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/i);
  if (pathMatch) {
    const lat = parseFloat(pathMatch[1]);
    const lng = parseFloat(pathMatch[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  const rawPair = decoded.match(/^\s*(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*$/);
  if (rawPair) {
    const lat = parseFloat(rawPair[1]);
    const lng = parseFloat(rawPair[2]);
    if (isValidBrazilCoords(lat, lng)) return { lat, lng };
  }

  return null;
}

async function resolveMapsLinkServer(url?: string | null): Promise<{ coords: Coords | null; resolvedUrl?: string }> {
  if (!url || typeof url !== 'string' || !url.trim()) return { coords: null };
  const trimmed = url.trim();
  const direct = extractCoordsFromMapsString(trimmed);
  if (direct) return { coords: direct, resolvedUrl: trimmed };

  if (!/^https?:\/\//i.test(trimmed)) return { coords: null };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(trimmed, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const finalUrl = resp.url || trimmed;
    const fromUrl = extractCoordsFromMapsString(finalUrl);
    if (fromUrl) return { coords: fromUrl, resolvedUrl: finalUrl };

    // Caso o link retorne HTML intermediário do Google Maps contendo meta/canonical com coordenadas
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const html = (await resp.text()).slice(0, 35000);
      const fromHtml = extractCoordsFromMapsString(html);
      if (fromHtml) return { coords: fromHtml, resolvedUrl: finalUrl };
    }
    return { coords: null, resolvedUrl: finalUrl };
  } catch {
    return { coords: null };
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const {
      origin,
      destination,
      originLocation,
      destinationLocation,
      originMapLink,
      destinationMapLink,
      originCoords: clientOriginCoords,
      destinationCoords: clientDestCoords,
    } = body;

    const [origMapRes, destMapRes] = await Promise.all([
      resolveMapsLinkServer(originMapLink),
      resolveMapsLinkServer(destinationMapLink),
    ]);

    const origCoords: Coords | null =
      origMapRes.coords ||
      (clientOriginCoords && isValidBrazilCoords(Number(clientOriginCoords.lat), Number(clientOriginCoords.lng))
        ? { lat: Number(clientOriginCoords.lat), lng: Number(clientOriginCoords.lng) }
        : null);

    const destCoords: Coords | null =
      destMapRes.coords ||
      (clientDestCoords && isValidBrazilCoords(Number(clientDestCoords.lat), Number(clientDestCoords.lng))
        ? { lat: Number(clientDestCoords.lat), lng: Number(clientDestCoords.lng) }
        : null);

    const usedMapsLinkCoords = Boolean(origMapRes.coords || destMapRes.coords);

    // 1. Prioridade máxima: Google Maps Directions API (quando a chave estiver configurada)
    const googleMapsKey = (
      process.env.GOOGLE_MAPS_API_KEY ||
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();

    const hasUsableGoogleKey =
      googleMapsKey &&
      !googleMapsKey.toLowerCase().includes('sua_chave') &&
      googleMapsKey.length > 20;

    if (hasUsableGoogleKey) {
      const originParam = origMapRes.coords
        ? `${origMapRes.coords.lat},${origMapRes.coords.lng}`
        : origCoords
        ? `${origCoords.lat},${origCoords.lng}`
        : [originLocation, origin, 'Brasil'].filter(Boolean).join(', ');

      const destParam = destMapRes.coords
        ? `${destMapRes.coords.lat},${destMapRes.coords.lng}`
        : destCoords
        ? `${destCoords.lat},${destCoords.lng}`
        : [destinationLocation, destination, 'Brasil'].filter(Boolean).join(', ');

      if (originParam && destParam) {
        try {
          const gUrl =
            `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(originParam)}` +
            `&destination=${encodeURIComponent(destParam)}` +
            `&mode=driving&alternatives=true&region=br&language=pt-BR&key=${encodeURIComponent(googleMapsKey)}`;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          const gResp = await fetch(gUrl, { signal: controller.signal });
          clearTimeout(timer);

          if (gResp.ok) {
            const gData = await gResp.json();
            if (gData?.status === 'OK' && Array.isArray(gData.routes) && gData.routes.length > 0) {
              const candidates = gData.routes
                .map((r: any) => {
                  const leg = r?.legs?.[0];
                  const meters = Number(leg?.distance?.value || 0);
                  return {
                    km: meters > 0 ? Math.max(1, Math.round(meters / 1000)) : 0,
                    summary: r?.summary || '',
                    startLocation: leg?.start_location,
                    endLocation: leg?.end_location,
                  };
                })
                .filter((c: any) => c.km > 0);

              if (candidates.length > 0) {
                const fastest = candidates[0];
                const shortest = candidates.reduce((best: any, cur: any) => (cur.km < best.km ? cur : best), candidates[0]);
                const alternativeDistancesKm = Array.from(new Set(candidates.map((c: any) => c.km))).sort((a: any, b: any) => a - b);

                return res.status(200).json({
                  distanceKm: shortest.km,
                  fastestDistanceKm: fastest.km,
                  alternativeDistancesKm,
                  routeSummary: shortest.summary || fastest.summary || undefined,
                  source: 'google_maps',
                  usedMapsLinkCoords,
                  originCoords: shortest.startLocation
                    ? { lat: Number(shortest.startLocation.lat), lng: Number(shortest.startLocation.lng) }
                    : origCoords,
                  destinationCoords: shortest.endLocation
                    ? { lat: Number(shortest.endLocation.lat), lng: Number(shortest.endLocation.lng) }
                    : destCoords,
                });
              }
            }
          }
        } catch {
          // Fallback para OSRM com alternativas
        }
      }
    }

    // 2. Fallback: OSRM com alternatives=3 (usando coordenadas exatas do Google Maps / cidade)
    if (origCoords && destCoords) {
      try {
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origCoords.lng},${origCoords.lat};${destCoords.lng},${destCoords.lat}?overview=false&alternatives=3&steps=false`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        const oResp = await fetch(osrmUrl, { signal: controller.signal });
        clearTimeout(timer);

        if (oResp.ok) {
          const oData = await oResp.json();
          if (oData?.code === 'Ok' && Array.isArray(oData.routes) && oData.routes.length > 0) {
            const kms = oData.routes
              .map((r: any) => Math.max(1, Math.round(Number(r.distance || 0) / 1000)))
              .filter((km: number) => km > 0);

            if (kms.length > 0) {
              const fastestDistanceKm = kms[0];
              const shortestDistanceKm = Math.min(...kms);
              const alternativeDistancesKm = Array.from(new Set(kms)).sort((a, b) => a - b);

              return res.status(200).json({
                distanceKm: shortestDistanceKm,
                fastestDistanceKm,
                alternativeDistancesKm,
                source: usedMapsLinkCoords ? 'maps_coords_osrm' : 'osrm_shortest',
                usedMapsLinkCoords,
                originCoords: origCoords,
                destinationCoords: destCoords,
              });
            }
          }
        }
      } catch {
        // Retorna coordenadas resolvidas para fallback do cliente
      }
    }

    return res.status(200).json({
      distanceKm: 0,
      source: 'unresolved',
      usedMapsLinkCoords,
      originCoords: origCoords,
      destinationCoords: destCoords,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Erro ao calcular rota' });
  }
}
