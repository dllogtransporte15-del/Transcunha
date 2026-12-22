/**
 * Endpoint Serverless (Vercel): Webhook receptor da Evolution API v2
 * Rota: /api/whatsapp/webhook
 *
 * Recebe eventos em tempo real da Evolution API (Oracle Cloud / VPS) e sincroniza
 * diretamente no Supabase para manter o status real da conexão, QR Code e recibos
 * de entrega/leitura (✓✓) sempre atualizados, mesmo com o navegador fechado.
 */

function normalizeEventName(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '.');
}

function cleanDigits(val?: string | null): string | null {
  if (!val) return null;
  const digits = String(val).replace(/@.+$/, '').replace(/\D/g, '');
  return digits.length >= 10 ? digits : null;
}

function mapConnectionState(rawState?: string): 'connected' | 'connecting' | 'disconnected' | null {
  const s = String(rawState || '').toLowerCase();
  if (s === 'open' || s === 'connected') return 'connected';
  if (s === 'connecting') return 'connecting';
  if (s === 'close' || s === 'closed' || s === 'disconnected' || s === 'refused') return 'disconnected';
  return null;
}

function mapAckToQueueStatus(ack: any): 'sent' | 'delivered' | 'read' | 'failed' | null {
  if (ack === 0 || ack === 'ERROR' || ack === 'FAILED') return 'failed';
  if (ack === 2 || ack === 'SERVER_ACK' || ack === 'SENT') return 'sent';
  if (ack === 3 || ack === 'DELIVERY_ACK' || ack === 'DELIVERED') return 'delivered';
  if (ack === 4 || ack === 5 || ack === 'READ' || ack === 'PLAYED') return 'read';
  return null;
}

async function supabaseRest(path: string, method: string, body?: any, extraHeaders: Record<string, string> = {}) {
  const baseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const apiKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!baseUrl || !apiKey) {
    throw new Error('Supabase URL/Key não configurados nas variáveis de ambiente.');
  }

  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
      ...extraHeaders
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase REST ${res.status}: ${errText}`);
  }
  return res;
}

async function upsertInstanceSafe(payload: Record<string, any>) {
  try {
    await supabaseRest(
      'whatsapp_instances?on_conflict=instance_key',
      'POST',
      payload,
      { Prefer: 'resolution=merge-duplicates,return=minimal' }
    );
  } catch (err: any) {
    if (String(err?.message || '').includes('PGRST204') || String(err?.message || '').includes('schema cache')) {
      const v1Payload = {
        instance_key: payload.instance_key,
        name: payload.name,
        status: payload.status,
        api_token: payload.api_token,
        ...(payload.phone_number !== undefined ? { phone_number: payload.phone_number } : {}),
        ...(payload.qr_code_base64 !== undefined ? { qr_code_base64: payload.qr_code_base64 } : {}),
        ...(payload.last_connected_at !== undefined ? { last_connected_at: payload.last_connected_at } : {}),
        ...(payload.last_disconnected_at !== undefined ? { last_disconnected_at: payload.last_disconnected_at } : {}),
        updated_at: payload.updated_at
      };
      await supabaseRest(
        'whatsapp_instances?on_conflict=instance_key',
        'POST',
        v1Payload,
        { Prefer: 'resolution=merge-duplicates,return=minimal' }
      );
    } else {
      throw err;
    }
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-webhook-secret');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, service: 'transcunha-whatsapp-webhook' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const configuredSecret = String(process.env.WA_WEBHOOK_SECRET || '').trim();
  if (configuredSecret) {
    const providedSecret = String(req.query?.secret || req.headers['x-webhook-secret'] || '').trim();
    if (providedSecret !== configuredSecret) {
      return res.status(401).json({ error: 'Webhook secret inválido' });
    }
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const eventName = normalizeEventName(payload.event || payload.type || '');
    const instanceKey = String(
      payload.instance ||
      payload.instanceName ||
      payload.data?.instance ||
      'transcunha_oficial'
    ).trim();
    const data = payload.data || {};
    const nowIso = new Date().toISOString();

    // 1. Atualização de estado da conexão (open / connecting / close)
    if (eventName === 'connection.update') {
      const mappedStatus = mapConnectionState(data.state || data.status || data.connection);
      if (mappedStatus) {
        const extractedPhone =
          cleanDigits(data.wuid) ||
          cleanDigits(data.ownerJid) ||
          cleanDigits(data.number) ||
          cleanDigits(payload.sender);

        const updatePayload: Record<string, any> = {
          instance_key: instanceKey,
          name: data.profileName || 'WhatsApp Principal Transcunha',
          status: mappedStatus,
          api_token: String(process.env.EVOLUTION_API_KEY || 'managed_by_server'),
          last_heartbeat_at: nowIso,
          updated_at: nowIso
        };

        if (mappedStatus === 'connected') {
          if (extractedPhone) updatePayload.phone_number = extractedPhone;
          if (data.profileName) updatePayload.profile_name = data.profileName;
          updatePayload.qr_code_base64 = null;
          updatePayload.connection_error = null;
          updatePayload.last_connected_at = nowIso;
        } else if (mappedStatus === 'disconnected') {
          updatePayload.last_disconnected_at = nowIso;
          if (data.statusReason !== undefined) {
            updatePayload.connection_error = `Desconectado (código ${data.statusReason})`;
          }
        }

        await upsertInstanceSafe(updatePayload);
      }

      return res.status(200).json({ ok: true, event: eventName, instance: instanceKey });
    }

    // 2. Atualização de QR Code em tempo real
    if (eventName === 'qrcode.updated') {
      const rawQr = data?.qrcode?.base64 || data?.base64 || data?.qrcode?.code || data?.code;
      if (rawQr && typeof rawQr === 'string') {
        const formattedQr = rawQr.startsWith('data:image')
          ? rawQr
          : (rawQr.startsWith('iVBOR') || rawQr.startsWith('/9j/')
            ? `data:image/png;base64,${rawQr}`
            : rawQr);

        await upsertInstanceSafe({
          instance_key: instanceKey,
          name: 'WhatsApp Principal Transcunha',
          status: 'qrcode',
          qr_code_base64: formattedQr,
          api_token: String(process.env.EVOLUTION_API_KEY || 'managed_by_server'),
          last_heartbeat_at: nowIso,
          updated_at: nowIso
        });
      }
      return res.status(200).json({ ok: true, event: eventName, instance: instanceKey });
    }

    // 3. Recibos de entrega e leitura (sent -> delivered -> read)
    if (eventName === 'messages.update' || eventName === 'send.message') {
      const updates = Array.isArray(data) ? data : [data];
      for (const item of updates) {
        const externalId = item?.key?.id || item?.keyId || item?.id;
        const newStatus = mapAckToQueueStatus(item?.update?.status ?? item?.status);
        if (externalId && newStatus) {
          await supabaseRest(
            `whatsapp_messages_queue?external_message_id=eq.${encodeURIComponent(String(externalId))}`,
            'PATCH',
            { status: newStatus, updated_at: nowIso }
          ).catch(() => null);
        }
      }
      return res.status(200).json({ ok: true, event: eventName, instance: instanceKey });
    }

    return res.status(200).json({ ok: true, ignored: eventName || 'unknown' });
  } catch (err: any) {
    console.error('[Webhook WhatsApp] Erro ao processar evento:', err);
    return res.status(200).json({ ok: false, error: err?.message || String(err) });
  }
}
