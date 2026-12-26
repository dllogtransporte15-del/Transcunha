import crypto from 'crypto';

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  client_id?: string;
}

interface GoogleAdminRequestBody {
  action: 'test_connection' | 'create_alias' | 'delete_alias' | 'create_user' | 'list_users';
  adminEmail?: string;
  serviceAccountJson?: string;
  clientEmail?: string;
  privateKey?: string;
  domain?: string;
  // Alias / User params
  primaryEmail?: string;
  aliasEmail?: string;
  email?: string;
  displayName?: string;
  password?: string;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function parseServiceAccount(body: GoogleAdminRequestBody): ServiceAccountCreds {
  const rawJson = body.serviceAccountJson || process.env.GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON || '';
  if (rawJson.trim()) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed.client_email && parsed.private_key) {
        return {
          client_email: String(parsed.client_email).trim(),
          private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
          client_id: parsed.client_id ? String(parsed.client_id) : undefined,
        };
      }
    } catch {
      throw new Error('O JSON da Conta de Serviço (Service Account) é inválido.');
    }
  }

  const clientEmail = (body.clientEmail || process.env.GOOGLE_WORKSPACE_CLIENT_EMAIL || '').trim();
  const privateKey = (body.privateKey || process.env.GOOGLE_WORKSPACE_PRIVATE_KEY || '')
    .replace(/\\n/g, '\n')
    .trim();

  if (!clientEmail || !privateKey) {
    throw new Error(
      'Credenciais do Google Workspace Admin não configuradas. Importe o arquivo JSON da Conta de Serviço na aba Servidor & DNS.'
    );
  }

  return { client_email: clientEmail, private_key: privateKey };
}

async function getGoogleAccessToken(
  creds: ServiceAccountCreds,
  subjectEmail: string,
  scopes: string[]
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claimSet = {
    iss: creds.client_email,
    sub: subjectEmail,
    scope: scopes.join(' '),
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3500,
  };

  const unsignedJwt = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(claimSet)
  )}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = signer.sign(creds.private_key);
  const assertion = `${unsignedJwt}.${base64UrlEncode(signature)}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  const tokenJson: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson?.access_token) {
    const errDesc = tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenRes.status}`;
    let userHelp = '';
    if (String(errDesc).toLowerCase().includes('unauthorized_client')) {
      userHelp =
        'Verifique no Google Admin Console (Segurança → Controles de API → Delegação em todo o domínio) se o Client ID da Service Account está autorizado com os 4 escopos obrigatórios e se o E-mail do Super Admin informado possui privilégios de Super Administrador.';
    } else if (String(errDesc).toLowerCase().includes('invalid_grant')) {
      userHelp =
        'O E-mail do Super Admin informado não foi reconhecido no domínio ou não tem permissão de administrador no Google Workspace.';
    }
    const err: any = new Error(`Falha OAuth2 Google Workspace: ${errDesc}`);
    if (userHelp) err.userHelp = userHelp;
    throw err;
  }

  return tokenJson.access_token as string;
}

async function googleApiRequest(
  url: string,
  accessToken: string,
  method: 'GET' | 'POST' | 'DELETE' | 'PUT' = 'GET',
  payload?: any
): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  return { ok: res.ok, status: res.status, data };
}

function splitDisplayName(displayName: string, email: string): { givenName: string; familyName: string } {
  const clean = (displayName || '').trim();
  if (!clean) {
    const prefix = email.split('@')[0] || 'Usuario';
    return { givenName: prefix, familyName: 'Transcunha' };
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return { givenName: parts[0], familyName: 'Transcunha' };
  }
  return {
    givenName: parts[0],
    familyName: parts.slice(1).join(' '),
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    const body: GoogleAdminRequestBody = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const action = body.action;
    if (!action) {
      return res.status(400).json({ error: 'Ação (action) não informada.' });
    }

    const creds = parseServiceAccount(body);
    const adminEmail = (
      body.adminEmail ||
      process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL ||
      process.env.GWORKSPACE_USER ||
      'contato@transcunhaoficial.com.br'
    )
      .trim()
      .toLowerCase();

    const domain = (body.domain || adminEmail.split('@')[1] || 'transcunhaoficial.com.br').trim().toLowerCase();

    const directoryScopes = [
      'https://www.googleapis.com/auth/admin.directory.user',
      'https://www.googleapis.com/auth/admin.directory.user.alias',
    ];
    const gmailScopes = [
      'https://www.googleapis.com/auth/gmail.settings.basic',
      'https://www.googleapis.com/auth/gmail.settings.sharing',
    ];

    if (action === 'test_connection' || action === 'list_users') {
      const token = await getGoogleAccessToken(creds, adminEmail, directoryScopes);
      const listRes = await googleApiRequest(
        `https://admin.googleapis.com/admin/directory/v1/users?domain=${encodeURIComponent(domain)}&maxResults=100&projection=full`,
        token,
        'GET'
      );

      if (!listRes.ok) {
        const msg = listRes.data?.error?.message || `HTTP ${listRes.status}`;
        return res.status(listRes.status).json({
          error: `Google Directory API retornou erro: ${msg}`,
          userHelp:
            listRes.status === 403
              ? 'Verifique se a API "Admin SDK API" está ativada no Google Cloud Console e se o e-mail informado é Super Administrador do Google Workspace.'
              : undefined,
        });
      }

      const users = (listRes.data?.users || []).map((u: any) => ({
        id: u.id,
        primaryEmail: u.primaryEmail,
        fullName: u.name?.fullName || u.primaryEmail,
        suspended: Boolean(u.suspended),
        isAdmin: Boolean(u.isAdmin),
        aliases: Array.isArray(u.aliases) ? u.aliases : [],
      }));

      return res.status(200).json({
        success: true,
        domain,
        adminEmail,
        usersCount: users.length,
        users,
        details: `Conexão autenticada com sucesso no domínio ${domain}! ${users.length} conta(s) Google Workspace localizada(s).`,
      });
    }

    if (action === 'create_alias') {
      const primaryEmail = (body.primaryEmail || adminEmail).trim().toLowerCase();
      const aliasEmail = (body.aliasEmail || body.email || '').trim().toLowerCase();
      const displayName = (body.displayName || '').trim();

      if (!aliasEmail || !aliasEmail.includes('@')) {
        return res.status(400).json({ error: 'Endereço de alias inválido.' });
      }

      const dirToken = await getGoogleAccessToken(creds, adminEmail, directoryScopes);

      // 1. Cria o Alias na conta principal no Google Workspace (custo R$ 0)
      const aliasRes = await googleApiRequest(
        `https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(primaryEmail)}/aliases`,
        dirToken,
        'POST',
        { alias: aliasEmail }
      );

      let aliasAlreadyExisted = false;
      if (!aliasRes.ok) {
        const errMsg = aliasRes.data?.error?.message || `HTTP ${aliasRes.status}`;
        if (aliasRes.status === 409 || String(errMsg).toLowerCase().includes('duplicate')) {
          aliasAlreadyExisted = true;
        } else {
          return res.status(aliasRes.status).json({
            error: `Não foi possível criar o alias no Google Workspace: ${errMsg}`,
            userHelp:
              aliasRes.status === 404
                ? `A conta principal "${primaryEmail}" não foi encontrada no Google Workspace.`
                : undefined,
          });
        }
      }

      // 2. Configura automaticamente "Enviar e-mail como" (sendAs) via Gmail API
      let sendAsConfigured = false;
      let sendAsWarning: string | undefined;
      try {
        const gmailToken = await getGoogleAccessToken(creds, primaryEmail, gmailScopes);
        const sendAsRes = await googleApiRequest(
          'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs',
          gmailToken,
          'POST',
          {
            sendAsEmail: aliasEmail,
            displayName: displayName || 'Transcunha Logística',
            replyToAddress: aliasEmail,
            treatAsAlias: true,
          }
        );

        if (sendAsRes.ok || sendAsRes.status === 409) {
          sendAsConfigured = true;
        } else {
          sendAsWarning =
            sendAsRes.data?.error?.message ||
            'Alias criado com sucesso, mas o "Enviar como" precisará ser confirmado no Gmail.';
        }
      } catch (sendAsErr: any) {
        sendAsWarning =
          sendAsErr?.message ||
          'Alias criado com sucesso! Para enviar com este remetente, habilite também a Gmail API no Google Cloud.';
      }

      return res.status(200).json({
        success: true,
        mode: 'alias',
        primaryEmail,
        aliasEmail,
        aliasAlreadyExisted,
        sendAsConfigured,
        sendAsWarning,
        details: sendAsConfigured
          ? `E-mail ${aliasEmail} ativado no Google Workspace (vinculado a ${primaryEmail}) e pronto para receber e enviar!`
          : `Alias ${aliasEmail} criado no Google Workspace (vinculado a ${primaryEmail}) para recebimento.`,
      });
    }

    if (action === 'delete_alias') {
      const primaryEmail = (body.primaryEmail || adminEmail).trim().toLowerCase();
      const aliasEmail = (body.aliasEmail || body.email || '').trim().toLowerCase();

      if (!aliasEmail) {
        return res.status(400).json({ error: 'Alias não informado para remoção.' });
      }

      const dirToken = await getGoogleAccessToken(creds, adminEmail, directoryScopes);
      const delRes = await googleApiRequest(
        `https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(primaryEmail)}/aliases/${encodeURIComponent(aliasEmail)}`,
        dirToken,
        'DELETE'
      );

      if (!delRes.ok && delRes.status !== 404) {
        return res.status(delRes.status).json({
          error: delRes.data?.error?.message || `Erro ao remover alias no Google (HTTP ${delRes.status})`,
        });
      }

      // Tenta remover também o sendAs no Gmail (best-effort)
      try {
        const gmailToken = await getGoogleAccessToken(creds, primaryEmail, gmailScopes);
        await googleApiRequest(
          `https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs/${encodeURIComponent(aliasEmail)}`,
          gmailToken,
          'DELETE'
        );
      } catch {}

      return res.status(200).json({
        success: true,
        details: `Alias ${aliasEmail} removido com sucesso do Google Workspace.`,
      });
    }

    if (action === 'create_user') {
      const email = (body.email || '').trim().toLowerCase();
      const displayName = (body.displayName || '').trim();
      const password = (body.password || '').trim();

      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'E-mail inválido para criação da conta.' });
      }
      if (!password || password.length < 8) {
        return res.status(400).json({ error: 'O Google Workspace exige senha com no mínimo 8 caracteres.' });
      }

      const dirToken = await getGoogleAccessToken(creds, adminEmail, directoryScopes);
      const { givenName, familyName } = splitDisplayName(displayName, email);

      const createRes = await googleApiRequest(
        'https://admin.googleapis.com/admin/directory/v1/users',
        dirToken,
        'POST',
        {
          primaryEmail: email,
          name: {
            givenName,
            familyName,
          },
          password,
          changePasswordAtNextLogin: false,
        }
      );

      if (!createRes.ok) {
        const errMsg = createRes.data?.error?.message || `HTTP ${createRes.status}`;
        if (createRes.status === 409 || String(errMsg).toLowerCase().includes('duplicate')) {
          return res.status(200).json({
            success: true,
            mode: 'user',
            email,
            alreadyExisted: true,
            details: `A caixa postal independente ${email} já existe no Google Workspace.`,
          });
        }
        return res.status(createRes.status).json({
          error: `Erro ao criar usuário no Google Workspace: ${errMsg}`,
          userHelp:
            String(errMsg).toLowerCase().includes('license') || createRes.status === 412
              ? 'Verifique se há licenças disponíveis no Google Workspace ou utilize o modo "Alias Gratuito (R$ 0)".'
              : undefined,
        });
      }

      return res.status(200).json({
        success: true,
        mode: 'user',
        email,
        googleUserId: createRes.data?.id,
        details: `Caixa postal independente ${email} criada com sucesso no Google Workspace!`,
      });
    }

    return res.status(400).json({ error: `Ação desconhecida: ${action}` });
  } catch (err: any) {
    console.error('[google-workspace-admin] Erro:', err);
    return res.status(500).json({
      error: err?.message || 'Erro interno ao comunicar com o Google Workspace Admin API.',
      userHelp: err?.userHelp || undefined,
    });
  }
}
