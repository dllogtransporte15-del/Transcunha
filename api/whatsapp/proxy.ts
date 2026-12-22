/**
 * Endpoint Serverless (Vercel): Proxy seguro para a Evolution API v2
 * Rota: /api/whatsapp/proxy
 *
 * - Elimina problemas de CORS no navegador ao comunicar com a Oracle Cloud / VPS.
 * - Permite manter EVOLUTION_API_URL e EVOLUTION_API_KEY protegidos em variáveis de ambiente na Vercel,
 *   com suporte opcional a override via cabeçalhos (x-wa-target / apikey) para testes administrativos.
 */

const ALLOWED_PATH_PREFIXES = [
  '/',
  '/instance/',
  '/message/',
  '/chat/',
  '/group/',
  '/webhook/',
  '/settings/'
];

function isEndpointAllowed(endpoint: string): boolean {
  if (endpoint === '/' || endpoint === '') return true;
  return ALLOWED_PATH_PREFIXES.some(prefix => prefix !== '/' && endpoint.startsWith(prefix));
}

function isValidHttpUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, apikey, x-wa-endpoint, x-wa-target, Accept');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const rawEndpoint = String(req.headers['x-wa-endpoint'] || req.query?.endpoint || '/').trim();
    const endpoint = rawEndpoint.startsWith('/') ? rawEndpoint : `/${rawEndpoint}`;

    if (!isEndpointAllowed(endpoint)) {
      return res.status(403).json({
        error: 'Endpoint não permitido pelo proxy do WhatsApp',
        endpoint
      });
    }

    const rawHeaderTarget = String(req.headers['x-wa-target'] || '').trim();
    const headerTarget = rawHeaderTarget.includes('.up.railway.app') ? '' : rawHeaderTarget;
    const envTarget = String(process.env.EVOLUTION_API_URL || '').trim();
    const targetBase = (headerTarget || envTarget).replace(/\/+$/, '');

    if (!targetBase || !isValidHttpUrl(targetBase)) {
      return res.status(400).json({
        error: 'Gateway Evolution API não configurado. Defina EVOLUTION_API_URL na Vercel ou informe a URL do servidor na tela do WhatsApp.'
      });
    }

    const headerKey = headerTarget ? String(req.headers['apikey'] || '').trim() : '';
    const envKey = String(process.env.EVOLUTION_API_KEY || '').trim();
    const apiKey = headerKey || envKey;

    const targetUrl = `${targetBase}${endpoint === '/' ? '/' : endpoint}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      headers['apikey'] = apiKey;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    const fetchOptions: RequestInit = {
      method: req.method || 'GET',
      headers,
      signal: controller.signal
    };

    if (['POST', 'PUT', 'PATCH'].includes((req.method || '').toUpperCase()) && req.body !== undefined && req.body !== null) {
      fetchOptions.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }

    let upstream: Response;
    try {
      upstream = await fetch(targetUrl, fetchOptions);
    } finally {
      clearTimeout(timeoutId);
    }

    const contentType = upstream.headers.get('content-type') || 'application/json';
    const text = await upstream.text();
    res.setHeader('Content-Type', contentType);
    return res.status(upstream.status).send(text);
  } catch (err: any) {
    const isAbort = err?.name === 'AbortError';
    console.error('[API Proxy WhatsApp] Erro:', err);
    return res.status(isAbort ? 504 : 502).json({
      error: isAbort
        ? 'Tempo esgotado ao aguardar resposta do servidor Evolution API'
        : 'Falha ao comunicar com o servidor Evolution API',
      details: err?.message || String(err)
    });
  }
}
