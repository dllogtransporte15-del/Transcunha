import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import pg from 'pg';
import makeWASocket, {
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  initAuthCreds,
  makeCacheableSignalKeyStore,
  proto,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';

const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 8080);
const API_KEY = String(process.env.AUTHENTICATION_API_KEY || '').trim();
const DATABASE_URL = String(process.env.DATABASE_CONNECTION_URI || process.env.DATABASE_URL || '').trim();
const DEFAULT_WEBHOOK_URL = String(process.env.TRANSCUNHA_WEBHOOK_URL || '').trim();

const logger = pino({ level: process.env.LOG_LEVEL || 'warn' });

// =========================================================================
// PostgreSQL Auth Persistence (mantém o WhatsApp conectado entre reinícios)
// =========================================================================

let pool = null;

async function initDatabase() {
  if (!DATABASE_URL) {
    console.log('[Gateway] DATABASE_CONNECTION_URI não definido — usando armazenamento em arquivo local (.wa-auth).');
    return;
  }
  const useSsl = !DATABASE_URL.includes('localhost') && !DATABASE_URL.includes('127.0.0.1') && !DATABASE_URL.includes('dpg-');
  pool = new pg.Pool({
    connectionString: DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: 5
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wa_baileys_auth (
      instance_key TEXT NOT NULL,
      key_id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (instance_key, key_id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS wa_instance_meta (
      instance_key TEXT PRIMARY KEY,
      webhook_url TEXT,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  console.log('[Gateway] PostgreSQL conectado e tabelas de sessão prontas.');
}

async function usePostgresAuthState(instanceKey) {
  if (!pool) {
    const dir = path.join(process.cwd(), '.wa-auth', instanceKey);
    await fs.mkdir(dir, { recursive: true });
    return useMultiFileAuthState(dir);
  }

  const readData = async (keyId) => {
    const res = await pool.query(
      'SELECT data FROM wa_baileys_auth WHERE instance_key = $1 AND key_id = $2',
      [instanceKey, keyId]
    );
    if (!res.rows.length) return null;
    return JSON.parse(res.rows[0].data, BufferJSON.reviver);
  };

  const writeData = async (keyId, value) => {
    const serialized = JSON.stringify(value, BufferJSON.replacer);
    await pool.query(
      `INSERT INTO wa_baileys_auth (instance_key, key_id, data, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (instance_key, key_id)
       DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [instanceKey, keyId, serialized]
    );
  };

  const removeData = async (keyId) => {
    await pool.query(
      'DELETE FROM wa_baileys_auth WHERE instance_key = $1 AND key_id = $2',
      [instanceKey, keyId]
    );
  };

  const creds = (await readData('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const result = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value) {
                value = typeof proto?.Message?.AppStateSyncKeyData?.create === 'function'
                  ? proto.Message.AppStateSyncKeyData.create(value)
                  : proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              result[id] = value;
            })
          );
          return result;
        },
        set: async (data) => {
          const tasks = [];
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category])) {
              const value = data[category][id];
              const keyId = `${category}-${id}`;
              tasks.push(value ? writeData(keyId, value) : removeData(keyId));
            }
          }
          await Promise.all(tasks);
        }
      }
    },
    saveCreds: async () => {
      await writeData('creds', creds);
    }
  };
}

async function clearAuthState(instanceKey) {
  if (pool) {
    await pool.query('DELETE FROM wa_baileys_auth WHERE instance_key = $1', [instanceKey]);
  } else {
    const dir = path.join(process.cwd(), '.wa-auth', instanceKey);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => null);
  }
}

// =========================================================================
// Gerenciador de Instâncias Baileys
// =========================================================================

/** @type {Map<string, any>} */
const instances = new Map();

function getOrCreateRecord(instanceKey) {
  let rec = instances.get(instanceKey);
  if (!rec) {
    rec = {
      name: instanceKey,
      sock: null,
      state: 'close', // 'open' | 'connecting' | 'close'
      qrRaw: null,
      qrBase64: null,
      ownerJid: null,
      profileName: null,
      webhookUrl: DEFAULT_WEBHOOK_URL || null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      starting: false,
      qrWaiters: []
    };
    instances.set(instanceKey, rec);
  }
  return rec;
}

async function emitWebhook(rec, event, data) {
  const url = rec.webhookUrl || DEFAULT_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, instance: rec.name, data })
    });
  } catch (err) {
    console.warn(`[Webhook ${rec.name}] falha:`, err?.message || err);
  }
}

function resolveQrWaiters(rec) {
  const waiters = rec.qrWaiters.splice(0, rec.qrWaiters.length);
  waiters.forEach(fn => fn());
}

async function startInstance(instanceKey) {
  const rec = getOrCreateRecord(instanceKey);
  if (rec.starting) return rec;
  if (rec.sock && (rec.state === 'open' || rec.state === 'connecting')) return rec;

  rec.starting = true;
  rec.state = 'connecting';
  if (rec.reconnectTimer) {
    clearTimeout(rec.reconnectTimer);
    rec.reconnectTimer = null;
  }

  try {
    const { state, saveCreds } = await usePostgresAuthState(instanceKey);
    let version;
    try {
      const waRes = typeof fetchLatestWaWebVersion === 'function'
        ? await fetchLatestWaWebVersion({})
        : await fetchLatestBaileysVersion();
      version = waRes?.version;
    } catch {
      const fallbackRes = await fetchLatestBaileysVersion().catch(() => null);
      version = fallbackRes?.version;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger)
      },
      printQRInTerminal: false,
      logger,
      browser: ['Ubuntu', 'Chrome', '22.04.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
      connectTimeoutMs: 45000,
      defaultQueryTimeoutMs: 60000
    });

    rec.sock = sock;

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (err) {
        console.warn(`[Auth ${instanceKey}] Erro ao salvar credenciais:`, err?.message || err);
      }
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        rec.qrRaw = qr;
        try {
          rec.qrBase64 = await QRCode.toDataURL(qr);
        } catch {
          rec.qrBase64 = null;
        }
        rec.state = 'connecting';
        resolveQrWaiters(rec);
        emitWebhook(rec, 'QRCODE_UPDATED', { qrcode: { base64: rec.qrBase64, code: qr } });
      }

      if (connection === 'open') {
        rec.state = 'open';
        rec.qrRaw = null;
        rec.qrBase64 = null;
        rec.reconnectAttempts = 0;
        const userId = sock.user?.id || '';
        const bareNumber = userId.split(':')[0].split('@')[0].replace(/\D/g, '');
        rec.ownerJid = bareNumber ? `${bareNumber}@s.whatsapp.net` : userId;
        rec.profileName = sock.user?.name || 'WhatsApp Transcunha';
        console.log(`[Gateway] Instância "${instanceKey}" CONECTADA (${bareNumber || userId}).`);
        resolveQrWaiters(rec);
        emitWebhook(rec, 'CONNECTION_UPDATE', {
          state: 'open',
          wuid: rec.ownerJid,
          profileName: rec.profileName
        });
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;
        rec.state = 'close';
        rec.sock = null;
        console.log(`[Gateway] Instância "${instanceKey}" fechada (statusCode=${statusCode}, loggedOut=${loggedOut}).`);

        emitWebhook(rec, 'CONNECTION_UPDATE', {
          state: 'close',
          statusReason: statusCode
        });

        if (loggedOut) {
          rec.qrRaw = null;
          rec.qrBase64 = null;
          rec.ownerJid = null;
          await clearAuthState(instanceKey);
        } else {
          rec.reconnectAttempts = Math.min(rec.reconnectAttempts + 1, 6);
          const delayMs = Math.min(3000 * rec.reconnectAttempts, 15000);
          rec.reconnectTimer = setTimeout(() => {
            startInstance(instanceKey).catch(() => null);
          }, delayMs);
        }
      }
    });

    sock.ev.on('messages.update', (updates) => {
      if (Array.isArray(updates) && updates.length > 0) {
        emitWebhook(rec, 'MESSAGES_UPDATE', updates);
      }
    });
  } catch (err) {
    rec.state = 'close';
    console.error(`[Gateway] Erro ao iniciar instância "${instanceKey}":`, err?.message || err);
  } finally {
    rec.starting = false;
  }

  return rec;
}

function waitForQrOrOpen(rec, timeoutMs = 10000) {
  if (rec.state === 'open' || rec.qrBase64) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    rec.qrWaiters.push(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function cleanPhone(raw) {
  let digits = String(raw || '').replace(/@.+$/, '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits;
}

async function resolveTargetJid(sock, rawNumber) {
  const rawStr = String(rawNumber || '').trim();
  if (rawStr.includes('@g.us')) return rawStr;
  const digits = cleanPhone(rawStr);
  if (!digits) throw new Error('Número de telefone inválido.');

  try {
    const results = await sock.onWhatsApp(digits);
    if (Array.isArray(results) && results[0]?.exists && results[0]?.jid) {
      return results[0].jid;
    }
    // Variação brasileira de 9º dígito (55 + DDD + 9XXXX-XXXX <-> 55 + DDD + XXXX-XXXX)
    if (digits.startsWith('55') && digits.length === 13) {
      const alt = digits.slice(0, 4) + digits.slice(5);
      const altRes = await sock.onWhatsApp(alt);
      if (Array.isArray(altRes) && altRes[0]?.exists && altRes[0]?.jid) {
        return altRes[0].jid;
      }
    } else if (digits.startsWith('55') && digits.length === 12) {
      const alt = digits.slice(0, 4) + '9' + digits.slice(4);
      const altRes = await sock.onWhatsApp(alt);
      if (Array.isArray(altRes) && altRes[0]?.exists && altRes[0]?.jid) {
        return altRes[0].jid;
      }
    }
  } catch { /* fallback to standard jid */ }

  return `${digits}@s.whatsapp.net`;
}

async function mediaToBuffer(media) {
  const str = String(media || '').trim();
  if (!str) throw new Error('Conteúdo de mídia vazio.');
  if (str.startsWith('http://') || str.startsWith('https://')) {
    const res = await fetch(str);
    if (!res.ok) throw new Error(`Falha ao baixar mídia (HTTP ${res.status})`);
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }
  const b64 = str.replace(/^data:[^;]+;base64,/i, '');
  return Buffer.from(b64, 'base64');
}

// =========================================================================
// HTTP Server (compatível com os endpoints Evolution API v2)
// =========================================================================

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, apikey, Authorization, Accept'
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, apikey, Authorization, Accept'
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

  // Health check público (para Render healthCheckPath e cron-job.org)
  if (req.method === 'GET' && pathname === '/') {
    return sendJson(res, 200, {
      status: 200,
      message: 'Transcunha WhatsApp Gateway online',
      version: '2.0-baileys-lite'
    });
  }

  // Autenticação por apikey
  if (API_KEY) {
    const provided = String(req.headers['apikey'] || parsedUrl.searchParams.get('apikey') || '').trim();
    if (provided !== API_KEY) {
      return sendJson(res, 401, { error: 'Unauthorized: invalid apikey' });
    }
  }

  try {
    // 1. POST /instance/create
    if (req.method === 'POST' && pathname === '/instance/create') {
      const body = await readBody(req);
      const instanceName = String(body.instanceName || 'transcunha_principal').trim();
      const rec = await startInstance(instanceName);
      await waitForQrOrOpen(rec, 9000);
      return sendJson(res, 201, {
        instance: { instanceName: rec.name, status: rec.state },
        qrcode: rec.qrBase64 ? { base64: rec.qrBase64, code: rec.qrRaw } : undefined
      });
    }

    // 2. GET ou POST /instance/connect/:name
    const connectMatch = pathname.match(/^\/instance\/connect\/([^/]+)$/);
    if (connectMatch && (req.method === 'GET' || req.method === 'POST')) {
      const instanceName = decodeURIComponent(connectMatch[1]);
      const body = req.method === 'POST' ? await readBody(req) : {};
      const numberParam = parsedUrl.searchParams.get('number') || body.number || '';

      const rec = await startInstance(instanceName);

      if (rec.state === 'open') {
        return sendJson(res, 200, { instance: { instanceName: rec.name, state: 'open' }, state: 'open' });
      }

      if (numberParam) {
        const cleanNum = cleanPhone(numberParam);
        // Aguarda socket ficar pronto para pairingCode
        await new Promise(r => setTimeout(r, 1500));
        if (!rec.sock) {
          return sendJson(res, 503, { error: 'Socket WhatsApp ainda inicializando, tente novamente em 3 segundos.' });
        }
        try {
          const code = await rec.sock.requestPairingCode(cleanNum);
          const formatted = code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
          return sendJson(res, 200, { pairingCode: formatted, code: formatted });
        } catch (err) {
          return sendJson(res, 400, { error: err?.message || 'Não foi possível gerar o código de pareamento.' });
        }
      }

      await waitForQrOrOpen(rec, 9000);
      if (rec.state === 'open') {
        return sendJson(res, 200, { instance: { instanceName: rec.name, state: 'open' }, state: 'open' });
      }
      return sendJson(res, 200, {
        state: rec.state,
        base64: rec.qrBase64,
        code: rec.qrRaw,
        qrcode: rec.qrBase64 ? { base64: rec.qrBase64, code: rec.qrRaw } : undefined
      });
    }

    // 3. GET /instance/connectionState/:name
    const stateMatch = pathname.match(/^\/instance\/connectionState\/([^/]+)$/);
    if (stateMatch && req.method === 'GET') {
      const instanceName = decodeURIComponent(stateMatch[1]);
      const rec = instances.get(instanceName);
      if (!rec) {
        return sendJson(res, 200, { instance: { instanceName, state: 'close' } });
      }
      return sendJson(res, 200, {
        instance: { instanceName: rec.name, state: rec.state }
      });
    }

    // 4. GET /instance/fetchInstances
    if (req.method === 'GET' && pathname === '/instance/fetchInstances') {
      const filterName = parsedUrl.searchParams.get('instanceName');
      const list = Array.from(instances.values())
        .filter(rec => !filterName || rec.name === filterName)
        .map(rec => ({
          name: rec.name,
          connectionStatus: rec.state,
          ownerJid: rec.ownerJid,
          number: rec.ownerJid ? rec.ownerJid.replace(/@.+$/, '') : null,
          profileName: rec.profileName
        }));
      return sendJson(res, 200, list);
    }

    // 5. DELETE /instance/logout/:name ou /instance/delete/:name
    const logoutMatch = pathname.match(/^\/instance\/(logout|delete)\/([^/]+)$/);
    if (logoutMatch && req.method === 'DELETE') {
      const instanceName = decodeURIComponent(logoutMatch[2]);
      const rec = instances.get(instanceName);
      if (rec) {
        if (rec.reconnectTimer) clearTimeout(rec.reconnectTimer);
        try {
          await rec.sock?.logout();
        } catch { /* ignore */ }
        try {
          rec.sock?.end(undefined);
        } catch { /* ignore */ }
        rec.sock = null;
        rec.state = 'close';
        rec.qrRaw = null;
        rec.qrBase64 = null;
        rec.ownerJid = null;
        if (logoutMatch[1] === 'delete') {
          instances.delete(instanceName);
        }
      }
      await clearAuthState(instanceName);
      return sendJson(res, 200, { status: 'disconnected', instance: instanceName });
    }

    // 6. POST /webhook/set/:name
    const webhookMatch = pathname.match(/^\/webhook\/set\/([^/]+)$/);
    if (webhookMatch && req.method === 'POST') {
      const instanceName = decodeURIComponent(webhookMatch[1]);
      const body = await readBody(req);
      const url = body?.webhook?.url || body?.url || '';
      const rec = getOrCreateRecord(instanceName);
      rec.webhookUrl = url || null;
      if (pool && url) {
        await pool.query(
          `INSERT INTO wa_instance_meta (instance_key, webhook_url, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (instance_key) DO UPDATE SET webhook_url = EXCLUDED.webhook_url, updated_at = NOW()`,
          [instanceName, url]
        ).catch(() => null);
      }
      return sendJson(res, 200, { ok: true, webhook: url });
    }

    // 7. POST /message/sendText/:name
    const textMatch = pathname.match(/^\/message\/sendText\/([^/]+)$/);
    if (textMatch && req.method === 'POST') {
      const instanceName = decodeURIComponent(textMatch[1]);
      const rec = instances.get(instanceName);
      if (!rec || rec.state !== 'open' || !rec.sock) {
        return sendJson(res, 400, { error: 'WhatsApp não está conectado. Escaneie o QR Code primeiro.' });
      }
      const body = await readBody(req);
      const jid = await resolveTargetJid(rec.sock, body.number);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'Texto da mensagem vazio.' });

      console.log(`[Gateway] Enviando texto de ${rec.name} para ${jid}...`);
      const sent = await rec.sock.sendMessage(jid, { text });
      return sendJson(res, 201, { key: sent?.key, messageId: sent?.key?.id, status: 'SENT' });
    }

    // 8. POST /message/sendMedia/:name
    const mediaMatch = pathname.match(/^\/message\/sendMedia\/([^/]+)$/);
    if (mediaMatch && req.method === 'POST') {
      const instanceName = decodeURIComponent(mediaMatch[1]);
      const rec = instances.get(instanceName);
      if (!rec || rec.state !== 'open' || !rec.sock) {
        return sendJson(res, 400, { error: 'WhatsApp não está conectado. Escaneie o QR Code primeiro.' });
      }
      const body = await readBody(req);
      const jid = await resolveTargetJid(rec.sock, body.number);
      const buffer = await mediaToBuffer(body.media);
      const mediatype = String(body.mediatype || 'document').toLowerCase();
      const mimetype = String(body.mimetype || 'application/pdf');
      const caption = body.caption ? String(body.caption) : undefined;
      const fileName = String(body.fileName || 'documento.pdf');

      let msgPayload;
      if (mediatype === 'image') {
        msgPayload = { image: buffer, caption, mimetype };
      } else if (mediatype === 'video') {
        msgPayload = { video: buffer, caption, mimetype };
      } else if (mediatype === 'audio') {
        msgPayload = { audio: buffer, mimetype };
      } else {
        msgPayload = { document: buffer, mimetype, fileName, caption };
      }

      const sent = await rec.sock.sendMessage(jid, msgPayload);
      return sendJson(res, 201, { key: sent?.key, messageId: sent?.key?.id, status: 'SENT' });
    }

    // 9. POST /message/sendWhatsAppAudio/:name
    const audioMatch = pathname.match(/^\/message\/sendWhatsAppAudio\/([^/]+)$/);
    if (audioMatch && req.method === 'POST') {
      const instanceName = decodeURIComponent(audioMatch[1]);
      const rec = instances.get(instanceName);
      if (!rec || rec.state !== 'open' || !rec.sock) {
        return sendJson(res, 400, { error: 'WhatsApp não está conectado. Escaneie o QR Code primeiro.' });
      }
      const body = await readBody(req);
      const jid = await resolveTargetJid(rec.sock, body.number);
      const buffer = await mediaToBuffer(body.audio || body.media);
      const sent = await rec.sock.sendMessage(jid, {
        audio: buffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true
      });
      return sendJson(res, 201, { key: sent?.key, messageId: sent?.key?.id, status: 'SENT' });
    }

    // 10. Endpoints de chat (compatibilidade sem erro)
    if (pathname.startsWith('/chat/')) {
      return sendJson(res, 200, []);
    }

    return sendJson(res, 404, { error: 'Rota não encontrada', pathname });
  } catch (err) {
    console.error('[Gateway Error]', err);
    return sendJson(res, 500, { error: err?.message || 'Erro interno no gateway WhatsApp' });
  }
});

// =========================================================================
// Boot + Auto-reconexão de sessões já pareadas no PostgreSQL
// =========================================================================

async function bootstrap() {
  await initDatabase();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Gateway] Transcunha WhatsApp Gateway rodando na porta ${PORT}`);
  });

  // Reconecta automaticamente instâncias que já têm credenciais salvas no Postgres
  if (pool) {
    try {
      const res = await pool.query("SELECT DISTINCT instance_key FROM wa_baileys_auth WHERE key_id = 'creds'");
      for (const row of res.rows) {
        console.log(`[Gateway] Restaurando sessão salva da instância "${row.instance_key}"...`);
        const meta = await pool.query('SELECT webhook_url FROM wa_instance_meta WHERE instance_key = $1', [row.instance_key]).catch(() => ({ rows: [] }));
        const rec = getOrCreateRecord(row.instance_key);
        if (meta.rows[0]?.webhook_url) rec.webhookUrl = meta.rows[0].webhook_url;
        startInstance(row.instance_key).catch(() => null);
      }
    } catch (err) {
      console.warn('[Gateway] Erro ao restaurar sessões salvas:', err?.message || err);
    }
  }
}

bootstrap().catch((err) => {
  console.error('[Gateway] Falha fatal no boot:', err);
  process.exit(1);
});
